/**
 * Competition-aware submission gate.
 *
 * This module never sends a submission and never assumes that `flag{}` is the
 * only competition format. The caller first records the platform's discovered
 * flag format/examples, then checks a concrete candidate before an HTTP submit.
 * A platform without machine-readable metadata can still use a generic
 * structural check, but the result is explicitly marked as generic/unknown.
 */

const MAX_CANDIDATE = 4096;
const MAX_PATTERN = 1024;
const GENERIC_BODY = String.raw`(?:[^{}\r\n]|\{[^{}\r\n]{1,512}\}){1,2048}`;
const GENERIC_FLAG = new RegExp(String.raw`^[A-Za-z][A-Za-z0-9_.-]{0,63}\{${GENERIC_BODY}\}$`);
const PLACEHOLDER = /(?:<[^>\r\n]+>|(?:^|[_\s{])your[_\s-]*flag(?:_here)?(?:$|[}\s])|(?:^|[_\s{])insert[_\s-]*(?:flag|value)(?:$|[}\s])|(?:^|[_\s{])change[_\s-]*me(?:$|[}\s])|(?:^|[_\s{])placeholder(?:$|[}\s])|(?:^|[_\s{])dummy(?:$|[}\s])|(?:^|[_\s{])unknown(?:$|[}\s])|(?:^|[_\s{])not[_\s-]*found(?:$|[}\s])|(?:^|[_\s{])(?:TODO|FIXME)(?:$|[}\s])|\.{3,}|…)/i;
const BAD_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const BRACED_CANDIDATE = /(?:^|[^A-Za-z0-9_.-])([A-Za-z][A-Za-z0-9_.-]{0,63}\{(?:[^{}\r\n]|\{[^{}\r\n]{1,512}\}){1,2048}\})(?=$|[^A-Za-z0-9_}])/g;
const PATTERN_LIKE = /(?:flag|ctf|key|token|format|prefix|pattern|template|regex|example)/i;
const REGEX_METAS = /[\\^$.*+?()[\]{}|]/;

const normalizeSpace = value => String(value ?? '').replace(/\r\n?/g, '\n').trim();
const unique = values => [...new Set(values.filter(Boolean))];

function stripPresentation(value) {
  let text = normalizeSpace(value);
  // Models commonly wrap a flag in a code fence, quotes or a label. Removing
  // presentation characters is safe; inventing a missing brace is not.
  text = text.replace(/^```(?:text|bash|sh|plaintext)?\s*/i, '').replace(/\s*```$/i, '').trim();
  text = text.replace(/^(?:flag|candidate|answer|提交|答案)\s*[:：=]\s*/i, '').trim();
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    text = text.slice(1, -1).trim();
  }
  return text;
}

/** Scan balanced brace tokens, including one nested wrapper such as flag{noxCTF{...}}. */
export function extractFlagCandidates(text, {limit = 32} = {}) {
  const source = normalizeSpace(text);
  if (!source) return [];
  const rows = [];
  const seen = new Set();
  for (const match of source.matchAll(BRACED_CANDIDATE)) {
    const candidate = match[1];
    if (candidate.length > MAX_CANDIDATE || BAD_CONTROL.test(candidate)) continue;
    if (!seen.has(candidate)) {
      seen.add(candidate);
      rows.push(candidate);
    }
    if (rows.length >= limit) break;
  }
  // Prefer an outer wrapper over the inner token when both are present.
  return rows.sort((a, b) => b.length - a.length || a.localeCompare(b));
}

export function normalizeFlagCandidate(input) {
  const raw = normalizeSpace(input);
  const text = stripPresentation(raw);
  if (!text) return {ok: false, code: 'EMPTY', reason: 'flag 候选为空', candidates: []};
  if (text.length > MAX_CANDIDATE) return {ok: false, code: 'TOO_LONG', reason: 'flag 候选超过 4096 字符', candidates: []};
  if (BAD_CONTROL.test(text)) return {ok: false, code: 'CONTROL_CHARACTER', reason: 'flag 候选包含控制字符', candidates: []};
  if (/[\r\n]/.test(text)) return {ok: false, code: 'MULTILINE', reason: 'flag 候选包含换行；截断/多行猜测不能提交', candidates: []};

  const candidates = extractFlagCandidates(text);
  if (!candidates.length) {
    return {
      ok: false,
      code: 'UNBALANCED_OR_UNBRACED',
      reason: '候选没有完整的成对花括号；可能是截断、格式未知或裸 flag',
      candidates: [],
    };
  }
  const normalized = candidates[0];
  const open = (normalized.match(/\{/g) || []).length;
  const close = (normalized.match(/\}/g) || []).length;
  if (open !== close) return {ok: false, code: 'UNBALANCED', reason: '花括号不平衡，候选被截断', candidates};
  if (PLACEHOLDER.test(normalized)) return {ok: false, code: 'PLACEHOLDER', reason: '候选是占位符/截断猜测，不是已确认 flag', candidates, normalized};
  return {
    ok: true,
    normalized,
    raw,
    candidates,
    warnings: candidates.length > 1 ? ['发现多个 brace token，已选择最外层候选；请确认不是题面示例'] : [],
  };
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compilePattern(pattern, flags = 'i') {
  if (typeof pattern !== 'string' || !pattern.trim() || pattern.length > MAX_PATTERN) return null;
  const source = pattern.trim();
  if (/(?:\.\*|\.\+)\s*[+*{]/.test(source)) return null;
  try {
    return new RegExp(source, flags.replace(/[^imsu]/g, ''));
  } catch {
    return null;
  }
}

function fromFormat(format) {
  const value = normalizeSpace(format);
  if (!value) return null;
  if (value.startsWith('/')) {
    const last = value.lastIndexOf('/');
    if (last > 0) return compilePattern(value.slice(1, last), value.slice(last + 1));
  }
  if (/^\^.*\$$/.test(value) || /\\\{|\\d|\\w|\\s|\[[^\]]+\]|\.\*|\.\+/.test(value)) return compilePattern(value);
  const open = value.indexOf('{');
  const close = value.lastIndexOf('}');
  if (open > 0 && close > open) {
    const prefix = value.slice(0, open);
    if (!/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(prefix)) return null;
    return compilePattern('^' + escapeRegExp(prefix) + '\\{' + GENERIC_BODY + '\\}$');
  }
  return null;
}

function declaredPatterns(input, baseDir = process.cwd()) {
  const rows = [];
  const add = (pattern, flags, source) => {
    const regex = compilePattern(pattern, flags);
    if (regex) rows.push({pattern: regex.source, flags: regex.flags, source: source || 'declared'});
  };
  for (const value of Array.isArray(input) ? input : [input]) {
    if (!value) continue;
    if (typeof value === 'object' && !Array.isArray(value)) {
      if (typeof value.pattern === 'string') add(value.pattern, value.flags || 'i', value.source || 'declared');
      else if (typeof value.format === 'string') {
        const regex = fromFormat(value.format);
        if (regex) rows.push({pattern: regex.source, flags: regex.flags, source: value.source || 'declared'});
      }
    } else if (typeof value === 'string') {
      const regex = fromFormat(value);
      if (regex) rows.push({pattern: regex.source, flags: regex.flags, source: 'declared'});
    }
  }
  return rows;
}

function metadataFormats(value, depth = 0, out = []) {
  if (!value || depth > 3) return out;
  if (Array.isArray(value)) {
    for (const item of value.slice(0, 32)) metadataFormats(item, depth + 1, out);
    return out;
  }
  if (typeof value !== 'object') return out;
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === 'string' && item.length <= MAX_PATTERN && PATTERN_LIKE.test(key)) out.push({value: item, source: 'challenge_metadata.' + key});
    else if (typeof item === 'object') metadataFormats(item, depth + 1, out);
  }
  return out;
}

/**
 * Build or merge a competition profile. The caller should provide evidence
 * (platform metadata/docs URL or a short excerpt) when the format was inferred.
 */
export function buildCompetitionProfile(input = {}, previous = null) {
  const old = previous && typeof previous === 'object' ? previous : {};
  const examples = unique([
    ...(Array.isArray(old.flagExamples) ? old.flagExamples : []),
    ...(Array.isArray(input.flagExamples) ? input.flagExamples : input.flagExample ? [input.flagExample] : []),
  ].map(value => typeof value === 'string' ? value : '').filter(Boolean));
  const patterns = [...(Array.isArray(old.patterns) ? old.patterns : [])];
  const declared = [
    ...(Array.isArray(old.declaredPatterns) ? old.declaredPatterns : []),
    ...(Array.isArray(input.flagPatterns) ? input.flagPatterns : input.flagPattern ? [input.flagPattern] : []),
    ...(input.flagFormat ? [input.flagFormat] : []),
  ];
  for (const pattern of declaredPatterns(declared)) {
    if (!patterns.some(row => row.pattern === pattern.pattern && row.flags === pattern.flags)) patterns.push(pattern);
  }
  for (const row of metadataFormats(input.challengeMetadata)) {
    const regex = fromFormat(row.value);
    if (regex && !patterns.some(item => item.pattern === regex.source && item.flags === regex.flags)) {
      patterns.push({pattern: regex.source, flags: regex.flags, source: row.source});
    }
  }
  const families = new Map();
  for (const example of examples) {
    const normalized = normalizeFlagCandidate(example);
    if (!normalized.ok) continue;
    const prefix = normalized.normalized.slice(0, normalized.normalized.indexOf('{'));
    families.set(prefix, (families.get(prefix) || 0) + 1);
  }
  for (const prefix of families.keys()) {
    const pattern = '^' + escapeRegExp(prefix) + '\\{' + GENERIC_BODY + '\\}$';
    if (!patterns.some(row => row.pattern === pattern)) {
      patterns.push({pattern, flags: 'i', source: 'flag_examples'});
    }
  }
  const attemptLimit = Number.isSafeInteger(input.attemptLimit) ? Math.max(1, Math.min(20, input.attemptLimit)) : Math.max(1, Math.min(20, Number(old.attemptLimit) || 3));
  const cleanEvidence = Array.isArray(input.evidence) ? input.evidence.filter(x => typeof x === 'string' && x.trim()).map(x => x.trim().slice(0, 4096)).slice(0, 32) : (old.evidence || []);
  const url = (value, key) => {
    if (value === undefined || value === null || value === '') return old[key] || null;
    try {
      const parsed = new URL(String(value));
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('invalid protocol');
      return parsed.toString();
    } catch {
      throw new Error('平台/文档 URL 无效：' + String(value));
    }
  };
  return {
    ...old,
    version: 1,
    name: String(input.name ?? old.name ?? '').slice(0, 200) || null,
    platformUrl: url(input.platformUrl, 'platformUrl'),
    apiUrl: url(input.apiUrl, 'apiUrl'),
    docsUrl: url(input.docsUrl, 'docsUrl'),
    flagExamples: examples.slice(-32),
    declaredPatterns: unique(declared.filter(x => typeof x === 'string')).slice(-32),
    patterns: patterns.slice(-32),
    attemptLimit,
    multiFlag: input.multiFlag === true || old.multiFlag === true,
    allowGeneric: input.allowGeneric === true || old.allowGeneric === true,
    allowRaw: input.allowRaw === true || old.allowRaw === true,
    discoveredFrom: String(input.discoveredFrom ?? old.discoveredFrom ?? '').slice(0, 120) || null,
    evidence: cleanEvidence,
    updatedAt: Date.now(),
  };
}

function patternMatches(pattern, candidate) {
  try { return new RegExp(pattern.pattern, pattern.flags || 'i').test(candidate); } catch { return false; }
}

export function candidateMatchesPatterns(patterns, candidate) {
  if (!Array.isArray(patterns) || !patterns.length) return false;
  return patterns.some(pattern => patternMatches(pattern, candidate));
}

/**
 * Check a concrete candidate against the profile and the per-challenge
 * submission history. A successful check does not submit and does not consume
 * an attempt; only a recorded platform outcome does.
 */
export function checkSubmissionCandidate({
  profile = {},
  candidate,
  challengeId,
  history = [],
  taskCompleted = false,
  platformComplete = false,
  totalFlags = null,
  correctFlags = null,
} = {}) {
  if (!challengeId || typeof challengeId !== 'string' || !challengeId.trim()) {
    return {allowed: false, code: 'CHALLENGE_ID_REQUIRED', reason: '提交检查必须指定 challengeId'};
  }
  if (taskCompleted || platformComplete || (Number.isSafeInteger(totalFlags) && Number.isSafeInteger(correctFlags) && totalFlags > 0 && correctFlags >= totalFlags)) {
    return {allowed: false, code: 'TASK_COMPLETED', reason: '该题已完成，禁止继续提交'};
  }
  let normalized;
  if (!extractFlagCandidates(String(candidate || '')).length && profile.allowRaw === true) {
    const raw = stripPresentation(candidate);
    if (!raw || raw.length < 4 || raw.length > 512 || BAD_CONTROL.test(raw) || /[\r\n]/.test(raw)) {
      return {allowed: false, code: 'INVALID_RAW_CANDIDATE', reason: '裸 flag 格式无效'};
    }
    normalized = {ok: true, normalized: raw, raw};
  } else {
    normalized = normalizeFlagCandidate(candidate);
  }
  if (!normalized.ok) return {allowed: false, ...normalized};

  const value = normalized.normalized;
  const patterns = Array.isArray(profile.patterns) ? profile.patterns : [];
  const matching = patterns.some(pattern => patternMatches(pattern, value));
  const formatCertainty = matching ? 'confirmed' : patterns.length ? 'mismatch' : 'generic_unknown';
  if (patterns.length && !matching) {
    return {
      allowed: false,
      code: 'FORMAT_MISMATCH',
      reason: '候选不符合已记录的比赛中 flag 格式',
      normalizedFlag: value,
      formatCertainty,
      patterns,
    };
  }
  if (!patterns.length && profile.allowGeneric !== true) {
    return {
      allowed: false,
      code: 'FORMAT_UNKNOWN',
      reason: '尚未发现该比赛 flag 格式；先从平台元数据/API/文档或公开信息确认，或显式允许 generic 检查',
      normalizedFlag: value,
      formatCertainty,
    };
  }

  const records = Array.isArray(history) ? history : [];
  const accepted = records.find(row => row?.outcome === 'accepted' && row.normalizedFlag === value);
  if (accepted) {
    return {allowed: false, code: 'DUPLICATE_ACCEPTED', reason: '同一 cid 下该 flag 已被平台接受，禁止重复提交', normalizedFlag: value, formatCertainty};
  }
  const rejected = records.find(row => row?.outcome === 'rejected' && row.normalizedFlag === value);
  if (rejected) {
    return {allowed: false, code: 'DUPLICATE_REJECTED', reason: '该字符串已被平台拒绝，禁止原样重试', normalizedFlag: value, formatCertainty};
  }
  const limit = Number.isSafeInteger(profile.attemptLimit) ? Math.max(1, Math.min(20, profile.attemptLimit)) : 3;
  const used = records.filter(row => ['accepted', 'rejected', 'submitted'].includes(row?.outcome) || row?.submitted === true).length;
  if (used >= limit) {
    return {
      allowed: false,
      code: 'ATTEMPT_LIMIT',
      reason: '该 cid 已达到比赛提交尝试上限',
      normalizedFlag: value,
      formatCertainty,
      attempts: {used, limit, remaining: 0},
    };
  }
  return {
    allowed: true,
    submitted: false,
    challengeId,
    normalizedFlag: value,
    formatCertainty,
    patternSource: matching ? patterns.find(pattern => patternMatches(pattern, value))?.source || null : null,
    attempts: {used, limit, remaining: Math.max(0, limit - used)},
    warnings: formatCertainty === 'generic_unknown' ? ['flag 格式尚未由平台/文档证据确认；不要把 generic 结构当成已证明格式'] : [],
    profile: {
      platformUrl: profile.platformUrl || null,
      docsUrl: profile.docsUrl || null,
      apiUrl: profile.apiUrl || null,
      discoveredFrom: profile.discoveredFrom || null,
    },
  };
}

export function isFlagCandidate(value) {
  const normalized = normalizeFlagCandidate(value);
  return normalized.ok && GENERIC_FLAG.test(normalized.normalized);
}

export function extractVerificationFlags(text, {patterns = [], limit = 16} = {}) {
  const candidates = extractFlagCandidates(text, {limit});
  if (Array.isArray(patterns) && patterns.length) return candidates.filter(candidate => candidateMatchesPatterns(patterns, candidate));
  return candidates;
}

export { GENERIC_FLAG, GENERIC_BODY, PLACEHOLDER };
