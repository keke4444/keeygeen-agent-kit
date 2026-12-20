#!/usr/bin/env node
// Unified pentest MCP over newline-delimited JSON-RPC 2.0 on stdio.
// One server, one `mode` argument, five routes:
//   pentestgpt | pentestagent | duo | trio | keeygeen
// stdout carries protocol output only.
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import readline from 'node:readline';

export const MODES = Object.freeze(['pentestgpt', 'pentestagent', 'duo', 'trio', 'keeygeen']);
const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
export const SCOPE_PATTERN = `^(?:session-[A-Za-z0-9][A-Za-z0-9._:-]{0,159}|${UUID})$`;
const scope = { type: 'string', minLength: 1, maxLength: 200, pattern: SCOPE_PATTERN, description: 'Use the current DSH sessionId injected by the system. Never invent another session scope.' };
const modeField = { type: 'string', enum: MODES, description: 'Which local agent route to use: pentestgpt, pentestagent, duo (DSH-planned pair), trio (self-planning three), keeygeen (CTF conversation).' };
const text = (description, maxLength = 32000) => ({ type: 'string', minLength: 1, maxLength, description });
const run = text('Host-owned runId from this scope; omitted selects every run in this scope.', 200);
const waitSeconds = { type: 'integer', minimum: 0, maximum: 30, description: 'Optionally poll asynchronously for up to 30 seconds. A timeout does not mean the task finished.' };

function tool(name, description, properties, required = []) {
  return { name, description, inputSchema: { type: 'object', properties: { scopeId: scope, ...properties }, required: ['scopeId', ...required], additionalProperties: false } };
}

/** Every mode gets the same small verb set; `mode` selects the route. */
export function toolsFor() {
  return [
    tool('pentest_ask',
      'Send one message to a local agent and return its real reply. keeygeen keeps a durable multi-turn conversation per scope; pentestgpt/pentestagent/duo/trio run a task instead and return the correlated receipt. Never invents an answer.',
      { mode: modeField, message: text('Complete operator request. For task routes this becomes the task prompt; PentestGPT/PentestAgent enforce an 800-character limit.'), target: text('Authorized target URL or host; required for pentestgpt/pentestagent.', 2048), category: { type: 'string', enum: ['Web', 'Pwn', 'Reverse', 'Crypto', 'Misc', 'Forensics'], description: 'KeeYGeeN challenge category.' } },
      ['mode', 'message']),
    tool('pentest_dispatch',
      'Assign a task without holding the turn. For pentestgpt/pentestagent one worker executes; for duo/trio the paired group runs. Returns run IDs and backend state.',
      { mode: modeField, prompt: text('Complete task prompt, preserved verbatim.'), target: text('Authorized target URL or host.', 2048), name: text('Optional display name', 200), category: { type: 'string', enum: ['Web', 'Pwn', 'Reverse', 'Crypto', 'Misc', 'Forensics'] }, requestId: { type: 'string', minLength: 1, maxLength: 128, pattern: '^[A-Za-z0-9._:-]+$', description: 'Optional idempotency key for the same dispatch.' } },
      ['mode', 'prompt', 'target']),
    tool('pentest_status', 'Read real status for runs in this scope. Does not start work.', { mode: modeField, runId: run }, ['mode']),
    tool('pentest_result', 'Read bounded results for runs in this scope; optionally wait up to 30 seconds. A timeout is not completion.', { mode: modeField, runId: run, waitSeconds }, ['mode']),
    tool('pentest_stop', 'Request cancellation for one run or the whole scope group. An accepted stop does not itself prove the process exited.', { mode: modeField, runId: run }, ['mode']),
  ];
}

function validate(schema, value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'arguments must be an object';
  for (const key of Object.keys(value)) if (!Object.hasOwn(schema.properties, key)) return `unknown argument: ${key}`;
  for (const key of schema.required) if (!Object.hasOwn(value, key)) return `missing argument: ${key}`;
  for (const [key, raw] of Object.entries(value)) {
    const rule = schema.properties[key];
    if (rule.type === 'string') {
      if (typeof raw !== 'string' || raw.length < (rule.minLength ?? 0) || raw.length > (rule.maxLength ?? Infinity) || !raw.trim() || /\0/.test(raw)) return `invalid argument: ${key}`;
      if (rule.pattern && !new RegExp(rule.pattern).test(raw)) return `invalid argument: ${key}`;
    } else if (rule.type === 'integer' && (!Number.isInteger(raw) || raw < rule.minimum || raw > rule.maximum)) return `invalid argument: ${key}`;
    if (rule.enum && !rule.enum.includes(raw)) return `invalid argument: ${key}`;
  }
}

export function validateBridgeURL(input = 'http://127.0.0.1:3101/action') {
  const url = new URL(input);
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password || url.pathname !== '/action' || url.search || url.hash) throw new Error('Bridge URL must be literal loopback HTTP /action without credentials or query');
  return url.href;
}

function safeString(value, token, limit = 120000) {
  let out; try { out = JSON.stringify(value); } catch { return '{"error":"Unserializable bridge response"}'; }
  if (token) out = out.split(token).join('[REDACTED]');
  return out.length <= limit ? out : JSON.stringify({ truncated: true, preview: out.slice(0, limit - 100) });
}
const errorResult = message => ({ isError: true, content: [{ type: 'text', text: message }] });
async function boundedJSON(response) {
  if (!response.body) throw new Error('No response body');
  const reader = response.body.getReader(); let bytes = 0; const chunks = [];
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      bytes += next.value.byteLength;
      if (bytes > 1024 * 1024) { await reader.cancel(); throw new Error('Response too large'); }
      chunks.push(next.value);
    }
  } finally { reader.releaseLock(); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export function createMcpServer({ url = 'http://127.0.0.1:3101/action', tokenFile = join(homedir(), '.dsh', 'keeygeen-mcp-token'), fetch: fetchImpl = globalThis.fetch } = {}) {
  const endpoint = validateBridgeURL(url), tools = toolsFor();
  const byTool = new Map(tools.map(entry => [entry.name, entry]));

  async function execute(name, args) {
    const definition = byTool.get(name);
    if (!definition) return errorResult('Unknown tool');
    const invalid = validate(definition.inputSchema, args);
    if (invalid) return errorResult(invalid);
    let token;
    try {
      token = (await readFile(tokenFile, 'utf8')).trim();
      if (!token || /[\r\n\0]/.test(token)) throw new Error('empty');
    } catch { return errorResult('Host bridge credential is unavailable'); }

    // Host verb differs from model verb only by the shared prefix.
    const action = name.replace(/^pentest_/, '');
    const timeout = ((args.waitSeconds ?? 0) + 20) * 1000;
    try {
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify({ ...args, action }),
        redirect: 'error',
        signal: AbortSignal.timeout(timeout),
      });
      if (!response.ok) {
        try { await response.body?.cancel(); } catch {}
        return errorResult(`Host bridge returned HTTP ${response.status}; the operation outcome may be unknown. Read status before repeating a dispatch.`);
      }
      const data = await boundedJSON(response);
      if (data?.ok !== true || !Object.hasOwn(data, 'value')) return errorResult('Host bridge rejected the operation: ' + safeString(data?.error ?? { code: 'INVALID_RESPONSE' }, token, 2000));
      if (data.value?.isError === true || data.value?.ok === false) return errorResult('Host operation failed: ' + safeString(data.value, token, 2000));
      return { content: [{ type: 'text', text: safeString(data.value, token) }], isError: false };
    } catch {
      return errorResult('Host bridge request failed or timed out; the outcome may be unknown. Use pentest_status before retrying a mutation.');
    }
  }

  async function handle(message) {
    if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string' || (Object.hasOwn(message, 'id') && !(typeof message.id === 'string' || typeof message.id === 'number'))) {
      return { jsonrpc: '2.0', id: message?.id ?? null, error: { code: -32600, message: 'Invalid Request' } };
    }
    if (!Object.hasOwn(message, 'id')) return null; // notification
    const result = value => ({ jsonrpc: '2.0', id: message.id, result: value });
    switch (message.method) {
      case 'initialize':
        return result({
          protocolVersion: ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'].includes(message.params?.protocolVersion) ? message.params.protocolVersion : '2025-03-26',
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'KeeYGeeN', version: '2.1.0' },
          instructions: 'Every tool needs scopeId = the DSH sessionId injected by your system prompt. Pick `mode` per call: keeygeen (CTF conversation), pentestgpt, pentestagent, duo (DSH plans, two workers execute), trio (all three plan themselves). Host enforces run ownership; never invent another scope.',
        });
      case 'ping': return result({});
      case 'tools/list': return result({ tools });
      case 'tools/call': return result(await execute(message.params?.name, message.params?.arguments ?? {}));
      default: return { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Method not found' } };
    }
  }
  return { handle, execute, tools };
}

export async function runStdio({ input = process.stdin, output = process.stdout, ...options } = {}) {
  const server = createMcpServer(options);
  const lines = readline.createInterface({ input, crlfDelay: Infinity });
  const pending = new Set();
  const send = value => { if (value !== null) output.write(JSON.stringify(value) + '\n'); };
  for await (const line of lines) {
    if (!line.trim()) continue;
    if (Buffer.byteLength(line) > 1024 * 1024) { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Message too large' } }); continue; }
    let message; try { message = JSON.parse(line); } catch { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); continue; }
    const work = server.handle(message)
      .then(send, () => send({ jsonrpc: '2.0', id: message?.id ?? null, error: { code: -32603, message: 'Internal error' } }))
      .finally(() => pending.delete(work));
    pending.add(work);
  }
  await Promise.allSettled(pending);
}

function cli(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index], value = argv[index + 1];
    if (!['--url', '--token-file'].includes(flag) || !value) throw new Error('Usage: mcp-server.js [--url http://127.0.0.1:3101/action] [--token-file PATH]');
    options[flag === '--url' ? 'url' : 'tokenFile'] = value;
  }
  return options;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runStdio(cli(process.argv.slice(2))).catch(() => { process.stderr.write('KeeYGeeN pentest MCP server failed to start or its transport failed.\n'); process.exitCode = 1; });
}
