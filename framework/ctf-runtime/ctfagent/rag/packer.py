"""Agent RAG：把命中结果压缩成适合 blackboard / prompt 的片段"""
from __future__ import annotations
from typing import Iterable

from .schemas import RAGHit


def pack_hits(hits: Iterable[RAGHit], limit: int = 8) -> list[dict]:
    out = []
    for hit in list(hits)[:limit]:
        out.append({
            'source': hit.source,
            'title': hit.title,
            'summary': hit.summary[:300],
            'evidence': hit.evidence[:3],
            'tool_hints': hit.tool_hints[:6],
            'confidence': hit.confidence,
            'kind': hit.kind,
            'metadata': hit.metadata,
        })
    return out
