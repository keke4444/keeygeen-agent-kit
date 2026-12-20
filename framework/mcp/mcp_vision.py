"""KeeYGeeN 视觉 MCP server：本地图片 -> 多模态识别 / 抠内嵌图 / OCR / 0-8 纠正。

stdio MCP，供 dsh / 任意 MCP 客户端挂载。复用 ctfagent 视觉能力：
- vision_read_image    : 多模态模型（VISION_* 配置，如 agnes-2.5-flash）逐字读图
- vision_read_multiple : 一次读多张（上限 3）
- vision_extract_embedded : 从文件里抠出内嵌 JPEG（Exif 缩略图/Photoshop 预览）并放大
- vision_ocr           : tesseract OCR 兜底（无多模态时）
- vision_verify_08     : 像素中缝检测纠正 0/8 误读
- vision_environment   : 检查视觉模型配置与工具可用性
"""
from __future__ import annotations

import json
import os
import sys
from typing import Any

# 保证 ctfagent 可导入（本文件与项目根同级时自动加路径）
_HERE = os.path.dirname(os.path.abspath(__file__))
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)
_PROJECT = os.path.dirname(_HERE)
if _PROJECT not in sys.path:
    sys.path.insert(0, _PROJECT)

SERVER_INFO = {"name": "keeygeen-ctf-vision", "version": "1.0.0"}

# 延迟构建（模块导入不做重活）
_reader = None
_reader_tried = False


def _load_env_file() -> None:
    """若环境变量缺 VISION_*，从项目 .env 补（MCP 进程可能不继承 dsh 的 env）。"""
    if os.environ.get("VISION_API_KEY"):
        return
    for candidate in (os.path.join(_PROJECT, ".env"), "/home/keke/keeygcn/.env"):
        if not os.path.isfile(candidate):
            continue
        try:
            with open(candidate, encoding="utf-8", errors="replace") as fh:
                for line in fh:
                    line = line.strip()
                    if not line or line.startswith("#") or "=" not in line:
                        continue
                    key, value = line.split("=", 1)
                    if key.strip().startswith("VISION_"):
                        os.environ.setdefault(key.strip(), value.strip())
        except OSError:
            continue


def _get_reader():
    global _reader, _reader_tried
    if _reader_tried:
        return _reader
    _reader_tried = True
    _load_env_file()
    try:
        from ctfagent.config import Config
        from ctfagent.llm.router import build_vision_client
        from ctfagent.llm.vision import VisionReader

        cfg = Config()
        llm_cfg = cfg.llm
        try:
            llm_cfg.load_env()
        except AttributeError:
            pass
        vision_cfg = llm_cfg.vision_cfg()
        vision_llm = build_vision_client(vision_cfg) if vision_cfg else None
        if vision_llm is not None:
            _reader = VisionReader(vision_llm)
    except Exception as exc:  # noqa: BLE001
        sys.stderr.write(f"[vision-mcp] reader init failed: {exc}\n")
        sys.stderr.flush()
    return _reader


def tool_definitions() -> list[dict[str, Any]]:
    return [
        {
            "name": "vision_read_image",
            "description": "用多模态视觉模型读出本地图片中的所有文字与 flag（OCR 级精确，区分 0/8、1/l、O/0）。path 为本地图片路径。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": {"type": "string"},
                    "hint": {"type": "string", "description": "可选提示，如\"这是验证码\"\"读其中的 flag\""},
                },
                "required": ["path"],
            },
        },
        {
            "name": "vision_read_multiple",
            "description": "一次读出多张本地图片（最多 3 张，按文件名标注）。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "paths": {"type": "array", "items": {"type": "string"}, "minItems": 1, "maxItems": 3},
                    "hint": {"type": "string"},
                },
                "required": ["paths"],
            },
        },
        {
            "name": "vision_extract_embedded",
            "description": "从图片文件中抠出内嵌 JPEG（Exif 缩略图 / Photoshop 预览 / 附加图）并放大保存，返回放大图路径列表。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": {"type": "string"},
                    "scale": {"type": "integer", "default": 8, "minimum": 1, "maximum": 16},
                    "scratch_dir": {"type": "string", "default": ""},
                },
                "required": ["path"],
            },
        },
        {
            "name": "vision_ocr",
            "description": "tesseract OCR 兜底：读出图片文字（放大 + 反色多变体）。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": {"type": "string"},
                    "scale": {"type": "integer", "default": 8, "minimum": 1, "maximum": 16},
                },
                "required": ["path"],
            },
        },
        {
            "name": "vision_verify_08",
            "description": "像素级 0/8 核对：对图像来源的 flag 候选做中缝检测，纠正 vision/OCR 的 0/8 误读。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": {"type": "string"},
                    "candidate": {"type": "string"},
                },
                "required": ["path", "candidate"],
            },
        },
        {
            "name": "vision_environment",
            "description": "检查视觉能力：多模态模型是否配置、tesseract 是否可用、可处理的最大边长。",
            "inputSchema": {"type": "object", "properties": {}},
        },
    ]


def call_tool(name: str, arguments: dict[str, Any]) -> dict[str, Any]:
    if name == "vision_read_image":
        reader = _get_reader()
        if reader is None:
            return _no_reader()
        return reader.read_image_text([str(arguments.get("path", ""))],
                                      hint=str(arguments.get("hint") or ""))
    if name == "vision_read_multiple":
        reader = _get_reader()
        if reader is None:
            return _no_reader()
        paths = [str(p) for p in (arguments.get("paths") or []) if str(p).strip()]
        if not paths:
            return {"ok": False, "error": "paths 不能为空"}
        return reader.read_image_text(paths[:3], hint=str(arguments.get("hint") or ""))
    if name == "vision_extract_embedded":
        from ctfagent.tools.image_ops import extract_embedded_images
        path = str(arguments.get("path", ""))
        scratch = str(arguments.get("scratch_dir") or "")
        try:
            scale = int(arguments.get("scale") or 8)
        except (TypeError, ValueError):
            scale = 8
        return extract_embedded_images(path, scratch_dir=scratch, scale=scale)
    if name == "vision_ocr":
        from ctfagent.tools.image_ops import ocr_image
        path = str(arguments.get("path", ""))
        try:
            scale = int(arguments.get("scale") or 8)
        except (TypeError, ValueError):
            scale = 8
        return ocr_image(path, scale=scale)
    if name == "vision_verify_08":
        from ctfagent.tools.image_ops import verify_zero_eight
        return verify_zero_eight(str(arguments.get("path", "")), str(arguments.get("candidate", "")))
    if name == "vision_environment":
        reader = _get_reader()
        env = {}
        for key in ("VISION_PROVIDER", "VISION_BASE_URL", "VISION_MODEL"):
            env[key] = os.environ.get(key, '') or ''
        import shutil
        return {
            "ok": True,
            "vision_model_configured": reader is not None,
            "provider": env.get("VISION_PROVIDER", ""),
            "model": env.get("VISION_MODEL", ""),
            "base_url": env.get("VISION_BASE_URL", "").replace(env.get("VISION_API_KEY", ""), "***") if env.get("VISION_API_KEY") else env.get("VISION_BASE_URL", ""),
            "has_api_key": bool(os.environ.get("VISION_API_KEY", "")),
            "tesseract_available": shutil.which("tesseract") is not None,
            "max_side": getattr(reader, "max_side", None) if reader else None,
        }
    raise KeyError(f"unknown_tool:{name}")


def _no_reader() -> dict[str, Any]:
    return {
        "ok": False,
        "error": "vision_unavailable: 未配置多模态视觉模型（VISION_PROVIDER/VISION_BASE_URL/VISION_API_KEY/VISION_MODEL）。"
                 "请用 vision_environment 查看，或改用 vision_ocr 兜底。",
    }


def response(message_id: Any, result: Any = None, error: dict[str, Any] | None = None) -> dict[str, Any]:
    payload = {"jsonrpc": "2.0", "id": message_id}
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
            text = json.dumps(result, ensure_ascii=False, indent=2, default=str)
            return response(mid, {
                "content": [{"type": "text", "text": text}],
                "structuredContent": result,
                "isError": not bool(result.get("ok", True)) if isinstance(result, dict) else False,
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
        except Exception as exc:  # noqa: BLE001
            _emit(response(None, error={"code": -32700, "message": str(exc)}))


if __name__ == "__main__":
    main()
