/**
 * Competition time gates.
 *
 * T-20: no new long-chain work; finish existing chains only.
 * T-10: only submission/verification work.
 *
 * Gates apply at dispatch time so already-running work is not destroyed.
 */
export const T20_MS = 20 * 60 * 1000;
export const T10_MS = 10 * 60 * 1000;

export function normalizeDeadline(value) {
  if (value === null || value === undefined || value === '') return null;
  const numeric = typeof value === 'number' ? value : Date.parse(String(value));
  if (!Number.isFinite(numeric)) throw new Error('比赛截止时间无效：需要 ISO 时间或毫秒时间戳');
  return numeric;
}

export function gateFor({now = Date.now(), deadline = null, kind = 'solve', longChain = true} = {}) {
  if (!deadline) return {allowed: true, code: 'NO_DEADLINE', remainingMs: null, kind, longChain};
  const remainingMs = deadline - now;
  if (remainingMs <= 0) return {allowed: false, code: 'T0_CLOSED', remainingMs, kind, longChain, reason: '比赛窗口已关闭，不能开新任务'};
  if (remainingMs <= T10_MS) {
    const allowed = kind === 'verify';
    return {allowed, code: 'T10_VERIFY_ONLY', remainingMs, kind, longChain, reason: allowed ? 'T-10：只允许提交核验' : 'T-10：停止进攻性新尝试，只做提交核验和战报'};
  }
  if (remainingMs <= T20_MS) {
    const allowed = longChain === false || kind === 'verify';
    return {allowed, code: 'T20_NO_LONG_CHAIN', remainingMs, kind, longChain, reason: allowed ? 'T-20：允许短任务/核验' : 'T-20：停止新开长链，只收尾已有 PoC'};
  }
  return {allowed: true, code: 'OPEN', remainingMs, kind, longChain};
}
