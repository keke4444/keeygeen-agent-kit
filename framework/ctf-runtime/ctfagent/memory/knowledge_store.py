"""结构化知识记录（精简版，适配当前 CTF Agent）"""
from __future__ import annotations
from dataclasses import dataclass, asdict, field
from datetime import datetime
from pathlib import Path
from typing import Any
import json
import threading
import uuid


@dataclass
class KnowledgeRecord:
    record_id: str
    created_at: str
    challenge_name: str
    category: str
    scope_key: str
    outcome_type: str            # success / failure / partial
    summary: str = ''
    final_flag: str = ''
    successful_patterns: list[str] = field(default_factory=list)
    failed_patterns: list[str] = field(default_factory=list)
    tool_sequences: list[str] = field(default_factory=list)
    artifacts: list[str] = field(default_factory=list)
    metadata: dict[str, Any] = field(default_factory=dict)


class KnowledgeStore:
    def __init__(self, root: Path):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        self.path = self.root / 'knowledge_records.jsonl'
        # 多线程安全：并发解题多题同时写回知识库，追加写必须互斥
        self._lock = threading.Lock()

    def append(self, record: KnowledgeRecord) -> None:
        with self._lock:
            with self.path.open('a', encoding='utf-8') as f:
                f.write(json.dumps(asdict(record), ensure_ascii=False) + '\n')

    def create_record(self, *, challenge: dict[str, Any], payload: dict[str, Any]) -> KnowledgeRecord:
        steps = payload.get('steps_run', []) or []
        tool_sequences = [s.get('title', '') for s in steps if s.get('title')]
        successful_patterns = []
        failed_patterns = []
        verified = payload.get('solve_status') == 'verified' and bool(payload.get('flag_verified'))
        if verified:
            successful_patterns.append(' -> '.join(tool_sequences[:12]))
        else:
            failed_patterns.append(' -> '.join(tool_sequences[:12]))
        return KnowledgeRecord(
            record_id=str(uuid.uuid4()),
            created_at=datetime.now().isoformat(),
            challenge_name=challenge.get('name', ''),
            category=challenge.get('category', ''),
            scope_key=f"{challenge.get('category','')}::{challenge.get('name','')}",
            outcome_type='success' if verified else 'partial' if payload.get('flag') else 'failure',
            summary=payload.get('summary', ''),
            final_flag=payload.get('flag', ''),
            successful_patterns=successful_patterns,
            failed_patterns=failed_patterns,
            tool_sequences=tool_sequences,
            artifacts=payload.get('artifacts', []) or [],
            metadata={'threshold_state': payload.get('threshold_state', {}), 'diagnosis': payload.get('diagnosis', {}),
                      'verification_status': 'verified' if verified else payload.get('solve_status', 'no_candidate'),
                      'run_id': payload.get('run_id', ''), 'evidence_refs': payload.get('evidence_refs', [])},
        )

    def query(self, *, category: str = '', challenge_name: str = '', limit: int = 10,
              keywords: list[str] | None = None) -> list[dict[str, Any]]:
        if not self.path.exists():
            return []
        out = []
        kw = [str(k).lower().strip() for k in (keywords or []) if str(k).lower().strip()]
        with self.path.open('r', encoding='utf-8') as f:
            for line in f:
                try:
                    item = json.loads(line)
                except Exception:
                    continue
                if challenge_name and challenge_name.lower() not in item.get('challenge_name', '').lower():
                    continue
                # 特征词召回：命中 summary/patterns/tool_sequences 的保留。
                blob_l = None
                def _blob():
                    return ' '.join([
                        str(item.get('summary') or ''),
                        ' '.join(item.get('successful_patterns') or []),
                        ' '.join(item.get('failed_patterns') or []),
                        ' '.join(item.get('tool_sequences') or []),
                        str(item.get('challenge_name') or ''),
                    ]).lower()
                if kw:
                    blob_l = _blob()
                    if not any(k in blob_l for k in kw):
                        continue
                category_hit = (not category) or item.get('category') == category
                # category 是偏好而非硬条件：同 category 直接保留；不同 category 的
                # 记录只有在命中特征词时才保留（跨类但手法相近的历史经验）。
                if not category_hit:
                    if not kw or blob_l is None or not any(k in blob_l for k in kw):
                        continue
                out.append(item)
        return out[-limit:][::-1]
