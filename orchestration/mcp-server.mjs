#!/usr/bin/env node
/**
 * purge-orchestration MCP server.
 *
 * Exposes the portable parent/child task board over JSON-RPC 2.0 stdio so any
 * MCP-capable host (Claude Code, Codex, OpenCode, DSH, Cursor, Gemini, ...)
 * can coordinate research subagents with one protocol.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline';
import { TeamRuntime } from './runtime.mjs';
import { PROTOCOL_VERSION, PRESETS, EXECUTORS, TASK_STATUSES } from './protocol.mjs';
import { HOST_ADAPTERS } from './adapters.mjs';
import { runTask, runNext } from './workers.mjs';
import { probeExecutors, EXTERNAL_EXECUTORS } from './executors.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
import fs from 'node:fs';
function packageVersion() {
  try { return JSON.parse(fs.readFileSync(path.join(HERE, '..', 'package.json'), 'utf8')).version; }
  catch { return '0.0.0'; }
}
const SERVER_VERSION = packageVersion();

const runtime = new TeamRuntime({ root: process.env.PURGE_ORCH_ROOT });

const TOOLS = new Map();
function tool(name, description, inputSchema, handler) {
  TOOLS.set(name, { name, description, inputSchema, handler });
}

tool('team_open', 'Open a new security-research team and its root coordinator task. Returns teamId/rootId used by all subsequent team_* tools.', {
  type: 'object',
  properties: {
    objective: { type: 'string', description: 'Overall research goal and acceptance boundary' },
    name: { type: 'string', description: 'Short team name' },
    preset: { type: 'string', enum: PRESETS, description: 'Research preset: ctf, pentest, both, general' },
    adapter: { type: 'string', description: 'Host adapter id (dsh, claude, codex, opencode, zcode, hermes, ...)' },
    maxConcurrent: { type: 'integer', description: 'Maximum simultaneous running child tasks (default 4)' },
    maxDepth: { type: 'integer', description: 'Maximum parent-to-child depth (default 3)' },
  },
  required: ['objective'],
}, async (a) => runtime.openTeam(a));

tool('team_status', 'Return team state, root task, capacity, unresolved task ids, per-status counts and task list.', {
  type: 'object',
  properties: { teamId: { type: 'string', description: 'Team id, root task id, or any task id in the team' } },
  required: ['teamId'],
}, async (a) => runtime.status(a.teamId));

tool('team_dispatch', 'Dispatch 1-32 child tasks from a parent/coordinator task. Each assignment is a task contract: key, prompt, acceptance[], executor, context (fresh|fork), dependsOn[], optional metadata. Independent tasks can run in parallel; dependencies wait until accepted. For external workers use executor claude, codex, opencode, hermes, keeygeen, pentestgpt or pentestagent and then call team_run.', {
  type: 'object',
  properties: {
    parentId: { type: 'string' },
    objective: { type: 'string' },
    requestId: { type: 'string' },
    assignments: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          key: { type: 'string' }, title: { type: 'string' }, prompt: { type: 'string' },
          acceptance: { type: 'array', items: { type: 'string' } },
          executor: { type: 'string', enum: EXECUTORS },
          context: { type: 'string', enum: ['fresh', 'fork'] },
          dependsOn: { type: 'array', items: { type: 'string' } },
          timeoutMs: { type: 'integer' }, model: { type: 'string' }, cwd: { type: 'string' },
          metadata: { type: 'object', description: 'Executor options, e.g. { target: "http://TARGET" } for pentestgpt/pentestagent, { httpPrompt: "..." } with transport http, { target, ... } for the DSH backends' },
        },
        required: ['prompt', 'acceptance'],
      },
    },
  },
  required: ['parentId', 'assignments'],
}, async (a) => runtime.dispatch(a.parentId, a));

tool('team_claim', 'Worker claims a queued/rework child task. With taskId claims that specific task; without taskId claims the next dependency-ready task. Returns the full prompt plus execution/result contract. Worker must call team_complete or team_fail when finished.', {
  type: 'object',
  properties: {
    workerId: { type: 'string', description: 'Worker identity, normally the child task id or session id' },
    taskId: { type: 'string', description: 'Specific task to claim; omit for queue pull' },
    executor: { type: 'string', description: 'Optional executor filter for queue pull' },
  },
  required: ['workerId'],
}, async (a) => runtime.claim(a.workerId, a));

tool('team_heartbeat', 'Update heartbeat/progress note for a running child task.', {
  type: 'object',
  properties: { taskId: { type: 'string' }, workerId: { type: 'string' }, note: { type: 'string' } },
  required: ['taskId'],
}, async (a) => runtime.heartbeat(a.taskId, a));

tool('team_complete', 'Submit a child final result. Transitions running -> awaiting_review and pushes a task.result event into the parent inbox. Include concrete evidence/artifacts. Required report lines when applicable: artifact:<path> sha256:<64hex>, evidence:<ref>, negative:<ruled-out branch>, platform:{raw receipt}.', {
  type: 'object',
  properties: {
    taskId: { type: 'string' }, workerId: { type: 'string' }, summary: { type: 'string' },
    evidence: { type: 'array', items: { type: ['string', 'object'] } },
    artifacts: { type: 'array', items: { type: ['string', 'object'] } },
    verified: { type: 'boolean' },
  },
  required: ['taskId', 'summary'],
}, async (a) => runtime.complete(a.taskId, a));

tool('team_fail', 'Report a child task failure. Pushes task.failed to the parent inbox; recoverable=true signals the parent that rework is sensible.', {
  type: 'object',
  properties: { taskId: { type: 'string' }, workerId: { type: 'string' }, error: { type: 'string' }, recoverable: { type: 'boolean' } },
  required: ['taskId', 'error'],
}, async (a) => runtime.fail(a.taskId, a));

tool('team_inbox', 'Read events delivered to a task: child results (task.result), failures, parent messages and rework notices. Use since=cursor on the next poll. Parent reads child results here; child reads parent messages/rework here.', {
  type: 'object',
  properties: {
    ownerId: { type: 'string', description: 'Root coordinator id or child task id' },
    since: { type: 'integer' }, unreadOnly: { type: 'boolean' }, markRead: { type: 'boolean' },
  },
  required: ['ownerId'],
}, async (a) => runtime.inbox(a.ownerId, a));

tool('team_send', 'Send a message from a coordinator/parent to a descendant child or from a child back to an ancestor. Delivered to the recipient inbox.', {
  type: 'object',
  properties: { fromId: { type: 'string' }, toId: { type: 'string' }, message: { type: 'string' }, kind: { type: 'string' } },
  required: ['fromId', 'toId', 'message'],
}, async (a) => runtime.send(a.fromId, a.toId, a.message, a));

tool('team_review', 'Parent/coordinator reviews an awaiting_review child result. accept marks verified_success only when reproducible evidence/artifacts/negative branch is attached, otherwise accepted (unverified). rework returns the task to needs_rework and sends a notice to the child inbox.', {
  type: 'object',
  properties: {
    taskId: { type: 'string' }, reviewerId: { type: 'string' },
    disposition: { type: 'string', enum: ['accept', 'rework'] },
    note: { type: 'string' }, evidence: { type: 'array', items: { type: ['string', 'object'] } },
  },
  required: ['taskId', 'reviewerId', 'disposition'],
}, async (a) => runtime.review(a.taskId, a));

tool('team_cancel', 'Cancel an open child task. Sends task.cancelled to the parent inbox.', {
  type: 'object',
  properties: { taskId: { type: 'string' }, cancelledBy: { type: 'string' }, reason: { type: 'string' } },
  required: ['taskId'],
}, async (a) => runtime.cancel(a.taskId, a));

tool('team_finalize', 'Finalize the team after all child tasks are resolved. Blocks when queued/running/awaiting_review/needs_rework/failed tasks remain unless force=true. Root result becomes verified_success when evidence is present.', {
  type: 'object',
  properties: { teamId: { type: 'string' }, summary: { type: 'string' }, evidence: { type: 'array', items: { type: ['string', 'object'] } }, force: { type: 'boolean' } },
  required: ['teamId', 'summary'],
}, async (a) => runtime.finalize(a.teamId, a));

tool('team_run', 'Claim a queued/rework task and execute it through an external agent adapter, then automatically submit its result to the parent inbox. Supported executors: claude (claude -p stream-json), codex (codex exec --json, fork via codex exec fork), opencode (opencode run --format json), hermes (hermes chat -q -Q, session id from stderr), keeygeen (HTTP API), pentestgpt and pentestagent (CLI wrappers or HTTP runner :8085). Blocks until the external agent exits or times out; multiple calls can run concurrently.', {
  type: 'object',
  properties: {
    taskId: { type: 'string' },
    executor: { type: 'string', enum: ['claude', 'codex', 'opencode', 'hermes', 'keeygeen', 'pentestgpt', 'pentestagent'] },
    cwd: { type: 'string' }, timeoutMs: { type: 'integer' }, model: { type: 'string' },
    agent: { type: 'string', description: 'OpenCode/Claude agent profile name' },
    sandbox: { type: 'string', description: 'Codex sandbox: read-only | workspace-write | danger-full-access' },
    autoApprove: { type: 'boolean' },
    target: { type: 'string', description: 'Target host/URL for pentestgpt/pentestagent (overrides task.metadata.target)' },
    baseURL: { type: 'string', description: 'KeeYGeeN endpoint or PentestGPT/PentestAgent HTTP runner base URL override' },
    transport: { type: 'string', enum: ['cli', 'http'], description: 'pentestgpt/pentestagent only: CLI wrapper (default) or HTTP runner :8085' },
    worktree: { type: 'boolean', description: 'Hermes only: run in an isolated git worktree' },
  },
  required: ['taskId'],
}, async (a) => {
  const { taskId, ...options } = a;
  return await runTask(runtime, taskId, options);
});

tool('team_run_next', 'Pick the next dependency-ready queued task for an external executor (or any external executor when omitted) and run it with team_run semantics.', {
  type: 'object',
  properties: {
    executor: { type: 'string', enum: ['claude', 'codex', 'opencode', 'hermes', 'keeygeen', 'pentestgpt', 'pentestagent'] },
    cwd: { type: 'string' }, timeoutMs: { type: 'integer' }, model: { type: 'string' },
    autoApprove: { type: 'boolean' }, target: { type: 'string' },
    baseURL: { type: 'string' }, transport: { type: 'string', enum: ['cli', 'http'] }, worktree: { type: 'boolean' },
  },
}, async (a) => await runNext(runtime, a));

tool('team_adapters', 'List host adapter ids, native subagent creation methods, external invocation methods, and detected external executor binaries.', {
  type: 'object', properties: {},
}, async () => ({ protocolVersion: PROTOCOL_VERSION, adapters: Object.values(HOST_ADAPTERS), externalExecutors: EXTERNAL_EXECUTORS, detectedExecutors: probeExecutors() }));

tool('team_runtime_info', 'Return orchestration protocol metadata, tool names and supported statuses.', {
  type: 'object', properties: {},
}, async () => ({ protocolVersion: PROTOCOL_VERSION, serverVersion: SERVER_VERSION, tools: [...TOOLS.keys()], statuses: TASK_STATUSES, presets: PRESETS, executors: Object.keys(EXTERNAL_EXECUTORS) }));

function send(obj) { process.stdout.write(JSON.stringify(obj) + '\n'); }

async function handle(msg) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return { jsonrpc: '2.0', id: msg?.id ?? null, error: { code: -32600, message: 'Invalid Request' } };
  }
  if (msg.id === undefined) return null;
  const ok = (result) => ({ jsonrpc: '2.0', id: msg.id, result });
  if (msg.method === 'initialize') {
    return ok({
      protocolVersion: ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'].includes(msg.params?.protocolVersion) ? msg.params.protocolVersion : '2025-03-26',
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'purge-orchestration', version: SERVER_VERSION },
      instructions: 'Portable parent/child orchestration for security research. Open a team with team_open, dispatch task contracts with team_dispatch. For external agents set executor to claude, codex, opencode, hermes, keeygeen, pentestgpt or pentestagent and call team_run (or team_run_next) to claim, launch the real CLI/HTTP agent and submit the result automatically. For host-native children, the child calls team_claim, team_complete and reads team_inbox. Coordinators read team_inbox, review with team_review (accept/rework) and close with team_finalize. Results without reproducible evidence stay unverified. team_send is for ancestor/descendant messages; team_cancel applies scope changes.',
    });
  }
  if (msg.method === 'ping') return ok({});
  if (msg.method === 'tools/list') {
    return ok({ tools: [...TOOLS.values()].map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) });
  }
  if (msg.method === 'tools/call') {
    const t = TOOLS.get(msg.params?.name);
    if (!t) return ok({ content: [{ type: 'text', text: `Unknown tool: ${msg.params?.name}` }], isError: true });
    try {
      const value = await t.handler(msg.params?.arguments || {});
      return ok({ content: [{ type: 'text', text: JSON.stringify(value ?? null, null, 2) }], isError: false });
    } catch (e) {
      return ok({ content: [{ type: 'text', text: JSON.stringify({ error: String(e?.message || e), code: e?.code || 'ERROR' }, null, 2) }], isError: true });
    }
  }
  return { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `Method not found: ${msg.method}` } };
}

if (process.argv.includes('--list')) {
  for (const t of TOOLS.values()) console.log(`${t.name.padEnd(20)} ${t.description.split('.')[0]}`);
  console.log(`\n${TOOLS.size} orchestration tools total`);
  process.exit(0);
}

if (process.argv.includes('--selftest')) {
  let bad = 0;
  for (const t of TOOLS.values()) {
    if (!t.name || !t.description || !t.inputSchema || t.inputSchema.type !== 'object') { console.log(`✗ invalid tool ${t.name}`); bad++; }
    const req = t.inputSchema.required || [];
    for (const r of req) if (!t.inputSchema.properties?.[r]) { console.log(`✗ ${t.name} required field missing in properties: ${r}`); bad++; }
  }
  console.log(`purge-orchestration v${SERVER_VERSION} protocol=${PROTOCOL_VERSION} tools=${TOOLS.size} root=${runtime.store.root}`);
  console.log(bad === 0 ? '✓ all orchestration tool schemas valid, names unique' : `✗ ${bad} problem(s)`);
  process.exit(bad === 0 ? 0 : 1);
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
const pending = new Set();
// Handle tool calls concurrently: a long-running team_run must not block inbox,
// status or other external workers sharing this MCP server.
for await (const line of rl) {
  if (!line.trim()) continue;
  let msg;
  try { msg = JSON.parse(line); }
  catch { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); continue; }
  const work = handle(msg)
    .catch((e) => ({ jsonrpc: '2.0', id: msg?.id ?? null, error: { code: -32603, message: String(e?.message || e) } }))
    .then((response) => { if (response) send(response); })
    .finally(() => pending.delete(work));
  pending.add(work);
}
await Promise.allSettled(pending);
