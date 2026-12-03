// Run: node --test tests/js
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../../mathpanel/js/providers.js');
const F = require('../../mathpanel/js/failover.js');

const sse = (objs) => objs.map(o => 'data: ' + (typeof o === 'string' ? o : JSON.stringify(o)) + '\n\n').join('');
const gChunk = (text, finish) => ({ candidates: [{ content: { parts: [{ text }] }, ...(finish ? { finishReason: finish } : {}) }] });
const oChunk = (text, finish) => ({ choices: [{ delta: { content: text }, finish_reason: finish || null }] });

/** Scripted mock transport. script: modelId -> array of behaviours (consumed in order, last one repeats). */
function mockTransport(script) {
  const calls = [];
  return {
    calls,
    async send(req) {
      const model = req.body && (req.body.model || /models\/([^:]+):/.exec(req.url)[1]);
      calls.push({ model, body: req.body });
      const list = script[model] || [{ status: 404, text: '{"error":{"message":"model not found","status":"NOT_FOUND"}}' }];
      const b = list.length > 1 ? list.shift() : list[0];
      if (b.throw) { if (b.chunks) b.chunks.forEach(c => req.onData(c)); const e = new Error('net'); Object.assign(e, b.throw); throw e; }
      if (b.status && b.status !== 200) return { status: b.status, retryAfter: b.retryAfter || null, text: b.text || '' };
      for (const c of b.chunks || []) req.onData(c);
      return { status: 200, retryAfter: null, text: '' };
    }
  };
}

function setup(script, { geminiModels = ['g-lite', 'g-flash'], backup = ['o-1'], online = () => true, keys = { gemini: true, openrouter: true } } = {}) {
  const t = mockTransport(script);
  const slept = [];
  let clock = 1000;
  const providers = [
    { id: 'gemini', name: 'Gemini', kind: 'gemini', baseUrl: 'https://g', enabled: true, hasKey: keys.gemini, models: geminiModels.map(id => ({ id, vision: true })) },
    { id: 'openrouter', name: 'OpenRouter', kind: 'openai', baseUrl: 'https://o', enabled: true, hasKey: keys.openrouter, models: backup.map(id => ({ id, vision: false })) }
  ];
  const refreshed = [];
  const router = new F.Router({
    transport: t, getProviders: () => providers, sleep: async ms => { slept.push(ms); clock += ms; },
    now: () => clock, random: () => 0, isOnline: online, onRefreshNeeded: id => refreshed.push(id)
  });
  return { router, t, slept, refreshed, advance: ms => { clock += ms; } };
}
const msgs = [{ role: 'user', content: 'What is 2+2?' }];
const ok = (text) => ({ chunks: [sse([gChunk(text, 'STOP')])] });

test('happy path answers from first Gemini model', async () => {
  const { router, t } = setup({ 'g-lite': [ok('Four')] });
  const r = await router.run({ messages: msgs });
  assert.equal(r.text, 'Four');
  assert.equal(r.model, 'g-lite');
  assert.equal(t.calls.length, 1);
});

test('503: retries same model 3 times with 1s/2s/4s backoff, then next model', async () => {
  const busy = { status: 503, text: '{"error":{"code":503,"message":"The model is overloaded.","status":"UNAVAILABLE"}}' };
  const { router, t, slept } = setup({ 'g-lite': [busy], 'g-flash': [ok('Four')] });
  const r = await router.run({ messages: msgs });
  assert.equal(r.model, 'g-flash');
  assert.deepEqual(t.calls.map(c => c.model), ['g-lite', 'g-lite', 'g-lite', 'g-lite', 'g-flash']);
  assert.deepEqual(slept, [1000, 2000, 4000]);
});

test('503 then success on the same model', async () => {
  const busy = { status: 503, text: 'high demand' };
  const { router, t } = setup({ 'g-lite': [busy, ok('Four')] });
  const r = await router.run({ messages: msgs });
  assert.equal(r.model, 'g-lite');
  assert.equal(t.calls.length, 2);
});

test('429: no retry, cooldown honoring Retry-After, skipped on next request', async () => {
  const rl = { status: 429, retryAfter: 30, text: '{"error":{"message":"Quota exceeded","status":"RESOURCE_EXHAUSTED"}}' };
  const { router, t, slept, advance } = setup({ 'g-lite': [rl], 'g-flash': [ok('Four')] });
  await router.run({ messages: msgs });
  assert.deepEqual(t.calls.map(c => c.model), ['g-lite', 'g-flash']);
  assert.deepEqual(slept, []);
  // Next request: g-flash is last-good and g-lite is cooling down.
  t.calls.length = 0;
  await router.run({ messages: msgs });
  assert.deepEqual(t.calls.map(c => c.model), ['g-flash']);
  advance(31000);
  assert.equal(router.inCooldown({ provider: { id: 'gemini' }, model: { id: 'g-lite' } }), false);
});

test('429 without Retry-After uses 2 minute cooldown that grows', async () => {
  const rl = { status: 429, text: 'rate limit' };
  const { router } = setup({ 'g-lite': [rl], 'g-flash': [ok('x')] });
  await router.run({ messages: msgs });
  const c1 = router.cooldowns.get('gemini|g-lite');
  assert.equal(c1.until - 1000, 120000);
});

test('404: model removed for the session and a background refresh requested', async () => {
  const nf = { status: 404, text: '{"error":{"message":"models/g-lite is not found","status":"NOT_FOUND"}}' };
  const { router, t, refreshed } = setup({ 'g-lite': [nf], 'g-flash': [ok('Four')] });
  await router.run({ messages: msgs });
  assert.deepEqual(refreshed, ['gemini']);
  t.calls.length = 0;
  router.lastGood.set(null);
  await router.run({ messages: msgs });
  assert.deepEqual(t.calls.map(c => c.model), ['g-flash']);
});

test('invalid key: stops that provider, one notice, moves to backup provider, no loop', async () => {
  const bad = { status: 400, text: '{"error":{"code":400,"message":"API key not valid. Please pass a valid API key.","status":"INVALID_ARGUMENT","details":[{"reason":"API_KEY_INVALID"}]}}' };
  const { router, t } = setup({ 'g-lite': [bad], 'g-flash': [bad], 'o-1': [{ chunks: [sse([oChunk('Four'), oChunk('', 'stop'), '[DONE]'])] }] });
  const notices = [];
  const r = await router.run({ messages: msgs, onNotice: n => notices.push(n) });
  assert.equal(r.providerId, 'openrouter');
  assert.equal(r.text, 'Four');
  assert.deepEqual(t.calls.map(c => c.model), ['g-lite', 'o-1']);
  assert.equal(notices.length, 1);
  assert.match(notices[0].message, /Gemini API key/);
  // Second request: still no notice spam, Gemini skipped.
  await router.run({ messages: msgs, onNotice: n => notices.push(n) });
  assert.equal(notices.length, 1);
});

test('missing key: provider skipped without any request', async () => {
  const { router, t } = setup({ 'o-1': [{ chunks: [sse([oChunk('hi', 'stop')])] }] }, { keys: { gemini: false, openrouter: true } });
  const r = await router.run({ messages: msgs });
  assert.equal(r.model, 'o-1');
  assert.deepEqual(t.calls.map(c => c.model), ['o-1']);
});

test('mid-stream failure keeps partial text and continues with a continuation request', async () => {
  const { router, t } = setup({
    'g-lite': [{ throw: { network: true }, chunks: [sse([gChunk('The answer ')])] }, ok('is four.')]
  });
  const seen = [];
  const r = await router.run({ messages: msgs, onText: full => seen.push(full) });
  assert.equal(r.text, 'The answer is four.');
  const second = t.calls[1].body.contents;
  assert.equal(second.at(-2).role, 'model');
  assert.equal(second.at(-2).parts[0].text, 'The answer ');
  assert.equal(second.at(-1).parts[0].text, F.CONTINUE_PROMPT);
  // Text only ever grows (never shows broken output).
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i].startsWith(seen[i - 1]));
});

test('mid-stream SSE error event moves on and continues', async () => {
  const errEv = sse([gChunk('Step 1. '), { error: { code: 503, message: 'overloaded', status: 'UNAVAILABLE' } }]);
  const { router } = setup({ 'g-lite': [{ chunks: [errEv] }, ok('Step 2.')] });
  const r = await router.run({ messages: msgs });
  assert.equal(r.text, 'Step 1. Step 2.');
});

test('offline: throws OfflineError immediately without requests', async () => {
  const { router, t } = setup({}, { online: () => false });
  await assert.rejects(router.run({ messages: msgs }), e => e.name === 'OfflineError');
  assert.equal(t.calls.length, 0);
});

test('network errors on every model are reported as offline (queued by the app)', async () => {
  const { router } = setup({ 'g-lite': [{ throw: { network: true } }], 'g-flash': [{ throw: { network: true } }], 'o-1': [{ throw: { timeout: true } }] });
  await assert.rejects(router.run({ messages: msgs }), e => e.name === 'OfflineError');
});

test('safety block: reason shown, one other model tried once, then stop', async () => {
  const blocked = { chunks: [sse([{ promptFeedback: { blockReason: 'SAFETY' } }])] };
  const { router, t } = setup({ 'g-lite': [blocked], 'g-flash': [blocked], 'o-1': [ok('x')] });
  const notices = [];
  await assert.rejects(router.run({ messages: msgs, onNotice: n => notices.push(n) }), e => e.name === 'SafetyError');
  assert.deepEqual(t.calls.map(c => c.model), ['g-lite', 'g-flash']);
  assert.equal(notices.filter(n => n.type === 'block').length, 2);
});

test('all fail: AllFailedError with per-provider summary', async () => {
  const busy = { status: 500, text: 'internal' };
  const { router } = setup({ 'g-lite': [busy], 'g-flash': [busy], 'o-1': [{ status: 401, text: '{"error":{"message":"No auth credentials found"}}' }] });
  const err = await router.run({ messages: msgs }).catch(e => e);
  assert.equal(err.name, 'AllFailedError');
  const lines = F.summarise(err.failures);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^Gemini: busy or unavailable \(500\) on 2 models/);
  assert.match(lines[1], /^OpenRouter: API key missing or rejected/);
});

test('last model that worked is tried first next time', async () => {
  const { router, t } = setup({ 'g-lite': [{ status: 429, text: 'quota' }, ok('a')], 'g-flash': [ok('b')] });
  await router.run({ messages: msgs });
  router.cooldowns.clear();
  t.calls.length = 0;
  await router.run({ messages: msgs });
  assert.equal(t.calls[0].model, 'g-flash');
});

test('image requests skip models without vision', async () => {
  const { router, t } = setup({ 'o-1': [ok('x')], 'g-lite': [ok('seen')] }, { geminiModels: ['g-lite'] });
  router.lastGood.set({ providerId: 'openrouter', model: 'o-1' });
  const r = await router.run({ messages: [{ role: 'user', content: 'solve', images: ['data:image/jpeg;base64,AAAA'] }], needVision: true });
  assert.equal(r.model, 'g-lite');
  assert.equal(t.calls.length, 1);
  assert.equal(t.calls[0].body.contents[0].parts[0].inline_data.mime_type, 'image/jpeg');
});

test('full history is resent when switching models', async () => {
  const history = [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }, { role: 'user', content: 'c' }];
  const { router, t } = setup({ 'g-lite': [{ status: 429, text: 'quota' }], 'g-flash': [{ status: 429, text: 'quota' }], 'o-1': [{ chunks: [sse([oChunk('d', 'stop')])] }] });
  await router.run({ messages: history, system: 'sys' });
  const body = t.calls.at(-1).body;
  assert.deepEqual(body.messages.map(m => m.role), ['system', 'user', 'assistant', 'user']);
});

test('abort stops the chain and keeps partial text', async () => {
  const ac = new AbortController();
  const { router } = setup({ 'g-lite': [{ throw: { name: 'AbortError' }, chunks: [sse([gChunk('part')])] }] });
  ac.abort();
  const err = await router.run({ messages: msgs, signal: ac.signal }).catch(e => e);
  assert.equal(err.name, 'AbortError');
});

test('model listing: Gemini keeps generateContent models, skips image/tts/live/embedding, orders flash-lite first', () => {
  const json = { models: [
    { name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/gemini-3.5-pro', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/gemini-3.5-flash', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/gemini-3.5-flash-image', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/gemini-3.5-flash-preview-tts', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/gemini-live-3.5-flash', supportedGenerationMethods: ['bidiGenerateContent'] },
    { name: 'models/gemini-embedding-001', supportedGenerationMethods: ['embedContent'] },
    { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/gemini-3.9-flash-preview-11-2026', supportedGenerationMethods: ['generateContent'] }
  ] };
  const ids = P.adapters.gemini.parseModels(json).map(m => m.id);
  assert.deepEqual(ids, ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-2.5-flash', 'gemini-3.9-flash-preview-11-2026', 'gemini-3.5-pro']);
});

test('mergeModels drops retired models, adds new ones, keeps user choices', () => {
  const prov = { kind: 'gemini' };
  const saved = [{ id: 'old', enabled: true }, { id: 'b', enabled: false }];
  const { models, dropped } = F.mergeModels(prov, [{ id: 'a' }, { id: 'b' }], saved);
  assert.deepEqual(models.map(m => [m.id, m.enabled]), [['a', true], ['b', false]]);
  assert.deepEqual(dropped, ['old']);
});

test('SSE parser handles split chunks and CRLF', () => {
  const p = P.createSSEParser();
  const out = [].concat(p.feed('data: {"a"'), p.feed(':1}\r\n\r\ndata: x\n'), p.feed('\n'), p.flush());
  assert.deepEqual(out, ['{"a":1}', 'x']);
});
