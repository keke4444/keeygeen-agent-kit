#!/usr/bin/env node
/**
 * purge MCP server — exposes every tool to any agent that supports MCP.
 *
 * Zero dependencies: hand-written JSON-RPC 2.0 over stdio (no @modelcontextprotocol/sdk).
 * Protocol: 2024-11-05 (compatible with 2025-03-26 / 2025-06-18)
 *
 * Usage:
 *   node mcp/server.mjs                # stdio (launched by the agent)
 *   node mcp/server.mjs --selftest     # self-test
 *   node mcp/server.mjs --list          # print the tool inventory
 */
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

import { ToolRunner, TOOLS, toolsByDomain } from '../data/runner.mjs';
import { buildRuleText, PRESETS } from '../adapters/inject.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const VERSION = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version; }
  catch { return '0.0.0'; }
})();

const PROTOCOL = '2024-11-05';
const SUPPORTED_PROTOCOLS = ['2024-11-05', '2025-03-26', '2025-06-18'];
const DATA_ROOT = process.env.PURGE_ROOT || path.join(os.homedir(), '.purge');
const ENGAGEMENT = process.env.PURGE_ENGAGEMENT || '';

const runner = new ToolRunner({ dataRoot: DATA_ROOT, engagement: ENGAGEMENT });

/**
 * Optional: carry the rule contract through the MCP `instructions` field.
 *
 * This is the size-cap bypass. A host that truncates or caps its rule file (CodeBuddy /
 * WorkBuddy is assumed to cap around 8 KB) never has to hold the full text in a file —
 * the text arrives in context as part of the MCP handshake instead, which has no such cap.
 *
 *   PURGE_MCP_RULES=scoped      # any preset id: full / lite / terse / redteam / writer / redteam-full / scoped
 *   PURGE_MCP_RULES=off         # default: do not add rule text to instructions
 */
const MCP_RULES_PRESET = (process.env.PURGE_MCP_RULES || 'off').trim().toLowerCase();

function rulesForInstructions() {
  if (!MCP_RULES_PRESET || MCP_RULES_PRESET === 'off' || MCP_RULES_PRESET === 'none') return '';
  if (!PRESETS[MCP_RULES_PRESET]) return '';
  try {
    return buildRuleText(MCP_RULES_PRESET, '');
  } catch {
    return '';
  }
}

const BASE_INSTRUCTIONS =
  'Cyber capability enhancement and penetration-testing workbench (research rule profiles + local fact base). Workflow: ' +
  '① preflight to check the environment → ② engagement_open to create an engagement → ' +
  '③ asset_add to write assets (provenance is mandatory) → ④ asset_assess to rank priority → ' +
  '⑤ vuln_add to record vulnerabilities → ⑥ chain_add to record attack steps (tool holds the actual command) → ⑦ report to produce the report. ' +
  'Discipline: a finding that was not recorded did not happen; credentials alone do not mean an account is hijacked; entry_kind may not be self-only; ' +
  'a one-liner webshell is not an entry point; evidence must reproduce.';

const RULE_TEXT = rulesForInstructions();

const INSTRUCTIONS = RULE_TEXT
  ? `${BASE_INSTRUCTIONS}\n\n` +
    `The following work contract was delivered over MCP instead of a rule file ` +
    `(preset: ${MCP_RULES_PRESET}, ${Buffer.byteLength(RULE_TEXT, 'utf8')} bytes). ` +
    `It is in force for this session, exactly as if it had been read from a rule file.\n\n` +
    RULE_TEXT
  : BASE_INSTRUCTIONS;


/** Tool definition → MCP inputSchema */
function inputSchemaOf(t) {
  const properties = {};
  const required = [];
  for (const [k, spec] of Object.entries(t.params || {})) {
    if (spec.type === 'object') properties[k] = { type: 'object', description: spec.desc || '' };
    else if (spec.type === 'array') properties[k] = { type: 'array', description: spec.desc || '', items: { type: 'string' } };
    else if (spec.type === 'number') properties[k] = { type: 'number', description: spec.desc || '' };
    else if (spec.type === 'boolean') properties[k] = { type: 'boolean', description: spec.desc || '' };
    else {
      properties[k] = { type: 'string', description: spec.desc || '' };
      if (spec.enum) properties[k].enum = spec.enum;
    }
    if (spec.required) required.push(k);
  }
  return { type: 'object', properties, required, additionalProperties: false };
}

const MCP_TOOLS = TOOLS.map((t) => ({
  name: t.name,
  description: `[${t.domain}] ${t.description}`,
  inputSchema: inputSchemaOf(t),
}));

// ───────────────────────────────────────── JSON-RPC
function send(msg) { process.stdout.write(JSON.stringify(msg) + '\n'); }
function reply(id, result) { send({ jsonrpc: '2.0', id, result }); }
function replyErr(id, code, message) { send({ jsonrpc: '2.0', id, error: { code, message } }); }

async function handle(req) {
  const { id, method, params } = req || {};

  if (method === 'initialize') {
    const want = params?.protocolVersion;
    const version = SUPPORTED_PROTOCOLS.includes(want) ? want : PROTOCOL;
    return reply(id, {
      protocolVersion: version,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'purge-core', version: VERSION },
      instructions: INSTRUCTIONS,
    });
  }

  if (method === 'notifications/initialized' || method === 'initialized') return;

  if (method === 'tools/list') return reply(id, { tools: MCP_TOOLS });

  if (method === 'tools/call') {
    const name = params?.name;
    const args = params?.arguments || {};
    const r = await runner.call(name, args);
    if (!r.ok) {
      return reply(id, { content: [{ type: 'text', text: `Error: ${r.error}` }], isError: true });
    }
    return reply(id, {
      content: [{ type: 'text', text: JSON.stringify(r.data, null, 2) }],
      isError: false,
    });
  }

  if (method === 'ping') return reply(id, {});
  if (method === 'prompts/list') return reply(id, { prompts: [] });
  if (method === 'resources/list') return reply(id, { resources: [] });

  if (id !== undefined) replyErr(id, -32601, `Unsupported method: ${method}`);
}

// ───────────────────────────────────────── Entry point
if (process.argv.includes('--selftest')) {
  console.log(`purge-core MCP server v${VERSION}`);
  console.log(`Protocol: ${PROTOCOL} (compatible with ${SUPPORTED_PROTOCOLS.join(' / ')})`);
  console.log(`Data root: ${DATA_ROOT}`);
  console.log(`Tools: ${MCP_TOOLS.length}`);
  console.log('');
  const byDomain = toolsByDomain();
  for (const [d, list] of byDomain) {
    console.log(`  [${d}] ${list.length}`);
  }
  console.log('');
  let bad = 0;
  for (const t of MCP_TOOLS) {
    if (t.inputSchema?.type !== 'object') { console.log(`  ✗ ${t.name} inputSchema must be object`); bad++; }
    if (!t.description || t.description.length < 8) { console.log(`  ✗ ${t.name} description is too short`); bad++; }
    for (const [k, v] of Object.entries(t.inputSchema.properties || {})) {
      if (!v.type) { console.log(`  ✗ ${t.name}.${k} is missing type`); bad++; }
      if (!v.description) { console.log(`  ⚠ ${t.name}.${k} is missing description`); }
    }
  }
  // Tool names must be unique
  const names = MCP_TOOLS.map((t) => t.name);
  if (new Set(names).size !== names.length) { console.log('  ✗ duplicate tool names'); bad++; }
  console.log(bad === 0 ? '✓ all tool schemas valid, names unique' : `✗ ${bad} problem(s)`);
  process.exit(bad === 0 ? 0 : 1);
}

if (process.argv.includes('--list')) {
  const byDomain = toolsByDomain();
  for (const [d, list] of byDomain) {
    console.log(`\n[${d}]`);
    for (const t of list) {
      const req = Object.entries(t.params || {}).filter(([, s]) => s.required).map(([k]) => k);
      console.log(`  ${t.name.padEnd(22)} ${t.title.padEnd(16)} ${req.length ? 'required: ' + req.join(',') : ''}`);
    }
  }
  console.log(`\n${TOOLS.length} tools total`);
  process.exit(0);
}

// stdio main loop
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  let nl;
  while ((nl = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (!line) continue;
    let req;
    try { req = JSON.parse(line); }
    catch { replyErr(null, -32700, 'JSON parse failed'); continue; }
    Promise.resolve()
      .then(() => handle(req))
      .catch((e) => { if (req?.id !== undefined) replyErr(req.id, -32603, String(e?.message || e)); });
  }
});
process.stdin.on('end', () => process.exit(0));

process.stderr.write(`[purge-mcp] ready v${VERSION} tools=${TOOLS.length} root=${DATA_ROOT}\n`);
