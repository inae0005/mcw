import test from 'node:test';
import assert from 'node:assert/strict';
import { TerminalGroups } from '../web/terminals.js';

function memoryStorage() {
  const map = new Map();
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v))
  };
}

test('dock and standalone terminals track separate multi-session lists and active selections', () => {
  const storage = memoryStorage();
  const groups = new TerminalGroups(storage, 'server-1');
  const sessions = [
    { id: 's1', title: 'Codex', status: 'running' },
    { id: 's2', title: 'Claude', status: 'running' },
    { id: 'd1', title: '项目终端 1', status: 'running' },
    { id: 'd2', title: '项目终端 2', status: 'running' }
  ];
  groups.assign('s1', 'standalone');
  groups.assign('s2', 'standalone');
  groups.assign('d1', 'dock');
  groups.assign('d2', 'dock');

  assert.deepEqual(groups.listFor('standalone', sessions).map(s => s.id), ['s1', 's2']);
  assert.deepEqual(groups.listFor('dock', sessions).map(s => s.id), ['d1', 'd2']);
  assert.equal(groups.activeFor('standalone', sessions), 's2');
  assert.equal(groups.activeFor('dock', sessions), 'd2');

  groups.select('standalone', 's1');
  assert.equal(groups.activeFor('standalone', sessions), 's1');
  assert.equal(groups.activeFor('dock', sessions), 'd2');

  // Persists across reloads
  const reloaded = new TerminalGroups(storage, 'server-1');
  assert.equal(reloaded.activeFor('standalone', sessions), 's1');
  assert.equal(reloaded.activeFor('dock', sessions), 'd2');
});

test('unknown pre-existing sessions default to standalone and never pollute empty dock', () => {
  const groups = new TerminalGroups(memoryStorage(), 'server-2');
  const sessions = [{ id: 'legacy-1', title: 'Old Session', status: 'running' }];
  assert.equal(groups.roleOf('legacy-1'), 'standalone');
  assert.equal(groups.listFor('dock', sessions).length, 0);
  assert.equal(groups.activeFor('dock', sessions), null);
  assert.equal(groups.activeFor('standalone', sessions), 'legacy-1');
});

test('pruning removed sessions falls back to remaining session in the same group only', () => {
  const groups = new TerminalGroups(memoryStorage(), 'server-3');
  groups.assign('d1', 'dock');
  groups.assign('d2', 'dock');
  groups.assign('s1', 'standalone');
  const remaining = [
    { id: 'd1', title: 'Dock 1', status: 'running' },
    { id: 's1', title: 'Standalone 1', status: 'running' }
  ];
  groups.prune(remaining);
  assert.equal(groups.activeFor('dock', remaining), 'd1');
  assert.equal(groups.activeFor('standalone', remaining), 's1');

  // Remove the last dock session -> dock becomes empty, standalone unaffected
  const onlyStandalone = [{ id: 's1', title: 'Standalone 1', status: 'running' }];
  groups.prune(onlyStandalone);
  assert.equal(groups.activeFor('dock', onlyStandalone), null);
  assert.equal(groups.activeFor('standalone', onlyStandalone), 's1');
});
