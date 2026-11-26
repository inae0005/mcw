import test from 'node:test';
import assert from 'node:assert/strict';
import { Preview } from '../web/preview.js';

test('preview cleanup tolerates partial PDF.js proxies and releases available resources', () => {
  let cancelled=0,destroyed=0;
  const preview=new Preview({});
  preview.pdf={};
  preview.loading={destroy(){destroyed++;}};
  preview.renderTask={cancel(){cancelled++;}};
  assert.doesNotThrow(()=>preview.clear());
  assert.equal(cancelled,1);assert.equal(destroyed,1);
  assert.equal(preview.pdf,null);assert.equal(preview.loading,null);assert.equal(preview.renderTask,null);
  assert.doesNotThrow(()=>preview.clear());
});

test('preview cleanup absorbs an already-rejected asynchronous destroy', async () => {
  const preview=new Preview({});preview.pdf={destroy:()=>Promise.reject(new Error('already closed'))};
  assert.doesNotThrow(()=>preview.clear());
  await new Promise(resolve=>setImmediate(resolve));
});
