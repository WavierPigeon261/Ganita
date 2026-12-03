/* Ganita first-run tour → API key → "About you".
 * Loaded on demand (only for new installs, or from Settings → Help), so returning users pay nothing.
 * Ganita.onboarding.start({ firstRun }) resolves when the user reaches the home screen.
 */
(function () {
  'use strict';
  const G = window.Ganita;
  const A = G.app;
  const S = A.S;
  const esc = G.render.esc;
  const desktop = G.host.desktop;

  // Illustrations: tiny inline SVGs drawn with theme colours (no image files, nothing heavy).
  const ART = {
    welcome: '<svg viewBox="0 0 220 120" aria-hidden="true"><rect x="20" y="14" width="112" height="92" rx="8" class="a-paper"/><path d="M34 34h64M34 50h80M34 66h52M34 82h70" class="a-line"/><rect x="142" y="8" width="62" height="104" rx="9" class="a-panel"/><rect x="150" y="20" width="38" height="8" rx="4" class="a-soft"/><rect x="160" y="36" width="36" height="14" rx="7" class="a-bubble"/><path d="M150 60h44M150 70h36M150 80h40" class="a-line"/><rect x="149" y="94" width="48" height="10" rx="5" class="a-soft"/><circle cx="128" cy="22" r="11" class="a-accent"/><path d="M123 22h10M128 17v10" class="a-ink"/></svg>',
    dock: '<svg viewBox="0 0 220 120" aria-hidden="true"><rect x="14" y="12" width="192" height="96" rx="8" class="a-paper"/><rect x="142" y="12" width="64" height="96" class="a-panel"/><path d="M142 12v96" class="a-accent-line"/><path d="M128 40h-18M116 34l-6 6 6 6" class="a-accent-line"/><rect x="26" y="26" width="70" height="8" rx="4" class="a-soft"/><rect x="26" y="40" width="52" height="8" rx="4" class="a-soft"/><rect x="22" y="76" width="34" height="20" rx="5" class="a-key"/><text x="39" y="90" class="a-keytxt">Ctrl</text><text x="62" y="90" class="a-plus">+</text><rect x="68" y="76" width="30" height="20" rx="5" class="a-key"/><text x="83" y="90" class="a-keytxt">Alt</text><text x="104" y="90" class="a-plus">+</text><rect x="110" y="76" width="24" height="20" rx="5" class="a-key"/><text x="122" y="90" class="a-keytxt">M</text></svg>',
    ask: '<svg viewBox="0 0 220 120" aria-hidden="true"><rect x="16" y="26" width="66" height="70" rx="6" class="a-paper"/><circle cx="66" cy="40" r="5" class="a-soft"/><path d="M26 82l16-18 12 12 8-8 12 14" class="a-line"/><path d="M90 61h22M106 55l6 6-6 6" class="a-accent-line"/><rect x="120" y="12" width="88" height="96" rx="10" class="a-panel"/><rect x="138" y="22" width="62" height="16" rx="8" class="a-bubble"/><text x="169" y="34" class="a-math">x² − 5x + 6</text><text x="164" y="62" class="a-math">(x − 2)(x − 3)</text><text x="164" y="82" class="a-math">x = 2 or 3</text><path d="M130 94h64" class="a-line"/></svg>',
    modes: '<svg viewBox="0 0 220 120" aria-hidden="true"><g><rect x="14" y="24" width="60" height="74" rx="9" class="a-panel"/><circle cx="44" cy="46" r="11" class="a-accent"/><text x="44" y="51" class="a-glyph">?</text><path d="M26 70h36M30 80h28" class="a-line"/></g><g><rect x="80" y="16" width="60" height="88" rx="9" class="a-panel a-raise"/><text x="110" y="44" class="a-glyph2">1·2·3</text><path d="M92 60h36M92 70h30M92 80h34M92 90h24" class="a-line"/></g><g><rect x="146" y="24" width="60" height="74" rx="9" class="a-panel"/><path d="M164 48l7 7 13-14" class="a-accent-line"/><path d="M158 70h36M162 80h28" class="a-line"/></g></svg>',
    history: '<svg viewBox="0 0 220 120" aria-hidden="true"><rect x="20" y="12" width="70" height="96" rx="9" class="a-panel"/><path d="M30 30h44M30 44h50M30 58h40M30 72h46M30 86h36" class="a-line"/><rect x="26" y="38" width="58" height="12" rx="4" class="a-sel"/><rect x="102" y="20" width="100" height="22" rx="11" class="a-bubble"/><text x="152" y="35" class="a-chip">Explain simpler</text><rect x="102" y="50" width="100" height="22" rx="11" class="a-bubble"/><text x="152" y="65" class="a-chip">Another method</text><rect x="102" y="80" width="100" height="22" rx="11" class="a-bubble"/><text x="152" y="95" class="a-chip">Check my working</text></svg>',
    privacy: '<svg viewBox="0 0 220 120" aria-hidden="true"><rect x="70" y="50" width="80" height="58" rx="10" class="a-panel"/><path d="M88 50V38a22 22 0 0144 0v12" class="a-accent-line a-thick"/><circle cx="110" cy="76" r="8" class="a-accent"/><path d="M110 82v12" class="a-accent-line a-thick"/><path d="M28 30l10 10 18-20" class="a-accent-line"/><path d="M164 30l10 10 18-20" class="a-accent-line"/></svg>',
    key: '<svg viewBox="0 0 220 90" aria-hidden="true"><circle cx="70" cy="45" r="22" class="a-accent"/><circle cx="70" cy="45" r="8" class="a-hole"/><path d="M92 45h80v14M150 45v10" class="a-accent-line a-thick"/></svg>',
    you: '<svg viewBox="0 0 220 90" aria-hidden="true"><circle cx="110" cy="32" r="16" class="a-accent"/><path d="M78 84a32 26 0 0164 0" class="a-accent-line a-thick"/></svg>'
  };

  const kbd = k => '<kbd>' + k + '</kbd>';
  const PAGES = [
    { art: 'welcome', title: 'Welcome to Ganita',
      body: '<p>Ganita is your maths tutor, right beside your homework. Ask it anything, from fractions to integrals, and it explains <b>step by step</b> instead of just giving you the answer.</p><p>This quick tour takes about a minute.</p>' },
    { art: 'dock', title: 'Always one key away',
      body: desktop
        ? '<ul><li>Press ' + kbd('Ctrl') + ' + ' + kbd('Alt') + ' + ' + kbd('M') + ' to show or hide Ganita, or click its icon near the clock.</li><li>It sits at the edge of your screen and other windows make room for it. Use the <span class="ob-ico"><svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/></svg></span> button at the top to float it instead.</li><li>Drag the panel\'s inner edge to make it wider or narrower.</li></ul>'
        : '<ul><li>Ganita works right here in your browser.</li><li>The desktop app for Windows docks to the edge of your screen and opens with ' + kbd('Ctrl') + ' + ' + kbd('Alt') + ' + ' + kbd('M') + '.</li></ul>' },
    { art: 'ask', title: 'Ask anything',
      body: '<ul><li>Type your question and press ' + kbd('Enter') + '. Use ' + kbd('Shift') + ' + ' + kbd('Enter') + ' for a new line.</li><li>Stuck on a printed problem? <b>Paste a screenshot</b> (' + kbd('Ctrl') + ' + ' + kbd('V') + ') or drop in a photo, and Ganita reads it.</li><li>Every equation is written out properly, like in a textbook.</li></ul>' },
    { art: 'modes', title: 'Three ways to learn',
      body: '<ul><li><b>Tutor</b>: hints and questions that guide you to the answer yourself.</li><li><b>Solve</b>: a full worked solution with a check at the end.</li><li><b>Quiz</b>: practice problems, one at a time, with marking.</li></ul><p>Switch modes from the menu at the top of the panel.</p>' },
    { art: 'history', title: 'Keep going, keep everything',
      body: '<ul><li>Buttons under each answer: <b>Explain simpler</b>, <b>Show another method</b>, <b>Similar practice problem</b>, <b>Check my working</b>.</li><li>Every chat is saved. Press ' + kbd('Ctrl') + ' + ' + kbd('N') + ' for a new chat and ' + kbd('Ctrl') + ' + ' + kbd('K') + ' to search old ones.</li></ul>' },
    { art: 'privacy', title: 'Private by design',
      body: '<ul><li>No account, no tracking. Your chats stay on this computer.</li><li>Ganita connects straight to the AI you choose, using <b>your own API key</b>. That\'s how it stays free. A Google Gemini key is free and takes about a minute to get.</li></ul>' }
  ];

  let root = null, step = 0, resolveDone = null, opts = {};

  function brand() {
    return '<div class="ob-brand"><div><div class="ob-name">Ganita</div><div class="ob-tag">Your AI maths tutor</div></div><img src="icon.svg" alt="" width="34" height="34"></div>';
  }
  function dots(n, i) {
    let h = '<div class="ob-dots" aria-hidden="true">';
    for (let k = 0; k < n; k++) h += '<span' + (k === i ? ' class="on"' : '') + '></span>';
    return h + '</div>';
  }

  function render(html, focusSel) {
    const card = root.querySelector('.ob-card');
    card.classList.remove('ob-in');
    card.innerHTML = html;
    void card.offsetWidth;                 // restart the fade
    card.classList.add('ob-in');
    const f = focusSel && card.querySelector(focusSel);
    if (f) f.focus();
  }

  // ---------- tour ----------
  function showPage(i) {
    step = i;
    const p = PAGES[i];
    const last = i === PAGES.length - 1;
    render(
      '<div class="ob-top">' + (opts.firstRun || i < PAGES.length - 1 ? '<button class="ob-skip" data-ob="skip">Skip tour</button>' : '<span></span>') + brand() + '</div>' +
      '<div class="ob-art">' + ART[p.art] + '</div>' +
      '<h2 class="ob-title" id="obTitle">' + esc(p.title) + '</h2>' +
      '<div class="ob-body">' + p.body + '</div>' +
      '<div class="ob-foot">' + dots(PAGES.length, i) +
        '<div class="ob-nav">' + (i > 0 ? '<button class="btn" data-ob="back">Back</button>' : '') +
        '<button class="btn primary" data-ob="next">' + (last ? 'Start using Ganita' : 'Next') + '</button></div></div>',
      '[data-ob="next"]');
  }

  // After the tour: key page if there is no key yet, then "About you" on first run, then home.
  function afterTour() {
    if (!Object.values(S.keys).some(Boolean)) showKey();
    else if (opts.firstRun) showYou();
    else finish();
  }

  // ---------- API key ----------
  function showKey(msg, isError) {
    render(
      '<div class="ob-top"><span></span>' + brand() + '</div>' +
      '<div class="ob-art ob-art-sm">' + ART.key + '</div>' +
      '<h2 class="ob-title" id="obTitle">Connect your free AI key</h2>' +
      '<div class="ob-body"><p>Ganita uses <b>your own key</b> to talk to the AI. You only do this once.</p>' +
        '<ol class="ob-steps"><li><a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer">Open Google AI Studio</a> and sign in with a Google account.</li>' +
        '<li>Click <b>Create API key</b>, then copy it.</li><li>Paste it here.</li></ol>' +
        '<label class="ob-label" for="obKey">Gemini API key</label>' +
        '<input id="obKey" class="input ob-input" type="password" autocomplete="off" spellcheck="false" placeholder="Paste your key">' +
        '<div class="ob-msg' + (isError ? ' bad' : '') + '" id="obMsg" role="status">' + (msg ? esc(msg) : '') + '</div>' +
        '<button class="ob-link" data-ob="other">Use a different provider (OpenRouter, Groq…)</button></div>' +
      '<div class="ob-foot"><button class="ob-link" data-ob="later">I\'ll add it later</button>' +
        '<div class="ob-nav"><button class="btn primary" data-ob="savekey">Save &amp; continue</button></div></div>',
      '#obKey');
  }

  async function saveKey() {
    const input = root.querySelector('#obKey');
    const btn = root.querySelector('[data-ob="savekey"]');
    const msg = root.querySelector('#obMsg');
    const key = (input.value || '').trim();
    if (!key) { msg.className = 'ob-msg bad'; msg.textContent = 'Paste your key first.'; input.focus(); return; }
    btn.disabled = true; input.disabled = true;
    msg.className = 'ob-msg'; msg.textContent = 'Checking your key…';
    const gemini = S.providers.find(p => p.id === 'gemini') || G.providers.defaultProviders()[0];
    try {
      await A.call('setKey', { providerId: 'gemini', key });
      S.keys.gemini = true;
      A.router.resetProvider('gemini');
      gemini.enabled = true;
      const fresh = await G.failover.listModels(G.host.transport, gemini);
      const { models } = G.failover.mergeModels(gemini, fresh, gemini.models);
      gemini.models = models; gemini.modelsUpdated = Date.now();
      await A.saveProviders();
      msg.className = 'ob-msg ok'; msg.textContent = '✓ Connected. Your key is saved securely on this computer.';
      setTimeout(() => (opts.firstRun ? showYou() : finish()), 900);
    } catch (err) {
      const rejected = err && (err.kind === 'auth' || err.status === 400 || err.status === 401 || err.status === 403);
      if (rejected) {
        // A key Google rejects is useless: don't keep it.
        await A.call('setKey', { providerId: 'gemini', key: '' });
        S.keys.gemini = false;
        msg.className = 'ob-msg bad';
        msg.textContent = 'That key didn\'t work. Check you copied all of it, then try again.';
      } else {
        // Probably offline or Google is busy: keep the key, it will be used once things work.
        msg.className = 'ob-msg';
        msg.textContent = 'Your key is saved, but Google couldn\'t be reached just now. Ganita will use it as soon as you\'re online.';
        setTimeout(() => (opts.firstRun ? showYou() : finish()), 2200);
      }
      btn.disabled = false; input.disabled = false;
      if (rejected) { input.select(); input.focus(); }
    }
  }

  // ---------- About you ----------
  function showYou() {
    const levels = (S.pools.levels || []).map(l => '<option value="' + esc(l.id) + '"' + (S.settings.level === l.id ? ' selected' : '') + '>' + esc(l.label) + '</option>').join('');
    render(
      '<div class="ob-top"><span></span>' + brand() + '</div>' +
      '<div class="ob-art ob-art-sm">' + ART.you + '</div>' +
      '<h2 class="ob-title" id="obTitle">A little about you</h2>' +
      '<div class="ob-body"><p>Optional. It helps Ganita greet you and pitch explanations at the right level. You can change this any time in Settings.</p>' +
        '<label class="ob-label" for="obName">Your first name</label>' +
        '<input id="obName" class="input ob-input" maxlength="40" autocomplete="given-name" value="' + esc(S.settings.name || '') + '" placeholder="e.g. Asha">' +
        '<label class="ob-label" for="obLevel">My maths level</label>' +
        '<select id="obLevel" class="input ob-input">' + levels + '</select></div>' +
      '<div class="ob-foot"><button class="ob-link" data-ob="youskip">Skip</button>' +
        '<div class="ob-nav"><button class="btn primary" data-ob="yousave">Finish</button></div></div>',
      '#obName');
  }

  async function saveYou() {
    const name = root.querySelector('#obName').value.trim();
    const level = root.querySelector('#obLevel').value;
    S.settings.name = name;
    if (level) S.settings.level = level;
    await A.kvSet('settings', S.settings);
    finish();
  }

  // ---------- open / close ----------
  async function finish() {
    S.settings.onboarded = true;
    await A.kvSet('settings', S.settings);
    if (root) {
      root.classList.add('ob-out');
      const r = root; root = null;
      setTimeout(() => r.remove(), 180);
    }
    document.removeEventListener('keydown', onKey, true);
    A.showWelcome();
    const input = document.getElementById('input');
    if (input) input.focus();
    if (resolveDone) { resolveDone(); resolveDone = null; }
  }

  function onKey(e) {
    if (!root) return;
    // Keep the app's own shortcuts (Ctrl+N, Ctrl+K, Esc) from firing underneath the tour.
    if (e.ctrlKey || e.key === 'Escape') { e.stopPropagation(); if (e.key !== 'Escape') e.preventDefault(); }
    const inField = /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement && document.activeElement.tagName);
    const onButton = /^(BUTTON|A)$/.test(document.activeElement && document.activeElement.tagName);
    if (e.key === 'Enter' && !e.shiftKey && !onButton) {
      const primary = root.querySelector('.ob-nav .btn.primary');
      if (primary && !primary.disabled) { e.preventDefault(); e.stopPropagation(); primary.click(); }
    } else if (!inField && root.querySelector('[data-ob="next"]')) {
      if (e.key === 'ArrowRight') { e.preventDefault(); root.querySelector('[data-ob="next"]').click(); }
      else if (e.key === 'ArrowLeft' && step > 0) { e.preventDefault(); showPage(step - 1); }
    }
  }

  function onClick(e) {
    const b = e.target.closest('[data-ob]');
    if (!b) return;
    switch (b.dataset.ob) {
      case 'next': if (step < PAGES.length - 1) showPage(step + 1); else afterTour(); break;
      case 'back': if (step > 0) showPage(step - 1); break;
      case 'skip': afterTour(); break;
      case 'savekey': saveKey(); break;
      case 'later': opts.firstRun ? showYou() : finish(); break;
      case 'other':
        finish().then(() => G.openSettings && G.openSettings('providers'));
        break;
      case 'youskip': finish(); break;
      case 'yousave': saveYou(); break;
    }
  }

  function start(o) {
    opts = o || {};
    if (root) return Promise.resolve();
    const s = document.getElementById('settings');
    if (s && s.open) s.close();
    root = document.createElement('div');
    root.id = 'onboard';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-labelledby', 'obTitle');
    root.innerHTML = '<div class="ob-card"></div>';
    root.addEventListener('click', onClick);
    document.body.appendChild(root);
    document.addEventListener('keydown', onKey, true);
    showPage(0);
    return new Promise(r => { resolveDone = r; });
  }

  G.onboarding = { start, PAGES };
})();
