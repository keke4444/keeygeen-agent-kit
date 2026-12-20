import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {atomic, TERMINAL} from './runtime.mjs';
import {recoveryKind} from './recovery-policy.mjs';
const managed=Symbol.for('keeygeen.coordinationCycle');

const message = (text,source={kind:'user'}) => ({id:crypto.randomUUID(),role:'user',content:[{type:'text',text}],source});
const ref = goal => ({id:goal.id,revision:goal.revision});
const CONTINUE = '主任务尚未完成。先workforce_status核对真实活动成员、依赖、待验收结果；有结果先workforce_result和workforce_review，有独立工作则workforce_dispatch混合派给DSH子Agent与原生后端，数量、角色和Prompt由你即时决定。不凑固定人数；可串行任务说明依赖。失败先检查证据、修正假设或workforce_send续接，不因卡住就放弃未到期题。验收平台回执后再推进下一题；用户停止必须生效。';

export class CoordinationCycles {
  constructor({ctx,runtime,directory,isCoordinator,intervalMs=60000,stallMs=300000,finalizeGuard=null}) {
    this.ctx=ctx; this.runtime=runtime; this.isCoordinator=isCoordinator; this.stallMs=stallMs;this.finalizeGuard=finalizeGuard;
    this.file=path.join(directory,'coordination-cycles.json');
    this.state=fs.existsSync(this.file)?JSON.parse(fs.readFileSync(this.file,'utf8')):{version:1,sessions:{}};
    this.live=new Map();this.pending=new Set();this.lastEnd=new Map();this.automatic=new Map();this.closed=false;
    for(const [owner,state] of Object.entries(this.state.sessions))for(const [id,entry] of Object.entries(state.autoPending||{}))this.automatic.set(id,{owner,...entry});
    this.timer=setInterval(()=>{void this.tick().catch(error=>console.error('[keeygeen-native] cycle tick failed:',error.message));},intervalMs);this.timer.unref?.();
  }
  save(){atomic(this.file,this.state);}
  view(agent){const s=this.state.sessions[String(agent.id)];return s?{...s,reviewed:{...s.reviewed},armed:this.live.get(String(agent.id))===agent}:null;}
  start(agent,{objective,maxRounds=256}){
    if(!this.isCoordinator(agent)||agent.session.header.origin==='subagent')throw new Error('主循环只能由多 Agent 主会话启动');
    if(typeof objective!=='string'||!objective.trim()||objective.length>16000)throw new Error('需要清晰、可验收的主任务 objective（最多16000字）');
    if(!Number.isInteger(maxRounds)||maxRounds<1||maxRounds>2048)throw new Error('maxRounds 范围为1–2048');
    const old=this.state.sessions[String(agent.id)];
    if(old?.phase==='active'&&this.live.get(String(agent.id))===agent)return this.view(agent);
    if(old&&old.phase!=='complete')throw new Error('主循环已存在，请读取状态或 resume，不要重复创建/绕过暂停');
    const s={id:crypto.randomUUID(),objective,phase:'active',maxRounds,rounds:0,reviewed:{},startedAt:Date.now(),updatedAt:Date.now()};
    const goals=this.ctx.get?.('goals');
    if(goals){
      let g=goals.get(agent);
      if(g&&g.phase!=='active'&&g.phase!=='complete')throw new Error('现有目标未处于active，请先 get_goal/update_goal 处理');
      if(!g||g.phase==='complete')g=goals.create(agent,{objective,maxGoalRounds:maxRounds});
      else if(g.phase==='active'&&g.activation==='disarmed')g=goals.resume(agent,ref(g));
      s.goalId=g.id;s.goalRoundsAtStart=g.roundsStarted||0;
    }
    this.state.sessions[String(agent.id)]=s;this.live.set(String(agent.id),agent);agent[managed]=()=>this.closed?null:this.view(agent);this.observeTurnBoundary(agent);
    this.save();return this.view(agent);
  }
  /** Re-arm only an already-active durable cycle, preserving counters and stop fences. */
  restoreActive(agent){
    const s=this.state.sessions[String(agent.id)];
    if(!s||s.phase!=='active'||!this.isCoordinator(agent)||agent.session.header.origin==='subagent')return false;
    const end=agent.session.snapshotEvents().filter(e=>e.type==='turn/end').at(-1);
    if(end&&end.seq>(s.ignoreEndThrough??-1)&&recoveryKind(end.data?.reason)==='user-stop'){this.stop(agent,'paused',{note:'用户明确停止'});return false;}
    const goals=this.ctx.get?.('goals'),g=goals?.get(agent);
    if(g&&g.phase!=='active')return false;
    const used=s.rounds+Math.max(0,(g?.roundsStarted||0)-(s.goalRoundsAtStart||0));
    if(used>=s.maxRounds){this.stop(agent,'paused',{note:'主循环与目标驱动合计轮次预算已用完'});return false;}
    if(g?.activation==='disarmed')goals.resume(agent,ref(g));
    this.live.set(String(agent.id),agent);agent[managed]=()=>this.closed?null:this.view(agent);
    if(end)this.lastEnd.set(String(agent.id),{seq:end.seq,reason:end.data?.reason?.kind,userStop:false});
    return true;
  }
  resume(agent,{authorized=false}={}){
    const s=this.state.sessions[String(agent.id)];if(!s)throw new Error('没有可续接的主循环');
    if(s.phase==='complete')throw new Error('主循环已经验收完成');
    if(s.rounds>=s.maxRounds)throw new Error('自动轮次预算已用完，需明确重建目标');
    const authorityFrom=Math.max(s.pauseSeq||0,agent.session.firstLiveSeq??agent.session.seq);
    if(!authorized&&(s.phase==='paused'||this.live.get(String(agent.id))!==agent)&&!agent.session.snapshotEvents(authorityFrom).some(isHumanResume))throw new Error('循环已暂停或冷恢复，必须由用户明确继续后才能resume');
    const goals=this.ctx.get?.('goals');const g=goals?.get(agent);
    if(g?.phase==='complete')throw new Error('总体目标已经完成，不能恢复旧循环');
    if(s.rounds+Math.max(0,(g?.roundsStarted||0)-(s.goalRoundsAtStart||0))>=s.maxRounds)throw new Error('合计轮次预算已用完，需用户明确创建新任务');
    if(g&&g.activation==='disarmed')goals.resume(agent,ref(g));
    s.phase='active';s.updatedAt=Date.now();delete s.error;delete s.retryAfter;s.resumeStreak=0;s.note='';this.live.set(String(agent.id),agent);agent[managed]=()=>this.closed?null:this.view(agent);this.observeTurnBoundary(agent);
    this.save();return this.view(agent);
  }
  stop(agent,phase,{evidence=[],note=''}={}){
    const s=this.state.sessions[String(agent.id)];if(!s)throw new Error('没有主循环');
    if(phase==='complete'&&(!Array.isArray(evidence)||!evidence.length||evidence.some(x=>typeof x!=='string'||!x.trim())))throw new Error('完成主任务必须提供验收证据');
    if(phase==='complete'&&this.finalizeGuard){
      const report=this.finalizeGuard(agent);
      if(report===false||(report&&report.ok!==true)){
        const detail=(report&&typeof report==='object')
          ?JSON.stringify({open:report.open,unreviewed:report.unreviewed,invalidOutput:report.invalidOutput,openTasks:report.openTasks?.slice(0,8)})
          :'finalize guard 返回 '+String(report);
        const error=new Error('存在未终态或待验收任务，禁止收口：'+detail);
        error.code='FINALIZE_BLOCKED';error.report=report;throw error;
      }
    }
    s.phase=phase;s.generation=(s.generation||0)+1;s.updatedAt=Date.now();s.evidence=evidence;s.note=note;if(phase==='paused')s.pauseSeq=agent.session.seq;this.live.delete(String(agent.id));this.removeAutomatic(agent);
    const goals=this.ctx.get?.('goals');const g=goals?.get(agent);
    if(g&&g.phase!=='complete'){
      if(phase==='complete')goals.complete(agent,ref(g));
      else if(g.phase==='active')goals.pause(agent,ref(g));
    }
    this.save();return this.view(agent);
  }
  observeTurnBoundary(agent){
    const e=agent.session.snapshotEvents().filter(x=>x.type==='turn/end').at(-1);
    this.lastEnd.set(String(agent.id),e?{seq:e.seq,reason:e.data?.reason?.kind}:null);
    const s=this.state.sessions[String(agent.id)];if(s)s.ignoreEndThrough=e?.seq??-1;
  }
  onTurnEnd(agent,event){
    const kind=event.data?.reason?.kind;
    const userStop=kind==='aborted'&&event.data?.reason?.reason?.kind==='user';
    this.lastEnd.set(String(agent.id),{seq:event.seq,reason:kind,userStop});
    const s=this.state.sessions[String(agent.id)];
    if(!s||s.phase!=='active')return;
    if(kind==='completed'){delete s.retryAfter;s.resumeStreak=0;s.billingFallbacks=0;s.updatedAt=Date.now();this.save();return;}
    if(userStop){this.stop(agent,'paused',{note:'用户明确停止'});return;}
    if(!['interrupted','aborted','error','max-tokens'].includes(kind))return;
    const failure=recoveryKind(event.data?.reason);
    if(failure==='billing'||failure==='blocked'){this.stop(agent,'paused',{note:failure==='billing'?'模型接口余额或鉴权失败，等待可用模型恢复':'请求参数或上下文需要修复，已暂停自动重试'});return;}
    // Crash recovery closes an open turn with `interrupted`; provider errors and
    // token truncation also end a turn without the user asking. A continuous task
    // must not be stranded by those: keep the cycle armed, re-attach the live
    // agent, and let the next tick re-inject its continuation. A failure streak
    // bounds this so a permanently broken turn still pauses.
    const streak=(s.resumeStreak??0)+1;
    // Cool down after a failure burst, but retain the authorized active task.
    s.retryAfter=streak>5?Date.now()+300000:0;
    s.resumeStreak=streak;
    s.note=streak>5?`连续 ${streak} 次暂时故障，5分钟后自动重试`:`上一轮以 ${kind} 结束（非用户停止），主循环继续补位`;
    s.updatedAt=Date.now();
    this.live.set(String(agent.id),agent);
    this.save();
  }
  async children(agent){
    const svc=this.ctx.get?.('subagents');if(!svc)return [];
    const rows=await svc.listChildren(agent.id);
    return rows.map(row=>({...row,activity:this.ctx.agents.get(row.id)?.status||'inactive',resident:!!this.ctx.agents.get(row.id),review:this.state.sessions[String(agent.id)]?.reviewed?.[row.id]||null}));
  }
  async status(agent){
    return {cycle:this.view(agent),children:await this.children(agent),nativeRuns:this.runtime.list(String(agent.id)).slice(0,32),nativeInstances:this.runtime.instances?.(String(agent.id))||[],meaning:'inactive只表示当前未执行；先验收结果，再send_message复用，或显式release释放。历史成员数不等于活跃并发数。'};
  }
  async reviewChild(agent,{childId,disposition='accept',evidence,note=''}){
    const svc=this.ctx.get?.('subagents');if(!svc)throw new Error('未加载DSH子Agent服务');
    const rows=await svc.listChildren(agent.id);const row=rows.find(x=>String(x.id)===childId);
    if(!row)throw new Error('只能验收自己的直接DSH子Agent');
    const child=this.ctx.agents.get(childId);
    if(child?.status==='running')throw new Error('子Agent仍在执行，请先等待真实结果');
    if(!['accept','rework'].includes(disposition))throw new Error('disposition需要accept/rework');
    if(!Array.isArray(evidence)||!evidence.length||evidence.some(x=>typeof x!=='string'||!x.trim()))throw new Error('需要非空验收证据路径/结果引用');
    let history=child?.session?.snapshotEvents?.()||[];
    if(!history.length&&this.ctx.sessionController?.inspect)history=(await this.ctx.sessionController.inspect(childId)).events||[];
    const ending=history.filter(e=>e.type==='turn/end').at(-1);
    if(disposition==='accept'&&ending?.data?.reason?.kind!=='completed')throw new Error('子Agent没有已完成轮次；失败/中断或未知结果只能rework，不能接受');
    const s=this.state.sessions[String(agent.id)];if(!s)throw new Error('请先启动主循环');
    const review={disposition,evidence,note,at:Date.now(),observedTurnEnd:ending?.data?.reason?.kind||'unknown',semanticCorrectnessVerified:false};s.reviewed[childId]=review;s.updatedAt=Date.now();this.save();
    return {childId,review,nextAction:disposition==='rework'?'用send_message明确指出证据缺口并续接原子Agent':'有新任务优先send_message复用；不再需要时release_child释放资源'};
  }
  async releaseChild(agent,childId){
    const s=this.state.sessions[String(agent.id)];if(!s?.reviewed[childId])throw new Error('先用review_child验收并记录证据，再释放');
    const svc=this.ctx.get?.('subagents');const rows=await svc?.listChildren(agent.id);
    if(!rows?.some(x=>String(x.id)===childId))throw new Error('不是自己的直接子Agent');
    if(this.ctx.agents.get(childId)?.status==='running')throw new Error('不能回收仍在执行的子Agent；如需停止请interrupt并等待退出');
    if(!svc.drainChildren)throw new Error('当前DSH版本不支持显式释放子Agent；请复用send_message');
    await svc.drainChildren(agent,[childId]);
    return {childId,released:true,historyRetained:true,reusable:rowMode(rows,childId)==='continuable'};
  }
  observeHuman(agent,input){
    if(input?.source?.kind!=='user'||!input.source.rpcId||input.source.rpcId.startsWith('boot-recovery-'))return;
    const text=(input.content||[]).filter(x=>x.type==='text').map(x=>x.text||'').join('\n');
    const s=this.state.sessions[String(agent.id)];
    if(/^(暂停|停止|取消|pause|stop|cancel)(任务|运行|循环|吧|\s|$)/i.test(text.trim())){if(s?.phase==='active')this.stop(agent,'paused',{note:'用户明确暂停'});return;}
    if(!this.isCoordinator(agent)||agent.session.header.origin==='subagent')return;
    const resume=/^(继续|恢复|resume|continue)/i.test(text.trim());
    if(s&&s.phase!=='complete'&&resume){this.resume(agent,{authorized:true});return;}
    if(!s&&!/不要|不需要|别.*(持续|自动)|do not|don't/i.test(text)&&/持续|一直.*(跑|解|做)|直到.*(完成|结束|打完)|全自动|长任务|keep working|until.*done/i.test(text)){
      const objective=text.replace(/(?:sk-[A-Za-z0-9_-]{16,}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})/gi,'[凭证或标识已省略]').replace(/((?:password|密码|token|api[_ -]?key)\s*[:：=]?\s*)\S+/gi,'$1[已省略]').slice(0,16000);
      this.start(agent,{objective,maxRounds:256});
    }
  }
  /** Drop stale auto-injected bookkeeping so one lost wake-up cannot block the cycle forever. */
  pruneStale(agent,s,staleMs=300000){
    if(!s.autoPending)return;
    const now=Date.now();
    const inboxIds=new Set([...(agent.inbox?.nextTurn||[]),...(agent.inbox?.nextStep||[])].map(m=>String(m.id)));
    for(const [id,entry] of Object.entries(s.autoPending)){
      if(!inboxIds.has(id)){delete s.autoPending[id];this.automatic.delete(id);continue;}
      if(agent.status==='idle'&&entry.at&&now-entry.at>staleMs){
        try{agent.inbox?.remove?.(id);}catch{}
        delete s.autoPending[id];this.automatic.delete(id);
        s.stalledDropped=(s.stalledDropped||0)+1;
      }
    }
  }
  async tick(){
    if(this.closed)return;
    for(const [id,entry] of this.live){
      const agent=this.ctx.agents.get(entry.id);
      if(!agent){this.live.delete(id);continue;}
      if(agent!==entry)this.live.set(id,agent);
      const s=this.state.sessions[id];if(!s||s.phase!=='active'||this.pending.has(id)||agent.status!=='idle'||Date.now()<(s.retryAfter||0))continue;
      this.pruneStale(agent,s,this.stallMs);
      const goals=this.ctx.get?.('goals');const g=goals?.get(agent);
      if(g&&g.phase!=='active'){s.phase=g.phase==='complete'?'complete':'paused';this.live.delete(id);this.save();continue;}
      if(g&&g.activation==='disarmed'&&['error','interrupted','aborted','max-tokens'].includes(this.lastEnd.get(id)?.reason)&&!this.lastEnd.get(id)?.userStop){goals.resume(agent,ref(g));}
      else if(g&&g.activation==='disarmed'){s.phase='paused';s.pauseSeq=agent.session.seq;s.note='目标已暂停或用户停止，循环不会自动重启';this.live.delete(id);this.save();continue;}
      const used=s.rounds+Math.max(0,(g?.roundsStarted||0)-(s.goalRoundsAtStart||0));
      if(used>=s.maxRounds){this.stop(agent,'paused',{note:'主循环与目标驱动合计轮次预算已用完'});continue;}
      // The normal goal driver waits for all progressing children. This bounded
      // scheduler does not join them, so a root with an explicit active cycle can
      // do useful work while its children continue. Never undo user cancellation;
      // non-user failures are covered by onTurnEnd's bounded re-arm instead.
      const last=this.lastEnd.get(id);
      if(last&&last.seq>(s.ignoreEndThrough??-1)&&last.userStop===true){
        s.phase='paused';s.pauseSeq=agent.session.seq;s.note='用户明确停止，等待resume';this.live.delete(id);this.save();continue;
      }
      if(agent.inbox?.nextTurn?.length||agent.inbox?.nextStep?.length)continue;
      this.pending.add(id);
      try{const next=message(CONTINUE);const entry={cycleId:s.id,generation:s.generation||0,at:Date.now()};this.automatic.set(next.id,{owner:id,...entry});(s.autoPending??={})[next.id]=entry;s.rounds++;s.updatedAt=Date.now();this.save();agent.followup(next);}
      catch(error){s.error=error.message;s.retryAfter=Date.now()+60000;s.note='自动继续投递失败，1分钟后重试';for(const [mid,entry] of this.automatic){if(entry.owner===id&&!agent.inbox?.nextTurn?.some(m=>m.id===mid)&&!agent.inbox?.nextStep?.some(m=>m.id===mid)){this.automatic.delete(mid);delete s.autoPending?.[mid];}}this.save();}
      finally{this.pending.delete(id);}
    }
  }
  notify(event){
    if(!TERMINAL.has(event.kind)&&event.kind!=='stage_report')return;
    const run=this.runtime.state.runs[event.runId];if(!run)return;
    const agent=this.live.get(run.owner);const s=this.state.sessions[run.owner];
    if(!agent||s?.phase!=='active'||this.ctx.agents.get(agent.id)!==agent)return;
    s.notified??={};if((s.notified[event.runId]||0)>=event.seq)return;
    if(event.kind==='stage_report'){s.stageSeen??={};if(s.stageSeen[event.runId])return;s.stageSeen[event.runId]=true;}
    const goals=this.ctx.get?.('goals');const g=goals?.get(agent);
    if(g&&(g.phase!=='active'||g.activation!=='armed'))return;
    if(agent.status==='idle'){
      const last=this.lastEnd.get(String(agent.id));
      if(last&&last.seq>(s.ignoreEndThrough??-1)&&['aborted','error','max-tokens'].includes(last.reason))return;
    }
    const notification=message(`原生任务状态更新：runId=${event.runId} backend=${run.backend} status=${event.kind}。请用native_agents_result/events验收证据，完成小任务后复用native_agents_send或释放空闲实例，再推进主任务；终态不自动等于任务成功。`,
      {kind:'runtime-context',form:'notice',summary:`原生任务 ${event.kind}：${run.backend} ${String(event.runId).slice(0,8)}`});
    const entry={cycleId:s.id,generation:s.generation||0,at:Date.now()};this.automatic.set(notification.id,{owner:run.owner,...entry});(s.autoPending??={})[notification.id]=entry;
    s.notified[event.runId]=event.seq;s.updatedAt=Date.now();this.save();
    agent.steer(notification);
  }
  removeAutomatic(agent){
    for(const [id,entry] of this.automatic){if(entry.owner===String(agent.id))agent.inbox?.remove?.(id);}
  }
  validMessages(agent,messages){
    return messages.filter(m=>{
      const entry=this.automatic.get(m.id);
      const s=this.state.sessions[String(agent.id)];const g=this.ctx.get?.('goals')?.get(agent);
      if(!entry){
        if(m.source?.kind==='goal'&&m.source.goalId===s?.goalId)return s.phase==='active'&&s.rounds+Math.max(0,(g?.roundsStarted||0)-(s.goalRoundsAtStart||0))<s.maxRounds;
        return true;
      }
      return entry.owner===String(agent.id)&&entry.cycleId===s?.id&&entry.generation===(s.generation||0)&&s.phase==='active'&&this.live.get(String(agent.id))===agent&&(!g||g.phase==='active'&&g.activation==='armed');
    });
  }
  claimed(agent,input){this.observeHuman(agent,input);}
  committed(event){if(event.type==='user/message'){const id=event.data?.id,entry=this.automatic.get(id);this.automatic.delete(id);if(entry){const s=this.state.sessions[entry.owner];if(s?.autoPending){delete s.autoPending[id];this.save();}}}}
  detach(agent){this.removeAutomatic(agent);if(this.live.get(String(agent.id))===agent)this.live.delete(String(agent.id));}
  close(){this.closed=true;clearInterval(this.timer);for(const agent of this.live.values())this.removeAutomatic(agent);this.live.clear();}
}
function rowMode(rows,id){return rows.find(r=>String(r.id)===id)?.mode;}
function isHumanResume(event){
  if(event.type!=='user/message')return false;
  const d=event.data?.message||event.data||{};
  return d.source?.kind==='user'&&!!d.source.rpcId&&(d.content||[]).some(p=>p.type==='text'&&/继续|恢复|resume|continue/i.test(p.text||''));
}
