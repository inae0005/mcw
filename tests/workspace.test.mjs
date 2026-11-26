import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { Workspace, relativePath, TEXT_LIMIT } from '../agent/workspace.mjs';
import { createAgent } from '../agent/server.mjs';
import { FakePty, pairDevice, connectDevice } from './helpers.mjs';

async function setup(t) {const dir=await fs.mkdtemp(path.join(tmpdir(),'connection-workspace-'));const root=path.join(dir,'中文项目 & test');await fs.mkdir(root);const w=new Workspace({protectedPaths:[path.join(root,'auth')]});const project=await w.open('a',root);const p=w.project('a',project.id);t.after(()=>fs.rm(dir,{recursive:true,force:true}));return {w,p,root,dir};}
test('project paths reject traversal, streams, devices and protected auth directories',async t=>{
  const {w,p,root,dir}=await setup(t);for(const name of ['../other','/absolute','C:\\secret','a/../../b','a:stream','foo/CON.txt','foo/trailing.'])assert.throws(()=>relativePath(name));
  await fs.mkdir(path.join(root,'auth'));await fs.writeFile(path.join(root,'auth','secret.txt'),'private');await assert.rejects(w.read(p,'auth/secret.txt'),{code:'FILE_DENIED'});
  await fs.mkdir(path.join(dir,'outside'));await fs.symlink(path.join(dir,'outside'),path.join(root,'outside'),'junction');await assert.rejects(w.resolve(p,'outside'),{code:'FILE_PATH'});
  assert.throws(()=>w.project('b',p.id),{code:'PROJECT_UNKNOWN'});
});
test('files include long names and Chinese; create, rename and recoverable delete stay in project',async t=>{
  const {w,p,root}=await setup(t);await w.create(p,'代码',true);await w.create(p,'代码/这是完整的文件名.py');const r=await w.list(p,'代码');assert.equal(r.entries[0].name,'这是完整的文件名.py');
  await assert.rejects(w.create(p,'代码/这是完整的文件名.py'),{code:'FILE_EXISTS'});await w.rename(p,'代码/这是完整的文件名.py','代码/next.py');const {backup}=await w.trash(p,'代码/next.py');assert.equal(await fs.readFile(path.join(root,backup),'utf8'),'');await assert.rejects(w.resolve(p,'代码/next.py'),{code:'ENOENT'});
});
test('saving preserves BOM, UTF-16 and CRLF and rejects external edits and simultaneous stale saves',async t=>{
  const {w,p,root}=await setup(t);await fs.writeFile(path.join(root,'a.py'),Buffer.concat([Buffer.from([239,187,191]),Buffer.from('a = 1\r\n# 中文\r\n')]));const a=await w.read(p,'a.py');assert.equal(a.bom,true);assert.equal(a.eol,'CRLF');
  const saved=await w.save(p,'a.py','a = 2\n# 中文\n',a.revision);assert.equal((await fs.readFile(path.join(root,'a.py'))).toString('utf8'),'\ufeffa = 2\r\n# 中文\r\n');
  const race=await Promise.allSettled([w.save(p,'a.py','a=3\n',saved.revision),w.save(p,'a.py','a=4\n',saved.revision)]);assert.equal(race.filter(x=>x.status==='fulfilled').length,1);assert.equal(race.find(x=>x.status==='rejected').reason.code,'FILE_CONFLICT');
  await fs.writeFile(path.join(root,'a.py'),'changed by computer');await assert.rejects(w.save(p,'a.py','overwrite',saved.revision),{code:'FILE_CONFLICT'});
  await fs.writeFile(path.join(root,'utf16.txt'),Buffer.concat([Buffer.from([255,254]),Buffer.from('你好\r\n','utf16le')]));const u=await w.read(p,'utf16.txt');assert.equal(u.encoding,'UTF-16LE');await w.save(p,'utf16.txt','编辑\n',u.revision);assert.equal((await fs.readFile(path.join(root,'utf16.txt'))).subarray(2).toString('utf16le'),'编辑\r\n');
});
test('binary, mixed line endings and oversized text do not get overwritten',async t=>{
  const {w,p,root}=await setup(t);await fs.writeFile(path.join(root,'binary.dat'),Buffer.from([1,0,2]));await assert.rejects(w.read(p,'binary.dat'),{code:'BINARY_FILE'});
  await fs.writeFile(path.join(root,'large.txt'),Buffer.alloc(TEXT_LIMIT+1,97));await assert.rejects(w.read(p,'large.txt'),{code:'FILE_TOO_LARGE'});
  await fs.writeFile(path.join(root,'mixed.py'),'a\r\nb\n');const r=await w.read(p,'mixed.py');assert.equal(r.mixedEol,true);await assert.rejects(w.save(p,'mixed.py','new',r.revision),{code:'MIXED_EOL'});
});
test('search is bounded and skips dependency folders; preview chunks detect changes',async t=>{
  const {w,p,root}=await setup(t);await fs.writeFile(path.join(root,'hello.py'),'# needle\nprint("中文 needle")\n');await fs.mkdir(path.join(root,'node_modules'));await fs.writeFile(path.join(root,'node_modules','ignored.py'),'needle');const r=await w.search(p,'needle');assert.equal(r.results.length,2);assert.equal(r.results[1].line,2);
  await fs.writeFile(path.join(root,'demo.pdf'),Buffer.alloc(70000,1));const first=await w.asset(p,'demo.pdf');assert.equal(first.next,65536);const last=await w.asset(p,'demo.pdf',first.next,first.revision);assert.equal(last.next,null);await fs.appendFile(path.join(root,'demo.pdf'),'x');await assert.rejects(w.asset(p,'demo.pdf',65536,first.revision),{code:'FILE_CONFLICT'});
});
test('workbench WebSocket RPC requires the device project and supports full editor payload',async t=>{
  const {root,dir}=await setup(t);const app=await createAgent({port:0,dataDir:path.join(dir,'agent-auth'),writeRuntime:false,spawn:()=>new FakePty()});t.after(()=>app.close());
  const c=await connectDevice(app,await pairDevice(app));const other=await connectDevice(app,await pairDevice(app));t.after(async()=>{await c.close();await other.close();});
  const rpc=async(client,op,data={})=>{const requestId=randomUUID();client.send({type:'workbench',requestId,op,...data});return client.wait(m=>m.requestId===requestId,10000);};
  const opened=await rpc(c,'open',{root});assert.equal(opened.type,'workbench');const projectId=opened.result.id;await rpc(c,'create',{projectId,path:'large.py'});const read=await rpc(c,'read',{projectId,path:'large.py'});
  const saved=await rpc(c,'save',{projectId,path:'large.py',revision:read.result.revision,text:'# 中文文件\n'.repeat(10000)});assert.equal(saved.type,'workbench');assert.ok(saved.result.size>65536);
  const denied=await rpc(other,'read',{projectId,path:'large.py'});assert.equal(denied.code,'PROJECT_UNKNOWN');
});
