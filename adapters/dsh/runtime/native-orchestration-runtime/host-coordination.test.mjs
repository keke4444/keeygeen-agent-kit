import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {apply} from './host.mjs';
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function fixture(t,presetId){
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'host-coordinate-')),disposals=[],defs=new Map(),handlers=new Map(),live=new Map();const queues=[],events=[],promptSections=[];
 const session={header:{id:'root',cwd:directory,agentPreset:presetId},seq:0,snapshotEvents:()=>events};
 const make=(id,session)=>({id,status:'idle',session,inbox:{nextTurn:[],nextStep:[]},followup:m=>queues.push(m),steer:m=>queues.push(m),inject:()=>{},ctx:{inject:(_,fn)=>{fn({tools:{register:d=>defs.set(id+':'+d.name,d)}});return()=>{};}}});
 const agent=make('root',session);live.set('root',agent);
 const child=make('child',{header:{id:'child',origin:'subagent',parentSession:'root',cwd:directory,agentPreset:presetId},snapshotEvents:()=>[]});live.set('child',child);
 const svc={listChildren:async id=>id==='root'?[{id:'child',mode:'continuable'}]:[],sendMessage:async(sender,id)=>{assert.ok(sender===agent&&id==='child'||sender===child&&id==='root');return 'message-1';},drainChildren:async()=>{}};
 const ctx={inject:(_deps,fn)=>{fn(ctx);return{dispose(){}};},get:k=>k==='subagents'?svc:undefined,effect:fn=>{const d=fn();if(typeof d==='function')disposals.push(d);},on:(name,fn)=>{handlers.set(name,fn);},agents:{get:id=>live.get(id),list:()=>[agent,child],currentInitiator:()=>agent,isOwnedBy:(id,parent)=>id==='child'&&parent===agent},sessions:{get:id=>live.get(id)?.session},agentPresets:{list:async()=>[]},permissionPresets:{current:()=>'',resolve:()=>({sandbox:'danger-full-access',approval:'never'})},systemPrompt:{section:definition=>promptSections.push(definition)},llm:{registerAdapter:()=>{}},connection:{fetch:{register:()=>{}}}};
 await apply(ctx,{directory,cycleIntervalMs:20,defaults:{baseUrl:'https://fixture.invalid/v1',apiKey:'fixture-test-key-private',model:'fixture',effort:'off',contextWindow:32768,maxOutputTokens:1024},workerFactory:i=>({closed:false,async start(){return{pid:900001,model:'fixture'};},async call(op,args){if(op==='send'){await wait(10);return{text:'evidence fixture'};}return{};},async close(){this.closed=true;return{workerExited:true};}})});
 t.after(async()=>{for(const d of disposals)await d();fs.rmSync(directory,{recursive:true,force:true});});return{defs,agent,child,queues,handlers,directory,ctx,svc,live,promptSections};
}
for(const id of ['keeygeen-pentest'])test(id+' supports authorized monitor, same-instance reuse and ID-specific child messaging',async t=>{
 const f=await fixture(t,id),exec={agent:f.agent,signal:new AbortController().signal};const section=f.promptSections.find(x=>x.name==='keeygeen:native-orchestration');assert.ok(section);const prompt=section.text();assert.match(prompt,/统一调度/);assert.match(prompt,/workforce_dispatch/);assert.match(prompt,/不使用固定配额、固定角色分配或预置子任务prompt/);assert.match(prompt,/人数、分工、executor/);assert.doesNotMatch(prompt,/每批至少包含 1 个 DSH/);assert.match(prompt,/失败.*不|出错不可直接变成跳题/);const escalate=f.defs.get('root:native_agents_escalate');assert.ok(escalate);assert.ok(f.defs.has('root:workforce_dispatch'));assert.ok(f.defs.has('root:workforce_status'));assert.equal(f.defs.has('child:workforce_dispatch'),false);const verifier=f.defs.get('root:native_benchmark_verify');assert.match(verifier.description,/total_score\/points/);assert.match(verifier.description,/score=null/);const contract=f.defs.get('root:native_task_contract');assert.match(contract.description,/不设 online\/offline\/verify 固定名额/);assert.match(contract.description,/status 返回 allocationUsage/);assert.doesNotMatch(contract.description,/3在线\/2离线\/1验证/);const dispatch=f.defs.get('root:native_agents_dispatch');const backend=dispatch.parameters.properties.assignments.items.properties.backend.description;assert.match(backend,/keeygeen 是 CTF \+ 渗透通用型/);assert.match(backend,/pentestgpt 与 pentestagent 均专注渗透、Web、Pwn/);assert.match(dispatch.description,/由 DSH 按当前任务编写 assignment 的 prompt/);const run=await dispatch.execute({assignments:[{key:'a',backend:'keeygeen',prompt:'fixture'}]},exec);const r=run.runs.a;
 await f.defs.get('child:native_agents_wait').execute({runIds:[r.id],timeoutMs:1000},{...exec,agent:f.child});
 assert.match((await f.defs.get('child:native_agents_result').execute({runId:r.id},{...exec,agent:f.child})).text,/evidence fixture/);
 assert.ok((await f.defs.get('child:native_agents_list').execute({}, {...exec,agent:f.child})).runs.some(x=>x.id===r.id));
 assert.throws(()=>f.defs.get('child:native_agents_send').execute({runId:r.id,message:'bad'}, {...exec,agent:f.child}),/不属于/);
 assert.equal((await f.defs.get('root:native_subagents_send').execute({agentId:'child',message:'new task'},exec)).messageId,'message-1');
 assert.equal((await f.defs.get('root:native_agents_review').execute({runId:r.id,disposition:'accept',evidence:['result.txt']},exec)).review.disposition,'accept');
 assert.equal((await f.defs.get('root:native_agents_release').execute({instanceId:r.instanceId},exec)).historyRetained,true);
 const next=await f.defs.get('root:native_agents_send').execute({runId:r.id,message:'next'},exec);assert.equal(next.instanceId,r.instanceId);
 await f.defs.get('root:native_agents_wait').execute({runIds:[next.id],timeoutMs:1000},exec);
 await f.defs.get('root:native_team_cycle').execute({action:'start',objective:'finish all fixture tasks',maxRounds:3},exec);await wait(60);assert.ok(f.queues.length>0);
 await f.defs.get('root:native_team_cycle').execute({action:'pause'},exec);
});
test('cold child materialization retries once only after durable lineage validation',async t=>{
 const f=await fixture(t,'keeygeen-pentest');f.live.delete('child');let calls=0;
 f.ctx.sessionController={inspect:async()=>({meta:{parentSession:'root',origin:'subagent'},events:[]})};
 f.svc.sendMessage=async()=>{calls++;if(calls===1)throw Object.assign(Error('unavailable'),{code:'NOT_RESUMABLE'});return 'restored-message';};
 const result=await f.defs.get('root:native_subagents_send').execute({agentId:'child',message:'next fixture'},{agent:f.agent,signal:new AbortController().signal});
 assert.equal(result.messageId,'restored-message');assert.equal(calls,2);
 calls=0;f.ctx.sessionController.inspect=async()=>({header:{parentSession:'alien',origin:'subagent'}});
 await assert.rejects(f.defs.get('root:native_subagents_send').execute({agentId:'child',message:'bad'},{agent:f.agent,signal:new AbortController().signal}),/unavailable/);assert.equal(calls,1);
});
