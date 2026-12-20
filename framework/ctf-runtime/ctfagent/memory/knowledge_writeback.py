"""后台写回：把 solve 结果沉淀到 knowledge store"""
from __future__ import annotations
from pathlib import Path
from typing import Any
from .knowledge_store import KnowledgeStore


class KnowledgeWriteback:
    def __init__(self, root: Path):
        self.store = KnowledgeStore(root)

    def write(self, *, challenge: dict[str, Any], payload: dict[str, Any]) -> None:
        record = self.store.create_record(challenge=challenge, payload=payload)
        self.store.append(record)
