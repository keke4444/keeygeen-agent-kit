"""Persistent store for learned CTF knowledge."""
from __future__ import annotations

from pathlib import Path
from typing import Any
import json

from .schemas import LearningRecord


class LearningStore:
    def __init__(self, root: Path):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        self.path = self.root / 'learning_records.jsonl'

    def append(self, record: LearningRecord) -> None:
        with self.path.open('a', encoding='utf-8') as f:
            f.write(json.dumps(record.to_dict(), ensure_ascii=False) + '\n')

    def list_records(self, *, kind: str = '', category: str = '', limit: int = 100) -> list[dict[str, Any]]:
        if not self.path.exists():
            return []
        rows: list[dict[str, Any]] = []
        with self.path.open('r', encoding='utf-8', errors='replace') as f:
            for line in f:
                try:
                    item = json.loads(line)
                except Exception:
                    continue
                if kind and item.get('kind') != kind:
                    continue
                if category and item.get('category') != category:
                    continue
                rows.append(item)
        return rows[-limit:][::-1]

    def stats(self) -> dict[str, Any]:
        rows = self.list_records(limit=100000)
        by_kind: dict[str, int] = {}
        by_category: dict[str, int] = {}
        for row in rows:
            by_kind[row.get('kind', 'unknown')] = by_kind.get(row.get('kind', 'unknown'), 0) + 1
            by_category[row.get('category', 'unknown') or 'unknown'] = by_category.get(row.get('category', 'unknown') or 'unknown', 0) + 1
        return {'total': len(rows), 'by_kind': by_kind, 'by_category': by_category}
