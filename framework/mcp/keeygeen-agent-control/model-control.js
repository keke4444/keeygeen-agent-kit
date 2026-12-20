import {SharedModelSettings} from './shared-model.js';
import {createSharedProxy} from './shared-proxy.js?revision=1.3.1';
import {promises as fs}from 'node:fs';import path from 'node:path';import {randomBytes}from 'node:crypto';

export async function createSharedModelControl(ctx,{directory,records,saveRecords,selectionFor,panelHeaders={}}){
 const bindingFile=path.join(directory,'keeygeen-shared-model-binding.json');let binding={};try{binding=JSON.parse(await fs.readFile(bindingFile,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
 const settings=new SharedModelSettings({file:path.join(directory,'keeygeen-shared-model.json'),credentials:{set:(ref,key)=>ctx.credentials.set(ref,key),resolve:async ref=>(await ctx.credentials.resolve(ref))?.value,describe:ref=>ctx.credentials.describe(ref)},resolveDsh:async()=>{
   const selected=selectionFor(binding.sessionId);
   if(!selected?.provider||selected.provider==='keeygeen-local-agent')throw new Error('请选择真实 DSH 模型，不能跟随本地桥接路由');
   const forms=ctx.settings.describe({redactSecrets:true});const profiles=forms.find(x=>x.ns==='llm-pi-ai')?.value?.providers||{};const profile=profiles[selected.provider];
   const info=await ctx.llm.resolveModelInfo(selected.provider,selected.model);
   let apiKey;if(profile?.apiKeyEnv)apiKey=(await ctx.credentials.resolve(profile.apiKeyEnv))?.value;
   return {provider:selected.provider,model:selected.model,baseURL:profile?.baseURL,protocol:profile?.api||'openai-responses',contextWindow:info.context?.contextWindow||128000,maxTokens:selected.maxTokens||info.defaultMaxTokens||8192,apiKey};
 }});
 const tokenFile=path.join(directory,'keeygeen-shared-proxy-token');let token;try{token=(await fs.readFile(tokenFile,'utf8')).trim();}catch(e){if(e.code!=='ENOENT')throw e;token=randomBytes(32).toString('hex');await fs.writeFile(tokenFile,token,{mode:0o600});}
 const proxy=await createSharedProxy({resolve:()=>settings.resolve(),llm:ctx.llm,port:3093,token});
 ctx.effect(()=>()=>proxy.close());
 let lastTest=null;
 const support={keeygeen:{supported:true,reason:'保存后重载到容器内统一代理；仅影响后续模型请求'},pentestgpt:{supported:false,reason:'等待后端每任务配置适配激活'},pentestagent:{supported:false,reason:'等待后端每任务配置适配激活'}};
 async function read(){
  try{const response=await fetch('http://127.0.0.1:8085/api/status',{headers:panelHeaders,signal:AbortSignal.timeout(3000)});if(response.ok){const j=await response.json();for(const name of ['pentestgpt','pentestagent'])support[name]={supported:j.shared_model_support?.version===1,reason:j.shared_model_support?.version===1?'新任务读取统一模型快照':'后端配置适配尚未激活'};}}catch{}
  return {...await settings.read(),support,lastTest,contextWindowEnforced:false,proxy:proxy.stats()};
 }
 const backupEnv=path.join(directory,'keeygeen-backend-model-original.env');
 async function preserveBackend(){try{await fs.copyFile('/home/kali/keeygcn/.env',backupEnv,1);await fs.chmod(backupEnv,0o600);}catch(e){if(e.code!=='EEXIST')throw e;}}
 async function restoreBackend(){
  const text=await fs.readFile(backupEnv,'utf8');const env={};for(const line of text.split('\n')){const m=line.match(/^([A-Z0-9_]+)=(.*)$/);if(m){let v=m[2].trim();if(v.startsWith('"')){try{v=JSON.parse(v);}catch{v=v.slice(1,-1);}}else if(v.startsWith("'"))v=v.slice(1,-1);env[m[1]]=v;}}
  const provider=env.MAIN_LLM_PROVIDER||'openai';const prefix=({deepseek:'DEEPSEEK',anthropic:'ANTHROPIC',siliconflow:'SILICONFLOW'})[provider]||'OPENAI';
  const r=await fetch('http://127.0.0.1:8000/api/model-names',{method:'POST',headers:{'Content-Type':'application/json','X-Requested-With':'XMLHttpRequest'},body:JSON.stringify({provider,base_url:env[prefix+'_BASE_URL']||'',api_key:env[prefix+'_API_KEY']||'',model:env[prefix+'_MODEL']||'',local_chat:env.LOCAL_CHAT||'0'}),signal:AbortSignal.timeout(15000)});if(!r.ok||!(await r.json()).ok)throw new Error('恢复后端配置失败，统一代理未关闭');
 }
 async function assertIdle(){
  const a=await fetch('http://127.0.0.1:8000/api/state',{signal:AbortSignal.timeout(5000)});if(!a.ok)throw new Error('无法确认后端是否空闲');const state=await a.json();
  if(state.tasks?.some(t=>['running','pending','queued','starting','paused'].includes(t.status)))throw new Error('KeeYGeeN 有未结束任务，请完成或停止后再改统一模型');
  const b=await fetch('http://127.0.0.1:8085/api/tasks',{headers:panelHeaders,signal:AbortSignal.timeout(5000)});if(!b.ok)throw new Error('无法确认 CLI 后端是否空闲');const list=await b.json();if(list.tasks?.some(t=>['running','pending_approval','queued','starting','pending','stopping'].includes(t.status)))throw new Error('本地 CLI 有运行或待批准任务，请结束后再改统一模型');
 }
 async function writeRuntime(){const resolved=await settings.resolve();const runtime={enabled:resolved.source!=='backend',baseURL:'http://127.0.0.1:3093/v1',apiKey:token,model:resolved.model,contextWindow:resolved.contextWindow,maxTokens:resolved.maxTokens};await fs.writeFile(path.join(directory,'keeygeen-shared-runtime.json'),JSON.stringify(runtime),{mode:0o600});return runtime;}
 async function applyKeeYGeeN(runtime){
  if(!runtime.enabled)return;
   await preserveBackend();
  const response=await fetch('http://127.0.0.1:8000/api/model-names',{method:'POST',headers:{'Content-Type':'application/json','X-Requested-With':'XMLHttpRequest'},body:JSON.stringify({provider:'openai',base_url:runtime.baseURL,api_key:runtime.apiKey,model:runtime.model,local_chat:'0'}),signal:AbortSignal.timeout(15000)});
  const result=await response.json();if(!response.ok||!result.ok)throw new Error('统一模型已保存，但 KeeYGeeN 运行时应用失败');
 }
 return {settings,proxy,support,async action(args,signal){
  if(args.action==='modelRead')return read();
  if(args.action==='modelDiscover'){if(args.settings?.source==='dsh')binding={sessionId:args.sessionId};const out=await settings.discover(args.settings,args.apiKey,{signal});if(!out.ok)throw new Error(out.message);return out;}
  if(args.action==='modelTest'){if(args.settings?.source==='dsh')binding={sessionId:args.sessionId};const out=await settings.test(args.settings,args.apiKey,{signal});lastTest={ok:out.ok,message:out.ok?out.output:out.message,at:Date.now()};return {...out,message:lastTest.message};}
  if(args.action==='modelSave'){
    if(['custom','local'].includes(args.settings?.source)&&(!Number.isSafeInteger(args.settings.contextWindow)||!Number.isSafeInteger(args.settings.maxTokens)))throw new Error('请填写上下文窗口和最大输出 Token（正整数）');
   await assertIdle();
    const old=await settings.stored();if(args.settings?.source==='backend'&&old.source!=='backend')await restoreBackend();
    binding={sessionId:args.sessionId};await fs.writeFile(bindingFile,JSON.stringify(binding),{mode:0o600});
   await settings.save(args.settings,args.apiKey);const runtime=await writeRuntime();await applyKeeYGeeN(runtime);return read();
  }
  throw new Error('未知模型操作');
 }};
}
