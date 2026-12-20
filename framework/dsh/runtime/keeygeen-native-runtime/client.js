window.__ModuleLoader__.load({
 id:'@keeygeen/dsh-native-runtime',
 factory(require){
  const React=require('react'),h=React.createElement;
  const terminal=new Set(['completed','paused','failed','failed_runtime','failed_dependency','invalid_output','cancelled','interrupted','blocked']);
  const names={keeygeen:'KeeYGeeN CTF Agent',pentestgpt:'PentestGPT',pentestagent:'PentestAgent'};
  const labels={queued:'排队',starting:'启动中',running:'执行中',completed:'本轮完成',paused:'待续接',failed:'失败',failed_runtime:'运行失败',failed_dependency:'依赖不可用',invalid_output:'非法模型输出',cancelling:'停止中',cancelled:'已取消',interrupted:'重启中断',blocked:'依赖失败'};
  const css='.kgn{color:inherit;font:inherit;min-width:0}.kgn.settings{padding:18px 18px 170px;max-width:980px;margin:auto}.kgn button,.kgn input,.kgn textarea,.kgn select{font:inherit;color:inherit}.kgn button{padding:6px 12px;margin:4px 6px 4px 0;border:1px solid #64748b;border-radius:6px;background:transparent;cursor:pointer}.kgn button[aria-pressed=true]{border-color:#38bdf8;color:#7dd3fc}.kgn :is(button,input,textarea,select):focus-visible{outline:2px solid #38bdf8;outline-offset:2px}.kgn button:disabled{opacity:.45;cursor:default}.kgn article{border:1px solid #475569;padding:12px;margin:10px 0;border-radius:8px}.kgn pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;margin:8px 0;user-select:text}.kgn .muted{opacity:.72;font-size:.9em}.kgn .error{color:#fca5a5}.kgn .success{color:#86efac}.kgn .thinking{color:#c4b5fd}.kgn .tool{color:#67e8f9}.kgn input,.kgn textarea,.kgn select{display:block;box-sizing:border-box;width:100%;background:#1b1e24;padding:9px;border:1px solid #64748b;border-radius:5px;margin-top:6px}.kgn textarea{min-height:90px;resize:vertical}.kgn details{margin:8px 0}.kgn summary{cursor:pointer;overflow-wrap:anywhere}.kgn .grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.kgn .wide{grid-column:1/-1}.kgn label{display:block}.kgn .keyclear{display:flex;align-items:center;gap:8px}.kgn .keyclear input{width:auto;margin:0}.kgn fieldset{border:1px solid #475569;border-radius:8px;padding:16px;margin:18px 0;min-width:0}.kgn legend{padding:0 8px;font-weight:600}.kgn .model-heading{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin:12px 0}.kgn .reasoning-grid{display:grid;grid-template-columns:minmax(75px,.45fr) minmax(0,1fr);gap:10px 16px;align-items:center}.kgn .reasoning-grid input{margin:0}.kgn .tier-label{border:1px solid #475569;border-radius:6px;padding:9px}.kgn .model-params{background:rgba(148,163,184,.04)}.kgn .actions{margin-top:18px}.kgn .child{border-left:3px solid #38bdf8;padding-left:12px;margin:12px 0}.kgn code{overflow-wrap:anywhere}.kgn .event{border-left:2px solid #475569;padding-left:9px}@media(max-width:650px){.kgn .grid{grid-template-columns:1fr}}';
  function printable(e){if(e.kind==='accepted')return '任务已接受，等待运行。';if(e.kind==='started')return 'Agent 已启动 · '+(e.model||'')+' · PID '+e.pid;if(e.kind==='completed')return '本轮完成，结果已保存。';if(e.kind==='paused')return '本轮预算已用完，阶段结果已保存。可在当前对话继续，沿用同一实例和历史。';if(e.kind==='invalid_output')return '模型输出未通过工具流协议校验（DSML/截断工具调用/空结果），本轮不能计为完成。';if(e.kind==='failed_runtime')return e.error||'运行失败。';if(e.kind==='failed_dependency')return e.error||'执行器依赖不可用。';if(e.kind==='cancel_requested')return '正在停止 Agent，等待进程退出。';if(e.kind==='cancelled')return e.error||'Agent 已停止，历史保留。';if(e.kind==='thinking')return e.text||'';if(e.kind==='tool')return e.name+'\n'+JSON.stringify(e.arguments||{},null,2);if(e.kind==='tool_result')return e.name+'\n'+(typeof e.result==='string'?e.result:JSON.stringify(e.result,null,2));return e.text||e.error||JSON.stringify(e,null,2);}
  function decode(block){try{return JSON.parse((block.content||[]).filter(v=>v.type==='text').map(v=>v.text).join('\n'));}catch{return null;}}
  return {inject:['slots','connection'],apply(ctx){
   async function call(sessionId,action,args={}){const r=await ctx.connection.rpc.call('/api','keeyNative/action',{args:{sessionId,action,...args}});if(!r?.ok)throw new Error(r?.error?.message||'请求失败');return r.value;}
   function Events({sessionId,run}){
    const [events,setEvents]=React.useState([]),[result,setResult]=React.useState(''),[error,setError]=React.useState(''),[paused,setPaused]=React.useState(false),[busy,setBusy]=React.useState(false);
    const cursor=React.useRef(0),offset=React.useRef(0);
    React.useEffect(()=>{setEvents([]);setResult('');cursor.current=0;offset.current=0;},[run.id,sessionId]);
    React.useEffect(()=>{
     if(paused)return;let live=true,timer;
     async function tick(){try{
       const v=await call(sessionId,'events',{runId:run.id,after:cursor.current,limit:200});if(!live)return;cursor.current=v.next;
       if(v.events.length)setEvents(old=>{const out=[...old];for(const e of v.events){const last=out.at(-1);if(e.kind==='thinking'&&e.delta&&last?.kind==='thinking'&&last.delta)out[out.length-1]={...last,text:last.text+e.text,endSeq:e.seq};else if(!['usage','checkpoint','state','child_event'].includes(e.kind))out.push(e);}return out;});
       if(terminal.has(v.status)&&!v.hasMore){const r=await call(sessionId,'result',{runId:run.id,offset:offset.current,limit:24000});if(!live)return;offset.current=r.next;if(r.text)setResult(x=>x+r.text);if(!r.hasMore)return;}
       if(live)timer=setTimeout(tick,v.hasMore?50:1200);
     }catch(e){if(live)setError(e.message);}}
     void tick();return()=>{live=false;clearTimeout(timer);};
    },[sessionId,run.id,paused]);
    async function download(){setBusy(true);try{let after=0,parts=[],p;do{p=await call(sessionId,'events',{runId:run.id,after,limit:1000});parts.push(...p.events.map(e=>JSON.stringify(e)+'\n'));after=p.next;}while(p.hasMore);let offset=0;parts.push('\n=== RESULT ===\n');do{p=await call(sessionId,'result',{runId:run.id,offset,limit:100000});parts.push(p.text);offset=p.next;}while(p.hasMore);const url=URL.createObjectURL(new Blob(parts,{type:'text/plain;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download='keeygeen-'+run.id+'.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);}catch(e){setError(e.message);}finally{setBusy(false);}}
    return h('div',null,h('button',{onClick:()=>setPaused(v=>!v),'aria-pressed':paused},paused?'继续接收':'暂停更新以阅读'),h('button',{onClick:download,disabled:busy},'导出全部过程'),error&&h('p',{role:'alert',className:'error'},error),events.map(e=>h('details',{key:e.seq,className:'event '+(e.kind==='thinking'?'thinking':e.kind.startsWith('tool')?'tool':''),open:true},h('summary',null,(e.kind==='thinking'?'思考':e.kind==='tool'?'工具调用':e.kind==='tool_result'?'工具结果':labels[e.kind]||'进度')+(e.name?' · '+e.name:'')),h('pre',null,printable(e)))),result&&h('div',null,h('strong',null,'Agent 结果'),h('pre',null,result)));
   }
   function Child({sessionId,run,onChange}){
    const [open,setOpen]=React.useState(true),[busy,setBusy]=React.useState(false),[error,setError]=React.useState('');
    async function stop(){setBusy(true);try{await call(sessionId,'cancel',{runId:run.id});onChange();}catch(e){setError(e.message);}finally{setBusy(false);}}
    return h('article',{className:'child','aria-label':'Agent '+run.label},h('strong',{role:'status'},run.label+' · '+(names[run.backend]||run.backend)+' · '+(labels[run.status]||run.status)),
     h('p',{className:'muted'},'实例 '+run.instanceId.slice(0,8)+' · '+(run.actualModel||'等待模型')+' · PID '+(run.workerPid||'待启动')),
     h('p',{className:'muted'},run.cwd),h('details',null,h('summary',null,'本轮 Prompt · '+(typeof run.systemPrompt==='string'?(run.promptName||run.promptPreset||'原生默认'):'历史内容未记录')),h('p',{className:'muted'},'原生系统规则 + 本聊天预设/补充 + 本轮任务；其他聊天的 Prompt 不会加入。'),h('pre',null,typeof run.systemPrompt==='string'?(run.systemPrompt||'无补充 Prompt；使用原生默认规则。'):'旧任务未保存完整 Prompt 快照，无法据此确认当时的补充内容。')),run.error&&h('p',{className:'error'},run.error),error&&h('p',{role:'alert',className:'error'},error),
     h('button',{onClick:()=>setOpen(x=>!x),'aria-expanded':open},open?'收起过程':'展开过程'),!terminal.has(run.status)&&h('button',{onClick:stop,disabled:busy},'停止此 Agent'),open&&h(Events,{sessionId,run}));
   }
   function NativeTool({sessionId,toolName,block,phase,inspect}){
    const parsed=decode(block),dispatched=toolName==='native_agents_dispatch',followup=toolName==='native_agents_send';
    const ids=parsed?(dispatched?Object.values(parsed.runs||{}).map(r=>r.id):followup&&parsed.id?[parsed.id]:[]):[];
    const identity=ids.join(','),[runs,setRuns]=React.useState([]),[error,setError]=React.useState(''),[tick,setTick]=React.useState(0);
    React.useEffect(()=>{if(!identity)return;let live=true,timer;async function refresh(){try{const v=await call(sessionId,'list');if(!live)return;const included=new Set(ids);let changed=true;while(changed){changed=false;for(const r of v.runs)if(included.has(r.parentRunId)&&!included.has(r.id)){included.add(r.id);changed=true;}}const found=v.runs.filter(r=>included.has(r.id)).sort((a,b)=>a.createdAt-b.createdAt);setRuns(found);if(found.some(r=>!terminal.has(r.status)))timer=setTimeout(refresh,1500);}catch(e){if(live)setError(e.message);}}void refresh();return()=>{live=false;clearTimeout(timer);};},[sessionId,identity,tick]);
    if(!dispatched&&!followup)return h('details',{className:'kgn'},h('style',null,css),h('summary',null,{'native_agents_wait':'等待子 Agent','native_agents_result':'读取 Agent 结果','native_agents_list':'查看 Agent 状态','native_agents_events':'读取 Agent 过程','native_agents_cancel':'停止 Agent'}[toolName]+' · '+(phase==='result'?'已返回':'处理中')),h('pre',null,parsed?JSON.stringify(parsed,null,2):(block.argsRaw||'')));
    return h('section',{className:'kgn','aria-label':'对话内子 Agent'},h('style',null,css),h('strong',null,(followup?'继续原 Agent':'子 Agent 协作')+(ids.length?' · '+ids.length+' 个实例':'')),error&&h('p',{role:'alert',className:'error'},error),!ids.length&&h('p',null,phase==='result'?(block.content||[]).map(c=>c.text||'').join('\n'):'正在创建真实实例…'),runs.map(r=>h('div',{key:r.id,style:{marginLeft:ids.includes(r.id)?0:16}},h(Child,{sessionId,run:r,onChange:()=>setTick(x=>x+1)}))),inspect&&h('button',{onClick:inspect},'查看调用记录'));
   }
   const tiers=['off','low','medium','high','xhigh','max'];
   const mappingDefaults={off:'',low:'low',medium:'medium',high:'high',xhigh:'xhigh',max:'max'};
   function modelProfile(d){return {id:d.model,name:d.modelName||d.model,effort:d.effort,contextWindow:d.contextWindow,maxOutputTokens:d.maxOutputTokens,reasoningEnabled:d.reasoningEnabled!==false,reasoningMap:{...mappingDefaults,...d.reasoningMap}};}
   function stashModel(d){return [...(d.models||[]).filter(m=>m.id!==d.model),modelProfile(d)];}
   function switchModel(d,id){
    id=id.trim();if(!id||id===d.model)return d;
    const models=stashModel(d),m=models.find(m=>m.id===id)||{...modelProfile(d),id,name:id};
    return {...d,model:id,modelName:m.name,effort:m.effort||d.effort,contextWindow:m.contextWindow,maxOutputTokens:m.maxOutputTokens,reasoningEnabled:m.reasoningEnabled,reasoningMap:{...mappingDefaults,...m.reasoningMap},models:models.some(m=>m.id===id)?models:[...models,m]};
   }
   function Settings({sessionId}){
    const uid=React.useId(),[data,setData]=React.useState(null),[drafts,setDrafts]=React.useState({}),[backend,setBackend]=React.useState('keeygeen');
    const [busy,setBusy]=React.useState(false),[error,setError]=React.useState(''),[notice,setNotice]=React.useState(''),[presetName,setPresetName]=React.useState(''),[modelQuery,setModelQuery]=React.useState('');
    const generation=React.useRef(0),alive=React.useRef(true);
    React.useEffect(()=>{alive.current=true;return()=>{alive.current=false;generation.current++;};},[]);
    React.useEffect(()=>{let live=true;generation.current++;setData(null);setDrafts({});setNotice('');setError('');call(sessionId,'settings').then(v=>{if(live){setData(v);setDrafts(Object.fromEntries(v.configs.map(c=>[c.backend,{...c,apiKey:'',clearKey:false}])));}}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[sessionId]);
    const current=data?.configs.find(c=>c.backend===backend),draft=drafts[backend],state=data?.runtime.find(c=>c.backend===backend);
    React.useEffect(()=>{setModelQuery(draft?.model||'');},[backend,draft?.model,sessionId]);
    function update(fn){generation.current++;setDrafts(old=>({...old,[backend]:fn(old[backend])}));setNotice('');}
    function field(k,v){update(d=>({...d,[k]:v}));}
    function chooseModel(value){const id=value.trim();if(!id)return;update(d=>switchModel(d,id));setModelQuery(id);}
    function mapping(level,value){update(d=>({...d,reasoningMap:{...mappingDefaults,...d.reasoningMap,[level]:value}}));}
    function valid(g){return alive.current&&generation.current===g;}
    function values(){const d=switchModel(draft,modelQuery);return {...d,models:stashModel(d)};}
    async function save(check){if(!modelQuery.trim()){setError('请填写或选择模型 ID');return;}const g=generation.current;setBusy(true);setError('');setNotice('');try{
     const next=await call(sessionId,'saveSettings',{backend,values:{...values(),expectedRevision:current.revision}});if(!valid(g))return;
     setData(old=>({...old,configs:old.configs.map(c=>c.backend===backend?next:c)}));setDrafts(old=>({...old,[backend]:{...next,apiKey:'',clearKey:false}}));
     setNotice('已保存连接和模型目录；Prompt 仅在本聊天生效。正在运行的任务保持原配置。');if(check)await probe();
    }catch(e){if(valid(g))setError(e.message);}finally{if(alive.current)setBusy(false);}}
    async function probe(){const g=generation.current;setBusy(true);setError('');try{const check=await call(sessionId,'checkSettings',{backend});if(valid(g))setData(old=>({...old,configs:old.configs.map(c=>c.backend===backend?{...c,check}:c)}));}catch(e){if(valid(g))setError(e.message);}finally{if(alive.current)setBusy(false);}}
    async function fetchModels(){const g=generation.current;setBusy(true);setError('');setNotice('');try{const result=await call(sessionId,'models',{backend,values:values()});if(!valid(g))return;if(new Set([...(draft.models||[]).map(m=>m.id),...result.models.map(m=>m.id)]).size>200)throw new Error('目录最多保存 200 个模型，请手动添加需要的模型。');
     setDrafts(old=>{const d=old[backend],catalog=stashModel(d),known=new Set(catalog.map(m=>m.id));for(const m of result.models)if(!known.has(m.id)){catalog.push({...modelProfile(d),id:m.id,name:m.name||m.id});known.add(m.id);}return {...old,[backend]:{...d,models:catalog}};});
     setNotice(result.models.length?'获取到 '+result.models.length+' 个模型，已合入下方模型列表；已有模型参数保留，点击保存后持久化。':'服务商返回空列表，可以手动填写模型 ID。');
    }catch(e){if(valid(g))setError(e.message);}finally{if(alive.current)setBusy(false);}}
    function removeModel(){const others=(draft.models||[]).filter(m=>m.id!==draft.model);if(!others.length){setError('至少保留一个模型');return;}update(d=>{const next=switchModel(d,others[0].id);return {...next,models:others};});}
    async function savePreset(){const g=generation.current;setBusy(true);setError('');try{
     const text=[data.prompts.find(p=>p.id===draft.promptPreset)?.text||'',draft.customPrompt].filter(Boolean).join('\n\n');
     const item=await call(sessionId,'savePrompt',{values:{name:presetName,text}});if(!valid(g))return;
     setData(old=>({...old,prompts:[...old.prompts,item]}));setDrafts(old=>({...old,[backend]:{...old[backend],promptPreset:item.id,customPrompt:''}}));setPresetName('');
     setNotice('预设已另存；点击“保存配置”后应用于本聊天。其他聊天的选择不变。');
    }catch(e){if(valid(g))setError(e.message);}finally{if(alive.current)setBusy(false);}}
    function input(k,label,type='text',extra={}){const id=uid+'-'+k;return h('label',{key:k,htmlFor:id},label,h('input',{id,name:k,type,value:draft[k]??'',onChange:e=>field(k,type==='number'?Number(e.target.value):e.target.value),...extra}));}
    function select(k,label,rows,extra={}){const id=uid+'-'+k;return h('label',{htmlFor:id},label,h('select',{id,name:k,value:draft[k],onChange:e=>field(k,e.target.value),...extra},rows.map(p=>h('option',{key:p.id,value:p.id},p.name))));}
    return h('section',{className:'kgn settings','aria-label':'Agent 控制面板'},h('style',null,css),h('h2',null,'Agent 控制面板'),h('p',{className:'muted'},'连接与模型目录按后端共用；Prompt 按聊天保存。'),
     h('div',null,Object.entries(names).map(([id,name])=>h('button',{key:id,type:'button','aria-pressed':backend===id,disabled:busy,onClick:()=>{generation.current++;setBackend(id);setError('');setNotice('');setPresetName('');}},name))),
     error&&h('p',{role:'alert',className:'error'},error),notice&&h('p',{role:'status',className:'success'},notice),!draft?h('p',null,'正在加载配置…'):h('div',null,
     h('p',{className:'muted'},(state?.installed?'原生入口已安装':'原生入口缺失')+' · 当前聊天运行中 '+(state?.activeRuns||0)+' 轮 · '+(current.hasKey?'Key 已配置':'Key 未配置')),
     current.check&&h('p',{role:'status',className:current.check.ok?'success':'error'},(current.check.ok?'连接正常':'检测未通过')+' · '+current.check.latencyMs+' ms · '+current.check.message),
     h('form',{onSubmit:e=>{e.preventDefault();void save(false);}},
      h('fieldset',{disabled:busy},h('legend',null,'API 连接'),h('div',{className:'grid'},
       h('div',{className:'wide'},input('name','名称','text',{maxLength:80,required:true,placeholder:'给这个连接起个名字'})),
       input('baseUrl','Base URL','url',{required:true,autoComplete:'off',spellCheck:false}),select('protocol','协议',draft.protocols||[]),
       h('div',{className:'wide'},input('apiKey','API Key','password',{autoComplete:'new-password',placeholder:current.hasKey?'已保存；留空保持原 Key':'输入 API Key'})),
       h('label',{className:'keyclear wide'},h('input',{type:'checkbox',checked:draft.clearKey,onChange:e=>field('clearKey',e.target.checked)}),'清除已保存的 Key')),
       backend==='pentestgpt'&&h('p',{className:'muted'},'PentestGPT 原生 Claude SDK 使用 Anthropic Messages。')),
      h('fieldset',{disabled:busy},h('legend',null,'模型列表与参数'),
       h('div',{className:'model-heading'},h('span',{className:'muted'},(draft.models?.length||1)+' 个模型 · 当前选择即运行模型'),h('button',{type:'button',onClick:fetchModels},'获取可用模型')),
       h('label',{htmlFor:uid+'-model'},'模型',h('input',{id:uid+'-model',name:'model',required:true,value:modelQuery,autoComplete:'off',spellCheck:false,list:uid+'-models',placeholder:'选择、搜索或输入模型 ID',onChange:e=>{generation.current++;setModelQuery(e.target.value);},onBlur:()=>chooseModel(modelQuery),onKeyDown:e=>{if(e.key==='Enter'){e.preventDefault();chooseModel(modelQuery);}}})),
       h('datalist',{id:uid+'-models'},(draft.models||[]).map(m=>h('option',{key:m.id,value:m.id,label:m.name}))),
       h('div',{className:'model-heading'},h('p',{className:'muted'},'可搜索列表，也可手动填写。新模型初始参数沿用当前设置。'),h('button',{type:'button',onClick:removeModel,disabled:(draft.models?.length||1)<2},'从目录移除此模型')),
       h('article',{className:'model-params'},h('div',{className:'grid'},input('modelName','模型显示名称','text',{maxLength:200,required:true}),select('effort','当前思考档位',tiers.map(id=>({id,name:id==='off'?'off · 关闭思考':id})),{disabled:draft.reasoningEnabled===false}),input('contextWindow','上下文窗口（tokens）','number',{min:4096,max:2097152,required:true}),input('maxOutputTokens','最大输出（tokens）','number',{min:128,max:262144,required:true})),
        h('div',{className:'model-heading'},h('strong',null,'思考参数'),h('label',{className:'keyclear'},h('input',{type:'checkbox',checked:draft.reasoningEnabled!==false,onChange:e=>field('reasoningEnabled',e.target.checked)}),'启用推理设置')),
        h('p',{className:'muted'},'档位映射为实际 API 参数值；off 请求关闭思考。关闭此开关则不发送推理设置，使用服务商默认行为。'),
        h('div',{className:'reasoning-grid'},h('strong',null,'档位'),h('strong',null,'API 参数值'),tiers.map(level=>h(React.Fragment,{key:level},h('div',{className:'tier-label'},level),h('input',{'aria-label':level+' API 参数值',value:level==='off'?'':draft.reasoningMap?.[level]??mappingDefaults[level],disabled:level==='off'||draft.reasoningEnabled===false,placeholder:level==='off'?'关闭思考':'API 参数值',maxLength:40,onChange:e=>mapping(level,e.target.value)})))),
        h('p',{className:'muted'},'参数按模型分别保存。可用档位、上下文和输出上限取决于服务商；不支持的值会返回接口错误。'))),
      h('fieldset',{disabled:busy},h('legend',null,'Prompt · 仅当前聊天'),h('p',{className:'muted'},'本聊天同后端子 Agent 使用此选择；其他聊天互不覆盖。'),
       select('promptPreset','Prompt 预设',data.prompts),h('details',null,h('summary',null,'查看所选预设内容'),h('pre',null,data.prompts.find(p=>p.id===draft.promptPreset)?.text||'保留 Agent 原生系统提示。')),
       h('label',{htmlFor:uid+'-prompt'},'自定义补充 Prompt',h('textarea',{id:uid+'-prompt',name:'customPrompt',value:draft.customPrompt,maxLength:32000,onChange:e=>field('customPrompt',e.target.value),placeholder:'仅追加到本聊天；留空则只使用所选预设'})),
       h('div',{className:'grid'},h('label',{htmlFor:uid+'-preset-name'},'新预设名称',h('input',{id:uid+'-preset-name',value:presetName,maxLength:80,onChange:e=>setPresetName(e.target.value),placeholder:'例如：证据复核'})),h('div',null,h('button',{type:'button',onClick:savePreset},'另存为 Prompt 预设'))),h('p',{className:'muted'},'原生规则、预设与补充一起生效。另存进入共用列表，不自动切换其他聊天。')),
      h('div',{className:'actions'},h('button',{type:'submit',disabled:busy},'保存配置'),h('button',{type:'button',disabled:busy,onClick:()=>save(true)},'保存并检测'),h('button',{type:'button',disabled:busy,onClick:probe},busy?'处理中…':'检测已保存配置'))),
      h('p',{className:'muted'},'获取模型只读取列表；连接检测会发送一次短模型请求。保存后下一轮生效，Key 不回显。')));
   }
   ctx.slots.inject('conversation.view',()=>ctx.slots.register({name:'conversation.view',id:'keeygeen-native-runtime',order:24,label:()=> 'Agent 控制面板',inject:sessionId=>({sessionId})},Settings));
   // 所有原生协作工具（native_agents_*）都不再注册自定义卡片视图，
   // 统一交给 DSH 内置工具块渲染，和普通工具（思考/运行命令/读写文件等）显示一致。
   // Agent 控制面板（conversation.view）不受影响。
  }};
 }
});
