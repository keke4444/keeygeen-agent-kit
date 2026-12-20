"""共享工具缓存（多线程安全）"""
from __future__ import annotations
from pathlib import Path
from typing import Any
import json
import os
import threading


class ToolCache:
    """工具结果磁盘缓存。

    多线程安全：web 服务单进程多线程并发解题，多个任务线程可能同时读写同一
    缓存 key（如同一靶机 URL 的 http_recon）。旧实现直接 write_text，同 key
    并发写会互相覆盖出半个 JSON。这里改为：锁 + 临时文件 + os.replace 原子替换。
    """

    def __init__(self, root: Path):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()

    def _path(self, key: str) -> Path:
        return self.root / f'{key}.json'

    def get(self, key: str) -> Any | None:
        p = self._path(key)
        if not p.exists():
            return None
        try:
            with self._lock:
                return json.loads(p.read_text(encoding='utf-8'))
        except Exception:
            return None

    def set(self, key: str, value: Any) -> None:
        p = self._path(key)
        tmp = p.with_suffix('.tmp')
        with self._lock:
            tmp.write_text(json.dumps(value, ensure_ascii=False, indent=2, default=str),
                           encoding='utf-8')
            # 原子替换：读方永远看到完整旧值或完整新值，不会读到半个 JSON
            os.replace(tmp, p)
