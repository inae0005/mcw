import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import http from 'node:http';
import { createAgent } from '../agent/server.mjs';
import { FakePty, pairDevice, connectDevice, post, identity } from './helpers.mjs';
const { WebSocket } = createRequire(import.meta.url)('ws');
async function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'connection-server-')); const ptys = [];
  const app = await createAgent({ port: 0, dataDir: dir, writeRuntime: false, spawn: () => { const p = new FakePty(); ptys.push(p); return p; } });
  t.after(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); }); return { app, ptys };
}
test('HTTP rejects hostile origins and unprivileged admin access; serves local assets', async t => {
  const { app } = await setup(t);
  const bad = await post(app, '/api/pair', {}, { Origin: 'https://attacker.invalid' }); assert.equal(bad.status, 403);
  const admin = await post(app, '/api/admin/pair', {}); assert.equal(admin.status, 403);
  const page = await fetch(`http://127.0.0.1:${app.port}/`); assert.equal(page.status, 200); assert.match(await page.text(), /Connection/); assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  const secret = await fetch(`http://127.0.0.1:${app.port}/.connection-data/devices.json`); assert.equal(secret.status, 404);
  const js = await fetch(`http://127.0.0.1:${app.port}/vendor/xterm.js`); assert.equal(js.status, 200); await js.arrayBuffer();
});
test('Chinese device names survive UTF-8 split across HTTP chunks', async t => {
  const { app } = await setup(t); const key = identity();
  const data = Buffer.from(JSON.stringify({ code: app.auth.newPairing().code, name: '中文手机', publicKey: key.publicKeyText }));
  const split = data.indexOf(Buffer.from('中')) + 1;
  const result = await new Promise((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port: app.port, path: '/api/pair', method: 'POST', agent: false, headers: { 'Content-Type': 'application/json' } }, response => {
      const chunks = []; response.on('data', x => chunks.push(x)); response.on('end', () => resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))));
    });
    request.on('error', reject); request.write(data.subarray(0, split)); setTimeout(() => request.end(data.subarray(split)), 10);
  });
  assert.equal(result.name, '中文手机');
});
test('WebSocket origin validation happens before accepting a connection', async t => {
  const { app } = await setup(t);
  await new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws`, { origin: 'https://evil.invalid' });
    ws.on('unexpected-response', (_request, response) => { assert.equal(response.statusCode, 403); response.resume(); ws.terminate(); resolve(); });
    ws.on('open', () => { ws.close(); reject(new Error('Hostile origin accepted')); }); ws.on('error', () => {});
  });
});
test('paired client creates, detaches and recovers one persistent session; revoke disconnects', async t => {
  const { app, ptys } = await setup(t); const device = await pairDevice(app);
  const a = await connectDevice(app, device); a.send({ type: 'create' });
  const first = await a.wait(m => m.type === 'snapshot');
  ptys[0].output('BEFORE_DROP\r\n'); await a.wait(m => m.type === 'output' && m.data.includes('BEFORE_DROP'));
  await a.close(); ptys[0].output('WHILE_OFFLINE\r\n');
  const b = await connectDevice(app, device); b.send({ type: 'attach', sessionId: first.session.id });
  const restored = await b.wait(m => m.type === 'snapshot');
  assert.match(restored.data, /BEFORE_DROP/); assert.match(restored.data, /WHILE_OFFLINE/); assert.equal(ptys.length, 1); assert.equal(ptys[0].exited, false);
  b.send({ type: 'input', sessionId: first.session.id, inputId: 'integration-input', data: 'echo yes\r' });
  await b.wait(m => m.type === 'inputAck'); assert.deepEqual(ptys[0].writes, ['echo yes\r']);
  const closed = new Promise(resolve => b.ws.once('close', resolve));
  app.revoked(device.deviceId); await closed;
  const denied = await post(app, '/api/challenge', { deviceId: device.deviceId }); assert.equal(denied.status, 401);
});

test('folder browsing requires WebSocket authentication before exposing directory data', async t => {
  const { app } = await setup(t);
  const ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws`, { origin: app.origin });
  const response = new Promise((resolve, reject) => { ws.once('message', raw => resolve(JSON.parse(raw.toString()))); ws.once('error', reject); });
  await new Promise(resolve => ws.once('open', resolve));
  ws.send(JSON.stringify({ type: 'browse', requestId: 'unauthorized-browse' }));
  const message = await response; assert.equal(message.code, 'AUTH_FAILED'); assert.notEqual(message.type, 'folders');
  ws.close();
});

test('paired client browses a Chinese project directory and creates a shell with that exact cwd', async t => {
  const { app } = await setup(t);
  const root = mkdtempSync(join(tmpdir(), 'connection-project-'));
  const child = join(root, "中文 O'Brien & demo"); mkdirSync(child);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const device = await pairDevice(app); const client = await connectDevice(app, device);
  client.send({ type: 'browse', requestId: 'browse-project-1', path: root });
  const listing = await client.wait(m => m.type === 'folders' && m.requestId === 'browse-project-1');
  assert.equal(listing.entries[0].path, child);
  client.send({ type: 'create', cwd: listing.entries[0].path, title: 'Folder-selected shell' });
  const snapshot = await client.wait(m => m.type === 'snapshot'); assert.equal(snapshot.session.cwd, child);
  await client.close();
});
