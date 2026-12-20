"""知识网关：本地经验优先，后续可接外部 writeup 库"""
from __future__ import annotations
from pathlib import Path
from typing import Any
from .knowledge_store import KnowledgeStore


class KnowledgeGateway:
    def __init__(self, root: Path):
        self.store = KnowledgeStore(root)

    def recall(self, challenge: dict[str, Any], limit: int = 5) -> list[dict[str, Any]]:
        return self.store.query(
            category=challenge.get('category', ''),
            challenge_name=challenge.get('name', ''),
            limit=limit,
        )
