import fs from 'node:fs';import path from 'node:path';import {NativeRuntime} from './runtime.mjs';
const directory=process.argv[2],owner='lifecycle-acceptance';let r=new NativeRuntime({directory});const records=[];
const save=x=>{records.push(x);fs.writeFileSync(path.join(directory,'lifecycle.json'),JSON.stringify(records,null,2));console.log(JSON.stringify(x));};
try{
 const first=r.submit(owner,{backend:'keeygeen',prompt:'本地验收：请记住标记 LIFECYCLE-86534，仅回答该标记。',timeoutMs:90000});
 await r.wait(owner,[first.id],{timeoutMs:120000});save({step:'seed',status:r.own(owner,first.id).status,matched:r.result(owner,first.id).text.includes('LIFECYCLE-86534')});
 const slow=r.followup(owner,first.id,'这是本地取消测试。请调用 local_shell 执行 python3 -c "import time; time.sleep(30); print(123)"。不要联网，等该工具结果。',{timeoutMs:90000});
 let cancelStarted=false;
 r.on('event',e=>{if(e.runId===slow.id&&e.kind==='tool'&&e.name==='local_shell'&&!cancelStarted){cancelStarted=true;setTimeout(()=>{void r.cancel(owner,slow.id);},500);}});
 await r.wait(owner,[slow.id],{timeoutMs:120000});const s=r.own(owner,slow.id);
 let alive=false;try{process.kill(s.workerPid,0);alive=true;}catch{}
 save({step:'cancel-native-tool',status:s.status,toolObserved:cancelStarted,pid:s.workerPid,workerAlive:alive,cleanup:s.cleanup});
 await r.dispose();r=new NativeRuntime({directory});
 const again=r.followup(owner,first.id,'此前要求记住的标记是什么？只回答标记，不读取文件。',{timeoutMs:90000});
 await r.wait(owner,[again.id],{timeoutMs:120000});save({step:'resume-after-runtime-restart',status:r.own(owner,again.id).status,sameInstance:again.instanceId===first.instanceId,matched:r.result(owner,again.id).text.includes('LIFECYCLE-86534')});
}catch(e){save({error:e.message});process.exitCode=1;}finally{await r.dispose();}
