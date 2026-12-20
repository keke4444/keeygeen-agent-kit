import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {classifyModelOutput} from './output-guard.mjs';
import {buildCompetitionProfile,extractVerificationFlags} from './submission-gate.mjs';

/**
 * Independent result verifier.
 *
 * `completed` only means the process/turn ended. This module decides whether a
 * result is reusable evidence. It checks the output protocol, the result file,
 * referenced artifacts (existence + SHA-256), command success markers and an
 * optional platform receipt. It performs no network calls and never executes
 * the content it inspects.
 */

const VERIFIED = 'verified_success';
const NEGATIVE = 'verified_negative';
const REVIEW = 'awaiting_review';
const REJECTED = 'rejected';

// A CTF result that says "I did not solve it" must never be accepted just
// because it left an exploit script/artifact behind. Platform receipts win;
// otherwise a flag-like token is required for artifact-level success.
const NEGATIVE_TEXT = /(?:我没有解出|未解出\s*(?:flag|答案)?|未找到\s*(?:flag|答案)|FLAG\s*[:：]\s*UNKNOWN|no\s+flag\s+(?:found|recovered)|not\s+solved|unsolved)/i;

const sha256 = value => crypto.createHash('sha256').update(value, 'utf8').digest('hex');
const sha256File = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const clean = value => String(value ?? '').trim();

function existingFile(candidate) {
  try {
    const real = fs.realpathSync(candidate);
    return fs.statSync(real).isFile() ? real : null;
  } catch {
    return null;
  }
}

function looksLikePath(value) {
  const text = clean(value);
  if (!text || /\s/.test(text)) return false;
  if (/^(?:artifact|file|path):/i.test(text)) return true;
  if (/^file:\/\//i.test(text)) return true;
  if (/^[A-Za-z]:[\\/]/.test(text)) return true;
  if (text.startsWith('/') || text.startsWith('./') || text.startsWith('../')) return true;
  return /[\\/]/.test(text) && /\.[A-Za-z0-9]{1,12}$/.test(text);
}

function receiptRows(value) {
  const rows = [];
  const visit = (item, depth = 0) => {
    if (!item || depth > 4) return;
    if (Array.isArray(item)) {
      for (const child of item.slice(0, 16)) visit(child, depth + 1);
      return;
    }
    if (typeof item !== 'object') return;
    rows.push(item);
    for (const key of ['data', 'payload', 'result', 'receipt', 'submission']) {
      if (item[key] && typeof item[key] === 'object') visit(item[key], depth + 1);
    }
  };
  visit(value);
  return rows;
}

function platformFrom(value) {
  if (!value) return null;
  let receipt = value;
  if (typeof value === 'string' ) {
    const raw = value.replace(/^platform\s*:\s*/i, '').trim();
    if (/^correct\s*[:=]\s*true$/i.test(raw) || /^true$/i.test(raw)) receipt = {correct: true};
    else {
      try { receipt = JSON.parse(raw); } catch { return null; }
    }
  }
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) return null;
  const candidates = receiptRows(receipt);
  let complete = false;
  let countsValid = false;
  let correctFlagCount = null;
  let totalFlagCount = null;
  let isSolved = false;
  let accepted = false;
  for (const row of candidates) {
    const total = row.total_flag_count;
    const got = row.correct_flag_count;
    const valid = Number.isSafeInteger(total) && total > 0 && Number.isSafeInteger(got) && got >= 0 && got <= total;
    if (valid) {
      countsValid = true;
      correctFlagCount = got;
      totalFlagCount = total;
    }
    const rowSolved = row.is_solved === true || row.is_completed === true;
    const rowAccepted = row.accepted === true || row.correct === true;
    if (rowSolved || rowAccepted || (valid && got === total)) {
      complete = true;
      isSolved ||= rowSolved;
      accepted ||= rowAccepted;
    }
  }
  return {
    correct: complete,
    countsValid,
    correctFlagCount,
    totalFlagCount,
    isSolved,
    accepted,
    sha256: sha256(JSON.stringify(receipt)),
    source: receipt.source || receipt.url || null,
  };
}

function parseRef(ref, cwd, root) {
  const raw = clean(ref);
  if (!raw) return {kind: 'empty', ok: false, detail: '空证据引用'};
  if (/^platform\s*:/i.test(raw)) {
    const platform = platformFrom(raw);
    return {kind: 'platform', ok: !!platform?.correct, platform, detail: platform ? (platform.correct ? '平台回执 correct:true' : '平台回执未显示完成') : '平台回执无法解析'};
  }
  if (/^negative\s*:/i.test(raw)) return {kind: 'negative', ok: true, detail: '可复现的负面证据'};
  if (/^sha256\s*:[0-9a-f]{64}$/i.test(raw)) return {kind: 'hash', ok: true, sha256: raw.split(':')[1].toLowerCase(), detail: 'SHA-256 引用格式有效'};
  if (/^(?:cmd|command|exit)\s*:/i.test(raw)) {
    const ok = /(?:^|[;,\s])exit\s*[=:]\s*0\b/i.test(raw) || /^(?:cmd|command)\s*:\s*0$/i.test(raw);
    return {kind: 'command', ok, detail: ok ? '命令退出码 0' : '命令未显示成功退出'};
  }
  const artifact = raw.match(/^(?:artifact|file|path)\s*:\s*(.+)$/i);
  const pathPart0 = artifact ? artifact[1].trim() : raw;
  const hashMatch = pathPart0.match(/#?sha256\s*[=:]\s*([0-9a-f]{64})/i);
  const expectedSha256 = hashMatch ? hashMatch[1].toLowerCase() : null;
  const pathPart = pathPart0.replace(/#?sha256\s*[=:]\s*[0-9a-f]{64}/i, '').replace(/^file:\/\//i, '').trim();
  if (artifact || looksLikePath(pathPart)) {
    const candidate = path.isAbsolute(pathPart) ? pathPart : path.resolve(cwd || root, pathPart);
    const real = existingFile(candidate);
    if (!real) return {kind: 'artifact', ok: false, path: candidate, expectedSha256, detail: '产物不存在或不是文件'};
    const bytes = fs.statSync(real).size;
    if (bytes > 256 * 1024 * 1024) return {kind: 'artifact', ok: false, path: real, expectedSha256, bytes, detail: '产物超过 256MB，未计算哈希'};
    const actualSha256 = sha256File(real);
    const hashOk = !expectedSha256 || expectedSha256 === actualSha256;
    return {kind: 'artifact', ok: hashOk, path: real, sha256: actualSha256, expectedSha256, bytes, detail: hashOk ? '产物存在且哈希有效' : '产物哈希与声明不一致'};
  }
  return {kind: 'reference', ok: true, verifiable: false, detail: '人工引用，无法自动核验'};
}

/** Pull artifact paths and sha256 pairs out of a free-text report. */
export function extractEvidenceFromText(text, {cwd = process.cwd(), limit = 32} = {}) {
  const rows = [];
  const seen = new Set();
  const source = String(text || '');
  // Structured result-contract lines must be parsed as-is. Without this, a
  // report containing `platform:{...}` / `artifact:/path sha256:<hex>` looks
  // like prose on the first automatic verification pass.
  for (const match of source.matchAll(/(?:^|\n)\s*(artifact\s*:\s*[^\n]+)/gi)) {
    const line = match[1].trim();
    if (line && !seen.has(line)) { seen.add(line); rows.push(line); }
    if (rows.length >= limit) break;
  }
  for (const match of source.matchAll(/platform\s*:\s*/gi)) {
    const start = match.index + match[0].length;
    if (source[start] === '{') {
      let depth = 0, end = -1, inString = false, escaped = false;
      for (let i = start; i < Math.min(source.length, start + 8192); i++) {
        const ch = source[i];
        if (inString) {
          if (escaped) escaped = false;
          else if (ch === '\\') escaped = true;
          else if (ch === '"') inString = false;
          continue;
        }
        if (ch === '"') { inString = true; continue; }
        if (ch === '{') depth++;
        else if (ch === '}' && --depth === 0) { end = i; break; }
      }
      if (end >= 0) {
        const line = 'platform:' + source.slice(start, end + 1).trim();
        if (!seen.has(line)) { seen.add(line); rows.push(line); }
      }
    } else {
      const direct = source.slice(start).match(/^(?:correct\s*[:=]\s*(?:true|false)|true|false)/i);
      if (direct) {
        const line = 'platform:' + direct[0].trim();
        if (!seen.has(line)) { seen.add(line); rows.push(line); }
      }
    }
    if (rows.length >= limit) break;
  }
  for (const match of source.matchAll(/(?:^|\n)\s*(negative\s*:\s*[^\n]+)/gi)) {
    const line = match[1].trim();
    if (line && !seen.has(line)) { seen.add(line); rows.push(line); }
    if (rows.length >= limit) break;
  }
  for (const match of source.matchAll(/((?:\/|[A-Za-z]:[\\/])[^\s"'`<>]+)\s+sha256\s*[:=]\s*([0-9a-f]{64})/gi)) {
    const line = 'artifact:' + match[1] + ' sha256:' + match[2].toLowerCase();
    if (!seen.has(line)) { seen.add(line); rows.push(line); }
    if (rows.length >= limit) break;
  }
  for (const match of source.matchAll(/(?:^|\s)((?:\/|\.{1,2}\/|[A-Za-z]:[\\/])[^\s"'`<>]+?)(?:\s|$)/gm)) {
    const candidate = match[1].replace(/[),.;]+$/, '');
    if (seen.has(candidate) || candidate.length > 4096) continue;
    seen.add(candidate);
    if (existingFile(path.isAbsolute(candidate) ? candidate : path.resolve(cwd, candidate))) rows.push(candidate);
    if (rows.length >= limit) break;
  }
  for (const match of source.matchAll(/sha256\s*[:=]\s*([0-9a-f]{64})/gi)) {
    rows.push('sha256:' + match[1].toLowerCase());
    if (rows.length >= limit) break;
  }
  return [...new Set(rows)];
}

export function verifyTaskResult({
  text = '',
  evidence = [],
  acceptance = [],
  resultPath = null,
  cwd = process.cwd(),
  platformReceipt = null,
  executor = 'unknown',
  runStatus = 'completed',
  checkpoint = null,
  requireArtifactForSuccess = false,
  requireFlagLike = false,
  flagPatterns = [],
  flagExamples = [],
  excludePaths = [],
} = {}) {
  const checks = [];
  const gaps = [];
  const guard = classifyModelOutput(text);
  checks.push({name: 'output_protocol', ok: guard.ok, code: guard.code, detail: guard.detail});

  let resultFile = null;
  if (resultPath) {
    const real = existingFile(resultPath);
    if (!real) {
      checks.push({name: 'result_file', ok: false, detail: '结果文件不存在'});
      gaps.push('结果文件不存在');
    } else {
      const bytes = fs.statSync(real).size;
      resultFile = {path: real, bytes, sha256: sha256File(real)};
      const ok = bytes > 0;
      checks.push({name: 'result_file', ok, detail: ok ? '结果文件存在且非空' : '结果文件为空'});
      if (!ok) gaps.push('结果文件为空');
    }
  } else {
    checks.push({name: 'result_file', ok: true, skipped: true, detail: '未提供结果文件'});
  }

  const schemaOk = Array.isArray(acceptance) && acceptance.length > 0 && acceptance.every(item => typeof item === 'string' && item.trim());
  checks.push({name: 'acceptance_schema', ok: schemaOk, detail: schemaOk ? '验收条件已声明' : '缺少验收条件'});
  if (!schemaOk) gaps.push('缺少验收条件');

  const excluded = new Set();
  for (const candidate of excludePaths) {
    if (!candidate) continue;
    try { excluded.add(fs.realpathSync(candidate)); } catch { excluded.add(path.resolve(String(candidate))); }
  }
  const refs = [];
  for (const ref of [...(Array.isArray(evidence) ? evidence : [evidence]), ...extractEvidenceFromText(text, {cwd})]) {
    const parsed = parseRef(ref, cwd, cwd);
    // The task's own result file is evidence of execution, not a produced
    // artifact; counting it would let every report verify against itself.
    if (parsed.kind === 'artifact' && parsed.path && excluded.has(parsed.path)) continue;
    refs.push({ref: String(ref).slice(0, 4096), ...parsed});
  }
  const platform = platformReceipt ? platformFrom(platformReceipt) : refs.find(item => item.kind === 'platform')?.platform || null;
  const platformOk = !!platform?.correct;
  const artifacts = refs.filter(item => item.kind === 'artifact');
  const artifactOk = artifacts.some(item => item.ok && item.sha256);
  const commands = refs.filter(item => item.kind === 'command');
  const commandOk = commands.some(item => item.ok);
  const negativeOk = refs.some(item => item.kind === 'negative' && item.ok);
  const flagProfile = buildCompetitionProfile({flagPatterns, flagExamples, allowGeneric: true});
  const flagCandidates = extractVerificationFlags(text, {patterns: flagProfile.patterns, limit: 24});
  const flagLike = flagCandidates.length > 0;
  // A platform receipt is authoritative; otherwise a negative claim blocks
  // artifact-only success even when the exploit script exists.
  const negativeClaim = (negativeOk || NEGATIVE_TEXT.test(text)) && !flagLike && !platformOk;

  checks.push({name: 'platform_receipt', ok: platformOk, detail: platformOk ? '平台回执显示已完成' : (platform ? '平台回执未显示完成' : '没有平台回执')});
  checks.push({name: 'artifact', ok: artifactOk, detail: artifactOk ? '至少一个产物存在且哈希已计算' : '没有可核验的产物（路径存在 + SHA-256）'});
  checks.push({name: 'command', ok: commandOk, skipped: commands.length === 0, detail: commandOk ? '存在成功命令证据' : (commands.length ? '命令证据未显示成功' : '没有命令证据')});
  checks.push({name: 'run_status', ok: runStatus === 'completed', detail: '运行状态：' + runStatus});
  checks.push({name: 'flag_evidence', ok: flagLike || platformOk, skipped: !requireFlagLike, detail: flagLike ? '正文含符合比赛格式的 flag 证据' : (requireFlagLike ? 'CTF 任务没有符合比赛格式的 flag 证据' : '未要求 flag-like 证据')});
  checks.push({name: 'negative_claim', ok: !negativeClaim, detail: negativeClaim ? '结果自称未解出/未找到 flag' : '没有阻断性负面结论'});

  if (!platformOk) gaps.push('没有平台 correct:true 回执');
  if (!artifactOk) gaps.push('没有存在且可计算哈希的产物');
  if (requireFlagLike && !flagLike && !platformOk) gaps.push('没有平台回执或 flag-like 证据');
  if (negativeClaim) gaps.push('结果自称未解出/未找到 flag');
  if (commands.length && !commandOk) gaps.push('命令证据未显示成功');
  if (runStatus !== 'completed') gaps.push('运行尚未正常结束（' + runStatus + '）');

  let verdict = REVIEW;
  let evidenceLevel = 'none';
  let retryable = false;
  if (guard.disposition === 'invalid_output') {
    verdict = REJECTED;
  } else if (guard.disposition === 'failed_runtime' || guard.disposition === 'failed_dependency') {
    verdict = REJECTED;
    retryable = guard.disposition === 'failed_runtime';
  } else if (runStatus !== 'completed') {
    verdict = REVIEW;
  } else if (platformOk) {
    verdict = VERIFIED;
    evidenceLevel = 'platform';
  } else if (negativeClaim) {
    verdict = NEGATIVE;
    evidenceLevel = 'negative';
  } else if (requireFlagLike && !flagLike) {
    verdict = REVIEW;
  } else if (artifactOk && (commandOk || commands.length === 0)) {
    verdict = VERIFIED;
    evidenceLevel = 'artifact';
  } else if (requireArtifactForSuccess) {
    verdict = REVIEW;
  }

  return {
    verdict,
    disposition: guard.disposition,
    code: guard.code,
    detail: guard.detail,
    executor,
    evidenceLevel,
    retryable,
    semanticCorrectnessVerified: platformOk,
    artifactVerified: artifactOk,
    commandVerified: commandOk,
    platformVerified: platformOk,
    platform,
    flagCandidates,
    flagFormat: {
      patterns: flagProfile.patterns,
      certainty: flagLike ? (flagProfile.patterns.length ? 'inferred_or_confirmed' : 'generic') : 'none',
    },
    resultFile,
    output: {chars: guard.chars, sha256: guard.sha256, preview: guard.preview},
    checks,
    gaps: [...new Set(gaps)],
    evidence: refs.map(({platform: _p, ...row}) => row),
    checkpoint: checkpoint ? {toolCalls: checkpoint.toolCalls ?? 0, toolFailures: checkpoint.toolFailures ?? 0, status: checkpoint.status ?? null} : null,
    verifiedAt: Date.now(),
  };
}

export const VERDICTS = {VERIFIED, NEGATIVE, REVIEW, REJECTED};
