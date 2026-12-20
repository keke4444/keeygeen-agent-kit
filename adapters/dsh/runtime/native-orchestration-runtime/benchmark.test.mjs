import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {verifyChallenge} from './benchmark.mjs';
function f(t,rows){const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'bench-'));t.after(()=>fs.rmSync(cwd,{recursive:true,force:true}));const envFile=path.join(cwd,'private.env');fs.writeFileSync(envFile,'BENCHMARK_TOKEN=fixture-credential\nBENCHMARK_BASE_URL=https://fixture.invalid\n');let calls=[];return{cwd,envFile,challengeId:'b',fetchImpl:async(url,opts)=>{calls.push({url:String(url),opts});assert.equal(opts.method,'GET');assert.equal(url.pathname,'/openapi/v1/challenges');assert.equal(opts.headers.BENCHMARK_TOKEN,'fixture-credential');return{ok:true,text:async()=>JSON.stringify(rows)};},calls};}
test('platform read-only verifier keeps1/4 partial, reports score and stopped runtime without leaking token',async t=>{
 const a=f(t,[{unique_code:'b',total_score:120,flag_count:4,correct_flag_count:1,is_completed:false,container_status:'stopped'}]);
 const result=await verifyChallenge(a);
 assert.equal(result.completed,false);assert.equal(result.receipt.running,false);
 assert.equal(result.score,120);assert.equal(result.scoreSource,'challenge.total_score');
 assert.equal(result.receipt.score_source,'challenge.total_score');
 assert.equal(result.authority,'live read-only platform response');
 assert.ok(!JSON.stringify(result).includes('fixture-credential'));assert.equal(a.calls.length,1);
});
test('four flags verifies complete; malformed platform data fails closed',async t=>{const a=f(t,[{unique_code:'b',flag_count:4,correct_flag_count:4,is_completed:true,container_status:'available'}]);assert.equal((await verifyChallenge(a)).completed,true);const b=f(t,[{unique_code:'b',is_completed:false}]);await assert.rejects(verifyChallenge(b),/统计/);});
test('platform score accepts points alias and fails closed on conflict or absence',async t=>{const alias=f(t,[{unique_code:'b',points:80,flag_count:1,correct_flag_count:0,is_completed:false,container_status:'stopped'}]);const a=await verifyChallenge(alias);assert.equal(a.score,80);assert.equal(a.scoreSource,'challenge.points');const conflict=f(t,[{unique_code:'b',total_score:100,points:80,flag_count:1,correct_flag_count:0,is_completed:false,container_status:'stopped'}]);const b=await verifyChallenge(conflict);assert.equal(b.score,null);assert.equal(b.scoreConflict,true);const missing=f(t,[{unique_code:'b',flag_count:1,correct_flag_count:0,is_completed:false,container_status:'stopped'}]);const c=await verifyChallenge(missing);assert.equal(c.score,null);assert.equal(c.scoreConflict,false);});
test('credential file cannot escape workspace and unknown challenge never guessed',async t=>{const a=f(t,[]);await assert.rejects(verifyChallenge(a),/未找到/);await assert.rejects(verifyChallenge({...a,envFile:process.execPath}),/当前工作区/);});
test('real response stream is bounded before full body allocation and is cancelled on limit',async t=>{
 const a=f(t,[]);let cancelled=false;
 a.fetchImpl=async()=>({ok:true,body:new ReadableStream({start(c){c.enqueue(new Uint8Array(4*1024*1024+1));},cancel(){cancelled=true;}})});
 await assert.rejects(verifyChallenge(a),/响应过大/);assert.equal(cancelled,true);
});
test('caller cancellation combines with independent timeout signal',async t=>{
 const a=f(t,[]),caller=new AbortController();caller.abort(new Error('caller cancelled'));
 a.signal=caller.signal;a.fetchImpl=async(_url,opts)=>{assert.notEqual(opts.signal,caller.signal);assert.equal(opts.signal.aborted,true);opts.signal.throwIfAborted();};
 await assert.rejects(verifyChallenge(a),/caller cancelled/);
});
