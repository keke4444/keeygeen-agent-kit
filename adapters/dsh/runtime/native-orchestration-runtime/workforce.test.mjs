import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {Workforce} from './workforce.mjs';
import {NativeRuntime} from './runtime.mjs';
const flush=()=>new Promise(r=>setImmediate(r));
const task=(key,executor='dsh',extra={})=>({key,executor,prompt:'Read the local fixture and return evidence: '+key,acceptance:['must return fixture evidence'],...extra});
function fixture(t,{limit=3}={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'workforce-'));const children=new Map(),pending=new Map(),notices=[];
 const root={id:'root',status:'running',session:{header:{id:'root',cwd:dir},snapshotEvents:()=>[]},steer:m=>notices.push(m)};
 const agents=new Map([['root',root]]);const starts=[],sent=[],nativeCalls=[];
 const svc={listChildren:async id=>id==='root'?[...children.values()].map(a=>({id:a.id,label:a.label,mode:'continuable'})):[],
  async startActivation(spec){starts.push(spec);const child={id:spec.childId,label:spec.label,status:'running',session:{header:{origin:'subagent',parentSession:spec.request.parent.id}}};children.set(child.id,child);agents.set(child.id,child);let finish;const result=new Promise(r=>finish=r);pending.set(child.id,value=>{child.status='idle';finish(value);});return{childId:child.id,result,dispose:async()=>pending.get(child.id)?.({stopReason:'interrupted',output:[]})};},
  async sendMessage(agent,id,content){sent.push({owner:agent.id,id,content});children.get(id).status='running';return 'message';}};
 const ctx={agents:{get:id=>agents.get(id),list:()=>[...agents.values()]},get:key=>key==='subagents'?svc:undefined};
 const runtime=new NativeRuntime({directory:path.join(dir,'native'),maxConcurrent:limit,workerFactory:i=>({async start(){return{pid:900001};},async call(op,a){if(op==='send'){nativeCalls.push({instance:i.id,prompt:a.prompt});return{text:'native fixture evidence '+i.backend};}return{};},async close(){return{workerExited:true};}})});
 const cycles={state:{sessions:{}},automatic:new Map(),save(){}};
 const board=new Workforce({ctx,runtime,cycles,directory:dir,maxConcurrent:limit,intervalMs:1e9});
 t.after(async()=>{await board.close();await runtime.dispose();fs.rmSync(dir,{recursive:true,force:true});});
 const complete=async(id,text='DSH fixture evidence',stopReason='completed')=>{pending.get(id)({stopReason,output:[{type:'text',text}]});await flush();};
 return{dir,root,agents,ctx,svc,starts,pending,sent,notices,runtime,cycles,board,complete,nativeCalls};
}
test('mixed DSH and three real native runtime backends share one persistent board',async t=>{
 const f=fixture(t,{limit:4});const group=await f.board.dispatch(f.root,{assignments:[task('child'),...['keeygeen','pentestagent','pentestgpt'].map(b=>task(b,b))]});
 assert.equal(group.tasks.length,4);assert.equal(f.starts.length,1);assert.equal(f.starts[0].provider,'spawn');assert.equal(f.starts[0].delivery,'caller');
 await f.complete(f.starts[0].childId);await f.runtime.wait('root',group.tasks.slice(1).map(x=>f.board.own('root',x.id).reference.runId),{timeoutMs:3000});await f.board.refresh();
 for(const row of group.tasks){const result=f.board.result(f.root,row.id);assert.match(result.text,/fixture evidence/);assert.equal(f.board.own('root',row.id).status,'awaiting_review');}
 assert.equal(f.nativeCalls.length,3);assert.equal(f.notices.length,4);
 assert.equal(JSON.parse(fs.readFileSync(f.board.file)).groups[group.groupId].tasks.length,4);
});
test('dependencies wait for evidence acceptance, not just child completion',async t=>{
 const f=fixture(t);const g=await f.board.dispatch(f.root,{assignments:[task('first'),task('dependent','dsh',{dependsOn:['first']})]});
 assert.equal(f.starts.length,1);await f.complete(f.starts[0].childId);await f.board.refresh();assert.equal(f.starts.length,1);
 await assert.rejects(f.board.review(f.root,g.tasks[0].id,{disposition:'accept',evidence:[]}),/证据/);
 await f.board.review(f.root,g.tasks[0].id,{disposition:'accept',evidence:['fixture/result.txt']});assert.equal(f.starts.length,2);
 assert.equal(f.board.own('root',g.tasks[1].id).status,'running');
});
test('one result returning frees a slot without waiting for the slowest sibling',async t=>{
 const f=fixture(t,{limit:2});await f.board.dispatch(f.root,{assignments:[task('a'),task('b'),task('c')]});
 assert.equal(f.starts.length,2);assert.equal(f.board.capacity().available,0);await f.complete(f.starts[0].childId);await flush();
 assert.equal(f.starts.length,3);assert.equal(f.board.capacity().busy,2);
});
test('legacy running children consume the same capacity budget',async t=>{
 const f=fixture(t,{limit:1});f.agents.set('legacy',{id:'legacy',status:'running',session:{header:{origin:'subagent'}}});
 const g=await f.board.dispatch(f.root,{assignments:[task('new')]});assert.equal(f.starts.length,0);assert.equal(g.tasks[0].status,'queued');
 f.agents.get('legacy').status='idle';await f.board.refresh();assert.equal(f.starts.length,1);
});
test('idempotent retry does not spawn again and a different plan cannot reuse its id',async t=>{
 const f=fixture(t);const plan={requestId:'same',assignments:[task('a')]};const [a,b]=await Promise.all([f.board.dispatch(f.root,plan),f.board.dispatch(f.root,plan)]);
 assert.equal(a.groupId,b.groupId);assert.equal(f.starts.length,1);
 await assert.rejects(f.board.dispatch(f.root,{...plan,assignments:[task('different')]}),/不同计划/);
});
test('invalid DAG and invalid executor fail before any child is started',async t=>{
 const f=fixture(t);
 await assert.rejects(f.board.dispatch(f.root,{assignments:[task('a','dsh',{dependsOn:['b']}),task('b','dsh',{dependsOn:['a']})]}),/成环/);
 await assert.rejects(f.board.dispatch(f.root,{assignments:[task('bad','unknown')]}),/executor/);
 assert.equal(f.starts.length,0);assert.equal(Object.keys(f.board.state.tasks).length,0);
});
test('completed empty output and failed child output cannot be accepted',async t=>{
 const f=fixture(t);const g=await f.board.dispatch(f.root,{assignments:[task('empty'),task('failed')]});
 await f.complete(f.starts[0].childId,'');await f.complete(f.starts[1].childId,'partial facts','error');
 await assert.rejects(f.board.review(f.root,g.tasks[0].id,{disposition:'accept',evidence:['x']}),/空结果/);
 await assert.rejects(f.board.review(f.root,g.tasks[1].id,{disposition:'accept',evidence:['x']}),/只能接受/);
 assert.equal(f.board.own('root',g.tasks[1].id).status,'failed');
});
test('rework continues the same DSH Session and captures the later result',async t=>{
 const f=fixture(t);const g=await f.board.dispatch(f.root,{assignments:[task('a')]});const id=g.tasks[0].id,child=f.starts[0].childId;
 await f.complete(child,'missing evidence');await f.board.review(f.root,id,{disposition:'rework',evidence:['needs check']});
 await f.board.send(f.root,id,{message:'Read the missing fixture and verify'});assert.equal(f.starts.length,1);assert.equal(f.sent[0].id,child);
 f.agents.get(child).status='idle';f.board.onChildEnd({id:child,stopReason:'completed',lastAssistantMessage:[{type:'text',text:'verified final evidence'}]});
 assert.equal(f.board.own('root',id).attempt,2);assert.match(f.board.result(f.root,id).text,/verified final/);
});
test('pause prevents queued starts and result notices from reviving the owner',async t=>{
 const f=fixture(t,{limit:1});await f.board.dispatch(f.root,{assignments:[task('a'),task('b')]});
 f.cycles.state.sessions.root={id:'cycle',phase:'paused',generation:1};await f.complete(f.starts[0].childId);await f.board.refresh();
 assert.equal(f.starts.length,1);assert.equal(f.notices.length,0);
});
test('cold reload never replays an ambiguous DSH start and retains its Session reference',async t=>{
 const f=fixture(t);const g=await f.board.dispatch(f.root,{assignments:[task('a')]});const original=f.board.own('root',g.tasks[0].id).reference.sessionId;
 const cold=new Workforce({ctx:f.ctx,runtime:f.runtime,cycles:f.cycles,directory:f.dir,maxConcurrent:3,intervalMs:1e9});t.after(()=>cold.close());
 assert.equal(cold.own('root',g.tasks[0].id).status,'interrupted');assert.equal(cold.own('root',g.tasks[0].id).reference.sessionId,original);await cold.refresh();assert.equal(f.starts.length,1);
});
test('foreign owners cannot read, accept or continue a task',async t=>{
 const f=fixture(t);const g=await f.board.dispatch(f.root,{assignments:[task('a')]});const other={...f.root,id:'other'};
 assert.throws(()=>f.board.result(other,g.tasks[0].id),/不属于/);
 await assert.rejects(f.board.review(other,g.tasks[0].id,{disposition:'accept',evidence:['x']}),/不属于/);
 await assert.rejects(f.board.send(other,g.tasks[0].id,{message:'bad'}),/不属于/);
});
test('fresh and fork remain explicit model decisions without role quotas',async t=>{
 const f=fixture(t);await f.board.dispatch(f.root,{assignments:[task('one','dsh',{context:'fork'})]});assert.equal(f.starts.length,1);assert.equal(f.starts[0].provider,'fork');
 const s=await f.board.status(f.root);assert.equal(s.executors.length,4);assert.equal(s.capacity.limit,3);
});
test('failed notification cannot corrupt a completed task result',async t=>{
 const f=fixture(t);f.root.steer=()=>{throw Error('inbox temporarily unavailable');};const g=await f.board.dispatch(f.root,{assignments:[task('a')]});
 await f.complete(f.starts[0].childId);assert.equal(f.board.own('root',g.tasks[0].id).status,'awaiting_review');assert.match(f.board.result(f.root,g.tasks[0].id).text,/fixture evidence/);
});

test('cancelling a queued task never starts it and cancels a live child only after teardown',async t=>{
 const f=fixture(t,{limit:1});const g=await f.board.dispatch(f.root,{assignments:[task('a'),task('b')]});
 await f.board.cancel(f.root,g.tasks[1].id);assert.equal(f.board.own('root',g.tasks[1].id).status,'cancelled');
 await f.board.cancel(f.root,g.tasks[0].id);assert.equal(f.board.own('root',g.tasks[0].id).status,'cancelled');await f.board.refresh();assert.equal(f.starts.length,1);
});
test('a notification that failed once is retried without duplicating the task',async t=>{
 const f=fixture(t);const steer=f.root.steer;f.root.steer=()=>{throw Error('busy');};const g=await f.board.dispatch(f.root,{assignments:[task('a')]});
 await f.complete(f.starts[0].childId);assert.equal(f.notices.length,0);f.root.steer=steer;await f.board.refresh();await f.board.refresh();assert.equal(f.notices.length,1);assert.equal(f.starts.length,1);
});

test('actual DSH turn failure is visible without log scraping and does not leak into a later attempt',async t=>{
 const f=fixture(t);const g=await f.board.dispatch(f.root,{objective:'local only; do not claim challenges',assignments:[task('a')]});const id=g.tasks[0].id,child=f.starts[0].childId;
 f.board.observeSessionEvent({header:{id:'foreign'}},{type:'turn/end',data:{reason:{kind:'error',error:{message:'foreign error'}}}});
 assert.equal(f.board.own('root',id).lastDshError,undefined);
 f.board.observeSessionEvent({header:{id:child}},{type:'turn/end',data:{reason:{kind:'error',error:{code:'AUTH',message:'403 insufficient balance'}}}});
 await f.complete(child,'partial output','error');assert.match(f.board.own('root',id).error,/AUTH: 403 insufficient balance/);
 assert.match(f.board.context(f.root),/local only/);assert.equal((await f.board.status(f.root)).groups[0].objective,'local only; do not claim challenges');
 await f.board.send(f.root,id,{message:'a bounded continuation'});assert.equal(f.board.own('root',id).lastDshError,undefined);
 f.board.onChildEnd({id:child,stopReason:'completed',lastAssistantMessage:[{type:'text',text:'final fixture evidence'}]});
 assert.equal(f.board.own('root',id).error,null);
});
