import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { createAgent } from '../agent/server.mjs';
import { FakePty, loginDevice, connectDevice } from './helpers.mjs';
import { setLoginPassword } from '../agent/password.mjs';
const { WebSocket } = createRequire(import.meta.url)('ws');
const browser = process.env.CONNECTION_TEST_BROWSER || ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
if (!browser) throw new Error('Set CONNECTION_TEST_BROWSER to a Chromium browser executable.');
mkdirSync('artifacts', { recursive: true }); mkdirSync('.tools', { recursive: true });
const dataDir = mkdtempSync(resolve('artifacts/ui-test-'));
const projectRoot = join(dataDir, '示例项目');
const selectedProject = join(projectRoot, "Windows 中文 & O'Brien");
for (const dir of [selectedProject, join(projectRoot, 'Android'), join(projectRoot, 'Docs')]) mkdirSync(dir, { recursive: true });
const profile = mkdtempSync(resolve('.tools/browser-profile-'));
const ptys = [];
const testPassword = 'browser-test-secret-39';
await setLoginPassword(dataDir, testPassword);
const app = await createAgent({ port: 0, dataDir, writeRuntime: false, defaultCwd: projectRoot, spawn: () => { const p = new FakePty(); ptys.push(p); return p; } });
const processHandle = spawn(browser, ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-background-networking', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
let ws;
let cdpId = 0;
const pending = new Map();
const errors = [];
let sessionId;
async function call(method, params = {}, withSession = true) {
  const id = ++cdpId;
  const promise = new Promise((resolve, reject) => { const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 15000); pending.set(id, { resolve, reject, timer }); });
  ws.send(JSON.stringify({ id, method, params, ...(withSession && sessionId ? { sessionId } : {}) })); return promise;
}
async function evaluate(expression) {
  const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
  return r.result.value;
}
async function until(expression) {
  const start = Date.now();
  while (Date.now() - start < 15000) { if (await evaluate(expression)) return; await new Promise(r => setTimeout(r, 100)); }
  throw new Error('UI condition timeout: ' + expression + '\n' + await evaluate('document.body.innerText'));
}
async function screenshot(name) { const r = await call('Page.captureScreenshot', { format: 'png' }); writeFileSync(`artifacts/${name}.png`, Buffer.from(r.data, 'base64')); }
const pause = (ms = 200) => new Promise(r => setTimeout(r, ms));
async function visibleWithinViewport(id) {
  const value = await evaluate(`(() => { const r = document.getElementById(${JSON.stringify(id)}).getBoundingClientRect(); return { left:r.left, right:r.right, top:r.top, bottom:r.bottom, height:r.height, width:innerWidth, viewport:visualViewport.height }; })()`);
  assert.ok(value.left >= -1 && value.right <= value.width + 1 && value.top >= -1 && value.bottom <= value.viewport + 1 && value.height > 0, `${id} clipped: ${JSON.stringify(value)}`);
}
try {
  const debugUrl = await new Promise((resolve, reject) => {
    let text = ''; const timeout = setTimeout(() => reject(new Error('Browser debugging endpoint did not start')), 15000);
    processHandle.on('error', reject);
    processHandle.stderr.on('data', chunk => { text += chunk; const m = text.match(/DevTools listening on (ws:\/\/[^\s]+)/); if (m) { clearTimeout(timeout); resolve(m[1]); } });
  });
  ws = new WebSocket(debugUrl);
  await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); });
  ws.on('message', raw => {
    const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); clearTimeout(p.timer); if (m.error) p.reject(new Error(JSON.stringify(m.error))); else p.resolve(m.result); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails);
  });
  const target = await call('Target.createTarget', { url: 'about:blank' }, false);
  const attached = await call('Target.attachToTarget', { targetId: target.targetId, flatten: true }, false); sessionId = attached.sessionId;
  await call('Page.enable'); await call('Runtime.enable');
  await call('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  await call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await call('Page.navigate', { url: app.origin });
  await until('typeof document.getElementById("pair-form")?.onsubmit === "function" && typeof window.Terminal === "function"');
  await screenshot('mobile-pairing');
  await evaluate("document.getElementById('login-password').value='wrong-test-password';document.getElementById('pair-form').requestSubmit();");
  await until('!document.getElementById("pair-submit").disabled && document.getElementById("toast").textContent.includes("密码不正确")');
  assert.equal(await evaluate('document.getElementById("login-password").value'), '');
  await evaluate(`document.getElementById('device-name').value='我的安卓手机';document.getElementById('login-password').value=${JSON.stringify(testPassword)};document.getElementById('pair-form').requestSubmit();`);
  await until('document.getElementById("status").textContent === "已连接"');
  assert.equal(await evaluate('document.getElementById("login-password").value'), '');
  assert.ok(!await evaluate(`JSON.stringify(localStorage).includes(${JSON.stringify(testPassword)})`));
  await evaluate("document.getElementById('new-session').click();document.getElementById('browse-cwd').click();");
  await until('!document.getElementById("folder-roots").disabled && document.querySelector(".folder-row")');
  await pause();
  await evaluate(`Array.from(document.querySelectorAll('.folder-row')).find(b => b.dataset.path === ${JSON.stringify(projectRoot)}).click()`);
  await until(`!document.getElementById('folder-select').disabled && document.getElementById('folder-path').value === ${JSON.stringify(projectRoot)}`);
  await screenshot('mobile-folders-dark');
  await pause();
  await evaluate(`Array.from(document.querySelectorAll('.folder-row')).find(b => b.dataset.path === ${JSON.stringify(selectedProject)}).click()`);
  await until(`!document.getElementById('folder-select').disabled && document.getElementById('folder-path').value === ${JSON.stringify(selectedProject)}`);
  await evaluate("document.getElementById('folder-select').click();document.getElementById('session-name').value='项目开发';document.getElementById('create-form').requestSubmit();");
  await until('document.getElementById("control-status").textContent.includes("你拥有输入权")');
  assert.equal(app.sessions.list()[0].cwd, selectedProject);
  ptys[0].output('\x1b[32mConnection · 会话已连接\x1b[0m\r\nPS C:\\Projects> npm run build\r\n\x1b[36mBuilding application...\x1b[0m\r\n✓ Compiled successfully\r\n\r\nPS C:\\Projects> ');
  await new Promise(r => setTimeout(r, 700));
  for (const id of ['theme-toggle', 'terminal-menu-button', 'send-command', 'hide-keyboard']) await visibleWithinViewport(id);
  assert.ok(app.sessions.list()[0].cols < 65, 'mobile shell should fit the screen, not keep 80 columns');
  await screenshot('mobile-terminal');
  await evaluate("document.getElementById('theme-toggle').click()");
  assert.equal(await evaluate('document.documentElement.dataset.theme'), 'light');
  await pause(); await screenshot('mobile-terminal-light');
  await evaluate("document.getElementById('theme-toggle').click();document.getElementById('terminal-menu-button').click();document.getElementById('terminal-width').value='120';document.getElementById('terminal-width').dispatchEvent(new Event('change'));document.getElementById('terminal-menu').close();");
  await until(`document.getElementById('terminal-viewport').scrollWidth > document.getElementById('terminal-viewport').clientWidth + 200`);
  await pause(); assert.equal(app.sessions.list()[0].cols, 120);
  assert.equal(await evaluate('document.documentElement.scrollWidth > innerWidth'), false, 'wide terminal must not widen page/toolbars');
  await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 350, y: 210 }] });
  for (const x of [290, 230, 170, 100, 45]) { await call('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: 210 }] }); await pause(35); }
  await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await pause(200);
  assert.ok(await evaluate('document.getElementById("terminal-viewport").scrollLeft > 100'), 'a touch swipe must reveal wide terminal content');
  await evaluate("document.getElementById('terminal-viewport').scrollLeft=0");
  const longLine = 'WRAP_START_' + '中文长行abc123/'.repeat(18) + '_WRAP_END';
  ptys[0].output('\r\n' + longLine + '\r\n'); await pause();
  await evaluate("document.getElementById('terminal-menu-button').click();document.getElementById('read-output').click()");
  await until('document.getElementById("output-text").textContent.includes("WRAP_END")');
  const snapshotText = await evaluate('document.getElementById("output-text").textContent'); assert.ok(snapshotText.includes(longLine), 'wrapped terminal text must retain every character');
  assert.equal(await evaluate('document.getElementById("output-text").scrollWidth > document.getElementById("output-text").clientWidth + 1'), false, 'text reader should wrap long output');
  await screenshot('mobile-text-reader');
  await evaluate("document.getElementById('output-dialog').close();document.getElementById('terminal-menu-button').click();document.getElementById('terminal-width').value='auto';document.getElementById('terminal-width').dispatchEvent(new Event('change'));document.getElementById('terminal-menu').close();");
  await pause(400);
  const otherDevice = await loginDevice(app, testPassword, 'Desktop observer');
  const otherClient = await connectDevice(app, otherDevice);
  const activeId = app.sessions.list()[0].id;
  otherClient.send({ type: 'attach', sessionId: activeId }); await otherClient.wait(m => m.type === 'snapshot');
  otherClient.send({ type: 'claim', sessionId: activeId }); await otherClient.wait(m => m.type === 'control' && m.writable);
  otherClient.send({ type: 'resize', sessionId: activeId, cols: 120, rows: 60 }); await otherClient.wait(m => m.type === 'resized' && m.cols === 120);
  await until('document.getElementById("control-status").textContent.includes("只读")'); await pause(400);
  assert.equal(app.sessions.list()[0].cols, 120, 'read-only phone must not resize the owner terminal');
  assert.ok(await evaluate('document.getElementById("terminal-viewport").scrollWidth > innerWidth + 200'), 'read-only long lines must be reachable by horizontal scrolling');
  await evaluate("document.getElementById('terminal-viewport').scrollLeft=10000");
  assert.ok(await evaluate('document.getElementById("terminal-viewport").scrollLeft > 200'));
  await otherClient.close();
  await evaluate("document.getElementById('claim-button').click();document.getElementById('confirm-yes').click()");
  await until('document.getElementById("control-status").textContent.includes("你拥有输入权")');
  await pause(400); await evaluate("document.getElementById('terminal-viewport').scrollLeft=0;document.getElementById('terminal-viewport').scrollTop=0");
  await call('Emulation.setDeviceMetricsOverride', { width: 320, height: 640, deviceScaleFactor: 1, mobile: true });
  await pause(400); for (const id of ['theme-toggle', 'terminal-menu-button', 'send-command']) await visibleWithinViewport(id);
  await screenshot('mobile-narrow');
  await call('Emulation.setDeviceMetricsOverride', { width: 390, height: 380, deviceScaleFactor: 1, mobile: true });
  await evaluate("document.getElementById('command-input').focus();document.getElementById('command-input').value='Get-ChildItem';document.getElementById('command-input').dispatchEvent(new Event('input'));");
  await until('document.body.classList.contains("keyboard-open")'); await pause(400);
  for (const id of ['terminal-menu-button', 'send-command', 'hide-keyboard']) await visibleWithinViewport(id);
  const terminalHeight = await evaluate('document.getElementById("terminal-viewport").getBoundingClientRect().height');
  assert.ok(terminalHeight >= 245, `keyboard-sized viewport wastes space: ${terminalHeight}`);
  await screenshot('mobile-keyboard-compact');
  await evaluate("document.getElementById('command-input').blur()");
  await call('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 1, mobile: true });
  await pause(400); await visibleWithinViewport('send-command');
  assert.equal(await evaluate('getComputedStyle(document.getElementById("sidebar")).position'), 'absolute', 'landscape phone should keep sidebar collapsed');
  await screenshot('mobile-landscape');
  await call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await pause(400);
  await evaluate("document.getElementById('focus-toggle').click()"); await pause(200);
  assert.equal(await evaluate('getComputedStyle(document.querySelector(".topbar")).display'), 'none');
  await visibleWithinViewport('send-command');
  await evaluate("document.getElementById('focus-toggle').click()");
  await evaluate("document.getElementById('new-session').click();document.getElementById('cwd').value='';document.getElementById('browse-cwd').click()");
  await until('!document.getElementById("folder-roots").disabled');
  assert.ok((await evaluate('document.getElementById("folder-recents").textContent')).includes("Windows 中文 & O'Brien"), 'selected folder must appear in recents');
  await pause();
  await evaluate(`document.getElementById('folder-path').value=${JSON.stringify(join(projectRoot, 'missing'))};document.getElementById('folder-path-form').requestSubmit();`);
  await until('document.getElementById("folder-status").classList.contains("error")');
  assert.equal(await evaluate('document.getElementById("folder-select").disabled'), true);
  await pause(); await evaluate("document.getElementById('folder-roots').click()");
  await until('!document.getElementById("folder-roots").disabled && !document.getElementById("folder-status").classList.contains("error")');
  await evaluate("document.getElementById('folder-dialog').close();document.getElementById('create-dialog').close()");
  await evaluate("document.getElementById('command-input').value='echo 中文测试';document.getElementById('send-command').click();");
  await new Promise(r => setTimeout(r, 200));
  assert.match(ptys[0].writes.join(''), /echo 中文测试/);
  await evaluate("document.getElementById('disconnect-button').click()");
  await until('document.getElementById("status").textContent === "已断开"');
  ptys[0].output('\r\nOFFLINE_CONTINUED\r\n');
  await evaluate("document.getElementById('connect-button').click()");
  await until('document.getElementById("control-status").textContent.includes("你拥有输入权")');
  await until('document.getElementById("terminal").innerText.includes("OFFLINE_CONTINUED")');
  assert.equal(ptys.length, 1);
  // Reproduce a network handover: the new socket attaches while the old input
  // owner has not yet been detached by the server's heartbeat/close handling.
  const staleOwner = app.sessions.get(activeId).controller;
  const detach = app.sessions.detach.bind(app.sessions);
  app.sessions.detach = client => { if (client !== staleOwner) detach(client); };
  try {
    staleOwner.ws.close(1012, 'Simulated network handover');
    await until('document.getElementById("status").textContent === "已连接" && document.getElementById("control-status").textContent.includes("只读")');
    detach(staleOwner);
    await until('document.getElementById("control-status").textContent.includes("你拥有输入权")');
    await evaluate("document.getElementById('command-input').value='echo RECOVERED_INPUT';document.getElementById('send-command').click()");
    await pause();
    assert.equal(ptys[0].writes.filter(text => text.includes('RECOVERED_INPUT')).length, 1);
    assert.equal(ptys.length, 1, 'recovery must reuse the original shell');
  } finally { app.sessions.detach = detach; detach(staleOwner); }
  await evaluate("document.getElementById('theme-toggle').click()");
  await call('Page.reload');
  await until('document.getElementById("control-status").textContent.includes("你拥有输入权")');
  assert.equal(await evaluate('document.documentElement.dataset.theme'), 'light', 'theme must survive reload');
  assert.equal(ptys.length, 1, 'refresh must preserve the shell');
  await evaluate("document.getElementById('new-session').click();document.getElementById('browse-cwd').click()");
  await until('!document.getElementById("folder-roots").disabled'); await screenshot('mobile-folders-light');
  await evaluate("document.getElementById('folder-dialog').close();document.getElementById('create-dialog').close();document.getElementById('theme-toggle').click()");
  await call('Emulation.setTouchEmulationEnabled', { enabled: false });
  await call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await new Promise(r => setTimeout(r, 500)); await screenshot('desktop-terminal');
  const overflow = await evaluate('document.documentElement.scrollWidth > innerWidth'); assert.equal(overflow, false);
  assert.deepEqual(errors, []);
  console.log('PASS: password login and incorrect-password handling, no password storage, folder navigation and exact cwd, themes, 320px narrow screen, horizontal touch scroll, Chinese text reader, compact keyboard layout and remembered-login reconnect; no uncaught errors.');
  console.log('PASS: late old-socket input release restores the original terminal without claiming another active owner or replaying input.');
  console.log('Screenshots: artifacts/mobile-*.png and artifacts/desktop-terminal.png');
} finally {
  if (ws?.readyState === WebSocket.OPEN) { try { await call('Browser.close', {}, false); } catch {} ws.close(); }
  processHandle.kill();
  await app.close();
  rmSync(dataDir, { recursive: true, force: true });
  // Browser profile may still be locked briefly by Chromium; it is isolated in .tools.
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}
