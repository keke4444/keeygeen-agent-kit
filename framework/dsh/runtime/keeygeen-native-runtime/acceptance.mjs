import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {NativeRuntime} from './runtime.mjs';
const dir=process.argv[2];
const runtime=new NativeRuntime({directory:dir,maxConcurrent:2});
const records=[];
const owner='acceptance-native';
const write=()=>fs.writeFileSync(path.join(dir,'acceptance.json'),JSON.stringify(records,null,2));
function record(x){records.push(x);write();console.log(JSON.stringify(x));}
async function verify(run,expected){
 await runtime.wait(owner,[run.id],{timeoutMs:120000});
 const state=runtime.own(owner,run.id),events=runtime.events(owner,run.id,{limit:1000}).events;
 const result=runtime.result(owner,run.id,{limit:100000});
 record({backend:state.backend,id:run.id,status:state.status,pid:state.workerPid,actualModel:state.actualModel,backendSession:state.backendSession,toolCount:events.filter(e=>e.kind==='tool').length,thinkingChunks:events.filter(e=>e.kind==='thinking').length,chars:result.total,matched:!!expected&&result.text.includes(expected),error:state.error});
 return state;
}
try{
 const a=runtime.createInstance(owner,{backend:'keeygeen'}),b=runtime.createInstance(owner,{backend:'keeygeen'});
 for(const [i,marker] of [[a,'KG-A-73419'],[b,'KG-B-82653']])fs.writeFileSync(path.join(i.cwd,'marker.txt'),marker);
 const runs=[a,b].map(i=>runtime.submit(owner,{instanceId:i.id,prompt:'这是接口验收。请使用文件读取工具读取当前工作目录下 marker.txt，回答里面的完整标记，然后结束。不要联网。',timeoutMs:90000}));
 const states=await Promise.all(runs.map((r,n)=>verify(r,n?'KG-B-82653':'KG-A-73419')));
 for(let n=0;n<states.length;n++)if(states[n].status==='completed'){
  const follow=runtime.followup(owner,runs[n].id,'上次读取的标记是什么？请只回答标记，不再读取文件。',{timeoutMs:90000});
  const state=await verify(follow,n?'KG-B-82653':'KG-A-73419');record({check:'same-process-followup',backend:state.backend,passed:state.workerPid===states[n].workerPid});
 }
 for(const backend of ['pentestagent','pentestgpt']){
  const i=runtime.createInstance(owner,{backend}),marker='KG-'+backend+'-56127';fs.writeFileSync(path.join(i.cwd,'marker.txt'),marker);
  await verify(runtime.submit(owner,{instanceId:i.id,prompt:'这是本地接口验收，不是渗透测试。请调用你的文件读取或命令工具读取当前工作目录下 marker.txt，只回答其中完整标记后结束。不要联网。',timeoutMs:90000}),marker);
 }
 record({check:'finished'});
}catch(e){record({check:'fatal',error:e.message});process.exitCode=1;}
finally{await runtime.dispose();}
