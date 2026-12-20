export const EFFORTS=['off','low','medium','high','xhigh','max'];
export const DEFAULT_MAPPING={off:'',low:'low',medium:'medium',high:'high',xhigh:'xhigh',max:'max'};
export function normalizeModel(raw,fallback={}){
 const m={...fallback,...raw};
 if(typeof m.id!=='string'||!m.id.trim()||m.id.length>200||/[\r\n]/.test(m.id))throw new Error('模型 ID 无效');
 m.id=m.id.trim();m.name=String(m.name||m.id).trim();if(!m.name||m.name.length>200)throw new Error('模型显示名称最多 200 字符');
 for(const [k,min,max]of [['contextWindow',4096,2097152],['maxOutputTokens',128,262144]])if(!Number.isInteger(m[k])||m[k]<min||m[k]>max)throw new Error(m.id+' 的 '+k+' 超出允许范围');
 if(m.maxOutputTokens+1024>=m.contextWindow)throw new Error(m.id+' 的上下文须大于最大输出，并预留 1024 tokens');
 if(m.reasoningEnabled!==undefined&&typeof m.reasoningEnabled!=='boolean')throw new Error('推理开关格式无效');
 const effort=m.effort||'max';if(!EFFORTS.includes(effort))throw new Error('模型思考档位无效');
 const mapping={...DEFAULT_MAPPING,...m.reasoningMap};
 if(mapping.off!=='')throw new Error('off 档位必须关闭思考');
 for(const level of EFFORTS.slice(1))if(typeof mapping[level]!=='string'||!/^[a-zA-Z0-9_.-]{1,40}$/.test(mapping[level]))throw new Error(level+' 的 API 参数值需 1–40 个字母、数字或 ._-');
 return {id:m.id,name:m.name,effort,contextWindow:m.contextWindow,maxOutputTokens:m.maxOutputTokens,reasoningEnabled:m.reasoningEnabled!==false,reasoningMap:Object.fromEntries(EFFORTS.map(k=>[k,mapping[k]]))};
}
export function modelFields(c){return {id:c.model,name:c.modelName||c.model,effort:c.effort,contextWindow:c.contextWindow,maxOutputTokens:c.maxOutputTokens,reasoningEnabled:c.reasoningEnabled!==false,reasoningMap:c.reasoningMap||DEFAULT_MAPPING};}
export function effectiveEffort(c){return c.reasoningEnabled===false?null:c.effort==='off'?'none':(c.reasoningMap||DEFAULT_MAPPING)[c.effort];}
