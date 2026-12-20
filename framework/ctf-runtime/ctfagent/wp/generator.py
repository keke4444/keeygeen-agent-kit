"""Generate reproducible, human-readable CTF write-ups."""
from __future__ import annotations

from datetime import datetime
from pathlib import Path
from typing import Any
import json
import re


def _json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, indent=2, default=str)


def _clip(text: Any, limit: int = 1800) -> str:
    value = str(text or "").strip()
    if len(value) <= limit:
        return value
    width = max(300, limit // 2)
    return f"{value[:width].rstrip()}\n\n…（中间内容已省略）…\n\n{value[-width:].lstrip()}"


def _parse_step(step: dict[str, Any]) -> dict[str, Any]:
    """Turn an autonomous-loop text record back into useful fields."""
    parsed = dict(step)
    output = str(step.get("output") or "")
    matches = list(re.finditer(r"(?m)^(thought|args|observation)=", output))
    for index, match in enumerate(matches):
        end = matches[index + 1].start() if index + 1 < len(matches) else len(output)
        raw = output[match.end():end].strip()
        key = match.group(1)
        if key in ("args", "observation"):
            try:
                parsed[key] = json.loads(raw)
                continue
            except (TypeError, ValueError, json.JSONDecodeError):
                pass
        parsed[key] = raw
    return parsed


def _tool_name(title: str, step: dict[str, Any]) -> str:
    value = str(step.get("tool") or step.get("action") or "").strip()
    if value:
        return value
    match = re.search(r"tool\s+([^\s:]+)", title, re.I)
    return match.group(1) if match else ""


def _code_from_args(args: Any) -> tuple[str, str]:
    if not isinstance(args, dict):
        return "", ""
    for key, lang in (("content", "python"), ("code", "python"),
                      ("command", "bash"), ("cmd", "bash"),
                      ("script", "bash"), ("payload", "text")):
        value = args.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip(), lang
    return "", ""


def _important_result(value: Any) -> str:
    """Keep useful evidence while discarding inventories and transport wrappers."""
    if value is None:
        return ""
    if isinstance(value, str):
        return _clip(value)
    if isinstance(value, list):
        if not value:
            return ""
        if all(isinstance(item, str) for item in value):
            return _clip("\n".join(value))
        return f"返回 {len(value)} 项；这一步只用于枚举，详细清单省略。"
    if not isinstance(value, dict):
        return _clip(value)
    result = value.get("result", value)
    if isinstance(result, dict):
        for key in ("stdout", "output", "text", "answer", "decoded", "flag"):
            if result.get(key) not in (None, "", []):
                return _clip(result[key])
        lines = result.get("lines")
        if isinstance(lines, list):
            count = result.get("total_lines", len(lines))
            return f"读取到 {count} 行。\n" + _clip("\n".join(map(str, lines)), 1200)
        compact = {k: v for k, v in result.items()
                   if k not in {"cached", "ok", "path", "duration_ms"}}
        return _clip(_json(compact), 1600) if compact else "操作成功。"
    return _important_result(result)


def _step_records(solver_result: dict[str, Any] | None) -> list[dict[str, Any]]:
    if not solver_result:
        return []
    nested = solver_result.get("autonomous_loop")
    raw_steps = (nested.get("steps_run") if isinstance(nested, dict) else None)
    raw_steps = raw_steps or solver_result.get("steps_run") or []
    return [_parse_step(item) for item in raw_steps
            if isinstance(item, dict)]


def build_wp_evidence(challenge: dict[str, Any], recon: dict[str, Any] | None,
                      solver_result: dict[str, Any] | None,
                      max_chars: int = 18000) -> str:
    """Compact real execution evidence for the LLM write-up pass."""
    result = solver_result or {}
    evidence: list[dict[str, Any]] = []
    for index, raw in enumerate(_step_records(result), 1):
        title = str(raw.get("title") or f"步骤 {index}")
        args = raw.get("args")
        code, _ = _code_from_args(args)
        evidence.append({
            "step": index,
            "title": title,
            "tool": _tool_name(title, raw),
            "reason": _clip(raw.get("thought") or "", 900),
            "arguments": args if not code else {"executable_code": _clip(code, 5000)},
            "key_output": _important_result(raw.get("observation") or raw.get("output")),
        })
    payload = {
        "challenge": {
            "name": challenge.get("name"), "category": challenge.get("category"),
            "description": challenge.get("description"), "files": challenge.get("files") or [],
            "instance": challenge.get("instance") or {},
        },
        "recon": recon or {},
        "result": {"success": result.get("success"), "summary": result.get("summary"),
                   "flag": result.get("flag"), "artifacts": result.get("artifacts") or []},
        "steps": evidence,
    }
    return _clip(_json(payload), max_chars)


def _render_steps(parts: list[str], result: dict[str, Any]) -> None:
    steps = _step_records(result)
    if not steps:
        parts.extend(["## 解题过程", "", "没有保存到可用的解题步骤。", ""])
        return
    parts.extend(["## 解题过程", ""])
    for index, step in enumerate(steps, 1):
        title = str(step.get("title") or f"步骤 {index}")
        tool = _tool_name(title, step)
        parts.extend([f"### 0x{index - 1:02x} {title}", ""])
        thought = _clip(step.get("thought") or "", 900)
        if thought:
            parts.extend([f"**为什么做：** {thought}", ""])
        if tool:
            parts.extend([f"**使用工具：** `{tool}`", ""])
        args = step.get("args")
        code, lang = _code_from_args(args)
        if code:
            parts.extend(["**实际执行：**", f"```{lang}", code, "```", ""])
        elif args not in (None, {}, ""):
            parts.extend(["**参数／Payload：**", "```json", _clip(_json(args)), "```", ""])
        output = _important_result(step.get("observation") or step.get("output"))
        if output:
            parts.extend(["**关键输出：**", "```text", output, "```", ""])


def _render_reproduction(parts: list[str], result: dict[str, Any]) -> None:
    actions: list[tuple[str, str, str]] = []
    for step in _step_records(result):
        code, lang = _code_from_args(step.get("args"))
        if code and code not in [item[2] for item in actions]:
            actions.append((str(step.get("title") or "执行脚本"), lang, code))
    parts.extend(["## 完整复现", ""])
    if not actions:
        parts.extend(["当前记录没有可直接复制的命令或脚本；请按上面的实际参数复现。", ""])
        return
    parts.extend(["按顺序执行下面保存下来的真实命令／脚本：", ""])
    for index, (title, lang, code) in enumerate(actions, 1):
        parts.extend([f"### {index}. {title}", "", f"```{lang}", code, "```", ""])


def render_wp(challenge: dict[str, Any], recon: dict[str, Any] | None,
              solver_result: dict[str, Any] | None,
              llm_polish: str = "") -> str:
    """Generate a Chinese tutorial that can be followed without agent internals."""
    ch, result = challenge, solver_result or {}
    parts: list[str] = [
        f"# {ch.get('name', '未命名')}", "",
        f"- 方向：{ch.get('category', '')}",
        f"- 分值：{ch.get('points', 0)}",
        f"- 生成时间：{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}", "",
        "## 题目描述", "", ch.get("description", "") or "_（无）_", "",
    ]
    files = ch.get("files") or []
    if files:
        parts.extend(["## 附件", ""])
        parts.extend(f"- `{item.get('name', '')}`" for item in files)
        parts.append("")
    summary = str(result.get("summary") or "").strip()
    if summary:
        parts.extend(["## 解题思路", "", summary, ""])
    if llm_polish.strip():
        parts.extend(["## 人工可读题解", "", llm_polish.strip(), "",
                      "## 运行证据", "",
                      "下面保留自动解题时真正执行的关键操作，便于核对和排错。", ""])
    _render_steps(parts, result)
    flag = str(result.get("flag") or "").strip()
    if flag:
        parts.extend(["## Flag", "", f"`{flag}`", ""])
    _render_reproduction(parts, result)
    parts.extend(["## 排错提示", "",
                  "如果复现失败，请核对附件路径、程序位数、远程地址、依赖版本及题目实例是否仍有效。", ""])
    return "\n".join(parts)


def write_wp(challenge_dir: Path, challenge: dict[str, Any],
             recon: dict[str, Any] | None = None,
             solver_result: dict[str, Any] | None = None,
             llm_polish: str = "") -> Path:
    out = challenge_dir / "wp.md"
    out.write_text(render_wp(challenge, recon, solver_result, llm_polish), encoding="utf-8")
    return out
