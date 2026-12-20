import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {NativeRuntime} from './runtime.mjs';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function fixture(t,behaviour,options={}){
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'native-child-'));
 let runtime;
 const factory=i=>({closed:false,async start(){return {pid:900001,model:'test'};},async call(op,args){if(op!=='send')return{};return behaviour.call(this,runtime,i,args);},async close(){this.closed=true;return {workerExited:true};}});
 runtime=new NativeRuntime({directory,maxConcurrent:1,...options,workerFactory:factory});
 t.after(async()=>{await runtime.dispose();fs.rmSync(directory,{recursive:true,force:true});});return runtime;
}
test('parent yields its slot, two real child records finish and followup retains instance',async t=>{
 const runtime=fixture(t,async function(r,i,args){
  if(args.text==='parent'){
   const group=await this.onControl('native_agents_dispatch',{assignments:[{key:'a',backend:'keeygeen',prompt:'child-a'},{key:'b',backend:'pentestagent',prompt:'child-b'}]});
   const ids=Object.values(group.runs).map(x=>x.id);
   const result=await this.onControl('native_agents_wait',{runIds:ids,timeoutMs:2000});assert.equal(result.settled,true);
   const f=await this.onControl('native_agents_send',{runId:ids[0],message:'follow'});assert.equal(f.instanceId,group.runs.a.instanceId);
   assert.equal((await this.onControl('native_agents_wait',{runIds:[f.id],timeoutMs:2000})).settled,true);
   return {text:(await this.onControl('native_agents_result',{runId:f.id})).text};
  }
  this.onEvent({event:'tool',name:'fixture-read',arguments:{}});await sleep(20);return {text:args.text};
 });
 const p=runtime.submit('s',{backend:'keeygeen',prompt:'parent'});
 assert.equal((await runtime.wait('s',[p.id],{timeoutMs:4000})).settled,true);
 assert.equal(runtime.result('s',p.id).text,'follow');assert.equal(runtime.descendants(runtime.own('s',p.id)).length,3);
 assert.ok(runtime.events('s',p.id,{limit:1000}).events.some(e=>e.kind==='child_event'&&e.child.kind==='tool'));
});
test('child control cannot reach siblings or other sessions; depth and request validation',async t=>{
 const r=fixture(t,async()=>({text:'ok'}),{maxChildDepth:2});r.schedule=()=>{};
 const p=r.submit('s',{backend:'keeygeen',prompt:'x'},true),alien=r.submit('other',{backend:'keeygeen',prompt:'y'},true);
 await assert.rejects(r.control(r.own('s',p.id),'native_agents_result',{runId:alien.id}),/子 Agent/);
 const g=await r.control(r.own('s',p.id),'native_agents_dispatch',{assignments:[{key:'one',backend:'keeygeen',prompt:'x'}]});
 const c=r.own('s',g.runs.one.id);const gg=r.dispatch('s',{parentRunId:c.id,assignments:[{key:'two',backend:'keeygeen',prompt:'x'}]});
 const sibling=r.submit('s',{backend:'keeygeen',parentRunId:p.id,prompt:'sibling'},true);
 await assert.rejects(r.control(c,'native_agents_result',{runId:sibling.id}),/子 Agent/);
 await assert.rejects(r.control(c,'native_agents_send',{runId:alien.id,message:'foreign'}),/子 Agent/);
 await assert.rejects(r.control(r.own('s',gg.runs.two.id),'native_agents_dispatch',{assignments:[{key:'three',backend:'keeygeen',prompt:'x'}]}),/层级/);
 await assert.rejects(r.control(r.own('s',p.id),'native_agents_wait',{runIds:[]}),/runIds/);
});
test('more than eight child followups reuse the same instance and history does not consume admission',async t=>{
 const r=fixture(t,async function(runtime,i,args){
  if(args.text!=='parent')return {text:args.text};
  const group=await this.onControl('native_agents_dispatch',{assignments:[{key:'child',backend:'keeygeen',prompt:'round-0'}]});
  let run=group.runs.child;
  const instanceId=run.instanceId;
  for(let n=1;n<=12;n++){
   assert.equal((await this.onControl('native_agents_wait',{runIds:[run.id],timeoutMs:2000})).settled,true);
   run=await this.onControl('native_agents_send',{runId:run.id,message:'round-'+n});
   assert.equal(run.instanceId,instanceId);
  }
  assert.equal((await this.onControl('native_agents_wait',{runIds:[run.id],timeoutMs:2000})).settled,true);
  const next=await this.onControl('native_agents_dispatch',{assignments:[{key:'next',backend:'pentestagent',prompt:'next'}]});
  assert.equal((await this.onControl('native_agents_wait',{runIds:[next.runs.next.id],timeoutMs:2000})).settled,true);
  assert.equal(runtime.descendants(runtime.own('s',args.runId)).length,14);
  return {text:'reused 12 followups'};
 });
 const parent=r.submit('s',{backend:'keeygeen',prompt:'parent'});
 await r.wait('s',[parent.id],{timeoutMs:6000});
 assert.equal(r.own('s',parent.id).status,'completed');
 assert.match(r.result('s',parent.id).text,/12 followups/);
});
test('active child cap includes queued work and frees capacity after terminal results',async t=>{
 const r=fixture(t,async function(runtime,i,args){
  if(args.text!=='parent')return {text:args.text};
  const group=await this.onControl('native_agents_dispatch',{assignments:[{key:'a',backend:'keeygeen',prompt:'a'},{key:'b',backend:'pentestagent',prompt:'b'}]});
  assert.equal(Object.values(group.runs).length,2);
  await assert.rejects(this.onControl('native_agents_dispatch',{assignments:[{key:'overflow',backend:'keeygeen',prompt:'overflow'}]}),/活动子任务/);
  await assert.rejects(this.onControl('native_agents_send',{runId:group.runs.a.id,message:'queued followup'}),/活动子任务/);
  assert.equal((await this.onControl('native_agents_wait',{runIds:Object.values(group.runs).map(x=>x.id),timeoutMs:2000})).settled,true);
  const next=await this.onControl('native_agents_dispatch',{assignments:[{key:'new',backend:'keeygeen',prompt:'new'}]});
  await this.onControl('native_agents_wait',{runIds:[next.runs.new.id],timeoutMs:2000});
  return {text:'capacity freed'};
 },{maxActiveChildren:2});
 const parent=r.submit('s',{backend:'keeygeen',prompt:'parent'});
 await r.wait('s',[parent.id],{timeoutMs:4000});
 assert.equal(r.own('s',parent.id).status,'completed');
 assert.equal(r.descendants(r.own('s',parent.id)).length,3);
});
test('default depth allows three child levels and direct dispatch cannot bypass ancestry limits',async t=>{
 const r=fixture(t,async()=>({text:'ok'}));
 const root=r.submit('s',{backend:'keeygeen',prompt:'root'},true);
 let parent=root;
 for(let depth=1;depth<=3;depth++)parent=r.submit('s',{backend:'keeygeen',prompt:'level-'+depth,parentRunId:parent.id},true);
 assert.throws(()=>r.submit('s',{backend:'keeygeen',prompt:'too deep',parentRunId:parent.id},true),/层级上限为 3/);
 assert.throws(()=>r.dispatch('s',{parentRunId:parent.id,assignments:[{key:'bypass',backend:'keeygeen',prompt:'x'}]}),/层级上限/);
 assert.throws(()=>r.submit('other',{backend:'keeygeen',prompt:'foreign',parentRunId:root.id},true),/不属于/);
});
test('nested dispatch accounts for active descendants of every ancestor',async t=>{
 const r=fixture(t,async()=>({text:'ok'}),{maxActiveChildren:2});
 const root=r.submit('s',{backend:'keeygeen',prompt:'root'},true);
 const child=r.submit('s',{backend:'keeygeen',prompt:'child',parentRunId:root.id},true);
 r.submit('s',{backend:'keeygeen',prompt:'grandchild',parentRunId:child.id},true);
 await assert.rejects(r.control(r.own('s',child.id),'native_agents_dispatch',{assignments:[{key:'extra',backend:'keeygeen',prompt:'x'}]}),/活动子任务/);
 assert.equal(Object.keys(r.state.runs).length,3);
});
test('cancel a parent stops its running child and pending descendants',async t=>{
 const r=fixture(t,async function(runtime,i,args){
  if(args.text==='parent'){
   const g=await this.onControl('native_agents_dispatch',{assignments:[{key:'a',backend:'keeygeen',prompt:'hang'},{key:'b',backend:'keeygeen',prompt:'hang'}]});
   await this.onControl('native_agents_wait',{runIds:Object.values(g.runs).map(x=>x.id),timeoutMs:4000});return {text:'end'};
  }
  while(!this.closed)await sleep(10);throw Error('stopped');
 });
 const p=r.submit('s',{backend:'keeygeen',prompt:'parent'});
 while(!r.descendants(r.own('s',p.id)).some(x=>x.status==='running'))await sleep(5);
 await r.cancel('s',p.id);
 assert.equal(r.own('s',p.id).status,'cancelled');assert.ok(r.descendants(r.own('s',p.id)).every(x=>x.status==='cancelled'));
});
