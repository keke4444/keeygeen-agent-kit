import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {CoordinationCycles} from './coordination.mjs';

function fixture(t){
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'coord-cycle-'));const events=[];const queued=[],steered=[];const live=new Map();
 const agent={id:'root',status:'idle',session:{header:{id:'root'},get seq(){return events.length;},snapshotEvents:(from=0)=>events.slice(from)},inbox:{nextTurn:[],nextStep:[]},followup:m=>{queued.push(m);agent.inbox.nextTurn.push(m);},steer:m=>steered.push(m)};live.set(agent.id,agent);
 agent.inbox.remove=id=>{for(const key of ['nextTurn','nextStep']){const n=agent.inbox[key].findIndex(m=>m.id===id);if(n>=0){agent.inbox[key].splice(n,1);return true;}}return false;};
 const rows=[{id:'child',mode:'continuable',label:'worker'}];const released=[];
 const services={subagents:{listChildren:async()=>rows,drainChildren:async(_a,ids)=>released.push(...ids)}};
 const ctx={agents:{get:id=>live.get(id)},get:k=>services[k]};
 const runtime={state:{runs:{r:{owner:'root',backend:'keeygeen'}}},list:()=>[],instances:()=>[]};
 const cycles=new CoordinationCycles({ctx,runtime,directory,isCoordinator:()=>true,intervalMs:1e9});
 t.after(()=>{cycles.close();fs.rmSync(directory,{recursive:true,force:true});});
 return {cycles,agent,events,queued,steered,live,rows,released,services,ctx,runtime,directory};
}
test('main continues while child is running; pending inbox and busy main prevent duplicate rounds',async t=>{
 const f=fixture(t);f.live.set('child',{id:'child',status:'running'});f.cycles.start(f.agent,{objective:'finish all fixture tasks',maxRounds:3});
 await f.cycles.tick();assert.equal(f.queued.length,1);await f.cycles.tick();assert.equal(f.queued.length,1);
 f.agent.inbox.nextTurn=[];f.agent.status='running';await f.cycles.tick();assert.equal(f.queued.length,1);
 f.agent.status='idle';await f.cycles.tick();assert.equal(f.queued.length,2);
});
test('resume clears the failure streak so a single later error does not re-pause the cycle',async t=>{
 const f=fixture(t);f.cycles.start(f.agent,{objective:'fixture streak'});
 for(let i=0;i<6;i++){const event={seq:10+i,type:'turn/end',data:{reason:{kind:'error',error:{message:'boom'}}}};f.events.push(event);f.cycles.onTurnEnd(f.agent,event);}
 assert.equal(f.cycles.view(f.agent).phase,'active');
 f.cycles.stop(f.agent,'paused',{note:'fixture user pause'});
 f.cycles.resume(f.agent,{authorized:true});
 const view=f.cycles.view(f.agent);
 assert.equal(view.phase,'active');assert.equal(view.resumeStreak,0);assert.equal(view.note,'');
 const single={seq:30,type:'turn/end',data:{reason:{kind:'error',error:{message:'boom'}}}};f.events.push(single);f.cycles.onTurnEnd(f.agent,single);
 assert.equal(f.cycles.view(f.agent).phase,'active');
});

test('a stale automatic message stuck in the inbox is dropped so the cycle keeps going',async t=>{
 const f=fixture(t);f.cycles.start(f.agent,{objective:'fixture stall'});
 await f.cycles.tick();assert.equal(f.queued.length,1);
 const s=f.cycles.state.sessions['root'];const [[id,entry]]=Object.entries(s.autoPending);
 assert.equal(f.agent.inbox.nextTurn.length,1);
 entry.at=Date.now()-f.cycles.stallMs-1000;
 await f.cycles.tick();
 assert.ok(!f.agent.inbox.nextTurn.some(m=>m.id===id));
 assert.equal(f.queued.length,2);
});

test('child finish notifications wake exact active owner once and never cross owner',t=>{
 const f=fixture(t);f.cycles.start(f.agent,{objective:'complete fixture'});
 f.cycles.notify({kind:'completed',runId:'r',seq:3});f.cycles.notify({kind:'completed',runId:'r',seq:3});assert.equal(f.steered.length,1);assert.equal(f.steered[0].source.form,'notice');assert.equal(f.steered[0].source.kind,'runtime-context');
 f.cycles.notify({kind:'stage_report',runId:'r',seq:4});f.cycles.notify({kind:'stage_report',runId:'r',seq:5});assert.equal(f.steered.length,2);
 f.runtime.state.runs.other={owner:'other',backend:'pentestgpt'};f.cycles.notify({kind:'completed',runId:'other',seq:1});assert.equal(f.steered.length,2);
 f.cycles.stop(f.agent,'paused');f.cycles.notify({kind:'stage_report',runId:'r',seq:5});assert.equal(f.steered.length,2);
});
test('user stop pauses and cannot silently resume; explicit user resume works',async t=>{
 const f=fixture(t);f.cycles.start(f.agent,{objective:'fixture task'});
 const event={seq:1,type:'turn/end',data:{reason:{kind:'aborted',reason:{kind:'user'}}}};f.events.push(event);f.cycles.onTurnEnd(f.agent,event);
 await f.cycles.tick();assert.equal(f.queued.length,0);assert.throws(()=>f.cycles.resume(f.agent),/用户明确/);
 f.cycles.observeHuman(f.agent,{source:{kind:'user',rpcId:'human-1'},content:[{type:'text',text:'继续修复'}]});
 await f.cycles.tick();assert.equal(f.queued.length,1);
});
test('interrupted and provider failures keep a continuous task armed and re-inject continuation',async t=>{
 const f=fixture(t);f.cycles.start(f.agent,{objective:'continuous fixture'});
 for(const kind of ['interrupted','error','max-tokens']){
   const event={seq:f.events.length+1,type:'turn/end',data:{reason:{kind}}};f.events.push(event);f.cycles.onTurnEnd(f.agent,event);
   assert.equal(f.cycles.view(f.agent).phase,'active',kind+' must not strand the cycle');
   f.agent.inbox.nextTurn=[];await f.cycles.tick();assert.equal(f.queued.length,1,kind+' must re-inject continuation');
   f.agent.inbox.nextTurn=[];f.queued.length=0;
 }
});
test('repeated transient failures cool down then retry within the round budget',async t=>{
 const f=fixture(t);f.cycles.start(f.agent,{objective:'bounded fixture'});
 for(let n=1;n<=5;n++){const event={seq:n,type:'turn/end',data:{reason:{kind:'error'}}};f.events.push(event);f.cycles.onTurnEnd(f.agent,event);}
 const event={seq:6,type:'turn/end',data:{reason:{kind:'error'}}};f.events.push(event);f.cycles.onTurnEnd(f.agent,event);
 assert.equal(f.cycles.view(f.agent).phase,'active');
 assert.ok(f.cycles.view(f.agent).retryAfter>Date.now());
 await f.cycles.tick();assert.equal(f.queued.length,0);
 f.cycles.state.sessions.root.retryAfter=0;await f.cycles.tick();assert.equal(f.queued.length,1);
});
test('round budget and completion evidence bound cycle',async t=>{
 const f=fixture(t);f.cycles.start(f.agent,{objective:'fixture',maxRounds:1});await f.cycles.tick();f.agent.inbox.nextTurn=[];await f.cycles.tick();assert.equal(f.cycles.view(f.agent).phase,'paused');
 assert.throws(()=>f.cycles.stop(f.agent,'complete'),/证据/);f.cycles.stop(f.agent,'complete',{evidence:['fixture result']});assert.equal(f.cycles.view(f.agent).phase,'complete');
});
test('DSH child review before release; running child refused and history retained',async t=>{
 const f=fixture(t);f.cycles.start(f.agent,{objective:'fixture'});f.live.set('child',{id:'child',status:'running'});
 await assert.rejects(f.cycles.reviewChild(f.agent,{childId:'child',evidence:['proof']}),/仍在执行/);
 f.live.get('child').status='idle';f.live.get('child').session={snapshotEvents:()=>[{type:'turn/end',data:{reason:{kind:'completed'}}}]};await assert.rejects(f.cycles.releaseChild(f.agent,'child'),/先用/);
 await f.cycles.reviewChild(f.agent,{childId:'child',evidence:['evidence/result.txt']});const result=await f.cycles.releaseChild(f.agent,'child');assert.equal(result.historyRetained,true);assert.equal(result.reusable,true);assert.deepEqual(f.released,['child']);
 await assert.rejects(f.cycles.reviewChild(f.agent,{childId:'alien',evidence:['x']}),/自己的/);
});
test('restart retains cycle record without rearming or waking it',async t=>{
 const f=fixture(t);f.cycles.start(f.agent,{objective:'fixture'});f.cycles.close();
 const fresh=new CoordinationCycles({ctx:f.ctx,runtime:f.runtime,directory:f.directory,isCoordinator:()=>true,intervalMs:1e9});t.after(()=>fresh.close());
 assert.equal(fresh.view(f.agent).armed,false);await fresh.tick();assert.equal(f.queued.length,0);
});
test('goal pause disarms cycle and initial goal create failure leaves no phantom live task',async t=>{
 const f=fixture(t);f.services.goals={get:()=>({phase:'paused',id:'g',revision:1,activation:'disarmed'})};assert.throws(()=>f.cycles.start(f.agent,{objective:'fixture'}),/active/);assert.equal(f.cycles.view(f.agent),null);
});
test('pause withdraws only queued automatic input and fences claimed stale input after resume',async t=>{
 const f=fixture(t);f.cycles.start(f.agent,{objective:'fixture'});await f.cycles.tick();const automatic=f.queued[0];const human={id:'human',source:{kind:'user'},content:[]};f.agent.inbox.nextTurn.push(human);
 f.cycles.stop(f.agent,'paused');assert.deepEqual(f.agent.inbox.nextTurn,[human]);assert.deepEqual(f.cycles.validMessages(f.agent,[automatic,human]),[human]);
 f.cycles.resume(f.agent,{authorized:true});assert.deepEqual(f.cycles.validMessages(f.agent,[automatic,human]),[human]);
});
test('cycle and normal goal driver share total budget; exhaustion pauses goal',async t=>{
 const f=fixture(t);let goal={id:'g',revision:1,phase:'active',activation:'armed',roundsStarted:0},paused=0;
 f.services.goals={get:()=>({...goal}),pause:()=>{paused++;goal.phase='paused';goal.activation='disarmed';}};
 f.cycles.start(f.agent,{objective:'fixture',maxRounds:2});await f.cycles.tick();f.agent.inbox.nextTurn=[];goal.roundsStarted=1;await f.cycles.tick();assert.equal(paused,1);assert.equal(f.cycles.view(f.agent).phase,'paused');assert.equal(f.queued.length,1);
});
test('cancel removes queued automatic continuation without deleting human inbox',async t=>{
 const f=fixture(t);f.cycles.start(f.agent,{objective:'fixture'});await f.cycles.tick();const human={id:'human-queued',source:{kind:'user'},content:[]};f.agent.inbox.nextTurn.push(human);
 f.cycles.onTurnEnd(f.agent,{seq:1,type:'turn/end',data:{reason:{kind:'aborted',reason:{kind:'user'}}}});assert.deepEqual(f.agent.inbox.nextTurn,[human]);
});

test('cold recovery re-arms a durable active goal and scheduler after restart',async t=>{
 const f=fixture(t);let goal={id:'g',revision:1,phase:'active',activation:'armed',roundsStarted:0},resumes=0;
 f.services.goals={get:()=>({...goal}),resume:()=>{resumes++;goal.activation='armed';}};
 f.cycles.start(f.agent,{objective:'cold fixture',maxRounds:10});f.cycles.close();goal.activation='disarmed';
 const fresh=new CoordinationCycles({ctx:f.ctx,runtime:f.runtime,directory:f.directory,isCoordinator:()=>true,intervalMs:1e9});t.after(()=>fresh.close());
 assert.equal(fresh.restoreActive(f.agent),true);assert.equal(resumes,1);assert.equal(fresh.view(f.agent).armed,true);
 await fresh.tick();assert.equal(f.queued.length,1);await fresh.tick();assert.equal(f.queued.length,1);
});
test('cold recovery cannot override a user-stop boundary or a paused cycle',t=>{
 const f=fixture(t);f.cycles.start(f.agent,{objective:'stop fence'});
 f.events.push({seq:10,type:'turn/end',data:{reason:{kind:'aborted',reason:{kind:'user'}}}});
 assert.equal(f.cycles.restoreActive(f.agent),false);assert.equal(f.cycles.view(f.agent).phase,'paused');
 assert.equal(f.cycles.restoreActive(f.agent),false);
});
test('a temporary followup delivery failure keeps the cycle recoverable',async t=>{
 const f=fixture(t);f.cycles.start(f.agent,{objective:'delivery fixture'});
 const send=f.agent.followup;f.agent.followup=()=>{throw new Error('queue temporarily busy');};
 await f.cycles.tick();assert.equal(f.cycles.view(f.agent).phase,'active');assert.ok(f.cycles.view(f.agent).retryAfter>Date.now());
 assert.equal(Object.keys(f.cycles.state.sessions.root.autoPending).length,0);
 f.agent.followup=send;f.cycles.state.sessions.root.retryAfter=0;await f.cycles.tick();assert.equal(f.queued.length,1);
});
test('billing failure is fenced from both automatic continuation owners',t=>{
 const f=fixture(t);f.cycles.start(f.agent,{objective:'billing fixture'});
 f.cycles.onTurnEnd(f.agent,{seq:10,type:'turn/end',data:{reason:{kind:'error',error:{code:'AUTH',message:'insufficient balance'}}}});
 assert.equal(f.cycles.view(f.agent).phase,'paused');assert.equal(f.agent[Symbol.for('keeygeen.coordinationCycle')]().phase,'paused');
});
