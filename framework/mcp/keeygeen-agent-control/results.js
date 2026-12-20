import { setTimeout as delay } from 'node:timers/promises';

const APPROVAL = new Set(['pending_approval', 'waiting_approval', 'awaiting_approval', 'approval_pending']);
const STOPPED = new Set(['aborted', 'cancelled', 'canceled', 'stopped', 'rejected', 'expired']);
const FAILED = new Set(['failed', 'error']);
const TERMINAL = new Set(['completed', 'done', 'succeeded', 'success', ...STOPPED, ...FAILED]);
const FINAL_STAGE = /(?:^|[\s:/_-])(?:stop|final(?:_flag)?|result|answer)(?:$|[\s:/_-])/i;
const CONTROL_STAGE = /^(?:start|run_started|run_finished|agent_state|rag_hit|hermes|heartbeat)$/i;

export class ResultWaitError extends Error {
  constructor(code, message, details = {}) {
    super(message); this.name = 'ResultWaitError'; this.code = code; Object.assign(this, details);
  }
}
function abortIfNeeded(signal) {
  if (signal?.aborted) throw signal.reason ?? new ResultWaitError('ABORTED', 'Local result wait was cancelled; backend task was not resubmitted');
}
function cleanText(value, limit) {
  if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') return '';
  const text = String(value).replace(/<(thinking|think|analysis)\b[^>]*>[\s\S]*?<\/\1>/gi, '').trim();
  return text.length > limit ? text.slice(0, limit) + '\n[output truncated]' : text;
}
// Structured results are allowlisted: never stringify arbitrary objects carrying thought fields.
function publicResult(value, limit) {
  if (!value || typeof value !== 'object') return cleanText(value, limit);
  for (const key of ['answer', 'final', 'conclusion', 'result', 'summary', 'observation', 'error', 'flag', 'text']) {
    if (typeof value[key] !== 'object') { const text = cleanText(value[key], limit); if (text) return text; }
  }
  return '';
}
function finalFromEvent(row, limit) {
  const payload = row?.payload ?? row;
  if (!payload || typeof payload !== 'object') return null;
  const stage = typeof payload.stage === 'string' ? payload.stage : '';
  if (CONTROL_STAGE.test(stage)) return null;
  if (!FINAL_STAGE.test(stage)) return null;
  const value = payload.value && typeof payload.value === 'object' ? payload.value : payload;
  for (const source of [value, payload]) {
    for (const key of ['conclusion', 'observation', 'result', 'flag']) {
      const text = publicResult(source[key], limit);
      if (text) return text;
    }
  }
  return null;
}
function cliTail(output, limit, maxLines) {
  const values = Array.isArray(output) ? output.slice(-maxLines) : typeof output === 'string' ? output.split('\n').slice(-maxLines) : [];
  return cleanText(values.map(line => {
    if (typeof line === 'string') return line;
    if (!line || typeof line !== 'object' || /thought|reasoning|analysis/i.test(String(line.type ?? line.kind ?? ''))) return '';
    return cleanText(line.text ?? line.content ?? line.message, limit);
  }).filter(Boolean).join('\n').replace(/^\s*(?:thought|reasoning|analysis)\s*:.*$/gim, ''), limit);
}
function stateResult(state, task, eventAnswer, handle, maxTextChars, maxLogLines) {
  const answers = [];
  // Preserve failure/cancellation even if an earlier event contained an answer.
  if (FAILED.has(state)) answers.push('本地 Agent 执行失败。');
  else if (STOPPED.has(state)) answers.push('本地 Agent 任务已停止或被拒绝。');
  const taskAnswer = publicResult(task?.result, maxTextChars) || cleanText(task?.summary, maxTextChars);
  const error = publicResult(task?.error, maxTextChars) || cleanText(task?.error?.message, maxTextChars);
  const flag = cleanText(task?.flag, maxTextChars);
  const answer = taskAnswer || eventAnswer;
  if (answer) answers.push(answer);
  if (error && error !== answer) answers.push('后端错误：' + error);
  if (flag && !answer?.includes(flag)) answers.push('后端记录的 Flag（验证状态以平台为准）：' + flag);
  if (handle.backend !== 'keeygeen') {
    const logs = cliTail(task?.output, maxTextChars, maxLogLines);
    if (logs && logs !== answer) answers.push('本地 Agent 输出（日志末尾）：\n' + logs);
  }
  if (!answer && !error && !flag && !(handle.backend !== 'keeygeen' && cliTail(task?.output, maxTextChars, maxLogLines))) {
    answers.push('后端已进入终态，但没有返回可确认的最终回答；结束事件或退出码不等同于任务答案。');
  }
  return cleanText(answers.join('\n\n'), maxTextChars);
}
function publicStatus(value, handle) {
  return { state: value.state, terminal: value.terminal === true, handle: structuredClone(handle), ...(typeof value.running === 'boolean' ? { running: value.running } : {}) };
}

/**
 * Wait for an already-submitted, session-owned task. Never submits or approves.
 * Progress exposes only state/stage/tool names. Result is a bounded public output.
 * Timeout throws RESULT_TIMEOUT with lastKnown and taskMayStillBeRunning=true.
 */
export async function* waitForLocalResult(adapter, initialHandle, {
  signal, intervalMs = 1500, maxMs = 1800000, maxTextChars = 16000,
  maxLogLines = 80, pageSize = 500, maxPagesPerPoll = 100, now = Date.now,
} = {}) {
  if (!adapter || typeof adapter.status !== 'function') throw new TypeError('adapter.status is required');
  if (!initialHandle || typeof initialHandle.backend !== 'string') throw new TypeError('A correlated backend handle is required');
  for (const [key, value, minimum] of [['intervalMs', intervalMs, 0], ['maxMs', maxMs, 1], ['maxTextChars', maxTextChars, 128], ['maxLogLines', maxLogLines, 1], ['pageSize', pageSize, 1], ['maxPagesPerPoll', maxPagesPerPoll, 1]]) {
    if (!Number.isFinite(value) || !Number.isInteger(value) || value < minimum) throw new TypeError(`${key} must be an integer >= ${minimum}`);
  }
  if (pageSize > 500) throw new TypeError('pageSize must be <= 500');
  if (typeof now !== 'function') throw new TypeError('now must be a function');
  const started = now();
  let handle = structuredClone(initialHandle), cursor = 0, timelineTaskId, finalAnswer = null, lastKnown = null, lastProgress = '';
  const timeout = () => new ResultWaitError('RESULT_TIMEOUT', '等待本地 Agent 结果超时；任务没有被自动重提交或宣告完成，请查看后端状态。', { lastKnown, handle: structuredClone(handle), taskMayStillBeRunning: lastKnown?.terminal !== true });
  while (true) {
    abortIfNeeded(signal);
    if (now() - started >= maxMs) throw timeout();
    const status = await adapter.status(handle, { signal });
    abortIfNeeded(signal);
    if (!status || typeof status.state !== 'string') throw new ResultWaitError('INVALID_RESPONSE', 'Backend status has no state');
    const nextHandle = status.handle ?? handle;
    for (const key of ['backend', 'workspace', 'category', 'challenge']) {
      if (initialHandle[key] !== undefined && nextHandle[key] !== initialHandle[key]) throw new ResultWaitError('TASK_IDENTITY_CHANGED', `Backend handle ${key} changed while waiting`);
    }
    if (handle.taskId && nextHandle.taskId && handle.taskId !== nextHandle.taskId) throw new ResultWaitError('TASK_IDENTITY_CHANGED', 'Correlated task ID changed while waiting');
    handle = structuredClone(nextHandle);
    lastKnown = publicStatus(status, handle);
    const state = status.state;
    const emitProgress = (stage, tool) => {
      const parts = [APPROVAL.has(state) ? '本地 Agent 等待人工批准；不会自动批准。' : '本地 Agent 状态：' + cleanText(state, 100)];
      if (stage && !CONTROL_STAGE.test(stage)) parts.push('阶段：' + cleanText(stage, 200));
      if (tool) parts.push('工具：' + cleanText(tool, 120));
      const text = parts.join('\n');
      if (lastProgress === text) return null;
      lastProgress = text;
      return { kind: 'progress', text, state, handle: structuredClone(handle) };
    };
    const initialProgress = emitProgress(status.task?.stage ?? status.task?.phase, null);
    if (initialProgress) yield initialProgress;
    if (handle.backend === 'keeygeen' && handle.taskId) {
      if (typeof adapter.request !== 'function') throw new TypeError('KeeYGeeN adapter.request is required for timeline reads');
      if (timelineTaskId && timelineTaskId !== handle.taskId) throw new ResultWaitError('TASK_IDENTITY_CHANGED', 'Timeline task ID changed');
      timelineTaskId = handle.taskId;
      let hasMore = true, pages = 0;
      while (hasMore) {
        abortIfNeeded(signal);
        if (now() - started >= maxMs) throw timeout();
        if (++pages > maxPagesPerPoll) throw new ResultWaitError('TIMELINE_PAGE_LIMIT', 'Timeline paging limit reached; final output coverage is incomplete', { lastKnown });
        const page = await adapter.request(`/api/tasks/${encodeURIComponent(timelineTaskId)}/timeline?after=${cursor}&limit=${pageSize}`, { signal });
        abortIfNeeded(signal);
        if (!page || !Array.isArray(page.events) || !Number.isSafeInteger(page.cursor) || page.cursor < cursor || typeof page.has_more !== 'boolean') throw new ResultWaitError('INVALID_RESPONSE', 'Invalid timeline page/cursor');
        let highest = cursor;
        for (const row of page.events) {
          if (!Number.isSafeInteger(row?.seq) || row.seq <= cursor) continue;
          if (row.task_id !== undefined && row.task_id !== timelineTaskId) throw new ResultWaitError('TASK_IDENTITY_CHANGED', 'Timeline row belongs to another task');
          highest = Math.max(highest, row.seq);
          const payload = row.payload ?? row;
          const answer = finalFromEvent(row, maxTextChars); if (answer) finalAnswer = answer;
          const progress = emitProgress(payload.stage, payload.tool ?? payload.value?.tool);
          if (progress) yield progress;
        }
        if (page.cursor < highest || (page.has_more && page.cursor <= cursor)) throw new ResultWaitError('INVALID_RESPONSE', 'Timeline cursor did not advance past returned rows');
        cursor = page.cursor; hasMore = page.has_more;
      }
    }
    abortIfNeeded(signal);
    if (status.terminal === true || TERMINAL.has(state)) {
      yield { kind: 'result', text: stateResult(state, status.task, finalAnswer, handle, maxTextChars, maxLogLines), state, handle: structuredClone(handle), terminal: true };
      return;
    }
    if (now() - started >= maxMs) throw timeout();
    try { await delay(Math.min(intervalMs, Math.max(0, maxMs - (now() - started))), undefined, { signal }); }
    catch (error) { abortIfNeeded(signal); throw error; }
  }
}
