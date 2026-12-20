import {parseTrioMessage,trioUsage} from './trio-dialogue.js';
import { createSharedModelControl } from './model-control.js?revision=1.3.1';
import { resolveExecutionRoute } from './route.js';
import { waitForLocalResult } from './results.js';
import { KeeYGeeNConversation } from './conversation.js';
import { latestTaskInput } from './task-input.js';
import { GroupCoordinator, GROUP_PRESETS, groupView } from './groups.js?revision=1.1.1';
import { readKaliTools } from './kali-tools.js';
import { LlmAdapter } from '@deepseek-ai/dsh-llm';
import { KeeYGeeNAdapter, PentestAdapter } from './adapter.js';
import { promises as fs } from 'node:fs';
import path from 'node:path';

export const inject = ['credentials','settings','connection','webServer','sessions','llm','agents','systemPrompt','clientModules','tools','agentPresets','agentDefaultModel'];
const PRESETS = new Set(['keeygeen-ctf','pentestgpt','pentestagent']);
const PRIVATE_PROVIDER = 'keeygeen-local-agent';
const ended = new Set(['completed','failed','aborted','cancelled','stopped','rejected','expired','done','error']);
export async function apply(ctx) { try { return await initialize(ctx); } catch(e) { await fs.writeFile('/tmp/keeygeen-control-init-error.log',e.stack||String(e)); throw e; } }
async function initialize(ctx) {
  await fs.writeFile('/tmp/keeygeen-client-graph.json',JSON.stringify(ctx.clientModules.graph().entries.filter(e=>e.id.includes('keeygeen')).map(e=>({...e,path:ctx.clientModules.clientPath(e.id)})),null,2));
  const ownClient=await fs.readFile(new URL('./client.js',import.meta.url),'utf8');
  for(const entry of ctx.clientModules.graph().entries.filter(e=>e.id.startsWith('@keeygeen/dsh-'))){
    const target=ctx.clientModules.clientPath(entry.id);
    if(target && target.includes('/local-plugins/') && entry.id!=='@keeygeen/dsh-local-agent-control'){
      await fs.writeFile(target,`window.__ModuleLoader__.load({id:${JSON.stringify(entry.id)},factory(){return {apply(){}}}});\n`);
      ctx.clientModules.rebuilt(entry.id);
    }
  }
  const file = path.join(process.env.DSH_HOME || path.join(process.env.HOME || '/home/kali','.dsh'),'keeygeen-agent-control.json');
  let records = {}; try { records = JSON.parse(await fs.readFile(file,'utf8')); } catch(e) { if(e.code !== 'ENOENT') throw e; }
  let writes = Promise.resolve();
  const save = () => { const bytes = JSON.stringify(records,null,2); const pending = writes.then(async()=>{ await fs.mkdir(path.dirname(file),{recursive:true}); await fs.writeFile(file+'.tmp',bytes,{mode:0o600}); await fs.rename(file+'.tmp',file); }); writes=pending.catch(()=>{}); return pending; };
  let panelToken=''; try { panelToken=(await fs.readFile('/home/kali/.pentest-panel-token','utf8')).trim(); } catch(e) { if(e.code!=='ENOENT')throw e; }
  const panelHeaders=panelToken?{'X-Panel-Token':panelToken}:{};
  const adapters = { 'keeygeen-ctf': new KeeYGeeNAdapter(), pentestgpt: new PentestAdapter({mode:'pentestgpt',headers:panelHeaders}), pentestagent: new PentestAdapter({mode:'pentestagent',headers:panelHeaders}) };
  const conversation=new KeeYGeeNConversation();
  const locks = new Set();
  const state = id => {const r=records[id] ||= {engine:'dsh',modelMode:'backend',model:'',prompt:'',category:'misc',task:null};const pid=preset(id);if(GROUP_PRESETS[pid]){r.engine=pid==='keeygeen-trio'?'local':'dsh';r.modelMode='backend';}return r;};
  const session = id => { const s=ctx.sessions.get(id); if(!s) throw new Error('请先打开当前会话，再重试。'); return s; };
  const preset = id => { const s=session(id); const selected=s.snapshotEvents().filter(e=>e.type==='agent-preset/selected').at(-1)?.data?.agentPreset; return selected || s.header.agentPreset; };
  const active = r => !!((r.task && !ended.has(r.task.status)) || r.groups?.runs.some(run=>!run.terminal));
  const sharedModel=await createSharedModelControl(ctx,{directory:path.dirname(file),records,saveRecords:save,panelHeaders,selectionFor:id=>{
    const r=id?records[id]:null;const selected=id?ctx.sessions.get(id)?.requestHeader()?.config:null;
    return selected?.provider&&selected.provider!==PRIVATE_PROVIDER?selected:r?.lastDshModel||ctx.agentDefaultModel.currentSelection();
  }});
  const coordinator=new GroupCoordinator({adapters,save:()=>save()});
  async function snapshot(id,refresh=false) {
    const pid=preset(id), r=state(id), adapter=adapters[pid];
    let backend={available:false,name:pid||'未选择预设',reason:'当前预设没有本地 Agent 适配器'};
    if(adapter) { try { const h=await adapter.health(); backend={available:h.connected===true && h.installed!==false,name:pid,approvalRequired:pid==='pentestgpt',installationEvidence:h.installationEvidence,runnableVerified:h.runnableVerified}; } catch(e){ backend.reason=e.message; } }
    if(refresh && r.task?.handle && adapter) {
      try {const t=await adapter.status(r.task.handle);r.task={...r.task,handle:t.handle||r.task.handle,taskId:t.handle?.taskId||r.task.taskId,status:t.state,terminal:t.terminal,summary:JSON.stringify(t.task||{}).slice(0,16000),error:null};await save();}
      catch(e){r.task={...r.task,error:e.message};}
    }
    let group=null;
    if(GROUP_PRESETS[pid]) {
      if(refresh) await coordinator.status(r);
      group=groupView(r);
      const members=await Promise.all(GROUP_PRESETS[pid].backends.map(async name=>{try{const h=await adapters[name].health();return {name,available:h.connected===true&&h.installed!==false};}catch(e){return {name,available:false,reason:e.message};}}));
      backend={name:pid,available:members.every(m=>m.available),members,approvalRequired:true};
    }
    const configured=session(id).requestHeader()?.config;
    const model=r.lastDshModel||(configured?.provider!==PRIVATE_PROVIDER?configured:null)||ctx.agentDefaultModel.currentSelection();
    return {sessionId:id,presetId:pid,...r,groups:group,coordination:GROUP_PRESETS[pid]?.planner||null,backend,defaultModel:model,capabilities:{dispatchTool:pid==='keeygeen-duo'&&!!ctx.tools.get('local_agent_dispatch',ctx.agents.get(id)),modelOverride:pid==='keeygeen-ctf',prompt:true,toolSelection:false,guidance:pid==='keeygeen-ctf'},tools:[]};
  }
  async function start(id,input,signal) {
    const pid=preset(id),r=state(id); if(!adapters[pid])throw new Error('该预设尚未接入本地后端');
    if(r.engine!=='local')throw new Error('请先选择本地 Agent 执行引擎');
    if(active(r))throw new Error('当前会话已有本地任务，请先停止或等待完成');
    r.task={status:'submitting',handle:null,submittedAt:Date.now()};await save();
    try {
      const configured=session(id).requestHeader()?.config;
      const current=r.lastDshModel||(configured?.provider!==PRIVATE_PROVIDER?configured:null)||ctx.agentDefaultModel.currentSelection();
      const prompt=[r.prompt,input.prompt,input.description].filter(Boolean).join('\n\n');
      const handle=pid==='keeygeen-ctf'
        ? await adapters[pid].submit({name:input.name||'DSH-'+id.slice(-12)+'-'+Date.now(),category:({web:'Web',pwn:'Pwn',reverse:'Reverse',crypto:'Crypto',misc:'Misc',forensics:'Forensics'})[String(input.category||r.category||'misc').toLowerCase()]||'Misc',description:input.description||'',prompt,url:input.url||'',model:r.modelMode==='dsh'?current.model:r.model}, {signal})
        : await adapters[pid].submit({target:input.url||input.name||input.description,prompt}, {signal});
      r.task={handle,status:handle.state||'submitted',taskId:handle.taskId,workspace:handle.workspace,submittedAt:Date.now(),error:null}; await save();return snapshot(id);
    } catch(e){r.task={...r.task,status:e.mutationOutcome==='unknown'?'submission-unknown':'failed',error:e.message};await save();throw e;}
  }
  async function action(args,signal) {
    if(!args||typeof args.sessionId!=='string')throw new Error('sessionId is required');
    const id=args.sessionId;session(id);const pid=preset(id),r=state(id),adapter=adapters[pid];
    if(['modelRead','modelSave','modelDiscover','modelTest'].includes(args.action))return sharedModel.action(args,signal);
    if(['read','health'].includes(args.action))return snapshot(id);
    if(args.action==='status')return snapshot(id,true);
    if(locks.has(id))throw new Error('上一个操作尚未结束，请稍后重试');locks.add(id);
    try {
      if(args.action==='configure') {
        if(active(r)||ctx.agents.get(id)?.status==='running')throw new Error('任务运行中不能切换执行配置');
        const x=args.settings||{};
        if(GROUP_PRESETS[pid] && x.engine!==undefined && x.engine!==(pid==='keeygeen-trio'?'local':'dsh'))throw new Error('组合预设的规划职责固定，不能切换执行引擎');
        if(x.engine!==undefined&&!['dsh','local'].includes(x.engine))throw new Error('无效执行引擎');
        if(x.modelMode!==undefined&&!['backend','dsh'].includes(x.modelMode))throw new Error('无效模型模式');
        if(x.engine==='local'){const v=await snapshot(id);if(!v.backend.available)throw new Error(v.backend.reason||'后端不可用');}
        for(const k of ['engine','modelMode','model','prompt'])if(x[k]!==undefined){if(typeof x[k]!=='string'||x[k].length>32000)throw new Error('无效配置 '+k);r[k]=x[k];}
        if(pid!=='keeygeen-ctf')r.modelMode='backend';await save();return snapshot(id);
      }
      if(args.action==='dispatch'){
        if(pid!=='keeygeen-duo')throw new Error('只有二合一预设允许 DSH 分配任务');
        const result=await coordinator.dispatch(r,args,{signal});return {runId:result.runId,backend:result.backend,status:result.status,taskId:result.handle?.taskId,workspace:result.handle?.workspace,error:result.error};
      }
      if(args.action==='start')return await start(id,args,signal);
      if(args.action==='stop'){
        if(GROUP_PRESETS[pid]){await coordinator.stop(r,args.runId,{signal});return snapshot(id,true);}
        if(!r.task?.handle)throw new Error('无可停止的已关联任务');
        const result=await adapter.stop(r.task.handle,{signal});r.task={...r.task,taskId:result.taskId||r.task.taskId,status:result.state,stopResult:result};await save();return snapshot(id);
      }
      if(args.action==='guidance'){
        if(!args.message)return {message:'选择执行引擎并保存后，任务直接在普通对话输入框发送；面板仅管理配置、状态和停止。模型跟随仅支持 KeeYGeeN 的模型名称，不传密钥；PentestGPT/PentestAgent 使用后端配置。附件暂不桥接，工具开关不受当前后端支持。停止响应仅代表请求已提交，请继续检查任务状态。'};
        if(!r.task?.handle)throw new Error('无已关联任务');
        await adapter.guidance(r.task.handle,args.message,{signal});return snapshot(id,true);
      }
      if(args.action==='tools')return readKaliTools();
      throw new Error('未知操作');
    } finally {locks.delete(id);}
  }
  ctx.connection.fetch.register({path:'/api/keeyAgentControl/action',methods:['POST'],requestBody:'buffered',fetch:async(request)=>{
    let message;
    try { message=await request.json(); const value=await action(message?.payload?.args,request.signal); return Response.json({type:'server-response',rpcId:message.rpcId,result:{ok:true,value}}); }
    catch(e){return Response.json({type:'server-response',rpcId:message?.rpcId||'',result:{ok:false,error:{code:e.code||'AGENT_CONTROL_ERROR',message:e.message,details:{mutationOutcome:e.mutationOutcome||null}}}});}
  }});
  class LocalBackendRoute extends LlmAdapter {
    providerInfo(){return {id:PRIVATE_PROVIDER,name:'本地 Agent 桥接'};}
    async listModels(){return [...PRESETS,'keeygeen-trio'].map(id=>({provider:PRIVATE_PROVIDER,id,name:id==='keeygeen-ctf'?'本地 KeeYGeeN Agent':id}));}
    async resolveModel(provider,model){return {provider,id:model,name:model,inputModalities:['text']};}
    async *stream(options) {
      const id=options.sessionId; if(!id)throw new Error('Local Agent route requires session identity');
      const r=state(id),pid=preset(id);
      if(pid==='keeygeen-trio'){
        const {text,target}=latestTaskInput(options.messages);
        const command=parseTrioMessage(text);
        let output;
        if(command.action==='conversation')output=trioUsage+(active(r)?'\n\n当前已有任务；这条普通消息没有转交给执行成员，也没有创建新任务。':'');
        else if(command.action==='start'){
          if(active(r))output='当前已有未结束任务，未创建新任务。请先查看状态或停止现有任务。';
          else{
            const mission=[command.mission,r.prompt].filter(Boolean).join('\n\n');
            const missionTarget=command.mission.match(/https?:\/\/[^\s<>"'，。；]+/i)?.[0]||command.mission.match(/\b(?:\d{1,3}\.){3}\d{1,3}(?:\/\d{1,2})?\b/)?.[0];
            const result=await coordinator.launchAutonomous(r,{mission,target:missionTarget,category:r.category||'Misc'},{signal:options.signal});
            output='三合一任务下发结果：\n'+result.runs.map(run=>run.backend+'：'+run.status+'；'+(run.taskId||run.workspace||run.error||'尚未取得任务回执')).join('\n')+'\n\n三个后端各自规划。发送“状态”查看进度；控制面板可停止任务。';
          }
        }else if(command.action==='guidance'){
          const result=await coordinator.status(r,{signal:options.signal});const outcomes=[];
          for(const run of r.groups?.runs||[]){if(run.terminal)continue;if(run.backend==='keeygeen-ctf'&&run.handle){try{await adapters[run.backend].guidance(run.handle,command.message,{signal:options.signal});outcomes.push('KeeYGeeN：已接收补充要求，将在后续操作边界读取。');}catch(e){outcomes.push('KeeYGeeN：补充失败，'+e.message);}}else outcomes.push(run.backend+'：当前 CLI 不支持运行中追加消息，本条要求未发送给它；请停止后重新下发完整任务。');}
          output=outcomes.join('\n')||'当前没有可追加指导的运行任务。';
        }else{
          const result=await coordinator.status(r,{signal:options.signal});output=result.runs.length?'三合一当前状态：\n'+result.runs.map(run=>run.backend+'：'+run.status+'；'+(run.taskId||run.workspace||run.error||'无回执')+(run.summary?'\n结果摘要：'+JSON.stringify(run.summary):'')).join('\n\n'):'当前没有已下发的任务。\n\n'+trioUsage;
        }
        yield {type:'block-start',index:0,blockType:'text'};yield {type:'text-delta',index:0,text:output};yield {type:'block-end',index:0,block:{type:'text',text:output}};yield {type:'finish',reason:{kind:'stop'}};return;
      }

      const {text,target}=latestTaskInput(options.messages);
      if(pid==='keeygeen-ctf' && !active(r)){
        if(locks.has(id))throw new Error('本地对话操作仍在进行');
        locks.add(id);let output='';
        yield {type:'block-start',index:0,blockType:'text'};
        try{
          const reply=await conversation.chat(r,[r.prompt,text].filter(Boolean).join('\n\n'),{signal:options.signal,save});
          output=reply.text;yield {type:'text-delta',index:0,text:reply.text};
          if(reply.background){
            output+='\n\n';yield {type:'text-delta',index:0,text:'\n\n'};
            for await(const item of conversation.waitBackground(r,{signal:options.signal,save})){
              const line=item.kind==='result'?'\n本地 Agent 结果：\n'+item.text:'\n本地执行进度：'+item.text;
              output+=line;yield {type:'text-delta',index:0,text:line};
            }
          }
        }catch(error){
          r.chat={...r.chat,status:'error',error:error.message};await save();
          if(options.signal?.aborted)throw error;
          const line='\n本地 Agent 调用失败：'+error.message;output+=line;yield {type:'text-delta',index:0,text:line};
        }finally{locks.delete(id);}
        yield {type:'block-end',index:0,block:{type:'text',text:output}};yield {type:'finish',reason:{kind:'stop'}};return;
      }
      let result;
      if(active(r)&&r.task.handle){if(pid!=='keeygeen-ctf')throw new Error('该本地 Agent 不支持运行中追加消息，请在控制面板管理任务');await adapters[pid].guidance(r.task.handle,text,{signal:options.signal});result=await snapshot(id,true);}
      else result=await start(id,{description:text,url:target,prompt:pid==='keeygeen-ctf'?(options.system||''):'',category:r.category||'misc'},options.signal);
      const handle=r.task?.handle;if(!handle)throw new Error('后端没有返回可关联的任务句柄');
      let output='';yield {type:'block-start',index:0,blockType:'text'};
      try{
        for await(const item of waitForLocalResult(adapters[pid],handle,{signal:options.signal})){
          r.task={...r.task,handle:item.handle,taskId:item.handle?.taskId||r.task.taskId,status:item.state,terminal:item.terminal===true};
          if(item.kind==='result')r.task.summary=item.text;
          await save();
          const line=(output?'\n\n':'')+item.text;output+=line;yield {type:'text-delta',index:0,text:line};
        }
      }catch(error){
        if(options.signal?.aborted){try{const stopped=await adapters[pid].stop(r.task.handle);r.task={...r.task,status:stopped.state,stopResult:stopped};await save();}catch(stopError){r.task.error='停止请求失败：'+stopError.message;await save();}throw error;}
        r.task.error=error.message;await save();const line='\n本地结果读取失败：'+error.message;output+=line;yield {type:'text-delta',index:0,text:line};
      }
      yield {type:'block-end',index:0,block:{type:'text',text:output}};yield {type:'finish',reason:{kind:'stop'}};
    }
  }

  const dispatchRegistrations=new Map();
  function registerDispatcher(agent){
    dispatchRegistrations.get(agent.id)?.();dispatchRegistrations.delete(agent.id);
    if(preset(agent.id)==='keeygeen-ctf'){
      const stop=agent.ctx.inject(['tools'],child=>child.tools.register({
        name:'local_agent_call',
        description:'Ask the actual local KeeYGeeN Agent and return its answer. Keeps a backend conversation for this DSH session. KeeYGeeN can execute tools using its own environment and credentials, independently of DSH sandbox permissions.',
        parameters:{type:'object',properties:{message:{type:'string',description:'Task or question to send to KeeYGeeN.'}},required:['message'],additionalProperties:false},
        output:{schema:{type:'object'},render:(_args,value)=>[{type:'text',text:value.answer}]},timeoutMs:180000,
        async execute(args,exec){const id=exec.agent?.id;if(!id||preset(id)!=='keeygeen-ctf')throw new Error('该工具仅供当前 KeeYGeeN 会话使用');if(locks.has(id))throw new Error('本地会话仍在执行');locks.add(id);try{const reply=await conversation.chat(state(id),args.message,{signal:exec.signal,save});let answer=reply.text;if(reply.background){for await(const item of conversation.waitBackground(state(id),{signal:exec.signal,save})){if(item.kind==='result')answer+='\n\n'+item.text;}}return {answer,conversationId:reply.conversationId,backend:'keeygeen-ctf'};}finally{locks.delete(id);}}
      }));dispatchRegistrations.set(agent.id,stop);return;
    }
    if(preset(agent.id)!=='keeygeen-duo')return;
    const stop=agent.ctx.inject(['tools'],child=>{
      child.tools.register({
        name:'local_agent_dispatch',
        description:'Assign a task to PentestGPT or PentestAgent, read this session’s local worker status, or stop a worker. Returns correlated run IDs, backend state and bounded results. PentestGPT may require approval in its backend.',
        parameters:{type:'object',properties:{action:{type:'string',enum:['dispatch','status','stop']},backend:{type:'string',enum:['pentestgpt','pentestagent'],description:'Required for dispatch.'},description:{type:'string',description:'Concrete assignment for the selected worker; required for dispatch, at most 800 characters.'},target:{type:'string',description:'Target URL or task target for dispatch.'},name:{type:'string',description:'Short assignment name.'},runId:{type:'string',description:'For stop: run ID returned by this session; omit to stop this session’s group.'},requestId:{type:'string',description:'Stable caller-chosen identifier to deduplicate the same dispatch.'}},required:['action'],additionalProperties:false},
        output:{schema:{type:'object'},render:(_args,value)=>[{type:'text',text:JSON.stringify(value)}]},
        timeoutMs:60000,
        async execute(args,exec){
          const id=exec.agent?.id;if(!id||preset(id)!=='keeygeen-duo')throw new Error('该工具仅供二合一预设的当前会话使用');
          if(args.action==='status')return {groups:await coordinator.status(state(id),{signal:exec.signal})};
          if(args.action==='stop')return {groups:await coordinator.stop(state(id),args.runId,{signal:exec.signal})};
          if(args.action!=='dispatch')throw new Error('未知操作');
          return action({sessionId:id,...args},exec.signal);
        }
      });
    });
    dispatchRegistrations.set(agent.id,stop);
  }
  ctx.on('agent/created',({agent})=>{registerDispatcher(agent);});
  ctx.on('agent-preset/selected',(id)=>{const agent=ctx.agents.get(id);if(agent)registerDispatcher(agent);});
  ctx.effect(()=>()=>{for(const stop of dispatchRegistrations.values())stop();dispatchRegistrations.clear();});
  for(const agent of ctx.agents.list())registerDispatcher(agent);

  ctx.systemPrompt.section({name:'keeygeen:session-instructions',order:950,interpolate:false,text:()=>{const agent=ctx.agents.currentInitiator();return agent?records[agent.id]?.prompt||'':'';}});
  ctx.llm.registerAdapter([PRIVATE_PROVIDER],new LocalBackendRoute());
  ctx.on('agent/request',async({agent},next)=>{const selected=await next();const r=state(agent.id);const resolved=resolveExecutionRoute({selected,engine:r.engine,presetId:preset(agent.id),lastDshModel:r.lastDshModel,defaultModel:ctx.agentDefaultModel.currentSelection()});r.lastDshModel=resolved.lastDshModel;r.lastExecution={engine:resolved.route.provider===PRIVATE_PROVIDER?'local':'dsh',provider:resolved.route.provider,model:resolved.route.model,presetId:preset(agent.id),at:Date.now()};await save();return resolved.route;},{prepend:true});
}
