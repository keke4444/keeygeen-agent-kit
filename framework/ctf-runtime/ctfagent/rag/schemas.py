"""Agent RAG：检索结果结构"""
from __future__ import annotations
from dataclasses import dataclass, asdict, field
from typing import Any


@dataclass
class RAGHit:
    source: str
    title: str
    summary: str
    evidence: list[str] = field(default_factory=list)
    tool_hints: list[str] = field(default_factory=list)
    confidence: float = 0.5
    kind: str = 'reference'
    metadata: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)
