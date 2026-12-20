import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const read=name=>fs.readFileSync(new URL(name,import.meta.url),'utf8');
test('coordination presets are declared once, in the web profile',()=>{
 const entries=JSON.parse(read('./cordis.patch.yml'));
 const ids=entries.flatMap(e=>e.insert||[]).filter(x=>x.name==='@deepseek-ai/dsh-agent-preset').map(x=>x.config.id).sort();
 assert.deepEqual(ids,[]);
 const profile=fs.readFileSync(path.join(process.env.DSH_HOME||path.join(os.homedir(),'.dsh'),'profiles','web','cordis.patch.yml'),'utf8');
 assert.match(profile,/id: keeygeen-pentest\n/);
 assert.match(profile,/name: 【KeeYGeeN】全自动综合渗透/);
 assert.doesNotMatch(profile,/id: keeygeen-pentest-ops/);
 assert.doesNotMatch(profile,/id: pentestgpt\n/);
 assert.doesNotMatch(profile,/id: pentestagent\n/);
});
test('direct adapter, model registration and UI branches are removed',()=>{
 const host=read('./host.mjs'),client=read('./client.js');
 for(const text of [host,client])assert.doesNotMatch(text,/native_agent_run|NativeAdapter|directReceipt/);
 assert.doesNotMatch(host,/registerAdapter/);
 assert.match(host,/native_agents_dispatch/);assert.match(host,/native_agents_result/);assert.match(host,/native_team_cycle/);
 assert.match(client,/Agent 控制面板/);
});
