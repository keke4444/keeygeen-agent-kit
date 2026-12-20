import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function processIsAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return error?.code === 'EPERM'; }
}

function readOwner(file) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    return { owner: JSON.parse(raw), stat: fs.statSync(file) };
  } catch {
    try { return { owner: null, stat: fs.statSync(file) }; }
    catch { return null; }
  }
}

function acquireReaper(file, timeoutMs) {
  const guardFile = `${file}.reaper`;
  const started = Date.now();
  while (Date.now() - started <= timeoutMs) {
    const token = randomUUID();
    try {
      const fd = fs.openSync(guardFile, 'wx', 0o600);
      fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, token, at: Date.now() }));
      return { fd, file: guardFile, token };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const current = readOwner(guardFile);
      const stale = current && Date.now() - current.stat.mtimeMs > 5000;
      if (stale && !processIsAlive(current.owner?.pid)) {
        // Reaper sections are synchronous and tiny. Re-read identity before the
        // removal so a completed reaper cannot be mistaken for its successor.
        const check = readOwner(guardFile);
        if (check && current.stat.dev === check.stat.dev && current.stat.ino === check.stat.ino
          && current.owner?.token && current.owner.token === check.owner?.token) {
          try { fs.unlinkSync(guardFile); } catch { /* another reaper won */ }
        }
      }
      sleep(10);
    }
  }
  return null;
}

function releaseOwner(lock) {
  try { fs.closeSync(lock.fd); } catch { /* already closed */ }
  const current = readOwner(lock.file);
  if (current?.owner?.token !== lock.token) return;
  try { fs.unlinkSync(lock.file); } catch { /* another owner/reaper changed it */ }
}

export function acquireFileLockSync(file, options = {}) {
  const lockFile = path.resolve(file);
  const timeoutMs = Math.max(1000, Number(options.timeoutMs) || 30000);
  const staleMs = Math.max(1000, Math.min(Number(options.staleMs) || 5000, timeoutMs - 1));
  fs.mkdirSync(path.dirname(lockFile), { recursive: true, mode: 0o700 });
  try { fs.chmodSync(path.dirname(lockFile), 0o700); } catch { /* platform may not support chmod */ }
  const started = Date.now();

  while (true) {
    const token = randomUUID();
    try {
      const fd = fs.openSync(lockFile, 'wx', 0o600);
      fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, token, at: Date.now() }));
      try { fs.fsyncSync(fd); } catch { /* some filesystems do not support fsync */ }
      return { fd, file: lockFile, token, staleMs };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const observed = readOwner(lockFile);
      if (observed && Date.now() - observed.stat.mtimeMs > staleMs && !processIsAlive(observed.owner?.pid)) {
        const reaper = acquireReaper(lockFile, Math.max(1000, timeoutMs - (Date.now() - started)));
        if (reaper) {
          try {
            const check = readOwner(lockFile);
            const sameFile = check && check.stat.dev === observed.stat.dev && check.stat.ino === observed.stat.ino;
            const sameToken = check?.owner?.token && check.owner.token === observed.owner?.token;
            if (sameFile && sameToken && Date.now() - check.stat.mtimeMs > staleMs && !processIsAlive(check.owner?.pid)) {
              try { fs.unlinkSync(lockFile); } catch { /* a different owner changed the lock */ }
            }
          } finally {
            releaseOwner(reaper);
          }
          continue;
        }
      }
      if (Date.now() - started > timeoutMs) throw new Error(`file lock timeout: ${lockFile}`);
      sleep(15);
    }
  }
}

export function releaseFileLockSync(lock) {
  if (lock) releaseOwner(lock);
}

export function withFileLockSync(file, callback, options = {}) {
  const lock = acquireFileLockSync(file, options);
  try {
    try { fs.utimesSync(lock.file, new Date(), new Date()); } catch { /* lock ownership is still token-checked */ }
    return callback(lock);
  } finally {
    releaseFileLockSync(lock);
  }
}
