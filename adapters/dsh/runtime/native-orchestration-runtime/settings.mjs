import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {atomic,BACKENDS} from './runtime.mjs';
import {EFFORTS,normalizeModel,modelFields,effectiveEffort} from './model-config.mjs';
const exec=promisify(execFile);
const HOME = process.env.HOME || process.env.USERPROFILE || os.homedir();
const DEFAULT_PYTHON = process.env.PURGE_RUNTIME_PYTHON || path.join(HOME,'keeygcn','.venv','bin','python');
export const PROMPTS=[
 {id:'native',name:'原生默认',text:''},
 {id:'ctf',name:'CTF 证据驱动',text:'先整理事实与待验证假设。根据证据选择最有信息量的下一步；保存命令、输出和产物。已排除方向不要反复重试。只有实际验证成功才报告 Flag 或解法；失败说明证据和未解决点。'},
 {id:'verify',name:'独立复核',text:'独立检查前置结论与产物，不因其他 Agent 的说法而默认正确。优先用最小可复现实验验证，检查通过即停止，失败说明具体差异。'},
 {id:'concise',name:'简洁执行',text:'用中文简要说明计划与真实进展，优先完成具体任务；结果达标后立即结束，避免无关调查和重复验证。'},
 {id:'custom',name:'自定义',text:''}
];
export const PROTOCOLS=[{id:'openai-chat',name:'OpenAI Chat Completions'},{id:'openai-responses',name:'OpenAI Responses'},{id:'anthropic-messages',name:'Anthropic Messages'}];
export function supportedProtocols(backend){return backend==='pentestgpt'?PROTOCOLS.filter(p=>p.id==='anthropic-messages'):PROTOCOLS;}
const protocols={keeygeen:'openai-chat',pentestagent:'openai-chat',pentestgpt:'anthropic-messages'};
export function validateSettings(input,old={},prompts=PROMPTS){
 if(!BACKENDS.includes(input.backend))throw new Error('未知 Agent');
 const cfg={...old,...input,protocol:input.protocol||old.protocol||protocols[input.backend]};
 if(!supportedProtocols(cfg.backend).some(p=>p.id===cfg.protocol))throw new Error('当前原生后端不支持所选协议；PentestGPT 的 Claude SDK 需要 Anthropic Messages');
 if(typeof cfg.baseUrl!=='string'||!cfg.baseUrl.trim())throw new Error('请填写 Base URL');
 let url;try{url=new URL(cfg.baseUrl.trim());}catch{throw new Error('Base URL 格式不正确');}
 if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)throw new Error('Base URL 仅允许 HTTP(S)，不能包含账号、查询参数或片段');
 cfg.baseUrl=url.href.replace(/\/+$/,'');
 if(cfg.protocol.startsWith('openai-')&&!/\/v[0-9]+(?:beta)?$/.test(url.pathname.replace(/\/+$/,''))&&['','/'].includes(url.pathname))cfg.baseUrl+='/v1';
 if(typeof cfg.model!=='string'||!cfg.model.trim()||cfg.model.length>200||/[\r\n]/.test(cfg.model))throw new Error('请填写有效模型名');
 cfg.model=cfg.model.trim();
 if(!EFFORTS.includes(cfg.effort))throw new Error('思考强度不受支持');
 for(const [key,min,max] of [['contextWindow',4096,2097152],['maxOutputTokens',128,262144]])if(!Number.isInteger(cfg[key])||cfg[key]<min||cfg[key]>max)throw new Error(key+' 超出允许范围');
 if(cfg.maxOutputTokens+1024>=cfg.contextWindow)throw new Error('上下文须大于最大输出，并预留至少 1024 tokens');
 if(!prompts.some(p=>p.id===cfg.promptPreset))throw new Error('未知 Prompt 预设');
 if(typeof cfg.customPrompt!=='string'||cfg.customPrompt.length>32000)throw new Error('自定义 Prompt 最多 32000 字符');
 if(input.clearKey)cfg.apiKey='';
 else if(!Object.hasOwn(input,'apiKey')||input.apiKey==='')cfg.apiKey=old.apiKey||'';
 if(typeof cfg.apiKey!=='string'||cfg.apiKey.length>8192||/[\r\n]/.test(cfg.apiKey))throw new Error('API Key 格式不正确');
 cfg.name=String(cfg.name||({keeygeen:'KeeYGeeN',pentestgpt:'PentestGPT',pentestagent:'PentestAgent'}[cfg.backend])).trim();if(!cfg.name||cfg.name.length>80)throw new Error('连接名称需 1–80 字符');
 if(cfg.models!==undefined&&(!Array.isArray(cfg.models)||cfg.models.length>200))throw new Error('模型目录最多 200 项');
 const catalog=(cfg.models||[]).map(m=>normalizeModel(m,modelFields(cfg)));
 if(new Set(catalog.map(m=>m.id)).size!==catalog.length)throw new Error('模型目录 ID 重复');
 const active=normalizeModel({...catalog.find(m=>m.id===cfg.model),...modelFields(cfg)});
 cfg.models=[...catalog.filter(m=>m.id!==cfg.model),active];if(cfg.models.length>200)throw new Error('模型目录最多 200 项');
 cfg.modelName=active.name;cfg.reasoningEnabled=active.reasoningEnabled;cfg.reasoningMap=active.reasoningMap;
 return Object.fromEntries(['name','models','modelName','reasoningEnabled','reasoningMap','backend','protocol','baseUrl','apiKey','model','effort','contextWindow','maxOutputTokens','promptPreset','customPrompt'].map(k=>[k,cfg[k]]));
}
export function publicSettings(c){const {apiKey,...rest}=c;return {...rest,hasKey:!!apiKey};}
export function promptText(c,prompts=PROMPTS){return [(prompts.find(p=>p.id===c.promptPreset)?.text||''),c.customPrompt].filter(Boolean).join('\n\n');}
export function endpoint(c,route){const base=c.baseUrl.replace(/\/+$/,'');if(c.protocol==='anthropic-messages')return base+(base.endsWith('/v1')?'/':'/v1/')+route;return base+'/'+route;}
export class SettingsStore{
 constructor(directory,{defaults,fetchImpl=fetch}={}){this.directory=directory;this.file=path.join(directory,'backend-settings.json');this.fetch=fetchImpl;this.defaults=defaults;this.data=null;this.promptFile=path.join(directory,'session-prompts.json');this.libraryFile=path.join(directory,'prompt-library.json');this.sessions=fs.existsSync(this.promptFile)?JSON.parse(fs.readFileSync(this.promptFile,'utf8')):{};this.library=fs.existsSync(this.libraryFile)?JSON.parse(fs.readFileSync(this.libraryFile,'utf8')):[];this.status={};this.inflight=new Map();}
 async init(){
  if(this.data)return;
  if(fs.existsSync(this.file)){this.data=JSON.parse(fs.readFileSync(this.file,'utf8'));return;}
  let defaults=this.defaults;
  if(!defaults){const r=await exec(DEFAULT_PYTHON,['/opt/keeygeen-cli/src/keeygeen_workbench/native_worker_launcher.py','--export-settings'],{timeout:12000,maxBuffer:65536});defaults=JSON.parse(r.stdout);}
  this.data={version:1,backends:{}};
  for(const backend of BACKENDS)this.commit(validateSettings({...defaults,backend,baseUrl:backend==='pentestgpt'?defaults.baseUrl.replace(/\/v1$/,''):defaults.baseUrl,promptPreset:'native',customPrompt:''},{}));
 }
 commit(cfg){const revision=crypto.randomUUID();const snapshot=path.join(this.directory,'settings',cfg.backend,revision+'.json');const value={...cfg,revision,updatedAt:Date.now()};atomic(snapshot,{...value,systemPrompt:promptText(value,this.prompts())});this.data.backends[cfg.backend]={...value,snapshot};atomic(this.file,this.data);return value;}
 get(backend){const c=this.data.backends[backend];if(!c)throw new Error('未知 Agent');return {...c,...validateSettings(c,c,this.prompts())};}
 prompts(){return [...PROMPTS,...this.library];}
 sessionKey(owner){if(typeof owner!=='string'||!owner)throw new Error('缺少会话身份');return crypto.createHash('sha256').update(owner).digest('hex');}
 getForSession(backend,owner){
  const base=this.get(backend),key=this.sessionKey(owner),p=this.sessions[key]?.[backend];
  const chosen=p||{promptPreset:base.promptPreset,customPrompt:base.customPrompt,promptRevision:'legacy'};
  const cfg={...base,...chosen,connectionRevision:base.revision,revision:base.revision+':'+chosen.promptRevision};
  const selected=this.prompts().find(x=>x.id===cfg.promptPreset);
  cfg.systemPrompt=promptText(cfg,this.prompts());cfg.promptName=selected?.name||cfg.promptPreset;
  cfg.snapshot=path.join(this.directory,'settings','sessions',key,backend,crypto.createHash('sha256').update(cfg.revision).digest('hex')+'.json');
  if(!fs.existsSync(cfg.snapshot))atomic(cfg.snapshot,cfg);
  return cfg;
 }
 list(owner){return {configs:BACKENDS.map(b=>{const {snapshot,systemPrompt,...c}=owner?this.getForSession(b,owner):this.get(b);return {...publicSettings(c),check:this.status[b]||null,protocols:supportedProtocols(b)};}),prompts:this.prompts()};}
 saveForSession(owner,backend,values){
  const current=this.getForSession(backend,owner),old=this.get(backend);
  if(values.expectedRevision!==current.revision)throw new Error('配置已被另一页面修改，请重新加载后再保存');
  const cfg=validateSettings({...values,backend},current,this.prompts());
  const baseCfg={...cfg,promptPreset:old.promptPreset,customPrompt:old.customPrompt};
  if(Object.keys(baseCfg).some(k=>JSON.stringify(baseCfg[k])!==JSON.stringify(old[k]))){this.commit(baseCfg);delete this.status[backend];}
  const key=this.sessionKey(owner);this.sessions[key]||={};
  this.sessions[key][backend]={promptPreset:cfg.promptPreset,customPrompt:cfg.customPrompt,promptRevision:crypto.randomUUID(),updatedAt:Date.now()};
  atomic(this.promptFile,this.sessions);
  const {snapshot,systemPrompt,...publicCfg}=this.getForSession(backend,owner);
  return {...publicSettings(publicCfg),protocols:supportedProtocols(backend)};
 }
 savePrompt({name,text}){
  name=String(name||'').trim();text=String(text||'').trim();
  if(!name||name.length>80||!text||text.length>32000)throw new Error('预设名称需 1–80 字符，正文需 1–32000 字符');
  if(this.prompts().some(p=>p.name===name))throw new Error('已有同名预设，请使用其他名称');
  const item={id:'saved-'+crypto.randomUUID(),name,text,createdAt:Date.now()};this.library.push(item);atomic(this.libraryFile,this.library);return item;
 }
 async models(backend,values={}){
  const old=this.get(backend),cfg=validateSettings({...old,...values,backend,model:values.model?.trim()||old.model},old,this.prompts());
  if(!cfg.apiKey)throw new Error('请先填写 API Key');
  try{
   const headers=cfg.protocol==='anthropic-messages'?{'x-api-key':cfg.apiKey,'anthropic-version':'2023-06-01'}:{Authorization:'Bearer '+cfg.apiKey};
   const all=[];let after='';
   for(let page=0;page<10;page++){
    const url=new URL(endpoint(cfg,'models'));if(after)url.searchParams.set('after_id',after);
    const response=await this.fetch(url.href,{headers,signal:AbortSignal.timeout(15000),redirect:'error'});
    const raw=await response.text();if(raw.length>4*1024*1024)throw new Error('模型列表过大');
    let body;try{body=JSON.parse(raw);}catch{throw new Error('模型列表不是 JSON，HTTP '+response.status);}
    if(!response.ok||body.error)throw new Error('HTTP '+response.status+' · '+(body.error?.message||'服务商未提供模型列表，可手动填写'));
    const rows=Array.isArray(body.data)?body.data:Array.isArray(body.models)?body.models:null;
    if(!rows)throw new Error('接口未返回模型列表，可手动填写');
    for(const row of rows){const id=typeof row==='string'?row:row.id;if(typeof id==='string'&&id.length&&id.length<=200)all.push({id,name:row.display_name||row.name||id});}
    if(!body.has_more)break;if(!body.last_id||body.last_id===after)throw new Error('模型分页游标无效');after=body.last_id;
    if(page===9)throw new Error('模型列表超过 10 页，请手动填写模型名');
   }
   const models=[...new Map(all.map(x=>[x.id,x])).values()].sort((a,b)=>a.id.localeCompare(b.id));
   return {models,fetchedAt:Date.now(),protocol:cfg.protocol};
  }catch(e){throw new Error(this.scrub(e.name==='TimeoutError'?'获取模型超过 15 秒':e.message,cfg));}
 }
 save(backend,values){const old=this.get(backend);if(values.expectedRevision!==old.revision)throw new Error('配置已被另一页面修改，请重新加载后再保存');const cfg=validateSettings({...values,backend},old,this.prompts());const committed=this.commit(cfg);delete this.status[backend];return publicSettings(committed);}
 scrub(value,c){let s=String(value);if(c.apiKey)s=s.replaceAll(c.apiKey,'[已隐藏Key]');return s.replace(/sk-[A-Za-z0-9_-]{20,}/g,'[已隐藏Key]');}
 async check(backend){
  if(this.inflight.has(backend))return this.inflight.get(backend);
  const task=this.probe(backend).finally(()=>this.inflight.delete(backend));this.inflight.set(backend,task);return task;
 }
 async probe(backend){
  const c={...this.get(backend)},started=Date.now(),effort=effectiveEffort(c);let state;
  try{
   if(!c.apiKey)throw new Error('尚未配置 API Key');
   const anthropic=c.protocol==='anthropic-messages';
   const responses=c.protocol==='openai-responses';
   const body=responses?{model:c.model,input:'Only reply OK.',max_output_tokens:256}:{model:c.model,messages:[{role:'user',content:'Only reply OK.'}],max_tokens:256};
   if(!anthropic&&!responses&&effort&&effort!=='none'){body.reasoning_effort=effort;if(/deepseek/i.test(c.model))body.thinking={type:'enabled'};}
   if(anthropic&&effort&&effort!=='none'){body.thinking={type:'adaptive'};body.output_config={effort};}
   if(responses&&effort&&effort!=='none')body.reasoning={effort};
   if(effort==='none'){if(anthropic)body.thinking={type:'disabled'};else if(responses)body.reasoning={effort:'none'};else if(/deepseek/i.test(c.model))body.thinking={type:'disabled'};else body.reasoning_effort='none';}
   const headers=anthropic?{'x-api-key':c.apiKey,'anthropic-version':'2023-06-01'}:{Authorization:'Bearer '+c.apiKey};
   const response=await this.fetch(endpoint(c,anthropic?'messages':responses?'responses':'chat/completions'),{method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(25000),redirect:'error'});
   const raw=await response.text();let data;try{data=JSON.parse(raw);}catch{throw new Error('接口未返回 JSON，HTTP '+response.status);}
   if(!response.ok||data.error)throw new Error('HTTP '+response.status+' · '+(data.error?.message||data.message||'模型请求失败'));
   const valid=anthropic?Array.isArray(data.content)&&data.content.length>0:responses?Array.isArray(data.output)&&data.output.length>0:!!data.choices?.length;
   if(!valid)throw new Error('接口响应缺少模型输出字段');
   state={ok:true,revision:c.revision,checkedAt:Date.now(),latencyMs:Date.now()-started,httpStatus:response.status,model:data.model||c.model,message:'模型接口已响应；此检测不代表全部 Agent 工具已验收'};
  }catch(e){state={ok:false,revision:c.revision,checkedAt:Date.now(),latencyMs:Date.now()-started,message:this.scrub(e.name==='TimeoutError'?'模型检测超过 25 秒':e.message,c).slice(0,1200)};}
  this.status[backend]=state;return state;
 }
}
