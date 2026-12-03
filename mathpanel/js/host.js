/* Ganita host abstraction.
 * Desktop (WebView2): RPC to the .NET host over chrome.webview messages. Keys stay in .NET (DPAPI);
 *   AI requests are proxied by the host, which adds the auth header itself.
 * Web: localStorage store and direct fetch (keys kept in localStorage; web version is for dev/testing).
 * Both expose the same API so app.js and the shared failover module behave identically.
 */
(function (root) {
  'use strict';
  const G = root.Ganita = root.Ganita || {};
  const wv = root.chrome && root.chrome.webview;
  const IDLE_TIMEOUT = 45000;    // no bytes for 45 s -> timeout
  const CONNECT_TIMEOUT = 30000; // no response headers for 30 s -> timeout

  function mkErr(props) { const e = new Error(props.message || props.kind || 'error'); Object.assign(e, props); if (props.kind === 'abort') e.name = 'AbortError'; return e; }

  // ---------------- Desktop host ----------------
  function desktopHost() {
    let seq = 0;
    const pending = new Map();
    const streams = new Map();
    const listeners = {};
    wv.addEventListener('message', ev => {
      const m = ev.data;
      if (!m) return;
      if (m.sid !== undefined) { const s = streams.get(m.sid); if (s) s(m); return; }
      if (m.ev) { (listeners[m.ev] || []).forEach(f => { try { f(m.d); } catch (e) { console.error(e); } }); return; }
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      if (m.e !== undefined) p.reject(new Error(m.e)); else p.resolve(m.r);
    });
    function call(method, args) {
      return new Promise((resolve, reject) => {
        const id = ++seq;
        pending.set(id, { resolve, reject });
        wv.postMessage({ id, m: method, a: args === undefined ? null : args });
      });
    }
    const transport = {
      send(req) {
        return new Promise((resolve, reject) => {
          const sid = ++seq;
          let headers = null, text = '', timer = null, settled = false;
          const finish = (fn, v) => { if (settled) return; settled = true; clearTimeout(timer); streams.delete(sid); if (req.signal) req.signal.removeEventListener('abort', onAbort); fn(v); };
          const arm = ms => { clearTimeout(timer); timer = setTimeout(() => { wv.postMessage({ m: 'abort', a: { sid } }); finish(reject, mkErr({ timeout: true, kind: 'timeout' })); }, ms); };
          const onAbort = () => { wv.postMessage({ m: 'abort', a: { sid } }); finish(reject, mkErr({ kind: 'abort' })); };
          if (req.signal) { if (req.signal.aborted) return onAbort(); req.signal.addEventListener('abort', onAbort); }
          streams.set(sid, m => {
            if (m.t === 'h') { headers = m; arm(IDLE_TIMEOUT); }
            else if (m.t === 'd') { arm(IDLE_TIMEOUT); if (headers && headers.status >= 200 && headers.status < 300 && req.stream) req.onData(m.d); else text += m.d; }
            else if (m.t === 'end') finish(resolve, { status: headers ? headers.status : 0, retryAfter: headers ? headers.retryAfter : null, text });
            else if (m.t === 'err') finish(reject, mkErr({ kind: m.kind, network: m.kind === 'network', timeout: m.kind === 'timeout', message: m.message }));
          });
          arm(CONNECT_TIMEOUT);
          wv.postMessage({ m: 'http', a: { sid, providerId: req.provider.id, url: req.url, method: req.method, body: req.body ? JSON.stringify(req.body) : null } });
        });
      }
    };
    return {
      desktop: true,
      call,
      on(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); },
      transport
    };
  }

  // ---------------- Web host ----------------
  function webHost() {
    const NS = 'ganita.v1.';
    const ls = root.localStorage;
    const get = (k, d) => { try { const v = ls.getItem(NS + k); return v == null ? d : JSON.parse(v); } catch { return d; } };
    const set = (k, v) => { try { ls.setItem(NS + k, JSON.stringify(v)); } catch (e) { console.warn('storage full', e); } };
    const chats = () => get('chats', []);
    const msgsOf = id => get('m.' + id, []);
    let nextId = get('seq', 1);
    const api = {
      kvGet: ({ key }) => get('kv.' + key, null),
      kvSet: ({ key, value }) => { set('kv.' + key, value); return true; },
      listChats: () => chats().sort((a, b) => b.updated - a.updated),
      createChat: ({ chat }) => { const c = chats(); c.push(chat); set('chats', c); return chat; },
      updateChat: ({ id, fields }) => { const c = chats(); const x = c.find(y => y.id === id); if (x) Object.assign(x, fields); set('chats', c); return true; },
      deleteChat: ({ id }) => { set('chats', chats().filter(c => c.id !== id)); try { ls.removeItem(NS + 'm.' + id); } catch { /* */ } return true; },
      getMessages: ({ chatId, beforeId, limit }) => {
        let all = msgsOf(chatId);
        if (beforeId) all = all.filter(m => m.id < beforeId);
        return limit ? all.slice(-limit) : all;
      },
      addMessage: ({ msg }) => { const all = msgsOf(msg.chatId); msg.id = nextId++; set('seq', nextId); all.push(msg); set('m.' + msg.chatId, all); return msg.id; },
      updateMessage: ({ id, chatId, fields }) => { const all = msgsOf(chatId); const m = all.find(x => x.id === id); if (m) Object.assign(m, fields); set('m.' + chatId, all); return true; },
      deleteMessage: ({ id, chatId }) => { set('m.' + chatId, msgsOf(chatId).filter(m => m.id !== id)); return true; },
      search: ({ q }) => {
        const needle = String(q || '').toLowerCase();
        const out = [];
        for (const c of chats()) {
          let snippet = '';
          if (c.title.toLowerCase().includes(needle)) snippet = c.title;
          else { const m = msgsOf(c.id).find(x => (x.content || '').toLowerCase().includes(needle)); if (m) { const i = m.content.toLowerCase().indexOf(needle); snippet = m.content.slice(Math.max(0, i - 30), i + 60); } }
          if (snippet) out.push({ chatId: c.id, title: c.title, snippet, updated: c.updated });
        }
        return out.sort((a, b) => b.updated - a.updated).slice(0, 50);
      },
      keyStatus: () => { const k = get('keys', {}); const r = {}; for (const id in k) r[id] = !!k[id]; return r; },
      setKey: ({ providerId, key }) => { const k = get('keys', {}); if (key) k[providerId] = key; else delete k[providerId]; set('keys', k); return true; },
      exportChat: ({ markdown, name }) => {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown' }));
        a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        return true;
      },
      openExternal: ({ url }) => { root.open(url, '_blank', 'noopener'); return true; },
      panel: () => null, theme: () => null, setBusy: () => null
    };
    const transport = {
      async send(req) {
        const key = (get('keys', {}))[req.provider.id];
        const ac = new AbortController();
        let timer = null, aborted = false;
        const arm = ms => { clearTimeout(timer); timer = setTimeout(() => ac.abort('timeout'), ms); };
        const onAbort = () => { aborted = true; ac.abort('user'); };
        if (req.signal) { if (req.signal.aborted) throw mkErr({ kind: 'abort' }); req.signal.addEventListener('abort', onAbort); }
        arm(CONNECT_TIMEOUT);
        try {
          const res = await fetch(req.url, { method: req.method, headers: G.providers.authHeaders(req.provider, key), body: req.body ? JSON.stringify(req.body) : undefined, signal: ac.signal });
          const ra = res.headers.get('retry-after');
          const retryAfter = ra && !isNaN(+ra) ? +ra : null;
          if (!res.ok || !req.stream || !res.body) { const text = await res.text(); return { status: res.status, retryAfter, text }; }
          const reader = res.body.getReader();
          const dec = new TextDecoder();
          for (;;) {
            arm(IDLE_TIMEOUT);
            const { done, value } = await reader.read();
            if (done) break;
            req.onData(dec.decode(value, { stream: true }));
          }
          return { status: res.status, retryAfter, text: '' };
        } catch (e) {
          if (aborted) throw mkErr({ kind: 'abort' });
          if (ac.signal.aborted) throw mkErr({ kind: 'timeout', timeout: true });
          throw mkErr({ kind: 'network', network: true, message: String(e && e.message || e) });
        } finally {
          clearTimeout(timer);
          if (req.signal) req.signal.removeEventListener('abort', onAbort);
        }
      }
    };
    return {
      desktop: false,
      call: (m, a) => { try { return Promise.resolve(api[m] ? api[m](a || {}) : null); } catch (e) { return Promise.reject(e); } },
      on() {},
      transport
    };
  }

  G.host = wv ? desktopHost() : webHost();
})(typeof globalThis !== 'undefined' ? globalThis : this);
