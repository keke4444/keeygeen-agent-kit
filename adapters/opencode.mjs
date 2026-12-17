/**
 * OpenCode-specific wiring.
 *
 * OpenCode reads two kinds of rule input:
 *   1. `<configDir>/AGENTS.md` — the project-style rules file in the config directory
 *   2. `instructions: [...]` — an explicit list of extra files to load
 *
 * Mode 1 is the default and matches every other host, but the config-directory
 * AGENTS.md is often owned by another tool (wmux manages the whole file here), so a
 * rewrite by that tool would drop our block. Mode 2 keeps the rules in a file we own
 * and registers it through `instructions`, which no other tool touches.
 *
 * Both modes are reversible: the rule file always carries the purge marker block, and
 * the `instructions` entry is removed again on uninstall.
 */
import fs from 'node:fs';
import path from 'node:path';

function home() {
  return (process.env.HOME || process.env.USERPROFILE || '').replace(/\\/g, '/');
}
/** OpenCode reads global config from $XDG_CONFIG_HOME/opencode */
export function xdgConfigHome() {
  return (process.env.XDG_CONFIG_HOME || `${home()}/.config`).replace(/\\/g, '/');
}
export const XDG_CONFIG_HOME = xdgConfigHome();

/** Directory holding OpenCode's global config */
export function configDir() {
  return `${xdgConfigHome()}/opencode`;
}

/** The file used in --opencode-separate mode (a file purge owns outright) */
export function separateRuleFile() {
  return `${configDir()}/purge-rules.md`;
}

/** The OpenCode config file we register the instruction path in */
export function configFile() {
  return `${configDir()}/opencode.json`;
}

/** Normalise a path for comparison (slashes + case on Windows) */
function norm(p) {
  const s = String(p).replace(/\\/g, '/');
  return process.platform === 'win32' ? s.toLowerCase() : s;
}

/** Strip // and block comments plus trailing commas from JSONC without touching strings. */
function stripJsonc(text) {
  let out = '';
  let i = 0;
  let inStr = false;
  while (i < text.length) {
    const c = text[i];
    const n = text[i + 1];
    if (inStr) {
      out += c;
      if (c === '\\' && i + 1 < text.length) { out += text[i + 1]; i += 2; continue; }
      if (c === '"') inStr = false;
      i++;
      continue;
    }
    if (c === '"') { inStr = true; out += c; i++; continue; }
    if (c === '/' && n === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && n === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    if (c === ',') {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) j++;
      if (text[j] === '}' || text[j] === ']') { i++; continue; }
    }
    out += c;
    i++;
  }
  return out;
}

function readConfig() {
  try {
    const raw = fs.readFileSync(configFile(), 'utf8').replace(/^\uFEFF/, '');
    try {
      return JSON.parse(raw);
    } catch {
      return JSON.parse(stripJsonc(raw));
    }
  } catch {
    return null;
  }
}

function writeConfig(cfg) {
  const fp = configFile();
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  const tmp = `${fp}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, fp);
}

/**
 * Register `file` in opencode.json's instructions array.
 * Accepts either a string or an array of strings in the existing config.
 * @returns {{action: 'added'|'exists'|'no-config', file: string, target: string}}
 */
export function addInstruction(file, options = {}) {
  const target = separateRuleFile();
  const cfg = readConfig();
  if (!cfg) return { action: 'no-config', file, target };

  const want = norm(target);
  const cur = cfg.instructions;

  let list;
  if (Array.isArray(cur)) list = cur;
  else if (typeof cur === 'string' && cur.trim()) list = [cur];
  else list = [];

  if (list.some((x) => norm(x) === want)) {
    return { action: 'exists', file, target };
  }

  list.push(target);
  cfg.instructions = list;

  if (!options.noBackup) {
    try { fs.copyFileSync(configFile(), `${configFile()}.bak.${new Date().toISOString().replace(/[:.]/g, '-')}`); } catch { /* ignore */ }
  }
  writeConfig(cfg);
  return { action: 'added', file, target };
}

/**
 * Remove our path from opencode.json's instructions array.
 * Leaves every other entry alone; drops the key entirely if it would be empty.
 * @returns {{action: 'removed'|'absent'|'no-config', file: string}}
 */
export function removeInstruction(file) {
  const cfg = readConfig();
  if (!cfg) return { action: 'no-config', file };

  const want = norm(separateRuleFile());
  const cur = cfg.instructions;

  if (Array.isArray(cur)) {
    const next = cur.filter((x) => norm(x) !== want);
    if (next.length === cur.length) return { action: 'absent', file };
    if (next.length) cfg.instructions = next;
    else delete cfg.instructions;
    writeConfig(cfg);
    return { action: 'removed', file };
  }

  if (typeof cur === 'string' && norm(cur) === want) {
    delete cfg.instructions;
    writeConfig(cfg);
    return { action: 'removed', file };
  }

  return { action: 'absent', file };
}

/** Is our separate rule file currently registered? */
export function hasInstruction() {
  const cfg = readConfig();
  if (!cfg) return false;
  const want = norm(separateRuleFile());
  const cur = cfg.instructions;
  if (Array.isArray(cur)) return cur.some((x) => norm(x) === want);
  if (typeof cur === 'string') return norm(cur) === want;
  return false;
}
