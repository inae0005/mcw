import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { FolderBrowser, localFolderPath } from '../agent/folders.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'connection-folders-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, browser: new FolderBrowser({ home: root, defaultPath: root }) };
}

test('folder paths accept local Windows drives and reject network, device and ambiguous paths', () => {
  assert.equal(localFolderPath('D:/项目/My App', 'win32'), 'D:\\项目\\My App');
  for (const input of ['D:relative', 'relative', '\\\\server\\share', '\\\\?\\C:\\Windows', 'C:\\x:stream', 'C:\\bad\0name', 'https://example.com', null, 5]) {
    assert.throws(() => localFolderPath(input, 'win32'), error => error.code === 'INVALID_PATH');
  }
});

test('folder browser provides roots, breadcrumbs, real directory names, filter and parent navigation', async t => {
  const { root, browser } = fixture(t);
  for (const name of ['project10', 'project2', "中文 O'Brien [项目] & demo"]) mkdirSync(join(root, name));
  writeFileSync(join(root, 'not-a-directory.txt'), 'private file contents');
  const roots = await browser.list(); assert.equal(roots.path, null); assert.ok(roots.entries.some(x => x.path === root));
  const result = await browser.list({ path: root });
  assert.equal(result.total, 3); assert.equal(result.nextOffset, null);
  assert.ok(!result.entries.some(x => x.name.includes('.txt')));
  assert.ok(result.entries.findIndex(x => x.name === 'project2') < result.entries.findIndex(x => x.name === 'project10'));
  assert.equal(result.breadcrumbs.at(-1).path, root);
  const filtered = await browser.list({ path: root, query: 'PROJECT' }); assert.equal(filtered.entries.length, 2);
  const child = await browser.list({ path: join(root, "中文 O'Brien [项目] & demo") });
  assert.equal(child.parent, root); assert.equal(child.total, 0); assert.equal(child.path, resolve(root, "中文 O'Brien [项目] & demo"));
});

test('folder pagination is bounded and returns the remaining entries without duplication', async t => {
  const { root, browser } = fixture(t);
  for (let i = 0; i < 87; i++) mkdirSync(join(root, `项目${i}`));
  const first = await browser.list({ path: root }); assert.equal(first.entries.length, 80); assert.equal(first.nextOffset, 80);
  const second = await browser.list({ path: root, offset: first.nextOffset }); assert.equal(second.entries.length, 7); assert.equal(second.nextOffset, null);
  assert.equal(new Set([...first.entries, ...second.entries].map(x => x.path)).size, 87);
});

test('folder failures and malformed requests return clear errors without modifying files', async t => {
  const { root, browser } = fixture(t); writeFileSync(join(root, 'file.txt'), 'unchanged');
  await assert.rejects(browser.list({ path: join(root, 'missing') }), e => e.code === 'FOLDER_MISSING');
  await assert.rejects(browser.list({ path: join(root, 'file.txt') }), e => e.code === 'NOT_DIRECTORY');
  await assert.rejects(browser.list({ path: root, offset: -1 }), e => e.code === 'INVALID_BROWSE');
  await assert.rejects(browser.list({ path: root, query: 'x'.repeat(201) }), e => e.code === 'INVALID_BROWSE');
});
