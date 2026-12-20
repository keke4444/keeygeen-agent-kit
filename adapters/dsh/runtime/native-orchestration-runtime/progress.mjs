import fs from 'node:fs';
import path from 'node:path';
const tracked=new Set(['accepted','started','tool','tool_result','stage_report','notice','message_accepted','message_delivered','message_consumed','message_failed','completed','paused','cancelled','failed','failed_runtime','failed_dependency','invalid_output','interrupted','blocked']);
const brief=value=>(typeof value==='string'?value:JSON.stringify(value??null)).slice(0,2400);
function write(file,body){const tmp=file+'.checkpoint.tmp';fs.writeFileSync(tmp,body,{mode:0o600});fs.renameSync(tmp,file);}
export function checkpoint(folder,run,event){
 if(!tracked.has(event.kind))return;
 const file=path.join(folder,'checkpoint.json');let state={toolCalls:0,toolFailures:0,recent:[],updates:[],report:null};
 if(fs.existsSync(file))state=JSON.parse(fs.readFileSync(file,'utf8'));
 state.status=run.status;state.updatedAt=event.time;state.lastSeq=event.seq;
 if(event.kind==='tool'){state.toolCalls++;state.activeTool={name:event.name,arguments:brief(event.arguments)};}
 if(event.kind==='tool_result'){if(event.is_error)state.toolFailures++;state.recent.push({name:event.name,isError:!!event.is_error,result:brief(event.result)});state.recent=state.recent.slice(-12);state.activeTool=null;}
 if(event.kind==='stage_report')state.report=event.report;
 if(event.kind==='notice')state.notice=event.text;
 if(event.kind.startsWith('message_')){let item=state.updates.find(x=>x.messageId===event.messageId);if(!item){item={messageId:event.messageId};state.updates.push(item);}Object.assign(item,{status:event.kind.slice(8),time:event.time});}
 const rows=['阶段记录（非最终结果；原始工具输出不自动等于已验证结论）', '状态：'+run.status, '工具：'+state.toolCalls+'；失败：'+state.toolFailures, '工作目录：'+run.cwd];
 if(state.report)rows.push('Agent 主动报告：'+JSON.stringify(state.report));
 if(state.notice)rows.push('最新进度：'+state.notice);
 if(state.activeTool)rows.push('最近尚未确认返回的工具：'+JSON.stringify(state.activeTool));
 rows.push('最近已返回工具：',...state.recent.map(x=>x.name+(x.isError?' [失败] ':' [已返回] ')+x.result));
 if(state.updates.length)rows.push('协调消息状态：'+JSON.stringify(state.updates));
 rows.push('完整证据：'+path.join(folder,'events.jsonl'),'下一步：根据阶段记录核验产物或显式续接；不要重放已执行命令。');
 write(file,JSON.stringify(state,null,2));write(path.join(folder,'partial.txt'),rows.join('\n'));return state;
}
