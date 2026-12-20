"""Agent RAG：本地经验 + workspace 文本检索"""
from __future__ import annotations
from pathlib import Path
from typing import Any
import json
import re

from ..memory.knowledge_store import KnowledgeStore
from .schemas import RAGHit
from .ranker import rank_hits
from .packer import pack_hits

# 历史答案形状（与 verification.py 的 _FLAG_RE 一致的宽松版）
_FLAG_RE = re.compile(r'[A-Za-z0-9_]+\{[^}\r\n]{2,200}\}')
_ANSWER_KEYS = ('flag', 'final_flag', 'answer', 'flag_value', 'verified_flag')


def strip_answers_from_hits(hits: list[dict[str, Any]],
                            placeholder: str = '<历史答案已剥离>') -> list[dict[str, Any]]:
    """剥离 RAG 命中里的历史答案 —— **检索层是唯一收口点，一处堵三条提示词路径**。

    实测证据（2026-09-28）：
      · 知识库 `knowledge_records.jsonl` 69 条里 **31 条含 flag**，
        字段分布 `final_flag` 31 / `summary` 3（内联）/ `metadata` 1；
      · `_workspace_hits` 会扫当前题目录的 .md/.json/.py，并按**被 boost 的 'flag' 关键词**
        优先挑命中行作 evidence —— 而 wp.md / result.json / challenge.json 里就写着 flag；
      · 这些 hit 有**三条**进提示词的路径：
          1. `llm/client.py` plan_tools(): `rag_section = json.dumps(rag_hits)[:3000]` 直接拼进 prompt；
          2. `pm_agent._inject_rag_hits()` → 黑板 → 自主循环的 board 段；
          3. `solvers/base.rag_summary()` → 文本化后注入。
    模型卡壳时看到提示词里现成的、格式合法的 flag，正是"假 flag"的诱导来源，
    故在 retrieve() 出口统一剥离。
    """
    out: list[dict[str, Any]] = []
    for h in hits or []:
        if not isinstance(h, dict):
            continue
        item = {k: v for k, v in h.items() if k not in _ANSWER_KEYS}
        for k in ('summary', 'title', 'evidence', 'tool_hints', 'metadata'):
            v = item.get(k)
            if isinstance(v, str):
                item[k] = _FLAG_RE.sub(placeholder, v)
            elif isinstance(v, list):
                item[k] = [(_FLAG_RE.sub(placeholder, x) if isinstance(x, str) else x) for x in v]
            elif isinstance(v, dict):
                item[k] = {kk: (_FLAG_RE.sub(placeholder, vv) if isinstance(vv, str) else vv)
                           for kk, vv in v.items()}
        out.append(item)
    return out


class RAGRetriever:
    def __init__(self, root: Path):
        self.root = Path(root)
        self.knowledge = KnowledgeStore(self.root / '.ctfagent_knowledge')

    def retrieve(self, *, challenge: dict[str, Any], work_dir: Path, limit: int = 8) -> list[dict[str, Any]]:
        hits: list[RAGHit] = []
        hits.extend(self._knowledge_hits(challenge))
        hits.extend(self._workspace_hits(challenge, Path(work_dir)))
        ranked = rank_hits(hits)
        # 出口统一收口：无论来自知识库还是 workspace，历史答案都不许带出去
        return strip_answers_from_hits(pack_hits(ranked, limit=limit))

    def _knowledge_hits(self, challenge: dict[str, Any]) -> list[RAGHit]:
        category = challenge.get('category', '') or ''
        name = challenge.get('name', '') or ''
        keywords = self._keywords(challenge)
        # 关键词召回：优先保留同 category 命中；再补特征词命中的跨类经验，
        # 让「手法相似但分类不同」的历史解题也能检索到（复杂题跨类共性远高于表面分类）。
        records = self.knowledge.query(category=category, limit=6, keywords=keywords)
        if name:
            named = self.knowledge.query(category=category, challenge_name=name, limit=3)
            for r in named:
                if r not in records:
                    records.insert(0, r)
        out: list[RAGHit] = []
        for r in records[:8]:
            outcome = r.get('outcome_type', 'reference')
            tools = list(r.get('tool_sequences', []) or [])[:8]
            patterns = list(r.get('successful_patterns', []) or r.get('failed_patterns', []) or [])[:3]
            summary = r.get('summary', '') or '无摘要'
            out.append(RAGHit(
                source='knowledge_records',
                title=f"{r.get('challenge_name','unknown')} / {outcome}",
                summary=summary,
                evidence=patterns,
                tool_hints=tools,
                confidence=0.75 if outcome == 'success' else 0.35,
                kind='successful_pattern' if outcome == 'success' else 'failure_pattern',
                metadata={'category': r.get('category', ''), 'created_at': r.get('created_at', '')},
            ))
        return out

    def _workspace_hits(self, challenge: dict[str, Any], work_dir: Path) -> list[RAGHit]:
        keywords = self._keywords(challenge)
        candidates = []
        text_files = list(work_dir.rglob('*.txt')) + list(work_dir.rglob('*.md')) + list(work_dir.rglob('*.json')) + list(work_dir.rglob('*.py'))
        for path in text_files[:80]:
            try:
                text = path.read_text(encoding='utf-8', errors='replace')
            except Exception:
                continue
            lines = text.splitlines()
            matched = []
            score = 0
            for line in lines:
                low = line.lower()
                for kw in keywords:
                    if kw and kw in low:
                        matched.append(line.strip())
                        score += 1
                        break
            if matched:
                candidates.append((score, path, matched[:5]))
        candidates.sort(key=lambda x: x[0], reverse=True)
        out: list[RAGHit] = []
        for score, path, matched in candidates[:8]:
            out.append(RAGHit(
                source='workspace',
                title=str(path.relative_to(work_dir)),
                summary='命中当前题目录文本线索，可优先复核。',
                evidence=matched,
                tool_hints=self._infer_tools_from_text('\n'.join(matched)),
                confidence=min(0.9, 0.35 + score * 0.08),
                kind='workspace_signal',
                metadata={'path': str(path)},
            ))
        return out

    def _keywords(self, challenge: dict[str, Any]) -> list[str]:
        raw = ' '.join([
            str(challenge.get('name', '') or ''),
            str(challenge.get('category', '') or ''),
            str(challenge.get('description', '') or ''),
        ]).lower()
        kws = set(re.findall(r'[a-z0-9_\-]{3,}', raw))
        boosted = ['flag', 'http', 'https', 'qr', 'base64', 'hex', 'rsa', 'jwt', 'pcap', 'elf', 'libc', 'cookie']
        kws.update(boosted)
        return sorted(kws)

    def _infer_tools_from_text(self, text: str) -> list[str]:
        low = text.lower()
        hints = []
        if 'http' in low or 'cookie' in low:
            hints.append('http_recon')
        if 'qr' in low:
            hints.append('qr_decode')
        if 'base64' in low or 'hex' in low or '%' in low:
            hints.append('base_decode')
        if 'elf' in low or 'libc' in low:
            hints.append('strings')
            hints.append('checksec')
        return hints
