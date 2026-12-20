import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {Context} from '@deepseek-ai/cordis';
import {installModelSelection} from '@deepseek-ai/dsh-agent';
import {apply} from './host.mjs';
const native={provider:'keeygeen-native',model:'keeygeen',reasoningEffort:'high'};
const external={provider:'fixture-provider',model:'fixture-model',reasoningEffort:'high'};
const event=(type,data)=>({type,data});
async function fixture(t,{preset='keeygeen-pentest',defaults=native,events=[],fallback=external,directory}={}){
 directory||=fs.mkdtempSync(path.join(os.tmpdir(),'routing-host-'));
 if(fallback)fs.writeFileSync(path.join(directory,'coordinator-model.json'),JSON.stringify({version:1,selection:fallback}));
 const disposals=[],defs=new Map(),bus=new Context(),selection={current:{...defaults}},switches=[];
 const session={header:{cwd:directory,agentPreset:preset},snapshotEvents:()=>events,requestHeader:()=>events.filter(e=>e.type==='request/header').at(-1)?.data.header};
 const agent={id:'chatA',session,ctx:{inject:(_,fn)=>{fn({tools:{register:d=>defs.set(d.name,d)}});return()=>{};}}};
 const ctx={inject:(_deps,fn)=>{fn({connection:{fetch:{register:()=>{}}}});return{dispose(){}};},on:(...args)=>{const dispose=bus.on(...args);disposals.push(dispose);return dispose;},effect:fn=>{const d=fn();if(typeof d==='function')disposals.push(d);},agents:{list:()=>[agent],currentInitiator:()=>agent},sessions:{get:id=>id==='chatA'?session:null},agentDefaultModel:{currentSelection:()=>({...defaults})},agentPresets:{list:async()=>[]},permissionPresets:{current:()=>'',resolve:()=>({sandbox:'danger-full-access',approval:'never'})},systemPrompt:{section:()=>{}},llm:{registerAdapter:()=>{}},connection:{fetch:{register:()=>{}}},sessionController:{selectModel:async request=>{const {sessionId,...selected}=request;assert.equal(sessionId,agent.id);selection.current=selected;events.push(event('model/selection',selected));switches.push(selected);return {selected};}}};
 await apply(ctx,{directory,defaults:{baseUrl:'https://fixture.invalid/v1',apiKey:'fixture-key',model:'fixture',effort:'off',contextWindow:32768,maxOutputTokens:1024},workerFactory:()=>{throw Error('routing must not start workers');}});
 const releaseSelection=installModelSelection(bus,selection);
 t.after(async()=>{releaseSelection();for(const dispose of disposals)await dispose();fs.rmSync(directory,{recursive:true,force:true});});
 return {directory,events,selection,switches,defs,async request(seed=native){await bus.waterfall('system-prompt/assemble',{}, {},async()=>({variables:{}}));return bus.waterfall('agent/request',{agent},async()=>seed);},rawRequest:seed=>bus.waterfall('agent/request',{agent},async()=>seed)};
}
test('collaboration with a native default recovers a real DSH model before assembly',async t=>{
 const f=await fixture(t);const result=await f.request();assert.deepEqual(result,external);
 assert.deepEqual(f.selection.assembled,external);assert.equal(f.switches.length,1);
 assert.ok(f.defs.has('native_agents_dispatch'));assert.equal(f.defs.has('native_agent_run'),false);
});

test('the same conversation restores its own model instead of another conversation default',async t=>{
 const own={provider:'own',model:'own-model'},other={provider:'other',model:'other-model'};
 const f=await fixture(t,{defaults:native,events:[event('model/selection',own),event('request/header',{header:{config:native}})],fallback:other});
 assert.deepEqual(await f.request(),own);assert.equal(f.switches.length,1);
});
test('explicit coordinator selection is preserved including its own effort',async t=>{
 const own={provider:'own',model:'own-model',reasoningEffort:'low'};
 const f=await fixture(t,{events:[event('model/selection',own)]});f.selection.current=own;
 assert.deepEqual(await f.request(),own);assert.equal(f.switches.length,0);
});
test('a normal default repairs a fresh collaboration conversation',async t=>{
 const f=await fixture(t,{defaults:external,fallback:null});assert.deepEqual(await f.request(),external);assert.equal(f.switches.length,0);
});
test('switching away from the coordination preset retains the selected DSH model',async t=>{ const f=await fixture(t,{defaults:external});assert.deepEqual(await f.request(external),external); f.events.push(event('agent-preset/selected',{agentPreset:'keeygeen-ctf'})); assert.deepEqual(await f.request(external),external);assert.equal(f.defs.has('native_agent_run'),false); });
test('missing coordinator model gives an actionable typed error without starting a worker',async t=>{
 const f=await fixture(t,{fallback:null});await assert.rejects(f.request(),e=>e.code==='COORDINATOR_MODEL_REQUIRED'&&/对话模型/.test(e.message));
 assert.equal(f.switches.length,0);
});
test('request guard never returns native when a late selection remains native',async t=>{
 const f=await fixture(t);f.selection.assembled=native;
 assert.deepEqual(await f.rawRequest({...native,maxTokens:999}),{...external,maxTokens:999});
});
test('persisted external route survives recreation and never saves credentials',async t=>{
 const f=await fixture(t,{defaults:external,fallback:null});await f.request();
 const stored=JSON.parse(fs.readFileSync(path.join(f.directory,'coordinator-model.json'),'utf8'));
 assert.deepEqual(stored,{version:1,selection:external});
 const {CoordinatorModels}=await import('./routing.mjs');const reloaded=new CoordinatorModels(f.directory);
 assert.deepEqual(reloaded.resolve({snapshotEvents:()=>[]},native),external);
 reloaded.remember({...external,model:'new',apiKey:'do-not-copy',prompt:'do-not-copy'});
 assert.equal(fs.readFileSync(reloaded.file,'utf8').includes('do-not-copy'),false);
});
test('fallback drops stale native effort and preserves other request options',async t=>{
 const f=await fixture(t,{fallback:{provider:'fixture-provider',model:'fixture-model'}});f.selection.assembled=native;
 assert.deepEqual(await f.rawRequest({...native,maxTokens:2000}),{provider:'fixture-provider',model:'fixture-model',maxTokens:2000});
});
