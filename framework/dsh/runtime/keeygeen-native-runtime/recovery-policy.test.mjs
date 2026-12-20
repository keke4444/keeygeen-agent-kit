import {test,mock} from 'node:test';import assert from 'node:assert/strict';
import {recoveryKind,startRecoveryMonitor} from './recovery-policy.mjs';
test('temporary transport failures stay retryable; user stops and permanent errors do not',()=>{
 for(const error of [{code:'TRANSPORT'},{code:'RATE_LIMIT',message:'429'},{code:'SERVER',message:'502'},{code:'TIMEOUT'}])assert.equal(recoveryKind({kind:'error',error}),'retry');
 assert.equal(recoveryKind({kind:'aborted',reason:{kind:'user'}}),'user-stop');
 assert.equal(recoveryKind({kind:'error',error:{code:'AUTH'}}),'billing');
 assert.equal(recoveryKind({kind:'error',error:{message:'prompt_too_long'}}),'blocked');
});
test('monitor polls repeatedly without overlap and stops on dispose',async()=>{
 mock.timers.enable({apis:['setTimeout','setInterval']});
 let calls=0,release;const errors=[];
 const stop=startRecoveryMonitor({delayMs:10,intervalMs:20,recover:()=>{calls++;return new Promise(r=>release=r);},onError:e=>errors.push(e)});
 try{mock.timers.tick(10);assert.equal(calls,1);mock.timers.tick(100);assert.equal(calls,1);release();await Promise.resolve();await Promise.resolve();mock.timers.tick(20);assert.equal(calls,2);stop();release();await Promise.resolve();mock.timers.tick(100);assert.equal(calls,2);assert.deepEqual(errors,[]);}finally{stop();mock.timers.reset();}
});
