// End-to-end test of the first-run tour, API-key page and "About you" page (Debug build).
// Uses a throw-away data folder and a floating window. Takes screenshots of each page (light + dark)
// into the folder given as the first argument (default: OS temp) for a visual check.
// Run: node tests/desktop/onboarding.mjs [screenshotDir]
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const exe = path.join(here, '../../src/Ganita/bin/Debug/net8.0-windows/Ganita.exe');
const shotsDir = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'ganita-tour-shots-'));
fs.mkdirSync(shotsDir, { recursive: true });
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ganita-tour-'));
fs.writeFileSync(path.join(dataDir, 'window.json'), JSON.stringify({ mode: 'float', floatLeft: 40, floatTop: 20, floatWidth: 440, floatHeight: 680 }));
const PORT = 9366;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, name, extra = '') => { if (c) { pass++; console.log('  ✔ ' + name); } else { fail++; console.log('  ✖ ' + name + ' ' + extra); } };

const app = spawn(exe, [], { env: { ...process.env, GANITA_DATA_DIR: dataDir, GANITA_DEBUG_PORT: String(PORT) }, stdio: 'ignore' });
let ws, seq = 0; const pending = new Map();
async function connect() {
  for (let i = 0; i < 80; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      const p = list.find(t => t.url.startsWith('https://ganita.local/'));
      if (p) {
        ws = new WebSocket(p.webSocketDebuggerUrl);
        await new Promise(r => { ws.onopen = r; });
        ws.onmessage = e => { const m = JSON.parse(e.data); const f = pending.get(m.id); if (f) { pending.delete(m.id); f(m); } };
        return;
      }
    } catch { }
    await sleep(250);
  }
  throw new Error('DevTools not reachable');
}
const cdp = (method, params) => new Promise(r => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
const ev = async expr => {
  const m = await cdp('Runtime.evaluate', { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true });
  if (m.result && m.result.exceptionDetails) throw new Error(m.result.exceptionDetails.exception?.description || 'eval error');
  return m.result?.result?.value;
};
const waitFor = async (expr, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ev(`return !!(${expr})`)) return true; await sleep(150); } return false; };
const click = sel => ev(`const b=document.querySelector(${JSON.stringify(sel)}); if(!b) return false; b.click(); return true;`);
const title = () => ev(`return (document.querySelector('#onboard .ob-title')||{}).textContent||''`);
async function shot(name) {
  await sleep(350);
  const m = await cdp('Page.captureScreenshot', { format: 'png' });
  if (m.result && m.result.data) fs.writeFileSync(path.join(shotsDir, name + '.png'), Buffer.from(m.result.data, 'base64'));
}
async function theme(t) { await ev(`Ganita.app.S.settings.theme='${t}'; Ganita.app.applyTheme(); return 1`); await sleep(200); }

try {
  console.log('Onboarding test (screenshots: ' + shotsDir + ')');
  await connect();

  // 1. new install → the tour opens by itself
  ok(await waitFor(`document.getElementById('onboard')`), 'tour opens on a fresh install');
  ok(await title() === 'Welcome to Ganita', 'first page is "Welcome to Ganita"', await title());
  const brand = await ev(`const b=document.querySelector('#onboard .ob-brand'); const r=b.getBoundingClientRect(); return {text:b.innerText, right: innerWidth - r.right, top: r.top}`);
  ok(/Ganita/.test(brand.text) && /Your AI maths tutor/.test(brand.text), 'brand shows "Ganita" + tagline');
  ok(brand.right < 40 && brand.top < 40, 'brand sits at the top right', JSON.stringify(brand));
  const sizes = await ev(`return { name: parseFloat(getComputedStyle(document.querySelector('.ob-name')).fontSize), body: parseFloat(getComputedStyle(document.querySelector('.ob-body')).fontSize) }`);
  ok(sizes.name > sizes.body, '"Ganita" is larger than the body text', JSON.stringify(sizes));
  ok(await ev(`return !!document.querySelector('#onboard [data-ob="skip"]')`), 'Skip tour link present');
  ok(await ev(`return document.querySelector('#onboard [data-ob="next"]').textContent`) === 'Next', 'button says "Next"');
  ok(!(await ev(`return !!document.querySelector('#onboard [data-ob="back"]')`)), 'no Back button on the first page');

  // 2. walk all pages, screenshot each in light and dark
  const titles = [];
  for (let i = 0; i < 6; i++) {
    titles.push(await title());
    await theme('dark'); await shot(`tour-${i + 1}-dark`);
    await theme('light'); await shot(`tour-${i + 1}-light`);
    if (i < 5) { await click('#onboard [data-ob="next"]'); await sleep(250); }
  }
  ok(titles.length === 6 && new Set(titles).size === 6, '6 different tour pages', JSON.stringify(titles));
  ok(await ev(`return document.querySelector('#onboard [data-ob="next"]').textContent`) === 'Start using Ganita', 'last page button says "Start using Ganita"');
  ok(await ev(`return document.querySelectorAll('#onboard .ob-dots span').length`) === 6, '6 progress dots');
  await click('#onboard [data-ob="back"]'); await sleep(200);
  ok(await title() === titles[4], 'Back goes to the previous page');
  await click('#onboard [data-ob="next"]'); await sleep(200);
  const overflow = await ev(`const c=document.querySelector('#onboard'); return c.scrollHeight - c.clientHeight`);
  ok(overflow <= 2, 'last page fits the panel without scrolling', `(overflow ${overflow}px)`);

  // 3. "Start using Ganita" → key page
  await click('#onboard [data-ob="next"]');
  ok(await waitFor(`document.getElementById('obKey')`), 'API key page opens after the tour');
  ok(/Connect your free AI key/.test(await title()), 'key page title');
  ok(await ev(`return !!document.querySelector('#onboard a[href*="aistudio.google.com/apikey"]')`), 'link to Google AI Studio');
  await theme('dark'); await shot('key-dark'); await theme('light'); await shot('key-light');
  await click('#onboard [data-ob="savekey"]'); await sleep(200);
  ok(/Paste your key first/.test(await ev(`return document.getElementById('obMsg').textContent`)), 'empty key → asks to paste it');
  // a fake key: Google rejects it, Ganita must not keep it
  await ev(`const i=document.getElementById('obKey'); i.value='AIzaSyFAKE_ganita_test_key_0000000000000'; return 1`);
  await click('#onboard [data-ob="savekey"]');
  await waitFor(`/didn't work|couldn't be reached|Connected/.test(document.getElementById('obMsg')?.textContent||'')`, 20000);
  const keyMsg = await ev(`return document.getElementById('obMsg')?.textContent||''`);
  ok(/didn't work/.test(keyMsg), 'invalid key → clear error message', `("${keyMsg}")`);
  ok(!(await ev(`return !!(await Ganita.host.call('keyStatus',{})).gemini`)), 'invalid key is not kept');
  await shot('key-error-light');

  // 4. "I'll add it later" → About you
  await click('#onboard [data-ob="later"]');
  ok(await waitFor(`document.getElementById('obName')`), '"I\'ll add it later" → About you page');
  ok(await ev(`return document.querySelectorAll('#obLevel option').length`) >= 4, 'level choices listed');
  await theme('dark'); await shot('you-dark'); await theme('light'); await shot('you-light');
  await ev(`document.getElementById('obName').value='Sourabh'; document.getElementById('obLevel').value='advanced'; return 1`);
  await click('#onboard [data-ob="yousave"]');
  ok(await waitFor(`!document.getElementById('onboard')`), 'Finish closes the tour');
  await sleep(500);
  const st = await ev(`return await Ganita.host.call('kvGet',{key:'settings'})`);
  ok(st && st.onboarded === true, 'onboarding remembered');
  ok(st && st.name === 'Sourabh' && st.level === 'advanced', 'name and level saved', JSON.stringify(st));
  ok(await waitFor(`document.getElementById('greeting').textContent.length > 0 && !document.getElementById('welcome').hidden`), 'lands on the home screen');
  await shot('home-after-tour');

  // 5. next start: no tour, and the tour code isn't even loaded
  await cdp('Page.reload', {}); await sleep(3000);
  ok(!(await ev(`return !!document.getElementById('onboard')`)), 'no tour on the next start');
  ok(!(await ev(`return !!Ganita.onboarding`)), 'tour code not loaded for returning users');

  // 6. Settings → Help → Show the Ganita tour
  await ev(`Ganita.openSettings(); return 1`); await sleep(400);
  ok(await ev(`return !!document.querySelector('#settings [data-k="tour"]')`), 'Settings has "Show the Ganita tour"');
  const order = await ev(`return [...document.querySelectorAll('#settings h3')].map(h=>h.textContent)`);
  const hi = order.indexOf('Help');
  ok(hi > 0 && hi < order.length - 2, 'Help sits in the middle of Settings', JSON.stringify(order));
  await shot('settings-help');
  await click('#settings [data-k="tour"]');
  ok(await waitFor(`document.getElementById('onboard')`), 'tour re-opens from Settings');
  ok(!(await ev(`return document.getElementById('settings').open`)), 'Settings closes behind it');
  await click('#onboard [data-ob="skip"]');
  ok(await waitFor(`document.getElementById('obKey')`), 'Skip (no key yet) → key page');
  await click('#onboard [data-ob="later"]');
  ok(await waitFor(`!document.getElementById('onboard')`), 'from Settings, "later" goes straight home (no About you again)');

  // 7. people updating from an older version are not interrupted
  await ev(`const s=await Ganita.host.call('kvGet',{key:'settings'}); delete s.onboarded; await Ganita.host.call('kvSet',{key:'settings',value:s});
            await Ganita.host.call('createChat',{chat:{id:'old1',title:'Old chat',topic:'Algebra',mode:'tutor',created:Date.now(),updated:Date.now()}}); return 1`);
  await sleep(600);
  await cdp('Page.reload', {}); await sleep(3000);
  ok(!(await ev(`return !!document.getElementById('onboard')`)), 'existing user (has chats) → no tour');
  await sleep(500);
  ok((await ev(`return (await Ganita.host.call('kvGet',{key:'settings'})).onboarded`)) === true, 'existing user marked as onboarded');

  // 8. keyboard: Enter = Next, arrows move, Esc doesn't trigger app shortcuts underneath
  await ev(`Ganita.openTour({firstRun:false}); return 1`);  // don't await: it resolves when the tour closes
  await waitFor(`document.getElementById('onboard')`);
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
  await sleep(250);
  ok(await title() === titles[1], 'Right arrow → next page');
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 });
  await sleep(250);
  ok(await title() === titles[0], 'Left arrow → previous page');
  await click('#onboard [data-ob="skip"]'); await waitFor(`document.getElementById('obKey')`);
  await click('#onboard [data-ob="later"]'); await waitFor(`!document.getElementById('onboard')`);
} catch (e) {
  fail++; console.log('  ✖ ' + e.message);
} finally {
  try { ws && ws.close(); } catch { }
  app.kill();
  await sleep(800);
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
