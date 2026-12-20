import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {NativeRuntime,WorkerProcess} from './runtime.mjs';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function setup(t,{maxConcurrent=2}={}){
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'keey-native-test-'));
 const counters={active:0,max:0,created:0};
 const workerFactory=i=>{
   const pid=900000+(++counters.created),history=[];let pending;
   return {closed:false,onEvent:()=>{},async start(){return {pid,model:'fixture',contextWindow:10000};},
     async call(op,a){if(op==='configure')return a;if(op!=='send')return{};
       counters.active++;counters.max=Math.max(counters.max,counters.active);history.push(a.text);
       this.onEvent({event:'tool',name:'fixture_read',arguments:{path:i.cwd}});
       try{
         if(a.text.startsWith('hang'))await new Promise((resolve,reject)=>pending={resolve,reject});
         else await sleep(30);
         if(a.text.startsWith('fail'))throw Error('fixture error');
         this.onEvent({event:'tool_result',name:'fixture_read',result:'verified'});
         return {text:JSON.stringify({history,cwd:i.cwd})+'x'.repeat(2000),pid,backend_session:i.id};
       }finally{counters.active--;}
     },
     async close(){await sleep(50);this.closed=true;pending?.reject(Error('closed'));return{workerExited:true,forced:false};}
   };
 };
 const runtime=new NativeRuntime({directory,maxConcurrent,workerFactory});
 t.after(async()=>{await runtime.dispose();fs.rmSync(directory,{recursive:true,force:true});});
 return {runtime,directory,counters};
}
test('parallel distinct instances, capped concurrency, full prompts/results, persistent followup',async t=>{
 const {runtime:r,counters}=setup(t);
 const batch=r.dispatch('s',{assignments:[1,2,3].map(n=>({key:'k'+n,backend:'keeygeen',prompt:'task'+n+'中'.repeat(1200)}))});
 const ids=Object.values(batch.runs).map(x=>x.id);assert.equal((await r.wait('s',ids)).settled,true);
 assert.equal(counters.max,2);assert.equal(counters.created,3);
 const a=r.own('s',ids[0]),b=r.own('s',ids[1]);assert.notEqual(a.cwd,b.cwd);assert.notEqual(a.workerPid,b.workerPid);
 assert.ok(r.result('s',a.id).text.includes('中'.repeat(1200)));assert.ok(r.result('s',a.id).total>1500);
 assert.equal('prompt' in r.list('s')[0],false);
 const f=r.followup('s',a.id,'followup');await r.wait('s',[f.id]);
 assert.equal(r.own('s',f.id).workerPid,a.workerPid);assert.equal(counters.created,3);
 assert.ok(r.result('s',f.id).text.includes('task1'));
});
test('dependency handoff and explicit file attachments',async t=>{
 const {runtime:r,directory}=setup(t);const file=path.join(directory,'evidence.txt');fs.writeFileSync(file,'data');
 const b=r.dispatch('s',{assignments:[
  {key:'producer',backend:'keeygeen',prompt:'produce'},
  {key:'verify',backend:'pentestagent',prompt:'verify',dependsOn:['producer'],attachments:[file]}]});
 await r.wait('s',Object.values(b.runs).map(x=>x.id));const result=r.result('s',b.runs.verify.id).text;
 assert.ok(JSON.parse(result.slice(0,-2000)).history[0].includes(JSON.stringify(b.runs.producer.resultPath)));assert.ok(result.includes('evidence.txt'));
 assert.ok(r.own('s',b.runs.verify.id).startedAt>=r.own('s',b.runs.producer.id).endedAt);
});
test('failed dependency blocks dependent and never masquerades as idle',async t=>{
 const {runtime:r,counters}=setup(t);const b=r.dispatch('s',{assignments:[
  {key:'bad',backend:'keeygeen',prompt:'fail'}, {key:'next',backend:'pentestgpt',prompt:'next',dependsOn:['bad']}]});
 await r.wait('s',Object.values(b.runs).map(x=>x.id));assert.equal(r.own('s',b.runs.bad.id).status,'failed');
 assert.equal(r.own('s',b.runs.next.id).status,'blocked');assert.equal(counters.created,1);
 assert.throws(()=>r.dispatch('s',{assignments:[{key:'cycle',backend:'keeygeen',prompt:'x',dependsOn:['cycle']}]}),/循环/);
});
test('owner isolation covers reads, followup and cancellation',async t=>{
 const {runtime:r}=setup(t);const run=r.submit('alice',{backend:'keeygeen',prompt:'x'});await r.wait('alice',[run.id]);
 for(const fn of [()=>r.result('bob',run.id),()=>r.events('bob',run.id),()=>r.followup('bob',run.id,'x'),()=>r.cancel('bob',run.id)])assert.throws(fn,/不属于/);
 assert.deepEqual(r.list('bob'),[]);
});
test('double cancel waits for exit; cancelled instance can resume from state',async t=>{
 const {runtime:r,counters}=setup(t);const a=r.submit('s',{backend:'keeygeen',prompt:'hang'});
 while(r.own('s',a.id).status!=='running')await sleep(5);
 const before=Date.now();const [x,y]=await Promise.all([r.cancel('s',a.id),r.cancel('s',a.id)]);
 assert.ok(Date.now()-before>=45);assert.equal(x.status,'cancelled');assert.equal(y.status,'cancelled');
 assert.equal(y.cleanup.workerExited,true);const f=r.followup('s',a.id,'resume');await r.wait('s',[f.id]);assert.equal(counters.created,2);
});
test('group cancellation stops queued admission as well as running member',async t=>{
 const {runtime:r,counters}=setup(t,{maxConcurrent:1});const b=r.dispatch('s',{assignments:[1,2,3].map(n=>({key:'k'+n,backend:'keeygeen',prompt:'hang'}))});
 while(counters.active<1)await sleep(5);
 await r.cancelAll('s',{groupId:b.groupId});assert.equal(counters.created,1);assert.ok(r.list('s').every(x=>x.status==='cancelled'));
});
test('restart never silently retries interrupted runs, preserves completed results, directory lock',async t=>{
 const {runtime:r,directory}=setup(t);const a=r.submit('s',{backend:'keeygeen',prompt:'ok'});await r.wait('s',[a.id]);
 assert.throws(()=>new NativeRuntime({directory}),/管理/);await r.dispose();
 const file=path.join(directory,'registry.json'),state=JSON.parse(fs.readFileSync(file));state.runs[a.id].status='running';fs.writeFileSync(file,JSON.stringify(state));
 const restored=new NativeRuntime({directory});assert.equal(restored.own('s',a.id).status,'interrupted');
 assert.ok(restored.result('s',a.id).text.includes('ok'));assert.equal(restored.workers.size,0);await restored.dispose();
});
test('event pagination is lossless and sequence ordered',async t=>{
 const {runtime:r}=setup(t);const a=r.submit('s',{backend:'keeygeen',prompt:'ok'});await r.wait('s',[a.id]);
 for(let k=0;k<1100;k++)r.event(r.own('s',a.id),'fixture',{k});
 let after=0,events=[];while(true){const page=r.events('s',a.id,{after,limit:137});events.push(...page.events);after=page.next;if(!page.hasMore)break;}
 assert.equal(events.filter(e=>e.kind==='fixture').length,1100);
 assert.ok(events.every((e,i)=>e.seq===i+1));
});
test('time budget stops stalled worker with honest final status',async t=>{
 const {runtime:r}=setup(t);const a=r.submit('s',{backend:'keeygeen',prompt:'hang',timeoutMs:1000});
 await r.wait('s',[a.id]);assert.equal(r.own('s',a.id).status,'cancelled');assert.match(r.own('s',a.id).error,/预算/);
});
test('real subprocess cancel acknowledgment is not process exit',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'keey-worker-test-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const script=path.join(dir,'child.mjs');fs.writeFileSync(script, "import{createInterface}from'node:readline';console.log(JSON.stringify({ready:true,pid:process.pid}));createInterface({input:process.stdin}).on('line',l=>{const m=JSON.parse(l);if(m.op==='cancel')console.log(JSON.stringify({id:m.id,ok:true,result:{outcome:'confirmed'}}));if(m.op==='close')setTimeout(()=>process.exit(0),350);});setInterval(()=>{},1000);");
 const w=new WorkerProcess({directory:dir,cwd:dir},{command:process.execPath,args:()=>[script]});await w.start();const before=Date.now();
 const result=await w.close({cancel:true});assert.ok(Date.now()-before>=300);assert.equal(result.workerExited,true);assert.equal(w.closed,true);
});

test('filtered events advance cursor across thinking without losing tool results',async t=>{const {runtime:r}=setup(t);const a=r.submit('s',{backend:'keeygeen',prompt:'ok'});await r.wait('s',[a.id]);for(let n=0;n<700;n++)r.event(r.own('s',a.id),'thinking',{text:'x'});const end=r.event(r.own('s',a.id),'tool_result',{name:'last',result:'evidence'});const page=r.events('s',a.id,{kinds:['tool_result']});assert.equal(page.events.at(-1).seq,end.seq);assert.equal(page.next,end.seq);assert.equal(page.hasMore,false);assert.ok(page.events.every(e=>e.kind==='tool_result'));});

test('settings revision restarts only between turns, keeps instance and redacts new keys',async t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'keey-settings-runtime-'));let settings={revision:'one',model:'m1',apiKey:'private-fixture-value',effort:'high',maxOutputTokens:512,promptPreset:'native'},created=0,closed=0;
 const r=new NativeRuntime({directory,settingsProvider:()=>settings,workerFactory:(i,c)=>{const pid=990000+(++created);return {closed:false,async start(){return {pid,model:c.model,contextWindow:12345}},async call(op){if(op==='send'){this.onEvent({event:'notice',text:c.apiKey});return {text:'done '+c.apiKey,backend_session:i.id};}return{}},async close(){closed++;this.closed=true;return{workerExited:true}}};}});
 t.after(async()=>{await r.dispose();fs.rmSync(directory,{recursive:true,force:true});});
 const first=r.submit('s',{backend:'keeygeen',prompt:'first'});await r.wait('s',[first.id]);
 const same=r.followup('s',first.id,'same');await r.wait('s',[same.id]);assert.equal(created,1);
 settings={...settings,revision:'two',model:'m2'};
 const next=r.followup('s',same.id,'next');await r.wait('s',[next.id]);assert.equal(created,2);assert.equal(closed,1);assert.equal(next.instanceId,first.instanceId);assert.equal(r.own('s',next.id).configRevision,'two');assert.equal(r.result('s',next.id).text.includes(settings.apiKey),false);assert.equal(JSON.stringify(r.events('s',next.id)).includes(settings.apiKey),false);
});
