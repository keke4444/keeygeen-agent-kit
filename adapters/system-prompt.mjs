/**
 * Host-specific system-prompt bridges.
 *
 * The research rule body is still written to each host's native rule file, but
 * for hosts that expose a system-prompt hook we also inject the same content
 * into the real system prompt:
 *   - DSH:        home-level cordis.patch.yml + a local plugin using
 *                 ctx.systemPrompt.section()
 *   - OpenCode:   ~/.config/opencode/plugin/purge-system-prompt.js using
 *                 experimental.chat.system.transform
 *   - Claude Code: persistent --append-system-prompt-file wrapper (CLAUDE.md
 *                 itself is delivered as a user message, not a system prompt)
 *   - Hermes:     SOUL.md is already the identity slot in the system prompt
 *   - Codex:      handled by adapters/codex.mjs (model_instructions_file +
 *                 developer_instructions)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DSH_SYS_BEGIN = '# purge-core:system:begin';
export const DSH_SYS_END = '# purge-core:system:end';
export const PATH_BEGIN = '# purge-core:path:begin';
export const PATH_END = '# purge-core:path:end';

function home() { return (process.env.HOME || process.env.USERPROFILE || os.homedir()).replace(/\\/g, '/'); }
function dshHome(input) { return path.resolve(String(input || process.env.DSH_HOME || `${home()}/.dsh`)); }
function xdgConfigHome() { return (process.env.XDG_CONFIG_HOME || `${home()}/.config`).replace(/\\/g, '/'); }
function posix(p) { return String(p).replace(/\\/g, '/'); }
function escapeRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function atomicWrite(file, content, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, content, { encoding: 'utf8', mode: mode || 0o644 });
  fs.renameSync(tmp, file);
  if (mode) { try { fs.chmodSync(file, mode); } catch { /* ignore */ } }
}

function backupFile(file, ts) {
  if (!fs.existsSync(file)) return '';
  const bak = `${file}.bak.${ts}`;
  try { fs.copyFileSync(file, bak); return bak; } catch { return ''; }
}

/** Insert or replace a marker-fenced block in a plain text/YAML/shell file. */
function upsertMarked(file, begin, end, inner, options = {}) {
  const block = `${begin}\n${String(inner).replace(/\r\n/g, '\n').trimEnd()}\n${end}\n`;
  const existed = fs.existsSync(file);
  const existing = existed ? fs.readFileSync(file, 'utf8') : '';
  const re = new RegExp(`${escapeRe(begin)}[\\s\\S]*?${escapeRe(end)}\\n?`, 'm');
  let next;
  if (re.test(existing)) next = existing.replace(re, block);
  else next = existing.trim() ? `${existing.replace(/\s+$/, '')}\n\n${block}` : block;
  if (existed && next === existing) return { action: 'unchanged', file, backup: '', bytes: Buffer.byteLength(block, 'utf8') };
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const b = existed && options.backup !== false ? backupFile(file, ts) : '';
  atomicWrite(file, next, options.mode);
  return { action: existed ? 'updated' : 'created', file, backup: b, bytes: Buffer.byteLength(block, 'utf8') };
}

/** Remove a marker-fenced block. Delete the file only if nothing else remains. */
function stripMarked(file, begin, end, options = {}) {
  if (!fs.existsSync(file)) return { action: 'missing', file, backup: '' };
  const existing = fs.readFileSync(file, 'utf8');
  const re = new RegExp(`\\n?${escapeRe(begin)}[\\s\\S]*?${escapeRe(end)}\\n?`, 'm');
  if (!re.test(existing)) return { action: 'no-block', file, backup: '' };
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const b = options.backup !== false ? backupFile(file, ts) : '';
  const cleaned = existing.replace(re, '').trim();
  if (!cleaned) {
    try { fs.unlinkSync(file); } catch { /* ignore */ }
    return { action: 'deleted', file, backup: b };
  }
  atomicWrite(file, cleaned + '\n');
  return { action: 'cleaned', file, backup: b };
}

function fileHas(file, text) {
  try { return fs.readFileSync(file, 'utf8').includes(text); } catch { return false; }
}

// ─────────────────────────────────────────────── DSH

const DSH_PLUGIN_SOURCE = `// purge-core DSH system prompt bridge (managed)
import fs from 'node:fs';

export const name = 'purge-system-prompt';
export const inject = ['systemPrompt'];

export function apply(ctx, config) {
  const file = config && config.file;
  ctx.systemPrompt.section({
    name: 'purge:system',
    order: 950,
    interpolate: false,
    text: () => {
      try { return file ? fs.readFileSync(file, 'utf8') : ''; } catch { return ''; }
    },
  });
}
`;

export function installDshSystemPrompt(options = {}) {
  const dh = dshHome(options.dshHome);
  const ruleFile = path.resolve(String(options.ruleFile || path.join(dh, 'AGENTS.md')));
  const pluginDir = path.join(dh, 'purge-system-prompt');
  const pluginFile = path.join(pluginDir, 'index.js');
  atomicWrite(pluginFile, DSH_PLUGIN_SOURCE);
  atomicWrite(path.join(pluginDir, 'package.json'), JSON.stringify({
    name: 'purge-system-prompt', version: '1.0.0', private: true, type: 'module', main: 'index.js',
  }, null, 2) + '\n');
  const patchFile = path.join(dh, 'cordis.patch.yml');
  const inner = [
    '- insert:',
    '    - id: purge-system-prompt',
    `      name: ${JSON.stringify(posix(pluginFile))}`,
    '      config:',
    `        file: ${JSON.stringify(posix(ruleFile))}`,
  ].join('\n');
  const r = upsertMarked(patchFile, DSH_SYS_BEGIN, DSH_SYS_END, inner, { backup: options.backup !== false });
  return { ...r, patchFile, pluginDir, pluginFile, ruleFile, action: r.action };
}

export function uninstallDshSystemPrompt(options = {}) {
  const dh = dshHome(options.dshHome);
  const patchFile = path.join(dh, 'cordis.patch.yml');
  const pluginDir = path.join(dh, 'purge-system-prompt');
  const r = stripMarked(patchFile, DSH_SYS_BEGIN, DSH_SYS_END, { backup: options.backup !== false });
  try { fs.rmSync(pluginDir, { recursive: true, force: true }); } catch { /* ignore */ }
  return { ...r, patchFile, pluginDir, removedPlugin: !fs.existsSync(pluginDir) };
}

export function inspectDshSystemPrompt(options = {}) {
  const dh = dshHome(options.dshHome);
  const patchFile = path.join(dh, 'cordis.patch.yml');
  const pluginFile = path.join(dh, 'purge-system-prompt', 'index.js');
  const installed = fileHas(patchFile, DSH_SYS_BEGIN) && fileHas(pluginFile, 'systemPrompt.section');
  return { installed, patchFile, pluginFile };
}

// ─────────────────────────────────────────────── OpenCode

function openCodePluginFile({ scope = 'user', dir } = {}) {
  const base = scope === 'project'
    ? path.join(path.resolve(dir || process.cwd()), '.opencode')
    : path.join(xdgConfigHome(), 'opencode');
  return path.join(base, 'plugin', 'purge-system-prompt.js');
}

function openCodePluginSource(ruleFile) {
  return [
    '// purge-core OpenCode system prompt bridge (managed)',
    'import fs from "node:fs";',
    `const RULE_FILE = ${JSON.stringify(posix(path.resolve(ruleFile)))};`,
    'const OPEN = "<purge-core-system>";',
    'const CLOSE = "</purge-core-system>";',
    'const plugin = async () => ({',
    '  "experimental.chat.system.transform": async (_input, output) => {',
    '    if (!output || !Array.isArray(output.system)) return;',
    '    let text = "";',
    '    try { text = fs.readFileSync(RULE_FILE, "utf8").trim(); } catch { return; }',
    '    if (!text) return;',
    '    const block = OPEN + "\\n" + text + "\\n" + CLOSE;',
    '    const idx = output.system.findIndex((s) => typeof s === "string" && s.includes(OPEN));',
    '    if (idx >= 0) output.system[idx] = block; else output.system.push(block);',
    '  },',
    '});',
    'export const PurgeSystemPrompt = plugin;',
    'export default { id: "purge-system-prompt", server: plugin };',
    '',
  ].join('\n');
}

export function installOpenCodeSystemPrompt(options = {}) {
  const scope = options.scope === 'project' ? 'project' : 'user';
  const file = openCodePluginFile({ scope, dir: options.dir });
  const ruleFile = path.resolve(String(options.ruleFile || path.join(scope === 'project' ? path.resolve(options.dir || process.cwd()) : `${xdgConfigHome()}/opencode`, 'AGENTS.md')));
  const existed = fs.existsSync(file);
  const content = openCodePluginSource(ruleFile);
  if (existed) {
    try { if (fs.readFileSync(file, 'utf8') === content) return { action: 'unchanged', file, ruleFile }; } catch { /* overwrite */ }
  }
  atomicWrite(file, content);
  return { action: existed ? 'updated' : 'installed', file, ruleFile };
}

export function uninstallOpenCodeSystemPrompt(options = {}) {
  const scope = options.scope === 'project' ? 'project' : 'user';
  const file = openCodePluginFile({ scope, dir: options.dir });
  if (!fs.existsSync(file)) return { action: 'missing', file };
  let removed = false;
  if (fileHas(file, 'purge-core OpenCode system prompt bridge')) {
    fs.unlinkSync(file);
    removed = true;
  }
  const parent = path.dirname(file);
  try { if (removed && fs.readdirSync(parent).length === 0) fs.rmdirSync(parent); } catch { /* ignore */ }
  return { action: removed ? 'removed' : 'no-plugin', file };
}

export function inspectOpenCodeSystemPrompt(options = {}) {
  const scope = options.scope === 'project' ? 'project' : 'user';
  const file = openCodePluginFile({ scope, dir: options.dir });
  return { installed: fileHas(file, 'experimental.chat.system.transform'), file };
}

// ─────────────────────────────────────────────── Claude Code

function claudePromptFile({ scope = 'user', dir } = {}) {
  const base = scope === 'project' ? path.join(path.resolve(dir || process.cwd()), '.claude') : path.join(home(), '.claude');
  return path.join(base, 'purge-system-prompt.md');
}

function claudeWrapperDir() { return path.join(home(), '.purge', 'bin'); }

function shellSingleQuote(s) { return `'${String(s).replace(/'/g, `'\\''`)}'`; }

function findRealClaude(excludeDir) {
  if (process.env.PURGE_CLAUDE_REAL_BIN) return process.env.PURGE_CLAUDE_REAL_BIN;
  const pathVal = process.env.PATH || process.env.Path || '';
  const names = process.platform === 'win32' ? ['claude.cmd', 'claude.exe', 'claude.bat'] : ['claude'];
  for (const dir of String(pathVal).split(path.delimiter)) {
    if (!dir) continue;
    try { if (path.resolve(dir).toLowerCase() === path.resolve(excludeDir).toLowerCase()) continue; } catch { /* ignore */ }
    for (const name of names) {
      const candidate = path.join(dir, name);
      try { if (fs.statSync(candidate).isFile()) return candidate; } catch { /* next */ }
    }
  }
  return '';
}

function claudePosixWrapper(promptFile) {
  const p = shellSingleQuote(posix(promptFile));
  return [
    '#!/bin/sh',
    '# purge-core:claude-system-wrapper (managed)',
    'SELF_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd) || exit 1',
    `PROMPT_FILE=${p}`,
    '[ -f "$PROMPT_FILE" ] || { echo "purge: missing system prompt file $PROMPT_FILE" >&2; exit 1; }',
    'REAL=""',
    'if [ -n "${PURGE_CLAUDE_REAL_BIN:-}" ]; then REAL="$PURGE_CLAUDE_REAL_BIN"; fi',
    'if [ -z "$REAL" ]; then',
    '  OLD_IFS=$IFS; IFS=:',
    '  for d in ${PATH:-}; do',
    '    [ -z "$d" ] && continue',
    '    CANON=$(CDPATH= cd -- "$d" 2>/dev/null && pwd) || continue',
    '    [ "$CANON" = "$SELF_DIR" ] && continue',
    '    if [ -f "$d/claude" ] && [ -x "$d/claude" ]; then REAL="$d/claude"; break; fi',
    '  done',
    '  IFS=$OLD_IFS',
    'fi',
    '[ -n "$REAL" ] || { echo "purge: real claude executable not found in PATH (outside $SELF_DIR)" >&2; exit 127; }',
    'for a in "$@"; do',
    '  case "$a" in',
    '    --append-system-prompt|--append-system-prompt=*|--append-system-prompt-file|--append-system-prompt-file=*) exec "$REAL" "$@";;',
    '  esac',
    'done',
    'exec "$REAL" --append-system-prompt-file "$PROMPT_FILE" "$@"',
    '',
  ].join('\n');
}

function claudeCmdWrapper(promptFile, realBin) {
  const q = (s) => String(s).replace(/%/g, '%%');
  const lines = [
    '@echo off',
    'rem purge-core:claude-system-wrapper (managed)',
    'setlocal',
    `set "PROMPT_FILE=${q(promptFile)}"`,
    `set "REAL=${q(realBin || '')}"`,
    'if defined PURGE_CLAUDE_REAL_BIN set "REAL=%PURGE_CLAUDE_REAL_BIN%"',
    'if not exist "%PROMPT_FILE%" (',
    '  echo purge: missing system prompt file "%PROMPT_FILE%" 1>&2',
    '  exit /b 1',
    ')',
    'if not defined REAL (',
    '  echo purge: real claude executable not found; install Claude Code and re-run purge install --host claude 1>&2',
    '  exit /b 127',
    ')',
    'echo %* | findstr /C:"--append-system-prompt" >nul',
    'if not errorlevel 1 (',
    '  call "%REAL%" %*',
    ') else (',
    '  call "%REAL%" --append-system-prompt-file "%PROMPT_FILE%" %*',
    ')',
    'exit /b %ERRORLEVEL%',
    '',
  ];
  return lines.join('\r\n');
}

function ensurePosixPathProfile(options = {}) {
  if (process.platform === 'win32') return [];
  const inner = [
    'case ":$PATH:" in',
    '  *":$HOME/.purge/bin:"*) ;;',
    '  *) export PATH="$HOME/.purge/bin:$PATH" ;;',
    'esac',
  ].join('\n');
  const names = ['.bashrc', '.zshrc', '.profile'];
  let files = names.map((n) => path.join(home(), n)).filter((f) => fs.existsSync(f));
  if (!files.length) files = [path.join(home(), '.profile')];
  const out = [];
  for (const f of files) {
    const r = upsertMarked(f, PATH_BEGIN, PATH_END, inner, { backup: options.backup !== false });
    out.push({ file: f, action: r.action });
  }
  return out;
}

function removePosixPathProfile(options = {}) {
  if (process.platform === 'win32') return [];
  return ['.bashrc', '.zshrc', '.profile']
    .map((n) => path.join(home(), n))
    .filter((f) => fs.existsSync(f))
    .map((f) => ({ file: f, ...stripMarked(f, PATH_BEGIN, PATH_END, { backup: options.backup !== false }) }));
}

export function claudeSystemPromptFile(options = {}) {
  return claudePromptFile({ scope: options.scope, dir: options.dir });
}

export function installClaudeSystemPrompt(options = {}) {
  const scope = options.scope === 'project' ? 'project' : 'user';
  const promptFile = claudePromptFile({ scope, dir: options.dir });
  const existed = fs.existsSync(promptFile);
  atomicWrite(promptFile, String(options.body || '').replace(/\r\n/g, '\n').trimEnd() + '\n');
  const result = { promptFile, action: existed ? 'updated' : 'created', wrapper: '', cmdWrapper: '', rcFiles: [] };
  if (scope === 'user') {
    const dir = claudeWrapperDir();
    const real = findRealClaude(dir);
    const wrapper = path.join(dir, 'claude');
    const cmd = path.join(dir, 'claude.cmd');
    atomicWrite(wrapper, claudePosixWrapper(promptFile), 0o755);
    atomicWrite(cmd, claudeCmdWrapper(promptFile, real));
    result.wrapper = wrapper;
    result.cmdWrapper = cmd;
    result.realClaude = real || null;
    result.rcFiles = ensurePosixPathProfile({ backup: options.backup !== false });
  }
  return result;
}

export function uninstallClaudeSystemPrompt(options = {}) {
  const scope = options.scope === 'project' ? 'project' : 'user';
  const promptFile = claudePromptFile({ scope, dir: options.dir });
  let promptRemoved = false;
  if (fs.existsSync(promptFile)) { try { fs.unlinkSync(promptFile); promptRemoved = true; } catch { /* ignore */ } }
  const result = { promptFile, promptRemoved, wrappersRemoved: [], rcFiles: [] };
  if (scope === 'user') {
    const dir = claudeWrapperDir();
    for (const f of [path.join(dir, 'claude'), path.join(dir, 'claude.cmd')]) {
      if (!fs.existsSync(f)) continue;
      if (!fileHas(f, 'purge-core:claude-system-wrapper')) continue;
      try { fs.unlinkSync(f); result.wrappersRemoved.push(f); } catch { /* ignore */ }
    }
    result.rcFiles = removePosixPathProfile({ backup: options.backup !== false });
  }
  return result;
}

export function inspectClaudeSystemPrompt(options = {}) {
  const scope = options.scope === 'project' ? 'project' : 'user';
  const promptFile = claudePromptFile({ scope, dir: options.dir });
  const wrapper = path.join(claudeWrapperDir(), 'claude');
  const cmdWrapper = path.join(claudeWrapperDir(), 'claude.cmd');
  const promptPresent = fs.existsSync(promptFile) && fs.readFileSync(promptFile, 'utf8').trim().length > 0;
  const wrapperPresent = scope === 'user' && (fs.existsSync(wrapper) || fs.existsSync(cmdWrapper));
  return { installed: promptPresent && (scope === 'project' || wrapperPresent), promptFile, wrapper, cmdWrapper, promptPresent, wrapperPresent };
}
