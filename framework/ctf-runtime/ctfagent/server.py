from __future__ import annotations

from pathlib import Path
from typing import Any
from datetime import datetime
import asyncio
import json
import re
import threading
import uuid

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from ..agent import Agent
from ..config import Config
from ..workspace import Workspace
from ..toolbox_service import CTFToolbox


class ConversationStore:
    def __init__(self, root_path: Path):
        self.root_path = Path(root_path)


class DashboardTaskStore:
    def __init__(self, root_path: Path):
        self.root_path = Path(root_path)


class TaskManager:
    def __init__(self, root_path: Path):
        self.root_path = Path(root_path)
        self.conversations = ConversationStore(root_path)
        self.store = DashboardTaskStore(root_path)
        self._trace_samples: dict[str, dict[str, Any]] = {}
        self.tasks: dict[str, dict[str, Any]] = {}
        self.conversation_items: dict[str, dict[str, Any]] = {}
        self.logs: list[dict[str, Any]] = []
        self.status = 'idle'
        self._event_listeners: list[asyncio.Queue] = []
        self._lock = threading.Lock()

    def reset_runtime_state(self, conv: dict[str, Any]) -> dict[str, Any]:
        conv['runtime'] = {
            'pending_events': [],
            'event_log': [],
            'event_seq': 0,
            'active_focus_name': '',
            'active_focus_status': '',
            'active_focus_flag': '',
        }
        return conv

    def _runtime(self, conv: dict[str, Any]) -> dict[str, Any]:
        rt = conv.setdefault('runtime', {})
        rt.setdefault('pending_events', [])
        rt.setdefault('event_log', [])
        rt.setdefault('event_seq', 0)
        rt.setdefault('active_focus_name', '')
        rt.setdefault('active_focus_status', '')
        rt.setdefault('active_focus_flag', '')
        return rt

    def _append_event(self, conv: dict[str, Any], event_kind: str, event_type: str, payload: dict[str, Any]) -> dict[str, Any]:
        rt = self._runtime(conv)
        seq = int(rt.get('event_seq') or 0) + 1
        rt['event_seq'] = seq
        event = {
            'seq': seq,
            'time': datetime.now().isoformat(),
            'kind': event_kind,
            'type': event_type,
            'payload': payload,
        }
        rt['pending_events'] = rt.get('pending_events', []) + [event]
        rt['event_log'] = rt.get('event_log', []) + [event]
        return conv

    def _append_raw_event(self, conv: dict[str, Any], event_type: str, payload: dict[str, Any]) -> dict[str, Any]:
        return self._append_event(conv, 'raw', event_type, payload)

    def _append_derived_event(self, conv: dict[str, Any], event_type: str, payload: dict[str, Any]) -> dict[str, Any]:
        return self._append_event(conv, 'derived', event_type, payload)

    def _pending_events(self, conv: dict[str, Any]) -> list[dict[str, Any]]:
        rt = self._runtime(conv)
        items = rt.get('pending_events', [])
        result: list[dict[str, Any]] = []
        for item in items:
            if isinstance(item, dict) and item.get('type'):
                result.append(item)
        return result

    def _consume_pending_events(self, conv: dict[str, Any]) -> tuple[list[dict[str, Any]], dict[str, Any]]:
        rt = self._runtime(conv)
        items = sorted(self._pending_events(conv), key=lambda x: int(x.get('seq') or 0))
        rt['pending_events'] = []
        return items, conv

    def _narrator_snapshot(self, conv: dict[str, Any]) -> dict[str, str]:
        rt = self._runtime(conv)
        return {
            'focus_name': str(rt.get('active_focus_name', '')),
            'focus_status': str(rt.get('active_focus_status', '')),
            'focus_flag': str(rt.get('active_focus_flag', '')),
        }

    def _raw_events_for_narrator(self, events: list[dict[str, Any]]) -> list[dict[str, Any]]:
        result: list[dict[str, Any]] = []
        for event in events:
            if event.get('kind') == 'raw':
                result.append(event)
        return result

    def _derived_events_for_narrator(self, events: list[dict[str, Any]]) -> list[dict[str, Any]]:
        result: list[dict[str, Any]] = []
        for event in events:
            if event.get('kind') != 'derived':
                continue
            if event.get('type') != 'task_update':
                continue
            payload = event.get('payload') or {}
            if payload.get('scope') == 'foreground':
                continue
            result.append(event)
        return result

    def _render_events_as_reply(self, conv: dict[str, Any], events: list[dict[str, Any]]) -> str:
        lines: list[str] = []
        for event in self._derived_events_for_narrator(events):
            payload = event.get('payload') or {}
            text = str(payload.get('text', '')).strip()
            text = ' '.join(text.split())
            if text:
                lines.append(text)
        if not lines:
            return ''
        if len(lines) == 1:
            return '后台进展：' + lines[0]
        return '后台进展：' + '；'.join(lines[:4])

    def _event_taxonomy_version(self) -> str:
        return 'v1_raw_derived_split'

    def _narrator_input_schema_version(self) -> str:
        return 'v1_raw_filtered_plus_min_snapshot'

    def _check_runtime_invariants(self) -> dict[str, str]:
        return {
            'event_taxonomy_version': self._event_taxonomy_version(),
            'narrator_input_schema': self._narrator_input_schema_version(),
            'derived_filter_version': self._event_taxonomy_version(),
        }

    def load_trace_sample(self, trace_id: str) -> dict[str, Any] | None:
        return self._trace_samples.get(trace_id)

    def save_trace_sample(self, trace_id: str, conv: dict[str, Any], events: list[dict[str, Any]]) -> dict[str, Any]:
        rendered = self._render_events_as_reply(conv, events)
        data = {
            'trace_id': trace_id,
            'events': events,
            'rendered': rendered,
            'invariants': self._check_runtime_invariants(),
        }
        self._trace_samples[trace_id] = data
        return data

    def push_log(self, source: str, message: str, level: str = 'info') -> None:
        entry = {'time': datetime.now().strftime('%H:%M:%S'), 'source': source, 'message': message, 'level': level}
        with self._lock:
            self.logs.append(entry)
            self.logs = self.logs[-500:]
        self.publish({'type': 'log', 'data': entry})

    def publish(self, event: dict[str, Any]) -> None:
        dead: list[asyncio.Queue] = []
        for q in list(self._event_listeners):
            try:
                q.put_nowait(event)
            except Exception:
                dead.append(q)
        for q in dead:
            if q in self._event_listeners:
                self._event_listeners.remove(q)

    def add_listener(self) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue()
        self._event_listeners.append(q)
        return q

    def remove_listener(self, q: asyncio.Queue) -> None:
        if q in self._event_listeners:
            self._event_listeners.remove(q)

    def create_conversation(self, title: str) -> dict[str, Any]:
        conv_id = str(uuid.uuid4())
        item = {
            'conversation_id': conv_id,
            'title': title or '新对话',
            'status': 'idle',
            'task_id': '',
            'messages': [],
            'updated_at': datetime.now().isoformat(),
        }
        self.conversation_items[conv_id] = item
        return item

    def ensure_conversation(self, conversation_id: str, title: str = '新对话') -> dict[str, Any]:
        item = self.conversation_items.get(conversation_id)
        if item:
            return item
        item = {
            'conversation_id': conversation_id,
            'title': title,
            'status': 'idle',
            'task_id': '',
            'messages': [],
            'updated_at': datetime.now().isoformat(),
        }
        self.conversation_items[conversation_id] = item
        return item

    def conversation_message(self, conversation_id: str, role: str, text: str) -> None:
        conv = self.ensure_conversation(conversation_id)
        conv['messages'].append({'role': role, 'text': text})
        conv['updated_at'] = datetime.now().isoformat()

    def state_payload(self) -> dict[str, Any]:
        tasks = list(self.tasks.values())
        zones_map: dict[str, dict[str, Any]] = {}
        total_score = 0
        total_solved = 0
        for task in tasks:
            zone = str(task.get('zone') or 'Misc')
            z = zones_map.setdefault(zone, {'name': zone, 'solved': 0, 'total': 0, 'score': 0})
            z['total'] += 1
            if task.get('status') == 'completed' and task.get('flag'):
                z['solved'] += 1
                total_solved += 1
            score = int(task.get('points') or 0)
            z['score'] += score
            total_score += score
        return {
            'status': self.status,
            'zones': list(zones_map.values()),
            'tasks': tasks,
            'total_score': total_score,
            'total_solved': total_solved,
            'conversations': list(self.conversation_items.values()),
            'currentConversationId': '',
        }


class ConversationCreateRequest(BaseModel):
    title: str = '新对话'


class ChatRequest(BaseModel):
    message: str
    conversation_id: str


class SolveRequest(BaseModel):
    name: str
    slug: str | None = None
    auto: bool = True
    no_recon: bool = False


class AutoPwnRequest(BaseModel):
    url: str
    name: str
    slug: str | None = None
    cookie: str = ''
    username: str = ''
    password: str = ''
    no_submit: bool = False
    no_recon: bool = False


class ModelNamesRequest(BaseModel):
    openai_model: str = ''
    local_model_name: str = ''


class ToolboxRunRequest(BaseModel):
    tool: str
    args: list[str] = []
    mode: str = 'auto'
    cwd: str = ''
    timeout: int = 60


class ToolboxHelpRequest(BaseModel):
    tool: str
    mode: str = 'auto'


class ToolboxLabelRequest(BaseModel):
    path: str
    label: str = ''


class ToolboxRemoveRequest(BaseModel):
    path: str


def __test_parse__() -> bool:
    return True


def _url_to_name(url: str) -> str:
    """从 URL 提取比赛名，如 https://ctf.example.com/challs -> ctf-example-com"""
    import re as _re
    m = _re.search(r'https?://([^/]+)', url)
    if m:
        host = m.group(1).replace('www.', '').replace('.', '-')
        return host[:40]
    return 'ctf-' + str(abs(hash(url)) % 10000)


import os
import platform as _platform

# ── 平台检测 ──
_IS_WSL = (
    'microsoft' in _platform.uname().release.lower()
    or os.path.exists('/proc/sys/fs/binfmt_misc/WSLInterop')
)
_IS_WINDOWS = os.name == 'nt'


def _normalize_path(path: str) -> str:
    """跨平台路径转换：Win / WSL / Mac / Linux 通用。
    
    - WSL: D:\\foo → /mnt/d/foo
    - macOS/Linux: 原样保留
    - Windows: 原样保留
    """
    import re as _nre
    # 已经是 Unix 绝对路径，原样返回
    if path.startswith('/'):
        return path
    # 检测 Windows 盘符路径
    m = _nre.match(r'^([A-Za-z]):[\\/](.*)', path)
    if not m:
        return path
    drive = m.group(1).lower()
    rest = m.group(2).replace('\\', '/')
    if _IS_WSL:
        return f'/mnt/{drive}/{rest}'
    # Windows 原生环境，统一反斜杠
    if _IS_WINDOWS:
        return drive.upper() + ':\\' + rest.replace('/', '\\')
    # macOS / 原生 Linux：Windows 路径无法直接使用，保持原样
    return path


# 保留旧名字兼容
_win_to_wsl = _normalize_path


def _mask_secret(value: str) -> str:
    if not value:
        return ''
    if len(value) <= 10:
        return value[:2] + '***'
    return value[:6] + '***' + value[-4:]


def _read_env_file(path: Path) -> dict[str, str]:
    data: dict[str, str] = {}
    if not path.exists():
        return data
    for line in path.read_text(encoding='utf-8', errors='replace').splitlines():
        s = line.strip()
        if not s or s.startswith('#') or '=' not in s:
            continue
        k, v = s.split('=', 1)
        data[k.strip()] = v.strip()
    return data


def _write_env_values(path: Path, updates: dict[str, str]) -> None:
    lines = path.read_text(encoding='utf-8', errors='replace').splitlines() if path.exists() else []
    seen = set()
    out = []
    for line in lines:
        if '=' in line and not line.lstrip().startswith('#'):
            key = line.split('=', 1)[0].strip()
            if key in updates:
                out.append(f'{key}={updates[key]}')
                seen.add(key)
                continue
        out.append(line)
    for key, value in updates.items():
        if key not in seen:
            out.append(f'{key}={value}')
    path.write_text('\n'.join(out) + '\n', encoding='utf-8')


def _parse_intent(message: str) -> dict[str, Any]:
    """从用户消息中解析意图：url / workspace / local-path / unknown"""
    msg = message.strip()
    # 检测本地路径（先匹配文件扩展名，再匹配纯目录路径）
    local_match = re.search(r'((?:[A-Za-z]:[\\/]|\.?[\\/])[\w .\\/\-]+\.(?:zip|tar|tgz|gz|bz2|xz|png|jpg|jpeg|wav|mp3|ogg|pcap|pcapng|exe|elf|py|txt|md|bin|so|dll|apk|java|class|pdf|doc|docx))(?:\s|$)', msg)
    if not local_match:
        # 目录路径：盘符或 .\ 开头，匹配到空白/标点/中文停词为止
        local_match = re.search(r'((?:[A-Za-z]:[\\/]|\.?[\\/])[\w .\\/\-]+)', msg)
        if local_match:
            p = local_match.group(1).strip().rstrip('\\/')
            # 允许目录名包含中文：从匹配结束位置继续取非空白非标点字符
            tail = msg[local_match.end():]
            for ch in tail:
                if ch.isspace() or ch in '，。！？、：；（）【】《》""''…—·的中的':
                    break
                p += ch
            if '.' in p.replace('\\', '/').split('/')[-1]:
                local_match = None  # 最后一段含点，可能是文件名，回退
            else:
                # 重写 local_match 以便后续取 start/end
                local_match = re.match(r'(.+)', p)  # dummy match for the extended path
    if local_match:
        path = local_match.group(1) if hasattr(local_match, 'group') else p
        path = path.strip().rstrip('\\/')
        # 确定 rest（路径后面的描述文字）
        path_end_in_msg = msg.find(path) + len(path) if path in msg else local_match.end()
        rest = msg[path_end_in_msg:].strip().lstrip('：:').strip()
        return {
            'type': 'local',
            'path': path,
            'info': rest,
        }
    # 检测 URL
    url_match = re.search(r'(https?://[^\s\u4e00-\u9fff]+)', msg)
    if url_match:
        url = url_match.group(1).rstrip('.,;:!?）)')
        # 尝试从消息中提取 Cookie
        cookie = ''
        cookie_match = re.search(r'(?:cookie|Cookie)[:：]\s*([^\n]+)', msg)
        if cookie_match:
            cookie = cookie_match.group(1).strip()
        username = ''
        user_match = re.search(r'(?:用户名|username|user|账号)[:：]\s*([^\n]+)', msg)
        if user_match:
            username = user_match.group(1).strip()
        password = ''
        pass_match = re.search(r'(?:密码|password|pass)[:：]\s*([^\n]+)', msg)
        if pass_match:
            password = pass_match.group(1).strip()
        name_match = re.search(r'(?:比赛名|name|名称)[:：]\s*([^\n]+)', msg)
        return {
            'type': 'url',
            'url': url,
            'cookie': cookie,
            'username': username,
            'password': password,
            'name': name_match.group(1).strip() if name_match else _url_to_name(url),
        }
    # 检测是否匹配已有 workspace
    ws_test = Workspace(Path.cwd(), '')
    root = ws_test.root
    if root.exists():
        for d in root.iterdir():
            if d.is_dir() and (d / 'challenges.json').exists():
                if d.name.lower() in msg.lower() or msg.lower() in d.name.lower():
                    return {'type': 'workspace', 'name': d.name}
    # 最后尝试精确匹配
    first_line = msg.split('\n')[0].strip()[:60]
    if first_line:
        candidate = Path(root) / first_line
        if candidate.is_dir() and (candidate / 'challenges.json').exists():
            return {'type': 'workspace', 'name': first_line}
    return {'type': 'unknown', 'raw': msg}


def create_app(root: str):
    app = FastAPI(title='KeeYGeeN CTF Agent Web')
    root_path = Path(root)
    manager = TaskManager(root_path)
    cfg = Config.load(None)
    agent = Agent(cfg, root_path)
    toolbox = CTFToolbox()
    static_dir = Path(__file__).resolve().parent / 'static'

    def make_task_from_workspace(name: str, slug: str | None = None) -> list[dict[str, Any]]:
        ws = Workspace(root_path, name)
        targets = [ws.find(slug)] if slug else ws.load_index()
        items: list[dict[str, Any]] = []
        for ch in [c for c in targets if c]:
            task_id = f'{name}:{ch.category}:{ch.name}'
            items.append({
                'task_id': task_id,
                'name': ch.name,
                'challenge_code': ch.name,
                'zone': ch.category,
                'status': 'pending',
                'flag': ch.flag,
                'attempts': 0,
                'target': (ch.instance or {}).get('url') or '',
                'description': ch.description,
                'points': ch.points,
                'messages': [],
                'reasoning': [],
                'rag_hits': [],
                'created_at': datetime.now().isoformat(),
            })
        return items

    def run_local_job(path: str, info: str, name: str, conversation_id: str = '') -> None:
        """导入本地题目 → 自动解题"""
        conv = manager.conversation_items.get(conversation_id) if conversation_id else None
        try:
            manager.status = 'running'
            src = Path(_win_to_wsl(path))
            if not src.exists():
                err = f'❌ 路径不存在：{path}'
                manager.push_log('local', err, 'error')
                if conv:
                    conv['messages'].append({'role': 'assistant', 'text': err})
                    conv['status'] = 'idle'
                    conv['updated_at'] = datetime.now().isoformat()
                manager.status = 'idle'
                manager.publish({'type': 'agent_state', 'data': manager.state_payload()})
                return

            # Phase 1: Import
            import_msg = f'📥 导入本地题目：{src.name}'
            manager.push_log('local', import_msg)
            manager.publish({'type': 'reasoning', 'data': {'task_id': 'local:' + conversation_id, 'stage': 'import', 'text': import_msg}})
            if conv:
                conv['messages'].append({'role': 'assistant', 'text': import_msg})

            from ..importer import import_dir
            ws = import_dir(root_path, src, name)
            challenges = ws.load_index()
            import_ok = f'✅ 导入完成：{len(challenges)} 道题 → {ws.root}'
            manager.push_log('local', import_ok)
            manager.publish({'type': 'reasoning', 'data': {'task_id': 'local:' + conversation_id, 'stage': 'import-done', 'text': import_ok}})
            if conv:
                conv['messages'].append({'role': 'assistant', 'text': import_ok})

            # Phase 2: Inject description if provided
            if info and challenges:
                ch = challenges[0]
                cdir = ws.challenge_dir(ch)
                desc_file = cdir / 'description.txt'
                desc_file.write_text(info, encoding='utf-8')
                ch.description = info
                ws.save_index(challenges)

            # Phase 3: Register & solve
            tasks_created = make_task_from_workspace(name, None)
            for item in tasks_created:
                manager.tasks[item['task_id']] = item
                manager.tasks[item['task_id']]['status'] = 'running'
                run_msg = f'🔍 开始解题：{item["name"]} [{item["zone"]}]'
                manager.push_log('local', run_msg)
                manager.publish({'type': 'reasoning', 'data': {'task_id': item['task_id'], 'stage': 'start', 'text': run_msg}})
            manager.publish({'type': 'agent_state', 'data': manager.state_payload()})

            agent._skip_recon = True  # type: ignore

            def _progress(title, text):
                tid = tasks_created[0]['task_id'] if tasks_created else ''
                manager.publish({'type': 'reasoning', 'data': {'task_id': tid, 'stage': title, 'text': text[:200]}})
                if tid and tid in manager.tasks:
                    manager.tasks[tid].setdefault('reasoning', []).append({'stage': title, 'text': text[:300]})
                    manager.tasks[tid]['reasoning'] = manager.tasks[tid]['reasoning'][-80:]
                    manager.publish({'type': 'agent_state', 'data': manager.state_payload()})

            result = agent.solve(name, auto=True, progress_callback=_progress)

            for item in tasks_created:
                task = manager.tasks.get(item['task_id']) or item
                r = result.get(item['name'], {})
                task['status'] = 'completed' if r.get('ok') else 'failed'
                task['flag'] = r.get('flag', '')
                task['attempts'] = int(task.get('attempts') or 0) + 1
                manager.tasks[item['task_id']] = task
                icon = '✅' if r.get('ok') else '❌'
                flag_info = f' flag={r.get("flag", "")}' if r.get('flag') else ''
                manager.push_log('local', f'{icon} {item["name"]} -> {task["status"]}{flag_info}')
                manager.publish({'type': 'reasoning', 'data': {'task_id': item['task_id'], 'stage': 'done', 'text': f'{icon} {item["name"]} {r.get("flag", "")}'}})
            manager.publish({'type': 'agent_state', 'data': manager.state_payload()})

            all_success = bool(result) and all(bool(value.get('ok')) for value in result.values())
            done_msg = f'{"✅" if all_success else "❌"} 本地题目{"完成" if all_success else "失败"}：{src.name}'
            if result:
                flags_found = [v for v in result.values() if v.get('flag')]
                if flags_found:
                    done_msg += '\n' + '\n'.join(f'✅ {v["flag"]}' for v in flags_found)
            if conv:
                conv['messages'].append({'role': 'assistant', 'text': done_msg})
                conv['status'] = 'completed' if all_success else 'failed'
                conv['updated_at'] = datetime.now().isoformat()
            manager.status = 'idle'
            manager.publish({'type': 'agent_state', 'data': manager.state_payload()})
        except Exception as exc:
            manager.status = 'idle'
            err_msg = f'❌ 本地解题异常：{exc}'
            manager.push_log('local', err_msg, 'error')
            if conv:
                conv['messages'].append({'role': 'assistant', 'text': err_msg})
                conv['status'] = 'idle'
                conv['updated_at'] = datetime.now().isoformat()
            manager.publish({'type': 'agent_state', 'data': manager.state_payload()})

    def run_solve_job(name: str, slug: str | None, auto: bool, no_recon: bool, conversation_id: str = '') -> None:
        conv = manager.conversation_items.get(conversation_id) if conversation_id else None
        try:
            manager.status = 'running'
            tasks_created = make_task_from_workspace(name, slug)
            if not tasks_created:
                msg = f'⚠️ 未在比赛「{name}」中找到题目。请确认比赛名正确或先用 fetch 拉取。'
                manager.push_log('solve', msg, 'warn')
                if conv:
                    conv['messages'].append({'role': 'assistant', 'text': msg})
                    conv['status'] = 'idle'
                    conv['updated_at'] = datetime.now().isoformat()
                manager.status = 'idle'
                manager.publish({'type': 'agent_state', 'data': manager.state_payload()})
                return
            for item in tasks_created:
                manager.tasks[item['task_id']] = item
                manager.tasks[item['task_id']]['status'] = 'running'
                msg = '🔍 开始解题：' + str(item.get('name', '')) + ' [' + str(item.get('zone', '')) + ']'
                manager.push_log('solve', msg)
                manager.publish({'type': 'reasoning', 'data': {'task_id': item['task_id'], 'stage': 'start', 'text': msg}})
                if conv:
                    conv['messages'].append({'role': 'assistant', 'text': msg})
            manager.publish({'type': 'agent_state', 'data': manager.state_payload()})
            agent._skip_recon = bool(no_recon)  # type: ignore

            def _progress(title, text):
                tid = tasks_created[0]['task_id'] if tasks_created else ''
                manager.publish({'type': 'reasoning', 'data': {'task_id': tid, 'stage': title, 'text': text[:200]}})
                if tid and tid in manager.tasks:
                    manager.tasks[tid].setdefault('reasoning', []).append({'stage': title, 'text': text[:300]})
                    manager.tasks[tid]['reasoning'] = manager.tasks[tid]['reasoning'][-80:]
                    manager.publish({'type': 'agent_state', 'data': manager.state_payload()})

            result = agent.solve(name, slug=slug, auto=auto, progress_callback=_progress)
            solved_count = 0
            failed_count = 0
            for item in tasks_created:
                task = manager.tasks.get(item['task_id']) or item
                r = result.get(item['name'], {})
                task['status'] = 'completed' if r.get('ok') else 'failed'
                task['flag'] = r.get('flag', '')
                task['attempts'] = int(task.get('attempts') or 0) + 1
                if r.get('ok'):
                    solved_count += 1
                else:
                    failed_count += 1
                ws = Workspace(root_path, name)
                ch = ws.find(slug or item['name'])
                if ch:
                    cdir = ws.challenge_dir(ch)
                    res_file = cdir / 'solve' / 'result.json'
                    if res_file.exists():
                        payload = json.loads(res_file.read_text(encoding='utf-8'))
                        task['rag_hits'] = payload.get('rag_hits', []) or []
                        task['messages'] = [{'role': 'assistant', 'text': payload.get('summary', '')}] if payload.get('summary') else []
                        task['reasoning'] = [{'stage': s.get('title', 'step'), 'text': str(s.get('output', ''))[:300]} for s in payload.get('steps_run', [])[:8]]
                manager.tasks[item['task_id']] = task
                status_icon = '✅' if r.get('ok') else '❌'
                flag_info = f' flag={r.get("flag", "")}' if r.get('flag') else ''
                done_msg = f'{status_icon} {item["name"]} [{item["zone"]}] -> {task["status"]}{flag_info}'
                manager.push_log('solve', done_msg)
                manager.publish({'type': 'reasoning', 'data': {'task_id': item['task_id'], 'stage': 'done', 'text': done_msg}})
            # 汇总到对话
            if conv:
                summary_lines = [f'📊 解题完成：{solved_count} 成功 / {failed_count} 失败']
                for item in tasks_created:
                    task = manager.tasks.get(item['task_id'], {})
                    flag = task.get('flag', '')
                    icon = '✅' if task.get('status') == 'completed' and flag else '❌'
                    summary_lines.append(f'{icon} [{item["zone"]}] {item["name"]} {flag}')
                conv['messages'].append({'role': 'assistant', 'text': '\n'.join(summary_lines)})
                conv['status'] = 'completed'
                conv['updated_at'] = datetime.now().isoformat()
            manager.status = 'idle'
            manager.publish({'type': 'agent_state', 'data': manager.state_payload()})
        except Exception as exc:
            manager.status = 'idle'
            err_msg = f'❌ 解题异常：{exc}'
            manager.push_log('solve', err_msg, 'error')
            if conv:
                conv['messages'].append({'role': 'assistant', 'text': err_msg})
                conv['status'] = 'idle'
                conv['updated_at'] = datetime.now().isoformat()
            manager.publish({'type': 'agent_state', 'data': manager.state_payload()})

    def run_autopwn_job(req: AutoPwnRequest, conversation_id: str = '') -> None:
        conv = manager.conversation_items.get(conversation_id) if conversation_id else None
        try:
            manager.status = 'running'

            # ═══ Phase 1: Fetch ═══
            fetch_msg = f'📥 拉取比赛「{req.name}」题目列表...'
            manager.push_log('autopwn', fetch_msg)
            manager.publish({'type': 'reasoning', 'data': {'task_id': 'autopwn:' + conversation_id, 'stage': 'fetch', 'text': fetch_msg}})
            if conv:
                conv['messages'].append({'role': 'assistant', 'text': fetch_msg})
                conv['updated_at'] = datetime.now().isoformat()
            manager.publish({'type': 'agent_state', 'data': manager.state_payload()})

            ws = agent.fetch(
                url=req.url, name=req.name,
                cookie_header=req.cookie,
                username=req.username, password=req.password,
            )
            platform = json.loads(ws.meta_file.read_text(encoding='utf-8')) if ws.meta_file.exists() else {}
            fetch_ok_msg = f'✅ 拉取完成：{len(ws.load_index())} 道题（平台：{platform.get("platform", "?")}）'
            manager.push_log('autopwn', fetch_ok_msg)
            manager.publish({'type': 'reasoning', 'data': {'task_id': 'autopwn:' + conversation_id, 'stage': 'fetch-done', 'text': fetch_ok_msg}})
            if conv:
                conv['messages'].append({'role': 'assistant', 'text': fetch_ok_msg})

            # ═══ Phase 2: Register tasks → frontend shows running cards now ═══
            tasks_created = make_task_from_workspace(req.name, req.slug)
            if not tasks_created:
                manager.push_log('autopwn', '未找到题目', 'warn')
                manager.status = 'idle'
                manager.publish({'type': 'agent_state', 'data': manager.state_payload()})
                return
            for item in tasks_created:
                manager.tasks[item['task_id']] = item
                manager.tasks[item['task_id']]['status'] = 'running'
                run_msg = f'🔍 开始解题：{item["name"]} [{item["zone"]}]'
                manager.push_log('autopwn', run_msg)
                manager.publish({'type': 'reasoning', 'data': {'task_id': item['task_id'], 'stage': 'start', 'text': run_msg}})
            manager.publish({'type': 'agent_state', 'data': manager.state_payload()})

            # ═══ Phase 3: Solve ═══
            if req.no_recon:
                agent._skip_recon = True  # type: ignore

            def _progress(title, text):
                tid = tasks_created[0]['task_id'] if tasks_created else ''
                manager.publish({'type': 'reasoning', 'data': {'task_id': tid, 'stage': title, 'text': text[:200]}})
                if tid and tid in manager.tasks:
                    manager.tasks[tid].setdefault('reasoning', []).append({'stage': title, 'text': text[:300]})
                    manager.tasks[tid]['reasoning'] = manager.tasks[tid]['reasoning'][-80:]
                    manager.publish({'type': 'agent_state', 'data': manager.state_payload()})

            result = agent.solve(req.name, slug=req.slug, auto=True, progress_callback=_progress)

            # ═══ Phase 4: Results ═══
            solved = 0
            failed = 0
            for item in tasks_created:
                task = manager.tasks.get(item['task_id']) or item
                r = result.get(item['name'], {})
                task['status'] = 'completed' if r.get('ok') else 'failed'
                task['flag'] = r.get('flag', '')
                task['attempts'] = int(task.get('attempts') or 0) + 1
                if r.get('ok'):
                    solved += 1
                else:
                    failed += 1
                manager.tasks[item['task_id']] = task
                icon = '✅' if r.get('ok') else '❌'
                flag_info = f' flag={r.get("flag", "")}' if r.get('flag') else ''
                manager.push_log('autopwn', f'{icon} {item["name"]} -> {task["status"]}{flag_info}')
                manager.publish({'type': 'reasoning', 'data': {'task_id': item['task_id'], 'stage': 'done', 'text': f'{icon} {item["name"]} {r.get("flag", "")}'}})
            manager.publish({'type': 'agent_state', 'data': manager.state_payload()})

            done_msg = f'🏁 完成：{req.name} | 解题 {solved}/{solved+failed}'
            if conv:
                conv['messages'].append({'role': 'assistant', 'text': done_msg})
                conv['status'] = 'completed'
                conv['updated_at'] = datetime.now().isoformat()
            manager.status = 'idle'
            manager.publish({'type': 'agent_state', 'data': manager.state_payload()})
        except Exception as exc:
            manager.status = 'idle'
            err_msg = f'❌ AutoPwn 异常：{exc}'
            manager.push_log('autopwn', err_msg, 'error')
            if conv:
                conv['messages'].append({'role': 'assistant', 'text': err_msg})
                conv['status'] = 'idle'
                conv['updated_at'] = datetime.now().isoformat()
            manager.publish({'type': 'agent_state', 'data': manager.state_payload()})

    @app.get('/')
    def home():
        return FileResponse(static_dir / 'index.html')

    @app.get('/api/model-names')
    def get_model_names():
        env = _read_env_file(root_path / '.env')
        api_models = []
        for key in ('OPENAI_MODEL', 'DEEPSEEK_MODEL', 'ANTHROPIC_MODEL', 'SILICONFLOW_MODEL', 'MAIN_FALLBACK_MODEL'):
            value = env.get(key, '').strip()
            if value and value not in api_models:
                api_models.append(value)
        local_models = []
        for key in ('LOCAL_MODEL_NAME', 'LOCAL_MODEL_PATH'):
            value = env.get(key, '').strip()
            if value and value not in local_models:
                local_models.append(value)
        return JSONResponse({
            'ok': True,
            'openai_model': env.get('OPENAI_MODEL', ''),
            'local_model_name': env.get('LOCAL_MODEL_NAME', ''),
            'main_provider': env.get('MAIN_LLM_PROVIDER', ''),
            'api_models': api_models,
            'local_models': local_models,
        })

    @app.post('/api/model-names')
    def save_model_names(req: ModelNamesRequest):
        updates = {}
        if req.openai_model.strip():
            updates['OPENAI_MODEL'] = req.openai_model.strip()
        if req.local_model_name.strip():
            updates['LOCAL_MODEL_NAME'] = req.local_model_name.strip()
        if updates:
            _write_env_values(root_path / '.env', updates)
            if updates.get('OPENAI_MODEL') and getattr(agent, 'llm', None):
                target = getattr(agent.llm, 'primary', agent.llm)
                if hasattr(target, 'model'):
                    target.model = updates['OPENAI_MODEL']
                if hasattr(agent.llm, 'model'):
                    agent.llm.model = updates['OPENAI_MODEL']
            if updates.get('LOCAL_MODEL_NAME'):
                agent.cfg.llm.local_model_name = updates['LOCAL_MODEL_NAME']
        return JSONResponse({'ok': True, 'message': 'model names saved and runtime updated when possible.'})

    @app.get('/api/runtime-identity')
    def runtime_identity():
        return JSONResponse({
            'loaded_module': __name__,
            'event_taxonomy_version': manager._event_taxonomy_version(),
            'narrator_input_schema': manager._narrator_input_schema_version(),
            'derived_filter_version': manager._event_taxonomy_version(),
        })

    @app.get('/api/state')
    def get_state():
        return JSONResponse(manager.state_payload())

    @app.get('/api/toolbox/status')
    def toolbox_status(refresh: bool = False):
        return JSONResponse(toolbox.status(refresh=refresh))

    @app.get('/api/toolbox/tools')
    def toolbox_tools(mode: str = 'all', refresh: bool = False):
        if mode not in ('all', 'local', 'wsl'):
            return JSONResponse({'error': 'invalid_mode'}, status_code=400)
        return JSONResponse({'tools': toolbox.list_tools(mode=mode, refresh=refresh)})

    @app.post('/api/toolbox/help')
    def toolbox_help(req: ToolboxHelpRequest):
        try:
            return JSONResponse(toolbox.help(req.tool, mode=req.mode))
        except (ValueError, FileNotFoundError) as exc:
            return JSONResponse({'ok': False, 'error': str(exc)}, status_code=400)

    @app.post('/api/toolbox/run')
    def toolbox_run(req: ToolboxRunRequest):
        try:
            return JSONResponse(toolbox.execute(req.tool, req.args, mode=req.mode, cwd=req.cwd, timeout=req.timeout))
        except (ValueError, FileNotFoundError) as exc:
            return JSONResponse({'ok': False, 'error': str(exc)}, status_code=400)

    @app.post('/api/toolbox/label')
    def toolbox_label(req: ToolboxLabelRequest):
        try:
            target = Path(req.path).resolve()
            target.relative_to(toolbox.tools_dir.resolve())
            return JSONResponse({'ok': True, **toolbox.set_label(target, req.label)})
        except (ValueError, OSError) as exc:
            return JSONResponse({'ok': False, 'error': str(exc)}, status_code=400)

    @app.post('/api/toolbox/remove')
    def toolbox_remove(req: ToolboxRemoveRequest):
        try:
            target = Path(req.path).resolve()
            target.relative_to(toolbox.tools_dir.resolve())
            return JSONResponse({'ok': True, **toolbox.remove(target)})
        except (ValueError, OSError, FileNotFoundError) as exc:
            return JSONResponse({'ok': False, 'error': str(exc)}, status_code=400)

    @app.get('/api/logs')
    def get_logs():
        return JSONResponse(manager.logs)

    @app.get('/api/conversations')
    def get_conversations():
        return JSONResponse(list(manager.conversation_items.values()))

    @app.post('/api/conversations')
    def create_conversation(req: ConversationCreateRequest):
        item = manager.create_conversation(req.title)
        # 第一条消息：告知 Agent 可用的工具能力
        item['messages'].append({
            'role': 'assistant',
            'text': '你可以输出JSON来调用工具。格式：{"tool":"shell:命令"} 执行系统命令，{"tool":"solve:路径"} 解题，{"steps":[{"tool":"...","why":"..."}]} 多步执行。',
        })
        return JSONResponse(item)

    @app.delete('/api/conversations/{conversation_id}')
    def delete_conversation(conversation_id: str):
        manager.conversation_items.pop(conversation_id, None)
        manager.publish({'type': 'agent_state', 'data': manager.state_payload()})
        return JSONResponse({'ok': True})

    @app.post('/api/chat')
    def chat(req: ChatRequest):
        conv = manager.ensure_conversation(req.conversation_id)
        manager.conversation_message(conv['conversation_id'], 'user', req.message)
        reply = ''
        tools_used = []
        intent = _parse_intent(req.message)
        is_task = bool(re.search(r'(解题|分析|解一下|看看|附件|题目|flag|路径|D:\\\\|E:\\\\|C:\\\\|misc|web|pwn|reverse|crypto|音频|图片|pcap|zip)', req.message, re.I))

        # ── 关键修复：检测到本地路径/workspace 直接启动解题引擎，不等 LLM ──
        if intent['type'] == 'local' and is_task:
            local_name = 'local-' + str(abs(hash(intent['path'])) % 10000)
            conv['status'] = 'running'
            conv['task_id'] = 'local:' + conv['conversation_id']
            import_msg = f'📂 检测到本地题目路径：{intent["path"]}，正在导入并启动自主解题引擎...'
            info_extra = intent.get('info', '')
            if info_extra:
                import_msg += f'\n📝 附加信息：{info_extra}'
            manager.conversation_message(conv['conversation_id'], 'assistant', import_msg)
            manager.push_log('chat', import_msg)
            manager.publish({'type': 'agent_state', 'data': manager.state_payload()})
            threading.Thread(target=run_local_job, args=(intent['path'], intent.get('info', ''), local_name, conv['conversation_id']), daemon=True).start()
            return JSONResponse({
                'ok': True, 'reply': import_msg, 'mode': 'local_solve', 'intent': intent,
                'tool_executed': True, 'tools': [],
            })
        if intent['type'] == 'workspace' and is_task:
            conv['status'] = 'running'
            conv['task_id'] = 'solve:' + conv['conversation_id']
            ws_msg = f'🔍 识别到已有比赛工作区「{intent["name"]}」，启动自主解题引擎...'
            manager.conversation_message(conv['conversation_id'], 'assistant', ws_msg)
            manager.push_log('chat', ws_msg)
            manager.publish({'type': 'agent_state', 'data': manager.state_payload()})
            threading.Thread(target=run_solve_job, args=(intent['name'], None, True, False, conv['conversation_id']), daemon=True).start()
            return JSONResponse({
                'ok': True, 'reply': ws_msg, 'mode': 'workspace_solve', 'intent': intent,
                'tool_executed': True, 'tools': [],
            })

        system = (
            '你是 KeeYGeeN，一个顶尖 CTF 战队的解题 AI。你运行在 Linux 服务器上，用户从 Windows 访问你。\n\n'
            '思考要求：\n'
            '1. 结合执行历史和当前进展，思考接下来最合适的操作\n'
            '2. 你可以一次规划多个工具调用，这些工具应该逻辑相关或有依赖关系\n'
            '3. 多个工具调用的顺序很重要，确保前面的工具为后面的工具提供必要信息\n'
            '4. 如果之前的步骤没有进展，反思哪些步骤可能有问题，尝试不同的方法\n'
            '5. 不要迷信自动化工具的结果，要基于题目本身的提示和线索\n'
            '6. 优先考虑最直接、最简单的攻击路径\n'
            '7. 避免无意义的猜测，操作要有明确的目标\n\n'
            '输出格式：\n'
            '请先写出你的思考内容，然后输出 JSON 工具调用。\n'
            '执行单个命令：{"tool":"shell:命令","why":"为什么做这个"}\n'
            '多步执行：{"steps":[{"tool":"shell:命令","why":"说明"},...]}\n'
            '启动解题引擎（有题目路径时用）：{"tool":"solve:路径","why":"启动自主解题"}\n\n'
            '可用命令：ls -la / cat / file / find / python3\n'
            '路径格式：Windows D:\\zm → Linux /mnt/d/zm\n'
        )
        # 构建带历史的用户消息（不限制条数，不截断内容）
        context_parts = []
        for m in conv.get('messages', []):
            if m['role'] == 'assistant' and m is conv['messages'][-1]:
                continue  # 跳过刚追加的 assistant 消息
            prefix = '用户' if m['role'] == 'user' else 'KG'
            context_parts.append(f'{prefix}: {m["text"]}')
        user_msg = req.message
        if context_parts:
            user_msg = '对话历史：\n' + '\n'.join(context_parts) + f'\n用户最新消息: {req.message}'

        if agent.llm and agent.llm.available():
            try:
                llm_reply = agent.llm.chat(user_msg, system=system)
                raw = llm_reply.text.strip() if llm_reply and llm_reply.text else ''
            except Exception:
                raw = ''
        else:
            raw = ''
        if not raw:
            if intent['type'] == 'url':
                raw = f'检测到比赛链接 {intent["url"]}'
            elif intent['type'] == 'local':
                raw = '{"tool":"solve:' + intent['path'].replace('\\', '\\\\') + '","why":"识别到本地题目路径，启动自主解题"}'
            elif intent['type'] == 'workspace':
                raw = '{"tool":"solve-workspace:' + intent['name'] + '","why":"识别到已有比赛工作区，启动自主解题"}'
        # 分离 LLM 自然语言和 JSON 工具调用：聊天区只显示干净文本，JSON 只进工具/调试区。
        import re as _re2
        def _clean_chat_reply(text: str) -> str:
            cleaned = text or ''
            cleaned = _re2.sub(r'```(?:json|tool)?\s*[\s\S]*?```', '', cleaned, flags=_re2.I).strip()
            cleaned = _re2.sub(r'\{[^{}]*"tool"\s*:\s*"[^"]+"[^{}]*\}', '', cleaned).strip()
            if '"steps"' in cleaned:
                start = cleaned.find('{')
                end = cleaned.rfind('}')
                if start >= 0 and end > start:
                    cleaned = (cleaned[:start] + cleaned[end + 1:]).strip()
            return cleaned.strip()
        reply = _clean_chat_reply(raw)
        if not reply:
            if intent['type'] == 'workspace':
                reply = f'已识别比赛「{intent["name"]}」'
            elif intent['type'] == 'local':
                reply = f'找到路径 {intent["path"]}，马上开始分析。'
            else:
                reply = '已收到。'
                # 如果用户消息包含明确的任务词但没有路径，LLM只说"已收到"不行，再叫它一次
                if is_task:
                    try:
                        retry = agent.llm.chat(
                            f'用户说：{req.message[:200]}\n立刻输出JSON工具调用开始工作。',
                            system=system
                        )
                        raw2 = retry.text.strip() if retry.text else ''
                        # 提取工具JSON
                        retry_tools = _extract_tool_json(raw2)
                        if retry_tools:
                            raw = raw2
                            reply = _clean_chat_reply(raw2)
                    except:
                        pass
        # 检测 LLM 是否返回了 JSON 工具调用
        import re as _re
        def _extract_tool_json(text: str) -> list[dict] | None:
            """从 LLM 回复中提取工具 JSON。支持代码块、多行、多步等格式。"""
            # 1. 尝试从 ```json ... ``` 代码块中提取
            blocks = _re.findall(r'```(?:json|tool)?\s*\n?([\s\S]*?)```', text, flags=_re.I)
            for block in blocks:
                try:
                    data = json.loads(block.strip())
                    if isinstance(data, dict) and 'tool' in data:
                        return [data]
                    if isinstance(data, dict) and 'steps' in data:
                        return data['steps']
                except json.JSONDecodeError:
                    pass
            
            # 2. 尝试找 {"steps": [...]} 模式
            m = _re.search(r'\{(?:[^{}]|\{[^{}]*\})*"steps"\s*:\s*\[(?:[^{}]|\{[^{}]*\})*\]\s*\}', text, flags=_re.DOTALL)
            if m:
                try:
                    data = json.loads(m.group(0))
                    if 'steps' in data:
                        return data['steps']
                except json.JSONDecodeError:
                    pass
            
            # 3. 尝试找 {"tool":"..."} 模式（支持多行）
            m = _re.search(r'\{(?:[^{}]|\{[^{}]*\})*"tool"\s*:\s*"[^"]+"(?:[^{}]|\{[^{}]*\})*\}', text, flags=_re.DOTALL)
            if m:
                try:
                    data = json.loads(m.group(0))
                    if isinstance(data, dict) and 'tool' in data:
                        return [data]
                except json.JSONDecodeError:
                    pass
            
            return None
        
        reply_fixed = _re.sub(r'([A-Za-z]):\\\\\"', r'\\1:\\\\\\\\\"', raw)
        tools_found = _extract_tool_json(reply_fixed)
        tool_executed = False
        tool_results: list[dict] = []
        tool_raw = ''

        def _exec_one(tool_raw: str) -> str:
            if tool_raw.startswith('shell:'):
                cmd = tool_raw[6:].strip()
                import re as _sre
                # 跨平台路径和命令转换
                if _IS_WSL:
                    cmd = _sre.sub(r'([A-Za-z]):[\\\\/]', lambda m: f'/mnt/{m.group(1).lower()}/', cmd)
                    if cmd.startswith('dir '):
                        cmd = 'ls -la ' + cmd[4:]
                    elif cmd.startswith('type '):
                        cmd = 'cat ' + cmd[5:]
                elif _IS_WINDOWS:
                    cmd = _sre.sub(r'([A-Za-z]):/', lambda m: f'{m.group(1)}:\\\\', cmd)
                # macOS/Linux 原生：不需要转换
                dangerous = ['rm -rf /', 'shutdown', 'reboot', ':(){:|:&};:', 'del /s', 'format ']
                if any(x in cmd.lower() for x in dangerous):
                    return 'blocked_dangerous_shell_command'
                import subprocess as _sp
                tr = _sp.run(cmd, shell=True, capture_output=True, timeout=30, cwd=str(root_path))
                out = tr.stdout.decode('utf-8', errors='replace')
                err = tr.stderr.decode('utf-8', errors='replace')
                return (out + '\n' + err)[:2000]
            elif tool_raw.startswith('solve-workspace:'):
                ws_name = tool_raw[len('solve-workspace:'):].strip()
                conv['status'] = 'running'
                conv['task_id'] = 'solve:' + conv['conversation_id']
                threading.Thread(target=run_solve_job, args=(ws_name, None, True, False, conv['conversation_id']), daemon=True).start()
                return f'⏳ 已启动已有比赛工作区自主解题：{ws_name}'
            elif tool_raw.startswith('autopwn:'):
                url = tool_raw[len('autopwn:'):].strip()
                req2 = AutoPwnRequest(url=url, name=_url_to_name(url), no_submit=True)
                conv['status'] = 'running'
                conv['task_id'] = 'autopwn:' + conv['conversation_id']
                threading.Thread(target=run_autopwn_job, args=(req2, conv['conversation_id']), daemon=True).start()
                return f'⏳ 已启动在线比赛自主流程：{url}'
            elif tool_raw.startswith('solve:'):
                solve_path = tool_raw[6:].strip()
                intent = _parse_intent(solve_path)
                if intent['type'] == 'local':
                    local_name = 'local-' + str(abs(hash(solve_path)) % 10000)
                    conv['status'] = 'running'
                    conv['task_id'] = 'local:' + conv['conversation_id']
                    threading.Thread(target=run_local_job, args=(solve_path, intent.get('info', ''), local_name, conv['conversation_id']), daemon=True).start()
                    return f'⏳ 解题已启动：{solve_path}'
                if intent['type'] == 'workspace':
                    conv['status'] = 'running'
                    conv['task_id'] = 'solve:' + conv['conversation_id']
                    threading.Thread(target=run_solve_job, args=(intent['name'], None, True, False, conv['conversation_id']), daemon=True).start()
                    return f'⏳ 已启动已有比赛工作区自主解题：{intent["name"]}'
                return f'无法识别路径：{solve_path}'
            return f'未知工具：{tool_raw}'

        # 执行工具并收集结果，不污染 reply
        if tools_found:
            tool_executed = True
            for s in tools_found:
                tr = s.get('tool', '')
                why = s.get('why', '')
                res = _exec_one(tr)
                tool_results.append({'tool': tr, 'why': why, 'result': res[:1000]})
                tool_raw = tr
                if tr.startswith(('solve:', 'solve-workspace:', 'autopwn:')):
                    break

        # 自动续步：把结果喂回LLM继续（最多5轮），结果存 tool_results
        if tool_executed and not tool_raw.startswith(('solve:', 'solve-workspace:', 'autopwn:')):
            last_res = tool_results[-1]['result'] if tool_results else ''
            ctx = f'上一步执行了 {tool_raw}，结果是：\n{last_res[:2000]}\n\n'
            for _ in range(5):
                try:
                    continuation = agent.llm.chat(
                        ctx + '继续执行的话，输出 JSON：{"tool":"shell:命令"} 或 {"tool":"solve:路径"}。完成就写"完成"。'
                    )
                    ct = continuation.text.strip()
                    next_tools = _extract_tool_json(ct)
                    if not next_tools or ct.startswith('完成'):
                        break
                    for ns in next_tools:
                        tr2 = ns.get('tool', '')
                        if tr2 == tool_raw:
                            continue
                        res2 = _exec_one(tr2)
                        tool_results.append({'tool': tr2, 'why': ns.get('why', ''), 'result': res2[:1000]})
                        tool_raw = tr2
                        ctx = f'上一步执行了 {tr2}，结果是：\n{res2[:2000]}\n\n'
                        if tr2.startswith('solve:'):
                            break
                except Exception:
                    break

        if tool_executed and (not reply or reply == '已收到。'):
            if tool_raw.startswith(('solve:', 'solve-workspace:', 'autopwn:')):
                reply = tool_results[-1]['result'] if tool_results else '已启动自主任务。'
            else:
                reply = '我已开始执行，并会根据工具结果继续判断下一步。'

        # 最后兜底：如果任务是让"看看/分析"但没有工具被执行，再问一次LLM
        if not tool_executed and is_task:
            try:
                retry2 = agent.llm.chat(
                    f'❗你刚才只回复了文字，没有执行任何工具。\n'
                    f'用户要求：{req.message[:200]}\n'
                    f'立刻输出JSON工具调用来执行任务。例如：\n'
                    f'{{"tool":"shell:命令","why":"说明"}} 或 {{"steps":[{{"tool":"...","why":"..."}}]}}',
                    system=system
                )
                raw3 = retry2.text.strip() if retry2.text else ''
                retry_tools2 = _extract_tool_json(raw3)
                if retry_tools2:
                    raw = raw3
                    reply = _clean_chat_reply(raw3)
                    tools_found = retry_tools2
                    # 重新执行工具
                    tool_executed = True
                    for s in tools_found:
                        tr = s.get('tool', '')
                        why = s.get('why', '')
                        res = _exec_one(tr)
                        tool_results.append({'tool': tr, 'why': why, 'result': res[:1000]})
                        tool_raw = tr
            except Exception:
                pass
        manager.conversation_message(conv['conversation_id'], 'assistant', reply)
        if not conv.get('task_id'):
            conv['status'] = 'idle'
        conv['updated_at'] = datetime.now().isoformat()
        debug_tools = []
        for item in tool_results:
            debug_tools.append({
                'tool': item.get('tool', ''),
                'why': item.get('why', ''),
                'result': item.get('result', ''),
                'raw': {'tool': item.get('tool', ''), 'why': item.get('why', '')},
            })
        return JSONResponse({
            'ok': True, 'reply': reply, 'mode': 'chat', 'intent': intent,
            'tool_executed': tool_executed, 'tools': debug_tools,
        })

    @app.post('/api/conversations/{conversation_id}/promote')
    def promote_conversation(conversation_id: str):
        conv = manager.ensure_conversation(conversation_id)
        message = ''
        for item in reversed(conv.get('messages', [])):
            if item.get('role') == 'user' and item.get('text'):
                message = str(item['text'])
                break
        if not message:
            return JSONResponse({'ok': False, 'error': 'empty_conversation'}, status_code=400)
        intent = _parse_intent(message)
        conv['status'] = 'running'
        if intent['type'] == 'local':
            conv['task_id'] = 'local:' + conversation_id
            local_name = 'local-' + str(abs(hash(intent['path'])) % 10000)
            local_msg = f'📂 导入本地题目：{intent["path"]}'
            if intent.get('info'):
                local_msg += f'\n补充信息：{intent["info"]}'
            manager.conversation_message(conversation_id, 'assistant', local_msg)
            threading.Thread(target=run_local_job, args=(intent['path'], intent.get('info', ''), local_name, conversation_id), daemon=True).start()
            return JSONResponse({'ok': True, 'conversation_id': conversation_id, 'task_id': conv['task_id'], 'mode': 'local'})
        elif intent['type'] == 'url':
            conv['task_id'] = 'autopwn:' + conversation_id
            req = AutoPwnRequest(
                url=intent['url'],
                name=intent.get('name') or _url_to_name(intent['url']),
                cookie=intent.get('cookie', ''),
                username=intent.get('username', ''),
                password=intent.get('password', ''),
                no_submit=True,
                no_recon=False,
            )
            manager.conversation_message(conversation_id, 'assistant',
                f'🚀 启动全自动CTF：{req.name}\n目标：{req.url}\n模式：拉题 → 分类 → 解题 → 写WP')
            threading.Thread(target=run_autopwn_job, args=(req, conversation_id), daemon=True).start()
            return JSONResponse({'ok': True, 'conversation_id': conversation_id, 'task_id': conv['task_id'], 'mode': 'autopwn'})
        elif intent['type'] == 'workspace':
            conv['task_id'] = 'solve:' + conversation_id
            msg = f'🔍 开始对比赛「{intent["name"]}」自动解题...'
            manager.conversation_message(conversation_id, 'assistant', msg)
            manager.push_log('promote', msg)
            manager.publish({'type': 'agent_state', 'data': manager.state_payload()})
            threading.Thread(target=run_solve_job, args=(intent['name'], None, True, False, conversation_id), daemon=True).start()
            return JSONResponse({'ok': True, 'conversation_id': conversation_id, 'task_id': conv['task_id'], 'mode': 'solve'})
        else:
            candidate = message.strip().split('\n')[0].strip()[:60]
            ws_test = Workspace(root_path, candidate)
            if ws_test.index_file.exists():
                conv['task_id'] = 'solve:' + conversation_id
                msg = f'🔍 开始对比赛「{candidate}」自动解题...'
                manager.conversation_message(conversation_id, 'assistant', msg)
                manager.push_log('promote', msg)
                manager.publish({'type': 'agent_state', 'data': manager.state_payload()})
                threading.Thread(target=run_solve_job, args=(candidate, None, True, False, conversation_id), daemon=True).start()
                return JSONResponse({'ok': True, 'conversation_id': conversation_id, 'task_id': conv['task_id'], 'mode': 'solve'})
            hint = (
                '⚠️ 我还没能把这句话归类成可执行 CTF 任务。你可以直接给我比赛 URL、Cookie、本地题目路径、已有比赛名称、题面或附件路径；我会自己判断是抓题、导入、解题还是学习引导。'
            )
            manager.conversation_message(conversation_id, 'assistant', hint)
            conv['status'] = 'idle'
            conv['updated_at'] = datetime.now().isoformat()
            return JSONResponse({'ok': False, 'error': 'unrecognized_intent', 'hint': hint}, status_code=400)

    @app.post('/api/solve')
    def solve(req: SolveRequest):
        threading.Thread(target=run_solve_job, args=(req.name, req.slug, req.auto, req.no_recon, ''), daemon=True).start()
        return JSONResponse({'ok': True, 'accepted': True})

    @app.post('/api/autopwn-ctf')
    def autopwn_ctf(req: AutoPwnRequest):
        threading.Thread(target=run_autopwn_job, args=(req, ""), daemon=True).start()
        return JSONResponse({'ok': True, 'accepted': True})

    @app.post('/api/agent/start')
    def agent_start():
        manager.status = 'running'
        manager.publish({'type': 'agent_state', 'data': manager.state_payload()})
        return JSONResponse({'ok': True})

    @app.post('/api/agent/pause')
    def agent_pause():
        manager.status = 'paused'
        manager.publish({'type': 'agent_state', 'data': manager.state_payload()})
        return JSONResponse({'ok': True})

    @app.post('/api/tasks/{task_id}/pause')
    def task_pause(task_id: str):
        task = manager.tasks.get(task_id)
        if task:
            task['status'] = 'paused'
        manager.publish({'type': 'agent_state', 'data': manager.state_payload()})
        return JSONResponse({'ok': True})

    @app.post('/api/tasks/{task_id}/resume')
    def task_resume(task_id: str):
        task = manager.tasks.get(task_id)
        if task:
            task['status'] = 'running'
        manager.publish({'type': 'agent_state', 'data': manager.state_payload()})
        return JSONResponse({'ok': True})

    @app.post('/api/tasks/{task_id}/abort')
    def task_abort(task_id: str):
        task = manager.tasks.get(task_id)
        if task:
            task['status'] = 'aborted'
        manager.publish({'type': 'agent_state', 'data': manager.state_payload()})
        return JSONResponse({'ok': True})

    @app.delete('/api/tasks/{task_id}')
    def task_delete(task_id: str):
        manager.tasks.pop(task_id, None)
        manager.publish({'type': 'agent_state', 'data': manager.state_payload()})
        return JSONResponse({'ok': True})

    @app.get('/api/workspaces')
    def get_workspaces():
        """列出当前目录下所有已拉取的比赛"""
        ws_list: list[dict[str, Any]] = []
        root = root_path
        if root.exists():
            for d in sorted(root.iterdir(), key=lambda x: x.name):
                if d.is_dir() and (d / 'challenges.json').exists():
                    try:
                        idx = json.loads((d / 'challenges.json').read_text(encoding='utf-8'))
                        total = len(idx) if isinstance(idx, list) else 0
                        solved = sum(1 for c in (idx if isinstance(idx, list) else []) if isinstance(c, dict) and c.get('solved'))
                    except Exception:
                        total = 0
                        solved = 0
                    ws_list.append({'name': d.name, 'total': total, 'solved': solved})
        return JSONResponse(ws_list)

    @app.get('/api/knowledge')
    def knowledge_overview():
        p = root_path / '.ctfagent_knowledge' / 'knowledge_records.jsonl'
        total = 0
        buckets: dict[str, int] = {}
        if p.exists():
            with p.open('r', encoding='utf-8', errors='replace') as f:
                for line in f:
                    total += 1
                    try:
                        item = json.loads(line)
                    except Exception:
                        continue
                    cat = str(item.get('category') or 'unknown')
                    buckets[cat] = buckets.get(cat, 0) + 1
        return JSONResponse({
            'service': {'status': 'ready', 'health': {'backend': 'knowledge_store'}},
            'buckets': [{'display_name': k, 'status': 'ready', 'total': v} for k, v in sorted(buckets.items())],
            'total': total,
        })

    @app.get('/api/events')
    async def events(request: Request):
        queue = manager.add_listener()

        async def event_stream():
            try:
                yield 'data: ' + json.dumps({'type': 'init', 'data': manager.state_payload()}, ensure_ascii=False) + '\n\n'
                while True:
                    if await request.is_disconnected():
                        break
                    try:
                        msg = await asyncio.wait_for(queue.get(), timeout=10.0)
                    except asyncio.TimeoutError:
                        yield ': keepalive\n\n'
                        continue
                    yield 'data: ' + json.dumps(msg, ensure_ascii=False) + '\n\n'
            finally:
                manager.remove_listener(queue)

        return StreamingResponse(event_stream(), media_type='text/event-stream')

    @app.post('/api/trace/sample')
    def trace_sample():
        conv = {}
        conv = manager.reset_runtime_state(conv)
        events = [
            {'seq': 1, 'time': '2026-01-01T00:00:00', 'kind': 'raw', 'type': 'focus_changed', 'payload': {'from': '', 'to': 'task-a', 'reason': 'demo'}},
            {'seq': 2, 'time': '2026-01-01T00:00:01', 'kind': 'derived', 'type': 'task_update', 'payload': {'task_id': 'task-b', 'text': 'bg done 1'}},
            {'seq': 3, 'time': '2026-01-01T00:00:02', 'kind': 'derived', 'type': 'task_update', 'payload': {'task_id': 'task-c', 'text': 'fg done', 'scope': 'foreground'}},
        ]
        data = manager.save_trace_sample('sample', conv, events)
        return JSONResponse(data)

    @app.get('/api/trace/{trace_id}')
    def trace_view(trace_id: str):
        data = manager.load_trace_sample(trace_id)
        if not data:
            return JSONResponse({'ok': False, 'error': 'trace_not_found'}, status_code=404)
        return JSONResponse({'ok': True, **data})

    app.mount('/static', StaticFiles(directory=str(static_dir)), name='static')
    return app
