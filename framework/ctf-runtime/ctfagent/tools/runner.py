"""外部工具调用包装：可用性检测 + 输出捕获"""
from __future__ import annotations
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path


@dataclass
class ToolResult:
    tool: str
    args: list[str]
    returncode: int
    stdout: str
    stderr: str
    cwd: str = ""


def which(name: str, override: str = "") -> str | None:
    if override:
        return override
    return shutil.which(name)


def run(tool: str, args: list[str] | str, *, cwd: Path | None = None,
        timeout: int = 120, override: str = "") -> ToolResult:
    """执行外部工具。args 接受 list 或 单个字符串。"""
    binp = which(tool, override)
    if not binp:
        return ToolResult(tool, args if isinstance(args, list) else [args],
                          127, "", f"{tool} 未安装")
    if isinstance(args, str):
        args_list = args.split()
    else:
        args_list = list(args)
    try:
        proc = subprocess.run(
            [binp, *args_list],
            capture_output=True, text=True, timeout=timeout,
            cwd=str(cwd) if cwd else None,
            errors="replace",
        )
        return ToolResult(
            tool=tool, args=args_list, returncode=proc.returncode,
            stdout=proc.stdout or "", stderr=proc.stderr or "",
            cwd=str(cwd) if cwd else "",
        )
    except subprocess.TimeoutExpired:
        return ToolResult(tool, args_list, -1, "", "timeout")
    except Exception as e:
        return ToolResult(tool, args_list, -2, "", str(e))
