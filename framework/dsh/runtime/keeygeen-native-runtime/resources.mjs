import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {atomic} from './runtime.mjs';

/**
 * Target-instance ledger.
 *
 * The platform allows at most three live challenge instances. The old control
 * plane did not own that budget: agents started instances directly and the
 * coordinator only discovered the limit after repeated rate-limit errors.
 *
 * This ledger is the single place where the control plane records a lease,
 * enforces the cap, expires idle/old instances and asks the owner to confirm a
 * platform-side stop. It deliberately does not call the platform itself: the
 * platform stop endpoint is not part of this plugin, so `platformStopConfirmed`
 * stays false until the owner supplies a receipt.
 */

const RUNNING = 'running';
const STOPPING = 'stopping';
const STOPPED = 'stopped';
const OCCUPIED = new Set([RUNNING, STOPPING]);
const text = (value, name, max = 500) => {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(name + ' 需要非空文本（最多 ' + max + ' 字）');
  return value;
};
const clean = value => JSON.parse(JSON.stringify(value));

export class ResourceLedger {
  constructor({directory, maxInstances = 3, ttlMs = 30 * 60 * 1000, idleStopMs = 10 * 60 * 1000, now = Date.now} = {}) {
    if (!Number.isSafeInteger(maxInstances) || maxInstances < 1 || maxInstances > 32) throw new Error('maxInstances 范围为 1–32');
    this.directory = path.resolve(directory);
    fs.mkdirSync(this.directory, {recursive: true, mode: 0o700});
    this.file = path.join(this.directory, 'instances.json');
    this.maxInstances = maxInstances;
    this.ttlMs = ttlMs;
    this.idleStopMs = idleStopMs;
    this.now = now;
    this.state = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : {version: 1, instances: {}};
    if (this.state.version !== 1 || !this.state.instances || typeof this.state.instances !== 'object') throw new Error('实例账本格式错误');
  }
  save() { atomic(this.file, this.state); }
  own(owner, id) {
    const row = this.state.instances[id];
    if (!row || row.owner !== String(owner)) throw new Error('实例不存在或不属于当前会话');
    return row;
  }
  view(row) { return clean(row); }
  occupied() { return Object.values(this.state.instances).filter(row => OCCUPIED.has(row.state)); }
  capacity() {
    const busy = this.occupied().length;
    return {limit: this.maxInstances, busy, available: Math.max(0, this.maxInstances - busy)};
  }
  hasLease(owner, challengeId) {
    return Object.values(this.state.instances).some(row => row.owner === String(owner) && row.challengeId === String(challengeId) && row.state === RUNNING);
  }
  leaseFor(owner, challengeId) {
    return Object.values(this.state.instances).find(row => row.owner === String(owner) && row.challengeId === String(challengeId) && row.state === RUNNING) || null;
  }
  acquire(owner, {challengeId, taskId = null, provider = null, ttlMs = this.ttlMs, note = ''} = {}) {
    text(String(owner), 'owner', 200);
    text(challengeId, 'challengeId', 200);
    if (!Number.isSafeInteger(ttlMs) || ttlMs < 60000) throw new Error('ttlMs 至少为 60000');
    this.reap();
    const current = this.leaseFor(owner, challengeId);
    if (current) return {lease: this.view(current), reused: true};
    if (this.capacity().available < 1) {
      const error = new Error('靶机实例已达上限 ' + this.maxInstances + '；先停止无收益实例或等待停止确认');
      error.code = 'INSTANCE_CAPACITY';
      error.capacity = this.capacity();
      error.instances = this.occupied().map(row => this.view(row));
      throw error;
    }
    const time = this.now();
    const row = {
      id: crypto.randomUUID(), owner: String(owner), challengeId: String(challengeId), taskId: taskId ? String(taskId) : null,
      provider, state: RUNNING, createdAt: time, lastYieldAt: time, ttlMs, note: String(note || '').slice(0, 1000),
      platformStopConfirmed: false, stopRequestedAt: null, stopReason: null, stoppedAt: null, history: [],
    };
    row.history.push({at: time, action: 'acquired'});
    this.state.instances[row.id] = row;
    this.save();
    return {lease: this.view(row), reused: false};
  }
  noteYield(owner, id, {evidence = ''} = {}) {
    const row = this.own(owner, id);
    if (row.state !== RUNNING) throw new Error('只有运行中的实例可以记录收益');
    row.lastYieldAt = this.now();
    row.history.push({at: row.lastYieldAt, action: 'yield', evidence: String(evidence || '').slice(0, 1000)});
    row.history = row.history.slice(-40);
    this.save();
    return this.view(row);
  }
  release(owner, id, {reason = 'manual', platformStopConfirmed = false, evidence = [], auto = false} = {}) {
    const row = this.own(owner, id);
    if (row.state === STOPPED) return this.view(row);
    const time = this.now();
    row.state = STOPPED;
    row.stoppedAt = time;
    row.stopReason = String(reason || 'manual').slice(0, 500);
    row.autoStopped = auto === true;
    row.platformStopConfirmed = platformStopConfirmed === true;
    row.stopEvidence = Array.isArray(evidence) ? evidence.map(item => String(item).slice(0, 1000)).slice(0, 16) : [];
    row.history.push({at: time, action: 'stopped', reason: row.stopReason, platformStopConfirmed: row.platformStopConfirmed, auto: row.autoStopped});
    row.history = row.history.slice(-40);
    this.save();
    return this.view(row);
  }
  releaseByTask(owner, taskId, {reason = 'task terminal'} = {}) {
    const rows = Object.values(this.state.instances).filter(row => row.owner === String(owner) && row.taskId === String(taskId) && OCCUPIED.has(row.state));
    return rows.map(row => this.release(owner, row.id, {reason, auto: true}));
  }
  /** Mark stale leases as stopping; the owner still has to confirm the platform stop. */
  reap() {
    const time = this.now();
    const changed = [];
    for (const row of this.occupied()) {
      if (row.state !== RUNNING) continue;
      const expired = time - row.createdAt > row.ttlMs;
      const idle = time - row.lastYieldAt > this.idleStopMs;
      if (!expired && !idle) continue;
      row.state = STOPPING;
      row.stopRequestedAt = time;
      row.stopReason = expired ? 'ttl_expired' : 'no_yield';
      row.history.push({at: time, action: 'stop_requested', reason: row.stopReason});
      row.history = row.history.slice(-40);
      changed.push(this.view(row));
    }
    if (changed.length) this.save();
    return changed;
  }
  pendingStops(owner) {
    return Object.values(this.state.instances).filter(row => row.owner === String(owner) && row.state === STOPPING).map(row => this.view(row));
  }
  status(owner) {
    const rows = Object.values(this.state.instances).filter(row => row.owner === String(owner));
    return {
      capacity: this.capacity(), maxInstances: this.maxInstances, ttlMs: this.ttlMs, idleStopMs: this.idleStopMs,
      leases: rows.slice(-32).map(row => this.view(row)),
      pendingStops: rows.filter(row => row.state === STOPPING).map(row => this.view(row)),
      meaning: '台账只负责容量、租期和无收益判定；平台侧停止必须由调用方确认，未确认时 platformStopConfirmed=false。',
    };
  }
}

export {RUNNING, STOPPING, STOPPED};
