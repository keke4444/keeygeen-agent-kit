export function parseTrioMessage(text){
 const value=String(text).trim();
 const start=value.match(/^(?:开始任务|下发任务|执行任务|start task)\s*[:：\n]\s*([\s\S]+)$/i);
 if(start)return {action:'start',mission:start[1]};
 if(/^(?:状态|查看状态|任务进度|进度|status)[？?。.!！\s]*$/i.test(value))return {action:'status'};
 const guidance=value.match(/^(?:补充要求|追加要求|补充|guidance)\s*[:：\n]\s*([\s\S]+)$/i);
 if(guidance)return {action:'guidance',message:guidance[1]};
 return {action:'conversation',text:value};
}
export const trioUsage='当前是三合一自主执行模式。可以在这里沟通任务，但普通消息不会自动启动三个后端。\n\n下发任务请发送：\n开始任务：\n目标：你的目标地址或题目说明\n要求：要完成什么、范围和限制\n\n三个 Agent 收到同一份原始任务，各自规划；DSH 不拆解。\n发送“状态”查看进度；发送“补充要求：……”追加指导（仅 KeeYGeeN 支持，另外两个 CLI 会明确提示不支持）。停止请使用 Agent 控制中的单成员或全部停止。PentestGPT 审批仍由后端处理。';
