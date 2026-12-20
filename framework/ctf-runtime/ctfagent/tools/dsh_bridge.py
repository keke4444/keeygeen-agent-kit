"""KeeYGeeN → DSH bridge v2: evidence-preserving, lifecycle-aware delegation.

KeeYGeeN owns task state, total budget and final verification. DSH is an execution
provider. Every call gets an operation id, durable raw output, execution context,
input hashes, DSH session reference and actual tool-call evidence.
"""
from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
from typing import Any
import hashlib
import json
import os
import re
import signal
import subprocess
import time
import uuid

from .base_tool import BaseTool
from .capability_health import CapabilityHealthDirectory, DSHBudgetLedger

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DSH_BIN = os.environ.get("DSH_BIN") or str(PROJECT_ROOT / "dsh-app/node_modules/.bin/dsh")
DSH_PROFILE = os.environ.get("DSH_PROFILE") or "keey"
DSH_HOME = os.environ.get("DSH_RUN_HOME") or "/home/kali"
DSH_ENV_FILE = Path(os.environ.get("DSH_ENV_FILE") or (PROJECT_ROOT / ".env"))
DSH_RUN_USER = os.environ.get("DSH_RUN_USER") or "kali"
DSH_PROVIDER_PATCH = Path(os.environ.get("DSH_PROVIDER_PATCH") or
                          (PROJECT_ROOT / "deploy/keey-headless-provider.patch.yml"))
DSH_MCP_PATCH = Path(os.environ.get("DSH_MCP_PATCH") or
                     (PROJECT_ROOT / "deploy/keey-headless-mcp.patch.yml"))
GLOBAL_OP_ROOT = Path(os.environ.get("DSH_OPERATION_ROOT") or
                      (PROJECT_ROOT / "data/.dsh_operations"))
HEALTH_PATH = Path(os.environ.get("DSH_HEALTH_PATH") or
                   (PROJECT_ROOT / "data/.capability_health.json"))
MAX_TAIL = 20000


def _utc() -> str:
    return datetime.now(timezone.utc).isoformat()


def _load_env() -> dict[str, str]:
    env = dict(os.environ)
    env["HOME"] = DSH_HOME
    try:
        for line in DSH_ENV_FILE.read_text(encoding="utf-8", errors="ignore").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            key = key.strip()
            if key and key not in env:
                env[key] = value.strip().strip('"').strip("'")
    except OSError:
        pass
    return env


def dsh_available() -> bool:
    return Path(DSH_BIN).is_file() and DSH_PROVIDER_PATCH.is_file() and DSH_MCP_PATCH.is_file()


def _patch_command_errors(path: Path) -> list[str]:
    """启动前验证 stdio MCP 的绝对 command；明显断连不应消耗一次 DSH Agent。"""
    try:
        text = path.read_text(encoding="utf-8", errors="ignore")
    except OSError as exc:
        return [f"mcp_patch_unreadable:{exc}"]
    errors: list[str] = []
    for command in re.findall(r"(?m)^\s*command:\s*([^#\r\n]+)", text):
        value = command.strip().strip('"').strip("'")
        if value.startswith('/') and not Path(value).is_file():
            errors.append(f"mcp_command_not_found:{value}")
    return errors


def _atomic_json(path: Path, value: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(value, ensure_ascii=False, indent=2, default=str) + "\n", encoding="utf-8")
    os.replace(tmp, path)


def _read_json(path: Path) -> dict[str, Any]:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError):
        return {}


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def _op_root(work_dir: str | Path | None) -> Path:
    if work_dir:
        return Path(work_dir).resolve() / "solve" / "dsh_operations"
    return GLOBAL_OP_ROOT


def _manifest_path(operation_id: str, work_dir: str | Path | None = None) -> Path:
    roots = [_op_root(work_dir), GLOBAL_OP_ROOT]
    for root in roots:
        p = root / operation_id / "operation.json"
        if p.is_file():
            return p
    return roots[0] / operation_id / "operation.json"


def _acquire_task_lock(root: Path, operation_id: str) -> tuple[bool, Path, str]:
    """同一题工作区只允许一个 DSH 执行操作；不同题可以并行。"""
    root.mkdir(parents=True, exist_ok=True)
    lock = root / ".active-operation"
    for _ in range(2):
        try:
            fd = os.open(str(lock), os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
            os.write(fd, operation_id.encode("ascii")); os.close(fd)
            return True, lock, ""
        except FileExistsError:
            try:
                existing = lock.read_text(encoding="ascii").strip()
            except OSError:
                existing = ""
            manifest = root / existing / "operation.json" if existing else Path()
            data = _read_json(manifest) if existing else {}
            pid = int(data.get("pid") or 0)
            state = str(data.get("state") or '')
            alive = False
            if pid:
                try: os.kill(pid, 0); alive = True
                except OSError: alive = False
            # 创建锁到 Popen 写入 pid 之间存在短窗口；新鲜的 created 状态也必须阻塞。
            fresh_created = False
            if state == 'created' and manifest.is_file():
                try: fresh_created = (time.time() - manifest.stat().st_mtime) < 60
                except OSError: fresh_created = False
            if (state == "running" and alive) or fresh_created:
                return False, lock, existing
            try: lock.unlink()
            except OSError: return False, lock, existing
    return False, lock, ""


def _release_task_lock(lock: Path, operation_id: str) -> None:
    try:
        if lock.read_text(encoding="ascii").strip() == operation_id:
            lock.unlink()
    except OSError:
        pass


def _session_files() -> set[str]:
    root = Path(DSH_HOME) / ".dsh/sessions"
    try:
        return {str(p) for p in root.rglob("session.v3.jsonl.zstd") if p.is_file()}
    except OSError:
        return set()


def _find_operation_session(operation_id: str, before: set[str]) -> str:
    """按 operation_id 关联 DSH session，避免并行任务/DSH Web 抢走“最新文件”。"""
    current = _session_files()
    candidates = [Path(x) for x in (current - before)]
    # DSH 可能先创建文件再追加；没有新文件时也检查最近更新的少量候选。
    if not candidates:
        candidates = [Path(x) for x in current]
    try:
        candidates.sort(key=lambda p: p.stat().st_mtime, reverse=True)
    except OSError:
        pass
    needle = operation_id.encode("utf-8")
    for path in candidates[:20]:
        try:
            proc = subprocess.run(["zstdcat", str(path)], capture_output=True, timeout=12)
            if proc.returncode == 0 and needle in proc.stdout:
                return str(path)
        except Exception:
            continue
    return ""


def _extract_json(text: str) -> Any:
    value = (text or "").strip()
    value = re.sub(r"^```(?:json)?\s*", "", value)
    value = re.sub(r"\s*```$", "", value)
    try:
        return json.loads(value)
    except ValueError:
        pass
    matches = list(re.finditer(r"\{[\s\S]*\}", value))
    for m in reversed(matches):
        try:
            return json.loads(m.group(0))
        except ValueError:
            continue
    return None


def _parse_headless_json(text: str) -> dict[str, Any]:
    events: list[dict[str, Any]] = []
    session_id = ''; final_text = ''; turn_reason: Any = None
    usage = {'input_tokens': 0, 'output_tokens': 0, 'cache_read_tokens': 0,
             'cache_write_tokens': 0, 'total_tokens': 0, 'tool_calls': 0, 'steps': 0}
    calls: list[dict[str, Any]] = []; results: list[dict[str, Any]] = []
    for line in (text or '').splitlines():
        try: event = json.loads(line)
        except ValueError: continue
        if not isinstance(event, dict): continue
        events.append(event); kind = event.get('type')
        if kind == 'session': session_id = str(event.get('sessionId') or '')
        elif kind == 'final': final_text = str(event.get('text') or '')
        elif kind == 'tool_call':
            usage['tool_calls'] += 1
            calls.append({'call_id':event.get('callId'),'name':event.get('tool'),'arguments':event.get('input')})
        elif kind == 'tool_result':
            results.append({'call_id':event.get('callId'),'status':event.get('status'),
                            'result':event.get('result'),'error':event.get('error')})
        elif kind == 'status' and event.get('phase') == 'step_end':
            usage['steps'] += 1; u=event.get('usage') or {}
            usage['input_tokens'] += int(u.get('inputTokens') or 0)
            usage['output_tokens'] += int(u.get('outputTokens') or 0)
            usage['cache_read_tokens'] += int(u.get('cacheReadTokens') or 0)
            usage['cache_write_tokens'] += int(u.get('cacheWriteTokens') or 0)
            usage['total_tokens'] += int(u.get('totalTokens') or 0)
        elif kind == 'status' and event.get('phase') == 'turn_end':
            turn_reason = event.get('reason')
    by_id = {str(x.get('call_id')):x for x in results}
    for call in calls:
        res=by_id.get(str(call.get('call_id'))) or {}
        call['result_status']=res.get('status'); call['result_error']=res.get('error')
    return {'events':events,'session_id':session_id,'final_text':final_text,
            'turn_reason':turn_reason,'usage':usage,'tool_calls':calls,'tool_results':results}


def _provider_from_tool(name: str) -> str:
    m=re.match(r'^mcp__([^_].*?)__',str(name or ''))
    return f'mcp:{m.group(1)}' if m else ('dsh:local' if name else 'dsh:headless')


def _scope(work_dir: str) -> str:
    return hashlib.sha256(str(Path(work_dir).resolve()).encode()).hexdigest()[:16] if work_dir else 'global'


def _session_trace(session_path: str) -> dict[str, Any]:
    if not session_path or not Path(session_path).is_file():
        return {"tool_calls": [], "tool_results": [], "error": "session_not_found"}
    try:
        p = subprocess.run(["zstdcat", session_path], capture_output=True, timeout=15)
        if p.returncode != 0:
            return {"tool_calls": [], "tool_results": [], "error": "zstdcat_failed"}
        calls, results = [], []
        for raw in p.stdout.decode("utf-8", errors="replace").splitlines():
            try:
                event = json.loads(raw)
            except ValueError:
                continue
            kind = event.get("type")
            data = event.get("data") or {}
            if kind == "tool/call":
                calls.append({
                    "seq": event.get("seq"), "call_id": data.get("callId"),
                    "name": data.get("name"), "arguments": data.get("arguments"),
                })
            elif kind == "tool/result":
                blob = json.dumps(data, ensure_ascii=False, default=str)
                results.append({"seq": event.get("seq"), "preview": blob[:1200]})
        return {"tool_calls": calls, "tool_results": results}
    except Exception as exc:  # noqa: BLE001
        return {"tool_calls": [], "tool_results": [], "error": str(exc)[:300]}


def _kill_group(pid: int, sig: int) -> bool:
    try:
        os.killpg(pid, sig)
        return True
    except Exception:
        try:
            os.kill(pid, sig)
            return True
        except Exception:
            return False


def _resolve_skill(skill_name: str) -> tuple[str, str]:
    name = str(skill_name or "").strip()
    if not name:
        return "", ""
    if not re.fullmatch(r"[A-Za-z0-9_.-]{1,100}", name):
        raise ValueError("invalid_skill_name")
    path = (PROJECT_ROOT / "skills_dsh_reverse/skills" / name / "SKILL.md").resolve()
    base = (PROJECT_ROOT / "skills_dsh_reverse/skills").resolve()
    path.relative_to(base)
    if not path.is_file():
        raise FileNotFoundError(f"skill_not_found:{name}")
    return name, path.read_text(encoding="utf-8", errors="ignore")[:12000]


def _inputs(work_dir: str | Path | None, artifact_paths: list[str] | None,
            expected_sha256: dict[str, str] | None) -> tuple[list[dict[str, Any]], list[str]]:
    refs, errors = [], []
    base = Path(work_dir).resolve() if work_dir else None
    expected = expected_sha256 or {}
    for raw in artifact_paths or []:
        p = Path(str(raw)).expanduser().resolve()
        if base is not None:
            try:
                p.relative_to(base)
            except ValueError:
                errors.append(f"artifact_outside_work_dir:{p}")
                continue
        if not p.is_file():
            errors.append(f"artifact_not_found:{p}")
            continue
        actual = _sha256(p)
        wanted = str(expected.get(str(raw)) or expected.get(str(p)) or "").lower()
        match = not wanted or actual == wanted
        refs.append({"path": str(p), "size": p.stat().st_size,
                     "sha256": actual, "expected_sha256": wanted, "hash_match": match})
        if not match:
            errors.append(f"artifact_hash_mismatch:{p}")
    return refs, errors


def _passthrough(payload: dict[str, Any]) -> dict[str, Any]:
    payload["_keey_passthrough"] = True
    return payload


def dsh_task_status(operation_id: str, work_dir: str = "") -> dict[str, Any]:
    op = str(operation_id or "").strip()
    if not re.fullmatch(r"dsh-[a-f0-9]{16}", op):
        return _passthrough({"ok": False, "error": "invalid_operation_id"})
    path = _manifest_path(op, work_dir or None)
    data = _read_json(path)
    if not data:
        return _passthrough({"ok": False, "error": "operation_not_found", "operation_id": op})
    if data.get("state") == "running":
        pid = int(data.get("pid") or 0)
        try:
            os.kill(pid, 0)
        except OSError:
            data["state"] = "unknown"
            data["execution"]["status"] = "unknown"
            data["execution"]["reason"] = "process_disappeared_without_terminal_record"
            data["ended_at"] = _utc()
            _atomic_json(path, data)
    # status 查询本身成功；被查询操作是否成功单独保留，避免把“查到 failed 状态”
    # 误解释成 status 工具调用失败。
    data["operation_ok"] = bool(data.get("ok"))
    data["ok"] = True
    data["manifest_path"] = str(path)
    return _passthrough(data)


def dsh_task_cancel(operation_id: str, work_dir: str = "") -> dict[str, Any]:
    result = dsh_task_status(operation_id, work_dir)
    result.pop("_keey_passthrough", None)
    if not result.get("ok") and result.get("error"):
        return _passthrough(result)
    if result.get("state") != "running":
        result["cancel_note"] = "operation_not_running"
        return _passthrough(result)
    pid = int(result.get("pid") or 0)
    requested = _kill_group(pid, signal.SIGTERM)
    time.sleep(0.5)
    alive = True
    try:
        os.kill(pid, 0)
    except OSError:
        alive = False
    if alive:
        _kill_group(pid, signal.SIGKILL)
        time.sleep(0.2)
        try:
            os.kill(pid, 0)
        except OSError:
            alive = False
    result["state"] = "unknown" if alive else "cancelled"
    result["execution"]["status"] = result["state"]
    result["execution"]["cancel_requested"] = requested
    result["ended_at"] = _utc()
    path = Path(result["manifest_path"])
    result.pop("manifest_path", None)
    _atomic_json(path, result)
    result["manifest_path"] = str(path)
    return _passthrough(result)


def run_dsh_task(prompt: str, timeout: int = 600, profile: str | None = None,
                 *, work_dir: str = "", skill_name: str = "",
                 artifact_paths: list[str] | None = None,
                 expected_sha256: dict[str, str] | None = None,
                 required_tools: list[str] | None = None,
                 session_id: str = "", parent_operation_id: str = "",
                 token_budget: int | None = None, tool_call_budget: int | None = None,
                 time_budget: int | None = None,
                 health_probe: bool = False) -> dict[str, Any]:
    prompt = str(prompt or "").strip()
    if not prompt:
        return _passthrough({"ok": False, "error": "prompt_empty",
                             "execution": {"status": "invalid"},
                             "validity": {"status": "invalid", "reason": "prompt_empty"}})
    if not dsh_available():
        return _passthrough({"ok": False, "error": "dsh_capability_unavailable",
                             "execution": {"status": "invalid"},
                             "validity": {"status": "invalid", "reason": "binary_or_patch_missing"}})
    timeout = max(5, min(int(timeout or 600), 1800))
    prof = str(profile or DSH_PROFILE).strip() or "keey"
    scope_id = _scope(work_dir)
    health = CapabilityHealthDirectory(HEALTH_PATH)
    budget_ledger = DSHBudgetLedger(Path(work_dir).resolve() / 'solve/dsh_budget.json'
                                    if work_dir else GLOBAL_OP_ROOT / 'budget.json')
    allocation = budget_ledger.allocate(tokens=token_budget, calls=tool_call_budget,
                                        seconds=time_budget or timeout)
    operation_id = "dsh-" + uuid.uuid4().hex[:16]
    operation_root = _op_root(work_dir or None)
    op_dir = operation_root / operation_id
    op_dir.mkdir(parents=True, exist_ok=False)
    manifest_path = op_dir / "operation.json"
    stdout_path, stderr_path = op_dir / "events.jsonl", op_dir / "stderr.txt"
    try:
        skill_id, skill_text = _resolve_skill(skill_name)
        refs, input_errors = _inputs(work_dir or None, artifact_paths, expected_sha256)
        patch_errors = _patch_command_errors(DSH_MCP_PATCH)
        input_errors.extend(patch_errors)
        if not allocation.get('ok'):
            input_errors.append(str(allocation.get('reason') or 'dsh_budget_exhausted'))
        for name in required_tools or []:
            provider = _provider_from_tool(name)
            usable, item = health.usable(provider, name, scope_id)
            if not usable and not health_probe:
                input_errors.append(f'capability_unavailable:{name}:{item.get("reason")}')
    except Exception as exc:  # noqa: BLE001
        skill_id, skill_text, refs, input_errors = "", "", [], [str(exc)]
    base: dict[str, Any] = {
        "ok": False, "operation_id": operation_id, "state": "created",
        "started_at": _utc(), "ended_at": "", "pid": 0,
        "parent_operation_id": parent_operation_id,
        "task": {"work_dir": str(Path(work_dir).resolve()) if work_dir else "", "scope": scope_id},
        "session": {"requested_id": session_id, "session_id": "", "resumed": bool(session_id)},
        "execution": {"status": "created", "location": {"host": os.uname().nodename,
                       "cwd": DSH_HOME, "user": DSH_RUN_USER, "profile": prof},
                       "returncode": None, "duration_s": 0, "timed_out": False},
        "observation": {"text": "", "structured": None},
        "validity": {"status": "unknown", "reason": "not_started"},
        "resources": {"manifest": str(manifest_path), "event_stream": str(stdout_path),
                      "raw_stdout": str(stdout_path),  # v2 compatibility alias
                      "raw_stderr": str(stderr_path), "dsh_session": "", "inputs": refs},
        "contract": {"skill_name": skill_id, "required_tools": list(required_tools or [])},
        "budget": {"allocation": allocation, "usage": {}, "overrun": False},
    }
    if input_errors:
        base["state"] = "failed"; base["ended_at"] = _utc()
        base["execution"].update(status="failed", reason="preflight_failed")
        base["validity"] = {"status": "invalid", "reason": ";".join(input_errors)}
        base["error"] = ";".join(input_errors)
        for err in input_errors:
            if err.startswith('mcp_command_not_found:'):
                health.record(provider='mcp:configuration', capability=err.split(':',1)[1],
                              scope='global', state='unavailable', reason=err, ttl_s=600,
                              operation_id=operation_id)
        _atomic_json(manifest_path, base)
        return _passthrough(base)

    locked, task_lock, existing_op = _acquire_task_lock(operation_root, operation_id)
    if not locked:
        base["state"] = "failed"; base["ended_at"] = _utc()
        base["execution"].update(status="failed", reason="task_operation_busy")
        base["validity"] = {"status": "invalid", "reason": f"another_dsh_operation_running:{existing_op}"}
        base["error"] = base["validity"]["reason"]
        _atomic_json(manifest_path, base)
        return _passthrough(base)

    subbudget = allocation['requested']
    contract_header = {
        "operation_id": operation_id, "parent_operation_id": parent_operation_id,
        "work_dir": base["task"]["work_dir"], "inputs": refs,
        "required_tools": list(required_tools or []), "subbudget": subbudget,
        "result_rule": "Use actual tool results; do not invent output. Stop within the subbudget.",
    }
    effective_prompt = "KeeYGeeN execution contract:\n" + json.dumps(contract_header, ensure_ascii=False, indent=2) + "\n"
    if skill_text:
        effective_prompt += ("\nKeeYGeeN selected Skill (already loaded; do not search another Skill):\n"
                             "--- SKILL START ---\n" + skill_text + "\n--- SKILL END ---\n")
    effective_prompt += "\nTask:\n" + prompt

    cmd = [DSH_BIN, "--profile", prof, "--patch", str(DSH_PROVIDER_PATCH),
           "--patch", str(DSH_MCP_PATCH), "--json"]
    if session_id:
        cmd.extend(["--session-id", session_id])
    cmd.append(effective_prompt)
    before_sessions = _session_files(); started = time.time()
    base["state"] = "running"; base["execution"]["status"] = "running"
    _atomic_json(manifest_path, base)
    out_f = stdout_path.open("wb"); err_f = stderr_path.open("wb")
    kwargs: dict[str, Any] = {"cwd": DSH_HOME, "env": _load_env(),
                              "stdout": out_f, "stderr": err_f, "start_new_session": True}
    if os.geteuid() == 0: kwargs.update(user=DSH_RUN_USER, group=DSH_RUN_USER)
    effective_timeout = max(5, min(timeout, int(subbudget['seconds'])))
    try:
        proc = subprocess.Popen(cmd, **kwargs); base["pid"] = proc.pid; _atomic_json(manifest_path, base)
        try:
            returncode = proc.wait(timeout=effective_timeout)
            state = "completed" if returncode == 0 else "failed"
        except subprocess.TimeoutExpired:
            base["execution"]["timed_out"] = True; _kill_group(proc.pid, signal.SIGTERM)
            try: returncode = proc.wait(timeout=5); state = "cancelled"
            except subprocess.TimeoutExpired:
                _kill_group(proc.pid, signal.SIGKILL)
                try: returncode = proc.wait(timeout=3); state = "cancelled"
                except subprocess.TimeoutExpired: returncode, state = None, "unknown"
    except Exception as exc:  # noqa: BLE001
        returncode, state = None, "failed"; base["error"] = f"dsh_launch_failed:{exc}"
    finally:
        out_f.close(); err_f.close()

    duration = round(time.time() - started, 3)
    stdout = stdout_path.read_text(encoding="utf-8", errors="replace") if stdout_path.exists() else ""
    stderr = stderr_path.read_text(encoding="utf-8", errors="replace") if stderr_path.exists() else ""
    stream = _parse_headless_json(stdout)
    final_text = stream.get('final_text') or ''
    session_id_out = stream.get('session_id') or session_id
    session_ref = _find_operation_session(operation_id, before_sessions)
    trace = _session_trace(session_ref)
    calls = stream.get('tool_calls') or []
    observed = [str(x.get('name') or '') for x in calls]
    successful = [str(x.get('name') or '') for x in calls if x.get('result_status') == 'completed' and not x.get('result_error')]
    missing = [x for x in (required_tools or []) if x not in successful]
    structured = _extract_json(final_text)
    usage = dict(stream.get('usage') or {})
    usage['duration_s'] = duration
    ledger_after = budget_ledger.commit(operation_id, usage, state)
    overrun = (usage.get('total_tokens',0) > subbudget['tokens'] or
               usage.get('tool_calls',0) > subbudget['tool_calls'] or
               duration > subbudget['seconds'])
    protocol = "ok"
    if "AUTH:" in stderr or "INVALID_CREDENTIAL" in stderr: protocol = "auth_error"
    elif state == "failed": protocol = "process_error"
    elif state in ("cancelled", "unknown"): protocol = "result_unknown"
    elif not final_text.strip(): protocol = "empty_response"
    if state == "completed" and returncode == 0 and not missing:
        validity = {"status": "valid", "reason": "required tool results present"}; ok = True
    elif state in ("cancelled", "unknown"):
        validity = {"status": "unknown", "reason": "timeout/cancellation may follow partial side effects"}; ok = False
    else:
        reason=f"protocol={protocol}" + ((";missing_successful_tools="+','.join(missing)) if missing else '')
        validity={"status":"invalid","reason":reason}; ok=False
    base.update(ok=ok, state=state, ended_at=_utc())
    base["session"].update(session_id=session_id_out, resumed=bool(session_id))
    base["execution"].update(status=state, returncode=returncode, duration_s=duration,
                             protocol_status=protocol, turn_reason=stream.get('turn_reason'))
    base["observation"]={"text":final_text[-MAX_TAIL:],"structured":structured,
                         "stderr_tail":stderr[-MAX_TAIL:]}
    base["validity"]=validity; base["resources"]["dsh_session"]=session_ref
    base["trace"]={
        "tool_calls": calls,  # v2 compatibility alias; JSON stream is authoritative
        "tool_results": stream.get('tool_results',[]),
        "json_events": {"tool_calls":calls,"tool_results":stream.get('tool_results',[])},
        "session":trace,
    }
    base["contract"].update(observed_tools=observed, successful_tools=successful,
                            missing_required_tools=missing)
    base["budget"]={"allocation":allocation,"usage":usage,"overrun":overrun,"ledger_after":ledger_after}
    base["answer"]=final_text[-MAX_TAIL:]
    if not ok: base["error"]=base.get("error") or validity["reason"]

    # Scope-aware health: global auth/config failures; target-scoped MCP/timeout failures.
    metrics={'duration_s':duration,'tokens':usage.get('total_tokens',0),'tool_calls':usage.get('tool_calls',0)}
    if protocol == 'auth_error':
        health.record(provider='dsh:headless',capability='model',scope='global',state='unavailable',
                      reason=protocol,ttl_s=600,operation_id=operation_id,metrics=metrics)
    elif state in ('cancelled','unknown'):
        health.record(provider='dsh:headless',capability='runtime',scope=scope_id,state='degraded',
                      reason=validity['reason'],ttl_s=60,operation_id=operation_id,metrics=metrics)
    else:
        health.record(provider='dsh:headless',capability='runtime',scope=scope_id,state='healthy',
                      reason='operation_completed',ttl_s=300,operation_id=operation_id,metrics=metrics)
    for name in required_tools or []:
        provider=_provider_from_tool(name)
        health.record(provider=provider,capability=name,scope=scope_id,
                      state='healthy' if name in successful else 'unavailable',
                      reason='tool_result_completed' if name in successful else 'required_tool_missing_or_failed',
                      ttl_s=300 if name in successful else 60,operation_id=operation_id,metrics=metrics)
    _atomic_json(manifest_path, base); _release_task_lock(task_lock, operation_id)
    return _passthrough(base)


def dsh_task_resume(operation_id: str, prompt: str, timeout: int = 600,
                    required_tools: list[str] | None = None, work_dir: str = "",
                    token_budget: int | None = None, tool_call_budget: int | None = None,
                    time_budget: int | None = None) -> dict[str, Any]:
    path=_manifest_path(str(operation_id),work_dir or None); prior=_read_json(path)
    if not prior:
        return _passthrough({'ok':False,'error':'operation_not_found'})
    if prior.get('state')=='running':
        return _passthrough({'ok':False,'error':'operation_still_running','operation_id':operation_id})
    prior_work=str((prior.get('task') or {}).get('work_dir') or '')
    if work_dir and str(Path(work_dir).resolve()) != prior_work:
        return _passthrough({'ok':False,'error':'operation_workspace_mismatch'})
    sid=str((prior.get('session') or {}).get('session_id') or '')
    if not sid:
        return _passthrough({'ok':False,'error':'session_id_unavailable','operation_id':operation_id})
    inputs=(prior.get('resources') or {}).get('inputs') or []
    paths=[str(x.get('path')) for x in inputs if x.get('path')]
    hashes={str(x.get('path')):str(x.get('sha256')) for x in inputs if x.get('path') and x.get('sha256')}
    skill=str((prior.get('contract') or {}).get('skill_name') or '')
    req=required_tools if required_tools is not None else list((prior.get('contract') or {}).get('required_tools') or [])
    return run_dsh_task(prompt,timeout,work_dir=prior_work,skill_name=skill,
                        artifact_paths=paths,expected_sha256=hashes,required_tools=req,
                        session_id=sid,parent_operation_id=str(operation_id),
                        token_budget=token_budget,tool_call_budget=tool_call_budget,time_budget=time_budget,
                        health_probe=True)


def dsh_capability_health(work_dir: str = "", include_expired: bool = False) -> dict[str, Any]:
    snap=CapabilityHealthDirectory(HEALTH_PATH).snapshot(_scope(work_dir) if work_dir else '',include_expired)
    return _passthrough({'ok':True,'health':snap})


def dsh_budget_status(work_dir: str = "") -> dict[str, Any]:
    path=Path(work_dir).resolve()/ 'solve/dsh_budget.json' if work_dir else GLOBAL_OP_ROOT/'budget.json'
    return _passthrough({'ok':True,'budget':DSHBudgetLedger(path).snapshot()})


class DSHTaskTool(BaseTool):
    @property
    def function_config(self) -> dict[str, Any]:
        return {"name": "dsh_task", "description":
            "Delegate one bounded task to DSH. KeeYGeeN remains scheduler. Preserves operation id, raw output, input hashes, DSH session and actual tool-call trace. Timeout is not auto-retried.",
            "parameters": {"type": "object", "properties": {
                "prompt": {"type": "string", "description": "Bounded objective, stop conditions and evidence format."},
                "skill_name": {"type": "string", "description": "Optional preselected short Skill loaded by KeeYGeeN."},
                "artifact_paths": {"type": "array", "items": {"type": "string"}},
                "expected_sha256": {"type": "object", "additionalProperties": {"type": "string"}},
                "required_tools": {"type": "array", "items": {"type": "string"}},
                "timeout": {"type": "integer", "minimum": 5, "maximum": 1800, "default": 600},
                "token_budget": {"type": "integer", "minimum": 1, "description": "本次 DSH token 子预算"},
                "tool_call_budget": {"type": "integer", "minimum": 1, "description": "本次 DSH 工具调用子预算"},
                "time_budget": {"type": "integer", "minimum": 5, "description": "本次 DSH 秒数子预算"},
            }, "required": ["prompt"]},
            "x-keeygeen": {"execution_location": "dsh-headless", "session_scope": "one-operation",
                            "side_effects": "depends-on-delegated-tools", "health_scope": "provider+profile+patch"}}

    def execute(self, prompt: str, timeout: int = 600, skill_name: str = "",
                artifact_paths: list[str] | None = None,
                expected_sha256: dict[str, str] | None = None,
                required_tools: list[str] | None = None, work_dir: str = "",
                token_budget: int | None = None, tool_call_budget: int | None = None,
                time_budget: int | None = None) -> dict[str, Any]:
        return run_dsh_task(prompt, timeout, work_dir=work_dir, skill_name=skill_name,
                            artifact_paths=artifact_paths, expected_sha256=expected_sha256,
                            required_tools=required_tools, token_budget=token_budget,
                            tool_call_budget=tool_call_budget, time_budget=time_budget)


class DSHTaskStatusTool(BaseTool):
    @property
    def function_config(self) -> dict[str, Any]:
        return {"name": "dsh_task_status", "description": "Query the original DSH operation; never starts a duplicate.",
                "parameters": {"type": "object", "properties": {"operation_id": {"type": "string"}},
                               "required": ["operation_id"]}}
    def execute(self, operation_id: str, work_dir: str = "") -> dict[str, Any]:
        return dsh_task_status(operation_id, work_dir)


class DSHTaskCancelTool(BaseTool):
    @property
    def function_config(self) -> dict[str, Any]:
        return {"name": "dsh_task_cancel", "description": "Request cancellation of a running DSH operation and report cancelled or unknown.",
                "parameters": {"type": "object", "properties": {"operation_id": {"type": "string"}},
                               "required": ["operation_id"]}}
    def execute(self, operation_id: str, work_dir: str = "") -> dict[str, Any]:
        return dsh_task_cancel(operation_id, work_dir)


class DSHTaskResumeTool(BaseTool):
    @property
    def function_config(self) -> dict[str, Any]:
        return {"name":"dsh_task_resume","description":"Resume the exact persisted DSH session from a prior operation; never starts an unrelated history.",
                "parameters":{"type":"object","properties":{
                    "operation_id":{"type":"string"},"prompt":{"type":"string"},
                    "required_tools":{"type":"array","items":{"type":"string"}},
                    "timeout":{"type":"integer","minimum":5,"maximum":1800,"default":600},
                    "token_budget":{"type":"integer","minimum":1},
                    "tool_call_budget":{"type":"integer","minimum":1},
                    "time_budget":{"type":"integer","minimum":5}},
                    "required":["operation_id","prompt"]}}
    def execute(self,operation_id:str,prompt:str,timeout:int=600,
                required_tools:list[str]|None=None,work_dir:str="",
                token_budget:int|None=None,tool_call_budget:int|None=None,
                time_budget:int|None=None)->dict[str,Any]:
        return dsh_task_resume(operation_id,prompt,timeout,required_tools,work_dir,
                               token_budget,tool_call_budget,time_budget)


class DSHCapabilityHealthTool(BaseTool):
    @property
    def function_config(self)->dict[str,Any]:
        return {"name":"dsh_capability_health","description":"List target/time-scoped DSH and MCP capability health before selecting a provider.",
                "parameters":{"type":"object","properties":{"include_expired":{"type":"boolean","default":False}}}}
    def execute(self,include_expired:bool=False,work_dir:str="")->dict[str,Any]:
        return dsh_capability_health(work_dir,include_expired)


class DSHBudgetStatusTool(BaseTool):
    @property
    def function_config(self)->dict[str,Any]:
        return {"name":"dsh_budget_status","description":"Show per-task DSH token, tool-call, time usage, reserves and remaining budget.",
                "parameters":{"type":"object","properties":{}}}
    def execute(self,work_dir:str="")->dict[str,Any]:
        return dsh_budget_status(work_dir)


# Compatibility functions
def tool_dsh_task(prompt: str, timeout: int = 600, **kwargs: Any) -> dict[str, Any]:
    return run_dsh_task(prompt, timeout, **kwargs)


if __name__ == "__main__":
    print(json.dumps(run_dsh_task("只回复 JSON：{\"bridge\":\"ok\"}", timeout=120),
                     ensure_ascii=False, indent=2))
