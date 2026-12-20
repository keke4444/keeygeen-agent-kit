import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {NativeRuntime} from './runtime.mjs';

const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(predicate){
 const end=Date.now()+2000;
 while(!predicate()){
  if(Date.now()>end)throw new Error('fixture state did not settle');
  await sleep(5);
 }
}
function setup(t,options={}){
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'native-lifecycle-'));
 const counters={created:0,closed:0};
 const workers=[];
 const workerFactory=instance=>{
  const pid=910000+(++counters.created);
  const historyFile=path.join(instance.directory,'fixture-history.json');
  const history=fs.existsSync(historyFile)?JSON.parse(fs.readFileSync(historyFile,'utf8')):[];
  let rejectPending;
  const worker={closed:false,
   async start(){return {pid,model:'lifecycle-fixture'};},
   async call(op,args){
    if(op!=='send')return {};
    history.push(args.text);fs.writeFileSync(historyFile,JSON.stringify(history));
    if(args.text==='hang')await new Promise((_resolve,reject)=>rejectPending=reject);
    if(args.text==='fail')throw new Error('fixture explicit failure');
    if(args.text==='paused')return {text:'partial fixture result',outcome:{status:'paused',reason:'round_budget'}};
    if(args.text==='empty')return {text:''};
    return {text:JSON.stringify(history),backend_session:instance.id};
   },
   async close(){
    counters.closed++;
    if(options.closeGate)await options.closeGate;
    this.closed=true;rejectPending?.(new Error('fixture worker closed'));
    return {workerExited:true,forced:false};
   }
  };
  workers.push(worker);return worker;
 };
 const runtime=new NativeRuntime({directory,maxConcurrent:1,...options,workerFactory});
 t.after(async()=>{await runtime.dispose();fs.rmSync(directory,{recursive:true,force:true});});
 return {runtime,counters,workers};
}
async function run(runtime,prompt,owner='s'){
 const receipt=runtime.submit(owner,{backend:'keeygeen',prompt});
 assert.equal((await runtime.wait(owner,[receipt.id],{timeoutMs:2000})).settled,true);
 return runtime.own(owner,receipt.id);
}

test('review records evidence-backed accept and rework without claiming semantic verification',async t=>{
 const {runtime:r}=setup(t);
 const a=await run(r,'completed');
 const beforeRuns=Object.keys(r.state.runs).length;
 const accepted=r.review('s',a.id,{disposition:'accept',evidence:['fixture://checked-output'],note:'Human checked the output'});
 assert.equal(accepted.run.status,'completed');
 assert.equal(accepted.review.disposition,'accept');
 assert.deepEqual(accepted.review.evidence,['fixture://checked-output']);
 assert.equal(accepted.review.semanticCorrectnessVerified,false);
 assert.equal(accepted.review.note,'Human checked the output');
 const rework=r.review('s',a.id,{disposition:'rework',evidence:['fixture://mismatch'],note:'Inspect this difference'});
 assert.equal(rework.run.status,'completed');
 assert.equal(rework.run.review.disposition,'rework');
 assert.equal(rework.run.reviews.length,2);
 assert.equal(Object.keys(r.state.runs).length,beforeRuns);
 const reviews=r.events('s',a.id,{kinds:['reviewed']}).events;
 assert.deepEqual(reviews.map(e=>e.review.disposition),['accept','rework']);
 const disk=JSON.parse(fs.readFileSync(r.stateFile,'utf8'));
 assert.deepEqual(disk.runs[a.id].reviews,a.reviews);
 assert.throws(()=>r.review('alien',a.id,{disposition:'accept',evidence:['x']}),/不属于/);
});

test('accept rejects absent evidence, incomplete results and unsuccessful terminal states',async t=>{
 const {runtime:r}=setup(t);
 const completed=await run(r,'completed');
 assert.throws(()=>r.review('s',completed.id,{disposition:'accept'}),/非空 evidence/);
 assert.throws(()=>r.review('s',completed.id,{disposition:'accept',evidence:[' ']}),/evidence/);
 assert.throws(()=>r.review('s',completed.id,{disposition:'accept',evidence:'x'}),/数组/);
 assert.throws(()=>r.review('s',completed.id,{disposition:'invalid',evidence:['x']}),/disposition/);
 assert.throws(()=>r.review('s',completed.id,{disposition:'rework',note:42}),/note/);
 const failed=await run(r,'fail');
 const paused=await run(r,'paused');
 const cancelled=r.submit('s',{backend:'keeygeen',prompt:'queued cancel'},true);
 await r.cancel('s',cancelled.id);
 const blocked=r.submit('s',{backend:'keeygeen',prompt:'blocked',dependsOn:[failed.id]});
 await r.wait('s',[blocked.id],{timeoutMs:2000});
 const interrupted=await run(r,'old output');
 interrupted.status='interrupted';r.save();
 for(const candidate of [failed,paused,r.own('s',cancelled.id),r.own('s',blocked.id),interrupted]){
  assert.throws(()=>r.review('s',candidate.id,{disposition:'accept',evidence:['fixture://output']}),/只能接受/);
  assert.equal(r.review('s',candidate.id,{disposition:'rework',note:'Explicit followup required'}).review.disposition,'rework');
 }
 fs.unlinkSync(path.join(r.folder(completed),'result.txt'));
 assert.equal(r.result('s',completed.id).partial,true);
 assert.throws(()=>r.review('s',completed.id,{disposition:'accept',evidence:['fixture://partial']}),/阶段结果/);
 assert.equal(r.review('s',completed.id,{disposition:'rework'}).review.disposition,'rework');
 const active=r.submit('s',{backend:'keeygeen',prompt:'hang'});
 await until(()=>r.own('s',active.id).status==='running');
 assert.throws(()=>r.review('s',active.id,{disposition:'rework'}),/终态/);
 await r.cancel('s',active.id);
});

test('release rejects active and queued work, closes idle worker and cold-resumes retained history',async t=>{
 const {runtime:r,counters}=setup(t);
 const first=await run(r,'first');
 const other=await run(r,'other','other');
 let state=r.instances('s');
 assert.equal(state.length,1);assert.equal(state[0].id,first.instanceId);
 assert.deepEqual(state[0].active,[]);
 assert.equal(state[0].latest.id,first.id);
 assert.equal(state[0].reusable,true);assert.equal(state[0].workerResident,true);
 assert.throws(()=>r.releaseInstance('other',first.instanceId),/不属于/);
 assert.throws(()=>r.releaseInstance('s',other.instanceId),/不属于/);
 const retainedResult=r.result('s',first.id).text;
 const released=await r.releaseInstance('s',first.instanceId);
 assert.equal(released.released,true);assert.equal(released.workerResident,true);
 assert.equal(released.historyRetained,true);assert.equal(released.cleanup.workerExited,true);
 assert.equal(r.workers.has(first.instanceId),false);
 assert.equal(counters.closed,1);
 state=r.instances('s');
 assert.equal(state[0].reusable,true);assert.equal(state[0].workerResident,false);
 assert.equal(state[0].latest.id,first.id);
 assert.equal(state[0].lastRelease.releasedAt,released.releasedAt);
 assert.equal(r.result('s',first.id).text,retainedResult);
 assert.equal(r.events('s',first.id,{kinds:['instance_released']}).events.length,1);
 const next=r.followup('s',first.id,'second');
 await r.wait('s',[next.id],{timeoutMs:2000});
 assert.equal(next.instanceId,first.instanceId);assert.equal(counters.created,3);
 assert.deepEqual(JSON.parse(r.result('s',next.id).text),['first','second']);
 const hanging=r.followup('s',next.id,'hang');
 await until(()=>r.own('s',hanging.id).status==='running');
 const queued=r.followup('s',hanging.id,'queued');
 assert.equal(queued.status,'queued');
 assert.throws(()=>r.releaseInstance('s',first.instanceId),/活动或排队/);
 state=r.instances('s')[0];
 assert.equal(state.reusable,false);assert.equal(state.workerResident,true);
 assert.deepEqual(state.active.map(x=>x.id),[hanging.id,queued.id]);
 assert.equal(state.latest.id,queued.id);
 await r.cancel('s',queued.id);
 await r.cancel('s',hanging.id);
 await r.releaseInstance('s',first.instanceId);
});

test('queued-only instances cannot release and unused instances release without a worker',async t=>{
 const {runtime:r,counters}=setup(t);
 const fresh=r.createInstance('s',{backend:'pentestagent',label:'unused'});
 assert.equal(r.instances('s')[0].latest,null);
 const released=await r.releaseInstance('s',fresh.id);
 assert.equal(released.released,true);assert.equal(released.workerResident,false);
 assert.equal(released.cleanup.notStarted,true);assert.equal(counters.created,0);
 const queued=r.submit('s',{instanceId:fresh.id,prompt:'not started'},true);
 assert.throws(()=>r.releaseInstance('s',fresh.id),/活动或排队/);
 await r.cancel('s',queued.id);
});

test('release serializes concurrent callers and rejects followup during close',async t=>{
 let closeGateResolve;
 const closeGate=new Promise(resolve=>closeGateResolve=resolve);
 const {runtime:r,counters}=setup(t,{closeGate});
 const first=await run(r,'first');
 const release=r.releaseInstance('s',first.instanceId);
 const duplicate=r.releaseInstance('s',first.instanceId);
 assert.equal(release,duplicate);
 assert.equal(r.instances('s')[0].reusable,false);
 assert.throws(()=>r.followup('s',first.id,'too soon'),/正在释放/);
 closeGateResolve();await release;
 assert.equal(counters.closed,1);
 const resumed=r.followup('s',first.id,'after release');
 await r.wait('s',[resumed.id],{timeoutMs:2000});
 assert.deepEqual(JSON.parse(r.result('s',resumed.id).text),['first','after release']);
});

test('explicit followup after failure starts without inheriting failed dependency',async t=>{
 const {runtime:r}=setup(t);
 const failed=await run(r,'fail');
 assert.equal(failed.status,'failed');
 const next=r.followup('s',failed.id,'explicit retry');
 assert.deepEqual(next.dependsOn,[]);
 await r.wait('s',[next.id],{timeoutMs:2000});
 assert.equal(r.own('s',next.id).status,'completed');
 assert.equal(next.instanceId,failed.instanceId);
 assert.deepEqual(JSON.parse(r.result('s',next.id).text),['fail','explicit retry']);
});

test('failed child followup remains explicit and reusable after its parent has finished',async t=>{
 const {runtime:r}=setup(t);
 const parent=await run(r,'parent result');
 const child=r.submit('s',{backend:'pentestagent',prompt:'fail',parentRunId:parent.id});
 await r.wait('s',[child.id],{timeoutMs:2000});
 assert.equal(r.own('s',child.id).status,'failed');
 const next=r.followup('s',child.id,'explicit child retry');
 assert.deepEqual(next.dependsOn,[]);assert.equal(next.parentRunId,parent.id);
 await r.wait('s',[next.id],{timeoutMs:2000});
 assert.equal(r.own('s',next.id).status,'completed');
 assert.equal(next.instanceId,child.instanceId);
});

test('invalid child limits fail before taking a directory lock',async t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'native-invalid-limits-'));
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 for(const options of [{maxChildDepth:-1},{maxChildDepth:1.5},{maxActiveChildren:0},{maxActiveChildren:NaN}])
  assert.throws(()=>new NativeRuntime({directory,...options}),/maxChildDepth|maxActiveChildren/);
 assert.equal(fs.existsSync(path.join(directory,'runtime.lock')),false);
});
