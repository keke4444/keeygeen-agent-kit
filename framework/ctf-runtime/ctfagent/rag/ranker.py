"""Agent RAG：简单排序器（先成功经验，再 workspace 高命中）"""
from __future__ import annotations
from typing import Iterable

from .schemas import RAGHit


_KIND_BOOST = {
    'successful_pattern': 0.20,
    'workspace_signal': 0.12,
    'failure_pattern': -0.08,
    'reference': 0.0,
}


def rank_hits(hits: Iterable[RAGHit]) -> list[RAGHit]:
    def score(hit: RAGHit) -> float:
        return float(hit.confidence) + _KIND_BOOST.get(hit.kind, 0.0)
    return sorted(list(hits), key=score, reverse=True)
