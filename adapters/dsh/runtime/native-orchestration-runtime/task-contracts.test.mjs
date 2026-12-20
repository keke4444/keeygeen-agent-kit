import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {TaskContracts,PLATFORM_AUTHORITY} from './task-contracts.mjs';

function setup(t){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'keeygeen-contracts-'));
  let clock=100000;
  const contracts=new TaskContracts({directory,now:()=>clock});
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  return {contracts,directory,advance:ms=>clock+=ms,clock:()=>clock};
}
function define(c,owner,key,kind='online',extra={}){
  return c.define(owner,{key,goal:`Review challenge ${key}`,worker:`worker-${key}`,kind,deadlineMs:60000,
    acceptance:['Record platform flag count and exact receipt','Release the exact container lease'],...extra});
}
function acquire(c,owner,key,challengeId=key,leaseId=`lease-${key}`){
  return c.acquire(owner,key,{challengeId,leaseId,containerRunning:true});
}
function platform(c,owner,key,values={}){
  return c.recordPlatform(owner,key,{is_completed:false,correct_flag_count:1,total_flag_count:4,running:true,
    receipt:{request:'fixture-only'},evidence:`fixture://${key}/platform`,...values});
}
function code(expected){return error=>error.code===expected;}

test('immutable task contract requires goal, worker, deadline, kind and acceptance',t=>{
  const {contracts:c}=setup(t);
  const task=define(c,'alice','one');
  assert.equal(task.status,'queued');assert.equal(task.deadlineAt,160000);
  assert.equal(task.authority,PLATFORM_AUTHORITY);assert.equal(task.platformVerified,false);
  assert.throws(()=>define(c,'alice','one'),code('TASK_EXISTS'));
  for(const invalid of [{goal:''},{worker:''},{kind:'lead'},{deadlineMs:0},{deadlineMs:0.5},{acceptance:[]}]){
    assert.throws(()=>define(c,'alice','invalid','online',invalid),code('INVALID_INPUT'));
  }
  assert.equal(c.status('alice').tasks.length,1);
});

test('allocation usage reports work without fixed per-kind quotas',t=>{
  const {contracts:c}=setup(t);
  for(let n=1;n<=5;n++)define(c,'alice',`on${n}`);
  for(let n=1;n<=4;n++)define(c,'alice',`off${n}`,'offline');
  for(let n=1;n<=3;n++)define(c,'alice',`verify${n}`,'verify');
  for(let n=1;n<=5;n++)acquire(c,'alice',`on${n}`);
  for(let n=1;n<=4;n++)c.acquire('alice',`off${n}`,{challengeId:`offline-${n}`});
  for(let n=1;n<=3;n++)c.acquire('alice',`verify${n}`,{challengeId:`verifier-${n}`});
  const status=c.status('alice');
  assert.deepEqual(status.allocationUsage,{online:5,offline:4,verify:3});
  assert.equal(status.capacity,undefined);
  assert.equal(status.lead,'independent of worker allocations');
});

test('task and progress ledgers persist facts, guesses, plan and stall checks',t=>{
  const {contracts:c}=setup(t);define(c,'alice','ledger');
  c.recordLedger('alice','ledger',{facts:['flag format NSSCTF{}','附件是 PE64'],guesses:['可能是 base64 变体'],plan:['跑 misc_triage.sh','按熵判断嵌入物']});
  c.recordProgress('alice','ledger',{stuck:false,planValid:true,nextAction:'binwalk 扫描'});
  c.recordProgress('alice','ledger',{stuck:true,planValid:false,replan:true,nextAction:'换假设：检查 PNG 尾部'});
  const task=c.status('alice',{key:'ledger'}).tasks[0];
  assert.equal(task.ledger.facts.length,2);assert.equal(task.ledger.guesses.length,1);assert.equal(task.ledger.plan.length,2);
  assert.equal(task.progress.steps,2);assert.equal(task.progress.stuck,1);assert.equal(task.progress.replans,1);
  assert.equal(task.progress.planValid,false);assert.equal(task.progress.nextAction,'换假设：检查 PNG 尾部');
});

test('global challenge, lease and worker claims reject conflicting assignments',t=>{
  const {contracts:c}=setup(t);
  define(c,'alice','owner');define(c,'bob','other');define(c,'alice','same-worker','online',{worker:'worker-owner'});
  acquire(c,'alice','owner','c-01','lease-c01');
  assert.throws(()=>acquire(c,'bob','other','c-01','lease-other'),code('CHALLENGE_OWNED'));
  assert.throws(()=>acquire(c,'bob','other','c-02','lease-c01'),code('LEASE_OWNED'));
  assert.throws(()=>acquire(c,'alice','same-worker','c-03','lease-c03'),code('WORKER_BUSY'));
  const before=c.status('alice');
  assert.equal(acquire(c,'alice','owner','c-01','lease-c01').allocation.challengeId,'c-01');
  assert.deepEqual(c.status('alice').allocationUsage,before.allocationUsage,'same exact acquisition is idempotent');
});

test('every owner-sensitive method rejects a foreign task and status hides its identities',t=>{
  const {contracts:c}=setup(t);define(c,'alice','secret');acquire(c,'alice','secret');
  for(const operation of [
    ()=>c.acquire('bob','secret',{challengeId:'x',leaseId:'y',containerRunning:true}),
    ()=>c.release('bob','secret',{challengeId:'secret',leaseId:'lease-secret',receipt:{closed:true},evidence:'fixture://closed'}),
    ()=>platform(c,'bob','secret'),
    ()=>c.preSubmit('bob','secret',{running:true,evidence:'fixture://running'}),
    ()=>c.routeCheck('bob','secret',{routeId:'x',stage:'connectivity',ok:true,evidence:'fixture://route'}),
    ()=>c.recordHypothesis('bob','secret',{hypothesis:'H1',ok:false,error:'fixture failure',evidence:'fixture://hypothesis'}),
    ()=>c.considerHint('bob','secret',{hintId:'hint',cost:{amount:50,unit:'points'},expectedBenefit:'Potential clue',evidence:'fixture://hint'}),
    ()=>c.status('bob',{key:'secret'})
  ])assert.throws(operation,code('NOT_OWNED'));
  const status=c.status('bob');assert.deepEqual(status.tasks,[]);
  assert.equal(JSON.stringify(status).includes('secret'),false);
});

test('online acquisition and pre-submit require an explicit current running observation',t=>{
  const {contracts:c}=setup(t);define(c,'alice','one');
  for(const containerRunning of [false,undefined,null]){
    assert.throws(()=>c.acquire('alice','one',{challengeId:'one',leaseId:'lease-one',containerRunning}),code('CONTAINER_NOT_RUNNING'));
  }
  acquire(c,'alice','one');
  for(const running of [false,undefined,null]){
    assert.throws(()=>c.preSubmit('alice','one',{running,evidence:'fixture://observed-state'}),code('CONTAINER_NOT_RUNNING'));
  }
  assert.throws(()=>c.preSubmit('alice','one',{running:true}),code('EVIDENCE_REQUIRED'));
  const gate=c.preSubmit('alice','one',{running:true,evidence:'fixture://fresh-running'});
  assert.equal(gate.allowed,true);assert.equal(gate.submitted,false);assert.equal(gate.platformVerified,false);
  assert.equal(gate.authority,PLATFORM_AUTHORITY);assert.equal(gate.leaseId,'lease-one');
  define(c,'alice','reverse','offline');c.acquire('alice','reverse',{challengeId:'f-01'});
  assert.throws(()=>c.preSubmit('alice','reverse',{running:true,evidence:'fixture://running'}),code('ONLINE_LEASE_REQUIRED'));
});

test('multi-Flag remains partial after 1/4 and narrative SOLVED never completes it',t=>{
  const {contracts:c}=setup(t);define(c,'alice','multi');acquire(c,'alice','multi');
  let task=platform(c,'alice','multi');
  assert.equal(task.status,'partial');assert.equal(task.completed,false);
  assert.equal(c.status('alice').allocationUsage.online,1,'partial evidence cannot release a live lease');
  assert.throws(()=>platform(c,'alice','multi',{correct_flag_count:undefined,total_flag_count:undefined,is_completed:undefined,
    receipt:{text:'SOLVED: found one flag, everything finished'}}),code('PLATFORM_STATUS_REQUIRED'));
  assert.equal(c.status('alice').tasks[0].completed,false);assert.equal(c.status('alice').tasks[0].status,'partial');
  task=platform(c,'alice','multi',{correct_flag_count:4,total_flag_count:4});
  assert.equal(task.completed,true);assert.equal(task.status,'completed');
  assert.equal(task.authority,PLATFORM_AUTHORITY);assert.equal(task.platform.verified,false);
  assert.equal(c.status('alice').allocationUsage.online,1,'completion does not invent a closed-container receipt');
  assert.throws(()=>c.preSubmit('alice','multi',{running:true,evidence:'fixture://running'}),code('TASK_COMPLETED'));
});

test('platform score and progress persist in contract status; conflicting scores remain unknown',t=>{
  const {contracts:c}=setup(t);define(c,'alice','score');acquire(c,'alice','score');
  const value={is_completed:false,correct_flag_count:1,total_flag_count:3,running:true,score:240,score_source:'challenge.total_score',score_conflict:false,
    receipt:{is_completed:false,correct_flag_count:1,total_flag_count:3,running:true,score:240,score_source:'challenge.total_score'},evidence:'fixture://platform-score'};
  c.recordPlatform('alice','score',value);
  let task=c.status('alice').tasks[0];assert.equal(task.score,240);assert.equal(task.scoreSource,'challenge.total_score');assert.equal(task.scoreConflict,false);assert.equal(task.correct_flag_count,1);assert.equal(task.total_flag_count,3);
  c.recordPlatform('alice','score',{...value,score:null,score_source:null,score_conflict:true,receipt:{...value.receipt,score:null,score_conflict:true}});
  task=c.status('alice').tasks[0];assert.equal(task.score,null);assert.equal(task.scoreSource,null);assert.equal(task.scoreConflict,true);
  assert.throws(()=>c.recordPlatform('alice','score',{...value,score:240,score_conflict:true}),code('CONTRADICTING_SCORE'));
});

test('platform is_completed true independently permits completion, malformed count claims do not',t=>{
  const {contracts:c}=setup(t);define(c,'alice','done');acquire(c,'alice','done');
  const task=platform(c,'alice','done',{is_completed:true,correct_flag_count:undefined,total_flag_count:undefined});
  assert.equal(task.completed,true);
  for(const values of [
    {correct_flag_count:1,total_flag_count:0},
    {correct_flag_count:5,total_flag_count:4},
    {correct_flag_count:1,total_flag_count:undefined},
    {correct_flag_count:0.5,total_flag_count:4},
    {is_completed:'true'}, {running:'yes'}
  ])assert.throws(()=>platform(c,'alice','done',values),code('INVALID_INPUT'));
  assert.throws(()=>platform(c,'alice','done',{receipt:{challengeId:'wrong'}}),code('LEASE_MISMATCH'));
  assert.throws(()=>platform(c,'alice','done',{receipt:{is_completed:true}}),code('CONTRADICTING_RECEIPT'));
});

test('release needs matching challenge/lease and affirmative close evidence before reuse',t=>{
  const {contracts:c}=setup(t);define(c,'alice','one');define(c,'bob','two');acquire(c,'alice','one','c-01','lease-01');
  for(const values of [
    {challengeId:'other',leaseId:'lease-01',receipt:{closed:true}},
    {challengeId:'c-01',leaseId:'other',receipt:{closed:true}},
    {challengeId:'c-01',leaseId:'lease-01',receipt:{closed:true,leaseId:'other'}}
  ])assert.throws(()=>c.release('alice','one',{...values,evidence:'fixture://close'}),code('LEASE_MISMATCH'));
  assert.throws(()=>c.release('alice','one',{challengeId:'c-01',leaseId:'lease-01',receipt:{accepted:true},evidence:'fixture://request'}),code('RELEASE_UNCONFIRMED'));
  assert.throws(()=>c.release('alice','one',{challengeId:'c-01',leaseId:'lease-01',receipt:{released:true}}),code('EVIDENCE_REQUIRED'));
  assert.equal(c.status('alice').allocationUsage.online,1);
  const released=c.release('alice','one',{challengeId:'c-01',leaseId:'lease-01',receipt:{released:true,challengeId:'c-01',leaseId:'lease-01'},evidence:'fixture://released'});
  assert.equal(released.allocation,null);assert.equal(released.release.authority,PLATFORM_AUTHORITY);
  acquire(c,'bob','two','c-01','lease-02');
  assert.equal(c.status('bob').tasks[0].allocated,true,'released challenge is reusable by another task');
});

test('explicit platformAutoClosed releases even partial tasks without pretending all Flags solved',t=>{
  const {contracts:c}=setup(t);define(c,'alice','multi');acquire(c,'alice','multi');platform(c,'alice','multi');
  const task=c.release('alice','multi',{challengeId:'multi',leaseId:'lease-multi',platformAutoClosed:true,evidence:'fixture://platform-auto-closed'});
  assert.equal(task.completed,false);assert.equal(task.status,'partial');assert.equal(task.allocation,null);
  assert.equal(c.status('alice').allocationUsage.online,0);
  assert.throws(()=>acquire(c,'alice','multi','different-challenge','new-lease'),code('CHALLENGE_MISMATCH'));
  acquire(c,'alice','multi','multi','new-lease');assert.equal(c.status('alice').tasks[0].status,'partial');
});

test('offline and verify lanes release with local evidence without touching online container receipts',t=>{
  const {contracts:c}=setup(t);
  for(const kind of ['offline','verify']){
    define(c,'alice',kind,kind);c.acquire('alice',kind,{challengeId:`fixture-${kind}`});
    const task=c.release('alice',kind,{challengeId:`fixture-${kind}`,evidence:`fixture://${kind}/handoff`});
    assert.equal(task.allocation,null);assert.equal(c.status('alice').allocationUsage[kind],0);
  }
});

test('deadline gates new work/submission but never erases a running lease or forbids its release',t=>{
  const {contracts:c,advance}=setup(t);define(c,'alice','short','online',{deadlineMs:50});acquire(c,'alice','short');advance(51);
  assert.equal(c.status('alice').tasks[0].overdue,true);
  assert.equal(c.status('alice').allocationUsage.online,1,'deadline is not proof a container was closed');
  assert.throws(()=>c.preSubmit('alice','short',{running:true,evidence:'fixture://running'}),code('DEADLINE_EXCEEDED'));
  c.release('alice','short',{challengeId:'short',leaseId:'lease-short',receipt:{closed:true},evidence:'fixture://closed'});
  assert.throws(()=>acquire(c,'alice','short'),code('DEADLINE_EXCEEDED'));
});

test('route gating requires connectivity, full protocol roundtrip and small batch in order',t=>{
  const {contracts:c}=setup(t);define(c,'alice','route');acquire(c,'alice','route');
  const check=(stage,ok=true,extra={})=>c.routeCheck('alice','route',{routeId:'vpn-http',stage,ok,evidence:`fixture://route/${stage}`,error:ok?undefined:'fixture failure',...extra});
  assert.throws(()=>check('protocol'),code('ROUTE_PREREQUISITE'));
  assert.throws(()=>check('small-batch'),code('ROUTE_PREREQUISITE'));
  assert.equal(check('connectivity',false).canIncreaseConcurrency,false);
  assert.throws(()=>check('protocol'),code('ROUTE_PREREQUISITE'));
  check('connectivity');check('protocol');assert.equal(check('small-batch').canIncreaseConcurrency,true);
  assert.equal(c.status('alice').tasks[0].routes['vpn-http'].canIncreaseConcurrency,true);
  check('connectivity',false);
  assert.equal(c.status('alice').tasks[0].routes['vpn-http'].canIncreaseConcurrency,false,'failed prerequisite invalidates old downstream successes');
  assert.throws(()=>check('small-batch'),code('ROUTE_PREREQUISITE'));
});

test('three failures demand a changed hypothesis without closing task, success/different hypothesis resets streak',t=>{
  const {contracts:c}=setup(t);define(c,'alice','hypothesis');acquire(c,'alice','hypothesis');
  const observe=(hypothesis,ok=false)=>c.recordHypothesis('alice','hypothesis',{hypothesis,ok,error:ok?undefined:'fixture false',evidence:'fixture://hypothesis'});
  assert.equal(observe('H1').mustChangeHypothesis,false);observe('H1');
  const third=observe('H1');assert.equal(third.failures,3);assert.equal(third.mustChangeHypothesis,true);
  assert.equal(third.taskStatus,'active');assert.equal(third.taskActive,true);
  assert.equal(observe('H2').mustChangeHypothesis,false);
  observe('H2');assert.equal(observe('H2',true).failures,0);
});

test('hint decision is cost-aware and inert until explicitly approved; it never consumes a hint',t=>{
  const {contracts:c}=setup(t);define(c,'alice','hint');
  assert.throws(()=>c.considerHint('alice','hint',{hintId:'hint-1',expectedBenefit:'Find missing protocol field',evidence:'fixture://hint'}),code('INVALID_INPUT'));
  const args={hintId:'hint-1',cost:{amount:100,unit:'points'},expectedBenefit:'Save more than ten minutes',evidence:'fixture://hint'};
  const pending=c.considerHint('alice','hint',args);assert.equal(pending.approved,false);assert.equal(pending.consumed,false);
  const reviewed=c.considerHint('alice','hint',{...args,approved:true});assert.equal(reviewed.approved,true);assert.equal(reviewed.consumed,false);
});

test('state persists atomically, reload does not free claims, and status cannot mutate stored state',t=>{
  const {contracts:c,directory,clock}=setup(t);define(c,'alice','one');acquire(c,'alice','one');platform(c,'alice','one');
  const reloaded=new TaskContracts({directory,now:clock});
  assert.equal(reloaded.status('alice').tasks[0].status,'partial');assert.equal(reloaded.status('alice').allocationUsage.online,1);
  const status=reloaded.status('alice');status.tasks[0].completed=true;
  assert.equal(reloaded.status('alice').tasks[0].completed,false);
  assert.deepEqual(fs.readdirSync(directory),['task-contracts.json']);
  const another=new TaskContracts({directory,now:clock});define(another,'bob','two');
  assert.equal(c.status('bob').tasks.length,1,'each operation reads current atomic state, including same-process peer changes');
});

test('malformed persisted state is not silently reset',t=>{
  const {directory}=setup(t);fs.writeFileSync(path.join(directory,'task-contracts.json'),'{bad');
  assert.throws(()=>new TaskContracts({directory}),SyntaxError);
  fs.writeFileSync(path.join(directory,'task-contracts.json'),JSON.stringify({version:1,tasks:[]}));
  assert.throws(()=>new TaskContracts({directory}),code('INVALID_STATE'));
});
