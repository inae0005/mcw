import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AuthStore } from '../agent/auth.mjs';
import { identity, signature } from './helpers.mjs';

function fixture(t, options) { const dir = mkdtempSync(join(tmpdir(), 'connection-auth-')); t.after(() => rmSync(dir, { recursive: true, force: true })); return { auth: new AuthStore(dir, options), dir }; }
function pair(auth) { const key = identity(); return { ...key, ...auth.pair({ code: auth.newPairing().code, name: '测试手机', publicKey: key.publicKeyText }) }; }
test('pairing code expires and is single use', t => {
  let now = 1000; const { auth } = fixture(t, { now: () => now }); const key = identity();
  const expired = auth.newPairing(); now += 300001;
  assert.throws(() => auth.pair({ code: expired.code, name: 'A', publicKey: key.publicKeyText }), { code: 'PAIR_INVALID' });
  const valid = auth.newPairing(); auth.pair({ code: valid.code, name: 'A', publicKey: key.publicKeyText });
  assert.throws(() => auth.pair({ code: valid.code, name: 'B', publicKey: key.publicKeyText }), { code: 'PAIR_INVALID' });
});
test('browser and Android ECDSA formats authenticate, tickets cannot be replayed', t => {
  const { auth } = fixture(t); const d = pair(auth);
  for (const encoding of ['ieee-p1363', 'der']) {
    const c = auth.challenge(d.deviceId);
    const a = auth.authenticate({ deviceId: d.deviceId, challengeId: c.challengeId, ...signature(d, c, encoding) });
    assert.equal(auth.consumeTicket(a.ticket).name, '测试手机');
    assert.throws(() => auth.consumeTicket(a.ticket), { code: 'AUTH_FAILED' });
    assert.throws(() => auth.authenticate({ deviceId: d.deviceId, challengeId: c.challengeId, ...signature(d, c, encoding) }), { code: 'AUTH_FAILED' });
  }
});
test('challenge cannot be signed by another device or moved to another identity', t => {
  const { auth } = fixture(t); const a = pair(auth), b = pair(auth);
  const challenge = auth.challenge(a.deviceId);
  assert.throws(() => auth.authenticate({ deviceId: a.deviceId, challengeId: challenge.challengeId, ...signature(b, challenge) }), { code: 'AUTH_FAILED' });
  const second = auth.challenge(a.deviceId);
  assert.throws(() => auth.authenticate({ deviceId: b.deviceId, challengeId: second.challengeId, ...signature(a, second) }), { code: 'AUTH_FAILED' });
});
test('revocation persists and invalidates outstanding credentials', t => {
  const { auth, dir } = fixture(t); const d = pair(auth); const c = auth.challenge(d.deviceId);
  const a = auth.authenticate({ deviceId: d.deviceId, challengeId: c.challengeId, ...signature(d, c) });
  auth.revoke(d.deviceId);
  assert.throws(() => auth.consumeTicket(a.ticket), { code: 'AUTH_FAILED' });
  const loaded = new AuthStore(dir);
  assert.equal(loaded.serverId, auth.serverId); assert.equal(loaded.device(d.deviceId), undefined);
  assert.throws(() => loaded.challenge(d.deviceId), { code: 'DEVICE_UNKNOWN' });
});
test('expired challenge and expired socket ticket are rejected', t => {
  let now = 1000; const { auth } = fixture(t, { now: () => now }); const d = pair(auth); const c = auth.challenge(d.deviceId);
  now += 30001;
  assert.throws(() => auth.authenticate({ deviceId: d.deviceId, challengeId: c.challengeId, ...signature(d, c) }), { code: 'AUTH_FAILED' });
  const next = auth.challenge(d.deviceId); const a = auth.authenticate({ deviceId: d.deviceId, challengeId: next.challengeId, ...signature(d, next) });
  now += 30001; assert.throws(() => auth.consumeTicket(a.ticket), { code: 'AUTH_FAILED' });
});
