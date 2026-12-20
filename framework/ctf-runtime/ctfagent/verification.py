"""候选 flag 的集中采纳与验证（Stage 0/1 核心）。

## 设计说明（先读这段再看调用点）

本模块把三件此前被混为一谈的事拆开：

| 概念 | 含义 | 谁来定 |
|------|------|--------|
| `format_ok` | 字符串像不像 flag（格式/低熵/坏词/控制字符） | `review.validate_flag_candidate`（纯格式，保持不变） |
| `submit_eligible` | **是否允许提交**候选 | 格式通过 + 来源审核（沿用原"图像来源可疑需≥2次确认"闸门） |
| `verified` | **答案是否已被可靠渠道确认** | 只有平台接受或本地判题器确认 |

关键约束：**`submit_eligible` 与 `verified` 互不蕴含**。
- 旧的 `flag_verified` 语义其实是"图像来源不可疑"（= 现在的 `submit_eligible`），
  却被当成"已验证"用作 `ch.solved` 的依据与提交前提。这里明确拆开：
  提交前提用 `submit_eligible`，`solved` 用 `verified`。
- **没有任何路径能凭"格式通过"把答案升级为 `verified`。**

## 两组正交状态（不塞进同一个互斥字段）

运行状态 `run_status`：`run_completed` / `self_check_completed` / `run_error`
解题状态 `solve_status`：`no_candidate` / `has_candidate` / `verified`

## 候选来源 `origin`（决定能否作为本题候选）

| origin | 含义 | 能否成为候选 |
|--------|------|--------------|
| `this_run` | 本次运行中工具真实产出 / 模型基于本次证据提出 | ✅ |
| `replay` | Hermes 方法卡重放，在**本题**上重新执行得到 | ✅（仅候选，不因此验证） |
| `cache` | 从 checkpoint / result.json 恢复 | ✅（仅候选，绝不继承 verified） |
| `injected` | 来自注入上下文（方法卡历史答案 / RAG 历史答案） | ❌ 直接拒 |

模型自报的 flag（planner / analyzer）不是天然可信：只有当该字符串**出现在本次运行
累积的工具证据**里才记为 `this_run`，否则记为 `injected`。注意判定基准是**累积证据**，
不是"本步输出"——跨步引用前几步真实读到的 flag 必须仍然成立。

## 身份 `identity`

平台题号必须带平台来源；`instance.url` 可能被复用，必须与题名/附件指纹组合；
本地题**不得使用固定的 `L001`**。构造顺序见 `challenge_identity()`。
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import uuid
from dataclasses import asdict, dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any

from .review import validate_flag_candidate

# 与 orchestrator/autonomous_loop.py 的 FLAG_RE 同模式（用于注入面剥离/兜底遮蔽）
_FLAG_RE = re.compile(r'[A-Za-z0-9_]+\{[^}\r\n]{2,200}\}')

# ── 运行状态（互斥，反映"跑得怎么样"）───────────────────────────────────────
RUN_COMPLETED = 'run_completed'
RUN_SELF_CHECK = 'self_check_completed'
RUN_ERROR = 'run_error'
RUN_STATUSES = (RUN_COMPLETED, RUN_SELF_CHECK, RUN_ERROR)

# ── 解题状态（互斥，反映"答案这一维"）──────────────────────────────────────
SOLVE_NO_CANDIDATE = 'no_candidate'
SOLVE_HAS_CANDIDATE = 'has_candidate'
SOLVE_VERIFIED = 'verified'
SOLVE_STATUSES = (SOLVE_NO_CANDIDATE, SOLVE_HAS_CANDIDATE, SOLVE_VERIFIED)

# ── 提交结果（拒绝/超时/网络错误必须分开记）────────────────────────────────
SUBMIT_ACCEPTED = 'accepted'
SUBMIT_REJECTED = 'rejected'
SUBMIT_TIMEOUT = 'timeout'
SUBMIT_NETWORK_ERROR = 'network_error'
SUBMIT_ERROR = 'error'
SUBMIT_SKIPPED = 'skipped'

# ── 来源 ───────────────────────────────────────────────────────────────────
ORIGIN_THIS_RUN = 'this_run'
ORIGIN_REPLAY = 'replay'
ORIGIN_CACHE = 'cache'
ORIGIN_INJECTED = 'injected'

# 只有这些来源能成为本题候选
_CANDIDATE_ORIGINS = (ORIGIN_THIS_RUN, ORIGIN_REPLAY, ORIGIN_CACHE)


def now_iso() -> str:
    return datetime.now().isoformat()


def new_run_id() -> str:
    return uuid.uuid4().hex[:12]


# ── 题目身份 ───────────────────────────────────────────────────────────────

def attachments_fingerprint(files: Any) -> str:
    """附件指纹：文件名 + 大小 + 内容 sha256 前 16 位，排序后取整体 sha256。

    内容为空/读不到时退化为 文件名+大小，仍然比"只比题名"稳定。
    `files` 既接受 [{name,local}] 也接受路径列表。
    """
    items: list[str] = []
    for f in files or []:
        path: Path | None = None
        name = ''
        if isinstance(f, dict):
            name = str(f.get('name') or '')
            raw = f.get('local') or f.get('path') or ''
            path = Path(str(raw)) if raw else None
        else:
            path = Path(str(f))
            name = path.name
        size = -1
        digest = ''
        if path is not None:
            try:
                if path.is_file():
                    size = path.stat().st_size
                    h = hashlib.sha256()
                    with path.open('rb') as fh:
                        for chunk in iter(lambda: fh.read(1 << 20), b''):
                            h.update(chunk)
                    digest = h.hexdigest()[:16]
                else:
                    # 目录：用相对路径清单当指纹（不递归读内容）
                    names = sorted(p.name for p in path.rglob('*') if p.is_file())[:500]
                    digest = hashlib.sha256('\n'.join(names).encode()).hexdigest()[:16]
                    size = len(names)
            except OSError:
                pass
        items.append(f'{name}|{size}|{digest}')
    if not items:
        return 'noattachments'
    return hashlib.sha256('\n'.join(sorted(items)).encode()).hexdigest()[:16]


def challenge_identity(challenge: dict[str, Any], meta: dict[str, Any] | None = None) -> str:
    """稳定的题目身份。

    优先级：
      1. 平台题号（带平台来源）——最可靠，形如 ``ctfd:1234``
      2. `instance.url`（可能与题名/附件指纹组合）——URL 可能复用，不单独保证身份
      3. 本地题：``local:<题名>#<附件指纹>``——**不使用固定的 L001**
    """
    ch = challenge or {}
    meta = meta or {}
    platform = str(meta.get('platform') or ch.get('platform') or '').strip().lower()
    cid = str(ch.get('id') or '').strip()
    name = str(ch.get('name') or '').strip()
    cat = str(ch.get('category') or '').strip()
    fp = attachments_fingerprint(ch.get('files'))
    inst = ch.get('instance') if isinstance(ch.get('instance'), dict) else {}
    url = str((inst or {}).get('url') or '').strip()

    # 平台题号：必须是真正来自平台的 id，且本地题用的 'L001' 这类占位不算
    local_like = (not platform) or platform in ('local', 'local-workbench', 'console')
    if cid and not local_like and not cid.upper().startswith('L'):
        return f'{platform or "platform"}:{cid}'

    if url:
        # URL 可能复用：带上题名与附件指纹，避免同 URL 不同题互串
        u = hashlib.sha256(url.encode()).hexdigest()[:12]
        return f'instance:{u}:{cat}:{name}#{fp}'

    if name:
        return f'local:{cat}:{name}#{fp}'
    return f'unknown:{cat}#{fp}'


# ── 候选／验证记录 ──────────────────────────────────────────────────────────

@dataclass
class Candidate:
    flag: str
    identity: str
    run_id: str
    source: str                      # tool 名 / planner / analyzer / deterministic / helper / hermes_replay / cache
    origin: str                      # this_run | replay | cache | injected
    evidence: str = ''               # 触发该候选的原始片段（截断）
    format_ok: bool = False
    submit_eligible: bool = False
    suspicious: bool = False
    review: dict[str, Any] = field(default_factory=dict)
    accepted_as_candidate: bool = False
    reject_reason: str = ''
    created_at: str = field(default_factory=now_iso)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class VerificationRecord:
    identity: str
    run_id: str
    flag: str
    method: str                      # platform | local_judge
    outcome: str                     # accepted | rejected | timeout | network_error | error
    detail: str = ''
    at: str = field(default_factory=now_iso)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


class VerificationLedger:
    """把候选与验证记录按題目落盘，供审计与"不继承虚假成功"判定。"""

    def __init__(self, work_dir: Path | str | None) -> None:
        self.work_dir = Path(work_dir) if work_dir else None

    @property
    def path(self) -> Path | None:
        if self.work_dir is None:
            return None
        return self.work_dir / 'solve' / 'verification.jsonl'

    def append(self, kind: str, payload: dict[str, Any]) -> None:
        p = self.path
        if p is None:
            return
        try:
            p.parent.mkdir(parents=True, exist_ok=True)
            with p.open('a', encoding='utf-8') as fh:
                fh.write(json.dumps({'kind': kind, **payload}, ensure_ascii=False) + '\n')
        except OSError:
            pass

    def verified_flags(self) -> dict[str, VerificationRecord]:
        """只返回**有可靠验证记录且 accepted** 的 flag。用于检查点恢复。"""
        out: dict[str, VerificationRecord] = {}
        p = self.path
        if p is None or not p.is_file():
            return out
        try:
            for line in p.read_text(encoding='utf-8', errors='ignore').splitlines():
                try:
                    item = json.loads(line)
                except ValueError:
                    continue
                if item.get('kind') != 'verification':
                    continue
                if item.get('method') not in ('platform', 'platform_submit', 'local_judge') or item.get('outcome') != SUBMIT_ACCEPTED:
                    continue
                flag = str(item.get('flag') or '')
                if flag:
                    out[flag] = VerificationRecord(
                        identity=str(item.get('identity') or ''),
                        run_id=str(item.get('run_id') or ''),
                        flag=flag,
                        method=str(item.get('method') or ''),
                        outcome=SUBMIT_ACCEPTED,
                        detail=str(item.get('detail') or ''),
                        at=str(item.get('at') or ''),
                    )
        except OSError:
            pass
        return out


# ── 集中入口 ───────────────────────────────────────────────────────────────

def propose_candidate(
    *,
    challenge: dict[str, Any],
    flag: str,
    source: str,
    run_id: str = '',
    evidence: str = '',
    origin: str = ORIGIN_THIS_RUN,
    source_kind: str = 'text',
    challenge_meta: dict[str, Any] | None = None,
    ledger: VerificationLedger | None = None,
    accumulated_evidence: str | None = None,
) -> Candidate:
    """唯一的候选采纳入口。**不设置 verified**——那是 `record_verification` 的事。

    参数 `accumulated_evidence`：本次运行累积的工具证据文本。当 `origin='this_run'`
    且 `source` 是模型自报（planner/analyzer）时，用它与 flag 做交叉核对；
    缺失则视为 `injected`。工具输出本身作为来源时可不传（证据就是它自己）。
    """
    identity = challenge_identity(challenge, challenge_meta)
    cand = Candidate(
        flag=str(flag or '').strip(),
        identity=identity,
        run_id=run_id or '',
        source=str(source or ''),
        origin=str(origin or ORIGIN_THIS_RUN),
        evidence=str(evidence or '')[:2000],
    )

    if not cand.flag:
        cand.reject_reason = 'empty_flag'
        _log(ledger, cand)
        return cand

    # 模型自报的候选：必须能在本次累积工具证据里找到，否则视为注入上下文里抄来的
    model_reported = cand.source in ('planner', 'analyzer')
    if cand.origin == ORIGIN_THIS_RUN and model_reported:
        hay = accumulated_evidence or ''
        if not hay or cand.flag not in hay:
            cand.origin = ORIGIN_INJECTED
            cand.reject_reason = 'not_in_this_run_evidence'

    if cand.origin == ORIGIN_INJECTED:
        cand.reject_reason = cand.reject_reason or 'injected_context'
        _log(ledger, cand)
        return cand

    if cand.origin not in _CANDIDATE_ORIGINS:
        cand.reject_reason = f'unknown_origin:{cand.origin}'
        _log(ledger, cand)
        return cand

    review = validate_flag_candidate(cand.flag, challenge, source=source_kind)
    cand.review = review
    cand.format_ok = bool(review.get('ok'))
    if not cand.format_ok:
        cand.reject_reason = str(review.get('reason') or 'format_rejected')
        _log(ledger, cand)
        return cand

    cand.suspicious = bool(review.get('suspicious'))
    # 提交资格 = 格式通过 + 来源审核（沿用原图像可疑闸门）；与"已验证"无关
    cand.submit_eligible = cand.format_ok and not cand.suspicious
    cand.accepted_as_candidate = True
    _log(ledger, cand)
    return cand


def record_verification(
    *,
    candidate: Candidate,
    method: str,
    outcome: str,
    detail: str = '',
    ledger: VerificationLedger | None = None,
) -> VerificationRecord:
    """记录一次验证结果。**只有 outcome=accepted 才算已验证。**"""
    rec = VerificationRecord(
        identity=candidate.identity,
        run_id=candidate.run_id,
        flag=candidate.flag,
        method=str(method or ''),
        outcome=str(outcome or SUBMIT_ERROR),
        detail=str(detail or '')[:500],
    )
    if ledger is not None:
        ledger.append('verification', rec.to_dict())
    return rec


def is_verified(records: list[VerificationRecord] | None) -> VerificationRecord | None:
    """从一组验证记录里挑出真正 accepted 的那条。"""
    for r in records or []:
        if r.outcome == SUBMIT_ACCEPTED and r.method in ('platform', 'platform_submit', 'local_judge'):
            return r
    return None


def solve_status_for(candidate: "Candidate | dict | None", verified: VerificationRecord | None) -> str:
    if verified is not None:
        return SOLVE_VERIFIED
    if isinstance(candidate, dict):
        ok = bool(candidate.get('accepted_as_candidate'))
    else:
        ok = bool(candidate is not None and candidate.accepted_as_candidate)
    return SOLVE_HAS_CANDIDATE if ok else SOLVE_NO_CANDIDATE


def classify_run(*, self_check: bool = False, error: str = '') -> str:
    """运行状态：自检完成 / 运行出错 / 运行完成——与解没解出无关。"""
    if error:
        return RUN_ERROR
    if self_check:
        return RUN_SELF_CHECK
    return RUN_COMPLETED


def classify_submit_result(result: Any) -> tuple[str, str]:
    """把平台 submit 的返回归一成 (outcome, detail)。

    拒绝 / 超时 / 网络错误必须分开：不能都算失败，也不能都算成功。
    """
    if not isinstance(result, dict):
        return SUBMIT_ERROR, str(result)[:300]
    if result.get('skipped'):
        return SUBMIT_SKIPPED, str(result.get('skipped'))[:300]
    detail = json.dumps(result, ensure_ascii=False)[:300]
    status = result.get('status')
    if isinstance(status, int):
        if 200 <= status < 300:
            return (SUBMIT_ACCEPTED if _accepted_body(result) else SUBMIT_REJECTED), detail
        if status in (408, 504):
            return SUBMIT_TIMEOUT, detail
        if status >= 500:
            return SUBMIT_NETWORK_ERROR, detail
        return SUBMIT_REJECTED, detail
    positive = {'correct', 'accepted', 'solved', 'success', 'already_solved'}
    if result.get('ok') is not False and (str(status or '').lower() in positive or result.get('correct') is True or result.get('accepted') is True):
        return SUBMIT_ACCEPTED, detail
    if result.get('ok') is False:
        return SUBMIT_REJECTED, detail
    if result.get('error'):
        text = str(result.get('error')).lower()
        if 'timeout' in text or 'timed out' in text:
            return SUBMIT_TIMEOUT, detail
        if 'connection' in text or 'network' in text or 'resolve' in text:
            return SUBMIT_NETWORK_ERROR, detail
    return SUBMIT_ERROR, detail


def _accepted_body(result: dict[str, Any]) -> bool:
    """CTFd 常见形态：{'status':200,'data':{'status':'correct'|'incorrect'|...}}。

    注意先判否定再判肯定：'incorrect' 里含子串 'correct'，顺序写反就会把
    错误答案当 accepted（自检实测踩到过）。
    """
    data = result.get('data')
    if isinstance(data, dict):
        raw = str(data.get('status') or data.get('message') or '').strip().lower()
        if raw:
            if any(t in raw for t in ('incorrect', 'wrong', 'invalid', 'failed', 'fail', 'error')):
                return False
            if raw in ('correct', 'accepted', 'solved', 'success', 'already_solved'):
                return True
            return False
    return bool(result.get('correct') is True or result.get('accepted') is True)


def _log(ledger: VerificationLedger | None, cand: Candidate) -> None:
    if ledger is not None:
        ledger.append('candidate', cand.to_dict())


# ── Stage 1：注入面剥离历史答案（结构化优先）────────────────────────────────

def strip_flags_from_value(value: Any, placeholder: str = '<历史答案已剥离>') -> Any:
    """结构化剥离：把任意结构里的 flag 形状字符串替换成占位符。

    优先用字段级剥离（见 `strip_answer_fields`），这个作为兜底。
    正则与 orchestrator/autonomous_loop.py 的 FLAG_RE 保持一致（不做跨模块导入，
    避免 verification ← autonomous_loop 的循环依赖）。
    """
    if isinstance(value, str):
        return _FLAG_RE.sub(placeholder, value)
    if isinstance(value, dict):
        return {k: strip_flags_from_value(v, placeholder) for k, v in value.items()}
    if isinstance(value, list):
        return [strip_flags_from_value(v, placeholder) for v in value]
    return value


ANSWER_FIELDS = ('flag', 'final_flag', 'answer', 'flag_value', 'verified_flag')


def strip_answer_fields(cards: list[dict[str, Any]] | None) -> list[dict[str, Any]]:
    """从方法卡/RAG 记录里**按字段**剥离历史答案，保留方法与计划序列。"""
    out: list[dict[str, Any]] = []
    for c in cards or []:
        if not isinstance(c, dict):
            continue
        item = dict(c)
        for f in ANSWER_FIELDS:
            if f in item:
                item.pop(f, None)
        # 摘要/证据里若嵌了 flag 形状文本，做兜底遮蔽
        for f in ('summary', 'evidence', 'tool_hints', 'steps'):
            if f in item:
                item[f] = strip_flags_from_value(item[f])
        out.append(item)
    return out


# Final answer gate used by every solver path and by task restoration.
def verified_for(work_dir, challenge, flag, run_id=''):
    if not flag or not validate_flag_candidate(flag, challenge).get('ok'):
        return None
    record = VerificationLedger(work_dir).verified_flags().get(flag)
    if record is None or record.identity != challenge_identity(challenge):
        return None
    if run_id and record.run_id != run_id:
        return None
    return record


def finalize_payload(*, work_dir, challenge, payload, run_id='', persist=True):
    """A tool-sourced candidate is useful, but only a judge receipt makes it solved."""
    from .execution_context import current_run_id
    p = dict(payload or {})
    run_id = run_id or str(p.get('run_id') or current_run_id() or new_run_id())
    refs = []
    texts = []
    def collect(value, prefix='result'):
        if not isinstance(value, dict):
            return
        for n, step in enumerate(value.get('steps_run') or []):
            if not isinstance(step, dict):
                continue
            title = str(step.get('title') or '')
            if any(t in title.lower() for t in ('llm_analysis', 'planner', 'rag_hit')):
                continue
            raw = str(step.get('output') or '')
            path = Path(str(step.get('raw_path') or ''))
            if step.get('raw_path') and path.is_file() and path.resolve().is_relative_to(Path(work_dir).resolve()):
                raw_bytes = path.read_bytes()
                if not step.get('sha256') or hashlib.sha256(raw_bytes).hexdigest() == step['sha256']:
                    raw = raw_bytes.decode('utf-8', 'replace')
            # Legacy autonomous records mix proposed code and real observation.
            if raw.startswith('thought='):
                marker = '\nobservation='
                raw = raw.split(marker, 1)[1] if marker in raw else ''
            if raw:
                texts.append(raw)
                refs.append({'kind': 'tool_output', 'ref': prefix + '.steps_run['+str(n)+']',
                             'tool': title, 'run_id': run_id,
                             'sha256': hashlib.sha256(raw.encode()).hexdigest(),
                             'path': str(step.get('raw_path') or '')})
        for n, collaborator in enumerate(value.get('collaborators') or []):
            if isinstance(collaborator, dict):
                collect(collaborator.get('result'), prefix+'.collaborators['+str(n)+'].result')
        for key in ('hermes_replay', 'autonomous'):
            collect(value.get(key), prefix+'.'+key)
    collect(p)
    # Helpers may keep their tool output outside steps_run; cite only structured raw evidence.
    helper = p.get('helper')
    if isinstance(helper, dict):
        collect(helper, 'result.helper')
    flag = str(p.get('flag') or p.get('candidate_flag') or (p.get('candidate') or {}).get('flag') or '').strip()
    ledger = VerificationLedger(work_dir) if persist else None
    haystack = '\n'.join(texts)
    evidence = next((t for t in texts if flag and flag in t), '')
    cand = propose_candidate(challenge=challenge, flag=flag, source='final_gate', run_id=run_id,
                             evidence=evidence, origin=ORIGIN_THIS_RUN, ledger=None)
    if flag and cand.accepted_as_candidate and flag not in haystack:
        cand.accepted_as_candidate = False
        cand.submit_eligible = False
        cand.reject_reason = 'no_tool_evidence_for_candidate'
    receipt = verified_for(work_dir, challenge, flag, run_id)
    if ledger:
        ledger.append('candidate', {**cand.to_dict(), 'evidence_refs': refs if evidence else []})
    p.update(run_id=run_id, candidate=cand.to_dict(), evidence_refs=refs,
             candidate_flag=flag, submit_eligible=cand.submit_eligible,
             flag_verified=receipt is not None, success=receipt is not None,
             solve_status=SOLVE_VERIFIED if receipt else SOLVE_HAS_CANDIDATE if cand.accepted_as_candidate else SOLVE_NO_CANDIDATE,
             run_status=classify_run(error=str(p.get('error') or '')))
    if not cand.accepted_as_candidate and receipt is None:
        p['flag'] = ''
    if receipt:
        p['verification'] = receipt.to_dict()
    if ledger:
        ledger.append('run', {k: p[k] for k in ('run_id','run_status','solve_status','flag_verified','evidence_refs')})
    return p
