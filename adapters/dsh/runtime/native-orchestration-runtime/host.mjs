import {SettingsStore} from './settings.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {LlmError} from '@deepseek-ai/dsh-llm';
import {CoordinatorModels,latestSelection,billingBlocked} from './routing.mjs';
import {NativeRuntime,BACKENDS,TERMINAL} from './runtime.mjs';
import {nativeReadOwners,nativeReadOwner} from './access.mjs';
import {CoordinationCycles} from './coordination.mjs';
import {resumeInterruptedCycles} from './boot-resume.mjs';
import {startRecoveryMonitor} from './recovery-policy.mjs';
import {COORDINATOR_PROMPT} from './orchestration-prompt.mjs';
import {TaskContracts} from './task-contracts.mjs';
import {Workforce} from './workforce.mjs';
import {workforceTools} from './workforce-tools.mjs';
import {ResourceLedger} from './resources.mjs';
import {verifyChallenge} from './benchmark.mjs';

export const inject=['llm','agents','sessions','systemPrompt','agentDefaultModel','tools','agentPresets','permissionPresets','sessionController'];
const HOME=process.env.HOME||process.env.USERPROFILE||os.homedir();
const expandHome=value=>{const s=String(value||'');if(s==='~')return HOME;if(s.startsWith('~/')||s.startsWith('~\\'))return path.join(HOME,s.slice(2));return s;};
const BACKEND_PYTHONS={
  keeygeen:process.env.KEEYGEEN_PYTHON||path.join(HOME,'keeygcn','.venv','bin','python'),
  pentestgpt:process.env.PENTESTGPT_PYTHON||path.join(HOME,'PentestGPT','pentestgpt_agent','.venv','bin','python'),
  pentestagent:process.env.PENTESTAGENT_PYTHON||path.join(HOME,'pentestagent','venv','bin','python'),
};
const DEFAULT_WORKDIR=process.env.KEEYGEEN_WORKDIR||path.join(HOME,'keeygcn');
const PROVIDER='keeygeen-native';
const COORD='keeygeen-pentest';
const COORD_PRESETS=new Set([COORD]);
const isCoord=id=>COORD_PRESETS.has(id);
const object=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const str={type:'string'};
const json=x=>JSON.stringify(x,null,2);
function preset(session){return session?.snapshotEvents().filter(e=>e.type==='agent-preset/selected').at(-1)?.data?.agentPreset||session?.header.agentPreset||'';}
export async function apply(ctx,config={}) {
  const directory=config.directory?expandHome(config.directory):path.join(process.env.DSH_HOME||path.join(HOME,'.dsh'),'keeygeen-native');
  const settings=new SettingsStore(directory,{defaults:config.defaults});await settings.init();
  const runtime=new NativeRuntime({directory,workerFactory:config.workerFactory,maxConcurrent:config.maxConcurrent||3,maxChildDepth:config.maxChildDepth||3,maxActiveChildren:config.maxActiveChildren||8,settingsProvider:(backend,owner)=>settings.getForSession(backend,owner)});
  const contracts=new TaskContracts({directory});
  const resources=new ResourceLedger({directory,maxInstances:config.maxInstances||3,ttlMs:config.instanceTtlMs||30*60*1000,idleStopMs:config.instanceIdleStopMs||10*60*1000});
  let workforce=null;
  const cycles=new CoordinationCycles({ctx,runtime,directory,isCoordinator:a=>isCoord(preset(a.session)),intervalMs:config.cycleIntervalMs||60000,
    finalizeGuard:agent=>workforce?workforce.finalizeReport(agent.id):{ok:true}});
  const backendHealthy=backend=>{
    if(backend==='dsh')return !!ctx.get?.('subagents')?.startActivation;
    const executable=BACKEND_PYTHONS[backend];
    return !executable||fs.existsSync(executable);
  };
  workforce=new Workforce({ctx,runtime,cycles,directory,resources,maxConcurrent:config.workforceMaxConcurrent||runtime.maxConcurrent,
    maxInstances:config.maxInstances||3,competitionEndsAt:config.competitionEndsAt||process.env.KEEYGEEN_COMPETITION_ENDS_AT||null,
    maxAutoRecoveries:Number.isInteger(config.maxAutoRecoveries)?config.maxAutoRecoveries:2,
    autoReview:config.autoReview!==false,autoRecover:config.autoRecover!==false,allowUnverifiedAccept:config.allowUnverifiedAccept!==false,
    backendHealthy,executorProfiles:config.executorProfiles||{},stallAfterMs:config.stallAfterMs,stallNoticeRepeatMs:config.stallNoticeRepeatMs,
    contextWarnRatio:config.contextWarnRatio,contextUrgentRatio:config.contextUrgentRatio,
    intervalMs:config.workforceIntervalMs||5000,authorize:agent=>{
    if(ctx.agents.get(agent.id)!==agent||!isCoord(preset(agent.session))||agent.session.header.origin==='subagent')throw new Error('统一派工由当前多Agent主会话拥有');
    requireNativeAccess(agent.session);
  }});
  ctx.on('subagent/end',(info)=>workforce.onChildEnd(info));
  // A direct driver can own completion without requiring an HTTP carrier.
  config.onRuntimeReady?.({runtime,cycles,settings,contracts,workforce});
  const onNativeEvent=event=>{try{workforce.observeNativeEvent(event);if(!workforce.handlesNative(event.runId))cycles.notify(event);if(TERMINAL.has(event.kind))void workforce.refresh().catch(error=>console.error('[workforce] native refresh failed',error.message));}catch(error){console.error('[keeygeen-native] notification failed:',error.message);}};
  runtime.on('event',onNativeEvent);
  ctx.on('agent/inbox/claimed',({agent,message})=>{try{cycles.observeHuman(agent,message);}catch(error){agent.inject({content:[{type:'text',text:'主循环启动/续接未完成：'+error.message}],source:{kind:'user'}});}});
  ctx.on('agent/disposed',({agent})=>{cycles.detach(agent);registrations.delete(agent.id);});
  ctx.on('session/event',(session,event)=>{cycles.committed(event);workforce.observeSessionEvent(session,event);if(event.type==='turn/end'){const a=ctx.agents.get(session.header.id);if(a)cycles.onTurnEnd(a,event);}});
  ctx.on('agent/pre-step',async({agent},next)=>{
    const decision=await next();if(decision.kind!=='enter')return decision;
    const messages=cycles.validMessages(agent,decision.messages);
    if(messages.length===decision.messages.length)return decision;
    return messages.length?{...decision,messages}:{kind:'reject'};
  });
  const cache=path.join(process.env.HOME||path.dirname(directory),'.cache','keeygeen-pocl-'+(process.getuid?.()??'user'));
  fs.mkdirSync(cache,{recursive:true,mode:0o700});process.env.POCL_CACHE_DIR=cache;
  const registrations=new Map();
  const coordinatorModels=new CoordinatorModels(directory);
  const defaultSelection=()=>ctx.agentDefaultModel?.currentSelection?.();
  coordinatorModels.remember(defaultSelection());
  const missingCoordinator=()=>new LlmError('多 Agent 协作需要 DSH 的对话模型，请在模型选择器中选择已配置的模型。','COORDINATOR_MODEL_REQUIRED');
  // Repair inherited native selections before DSH snapshots the prompt/model pair.
  ctx.on('system-prompt/assemble',async(_assembly,_context,next)=>{
    const agent=ctx.agents.currentInitiator?.();
    if(agent&&isCoord(preset(agent.session))){
      const current=latestSelection(agent.session,defaultSelection());
      if(current?.provider===PROVIDER){
        const restored=coordinatorModels.resolve(agent.session,defaultSelection());
        if(!restored)throw missingCoordinator();
        const result=await ctx.sessionController.selectModel({sessionId:String(agent.id),...restored});
        if(result?.error)throw result.error;
        coordinatorModels.remember(result?.selected||restored);
      }else coordinatorModels.remember(current);
    }
    return next();
  },{prepend:true});
  // Boot recovery: an operator-authored plan (deliberate restart) plus a self-heal
  // pass that resumes coordination cycles whose last turn was cut by a process exit.
  // The plan is never created automatically; the self-heal needs no plan.
  const bootRecoveryFile=path.join(directory,'boot-recovery.json');
  async function applyBootPlan(prompted){
    if(!fs.existsSync(bootRecoveryFile))return;
    let plan;
    try{plan=JSON.parse(fs.readFileSync(bootRecoveryFile,'utf8'));}
    catch(error){console.error('[keeygeen-native] boot recovery plan unreadable:',error?.message);return;}
    try{fs.renameSync(bootRecoveryFile,bootRecoveryFile+'.applied-'+Date.now());}
    catch(error){console.error('[keeygeen-native] boot recovery plan could not be retired:',error?.message);return;}
    for(const entry of plan.native||[]){
      try{
        if(!runtime.state.instances?.[entry.instanceId])throw new Error('unknown instance');
        runtime.submit(String(entry.owner),{instanceId:String(entry.instanceId),backend:entry.backend,prompt:String(entry.prompt),label:entry.label},true);
        console.log('[keeygeen-native] boot recovery: resumed native instance',entry.instanceId);
      }catch(error){console.error('[keeygeen-native] boot recovery: native resume failed',entry.instanceId,error?.message);}
    }
    try{runtime.save();runtime.schedule();}catch(error){console.error('[keeygeen-native] boot recovery: runtime schedule failed',error?.message);}
    const coordinator=plan.coordinator;
    if(coordinator?.sessionId&&coordinator?.prompt){
      const requestId=String(plan.requestId||'boot-recovery-'+crypto.randomUUID());
      for(let attempt=1;attempt<=3;attempt++){
        try{
          if(coordinator.resumeCycle){
            if(plan.authorizedResume!==true)throw new Error('恢复主循环需要明确的authorizedResume计划');
            const resolved=await ctx.sessionController.resolveAgent(String(coordinator.sessionId));if(resolved.error)throw resolved.error;
            const prior=cycles.view(resolved.agent);if(prior&&prior.phase!=='complete')cycles.resume(resolved.agent,{authorized:true});else if(!prior&&coordinator.objective)cycles.start(resolved.agent,{objective:String(coordinator.objective)});
          }
          await ctx.sessionController.prompt({requestId,sessionId:String(coordinator.sessionId),mode:'queue',content:[{type:'text',text:String(coordinator.prompt)}],clientTimeZone:'Asia/Shanghai'},new AbortController().signal);
          console.log('[keeygeen-native] boot recovery: coordinator session prompted',coordinator.sessionId);
          prompted.add(String(coordinator.sessionId));
          return;
        }catch(error){
          console.error('[keeygeen-native] boot recovery: coordinator prompt attempt',attempt,'failed:',error?.message);
          if(attempt<3)await new Promise(resolve=>setTimeout(resolve,5000));
        }
      }
    }
  }
  let bootPlanApplied=false;
  async function bootRecovery(){
    const prompted=new Set();
    if(!bootPlanApplied){await applyBootPlan(prompted);bootPlanApplied=true;}
    try{await resumeInterruptedCycles({ctx,cycles,prompted,stallMs:60000,fallbackSelection:()=>coordinatorModels.selection||defaultSelection()});}
    catch(error){console.error('[keeygeen-native] auto resume failed:',error?.message);}
  }
  ctx.effect(()=>startRecoveryMonitor({recover:bootRecovery,delayMs:config.recoveryDelayMs??6000,intervalMs:config.recoveryIntervalMs??60000,onError:error=>console.error('[keeygeen-native] recovery monitor failed:',error?.message)}));
  ctx.effect(()=>{const timer=setTimeout(()=>{void ctx.agentPresets.list().then(rows=>fs.writeFileSync(path.join(directory,'preset-diagnostics.json'),JSON.stringify(rows,null,2))).catch(()=>{});},3000);return()=>clearTimeout(timer);});
  function session(id){const s=ctx.sessions.get(id);if(!s)throw new Error('请先打开当前会话');return s;}
  function requireNativeAccess(s){
    const mode=ctx.permissionPresets.current(s),spec=ctx.permissionPresets.resolve(mode);
    if(spec.sandbox!=='danger-full-access'||spec.approval!=='never')throw new Error('原生后端暂不支持 DSH 的受限沙箱或逐项审批；请使用明确选择完全权限的会话。当前请求未启动 worker。');
  }
  function cwd(agent){return agent.session.header.cwd||DEFAULT_WORKDIR;}
  function owner(exec){if(!exec.agent?.id)throw new Error('缺少真实 DSH 会话身份');return String(exec.agent.id);}
  function tool(name,description,parameters,execute,timeoutMs=130000){
    return {name,description,parameters,timeoutMs,output:{schema:{type:'object'},render:(_a,v)=>[{type:'text',text:json(v)}]},execute:(args,exec)=>{if(['native_agents_dispatch','native_agents_send','native_agents_steer'].includes(name))requireNativeAccess(exec.agent.session);return execute(args,exec);}};
  }
  const memberSchema=object({key:str,backend:{type:'string',enum:BACKENDS,description:'按当前任务自行选择，能力可重叠且不设固定分工：keeygeen 是 CTF + 渗透通用型，适合需要 KeeYGeeN 原生 CTF 工具链或综合执行的任务；pentestgpt 与 pentestagent 均专注渗透、Web、Pwn 等，适合相应专项调查、执行或独立复核。PentestGPT 的 Supervisor/Executor 自动流程只有实际调用 run_pentest 后才算启动；PentestAgent 保留 terminal/MCP/RAG 能力。由 DSH 根据本任务判断是否及选谁。'},label:str,prompt:str,cwd:{type:'string',description:'仅填写已经存在的绝对目录；省略即自动新建隔离工作区，优先省略'},
    dependsOn:{type:'array',items:str},attachments:{type:'array',items:str},model:str,effort:str,timeoutMs:{type:'integer',minimum:1000,maximum:1800000}},
    ['key','backend','prompt']);
  const definitions=[
    ...workforceTools({workforce,tool,object,str,resources}),
    tool('native_agents_dispatch','创建真实原生 Agent 任务。每个 assignment 是独立实例与任务，可重复选择同一 backend；由 DSH 按当前任务编写 assignment 的 prompt 和验收目标，不存在预设分工。默认隔离工作目录。dependsOn 引用本批次 key，成功后才执行。只返回接受回执，必须 wait/result 核验完成。使用 attachments 显式传递已上传文件绝对路径。工具由当前会话拥有，无需猜 scopeId。',
      object({assignments:{type:'array',items:memberSchema,minItems:1,maxItems:8},parentRunId:str},['assignments']),
      (args,exec)=>runtime.dispatch(owner(exec),args)),
    tool('native_agents_list','列出当前会话拥有的所有原生任务，包括持久化终态、真实 PID、后端会话、模型与目录。与 DSH 内置 list_agents 不同，此工具专门列出原生后端任务。',
      object({}),async(_args,exec)=>{const owners=await nativeReadOwners(ctx,exec.agent);return {runs:owners.flatMap(id=>runtime.list(id)),instances:runtime.instances(owner(exec)),readableOwners:owners,mutationOwner:owner(exec)};}),
    tool('native_agents_send','向指定 run 对应的原生实例继续发送消息，复用会话。若该实例仍运行，则串行排队；不伪称已实时打断其当前模型调用。失败后的重试需显式调用本工具，并先检查副作用。',
      object({runId:str,message:str,attachments:{type:'array',items:str},model:str,effort:str},['runId','message']),
      (a,e)=>runtime.followup(owner(e),a.runId,a.message,{attachments:a.attachments||[],model:a.model,effort:a.effort})),
    tool('native_agents_escalate','把一个已停滞的原生任务按原 prompt、工作目录和附件用更强模型重派一次，生成新的 runId，不修改原任务。用于同一题连续两轮无新证据或同一假设三次失败；keeygeen 后端模型目录含 deepseek-v4-pro，其它后端请省略 model 以免使用不支持的模型名。',
      object({runId:str,model:str,effort:str,key:str},['runId']),
      (a,e)=>{const id=owner(e),r=runtime.own(id,a.runId),backend=r.backend;
        const key=a.key||((r.label||backend)+'-escalated');
        const assignment={key,backend,prompt:r.prompt,cwd:r.cwd,attachments:r.attachments||[],
          model:a.model||(backend==='keeygeen'?'deepseek-v4-pro':undefined),effort:a.effort||r.effort};
        const group=runtime.dispatch(id,{assignments:[assignment]});
        return {source:{runId:r.id,backend,label:r.label},escalated:group.runs?.[key]||group};}),
    tool('native_agents_steer','给正在运行的任务追加证据/纠正方向。不会创建下一轮；delivered表示进入收件箱，message_consumed表示加入下一步模型上下文，不证明采纳。CTF/PA在下一次请求接收，PG在外层SDK工具后钩子接收；本轮结束前未消费则显式send续接。',object({runId:str,message:str},['runId','message']),(a,e)=>runtime.steer(owner(e),a.runId,a.message)),
    tool('native_agents_wait','等待任务终态（最多 120 秒）。未结束会明确返回 settled=false，可继续等待。completed 表示本轮结束，结论仍需证据核验；paused 表示预算已用完、等待显式续接，不能当成解题成功。取消等待不会自动取消所有后台任务。',
      object({runIds:{type:'array',items:str,minItems:1},timeoutMs:{type:'integer',minimum:1,maximum:120000}},['runIds']),
      async(a,e)=>{const owners=await Promise.all(a.runIds.map(id=>nativeReadOwner(ctx,runtime,e.agent,id)));const groups=new Map();a.runIds.forEach((id,n)=>groups.set(owners[n],[...(groups.get(owners[n])||[]),id]));const values=await Promise.all([...groups].map(([id,ids])=>runtime.wait(id,ids,{timeoutMs:a.timeoutMs||25000,signal:e.signal})));return {runs:values.flatMap(v=>v.runs),settled:values.every(v=>v.settled)};}),
    tool('native_agents_result','读取最终或持续阶段结果，partial=true 表示尚非最终报告；取消后仍可读取阶段证据，不把 completed 当解题成功。超过本页的内容用 next 继续读取；原始文件路径可直接交给后续成员。',
      object({runId:str,offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:100000}},['runId']),
      async(a,e)=>runtime.result(await nativeReadOwner(ctx,runtime,e.agent,a.runId),a.runId,a)),
    tool('native_agents_events','按游标读取真实执行事件，默认读取工具、结果和状态，避免把逐字思考灌入协调者上下文。includeThinking=true 才包含思考流。网页面板与原始日志始终保留全部过程。hasMore=true 时继续读。',
      object({runId:str,after:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:1000},includeThinking:{type:'boolean'}},['runId']),
      async(a,e)=>runtime.events(await nativeReadOwner(ctx,runtime,e.agent,a.runId),a.runId,{...a,...a.includeThinking?{}:{kinds:['accepted','started','tool','tool_result','completed','paused','failed','failed_runtime','failed_dependency','invalid_output','cancelled','interrupted','blocked','cancel_requested','notice','protocol_error','stage_report','message_accepted','message_delivered','message_consumed','message_failed']}})),
    tool('native_agents_review','验收自己派出的原生任务并记录证据。accept表示人工/协调者已检查产物，不自动证明业务结论正确；rework用于补证据后继续原实例。',object({runId:str,disposition:{type:'string',enum:['accept','rework']},evidence:{type:'array',items:str,minItems:1},note:str},['runId','disposition','evidence']),(a,e)=>runtime.review(owner(e),a.runId,a)),
    tool('native_agents_release','释放已空闲的原生实例进程，保留历史、产物和instanceId；之后send可以冷启动复用。正在执行或排队的实例不允许释放。',object({instanceId:str},['instanceId']),(a,e)=>runtime.releaseInstance(owner(e),a.instanceId)),
    tool('native_subagents_send','按DSH子会话ID续聊或向自己的直接父Agent汇报。用于subagent返回的UUID；Teams具名队友用send_message(target=名字)。闲置子会话会被重新唤醒。',object({agentId:str,message:str},['agentId','message']),async(a,e)=>{
      const svc=ctx.get?.('subagents');if(!svc)throw new Error('当前未加载DSH子Agent服务');
      const signal=e.signal||new AbortController().signal;
      let result;
      try{result=await svc.sendMessage(e.agent,a.agentId,[{type:'text',text:a.message}],{signal});}
      catch(error){
        const cause=error.cause;console.error('[keeygeen-native] child resume diagnostic:',JSON.stringify({agentId:a.agentId,code:error.code||error.name,causeCode:cause?.code||cause?.name,cause:String(cause?.message||'').replace(/sk-[A-Za-z0-9_-]{16,}/g,'[REDACTED]').slice(0,600)}));
        if(error.code!=='NOT_RESUMABLE'||ctx.agents.get(a.agentId)||signal.aborted||!ctx.sessionController?.inspect)throw error;
        const observed=await ctx.sessionController.inspect(a.agentId,signal);
        const header=observed.header||observed.meta?.header||observed.meta;
        if(header?.parentSession!==e.agent.id||header?.origin!=='subagent')throw error;
        // Retry exactly one known pre-admission cold-materialization failure.
        try{result=await svc.sendMessage(e.agent,a.agentId,[{type:'text',text:a.message}],{signal});}
        catch(retry){throw Object.assign(new Error('子会话冷恢复失败；保留历史，需检查Session读取/容量。code='+(retry.code||'UNKNOWN')+' cause='+(retry.cause?.code||'UNAVAILABLE')),{code:retry.code||'SUBAGENT_RESUME_FAILED'});}
      }
      return {messageId:result,agentId:a.agentId,accepted:true,meaning:'已进入收件箱；未证明执行完成'};
    }),
    tool('native_team_cycle','管理持续主任务与DSH子Agent验收复用。start需要明确长任务目标；status列出成员/原生实例；review_child记录证据；release_child释放空闲成员；pause/complete收口。子任务完成不会自动结束主任务。',object({action:{type:'string',enum:['start','resume','status','pause','complete','review_child','release_child']},objective:str,maxRounds:{type:'integer',minimum:1,maximum:2048},childId:str,disposition:{type:'string',enum:['accept','rework']},evidence:{type:'array',items:str},note:str},['action']),async(a,e)=>{
      const agent=e.agent;
      if(a.action==='start')return cycles.start(agent,a);
      if(a.action==='resume')return cycles.resume(agent);
      if(a.action==='status')return cycles.status(agent);
      if(a.action==='pause')return cycles.stop(agent,'paused',a);
      if(a.action==='complete')return cycles.stop(agent,'complete',a);
      if(a.action==='review_child')return cycles.reviewChild(agent,a);
      if(a.action==='release_child')return cycles.releaseChild(agent,a.childId);
    }),
    tool('native_benchmark_verify','只读查询当前题目分值（平台提供 total_score/points 时）、真实Flag计数和容器状态；没有分值字段时返回 score=null，不猜测。可同时独立核实多Flag是否全部完成或提交前是否运行；凭证从环境或工作区私有env文件读取，不作为工具参数。此工具不调用start/submit/close/hint。',object({challengeId:str,envFile:{type:'string',description:'可选，当前工作区内的env文件绝对路径，包含BENCHMARK_TOKEN和BASE_URL；禁止在参数中粘贴凭证'},key:{type:'string',description:'可选，将平台回执同时写入自己的任务契约key'}},['challengeId']),async(a,e)=>{const result=await verifyChallenge({cwd:cwd(e.agent),envFile:a.envFile,challengeId:a.challengeId,signal:e.signal});if(a.key)result.contract=contracts.recordPlatform(owner(e),a.key,{...result.receipt,receipt:result.receipt,evidence:[result.source+' sha256:'+result.responseSha256]});return result;}),
    tool('native_task_contract','记录任务契约、资源、平台回执、比赛 flag 格式和提交门禁；不设 online/offline/verify 固定名额，status 返回 allocationUsage。submission profile/check/record 只维护状态并校验格式/重复/尝试次数，不发送 HTTP 提交。只检查调用方证据，不消费 Hint。',object({action:{type:'string',enum:['define','acquire','release','platform','pre_submit','submission','route','hypothesis','hint','ledger','progress','status']},key:{type:'string',description:'任务唯一key，除status外均必填；跨题目请创建新key'},values:{type:'object',description:'按action填写。submission 的 stage=profile/check/record/status：profile 保存 platformUrl/docsUrl/apiUrl/flagFormat/flagPatterns/flagExamples/attemptLimit/discoveredFrom/evidence；check 需要 challengeId/candidate（先发现比赛格式，否则明确 allowGeneric=true）；record 需要 ticketId/challengeId/outcome(accepted|rejected|submitted)/receipt/evidence；status 可按 challengeId 查询。其余：define=goal/worker/kind/deadlineMs/acceptance[]；acquire=challengeId/leaseId/containerRunning；release=challengeId/leaseId/receipt/evidence[]；platform=is_completed或correct_flag_count+total_flag_count、可选score/score_source/score_conflict、receipt、evidence[]；pre_submit=running/evidence[]；route=routeId/stage/ok/evidence[]/error；hypothesis=hypothesis/ok/evidence[]/error；hint=hintId/cost{amount,unit}/expectedBenefit/approved/evidence[]；ledger=facts[]/guesses[]/plan[]/note；progress=stuck/planValid/replan/nextAction/note。回执和evidence不能用SOLVED叙述代替。'}},['action']),async(a,e)=>{
      const id=owner(e),v=a.values||{};
      if(a.action==='define')return contracts.define(id,{...v,key:a.key});
      if(a.action==='acquire')return contracts.acquire(id,a.key,v);
      if(a.action==='release')return contracts.release(id,a.key,v);
      if(a.action==='platform')return contracts.recordPlatform(id,a.key,v);
      if(a.action==='pre_submit')return contracts.preSubmit(id,a.key,v);
      if(a.action==='submission'){
        const stage=String(v.stage||'status').toLowerCase();
        if(stage==='profile')return contracts.submissionProfile(id,a.key,v);
        if(stage==='check')return contracts.submissionCheck(id,a.key,v);
        if(stage==='record')return contracts.submissionRecord(id,a.key,v);
        if(stage==='status')return contracts.submissionStatus(id,a.key,{challengeId:v.challengeId});
        throw new Error('submission stage 必须是 profile/check/record/status');
      }
      if(a.action==='route')return contracts.routeCheck(id,a.key,v);
      if(a.action==='hypothesis')return contracts.recordHypothesis(id,a.key,v);
      if(a.action==='hint')return contracts.considerHint(id,a.key,v);
      if(a.action==='ledger')return contracts.recordLedger(id,a.key,v);
      if(a.action==='progress')return contracts.recordProgress(id,a.key,v);
      return contracts.status(id,{key:a.key});
    }),
    tool('native_agents_cancel','停止一个任务或当前会话全部任务。等待所管理 worker 退出，再报告取消；不会把取消请求已接受冒充进程已退出。',
      object({runId:str,groupId:str,all:{type:'boolean'}}),
      async(a,e)=>a.runId?{run:await runtime.cancel(owner(e),a.runId)}:a.all||a.groupId?{runs:await runtime.cancelAll(owner(e),a)}:Promise.reject(new Error('指定 runId、groupId 或 all=true')))
  ];
  async function register(agent){
    await registrations.get(agent.id)?.();registrations.delete(agent.id);
    const selected=preset(agent.session);
    if(!isCoord(selected))return;
    const scope=agent.ctx.inject(['tools'],child=>{for(const d of definitions){if(d.name.startsWith('workforce_')&&agent.session.header.origin==='subagent')continue;child.tools.register(d);}});
    const dispose=typeof scope==='function'?scope:()=>scope.dispose();
    registrations.set(agent.id,dispose);
  }
  ctx.on('agent/created',({agent})=>register(agent));
  ctx.on('agent-preset/selected',id=>{const a=ctx.agents.get(id);if(a)register(a);});
  for(const a of ctx.agents.list())await register(a);
  ctx.systemPrompt.section({name:'keeygeen:native-orchestration',order:950,interpolate:false,text:()=>{
    const a=ctx.agents.currentInitiator();if(!a||!isCoord(preset(a.session)))return '';
    return COORDINATOR_PROMPT;
  }});
  ctx.systemPrompt.context?.({name:'keeygeen:workforce-state',order:950,text:context=>{
    const a=context.agent||ctx.agents.currentInitiator?.();return a&&isCoord(preset(a.session))&&a.session.header.origin!=='subagent'?workforce.context(a):'';
  }});
  ctx.on('agent/request',async({agent},next)=>{
    const selected=await next();
    if(isCoord(preset(agent.session))||selected.provider===PROVIDER){
      const override=billingBlocked(agent.session)?coordinatorModels.selection:null;
      const routed=coordinatorModels.apply(override||selected,agent.session,defaultSelection());
      if(!routed)throw missingCoordinator();
      return routed;
    }
    return selected;
  },{prepend:true});
  ctx.inject(['connection'],webCtx=>webCtx.connection.fetch.register({path:'/api/keeyNative/action',methods:['POST'],requestBody:'buffered',fetch:async request=>{
    let message;
    try{
      message=await request.json();const a=message?.payload?.args||{};const id=String(a.sessionId||'');
      if(!ctx.sessions.get(id)){const resolved=await ctx.sessionController.resolveAgent(id);if(resolved.error)throw resolved.error;}
      session(id);
      let value;
      if(a.action==='settings'){value={...settings.list(id),runtime:BACKENDS.map(backend=>({backend,activeRuns:runtime.list(id).filter(r=>r.backend===backend&&!TERMINAL.has(r.status)).length,installed:fs.existsSync(BACKEND_PYTHONS[backend])}))};}
      else if(a.action==='saveSettings'){requireNativeAccess(session(id));value=settings.saveForSession(id,a.backend,a.values||{});}
      else if(a.action==='models'){requireNativeAccess(session(id));value=await settings.models(a.backend,a.values||{});}
      else if(a.action==='savePrompt'){requireNativeAccess(session(id));value=settings.savePrompt(a.values||{});}
      else if(a.action==='checkSettings'){requireNativeAccess(session(id));value=await settings.check(a.backend);}
      else if(a.action==='list')value={runs:runtime.list(id),preset:preset(session(id)),maxConcurrent:runtime.maxConcurrent,backends:BACKENDS};
      else if(a.action==='events')value=runtime.events(id,a.runId,a);
      else if(a.action==='result')value=runtime.result(id,a.runId,a);
      else if(a.action==='cancel')value=a.runId?{run:await runtime.cancel(id,a.runId)}:{runs:await runtime.cancelAll(id,a)};
      else if(a.action.startsWith('workforce_')){
        const resolved=await ctx.sessionController.resolveAgent(id);if(resolved.error)throw resolved.error;
        const agent=resolved.agent;if(!isCoord(preset(agent.session))||agent.session.header.origin==='subagent')throw new Error('只允许多Agent主会话');
        requireNativeAccess(agent.session);
        if(a.action==='workforce_create_session'){
          if(!a.cwd||!path.isAbsolute(a.cwd)||!fs.statSync(a.cwd).isDirectory())throw new Error('独立会话需要现有绝对工作目录');
          value=await ctx.sessionController.create({cwd:a.cwd,agentPreset:preset(agent.session)});
        }
        else if(a.action==='workforce_status')value=await workforce.status(agent);
        else if(a.action==='workforce_dispatch')value=await workforce.dispatch(agent,a);
        else if(a.action==='workforce_result')value=workforce.result(agent,a.taskId,a);
        else if(a.action==='workforce_review')value=await workforce.review(agent,a.taskId,a);
        else if(a.action==='workforce_send')value=await workforce.send(agent,a.taskId,a);
        else if(a.action==='workforce_cancel')value=await workforce.cancel(agent,a.taskId);
        else if(a.action==='workforce_finalize')value=await workforce.finalize(agent);
        else if(a.action==='workforce_instance'){const action=a.instanceAction||a.action;value=action==='acquire'?resources.acquire(agent.id,a):action==='status'?resources.status(agent.id):action==='note_yield'?resources.noteYield(agent.id,a.instanceId,a):resources.release(agent.id,a.instanceId,{reason:a.reason||action,platformStopConfirmed:action==='confirm_stop',evidence:a.evidence||[]});}
        else if(a.action==='workforce_policy'){const action=a.policyAction||a.action;value=action==='set_deadline'?workforce.setPolicy({competitionEndsAt:a.competitionEndsAt||null}):workforce.policy();}
        else throw new Error('未知统一调度操作');
      }
      else if(a.action==='send'){requireNativeAccess(session(id));value=runtime.followup(id,a.runId,a.message);}
      else throw new Error('未知操作');
      return Response.json({type:'server-response',rpcId:message.rpcId,result:{ok:true,value}});
    }catch(e){return Response.json({type:'server-response',rpcId:message?.rpcId||'',result:{ok:false,error:{code:"native/request-failed",message:e.message,details:{}}}});}
  }}));
  ctx.effect(()=>async()=>{await workforce.close();cycles.close();runtime.off('event',onNativeEvent);await Promise.all([...registrations.values()].map(dispose=>dispose()));registrations.clear();return runtime.dispose();});
}
