import {test} from 'node:test';import assert from 'node:assert/strict';
import {resumeInterruptedCycles,AUTO_RESUME_PROMPT,AUTO_STALL_PROMPT,AUTO_FALLBACK_PROMPT} from './boot-resume.mjs';

const NOW=1794077000000;
function fixture(overrides={}){
 const prompts=[],logs=[],errors=[],pausedCycles=[],resumedCycles=[];
 const events={
  s1:[{type:'turn/start',data:{},time:NOW-5000},{type:'turn/end',data:{reason:{kind:'interrupted'}},time:NOW-1000}],
  s2:[{type:'turn/end',data:{reason:{kind:'completed'}},time:NOW-1000}],
  s3:[{type:'turn/end',data:{reason:{kind:'completed'}},time:NOW-1000}],
  s4:[{type:'turn/end',data:{reason:{kind:'completed'}},time:NOW-30*60*1000}],
  s5:[{type:'turn/end',data:{reason:{kind:'error',error:{message:'403: {"message":"insufficient balance"}',code:'AUTH'}}},time:NOW-1000}],
 };
 const ctx={sessionController:{
  resolveAgent:async id=>({agent:{id}}),
  inspect:async id=>({events:events[id]||[]}),
  prompt:async request=>{prompts.push(request);return{accepted:true};},
 }};
 const cycles={state:{sessions:{
  s1:{id:'cycle-1',phase:'active'},
  s2:{id:'cycle-2',phase:'active'},
  s3:{id:'cycle-3',phase:'paused'},
  s4:{id:'cycle-4',phase:'active'},
  s5:{id:'cycle-5',phase:'active'},
 }},stop:(agent,phase,opts)=>{pausedCycles.push({agent,phase,opts});},resume:(agent,opts)=>{resumedCycles.push({agent,opts});}};
 const log={log:(...a)=>logs.push(a.join(' ')),error:(...a)=>errors.push(a.join(' '))};
 return {ctx,cycles,prompts,logs,errors,log,pausedCycles,resumedCycles,now:NOW,...overrides};
}

test('interrupted active cycle is re-prompted with the resume instruction',async()=>{
 const f=fixture();
 const result=await resumeInterruptedCycles({ctx:f.ctx,cycles:f.cycles,log:f.log,now:f.now,fallbackSelection:f.fallbackSelection,stallMs:Infinity});
 assert.deepEqual(result.resumed,['s1']);
 assert.equal(f.prompts.length,1);
 assert.equal(f.prompts[0].sessionId,'s1');
 assert.equal(f.prompts[0].mode,'queue');
 assert.ok(f.prompts[0].content[0].text.includes(AUTO_RESUME_PROMPT));
 assert.match(f.prompts[0].requestId,/^boot-auto-resume-cycle-1-/);
 assert.equal(f.errors.length,0);
});

test('completed recent, paused and already-prompted sessions are skipped',async()=>{
 const f=fixture();
 const prompted=new Set(['s1']);
 const result=await resumeInterruptedCycles({ctx:f.ctx,cycles:f.cycles,prompted,log:f.log,now:f.now,fallbackSelection:f.fallbackSelection,stallMs:Infinity});
 assert.deepEqual(result.resumed,[]);
 assert.equal(f.prompts.length,0);
});

test('stalled completed cycle is re-prompted with the stall instruction',async()=>{
 const f=fixture();
 const result=await resumeInterruptedCycles({ctx:f.ctx,cycles:f.cycles,log:f.log,now:f.now,fallbackSelection:f.fallbackSelection,stallMs:600000});
 assert.deepEqual(result.resumed,['s1','s4']);
 assert.equal(f.prompts.length,2);
 assert.ok(f.prompts.some(p=>p.content[0].text.includes(AUTO_STALL_PROMPT)));
 assert.deepEqual(result.paused,['s5']);
});

test('billing or auth failure pauses the cycle instead of burning turns',async()=>{
 const f=fixture();
 const result=await resumeInterruptedCycles({ctx:f.ctx,cycles:f.cycles,log:f.log,now:f.now,fallbackSelection:f.fallbackSelection});
 assert.deepEqual(result.resumed,['s1','s4']);
 assert.deepEqual(result.paused,['s5']);
 assert.equal(f.pausedCycles.length,1);
 assert.match(f.pausedCycles[0].opts.note,/余额|鉴权/);
});

test('billing failure switches to the default model and continues',async()=>{
 const f=fixture();
 f.ctx.agentDefaultModel={currentSelection:()=>({provider:'smi',model:'gpt-daybreak-blue-latest'})};
 f.fallbackSelection=()=>({provider:'kolo',model:'deepseek-v4.1-flash'});
 let selected=null;
 f.ctx.sessionController.selectModel=async request=>{selected=request;return{selected:request};};
 const result=await resumeInterruptedCycles({ctx:f.ctx,cycles:f.cycles,log:f.log,now:f.now,fallbackSelection:f.fallbackSelection});
 assert.deepEqual(result.switched,['s5']);
 assert.ok(selected&&selected.sessionId==='s5'&&selected.provider==='kolo'&&selected.model==='deepseek-v4.1-flash');
 assert.ok(f.prompts.some(p=>p.content[0].text.includes(AUTO_FALLBACK_PROMPT)));
 assert.deepEqual(result.paused,[]);
});

test('billing failure recovers a cycle paused by repeated failures but never a user pause',async()=>{
 const f=fixture();
 f.cycles.state.sessions={
  s8:{id:'cycle-8',phase:'paused',note:'连续 6 次异常回合，已暂停等待明确resume'},
  s9:{id:'cycle-9',phase:'paused',note:'用户明确暂停'},
 };
 f.ctx.sessionController.inspect=async id=>({events:[{type:'turn/end',time:f.now-1000,data:{reason:{kind:'error',error:{message:'403: insufficient balance',code:'AUTH'}}}}]});
 f.ctx.agentDefaultModel={currentSelection:()=>({provider:'kolo',model:'deepseek-v4.1-flash'})};
 f.ctx.sessionController.selectModel=async request=>({selected:request});
 const result=await resumeInterruptedCycles({ctx:f.ctx,cycles:f.cycles,log:f.log,now:f.now,fallbackSelection:f.fallbackSelection});
 assert.deepEqual(result.switched,['s8']);
 assert.equal(f.resumedCycles.length,1);
 assert.equal(f.prompts.length,1);
 assert.equal(f.prompts[0].sessionId,'s8');
 assert.equal(f.pausedCycles.length,0);
});

test('repeated billing fallbacks are capped and the cycle pauses instead of looping',async()=>{
 const f=fixture();
 f.cycles.state.sessions={s7:{id:'cycle-7',phase:'active',billingFallbacks:3}};
 f.ctx.sessionController.inspect=async()=>({events:[{type:'turn/end',time:f.now-1000,data:{reason:{kind:'error',error:{message:'403 insufficient balance',code:'AUTH'}}}}]});
 f.ctx.agentDefaultModel={currentSelection:()=>({provider:'kolo',model:'deepseek-v4.1-flash'})};
 f.fallbackSelection=()=>({provider:'kolo',model:'deepseek-v4.1-flash'});
 f.ctx.sessionController.selectModel=async request=>({selected:request});
 const result=await resumeInterruptedCycles({ctx:f.ctx,cycles:f.cycles,log:f.log,now:f.now,fallbackSelection:f.fallbackSelection});
 assert.deepEqual(result.paused,['s7']);
 assert.deepEqual(result.switched,[]);
 assert.deepEqual(result.resumed,[]);
});

test('unresolvable session and prompt failure are contained',async()=>{
 const f=fixture();
 f.ctx.sessionController.resolveAgent=async id=>id==='s1'?{error:new Error('gone')}:{agent:{id}};
 const first=await resumeInterruptedCycles({ctx:f.ctx,cycles:f.cycles,log:f.log,now:f.now,fallbackSelection:f.fallbackSelection});
 assert.deepEqual(first.resumed,['s4']);
 f.ctx.sessionController.resolveAgent=async id=>({agent:{id}});
 f.ctx.sessionController.prompt=async()=>{throw new Error('queue closed');};
 const second=await resumeInterruptedCycles({ctx:f.ctx,cycles:f.cycles,log:f.log,now:f.now,fallbackSelection:f.fallbackSelection});
 assert.deepEqual(second.resumed,[]);
 assert.ok(f.errors.some(line=>/auto resume failed/.test(line)));
});

// Regressions for real DI and lifecycle behavior, not only plain-object fixtures.
test('fallback is supplied as an option and never read as an undeclared DI service',async()=>{
 const f=fixture();f.cycles.state.sessions={s5:f.cycles.state.sessions.s5};
 f.ctx.sessionController.selectModel=async()=>({selected:{provider:'healthy',model:'mock'}});
 const ctx=new Proxy(f.ctx,{get(target,key){if(key==='fallbackSelection')throw new Error('not injected');return target[key];}});
 const result=await resumeInterruptedCycles({ctx,cycles:f.cycles,log:f.log,now:f.now,fallbackSelection:()=>({provider:'healthy',model:'mock'})});
 assert.deepEqual(result.switched,['s5']);assert.equal(f.errors.length,0);
});
test('running agents and an unfinished newer turn never get another recovery prompt',async()=>{
 const f=fixture();f.cycles.state.sessions={s1:f.cycles.state.sessions.s1};
 f.ctx.sessionController.resolveAgent=async()=>({agent:{id:'s1',status:'running'}});
 await resumeInterruptedCycles(f);assert.equal(f.prompts.length,0);
 f.ctx.sessionController.resolveAgent=async()=>({agent:{id:'s1',status:'idle'}});
 f.ctx.sessionController.inspect=async()=>({events:[{type:'turn/end',seq:1,time:NOW-1000,data:{reason:{kind:'interrupted'}}},{type:'turn/start',seq:2}]});
 await resumeInterruptedCycles(f);assert.equal(f.prompts.length,0);
});
test('user pause during asynchronous resolution wins over recovery',async()=>{
 const f=fixture();f.cycles.state.sessions={s1:f.cycles.state.sessions.s1};
 f.ctx.sessionController.resolveAgent=async()=>{f.cycles.state.sessions.s1.phase='paused';return{agent:{id:'s1',status:'idle'}};};
 await resumeInterruptedCycles(f);assert.equal(f.prompts.length,0);
});
test('a rejected acknowledgement is never reported as accepted recovery',async()=>{
 const f=fixture();f.cycles.state.sessions={s1:f.cycles.state.sessions.s1};
 f.ctx.sessionController.prompt=async()=>({accepted:false});
 const result=await resumeInterruptedCycles(f);assert.deepEqual(result.resumed,[]);assert.match(f.errors[0],/not accepted/);
});
test('permanent context errors pause rather than retry the same broken request',async()=>{
 const f=fixture();f.cycles.state.sessions={s1:f.cycles.state.sessions.s1};
 f.ctx.sessionController.inspect=async()=>({events:[{type:'turn/end',seq:1,time:NOW-1000,data:{reason:{kind:'error',error:{code:'prompt_too_long',message:'context exceeds limit'}}}}]});
 const result=await resumeInterruptedCycles(f);assert.deepEqual(result.paused,['s1']);assert.equal(f.prompts.length,0);
});
