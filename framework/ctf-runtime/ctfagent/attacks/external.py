"""统一外部工具执行入口（缺口1 修复）。

attacks/* 的 _run_cmd 之前直接 subprocess 调 file/strings/tshark 等，
Windows 上这些工具缺失时静默降级为 [工具未找到]。现在统一走 CTFToolbox：
本地 PATH → WSL kali-linux → 便携工具箱，都不命中再回退直接 subprocess，
并顺带获得输出上限与进程树终止。返回与旧 _run_cmd 兼容的字符串。
"""
from __future__ import annotations

import shutil
import subprocess
from typing import Any

from ..toolbox_service import CTFToolbox

_box: CTFToolbox | None = None


def _get_box() -> CTFToolbox:
    global _box
    if _box is None:
        _box = CTFToolbox()
    return _box


def run_cmd(cmd: list[str], timeout: int = 30, cwd: str = "",
            input_data: Any = None) -> str:
    if not cmd:
        return ""
    tool = cmd[0]
    args = cmd[1:]
    # 1) 优先统一工具箱（local/wsl/portable 路由，输出上限 + 进程树终止）
    try:
        r = _get_box().execute(tool, args, mode="auto", cwd=cwd, timeout=timeout)
        if r.get("timed_out"):
            return "[超时]"
        return ((r.get("stdout") or "") + "\n" + (r.get("stderr") or "")).strip()
    except (FileNotFoundError, ValueError):
        pass  # 不在 catalog / 非法工具名 → 回退
    except Exception:
        pass
    # 2) 回退：直接 PATH subprocess（ROPgadget/upx/ghidra/node 等未收录工具）
    binp = shutil.which(tool)
    if not binp:
        return f"[工具未找到: {tool}]"
    try:
        r = subprocess.run([binp, *args], capture_output=True, text=True,
                           timeout=timeout, input=input_data)
        return (r.stdout + "\n" + r.stderr).strip()
    except subprocess.TimeoutExpired:
        return "[超时]"
    except Exception as e:
        return f"[错误: {e}]"
