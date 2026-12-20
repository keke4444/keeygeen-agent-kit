"""
attacks/base.py — BaseAttacker 统一接口
"""

from __future__ import annotations
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable
import logging
import re
import json

logger = logging.getLogger("ctfagent.attacks")

FLAG_RE = re.compile(
    r"(flag|FLAG|ctf|CTF|key)\{[^\}\s]{2,200}\}|"
    r"[a-zA-Z0-9_]+\{[A-Za-z0-9_\-!@#$%^&*+=:.,/]{4,200}\}"
)


@dataclass
class AttackPlan:
    """一次攻击的计划"""
    name: str                               # 攻击名称
    description: str                        # 攻击描述
    priority: int = 5                       # 优先级 1-10 (1最高)
    payload: str = ""                       # payload/命令
    args: dict[str, Any] = field(default_factory=dict)  # 额外参数
    tool: str = "python"                    # 执行方式: python/shell/ssh/http


@dataclass
class AttackResult:
    """攻击执行结果"""
    plan_name: str = ""
    success: bool = False
    flag: str = ""
    output: str = ""
    artifacts: list[str] = field(default_factory=list)
    error: str = ""

    def has_flag(self) -> bool:
        return bool(self.flag)

    def extract_flag(self, text: str) -> str:
        if not text:
            return ""
        m = FLAG_RE.search(text)
        if m:
            self.flag = m.group(0)
            self.success = True
        return self.flag


def extract_kv_int(text: str, key: str) -> int | None:
    """从文本中提取 key=value 形式的整数"""
    m = re.search(rf'\b{re.escape(key)}\s*[=:]\s*(\d+)\b', text)
    if m:
        return int(m.group(1))
    return None


def extract_kv_str(text: str, key: str) -> str | None:
    """从文本中提取 key=value 形式的字符串"""
    m = re.search(rf'\b{re.escape(key)}\s*[=:]\s*["\']?([^"\'\\n,}}\]]+)["\']?', text)
    if m:
        return m.group(1).strip()
    return None


def extract_hex_blob(text: str, key: str) -> bytes | None:
    """从文本中提取 hex 数据块"""
    m = re.search(rf'\b{re.escape(key)}\s*[=:]\s*["\']?([0-9a-fA-F]+)["\']?', text)
    if m:
        try:
            return bytes.fromhex(m.group(1))
        except ValueError:
            pass
    return None


def extract_list_int(text: str, key: str) -> list[int]:
    """提取整数列表, 如 leak_states = [1, 2, 3]"""
    m = re.search(rf'\b{re.escape(key)}\s*[=:]\s*\[([^\]]+)\]', text)
    if not m:
        return []
    try:
        return [int(x.strip()) for x in m.group(1).split(",") if x.strip().lstrip("-").isdigit()]
    except ValueError:
        return []


class BaseAttacker:
    """攻击器基类 — 每个方向继承并实现 analyze/execute"""

    category: str = ""

    def __init__(self, work_dir: Path | None = None, llm=None, tools_cfg: dict | None = None,
                 challenge: dict[str, Any] | None = None):
        self.work_dir = work_dir or Path.cwd()
        self.llm = llm
        self.tools_cfg = tools_cfg or {}
        self.challenge = challenge or {}

    def analyze(self, challenge: dict[str, Any], recon: dict[str, Any] | None = None,
                rag_hits: list[dict] | None = None) -> list[AttackPlan]:
        """分析题目，返回优先级排序的攻击计划列表"""
        raise NotImplementedError

    def execute(self, plan: AttackPlan) -> AttackResult:
        """执行单个攻击计划，返回结果"""
        raise NotImplementedError

    def attachments(self) -> list[Path]:
        """返回题目附件路径列表 (由 solver 传入)"""
        return self._attachments if hasattr(self, "_attachments") else []

    def set_attachments(self, paths: list[Path]):
        self._attachments = paths

    def _evidence_text(self, challenge: dict[str, Any], recon: dict[str, Any] | None = None,
                       rag_hits: list[dict] | None = None, max_chars: int = 20000) -> str:
        """把题面 + recon + 附件文本 + RAG 线索合并成可匹配的小写证据文本。

        复杂题的漏洞类型往往不写在题面（不会直书 heap/ssrf/wiener），而是藏在
        侦察响应、附件源码/补丁、RAG 命中里。analyze() 若只看 description/tags，
        正确攻击分支根本不会被触发。这里把“新证据”并入关键词来源，让证据驱动策略。
        """
        parts: list[str] = [str(challenge.get('description') or '')]
        parts.append(' '.join(str(t) for t in (challenge.get('tags') or [])))
        if recon:
            try:
                parts.append(json.dumps(recon, ensure_ascii=False, default=str))
            except Exception:
                parts.append(str(recon))
        for f in self.attachments():
            try:
                if f.is_file() and f.stat().st_size <= 2_000_000:
                    parts.append(f.read_text(encoding='utf-8', errors='replace'))
            except Exception:
                pass
        for hit in (rag_hits or []):
            if isinstance(hit, dict):
                parts.append(str(hit.get('summary', '')))
                parts.append(' '.join(str(x) for x in (hit.get('evidence') or [])))
                parts.append(' '.join(str(x) for x in (hit.get('tool_hints') or [])))
        return '\n'.join(parts).lower()[:max_chars]
