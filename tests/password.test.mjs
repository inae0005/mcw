import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AuthStore } from '../agent/auth.mjs';
import { LoginPassword, setLoginPassword, passwordPath, installPasswordSetup } from '../agent/password.mjs';
import { createAgent } from '../agent/server.mjs';
import { identity, signature, post, connectDevice, FakePty } from './helpers.mjs';

const PASSWORD = 'test-login-Secret-93';
function directory(t) { const dir = mkdtempSync(join(tmpdir(), 'connection-password-')); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir; }
async function configured(t) { const dir = directory(t); await setLoginPassword(dir, PASSWORD); const password = new LoginPassword(dir); return { dir, password, auth: new AuthStore(dir, { password }) }; }
const payload = (key, password = PASSWORD) => ({ password, name: '密码登录手机', publicKey: key.publicKeyText });

test('password is salted and hashed on disk; wrong and missing passwords fail closed', async t => {
  const { dir, password } = await configured(t);
  const stored = readFileSync(passwordPath(dir), 'utf8'); assert.ok(!stored.includes(PASSWORD));
  await password.verify(PASSWORD);
  for (const value of ['wrong-password', '', undefined, { password: PASSWORD }]) await assert.rejects(password.verify(value), { code: 'LOGIN_FAILED' });
  await assert.rejects(new LoginPassword(directory(t)).verify(PASSWORD), { code: 'PASSWORD_NOT_SET' });
  const other = directory(t); await setLoginPassword(other, PASSWORD);
  assert.notEqual(JSON.parse(stored).key, JSON.parse(readFileSync(passwordPath(other), 'utf8')).key);
});
test('password login reuses the same device and still requires a valid signed challenge', async t => {
  const { auth } = await configured(t); const key = identity();
  const a = await auth.login(payload(key)); const b = await auth.login(payload(key));
  assert.equal(a.deviceId, b.deviceId); assert.equal(auth.list().length, 1);
  const challenge = auth.challenge(a.deviceId);
  const ticket = auth.authenticate({ deviceId: a.deviceId, challengeId: challenge.challengeId, ...signature(key, challenge, 'der') });
  assert.equal(auth.consumeTicket(ticket.ticket).id, a.deviceId);
  assert.throws(() => auth.consumeTicket(ticket.ticket), { code: 'AUTH_FAILED' });
  assert.throws(() => auth.newPairing(), { code: 'PASSWORD_MODE' });
  assert.throws(() => auth.pair({ code: PASSWORD }), { code: 'PASSWORD_MODE' });
});
test('password attempts are bounded and recover after the limit window', async t => {
  const dir = directory(t); await setLoginPassword(dir, PASSWORD); let now = 1000;
  const password = new LoginPassword(dir, { now: () => now });
  for (let i = 0; i < 10; i++) await assert.rejects(password.verify('wrong-password'), { code: 'LOGIN_FAILED' });
  await assert.rejects(password.verify(PASSWORD), { code: 'RATE_LIMIT' });
  now += 60001; await password.verify(PASSWORD);
});
test('changing password invalidates remembered devices after restart and preserves server identity', async t => {
  const { dir, auth } = await configured(t); const key = identity(); const device = await auth.login(payload(key));
  const oldServerId = auth.serverId;
  await setLoginPassword(dir, 'replacement-secret-31');
  const restarted = new AuthStore(dir, { password: new LoginPassword(dir) });
  assert.equal(restarted.serverId, oldServerId);
  assert.throws(() => restarted.challenge(device.deviceId), { code: 'DEVICE_UNKNOWN' });
  await assert.rejects(restarted.login(payload(key)), { code: 'LOGIN_FAILED' });
  const next = await restarted.login(payload(key, 'replacement-secret-31'));
  assert.notEqual(next.deviceId, device.deviceId);
});
test('prepared password is imported once without copying plaintext or replacing devices', async t => {
  const setup = directory(t), data = directory(t); const auth = new AuthStore(data); const key = identity();
  auth.pair({ code: auth.newPairing().code, name: '旧设备', publicKey: key.publicKeyText });
  await setLoginPassword(setup, PASSWORD);
  assert.equal(installPasswordSetup(setup, data), true);
  assert.equal(existsSync(passwordPath(setup)), false); assert.equal(installPasswordSetup(setup, data), false);
  assert.equal(JSON.parse(readFileSync(join(data, 'devices.json'), 'utf8')).serverId, auth.serverId);
  await new LoginPassword(data).verify(PASSWORD);
});
test('HTTP password login opens authenticated terminals; revoked clients must log in again', async t => {
  const dir = directory(t); await setLoginPassword(dir, PASSWORD);
  const app = await createAgent({ port: 0, dataDir: dir, writeRuntime: false, spawn: () => new FakePty() });
  t.after(() => app.close()); const key = identity();
  const health = await (await fetch(app.origin + '/api/health')).json();
  assert.equal(health.authMode, 'password'); assert.equal(app.pairing, null); assert.ok(!JSON.stringify(health).includes(PASSWORD));
  const wrong = await post(app, '/api/login', payload(key, 'wrong-password')); assert.equal(wrong.status, 401);
  const logged = await post(app, '/api/login', payload(key)); assert.equal(logged.status, 200);
  const device = { ...key, ...logged.body }; const client = await connectDevice(app, device);
  t.after(() => client.close()); client.send({ type: 'create' }); await client.wait(m => m.type === 'snapshot');
  app.revoked(device.deviceId); await client.wait(m => m.type === 'revoked');
  const next = await post(app, '/api/login', payload(key)); assert.equal(next.status, 200); assert.notEqual(next.body.deviceId, device.deviceId);
  const hostDenial = await post(app, '/api/login', payload(key), { Origin: 'https://attacker.invalid' }); assert.equal(hostDenial.status, 403);
});
