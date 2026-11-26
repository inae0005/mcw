import { generateKeyPairSync, sign } from 'node:crypto';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { spawnPty } from '../agent/pty-process.mjs';
const { WebSocket } = createRequire(import.meta.url)('ws');
// Keep integration commands out of the user's PSReadLine history and avoid
// accessing that protected directory from isolated tests.
export function isolatedPtySpawn(directory) {
  return (file, args, options) => {
    if (/(?:powershell|pwsh)\.exe$/i.test(file)) {
      const index = args.indexOf('-EncodedCommand');
      if (index < 0) throw new Error('Expected the Connection PowerShell bootstrap.');
      const historyPath = join(directory, 'psreadline-history.txt').replace(/'/g, "''");
      const script = Buffer.from(args[index + 1], 'base64').toString('utf16le')
        + `\nif (Get-Command Set-PSReadLineOption -ErrorAction SilentlyContinue) { Set-PSReadLineOption -HistorySavePath '${historyPath}' -HistorySaveStyle SaveNothing }`;
      args = [...args]; args[index + 1] = Buffer.from(script, 'utf16le').toString('base64');
    }
    return spawnPty(file, args, options);
  };
}
export function identity() {
  const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return { ...pair, publicKeyText: pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64') };
}
export function signature(key, challenge, encoding = 'ieee-p1363') {
  return { signature: sign('sha256', Buffer.from(challenge.message), { key: key.privateKey, dsaEncoding: encoding }).toString('base64'), encoding };
}
export class FakePty {
  constructor() { this.writes = []; this.exited = false; this.paused = false; this.size = []; }
  onData(fn) { this.dataHandler = fn; }
  onExit(fn) { this.exitHandler = fn; }
  output(text) { this.dataHandler?.(text); }
  write(text) { this.writes.push(text); }
  resize(cols, rows) { this.size = [cols, rows]; }
  pause() { this.paused = true; }
  resume() { this.paused = false; }
  kill() { if (!this.exited) { this.exited = true; this.exitHandler?.({ exitCode: 0 }); } }
}
export async function post(app, path, value, extraHeaders = {}) {
  const response = await fetch(`http://127.0.0.1:${app.port}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...extraHeaders }, body: JSON.stringify(value) });
  return { status: response.status, body: await response.json() };
}
export async function pairDevice(app, name = 'Test device') {
  const key = identity();
  if (app.auth.password?.configured) throw new Error('Use loginDevice for password mode.');
  const { code } = app.auth.newPairing();
  const result = await post(app, '/api/pair', { code, name, publicKey: key.publicKeyText });
  if (result.status !== 200) throw new Error(JSON.stringify(result));
  return { ...key, ...result.body };
}
export async function loginDevice(app, password, name = 'Test device') {
  const key = identity(); const result = await post(app, '/api/login', { password, name, publicKey: key.publicKeyText });
  if (result.status !== 200) throw new Error(JSON.stringify(result));
  return { ...key, ...result.body };
}
export async function connectDevice(app, device) {
  const c = await post(app, '/api/challenge', { deviceId: device.deviceId });
  const a = await post(app, '/api/auth', { deviceId: device.deviceId, challengeId: c.body.challengeId, ...signature(device, c.body) });
  if (a.status !== 200) throw new Error(JSON.stringify(a));
  const ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws`, { origin: `http://127.0.0.1:${app.port}` });
  const messages = [];
  const watchers = [];
  let closed = false;
  ws.on('message', raw => {
    const m = JSON.parse(raw.toString());
    messages.push(m);
    for (const w of [...watchers]) if (w.predicate(m)) { watchers.splice(watchers.indexOf(w), 1); clearTimeout(w.timer); w.resolve(m); }
  });
  ws.on('error', () => {});
  ws.on('close', () => { closed = true; });
  function wait(predicate, timeout = 5000) {
    const existing = messages.find(predicate);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const w = { predicate, resolve, timer: setTimeout(() => { watchers.splice(watchers.indexOf(w), 1); reject(new Error('Timed out waiting for WebSocket event; received: ' + JSON.stringify(messages.slice(-5)))); }, timeout) };
      watchers.push(w);
    });
  }
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  ws.send(JSON.stringify({ type: 'auth', ticket: a.body.ticket }));
  await wait(m => m.type === 'ready');
  return { ws, messages, wait, send: message => ws.send(JSON.stringify(message)), clear: () => { messages.length = 0; }, close: () => new Promise(resolve => { if (closed) return resolve(); ws.once('close', resolve); ws.close(); }) };
}
