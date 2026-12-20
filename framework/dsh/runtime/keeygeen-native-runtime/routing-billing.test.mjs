import {test} from 'node:test';import assert from 'node:assert/strict';
import {billingBlocked} from './routing.mjs';

const session=events=>({snapshotEvents:()=>events});

test('billingBlocked detects a trailing billing/auth turn error',()=>{
 assert.equal(billingBlocked(session([{type:'turn/end',data:{reason:{kind:'error',error:{code:'AUTH',message:'403 insufficient balance'}}}}])),true);
 assert.equal(billingBlocked(session([{type:'turn/end',data:{reason:{kind:'completed'}}},{type:'turn/end',data:{reason:{kind:'error',error:{code:'AUTH',message:'402'}}}}])),true);
});

test('billingBlocked ignores normal, interrupted and unrelated errors',()=>{
 assert.equal(billingBlocked(session([{type:'turn/end',data:{reason:{kind:'completed'}}}])),false);
 assert.equal(billingBlocked(session([{type:'turn/end',data:{reason:{kind:'interrupted'}}}])),false);
 assert.equal(billingBlocked(session([{type:'turn/end',data:{reason:{kind:'error',error:{code:'PI_AI_ERROR',message:'stream closed'}}}}])),false);
 assert.equal(billingBlocked(session([])),false);
 assert.equal(billingBlocked({}),false);
});
