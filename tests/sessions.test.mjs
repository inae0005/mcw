import test from 'node:test';
import assert from 'node:assert/strict';
import { SessionManager } from '../agent/sessions.mjs';
import { FakePty } from './helpers.mjs';
function setup(t) {
  const pty = new FakePty(); const manager = new SessionManager({ spawn: () => pty });
  t.after(() => manager.close());
  const a = { alive: true, device: { id: 'a', name: 'A' }, messages: [], send(m) { this.messages.push(m); } };
  const b = { alive: true, device: { id: 'b', name: 'B' }, messages: [], send(m) { this.messages.push(m); } };
  return { manager, pty, a, b };
}
test('detaching preserves process and reconstructs ANSI screen on reattach', async t => {
  const { manager, pty, a } = setup(t); const s = manager.create({}); await manager.attach(a, s.id);
  pty.output('\x1b[31mKEEP_ME\x1b[0m\r\n'); manager.detach(a);
  pty.output('AFTER_DISCONNECT\r\n'); await manager.attach(a, s.id);
  assert.equal(pty.exited, false);
  const snapshot = a.messages.filter(m => m.type === 'snapshot').at(-1);
  assert.match(snapshot.data, /KEEP_ME/); assert.match(snapshot.data, /AFTER_DISCONNECT/);
});
test('single input owner, takeover, and repeated input suppression', async t => {
  const { manager, pty, a, b } = setup(t); const s = manager.create({}); await manager.attach(a, s.id); await manager.attach(b, s.id);
  const input = { sessionId: s.id, inputId: 'unique-input-1', data: 'dangerous-if-repeated\r' };
  assert.throws(() => manager.input(b, input), { code: 'READ_ONLY' });
  manager.input(a, input); manager.input(a, input); assert.equal(pty.writes.length, 1);
  manager.claim(b, s.id); assert.throws(() => manager.input(a, { ...input, inputId: 'unique-input-2' }), { code: 'READ_ONLY' });
  manager.input(b, { ...input, inputId: 'unique-input-3' }); assert.equal(pty.writes.length, 2);
});
test('headless terminal answers cursor queries while no client is attached', async t => {
  const { manager, pty } = setup(t); const s = manager.create({});
  pty.output('hello\x1b[6n'); await manager.get(s.id).queue;
  assert.ok(pty.writes.some(value => /\x1b\[1;6R/.test(value)));
});
test('session input strips OSC palette color replies before writing to ConPTY', async t => {
  const { manager, pty, a } = setup(t); const s = manager.create({}); await manager.attach(a, s.id);
  const res1 = manager.input(a, { sessionId: s.id, inputId: 'osc-reply-only-1', data: '\x1b]10;rgb:c7c7/cdcd/d7d7\x1b\\\x1b]11;rgb:2828/2c2c/3434\x1b\\' });
  assert.deepEqual(res1, { duplicate: false });
  assert.equal(pty.writes.length, 0);
  assert.deepEqual(manager.input(a, { sessionId: s.id, inputId: 'osc-reply-only-1', data: '\x1b]10;rgb:c7c7/cdcd/d7d7\x1b\\' }), { duplicate: true });
  manager.input(a, { sessionId: s.id, inputId: 'osc-reply-mixed-2', data: '\x1b]12;rgb:ebeb/c3c3/6969\x07\x1b]4;1;rgb:e0e0/6c6c/7575\x1b\\hello\r' });
  assert.deepEqual(pty.writes, ['hello\r']);
});
test('invalid dimensions, excessive sessions and running-session deletion are rejected', async t => {
  const { manager, a } = setup(t);
  assert.throws(() => manager.create({ cols: 999999 }), { code: 'INVALID_SIZE' });
  assert.throws(() => manager.create({ shell: 'powershell.exe; injected' }), { code: 'INVALID_SHELL' });
  const s = manager.create({}); await manager.attach(a, s.id);
  await assert.rejects(manager.resize(a, s.id, -1, 24), { code: 'INVALID_SIZE' });
  await assert.rejects(manager.remove(s.id), { code: 'SESSION_RUNNING' });
  for (let i = 0; i < 7; i++) manager.create({});
  assert.throws(() => manager.create({}), { code: 'SESSION_LIMIT' });
});
