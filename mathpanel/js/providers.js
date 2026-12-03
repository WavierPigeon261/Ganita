/* Ganita provider adapters (shared by the desktop app and the web version).
 * Exactly two adapters: "gemini" (Google Generative Language API) and
 * "openai" (any OpenAI-compatible service: OpenRouter, Groq, OpenAI, ...).
 * Classic script: attaches to globalThis.Ganita and also works under Node (tests).
 */
(function (root) {
  'use strict';
  const G = root.Ganita = root.Ganita || {};

  const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';
  const GEMINI_SEED = ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-3.8-flash', 'gemini-2.5-flash'];
  const SKIP_RE = /(image|imagen|tts|audio|live|embed|embedding|aqa|veo|whisper|transcri|speech|moderation|guard|dall-e|realtime|computer-use|robotics|rerank|clip|vision-preview-image|native-audio|search-preview)/i;

  // ---------- SSE parsing ----------
  /** Incremental SSE parser. feed(chunk) returns an array of `data:` payload strings. */
  function createSSEParser() {
    let buf = '';
    let data = [];
    return {
      feed(chunk) {
        buf += chunk;
        const out = [];
        let idx;
        while ((idx = buf.search(/\r?\n/)) >= 0) {
          const line = buf.slice(0, idx);
          buf = buf.slice(buf[idx] === '\r' ? idx + 2 : idx + 1);
          if (line === '') { if (data.length) { out.push(data.join('\n')); data = []; } continue; }
          if (line.startsWith(':')) continue;
          if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
        }
        return out;
      },
      flush() {
        const out = [];
        if (buf.startsWith('data:')) data.push(buf.slice(5).replace(/^ /, ''));
        buf = '';
        if (data.length) { out.push(data.join('\n')); data = []; }
        return out;
      }
    };
  }

  // ---------- helpers ----------
  function splitDataUrl(url) {
    const m = /^data:([^;]+);base64,(.*)$/.exec(url || '');
    return m ? { mime: m[1], data: m[2] } : null;
  }
  function trimSlash(s) { return String(s || '').replace(/\/+$/, ''); }

  /** Headers the web version sends itself (the desktop host adds keys natively). */
  function authHeaders(provider, key) {
    const h = { 'Content-Type': 'application/json' };
    if (!key) return h;
    if (provider.kind === 'gemini') h['x-goog-api-key'] = key;
    else h['Authorization'] = 'Bearer ' + key;
    return h;
  }

  // ---------- Gemini adapter ----------
  const gemini = {
    kind: 'gemini',
    baseUrl(p) { return trimSlash(p.baseUrl || GEMINI_BASE); },
    listUrl(p) { return this.baseUrl(p) + '/models?pageSize=1000'; },
    parseModels(json) {
      const list = (json && json.models) || [];
      const out = [];
      for (const m of list) {
        const id = String(m.name || '').replace(/^models\//, '');
        const methods = m.supportedGenerationMethods || [];
        if (!id.startsWith('gemini')) continue;
        if (!methods.includes('generateContent')) continue;
        if (SKIP_RE.test(id) || /latest/.test(id)) continue;
        out.push({ id, label: m.displayName || id, vision: true });
      }
      return sortGemini(out);
    },
    seed() { return GEMINI_SEED.map(id => ({ id, label: id, vision: true, seed: true })); },
    streamUrl(p, model) { return this.baseUrl(p) + '/models/' + encodeURIComponent(model) + ':streamGenerateContent?alt=sse'; },
    buildBody({ system, messages, maxTokens }) {
      const contents = messages.map(m => {
        const parts = [];
        for (const img of (m.images || [])) {
          const d = splitDataUrl(img);
          if (d) parts.push({ inline_data: { mime_type: d.mime, data: d.data } });
        }
        if (m.content) parts.push({ text: m.content });
        if (!parts.length) parts.push({ text: ' ' });
        return { role: m.role === 'assistant' ? 'model' : 'user', parts };
      });
      const body = { contents };
      if (system) body.systemInstruction = { parts: [{ text: system }] };
      if (maxTokens) body.generationConfig = { maxOutputTokens: maxTokens };
      return body;
    },
    /** Parse one SSE data payload. Returns {text, done, block, error}. */
    parseEvent(payload) {
      let j;
      try { j = JSON.parse(payload); } catch { return {}; }
      if (j.error) return { error: j.error };
      const r = {};
      if (j.promptFeedback && j.promptFeedback.blockReason) r.block = j.promptFeedback.blockReason;
      const c = j.candidates && j.candidates[0];
      if (c) {
        const parts = (c.content && c.content.parts) || [];
        r.text = parts.filter(p => typeof p.text === 'string' && !p.thought).map(p => p.text).join('');
        if (c.finishReason) {
          r.done = true;
          if (/SAFETY|BLOCKLIST|PROHIBITED|SPII|RECITATION/.test(c.finishReason)) r.block = c.finishReason;
        }
      }
      return r;
    }
  };

  function geminiRank(id) {
    const tier = /flash-lite/.test(id) ? 0 : /flash/.test(id) ? 1 : /pro/.test(id) ? 2 : 3;
    const v = /gemini-(\d+(?:\.\d+)?)/.exec(id);
    const version = v ? parseFloat(v[1]) : 0;
    const unstable = /(preview|exp|experimental|\d{2}-\d{2,4})/.test(id) ? 1 : 0;
    return { tier, version, unstable };
  }
  function sortGemini(list) {
    return list.slice().sort((a, b) => {
      const A = geminiRank(a.id), B = geminiRank(b.id);
      return A.tier - B.tier || A.unstable - B.unstable || B.version - A.version || a.id.localeCompare(b.id);
    });
  }

  // ---------- OpenAI-compatible adapter ----------
  const VISION_RE = /(vision|gpt-4o|gpt-4\.1|gpt-5|o3|o4|llava|llama-4|gemini|claude|pixtral|-vl|vl-|qwen2\.5-vl|grok-4|mistral-medium|gemma-3)/i;
  const PREFERRED = [/gemini-[\d.]+-flash/i, /gpt-[\w.]*mini/i, /deepseek-(chat|v3)/i, /llama-3\.3-70b/i, /gpt-oss-120b/i, /qwen.*instruct/i, /llama.*instruct/i, /mistral-small/i];
  const openai = {
    kind: 'openai',
    baseUrl(p) { return trimSlash(p.baseUrl); },
    listUrl(p) { return this.baseUrl(p) + '/models'; },
    parseModels(json) {
      const list = (json && (json.data || json.models)) || [];
      const out = [];
      for (const m of list) {
        const id = String(m.id || m.name || '');
        if (!id || SKIP_RE.test(id)) continue;
        const outMods = m.architecture && m.architecture.output_modalities;
        if (outMods && !outMods.includes('text')) continue;
        const inMods = m.architecture && m.architecture.input_modalities;
        const vision = inMods ? inMods.includes('image') : VISION_RE.test(id);
        out.push({ id, label: m.name || id, vision });
      }
      return out;
    },
    /** Pick a small default-enabled set so the chain stays short. */
    defaultEnabled(models, n = 4) {
      const picked = [];
      for (const re of PREFERRED) {
        const m = models.find(x => re.test(x.id) && !picked.includes(x) && !/:free/.test(x.id));
        if (m) picked.push(m);
        if (picked.length >= n) break;
      }
      for (const m of models) { if (picked.length >= n) break; if (!picked.includes(m)) picked.push(m); }
      return picked.map(m => m.id);
    },
    seed() { return []; },
    streamUrl(p) { return this.baseUrl(p) + '/chat/completions'; },
    buildBody({ system, messages, model, maxTokens }) {
      const msgs = [];
      if (system) msgs.push({ role: 'system', content: system });
      for (const m of messages) {
        if (m.images && m.images.length && m.role === 'user') {
          const content = [];
          if (m.content) content.push({ type: 'text', text: m.content });
          for (const img of m.images) content.push({ type: 'image_url', image_url: { url: img } });
          msgs.push({ role: 'user', content });
        } else msgs.push({ role: m.role, content: m.content || '' });
      }
      const body = { model, messages: msgs, stream: true };
      if (maxTokens) body.max_tokens = maxTokens;
      return body;
    },
    parseEvent(payload) {
      if (payload.trim() === '[DONE]') return { done: true };
      let j;
      try { j = JSON.parse(payload); } catch { return {}; }
      if (j.error) return { error: j.error };
      const c = j.choices && j.choices[0];
      if (!c) return {};
      const r = { text: (c.delta && typeof c.delta.content === 'string') ? c.delta.content : '' };
      if (c.finish_reason) {
        r.done = true;
        if (/content_filter|safety/i.test(c.finish_reason)) r.block = c.finish_reason;
        if (c.finish_reason === 'error') r.error = { message: 'Provider reported an error mid-stream' };
      }
      return r;
    }
  };

  const adapters = { gemini, openai };
  function adapterFor(p) { return adapters[p.kind] || openai; }

  G.providers = {
    GEMINI_BASE, GEMINI_SEED, adapters, adapterFor, authHeaders,
    createSSEParser, sortGemini, splitDataUrl,
    defaultProviders() {
      return [
        { id: 'gemini', name: 'Google Gemini', kind: 'gemini', baseUrl: GEMINI_BASE, enabled: true, builtin: true },
        { id: 'openrouter', name: 'OpenRouter', kind: 'openai', baseUrl: 'https://openrouter.ai/api/v1', enabled: false, builtin: true }
      ];
    }
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = G.providers;
})(typeof globalThis !== 'undefined' ? globalThis : this);
