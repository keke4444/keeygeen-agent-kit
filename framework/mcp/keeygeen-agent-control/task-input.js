/** Select an operator-authored task, not clock/context messages appended by DSH. */
export function latestTaskInput(messages) {
  const message=[...messages].reverse().find(m=>m.role==='user'&&(m.source?.kind==='user'||m.source===undefined));
  if(!message)throw new Error('没有可转交的用户任务，系统上下文不会作为任务提交');
  const blocks=Array.isArray(message.content)?message.content:[];
  if(blocks.some(b=>b.type==='image'||b.type==='file'))throw new Error('本地桥接暂不支持 DSH 附件，请在对话中提供任务文本与目标地址');
  const text=typeof message.content==='string'?message.content:blocks.filter(b=>b.type==='text').map(b=>b.text).join('\n');
  if(!text.trim())throw new Error('用户任务文本为空');
  const target=text.match(/https?:\/\/[^\s<>"'，。；]+/i)?.[0]||text.match(/\b(?:\d{1,3}\.){3}\d{1,3}(?:\/\d{1,2})?\b/)?.[0];
  return {text,target};
}
