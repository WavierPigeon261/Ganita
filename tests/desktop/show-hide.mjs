// Regression test for "panel is black after hide → show" (v1.0.0 bug).
// Runs the Debug build with a throw-away data folder, hides and re-shows the panel in several ways, and
// checks real screen pixels each time: the panel must be painted (not black) and docking must be intact.
// Run: node tests/desktop/show-hide.mjs [--mode right|float]
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const exe = path.join(here, '../../src/Ganita/bin/Debug/net8.0-windows/Ganita.exe');
const probe = path.join(here, 'probe.ps1');
const mode = process.argv.includes('--mode') ? process.argv[process.argv.indexOf('--mode') + 1] : 'right';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ganita-showhide-'));
fs.writeFileSync(path.join(dataDir, 'window.json'), JSON.stringify({ mode, dockWidth: 400, floatLeft: 60, floatTop: 40, floatWidth: 420, floatHeight: 640 }));
const PORT = 9355;
const env = { ...process.env, GANITA_DATA_DIR: dataDir, GANITA_DEBUG_PORT: String(PORT) };
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, name, extra = '') => { if (c) { pass++; console.log('  ✔ ' + name); } else { fail++; console.log('  ✖ ' + name + ' ' + extra); } };

// probe.ps1 prints JSON: {visible, rect:[l,t,r,b], workRight, dark: fraction of near-black sampled pixels}
const measure = () => JSON.parse(execFileSync('pwsh', ['-NoProfile', '-File', probe, '-ProcessId', String(app.pid)]).toString());

const app = spawn(exe, [], { env, stdio: 'ignore' });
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
const ev = expr => new Promise(r => { const id = ++seq; pending.set(id, m => r(m.result?.result?.value)); ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true } })); });
const showViaSecondLaunch = () => { spawn(exe, [], { env, stdio: 'ignore' }); };
const trayClick = (button = 'left') => { try { return JSON.parse(execFileSync('pwsh', ['-NoProfile', '-File', path.join(here, 'tray-click.ps1'), '-Button', button]).toString()).clicked; } catch { return false; } };
const key = vk => execFileSync('pwsh', ['-NoProfile', '-Command', `Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public static class KK{[DllImport("user32.dll")]public static extern void keybd_event(byte v,byte s,uint f,UIntPtr e);}'; [KK]::keybd_event(${vk},0,0,[UIntPtr]::Zero); [KK]::keybd_event(${vk},0,2,[UIntPtr]::Zero)`]);

function checkPainted(label) {
  const m = measure();
  ok(m.visible, label + ': window visible');
  ok(m.dark < 0.5, label + ': panel is painted, not black', `(dark ${Math.round(m.dark * 100)}% of samples)`);
  if (mode !== 'float') ok(m.workRight === m.rect[0] || m.workLeft === m.rect[2], label + ': screen edge reserved for the panel', JSON.stringify(m));
  return m;
}

try {
  console.log(`Show/hide test (mode: ${mode})`);
  await connect();
  await sleep(2500);
  checkPainted('first show');

  // 1. hide with the panel's − button, show again quickly (the recorded bug: ~2 s later)
  await ev(`await Ganita.host.call('panel',{action:'hide'}); return 1`);
  await sleep(1200);
  let m = measure();
  ok(!m.visible, 'hidden after − button');
  if (mode !== 'float') ok(m.workRight === m.screenRight || m.workLeft === m.screenLeft, 'screen space given back while hidden', JSON.stringify(m));
  showViaSecondLaunch();
  await sleep(2500);
  checkPainted('re-shown after 1 s');

  // 2. hide long enough for the memory trim + WebView suspend (8 s), then show
  await ev(`await Ganita.host.call('panel',{action:'hide'}); return 1`);
  await sleep(11000);
  showViaSecondLaunch();
  await sleep(2500);
  checkPainted('re-shown after suspend');
  ok(await ev(`return document.getElementById('greeting').textContent.length > 0`), 'page still alive after resume');

  // 3. rapid toggling
  for (let i = 0; i < 4; i++) { await ev(`await Ganita.host.call('panel',{action:'hide'}); return 1`); await sleep(300); showViaSecondLaunch(); await sleep(700); }
  await sleep(1500);
  checkPainted('after rapid toggling');

  // 4. the v1.0.0 bug: real mouse clicks on the tray icon. Every click must flip shown/hidden exactly
  //    once, and whenever the panel is shown it must be painted (v1.0.0 left it black).
  const clickWithRetry = async (button) => { for (let t = 0; t < 4; t++) { if (trayClick(button)) return true; await sleep(800); } return false; };
  for (let i = 1; i <= 6; i++) {
    const before = measure().visible;
    const sent = await clickWithRetry('left');
    ok(sent, `tray click ${i} delivered`);
    if (!sent) continue;
    await sleep(2500);
    const after = measure();
    ok(after.visible === !before, `tray click ${i} toggled exactly once (${before ? 'shown→hidden' : 'hidden→shown'})`, JSON.stringify(after));
    if (after.visible) ok(after.dark < 0.5, `tray click ${i}: shown panel is painted, not black`, `(dark ${Math.round(after.dark * 100)}%)`);
  }
  if (!measure().visible) { await clickWithRetry('left'); await sleep(2500); }

  // 5. right click opens exactly one tray menu, and it doesn't come back after closing
  ok(await clickWithRetry('right'), 'tray right-click delivered');
  await sleep(1200);
  m = measure(); ok(m.menus === 1, 'exactly one tray menu open', `(menus: ${m.menus})`);
  key(0x1B); await sleep(1500);
  m = measure(); ok(m.menus === 0, 'no second menu after closing it', `(menus: ${m.menus})`);
  key(0x1B);

  // 6. dock ↔ float switch keeps painting
  await ev(`await Ganita.host.call('panel',{action:'toggleDock'}); return 1`);
  await sleep(1500);
  m = measure(); ok(m.visible && m.dark < 0.5, 'painted after switching dock/float', JSON.stringify(m));
  await ev(`await Ganita.host.call('panel',{action:'toggleDock'}); return 1`);
  await sleep(1500);
  m = measure(); ok(m.visible && m.dark < 0.5, 'painted after switching back', JSON.stringify(m));
} catch (e) {
  fail++; console.log('  ✖ ' + e.message);
} finally {
  try { ws && ws.close(); } catch { }
  app.kill();
  await sleep(1000);
  const after = JSON.parse(execFileSync('pwsh', ['-NoProfile', '-File', probe, '-ProcessId', '0']).toString());
  ok(after.workRight === after.screenRight && after.workLeft === after.screenLeft, 'screen work area restored after exit', JSON.stringify(after));
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
