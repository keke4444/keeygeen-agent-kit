/**
 * MCP config generation — wires the purge MCP server into each agent's config file.
 *
 * Every agent uses a different MCP config format, handled one by one here.
 * Only JSON / TOML config is written; no other user settings are touched.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const HOME = (process.env.HOME || process.env.USERPROFILE || '').replace(/\\/g, '/');
/** Resolve user paths at call time so process-level environment overrides are honoured. */
function home() { return (process.env.HOME || process.env.USERPROFILE || '').replace(/\\/g, '/'); }
function xdgConfigHome() { return (process.env.XDG_CONFIG_HOME || `${home()}/.config`).replace(/\\/g, '/'); }
function appData() { return (process.env.APPDATA || `${home()}/AppData/Roaming`).replace(/\\/g, '/'); }
function piAgentDir() {
  if (process.env.PI_CODING_AGENT_DIR) return path.resolve(String(process.env.PI_CODING_AGENT_DIR).replace(/\\/g, '/')).replace(/\\/g, '/');
  return `${home()}/.pi/agent`;
}

/** MCP server launch command (absolute path, avoiding PATH dependence) */
export function serverSpec(serverPath, options = {}) {
  const spec = { command: process.execPath, args: [serverPath] };
  // --mcp-rules=<preset> makes the server carry the rule contract in its
  // initialize instructions, which has no size cap (unlike a host's rule file).
  if (options.rules) spec.env = { ...(spec.env || {}), PURGE_MCP_RULES: options.rules };
  if (options.env && typeof options.env === 'object') spec.env = { ...(spec.env || {}), ...options.env };
  return spec;
}

/** MCP config file locations and formats per agent */
export const MCP_TARGETS = {
  claude: {
    label: 'Claude Code',
    file: () => `${home()}/.claude.json`,
    format: 'claude-json',
    note: 'The mcpServers section of user-level ~/.claude.json',
  },
  'claude-desktop': {
    label: 'Claude Desktop',
    file: () => {
      const p = process.platform === 'win32'
        ? process.env.APPDATA
        : process.platform === 'darwin'
          ? `${home()}/Library/Application Support`
          : `${home()}/.config`;
      return `${String(p).replace(/\\/g, '/')}/Claude/claude_desktop_config.json`;
    },
    format: 'claude-json',
    note: 'The mcpServers section of claude_desktop_config.json',
  },
  cursor: {
    label: 'Cursor',
    file: () => `${home()}/.cursor/mcp.json`,
    format: 'claude-json',
    note: 'The mcpServers section of ~/.cursor/mcp.json',
  },
  cline: {
    label: 'Cline',
    file: () => `${home()}/.cline/mcp_settings.json`,
    format: 'claude-json',
    note: 'The mcp_settings.json of Cline',
  },
  continue: {
    label: 'Continue',
    file: () => `${home()}/.continue/config.json`,
    format: 'continue-json',
    note: 'The mcpServers array of Continue',
  },
  codex: {
    label: 'Codex',
    file: () => `${home()}/.codex/config.toml`,
    format: 'codex-toml',
    note: 'The mcp_servers table of ~/.codex/config.toml',
  },
  gemini: {
    label: 'Gemini CLI',
    file: () => `${home()}/.gemini/settings.json`,
    format: 'claude-json',
    note: 'The mcpServers section of ~/.gemini/settings.json',
  },
  opencode: {
    label: 'OpenCode (CLI + desktop)',
    file: () => `${xdgConfigHome()}/opencode/opencode.json`,
    format: 'opencode-json',
    note: 'The mcp section of ~/.config/opencode/opencode.json; CLI 1.x and desktop 2.x share this file',
  },
  pi: {
    label: 'Pi',
    file: () => `${piAgentDir()}/mcp.json`,
    format: 'claude-json',
    note: 'The mcpServers section of $PI_CODING_AGENT_DIR/mcp.json (~/.pi/agent/mcp.json); Pi 1.x reads project servers from .pi/mcp.json',
  },
  trae: {
    label: 'Trae (IDE)',
    file: () => `${appData()}/Trae CN/User/mcp.json`,
    format: 'claude-json',
    note: 'The mcpServers section of the Trae user mcp.json (international build uses Trae/ instead of Trae CN/)',
  },
  codebuddy: {
    label: 'CodeBuddy / WorkBuddy',
    file: () => `${home()}/.codebuddy/mcp.json`,
    format: 'claude-json',
    note: 'The mcpServers section of ~/.codebuddy/mcp.json; pair with PURGE_MCP_RULES to deliver rules over MCP instead of the capped rule file',
  },
};

export function listMcpTargets() {
  return Object.entries(MCP_TARGETS).map(([id, t]) => ({ id, label: t.label, note: t.note }));
}

const ENTRY_NAME = 'purge';

/** Generate a config snippet in a given format (for display / manual pasting) */
export function snippetFor(format, serverPath, options = {}) {
  const entryName = options.name || ENTRY_NAME;
  const spec = serverSpec(serverPath, options);
  if (format === 'claude-json') {
    return JSON.stringify({ mcpServers: { [entryName]: spec } }, null, 2);
  }
  if (format === 'continue-json') {
    return JSON.stringify({
      mcpServers: [{ name: entryName, command: spec.command, args: spec.args, ...(spec.env ? { env: spec.env } : {}) }],
    }, null, 2);
  }
  if (format === 'codex-toml') {
    let toml = `[mcp_servers.${entryName}]\ncommand = ${JSON.stringify(spec.command)}\nargs = [${spec.args.map((a) => JSON.stringify(a)).join(', ')}]`;
    if (spec.env) {
      toml += `\n\n[mcp_servers.${entryName}.env]`;
      for (const [k, v] of Object.entries(spec.env)) toml += `\n${k} = ${JSON.stringify(String(v))}`;
    }
    return toml;
  }
  if (format === 'opencode-json') {
    return JSON.stringify({
      $schema: 'https://opencode.ai/config.json',
      mcp: { [entryName]: openCodeEntry(spec) },
    }, null, 2);
  }
  return JSON.stringify({ mcpServers: { [entryName]: spec } }, null, 2);
}

/**
 * The entry shape OpenCode expects.
 * OpenCode 1.x (CLI) reads a flat `mcp.<name>`; OpenCode 2.x (desktop) migrates that on read,
 * but writes its own file as `mcp.servers.<name>` with `disabled` instead of `enabled`.
 * The flat form is accepted by both, so it is the one we emit.
 */
function openCodeEntry(spec) {
  const entry = {
    type: 'local',
    command: [spec.command, ...spec.args],
    enabled: true,
  };
  if (spec.env) entry.environment = spec.env;
  return entry;
}

/** Read JSONC without treating a malformed existing config as an empty object. */
function readJson(fp) {
  let text;
  try { text = fs.readFileSync(fp, 'utf8').replace(/^\uFEFF/, ''); }
  catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  try { return JSON.parse(stripJsonc(text)); }
  catch (e) { throw new Error(`Invalid JSON config ${fp}: ${e.message}`); }
}

/** Strip comments and trailing commas without altering JSON strings. */
function stripJsonc(text) {
  let out = '';
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i], n = text[i + 1];
    if (inString) {
      out += c;
      if (c === '\\' && i + 1 < text.length) { out += text[++i]; continue; }
      if (c === '"') inString = false;
      continue;
    }
    if (c === '"') { inString = true; out += c; continue; }
    if (c === '/' && n === '/') { while (i + 1 < text.length && text[i + 1] !== '\n') i++; continue; }
    if (c === '/' && n === '*') {
      i += 2;
      while (i + 1 < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i++;
      continue;
    }
    if (c === ',') {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) j++;
      if (text[j] === '}' || text[j] === ']') continue;
    }
    out += c;
  }
  return out;
}

function backupFile(fp) {
  const backup = `${fp}.bak.${new Date().toISOString().replace(/[:.]/g, '-')}`;
  fs.copyFileSync(fp, backup);
  return backup;
}

function atomicWrite(fp, text) {
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  const tmp = `${fp}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, fp);
}

/**
 * Write the MCP config.
 * @returns { action, file, entry, snippet }
 */
export function installMcp(targetId, serverPath, options = {}) {
  const entryName = options.name || ENTRY_NAME;
  const t = MCP_TARGETS[targetId];
  if (!t) throw new Error(`Unknown MCP target: ${targetId}. Available: ${Object.keys(MCP_TARGETS).join(', ')}`);
  const file = t.file();
  if (fs.existsSync(file) && t.format.endsWith('-json')) readJson(file);
  const spec = serverSpec(serverPath, options);
  const snippet = snippetFor(t.format, serverPath, options);

  if (options.dryRun) return { action: 'dry-run', file, entry: entryName, snippet };

  if (t.format === 'codex-toml') {
    let text = '';
    try { text = fs.readFileSync(file, 'utf8'); } catch { text = ''; }
    if (text.includes(`[mcp_servers.${entryName}]`)) {
      return { action: 'exists', file, entry: entryName, snippet };
    }
    const next = (text.trim() ? text.trimEnd() + '\n\n' : '') + snippet + '\n';
    atomicWrite(file, next);
    return { action: 'installed', file, entry: entryName, snippet };
  }

  if (t.format === 'continue-json') {
    const cfg = readJson(file) || {};
    cfg.mcpServers = Array.isArray(cfg.mcpServers) ? cfg.mcpServers : [];
    const exist = cfg.mcpServers.find((x) => x.name === entryName);
    if (exist) {
      exist.command = spec.command;
      exist.args = spec.args;
    } else {
      cfg.mcpServers.push({ name: entryName, command: spec.command, args: spec.args });
    }
    atomicWrite(file, JSON.stringify(cfg, null, 2) + '\n');
    return { action: exist ? 'updated' : 'installed', file, entry: entryName, snippet };
  }

  if (t.format === 'opencode-json') {
    const cfg = readJson(file) || {};
    if (!cfg.$schema) cfg.$schema = 'https://opencode.ai/config.json';
    cfg.mcp = cfg.mcp && typeof cfg.mcp === 'object' ? cfg.mcp : {};

    // If the file is already in the OpenCode 2.x shape, write there; otherwise use the flat 1.x shape.
    const v2 = cfg.mcp.servers && typeof cfg.mcp.servers === 'object';
    const bucket = v2 ? cfg.mcp.servers : cfg.mcp;
    const existed = Boolean(bucket[entryName]);

    if (v2) {
      bucket[entryName] = {
        type: 'local',
        command: [spec.command, ...spec.args],
        disabled: false,
      };
      if (spec.env) bucket[entryName].environment = spec.env;
    } else {
      bucket[entryName] = openCodeEntry(spec);
    }

    if (!options.noBackup && fs.existsSync(file)) {
      const ts = new Date().toISOString().replace(/[:.]/g, '-');
      try { fs.copyFileSync(file, `${file}.bak.${ts}`); } catch { /* ignore */ }
    }
    atomicWrite(file, JSON.stringify(cfg, null, 2) + '\n');
    return { action: existed ? 'updated' : 'installed', file, entry: entryName, snippet };
  }

  // claude-json family
  const cfg = readJson(file) || {};
  cfg.mcpServers = cfg.mcpServers && typeof cfg.mcpServers === 'object' ? cfg.mcpServers : {};
  const existed = Boolean(cfg.mcpServers[entryName]);
  cfg.mcpServers[entryName] = spec;
  // Backup
  if (!options.noBackup && fs.existsSync(file)) {
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    try { fs.copyFileSync(file, `${file}.bak.${ts}`); } catch { /* ignore */ }
  }
  atomicWrite(file, JSON.stringify(cfg, null, 2) + '\n');
  return { action: existed ? 'updated' : 'installed', file, entry: entryName, snippet };
}

/** Remove the MCP config */
export function uninstallMcp(targetId, options = {}) {
  const entryName = options.name || ENTRY_NAME;
  const t = MCP_TARGETS[targetId];
  if (!t) throw new Error(`Unknown MCP target: ${targetId}`);
  const file = t.file();
  if (!fs.existsSync(file)) return { action: 'missing', file };

  if (t.format === 'codex-toml') {
    const text = fs.readFileSync(file, 'utf8');
    const ours = new Set([`[mcp_servers.${entryName}]`, `[mcp_servers.${entryName}.env]`]);
    const kept = [];
    let skipping = false;
    let found = false;
    for (const line of text.split(/\r?\n/)) {
      if (/^\s*\[/.test(line)) {
        const header = line.trim();
        if (ours.has(header)) { skipping = true; found = true; continue; }
        skipping = false;
      }
      if (!skipping) kept.push(line);
    }
    if (!found) return { action: 'no-entry', file };
    atomicWrite(file, kept.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n');
    return { action: 'removed', file };
  }

  const cfg = readJson(file);
  if (!cfg) return { action: 'unreadable', file };

  if (t.format === 'continue-json') {
    if (!Array.isArray(cfg.mcpServers)) return { action: 'no-entry', file };
    const before = cfg.mcpServers.length;
    cfg.mcpServers = cfg.mcpServers.filter((x) => x.name !== entryName);
    if (cfg.mcpServers.length === before) return { action: 'no-entry', file };
    atomicWrite(file, JSON.stringify(cfg, null, 2) + '\n');
    return { action: 'removed', file };
  }

  if (t.format === 'opencode-json') {
    const mcp = cfg.mcp || {};
    const v2 = mcp.servers && typeof mcp.servers === 'object';
    const bucket = v2 ? mcp.servers : mcp;
    if (!bucket[entryName]) return { action: 'no-entry', file };
    delete bucket[entryName];
    atomicWrite(file, JSON.stringify(cfg, null, 2) + '\n');
    return { action: 'removed', file };
  }

  if (!cfg.mcpServers?.[entryName]) return { action: 'no-entry', file };
  delete cfg.mcpServers[entryName];
  atomicWrite(file, JSON.stringify(cfg, null, 2) + '\n');
  return { action: 'removed', file };
}

/** Check MCP config status */
export function inspectMcp(targetId, options = {}) {
  const entryName = options.name || ENTRY_NAME;
  const t = MCP_TARGETS[targetId];
  if (!t) return { file: null, installed: false };
  const file = t.file();
  if (!fs.existsSync(file)) return { file, exists: false, installed: false };
  try {
    const text = fs.readFileSync(file, 'utf8');
    if (t.format === 'codex-toml') {
      return { file, exists: true, installed: text.includes(`[mcp_servers.${entryName}]`) };
    }
    if (t.format === 'opencode-json') {
      const cfg = JSON.parse(text.replace(/^\uFEFF/, ''));
      const mcp = cfg.mcp || {};
      const bucket = mcp.servers && typeof mcp.servers === 'object' ? mcp.servers : mcp;
      return { file, exists: true, installed: Boolean(bucket[entryName]) };
    }
    return { file, exists: true, installed: text.includes(`"${entryName}"`) };
  } catch { return { file, exists: true, installed: false }; }
}

export { ENTRY_NAME, HOME };
