import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { SessionManager } from '../agent/sessions.mjs';
import { isolatedPtySpawn } from './helpers.mjs';

test('real PowerShell lists all names on narrow screens and preserves objects, filtering and wide tables', { timeout: 60000, skip: process.platform !== 'win32' }, async () => {
  mkdirSync('artifacts', { recursive: true });
  const root = mkdtempSync(resolve('artifacts/listing-test-'));
  const folder = 'folder with space';
  const names = ['alpha.txt', "space and 'quote'.md", '中文文件与说明.txt', 'long_' + 'filename_'.repeat(9) + 'END.txt', ...Array.from({ length: 24 }, (_, i) => `entry_${String(i).padStart(2, '0')}.txt`)];
  for (const name of names) writeFileSync(join(root, name), 'listing test');
  mkdirSync(join(root, folder));
  writeFileSync(join(root, folder, 'nested.txt'), 'nested');
  const manager = new SessionManager({ spawn: isolatedPtySpawn(root) });
  let serial = 0;
  function screen(s) {
    const buffer = s.headless.buffer.active;
    return Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i)?.translateToString(true) || '').join('\n');
  }
  async function waitFor(s, check, label) {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const text = screen(s);
      if (check(text)) return text;
      await new Promise(r => setTimeout(r, 40));
    }
    throw new Error(`${label}\n${screen(s)}`);
  }
  async function run(s, command) {
    const id = ++serial;
    const marker = `LIST_DONE_${id}`;
    s.pty.write(`${command}; Write-Output ('LIST_DONE_' + ${id})\r`);
    const text = await waitFor(s, t => t.replace(/\n/g, '').includes(marker), command);
    return text.slice(0, text.lastIndexOf(marker));
  }
  try {
    for (const cols of [20, 40, 50, 80, 120]) {
      const info = manager.create({ cwd: root, cols, rows: 24 });
      const s = manager.get(info.id);
      await waitFor(s, t => /PS /.test(t), 'PowerShell ready');
      const listing = await run(s, 'ls');
      const unwrapped = listing.replace(/\n/g, '');
      for (const name of [...names, folder]) {
        // The native wide table indents wrapped continuation lines beneath Name.
        const visible = cols < 80 ? unwrapped : unwrapped.replace(/\s/g, '');
        const expected = cols < 80 ? name : name.replace(/\s/g, '');
        assert.ok(visible.includes(expected), `Missing ${name} at ${cols} columns:\n${listing}`);
      }
      if (cols < 80) {
        assert.ok(unwrapped.includes(folder + '/'), 'folders must be identifiable');
        assert.match(unwrapped, /\d{4}-\d{2}-\d{2} \d{2}:\d{2}/, 'metadata must remain available');
      } else {
        assert.match(unwrapped, /LastWriteTime/, 'wide screens retain the normal table');
        assert.match(unwrapped, /Length\s+Name/);
      }
      const verification = await run(s, "$f = @(ls -File -Filter '*.txt'); 'OBJECT_' + ($f[0] -is [System.IO.FileInfo]); 'COUNT_' + $f.Count; 'ALIAS_' + (Get-Alias ls).Definition; 'NESTED_' + (@(ls -Recurse -File).Count)");
      const joined = verification.replace(/\n/g, '');
      assert.ok(joined.includes('OBJECT_True'));
      assert.ok(joined.includes(`COUNT_${names.filter(n => n.endsWith('.txt')).length}`));
      assert.ok(joined.includes('ALIAS_Get-ChildItem'));
      assert.ok(joined.includes(`NESTED_${names.length + 1}`));
      const explicit = await run(s, "ls -File -Filter 'alpha.txt' | Format-List Name,Length");
      assert.match(explicit.replace(/\n/g, ''), /Name\s*:\s*alpha\.txt/);
      s.pty.kill(); await s.pty.closed;
    }
  } finally {
    await manager.close();
    rmSync(root, { recursive: true, force: true });
  }
});
