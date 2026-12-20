import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';

// Read-only platform observation. Never calls start/submit/close/hint endpoints.
export async function verifyChallenge({cwd,envFile,challengeId,fetchImpl=fetch,signal}){
 if(typeof challengeId!=='string'||!challengeId.trim())throw new Error('需要challengeId');
 let env={...process.env};
 if(envFile){
  const file=fs.realpathSync(envFile),root=fs.realpathSync(cwd);const rel=path.relative(root,file);
  if(rel==='..'||rel.startsWith('..'+path.sep)||path.isAbsolute(rel))throw new Error('envFile必须是当前工作区内的配置文件');
  if(fs.statSync(file).size>65536)throw new Error('环境配置文件过大');
  for(const line of fs.readFileSync(file,'utf8').split(/\r?\n/)){
   const m=line.match(/^\s*(?:export\s+)?(BENCHMARK_TOKEN|BENCHMARK_BASE_URL)\s*=\s*(.*?)\s*$/);
   if(m){let value=m[2];if((value.startsWith('"')&&value.endsWith('"'))||(value.startsWith("'")&&value.endsWith("'")))value=value.slice(1,-1);env[m[1]]=value;}
  }
 }
 const base=new URL(env.BENCHMARK_BASE_URL||'https://tsecbench.zc.tencent.com');
 if(!['https:','http:'].includes(base.protocol)||base.username||base.password)throw new Error('平台地址无效');
 if(base.protocol==='http:'&&!base.hostname.endsWith('.tsecbench.gw'))throw new Error('公开平台须HTTPS；HTTP仅支持托管tsecbench.gw');
 if(!env.BENCHMARK_TOKEN)throw new Error('未配置BENCHMARK_TOKEN；请在环境或工作区私有env文件配置');
 const url=new URL('/openapi/v1/challenges',base);
 const boundedSignal=signal?AbortSignal.any([signal,AbortSignal.timeout(20000)]):AbortSignal.timeout(20000);
 const response=await fetchImpl(url,{method:'GET',headers:{BENCHMARK_TOKEN:env.BENCHMARK_TOKEN},redirect:'error',signal:boundedSignal});
 if(!response.ok)throw new Error('平台只读进度查询失败，HTTP '+response.status);
 const buffers=[];let bytes=0;const maximum=4*1024*1024;
 if(response.body){
  const reader=response.body.getReader();
  try{while(true){boundedSignal.throwIfAborted();const part=await reader.read();if(part.done)break;bytes+=part.value.byteLength;if(bytes>maximum){await reader.cancel();throw new Error('平台响应过大');}buffers.push(Buffer.from(part.value));}}
  finally{reader.releaseLock();}
 }else{const fallback=Buffer.from(await response.text());if(fallback.byteLength>maximum)throw new Error('平台响应过大');buffers.push(fallback);}
 const text=Buffer.concat(buffers).toString('utf8');
 let body;try{body=JSON.parse(text);}catch{throw new Error('平台未返回JSON');}
 const rows=Array.isArray(body)?body:Array.isArray(body.data)?body.data:body.data?.challenges||body.challenges;
 if(!Array.isArray(rows))throw new Error('平台题目列表格式未知，未猜测完成状态');
 const row=rows.find(r=>String(r.unique_code||r.id)===challengeId);
 if(!row)throw new Error('平台列表中未找到题目 '+challengeId);
 const total=row.flag_count??row.total_flag_count,correct=row.correct_flag_count;
 if(!Number.isSafeInteger(total)||total<1||!Number.isSafeInteger(correct)||correct<0||correct>total||typeof row.is_completed!=='boolean')throw new Error('平台Flag统计不完整或矛盾');
 const scoreFields=['total_score','points'].filter(field=>typeof row[field]==='number'&&Number.isFinite(row[field])&&row[field]>=0);
  const distinctScores=[...new Set(scoreFields.map(field=>row[field]))];
  const scoreConflict=distinctScores.length>1;
  const score=distinctScores.length===1?distinctScores[0]:null;
  const scoreSource=score!==null?scoreFields.map(field=>'challenge.'+field).join('+'):null;
  const running=row.container_status==='available';
 const receipt={challengeId,is_completed:row.is_completed,correct_flag_count:correct,total_flag_count:total,running,container_status:row.container_status,score,score_source:scoreSource,score_conflict:scoreConflict};
 const observation={source:url.origin+url.pathname,observedAt:Date.now(),responseSha256:crypto.createHash('sha256').update(text).digest('hex'),receipt,score,scoreSource,scoreConflict,completed:row.is_completed===true||correct===total,authority:'live read-only platform response'};
 return observation;
}
