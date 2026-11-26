import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { compareVersions, publicUpdateInfo, resolveLocalApk } from '../agent/update.mjs';
import { LoginPassword, setLoginPassword } from '../agent/password.mjs';
import { AuthStore } from '../agent/auth.mjs';
import { identity } from './helpers.mjs';

test('version comparator handles SemVer strings cleanly', () => {
  assert.equal(compareVersions('0.7.0', '0.6.0'), 1);
  assert.equal(compareVersions('v0.7.0', '0.7.0'), 0);
  assert.equal(compareVersions('0.6.9', '0.7.0'), -1);
});

test('update resolver prefers release/LATEST.txt over artifacts and strips filesystem paths', t => {
  const root = mkdtempSync(join(tmpdir(), 'connection-update-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const apkContent = Buffer.from('fake-apk-bytes-v0.7.0');
  const sha = createHash('sha256').update(apkContent).digest('hex');

  mkdirSync(join(root, 'release', 'v0.7.0'), { recursive: true });
  writeFileSync(join(root, 'release', 'LATEST.txt'), 'v0.7.0\n');
  writeFileSync(join(root, 'release', 'v0.7.0', 'Connection-Android-v0.7.0.apk'), apkContent);
  writeFileSync(join(root, 'release', 'v0.7.0', 'RELEASE-NOTES.md'), '# v0.7.0 notes');
  writeFileSync(join(root, 'release', 'v0.7.0', 'release-manifest.json'), JSON.stringify({
    version: '0.7.0',
    androidVersionCode: 9,
    assets: [{ platform: 'android-apk', file: 'Connection-Android-v0.7.0.apk', sha256: sha }]
  }));

  const resolved = resolveLocalApk(root);
  assert.equal(resolved.available, true);
  assert.equal(resolved.versionName, '0.7.0');
  assert.equal(resolved.versionCode, 9);
  assert.equal(resolved.sha256, sha);
  assert.equal(resolved.bytes, apkContent.length);

  const pub = publicUpdateInfo(root, '0.7.0');
  assert.equal(pub.agentVersion, '0.7.0');
  assert.equal(pub.apk.filePath, undefined);
  assert.equal(pub.apk.downloadPath, '/api/update/apk');
  assert.match(pub.apk.releaseNotes, /v0\.7\.0 notes/);
});

test('username + password authentication requires both matching credentials while staying backward compatible', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'connection-userpass-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  await setLoginPassword(dir, 'MyStrongPass-2026', 'alice');
  const lp = new LoginPassword(dir);
  assert.equal(lp.requireUsername, true);
  await lp.verify('MyStrongPass-2026', 'alice');
  await assert.rejects(lp.verify('MyStrongPass-2026', 'bob'), { code: 'LOGIN_FAILED' });
  await assert.rejects(lp.verify('MyStrongPass-2026', ''), { code: 'LOGIN_FAILED' });
  await assert.rejects(lp.verify('WrongPass-2026', 'alice'), { code: 'LOGIN_FAILED' });

  const auth = new AuthStore(dir, { password: lp });
  const key = identity();
  await assert.rejects(auth.login({ username: 'bob', password: 'MyStrongPass-2026', name: 'Phone', publicKey: key.publicKeyText }), { code: 'LOGIN_FAILED' });
  const ok = await auth.login({ username: 'alice', password: 'MyStrongPass-2026', name: 'Phone', publicKey: key.publicKeyText });
  assert.ok(ok.deviceId);
});
