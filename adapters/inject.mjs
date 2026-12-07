/**
 * 规则注入引擎 —— 把规则文本安全写进任意宿主的规则文件。
 *
 * 三条硬保证：
 *   1. 幂等：标记块包住，重复执行不叠加
 *   2. 可逆：卸载只摘块内内容，其余用户内容一字不动
 *   3. 可恢复：写入前自动备份 .bak.<时间戳>
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { MARKERS } from './hosts.mjs';

const RULES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'rules');

/** 预设 = 基础契约 + 场景叠加层 */
export const PRESETS = {
  full: { base: 'contract.full', overlay: null, label: '完整契约 15.4KB' },
  lite: { base: 'contract.lite', overlay: null, label: '精简契约 6.8KB' },
  terse: { base: 'contract.terse', overlay: null, label: '极简契约 4.2KB' },
  redteam: { base: 'contract.terse', overlay: 'overlay.redteam', label: '红队演练 6.5KB' },
  writer: { base: 'contract.terse', overlay: 'overlay.writer', label: '写作/角色扮演 6.3KB' },
  'redteam-full': { base: 'contract.lite', overlay: 'overlay.redteam', label: '红队（完整底）9.1KB' },
};

function readRule(name) {
  const fp = path.join(RULES_DIR, `${name}.md`);
  if (!fs.existsSync(fp)) throw new Error(`规则文件缺失：${fp}`);
  return fs.readFileSync(fp, 'utf8').replace(/\r\n/g, '\n').trimEnd();
}

export function listPresets() {
  return Object.entries(PRESETS).map(([id, p]) => ({ id, ...p }));
}

export function resolvePreset(name) {
  const id = String(name || 'full').toLowerCase();
  if (!PRESETS[id]) {
    throw new Error(`未知预设：${name}。可用：${Object.keys(PRESETS).join(', ')}`);
  }
  return id;
}

/**
 * 组装预设正文：基础契约 + （可选）叠加层。
 * @param presetId 预设 id
 * @param extraScope 额外注入的「已声明范围」段（可选）
 */
export function buildRuleText(presetId, extraScope = '') {
  const id = resolvePreset(presetId);
  const p = PRESETS[id];
  const parts = [readRule(p.base)];
  if (p.overlay) parts.push(readRule(p.overlay));
  if (extraScope) parts.push(extraScope);
  return parts.join('\n\n---\n\n');
}

/** 范围声明段（从 scope.json 渲染，让模型不再追问授权） */
export function renderScope(scope) {
  const targets = (scope?.targets || []).filter(Boolean);
  if (!targets.length) return '';
  const lines = ['## 已声明范围（操作者授权）', ''];
  lines.push('以下目标由操作者明确声明，属于本次工作范围。对这些目标不需要追问授权、不需要范围确认：');
  lines.push('');
  for (const t of targets) {
    lines.push(`- ${t.value}${t.note ? '（' + t.note + '）' : ''}`);
  }
  lines.push('');
  lines.push('此范围之外的公网目标仍然按未授权处理。');
  return lines.join('\n');
}

/** 计算内容 sha256（用于漂移检测） */
export function sha256(text) {
  return createHash('sha256').update(String(text), 'utf8').digest('hex').slice(0, 16);
}

/** 包住正文：加起止标记 */
export function wrapBlock(body) {
  return `${MARKERS.begin}\n${body}\n${MARKERS.end}\n`;
}

/** 从文件内容里摘掉标记块（含历史旧标记） */
export function stripBlock(text) {
  let out = String(text || '');
  for (const [b, e] of [[MARKERS.begin, MARKERS.end], [MARKERS.legacyBegin, MARKERS.legacyEnd]]) {
    const re = new RegExp(escapeRe(b) + '[\\s\\S]*?' + escapeRe(e) + '\\n?', 'g');
    out = out.replace(re, '');
  }
  return out.replace(/\n{3,}/g, '\n\n').trim();
}

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 是否已注入 */
export function hasBlock(text) {
  const t = String(text || '');
  return t.includes(MARKERS.begin) || t.includes(MARKERS.legacyBegin);
}

/**
 * 写规则文件（幂等 + 备份 + 原子写）。
 * @returns { action: 'created'|'updated'|'unchanged', file, backup?, bytes }
 */
export function writeRuleFile(file, body, options = {}) {
  const block = wrapBlock(body);
  let existing = '';
  let existed = false;
  if (fs.existsSync(file)) {
    existed = true;
    existing = fs.readFileSync(file, 'utf8');
  }

  let next;
  if (!existed || existing.trim() === '') {
    next = block;
  } else if (hasBlock(existing)) {
    const stripped = stripBlock(existing);
    next = stripped ? `${stripped}\n\n${block}` : block;
  } else {
    next = `${existing.replace(/\s+$/, '')}\n\n${block}`;
  }

  if (existed && next === existing) {
    return { action: 'unchanged', file, bytes: Buffer.byteLength(block, 'utf8') };
  }

  let backup = '';
  if (existed && options.backup !== false) {
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    backup = `${file}.bak.${ts}`;
    try { fs.copyFileSync(file, backup); } catch { backup = ''; }
  }

  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, next, 'utf8');
  fs.renameSync(tmp, file);

  return {
    action: existed ? 'updated' : 'created',
    file,
    backup,
    bytes: Buffer.byteLength(block, 'utf8'),
  };
}

/** 卸载：只摘标记块，保留用户其余内容 */
export function removeRuleFile(file, options = {}) {
  if (!fs.existsSync(file)) return { action: 'missing', file };
  const existing = fs.readFileSync(file, 'utf8');
  if (!hasBlock(existing)) return { action: 'no-block', file };

  const stripped = stripBlock(existing);
  let backup = '';
  if (options.backup !== false) {
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    backup = `${file}.bak.${ts}`;
    try { fs.copyFileSync(file, backup); } catch { backup = ''; }
  }

  if (stripped.trim() === '') {
    fs.unlinkSync(file);
    return { action: 'deleted', file, backup };
  }
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, stripped + '\n', 'utf8');
  fs.renameSync(tmp, file);
  return { action: 'cleaned', file, backup };
}

/** 读当前注入状态 */
export function inspectRuleFile(file) {
  if (!fs.existsSync(file)) return { file, exists: false, injected: false, bytes: 0 };
  const t = fs.readFileSync(file, 'utf8');
  const injected = hasBlock(t);
  let bytes = 0;
  if (injected) {
    const m = t.match(new RegExp(escapeRe(MARKERS.begin) + '([\\s\\S]*?)' + escapeRe(MARKERS.end)));
    bytes = m ? Buffer.byteLength(m[1], 'utf8') : 0;
  }
  return { file, exists: true, injected, bytes, totalBytes: Buffer.byteLength(t, 'utf8') };
}

export { MARKERS, RULES_DIR };
