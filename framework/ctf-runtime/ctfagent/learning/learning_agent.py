"""RAG Learning Agent: ingest, understand, summarize, and store CTF knowledge."""
from __future__ import annotations

from pathlib import Path
from typing import Any

from .ingestion import Ingestor
from .summarizer import LearningSummarizer
from .store import LearningStore
from .schemas import LearningRecord


class RAGLearningAgent:
    def __init__(self, *, root: Path, llm=None):
        self.root = Path(root)
        self.store = LearningStore(self.root / '.ctfagent_knowledge')
        self.ingestor = Ingestor()
        self.summarizer = LearningSummarizer(llm=llm)

    def learn_path(self, path: Path, *, max_files: int = 80) -> list[dict[str, Any]]:
        items = self.ingestor.ingest_path(Path(path), max_files=max_files)
        return self._learn_items(items)

    def learn_text(self, text: str, *, source_uri: str = 'manual', title: str = '') -> list[dict[str, Any]]:
        items = self.ingestor.ingest_text(text, source_uri=source_uri, title=title)
        return self._learn_items(items)

    def learn_solve_result(self, *, challenge: dict[str, Any], payload: dict[str, Any]) -> dict[str, Any]:
        items = self.ingestor.ingest_solve_result(challenge=challenge, payload=payload)
        records = self._learn_items(items)
        return records[0] if records else {}

    def _learn_items(self, items: list[dict[str, Any]]) -> list[dict[str, Any]]:
        out = []
        for item in items:
            if not (item.get('text') or '').strip():
                continue
            record = self.summarizer.summarize(item)
            self.store.append(record)
            out.append(record.to_dict())
        return out

    def list_records(self, *, kind: str = '', category: str = '', limit: int = 100) -> list[dict[str, Any]]:
        return self.store.list_records(kind=kind, category=category, limit=limit)

    def stats(self) -> dict[str, Any]:
        return self.store.stats()
