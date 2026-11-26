import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { createAgent } from '../agent/server.mjs';
import { setLoginPassword } from '../agent/password.mjs';
import { isolatedPtySpawn } from './helpers.mjs';
const { WebSocket } = createRequire(import.meta.url)('ws');
const browser = process.env.CONNECTION_TEST_BROWSER || ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
if (!browser) throw new Error('Chromium is required.');
mkdirSync('artifacts', { recursive: true }); mkdirSync('.tools', { recursive: true });
const dataDir = mkdtempSync(resolve('artifacts/input-test-'));
const profile = mkdtempSync(resolve('.tools/input-browser-'));
const listingRoot = resolve(dataDir, 'files');
mkdirSync(listingRoot);
const listingNames = ['README.md', 'package.json', '中文项目说明文档.txt', 'long_' + 'filename_'.repeat(6) + 'END.txt'];
for (const name of listingNames) writeFileSync(resolve(listingRoot, name), 'test fixture');
mkdirSync(resolve(listingRoot, 'src'));
const writes = [];
const testPassword = 'input-test-secret-62';
await setLoginPassword(dataDir, testPassword);
const spawnTestPty = isolatedPtySpawn(dataDir);
const app = await createAgent({ port: 0, dataDir, writeRuntime: false, spawn: (...args) => {
  const pty = spawnTestPty(...args); const original = pty.write.bind(pty);
  pty.write = text => { writes.push(text); return original(text); }; return pty;
} });
const processHandle = spawn(browser, ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-background-networking', '--no-first-run', `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
let ws, sessionId, nextId = 0;
const pending = new Map();
const errors = [];
async function call(method, params = {}, target = true) {
  const id = ++nextId;
  const result = new Promise((resolve, reject) => { const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Timeout: ${method}`)); }, 15000); pending.set(id, { resolve, reject, timer }); });
  ws.send(JSON.stringify({ id, method, params, ...(target && sessionId ? { sessionId } : {}) })); return result;
}
async function evaluate(expression) {
  const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
}
async function until(expression, timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) { if (await evaluate(expression)) return; await new Promise(r => setTimeout(r, 100)); }
  throw new Error(`Condition failed: ${expression}\n${await evaluate('document.body.innerText')}`);
}
try {
  const debugUrl = await new Promise((resolve, reject) => {
    let text = ''; const timer = setTimeout(() => reject(new Error('Chromium did not start')), 15000);
    processHandle.once('error', reject);
    processHandle.stderr.on('data', chunk => { text += chunk; const match = text.match(/DevTools listening on (ws:\/\/\S+)/); if (match) { clearTimeout(timer); resolve(match[1]); } });
  });
  ws = new WebSocket(debugUrl); await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  ws.on('message', raw => { const m = JSON.parse(raw.toString()); if (pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); clearTimeout(p.timer); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); } if (m.method === 'Runtime.exceptionThrown') errors.push(m.params); });
  const target = await call('Target.createTarget', { url: 'about:blank' }, false);
  ({ sessionId } = await call('Target.attachToTarget', { targetId: target.targetId, flatten: true }, false));
  await call('Page.enable'); await call('Runtime.enable');
  await call('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  await call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await call('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36', platform: 'Linux armv8l' });
  await call('Page.navigate', { url: app.origin });
  await until('window.Terminal && typeof document.getElementById("pair-form")?.onsubmit === "function"');
  await evaluate(`{const Original = window.Terminal;window.Terminal = class extends Original {constructor(options){super(options);window.testTerminal=this;}};document.getElementById('login-password').value=${JSON.stringify(testPassword)};document.getElementById('pair-form').requestSubmit();}`);
  await until('document.getElementById("status").textContent === "已连接"');
  await evaluate(`document.getElementById('new-session').click();document.getElementById('cwd').value=${JSON.stringify(listingRoot)};document.getElementById('create-form').requestSubmit()`);
  await until('document.getElementById("terminal").innerText.includes("PS ")', 20000);
  await new Promise(r => setTimeout(r, 800));
  const startupWrites = writes.slice();
  assert.equal(await evaluate('window.testTerminal.textarea.readOnly'), true);
  await evaluate("document.getElementById('terminal').click()");
  assert.equal(await evaluate('document.activeElement.id'), 'command-input', 'phone terminal tap should focus stable editor');
  await call('Input.insertText', { text: "Write-Output ('COMPOSER_' + 'OK')" });
  assert.equal(await evaluate('document.getElementById("command-input").value'), "Write-Output ('COMPOSER_' + 'OK')");
  await evaluate("document.getElementById('send-command').click()");
  await until('document.getElementById("terminal").innerText.includes("COMPOSER_OK")');
  await evaluate("document.getElementById('command-input').focus()");
  await call('Input.imeSetComposition', { text: '中文候选词', selectionStart: 5, selectionEnd: 5 });
  const beforeCompositionSend = writes.length;
  await evaluate("document.getElementById('send-command').click()");
  await new Promise(r => setTimeout(r, 150));
  assert.equal(writes.length, beforeCompositionSend, 'unfinished IME candidate must not be submitted');
  await call('Input.insertText', { text: "Write-Output ('IME_' + '中文')" });
  await evaluate("document.getElementById('send-command').click()");
  await until('document.getElementById("terminal").innerText.includes("IME_中文")');
  assert.equal(writes.filter(text => text.includes("Write-Output ('IME_' + '中文')")).length, 1);
  await evaluate("document.getElementById('command-input').value='Clear-Host; ls';document.getElementById('send-command').click()");
  await until('document.getElementById("terminal").innerText.includes("README.md")');
  await new Promise(r => setTimeout(r, 250));
  const listing = await evaluate('(async () => { const {terminalText}=await import("./display.js"); return terminalText(window.testTerminal); })()');
  for (const name of [...listingNames, 'src/']) assert.ok(listing.replace(/\n/g, '').includes(name), `Mobile ls missing ${name}`);
  assert.ok(app.sessions.list()[0].cols < 80, 'test must exercise the narrow PowerShell listing');
  await evaluate("document.getElementById('toast').hidden=true;document.getElementById('command-input').blur()");
  await new Promise(r => setTimeout(r, 150));
  const listingScreenshot = await call('Page.captureScreenshot', { format: 'png' });
  writeFileSync('artifacts/mobile-ls.png', Buffer.from(listingScreenshot.data, 'base64'));
  await evaluate("document.getElementById('mobile-input-mode').value='direct';document.getElementById('mobile-input-mode').dispatchEvent(new Event('change'))");
  assert.equal(await evaluate('window.testTerminal.textarea.readOnly'), false);
  await evaluate('window.testTerminal.focus()');
  await call('Input.insertText', { text: "Write-Output ('DIRECT_' + '中文')" });
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await until('document.getElementById("terminal").innerText.includes("DIRECT_中文")');
  const report = { startupWrites, writes, errors, terminal: await evaluate('document.getElementById("terminal").innerText') };
  writeFileSync('artifacts/input-diagnostic.json', JSON.stringify(report, null, 2));
  assert.ok(!writes.some(text => /NaN|undefined/.test(text)), 'Generated terminal input contained invalid values');
  assert.deepEqual(errors, []);
  console.log('PASS: real PowerShell + mobile browser, full ls filenames, editor tap routing, IME composition commit, exact-once submission and optional direct Chinese input; no NaN generated.');
} finally {
  if (ws?.readyState === WebSocket.OPEN) { try { await call('Browser.close', {}, false); } catch {} ws.close(); }
  processHandle.kill(); await app.close(); rmSync(dataDir, { recursive: true, force: true });
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}
