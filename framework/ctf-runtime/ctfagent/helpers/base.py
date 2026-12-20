"""辅助Agent基类"""
from __future__ import annotations
from pathlib import Path
from typing import Any


class BaseHelper:
    def __init__(self, *, work_dir: Path, challenge: dict[str, Any], diagnosis: dict[str, Any], context: dict[str, Any] | None = None):
        self.work_dir = Path(work_dir)
        self.challenge = challenge
        self.diagnosis = diagnosis
        self.context = context or {}

    def run(self) -> dict[str, Any]:
        raise NotImplementedError
