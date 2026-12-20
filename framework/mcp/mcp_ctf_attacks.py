"""CTF 确定性攻击 + 视觉能力的 stdio MCP server（供 dsh / Codex 复用）。

暴露三个工具，全部复用 ctfagent 已有且已测的能力：
- ctf_crypto_solve(text)               : 在题面文本里跑确定性 RSA/LCG/编码攻击
- ctf_tail_decode(path)                : 文件尾部交错字节 / PNG IEND 偏移解码
- ctf_verify_08(path, candidate)       : 像素中缝纠正 vision/OCR 的 0/8 误读
"""
from __future__ import annotations

import json
import sys
from typing import Any

SERVER_INFO = {"name": "keeygeen-ctf-attacks", "version": "1.0.0"}


def crypto_solve(text: str) -> dict[str, Any]:
    """在题面文本里跑确定性 Crypto 攻击（复用 attacks/crypto.py，跳过 LLM plan）。"""
    from ctfagent.attacks.crypto import CryptoAttacker

    challenge = {"name": "crypto", "description": text or ""}
    attacker = CryptoAttacker(work_dir=".", challenge=challenge)
    attacker.set_attachments([])
    try:
        plans = attacker.analyze(challenge, {})
    except Exception as exc:
        return {"ok": False, "error": f"analyze_failed:{exc}", "flag": "", "steps": []}

    steps: list[dict[str, Any]] = []
    flag = ""
    for plan in plans:
        if flag:
            break
        if plan.name == "llm_analysis":
            continue  # 确定性攻击，不碰 LLM
        try:
            res = attacker.execute(plan)
        except Exception as exc:
            steps.append({"plan": plan.name, "error": str(exc)})
            continue
        if res.output:
            steps.append({"plan": plan.name, "output": res.output[:800]})
        if res.flag:
            flag = res.flag
            break
    return {"ok": True, "flag": flag, "steps": steps}


def solve(category: str, description: str,
          attachment_paths: list[str] | None = None) -> dict[str, Any]:
    """多方向确定性求解：按 category 复用对应方向的 Attacker，跳过 LLM 计划。

    category: crypto / web / pwn / reverse / forensics / misc
    description: 题面文本（Web 方向需含 URL，http(s)://...）
    attachment_paths: 附件路径列表（可选）
    """
    from pathlib import Path

    from ctfagent.attacks.crypto import CryptoAttacker
    from ctfagent.attacks.forensics import ForensicsAttacker
    from ctfagent.attacks.misc import MiscAttacker
    from ctfagent.attacks.pwn import PwnAttacker
    from ctfagent.attacks.reverse import ReverseAttacker
    from ctfagent.attacks.web import WebAttacker

    attackers: dict[str, Any] = {
        "crypto": CryptoAttacker,
        "web": WebAttacker,
        "pwn": PwnAttacker,
        "reverse": ReverseAttacker,
        "forensics": ForensicsAttacker,
        "misc": MiscAttacker,
    }
    key = (category or "").lower().strip()
    cls = attackers.get(key)
    if cls is None:
        return {"ok": False, "error": f"unknown_category:{key}", "flag": "", "steps": []}

    challenge = {"name": "ctf_solve", "category": key, "description": description or ""}
    attacker = cls(work_dir=".", challenge=challenge)
    attacker.set_attachments([Path(p) for p in (attachment_paths or []) if Path(p).exists()])
    try:
        plans = attacker.analyze(challenge, {})
    except Exception as exc:
        return {"ok": False, "error": f"analyze_failed:{exc}", "flag": "", "steps": []}

    steps: list[dict[str, Any]] = []
    flag = ""
    for plan in plans:
        if flag:
            break
        if plan.name == "llm_analysis":
            continue
        try:
            res = attacker.execute(plan)
        except Exception as exc:
            steps.append({"plan": plan.name, "error": str(exc)})
            continue
        if res.output:
            steps.append({"plan": plan.name, "output": res.output[:800]})
        if res.flag:
            flag = res.flag
            steps.append({"plan": plan.name, "flag": res.flag})
            break
    return {"ok": True, "category": key, "flag": flag, "steps": steps}


def tail_decode(path: str) -> dict[str, Any]:
    from ctfagent.tools.inspect import tail_decode as _tail

    return _tail(path)


def verify_08(path: str, candidate: str) -> dict[str, Any]:
    from ctfagent.tools.image_ops import verify_zero_eight

    return verify_zero_eight(path, candidate)


def tool_definitions() -> list[dict[str, Any]]:
    return [
        {
            "name": "ctf_crypto_solve",
            "description": "在题面文本里跑确定性密码学攻击（RSA 小指数/共模/广播/Wiener/费马、LCG、hex/base64/url/ROT 编码），返回找到的 flag 与步骤。",
            "inputSchema": {
                "type": "object",
                "properties": {"text": {"type": "string"}},
                "required": ["text"],
            },
        },
        {
            "name": "ctf_solve",
            "description": "多方向确定性求解：按 category（crypto/web/pwn/reverse/forensics/misc）复用对应方向的确定性攻击链（跳过 LLM），返回 flag 与步骤。Web 方向的 description 需包含目标 URL。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "category": {"type": "string"},
                    "description": {"type": "string"},
                    "attachment_paths": {"type": "array", "items": {"type": "string"}},
                },
                "required": ["category", "description"],
            },
        },
        {
            "name": "ctf_tail_decode",
            "description": "检查文件尾部的交错字节编码与 PNG IEND 偏移提示，返回候选 flag。",
            "inputSchema": {
                "type": "object",
                "properties": {"path": {"type": "string"}},
                "required": ["path"],
            },
        },
        {
            "name": "ctf_verify_08",
            "description": "像素中缝检测纠正 vision/OCR 对 0/8 的误读（该字体 0 实心、8 镂空），返回纠正后的 flag 候选。",
            "inputSchema": {
                "type": "object",
                "properties": {"path": {"type": "string"}, "candidate": {"type": "string"}},
                "required": ["path", "candidate"],
            },
        },
    ]


def call_tool(name: str, arguments: dict[str, Any]) -> dict[str, Any]:
    if name == "ctf_crypto_solve":
        return crypto_solve(str(arguments.get("text", "")))
    if name == "ctf_solve":
        return solve(
            str(arguments.get("category", "")),
            str(arguments.get("description", "")),
            arguments.get("attachment_paths") or None,
        )
    if name == "ctf_tail_decode":
        return tail_decode(str(arguments.get("path", "")))
    if name == "ctf_verify_08":
        return verify_08(str(arguments.get("path", "")), str(arguments.get("candidate", "")))
    raise KeyError(f"unknown_tool:{name}")


def response(message_id: Any, result: Any = None, error: dict[str, Any] | None = None) -> dict[str, Any]:
    payload: dict[str, Any] = {"jsonrpc": "2.0", "id": message_id}
    if error is not None:
        payload["error"] = error
    else:
        payload["result"] = result
    return payload


def handle(message: dict[str, Any]) -> dict[str, Any] | None:
    method = message.get("method")
    mid = message.get("id")
    if mid is None:
        return None
    if method == "initialize":
        requested = str((message.get("params") or {}).get("protocolVersion") or "2024-11-05")
        return response(mid, {
            "protocolVersion": requested,
            "capabilities": {"tools": {"listChanged": False}},
            "serverInfo": SERVER_INFO,
        })
    if method == "ping":
        return response(mid, {})
    if method == "tools/list":
        return response(mid, {"tools": tool_definitions()})
    if method == "tools/call":
        params = message.get("params") or {}
        try:
            result = call_tool(str(params.get("name", "")), params.get("arguments") or {})
            return response(mid, {
                "content": [{"type": "text", "text": json.dumps(result, ensure_ascii=False)}],
                "structuredContent": result,
                "isError": not bool(result.get("ok", True)),
            })
        except Exception as exc:
            result = {"ok": False, "error": str(exc)}
            return response(mid, {
                "content": [{"type": "text", "text": json.dumps(result, ensure_ascii=False)}],
                "structuredContent": result,
                "isError": True,
            })
    return response(mid, error={"code": -32601, "message": f"Method not found: {method}"})


def _emit(outgoing: dict[str, Any]) -> None:
    payload = json.dumps(outgoing, ensure_ascii=False, separators=(",", ":")) + "\n"
    sys.stdout.buffer.write(payload.encode("utf-8"))
    sys.stdout.buffer.flush()


def main() -> None:
    for raw in sys.stdin.buffer:
        try:
            message = json.loads(raw.decode("utf-8-sig"))
            outgoing = handle(message)
            if outgoing is not None:
                _emit(outgoing)
        except Exception as exc:
            _emit(response(None, error={"code": -32700, "message": str(exc)}))


if __name__ == "__main__":
    main()
