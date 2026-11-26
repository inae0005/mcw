import test from 'node:test';
import assert from 'node:assert/strict';
import { enableTerminalPanning } from '../web/display.js';

function paneState() {
  const handlers = new Map();
  const pane = {
    scrollLeft: 0, scrollTop: 0,
    scrollWidth: 500, clientWidth: 200,
    scrollHeight: 500, clientHeight: 200,
    addEventListener(name, handler) { handlers.set(name, handler); },
    dispatch(name, event) { handlers.get(name)(event); }
  };
  enableTerminalPanning(pane);
  return pane;
}

function touchEvent(x, y) {
  return { touches: [{ clientX: x, clientY: y }], cancelable: true, prevented: false, stopped: false,
    preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; } };
}

test('vertical touch scroll stays inside xterm instead of moving its outer pane', () => {
  const pane = paneState();
  pane.dispatch('touchstart', touchEvent(100, 140));
  const move = touchEvent(100, 80);
  pane.dispatch('touchmove', move);
  assert.equal(pane.scrollTop, 0);
  assert.equal(move.prevented, false);
  assert.equal(move.stopped, false);
});

test('horizontal overflow is still pannable without stealing vertical scroll', () => {
  const pane = paneState();
  pane.dispatch('touchstart', touchEvent(140, 100));
  const move = touchEvent(80, 100);
  pane.dispatch('touchmove', move);
  assert.equal(pane.scrollLeft, 60);
  assert.equal(move.prevented, true);
  assert.equal(move.stopped, true);
});
