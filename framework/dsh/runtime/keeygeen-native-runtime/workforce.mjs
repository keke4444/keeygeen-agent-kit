import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {atomic,TERMINAL,BACKENDS} from './runtime.mjs';
import {classifyModelOutput,retryContext} from './output-guard.mjs';
import {verifyTaskResult} from './verification.mjs';
import {gateFor,normalizeDeadline} from './gates.mjs';
import {EXECUTOR_ORDER,executorProfiles,executorPublicContract,normalizeTimeout,classifyFailure,contextPressure,progressState,compactContinuation} from './executor-contract.mjs';

const ACTIVE=new Set(['starting','running']);
const DONE=new Set(['awaiting_review','accepted','verified_success','verified_negative','failed','failed_runtime','failed_dependency','invalid_output','interrupted','cancelled','expired','needs_rework','paused']);
const SETTLED=new Set(['accepted','verified_success','verified_negative','cancelled','expired']);
const RECOVERABLE=new Set(['failed','failed_runtime','interrupted','invalid_output','paused']);
const VERIFIABLE=new Set(['awaiting_review','accepted','verified_success','verified_negative','invalid_output']);
const DEPENDENCY_OK=new Set(['accepted','verified_success','verified_negative']);
const PROGRESS_EVENT_TYPES=new Set(['assistant/message','tool/call','tool/result','job/registered','job/settled','step/start','step/end','turn/start','request/header','request/context','llm/retry-started']);
const clean=value=>JSON.parse(JSON.stringify(value));
const checked=(v,name,max=16000)=>{if(typeof v!=='string'||!v.trim()||v.length>max)throw new Error(name+'需要非空文本（最多'+max+'字）');return v;};
const redact=s=>String(s||'').replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi,'$1[REDACTED]').replace(/sk-[A-Za-z0-9_-]{16,}/g,'[REDACTED]');
const RESULT_CONTRACT='\n\n【结果契约】最终答复必须是自然语言结论，不能是原始DSML、未执行的工具调用JSON或空文本。产生文件时写 artifact:<绝对路径> sha256:<64位十六进制>；平台已接受时写 platform:{"correct":true,...}；可复现的负面结论写 negative:<排除项>。不要重复已成功的命令。';
const TASK_PROTOCOL='\n\n【执行契约】1) 新比赛先发现平台URL/API、题目元数据和真实flag格式/示例/提交限制；不要把上一场比赛的前缀当成本场格式，平台没有信息时再搜索并记录来源。2) 任何提交前检查候选是否括号完整、非截断/占位符、是否符合已发现格式、同一cid是否已提交过相同字符串、剩余尝试次数；如果当前会话提供统一任务板/提交门禁工具，必须先check再提交，提交后记录平台原始回执。不要通过换大小写或多猜包装来消耗attempt。3) 固定时长不是失败条件；判断是否仍在推进要看最后步骤/工具/证据。停滞时保留证据，由主控决定续派、换假设或取消。4) 每道难题维护 DECISION_LOG.md（先读什么、假设、支持/反证、停止条件、下一步），连续失败后换专用工具链而不是写 solveN 变体。5) 上下文到约75%压缩并写checkpoint，到约90%转fresh会话/紧凑续接，不要等provider报context-length 400。6) 不伪造产物、回执或“已完成”。';
const withContract=prompt=>{
  let text=String(prompt);
  if(!text.includes('【执行契约】'))text+=TASK_PROTOCOL;
  if(!text.includes('【结果契约】'))text+=RESULT_CONTRACT;
  return text;
};

/** One durable board; DSH Session ids and native run ids remain distinct references. */
export class Workforce {
  constructor({ctx,runtime,cycles,directory,maxConcurrent=3,maxInstances=3,intervalMs=5000,authorize=()=>{},resources=null,competitionEndsAt=null,maxAutoRecoveries=2,autoReview=true,autoRecover=true,allowUnverifiedAccept=true,backendHealthy=null,executorProfiles:executorOverrides={},stallAfterMs=15*60*1000,stallNoticeRepeatMs=10*60*1000,contextWarnRatio=0.75,contextUrgentRatio=0.9,now=Date.now}){
    this.ctx=ctx;this.runtime=runtime;this.cycles=cycles;this.authorize=authorize;this.resources=resources;this.now=now;
    this.directory=path.join(directory,'workforce');fs.mkdirSync(this.directory,{recursive:true,mode:0o700});
    this.file=path.join(this.directory,'board.json');
    this.state=fs.existsSync(this.file)?JSON.parse(fs.readFileSync(this.file,'utf8')):{version:1,groups:{},tasks:{}};
    if(this.state.version!==1||!this.state.groups||!this.state.tasks)throw new Error('workforce账本格式错误');
    this.maxConcurrent=maxConcurrent;this.maxInstances=maxInstances;this.live=new Map();this.activations=new Map();this.startOps=new Map();this.startSignals=new Map();this.closed=false;this.pumping=false;
    this.maxAutoRecoveries=maxAutoRecoveries;this.autoReview=autoReview;this.autoRecover=autoRecover;this.allowUnverifiedAccept=allowUnverifiedAccept;this.backendHealthy=backendHealthy;
    this.executorOverrides=executorOverrides||{};this.executorProfiles=executorProfiles(this.executorOverrides);
    this.stallAfterMs=Math.max(60000,Number(stallAfterMs)||15*60*1000);this.stallNoticeRepeatMs=Math.max(60000,Number(stallNoticeRepeatMs)||10*60*1000);
    this.contextWarnRatio=Math.max(0.5,Math.min(0.95,Number(contextWarnRatio)||0.75));this.contextUrgentRatio=Math.max(this.contextWarnRatio,Math.min(0.99,Number(contextUrgentRatio)||0.9));
    this.competitionEndsAt=normalizeDeadline(competitionEndsAt);
    this.lifetime=new AbortController();
    // An ambiguous in-flight start is never replayed automatically after restart.
    for(const task of Object.values(this.state.tasks))if(task.status==='starting'||task.status==='running'&&task.executor==='dsh'){
      task.status='interrupted';task.error='进程重启；先读取原子会话，再显式续接，禁止重复创建';
    }
    // Tasks created before the verifier/recovery state machine have no
    // statusHistory/recovery object. Preserve their history, but never
    // auto-verify or auto-resume them on first load; an explicit send/review
    // clears the legacy fence.
    for(const task of Object.values(this.state.tasks)){
      if(task.statusHistory||task.recovery)continue;
      task.legacy=true;
      task.recovery={attempts:0,switches:0,history:[],exhausted:true,exhaustedReason:'legacy_task'};
    }
    for(const task of Object.values(this.state.tasks)){
      task.progress??={events:0,lastEventAt:task.startedAt||null,lastKind:null,lastSeq:null,stalled:false,stallNoticeAt:null,errorKind:null};
      task.contextUsage??={usedTokens:null,contextWindow:null,ratio:null,level:'unknown',notifiedLevel:null,updatedAt:null};
    }
    this.save();
    this.timer=setInterval(()=>{void this.refresh().catch(error=>console.error('[workforce] refresh failed',error.message));},intervalMs);this.timer.unref?.();
  }
  save(){atomic(this.file,this.state);}
  own(owner,id){const t=this.state.tasks[id];if(!t||t.owner!==String(owner))throw new Error('任务不存在或不属于当前会话');return t;}
  view(t){const {prompt,resumeMessage,originalPrompt,...visible}=t;return clean(visible);}
  ownerActive(owner){const s=this.cycles?.state?.sessions?.[owner];return !s||s.phase==='active';}
  attach(agent){this.live.set(String(agent.id),agent);}
  transition(t,status,extra={}){
    if(t.status!==status)(t.statusHistory??=[]).push({from:t.status,to:status,at:this.now(),...clean(extra)});
    t.status=status;t.updatedAt=this.now();
    if(t.statusHistory&&t.statusHistory.length>80)t.statusHistory=t.statusHistory.slice(-80);
    return status;
  }
  markUserStopped(t,reason='user_aborted'){
    if(!t||SETTLED.has(t.status))return false;
    t.operatorStopped=true;t.manualStopAt=this.now();t.manualStopReason=reason;
    t.recovery={...(t.recovery||{}),exhausted:true,exhaustedReason:reason,running:false,nextAt:0};
    t.error=null;t.lastDshError=null;
    this.transition(t,'cancelled',{reason});
    t.endedAt=this.now();this.save();
    try{const cleanup=this.releaseTaskResources?.(t,reason);if(cleanup?.catch)cleanup.catch(()=>{});}catch{}
    return true;
  }
  capacity(){
    const occupied=new Set();
    for(const r of Object.values(this.runtime.state.runs||{}))if(r.status==='running')occupied.add('native:'+r.id);
    for(const a of this.ctx.agents.list?.()||[])if(a.session?.header?.origin==='subagent'&&a.status==='running')occupied.add('dsh:'+a.id);
    for(const t of Object.values(this.state.tasks))if(ACTIVE.has(t.status))occupied.add(t.reference?.kind==='native'?'native:'+t.reference.runId:t.reference?.sessionId?'dsh:'+t.reference.sessionId:'starting:'+t.id);
    return {limit:this.maxConcurrent,busy:occupied.size,available:Math.max(0,this.maxConcurrent-occupied.size),nativeLimit:this.runtime.maxConcurrent,
      instances:this.resources?.capacity?.()||null};
  }
  policy(){
    return {competitionEndsAt:this.competitionEndsAt,autoReview:this.autoReview,autoRecover:this.autoRecover,maxAutoRecoveries:this.maxAutoRecoveries,
      allowUnverifiedAccept:this.allowUnverifiedAccept,stallAfterMs:this.stallAfterMs,stallNoticeRepeatMs:this.stallNoticeRepeatMs,
      contextWarnRatio:this.contextWarnRatio,contextUrgentRatio:this.contextUrgentRatio,
      gate:gateFor({now:this.now(),deadline:this.competitionEndsAt,kind:'solve',longChain:true})};
  }
  setPolicy({competitionEndsAt}={}){
    if(competitionEndsAt!==undefined)this.competitionEndsAt=normalizeDeadline(competitionEndsAt);
    this.save();return this.policy();
  }
  async status(agent){
    this.attach(agent);await this.reconcile();
    const children=await this.ctx.get?.('subagents')?.listChildren?.(agent.id)||[];
    const tasks=Object.values(this.state.tasks).filter(t=>t.owner===String(agent.id));
    return {capacity:this.capacity(),policy:this.policy(),instances:this.resources?.status?.(String(agent.id))||null,
      groups:Object.values(this.state.groups).filter(g=>g.owner===String(agent.id)).slice(-8).map(g=>({id:g.id,objective:g.objective,tasks:g.tasks})),executors:[
      {...executorPublicContract('dsh',this.executorOverrides),contexts:['fresh','fork'],available:!!this.ctx.get?.('subagents')?.startActivation,purpose:'独立调查、资料/MCP/RAG、复核；fresh为干净上下文，fork仅在确需历史时使用'},
      ...BACKENDS.map(executor=>({...executorPublicContract(executor,this.executorOverrides),purpose:executor==='keeygeen'?'CTF与渗透通用工具链':'渗透、Web、Pwn专项；能力可以重叠',healthy:this.isHealthy(executor)}))
    ],tasks:tasks.slice(-80).map(t=>this.view(t)),
      verification:{verifiedSuccess:tasks.filter(t=>t.status==='verified_success').length,verifiedNegative:tasks.filter(t=>t.status==='verified_negative').length,
        acceptedUnverified:tasks.filter(t=>t.status==='accepted'&&t.review?.semanticCorrectnessVerified!==true).length,
        awaitingReview:tasks.filter(t=>t.status==='awaiting_review').length,invalidOutput:tasks.filter(t=>t.status==='invalid_output').length},
      children:children.map(c=>({id:c.id,label:c.label,mode:c.mode,activity:this.ctx.agents.get(c.id)?.status||'stored'})),
      nativeRuns:this.runtime.list(String(agent.id)).slice(0,24),
      stalled:tasks.filter(t=>ACTIVE.has(t.status)&&t.progress?.stalled).map(t=>({taskId:t.id,key:t.key,idleMs:t.progress?.idleMs||0,lastKind:t.progress?.lastKind||null})),
      meaning:'completed/awaiting_review不等于验收成功；verified_success才表示独立验证器通过。数量、角色与任务Prompt由DSH动态决定。'};
  }
  context(agent){
    if(!agent)return '';
    this.attach(agent);
    const tasks=Object.values(this.state.tasks).filter(t=>t.owner===String(agent.id));
    const recent=tasks.filter(t=>!SETTLED.has(t.status)).slice(-12).map(t=>({id:t.id,key:t.key,executor:t.executor,status:t.status,dependsOn:t.dependsOn,error:t.error?.slice(0,100),recovery:t.recovery?.attempts||0,
      timeoutMs:t.timeoutMs,progress:{events:t.progress?.events||0,idleMs:t.progress?.idleMs||0,stalled:t.progress?.stalled===true,lastKind:t.progress?.lastKind||null},
      contextUsage:{percent:t.contextUsage?.percent??null,level:t.contextUsage?.level||'unknown'}}));
    const counts={verifiedSuccess:tasks.filter(t=>t.status==='verified_success').length,verifiedNegative:tasks.filter(t=>t.status==='verified_negative').length,
      acceptedUnverified:tasks.filter(t=>t.status==='accepted'&&t.review?.semanticCorrectnessVerified!==true).length,
      awaitingReview:tasks.filter(t=>t.status==='awaiting_review').length,invalidOutput:tasks.filter(t=>t.status==='invalid_output').length};
    return '【统一执行资源实时状态】'+JSON.stringify({capacity:this.capacity(),policy:this.policy(),instances:this.resources?.status?.(String(agent.id))?.capacity||null,
      objectives:Object.values(this.state.groups).filter(g=>g.owner===String(agent.id)&&g.tasks.some(id=>!SETTLED.has(this.state.tasks[id]?.status))).slice(-3).map(g=>({groupId:g.id,objective:g.objective.slice(0,500)})),
      tasks:recent,verification:counts,unreviewed:counts.awaitingReview})+'\n用workforce_status查看DSH子Agent和原生后端；可独立并行的任务优先workforce_dispatch混合派工。终态会自动result→review；verified_success才是业务成功，accepted只代表人工看过证据。收口前必须workforce_finalize。';
  }
  async dispatch(agent,{assignments,objective='',requestId}={},signal=new AbortController().signal){
    this.authorize(agent);signal.throwIfAborted();this.attach(agent);
    if(!Array.isArray(assignments)||!assignments.length||assignments.length>16)throw new Error('assignments需要1–16项');
    const fingerprint=crypto.createHash('sha256').update(JSON.stringify({assignments,objective})).digest('hex');
    if(requestId){checked(requestId,'requestId',200);const old=Object.values(this.state.groups).find(g=>g.owner===String(agent.id)&&g.requestId===requestId);if(old){if(old.fingerprint!==fingerprint)throw new Error('requestId已用于不同计划，不可覆盖');return {groupId:old.id,tasks:old.tasks.map(id=>this.view(this.own(agent.id,id))),reused:true};}}
    const keys=new Set(),timeoutByKey=new Map();
    for(const a of assignments){
      checked(a.key,'key',80);checked(a.prompt,'prompt');if(keys.has(a.key))throw new Error('重复key');keys.add(a.key);
      if(!['dsh',...BACKENDS].includes(a.executor))throw new Error('未知executor');
      if(a.context&&!['fresh','fork'].includes(a.context))throw new Error('context必须fresh或fork');
      if(!Array.isArray(a.acceptance)||!a.acceptance.length||a.acceptance.some(s=>typeof s!=='string'||!s.trim()))throw new Error('每项必须有acceptance验收条件');
      if(a.cwd&&(!path.isAbsolute(a.cwd)||!fs.statSync(a.cwd).isDirectory()))throw new Error('cwd必须是现有绝对目录');
      if(a.deadlineMs!==undefined&&(!Number.isFinite(a.deadlineMs)||a.deadlineMs<=this.now()))throw new Error('deadlineMs已过期或无效');
      if(a.executor==='dsh'&&!this.ctx.get?.('subagents')?.startActivation)throw new Error('DSH子Agent服务不可用');
      if(a.executor==='dsh'&&(a.provider||a.model||a.effort))throw new Error('DSH孩子继承主控模型与现有选择策略；model/effort仅用于原生后端');
      if(a.requiresInstance&&!a.challengeId)throw new Error('requiresInstance任务必须提供challengeId');
      if(a.requiresInstance&&!this.resources)throw new Error('实例台账未启用，不能调度requiresInstance任务');
      if(a.flagPatterns!==undefined&&(!Array.isArray(a.flagPatterns)||a.flagPatterns.length>32||a.flagPatterns.some(item=>typeof item!=='string'||!item.trim()||item.length>1024)))throw new Error('flagPatterns必须是最多32条非空字符串');
      if(a.flagExamples!==undefined&&(!Array.isArray(a.flagExamples)||a.flagExamples.length>32||a.flagExamples.some(item=>typeof item!=='string'||!item.trim()||item.length>4096)))throw new Error('flagExamples必须是最多32条非空字符串');
      if(a.stallAfterMs!==undefined&&(!Number.isSafeInteger(a.stallAfterMs)||a.stallAfterMs<60000))throw new Error('stallAfterMs至少60000毫秒');
      timeoutByKey.set(a.key,normalizeTimeout(a.executor,a.timeoutMs,this.executorOverrides));
      const kind=a.kind||'solve';
      if(!['solve','verify','offline'].includes(kind))throw new Error('kind必须solve/verify/offline');
      const gate=gateFor({now:this.now(),deadline:this.competitionEndsAt,kind,longChain:a.longChain!==false});
      if(!gate.allowed)throw Object.assign(new Error(gate.reason),{code:gate.code,gate});
    }
    const sorted=[],pending=[...assignments];
    while(pending.length){const i=pending.findIndex(a=>(a.dependsOn||[]).every(k=>sorted.some(b=>b.key===k)));if(i<0)throw new Error('依赖缺失或成环');sorted.push(pending.splice(i,1)[0]);}
    const groupId=crypto.randomUUID(),ids=Object.fromEntries(sorted.map(a=>[a.key,crypto.randomUUID()]));
    const tasks=sorted.map(a=>{const timeout=timeoutByKey.get(a.key);return ({id:ids[a.key],owner:String(agent.id),groupId,key:a.key,executor:a.executor,context:a.context||'fresh',prompt:withContract(a.prompt),originalPrompt:withContract(a.prompt),cwd:a.cwd,acceptance:[...a.acceptance],dependsOn:(a.dependsOn||[]).map(k=>ids[k]),attachments:a.attachments||[],model:a.model,effort:a.effort,deadlineMs:a.deadlineMs,timeoutMs:timeout.timeoutMs,timeoutRequestedMs:timeout.requestedMs,timeoutAdjusted:timeout.adjusted,executorLimits:executorPublicContract(a.executor,this.executorOverrides),flagPatterns:a.flagPatterns||[],flagExamples:a.flagExamples||[],stallAfterMs:a.stallAfterMs||this.stallAfterMs,
      kind:a.kind||'solve',longChain:a.longChain!==false,challengeId:a.challengeId||null,requiresInstance:a.requiresInstance===true,
      status:'queued',createdAt:this.now(),attempt:1,history:[],statusHistory:[],recovery:{attempts:0,switches:0,history:[]},verification:null,autoReview:null,
      progress:{events:0,lastEventAt:null,lastKind:null,lastSeq:null,stalled:false,stallNoticeAt:null,errorKind:null},contextUsage:{usedTokens:null,contextWindow:this.executorProfiles[a.executor]?.contextWindow||null,ratio:null,level:'unknown',notifiedLevel:null,updatedAt:null}});});
    for(const task of tasks)this.state.tasks[task.id]=task;
    this.state.groups[groupId]={id:groupId,owner:String(agent.id),objective:objective.slice(0,16000),requestId,fingerprint,createdAt:this.now(),tasks:tasks.map(t=>t.id)};
    this.save();await this.pump();
    return {groupId,tasks:tasks.map(t=>this.view(t)),accepted:true,meaning:'只表示已排队/启动；结果与验收分别使用workforce_result、workforce_review。终态会自动执行 result→review。'};
  }
  async pump(){
    if(this.closed||this.pumping)return;this.pumping=true;
    try{
      for(const row of this.resources?.reap?.()||[])this.notifyInstanceStop(row);
      const starts=[];
      for(const t of Object.values(this.state.tasks)){
        if(t.status!=='queued'||!this.ownerActive(t.owner))continue;
        if(t.deadlineMs&&this.now()>=t.deadlineMs){this.transition(t,'expired',{reason:'deadline'});t.error='任务截止时间已到，未启动';this.save();this.notify(t);continue;}
        if(t.requiresInstance&&!this.resources?.hasLease?.(t.owner,t.challengeId)){t.blockedReason='INSTANCE_REQUIRED';continue;}
        if(!t.dependsOn.every(id=>DEPENDENCY_OK.has(this.state.tasks[id]?.status)))continue;
        const agent=this.ctx.agents.get(t.owner);if(!agent)continue;
        if(!this.isHealthy(t.executor)&&t.executor!=='dsh'){this.transition(t,'failed_dependency',{reason:'backend_unhealthy'});t.error='执行器自检未通过，未启动';this.save();this.notify(t);continue;}
        if(this.capacity().available<1)break;
        delete t.blockedReason;
        this.transition(t,'starting',{reason:'launch'});t.startedAt=this.now();
        t.progress??={events:0,lastEventAt:null,lastKind:null,lastSeq:null,stalled:false,stallNoticeAt:null,errorKind:null};
        t.progress.lastEventAt=t.startedAt;t.progress.lastKind='launch';t.progress.stalled=false;
        this.save();
        const operation=this.launch(agent,t);this.startOps.set(t.id,operation);starts.push(operation.finally(()=>this.startOps.delete(t.id)));
      }
      await Promise.allSettled(starts);
    }finally{this.pumping=false;}
  }
  isHealthy(executor){
    if(!this.backendHealthy)return true;
    try{return this.backendHealthy(executor)!==false;}catch{return false;}
  }
  async launch(agent,t){
    const controller=new AbortController();this.startSignals.set(t.id,controller);
    const signal=AbortSignal.any([this.lifetime.signal,controller.signal]);
    try{
      this.authorize(agent);
      if(t.resumeMessage){
        const message=t.resumeMessage;
        if(t.reference.kind==='native'){
          const run=this.runtime.followup(t.owner,t.reference.runId,message);
          t.reference={kind:'native',runId:run.id,instanceId:run.instanceId,backend:t.executor};
        }else await this.ctx.get('subagents').sendMessage(agent,t.reference.sessionId,[{type:'text',text:message}],{signal});
        delete t.resumeMessage;if(t.status==='starting')this.transition(t,'running',{reason:'resume'});this.save();return;
      }
      if(t.executor==='dsh'){
        const svc=this.ctx.get('subagents');
        t.reference={kind:'dsh',sessionId:crypto.randomUUID()};this.save();
        const request={parent:agent,prompt:[{type:'text',text:t.prompt}]};
        if(t.cwd)request.cwd=t.cwd;
        const activation=await svc.startActivation({provider:t.context==='fork'?'fork':'spawn',label:t.key,childId:t.reference.sessionId,request,signal,delivery:'caller'});
        if(t.status==='cancelling'||this.closed){await activation.dispose();return;}
        t.reference.sessionId=activation.childId;this.transition(t,'running',{reason:'launch'});this.activations.set(t.id,activation);this.save();
        void activation.result.then(result=>this.settleDsh(t,result)).catch(error=>this.fail(t,error)).finally(()=>{this.activations.delete(t.id);});
      }else{
        const batch=this.runtime.dispatch(t.owner,{assignments:[{key:t.key,backend:t.executor,prompt:t.prompt,...t.cwd?{cwd:t.cwd}:{},attachments:t.attachments,model:t.model,effort:t.effort,timeoutMs:t.timeoutMs}]});
        const run=batch.runs[t.key];t.reference={kind:'native',runId:run.id,instanceId:run.instanceId,backend:t.executor};this.transition(t,'running',{reason:'launch'});this.save();
        await this.reconcile();
      }
    }catch(error){if(t.status!=='cancelling')this.fail(t,error);}
    finally{this.startSignals.delete(t.id);}
  }
  settleDsh(t,result){
    if(this.closed||t?.operatorStopped){if(t?.operatorStopped)this.markUserStopped(t,t.manualStopReason||'user_aborted');return;}
    if(!ACTIVE.has(t.status))return;
    const content=(result.output||[]).filter(c=>c.type==='text').map(c=>c.text||'').join('\n');
    const guard=classifyModelOutput(content);
    t.resultPath=path.join(this.directory,t.id+'-'+t.attempt+'.txt');
    fs.writeFileSync(t.resultPath,content,{mode:0o600});
    fs.writeFileSync(t.resultPath+'.guard.json',JSON.stringify(guard,null,2),{mode:0o600});
    t.outputGuard=guard;t.resultValid=guard.ok;t.runStatus=result.stopReason==='completed'?'completed':result.stopReason||'failed';
    if(result.stopReason!=='completed'){
      this.transition(t,result.stopReason==='interrupted'?'interrupted':'failed_runtime',{reason:result.stopReason||'dsh_stop'});
      t.error=redact(result.diagnostic||t.lastDshError||result.stopReason);t.endedAt=this.now();
    }else if(!guard.ok){
      const status=guard.disposition==='invalid_output'?'invalid_output':guard.disposition==='failed_dependency'?'failed_dependency':'failed_runtime';
      this.transition(t,status,{reason:'output_guard',code:guard.code});
      t.error=redact(guard.code+': '+guard.detail);t.endedAt=this.now();
    }else{
      this.transition(t,'awaiting_review',{reason:'dsh_completed'});t.error=null;t.endedAt=this.now();
    }
    this.save();this.notify(t);void this.pump();
  }
  fail(t,error){
    if(this.closed||t?.operatorStopped)return;
    const message=redact(error?.message||error);
    const verdict=classifyModelOutput(message);
    const status=error?.code==='INVALID_TOOL_OUTPUT'||verdict.disposition==='invalid_output'?'invalid_output':
      verdict.disposition==='failed_dependency'?'failed_dependency':'failed_runtime';
    this.transition(t,status,{reason:'launch_failed',code:error?.code||verdict.code});
    t.error=message;t.endedAt=this.now();this.save();this.notify(t);
  }
  async reconcile(){
    for(const t of Object.values(this.state.tasks))if(ACTIVE.has(t.status)&&t.reference?.kind==='native'){
      const r=this.runtime.state.runs[t.reference.runId];
      if(r&&TERMINAL.has(r.status)){
        const status=r.status==='completed'?'awaiting_review':
          r.status==='paused'?'paused':
          r.status==='cancelled'?'cancelled':
          r.status==='interrupted'?'interrupted':
          r.status==='invalid_output'?'invalid_output':
          r.status==='failed_dependency'?'failed_dependency':'failed_runtime';
        this.transition(t,status,{reason:'native_terminal',nativeStatus:r.status});
        t.error=redact(r.error)||null;t.endedAt=r.endedAt||this.now();t.runStatus=r.status;
        t.outputGuard=r.outputGuard||null;t.resultValid=r.resultValid!==false;
        this.save();this.notify(t);
      }
    }
  }
  handlesNative(runId){return Object.values(this.state.tasks).some(t=>t.reference?.kind==='native'&&t.reference.runId===runId);}
  async refresh(){
    if(this.closed)return;
    await this.reconcile();
    this.checkStalls();
    for(const t of Object.values(this.state.tasks)){
      // Runtime failures have no result to verify; they go straight to the
      // recovery path. Only statuses that can carry a final answer are verified.
      if(this.autoReview&&VERIFIABLE.has(t.status)&&!SETTLED.has(t.status))await this.autoVerify(t);
      if(this.autoRecover&&RECOVERABLE.has(t.status))await this.maybeRecover(t);
      if(DONE.has(t.status))this.notify(t);
    }
    await this.pump();
  }
  readCheckpoint(t){
    try{
      if(t.reference?.kind==='native'){
        const file=path.join(this.runtime.folder(this.runtime.own(t.owner,t.reference.runId)),'checkpoint.json');
        if(fs.existsSync(file))return JSON.parse(fs.readFileSync(file,'utf8'));
      }
      const file=t.resultPath&&fs.existsSync(t.resultPath+'.guard.json')?JSON.parse(fs.readFileSync(t.resultPath+'.guard.json','utf8')):null;
      return file;
    }catch{return null;}
  }
  verify(t,extraEvidence=[]){
    const result=this.resultForTask(t,{limit:24000});
    const checkpoint=this.readCheckpoint(t);
    // The result file is checked by `result_file`, not counted as an artifact:
    // otherwise every non-empty report would auto-verify against itself.
    const verification=verifyTaskResult({text:result.text,evidence:[...(t.evidenceRefs||[]),...(Array.isArray(extraEvidence)?extraEvidence:[])],acceptance:t.acceptance,
      resultPath:t.resultPath||result.sourcePath,cwd:t.cwd||this.directory,executor:t.executor,runStatus:t.runStatus||(t.status==='paused'?'paused':'completed'),checkpoint,
      requireFlagLike:!!t.challengeId,
      flagPatterns:t.flagPatterns||[],flagExamples:t.flagExamples||[],
      excludePaths:[t.resultPath,result.sourcePath].filter(Boolean)});
    if(t.outputGuard&&!t.outputGuard.ok&&verification.verdict==='verified_success')verification.verdict='rejected';
    t.verification=verification;return verification;
  }
  async autoVerify(t){
    if(t.legacy)return t.verification;
    if(t.review||t.autoReview?.forEndedAt===t.endedAt)return t.verification;
    try{
      const verification=t.status==='paused'?{verdict:'awaiting_review',code:'PAUSED',gaps:['任务已暂停，等待续接'],checks:[],semanticCorrectnessVerified:false,artifactVerified:false,platformVerified:false,evidence:[]}:this.verify(t);
      t.autoReview={at:this.now(),forEndedAt:t.endedAt||null,verdict:verification.verdict,code:verification.code||null,gaps:verification.gaps||[]};
      if(verification.verdict==='verified_success'||verification.verdict==='verified_negative'){
        this.transition(t,verification.verdict,{reason:'auto_verified',code:verification.code||null});
        t.review={disposition:'accept',evidence:(verification.evidence||[]).map(row=>row.path||row.ref).filter(Boolean).slice(0,16).concat(verification.resultFile?.path?[verification.resultFile.path]:[]),
          note:'自动验收：独立验证器通过',automatic:true,at:this.now(),semanticCorrectnessVerified:verification.semanticCorrectnessVerified,verification};
        await this.releaseTaskResources(t,'task verified');
      }else if(verification.verdict==='rejected'&&verification.disposition==='invalid_output'){
        this.transition(t,'invalid_output',{reason:'verifier_rejected',code:verification.code});
      }else{
        if(t.status!=='paused')this.transition(t,'awaiting_review',{reason:'verifier_inconclusive'});
      }
      this.save();this.notify(t);
      return verification;
    }catch(error){t.autoReview={at:this.now(),forEndedAt:t.endedAt||null,error:redact(error.message)};this.save();}
  }
  async maybeRecover(t){
    if(t.legacy||t.operatorStopped||t.recovery?.exhaustedReason==='user_aborted'||t.recovery?.exhaustedReason==='workforce_cancel')return;
    if(t.review||t.recovery?.exhausted||t.recovery?.running)return;
    if(t.deadlineMs&&this.now()>=t.deadlineMs){t.recovery={...(t.recovery||{}),exhausted:true,exhaustedReason:'deadline'};this.save();return;}
    const gate=gateFor({now:this.now(),deadline:this.competitionEndsAt,kind:t.kind||'solve',longChain:t.longChain!==false});
    if(!gate.allowed){t.recovery={...(t.recovery||{}),exhausted:true,exhaustedReason:gate.code};this.save();return;}
    const rec=t.recovery??={attempts:0,switches:0,history:[]};
    if(rec.attempts>=this.maxAutoRecoveries){rec.exhausted=true;rec.exhaustedReason='attempt_limit';t.error=(t.error?t.error+'；':'')+'自动恢复次数已用完，需要人工检查';this.save();this.notify(t);return;}
    if(rec.nextAt&&this.now()<rec.nextAt)return;
    rec.running=true;
    try{
      const agent=this.ctx.agents.get(t.owner);if(!agent)throw new Error('主任务不在线，无法自动续跑');
      const checkpoint=this.readCheckpoint(t);
      const result=this.resultForTask(t,{limit:4000});
      const failure=classifyFailure([t.error,t.lastDshError,t.outputGuard?.detail,result.text].filter(Boolean).join('\n'),{code:t.outputGuard?.code||'',guard:t.outputGuard});
      const context=failure.compact
        ?compactContinuation({originalPrompt:t.originalPrompt||t.prompt,checkpoint,resultExcerpt:result.text,reason:t.error||failure.reason,maxChars:12000})
        :retryContext(t.outputGuard||classifyModelOutput(result.text||t.error||''),{checkpoint,previous:result.text});
      rec.attempts++;
      rec.lastErrorKind=failure.kind;
      rec.history.push({at:this.now(),attempt:rec.attempts,from:t.status,executor:t.executor,action:'resume',failureKind:failure.kind});
      const canSameSession=rec.attempts<=1&&!failure.freshSession;
      if(t.reference?.kind==='native'&&canSameSession){
        const run=this.runtime.followup(t.owner,t.reference.runId,context,{timeoutMs:t.timeoutMs});
        t.reference={kind:'native',runId:run.id,instanceId:run.instanceId,backend:t.executor};
        this.transition(t,'running',{reason:'auto_resume'});
      }else if(t.reference?.kind==='dsh'&&canSameSession){
        await this.ctx.get('subagents').sendMessage(agent,t.reference.sessionId,[{type:'text',text:context}],{signal:this.lifetime.signal});
        this.transition(t,'running',{reason:'auto_resume'});
      }else{
        const next=this.nextExecutor(t);
        if(!next)throw new Error('没有可切换的健康执行器');
        t.history.push({attempt:t.attempt,status:t.status,reference:clean(t.reference||null),resultPath:t.resultPath,review:t.review});
        const oldExecutor=t.executor;
        const timeout=normalizeTimeout(next,t.timeoutRequestedMs??t.timeoutMs,this.executorOverrides);
        this.transition(t,'queued',{reason:'executor_switch',from:oldExecutor,to:next,failureKind:failure.kind,timeoutMs:timeout.timeoutMs});
        t.executor=next;t.attempt++;t.timeoutMs=timeout.timeoutMs;t.timeoutRequestedMs=timeout.requestedMs;t.timeoutAdjusted=timeout.adjusted;
        t.executorLimits=executorPublicContract(next,this.executorOverrides);
        t.contextUsage={usedTokens:null,contextWindow:this.executorProfiles[next]?.contextWindow||null,ratio:null,level:'unknown',notifiedLevel:null,updatedAt:null};
        t.progress={events:0,lastEventAt:this.now(),lastKind:'executor_switch',lastSeq:null,stalled:false,stallNoticeAt:null,errorKind:failure.kind};
        delete t.reference;delete t.resultPath;delete t.review;delete t.outputGuard;delete t.endedAt;
        t.prompt=compactContinuation({originalPrompt:t.originalPrompt||t.prompt,checkpoint,resultExcerpt:result.text,reason:String(t.error||failure.reason),maxChars:12000});
        rec.switches++;
        rec.history.push({at:this.now(),attempt:rec.attempts,action:'executor_switch',from:oldExecutor,to:next,failureKind:failure.kind,timeoutMs:t.timeoutMs});
        this.save();await this.pump();return;
      }
      rec.nextAt=this.now()+15000;
      this.save();this.notify(t);
    }catch(error){
      rec.lastError=redact(error.message);rec.nextAt=this.now()+30000;
      if(rec.attempts>=this.maxAutoRecoveries){rec.exhausted=true;t.error=(t.error?t.error+'；':'')+'自动恢复失败：'+rec.lastError;}
      this.save();
    }finally{rec.running=false;}
  }
  nextExecutor(t){
    const start=EXECUTOR_ORDER.indexOf(t.executor);
    for(let i=1;i<=EXECUTOR_ORDER.length;i++){
      const candidate=EXECUTOR_ORDER[(start+i)%EXECUTOR_ORDER.length];
      if(candidate===t.executor)continue;
      if(candidate==='dsh'&&!this.ctx.get?.('subagents')?.startActivation)continue;
      if(!this.isHealthy(candidate))continue;
      return candidate;
    }
    return null;
  }
  async releaseTaskResources(t,reason){
    const released=[];
    try{released.push(...(this.resources?.releaseByTask?.(t.owner,t.id,{reason})||[]));}catch(error){t.cleanupError=redact(error.message);}
    try{
      if(t.reference?.kind==='native'&&t.reference.instanceId)await this.runtime.releaseInstance(t.owner,t.reference.instanceId);
      else if(t.reference?.kind==='dsh'&&t.reference.sessionId)await this.ctx.get('subagents')?.drainChildren?.(this.ctx.agents.get(t.owner),[t.reference.sessionId]);
    }catch(error){t.cleanupError=redact(error.message);}
    if(released.length){t.releasedInstances=released.map(row=>({id:row.id,challengeId:row.challengeId,platformStopConfirmed:row.platformStopConfirmed}));this.notifyInstanceStop(released[0],released);}
    this.save();
  }
  notifyInstanceStop(row,rows=[row]){
    if(!row?.owner)return;
    const agent=this.ctx.agents.get(row.owner);if(!agent)return;
    const list=rows.map(x=>({instanceId:x.id,challengeId:x.challengeId,reason:x.stopReason||x.reason||'released',platformStopConfirmed:x.platformStopConfirmed}));
    const text='靶机实例台账更新：'+JSON.stringify(list)+'。台账只标记了控制面租约；如平台实例仍在运行，请用平台工具停止，并用workforce_instance(action=confirm_stop)记录回执。';
    try{agent.steer({id:crypto.randomUUID(),role:'user',content:[{type:'text',text}],source:{kind:'runtime-context',form:'notice',summary:'靶机实例停止确认'}});}catch{}
  }
  notify(t){
    if(t.legacy)return;
    if(this.closed||t.notifiedAttempt===t.attempt||!this.ownerActive(t.owner))return;
    const a=this.ctx.agents.get(t.owner);if(!a)return;
    const verification=t.verification?{verdict:t.verification.verdict,code:t.verification.code,gaps:(t.verification.gaps||[]).slice(0,6)}:null;
    const text='统一任务返回：'+JSON.stringify({taskId:t.id,key:t.key,executor:t.executor,status:t.status,reference:t.reference,error:t.error,verification,recovery:t.recovery?.attempts||0})+'。终态已自动读取结果并运行验证器；verified_success才是业务成功，accepted仅表示人工看过证据。请workforce_result读取证据、workforce_review验收；收口前调用workforce_finalize。';
    const message={id:crypto.randomUUID(),role:'user',content:[{type:'text',text}],source:{kind:'runtime-context',form:'notice',summary:'任务'+t.key+' '+t.status}};
    // Register notice identity with the existing pause/generation fence.
    const s=this.cycles?.state?.sessions?.[t.owner];
    if(s){const entry={cycleId:s.id,generation:s.generation||0,at:Date.now()};this.cycles.automatic.set(message.id,{owner:t.owner,...entry});(s.autoPending??={})[message.id]=entry;this.cycles.save();}
    try{a.steer(message);t.notifiedAttempt=t.attempt;delete t.notificationError;}
    catch(error){t.notificationError=redact(error.message);}
    this.save();
  }
  resultForTask(t,{limit=8000}={}){
    if(t.reference?.kind==='native')return {task:this.view(t),...this.runtime.result(t.owner,t.reference.runId,{limit})};
    const text=t.resultPath&&fs.existsSync(t.resultPath)?fs.readFileSync(t.resultPath,'utf8'):'';
    return {task:this.view(t),sourcePath:t.resultPath||null,text:text.slice(0,Math.min(limit,24000)),total:text.length,partial:!DONE.has(t.status)||t.status!=='awaiting_review'&&t.status!=='accepted'&&t.status!=='verified_success'&&t.status!=='verified_negative',
      resultValid:t.resultValid!==false,guard:t.outputGuard||null};
  }
  result(agent,id,{limit=8000}={}){
    const t=this.own(agent.id,id);return this.resultForTask(t,{limit});
  }
  async review(agent,id,{disposition,evidence=[],note='',closeAs='negative'}={}){
    this.authorize(agent);const t=this.own(agent.id,id);delete t.legacy;
    if(!['accept','rework','close'].includes(disposition))throw new Error('disposition需要accept/rework/close');
    if(!DONE.has(t.status))throw new Error('执行中任务不能验收');
    if(!Array.isArray(evidence)||!evidence.length||evidence.some(x=>typeof x!=='string'||!x.trim()))throw new Error('需要非空证据引用');
    if(disposition==='accept'&&t.status!=='awaiting_review'&&t.status!=='accepted'&&t.status!=='verified_success'&&t.status!=='verified_negative')throw new Error('只能接受已完成且未验收的任务；失败/中断/非法输出不能冒充成功');
    if(disposition==='accept'&&!this.result(agent,id).text.trim())throw new Error('空结果不能验收为成功');
    if(disposition==='close'&&!['needs_rework','invalid_output','failed_runtime','failed_dependency','failed','interrupted','paused','awaiting_review'].includes(t.status))throw new Error('close只用于失败/中断/非法输出/待返工任务；已成功任务不能降级');
    if(disposition==='accept'){
      // Reuse an existing verified result; otherwise verify with the evidence
      // supplied to this review so a real artifact can upgrade the verdict.
      const verification=(t.status==='verified_success'||t.status==='verified_negative')&&t.verification
        ? t.verification : this.verify(t,evidence);
      if(verification.verdict==='rejected')throw new Error('独立验证器拒绝该结果（'+verification.code+'）：'+verification.detail);
      const verified=verification.verdict==='verified_success'||verification.verdict==='verified_negative';
      if(!verified&&!this.allowUnverifiedAccept)throw new Error('结果未通过独立验证（'+verification.gaps.join('；')+'），不能接受为成功');
      t.review={disposition,evidence,note,at:this.now(),automatic:false,semanticCorrectnessVerified:verification.semanticCorrectnessVerified,
        verifiedSuccess:verified,verification};
      this.transition(t,verified?verification.verdict:'accepted',{reason:'manual_review',code:verification.code});
    }else if(disposition==='close'){
      // A terminal failed/needs_rework task needs an explicit close path; it
      // must not stay open forever just because accept is not applicable.
      if(!['negative','cancelled'].includes(closeAs))throw new Error('closeAs需要negative或cancelled');
      t.review={disposition:'close',closeAs,evidence,note,at:this.now(),automatic:false,semanticCorrectnessVerified:false,verifiedSuccess:false,verification:t.verification||null};
      this.transition(t,closeAs==='negative'?'verified_negative':'cancelled',{reason:'manual_close',closeAs});
    }else{
      t.review={disposition,evidence,note,at:this.now(),automatic:false,semanticCorrectnessVerified:false,verifiedSuccess:false,verification:t.verification||null};
      this.transition(t,'needs_rework',{reason:'manual_rework'});
    }
    if(t.reference?.kind==='native')this.runtime.review(t.owner,t.reference.runId,{disposition:disposition==='close'?'rework':disposition,evidence,note});
    this.save();
    if(disposition==='accept'||disposition==='close')await this.releaseTaskResources(t,'task reviewed');
    await this.pump();return this.view(t);
  }
  finalizeReport(owner){
    const tasks=Object.values(this.state.tasks).filter(t=>t.owner===String(owner));
    const open=tasks.filter(t=>!SETTLED.has(t.status));
    const unreviewed=tasks.filter(t=>t.status==='awaiting_review');
    const unverifiedAccepted=tasks.filter(t=>t.status==='accepted'&&t.review?.verifiedSuccess!==true);
    const verifiedSuccess=tasks.filter(t=>t.status==='verified_success');
    const verifiedNegative=tasks.filter(t=>t.status==='verified_negative');
    const invalidOutput=tasks.filter(t=>t.status==='invalid_output');
    return {ok:open.length===0,total:tasks.length,verifiedSuccess:verifiedSuccess.length,verifiedNegative:verifiedNegative.length,
      acceptedUnverified:unverifiedAccepted.length,unreviewed:unreviewed.length,invalidOutput:invalidOutput.length,open:open.length,
      openTasks:open.map(t=>({id:t.id,key:t.key,status:t.status,error:typeof t.error==='string'?t.error.slice(0,300):null})),
      unreviewedTasks:unreviewed.map(t=>({id:t.id,key:t.key,executor:t.executor,verification:typeof t.verification?.verdict==='string'?t.verification.verdict:null,gaps:Array.isArray(t.verification?.gaps)?t.verification.gaps.slice(0,4):[]})),
      unverifiedAcceptedTasks:unverifiedAccepted.map(t=>({id:t.id,key:t.key,gaps:Array.isArray(t.review?.verification?.gaps)?t.review.verification.gaps.slice(0,4):[]})),
      meaning:open.length===0?'所有任务已进入终态并可收口；acceptedUnverified不计为业务成功':'仍有未终态或待验收任务，禁止收口'};
  }
  canFinalize(owner){return this.finalizeReport(owner).ok;}
  async finalize(agent){
    // Closure also releases terminal DSH children and target leases. A
    // needs_rework task remains open unless it is explicitly closed, so the
    // report still tells the truth after cleanup.
    const tasks=Object.values(this.state.tasks).filter(t=>t.owner===String(agent.id));
    for(const t of tasks){
      if(!['verified_success','verified_negative','cancelled','needs_rework'].includes(t.status))continue;
      if(t.cleanupDone)continue;
      await this.releaseTaskResources(t,'finalize cleanup');
      t.cleanupDone=true;this.save();
    }
    return this.finalizeReport(agent.id);
  }
  async send(agent,id,{message}={},signal=new AbortController().signal){
    this.authorize(agent);signal.throwIfAborted();const t=this.own(agent.id,id);checked(message,'message');
    if(ACTIVE.has(t.status)||t.status==='queued')throw new Error('任务仍运行或排队，先检查状态；不可重复续接');
    if(!t.reference)throw new Error('任务未启动成功；请先依据错误创建修订任务，不盲目重放');
    if(!this.ownerActive(t.owner))throw new Error('主任务已暂停，先由用户明确继续');
    if(Object.values(this.state.tasks).some(child=>child.dependsOn.includes(t.id)&&child.status!=='queued'))throw new Error('已有依赖消费当前结果，请新建修订任务以保留原验收链');
    t.history.push({attempt:t.attempt,status:t.status,reference:clean(t.reference),resultPath:t.resultPath,review:t.review});
    t.attempt++;this.transition(t,'queued',{reason:'manual_resume'});t.resumeMessage=message;
    delete t.resultPath;delete t.review;delete t.error;delete t.lastDshError;delete t.outputGuard;delete t.autoReview;delete t.verification;
    delete t.operatorStopped;delete t.manualStopAt;delete t.manualStopReason;
    t.recovery={attempts:0,switches:0,history:[]};delete t.legacy;
    this.save();await this.pump();return this.view(t);
  }
  async cancel(agent,id){
    this.authorize(agent);const t=this.own(agent.id,id);if(SETTLED.has(t.status))return this.view(t);
    t.operatorStopped=true;t.manualStopAt=this.now();t.manualStopReason='workforce_cancel';
    t.recovery={...(t.recovery||{}),exhausted:true,exhaustedReason:'workforce_cancel',running:false,nextAt:0};
    const before=t.status;this.transition(t,'cancelling',{reason:'cancel'});
    try{
      this.startSignals.get(t.id)?.abort(new Error('task cancelled'));
      if(this.startOps.has(t.id))await this.startOps.get(t.id);
      if(t.reference?.kind==='native')await this.runtime.cancel(t.owner,t.reference.runId);
      else if(this.activations.has(t.id))await this.activations.get(t.id).dispose();
      else if(before!=='queued'&&before!=='starting'){
        const child=this.ctx.agents.get(t.reference.sessionId);
        if(child?.status==='running')throw new Error('DSH子Agent仍在运行；请先中断并按原sessionId核实退出');
        await this.ctx.get('subagents')?.drainChildren?.(agent,[t.reference.sessionId]);
      }
      this.transition(t,'cancelled',{reason:'cancel'});t.endedAt=this.now();this.save();
      await this.releaseTaskResources(t,'task cancelled');
      return this.view(t);
    }catch(error){this.transition(t,'interrupted',{reason:'cancel_unconfirmed'});t.error='取消尚未证实：'+redact(error.message);this.save();throw error;}
  }
  _taskForSession(sessionId){
    return Object.values(this.state.tasks).find(t=>ACTIVE.has(t.status)&&t.reference?.kind==='dsh'&&t.reference.sessionId===sessionId)||null;
  }
  _noteTaskProgress(t,type,seq=null,time=null,data=null){
    if(!t)return;
    t.progress??={events:0,lastEventAt:null,lastKind:null,lastSeq:null,stalled:false,stallNoticeAt:null,errorKind:null};
    t.progress.events=(t.progress.events||0)+1;
    t.progress.lastEventAt=Number(time)||this.now();
    t.progress.lastKind=String(type||'event');
    if(Number.isFinite(Number(seq)))t.progress.lastSeq=Number(seq);
    t.progress.stalled=false;t.progress.idleMs=0;
    if(t.progress.errorKind&&type!=='turn/end')t.progress.errorKind=null;
    const contextWindow=Number(data?.contextWindow);
    if(Number.isFinite(contextWindow)&&contextWindow>0){
      t.contextUsage??={usedTokens:null,contextWindow:null,ratio:null,level:'unknown',notifiedLevel:null,updatedAt:null};
      t.contextUsage.contextWindow=contextWindow;t.contextUsage.updatedAt=this.now();
    }
    const usedTokens=Number(data?.usage?.totalTokens??data?.message?.usage?.totalTokens);
    if(Number.isFinite(usedTokens)&&usedTokens>=0){
      t.contextUsage??={usedTokens:null,contextWindow:null,ratio:null,level:'unknown',notifiedLevel:null,updatedAt:null};
      t.contextUsage.usedTokens=usedTokens;t.contextUsage.updatedAt=this.now();
    }
    if(t.contextUsage?.usedTokens!=null&&t.contextUsage?.contextWindow){
      const pressure=contextPressure({usedTokens:t.contextUsage.usedTokens,contextWindow:t.contextUsage.contextWindow,warnAt:this.contextWarnRatio,urgentAt:this.contextUrgentRatio});
      t.contextUsage.ratio=pressure.ratio;t.contextUsage.percent=pressure.percent;t.contextUsage.level=pressure.level;
      this.notifyContextPressure(t,pressure);
    }
    this.save();
  }
  _contextRank(level){return level==='overflow'?4:level==='urgent'?3:level==='warn'?2:level==='ok'?1:0;}
  notifyContextPressure(t,pressure){
    if(!t||!pressure?.known||!['warn','urgent','overflow'].includes(pressure.level))return;
    t.contextUsage??={usedTokens:null,contextWindow:null,ratio:null,level:'unknown',notifiedLevel:null,updatedAt:null};
    if(this._contextRank(t.contextUsage.notifiedLevel)>=this._contextRank(pressure.level))return;
    const agent=this.ctx.agents.get(t.owner);if(!agent)return;
    const text='[上下文自适应告警] task='+t.key+' 已使用 '+(pressure.percent??Math.round(pressure.ratio*100))+'% 上下文（'+pressure.usedTokens+'/'+pressure.contextWindow+' tokens）。不要等待 provider 400：先 acp_status/compress，写 checkpoint 与 native_task_contract(ledger/progress)，把后续工作交给 fresh DSH 子会话或紧凑续接；保持同一 challengeId/task 身份，不重放已执行命令。此告警不自动中断任务。';
    try{agent.steer({id:crypto.randomUUID(),role:'user',content:[{type:'text',text}],source:{kind:'runtime-context',form:'notice',summary:'任务'+t.key+'上下文自适应'}});}
    catch{}
    t.contextUsage.notifiedLevel=pressure.level;t.contextUsage.lastNoticeAt=this.now();this.save();
  }
  checkStalls(){
    let changed=false;
    for(const t of Object.values(this.state.tasks)){
      if(!ACTIVE.has(t.status))continue;
      const progress=t.progress??={events:0,lastEventAt:null,lastKind:null,lastSeq:null,stalled:false,stallNoticeAt:null,errorKind:null};
      const state=progressState({now:this.now(),startedAt:t.startedAt||t.createdAt,lastProgressAt:progress.lastEventAt,stallAfterMs:t.stallAfterMs||this.stallAfterMs,lastNoticeAt:progress.stallNoticeAt,repeatMs:this.stallNoticeRepeatMs});
      progress.idleMs=state.idleMs;progress.stalled=state.stalled;
      if(!state.due)continue;
      const agent=this.ctx.agents.get(t.owner);
      if(agent&&this.ownerActive(t.owner)){
        const minutes=Math.max(1,Math.round(state.idleMs/60000));
        const text='[无进展告警] task='+t.key+' 已 '+minutes+' 分钟没有新的步骤、工具或证据。固定时长本身不是失败：先判断子任务是在长推理/等待平台，还是已停止推进。若仍有明确执行迹象可继续等待；若确认停滞，用 workforce_result/workforce_send 补齐，或经过证据判断后 workforce_cancel/换题。不要仅按 8 分钟机械强杀。';
        try{agent.steer({id:crypto.randomUUID(),role:'user',content:[{type:'text',text}],source:{kind:'runtime-context',form:'notice',summary:'任务'+t.key+'无进展告警'}});}catch{}
      }
      progress.stallNoticeAt=this.now();changed=true;
    }
    if(changed)this.save();
  }
  observeSessionEvent(session,event){
    const task=this._taskForSession(session?.header?.id);
    if(task&&PROGRESS_EVENT_TYPES.has(event.type)){
      this._noteTaskProgress(task,event.type,event.seq,event.time,event.data);
    }
    if(!task&&['request/context','assistant/message'].includes(event.type)){
      const sessionId=session?.header?.id;
      const agent=sessionId&&this.live.get(String(sessionId));
      if(agent){
        this.coordinatorContext??=new Map();
        const state=this.coordinatorContext.get(String(sessionId))||{usedTokens:null,contextWindow:null,level:null,notifiedLevel:null};
        if(Number.isFinite(Number(event.data?.contextWindow)))state.contextWindow=Number(event.data.contextWindow);
        if(Number.isFinite(Number(event.data?.usage?.totalTokens)))state.usedTokens=Number(event.data.usage.totalTokens);
        if(state.contextWindow&&state.usedTokens!=null){
          const pressure=contextPressure({usedTokens:state.usedTokens,contextWindow:state.contextWindow,warnAt:this.contextWarnRatio,urgentAt:this.contextUrgentRatio});
          if(this._contextRank(state.notifiedLevel)<this._contextRank(pressure.level)&&['warn','urgent','overflow'].includes(pressure.level)){
            const text='[主控上下文自适应] 已使用 '+(pressure.percent??Math.round(pressure.ratio*100))+'% ('+state.usedTokens+'/'+state.contextWindow+' tokens)。请先 acp_status/compress，把事实/计划写入 native_task_contract(ledger/progress) 与 checkpoint；后续重复轮询或长任务交给 fresh 子会话，避免等到 provider 上下文 400。';
            try{agent.steer({id:crypto.randomUUID(),role:'user',content:[{type:'text',text}],source:{kind:'runtime-context',form:'notice',summary:'主控上下文自适应'}});}catch{}
            state.notifiedLevel=pressure.level;
          }
        }
        this.coordinatorContext.set(String(sessionId),state);
      }
    }
    if(event.type!=='turn/end')return;
    const reason=event.data?.reason;
    const userStop=reason?.kind==='aborted'&&reason?.reason?.kind==='user';
    if(userStop){
      for(const t of Object.values(this.state.tasks))if(t.reference?.kind==='dsh'&&t.reference.sessionId===session.header.id)this.markUserStopped(t,'user_aborted');
      return;
    }
    if(reason?.kind!=='error')return;
    for(const t of Object.values(this.state.tasks))if(ACTIVE.has(t.status)&&t.reference?.kind==='dsh'&&t.reference.sessionId===session.header.id){
      t.lastDshError=redact([reason.error?.code,reason.error?.message].filter(Boolean).join(': ')||'DSH回合执行失败');
      t.progress??={events:0,lastEventAt:null,lastKind:null,lastSeq:null,stalled:false,stallNoticeAt:null,errorKind:null};
      t.progress.errorKind=classifyFailure(t.lastDshError,{code:reason.error?.code}).kind;
      this.save();
    }
  }
  observeNativeEvent(event){
    const task=Object.values(this.state.tasks).find(t=>ACTIVE.has(t.status)&&t.reference?.kind==='native'&&t.reference.runId===event.runId);
    if(task)this._noteTaskProgress(task,event.kind,event.seq,event.time,{...event,...event.data});
  }
  onChildEnd(info){
    for(const t of Object.values(this.state.tasks))if(ACTIVE.has(t.status)&&t.reference?.kind==='dsh'&&t.reference.sessionId===info.id&&!this.activations.has(t.id))this.settleDsh(t,{stopReason:info.stopReason,output:info.lastAssistantMessage||[]});
  }
  async close(){this.closed=true;clearInterval(this.timer);this.lifetime.abort();this.save();await Promise.allSettled([...this.startOps.values()]);await Promise.allSettled([...this.activations.values()].map(a=>a.dispose()));this.activations.clear();}
}
