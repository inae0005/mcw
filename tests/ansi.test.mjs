import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAnsi, plainOutput } from '../web/ansi.js';

test('task output renders ANSI colors and resets without exposing escape bytes',()=>{
  const parts=parseAnsi('before \x1b[31;1mred\x1b[0m after');
  assert.equal(parts.map(p=>p.text).join(''),'before red after');
  assert.deepEqual(parts.find(p=>p.text==='red').color,'var(--ansi-red)');
  assert.equal(parts.find(p=>p.text==='red').bold,true);
  assert.equal(parts.at(-1).color,undefined);
});
test('extended colors, OSC hyperlinks and terminal progress do not leak control codes',()=>{
  assert.equal(parseAnsi('\x1b[38;2;11;22;33mRGB')[0].color,'rgb(11,22,33)');
  assert.equal(parseAnsi('\x1b[38;5;196mRED')[0].color,'rgb(255,0,0)');
  assert.equal(plainOutput('\x1b]8;;https://example.invalid\x1b\\label\x1b]8;;\x1b\\'),'label');
  assert.equal(plainOutput('progress 10%\r\x1b[2Kdone\nAB\bC\n中文😀'),'done\nAC\n中文😀');
  assert.equal(plainOutput('\x1b[?25lready\x1b[?25h'),'ready');
  assert.equal(plainOutput('prefix\x1b[38;'),'prefix');
  assert.equal(plainOutput('<script>alert(1)</script>'),'<script>alert(1)</script>');
});
