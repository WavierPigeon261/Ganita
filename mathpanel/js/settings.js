/* Settings dialog: profile, appearance, panel, providers (keys, test, models). */
(function () {
  'use strict';
  const G = window.Ganita;
  const A = G.app;
  const S = A.S;
  const esc = G.render.esc;
  const host = G.host;
  const dlg = document.getElementById('settings');
  const results = {};

  function provCard(p, i) {
    const has = !!S.keys[p.id];
    const models = (p.models && p.models.length) ? p.models : (p.kind === 'gemini' ? G.providers.adapters.gemini.seed() : []);
    const res = results[p.id];
    return '<div class="prov" data-pid="' + esc(p.id) + '">' +
      '<div class="prov-h"><b>' + esc(p.name) + (i === 0 ? ' <small class="hint">(primary)</small>' : '') + '</b>' +
      '<label class="hint" title="Use this provider">On</label><input type="checkbox" class="switch" data-k="enabled"' + (p.enabled !== false ? ' checked' : '') + '>' +
      (!p.builtin ? '<button class="btn" data-k="remove" title="Remove provider">Remove</button>' : '') + '</div>' +
      (p.kind !== 'gemini' ? '<div class="row"><input class="input" data-k="baseUrl" value="' + esc(p.baseUrl || '') + '" placeholder="https://…/v1" aria-label="Base URL"></div>' : '') +
      '<div class="row"><input class="input" type="password" data-k="key" placeholder="' + (has ? '•••••••• key saved' : 'Paste API key') + '" autocomplete="off" aria-label="API key">' +
      '<button class="btn" data-k="savekey">Save</button>' + (has ? '<button class="btn" data-k="delkey" title="Remove saved key">Clear</button>' : '') + '</div>' +
      '<div class="row"><button class="btn" data-k="test"' + (has ? '' : ' disabled') + '>Test connection</button><button class="btn" data-k="refresh"' + (has ? '' : ' disabled') + '>Refresh models</button></div>' +
      (res ? '<div class="result ' + (res.ok ? 'ok' : 'bad') + '">' + esc(res.text) + '</div>' : '') +
      (models.length ? '<div class="hint">Models are tried top to bottom. ' + (p.modelsUpdated ? 'Updated ' + new Date(p.modelsUpdated).toLocaleDateString() + '.' : 'Built-in list (updates automatically once a key is saved).') + '</div><div class="models">' +
        models.map((m, j) => '<div class="model-row" data-mi="' + j + '"><input type="checkbox" data-k="menable"' + (m.enabled !== false ? ' checked' : '') + ' aria-label="Use ' + esc(m.id) + '"><span title="' + esc(m.id) + '">' + esc(m.id) + (m.vision ? ' 🖼' : '') + '</span><button data-k="up" title="Move up">↑</button><button data-k="down" title="Move down">↓</button></div>').join('') + '</div>' : (has ? '<div class="hint">Press "Refresh models" to load the model list.</div>' : '')) +
      '</div>';
  }

  function render(section) {
    const st = S.settings;
    const levels = S.pools.levels.map(l => '<option value="' + esc(l.id) + '"' + (st.level === l.id ? ' selected' : '') + '>' + esc(l.label) + '</option>').join('');
    dlg.innerHTML = '<div class="dlg-head"><h2>Settings</h2><button class="icon-btn" data-k="close" aria-label="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div><div class="dlg-body">' +
      '<h3>You</h3>' +
      '<label class="field">Your name (optional, used in greetings)<input class="input" id="sName" maxlength="40" value="' + esc(st.name) + '"></label>' +
      '<label class="field">My level<select id="sLevel">' + levels + '</select><small>Adjusts difficulty, starter questions and explanations.</small></label>' +
      '<label class="field">Default mode<select id="sMode"><option value="tutor">Tutor – guided hints</option><option value="solve">Solve – full worked solution</option><option value="quiz">Quiz – practice problems</option></select></label>' +
      '<h3>Appearance</h3>' +
      '<label class="field">Theme<select id="sTheme"><option value="system">Follow Windows</option><option value="light">Light</option><option value="dark">Dark</option></select></label>' +
      (host.desktop ? '<h3>Panel</h3>' +
        '<label class="field">Position<select id="sDock"><option value="right">Docked right</option><option value="left">Docked left</option><option value="float">Floating, always on top</option></select><small>Show/hide anytime with Ctrl+Alt+M.</small></label>' +
        '<label class="field inline">Start with Windows<input type="checkbox" class="switch" id="sStartup"' + (st.startup ? ' checked' : '') + '></label>' : '') +
      '<label class="field inline">Fresh AI greetings once a day<input type="checkbox" class="switch" id="sAiG"' + (st.aiGreetings ? ' checked' : '') + '></label>' +
      '<h3>Help</h3>' +
      '<div class="upd-row"><span class="hint">New to Ganita, or want a refresher? A one-minute walk-through of everything it can do.</span><button class="btn" data-k="tour">Show the Ganita tour</button></div>' +
      '<h3 id="providersH">AI providers</h3>' +
      '<p class="hint">Ganita tries Gemini first, then your backup providers, and switches automatically when one is busy or out of quota. ' +
      (host.desktop ? 'Keys are encrypted with Windows DPAPI and never leave this PC except to the provider.' : 'Web version: keys are kept in this browser\'s local storage.') +
      ' Get a free Gemini key at aistudio.google.com/apikey.</p>' +
      S.providers.map(provCard).join('') +
      '<details><summary class="hint" style="cursor:pointer">Add an OpenAI-compatible provider (Groq, OpenAI, …)</summary>' +
      '<div class="prov" style="margin-top:8px"><label class="field">Name<input class="input" id="nName" placeholder="Groq"></label>' +
      '<label class="field">Base URL<input class="input" id="nUrl" placeholder="https://api.groq.com/openai/v1"></label>' +
      '<label class="field">API key<input class="input" id="nKey" type="password" autocomplete="off"></label>' +
      '<button class="btn primary" data-k="add">Add provider</button></div></details>' +
      (host.desktop ? '<h3>Updates</h3>' +
        '<label class="field inline">Check for updates automatically<input type="checkbox" class="switch" id="sAutoUpd"' + (st.autoUpdate !== false ? ' checked' : '') + '></label>' +
        '<div class="upd-row"><span id="updText" class="hint">' + esc(updateText(S.update)) + '</span><button class="btn" data-k="updbtn" id="updBtn">' + esc(updateButton(S.update)) + '</button></div>' : '') +
      '<h3>Privacy</h3><p class="hint">No telemetry. Chats stay on this device; only the AI providers you configure receive your messages' +
      (host.desktop ? ', and Ganita asks GitHub once a day whether a new version exists (you can turn this off above).' : '.') + '</p>' +
      '<h3>About</h3>' +
      '<div class="about">' +
        '<img src="icon.svg" alt="" width="40" height="40">' +
        '<div><div class="about-name">Ganita <span class="hint">' + esc(versionLabel()) + '</span></div>' +
        '<div class="hint">Your AI maths tutor · free and open-source software</div></div>' +
      '</div>' +
      '<p class="about-dev">Made by <b>Sourabh Shet</b></p>' +
      '<div class="about-links">' +
        '<a href="https://github.com/WavierPigeon261" target="_blank" rel="noopener">GitHub profile</a>' +
        '<a href="https://github.com/WavierPigeon261/Ganita" target="_blank" rel="noopener">Source code &amp; releases</a>' +
        '<a href="https://github.com/WavierPigeon261/Ganita/issues" target="_blank" rel="noopener">Report a problem</a>' +
      '</div>' +
      '<p class="hint">Maths rendering by KaTeX and markdown by marked (both MIT licensed).</p>' +
      '</div>';
    dlg.querySelector('#sMode').value = st.mode;
    dlg.querySelector('#sTheme').value = st.theme;
    if (host.desktop) dlg.querySelector('#sDock').value = st.dock;
    if (section === 'providers') setTimeout(() => dlg.querySelector('#providersH').scrollIntoView(), 0);
  }

  function versionLabel() { return S.update && S.update.version ? 'v' + S.update.version : (host.desktop ? '' : 'web version'); }
  function updateText(u) {
    if (!u) return 'Checking version…';
    switch (u.state) {
      case 'unavailable': return 'Automatic updates work in the installed version of Ganita (Ganita-Setup.exe).';
      case 'checking': return 'Checking for updates…';
      case 'downloading': return 'Downloading Ganita ' + u.newVersion + '… ' + (u.progress || 0) + '%';
      case 'ready': return 'Ganita ' + u.newVersion + ' is downloaded and ready.';
      case 'uptodate': return 'You have the latest version (v' + u.version + ').';
      case 'error': return u.error || 'Could not check for updates.';
      default: return 'Version ' + u.version + '.';
    }
  }
  function updateButton(u) { return u && u.state === 'ready' ? 'Restart to update' : 'Check now'; }
  G.onUpdateStatus = u => {
    const t = dlg.querySelector('#updText'), b = dlg.querySelector('#updBtn');
    if (t) t.textContent = updateText(u);
    if (b) { b.textContent = updateButton(u); b.disabled = !u || u.state === 'unavailable' || u.state === 'checking' || u.state === 'downloading'; }
  };

  async function saveSettings() {
    await A.kvSet('settings', S.settings);
  }

  dlg.addEventListener('change', async e => {
    const t = e.target, st = S.settings;
    if (t.id === 'sName') { st.name = t.value.trim(); await saveSettings(); }
    else if (t.id === 'sLevel') { st.level = t.value; await saveSettings(); if (!S.chat) A.showWelcome(); }
    else if (t.id === 'sMode') { st.mode = t.value; await saveSettings(); }
    else if (t.id === 'sTheme') { st.theme = t.value; await saveSettings(); A.applyTheme(); }
    else if (t.id === 'sDock') { st.dock = t.value; await saveSettings(); A.call('panel', { action: 'dock', side: t.value }); }
    else if (t.id === 'sStartup') { st.startup = t.checked; await saveSettings(); A.call('startup', { enabled: t.checked }); }
    else if (t.id === 'sAiG') { st.aiGreetings = t.checked; await saveSettings(); }
    else if (t.id === 'sAutoUpd') { st.autoUpdate = t.checked; await saveSettings(); }
    else {
      const card = t.closest('.prov[data-pid]');
      if (!card) return;
      const p = S.providers.find(x => x.id === card.dataset.pid);
      if (t.dataset.k === 'enabled') { p.enabled = t.checked; await A.saveProviders(); }
      else if (t.dataset.k === 'baseUrl') { p.baseUrl = t.value.trim().replace(/\/+$/, ''); await A.saveProviders(); }
      else if (t.dataset.k === 'menable') {
        ensureModels(p);
        p.models[+t.closest('.model-row').dataset.mi].enabled = t.checked;
        await A.saveProviders();
      }
    }
  });

  function ensureModels(p) {
    if (!p.models || !p.models.length) p.models = G.providers.adapters.gemini.seed().map(m => ({ id: m.id, vision: true, enabled: true }));
  }

  dlg.addEventListener('click', async e => {
    const b = e.target.closest('[data-k]');
    if (!b || b.tagName === 'INPUT') return;
    const k = b.dataset.k;
    if (k === 'close') { dlg.close(); return; }
    if (k === 'tour') { dlg.close(); G.openTour && G.openTour({ firstRun: false }); return; }
    if (k === 'updbtn') {
      if (S.update && S.update.state === 'ready') A.call('updateApply', {});
      else A.checkUpdates();
      return;
    }
    if (k === 'add') {
      const name = dlg.querySelector('#nName').value.trim();
      const url = dlg.querySelector('#nUrl').value.trim().replace(/\/+$/, '');
      const key = dlg.querySelector('#nKey').value.trim();
      if (!name || !/^https:\/\//i.test(url)) { A.toast('Enter a name and an https:// base URL.'); return; }
      const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + Date.now().toString(36).slice(-4);
      S.providers.push({ id, name, kind: 'openai', baseUrl: url, enabled: true });
      await A.saveProviders();
      if (key) { await A.call('setKey', { providerId: id, key }); S.keys[id] = true; }
      render('providers');
      if (key) await refreshOne(id);
      return;
    }
    const card = b.closest('.prov[data-pid]');
    if (!card) return;
    const p = S.providers.find(x => x.id === card.dataset.pid);
    if (k === 'savekey') {
      const key = card.querySelector('[data-k=key]').value.trim();
      if (!key) return;
      await A.call('setKey', { providerId: p.id, key });
      S.keys[p.id] = true;
      A.router.resetProvider(p.id);
      if (p.id === 'openrouter' || !p.builtin) p.enabled = true;
      await A.saveProviders();
      results[p.id] = { ok: true, text: 'Key saved. Loading models…' };
      render('providers');
      await refreshOne(p.id);
    } else if (k === 'delkey') {
      await A.call('setKey', { providerId: p.id, key: '' });
      S.keys[p.id] = false;
      delete results[p.id];
      render('providers');
    } else if (k === 'remove') {
      await A.call('setKey', { providerId: p.id, key: '' });
      S.providers = S.providers.filter(x => x !== p);
      delete S.keys[p.id];
      await A.saveProviders();
      render('providers');
    } else if (k === 'refresh') {
      await refreshOne(p.id);
    } else if (k === 'test') {
      await testProvider(p);
    } else if (k === 'up' || k === 'down') {
      ensureModels(p);
      const i = +b.closest('.model-row').dataset.mi;
      const j = k === 'up' ? i - 1 : i + 1;
      if (j < 0 || j >= p.models.length) return;
      [p.models[i], p.models[j]] = [p.models[j], p.models[i]];
      p.models.forEach(m => { m.userOrder = true; });
      await A.saveProviders();
      render();
      const row = dlg.querySelector('.prov[data-pid="' + CSS.escape(p.id) + '"] .model-row[data-mi="' + j + '"]');
      if (row) row.scrollIntoView({ block: 'nearest' });
    }
  });

  async function refreshOne(id) {
    const p = S.providers.find(x => x.id === id);
    try {
      const fresh = await G.failover.listModels(host.transport, p);
      const { models, dropped } = G.failover.mergeModels(p, fresh, p.models);
      p.models = models; p.modelsUpdated = Date.now();
      await A.saveProviders();
      results[id] = { ok: true, text: 'Found ' + models.length + ' chat models' + (dropped.length ? ' (' + dropped.length + ' retired removed)' : '') + '.' };
    } catch (err) {
      results[id] = { ok: false, text: 'Could not list models: ' + err.message };
    }
    if (dlg.open) render('providers');
  }

  async function testProvider(p) {
    results[p.id] = { ok: true, text: 'Testing…' };
    render('providers');
    let listed = 0;
    try {
      const fresh = await G.failover.listModels(host.transport, p);
      listed = fresh.length;
      const { models } = G.failover.mergeModels(p, fresh, p.models);
      p.models = models; p.modelsUpdated = Date.now();
      await A.saveProviders();
    } catch (err) {
      results[p.id] = { ok: false, text: '✗ Listing models failed: ' + err.message };
      render('providers');
      return;
    }
    const enabled = (p.models || []).filter(m => m.enabled !== false);
    if (!enabled.length) { results[p.id] = { ok: false, text: '✗ Listed ' + listed + ' models but none are enabled.' }; render('providers'); return; }
    const r = new G.failover.Router({
      transport: host.transport,
      getProviders: () => [Object.assign({}, p, { enabled: true, hasKey: true, models: enabled.slice(0, 3) })],
      sleep: ms => new Promise(res => setTimeout(res, Math.min(ms, 1000)))
    });
    const t0 = performance.now();
    try {
      const res = await r.run({ messages: [{ role: 'user', content: 'Reply with just: OK' }], maxTokens: 20 });
      results[p.id] = { ok: true, text: '✓ Connected. ' + listed + ' models listed; ' + res.model + ' replied in ' + Math.round(performance.now() - t0) + ' ms.' };
    } catch (err) {
      const why = G.failover.summarise(err.failures || []).join(' ') || err.message;
      results[p.id] = { ok: false, text: '✗ Models listed (' + listed + ') but the test message failed: ' + why };
    }
    render('providers');
  }

  G.openSettings = section => {
    render(section);
    G.onUpdateStatus(S.update);
    if (host.desktop) A.call('updateStatus', {}).then(u => { if (u) { S.update = u; G.onUpdateStatus(u); const v = dlg.querySelector('.about-name .hint'); if (v) v.textContent = 'v' + u.version; } });
    if (!dlg.open) dlg.showModal();
  };
  dlg.addEventListener('close', () => { if (!S.chat) A.showWelcome(); });
  if (host.desktop) host.on('open-settings', () => G.openSettings());
})();
