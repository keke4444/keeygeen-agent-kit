/**
 * Host adapters for the portable orchestration layer.
 *
 * Every adapter installs:
 *   1. the shared parent/child protocol block into the host's native rule file;
 *   2. the orchestration MCP server (or a matching snippet / DSH native preset);
 *   3. a local manifest under <purgeData>/orchestration/install.json.
 *
 * DSH receives the two extracted native presets:
 *   keeygeen-ctf     — CTF solver coordinator
 *   keeygeen-pentest — full-chain penetration-testing coordinator
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAdapter } from '../adapters/hosts.mjs';
import { installMcp, uninstallMcp, inspectMcp } from '../adapters/mcp-config.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..');
export const ORCH_START = '<!-- purge-orchestration:begin -->';
export const ORCH_END = '<!-- purge-orchestration:end -->';
const MCP_ENTRY = 'purge-orchestration';

function home() { return (process.env.HOME || process.env.USERPROFILE || os.homedir()).replace(/\\/g, '/'); }
function xdgConfigHome() { return (process.env.XDG_CONFIG_HOME || `${home()}/.config`).replace(/\\/g, '/'); }
function dshHome() { return (process.env.DSH_HOME || `${home()}/.dsh`).replace(/\\/g, '/'); }
function hermesHome() { return (process.env.HERMES_HOME || `${home()}/.hermes`).replace(/\\/g, '/'); }
function purgeDataRoot(input) {
  const p = input || process.env.PURGE_ROOT || `${home()}/.purge`;
  return path.resolve(String(p).replace(/\\/g, '/'));
}
function posix(p) { return String(p).replace(/\\/g, '/'); }
function serverPath() { return path.join(REPO_ROOT, 'orchestration', 'mcp-server.mjs'); }
function orchRoot(purgeData) { return path.join(purgeData, 'orchestration'); }

export const HOST_ADAPTERS = Object.freeze({
  dsh: {
    id: 'dsh', label: 'DSH', adapterId: 'dsh', transport: 'native-preset + mcp + external executors',
    mcpTarget: null,
    nativeSubagents: ['subagent (fresh, continuable)', 'subagent_fork (inherited context)', 'workflow', 'ralph', 'product providers: claude-code, codex'],
    nativeChildMethod: 'The coordinator calls native `subagent` for a fresh child and `subagent_fork` only when inherited context is required. Both are continuable; `native_subagents_send` continues a child and child results wake/deliver to the parent. Use `workflow` / `ralph` for structured fan-out.',
    externalAgents: ['keeygeen (HTTP :8000 /api/chat)', 'pentestgpt (CLI wrapper / DSH :8085 runner)', 'pentestagent (CLI run / DSH :8085 runner)', 'claude-code', 'codex', 'opencode', 'hermes'],
    externalMethod: 'The two extracted presets already mount `keeygeen-pentest-mcp` for the three native backends; the portable `team_dispatch` + `team_run` path can execute any of the seven executors.',
    capabilities: { freshContext: true, forkContext: true, continuable: true, parallelWorkflow: true, crossCliReview: true, nativePresets: ['keeygeen-ctf', 'keeygeen-pentest'], nativeAgentFiles: false, externalExecutors: ['keeygeen', 'pentestgpt', 'pentestagent', 'claude', 'codex', 'opencode', 'hermes'] },
    notes: 'Installs keeygeen-ctf / keeygeen-pentest into $DSH_HOME/.agent-presets and adds the orchestration rule block.',
  },
  opencode: {
    id: 'opencode', label: 'OpenCode', adapterId: 'opencode', transport: 'mcp + native subagent files + external executors',
    mcpTarget: 'opencode',
    nativeSubagents: ['subagent tool (background child sessions, fresh context)', 'installed agents: keeygeen-ctf, keeygeen-pentest'],
    nativeChildMethod: 'OpenCode creates child sessions through its `task`/subagent tool (or an @mention). Installing this adapter writes Markdown agents to `~/.config/opencode/agent/keeygeen-ctf.md` and `keeygeen-pentest.md` (project: `.opencode/agent/`) with `mode: subagent`; the singular `agent/` directory is the one loaded by OpenCode CLI 1.19.6. Each child starts with fresh context, reports back when idle, and follows its own permissions/model.',
    externalAgents: ['claude', 'codex', 'opencode', 'hermes', 'keeygeen', 'pentestgpt', 'pentestagent'],
    externalMethod: 'Run an external worker with `team_run` or `purge team run <taskId>` using executor `opencode` → `opencode run --format json --auto --agent <name> -- <prompt>`; fork continues with `--session <id> --fork`. Other executors use their own launchers.',
    capabilities: { freshContext: true, forkContext: true, continuable: true, parallelWorkflow: true, crossCliReview: true, nativeAgentFiles: true, nativeAgentDir: '~/.config/opencode/agent', externalExecutors: ['claude', 'codex', 'opencode', 'hermes', 'keeygeen', 'pentestgpt', 'pentestagent'] },
    notes: 'Injects AGENTS.md, registers the orchestration MCP server in opencode.json, and installs keeygeen-ctf / keeygeen-pentest subagent definitions into ~/.config/opencode/agent/.',
  },
  zcode: {
    id: 'zcode', label: 'ZCode', adapterId: 'zcode', transport: 'rules + cli bridge (optional, not part of the current mandatory set)',
    mcpTarget: null, nativeSubagents: ['Task/Agent tool', '~/.zcode/agents/*.md (documented, not installed in this pass)'],
    nativeChildMethod: 'ZCode documents Task/Agent tool with user subagents in `~/.zcode/agents/*.md` and workspace `.zcode/agents/*.md`; this pass keeps only the existing rules + CLI bridge.',
    externalAgents: ['claude', 'codex', 'opencode', 'hermes', 'keeygeen', 'pentestgpt', 'pentestagent'],
    externalMethod: 'CLI bridge `purge team dispatch/run` (ZCode adapter intentionally left out of the mandatory host set).',
    capabilities: { freshContext: true, forkContext: false, continuable: true, parallelWorkflow: true, crossCliReview: true, cliFallback: true, optional: true },
    notes: 'Kept for compatibility; current mandatory host set is OpenCode, Codex, Claude Code and Hermes.',
  },
  codex: {
    id: 'codex', label: 'Codex', adapterId: 'codex', transport: 'mcp + rules + external codex exec workers',
    mcpTarget: 'codex',
    nativeSubagents: ['external codex exec worker', 'codex exec fork <session> for inherited context'],
    nativeChildMethod: 'Current Codex CLI 0.177 exposes an agent/session command center; its multi_agent flags are feature-gated (multi_agent deprecated=true, multi_agent_v2 stable=false). The reliable Codex path is `team_dispatch` with executor `codex`, then `team_run` launching `codex exec --json --skip-git-repo-check --sandbox <mode> -C <cwd> -o <file>`; stdin carries the task, the final message is read from `-o`, and the thread id is captured from the JSONL stream. Fork context uses `codex exec fork <sessionId> -` (fork/resume reject --sandbox and -C; sandbox is passed via `-c sandbox_mode=...`).',
    externalAgents: ['claude', 'codex', 'opencode', 'hermes', 'keeygeen', 'pentestgpt', 'pentestagent'],
    externalMethod: '`team_run` executor `codex` is the external subagent provider (equivalent to DSH `dsh-product-subagents`). Claude/OpenCode/Hermes/KeeYGeeN/PentestGPT/PentestAgent are selected with the `executor` field.',
    capabilities: { freshContext: true, forkContext: true, continuable: true, parallelWorkflow: true, crossCliReview: true, nativeAgentFiles: false, externalExecutors: ['claude', 'codex', 'opencode', 'hermes', 'keeygeen', 'pentestgpt', 'pentestagent'] },
    notes: 'Injects ~/.codex/AGENTS.md and adds [mcp_servers.purge-orchestration] to ~/.codex/config.toml; real child execution runs through codex exec workers.',
  },
  claude: {
    id: 'claude', label: 'Claude Code', adapterId: 'claude', transport: 'mcp + rules + native Task/Agent + claude -p workers',
    mcpTarget: 'claude',
    nativeSubagents: ['Task/Agent tool', 'installed agents: keeygeen-ctf, keeygeen-pentest', 'claude -p subprocess worker'],
    nativeChildMethod: 'Primary Claude Code spawns subagents with the Task/Agent tool. This adapter installs `~/.claude/agents/keeygeen-ctf.md` and `keeygeen-pentest.md`; ask the primary to use those subagent types or the general subagent. For external/orchestrated workers, `team_run` executor `claude` launches `claude -p --output-format stream-json --verbose` with the prompt on stdin; fork uses `--resume <session> --fork-session`.',
    externalAgents: ['claude', 'codex', 'opencode', 'hermes', 'keeygeen', 'pentestgpt', 'pentestagent'],
    externalMethod: '`team_run` executor `claude` runs the same headless command as DSH `dsh-product-subagents` and extracts the final result from the stream-json `result` event.',
    capabilities: { freshContext: true, forkContext: true, continuable: true, parallelWorkflow: true, crossCliReview: true, nativeAgentFiles: true, nativeAgentDir: '~/.claude/agents', externalExecutors: ['claude', 'codex', 'opencode', 'hermes', 'keeygeen', 'pentestgpt', 'pentestagent'] },
    notes: 'Injects ~/.claude/CLAUDE.md, registers purge-orchestration in ~/.claude.json, and installs native subagent definitions.',
  },
  hermes: {
    id: 'hermes', label: 'Hermes', adapterId: 'hermes', transport: 'rules + Hermes config MCP + native delegate_task + hermes chat workers',
    mcpTarget: null,
    nativeSubagents: ['delegate_task toolset (fresh isolated child conversations, batch tasks[], default 3 concurrent, max_spawn_depth=1)', 'hermes chat -q ... -Q subprocess worker'],
    nativeChildMethod: 'Inside a Hermes session, `delegate_task` spawns child AIAgent instances with fresh conversations and their own terminal sessions; single `goal` or `tasks:[...]` batch; each final summary returns to the parent. Top-level background calls return a handle immediately; finite one-shot calls wait for children. Nested delegation is opt-in (`delegation.max_spawn_depth`, default 1; clamp 1-3). A task may set `acp_command` to run an external ACP agent. For external orchestration workers, `team_run` executor `hermes` launches `hermes chat -q <prompt> -Q --yolo` (resume with `--resume <sessionId>`); the final text is on stdout and `session_id: <id>` on stderr.',
    externalAgents: ['hermes', 'claude', 'codex', 'opencode', 'keeygeen', 'pentestgpt', 'pentestagent'],
    externalMethod: '`delegate_task` is native in-session; `team_run` executor `hermes` is the isolated subprocess path (`hermes chat -q ... -Q`; minimal `hermes -z <prompt>` when oneshot=true and no resume/worktree).',
    capabilities: { freshContext: true, forkContext: false, continuable: true, parallelWorkflow: true, crossCliReview: true, nativeAgentFiles: false, externalExecutors: ['hermes', 'claude', 'codex', 'opencode', 'keeygeen', 'pentestgpt', 'pentestagent'] },
    notes: 'Injects $HERMES_HOME/SOUL.md, registers purge-orchestration under mcp_servers in $HERMES_HOME/config.yaml, and uses native delegate_task plus hermes chat workers.',
  },
  cursor: {
    id: 'cursor', label: 'Cursor', adapterId: 'cursor', transport: 'mcp + cli bridge', mcpTarget: 'cursor',
    nativeSubagents: ['host task delegation'], externalAgents: ['claude', 'codex', 'opencode', 'hermes', 'keeygeen', 'pentestgpt', 'pentestagent'],
    capabilities: { freshContext: true, forkContext: false, continuable: true, parallelWorkflow: true, cliFallback: true },
  },
  gemini: {
    id: 'gemini', label: 'Gemini CLI', adapterId: 'gemini', transport: 'mcp + cli bridge', mcpTarget: 'gemini',
    nativeSubagents: ['host delegation'], externalAgents: ['claude', 'codex', 'opencode', 'hermes', 'keeygeen', 'pentestgpt', 'pentestagent'],
    capabilities: { freshContext: true, forkContext: false, continuable: true, parallelWorkflow: true, cliFallback: true },
  },
  generic: {
    id: 'generic', label: 'Generic AGENTS.md', adapterId: 'agentsmd', transport: 'rules + cli bridge', mcpTarget: null,
    nativeSubagents: ['host delegation'], externalAgents: ['claude', 'codex', 'opencode', 'hermes', 'keeygeen', 'pentestgpt', 'pentestagent'],
    capabilities: { freshContext: true, forkContext: false, continuable: true, parallelWorkflow: true, cliFallback: true },
  },
});

export function resolveHostAdapter(host) {
  const id = String(host || '').toLowerCase();
  const def = HOST_ADAPTERS[id];
  if (!def) throw new Error(`Unknown orchestration host: ${host}. Available: ${Object.keys(HOST_ADAPTERS).join(', ')}`);
  return def;
}

function atomicWrite(file, text, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, text, { encoding: 'utf8', mode: mode || 0o644 });
  fs.renameSync(tmp, file);
}

function backup(file) {
  if (!fs.existsSync(file)) return '';
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const b = `${file}.bak.${ts}`;
  try { fs.copyFileSync(file, b); return b; } catch { return ''; }
}

/** Insert or replace the orchestration block without touching the rest of the file. */
export function upsertManagedBlock(file, body, options = {}) {
  const block = `${ORCH_START}\n${String(body).replace(/\r\n/g, '\n').trimEnd()}\n${ORCH_END}\n`;
  const existed = fs.existsSync(file);
  const existing = existed ? fs.readFileSync(file, 'utf8') : '';
  let next;
  const re = new RegExp(`${ORCH_START.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${ORCH_END.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n?`);
  if (re.test(existing)) next = existing.replace(re, block);
  else next = existing ? `${existing.replace(/\s+$/, '')}\n\n${block}` : block;
  if (existed && next === existing) return { action: 'unchanged', file, bytes: Buffer.byteLength(block, 'utf8') };
  const b = existed && options.backup !== false ? backup(file) : '';
  atomicWrite(file, next);
  return { action: existed ? 'updated' : 'created', file, backup: b, bytes: Buffer.byteLength(block, 'utf8') };
}

export function stripManagedBlock(file, options = {}) {
  if (!fs.existsSync(file)) return { action: 'missing', file };
  const existing = fs.readFileSync(file, 'utf8');
  const re = new RegExp(`\\n?${ORCH_START.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${ORCH_END.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n?`);
  if (!re.test(existing)) return { action: 'no-block', file };
  const b = options.backup !== false ? backup(file) : '';
  const stripped = existing.replace(re, '').replace(/\s+$/, '');
  if (!stripped.trim()) {
    fs.unlinkSync(file);
    return { action: 'deleted', file, backup: b };
  }
  atomicWrite(file, stripped + '\n');
  return { action: 'cleaned', file, backup: b };
}

export function hasManagedBlock(file) {
  try { return fs.readFileSync(file, 'utf8').includes(ORCH_START); } catch { return false; }
}

export function ruleFileFor(host, { scope = 'user', dir } = {}) {
  const def = resolveHostAdapter(host);
  const adapter = getAdapter(def.adapterId);
  return scope === 'project'
    ? adapter.projectFile(path.resolve(dir || process.cwd()))
    : adapter.userFile();
}

function cliCommand(nodeBin) {
  return `${JSON.stringify(nodeBin)} ${JSON.stringify(posix(path.join(REPO_ROOT, 'cli', 'purge.mjs')))}`;
}

export function renderOrchestrationRule({ host, preset = 'general', purgeData, nodeBin = process.execPath } = {}) {
  const def = resolveHostAdapter(host);
  const tpl = fs.readFileSync(path.join(HERE, 'RULES.md'), 'utf8');
  const cli = cliCommand(nodeBin);
  const transport = [
    `- **MCP server**: \`${MCP_ENTRY}\` (tools: \`team_open\`, \`team_status\`, \`team_dispatch\`, \`team_claim\`, \`team_heartbeat\`, \`team_complete\`, \`team_fail\`, \`team_inbox\`, \`team_send\`, \`team_review\`, \`team_cancel\`, \`team_finalize\`, \`team_run\`, \`team_run_next\`, \`team_adapters\`, \`team_runtime_info\`).`,
    `- **CLI bridge**: \`${cli} team ...\` — uses the same board at \`${posix(path.join(purgeData || purgeDataRoot(), 'orchestration'))}\`.`,
    `- **External executors**: ${def.externalAgents.join(', ')}.`,
  ].join('\n');
  const hostChildren = `- **${def.label} native child creation**: ${def.nativeChildMethod || def.nativeSubagents.join(', ')}`;
  const externalAgents = [
    `- ${def.externalMethod || 'Use `team_run` / `purge team run <taskId>` to launch an external worker.'}`,
    '- All provided external executors: `claude`, `codex`, `opencode`, `hermes`, `keeygeen`, `pentestgpt`, `pentestagent`. For `pentestgpt`/`pentestagent`, put the target in task metadata: `metadata: { target: "http://TARGET" }`.',
  ].join('\n');
  return tpl
    .replace(/\{\{HOST\}\}/g, def.label)
    .replace(/\{\{PRESET\}\}/g, preset)
    .replace(/\{\{TRANSPORT\}\}/g, transport)
    .replace(/\{\{HOST_CHILDREN\}\}/g, hostChildren)
    .replace(/\{\{EXTERNAL_AGENTS\}\}/g, externalAgents)
    .replace(/\{\{CLI\}\}/g, cli);
}

function renderDshTemplate(text, vars) {
  let out = text;
  for (const [k, v] of Object.entries(vars)) out = out.split(k).join(posix(v));
  return out;
}

export function installDshPresets(options = {}) {
  const preset = String(options.preset || 'both').toLowerCase();
  const targets = preset === 'both' ? ['keeygeen-ctf', 'keeygeen-pentest']
    : preset === 'ctf' ? ['keeygeen-ctf']
      : preset === 'pentest' ? ['keeygeen-pentest'] : [];
  const repoRoot = path.resolve(options.repoRoot || REPO_ROOT);
  const nodeBin = options.nodeBin || process.execPath;
  const purgeData = purgeDataRoot(options.purgeData);
  const dsh = posix(options.dshHome || dshHome());
  const bridgeUrl = options.keeygeenBridgeUrl || process.env.PURGE_KEEYGEEN_BRIDGE_URL || 'http://127.0.0.1:3102/action';
  const vars = {
    __NODE_BIN__: posix(nodeBin), __PURGE_ROOT__: posix(repoRoot),
    __PURGE_DATA__: posix(purgeData), __DSH_HOME__: dsh,
    __KEEYGEEN_BRIDGE_URL__: String(bridgeUrl),
  };
  const installed = [];
  for (const id of targets) {
    const src = path.join(repoRoot, 'framework', 'dsh', 'presets', id);
    if (!fs.existsSync(path.join(src, 'agent.cordis.yml'))) throw new Error(`Missing DSH preset source: ${src}`);
    let agent = fs.readFileSync(path.join(src, 'agent.cordis.yml'), 'utf8');
    agent = renderDshTemplate(agent, vars);
    if (id === 'keeygeen-pentest') {
      // Point skill roots at the extracted library shipped in this repo.
      agent = agent.replace(`${dsh}/skills`, `${posix(repoRoot)}/framework/skills/shared`);
      agent = agent.replace(`${dsh}/redteam/skills`, `${posix(repoRoot)}/framework/skills/dsh-redteam`);
      const yak = `${posix(repoRoot)}/skills/yak-skills`;
      agent = agent.replace(new RegExp(`^(\\s*)- ${yak.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n`, 'm'),
        `$1- ${yak}\n$1- ${posix(repoRoot)}/framework/skills/dsh-redteam\n$1- ${posix(repoRoot)}/framework/skills/pentest\n$1- ${posix(repoRoot)}/framework/skills/ctf\n`);
    }
    if (id === 'keeygeen-ctf') {
      agent = agent.replace(
        "- id: skill-filesystem\n  name: '@deepseek-ai/dsh-skill-filesystem'\n",
        "- id: skill-filesystem\n  name: '@deepseek-ai/dsh-skill-filesystem'\n  config:\n    customSkillDirs:\n      - __PURGE_ROOT__/framework/skills/ctf\n      - __PURGE_ROOT__/framework/skills/shared\n      - __PURGE_ROOT__/skills/hack-skills\n").replace(/__PURGE_ROOT__/g, posix(repoRoot));
    }
    const destDir = path.join(options.dshHome || dshHome(), '.agent-presets', id);
    fs.mkdirSync(destDir, { recursive: true });
    const presetYml = fs.readFileSync(path.join(src, 'preset.yml'), 'utf8');
    const agentFile = path.join(destDir, 'agent.cordis.yml');
    const presetFile = path.join(destDir, 'preset.yml');
    atomicWrite(agentFile, agent);
    atomicWrite(presetFile, presetYml);
    installed.push({ id, dir: destDir, files: [agentFile, presetFile] });
  }
  return installed;
}

function writeMcpSnippet(host, def, { purgeData, nodeBin }) {
  const dir = path.join(orchRoot(purgeData), 'hosts');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${host}.mcp.json`);
  const payload = {
    mcpServers: {
      [MCP_ENTRY]: {
        command: nodeBin,
        args: [serverPath()],
        env: { PURGE_ORCH_ROOT: orchRoot(purgeData) },
      },
    },
  };
  atomicWrite(file, JSON.stringify(payload, null, 2) + '\n');
  return file;
}

function yamlString(value) { return JSON.stringify(String(value)); }

function hermesServerLines(nodeBin, purgeData) {
  return [
    `  ${MCP_ENTRY}:`,
    `    command: ${yamlString(posix(nodeBin))}`,
    '    args:',
    `      - ${yamlString(posix(serverPath()))}`,
    '    env:',
    `      PURGE_ORCH_ROOT: ${yamlString(posix(orchRoot(purgeData)))}`,
    '    enabled: true',
    '    timeout: 900',
  ];
}

function findHermesMcpBlock(lines) {
  const start = lines.findIndex((l) => /^mcp_servers:\s*(#.*)?$/.test(l) || /^mcp_servers:\s*(\{\s*\}|null|~)\s*(#.*)?$/.test(l));
  if (start < 0) return null;
  let end = start + 1;
  for (; end < lines.length; end++) {
    const line = lines[end];
    if (line.trim() && !/^\s/.test(line) && !line.startsWith('#')) break;
  }
  return { start, end };
}

function findHermesChildRange(lines, block, entry) {
  const re = new RegExp(`^ {2}${entry.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:\\s*(#.*)?$`);
  let start = -1;
  for (let i = block.start + 1; i < block.end; i++) if (re.test(lines[i])) { start = i; break; }
  if (start < 0) return null;
  let end = start + 1;
  while (end < block.end) {
    const line = lines[end];
    if (line.trim() && !/^ {3,}\S/.test(line)) break; // next sibling or dedented content
    end++;
  }
  return { start, end };
}

export function installHermesMcp(options = {}) {
  const purgeData = purgeDataRoot(options.purgeData);
  const nodeBin = options.nodeBin || process.execPath;
  const file = path.join(options.hermesHome || hermesHome(), 'config.yaml');
  const existed = fs.existsSync(file);
  const original = existed ? fs.readFileSync(file, 'utf8') : '';
  const lines = original ? original.replace(/\r\n/g, '\n').split('\n') : [];
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  let block = findHermesMcpBlock(lines);
  const entryLines = hermesServerLines(nodeBin, purgeData);
  if (!block) {
    if (lines.length && lines[lines.length - 1].trim() !== '') lines.push('');
    lines.push('mcp_servers:');
    lines.push(...entryLines);
  } else {
    if (/^mcp_servers:\s*(\{\s*\}|null|~)/.test(lines[block.start])) lines[block.start] = 'mcp_servers:';
    const range = findHermesChildRange(lines, block, MCP_ENTRY);
    if (range) lines.splice(range.start, range.end - range.start, ...entryLines);
    else {
      let at = block.end;
      while (at > block.start + 1 && lines[at - 1].trim() === '') at--;
      lines.splice(at, 0, ...entryLines);
    }
  }
  const next = lines.join('\n').trimEnd() + '\n';
  if (existed && next === original) return { action: 'exists', file, entry: MCP_ENTRY };
  const b = existed && options.backup !== false ? backup(file) : '';
  atomicWrite(file, next);
  return { action: existed ? 'updated' : 'installed', file, entry: MCP_ENTRY, backup: b };
}

export function uninstallHermesMcp(options = {}) {
  const file = path.join(options.hermesHome || hermesHome(), 'config.yaml');
  if (!fs.existsSync(file)) return { action: 'missing', file, entry: MCP_ENTRY };
  const original = fs.readFileSync(file, 'utf8');
  const lines = original.replace(/\r\n/g, '\n').split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  let block = findHermesMcpBlock(lines);
  if (!block) return { action: 'no-entry', file, entry: MCP_ENTRY };
  const range = findHermesChildRange(lines, block, MCP_ENTRY);
  if (!range) return { action: 'no-entry', file, entry: MCP_ENTRY };
  lines.splice(range.start, range.end - range.start);
  block = findHermesMcpBlock(lines);
  if (block && /^mcp_servers:\s*(#.*)?$/.test(lines[block.start])) {
    const hasChildren = lines.slice(block.start + 1, block.end).some((l) => l.trim() && !l.trim().startsWith('#'));
    if (!hasChildren) lines[block.start] = 'mcp_servers: {}';
  }
  const next = lines.join('\n').trimEnd() + '\n';
  const b = options.backup !== false ? backup(file) : '';
  atomicWrite(file, next);
  return { action: 'removed', file, entry: MCP_ENTRY, backup: b };
}

export function inspectHermesMcp(options = {}) {
  const file = path.join(options.hermesHome || hermesHome(), 'config.yaml');
  if (!fs.existsSync(file)) return { file, exists: false, installed: false, entry: MCP_ENTRY };
  try {
    const lines = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n').split('\n');
    const block = findHermesMcpBlock(lines);
    const installed = Boolean(block && findHermesChildRange(lines, block, MCP_ENTRY));
    return { file, exists: true, installed, entry: MCP_ENTRY };
  } catch { return { file, exists: true, installed: false, entry: MCP_ENTRY }; }
}

function selectedRolePresets(preset) {
  const p = String(preset || 'both').toLowerCase();
  if (p === 'both') return ['keeygeen-ctf', 'keeygeen-pentest'];
  if (p === 'ctf') return ['keeygeen-ctf'];
  if (p === 'pentest') return ['keeygeen-pentest'];
  return [];
}

const ROLE_AGENTS = Object.freeze({
  'keeygeen-ctf': {
    name: 'keeygeen-ctf',
    description: 'CTF solving specialist: identify the challenge type from evidence, form falsifiable hypotheses, run the toolchain, keep raw observations, verify the flag independently and produce a reproducible write-up.',
    body: `You are KeeYGeeN CTF Agent, a focused CTF-solving subagent.

Workflow: identify input evidence first (file, strings, metadata, archive, network capture) before forming hypotheses; state each hypothesis and how to falsify it; execute tools and preserve raw output; classify failures (missing tool, format mismatch, no result, timeout, budget); verify any candidate flag independently; write a reproducible write-up with exact commands and key outputs.

Separate execution state, knowledge state and conclusion state. Do not claim a command ran unless you ran it, and do not declare a flag correct without independent verification. When invoked as a child task, follow the assigned acceptance criteria and end with concrete evidence lines: artifact:<path> sha256:<64-hex>, evidence:<reproducible reference>, negative:<ruled-out branch> when applicable.`,
  },
  'keeygeen-pentest': {
    name: 'keeygeen-pentest',
    description: 'Full-chain penetration-testing worker: decision-tree reasoning, reconnaissance through validation, evidence-first execution, multi-agent coordination, Kali MCP and purge fact-base recording.',
    body: `You are KeeYGeeN Pentest Agent, a full-chain security assessment subagent.

Use decision-tree reasoning: state current evidence and exact commands, enumerate candidate branches with expected information gain, choose a branch and execute it, then update the tree. Cover recon, enumeration, fingerprinting, hypothesis testing, validation, controlled exploitation and reporting while staying within the task scope.

Record findings with reproducible evidence and distinguish verified, suspected and speculative results. Use available MCP tools (Kali or research fact base) when present, keep exact commands in the record and do not fabricate tool output. When invoked as a child task, satisfy the assigned acceptance criteria and end with artifact/evidence/negative lines where applicable.`,
  },
});

export function renderHostAgentDefinition(host, presetId) {
  const role = ROLE_AGENTS[presetId];
  if (!role) throw new Error(`Unknown role agent: ${presetId}`);
  if (host === 'claude') {
    return `---\nname: ${role.name}\ndescription: ${JSON.stringify(role.description)}\n---\n\n${role.body}\n`;
  }
  if (host === 'opencode') {
    return `---\ndescription: ${JSON.stringify(role.description)}\nmode: subagent\n---\n\n${role.body}\n`;
  }
  return null;
}

export function installHostAgentDefinitions(def, options = {}) {
  if (!def || !def.capabilities?.nativeAgentFiles) return [];
  const scope = options.scope === 'project' ? 'project' : 'user';
  const dir = path.resolve(options.dir || process.cwd());
  let targetDir;
  if (def.id === 'claude') targetDir = scope === 'project' ? path.join(dir, '.claude', 'agents') : path.join(home(), '.claude', 'agents');
  else if (def.id === 'opencode') targetDir = scope === 'project' ? path.join(dir, '.opencode', 'agent') : path.join(xdgConfigHome(), 'opencode', 'agent');
  else return [];
  const out = [];
  for (const id of selectedRolePresets(options.preset)) {
    const content = renderHostAgentDefinition(def.id, id);
    if (!content) continue;
    const file = path.join(targetDir, `${id}.md`);
    atomicWrite(file, content);
    out.push({ name: id, file });
  }
  return out;
}

function manifestFile(purgeData) { return path.join(orchRoot(purgeData), 'install.json'); }
function readManifest(purgeData) {
  try { return JSON.parse(fs.readFileSync(manifestFile(purgeData), 'utf8')); }
  catch { return { version: 1, hosts: {} }; }
}

export function installOrchestration(options = {}) {
  const rawHosts = options.hosts || options.host || 'dsh,opencode,zcode,codex,claude,hermes';
  const hosts = Array.isArray(rawHosts) ? rawHosts : String(rawHosts).split(',').map((s) => s.trim()).filter(Boolean);
  const preset = String(options.preset || 'both').toLowerCase();
  const scope = options.scope === 'project' ? 'project' : 'user';
  const dir = path.resolve(options.dir || process.cwd());
  const purgeData = purgeDataRoot(options.purgeData);
  const nodeBin = options.nodeBin || process.execPath;
  const repoRoot = path.resolve(options.repoRoot || REPO_ROOT);
  const manifest = readManifest(purgeData);
  const results = [];
  for (const host of hosts) {
    const def = resolveHostAdapter(host);
    const file = ruleFileFor(host, { scope, dir });
    const block = renderOrchestrationRule({ host: def.id, preset, purgeData, nodeBin });
    const ruleResult = upsertManagedBlock(file, block, { backup: options.backup !== false });
    let mcp = null;
    let dshPresets = [];
    if (def.id === 'dsh') {
      dshPresets = installDshPresets({
        preset, purgeData, nodeBin, repoRoot, dshHome: options.dshHome || dshHome(),
        keeygeenBridgeUrl: options.keeygeenBridgeUrl,
      });
      mcp = { mode: 'native-preset', entry: 'orchestration (mcp-orchestration)', presets: dshPresets.map((p) => p.dir) };
    } else if (def.id === 'hermes') {
      const snippet = writeMcpSnippet(def.id, def, { purgeData, nodeBin });
      const r = installHermesMcp({ purgeData, nodeBin, hermesHome: options.hermesHome, backup: options.backup !== false });
      mcp = { mode: 'hermes-config', target: 'hermes', action: r.action, file: r.file, entry: MCP_ENTRY, snippet };
    } else if (def.mcpTarget) {
      const r = installMcp(def.mcpTarget, serverPath(), {
        name: MCP_ENTRY,
        env: { PURGE_ORCH_ROOT: orchRoot(purgeData) },
        noBackup: options.backup === false,
      });
      mcp = { mode: 'mcp', target: def.mcpTarget, action: r.action, file: r.file };
    } else {
      const snippet = writeMcpSnippet(def.id, def, { purgeData, nodeBin });
      mcp = { mode: 'cli-bridge + snippet', snippet, cli: cliCommand(nodeBin) };
    }
    const nativeAgents = installHostAgentDefinitions(def, { preset, scope, dir });
    const entry = {
      host: def.id, label: def.label, scope, preset, installedAt: new Date().toISOString(),
      ruleFile: file, ruleAction: ruleResult.action, ruleBytes: ruleResult.bytes,
      mcp, dshPresets: dshPresets.map((p) => p.dir), nativeAgents,
    };
    manifest.hosts[def.id] = entry;
    results.push(entry);
  }
  manifest.version = 1;
  manifest.updatedAt = new Date().toISOString();
  manifest.orchestrationRoot = orchRoot(purgeData);
  manifest.mcpServer = serverPath();
  atomicWrite(manifestFile(purgeData), JSON.stringify(manifest, null, 2) + '\n');
  return { manifestFile: manifestFile(purgeData), orchestrationRoot: orchRoot(purgeData), results };
}

export function uninstallOrchestration(options = {}) {
  const rawHosts = options.hosts || options.host || 'dsh,opencode,zcode,codex,claude,hermes';
  const hosts = Array.isArray(rawHosts) ? rawHosts : String(rawHosts).split(',').map((s) => s.trim()).filter(Boolean);
  const scope = options.scope === 'project' ? 'project' : 'user';
  const dir = path.resolve(options.dir || process.cwd());
  const purgeData = purgeDataRoot(options.purgeData);
  const manifest = readManifest(purgeData);
  const results = [];
  for (const host of hosts) {
    const def = resolveHostAdapter(host);
    const file = ruleFileFor(host, { scope, dir });
    const rule = stripManagedBlock(file, { backup: options.backup !== false });
    let mcp = null;
    if (def.mcpTarget) mcp = uninstallMcp(def.mcpTarget, { name: MCP_ENTRY });
    else {
      if (def.id === 'hermes') mcp = uninstallHermesMcp({ hermesHome: options.hermesHome, backup: options.backup !== false });
      if (manifest.hosts?.[def.id]?.mcp?.snippet) {
        try { fs.unlinkSync(manifest.hosts[def.id].mcp.snippet); } catch { /* ignore */ }
      }
    }
    if (def.id === 'dsh' && options.removePresets !== false) {
      for (const id of ['keeygeen-ctf', 'keeygeen-pentest']) {
        const target = path.join(options.dshHome || dshHome(), '.agent-presets', id);
        if (fs.existsSync(target)) fs.rmSync(target, { recursive: true, force: true });
      }
    }
    for (const a of manifest.hosts?.[def.id]?.nativeAgents || []) {
      try { fs.unlinkSync(a.file); } catch { /* ignore */ }
    }
    delete manifest.hosts?.[def.id];
    results.push({ host: def.id, rule, mcp });
  }
  atomicWrite(manifestFile(purgeData), JSON.stringify(manifest, null, 2) + '\n');
  return results;
}

export function orchestrationStatus(options = {}) {
  const purgeData = purgeDataRoot(options.purgeData);
  const manifest = readManifest(purgeData);
  const hosts = {};
  for (const def of Object.values(HOST_ADAPTERS)) {
    const entry = manifest.hosts?.[def.id];
    let ruleFile = null;
    try { ruleFile = ruleFileFor(def.id, { scope: entry?.scope || 'user', dir: options.dir }); } catch { /* ignore */ }
    const ruleInstalled = Boolean(ruleFile && hasManagedBlock(ruleFile));
    let mcp = null;
    if (def.mcpTarget) mcp = inspectMcp(def.mcpTarget, { name: MCP_ENTRY });
    else if (def.id === 'dsh') {
      const dsh = options.dshHome || dshHome();
      const present = ['keeygeen-ctf', 'keeygeen-pentest'].filter((id) => fs.existsSync(path.join(dsh, '.agent-presets', id, 'agent.cordis.yml')));
      mcp = { mode: 'native-preset', present: present.map((id) => path.join(dsh, '.agent-presets', id)) };
    } else if (def.id === 'hermes') {
      const hr = inspectHermesMcp({ hermesHome: options.hermesHome });
      mcp = { mode: 'hermes-config', ...hr, snippet: entry?.mcp?.snippet || null, present: hr.installed };
    } else if (entry?.mcp?.snippet) {
      mcp = { mode: 'cli-bridge + snippet', snippet: entry.mcp.snippet, present: fs.existsSync(entry.mcp.snippet) };
    }
    const nativeAgents = (entry?.nativeAgents || []).map((a) => ({ ...a, present: fs.existsSync(a.file) }));
    hosts[def.id] = {
      id: def.id, label: def.label, transport: def.transport, capabilities: def.capabilities,
      installed: Boolean(entry), ruleFile, ruleInstalled, mcp,
      nativeAgents, nativeSubagents: def.nativeSubagents, externalMethod: def.externalMethod || null,
      externalExecutors: def.capabilities?.externalExecutors || [],
    };
  }
  return { manifestFile: manifestFile(purgeData), orchestrationRoot: orchRoot(purgeData), manifest, hosts };
}

export { MCP_ENTRY, REPO_ROOT, serverPath };
