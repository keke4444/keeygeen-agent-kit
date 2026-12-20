import {AUTO_RESUME_PROMPT,AUTO_STALL_PROMPT,AUTO_FALLBACK_PROMPT} from './boot-resume-text.mjs';
import {recoveryKind} from './recovery-policy.mjs';
export {AUTO_RESUME_PROMPT,AUTO_STALL_PROMPT,AUTO_FALLBACK_PROMPT};

/** Recover durable active cycles; process-local arming is lost on every restart. */
export async function resumeInterruptedCycles({ctx,cycles,prompted=new Set(),log=console,stallMs=60000,now=Date.now(),fallbackSelection}={}) {
  const resumed=[],paused=[],switched=[];
  for(const [sessionId,state] of Object.entries(cycles?.state?.sessions||{})) {
    const pausedByFailures=state.phase==='paused'&&/连续.*异常|失败|resume/i.test(state.note||'')&&!/用户/.test(state.note||'');
    if((state.phase!=='active'&&!pausedByFailures)||prompted.has(sessionId)||now<(state.retryAfter||0))continue;
    const generation=state.generation||0;
    const unchanged=()=>!cycles.closed&&cycles.state.sessions[sessionId]===state&&(state.generation||0)===generation&&(state.phase==='active'||pausedByFailures&&state.phase==='paused');
    try {
      const controller=ctx.sessionController;
      if(!controller?.resolveAgent||!controller?.prompt)continue;
      const resolved=await controller.resolveAgent(sessionId);
      const agent=resolved?.agent;
      if(resolved?.error||!agent||!unchanged()||agent.status==='running')continue;
      const events=agent.session?.snapshotEvents?.()||(await controller.inspect?.(sessionId))?.events||[];
      if(!unchanged()||agent.status==='running')continue;
      const endIndex=events.findLastIndex(e=>e.type==='turn/end');
      if(endIndex<0||events.slice(endIndex+1).some(e=>e.type==='turn/start'))continue;
      const lastEnd=events[endIndex],reason=lastEnd.data?.reason||{};
      const kind=recoveryKind(reason);
      if(kind==='user-stop'&&lastEnd.seq>(state.ignoreEndThrough??-1)) {cycles.stop?.(agent,'paused',{note:'用户明确停止'});paused.push(sessionId);continue;}
      if(kind==='blocked') {cycles.stop?.(agent,'paused',{note:'请求参数或上下文需要修复，已暂停自动重试'});paused.push(sessionId);continue;}
      if(pausedByFailures&&kind!=='billing')continue;
      if(agent.inbox?.nextTurn?.length||agent.inbox?.nextStep?.length) {
        if(state.phase==='active')cycles.restoreActive?.(agent);
        continue;
      }
      let text=reason.kind==='interrupted'?AUTO_RESUME_PROMPT:reason.kind==='error'||reason.kind==='max-tokens'?AUTO_RESUME_PROMPT:null;
      if(kind==='billing') {
        // This is an explicit option, never an unregistered DI service on ctx.
        const fallback=fallbackSelection?.()||ctx.agentDefaultModel?.currentSelection?.();
        const selection=events.findLast(e=>e.type==='model/selection')?.data||events.findLast(e=>e.type==='request/header')?.data?.header?.config;
        const distinct=!selection||fallback?.provider!==selection.provider||fallback?.model!==selection.model;
        if(!fallback?.provider||!fallback?.model||!distinct||!controller.selectModel||(state.billingFallbacks||0)>=3) {
          cycles.stop?.(agent,'paused',{note:'模型余额或鉴权失败，无可用的不同模型；等待切换模型或充值'});paused.push(sessionId);continue;
        }
        const selected=await controller.selectModel({sessionId,...fallback});
        if(selected?.error)throw selected.error;
        if(!unchanged()||agent.status==='running')continue;
        if(state.phase==='paused')cycles.resume(agent,{authorized:true});
        state.billingFallbacks=(state.billingFallbacks||0)+1;
        cycles.save?.();switched.push(sessionId);text=AUTO_FALLBACK_PROMPT;
      }
      if(!text&&Number(lastEnd.time)>0&&now-Number(lastEnd.time)>stallMs)text=AUTO_STALL_PROMPT;
      if(!unchanged()||agent.status==='running')continue;
      // A warm cycle already has one scheduler. Do not queue a second wake-up.
      if(cycles.view?.(agent)?.armed)continue;
      if(cycles.restoreActive&&cycles.restoreActive(agent)!==true)continue;
      if(!text)continue;
      if(!unchanged()||agent.status==='running'||agent.inbox?.nextTurn?.length||agent.inbox?.nextStep?.length)continue;
      const result=await controller.prompt({requestId:'boot-auto-resume-'+String(state.id||sessionId)+'-'+String(lastEnd.seq??lastEnd.time??now),sessionId,mode:'queue',content:[{type:'text',text}],clientTimeZone:'Asia/Shanghai'},new AbortController().signal);
      if(result?.accepted!==true)throw new Error('recovery prompt was not accepted');
      prompted.add(sessionId);resumed.push(sessionId);
      log?.log?.('[keeygeen-native] auto resume: accepted recovery prompt',sessionId);
    } catch(error) {log?.error?.('[keeygeen-native] auto resume failed',sessionId,error?.message);}
  }
  return {resumed,paused,switched};
}
