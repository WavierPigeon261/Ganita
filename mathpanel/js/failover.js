/* Ganita failover router (shared by the desktop app and the web version).
 *
 * Ordered chain: all enabled Gemini models, then models of backup providers.
 *  - 5xx / overloaded / network error / timeout -> retry same model 3x (1s, 2s, 4s + jitter), then next
 *  - 429 / quota                                -> no retry, cooldown (Retry-After or 2 min, growing), next
 *  - 404 / model not found                      -> drop model for the session, ask for a list refresh, next
 *  - 400/401/403 bad or missing key, 402 credit -> stop that provider, one clear notice, next provider
 *  - safety block                               -> show the reason, try one other model once, then stop
 *  - mid-stream failure                         -> keep partial text, continue on next attempt
 *  - all attempts were network errors           -> OfflineError (the app queues the message)
 *
 * The transport is injected so tests (and the desktop host bridge) can replace fetch.
 * transport.send({provider, url, method, body, stream, signal, onData}) resolves to
 *   {status, retryAfter, text}  (text = full body when not streaming or when status is not 2xx)
 * and rejects with Error{network:true} | Error{timeout:true} | Error{name:'AbortError'}.
 */
(function (root) {
  'use strict';
  const G = root.Ganita = root.Ganita || {};
  const P = G.providers || (typeof require !== 'undefined' ? require('./providers.js') : null);

  const CONTINUE_PROMPT = 'Your previous answer was cut off. Continue exactly from where it stopped. Do not repeat anything already written and do not add any preamble.';
  const BACKOFF = [1000, 2000, 4000];
  const COOLDOWN_MS = 120000;
  const COOLDOWN_MAX = 30 * 60000;

  class GanitaError extends Error {
    constructor(name, message, extra) { super(message); this.name = name; Object.assign(this, extra || {}); }
  }

  function parseErrorBody(text) {
    if (!text) return { message: '' };
    try {
      let j = JSON.parse(text);
      if (Array.isArray(j)) j = j[0];
      const e = j.error || j;
      let retry = null;
      for (const d of (e.details || [])) {
        if (d && d.retryDelay) { const s = parseFloat(d.retryDelay); if (!isNaN(s)) retry = s; }
      }
      const reasons = (e.details || []).map(d => d && d.reason).filter(Boolean).join(' ');
      return { message: [e.message || (typeof e === 'string' ? e : ''), e.status || '', e.code || '', reasons].join(' ').trim(), retry };
    } catch { return { message: String(text).slice(0, 300) }; }
  }

  /** Classify a failure into one of: transient | rate | notfound | auth | credit | bad */
  function classify(status, message) {
    const m = String(message || '');
    if (status === 402 || /insufficient (credits|balance|funds)|payment required/i.test(m)) return 'credit';
    if (status === 429 || /RESOURCE_EXHAUSTED|quota|rate.?limit|too many requests/i.test(m)) return 'rate';
    if (status === 401 || /API_KEY_INVALID|api key not valid|invalid api key|incorrect api key|missing.*(api )?key|no auth|unauthenticated|invalid_api_key|key.*(expired|revoked)/i.test(m)) return 'auth';
    if (status === 403) return /PERMISSION_DENIED|forbidden|key|unauthor/i.test(m) || !m ? 'auth' : 'bad';
    if (status === 404 || /NOT_FOUND|model.*not.*(found|exist|supported)|no such model|does not exist|unknown model|is not a valid model/i.test(m)) return 'notfound';
    if (status >= 500 || status === 408 || /overloaded|high demand|UNAVAILABLE|try again later|temporarily|timeout/i.test(m)) return 'transient';
    return 'bad';
  }

  function short(kind, status, message) {
    const s = status ? ' (' + status + ')' : '';
    switch (kind) {
      case 'transient': return 'busy or unavailable' + s;
      case 'rate': return 'rate limit or quota reached' + s;
      case 'notfound': return 'model no longer available' + s;
      case 'auth': return 'API key missing or rejected' + s;
      case 'credit': return 'out of credits' + s;
      case 'network': return 'network error';
      case 'timeout': return 'timed out';
      case 'nokey': return 'no API key set';
      case 'block': return 'blocked by safety filter';
      case 'empty': return 'returned an empty answer';
      case 'vision': return 'cannot read images';
      default: return 'request rejected' + s + (message ? ': ' + String(message).slice(0, 80) : '');
    }
  }

  class Router {
    constructor(o) {
      this.transport = o.transport;
      this.getProviders = o.getProviders;            // () => [{id,name,kind,baseUrl,enabled,hasKey,key?,models:[{id,vision,enabled}]}]
      this.sleep = o.sleep || (ms => new Promise(r => setTimeout(r, ms)));
      this.now = o.now || (() => Date.now());
      this.random = o.random || Math.random;
      this.isOnline = o.isOnline || (() => true);
      this.onRefreshNeeded = o.onRefreshNeeded || (() => {});
      this.lastGood = o.lastGood || { v: null, get() { return this.v; }, set(x) { this.v = x; } };
      this.cooldowns = new Map();  // key -> {until, fails}
      this.removed = new Set();    // key
      this.authFailed = new Map(); // providerId -> message
      this.noticed = new Set();
    }

    key(e) { return e.provider.id + '|' + e.model.id; }
    resetProvider(id) { this.authFailed.delete(id); this.noticed.delete(id); }

    buildChain({ needVision } = {}) {
      const providers = (this.getProviders() || []).filter(p => p.enabled !== false);
      providers.sort((a, b) => (a.kind === 'gemini' ? 0 : 1) - (b.kind === 'gemini' ? 0 : 1));
      let chain = [];
      for (const p of providers) {
        for (const m of (p.models || [])) {
          if (m.enabled === false) continue;
          const e = { provider: p, model: m };
          if (this.removed.has(this.key(e))) continue;
          if (needVision && m.vision === false) continue;
          chain.push(e);
        }
      }
      const lg = this.lastGood.get();
      if (lg) {
        const i = chain.findIndex(e => e.provider.id === lg.providerId && e.model.id === lg.model);
        if (i > 0) chain = [chain[i]].concat(chain.slice(0, i), chain.slice(i + 1));
      }
      return chain;
    }

    inCooldown(e) { const c = this.cooldowns.get(this.key(e)); return !!(c && c.until > this.now()); }

    /** Run a chat request through the chain. Resolves {text, model, providerId, providerName}. */
    async run(req) {
      const { signal, onText = () => {}, onStatus = () => {}, onNotice = () => {} } = req;
      const chain = this.buildChain({ needVision: req.needVision });
      const failures = [];
      if (!chain.length) {
        throw new GanitaError('AllFailedError', req.needVision ? 'None of your enabled models can read images.' : 'No AI models are configured.', { failures, noModels: true });
      }
      if (!this.isOnline()) throw new GanitaError('OfflineError', 'Waiting for connection', { partial: req.resumeText || '' });

      const st = { text: req.resumeText || '', safetyRetried: false, blocked: null, networkOnly: true, attempted: 0 };
      const cooled = [];
      const tryEntry = async (e) => {
        const p = e.provider;
        if (this.authFailed.has(p.id)) { failures.push({ provider: p.name, model: e.model.id, reason: this.authFailed.get(p.id) }); return null; }
        if (!p.hasKey) {
          failures.push({ provider: p.name, model: e.model.id, reason: short('nokey') });
          return null;
        }
        for (let attempt = 0; attempt <= BACKOFF.length; attempt++) {
          if (signal && signal.aborted) throw new GanitaError('AbortError', 'Stopped', { partial: st.text });
          onStatus({ provider: p.name, model: e.model.id, attempt });
          st.attempted++;
          const r = await this.attempt(e, req, st, onText);
          if (r.ok) {
            this.cooldowns.delete(this.key(e));
            this.lastGood.set({ providerId: p.id, model: e.model.id });
            return { text: st.text, model: e.model.id, providerId: p.id, providerName: p.name };
          }
          if (r.kind !== 'network' && r.kind !== 'timeout') st.networkOnly = false;
          if (r.kind === 'abort') throw new GanitaError('AbortError', 'Stopped', { partial: st.text });
          if ((r.kind === 'network' || r.kind === 'timeout') && !this.isOnline()) {
            throw new GanitaError('OfflineError', 'Waiting for connection', { partial: st.text });
          }
          failures.push({ provider: p.name, model: e.model.id, reason: short(r.kind, r.status, r.message) });
          switch (r.kind) {
            case 'transient': case 'network': case 'timeout': case 'empty':
              if (attempt < BACKOFF.length) {
                const base = BACKOFF[attempt];
                await this.sleep(base + Math.floor(this.random() * base * 0.3), signal);
                continue;
              }
              return null;
            case 'rate': {
              const k = this.key(e);
              const c = this.cooldowns.get(k) || { fails: 0 };
              c.fails++;
              const ms = r.retryAfter ? r.retryAfter * 1000 : Math.min(COOLDOWN_MS * Math.pow(2, c.fails - 1), COOLDOWN_MAX);
              c.until = this.now() + ms;
              this.cooldowns.set(k, c);
              return null;
            }
            case 'notfound':
              this.removed.add(this.key(e));
              try { this.onRefreshNeeded(p.id); } catch { /* ignore */ }
              return null;
            case 'auth': case 'credit': {
              const msg = r.kind === 'credit'
                ? p.name + ' says the account is out of credits. Top it up or disable it in Settings.'
                : 'Your ' + p.name + ' API key is missing or was rejected. Fix it in Settings → Providers.';
              this.authFailed.set(p.id, short(r.kind, r.status));
              if (!this.noticed.has(p.id)) { this.noticed.add(p.id); onNotice({ type: 'auth', providerId: p.id, provider: p.name, message: msg }); }
              return null;
            }
            case 'block':
              onNotice({ type: 'block', provider: p.name, model: e.model.id, message: 'The answer was blocked by ' + e.model.id + ' (' + r.message + ').' });
              st.blocked = r.message;
              return st.safetyRetried ? 'stop' : (st.safetyRetried = true, null);
            case 'vision':
              e.model.vision = false;
              return null;
            default:
              if (req.needVision && /image|vision|multimodal|modalit/i.test(r.message || '')) e.model.vision = false;
              return null;
          }
        }
        return null;
      };

      const runList = async (list, collectCooled) => {
        for (const e of list) {
          if (this.authFailed.has(e.provider.id) && !collectCooled) continue;
          if (collectCooled && this.inCooldown(e)) { cooled.push(e); continue; }
          const r = await tryEntry(e);
          if (r === 'stop') throw new GanitaError('SafetyError', 'The request was blocked by the safety filter: ' + st.blocked, { partial: st.text, failures });
          if (r) return r;
        }
        return null;
      };

      let res = await runList(chain, true);
      if (!res && cooled.length) {
        // Everything else failed: try models on cooldown anyway, soonest-expiring first.
        cooled.sort((a, b) => this.cooldowns.get(this.key(a)).until - this.cooldowns.get(this.key(b)).until);
        res = await runList(cooled, false);
      }
      if (res) return res;
      if (st.blocked) throw new GanitaError('SafetyError', 'The request was blocked by the safety filter: ' + st.blocked, { partial: st.text, failures });
      if (st.attempted > 0 && st.networkOnly) throw new GanitaError('OfflineError', 'Waiting for connection', { partial: st.text, failures });
      throw new GanitaError('AllFailedError', 'Every AI model failed.', { partial: st.text, failures });
    }

    /** One request to one model. Appends streamed text to st.text. */
    async attempt(e, req, st, onText) {
      const p = e.provider;
      const ad = P.adapterFor(p);
      let messages = req.messages;
      if (st.text) messages = messages.concat([{ role: 'assistant', content: st.text }, { role: 'user', content: CONTINUE_PROMPT }]);
      const body = ad.buildBody({ system: req.system, messages, model: e.model.id, maxTokens: req.maxTokens });
      const parser = P.createSSEParser();
      let gotText = false, done = false, block = null, streamErr = null;
      const handle = (payloads) => {
        for (const pl of payloads) {
          const ev = ad.parseEvent(pl);
          if (ev.error) { streamErr = ev.error; continue; }
          if (ev.text) { gotText = true; st.text += ev.text; onText(st.text, ev.text); }
          if (ev.block) block = ev.block;
          if (ev.done) done = true;
        }
      };
      let res;
      try {
        res = await this.transport.send({
          provider: p, url: ad.streamUrl(p, e.model.id), method: 'POST', body, stream: true, signal: req.signal,
          onData: chunk => handle(parser.feed(chunk))
        });
      } catch (err) {
        if (err && err.name === 'AbortError') return { kind: 'abort' };
        return { kind: err && err.timeout ? 'timeout' : 'network', midStream: gotText };
      }
      handle(parser.flush());
      if (res.status < 200 || res.status >= 300) {
        const pe = parseErrorBody(res.text);
        const kind = classify(res.status, pe.message);
        return { kind, status: res.status, message: pe.message, retryAfter: res.retryAfter || pe.retry };
      }
      if (block && !gotText) return { kind: 'block', message: block };
      if (block) return { kind: 'block', message: block, midStream: true };
      if (streamErr) {
        const msg = (streamErr.message || '') + ' ' + (streamErr.status || '');
        const code = typeof streamErr.code === 'number' ? streamErr.code : 0;
        const kind = classify(code, msg);
        return { kind: kind === 'bad' ? 'transient' : kind, status: code, message: msg, midStream: gotText };
      }
      if (!gotText) return { kind: 'empty' };
      return { ok: true, done };
    }

    /** Non-streaming convenience used for background jobs (greetings). */
    async complete(req) {
      return this.run(Object.assign({}, req, { onNotice: () => {}, onStatus: () => {} }));
    }
  }

  /** List models for one provider. Resolves an array, rejects on failure. */
  async function listModels(transport, provider, signal) {
    const ad = P.adapterFor(provider);
    const res = await transport.send({ provider, url: ad.listUrl(provider), method: 'GET', stream: false, signal });
    if (res.status < 200 || res.status >= 300) {
      const pe = parseErrorBody(res.text);
      throw new GanitaError('ListError', short(classify(res.status, pe.message), res.status, pe.message), { status: res.status, kind: classify(res.status, pe.message) });
    }
    return ad.parseModels(JSON.parse(res.text));
  }

  /** Merge a fresh model list with the user's saved order/enabled flags. */
  function mergeModels(provider, fresh, saved) {
    const ad = P.adapterFor(provider);
    const byId = new Map((saved || []).map((m, i) => [m.id, Object.assign({ order: i }, m)]));
    const freshIds = new Set(fresh.map(m => m.id));
    const userOrdered = (saved || []).some(m => m.userOrder);
    const defaults = ad.defaultEnabled ? new Set(ad.defaultEnabled(fresh)) : null;
    const merged = fresh.map((m, i) => {
      const s = byId.get(m.id);
      const enabled = s ? s.enabled !== false : (defaults ? defaults.has(m.id) : true);
      return { id: m.id, label: m.label, vision: m.vision, enabled, userOrder: s && s.userOrder, _i: s && userOrdered ? s.order : 1e6 + i };
    });
    if (userOrdered) merged.sort((a, b) => a._i - b._i);
    merged.forEach(m => delete m._i);
    // Retired/renamed models (not in the fresh list) are dropped automatically.
    return { models: merged, dropped: (saved || []).filter(m => !freshIds.has(m.id)).map(m => m.id) };
  }

  /** Summarise failures per provider for the final error card. */
  function summarise(failures) {
    const by = new Map();
    for (const f of failures || []) {
      if (!by.has(f.provider)) by.set(f.provider, new Map());
      const r = by.get(f.provider);
      r.set(f.reason, (r.get(f.reason) || new Set()).add(f.model));
    }
    const lines = [];
    for (const [prov, reasons] of by) {
      const parts = [];
      for (const [reason, models] of reasons) parts.push(reason + (models.size > 1 ? ' on ' + models.size + ' models' : ''));
      lines.push(prov + ': ' + parts.join('; '));
    }
    return lines;
  }

  G.failover = { Router, GanitaError, classify, parseErrorBody, listModels, mergeModels, summarise, CONTINUE_PROMPT, BACKOFF };
  if (typeof module !== 'undefined' && module.exports) module.exports = G.failover;
})(typeof globalThis !== 'undefined' ? globalThis : this);
