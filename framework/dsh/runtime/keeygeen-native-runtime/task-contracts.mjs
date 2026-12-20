import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {atomic} from './runtime.mjs';
import {buildCompetitionProfile,checkSubmissionCandidate,normalizeFlagCandidate} from './submission-gate.mjs';

/** Task kinds categorize work; they do not impose default allocation quotas. */
export const PLATFORM_AUTHORITY='caller-reported platform receipt';
const KINDS=['online','offline','verify'];
const STAGES=['connectivity','protocol','small-batch'];
const copy=value=>JSON.parse(JSON.stringify(value));
const empty=()=>({version:1,tasks:{}});
function fail(code,message){throw Object.assign(new Error(message),{code});}
function text(value,name,max=8000){if(typeof value!=='string'||!value.trim()||value.length>max)fail('INVALID_INPUT',`${name} must be a nonempty string of at most ${max} characters`);return value;}
function stringOrEmpty(value,max=2000){return typeof value==='string'?value.slice(0,max):'';}
function evidence(value){
  const values=typeof value==='string'?[value]:value;
  if(!Array.isArray(values)||!values.length||values.length>32)fail('EVIDENCE_REQUIRED','Nonempty evidence reference(s) required');
  return values.map(item=>text(item,'evidence',4096));
}
function receipt(value){
  if(!value||typeof value!=='object'||Array.isArray(value))fail('RECEIPT_REQUIRED','A caller-reported platform receipt object is required');
  try{return copy(value);}catch{fail('INVALID_INPUT','Receipt must be JSON serializable');}
}
function identifier(owner,key){text(owner,'owner',200);text(key,'key',128);return JSON.stringify([owner,key]);}
function validateState(state){
  if(state?.version!==1||!state.tasks||typeof state.tasks!=='object'||Array.isArray(state.tasks))fail('INVALID_STATE','Invalid task-contract state; refusing to reset it');
  for(const [id,task] of Object.entries(state.tasks)){
    if(!task||identifier(task.owner,task.key)!==id||!KINDS.includes(task.kind)||!Number.isSafeInteger(task.deadlineAt)||!Array.isArray(task.history)||!task.routes||!task.hypotheses)fail('INVALID_STATE','Invalid persisted task contract');
    if(task.allocation&&(!task.allocation.challengeId||(task.kind==='online'&&!task.allocation.leaseId)))fail('INVALID_STATE','Invalid persisted task allocation');
  }
  return state;
}

function submissionBucket(task,challengeId){
  task.submissions??={};
  return task.submissions[challengeId]??={records:[],tickets:[],attempts:0};
}

function allSubmissionRecords(state,owner,challengeId){
  return Object.values(state.tasks)
    .filter(task=>task.owner===owner)
    .flatMap(task=>task.submissions?.[challengeId]?.records||[]);
}

/**
 * Synchronous state-only contract controller. It performs no HTTP calls, flag submission,
 * hint consumption, process control or credential storage. One Host serializes mutations;
 * atomic replacement protects file integrity, not concurrent writers in separate processes.
 */
export class TaskContracts {
  constructor({directory,now=Date.now}={}){
    text(directory,'directory',4096);
    if(typeof now!=='function')fail('INVALID_INPUT','now must be a clock function');
    this.file=path.join(path.resolve(directory),'task-contracts.json');this.now=now;
    if(!fs.existsSync(this.file))atomic(this.file,empty());
    this._read();
  }
  _read(){return validateState(JSON.parse(fs.readFileSync(this.file,'utf8')));}
  _own(state,owner,key){const task=state.tasks[identifier(owner,key)];if(!task)fail('NOT_OWNED','Task does not exist or is not owned by this session');return task;}
  _mutate(owner,key,operation){
    const state=this._read(),task=this._own(state,owner,key),time=this.now();
    const result=operation(task,state,time);
    task.updatedAt=time;atomic(this.file,state);return copy(result);
  }
  _view(task,time=this.now()){
    return {...copy(task),overdue:time>task.deadlineAt,authority:PLATFORM_AUTHORITY,
      platformVerified:false,leaseVerified:false};
  }
  _note(task,time,action,data={}){task.history.push({at:time,action,...copy(data)});}
  _active(task){if(!task.allocation)fail('NOT_ACQUIRED','Task must acquire its allocation and challenge first');}
  _deadline(task,time){if(time>task.deadlineAt)fail('DEADLINE_EXCEEDED','Task deadline exceeded; release or define a new reviewed task');}

  /** Define an immutable goal/worker/kind/deadline/acceptance contract, initially queued. */
  define(owner,{key,goal,worker,kind,deadlineMs,acceptance}={}){
    const id=identifier(owner,key);text(goal,'goal');text(worker,'worker',200);
    if(!KINDS.includes(kind))fail('INVALID_INPUT','kind must be online, offline or verify');
    if(!Number.isSafeInteger(deadlineMs)||deadlineMs<1)fail('INVALID_INPUT','deadlineMs must be a positive safe-integer duration');
    const accepted=typeof acceptance==='string'?[text(acceptance,'acceptance')]:acceptance;
    if(!Array.isArray(accepted)||!accepted.length||accepted.length>32)fail('INVALID_INPUT','acceptance must contain nonempty verifiable criteria');
    const criteria=accepted.map(item=>text(item,'acceptance'));
    const state=this._read(),time=this.now();
    if(!Number.isSafeInteger(time+deadlineMs))fail('INVALID_INPUT','Deadline exceeds supported clock range');
    if(Object.hasOwn(state.tasks,id))fail('TASK_EXISTS','Task key already exists; it will not be overwritten');
    const task={owner,key,goal,worker,kind,acceptance:criteria,createdAt:time,updatedAt:time,
      deadlineAt:time+deadlineMs,status:'queued',completed:false,allocation:null,challengeId:null,
      platform:null,routes:{},hypotheses:{last:null,failures:0,mustChangeHypothesis:false},
      ledger:{facts:[],guesses:[],plan:[]},progress:{steps:0,stuck:0,replans:0,nextAction:null,lastAt:null},
      history:[]};
    this._note(task,time,'defined');state.tasks[id]=task;atomic(this.file,state);return this._view(task,time);
  }

  /** Acquire one task allocation. Online tasks require a running container lease. */
  acquire(owner,key,{challengeId,leaseId,containerRunning}={}){
    text(challengeId,'challengeId',200);
    return this._mutate(owner,key,(task,state,time)=>{
      this._deadline(task,time);
      if(task.completed)fail('TASK_COMPLETED','Completed task cannot reacquire work');
      if(task.challengeId&&task.challengeId!==challengeId)fail('CHALLENGE_MISMATCH','A task contract stays bound to its first challenge; define a new task for different work');
      if(task.kind==='online'){
        text(leaseId,'leaseId',200);
        if(containerRunning!==true)fail('CONTAINER_NOT_RUNNING','An explicitly running container is required');
      }else if(leaseId!==undefined)fail('INVALID_INPUT','Offline and verify lanes do not hold online container leases');
      if(task.allocation){
        if(task.allocation.challengeId===challengeId&&task.allocation.leaseId===(task.kind==='online'?leaseId:null))return this._view(task,time);
        fail('ALREADY_ACQUIRED','Release the current allocation with evidence before acquiring another');
      }
      const allocated=Object.values(state.tasks).filter(item=>item.allocation);
      if(allocated.some(item=>item.allocation.challengeId===challengeId))fail('CHALLENGE_OWNED','Challenge already belongs to another allocated task');
      if(task.kind==='online'&&allocated.some(item=>item.kind==='online'&&item.allocation.leaseId===leaseId))fail('LEASE_OWNED','Lease already belongs to another allocated task');
      if(allocated.some(item=>item.owner===owner&&item.worker===task.worker))fail('WORKER_BUSY','Worker already owns another allocated task');
      task.challengeId=challengeId;task.allocation={challengeId,leaseId:task.kind==='online'?leaseId:null,acquiredAt:time,
        containerRunning:task.kind==='online'?true:null,authority:PLATFORM_AUTHORITY};
      task.status=task.platform?.correct_flag_count>0?'partial':'active';
      this._note(task,time,'acquired',{challengeId,leaseId:task.allocation.leaseId});return this._view(task,time);
    });
  }

  /**
   * Free only this task's exact allocation. An online slot requires binding-matched
   * closed/released receipt + evidence, or an explicit platformAutoClosed + evidence.
   */
  release(owner,key,{challengeId,leaseId,receipt:reported,evidence:proof,platformAutoClosed=false}={}){
    const refs=evidence(proof);
    return this._mutate(owner,key,(task,_state,time)=>{
      this._active(task);const allocation=task.allocation;
      if(challengeId!==allocation.challengeId||(task.kind==='online'&&leaseId!==allocation.leaseId))fail('LEASE_MISMATCH','Release must name this allocation\'s exact challenge and lease');
      let report=null;
      if(task.kind==='online'){
        if(platformAutoClosed!==true){
          report=receipt(reported);
          if(report.closed!==true&&report.released!==true)fail('RELEASE_UNCONFIRMED','A closed/released receipt is required; a request or narration is insufficient');
        }else if(reported!==undefined)report=receipt(reported);
        if(report&&((report.challengeId!==undefined&&report.challengeId!==challengeId)||(report.leaseId!==undefined&&report.leaseId!==leaseId)))fail('LEASE_MISMATCH','Receipt identifiers do not match the allocation');
      }else if(platformAutoClosed)fail('INVALID_INPUT','Offline/verify lanes cannot report auto-closed containers');
      const released={...allocation,releasedAt:time,platformAutoClosed:platformAutoClosed===true,receipt:report,evidence:refs,authority:PLATFORM_AUTHORITY};
      this._note(task,time,'released',released);task.allocation=null;
      task.status=task.completed?'completed':'partial';return {...this._view(task,time),release:released};
    });
  }

  /** Record data supplied by the caller; this does not independently verify the platform. */
  recordPlatform(owner,key,{is_completed,correct_flag_count,total_flag_count,running,score:reportedScore,score_source:scoreSource,score_conflict:scoreConflict,receipt:reported,evidence:proof}={}){
    const refs=evidence(proof),report=receipt(reported);
    if(is_completed!==undefined&&typeof is_completed!=='boolean')fail('INVALID_INPUT','is_completed must be boolean');
    if(running!==undefined&&typeof running!=='boolean')fail('INVALID_INPUT','running must be boolean');
    if(reportedScore!==undefined&&reportedScore!==null&&(!Number.isFinite(reportedScore)||reportedScore<0))fail('INVALID_INPUT','score must be a nonnegative finite number or null');
    if(scoreSource!==undefined&&scoreSource!==null)text(scoreSource,'score_source',200);
    if(scoreConflict!==undefined&&typeof scoreConflict!=='boolean')fail('INVALID_INPUT','score_conflict must be boolean');
    if(scoreConflict===true&&reportedScore!=null)fail('CONTRADICTING_SCORE','Conflicting score fields must be recorded as unknown');
    const hasCounts=correct_flag_count!==undefined||total_flag_count!==undefined;
    if(is_completed===undefined&&!hasCounts)fail('PLATFORM_STATUS_REQUIRED','SOLVED narration is insufficient: supply is_completed or both platform flag counts');
    if(hasCounts&&(!Number.isSafeInteger(correct_flag_count)||correct_flag_count<0||!Number.isSafeInteger(total_flag_count)||total_flag_count<1||correct_flag_count>total_flag_count))fail('INVALID_INPUT','Flag counts must be 0 <= correct <= total with total > 0');
    return this._mutate(owner,key,(task,_state,time)=>{
      if(!task.challengeId)fail('NOT_ACQUIRED','Record platform receipts only after challenge assignment');
      for(const field of ['is_completed','correct_flag_count','total_flag_count','running']){
        const supplied={is_completed,correct_flag_count,total_flag_count,running}[field];
        if(supplied!==undefined&&report[field]!==undefined&&report[field]!==supplied)fail('CONTRADICTING_RECEIPT','Normalized platform fields contradict the supplied receipt');
      }
      if((report.challengeId!==undefined&&report.challengeId!==task.challengeId)||(report.leaseId!==undefined&&task.allocation&&report.leaseId!==task.allocation.leaseId))fail('LEASE_MISMATCH','Platform receipt does not match this task');
      const completed=is_completed===true||(hasCounts&&correct_flag_count===total_flag_count);
      task.platform={is_completed:is_completed??null,correct_flag_count:hasCounts?correct_flag_count:null,
        total_flag_count:hasCounts?total_flag_count:null,running:running??null,score:scoreConflict===true?null:reportedScore??null,
        scoreSource:scoreConflict===true?null:scoreSource??null,scoreConflict:scoreConflict===true,
        receipt:report,evidence:refs,reportedAt:time,authority:PLATFORM_AUTHORITY,verified:false};
      task.completed=completed;task.status=completed?'completed':hasCounts&&correct_flag_count>0?'partial':task.allocation?'active':'partial';
      if(task.allocation&&running!==undefined)task.allocation.containerRunning=running;
      this._note(task,time,'platform-recorded',{completed,correct_flag_count:task.platform.correct_flag_count,total_flag_count:task.platform.total_flag_count,score:task.platform.score,scoreSource:task.platform.scoreSource,scoreConflict:task.platform.scoreConflict});
      return this._view(task,time);
    });
  }

  /**
   * Persist competition discovery without asserting that it is correct.
   * The caller supplies platform metadata, docs/search evidence, flag examples
   * or an explicit pattern. No network request is made here.
   */
  submissionProfile(owner,key,input={}){
    return this._mutate(owner,key,(task,_state,time)=>{
      task.competition=buildCompetitionProfile(input,task.competition||null);
      this._note(task,time,'submission-profile',{
        platformUrl:task.competition.platformUrl||null,
        discoveredFrom:task.competition.discoveredFrom||null,
        patterns:task.competition.patterns?.length||0,
        examples:task.competition.flagExamples?.length||0,
        attemptLimit:task.competition.attemptLimit,
      });
      return {owner,key,challengeId:task.challengeId||null,profile:task.competition};
    });
  }

  /**
   * Check a candidate but do not submit it. Returns a short-lived ticket that
   * submissionRecord requires after the real platform response.
   */
  submissionCheck(owner,key,{challengeId,cid,challenge_id,candidate,flag,profile={},evidence:proof}={}){
    const refs=proof===undefined?[]:evidence(proof);
    return this._mutate(owner,key,(task,state,time)=>{
      this._deadline(task,time);
      const normalizedChallengeId=text(challengeId||cid||challenge_id,'challengeId',200);
      if(task.completed)fail('TASK_COMPLETED','Task is already complete');
      if(profile&&Object.keys(profile).length){
        task.competition=buildCompetitionProfile({...profile,evidence:[...(profile.evidence||[]),...refs]},task.competition||null);
      }
      const bucket=submissionBucket(task,normalizedChallengeId);
      const history=allSubmissionRecords(state,owner,normalizedChallengeId);
      const result=checkSubmissionCandidate({
        profile:task.competition||{},
        candidate:candidate??flag,
        challengeId:normalizedChallengeId,
        history,
        taskCompleted:task.completed===true,
        platformComplete:task.platform?.is_completed===true,
        totalFlags:task.platform?.total_flag_count,
        correctFlags:task.platform?.correct_flag_count,
      });
      if(!result.allowed){
        this._note(task,time,'submission-check-rejected',{challengeId:normalizedChallengeId,code:result.code||null,normalizedFlag:result.normalizedFlag||null});
        return {...result,owner,key,challengeId:normalizedChallengeId,checkedAt:time,evidence:refs,submitted:false};
      }
      const ticket={
        id:crypto.randomUUID(),
        challengeId:normalizedChallengeId,
        normalizedFlag:result.normalizedFlag,
        formatCertainty:result.formatCertainty,
        createdAt:time,
        usedAt:null,
      };
      bucket.tickets.push(ticket);
      bucket.tickets=bucket.tickets.slice(-40);
      this._note(task,time,'submission-checked',{challengeId:normalizedChallengeId,ticketId:ticket.id,formatCertainty:result.formatCertainty,attempts:result.attempts});
      return {...result,owner,key,ticketId:ticket.id,checkedAt:time,evidence:refs};
    });
  }

  /**
   * Record the real platform outcome after submissionRecord is paired with a
   * prior submissionCheck ticket. `accepted` means the platform accepted it;
   * this controller remains caller-reported and does not verify the receipt.
   */
  submissionRecord(owner,key,{ticketId,challengeId,cid,challenge_id,candidate,flag,outcome,receipt:reported,evidence:proof,reason=''}={}){
    const refs=proof===undefined?[]:evidence(proof);
    if(!['accepted','rejected','submitted'].includes(outcome))fail('INVALID_INPUT','outcome must be accepted, rejected or submitted');
    return this._mutate(owner,key,(task,_state,time)=>{
      const normalizedChallengeId=text(challengeId||cid||challenge_id,'challengeId',200);
      const bucket=submissionBucket(task,normalizedChallengeId);
      const ticket=bucket.tickets.find(row=>row.id===ticketId);
      if(!ticket)fail('SUBMISSION_CHECK_REQUIRED','Submission must use a ticket returned by submissionCheck for this challenge');
      if(ticket.challengeId!==normalizedChallengeId)fail('SUBMISSION_TICKET_MISMATCH','Submission ticket belongs to a different challenge');
      if(ticket.usedAt)fail('SUBMISSION_TICKET_USED','Submission ticket was already consumed');
      if((candidate??flag)!==undefined){
        const normalized=normalizeFlagCandidate(candidate??flag);
        if(!normalized.ok||normalized.normalized!==ticket.normalizedFlag)fail('SUBMISSION_CANDIDATE_MISMATCH','Recorded candidate differs from the checked candidate');
      }
      let report=null;
      if(reported!==undefined)report=receipt(reported);
      const record={
        id:crypto.randomUUID(),
        ticketId:ticket.id,
        challengeId:normalizedChallengeId,
        normalizedFlag:ticket.normalizedFlag,
        outcome,
        receipt:report,
        evidence:refs,
        reason:stringOrEmpty(reason),
        at:time,
      };
      ticket.usedAt=time;
      bucket.attempts+=1;
      bucket.records.push(record);
      bucket.records=bucket.records.slice(-100);
      if(outcome==='accepted'){
        task.acceptedFlags??=[];
        if(!task.acceptedFlags.some(row=>row.challengeId===normalizedChallengeId&&row.normalizedFlag===ticket.normalizedFlag)){
          task.acceptedFlags.push({challengeId:normalizedChallengeId,normalizedFlag:ticket.normalizedFlag,at:time,receipt:report});
        }
        task.status=task.completed?'completed':'partial';
      }else if(outcome==='rejected'&&task.status!=='completed')task.status=task.allocation?'active':'partial';
      this._note(task,time,'submission-recorded',{challengeId:normalizedChallengeId,outcome,ticketId:ticket.id,receipt:!!report});
      return {owner,key,challengeId:normalizedChallengeId,...record,
        remaining:Math.max(0,(task.competition?.attemptLimit||3)-bucket.attempts)};
    });
  }

  submissionStatus(owner,key,{challengeId}={}){
    const state=this._read(),task=this._own(state,owner,key);
    const ids=challengeId?[text(challengeId,'challengeId',200)]:Object.keys(task.submissions||{});
    return {owner,key,profile:task.competition||null,challenges:Object.fromEntries(ids.map(cid=>{
      const bucket=task.submissions?.[cid]||{records:[],tickets:[],attempts:0};
      const limit=task.competition?.attemptLimit||3;
      return [cid,{attempts:bucket.attempts,limit,remaining:Math.max(0,limit-bucket.attempts),
        accepted:bucket.records.filter(row=>row.outcome==='accepted'),rejected:bucket.records.filter(row=>row.outcome==='rejected'),
        last:bucket.records.at(-1)||null}];
    }))};
  }

  /** Submission gate only: never sends a flag or contacts a platform. */
  preSubmit(owner,key,{running,evidence:proof}={}){
    const refs=evidence(proof),state=this._read(),task=this._own(state,owner,key),time=this.now();
    this._active(task);this._deadline(task,time);
    if(task.kind!=='online')fail('ONLINE_LEASE_REQUIRED','Submission requires a separately acquired online container lane');
    if(running!==true)fail('CONTAINER_NOT_RUNNING','Stopped or unknown container state cannot pass submission checks');
    if(task.completed)fail('TASK_COMPLETED','Caller already reports the task complete; review before submitting again');
    return {allowed:true,submitted:false,owner,key,challengeId:task.allocation.challengeId,leaseId:task.allocation.leaseId,
      checkedAt:time,evidence:refs,authority:PLATFORM_AUTHORITY,platformVerified:false};
  }

  /** Record sequential route checks. Failure invalidates downstream successes. */
  routeCheck(owner,key,{routeId,stage,ok,evidence:proof,error}={}){
    text(routeId,'routeId',200);const index=STAGES.indexOf(stage),refs=evidence(proof);
    if(index<0||typeof ok!=='boolean')fail('INVALID_INPUT','stage must be connectivity, protocol or small-batch and ok must be boolean');
    if(!ok)text(error,'error');
    return this._mutate(owner,key,(task,_state,time)=>{
      const route=Object.hasOwn(task.routes,routeId)?task.routes[routeId]:{checks:{},history:[]};
      if(STAGES.slice(0,index).some(prior=>route.checks[prior]?.ok!==true))fail('ROUTE_PREREQUISITE','Check connectivity, then a full protocol roundtrip, then a small batch');
      const observation={stage,ok,evidence:refs,error:ok?null:error,at:time,authority:'caller-reported route observation'};
      route.checks[stage]=observation;route.history.push(observation);
      for(const later of STAGES.slice(index+1))delete route.checks[later];
      Object.defineProperty(task.routes,routeId,{value:route,writable:true,enumerable:true,configurable:true});
      const ready=STAGES.every(step=>route.checks[step]?.ok===true);
      this._note(task,time,'route-check',{routeId,stage,ok});
      return {owner,key,routeId,canIncreaseConcurrency:ready,requiredOrder:STAGES,...copy(route)};
    });
  }

  /** Three consecutive failures of one hypothesis require a different hypothesis, not task closure. */
  recordHypothesis(owner,key,{hypothesis,ok,evidence:proof,error}={}){
    text(hypothesis,'hypothesis',2000);const refs=evidence(proof);
    if(typeof ok!=='boolean')fail('INVALID_INPUT','ok must be boolean');
    if(!ok)text(error,'error');
    return this._mutate(owner,key,(task,_state,time)=>{
      const failures=ok?0:task.hypotheses.last===hypothesis?task.hypotheses.failures+1:1;
      task.hypotheses={last:hypothesis,failures,mustChangeHypothesis:failures>=3};
      this._note(task,time,'hypothesis',{hypothesis,ok,evidence:refs,error:ok?null:error});
      return {owner,key,...task.hypotheses,taskStatus:task.status,taskActive:!!task.allocation};
    });
  }

  /** Task Ledger: durable facts, open guesses and the current plan (Magentic-One outer loop). */
  recordLedger(owner,key,{facts,guesses,plan,note}={}){
    const list=(value,name,max)=>{if(value===undefined)return null;const rows=typeof value==='string'?[text(value,name)]:(Array.isArray(value)?value:null);if(!rows||rows.length>max)fail('INVALID_INPUT',name+' must be a list of at most '+max+' strings');return rows.map(item=>text(item,name,2000));};
    const f=list(facts,'facts',32),g=list(guesses,'guesses',16),p=list(plan,'plan',16);
    return this._mutate(owner,key,(task,_state,time)=>{
      task.ledger??={facts:[],guesses:[],plan:[]};
      if(f)task.ledger.facts=[...task.ledger.facts,...f].slice(-32);
      if(g)task.ledger.guesses=[...task.ledger.guesses,...g].slice(-16);
      if(p)task.ledger.plan=[...task.ledger.plan,...p].slice(-16);
      if(note!==undefined)task.ledger.note=text(note,'note',2000);
      this._note(task,time,'ledger',{facts:f?.length||0,guesses:g?.length||0,plan:p?.length||0});
      return this._view(task,time);
    });
  }

  /** Progress Ledger: per-step self-check for stalls, plan validity and replans (inner loop). */
  recordProgress(owner,key,{stuck,planValid,replan,nextAction,note}={}){
    if(stuck!==undefined&&typeof stuck!=='boolean')fail('INVALID_INPUT','stuck must be boolean');
    if(planValid!==undefined&&typeof planValid!=='boolean')fail('INVALID_INPUT','planValid must be boolean');
    if(replan!==undefined&&typeof replan!=='boolean')fail('INVALID_INPUT','replan must be boolean');
    const next=nextAction===undefined?null:text(nextAction,'nextAction',2000);
    return this._mutate(owner,key,(task,_state,time)=>{
      task.progress??={steps:0,stuck:0,replans:0,nextAction:null,lastAt:null};
      task.progress.steps+=1;task.progress.lastAt=time;
      if(stuck===true)task.progress.stuck+=1;
      if(replan===true)task.progress.replans+=1;
      if(planValid!==undefined)task.progress.planValid=planValid;
      if(next)task.progress.nextAction=next;
      if(note!==undefined)task.progress.note=text(note,'note',2000);
      this._note(task,time,'progress',{stuck:stuck===true,replan:replan===true});
      return this._view(task,time);
    });
  }

  /** Record the economics/approval of a hint. This controller never consumes hints. */
  considerHint(owner,key,{hintId,cost,expectedBenefit,approved=false,evidence:proof}={}){
    text(hintId,'hintId',200);text(expectedBenefit,'expectedBenefit');const refs=evidence(proof);
    if(!cost||!Number.isFinite(cost.amount)||cost.amount<0||typeof approved!=='boolean')fail('INVALID_INPUT','A nonnegative hint cost and boolean approval are required');
    text(cost.unit,'cost.unit',100);
    return this._mutate(owner,key,(task,_state,time)=>{
      const decision={hintId,cost:{amount:cost.amount,unit:cost.unit},expectedBenefit,approved,evidence:refs,at:time,consumed:false,authority:'caller-reported hint estimate'};
      this._note(task,time,'hint-considered',decision);return decision;
    });
  }

  /** Owner-filtered task status plus current aggregate allocation usage; no other owner's task identities. */
  status(owner,{key}={}){
    text(owner,'owner',200);const state=this._read(),time=this.now();
    const all=Object.values(state.tasks),selected=key===undefined?all.filter(task=>task.owner===owner):[this._own(state,owner,key)];
    const allocationUsage=Object.fromEntries(KINDS.map(kind=>[kind,all.filter(task=>task.kind===kind&&task.allocation).length]));
    return {owner,allocationUsage,lead:'independent of worker allocations',authority:PLATFORM_AUTHORITY,platformVerified:false,
      tasks:selected.map(task=>({key:task.key,goal:task.goal,worker:task.worker,kind:task.kind,status:task.status,
        completed:task.completed,challengeId:task.challengeId,leaseId:task.allocation?.leaseId??null,allocated:!!task.allocation,
        deadlineAt:task.deadlineAt,overdue:time>task.deadlineAt,score:task.platform?.score??null,scoreSource:task.platform?.scoreSource??null,
        scoreConflict:task.platform?.scoreConflict??false,correct_flag_count:task.platform?.correct_flag_count??null,
        total_flag_count:task.platform?.total_flag_count??null,mustChangeHypothesis:task.hypotheses.mustChangeHypothesis,
        ledger:task.ledger??{facts:[],guesses:[],plan:[]},progress:task.progress??{steps:0,stuck:0,replans:0,nextAction:null},
        competition:task.competition?{
          platformUrl:task.competition.platformUrl||null,docsUrl:task.competition.docsUrl||null,apiUrl:task.competition.apiUrl||null,
          patterns:(task.competition.patterns||[]).map(row=>({source:row.source,pattern:row.pattern,flags:row.flags})),
          examples:task.competition.flagExamples||[],attemptLimit:task.competition.attemptLimit,
          allowGeneric:task.competition.allowGeneric===true,discoveredFrom:task.competition.discoveredFrom||null,
        }:null,
        submissions:Object.fromEntries(Object.entries(task.submissions||{}).map(([cid,bucket])=>[cid,{
          attempts:bucket.attempts||0,limit:task.competition?.attemptLimit||3,remaining:Math.max(0,(task.competition?.attemptLimit||3)-(bucket.attempts||0)),
          last:bucket.records?.at(-1)||null,
        }])),
        acceptedFlags:task.acceptedFlags||[],
        routes:Object.fromEntries(Object.entries(task.routes).map(([id,route])=>[id,{canIncreaseConcurrency:STAGES.every(stage=>route.checks[stage]?.ok===true)}]))}))};
  }
}
