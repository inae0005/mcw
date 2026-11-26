import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createAgent } from '../agent/server.mjs';
import { pairDevice, connectDevice, isolatedPtySpawn } from './helpers.mjs';
if (process.platform !== 'win32') { console.log('SKIP: Windows ConPTY test requires Windows.'); process.exit(0); }
mkdirSync('artifacts', { recursive: true });
const dir = mkdtempSync(resolve('artifacts/pty-test-'));
const app = await createAgent({ port: 0, dataDir: dir, writeRuntime: false, spawn: isolatedPtySpawn(dir) });
let a, b;
try {
  const device = await pairDevice(app, 'PTY integration test');
  a = await connectDevice(app, device); a.send({ type: 'create', cwd: process.cwd(), title: '真实 PowerShell 验证' });
  const first = await a.wait(m => m.type === 'snapshot');
  await a.wait(m => m.type === 'control' && m.writable);
  // Wait until the interactive PowerShell prompt is ready before sending test input.
  await a.wait(m => m.type === 'output' && /PS /.test(m.data), 15000);
  a.send({ type: 'input', sessionId: first.session.id, inputId: 'real-input-1', data: "$connectionValue = 41; Write-Output ('STATE_' + ($connectionValue + 1)); 1..4 | ForEach-Object { Start-Sleep -Milliseconds 400; Write-Output ('TICK_' + $_) }\r" });
  await a.wait(m => m.type === 'output' && m.data.includes('STATE_42'), 15000);
  await a.close(); a = null;
  await new Promise(resolve => setTimeout(resolve, 2200));
  b = await connectDevice(app, device); b.send({ type: 'attach', sessionId: first.session.id });
  const recovered = await b.wait(m => m.type === 'snapshot', 10000);
  assert.match(recovered.data, /TICK_4/); assert.equal(recovered.session.status, 'running');
  await b.wait(m => m.type === 'control' && m.writable); b.clear();
  b.send({ type: 'input', sessionId: first.session.id, inputId: 'real-input-2', data: "Write-Output ('PERSIST_' + $connectionValue)\r" });
  await b.wait(m => m.type === 'output' && m.data.includes('PERSIST_41'), 10000);
  b.send({ type: 'resize', sessionId: first.session.id, cols: 100, rows: 30 });
  await b.wait(m => m.type === 'resized' && m.cols === 100);
  b.clear();
  b.send({ type: 'input', sessionId: first.session.id, inputId: 'real-sleep', data: "Write-Output ('SLEEP' + 'BEGIN'); Start-Sleep -Seconds 30\r" });
  await b.wait(m => m.type === 'output' && m.data.includes('SLEEPBEGIN'), 10000);
  b.clear(); b.send({ type: 'input', sessionId: first.session.id, inputId: 'real-ctrlc', data: '\x03' });
  await b.wait(m => m.type === 'output' && m.data.includes('PS '), 10000);
  b.send({ type: 'stop', sessionId: first.session.id }); await b.wait(m => m.type === 'exit', 10000);
  b.clear(); b.send({ type: 'create', shell: 'cmd', cwd: process.cwd() });
  const cmd = await b.wait(m => m.type === 'snapshot');
  await b.wait(m => m.type === 'control' && m.writable);
  await b.wait(m => m.type === 'output' && m.data.includes('>'), 10000);
  b.send({ type: 'input', sessionId: cmd.session.id, inputId: 'real-cmd-exit', data: 'echo CMD_OK & exit\r' });
  await b.wait(m => m.type === 'exit' && m.sessionId === cmd.session.id, 10000);
  console.log('PASS: PowerShell and CMD, streaming, disconnect continuation, snapshots, variable persistence, resize, Ctrl+C, explicit termination and natural exit.');
} finally {
  await a?.close(); await b?.close(); await app.close();
  rmSync(dir, { recursive: true, force: true });
}
