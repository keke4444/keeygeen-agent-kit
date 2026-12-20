// Pure Node ESM HTTP adapters. No DSH imports and no automatic retries on mutations.
export class AdapterError extends Error {
  constructor(code, message, details = {}) { super(message); this.name = 'AdapterError'; this.code = code; Object.assign(this, details); }
}
class HttpAdapter {
  constructor({ baseURL, timeoutMs = 15000, fetch: fetchImpl = globalThis.fetch, headers = {} } = {}) {
    const url = new URL(baseURL);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new TypeError('baseURL must be an HTTP(S) URL without credentials');
    if (!(timeoutMs > 0)) throw new TypeError('timeoutMs must be positive');
    this.baseURL = url.href.replace(/\/$/, ''); this.timeoutMs = timeoutMs; this.fetch = fetchImpl; this.headers = headers;
  }
  async request(path, { method = 'GET', body, signal } = {}) {
    const timeout = AbortSignal.timeout(this.timeoutMs);
    try {
      const response = await this.fetch(this.baseURL + path, { method, body, headers: { ...this.headers, ...(body && !(body instanceof FormData) ? { 'content-type': 'application/json' } : {}) }, signal: signal ? AbortSignal.any([timeout, signal]) : timeout, redirect: 'error' });
      if (!response.ok) throw new AdapterError('HTTP_ERROR', `Backend returned HTTP ${response.status}`, { status: response.status, path, mutationOutcome: method === 'GET' ? undefined : 'unknown' });
      let data; try { data = await response.json(); } catch { throw new AdapterError('INVALID_RESPONSE', 'Backend returned invalid JSON', { path, mutationOutcome: method === 'GET' ? undefined : 'unknown' }); }
      if (!data || typeof data !== 'object') throw new AdapterError('INVALID_RESPONSE', 'Backend returned no object', { path });
      if (data.ok === false) throw new AdapterError('BACKEND_REJECTED', 'Backend rejected the operation', { path, denied: data.denied === true });
      return data;
    } catch (error) {
      if (error instanceof AdapterError) throw error;
      throw new AdapterError(timeout.aborted ? 'TIMEOUT' : signal?.aborted ? 'ABORTED' : 'NETWORK_ERROR', 'Backend request did not complete', { path, mutationOutcome: method === 'GET' ? undefined : 'unknown', cause: error });
    }
  }
}
function required(value, name) { if (typeof value !== 'string' || !value.trim()) throw new AdapterError('INVALID_INPUT', `${name} is required`); return value.trim(); }
function rejectUnsupported(input, keys) { for (const key of keys) if (input[key] !== undefined) throw new AdapterError('UNSUPPORTED_CONFIGURATION', `${key} cannot be configured per task on this backend`); }
const terminal = new Set(['completed', 'failed', 'aborted', 'cancelled', 'stopped', 'rejected', 'expired', 'done', 'error']);
export const KEEYGEEN_CAPABILITIES = Object.freeze({
  submit: true, status: true, guidance: true, stop: true, tools: true,
  model: 'model-name-only; backend credentials and provider remain backend-owned',
  prompt: 'operator-prompt; does not replace backend system prompt', cwd: false, apiKey: false, baseURL: false,
  toolSelection: false, attachments: false, stopScope: 'workspace; refused if workspace contains other tasks',
  stopConfirmation: 'request accepted only; in-flight calls stop at step boundaries',
});
export class KeeYGeeNAdapter extends HttpAdapter {
  constructor(options = {}) { super({ baseURL: 'http://127.0.0.1:8000', ...options }); this.capabilities = KEEYGEEN_CAPABILITIES; }
  async health(options) { const state = await this.request('/api/state', options); this.taskList(state); return { connected: true, backendStatus: state.status ?? 'unknown', capabilities: this.capabilities }; }
  taskList(state) { if (!Array.isArray(state.tasks)) throw new AdapterError('INVALID_RESPONSE', 'State response has no tasks array'); return state.tasks; }
  async submit(input, options = {}) {
    rejectUnsupported(input, ['apiKey', 'baseURL', 'provider', 'cwd', 'tools', 'attachments']);
    const name = required(input.name, 'name'), category = required(input.category, 'category');
    const form = new FormData();
    for (const [key, value] of Object.entries({ name, category, description: input.description ?? '', prompt: input.prompt ?? '', model: input.model ?? '', url: input.url ?? '', no_recon: input.noRecon === true ? 'true' : 'false' })) form.append(key, String(value));
    const data = await this.request('/api/local-solve', { ...options, method: 'POST', body: form });
    if (data.accepted !== true || typeof data.workspace !== 'string' || !/^local-[A-Za-z0-9-]+$/.test(data.workspace) || data.challenge !== name) throw new AdapterError('INVALID_SUBMISSION', 'Backend did not return a correlated submission receipt', { mutationOutcome: 'unknown' });
    return { backend: 'keeygeen', workspace: data.workspace, challenge: data.challenge, category, taskId: null, accepted: true };
  }
  validateHandle(handle) { if (!handle || handle.backend !== 'keeygeen' || !/^local-[A-Za-z0-9-]+$/.test(handle.workspace) || !handle.challenge || !handle.category) throw new AdapterError('INVALID_HANDLE', 'A KeeYGeeN submission receipt is required'); }
  async resolve(handle, options) {
    this.validateHandle(handle);
    const tasks = this.taskList(await this.request('/api/state', options));
    const workspaceTasks = tasks.filter(t => typeof t.task_id === 'string' && t.task_id.startsWith(handle.workspace + ':'));
    const matches = workspaceTasks.filter(t => t.name === handle.challenge && t.zone === handle.category && (!handle.taskId || t.task_id === handle.taskId));
    if (matches.length > 1) throw new AdapterError('AMBIGUOUS_TASK', 'Multiple tasks match the submission receipt');
    return { task: matches[0], workspaceTasks };
  }
  async status(handle, options) {
    const { task } = await this.resolve(handle, options);
    if (!task) return { handle, state: 'awaiting-registration', terminal: false, task: null };
    return { handle: { ...handle, taskId: task.task_id }, state: task.status ?? 'unknown', terminal: terminal.has(task.status), task };
  }
  async guidance(handle, message, options) {
    const { task } = await this.resolve(handle, options);
    if (!task) throw new AdapterError('TASK_NOT_FOUND', 'Task has not registered');
    const data = await this.request(`/api/tasks/${encodeURIComponent(task.task_id)}/guidance`, { ...options, method: 'POST', body: JSON.stringify({ message: required(message, 'message') }) });
    if (data.task_id !== task.task_id || data.accepted !== true) throw new AdapterError('INVALID_RESPONSE', 'Guidance response did not acknowledge the addressed task');
    return { taskId: task.task_id, accepted: true, feedbackId: data.feedback_id, state: data.status };
  }
  async stop(handle, options) {
    const { task, workspaceTasks } = await this.resolve(handle, options);
    if (!task) throw new AdapterError('TASK_NOT_FOUND', 'Task has not registered');
    if (terminal.has(task.status)) return { taskId: task.task_id, requested: false, terminal: true, state: task.status };
    // Real abort cancels a workspace job, not just this task. Never call global agent/stop.
    if (workspaceTasks.length !== 1) throw new AdapterError('UNSAFE_STOP_SCOPE', 'Workspace contains other tasks; refusing workspace-wide cancellation');
    const data = await this.request(`/api/tasks/${encodeURIComponent(task.task_id)}/abort`, { ...options, method: 'POST' });
    return { taskId: task.task_id, requested: true, confirmed: false, threadCancelled: data.thread_cancelled === true, waitWoken: data.wait_woken === true, state: 'stop-requested' };
  }
  async tools(options) { const data = await this.request('/api/toolbox/tools?mode=all&refresh=false', options); if (!Array.isArray(data.tools)) throw new AdapterError('INVALID_RESPONSE', 'Tool response has no tools array'); return { tools: data.tools, selectable: false, scope: 'backend inventory; not a per-task allowlist' }; }
}

// Existing :8085 CLI runners. Approval remains backend-owned; no auto-approve API.
export class PentestAdapter extends HttpAdapter {
  constructor({ mode, ...options } = {}) { if (!['pentestgpt', 'pentestagent'].includes(mode)) throw new TypeError('mode must be pentestgpt or pentestagent'); super({ baseURL: 'http://127.0.0.1:8085', ...options }); this.mode = mode; this.capabilities = { submit: true, status: true, guidance: false, stop: true, tools: false, model: false, modelOverride: false, modelMode: 'backend', prompt: 'backend params.prompt; maximum 800 characters', approval: mode === 'pentestgpt' ? 'L2 human approval required in backend' : 'backend L1 policy', apiKey: false, baseURL: false, cwd: false, toolSelection: false }; }
  async health(options) { const d = await this.request('/api/status', options); const evidence = d[this.mode === 'pentestgpt' ? 'pentestgpt-agent' : 'pentestagent']; const installed = evidence === 'present' ? true : evidence === 'missing' ? false : typeof evidence === 'string' && evidence.trim() && !/missing|not found|no such file|error|超时|不存在/i.test(evidence) ? true : null; return { connected: true, installed, installationEvidence: typeof evidence === 'string' ? evidence : null, runnableVerified: false, capabilities: this.capabilities }; }
  async submit(input, options) {
    rejectUnsupported(input, ['apiKey', 'baseURL', 'provider', 'cwd', 'tools', 'attachments', 'model', 'autoApprove']);
    if (typeof input.prompt === 'string' && [...input.prompt.trim()].length > 800) throw new AdapterError('INVALID_INPUT', 'CLI backend prompt limit is 800 characters; refusing silent truncation');
    const data = await this.request('/api/tasks', { ...options, method: 'POST', body: JSON.stringify({ mode: this.mode, target: required(input.target, 'target'), params: { prompt: input.prompt ?? '' } }) });
    if (!data.task?.id || data.task.mode !== this.mode) throw new AdapterError('INVALID_SUBMISSION', 'No matching backend task receipt', { mutationOutcome: 'unknown' });
    return { backend: this.mode, taskId: data.task.id, accepted: true, state: data.task.status };
  }
  async status(handle, options) { if (handle?.backend !== this.mode) throw new AdapterError('INVALID_HANDLE', 'Wrong backend handle'); const id = required(handle.taskId, 'taskId'); const d = await this.request('/api/tasks/' + encodeURIComponent(id), options); if (d.task?.id !== id || d.task.mode !== this.mode) throw new AdapterError('INVALID_RESPONSE', 'Task identity mismatch'); return { handle, state: d.task.status ?? 'unknown', terminal: terminal.has(d.task.status), task: d.task, running: d.running === true }; }
  async stop(handle, options) { const state = await this.status(handle, options); if (state.terminal) return { requested: false, terminal: true, state: state.state }; await this.request('/api/tasks/' + encodeURIComponent(handle.taskId) + '/stop', { ...options, method: 'POST' }); return { taskId: handle.taskId, requested: true, confirmed: false, state: 'stop-requested' }; }
  async guidance() { throw new AdapterError('UNSUPPORTED_OPERATION', 'CLI task runner has no guidance endpoint'); }
  async tools() { return { tools: [], supported: false, selectable: false, reason: 'CLI runner exposes no tool inventory or allowlist API' }; }
}
export const createKeeYGeeNAdapter = options => new KeeYGeeNAdapter(options);
export default KeeYGeeNAdapter;
