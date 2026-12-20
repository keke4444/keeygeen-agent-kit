/**
 * Pi coding agent host helpers.
 *
 * Pi config conventions (pi 1.x, docs.pi.dev):
 *   - agent dir:        $PI_CODING_AGENT_DIR or ~/.pi/agent
 *   - user rule file:     <agent-dir>/AGENTS.md (also loaded as context)
 *   - system prompt:      <agent-dir>/extensions/purge-system-prompt.js runs on
 *                         before_agent_start and injects managed AGENTS.md as a
 *                         <purge_core> section; <agent-dir>/APPEND_SYSTEM.md is
 *                         the native fallback when extensions are disabled
 *   - MCP servers:        <agent-dir>/mcp.json (mcpServers object, same shape
 *                         as Claude/Cursor); project .pi/mcp.json
 *   - skills:             <agent-dir>/skills/, ~/.agents/skills/, .pi/skills/
 *                         or paths listed in settings.json "skills"
 *
 * This module installs two Pi system-prompt mechanisms and registers the
 * repository skills directory in settings.json:
 *   1. an extension at <agent-dir>/extensions/purge-system-prompt.js that runs
 *      on `before_agent_start`, reads the managed AGENTS.md rule file(s) at
 *      request time and injects them once as a `purge_core` system-prompt
 *      section; it removes the duplicate AGENTS.md context entry and strips
 *      the purge block from any appendSystemPrompt before injecting;
 *   2. APPEND_SYSTEM.md as a native fallback when extensions are disabled.
 * Rule-file injection itself is handled by adapters/hosts.mjs + inject.mjs.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MARK_BEGIN = '<!-- purge-core:begin -->';
const MARK_END = '<!-- purge-core:end -->';

function home() {
  return (process.env.HOME || process.env.USERPROFILE || os.homedir()).replace(/\\/g, '/');
}
function posix(p) { return String(p).replace(/\\/g, '/'); }
function escapeRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/** Resolve Pi's agent directory ($PI_CODING_AGENT_DIR or ~/.pi/agent). */
export function piAgentDir(input) {
  if (input) return path.resolve(String(input).replace(/\\/g, '/'));
  if (process.env.PI_CODING_AGENT_DIR) {
    return path.resolve(String(process.env.PI_CODING_AGENT_DIR).replace(/\\/g, '/'));
  }
  return path.resolve(`${home()}/.pi/agent`);
}

/** APPEND_SYSTEM.md location: user agent dir, or project .pi/ for project scope. */
export function piAppendSystemFile({ scope = 'user', dir, agentDir } = {}) {
  if (scope === 'project') {
    return path.join(path.resolve(dir || process.cwd()), '.pi', 'APPEND_SYSTEM.md');
  }
  return path.join(piAgentDir(agentDir), 'APPEND_SYSTEM.md');
}

export function piSettingsFile({ agentDir } = {}) {
  return path.join(piAgentDir(agentDir), 'settings.json');
}

export function piExtensionFile({ scope = 'user', dir, agentDir } = {}) {
  return scope === 'project'
    ? path.join(path.resolve(dir || process.cwd()), '.pi', 'extensions', 'purge-system-prompt.js')
    : path.join(piAgentDir(agentDir), 'extensions', 'purge-system-prompt.js');
}

const PI_EXTENSION_MARKER = 'purge-core Pi system prompt bridge (managed)';
const PI_ORCH_BEGIN = '<!-- purge-orchestration:begin -->';
const PI_ORCH_END = '<!-- purge-orchestration:end -->';

function extensionOwnersFile(extensionFile) {
  return `${extensionFile}.owners.json`;
}

function readExtensionOwners(extensionFile) {
  try {
    const data = JSON.parse(fs.readFileSync(extensionOwnersFile(extensionFile), 'utf8'));
    const owners = Array.isArray(data.owners) ? data.owners.filter((x) => typeof x === 'string') : [];
    return { exists: true, owners: [...new Set(owners)] };
  } catch {
    return { exists: false, owners: [] };
  }
}

function writeExtensionOwners(extensionFile, owners) {
  const file = extensionOwnersFile(extensionFile);
  const list = [...new Set(owners)].sort();
  if (!list.length) {
    try { fs.unlinkSync(file); } catch { /* ignore */ }
    return;
  }
  atomicWrite(file, JSON.stringify({ version: 1, owners: list }, null, 2) + '\n');
}

function piRuleFiles({ scope = 'user', dir, agentDir } = {}) {
  const files = [path.join(piAgentDir(agentDir), 'AGENTS.md')];
  if (scope === 'project') files.unshift(path.join(path.resolve(dir || process.cwd()), 'AGENTS.md'));
  return [...new Set(files)];
}

function detectInstalledOwners({ scope, dir, agentDir, appendFile }) {
  const owners = [];
  const rulesPresent = readTextSafe(appendFile).includes(MARK_BEGIN)
    || piRuleFiles({ scope, dir, agentDir }).some((file) => readTextSafe(file).includes(MARK_BEGIN));
  if (rulesPresent) owners.push('rules');
  if (piRuleFiles({ scope, dir, agentDir }).some((file) => readTextSafe(file).includes(PI_ORCH_BEGIN))) {
    owners.push('orchestration');
  }
  return owners;
}

function readTextSafe(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return ''; }
}

/**
 * Pi extension source. It is standalone ESM/JS (only node builtins) because
 * Pi loads user extensions from <agent-dir>/extensions/ with its own TS/JS
 * loader. On every agent run it:
 *   - reads managed AGENTS.md files fresh from disk (global agent dir + cwd
 *     ancestors + loaded context files), even with --no-context-files;
 *   - removes those files from systemPromptOptions.contextFiles so they are
 *     not rendered twice;
 *   - strips the purge block from appendSystemPrompt (default/fallback copy);
 *   - injects the combined rule block once as a `purge_core` section.
 * This makes the injection independent of project `.pi/APPEND_SYSTEM.md`
 * overrides and CLI `--append-system-prompt` replacement, and edits to
 * AGENTS.md take effect on the next run without /reload.
 */
export const PI_EXTENSION_SOURCE = `// ${PI_EXTENSION_MARKER}
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const EXTENSION_DIR = path.dirname(fileURLToPath(import.meta.url));
const LOCAL_AGENT_DIR = path.resolve(EXTENSION_DIR, "..");
const GLOBAL_AGENT_DIR = process.env.PI_CODING_AGENT_DIR
  ? path.resolve(process.env.PI_CODING_AGENT_DIR)
  : path.join(os.homedir(), ".pi", "agent");
const LOCAL_RULE_DIR = path.basename(LOCAL_AGENT_DIR) === ".pi" ? null : LOCAL_AGENT_DIR;
const USER_HOME_KEY = (() => {
  const h = path.resolve(os.homedir());
  return process.platform === "win32" ? h.toLowerCase() : h;
})();
const PURGE_BEGIN = "<!-- purge-core:begin -->";
const PURGE_END = "<!-- purge-core:end -->";
const ORCH_BEGIN = "<!-- purge-orchestration:begin -->";
const ORCH_END = "<!-- purge-orchestration:end -->";
const SECTION_NAME = "purge_core";
const BLOCK_KINDS = [["purge", PURGE_BEGIN, PURGE_END], ["orchestration", ORCH_BEGIN, ORCH_END]];

function readText(file) { try { return fs.readFileSync(file, "utf8"); } catch { return ""; } }
function keyOf(file) {
  const abs = path.resolve(String(file));
  return process.platform === "win32" ? abs.toLowerCase() : abs;
}
function hasManagedMarkers(text) { return text.includes(PURGE_BEGIN) || text.includes(ORCH_BEGIN); }
function stripManagedBlocks(text) {
  let s = String(text || "");
  for (const [, begin, end] of BLOCK_KINDS) {
    let idx = s.indexOf(begin);
    while (idx !== -1) {
      const endIdx = s.indexOf(end, idx + begin.length);
      if (endIdx === -1) break;
      s = s.slice(0, idx) + "\\n" + s.slice(endIdx + end.length);
      idx = s.indexOf(begin);
    }
  }
  return s.replace(/\\n{3,}/g, "\\n\\n").trim();
}
function extractManaged(text) {
  let rest = String(text || "");
  const blocks = [];
  for (const [kind, begin, end] of BLOCK_KINDS) {
    let idx = rest.indexOf(begin);
    while (idx !== -1) {
      const endIdx = rest.indexOf(end, idx + begin.length);
      if (endIdx === -1) break;
      blocks.push({ kind, text: rest.slice(idx, endIdx + end.length).trim() });
      rest = rest.slice(0, idx) + "\\n" + rest.slice(endIdx + end.length);
      idx = rest.indexOf(begin);
    }
  }
  return { blocks, extra: rest.replace(/\\n{3,}/g, "\\n\\n").trim() };
}
function collectManagedFiles(cwd, options) {
  const files = [];
  const seen = new Set();
  const add = (file) => {
    if (!file) return;
    const abs = path.resolve(String(file));
    const key = keyOf(abs);
    if (seen.has(key)) return;
    const text = readText(abs);
    if (!hasManagedMarkers(text)) return;
    seen.add(key);
    files.push({ path: abs, text: text.trim() });
  };
  const startDir = path.resolve(cwd || process.cwd());
  let dir = startDir;
  for (let i = 0; i < 32; i++) {
    const dirKey = process.platform === "win32" ? dir.toLowerCase() : dir;
    // Nearest project rule wins over the global rule when blocks are identical.
    // Skip the user's home directory in the walk: the user-level rule file is
    // the agent-dir AGENTS.md added right after the walk.
    const skipHome = dirKey === USER_HOME_KEY && dirKey !== (process.platform === "win32" ? startDir.toLowerCase() : startDir);
    if (!skipHome) add(path.join(dir, "AGENTS.md"));
    if (fs.existsSync(path.join(dir, ".git")) || fs.existsSync(path.join(dir, ".hg")) || fs.existsSync(path.join(dir, ".svn"))) break;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  add(path.join(GLOBAL_AGENT_DIR, "AGENTS.md"));
  if (LOCAL_RULE_DIR) add(path.join(LOCAL_RULE_DIR, "AGENTS.md"));
  for (const file of options && Array.isArray(options.contextFiles) ? options.contextFiles : []) {
    if (file && typeof file.path === "string") add(file.path);
  }
  return { files, seen };
}

export default function (pi) {
  pi.on("before_agent_start", async (event, ctx) => {
    const options = event && event.systemPromptOptions;
    if (!options) return;
    const cwd = (ctx && ctx.cwd) || options.cwd || process.cwd();
    const { files, seen } = collectManagedFiles(cwd, options);
    options.sections = options.sections && typeof options.sections === "object" ? options.sections : {};
    const blocks = [];
    const seenBlocks = new Set();
    for (const file of files) {
      for (const block of extractManaged(file.text).blocks) {
        const key = block.kind + "\\u0000" + block.text;
        if (seenBlocks.has(key)) continue;
        seenBlocks.add(key);
        blocks.push(block);
      }
    }
    if (!blocks.length) {
      delete options.sections[SECTION_NAME];
      return;
    }
    if (Array.isArray(options.contextFiles) && options.contextFiles.length) {
      const next = [];
      for (const file of options.contextFiles) {
        if (!(file && typeof file.path === "string" && seen.has(keyOf(file.path)))) {
          next.push(file);
          continue;
        }
        const original = typeof file.content === "string" ? file.content : readText(file.path);
        const preserved = stripManagedBlocks(original);
        if (preserved) next.push({ ...file, content: preserved });
      }
      options.contextFiles = next;
    }
    if (typeof options.appendSystemPrompt === "string" && options.appendSystemPrompt) {
      options.appendSystemPrompt = stripManagedBlocks(options.appendSystemPrompt);
    }
    options.sections[SECTION_NAME] = blocks.map((b) => b.text).join("\\n\\n---\\n\\n");
  });
}
`;

function atomicWrite(file, content, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, content, { encoding: 'utf8', mode: mode || 0o644 });
  fs.renameSync(tmp, file);
  if (mode) { try { fs.chmodSync(file, mode); } catch { /* ignore */ } }
}

function backupFile(file, backup) {
  if (!fs.existsSync(file) || backup === false) return '';
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const bak = `${file}.bak.${ts}`;
  try { fs.copyFileSync(file, bak); return bak; } catch { return ''; }
}

function upsertMarked(file, inner, options = {}) {
  const block = `${MARK_BEGIN}\n${String(inner).replace(/\r\n/g, '\n').trimEnd()}\n${MARK_END}\n`;
  const existed = fs.existsSync(file);
  const existing = existed ? fs.readFileSync(file, 'utf8') : '';
  const re = new RegExp(`${escapeRe(MARK_BEGIN)}[\\s\\S]*?${escapeRe(MARK_END)}\\n?`, 'm');
  let next;
  if (re.test(existing)) next = existing.replace(re, block);
  else next = existing.trim() ? `${existing.replace(/\s+$/, '')}\n\n${block}` : block;
  if (existed && next === existing) {
    return { action: 'unchanged', file, backup: '', bytes: Buffer.byteLength(block, 'utf8') };
  }
  const bak = backupFile(file, options.backup);
  atomicWrite(file, next);
  return { action: existed ? 'updated' : 'created', file, backup: bak, bytes: Buffer.byteLength(block, 'utf8') };
}

function stripMarked(file, options = {}) {
  if (!fs.existsSync(file)) return { action: 'missing', file, backup: '' };
  const existing = fs.readFileSync(file, 'utf8');
  const re = new RegExp(`\\n?${escapeRe(MARK_BEGIN)}[\\s\\S]*?${escapeRe(MARK_END)}\\n?`, 'm');
  if (!re.test(existing)) return { action: 'no-block', file, backup: '' };
  const bak = backupFile(file, options.backup);
  const cleaned = existing.replace(re, '').trim();
  if (!cleaned) {
    try { fs.unlinkSync(file); } catch { /* ignore */ }
    return { action: 'deleted', file, backup: bak };
  }
  atomicWrite(file, cleaned + '\n');
  return { action: 'cleaned', file, backup: bak };
}

export function installPiSystemPrompt(options = {}) {
  const body = String(options.body || '').trim();
  const scope = options.scope === 'project' ? 'project' : 'user';
  const owner = options.owner === 'orchestration' ? 'orchestration' : 'rules';
  const file = piAppendSystemFile({ scope, dir: options.dir, agentDir: options.agentDir });
  const extensionFile = piExtensionFile({ scope, dir: options.dir, agentDir: options.agentDir });
  const existedExt = fs.existsSync(extensionFile);
  let extAction = 'installed';
  if (existedExt) {
    try { extAction = fs.readFileSync(extensionFile, 'utf8') === PI_EXTENSION_SOURCE ? 'unchanged' : 'updated'; }
    catch { extAction = 'updated'; }
  }
  if (extAction !== 'unchanged') atomicWrite(extensionFile, PI_EXTENSION_SOURCE);
  const ownerState = readExtensionOwners(extensionFile);
  const existingOwners = ownerState.exists
    ? ownerState.owners
    : detectInstalledOwners({ scope, dir: options.dir, agentDir: options.agentDir, appendFile: file });
  const owners = [...new Set([...existingOwners, owner])];
  writeExtensionOwners(extensionFile, owners);
  if (!body) return {
    action: 'no-body', file, appendFile: file, extensionFile, extensionAction: extAction,
    owners, scope, agentDir: piAgentDir(options.agentDir),
  };
  const r = upsertMarked(file, body, { backup: options.backup !== false });
  return {
    ...r, file, appendFile: file, extensionFile, extensionAction: extAction,
    owners, scope, agentDir: piAgentDir(options.agentDir),
  };
}

export function uninstallPiSystemPrompt(options = {}) {
  const scope = options.scope === 'project' ? 'project' : 'user';
  const owner = options.owner === 'orchestration' ? 'orchestration' : 'rules';
  const removeAppend = options.removeAppend !== false && owner === 'rules';
  const file = piAppendSystemFile({ scope, dir: options.dir, agentDir: options.agentDir });
  const extensionFile = piExtensionFile({ scope, dir: options.dir, agentDir: options.agentDir });
  const r = removeAppend
    ? stripMarked(file, { backup: options.backup !== false })
    : { action: 'kept', file, backup: '' };
  const ownerState = readExtensionOwners(extensionFile);
  const knownOwners = ownerState.exists
    ? ownerState.owners
    : detectInstalledOwners({ scope, dir: options.dir, agentDir: options.agentDir, appendFile: file });
  const remainingOwners = knownOwners.filter((x) => x !== owner);
  let extensionRemoved = false;
  try {
    if (!remainingOwners.length && fs.existsSync(extensionFile)
      && fs.readFileSync(extensionFile, 'utf8').includes(PI_EXTENSION_MARKER)) {
      fs.unlinkSync(extensionFile);
      extensionRemoved = true;
      const parent = path.dirname(extensionFile);
      try { if (fs.readdirSync(parent).length === 0) fs.rmdirSync(parent); } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
  if (remainingOwners.length && fs.existsSync(extensionFile)) writeExtensionOwners(extensionFile, remainingOwners);
  else writeExtensionOwners(extensionFile, []);
  const action = removeAppend
    ? (r.action === 'missing' || r.action === 'no-block'
      ? (extensionRemoved ? 'removed' : r.action)
      : r.action)
    : 'kept';
  return {
    ...r, action, appendAction: r.action, file, appendFile: file, extensionFile,
    extensionRemoved, remainingOwners, scope, agentDir: piAgentDir(options.agentDir),
  };
}

export function inspectPiSystemPrompt(options = {}) {
  const scope = options.scope === 'project' ? 'project' : 'user';
  const file = piAppendSystemFile({ scope, dir: options.dir, agentDir: options.agentDir });
  const extensionFile = piExtensionFile({ scope, dir: options.dir, agentDir: options.agentDir });
  let appendInstalled = false;
  let extensionInstalled = false;
  try { appendInstalled = fs.readFileSync(file, 'utf8').includes(MARK_BEGIN); } catch { /* missing */ }
  try { extensionInstalled = fs.readFileSync(extensionFile, 'utf8').includes(PI_EXTENSION_MARKER); } catch { /* missing */ }
  const ownerState = readExtensionOwners(extensionFile);
  return {
    installed: appendInstalled || extensionInstalled,
    appendInstalled, extensionInstalled, owners: ownerState.owners,
    file, appendFile: file, extensionFile,
    scope, agentDir: piAgentDir(options.agentDir),
  };
}

function readJsonObject(file) {
  if (!fs.existsSync(file)) return { exists: false, data: {} };
  const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  if (!raw.trim()) return { exists: true, data: {} };
  let data;
  try { data = JSON.parse(raw); } catch (e) {
    throw new Error(`Pi settings is not valid JSON: ${file} (${e.message})`);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error(`Pi settings is not a JSON object: ${file}`);
  }
  return { exists: true, data };
}

function normPath(p, baseDir) {
  let s = String(p || '').trim();
  if (s === '~') s = home();
  else if (s.startsWith('~/') || s.startsWith('~\\')) s = `${home()}/${s.slice(2)}`;
  if (!s) return '';
  // Relative settings paths resolve from the agent dir (same as Pi).
  if (!path.isAbsolute(s)) s = path.join(baseDir || piAgentDir(), s);
  return posix(path.resolve(s));
}

function skillsDirFor(options = {}) {
  if (options.skillsDir) return path.resolve(String(options.skillsDir).replace(/\\/g, '/'));
  const here = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(options.repoRoot || path.join(here, '..'));
  return path.join(repoRoot, 'skills');
}

/** Register the repository skills directory in Pi settings.json "skills". */
export function registerPiSkills(options = {}) {
  const file = options.settingsFile || piSettingsFile({ agentDir: options.agentDir });
  const baseDir = path.dirname(file);
  const target = normPath(skillsDirFor(options), baseDir);
  const { exists, data } = readJsonObject(file);
  const list = Array.isArray(data.skills) ? data.skills.slice() : [];
  if (list.some((x) => typeof x === 'string' && normPath(x, baseDir) === target)) {
    return { action: 'unchanged', file, skillsDir: target };
  }
  list.push(target);
  data.skills = list;
  const bak = backupFile(file, options.backup !== false);
  atomicWrite(file, JSON.stringify(data, null, 2) + '\n');
  return { action: exists ? 'updated' : 'installed', file, backup: bak, skillsDir: target };
}

/** Remove only the repository skills entry; keep user settings and other skills. */
export function unregisterPiSkills(options = {}) {
  const file = options.settingsFile || piSettingsFile({ agentDir: options.agentDir });
  const baseDir = path.dirname(file);
  const target = normPath(skillsDirFor(options), baseDir);
  const { exists, data } = readJsonObject(file);
  if (!exists || !Array.isArray(data.skills)) return { action: 'no-entry', file, skillsDir: target };
  const before = data.skills.length;
  const kept = data.skills.filter((x) => !(typeof x === 'string' && normPath(x, baseDir) === target));
  if (kept.length === before) return { action: 'no-entry', file, skillsDir: target };
  if (kept.length) data.skills = kept;
  else delete data.skills;
  const bak = backupFile(file, options.backup !== false);
  atomicWrite(file, JSON.stringify(data, null, 2) + '\n');
  return { action: 'removed', file, backup: bak, skillsDir: target };
}

export function inspectPiSkills(options = {}) {
  const file = options.settingsFile || piSettingsFile({ agentDir: options.agentDir });
  const baseDir = path.dirname(file);
  const target = normPath(skillsDirFor(options), baseDir);
  try {
    const { data } = readJsonObject(file);
    const installed = Array.isArray(data.skills) && data.skills.some((x) => typeof x === 'string' && normPath(x, baseDir) === target);
    return { installed, file, skillsDir: target };
  } catch {
    return { installed: false, file, skillsDir: target };
  }
}
