"""MCP Bridge: 让 DSH 能给 KeeYGeeN CTF Agent 下放/跟踪任务。

通过 stdio JSON-RPC 通信，兼容 DSH 的 @deepseek-ai/dsh-mcp-client。
内部通过 HTTP 调用 KeeYGeeN 工作台 API（TaskManager），因此这里建出来的任务
就是 KeeYGeeN 自己的任务——会真实出现在工作台「任务总览」里。

鉴权：KeeYGeeN 在 AUTH_MODE=session 下要求 /api/* 带 keesess cookie，
非 GET 还需 X-Requested-With 头。本进程用 WORKBENCH_PASSWORD 自动登录一次。

配置（环境变量）：
  KEEYGEEN_BASE_URL   默认 http://127.0.0.1:8000
  KEEYGEEN_PASSWORD   缺省时从 <项目>/.env 的 WORKBENCH_PASSWORD 读取
  KEEYGEEN_ENV_FILE   默认 <项目>/.env
"""
from __future__ import annotations

import json
import os
import re
import sys
import time
from pathlib import Path
from typing import Any

PROJECT_ROOT = Path(__file__).resolve().parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

try:
    import requests
except ImportError:  # pragma: no cover - requests 是 requirements.txt 的声明依赖
    requests = None  # type: ignore[assignment]

BASE_URL = os.environ.get("KEEYGEEN_BASE_URL", "http://127.0.0.1:8000").rstrip("/")
ENV_FILE = Path(os.environ.get("KEEYGEEN_ENV_FILE", str(PROJECT_ROOT / ".env")))
CANON = ["Web", "Pwn", "Reverse", "Crypto", "Misc", "Forensics"]

SERVER_INFO = {
    "name": "keeygeen-tasks",
    "version": "1.0.0",
    "description": "KeeYGeeN CTF Agent task dispatch: create / list / status / guidance / abort",
}

_session: "requests.Session | None" = None


# ── 鉴权 ────────────────────────────────────────────────────────────────────

def _read_password() -> str:
    pw = os.environ.get("KEEYGEEN_PASSWORD", "").strip()
    if pw:
        return pw
    try:
        for line in ENV_FILE.read_text(encoding="utf-8", errors="ignore").splitlines():
            m = re.match(r"^\s*WORKBENCH_PASSWORD\s*=\s*(.+?)\s*$", line)
            if m:
                return m.group(1).strip().strip('"').strip("'")
    except OSError:
        pass
    return ""


def _get_session() -> "requests.Session":
    """惰性登录并复用会话（登录态存于 cookie）。"""
    global _session
    if _session is not None:
        return _session
    if requests is None:
        raise RuntimeError("requests 不可用，请先 pip install requests")
    s = requests.Session()
    pw = _read_password()
    if pw:
        r = s.post(f"{BASE_URL}/api/login", json={"password": pw}, timeout=15)
        if r.status_code != 200:
            raise RuntimeError(f"登录 KeeYGeeN 失败: HTTP {r.status_code} {r.text[:200]}")
    _session = s
    return s


def _headers() -> dict[str, str]:
    # 非 GET 请求必须带该头，否则 auth_middleware 返回 403
    return {"X-Requested-With": "XMLHttpRequest"}


# ── HTTP 封装 ───────────────────────────────────────────────────────────────

def _get(path: str, **params: Any) -> Any:
    s = _get_session()
    r = s.get(f"{BASE_URL}{path}", params={k: v for k, v in params.items() if v is not None}, timeout=30)
    if r.status_code == 401:
        # 会话过期：清掉重登一次
        _reset_session()
        r = _get_session().get(f"{BASE_URL}{path}", params=params, timeout=30)
    r.raise_for_status()
    return r.json()


def _post_json(path: str, payload: dict[str, Any]) -> Any:
    s = _get_session()
    r = s.post(f"{BASE_URL}{path}", json=payload, headers=_headers(), timeout=60)
    if r.status_code == 401:
        _reset_session()
        r = _get_session().post(f"{BASE_URL}{path}", json=payload, headers=_headers(), timeout=60)
    if r.status_code >= 400:
        raise RuntimeError(f"HTTP {r.status_code}: {r.text[:300]}")
    return r.json()


def _post_form(path: str, form: dict[str, Any]) -> Any:
    s = _get_session()
    data = {k: str(v) for k, v in form.items() if v is not None}
    r = s.post(f"{BASE_URL}{path}", data=data, headers=_headers(), timeout=120)
    if r.status_code == 401:
        _reset_session()
        r = _get_session().post(f"{BASE_URL}{path}", data=data, headers=_headers(), timeout=120)
    if r.status_code >= 400:
        raise RuntimeError(f"HTTP {r.status_code}: {r.text[:300]}")
    return r.json()


def _reset_session() -> None:
    global _session
    _session = None


# ── 任务视图 ────────────────────────────────────────────────────────────────

def _task_summary(t: dict[str, Any]) -> dict[str, Any]:
    return {
        "task_id": t.get("id") or t.get("task_id") or "",
        "name": t.get("name") or t.get("title") or "",
        "zone": t.get("zone") or "",
        "status": t.get("status") or "unknown",
        "points": t.get("points") or 0,
        "solved": bool(t.get("flag")),
        "updated_at": t.get("updated_at") or "",
    }


def _all_tasks() -> list[dict[str, Any]]:
    state = _get("/api/state")
    return list(state.get("tasks") or [])


def _find_task(task_id: str) -> dict[str, Any] | None:
    for t in _all_tasks():
        if (t.get("id") or t.get("task_id")) == task_id:
            return t
    return None


def _wait_for_task(prefix: str, name: str, timeout: float = 20.0) -> dict[str, Any] | None:
    """任务在工作台是异步落库的，刚创建后需要短暂轮询。"""
    deadline = time.time() + timeout
    while time.time() < deadline:
        tasks = _all_tasks()
        for t in tasks:
            tid = str(t.get("id") or t.get("task_id") or "")
            if prefix and tid.startswith(prefix):
                return t
        for t in tasks:
            if name and (t.get("name") or t.get("title")) == name:
                return t
        time.sleep(1.0)
    return None


# ── 工具定义 ────────────────────────────────────────────────────────────────

def tool_definitions() -> list[dict[str, Any]]:
    return [
        {
            "name": "keeygeen_task_create",
            "description": (
                "给 KeeYGeeN CTF Agent 下放一个解题任务。任务会真实出现在工作台「任务总览」，"
                "由 KeeYGeeN 自己的 Agent 后台执行。返回 task_id 供后续跟踪。"
                "kind='local' 用于自建题（需 category）；kind='competition' 用于已接入的比赛题目。"
            ),
            "inputSchema": {
                "type": "object",
                "properties": {
                    "name": {"type": "string", "description": "题目名称"},
                    "kind": {"type": "string", "enum": ["local", "competition"], "default": "local"},
                    "category": {
                        "type": "string",
                        "enum": CANON,
                        "description": "题目方向（kind=local 必填）",
                    },
                    "description": {"type": "string", "description": "题面/描述（kind=local）"},
                    "url": {"type": "string", "description": "题目地址（可空）"},
                    "prompt": {"type": "string", "description": "额外给 Agent 的操作提示（可空）"},
                    "model": {"type": "string", "description": "指定模型（可空=用默认）"},
                    "no_recon": {"type": "boolean", "default": False, "description": "跳过侦察阶段"},
                    "slug": {"type": "string", "description": "比赛题目 slug（kind=competition，可空）"},
                },
                "required": ["name"],
            },
        },
        {
            "name": "keeygeen_task_list",
            "description": "列出 KeeYGeeN 工作台的任务（可按状态过滤）。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "status": {"type": "string", "description": "按状态过滤，如 running/completed/failed/paused"},
                    "limit": {"type": "integer", "default": 50},
                },
            },
        },
        {
            "name": "keeygeen_task_status",
            "description": "查询单个 KeeYGeeN 任务的详细状态（含 flag 是否已拿到）。",
            "inputSchema": {
                "type": "object",
                "properties": {"task_id": {"type": "string"}},
                "required": ["task_id"],
            },
        },
        {
            "name": "keeygeen_task_guidance",
            "description": "给正在运行的 KeeYGeeN 任务追加一条操作指引。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "task_id": {"type": "string"},
                    "message": {"type": "string"},
                },
                "required": ["task_id", "message"],
            },
        },
        {
            "name": "keeygeen_task_abort",
            "description": "中止一个 KeeYGeeN 任务。",
            "inputSchema": {
                "type": "object",
                "properties": {"task_id": {"type": "string"}},
                "required": ["task_id"],
            },
        },
        {
            "name": "keeygeen_task_overview",
            "description": "查看 KeeYGeeN 工作台总览：任务计数、已完成数、分数、运行状态。",
            "inputSchema": {"type": "object", "properties": {}},
        },
    ]


def _text(payload: Any) -> dict[str, Any]:
    if not isinstance(payload, str):
        payload = json.dumps(payload, ensure_ascii=False, indent=2)
    return {"content": [{"type": "text", "text": payload}]}


def _error(message: str) -> dict[str, Any]:
    return {"content": [{"type": "text", "text": message}], "isError": True}


def call_tool(name: str, arguments: dict[str, Any]) -> dict[str, Any]:
    if name == "keeygeen_task_create":
        task_name = str(arguments.get("name", "")).strip()
        if not task_name:
            return _error("name 不能为空")
        kind = arguments.get("kind") or "local"
        no_recon = bool(arguments.get("no_recon") or False)
        model = str(arguments.get("model") or "")

        if kind == "competition":
            resp = _post_json("/api/solve", {
                "name": task_name,
                "slug": arguments.get("slug") or None,
                "auto": True,
                "no_recon": no_recon,
                "model": model,
            })
            task = _wait_for_task("", task_name, timeout=20)
            return _text({
                "accepted": resp.get("accepted", True),
                "kind": "competition",
                "task": _task_summary(task) if task else None,
                "note": "任务已提交 KeeYGeeN；若 task 为 null，请稍后用 keeygeen_task_list 查询。",
            })

        category = str(arguments.get("category") or "").strip()
        if category not in CANON:
            return _error(f"kind=local 需要 category，取值之一：{CANON}")
        resp = _post_form("/api/local-solve", {
            "name": task_name,
            "description": arguments.get("description") or "",
            "url": arguments.get("url") or "",
            "category": category,
            "prompt": arguments.get("prompt") or "",
            "model": model,
            "no_recon": "true" if no_recon else "false",
        })
        workspace = resp.get("workspace") or ""
        task = _wait_for_task(workspace, task_name, timeout=25)
        return _text({
            "accepted": resp.get("accepted", True),
            "kind": "local",
            "workspace": workspace,
            "task": _task_summary(task) if task else None,
            "note": "任务已下放，会在 KeeYGeeN「任务总览」出现并由其 Agent 后台执行。",
        })

    if name == "keeygeen_task_list":
        status = (arguments.get("status") or "").strip()
        limit = int(arguments.get("limit") or 50)
        tasks = [_task_summary(t) for t in _all_tasks()]
        if status:
            tasks = [t for t in tasks if t["status"] == status]
        tasks.sort(key=lambda x: x["updated_at"], reverse=True)
        return _text({"count": len(tasks), "tasks": tasks[:limit]})

    if name == "keeygeen_task_status":
        task_id = str(arguments.get("task_id", "")).strip()
        t = _find_task(task_id)
        if not t:
            return _error(f"未找到任务 '{task_id}'")
        detail = _task_summary(t)
        for key in ("flag", "error", "progress", "stage", "workspace"):
            if key in t:
                detail[key] = t.get(key)
        return _text(detail)

    if name == "keeygeen_task_guidance":
        task_id = str(arguments.get("task_id", "")).strip()
        message = str(arguments.get("message", "")).strip()
        if not task_id or not message:
            return _error("task_id 与 message 均不能为空")
        resp = _post_json(f"/api/tasks/{task_id}/guidance", {"message": message})
        return _text({"ok": resp.get("ok", True), "task_id": task_id})

    if name == "keeygeen_task_abort":
        task_id = str(arguments.get("task_id", "")).strip()
        if not task_id:
            return _error("task_id 不能为空")
        resp = _post_json(f"/api/tasks/{task_id}/abort", {})
        return _text({"ok": resp.get("ok", True), "task_id": task_id, "status": "aborted"})

    if name == "keeygeen_task_overview":
        state = _get("/api/state")
        tasks = state.get("tasks") or []
        return _text({
            "runtime_status": state.get("status"),
            "total_tasks": len(tasks),
            "running": sum(1 for t in tasks if t.get("status") == "running"),
            "completed": sum(1 for t in tasks if t.get("status") == "completed"),
            "failed": sum(1 for t in tasks if t.get("status") == "failed"),
            "total_score": state.get("total_score"),
            "total_solved": state.get("total_solved"),
            "zones": state.get("zones"),
        })

    return _error(f"未知工具 '{name}'")


def main() -> None:
    """MCP stdio 主循环"""
    for line in sys.stdin:
        try:
            request = json.loads(line)
            method = request.get("method")
            params = request.get("params", {})
            req_id = request.get("id")

            if method == "initialize":
                response = {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {
                        "protocolVersion": "2024-11-05",
                        "capabilities": {"tools": {}},
                        "serverInfo": SERVER_INFO,
                    },
                }
            elif method == "tools/list":
                response = {"jsonrpc": "2.0", "id": req_id, "result": {"tools": tool_definitions()}}
            elif method == "tools/call":
                try:
                    result = call_tool(params.get("name", ""), params.get("arguments", {}))
                    response = {"jsonrpc": "2.0", "id": req_id, "result": result}
                except Exception as e:  # noqa: BLE001
                    response = {"jsonrpc": "2.0", "id": req_id,
                                "error": {"code": -32603, "message": f"Tool execution failed: {e}"}}
            elif method in ("notifications/initialized", "initialized"):
                continue
            else:
                response = {"jsonrpc": "2.0", "id": req_id,
                            "error": {"code": -32601, "message": f"Method not found: {method}"}}

            print(json.dumps(response, ensure_ascii=False), flush=True)

        except json.JSONDecodeError:
            continue
        except Exception as e:  # noqa: BLE001
            print(json.dumps({"jsonrpc": "2.0", "id": None,
                              "error": {"code": -32700, "message": f"Parse error: {e}"}},
                             ensure_ascii=False), flush=True)


def _selftest() -> int:
    """只读自检：登录 + 总览 + 列表，不创建任务。"""
    print(f"base_url = {BASE_URL}")
    print(f"env_file = {ENV_FILE} (密码已读到: {bool(_read_password())})")
    print("overview:", call_tool("keeygeen_task_overview", {})["content"][0]["text"].replace("\n", " ")[:200])
    res = json.loads(call_tool("keeygeen_task_list", {"limit": 3})["content"][0]["text"])
    print(f"tasks: {res['count']}")
    for t in res["tasks"]:
        print("   ", t["task_id"], "|", t["status"], "|", t["name"])
    return 0


if __name__ == "__main__":
    if "--selftest" in sys.argv:
        raise SystemExit(_selftest())
    main()
