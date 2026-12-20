"""本地题目导入：把目录/zip 集合当作一场比赛带入工作区"""
from __future__ import annotations
from pathlib import Path
from typing import Iterable
import re
import zipfile
import tarfile
import shutil
import tempfile

from .workspace import Workspace, Challenge
from .classifier import classify, safe_slug


CATEGORY_HINTS = {
    "web": "Web", "pwn": "Pwn", "rev": "Reverse", "reverse": "Reverse",
    "crypto": "Crypto", "misc": "Misc", "forensics": "Forensics",
    "forensic": "Forensics", "stego": "Forensics", "ai": "Misc",
    "osint": "Misc",
}


def _guess_category(path: Path) -> str:
    parts = [p.lower() for p in path.parts]
    name = path.name.lower()
    for token, canon in CATEGORY_HINTS.items():
        if any(token == p or token in p for p in parts):
            return canon
    if any(name.endswith(ext) for ext in (".pcap", ".pcapng", ".cap")):
        return "Forensics"
    if any(name.endswith(ext) for ext in (".wav", ".mp3", ".ogg", ".png", ".jpg", ".jpeg")):
        return "Misc"
    return ""


def _strip_idx(name: str) -> str:
    return re.sub(r"^\d+_", "", name)


def _safe_member_name(raw_name: str) -> Path | None:
    """净化归档成员名；绝对路径/`..` 成员返回 None（防 zip/tar-slip）。"""
    member = Path(raw_name.replace('\\', '/'))
    if member.is_absolute() or '..' in member.parts:
        return None
    clean = Path(*(safe_slug(part) for part in member.parts if part not in ('', '.')))
    if not clean.parts:
        return None
    return clean


def _extract(src: Path, dst: Path) -> None:
    """解压 zip/tar / 复制目录 / 复制文件 到 dst（dst 由调用方保证存在）。

    归档成员逐项净化：跳过绝对路径/`..` 成员，目标名经 safe_slug 清洗，
    设文件数与解压大小上限，防 zip/tar-slip 越界写入与解压炸弹。
    """
    _MAX_MEMBERS = 2000
    _MAX_TOTAL = 512 * 1024 * 1024
    if src.is_file() and src.suffix.lower() == ".zip":
        try:
            with zipfile.ZipFile(src) as z:
                members = [m for m in z.infolist() if not m.is_dir()]
                if len(members) > _MAX_MEMBERS or sum(m.file_size for m in members) > _MAX_TOTAL:
                    raise ValueError('压缩包文件数量或解压大小超过限制')
                for member in members:
                    clean = _safe_member_name(member.filename)
                    if clean is None:
                        continue
                    out = dst / clean
                    out.parent.mkdir(parents=True, exist_ok=True)
                    with z.open(member) as source, open(out, 'wb') as target:
                        shutil.copyfileobj(source, target)
            return
        except (zipfile.BadZipFile, ValueError):
            pass
    if src.is_file() and src.suffix.lower() in (".tar", ".tgz", ".gz", ".bz2", ".xz"):
        try:
            with tarfile.open(src) as t:
                members = [m for m in t.getmembers() if m.isfile()]
                if len(members) > _MAX_MEMBERS or sum(m.size for m in members) > _MAX_TOTAL:
                    raise ValueError('压缩包文件数量或解压大小超过限制')
                for member in members:
                    clean = _safe_member_name(member.name)
                    if clean is None:
                        continue
                    out = dst / clean
                    out.parent.mkdir(parents=True, exist_ok=True)
                    with t.extractfile(member) as source, open(out, 'wb') as target:
                        if source is None:
                            continue
                        shutil.copyfileobj(source, target)
            return
        except (tarfile.TarError, ValueError):
            pass
    if src.is_dir():
        for child in src.iterdir():
            tgt = dst / child.name
            if child.is_dir():
                shutil.copytree(child, tgt, dirs_exist_ok=True)
            else:
                shutil.copy2(child, tgt)
        return
    shutil.copy2(src, dst / src.name)


def _read_readme(d: Path) -> str:
    for fn in ("README.txt", "README.md", "readme.txt", "readme.md",
                "description.txt"):
        p = d / fn
        if p.exists():
            try:
                return p.read_text(encoding="utf-8", errors="replace")
            except Exception:
                pass
    # 尝试递归找
    for p in d.rglob("README*"):
        try:
            return p.read_text(encoding="utf-8", errors="replace")
        except Exception:
            pass
    return ""


def _iter_items(src: Path) -> list[tuple[Path, str]]:
    """枚举 (题目源路径, 启发式 raw_category)。
    - 若 src 是单个归档/文件，则视为 1 道题
    - 若 src 是目录，则第一层目录视为方向；其下每个 zip/子目录是一题
    """
    items: list[tuple[Path, str]] = []
    if src.is_file():
        return [(src, _guess_category(src))]
    if not src.is_dir():
        return items
    for entry in sorted(src.iterdir()):
        if entry.is_dir():
            cat_hint = entry.name
            for sub in sorted(entry.iterdir()):
                if sub.is_file() and sub.suffix.lower() in (".txt", ".md", ".pdf"):
                    continue
                if sub.is_dir() and sub.name.endswith("_src"):
                    continue
                items.append((sub, cat_hint))
        elif entry.suffix.lower() in (".zip", ".tar", ".tgz", ".gz", ".bz2", ".xz"):
            items.append((entry, _guess_category(entry)))
    return items


def import_dir(root: Path, source: Path, name: str) -> Workspace:
    ws = Workspace(root, name)
    ws.save_meta({"name": name, "platform": "local-import",
                  "source": str(source)})

    chs: list[Challenge] = []
    src = Path(source)
    if not src.exists():
        raise FileNotFoundError(src)

    # 用临时根目录做"先解压再分类再归位"
    tmp_root = Path(tempfile.mkdtemp(prefix="ctfagent_import_"))
    try:
        for i, (path, cat_hint) in enumerate(_iter_items(src), 1):
            bare = _strip_idx(path.stem) if path.is_file() else _strip_idx(path.name)
            tmp_dir = tmp_root / f"item_{i:03d}"
            tmp_dir.mkdir(parents=True, exist_ok=True)
            _extract(path, tmp_dir)

            desc = _read_readme(tmp_dir)
            file_hints = " ".join(sorted({p.name for p in tmp_dir.rglob('*') if p.is_file()}))
            cat = classify(cat_hint, bare, (desc + "\n" + file_hints).strip())
            ch = Challenge(
                id=f"L{i:03d}",
                name=bare or path.name,
                category=cat,
                raw_category=cat_hint,
                description=desc,
                points=0,
                files=[],
            )
            cdir = ws.challenge_dir(ch)
            att_dir = cdir / "attachments"
            # 清空 attachments（challenge_dir 创建时是空目录），再把临时内容复制过去
            for f in tmp_dir.rglob("*"):
                if f.is_file():
                    rel = f.relative_to(tmp_dir)
                    out = att_dir / rel
                    out.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(f, out)
            ch.files = [{"name": p.name, "url": "",
                          "local": str(p.relative_to(ws.root))}
                         for p in att_dir.rglob("*") if p.is_file()]
            chs.append(ch)
    finally:
        shutil.rmtree(tmp_root, ignore_errors=True)

    ws.save_index(chs)
    return ws
