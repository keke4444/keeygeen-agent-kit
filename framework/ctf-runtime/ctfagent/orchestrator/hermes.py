"""Hermes —— PMAgent 的辅助监测/指导层。

职责（用户诉求：坚测(监测)、指导、提供工具、辅助）：
1. 时间级 watchdog：解题过程中若长时间（quiet_seconds）无进度事件，推送"⚠️ hermes 监测"
   事件说明当前在干什么/可能卡住；超过 hard_seconds 推送"🔴 hermes 疑似卡死"并建议。
   解决"每个步骤都静默很久、用户不知道卡没卡"的观感问题。
2. 异常兜底：把解题线程的未捕获异常变成可见的失败事件（stage=error），避免线程静默
   死亡、任务永远卡 running（如 Misc checkpoint.save TypeError 那次）。
3. 工具缺失建议：识别工具执行失败中的 "command not found / No such file / 找不到"
   等模式，给出替代工具/安装建议，随事件推给用户与前端。
"""
from __future__ import annotations

import json
import re
import threading
import time
from typing import Any, Callable

ProgressCb = Callable[[str, str], None]


# 常见 CTF 工具缺失时的替代/安装建议
_TOOL_FALLBACKS: dict[str, str] = {
    'zsteg': 'apt install zsteg，或改用 binwalk -e / python3 -m stegano（LSB 隐写）',
    'steghide': 'apt install steghide，或尝试 zsteg/binwalk 先查是否有隐写',
    'binwalk': 'apt install binwalk，或改用 python3 -m binwalk（pip）',
    'foremost': 'apt install foremost，或改用 binwalk -e',
    'volatility': 'pip install volatility3，内存取证用它替代 volatility2',
    'tshark': 'apt install tshark，或改用 python3 scapy 解析 pcap',
    'olevba': 'pip install oletools（olevba 在其中）',
    'gdb': 'apt install gdb',
    'objdump': 'apt install binutils（含 objdump/readelf/nm）',
    'john': 'apt install john，或改用 hashcat',
    'hashcat': 'apt install hashcat，或改用 john',
    'sqlmap': 'pip install sqlmap 或 apt install sqlmap',
    'ffuf': 'apt install ffuf 或 go install github.com/ffuf/ffuf@latest',
    'gobuster': 'apt install gobuster',
    'angr': 'pip install angr',
    'qemu': 'apt install qemu-user',
    'upx': 'apt install upx（脱壳）',
    'file': 'apt install file',
    'strings': 'binutils 自带（apt install binutils）',
    'unzip': 'apt install unzip',
    'nc': 'apt install netcat-openbsd',
    'nmap': 'apt install nmap',
    'curl': 'apt install curl',
    'wget': 'apt install wget',
    'python3': 'apt install python3',
}


class Hermes:
    def __init__(self, progress_callback: ProgressCb | None = None,
                 quiet_seconds: int = 120, hard_seconds: int = 600) -> None:
        self.progress_callback = progress_callback
        self.quiet_seconds = max(30, int(quiet_seconds))
        self.hard_seconds = max(self.quiet_seconds + 60, int(hard_seconds))
        self.last_event = time.time()
        self._warned: set[int] = set()   # 已警告过的静默档位（quiet / hard）
        self._stop = threading.Event()
        self._lock = threading.Lock()
        self._events: int = 0

    # ---- 包装进度回调：更新心跳时间 + 工具缺失建议注入 ----
    def emit_step(self, title: str, text: str) -> None:
        with self._lock:
            self.last_event = time.time()
            self._events += 1
            self._warned.clear()
        # 工具缺失建议：失败事件里若含 command not found 等，追加 hermes 建议
        try:
            payload = json.loads(text)
            if isinstance(payload, dict) and payload.get('status') == 'failed':
                obs = f"{payload.get('observation') or ''} {payload.get('summary') or ''}"
                suggestion = self.tool_suggestion(obs)
                if suggestion:
                    payload['summary'] = f"{payload.get('summary') or ''}\n[hermes] {suggestion}"
                    text = json.dumps(payload, ensure_ascii=False, default=str)
        except (TypeError, ValueError, json.JSONDecodeError):
            pass
        if self.progress_callback is not None:
            try:
                self.progress_callback(title, text)
            except Exception:
                pass

    def _push(self, tag: str, thought: str, summary: str, status: str = 'completed') -> None:
        payload = json.dumps({
            'event_id': f'hermes-{int(time.time() * 1000)}',
            'stage': 'hermes',
            'tool': 'hermes',
            'status': status,
            'thought': thought,
            'summary': summary,
            'observation': summary,
        }, ensure_ascii=False)
        try:
            if self.progress_callback is not None:
                self.progress_callback(tag, payload)
        except Exception:
            pass

    # ---- 时间级 watchdog 检查（由守护线程周期性调用） ----
    def check(self) -> str:
        """返回 ''（正常）/ 'quiet'（已推安静告警）/ 'hard'（已推卡死告警）。"""
        with self._lock:
            idle = time.time() - self.last_event
            if idle > self.hard_seconds and 'hard' not in self._warned:
                self._warned.add('hard')
                self._push(
                    '🔴 hermes 监测',
                    '长时间无任何进度，疑似卡死',
                    f'已静默 {int(idle)} 秒，无新推理事件。可能：网络/LLM 挂起、工具卡死、或线程异常。'
                    f'建议人工检查（若持续 >{self.hard_seconds}s 且界面无变化，可删除任务重跑）；'
                    f'已记录时间线供排查。',
                    status='failed',
                )
                return 'hard'
            if idle > self.quiet_seconds and 'quiet' not in self._warned:
                self._warned.add('quiet')
                self._push(
                    '⚠️ hermes 监测',
                    '步骤执行时间偏长，确认仍在运行',
                    f'已 {int(idle)} 秒无新事件（阈值 {self.quiet_seconds}s）。LLM 分析/大文件处理可能耗时数分钟，'
                    f'这是正常范围；若超过 {self.hard_seconds}s 仍未推进，Hermes 会再次告警。',
                )
                return 'quiet'
            return ''

    def start_watchdog(self, interval: float = 20.0) -> threading.Thread:
        def _loop() -> None:
            while not self._stop.is_set():
                try:
                    self.check()
                except Exception:
                    pass
                self._stop.wait(interval)
        t = threading.Thread(target=_loop, name='hermes-watchdog', daemon=True)
        t.start()
        return t

    def stop(self) -> None:
        self._stop.set()

    # ---- 异常兜底 ----
    def guard(self, fn: Any, *args: Any, **kwargs: Any) -> Any:
        """执行 fn；异常时推送可见失败事件并原样抛出。"""
        try:
            return fn(*args, **kwargs)
        except Exception as exc:  # noqa: BLE001
            self._push(
                '❌ hermes 异常兜底',
                '解题线程发生未捕获异常',
                f'{type(exc).__name__}: {exc}\n已捕获并上报，任务将标记为失败而不是卡死。',
                status='failed',
            )
            raise

    # ---- 工具缺失建议（供工具执行失败时调用） ----
    @staticmethod
    def tool_suggestion(text: str) -> str:
        """从工具错误输出中识别缺失命令，返回可执行建议；无匹配返回 ''。"""
        if not text:
            return ''
        lowered = text.lower()
        if not any(k in lowered for k in (
            'command not found', 'not found', 'modulenotfound', 'no module', 'no such file', '找不到',
            'unable to execute', 'cannot execute', 'not recognized',
        )):
            return ''
        # Python 模块缺失: ModuleNotFoundError / No module named 'xxx'
        m = re.search(r"no module named ['\"]?([a-z0-9_.-]+)", lowered)
        if not m:
            m = re.search(r"modulenotfounderror:\s*['\"]?([a-z0-9_.-]+)", lowered)
        if m:
            mod = m.group(1)
            for tool, fallback in _TOOL_FALLBACKS.items():
                if tool in mod or mod in tool:
                    return f'检测到 Python 模块「{tool}」缺失（{mod}）。建议：{fallback}。'
            return f'检测到 Python 模块「{mod}」缺失。建议：pip install {mod}，或用 tool_ctf_environment 检查环境。'
        # 匹配 "xxx: command not found" / "No such file or directory: 'xxx'"
        m = re.search(r"(['\"]?)([A-Za-z0-9_.-]+)\1:\s*(?:command not found|not found)", lowered)
        if not m:
            m = re.search(r"no such file or directory:\s*['\"]?([A-Za-z0-9_.-]+)", lowered)
        if not m:
            # 尝试从工具名猜
            for tool in _TOOL_FALLBACKS:
                if tool in lowered:
                    return f'检测到工具「{tool}」缺失。建议：{_TOOL_FALLBACKS[tool]}。'
            return '检测到命令缺失。可用 tool_ctf_environment 检查已装工具，或用 ctf_run_tool 安装/替代。'
        cmd = m.group(2) if m.lastindex and m.lastindex >= 2 and m.group(2) else m.group(1)
        for tool, fallback in _TOOL_FALLBACKS.items():
            if tool in cmd or cmd in tool:
                return f'检测到工具「{tool}」缺失（{cmd}）。建议：{fallback}。'
        return f'检测到命令「{cmd}」缺失。可用 tool_ctf_environment 查看可用工具，或改用等价工具。'
