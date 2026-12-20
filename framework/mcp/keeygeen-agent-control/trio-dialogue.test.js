import test from 'node:test';import assert from 'node:assert/strict';import {parseTrioMessage}from './trio-dialogue.js';
test('greetings and arbitrary text do not start tasks',()=>{for(const s of ['你好','123','你是什么agent','帮我看看'])assert.equal(parseTrioMessage(s).action,'conversation');});
test('explicit task retains original mission',()=>{assert.deepEqual(parseTrioMessage('开始任务：\n目标：127.0.0.1\n要求：仅测试'),{action:'start',mission:'目标：127.0.0.1\n要求：仅测试'});});
test('status and guidance are distinct from task launch',()=>{assert.equal(parseTrioMessage('状态').action,'status');assert.deepEqual(parseTrioMessage('补充要求：不要扫描'),{action:'guidance',message:'不要扫描'});});
