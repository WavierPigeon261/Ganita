/* Ganita chat app. Same file runs in the desktop shell (WebView2) and in the browser. */
(function () {
  'use strict';
  const G = window.Ganita;
  const host = G.host;
  const { Router, summarise, listModels, mergeModels } = G.failover;
  const $ = id => document.getElementById(id);
  const esc = G.render.esc;

  const TOPICS = ['Algebra', 'Calculus', 'Geometry', 'Trigonometry', 'Statistics', 'Probability', 'Number theory', 'Other'];
  const PAGE = 50;
  const DAY = 86400000;
  const DEFAULT_SETTINGS = { onboarded: false, name: '', level: 'school', theme: 'system', mode: 'tutor', dock: 'right', startup: false, aiGreetings: true, autoUpdate: true };
  const QUICK = [
    ['Explain simpler', 'Please explain that again more simply, with smaller steps.'],
    ['Show another method', 'Show me a different method to solve this.'],
    ['Similar practice problem', 'Give me a similar practice problem to try myself (don\'t show the answer yet).'],
    ['Check my working', 'I\'ll type my working next. Please check it line by line and tell me where any mistake is.']
  ];
  const ICON = {
    copy: '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 012-2h10"/></svg>',
    regen: '<svg viewBox="0 0 24 24"><path d="M20 11a8 8 0 10-2.3 5.7M20 4v7h-7"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="M5 12l5 5 9-10"/></svg>',
    stop: '<svg viewBox="0 0 24 24"><rect x="7" y="7" width="10" height="10" rx="2"/></svg>',
    send: '<svg viewBox="0 0 24 24"><path d="M12 19V5M5 12l7-7 7 7"/></svg>'
  };

  const S = {
    settings: Object.assign({}, DEFAULT_SETTINGS),
    providers: [], keys: {},
    chats: [], chat: null, msgs: [], hasMore: false,
    streaming: null, images: [], topicFilter: '', searchQ: '',
    pools: { greetings: null, starters: null, levels: [] },
    lastChips: [], queue: []
  };
  G.state = S;

  // ---------- small utils ----------
  const call = (m, a) => host.call(m, a).catch(e => { console.warn('host.' + m, e); return null; });
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  const withTimeout = (p, ms, fallback) => Promise.race([p.catch(() => fallback), new Promise(r => setTimeout(() => r(fallback), ms))]);
  const kvGet = (key, d) => call('kvGet', { key }).then(v => (v == null ? d : v));
  const kvSet = (key, value) => call('kvSet', { key, value });
  function toast(msg) { showNotice(msg, null, 4000); }

  // ---------- router ----------
  const router = new Router({
    transport: host.transport,
    getProviders: () => S.providers.map(p => Object.assign({}, p, { hasKey: !!S.keys[p.id], models: p.models && p.models.length ? p.models : (p.kind === 'gemini' ? G.providers.adapters.gemini.seed() : []) })),
    isOnline: () => navigator.onLine !== false,
    onRefreshNeeded: id => refreshModels({ only: id, force: true }),
    lastGood: { v: null, get() { return this.v; }, set(x) { this.v = x; kvSet('lastGood', x); } }
  });
  G.router = router;

  // ---------- theme ----------
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  function applyTheme() {
    const t = S.settings.theme;
    const dark = t === 'dark' || (t === 'system' && mq.matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    try { localStorage.setItem('ganita.theme', t); } catch { /* */ }
    call('theme', { dark, bg: dark ? '#212121' : '#ffffff', sidebar: dark ? '#171717' : '#f9f9f9' });
  }
  mq.addEventListener('change', () => S.settings.theme === 'system' && applyTheme());

  // ---------- system prompt ----------
  function systemPrompt(mode) {
    const lvl = (S.pools.levels.find(l => l.id === S.settings.level) || { label: S.settings.level }).label;
    const name = S.settings.name ? ` The learner's name is ${S.settings.name.split(/\s+/)[0]}.` : '';
    const base = `You are Ganita, a patient, encouraging maths tutor.${name} The learner's level is: ${lvl}. ` +
      'Pitch explanations and difficulty at that level. Work step by step, one idea per step. ' +
      'Write ALL mathematics in LaTeX: $...$ for inline and $$...$$ for display equations. Never use plain-text maths like x^2 outside LaTeX. ' +
      'Keep answers compact: the app is a narrow side panel. Use short paragraphs, numbered steps and bold for key results. ' +
      'If an image is attached, first state briefly what problem you read from it. ' +
      'Check understanding: when it helps, end with one short question for the learner.';
    const modes = {
      tutor: ' MODE: TUTOR. Guide with hints and leading questions; do not reveal the full final answer straight away. Give the next small step, then ask the learner to try. Reveal the full solution only if they ask or are still stuck after a couple of hints.',
      solve: ' MODE: SOLVE. Give a complete, clearly numbered worked solution with reasons for each step, then state the final answer on its own line in bold, then a one-line check (substitute back or sanity check).',
      quiz: ' MODE: QUIZ. Set ONE practice problem at a time, matched to the level and the topic of the conversation. Never reveal the answer before the learner attempts it. When they answer, mark it clearly (correct / not quite), explain any mistake kindly, then offer the next problem, adjusting difficulty to how they did.'
    };
    return base + (modes[mode] || modes.tutor);
  }

  function detectTopic(text) {
    const t = text.toLowerCase();
    const rules = [
      ['Calculus', /deriv|differentiat|integra|limit|d\/dx|dy\/dx|\\int|\\frac\{d|gradient of a curve|tangent|calculus|series|maclaurin|taylor/],
      ['Trigonometry', /\bsin|\bcos|\btan|trig|radian|soh ?cah|\\theta|angle of elevation/],
      ['Probability', /probab|chance|dice|coin|bayes|random|expected value|odds/],
      ['Statistics', /mean|median|mode\b|standard deviation|variance|histogram|box plot|regression|correlation|p-value|hypothesis|statistic/],
      ['Geometry', /area|perimeter|volume|triangle|circle|polygon|angle|pythag|vector|coordinate|parallel|perpendicular|geometry/],
      ['Number theory', /prime|factor|hcf|gcd|lcm|divisib|modul|irrational|integer|number theory/],
      ['Algebra', /solve|equation|factoris|expand|simplif|quadratic|inequal|\bx\b|algebra|matrix|eigen|polynomial|function/]
    ];
    for (const [topic, re] of rules) if (re.test(t)) return topic;
    return 'Other';
  }

  // ---------- chat list ----------
  function groupLabel(ts) {
    const d0 = new Date(); d0.setHours(0, 0, 0, 0);
    const t0 = d0.getTime();
    if (ts >= t0) return 'Today';
    if (ts >= t0 - DAY) return 'Yesterday';
    if (ts >= t0 - 7 * DAY) return 'Previous 7 days';
    return 'Older';
  }
  async function loadChats() {
    S.chats = (await call('listChats', {})) || [];
    renderChatList();
  }
  function renderChatList() {
    const list = $('chatList');
    if (S.searchQ) return;
    const chats = S.chats.filter(c => !S.topicFilter || c.topic === S.topicFilter);
    if (!chats.length) { list.innerHTML = '<div class="empty">' + (S.topicFilter ? 'No chats with this topic yet.' : 'Your chats will appear here.') + '</div>'; return; }
    let html = '', last = '';
    for (const c of chats.slice(0, 300)) {
      const g = groupLabel(c.updated);
      if (g !== last) { html += '<h3>' + g + '</h3>'; last = g; }
      html += '<button class="chat-item' + (S.chat && S.chat.id === c.id ? ' active' : '') + '" data-id="' + esc(c.id) + '"><span class="t">' + esc(c.title) + '</span>' + (c.topic && c.topic !== 'Other' ? '<span class="tag">' + esc(c.topic) + '</span>' : '') + '</button>';
    }
    list.innerHTML = html;
  }
  const runSearch = debounce(async q => {
    S.searchQ = q.trim();
    if (!S.searchQ) { renderChatList(); return; }
    const res = (await call('search', { q: S.searchQ })) || [];
    if (S.searchQ !== q.trim()) return;
    $('chatList').innerHTML = res.length ? res.map(r => '<button class="chat-item result" data-id="' + esc(r.chatId) + '"><span class="t">' + esc(r.title) + '</span><span class="snip">' + esc(r.snippet || '') + '</span></button>').join('') : '<div class="empty">No matches.</div>';
  }, 180);

  // ---------- open / new chat ----------
  async function openChat(id) {
    if (S.streaming) stop();
    const c = S.chats.find(x => x.id === id);
    if (!c) return;
    S.chat = c;
    S.msgs = (await call('getMessages', { chatId: id, limit: PAGE })) || [];
    S.hasMore = S.msgs.length >= PAGE;
    renderThread();
    renderChatList();
    closeDrawer();
    if (S.queue.some(q => q.chatId === id)) showWaiting(true);
  }
  function newChat() {
    if (S.streaming) stop();
    S.chat = null; S.msgs = []; S.hasMore = false;
    renderThread();
    renderChatList();
    closeDrawer();
    $('input').focus();
  }

  // ---------- rendering the thread ----------
  function syncHeader() {
    $('chatTitle').textContent = S.chat ? S.chat.title : 'Ganita';
    $('modeSel').value = (S.chat && S.chat.mode) || S.settings.mode;
    document.title = (S.chat ? S.chat.title + ' – ' : '') + 'Ganita – Your AI maths tutor';
    const mode = $('modeSel').value;
    $('ctx').textContent = mode[0].toUpperCase() + mode.slice(1) + (S.chat && S.chat.topic && S.chat.topic !== 'Other' ? ' · ' + S.chat.topic : '');
  }
  function renderThread() {
    syncHeader();
    const thread = $('thread');
    thread.textContent = '';
    if (!S.chat || !S.msgs.length) { showWelcome(); return; }
    $('welcome').hidden = true;
    const frag = document.createDocumentFragment();
    if (S.hasMore) frag.appendChild(loadMoreBtn());
    for (const m of S.msgs) frag.appendChild(msgEl(m));
    thread.appendChild(frag);
    scrollBottom(true);
  }
  function loadMoreBtn() {
    const b = document.createElement('button');
    b.className = 'load-more'; b.textContent = 'Load earlier messages'; b.onclick = loadEarlier;
    return b;
  }
  async function loadEarlier() {
    if (!S.chat || !S.hasMore || !S.msgs.length) return;
    const older = (await call('getMessages', { chatId: S.chat.id, beforeId: S.msgs[0].id, limit: PAGE })) || [];
    S.hasMore = older.length >= PAGE;
    S.msgs = older.concat(S.msgs);
    const sc = $('scroller');
    const prevH = sc.scrollHeight;
    const thread = $('thread');
    const btn = thread.querySelector('.load-more');
    if (btn) btn.remove();
    const frag = document.createDocumentFragment();
    if (S.hasMore) frag.appendChild(loadMoreBtn());
    for (const m of older) frag.appendChild(msgEl(m));
    thread.insertBefore(frag, thread.firstChild);
    sc.scrollTop += sc.scrollHeight - prevH;
  }
  function msgEl(m) {
    const el = document.createElement('div');
    el.dataset.id = m.id || '';
    if (m.role === 'user') {
      el.className = 'msg user';
      let imgs = '';
      if (m.images && m.images.length) imgs = '<div class="imgs">' + m.images.map(src => '<img alt="Attached image" src="' + esc(src) + '">').join('') + '</div>';
      el.innerHTML = imgs + (m.content ? '<div class="bubble">' + esc(m.content) + '</div>' : '');
    } else {
      el.className = 'msg ai';
      el.innerHTML = '<div class="md">' + G.render.markdown(m.content) + (m.stopped ? '<p class="status">(stopped)</p>' : '') + '</div>';
      el.appendChild(metaEl(m));
    }
    return el;
  }
  function metaEl(m) {
    const wrap = document.createDocumentFragment();
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.innerHTML = (m.model ? '<span class="by">answered by ' + esc(m.model) + '</span>' : '') +
      '<button class="icon-btn" data-act="copy" title="Copy">' + ICON.copy + '</button>' +
      '<button class="icon-btn" data-act="regen" title="Regenerate">' + ICON.regen + '</button>';
    const qa = document.createElement('div');
    qa.className = 'qa';
    qa.innerHTML = QUICK.map(([label], i) => '<button data-q="' + i + '">' + label + '</button>').join('');
    wrap.appendChild(meta); wrap.appendChild(qa);
    return wrap;
  }
  function nearBottom() { const s = $('scroller'); return s.scrollHeight - s.scrollTop - s.clientHeight < 80; }
  function scrollBottom(force) { const s = $('scroller'); if (force || nearBottom()) s.scrollTop = s.scrollHeight; }

  // ---------- welcome ----------
  async function showWelcome() {
    const w = $('welcome');
    try {
      const recent = await withTimeout(kvGet('greet.recent', []), 250, []);
      const extra = await withTimeout(kvGet('greet.ai', []), 150, []);
      const g = G.greetings.pickGreeting({ pool: S.pools.greetings, extra, recent: Array.isArray(recent) ? recent : [], name: S.settings.name, hour: new Date().getHours() });
      if (S.chat && S.msgs.length) return; // user moved on meanwhile
      $('greeting').textContent = g.text;
      kvSet('greet.recent', g.recent);
      const chips = G.greetings.pickStarters({ pool: S.pools.starters, level: S.settings.level, n: 4, previous: S.lastChips });
      S.lastChips = chips.map(c => c.text);
      $('chips').innerHTML = chips.map(c => '<button class="chip" data-text="' + esc(c.text) + '"><b>' + esc(c.topic) + '</b>' + esc(c.text) + '</button>').join('');
    } catch (e) {
      $('greeting').textContent = 'What are we solving today?';
    }
    w.hidden = false;
    // restart the fade
    w.style.animation = 'none'; void w.offsetWidth; w.style.animation = '';
  }

  // ---------- notices ----------
  let noticeTimer;
  function showNotice(text, action, ms) {
    const n = $('notice');
    n.innerHTML = '<p>' + esc(text) + '</p>' + (action ? '<button data-n="act">' + esc(action.label) + '</button>' : '') + '<button data-n="x" aria-label="Dismiss">✕</button>';
    n.hidden = false;
    n.onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.n === 'act') action.run(); n.hidden = true; };
    clearTimeout(noticeTimer);
    if (ms) noticeTimer = setTimeout(() => { n.hidden = true; }, ms);
  }

  // ---------- sending ----------
  async function ensureChat(firstText) {
    if (S.chat) return S.chat;
    const now = Date.now();
    const title = (firstText || 'Image problem').replace(/\s+/g, ' ').trim().slice(0, 48) || 'New chat';
    const chat = { id: uid(), title, topic: detectTopic(firstText || ''), mode: $('modeSel').value, created: now, updated: now };
    await call('createChat', { chat });
    S.chat = chat; S.msgs = [];
    S.chats.unshift(chat);
    $('welcome').hidden = true;
    renderChatList();
    syncHeader();
    return chat;
  }

  async function send(text, opts = {}) {
    text = (text || '').trim();
    const images = opts.images || [];
    if (!text && !images.length) return;
    if (S.streaming) return;
    const chat = await ensureChat(text);
    const msg = { chatId: chat.id, role: 'user', content: text, images, created: Date.now() };
    msg.id = await call('addMessage', { msg });
    S.msgs.push(msg);
    $('thread').appendChild(msgEl(msg));
    scrollBottom(true);
    touchChat();
    await runAssistant();
  }

  function touchChat(fields) {
    if (!S.chat) return;
    S.chat.updated = Date.now();
    Object.assign(S.chat, fields || {});
    call('updateChat', { id: S.chat.id, fields: Object.assign({ updated: S.chat.updated }, fields || {}) });
    S.chats = [S.chat].concat(S.chats.filter(c => c.id !== S.chat.id));
    renderChatList();
  }

  async function fullHistory() {
    // Always resend the full conversation (not just the 50 loaded rows).
    let all = S.msgs;
    if (S.hasMore) all = (await call('getMessages', { chatId: S.chat.id })) || S.msgs;
    const out = [];
    let chars = 0;
    for (let i = all.length - 1; i >= 0; i--) {
      const m = all[i];
      if (!m.content && !(m.images && m.images.length)) continue;
      chars += (m.content || '').length;
      if (chars > 400000 && out.length > 4) break; // hard safety cap for gigantic chats
      out.unshift({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content || '', images: m.images });
    }
    return out;
  }

  async function runAssistant(opts = {}) {
    const chat = S.chat;
    const messages = await fullHistory();
    const needVision = messages.some(m => m.images && m.images.length);
    const el = document.createElement('div');
    el.className = 'msg ai';
    el.innerHTML = '<div class="md"><span class="thinking"></span></div>';
    $('thread').appendChild(el);
    scrollBottom(true);
    const md = el.firstChild;
    const ac = new AbortController();
    const st = S.streaming = { ac, el, text: opts.resumeText || '', chatId: chat.id };
    setBusy(true);

    // rAF-batched streaming render: only this last message is touched, at most every ~60 ms.
    let raf = 0, lastPaint = 0;
    const paint = (ts) => {
      raf = 0;
      if (ts - lastPaint < 60) { raf = requestAnimationFrame(paint); return; }
      lastPaint = ts;
      const stick = nearBottom();
      md.innerHTML = G.render.markdown(st.text);
      if (stick) scrollBottom(true);
    };
    if (st.text) md.innerHTML = G.render.markdown(st.text);
    try {
      const res = await router.run({
        messages, system: systemPrompt((chat && chat.mode) || $('modeSel').value), needVision, signal: ac.signal, resumeText: opts.resumeText,
        onText: full => { st.text = full; if (!raf) raf = requestAnimationFrame(paint); },
        onNotice: n => {
          if (n.type === 'auth') showNotice(n.message, { label: 'Open settings', run: () => G.openSettings && G.openSettings('providers') });
          else toast(n.message);
        }
      });
      if (raf) cancelAnimationFrame(raf);
      const msg = { chatId: chat.id, role: 'assistant', content: res.text, model: res.model, provider: res.providerName, created: Date.now() };
      msg.id = await call('addMessage', { msg });
      if (S.chat && S.chat.id === chat.id) {
        S.msgs.push(msg);
        el.replaceWith(msgEl(msg));
        scrollBottom();
      }
      dequeue(chat.id);
      touchChat();
    } catch (err) {
      if (raf) cancelAnimationFrame(raf);
      const partial = err.partial || st.text;
      if (err.name === 'AbortError') {
        if (partial) {
          const msg = { chatId: chat.id, role: 'assistant', content: partial, stopped: true, created: Date.now() };
          msg.id = await call('addMessage', { msg });
          S.msgs.push(msg);
          el.replaceWith(msgEl(msg));
        } else el.remove();
      } else if (err.name === 'OfflineError') {
        el.innerHTML = '<div class="md">' + (partial ? G.render.markdown(partial) : '') + '</div><p class="status waiting">Waiting for connection… your message will be sent automatically.</p>';
        enqueue(chat.id, partial);
      } else {
        renderError(el, err, partial);
      }
    } finally {
      if (S.streaming === st) S.streaming = null;
      setBusy(false);
    }
  }

  function renderError(el, err, partial) {
    const isSafety = err.name === 'SafetyError';
    const lines = summarise(err.failures || []);
    const noKey = !Object.values(S.keys).some(Boolean);
    const title = isSafety ? 'This request was blocked' : noKey ? 'Add an API key to start' : 'Couldn\'t get an answer';
    const body = isSafety ? esc(err.message) : noKey ? 'Ganita needs a free Google Gemini API key (or another provider). Add it in Settings → Providers.' :
      'Every model and provider failed. Your message is saved; try again in a moment.';
    el.innerHTML = (partial ? '<div class="md">' + G.render.markdown(partial) + '</div>' : '') +
      '<div class="err-card"><h4>' + title + '</h4><div>' + body + '</div>' +
      (lines.length && !noKey ? '<ul>' + lines.map(l => '<li>' + esc(l) + '</li>').join('') + '</ul>' : '') +
      '<div class="row" style="margin-top:10px"><button class="btn primary" data-act="retry">Retry</button><button class="btn" data-act="settings">Settings</button></div></div>';
    el.classList.add('error');
  }

  function stop() { if (S.streaming) S.streaming.ac.abort(); }

  function setBusy(b) {
    const btn = $('sendBtn');
    btn.classList.toggle('stop', b);
    btn.innerHTML = b ? ICON.stop : ICON.send;
    btn.title = b ? 'Stop (Esc)' : 'Send (Enter)';
    btn.setAttribute('aria-label', b ? 'Stop' : 'Send');
    updateSendState();
    call('setBusy', { busy: b });
  }
  function updateSendState() {
    $('sendBtn').disabled = !S.streaming && !$('input').value.trim() && !S.images.length;
  }

  async function regenerate() {
    if (S.streaming || !S.chat) return;
    const thread = $('thread');
    const lastEl = thread.lastElementChild;
    const last = S.msgs[S.msgs.length - 1];
    if (last && last.role === 'assistant') {
      await call('deleteMessage', { id: last.id, chatId: S.chat.id });
      S.msgs.pop();
    }
    if (lastEl && lastEl.classList.contains('ai')) lastEl.remove();
    if (!S.msgs.length) return;
    await runAssistant();
  }

  // ---------- offline queue ----------
  function enqueue(chatId, partial) {
    S.queue = S.queue.filter(q => q.chatId !== chatId).concat([{ chatId, partial: partial || '' }]);
    kvSet('queue', S.queue);
  }
  function dequeue(chatId) {
    if (!S.queue.some(q => q.chatId === chatId)) return;
    S.queue = S.queue.filter(q => q.chatId !== chatId);
    kvSet('queue', S.queue);
  }
  function showWaiting(on) {
    if (!on) return;
    if ($('thread').querySelector('.waiting')) return;
    const el = document.createElement('div');
    el.className = 'msg ai';
    el.innerHTML = '<p class="status waiting">Waiting for connection… your message will be sent automatically.</p>';
    $('thread').appendChild(el);
  }
  let queueBusy = false;
  async function processQueue() {
    if (queueBusy || !S.queue.length || S.streaming || navigator.onLine === false) return;
    queueBusy = true;
    try {
      const item = S.queue[0];
      if (!S.chat || S.chat.id !== item.chatId) await openChat(item.chatId);
      if (!S.chat || S.chat.id !== item.chatId) { dequeue(item.chatId); return; }
      const w = $('thread').querySelector('.waiting');
      if (w) w.closest('.msg').remove();
      await runAssistant({ resumeText: item.partial });
    } finally { queueBusy = false; }
  }
  window.addEventListener('online', () => setTimeout(processQueue, 500));
  setInterval(() => { if (S.queue.length) processQueue(); }, 20000);

  // ---------- images ----------
  async function addImageFiles(files) {
    for (const f of files) {
      if (!f || !/^image\//.test(f.type)) continue;
      if (S.images.length >= 4) { toast('Up to 4 images per message.'); break; }
      try { S.images.push(await compressImage(f)); } catch { toast('Could not read that image.'); }
    }
    renderAttachments();
  }
  async function compressImage(file, max = 1280, q = 0.82) {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close && bmp.close();
    const url = c.toDataURL('image/jpeg', q);
    c.width = c.height = 0;
    return url;
  }
  function renderAttachments() {
    const a = $('attachments');
    a.hidden = !S.images.length;
    a.innerHTML = S.images.map((src, i) => '<div class="att"><img src="' + src + '" alt="Attached image"><button type="button" data-rm="' + i + '" aria-label="Remove">×</button></div>').join('');
    updateSendState();
  }

  // ---------- export ----------
  async function exportChat() {
    if (!S.chat) return;
    const all = (await call('getMessages', { chatId: S.chat.id })) || S.msgs;
    let md = '# ' + S.chat.title + '\n\n_Exported from Ganita, ' + new Date().toLocaleString() + '_\n\n';
    for (const m of all) {
      md += (m.role === 'user' ? '## You\n\n' : '## Ganita' + (m.model ? ' (' + m.model + ')' : '') + '\n\n') + (m.images && m.images.length ? '_[' + m.images.length + ' image(s) attached]_\n\n' : '') + (m.content || '') + '\n\n';
    }
    const name = S.chat.title.replace(/[^\w\- ]+/g, '').trim().slice(0, 60) || 'ganita-chat';
    const ok = await call('exportChat', { markdown: md, name: name + '.md' });
    if (ok) toast('Chat exported.');
  }

  // ---------- prompt dialog ----------
  function ask(title, value) {
    return new Promise(resolve => {
      const d = $('prompt');
      d.innerHTML = '<form method="dialog"><div class="dlg-head"><h2>' + esc(title) + '</h2></div><div class="dlg-body"><input class="input" style="width:100%" id="askInput" maxlength="120"><div class="row" style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px"><button class="btn" value="cancel">Cancel</button><button class="btn primary" value="ok">Save</button></div></div></form>';
      const inp = d.querySelector('#askInput');
      inp.value = value || '';
      d.onclose = () => resolve(d.returnValue === 'ok' ? inp.value.trim() : null);
      d.showModal();
      inp.select();
    });
  }
  function confirmBox(title, text) {
    return new Promise(resolve => {
      const d = $('prompt');
      d.innerHTML = '<form method="dialog"><div class="dlg-head"><h2>' + esc(title) + '</h2></div><div class="dlg-body"><p>' + esc(text) + '</p><div style="display:flex;gap:8px;justify-content:flex-end"><button class="btn" value="cancel">Cancel</button><button class="btn primary" value="ok">Delete</button></div></div></form>';
      d.onclose = () => resolve(d.returnValue === 'ok');
      d.showModal();
    });
  }

  // ---------- models ----------
  let refreshing = null;
  async function refreshModels({ only, force } = {}) {
    if (refreshing) return refreshing;
    refreshing = (async () => {
      const last = await kvGet('models.refreshed', 0);
      if (!force && Date.now() - last < DAY) return;
      if (navigator.onLine === false) return;
      let changed = false;
      for (const p of S.providers) {
        if (only && p.id !== only) continue;
        if (p.enabled === false || !S.keys[p.id]) continue;
        try {
          const fresh = await listModels(host.transport, p);
          if (!fresh.length) continue;
          const { models } = mergeModels(p, fresh, p.models);
          p.models = models; p.modelsUpdated = Date.now(); changed = true;
        } catch (e) { /* keep cached / seed list */ }
      }
      if (changed) await saveProviders();
      if (!only) await kvSet('models.refreshed', Date.now());
    })().finally(() => { refreshing = null; });
    return refreshing;
  }
  async function saveProviders() { await kvSet('providers', S.providers); }

  // ---------- AI greetings (background, silent) ----------
  async function maybeAiGreetings() {
    try {
      if (!S.settings.aiGreetings || navigator.onLine === false) return;
      if (!Object.values(S.keys).some(Boolean)) return;
      const last = await kvGet('greet.ai.last', 0);
      if (Date.now() - last < DAY) return;
      await kvSet('greet.ai.last', Date.now());
      const ac = new AbortController();
      setTimeout(() => ac.abort(), 60000);
      // Separate router instance: shares no cooldown noise with the chat and never shows notices.
      const r = new Router({ transport: host.transport, getProviders: router.getProviders, isOnline: router.isOnline, lastGood: { get: () => null, set() {} } });
      r.cooldowns = router.cooldowns; r.removed = router.removed; r.authFailed = router.authFailed;
      const res = await r.complete({ messages: [{ role: 'user', content: G.greetings.AI_PROMPT }], maxTokens: 800, signal: ac.signal });
      const existing = (S.pools.greetings || []).concat((await kvGet('greet.ai', [])).map(t => ({ t })));
      const valid = G.greetings.validateAiGreetings(res.text, existing);
      if (valid.length) {
        const merged = (await kvGet('greet.ai', [])).concat(valid).slice(-120);
        await kvSet('greet.ai', merged);
      }
    } catch { /* silent by design */ }
  }

  // ---------- updates (desktop) ----------
  S.update = null;
  let updateNoticeFor = null;
  function onUpdate(st) {
    S.update = st;
    if (G.onUpdateStatus) G.onUpdateStatus(st);
    if (st && st.state === 'ready' && st.newVersion && updateNoticeFor !== st.newVersion) {
      updateNoticeFor = st.newVersion;
      showNotice('Ganita ' + st.newVersion + ' is ready to install.', { label: 'Restart now', run: () => call('updateApply', {}) });
    }
  }
  async function maybeCheckUpdates(force) {
    try {
      if (!host.desktop || (!force && S.settings.autoUpdate === false) || navigator.onLine === false) return;
      if (!force) {
        const last = await kvGet('update.last', 0);
        if (Date.now() - last < DAY) return;
      }
      await kvSet('update.last', Date.now());
      await call('updateCheck', {});
    } catch { /* silent: updates must never bother the user */ }
  }

  // ---------- drawer ----------
  function openDrawer() { document.body.classList.add('sb-open'); $('scrim').hidden = false; }
  function closeDrawer() { document.body.classList.remove('sb-open'); $('scrim').hidden = true; }

  // ---------- events ----------
  function bind() {
    const input = $('input');
    const autosize = () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, window.innerHeight * 0.4) + 'px'; };
    input.addEventListener('input', () => { autosize(); updateSendState(); });
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('composer').requestSubmit(); }
    });
    $('composer').addEventListener('submit', e => {
      e.preventDefault();
      if (S.streaming) { stop(); return; }
      const text = input.value;
      const images = S.images.slice();
      if (!text.trim() && !images.length) return;
      input.value = ''; S.images = []; renderAttachments(); autosize();
      send(text, { images });
    });
    input.addEventListener('paste', e => {
      const files = [...(e.clipboardData && e.clipboardData.items || [])].filter(i => i.kind === 'file' && /^image\//.test(i.type)).map(i => i.getAsFile());
      if (files.length) { e.preventDefault(); addImageFiles(files); }
    });
    $('attachBtn').onclick = () => $('fileInput').click();
    $('fileInput').onchange = e => { addImageFiles([...e.target.files]); e.target.value = ''; };
    $('attachments').onclick = e => { const b = e.target.closest('[data-rm]'); if (b) { S.images.splice(+b.dataset.rm, 1); renderAttachments(); } };
    let dragDepth = 0;
    const main = $('main');
    main.addEventListener('dragenter', e => { if ([...e.dataTransfer.types].includes('Files')) { dragDepth++; $('dropHint').hidden = false; } });
    main.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('dropHint').hidden = true; } });
    main.addEventListener('dragover', e => e.preventDefault());
    main.addEventListener('drop', e => { e.preventDefault(); dragDepth = 0; $('dropHint').hidden = true; addImageFiles([...e.dataTransfer.files]); });

    $('newChat').onclick = newChat;
    $('chatList').onclick = e => { const b = e.target.closest('.chat-item'); if (b) openChat(b.dataset.id); };
    $('search').addEventListener('input', e => runSearch(e.target.value));
    $('search').addEventListener('keydown', e => { if (e.key === 'Escape') { e.target.value = ''; runSearch(''); e.target.blur(); } });
    $('topicFilter').onchange = e => { S.topicFilter = e.target.value; renderChatList(); };
    $('sbOpen').onclick = openDrawer;
    $('sbClose').onclick = closeDrawer;
    $('scrim').onclick = closeDrawer;
    $('openSettings').onclick = () => { closeDrawer(); G.openSettings && G.openSettings(); };

    $('modeSel').onchange = e => {
      if (S.chat) touchChat({ mode: e.target.value });
      else { S.settings.mode = e.target.value; kvSet('settings', S.settings); }
      syncHeader();
    };
    $('moreBtn').onclick = e => {
      e.stopPropagation();
      const m = $('menu');
      if (!S.chat) { toast('Start a chat first.'); return; }
      $('topicSel').value = S.chat.topic || 'Other';
      m.hidden = !m.hidden;
    };
    document.addEventListener('click', e => { if (!e.target.closest('#menu')) $('menu').hidden = true; });
    $('topicSel').onchange = e => { touchChat({ topic: e.target.value }); syncHeader(); };
    $('menu').addEventListener('click', async e => {
      const b = e.target.closest('button[data-act]');
      if (!b || !S.chat) return;
      $('menu').hidden = true;
      if (b.dataset.act === 'rename') {
        const t = await ask('Rename chat', S.chat.title);
        if (t) { touchChat({ title: t }); syncHeader(); }
      } else if (b.dataset.act === 'export') exportChat();
      else if (b.dataset.act === 'delete') {
        if (await confirmBox('Delete chat?', 'This permanently deletes "' + S.chat.title + '" and its messages.')) {
          const id = S.chat.id;
          await call('deleteChat', { id });
          dequeue(id);
          S.chats = S.chats.filter(c => c.id !== id);
          newChat();
        }
      }
    });
    $('dockBtn').onclick = () => call('panel', { action: 'toggleDock' });
    $('hideBtn').onclick = () => call('panel', { action: 'hide' });

    $('chips').onclick = e => { const c = e.target.closest('.chip'); if (c) send(c.dataset.text); };
    $('thread').addEventListener('click', async e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.classList.contains('copy-code')) {
        const code = b.closest('.code').querySelector('code').textContent;
        copyText(code, b);
        return;
      }
      const msgDiv = b.closest('.msg');
      if (b.dataset.act === 'copy') {
        const m = S.msgs.find(x => String(x.id) === msgDiv.dataset.id);
        if (m) copyText(m.content, b);
      } else if (b.dataset.act === 'regen') {
        if (msgDiv !== $('thread').lastElementChild) { toast('Only the latest answer can be regenerated.'); return; }
        regenerate();
      } else if (b.dataset.act === 'retry') {
        msgDiv.remove();
        runAssistant();
      } else if (b.dataset.act === 'settings') G.openSettings && G.openSettings('providers');
      else if (b.dataset.q !== undefined) {
        const [, prompt] = QUICK[+b.dataset.q];
        if (+b.dataset.q === 3) { $('input').value = 'Please check my working:\n'; $('input').focus(); autosize(); updateSendState(); }
        else send(prompt);
      }
    });
    $('scroller').addEventListener('scroll', () => { if ($('scroller').scrollTop < 40 && S.hasMore && !loadEarlier.busy) { loadEarlier.busy = true; loadEarlier().finally(() => { loadEarlier.busy = false; }); } }, { passive: true });

    document.addEventListener('keydown', e => {
      if (e.ctrlKey && !e.shiftKey && !e.altKey && (e.key === 'n' || e.key === 'N')) { e.preventDefault(); newChat(); }
      else if (e.ctrlKey && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); openDrawer(); $('search').focus(); $('search').select(); }
      else if (e.key === 'Escape') { if (S.streaming) stop(); else closeDrawer(); }
    });
    // External links open in the default browser.
    document.addEventListener('click', e => {
      const a = e.target.closest('a[href]');
      if (!a || !/^https?:|^mailto:/.test(a.getAttribute('href'))) return;
      e.preventDefault();
      call('openExternal', { url: a.href });
    });
  }
  function copyText(text, btn) {
    const done = () => { const old = btn.innerHTML; if (btn.classList.contains('copy-code')) { btn.textContent = 'Copied'; setTimeout(() => { btn.textContent = 'Copy'; }, 1200); } else { btn.innerHTML = ICON.check; setTimeout(() => { btn.innerHTML = old; }, 1200); } };
    (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(done).catch(() => call('copy', { text }).then(done));
  }

  // ---------- init ----------
  async function loadPools() {
    const fetchJson = url => fetch(url).then(r => r.json());
    const [g, s] = await Promise.all([
      withTimeout(fetchJson('data/greetings.json'), 400, null),
      withTimeout(fetchJson('data/starters.json'), 400, null)
    ]);
    S.pools.greetings = (g && g.greetings) || G.greetings.FALLBACK;
    S.pools.starters = (s && s.starters) || G.greetings.FALLBACK_CHIPS;
    S.pools.levels = (s && s.levels) || [{ id: 'beginner', label: 'Beginner' }, { id: 'school', label: 'School' }, { id: 'advanced', label: 'Advanced' }, { id: 'university', label: 'University' }];
  }

  async function loadConfig() {
    const [settings, providers, keys, lastGood, queue] = await Promise.all([
      kvGet('settings', null), kvGet('providers', null), call('keyStatus', {}), kvGet('lastGood', null), kvGet('queue', [])
    ]);
    S.settings = Object.assign({}, DEFAULT_SETTINGS, settings || {});
    const defs = G.providers.defaultProviders();
    S.providers = Array.isArray(providers) && providers.length ? providers : defs;
    for (const d of defs) if (!S.providers.some(p => p.id === d.id)) S.providers.push(d);
    S.keys = keys || {};
    router.lastGood.v = lastGood;
    S.queue = Array.isArray(queue) ? queue : [];
  }
  // ---------- first-run tour (loaded on demand) ----------
  let tourScript = null;
  function loadTour() {
    if (G.onboarding) return Promise.resolve();
    if (!tourScript) tourScript = new Promise((resolve, reject) => {
      const sc = document.createElement('script');
      sc.src = 'js/onboarding.js';
      sc.onload = resolve;
      sc.onerror = () => { tourScript = null; reject(new Error('tour failed to load')); };
      document.head.appendChild(sc);
    });
    return tourScript;
  }
  G.openTour = async (o) => {
    try { await loadTour(); return G.onboarding.start(o || {}); }
    catch (e) { console.warn(e); }
  };
  async function maybeOnboard() {
    if (S.settings.onboarded) return;
    // People updating from an older version already know Ganita: don't interrupt them.
    if (S.chats.length || Object.values(S.keys).some(Boolean)) {
      S.settings.onboarded = true;
      kvSet('settings', S.settings);
      return;
    }
    G.openTour({ firstRun: true });
  }

  G.reloadConfig = async () => { await loadConfig(); applyTheme(); syncHeader(); };
  G.app = { checkUpdates: () => maybeCheckUpdates(true), send, newChat, openChat, loadChats, refreshModels, saveProviders, applyTheme, showWelcome, toast, kvSet, kvGet, call, router, S };

  async function init() {
    bind();
    for (const sel of [$('topicFilter'), $('topicSel')]) sel.insertAdjacentHTML('beforeend', TOPICS.map(t => '<option>' + t + '</option>').join(''));
    await Promise.all([loadPools(), withTimeout(loadConfig(), 1500, null)]);
    applyTheme();
    renderThread();
    await loadChats();
    $('input').focus();
    maybeOnboard();
    const setPanel = d => { document.documentElement.classList.toggle('floating', !!(d && d.floating)); document.body.classList.toggle('floating', !!(d && d.floating)); };
    if (host.desktop) host.on('panel', setPanel);
    if (host.desktop) host.on('shown', () => { if (!S.chat) showWelcome(); $('input').focus(); processQueue(); });
    if (host.desktop) host.on('toast', msg => showNotice(String(msg), null, 8000));
    if (host.desktop) host.on('update', onUpdate);
    if (host.desktop) call('ready', {}).then(setPanel);
    // Background jobs: never block the UI.
    setTimeout(async () => {
      await refreshModels().catch(() => {});
      processQueue();
      maybeAiGreetings();
    }, 2500);
    setInterval(() => { refreshModels().catch(() => {}); maybeAiGreetings(); maybeCheckUpdates(); }, 60 * 60000);
    if (host.desktop) {
      call('updateStatus', {}).then(st => { if (st) onUpdate(st); });
      setTimeout(maybeCheckUpdates, 60000); // a minute after start: never slows startup
    }
  }
  init();
})();
