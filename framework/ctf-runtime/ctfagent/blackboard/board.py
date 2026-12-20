"""Append-only shared evidence with a locked, atomically materialized legacy view."""
from __future__ import annotations
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from typing import Any
import hashlib
import json
import os
import threading
import uuid

_LOCKS: dict[str, threading.RLock] = {}
_LOCKS_GUARD = threading.Lock()

class Blackboard:
    def __init__(self, work_dir: Path):
        self.work_dir = Path(work_dir)
        self.work_dir.mkdir(parents=True, exist_ok=True)
        self.path = self.work_dir / 'blackboard.json'
        self.journal = self.work_dir / 'blackboard.events.jsonl'
        with _LOCKS_GUARD:
            self._lock = _LOCKS.setdefault(str(self.path.resolve()), threading.RLock())
        self.data = self._load()

    @contextmanager
    def _writing(self):
        with self._lock, (self.work_dir / '.blackboard.lock').open('a+b') as fh:
            try:
                import fcntl
            except ImportError:
                fcntl = None
            if fcntl is not None:
                fcntl.flock(fh, fcntl.LOCK_EX)
            else:
                import msvcrt
                fh.seek(0)
                if not fh.read(1):
                    fh.write(b'0'); fh.flush()
                fh.seek(0)
                msvcrt.locking(fh.fileno(), msvcrt.LK_LOCK, 1)
            try:
                yield
            finally:
                if fcntl is not None:
                    fcntl.flock(fh, fcntl.LOCK_UN)
                else:
                    fh.seek(0)
                    msvcrt.locking(fh.fileno(), msvcrt.LK_UNLCK, 1)

    @staticmethod
    def _key(item):
        stable = {k: v for k, v in item.items() if k not in ('event_id', 'seq', 'created_at', 'namespace')}
        return hashlib.sha256(json.dumps(stable, sort_keys=True, ensure_ascii=False, default=str).encode()).hexdigest()

    def _load(self):
        data = {'created_at': datetime.now().isoformat(), 'items': [], 'version': 0}
        try:
            stored = json.loads(self.path.read_text(encoding='utf-8'))
            if isinstance(stored, dict) and isinstance(stored.get('items'), list):
                data.update(stored)
        except (OSError, ValueError):
            pass
        seen = {self._key(x) for x in data['items']}
        try:
            with self.journal.open(encoding='utf-8') as fh:
                for line in fh:
                    try:
                        item = json.loads(line)
                        key = self._key(item)
                        if key not in seen:
                            data['items'].append(item); seen.add(key)
                        data['version'] = max(int(data.get('version', 0)), int(item.get('seq', 0)))
                    except (ValueError, TypeError):
                        continue
        except OSError:
            pass
        return data

    def _commit(self, items):
        data = self._load()
        known = {self._key(x) for x in data['items']}
        for original in items:
            if self._key(original) in known:
                continue
            item = dict(original)
            data['version'] = int(data.get('version', 0)) + 1
            item.update(event_id=item.get('event_id') or uuid.uuid4().hex,
                        seq=data['version'], created_at=item.get('created_at') or datetime.now().isoformat(),
                        namespace=item.get('namespace') or item.get('source', 'unknown'))
            # Persist the event first: a crash before replacing the snapshot is recoverable.
            with self.journal.open('a', encoding='utf-8') as fh:
                fh.write(json.dumps(item, ensure_ascii=False, default=str) + '\n')
                fh.flush(); os.fsync(fh.fileno())
            data['items'].append(item); known.add(self._key(item))
        tmp = self.path.with_name(self.path.name + '.' + uuid.uuid4().hex + '.tmp')
        try:
            tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2, default=str), encoding='utf-8')
            os.replace(tmp, self.path)
        finally:
            tmp.unlink(missing_ok=True)
        self.data = data

    def add(self, *, item_type: str, value: Any, source: str,
            confidence: float = 0.5, tags: list[str] | None = None,
            meta: dict[str, Any] | None = None) -> None:
        from ..execution_context import current_run_id
        meta = dict(meta or {})
        if current_run_id():
            meta.setdefault('run_id', current_run_id())
        item = {'type': item_type, 'value': value, 'source': source,
                'confidence': confidence, 'tags': tags or [], 'meta': meta or {}}
        with self._writing():
            self._commit([item])

    def all(self) -> list[dict[str, Any]]:
        with self._writing():
            self.data = self._load()
            return list(self.data['items'])

    def find_by_type(self, item_type: str) -> list[dict[str, Any]]:
        return [x for x in self.all() if x.get('type') == item_type]

    def save(self) -> None:
        # Older callers may mutate data directly. Merge their additions instead of replacing peers.
        with self._writing():
            self._commit(list(self.data.get('items', [])))
