"""Schemas for the RAG Learning Agent."""
from __future__ import annotations

from dataclasses import dataclass, asdict, field
from datetime import datetime
from typing import Any
import uuid


@dataclass
class LearningRecord:
    record_id: str
    created_at: str
    kind: str                    # ctf_pattern / success_pattern / failure_pattern / reference
    source: str                  # url / file / directory / solve_result
    source_uri: str
    category: str = ''
    title: str = ''
    summary: str = ''
    summary_for_agent: str = ''
    fingerprints: list[str] = field(default_factory=list)
    attack_chain: list[str] = field(default_factory=list)
    tool_sequence: list[str] = field(default_factory=list)
    success_conditions: list[str] = field(default_factory=list)
    failure_modes: list[str] = field(default_factory=list)
    review_rules: list[str] = field(default_factory=list)
    evidence: list[str] = field(default_factory=list)
    raw_excerpt: str = ''
    metadata: dict[str, Any] = field(default_factory=dict)

    @classmethod
    def new(cls, **kwargs) -> 'LearningRecord':
        return cls(
            record_id=str(uuid.uuid4()),
            created_at=datetime.now().isoformat(),
            **kwargs,
        )

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)
