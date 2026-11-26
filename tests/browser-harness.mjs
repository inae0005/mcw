import { spawn } from 'node:child_process';
import { mkdtempSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
const { WebSocket }=createRequire(import.meta.url)('ws');
export async function browserHarness() {
  const binary=process.env.CONNECTION_TEST_BROWSER||['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
  if(!binary)throw new Error('Chromium browser required');
  mkdirSync('.tools',{recursive:true});const profile=mkdtempSync(resolve('.tools/browser-profile-'));
  const child=spawn(binary,['--headless=new','--no-sandbox','--disable-gpu','--disable-background-networking','--no-first-run','--no-default-browser-check',`--user-data-dir=${profile}`,'--remote-debugging-port=0','about:blank'],{windowsHide:true,stdio:['ignore','pipe','pipe']});
  const endpoint=await new Promise((resolve,reject)=>{let text='';const timer=setTimeout(()=>reject(new Error('Browser startup timeout')),15000);child.on('error',reject);child.stderr.on('data',chunk=>{text+=chunk;const m=text.match(/DevTools listening on (ws:\/\/\S+)/);if(m){clearTimeout(timer);resolve(m[1]);}});});
  const ws=new WebSocket(endpoint);await new Promise((resolve,reject)=>{ws.once('open',resolve);ws.once('error',reject);});
  let seq=0,sessionId;const pending=new Map(),errors=[],logs=[];
  ws.on('message',raw=>{const m=JSON.parse(raw.toString());if(m.id&&pending.has(m.id)){const p=pending.get(m.id);pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(new Error(JSON.stringify(m.error))):p.resolve(m.result);}if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails);if(m.method==='Log.entryAdded')logs.push(m.params.entry);});
  function call(method,params={},session=true){const id=++seq;const promise=new Promise((resolve,reject)=>{const timer=setTimeout(()=>{pending.delete(id);reject(new Error('CDP timeout '+method));},20000);pending.set(id,{resolve,reject,timer});});ws.send(JSON.stringify({id,method,params,...(session&&sessionId?{sessionId}:{})}));return promise;}
  async function evaluate(expression){const result=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(result.exceptionDetails)throw new Error(JSON.stringify(result.exceptionDetails));return result.result.value;}
  const target=await call('Target.createTarget',{url:'about:blank'},false);const attached=await call('Target.attachToTarget',{targetId:target.targetId,flatten:true},false);sessionId=attached.sessionId;
  await call('Page.enable');await call('Runtime.enable');await call('Log.enable');
  const pause=(ms=150)=>new Promise(r=>setTimeout(r,ms));
  async function until(expression,timeout=20000){const end=Date.now()+timeout;while(Date.now()<end){if(await evaluate(`Boolean(${expression})`))return;await pause(100);}throw new Error('Timeout: '+expression+'\n'+await evaluate('document.body.innerText'));}
  async function screenshot(name){const r=await call('Page.captureScreenshot',{format:'png'});writeFileSync(`artifacts/${name}.png`,Buffer.from(r.data,'base64'));}
  async function close(){for(const p of pending.values())clearTimeout(p.timer);pending.clear();try{await call('Browser.close',{},false);}catch{}ws.close();child.kill();}
  return {call,evaluate,until,pause,screenshot,errors,logs,close};
}
