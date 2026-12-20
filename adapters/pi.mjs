/**
 * Pi coding agent host helpers.
 *
 * Pi config conventions (pi 1.x, docs.pi.dev):
 *   - agent dir:        $PI_CODING_AGENT_DIR or ~/.pi/agent
 *   - user context file:  <agent-dir>/AGENTS.md (also loaded as context)
 *   - system prompt:      <agent-dir>/APPEND_SYSTEM.md appends to Pi's real
 *                         system prompt; project .pi/APPEND_SYSTEM.md takes
 *                         precedence when the project is trusted
 *   - MCP servers:        <agent-dir>/mcp.json (mcpServers object, same shape
 *                         as Claude/Cursor); project .pi/mcp.json
 *   - skills:             <agent-dir>/skills/, ~/.agents/skills/, .pi/skills/
 *                         or paths listed in settings.json "skills"
 *
 * This module writes the research-prompt append bridge and registers the
 * repository skills directory in settings.json. Rule-file injection itself is
 * handled by adapters/hosts.mjs + adapters/inject.mjs.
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
  const file = piAppendSystemFile({ scope, dir: options.dir, agentDir: options.agentDir });
  if (!body) return { action: 'no-body', file };
  const r = upsertMarked(file, body, { backup: options.backup !== false });
  return { ...r, file, scope, agentDir: piAgentDir(options.agentDir) };
}

export function uninstallPiSystemPrompt(options = {}) {
  const scope = options.scope === 'project' ? 'project' : 'user';
  const file = piAppendSystemFile({ scope, dir: options.dir, agentDir: options.agentDir });
  return stripMarked(file, { backup: options.backup !== false });
}

export function inspectPiSystemPrompt(options = {}) {
  const scope = options.scope === 'project' ? 'project' : 'user';
  const file = piAppendSystemFile({ scope, dir: options.dir, agentDir: options.agentDir });
  let installed = false;
  try { installed = fs.readFileSync(file, 'utf8').includes(MARK_BEGIN); } catch { /* missing */ }
  return { installed, file, scope, agentDir: piAgentDir(options.agentDir) };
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
