"""比赛工作区：以比赛名为根目录，按方向分类"""
from __future__ import annotations
from pathlib import Path
from dataclasses import dataclass, asdict
from typing import Any, Iterator
import json
from .classifier import classify, safe_slug, CANON


@dataclass
class Challenge:
    id: str
    name: str
    category: str            # 标准化方向 (CANON)
    raw_category: str        # 平台原始分类
    description: str = ""
    points: int = 0
    files: list[dict[str, Any]] = None  # [{name, url, local}]
    instance: dict[str, Any] = None     # {url, host, port, status}
    tags: list[str] = None
    operator_prompt: str = ""
    model: str = ""
    solved: bool = False
    flag: str = ""
    flag_verified: bool = False
    # verification.py 台账推导的解状态：no_candidate / has_candidate / verified。
    # 让"仅有候选"与"已验证"在题面记录上可区分（此前二者不可分辨，
    # 且实测出现过 flag="" 却是 flag_verified=true 的自相矛盾记录）。
    solve_status: str = ""

    def __post_init__(self):
        self.files = self.files or []
        self.instance = self.instance or {}
        self.tags = self.tags or []


class Workspace:
    def __init__(self, root: Path, name: str):
        self.name = name
        self.root = root / safe_slug(name)
        self.root.mkdir(parents=True, exist_ok=True)

    @property
    def meta_file(self) -> Path:
        return self.root / "meta.json"

    @property
    def index_file(self) -> Path:
        return self.root / "challenges.json"

    def category_dir(self, category: str) -> Path:
        d = self.root / category
        d.mkdir(parents=True, exist_ok=True)
        return d

    def challenge_dir(self, ch: Challenge) -> Path:
        d = self.category_dir(ch.category) / safe_slug(ch.name)
        d.mkdir(parents=True, exist_ok=True)
        for sub in ("attachments", "solve", "reproduce"):
            (d / sub).mkdir(exist_ok=True)
        return d

    def save_meta(self, meta: dict[str, Any]) -> None:
        self.meta_file.write_text(
            json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")

    def save_index(self, challenges: list[Challenge]) -> None:
        data = [asdict(c) for c in challenges]
        self.index_file.write_text(
            json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        # 同步写每题的 challenge.json
        for c in challenges:
            d = self.challenge_dir(c)
            (d / "challenge.json").write_text(
                json.dumps(asdict(c), ensure_ascii=False, indent=2),
                encoding="utf-8")

    def load_index(self) -> list[Challenge]:
        if not self.index_file.exists():
            return []
        data = json.loads(self.index_file.read_text(encoding="utf-8"))
        return [Challenge(**d) for d in data]

    def find(self, slug_or_name: str) -> Challenge | None:
        """支持 'Web/ezsql' / 'ezsql' / id"""
        chs = self.load_index()
        s = slug_or_name.strip().replace("\\", "/").lower()
        for c in chs:
            cat = c.category.lower()
            nm = safe_slug(c.name).lower()
            full = f"{cat}/{nm}"
            if s in (str(c.id).lower(), nm, full, c.name.lower()):
                return c
        return None

    def iter_challenges(self) -> Iterator[Challenge]:
        yield from self.load_index()
