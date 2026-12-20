"""Dependency-free stdio MCP server for the shared CTF toolbox."""
from __future__ import annotations

from typing import Any
import json
import sys

from .toolbox_service import CTFToolbox


SERVER_INFO = {"name": "keeygeen-ctf-toolbox", "version": "1.0.0"}


def tool_definitions() -> list[dict[str, Any]]:
    return [
        {"name": "ctf_environment_python", "description": "Check actual imports, interpreter and installable CTF packages.", "inputSchema": {"type": "object", "properties": {}}},
        {"name": "ctf_install_dependency", "description": "Install a catalogued missing CTF package, then verify usability. Record a concrete reason.",
         "inputSchema": {"type": "object", "properties": {"package": {"type": "string"}, "manager": {"type": "string", "enum": ["pip", "apt"], "default": "pip"}, "reason": {"type": "string"}}, "required": ["package", "reason"]}},
        {
            "name": "ctf_environment",
            "description": "Inspect the shared Windows/WSL CTF tool environment and report only tools that are actually available.",
            "inputSchema": {"type": "object", "properties": {"refresh": {"type": "boolean", "default": False}}},
        },
        {
            "name": "ctf_list_tools",
            "description": "List discoverable CTF command-line tools from the portable toolbox, local PATH, and Kali WSL.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "mode": {"type": "string", "enum": ["all", "local", "wsl"], "default": "all"},
                    "refresh": {"type": "boolean", "default": False},
                },
            },
        },
        {
            "name": "ctf_tool_help",
            "description": "Run a discovered CTF tool's help/version command without shell interpolation.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "tool": {"type": "string"},
                    "mode": {"type": "string", "enum": ["auto", "local", "wsl"], "default": "auto"},
                },
                "required": ["tool"],
            },
        },
        {
            "name": "ctf_run_tool",
            "description": (
                "Execute an available CTF CLI tool locally or in Kali WSL. "
                "args 必须是 argv 字符串数组（如 [\"-n\",\"8\",\"file.bin\"]），不要拼成单个字符串。"
                "常用示例：nm 列符号 args=[\"-C\",\"file\"]；readelf 表头 args=[\"-h\",\"file\"]；"
                "objdump 反汇编 args=[\"-d\",\"-M\",\"intel\",\"file\"]；"
                "r2 列函数 args=[\"-q\",\"-c\",\"afl~main\",\"file\"]。"
                "二进制逆向建议优先用专用工具 elf_symbols/disasm_func/run_binary/gdb_dump（无需手拼 CLI 参数）。"
            ),
            "inputSchema": {
                "type": "object",
                "properties": {
                    "tool": {"type": "string"},
                    "args": {"type": "array", "items": {"type": "string"}, "default": []},
                    "mode": {"type": "string", "enum": ["auto", "local", "wsl"], "default": "auto"},
                    "cwd": {"type": "string", "description": "Existing working directory; 留空使用默认工作目录."},
                    "timeout": {"type": "integer", "minimum": 1, "maximum": 600, "default": 60},
                },
                "required": ["tool"],
            },
        },
    ]


def call_tool(box: CTFToolbox, name: str, arguments: dict[str, Any]) -> dict[str, Any]:
    if name in ('ctf_environment_python', 'ctf_install_dependency'):
        from .tools.environment import EnvironmentManager
        manager = EnvironmentManager()
        if name == 'ctf_environment_python':
            return manager.check()
        return manager.install(str(arguments.get('package') or ''), str(arguments.get('manager') or 'pip'), str(arguments.get('reason') or ''))
    if name == "ctf_environment":
        return box.status(refresh=bool(arguments.get("refresh", False)))
    if name == "ctf_list_tools":
        return {"tools": box.list_tools(str(arguments.get("mode", "all")), bool(arguments.get("refresh", False)))}
    if name == "ctf_tool_help":
        return box.help(str(arguments.get("tool", "")), str(arguments.get("mode", "auto")))
    if name == "ctf_run_tool":
        args = arguments.get("args", [])
        if not isinstance(args, list):
            raise ValueError("args_must_be_an_array")
        return box.execute(
            str(arguments.get("tool", "")),
            [str(value) for value in args],
            mode=str(arguments.get("mode", "auto")),
            cwd=str(arguments.get("cwd", "")),
            timeout=int(arguments.get("timeout", 60)),
        )
    raise KeyError(f"unknown_tool:{name}")


def response(message_id: Any, result: Any = None, error: dict[str, Any] | None = None) -> dict[str, Any]:
    payload: dict[str, Any] = {"jsonrpc": "2.0", "id": message_id}
    if error is not None:
        payload["error"] = error
    else:
        payload["result"] = result
    return payload


def handle(box: CTFToolbox, message: dict[str, Any]) -> dict[str, Any] | None:
    method = message.get("method")
    message_id = message.get("id")
    if message_id is None:
        return None
    if method == "initialize":
        requested = str((message.get("params") or {}).get("protocolVersion") or "2024-11-05")
        return response(message_id, {
            "protocolVersion": requested,
            "capabilities": {"tools": {"listChanged": False}},
            "serverInfo": SERVER_INFO,
        })
    if method == "ping":
        return response(message_id, {})
    if method == "tools/list":
        return response(message_id, {"tools": tool_definitions()})
    if method == "tools/call":
        params = message.get("params") or {}
        try:
            result = call_tool(box, str(params.get("name", "")), params.get("arguments") or {})
            text = json.dumps(result, ensure_ascii=False, indent=2, default=str)
            return response(message_id, {
                "content": [{"type": "text", "text": text}],
                "structuredContent": result,
                "isError": not bool(result.get("ok", True)) if isinstance(result, dict) else False,
            })
        except Exception as exc:
            result = {"ok": False, "error": str(exc)}
            return response(message_id, {
                "content": [{"type": "text", "text": json.dumps(result, ensure_ascii=False)}],
                "structuredContent": result,
                "isError": True,
            })
    return response(message_id, error={"code": -32601, "message": f"Method not found: {method}"})


def _emit(outgoing: dict[str, Any]) -> None:
    """以 UTF-8 字节写回 stdout，避免 Windows GBK 控制台编码导致中文工具名崩溃。"""
    payload = json.dumps(outgoing, ensure_ascii=False, separators=(",", ":")) + "\n"
    sys.stdout.buffer.write(payload.encode("utf-8"))
    sys.stdout.buffer.flush()


def main() -> None:
    box = CTFToolbox()
    for raw in sys.stdin.buffer:
        try:
            message = json.loads(raw.decode("utf-8-sig"))
            outgoing = handle(box, message)
            if outgoing is not None:
                _emit(outgoing)
        except Exception as exc:
            _emit(response(None, error={"code": -32700, "message": str(exc)}))


if __name__ == "__main__":
    main()
