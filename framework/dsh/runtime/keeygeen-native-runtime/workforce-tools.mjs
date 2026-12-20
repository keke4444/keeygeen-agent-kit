export function workforceTools({workforce,tool,object,str,resources}){
  const id={taskId:str};
  const item=object({key:str,executor:{type:'string',enum:['dsh','keeygeen','pentestagent','pentestgpt'],description:'同一任务板中选择DSH子Agent或三个原生执行者；能力可重叠，不固定角色和人数'},context:{type:'string',enum:['fresh','fork'],description:'仅DSH子Agent：独立工作优先fresh，确需父历史时fork'},prompt:{type:'string',description:'由DSH根据当前任务编写目标、范围和产物要求，不使用预置子任务Prompt'},cwd:str,acceptance:{type:'array',items:str,minItems:1},dependsOn:{type:'array',items:str},attachments:{type:'array',items:str},model:{type:'string',description:'仅原生后端，DSH孩子继承主控模型'},effort:str,deadlineMs:{type:'number'},
    kind:{type:'string',enum:['solve','verify','offline'],description:'solve=默认解题；verify=提交核验；offline=纯离线分析，不占靶机实例'},
    longChain:{type:'boolean',description:'T-20后禁止新开长链；短任务/核验设false'},
    challengeId:{type:'string',description:'需要靶机实例时必填，用于实例台账与题目去重'},
    requiresInstance:{type:'boolean',description:'true时只有台账中存在该challengeId的运行中租约才会启动'},
    timeoutMs:{type:'integer',minimum:1000,maximum:86400000,description:'按执行器契约自动收敛到该后端支持的上限；调度器返回实际 timeoutMs'},
    flagPatterns:{type:'array',items:str,description:'可选：当前比赛已确认的 flag 正则/格式；平台元数据缺失时不要伪造'},
    flagExamples:{type:'array',items:str,description:'可选：平台/题面已验证的 flag 示例，用于推断前缀与嵌套格式'},
    stallAfterMs:{type:'integer',minimum:60000,description:'可选：该任务允许的无新步骤/工具/证据时间；超时只通知主控判断，不自动按固定时长强杀'}},['key','executor','prompt','acceptance']);
  return [
    tool('workforce_status','统一查看DSH孩子、三个原生后端、执行器契约、真实并发容量、靶机实例台账、任务依赖、上下文压力、无进展告警和待验收结果。每次动态派工前先读取；历史成员数不等于当前并发。',object({}),(_a,e)=>workforce.status(e.agent)),
    tool('workforce_dispatch','统一批量派工，可在同一批混合DSH子Agent和三个原生后端。DSH自主决定数量、分工和Prompt；依赖项必须先review accept才启动。返回接受回执不等于完成。requestId可用于提交重试去重。kind=offline不占靶机实例；requiresInstance=true时先workforce_instance acquire。',object({requestId:str,objective:str,assignments:{type:'array',items:item,minItems:1,maxItems:16}},['assignments']),(a,e)=>workforce.dispatch(e.agent,a,e.signal)),
    tool('workforce_result','读取任务的简短最终/阶段结果和证据路径，避免复制全量过程。返回guard/resultValid/verification；先读结果再review，失败/中断/非法输出的产物只能当阶段证据。',object({...id,limit:{type:'integer',minimum:1,maximum:24000}},['taskId']),(a,e)=>workforce.result(e.agent,a.taskId,a)),
    tool('workforce_review','按证据验收统一任务。accept会先运行独立验证器：CTF 任务必须有平台 correct:true 或 flag-like 证据+产物，负面结论优先；否则记为 accepted（人工看过证据，但不是业务成功）。非法输出/失败/中断不能 accept。rework 记录缺口；close 用于把 needs_rework/失败/非法输出显式收口为 verified_negative 或 cancelled（closeAs）。',object({...id,disposition:{type:'string',enum:['accept','rework','close']},closeAs:{type:'string',enum:['negative','cancelled']},evidence:{type:'array',items:str,minItems:1},note:str},['taskId','disposition','evidence']),(a,e)=>workforce.review(e.agent,a.taskId,a)),
    tool('workforce_cancel','取消统一任务并等待已管理执行者退出；排队任务不启动，结果与历史保留。',object({...id},['taskId']),(a,e)=>workforce.cancel(e.agent,a.taskId)),
    tool('workforce_send','向原DSH子会话或原生实例续派，保持同一任务身份。先检查已有副作用和证据，再写修订指令；失败不会自动复制任务或放弃当前题。续派服从共享容量。',object({...id,message:str},['taskId','message']),(a,e)=>workforce.send(e.agent,a.taskId,a,e.signal)),
    tool('workforce_finalize','收口前检查。存在未终态、待验收或非法输出任务时ok=false并列出缺口；主控不得在这些任务存在时宣布完成。verifiedSuccess与acceptedUnverified分开统计。',object({note:str}),(_a,e)=>workforce.finalizeReport(e.agent.id)),
    tool('workforce_instance','靶机实例台账：acquire占用名额（最多3个）、stop释放、note_yield记录有新证据、confirm_stop记录平台停止回执、status查看容量/租期/待停止。台账不会自己调用平台停止接口；platformStopConfirmed=false表示尚未确认。',object({action:{type:'string',enum:['acquire','stop','confirm_stop','note_yield','status']},challengeId:str,taskId:str,instanceId:str,provider:str,ttlMs:{type:'integer',minimum:60000},reason:str,evidence:{type:'array',items:str},note:str},['action']),async(a,e)=>{
      const owner=String(e.agent.id);
      // Accept the common aliases models emit even when the schema says
      // note_yield/confirm_stop; a rejected alias must not hide a real lease.
      const action=String(a.action||'').replace(/[-\s]/g,'_').toLowerCase();
      const instanceId=a.instanceId||a.instance_id;
      const challengeId=a.challengeId||a.challenge_id;
      if(action==='status')return resources.status(owner);
      if(action==='acquire')return resources.acquire(owner,{challengeId,taskId:a.taskId||a.task_id||null,provider:a.provider||null,ttlMs:a.ttlMs,note:a.note||''});
      if(action==='note_yield'||action==='noteyield'||action==='yield')return resources.noteYield(owner,instanceId,{evidence:(a.evidence||[]).join(' ')});
      if(action==='stop'||action==='confirm_stop'||action==='confirmstop')return resources.release(owner,instanceId,{reason:a.reason||action,platformStopConfirmed:action.startsWith('confirm'),evidence:a.evidence||[]});
      throw new Error('未知实例台账操作：'+String(a.action));
    }),
    tool('workforce_policy','查看或设置比赛级策略：截止时间（T-20停止新开长链、T-10只做提交核验）、自动验收、自动恢复次数。',object({action:{type:'string',enum:['status','set_deadline','set_recovery']},competitionEndsAt:{type:'string',description:'ISO时间或毫秒时间戳；空字符串表示清除'},autoReview:{type:'boolean'},autoRecover:{type:'boolean'},maxAutoRecoveries:{type:'integer',minimum:0,maximum:8}},['action']),async(a,e)=>{
      if(a.action==='status')return workforce.policy();
      if(a.action==='set_deadline')return workforce.setPolicy({competitionEndsAt:a.competitionEndsAt||null});
      if(a.action==='set_recovery'){
        if(typeof a.autoReview==='boolean')workforce.autoReview=a.autoReview;
        if(typeof a.autoRecover==='boolean')workforce.autoRecover=a.autoRecover;
        if(Number.isInteger(a.maxAutoRecoveries))workforce.maxAutoRecoveries=a.maxAutoRecoveries;
        return workforce.policy();
      }
      throw new Error('未知策略操作');
    }),
  ];
}
