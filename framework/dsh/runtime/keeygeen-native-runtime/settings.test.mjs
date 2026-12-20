import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {SettingsStore,validateSettings,endpoint} from './settings.mjs';
const defaults={baseUrl:'https://example.test/v1',apiKey:'fixture-private-key',model:'deepseek-fixture',effort:'max',contextWindow:1048576,maxOutputTokens:32768};
async function setup(t,fetchImpl){const directory=fs.mkdtempSync(path.join(os.tmpdir(),'keey-settings-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));const s=new SettingsStore(directory,{defaults,fetchImpl});await s.init();return s;}
test('independent persistent configs never expose keys and blank keeps existing key',async t=>{
 const s=await setup(t);const old=s.get('keeygeen'),other=s.get('pentestagent');
 assert.equal(JSON.stringify(s.list()).includes(defaults.apiKey),false);
 const next=s.save('keeygeen',{...old,expectedRevision:old.revision,apiKey:'',model:'new-model',promptPreset:'verify'});
 assert.equal(next.hasKey,true);assert.equal('apiKey' in next,false);assert.equal(s.get('keeygeen').apiKey,defaults.apiKey);assert.equal(s.get('pentestagent').revision,other.revision);
 assert.notEqual(next.revision,old.revision);assert.equal(JSON.parse(fs.readFileSync(old.snapshot)).model,defaults.model);
 const reloaded=new SettingsStore(s.directory);await reloaded.init();assert.equal(reloaded.get('keeygeen').model,'new-model');
 assert.throws(()=>s.save('keeygeen',{...old,expectedRevision:old.revision}),/另一页面/);
 const current=s.get('keeygeen');s.save('keeygeen',{...current,expectedRevision:current.revision,clearKey:true});assert.equal(s.list().configs[0].hasKey,false);
});
test('invalid settings are rejected before persistence',async t=>{
 const s=await setup(t),before=s.get('keeygeen');
 for(const patch of [{baseUrl:'https://key@example.test'},{baseUrl:'ftp://example.test'},{maxOutputTokens:1048576},{contextWindow:0},{effort:'imaginary'},{apiKey:'bad\nkey'}])assert.throws(()=>s.save('keeygeen',{...before,...patch,expectedRevision:before.revision}));
 assert.equal(s.get('keeygeen').revision,before.revision);
 assert.equal(endpoint({...before,baseUrl:'https://example.test',protocol:'anthropic-messages'},'messages'),'https://example.test/v1/messages');
});
test('probe uses correct model and API protocol, is deduplicated and redacts provider errors',async t=>{
 const calls=[];const s=await setup(t,async(url,request)=>{calls.push({url,request});return {ok:true,status:200,text:async()=>JSON.stringify(url.endsWith('messages')?{model:'actual',content:[{type:'text',text:'OK'}]}:{model:'actual',choices:[{message:{content:'OK'}}]})};});
 const [a,b]=await Promise.all([s.check('keeygeen'),s.check('keeygeen')]);assert.equal(calls.length,1);assert.equal(a.ok,true);assert.equal(b.model,'actual');
 await s.check('pentestgpt');assert.ok(calls[1].url.endsWith('/v1/messages'));assert.equal(calls[1].request.headers['x-api-key'],defaults.apiKey);assert.equal(JSON.parse(calls[0].request.body).model,defaults.model);
 s.fetch=async()=>({ok:false,status:401,text:async()=>JSON.stringify({error:{message:'bad '+defaults.apiKey}})});const bad=await s.check('keeygeen');assert.equal(bad.ok,false);assert.equal(bad.message.includes(defaults.apiKey),false);
});

test('two chats keep different prompts across reload; library does not select for others',async t=>{
 const s=await setup(t),a=s.getForSession('keeygeen','chat-a'),b=s.getForSession('keeygeen','chat-b');
 const saved=s.savePrompt({name:'My review',text:'Verify independently.'});
 const next=s.saveForSession('chat-a','keeygeen',{...a,expectedRevision:a.revision,promptPreset:saved.id,customPrompt:'Only A'});
 s.saveForSession('chat-b','keeygeen',{...b,expectedRevision:b.revision,promptPreset:'concise',customPrompt:'Only B'});
 assert.match(s.getForSession('keeygeen','chat-a').systemPrompt,/Only A/);assert.doesNotMatch(s.getForSession('keeygeen','chat-a').systemPrompt,/Only B/);
 assert.match(s.getForSession('keeygeen','chat-b').systemPrompt,/Only B/);
 assert.equal(JSON.parse(fs.readFileSync(a.snapshot)).systemPrompt,'');
 assert.equal('apiKey' in next,false);assert.equal(JSON.stringify(s.list('chat-a')).includes(defaults.apiKey),false);
 const r=new SettingsStore(s.directory);await r.init();assert.equal(r.getForSession('keeygeen','chat-a').promptPreset,saved.id);assert.equal(r.getForSession('keeygeen','chat-b').promptPreset,'concise');
 assert.throws(()=>r.savePrompt({name:'My review',text:'duplicate'}),/同名/);
});
test('connection change is shared but prompt selection remains per chat',async t=>{
 const s=await setup(t),a=s.getForSession('keeygeen','A'),b=s.getForSession('keeygeen','B');
 s.saveForSession('B','keeygeen',{...b,expectedRevision:b.revision,customPrompt:'B only'});
 s.saveForSession('A','keeygeen',{...a,expectedRevision:a.revision,protocol:'openai-responses',model:'response-model',customPrompt:'A only'});
 assert.equal(s.getForSession('keeygeen','B').model,'response-model');assert.equal(s.getForSession('keeygeen','B').customPrompt,'B only');
 assert.throws(()=>s.saveForSession('A','keeygeen',{...a,expectedRevision:a.revision}),/另一页面/);
});
test('models use draft protocol/base/key, blank model allowed, no completion request or key echo',async t=>{
 const calls=[];const s=await setup(t,async(url,req)=>{calls.push({url,req});return {ok:true,status:200,text:async()=>JSON.stringify({data:[{id:'z'},{id:'a'},{id:'a'}]})};});
 const result=await s.models('keeygeen',{model:'',apiKey:'draft-secret',baseUrl:'https://draft.test/v1',protocol:'anthropic-messages'});
 assert.equal(calls[0].url,'https://draft.test/v1/models');assert.equal(calls[0].req.headers['x-api-key'],'draft-secret');assert.equal(calls[0].req.body,undefined);assert.deepEqual(result.models.map(x=>x.id),['a','z']);assert.equal(JSON.stringify(result).includes('draft-secret'),false);
 assert.equal(s.get('keeygeen').baseUrl,defaults.baseUrl);
 s.fetch=async()=>({ok:false,status:401,text:async()=>JSON.stringify({error:{message:'bad draft-secret'}})});
 await assert.rejects(s.models('keeygeen',{apiKey:'draft-secret'}),e=>!e.message.includes('draft-secret'));
});
test('protocol is validated and Responses probe matches selected transport',async t=>{
 const calls=[];const s=await setup(t,async(url,req)=>{calls.push({url,req});return {ok:true,status:200,text:async()=>JSON.stringify({model:'m',output:[{type:'message'}]})};});
 const old=s.get('keeygeen');s.save('keeygeen',{...old,expectedRevision:old.revision,protocol:'openai-responses'});assert.equal((await s.check('keeygeen')).ok,true);assert.ok(calls[0].url.endsWith('/responses'));assert.equal(JSON.parse(calls[0].req.body).max_output_tokens,256);
 const pg=s.get('pentestgpt');assert.throws(()=>s.save('pentestgpt',{...pg,expectedRevision:pg.revision,protocol:'openai-chat'}),/不支持/);
});

test('model catalog and connection name persist with distinct budgets and reasoning mappings',async t=>{
 const s=await setup(t),old=s.getForSession('keeygeen','a');
 const second={id:'model-b',name:'Model B',effort:'xhigh',contextWindow:131072,maxOutputTokens:4096,reasoningEnabled:true,reasoningMap:{off:'',low:'low',medium:'medium',high:'high',xhigh:'high',max:'max'}};
 s.saveForSession('a','keeygeen',{...old,name:'My gateway',models:[...old.models,second],expectedRevision:old.revision});
 const loaded=new SettingsStore(s.directory);await loaded.init();const a=loaded.getForSession('keeygeen','a');
 assert.equal(a.name,'My gateway');assert.equal(a.models.find(m=>m.id==='model-b').contextWindow,131072);assert.equal(a.models.find(m=>m.id==='model-b').reasoningMap.xhigh,'high');
 const beforeB=loaded.getForSession('keeygeen','b');loaded.saveForSession('a','keeygeen',{...a,customPrompt:'Only A',expectedRevision:a.revision});
 const afterB=loaded.getForSession('keeygeen','b');assert.equal(afterB.revision,beforeB.revision);assert.notEqual(afterB.customPrompt,'Only A');
});
test('probe sends mapped API effort and respects disabled reasoning settings',async t=>{
 const calls=[];const s=await setup(t,async(url,request)=>{calls.push(JSON.parse(request.body));return {ok:true,status:200,text:async()=>JSON.stringify({choices:[{message:{content:'OK'}}]})};});
 let c=s.get('keeygeen');s.save('keeygeen',{...c,effort:'xhigh',reasoningMap:{...c.reasoningMap,xhigh:'high'},expectedRevision:c.revision});await s.probe('keeygeen');assert.equal(calls.at(-1).reasoning_effort,'high');
 c=s.get('keeygeen');s.save('keeygeen',{...c,reasoningEnabled:false,expectedRevision:c.revision});await s.probe('keeygeen');assert.equal('reasoning_effort' in calls.at(-1),false);assert.equal('thinking' in calls.at(-1),false);
});
test('invalid catalog and mapping rejected before saving',async t=>{
 const s=await setup(t),old=s.get('keeygeen');for(const patch of [{models:[...old.models,...old.models]},{reasoningMap:{...old.reasoningMap,xhigh:'bad\nvalue'}},{reasoningMap:{...old.reasoningMap,off:'high'}},{name:'x'.repeat(81)}])assert.throws(()=>s.save('keeygeen',{...old,...patch,expectedRevision:old.revision}));assert.equal(s.get('keeygeen').revision,old.revision);
});
