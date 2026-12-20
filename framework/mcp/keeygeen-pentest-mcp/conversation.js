import { randomUUID } from 'node:crypto';

/** One durable backend conversation per DSH session; no fabricated identity replies. */
export class KeeYGeeNConversation {
  constructor({baseURL='http://127.0.0.1:8000',fetch:send=globalThis.fetch,timeoutMs=180000}={}){this.baseURL=baseURL;this.fetch=send;this.timeoutMs=timeoutMs;}
  async read(conversationId,{signal}={}){
    const r=await this.fetch(this.baseURL+'/api/conversations',{signal:signal?AbortSignal.any([signal,AbortSignal.timeout(15000)]):AbortSignal.timeout(15000)});
    if(!r.ok)throw new Error('读取本地会话失败 HTTP '+r.status);
    const rows=await r.json();const item=Array.isArray(rows)?rows.find(x=>x.conversation_id===conversationId):null;
    if(!item)throw new Error('本地会话不存在');return item;
  }
  async *waitBackground(record,{signal,intervalMs=1500,maxMs=1800000,save=async()=>{}}={}){
    const {setTimeout:delay}=await import('node:timers/promises');const started=Date.now();let last='';
    while(Date.now()-started<maxMs){
      const item=await this.read(record.chat.conversationId,{signal});const latest=[...(item.messages||[])].reverse().find(m=>m.role==='assistant'&&typeof m.text==='string')?.text||'';
      record.chat.status=item.status||'unknown';await save();
      if(['idle','completed','done','failed','error','aborted','stopped','cancelled','rejected'].includes(item.status)){
        record.chat.status='idle';record.chat.lastReply=latest;await save();yield {kind:'result',text:latest||'本地会话已结束，但后端没有提供最终回答。',state:item.status};return;
      }
      if(latest&&latest!==last){last=latest;yield {kind:'progress',text:latest,state:item.status};}
      await delay(intervalMs,undefined,{signal});
    }
    throw new Error('等待本地会话结果超时；后端任务可能仍在运行，未自动重新提交。');
  }
  async chat(record,message,{signal,save=async()=>{}}={}){
    if(typeof message!=='string'||!message.trim())throw new Error('用户消息为空');
    if(record.chat?.outcome==='unknown')throw new Error('上次后端对话结果未知，请先检查后端会话，避免重复执行');
    record.chat ||= {conversationId:'dsh-'+randomUUID()};
    record.chat.status='running';record.chat.outcome='pending';await save();
    const timeout=AbortSignal.timeout(this.timeoutMs);
    let definitiveRejection=false;
    try{
      const response=await this.fetch(this.baseURL+'/api/chat',{method:'POST',headers:{'Content-Type':'application/json','X-Requested-With':'XMLHttpRequest'},body:JSON.stringify({conversation_id:record.chat.conversationId,message,model_mode:'auto'}),signal:signal?AbortSignal.any([signal,timeout]):timeout});
      const data=await response.json();
      if(!response.ok||data.ok===false){definitiveRejection=true;throw new Error(data.reply||data.error||'后端对话失败 HTTP '+response.status);}
      if(typeof data.reply!=='string'||!data.reply.trim())throw new Error('后端没有返回回答');
      const backendConversation=await this.read(record.chat.conversationId,{signal});
      const background=['running','pending','queued','solving'].includes(backendConversation.status);
      record.chat={...record.chat,status:background?'running':'idle',outcome:'answered',lastReply:data.reply,lastMode:data.mode,backendTaskId:backendConversation.task_id||null,modelName:data.model_name||null,updatedAt:Date.now()};await save();
      return {text:data.reply,mode:data.mode,background,tools:Array.isArray(data.tools)?data.tools:[],conversationId:record.chat.conversationId,model:data.model_name||null};
    }catch(e){record.chat={...record.chat,status:'error',outcome:definitiveRejection?'failed':'unknown',error:e.message};await save();throw e;}
  }
}
