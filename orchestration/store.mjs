/**
 * Crash-safe local JSON store for orchestration teams.
 * Uses an exclusive lock file and atomic rename so CLI, MCP and host agents can
 * share one task board across processes.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { acquireFileLockSync, releaseFileLockSync } from '../data/file-lock.mjs';

function defaultRoot() {
  if (process.env.PURGE_ORCH_ROOT) return process.env.PURGE_ORCH_ROOT;
  const home = (process.env.HOME || process.env.USERPROFILE || os.homedir()).replace(/\\/g, '/');
  return path.join(home, '.purge', 'orchestration');
}

function emptyState() {
  return { version: 1, nextSeq: 1, teams: {}, tasks: {}, events: [] };
}

export class OrchestrationStore {
  constructor(options = {}) {
    this.root = path.resolve(options.root || defaultRoot());
    this.file = path.join(this.root, 'state.json');
    this.lockFile = path.join(this.root, 'state.lock');
    this.lockStaleMs = options.lockStaleMs || 5000;
    this.lockTimeoutMs = options.lockTimeoutMs || 30000;
  }

  read() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      const data = JSON.parse(raw);
      if (!data || data.version !== 1 || typeof data.teams !== 'object' || typeof data.tasks !== 'object' || !Array.isArray(data.events)) {
        throw new Error(`Invalid orchestration state file: ${this.file}`);
      }
      return data;
    } catch (e) {
      if (e.code === 'ENOENT') return emptyState();
      throw e;
    }
  }

  _acquire() {
    return acquireFileLockSync(this.lockFile, { staleMs: this.lockStaleMs, timeoutMs: this.lockTimeoutMs });
  }

  _release(lock) {
    releaseFileLockSync(lock);
  }

  _write(state) {
    fs.mkdirSync(this.root, { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  /** Read-modify-write under the cross-process lock. The mutation gets a fresh state. */
  update(mutator) {
    const lock = this._acquire();
    try {
      const state = this.read();
      const out = mutator(state);
      if (out !== false) {
        try { fs.utimesSync(this.lockFile, new Date(), new Date()); } catch { /* lock token remains authoritative */ }
        this._write(state);
      }
      return out;
    } finally {
      this._release(lock);
    }
  }

  pushEvent(state, event) {
    const seq = state.nextSeq++;
    const full = { seq, at: new Date().toISOString(), ...event, readBy: event.readBy || {} };
    state.events.push(full);
    if (state.events.length > 10000) state.events = state.events.slice(-8000);
    return full;
  }
}

export { defaultRoot as defaultOrchestrationRoot };
