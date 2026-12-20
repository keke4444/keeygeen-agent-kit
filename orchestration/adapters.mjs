/**
 * Host adapters for the portable orchestration layer.
 *
 * Every adapter installs:
 *   1. the shared parent/child protocol block into the host's native rule file;
 *   2. host-native child-agent setup where available (Claude/OpenCode agent
 *      files, Hermes mcp_servers config, DSH presets from adapters/dsh/);
 *   3. the orchestration MCP server registration or a matching snippet;
 *   4. a local manifest under <purgeData>/orchestration/install.json.
 *
 * DSH-specific assets live in adapters/dsh/ and are rendered into
 * $DSH_HOME/.agent-presets/{purge-ctf,purge-pentest}.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAdapter } from '../adapters/hosts.mjs';
import { installMcp, uninstallMcp, inspectMcp } from '../adapters/mcp-config.mjs';
import { registerPiSkills, unregisterPiSkills, inspectPiSkills, installPiSystemPrompt, uninstallPiSystemPrompt } from '../adapters/pi.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..');
export const ORCH_START = '<!-- purge-orchestration:begin -->';
export const ORCH_END = '<!-- purge-orchestration:end -->';
const MCP_ENTRY = 'purge-orchestration';
const EXTERNAL_IDS = ['claude', 'codex', 'opencode', 'hermes', 'pi'];
const PRESET_IDS = ['purge-ctf', 'purge-pentest'];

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
    id: 'dsh', label: 'DSH', adapterId: 'dsh', transport: 'DSH-native presets + MCP + portable external executors',
    mcpTarget: null,
    nativeSubagents: ['subagent (spawn, fresh, continuable)', 'subagent_fork (fork, inherited context)', 'workflow', 'ralph', 'optional product providers: claude-code, codex'],
    nativeChildMethod: 'DSH uses its own native child-agent mechanism: call `subagent` for a fresh child and `subagent_fork` only when inherited context is required. Both are continuable; use `workflow` / `ralph` for structured fan-out or iterative verification. The installed presets configure these tools; optional DSH product-provider rows (`subagent_codex`, `subagent_claude_code`) stay disabled until the local DSH installation provides them.',
    externalAgents: EXTERNAL_IDS.slice(),
    externalMethod: 'Use DSH native subagents for in-host work. For a different runtime, call the portable board (`team_dispatch` + `team_run` / `purge team run`) with executor claude, codex, opencode, hermes or pi.',
    capabilities: { freshContext: true, forkContext: true, continuable: true, parallelWorkflow: true, crossCliReview: true, nativePresets: PRESET_IDS.slice(), nativeAgentFiles: false, externalExecutors: EXTERNAL_IDS.slice() },
    notes: 'Installs the DSH-specific presets from adapters/dsh/presets into $DSH_HOME/.agent-presets/{purge-ctf,purge-pentest} and adds the orchestration rule block.',
  },
  opencode: {
    id: 'opencode', label: 'OpenCode', adapterId: 'opencode', transport: 'MCP + native agent Markdown files + portable external executors',
    mcpTarget: 'opencode',
    nativeSubagents: ['task/subagent tool (background child sessions, fresh context)', 'installed agents: purge-ctf, purge-pentest'],
    nativeChildMethod: 'OpenCode creates child sessions through its `task`/subagent tool (or an @mention). Installing this adapter writes Markdown agents to `~/.config/opencode/agent/purge-ctf.md` and `purge-pentest.md` (project: `.opencode/agent/`) with `mode: subagent`; the singular `agent/` directory is the one loaded by OpenCode CLI 1.19.6. Each child starts with fresh context, reports back when idle, and follows its own permissions/model.',
    externalAgents: EXTERNAL_IDS.slice(),
    externalMethod: 'Use the native task/subagent tool for in-host work. For an external worker, `team_run` / `purge team run` with executor `opencode` runs `opencode run --format json --auto --agent <name>` with the prompt on stdin; fork uses `--session <id> --fork`.',
    capabilities: { freshContext: true, forkContext: true, continuable: true, parallelWorkflow: true, crossCliReview: true, nativeAgentFiles: true, nativeAgentDir: '~/.config/opencode/agent', externalExecutors: EXTERNAL_IDS.slice() },
    notes: 'Injects AGENTS.md, registers the orchestration MCP server in opencode.json, and installs purge-ctf / purge-pentest subagent definitions into ~/.config/opencode/agent/.',
  },
  zcode: {
    id: 'zcode', label: 'ZCode', adapterId: 'zcode', transport: 'rules + cli bridge (optional compatibility adapter)',
    mcpTarget: null, nativeSubagents: ['Task/Agent tool', '~/.zcode/agents/*.md (documented, not installed by this pass)'],
    nativeChildMethod: 'ZCode documents its Task/Agent tool and user subagent files under `~/.zcode/agents/*.md` and workspace `.zcode/agents/*.md`; this pass keeps the rule block, MCP snippet and CLI bridge.',
    externalAgents: EXTERNAL_IDS.slice(),
    externalMethod: 'CLI bridge `purge team dispatch/run` (ZCode is intentionally optional and not part of the executable host set).',
    capabilities: { freshContext: true, forkContext: false, continuable: true, parallelWorkflow: true, crossCliReview: true, cliFallback: true, optional: true, externalExecutors: EXTERNAL_IDS.slice() },
    notes: 'Kept for compatibility; executable host adapters are DSH, OpenCode, Codex, Claude Code and Hermes.',
  },
  codex: {
    id: 'codex', label: 'Codex', adapterId: 'codex', transport: 'MCP + rules + codex exec workers',
    mcpTarget: 'codex',
    nativeSubagents: ['codex exec worker', 'codex exec fork <session> for inherited context'],
    nativeChildMethod: 'Codex CLI exposes a session/agent command center, while its multi_agent flags are feature-gated. The reliable Codex child path in this adapter is `team_dispatch` with executor `codex`, then `team_run` launching `codex exec --json --skip-git-repo-check --sandbox <mode> -C <cwd> -o <file>`; stdin carries the task, final text is read from `-o`, and the thread id is captured from the JSONL stream. Fork uses `codex exec fork <sessionId> -`; fork/resume reject `--sandbox` and `-C`, so sandbox is passed via `-c sandbox_mode=...` and cwd comes from spawn.',
    externalAgents: EXTERNAL_IDS.slice(),
    externalMethod: '`team_run` executor `codex` is the external Codex worker path. Select claude, opencode, hermes or pi with the `executor` field.',
    capabilities: { freshContext: true, forkContext: true, continuable: true, parallelWorkflow: true, crossCliReview: true, nativeAgentFiles: false, externalExecutors: EXTERNAL_IDS.slice() },
    notes: 'Injects ~/.codex/AGENTS.md and adds [mcp_servers.purge-orchestration] to ~/.codex/config.toml; child execution runs through codex exec workers.',
  },
  claude: {
    id: 'claude', label: 'Claude Code', adapterId: 'claude', transport: 'MCP + rules + native Task/Agent + claude -p workers',
    mcpTarget: 'claude',
    nativeSubagents: ['Task/Agent tool', 'installed agents: purge-ctf, purge-pentest', 'claude -p subprocess worker'],
    nativeChildMethod: 'Primary Claude Code spawns subagents with the Task/Agent tool. This adapter installs `~/.claude/agents/purge-ctf.md` and `purge-pentest.md`; ask the primary to use those subagent types or the general subagent. For an external/orchestrated worker, `team_run` executor `claude` launches `claude -p --output-format stream-json --verbose` with the prompt on stdin; fork uses `--resume <session> --fork-session`.',
    externalAgents: EXTERNAL_IDS.slice(),
    externalMethod: '`team_run` executor `claude` runs `claude -p` with the prompt on stdin and extracts the final result and session id from the stream-json `result` event. Other hosts use their own executors.',
    capabilities: { freshContext: true, forkContext: true, continuable: true, parallelWorkflow: true, crossCliReview: true, nativeAgentFiles: true, nativeAgentDir: '~/.claude/agents', externalExecutors: EXTERNAL_IDS.slice() },
    notes: 'Injects ~/.claude/CLAUDE.md, registers purge-orchestration in ~/.claude.json, and installs native subagent definitions.',
  },
  pi: {
    id: 'pi', label: 'Pi', adapterId: 'pi', transport: 'rules + before_agent_start extension + MCP + settings skills mount + pi --mode json workers',
    mcpTarget: 'pi',
    nativeSubagents: ['pi --mode json worker (fresh session, isolated process)', 'pi --fork <session> worker (inherited context)'],
    nativeChildMethod: 'Pi 1.x has no in-session subagent tool; use the portable task board with `pi` workers. `team_run` / `purge team run` executor `pi` launches `pi --mode json [--model <model>]` with the prompt on stdin; fork uses `--fork <sessionId>`. Installing this adapter writes the orchestration block to `~/.pi/agent/AGENTS.md`, appends the research contract to `~/.pi/agent/APPEND_SYSTEM.md`, registers both MCP servers in `~/.pi/agent/mcp.json`, and adds the repository `skills/` directory to `~/.pi/agent/settings.json` "skills" (Pi discovers SKILL.md recursively from it).',
    externalAgents: EXTERNAL_IDS.slice(),
    externalMethod: '`team_run` executor `pi` runs `pi --mode json [--model <model>]` with the prompt on stdin and parses the JSONL session events (session header id + final assistant message); fork uses `--fork <sessionId>`. Pi supports `--provider`/`--thinking` through options or PI_ARGS.',
    capabilities: { freshContext: true, forkContext: true, continuable: true, parallelWorkflow: true, crossCliReview: true, nativeAgentFiles: false, skillsMount: true, externalExecutors: EXTERNAL_IDS.slice() },
    notes: 'Injects ~/.pi/agent/AGENTS.md, installs the before_agent_start system-prompt extension, registers purge / purge-orchestration in ~/.pi/agent/mcp.json, mounts the repository skills directory in ~/.pi/agent/settings.json, and uses `pi --mode json` workers. Honors $PI_CODING_AGENT_DIR.',
  },
  hermes: {
    id: 'hermes', label: 'Hermes', adapterId: 'hermes', transport: 'rules + Hermes config MCP + native delegate_task + hermes chat workers',
    mcpTarget: null,
    nativeSubagents: ['delegate_task toolset (fresh isolated child conversations, batch tasks[], default 3 concurrent, max_spawn_depth=1)', 'hermes chat --query-file - -Q subprocess worker'],
    nativeChildMethod: 'Inside a Hermes session, `delegate_task` spawns child AIAgent instances with fresh conversations and their own terminal sessions; single `goal` or `tasks:[...]` batch; each final summary returns to the parent. Top-level background calls return a handle immediately; finite one-shot calls wait for children. Nested delegation is opt-in (`delegation.max_spawn_depth`, default 1; clamp 1-3). A task may set `acp_command` to run an external ACP agent. For external orchestration workers, `team_run` executor `hermes` launches `hermes chat --query-file - -Q --yolo` with the prompt on stdin (resume with `--resume <sessionId>`); final text is stdout and `session_id: <id>` is parsed from stderr.',
    externalAgents: EXTERNAL_IDS.slice(),
    externalMethod: '`delegate_task` is native in-session; `team_run` executor `hermes` is the isolated subprocess path (`hermes chat --query-file - -Q` with prompt on stdin; minimal `--oneshot` when oneshot=true and no resume/worktree).',
    capabilities: { freshContext: true, forkContext: false, continuable: true, parallelWorkflow: true, crossCliReview: true, nativeAgentFiles: false, externalExecutors: EXTERNAL_IDS.slice() },
    notes: 'Injects $HERMES_HOME/SOUL.md, registers purge-orchestration under mcp_servers in $HERMES_HOME/config.yaml, and uses native delegate_task plus hermes chat workers.',
  },
  cursor: {
    id: 'cursor', label: 'Cursor', adapterId: 'cursor', transport: 'mcp + cli bridge', mcpTarget: 'cursor',
    nativeSubagents: ['host task delegation'], externalAgents: EXTERNAL_IDS.slice(),
    capabilities: { freshContext: true, forkContext: false, continuable: true, parallelWorkflow: true, cliFallback: true, externalExecutors: EXTERNAL_IDS.slice() },
  },
  gemini: {
    id: 'gemini', label: 'Gemini CLI', adapterId: 'gemini', transport: 'mcp + cli bridge', mcpTarget: 'gemini',
    nativeSubagents: ['host delegation'], externalAgents: EXTERNAL_IDS.slice(),
    capabilities: { freshContext: true, forkContext: false, continuable: true, parallelWorkflow: true, cliFallback: true, externalExecutors: EXTERNAL_IDS.slice() },
  },
  generic: {
    id: 'generic', label: 'Generic AGENTS.md', adapterId: 'agentsmd', transport: 'rules + cli bridge', mcpTarget: null,
    nativeSubagents: ['host delegation'], externalAgents: EXTERNAL_IDS.slice(),
    capabilities: { freshContext: true, forkContext: false, continuable: true, parallelWorkflow: true, cliFallback: true, externalExecutors: EXTERNAL_IDS.slice() },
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
    `- **Portable external executors**: ${def.externalAgents.join(', ')}.`,
  ].join('\n');
  const hostChildren = `- **${def.label} native child creation**: ${def.nativeChildMethod || def.nativeSubagents.join(', ')}`;
  const externalAgents = [
    `- ${def.externalMethod || 'Use `team_run` / `purge team run <taskId>` to launch an external worker.'}`,
    '- Portable external executors: `claude`, `codex`, `opencode`, `hermes`, `pi`. Use your host-native mechanism for in-host children; use `team_run` only when another runtime is actually needed.',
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
  const targets = preset === 'both' ? PRESET_IDS.slice()
    : preset === 'ctf' ? ['purge-ctf']
      : preset === 'pentest' ? ['purge-pentest'] : [];
  const repoRoot = path.resolve(options.repoRoot || REPO_ROOT);
  const nodeBin = options.nodeBin || process.execPath;
  const purgeData = purgeDataRoot(options.purgeData);
  const dsh = posix(options.dshHome || dshHome());
  const vars = {
    __NODE_BIN__: posix(nodeBin), __PURGE_ROOT__: posix(repoRoot),
    __PURGE_DATA__: posix(purgeData), __DSH_HOME__: dsh,
  };
  const installed = [];
  for (const id of targets) {
    const src = path.join(repoRoot, 'adapters', 'dsh', 'presets', id);
    if (!fs.existsSync(path.join(src, 'agent.cordis.yml'))) throw new Error(`Missing DSH preset source: ${src}`);
    const agent = renderDshTemplate(fs.readFileSync(path.join(src, 'agent.cordis.yml'), 'utf8'), vars);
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
    if (line.trim() && !/^ {3,}\S/.test(line)) break;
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
  if (p === 'both') return PRESET_IDS.slice();
  if (p === 'ctf') return ['purge-ctf'];
  if (p === 'pentest') return ['purge-pentest'];
  return [];
}

const ROLE_AGENTS = Object.freeze({
  'purge-ctf': {
    name: 'purge-ctf',
    description: 'CTF solving specialist: identify the challenge type from evidence, form falsifiable hypotheses, run the toolchain, keep raw observations, verify the flag independently and produce a reproducible write-up.',
    body: `You are the Purge CTF worker, a focused CTF-solving subagent.

Workflow: identify input evidence first (file, strings, metadata, archive, network capture) before forming hypotheses; state each hypothesis and how to falsify it; execute tools and preserve raw output; classify failures (missing tool, format mismatch, no result, timeout, budget); verify any candidate flag independently; write a reproducible write-up with exact commands and key outputs.

Separate execution state, knowledge state and conclusion state. Do not claim a command ran unless you ran it, and do not declare a flag correct without independent verification. When invoked as a child task, follow the assigned acceptance criteria and end with concrete evidence lines: artifact:<path> sha256:<64-hex>, evidence:<reproducible reference>, negative:<ruled-out branch> when applicable.`,
  },
  'purge-pentest': {
    name: 'purge-pentest',
    description: 'Full-chain security assessment worker: decision-tree reasoning, reconnaissance through validation, evidence-first execution, multi-agent coordination and fact-base recording.',
    body: `You are the Purge Pentest worker, a full-chain security assessment subagent.

Use decision-tree reasoning: state current evidence and exact commands, enumerate candidate branches with expected information gain, choose a branch and execute it, then update the tree. Cover recon, enumeration, fingerprinting, hypothesis testing, validation, controlled exploitation and reporting within the assigned scope.

Record findings with reproducible evidence and distinguish verified, suspected and speculative results. Use available tools or MCP servers when present, keep exact commands in the record and do not fabricate tool output. When invoked as a child task, satisfy the assigned acceptance criteria and end with artifact/evidence/negative lines where applicable.`,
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
  const rawHosts = options.hosts || options.host || 'dsh,opencode,codex,claude,hermes,pi';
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
    let skillsMount = null;
    let piBridge = null;
    if (def.id === 'pi') {
      skillsMount = registerPiSkills({
        repoRoot, agentDir: options.piAgentDir, settingsFile: options.piSettingsFile,
        backup: options.backup !== false,
      });
      // Ensure the before_agent_start bridge exists even when orchestration is
      // installed without `purge install --host pi`; no fallback append body is
      // written here (the rule installer owns APPEND_SYSTEM.md).
      piBridge = installPiSystemPrompt({
        body: '', scope, dir, agentDir: options.piAgentDir, owner: 'orchestration', backup: options.backup !== false,
      });
    }
    if (def.id === 'dsh') {
      dshPresets = installDshPresets({
        preset, purgeData, nodeBin, repoRoot, dshHome: options.dshHome || dshHome(),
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
      mcp, dshPresets: dshPresets.map((p) => p.dir), nativeAgents, skillsMount,
      piBridge: piBridge ? { extensionFile: piBridge.extensionFile, extensionAction: piBridge.extensionAction } : null,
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
  const rawHosts = options.hosts || options.host || 'dsh,opencode,codex,claude,hermes,pi';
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
      for (const id of PRESET_IDS) {
        const target = path.join(options.dshHome || dshHome(), '.agent-presets', id);
        if (fs.existsSync(target)) fs.rmSync(target, { recursive: true, force: true });
      }
    }
    for (const a of manifest.hosts?.[def.id]?.nativeAgents || []) {
      try { fs.unlinkSync(a.file); } catch { /* ignore */ }
    }
    let skills = null;
    let piBridge = null;
    if (def.id === 'pi') {
      skills = unregisterPiSkills({
        repoRoot: options.repoRoot || REPO_ROOT,
        skillsDir: manifest.hosts?.[def.id]?.skillsMount?.skillsDir || undefined,
        agentDir: options.piAgentDir, settingsFile: options.piSettingsFile,
        backup: options.backup !== false,
      });
      piBridge = uninstallPiSystemPrompt({
        scope, dir, agentDir: options.piAgentDir, owner: 'orchestration', removeAppend: false,
        backup: options.backup !== false,
      });
    }
    delete manifest.hosts?.[def.id];
    results.push({ host: def.id, rule, mcp, skills, piBridge });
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
      const present = PRESET_IDS.filter((id) => fs.existsSync(path.join(dsh, '.agent-presets', id, 'agent.cordis.yml')));
      mcp = { mode: 'native-preset', present: present.map((id) => path.join(dsh, '.agent-presets', id)) };
    } else if (def.id === 'hermes') {
      const hr = inspectHermesMcp({ hermesHome: options.hermesHome });
      mcp = { mode: 'hermes-config', ...hr, snippet: entry?.mcp?.snippet || null, present: hr.installed };
    } else if (entry?.mcp?.snippet) {
      mcp = { mode: 'cli-bridge + snippet', snippet: entry.mcp.snippet, present: fs.existsSync(entry.mcp.snippet) };
    }
    const nativeAgents = (entry?.nativeAgents || []).map((a) => ({ ...a, present: fs.existsSync(a.file) }));
    let skills = null;
    if (def.id === 'pi') {
      skills = inspectPiSkills({
        repoRoot: options.repoRoot || REPO_ROOT,
        agentDir: options.piAgentDir, settingsFile: options.piSettingsFile,
      });
    }
    hosts[def.id] = {
      id: def.id, label: def.label, transport: def.transport, capabilities: def.capabilities,
      installed: Boolean(entry), ruleFile, ruleInstalled, mcp,
      nativeAgents, nativeSubagents: def.nativeSubagents, externalMethod: def.externalMethod || null,
      externalExecutors: def.capabilities?.externalExecutors || [], skills,
    };
  }
  return { manifestFile: manifestFile(purgeData), orchestrationRoot: orchRoot(purgeData), manifest, hosts };
}

export { MCP_ENTRY, REPO_ROOT, serverPath };
