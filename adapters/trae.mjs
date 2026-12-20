/**
 * TRAE Work / Trae rule writer.
 *
 * TRAE's bundled rule parser reads YAML-like frontmatter by lines, not full
 * YAML. A rule without frontmatter is still read, but the explicit
 * `alwaysApply: true` frontmatter is what makes the rule "Always" apply to
 * every conversation. Keep the purge marker block after the frontmatter so the
 * file remains a normal TRAE rule.
 */
import fs from 'node:fs';
import path from 'node:path';

export const TRAE_FRONTMATTER = [
  '---',
  'description: Purge Core security research and delivery rules',
  'alwaysApply: true',
  '---',
  '',
].join('\n');

const BEGIN = '<!-- purge-core:begin -->';
const END = '<!-- purge-core:end -->';
const BLOCK_RE = new RegExp(`${BEGIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${END.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n?`);

function atomicWrite(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}

function backupFile(file, backup) {
  if (backup === false || !fs.existsSync(file)) return '';
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const b = `${file}.bak.${ts}`;
  try { fs.copyFileSync(file, b); return b; } catch { return ''; }
}

function hasFrontmatter(text) {
  return /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.test(text);
}

export function writeTraeRule(file, body, options = {}) {
  const existed = fs.existsSync(file);
  const existing = existed ? fs.readFileSync(file, 'utf8') : '';
  const block = `${BEGIN}\n${String(body).replace(/\r\n/g, '\n').trimEnd()}\n${END}\n`;
  let next;
  if (BLOCK_RE.test(existing)) next = existing.replace(BLOCK_RE, block);
  else next = existing.trim() ? `${existing.replace(/\s+$/, '')}\n\n${block}` : block;
  if (!hasFrontmatter(next)) next = TRAE_FRONTMATTER + next;
  if (existed && next === existing) return { action: 'unchanged', file, backup: '', bytes: Buffer.byteLength(block, 'utf8') };
  const b = backupFile(file, options.backup);
  atomicWrite(file, next);
  return { action: existed ? 'updated' : 'created', file, backup: b, bytes: Buffer.byteLength(block, 'utf8') };
}

export function removeTraeRule(file, options = {}) {
  if (!fs.existsSync(file)) return { action: 'missing', file, backup: '' };
  const existing = fs.readFileSync(file, 'utf8');
  if (!BLOCK_RE.test(existing)) return { action: 'no-block', file, backup: '' };
  const b = backupFile(file, options.backup);
  let stripped = existing.replace(BLOCK_RE, '').trimEnd();
  if (stripped.trim() === TRAE_FRONTMATTER.trim()) stripped = '';
  if (!stripped.trim()) {
    try { fs.unlinkSync(file); } catch { /* ignore */ }
    return { action: 'deleted', file, backup: b };
  }
  atomicWrite(file, stripped + '\n');
  return { action: 'cleaned', file, backup: b };
}

export function inspectTraeRule(file) {
  if (!fs.existsSync(file)) return { file, exists: false, injected: false, alwaysApply: false };
  const text = fs.readFileSync(file, 'utf8');
  return { file, exists: true, injected: text.includes(BEGIN), alwaysApply: /^\s*alwaysApply:\s*true\s*$/mi.test(text) };
}
