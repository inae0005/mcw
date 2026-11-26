// Local USB WebView diagnostics. Does not read credentials or change server settings.
import fs from 'node:fs/promises';
import { WebSocket } from 'ws';
const input=[];for await(const chunk of process.stdin)input.push(chunk);
const options=JSON.parse(Buffer.concat(input).toString('utf8')||'{}');
const targets=await fetch('http://127.0.0.1:9223/json/list').then(r=>r.json());
const target=targets.find(t=>t.url==='https://appassets.androidplatform.net/assets/index.html');
if(!target)throw new Error('Open the Connection app and forward its WebView debug socket to port 9223.');
const ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((r,j)=>{ws.once('open',r);ws.once('error',j);});
let next=0;const pending=new Map();
ws.on('message',raw=>{const m=JSON.parse(raw);const p=pending.get(m.id);if(p){clearTimeout(p.timer);pending.delete(m.id);m.error?p.reject(new Error(JSON.stringify(m.error))):p.resolve(m.result);}});
const call=(method,params={})=>new Promise((resolve,reject)=>{const id=++next;const timer=setTimeout(()=>{pending.delete(id);reject(new Error('Device CDP timeout: '+method));},20000);pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}));});
try {
  if(options.expression){const result=await call('Runtime.evaluate',{expression:options.expression,returnByValue:true,awaitPromise:true});if(result.exceptionDetails)throw new Error(JSON.stringify(result.exceptionDetails));console.log(JSON.stringify(result.result.value,null,2));}
  if(options.screenshot){if(!/^[a-z0-9-]+$/i.test(options.screenshot))throw new Error('Invalid screenshot name');const r=await call('Page.captureScreenshot',{format:'png'});await fs.writeFile(`artifacts/${options.screenshot}.png`,Buffer.from(r.data,'base64'));console.log('Saved '+options.screenshot);}
} finally {ws.close();for(const p of pending.values())clearTimeout(p.timer);}
