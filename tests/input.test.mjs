import test from 'node:test';
import assert from 'node:assert/strict';
import { commandInput, commandInputParts, composerSubmitParts, slashSyncDiff, terminalKeyInput, validTerminalInput, stripTuiColorReplies, sanitizeTerminalData, InputRecovery } from '../web/input.js';

test('editor input preserves Chinese, numeric-looking strings and literal NaN exactly', () => {
  for (const text of ['echo NaN', '00123', 'echo 中文', 'Get-Date', 'echo undefined', 'NaN', '0']) {
    assert.equal(commandInput(text), text + '\r'); assert.equal(validTerminalInput(text), true);
  }
  assert.equal(commandInput('第一行\n第二行\n', true), '\x1b[200~第一行\r第二行\x1b[201~\r');
  assert.deepEqual(commandInputParts('/model', false), ['/model\r']);
  assert.deepEqual(commandInputParts('/model', true), ['\x1b[200~/model\x1b[201~', '\r']);
  assert.deepEqual(commandInputParts('/', true), ['/']);
  assert.deepEqual(commandInputParts('/', false), ['/\r']);
  assert.equal(terminalKeyInput('slash'), '/');
  assert.equal(terminalKeyInput('backspace'), '\x7f');
  assert.equal(terminalKeyInput('up', false), '\x1b[A');
  assert.equal(terminalKeyInput('up', true), '\x1bOA');
  assert.equal(terminalKeyInput('shift-tab', true), '\x1b[Z');
  assert.throws(() => commandInput(NaN), TypeError);
});
test('live slash filtering syncs incremental edits and submits without duplicating synced prefix', () => {
  assert.deepEqual(slashSyncDiff('', '/'), { seq: '/', nextSynced: '/' });
  assert.deepEqual(slashSyncDiff('/', '/mo'), { seq: 'mo', nextSynced: '/mo' });
  assert.deepEqual(slashSyncDiff('/mo', '/m'), { seq: '\x7f', nextSynced: '/m' });
  assert.deepEqual(slashSyncDiff('/mo', ''), { seq: '\x7f\x7f\x7f', nextSynced: '' });
  assert.deepEqual(slashSyncDiff('/btw', '/btw 你好'), { seq: '', nextSynced: '/btw' });
  assert.deepEqual(composerSubmitParts('/mo', { bracketedPaste: true, synced: '/mo', pressEnter: true }), ['\r']);
  assert.deepEqual(composerSubmitParts('/btw 你好', { bracketedPaste: true, synced: '/btw', pressEnter: true }), ['\x1b[200~ 你好\x1b[201~', '\r']);
  assert.deepEqual(composerSubmitParts('hello', { bracketedPaste: true, synced: '/mo', pressEnter: true }), ['\x7f\x7f\x7f\x1b[200~hello\x1b[201~', '\r']);
  assert.deepEqual(composerSubmitParts('claude', { bracketedPaste: true, synced: '', pressEnter: false }), ['claude']);
  assert.deepEqual(composerSubmitParts('/mo', { bracketedPaste: true, synced: '/mo', pressEnter: false }), []);
});
test('malformed numeric terminal replies are rejected without stripping ordinary text', () => {
  for (const text of [NaN, undefined, null, '', '\x1b[NaN;2R', '\x1b[1;NaNR', '\x1b[NaN;NaNR', '\x1b[?Infinity;undefinedR', '\x1bP1$rNaN q\x1b\\']) assert.equal(validTerminalInput(text), false);
  for (const text of ['\x1b[1;2R', '\x1b[A', '\x03', '\r', 'Write-Output NaN', '\x1b[200~echo NaN\x1b[201~\r']) assert.equal(validTerminalInput(text), true);
});
test('touch-scroll SGR wheel NaN coordinates are repaired and broken non-wheel mouse events are dropped', () => {
  assert.equal(sanitizeTerminalData('\x1b[<64;NaN;NaNM'), '\x1b[<64;1;1M');
  assert.equal(sanitizeTerminalData('\x1b[<65;NaN;NaNM'), '\x1b[<65;1;1M');
  assert.equal(sanitizeTerminalData('\x1b[<0;NaN;NaNM'), '');
  assert.equal(sanitizeTerminalData('\x1b]10;rgb:c7c7/cdcd/d7d7\x1b\\\x1b[<64;NaN;NaNM'), '\x1b[<64;1;1M');
  assert.equal(sanitizeTerminalData('/model'), '/model');
});

test('terminal input drops only OSC palette color replies', () => {
  const fg = '\x1b]10;rgb:eeee/eeee/eeee\x1b\\';
  const bg = '\x1b]11;rgb:2828/2c2c/3434\x07';
  const cursor = '\x1b]12;rgb:ebeb/c3c3/6969\x1b\\';
  const ansi = '\x1b]4;15;rgb:f0f0/f1f1/f4f4\x1b\\';
  assert.equal(stripTuiColorReplies(`typed ${fg}${bg}${cursor}${ansi} text`), 'typed  text');
  assert.equal(stripTuiColorReplies('\x1b]10;rgba:ffff/0000/aaaa/ffff\x1b\\x'), 'x');
  assert.equal(stripTuiColorReplies('\x1b]10;rgb:1111/2222/3333;rgb:4444/5555/6666\x1b\\ok'), 'ok');
  assert.equal(stripTuiColorReplies(`\x1b[A${fg}hello\x03`), '\x1b[Ahello\x03');
  assert.equal(stripTuiColorReplies('\x1b]0;title rgb:eeee/eeee/eeee\x07'), '\x1b]0;title rgb:eeee/eeee/eeee\x07');
  assert.equal(stripTuiColorReplies('\x1b]10;rgb:bad\x07'), '\x1b]10;rgb:bad\x07');
  assert.equal(stripTuiColorReplies('echo rgb:1111/2222/3333'), 'echo rgb:1111/2222/3333');
});

test('network recovery waits for the old input owner to release, then reattaches once', () => {
  const recovery = new InputRecovery(), session = { id:'original', status:'running' };
  recovery.disconnected(session, true);
  // Further failed connections must not forget the original input ownership.
  recovery.disconnected(session, false);
  assert.equal(recovery.shouldAttach({sessionId:session.id,writable:false,controller:'Old socket'},session),false);
  assert.equal(recovery.shouldAttach({sessionId:session.id,writable:false,controller:null},session),true);
  assert.equal(recovery.shouldAttach({sessionId:session.id,writable:false,controller:null},session),false);
});

test('network recovery never promotes existing readers or takes another active owner', () => {
  const recovery = new InputRecovery(), session = { id:'original', status:'running' };
  const control = {sessionId:session.id,writable:false,controller:null};
  recovery.disconnected(session,false);
  assert.equal(recovery.shouldAttach(control,session),false);
  recovery.disconnected(session,true);
  assert.equal(recovery.shouldAttach({...control,controller:'Another phone'},session),false);
  recovery.reset();
  assert.equal(recovery.shouldAttach(control,session),false);
  recovery.disconnected(session,true);
  assert.equal(recovery.shouldAttach({...control,writable:true},session),false);
  assert.equal(recovery.shouldAttach(control,session),false);
  recovery.disconnected(session,true);
  assert.equal(recovery.shouldAttach(control,{...session,status:'exited'}),false);
  recovery.disconnected(session,true);
  assert.equal(recovery.shouldAttach({...control,sessionId:'other'},{id:'other',status:'running'}),false);
});
