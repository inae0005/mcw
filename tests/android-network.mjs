// Actual USB-connected phone handover test. Always restores the initial radio state.
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { WebSocket } from 'ws';
const adb=process.env.ADB_PATH||`${process.env.LOCALAPPDATA||''}/Android/Sdk/platform-tools/adb.exe`,serial=process.env.ANDROID_SERIAL||'';
const shell=(...args)=>{const r=spawnSync(adb,['-s',serial,'shell',...args],{encoding:'utf8',windowsHide:true,timeout:12000});assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
const initial={wifi:shell('settings','get','global','wifi_on'),data:shell('settings','get','global','mobile_data')};
assert.equal(initial.wifi,'1','Start with Wi-Fi enabled');assert.equal(initial.data,'1','Mobile data must already be enabled for handover test');
const targets=await fetch('http://127.0.0.1:9223/json/list').then(r=>r.json());const target=targets.find(t=>t.url==='https://appassets.androidplatform.net/assets/index.html');assert.ok(target);
const ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((r,j)=>{ws.once('open',r);ws.once('error',j);});let id=0;const pending=new Map();
ws.on('message',raw=>{const m=JSON.parse(raw),p=pending.get(m.id);if(p){clearTimeout(p.timer);pending.delete(m.id);m.error?p.reject(new Error(JSON.stringify(m.error))):p.resolve(m.result);}});
const call=(method,params={})=>new Promise((resolve,reject)=>{const n=++id,timer=setTimeout(()=>{pending.delete(n);reject(new Error('CDP timeout'));},12000);pending.set(n,{resolve,reject,timer});ws.send(JSON.stringify({id:n,method,params}));});
const evaluate=async expression=>{const r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw new Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const until=async(expression,timeout=45000)=>{const end=Date.now()+timeout;while(Date.now()<end){if(await evaluate(`Boolean(${expression})`))return;await pause(250);}throw new Error('Network condition timed out: '+expression);};
const execute=async label=>{const marker=`NET_${label}_${Date.now()}`;const command=`Write-Output ('${marker.slice(0,8)}' + '${marker.slice(8)}')`;await evaluate(`document.getElementById('command-input').value=${JSON.stringify(command)};document.getElementById('send-command').click()`);await until(`document.getElementById('terminal').innerText.includes(${JSON.stringify(marker)})`,20000);return marker;};
const report={initial,checks:[],startedAt:new Date().toISOString()};
try{
 assert.equal(await evaluate('document.getElementById("terminal-title").textContent'),'Connection 0.5 USB test','Only use the terminal created for this test');
 await until('document.getElementById("status").textContent==="已连接"');
 await evaluate('window.__networkChecks=[];window.addEventListener("connection-network-change",()=>window.__networkChecks.push({at:Date.now(),status:document.getElementById("status").textContent}));window.__networkSession=localStorage.getItem("connection-session:"+NativeBridge.getServer())');
 await execute('WIFI_BASELINE');
 let started=Date.now();shell('svc','wifi','disable');await pause(2500);await until('document.getElementById("status").textContent==="已连接"&&!document.getElementById("send-command").disabled');await execute('CELLULAR');
 assert.equal(shell('settings','get','global','wifi_on'),'0');report.checks.push({name:'Wi-Fi to cellular',passed:true,elapsedMs:Date.now()-started});
 console.log('PASS: Wi-Fi disabled; fresh remote command returned over mobile data.');
 started=Date.now();shell('svc','wifi','enable');await pause(4000);await until('document.getElementById("status").textContent==="已连接"&&!document.getElementById("send-command").disabled');await execute('WIFI_RETURN');report.checks.push({name:'Cellular to Wi-Fi',passed:true,elapsedMs:Date.now()-started});
 console.log('PASS: Wi-Fi restored; original terminal still executes commands.');
 started=Date.now();shell('svc','wifi','disable');shell('svc','data','disable');await until('document.getElementById("status").textContent!=="已连接"',35000);report.offlineDetected=true;
 shell('svc','data','enable');shell('svc','wifi','enable');await until('document.getElementById("status").textContent==="已连接"&&!document.getElementById("send-command").disabled',60000);await execute('AFTER_OFFLINE');report.checks.push({name:'Full network loss and automatic recovery',passed:true,elapsedMs:Date.now()-started});
 report.sameSession=await evaluate('window.__networkSession===localStorage.getItem("connection-session:"+NativeBridge.getServer())');assert.equal(report.sameSession,true);report.nativeNetworkEvents=await evaluate('window.__networkChecks.length');assert.ok(report.nativeNetworkEvents>0);report.passed=true;
 console.log('PASS: Full network loss recovered without login; same terminal session.');
}catch(e){report.passed=false;report.error=e.message;throw e;}
finally{
 shell('svc','data',initial.data==='1'?'enable':'disable');shell('svc','wifi',initial.wifi==='1'?'enable':'disable');
 report.restored={wifi:shell('settings','get','global','wifi_on'),data:shell('settings','get','global','mobile_data')};report.finishedAt=new Date().toISOString();await fs.writeFile('artifacts/android-network-results.json',JSON.stringify(report,null,2)+'\n');ws.close();for(const p of pending.values())clearTimeout(p.timer);
}
