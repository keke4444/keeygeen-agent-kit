from __future__ import annotations
from typing import Any
from pathlib import Path
import os
import re
import shutil
import subprocess

from .base_tool import BaseTool

# 高危命令拦截：大小写不敏感正则（先压缩连续空白，规避 `rm -rf   /` 之类绕过）。
# 覆盖：rm -rf/-fr、fork 炸弹、关机/重启、磁盘格式化、rd/del 删除、mkfs、dd 写盘、
# wget|curl 管道到 sh/bash。
_DANGEROUS_RE = re.compile(
    r'\brm\s+-[a-z]*r[a-z]*f\b|'
    r':\(\)\s*\{|'
    r'\b(shutdown|reboot|halt|poweroff)\b|'
    r'\bformat\s+[a-z]:|'
    r'\brd\s+/s\b|\bdel\s+/[sfq]\b|'
    r'\bmkfs(?:\.\w+)?\b|\bdd\b[^\n]*\bof=/dev/|'
    r'\b(?:wget|curl)\b[^\n|]*\|\s*(?:sh|bash)\b',
    re.IGNORECASE,
)


class LocalShellTool(BaseTool):
    """本地 Shell 执行。

    Windows 下优先用 bash（git bash -> WSL bash -> cmd 兜底），
    统一以 UTF-8 读取输出，避免 GBK 乱码和 Unix 命令不可用。
    """

    def __init__(self, timeout: int = 30):
        self.timeout = timeout

    def execute(self, *args, **kwargs) -> dict[str, Any]:
        command = kwargs.get('content', '') or kwargs.get('command', '')
        if not command:
            return {'ok': False, 'stdout': '', 'stderr': 'missing_shell_command'}
        if _DANGEROUS_RE.search(re.sub(r'\s+', ' ', command.strip())):
            return {'ok': False, 'stdout': '', 'stderr': 'blocked_dangerous_command'}
        cwd = kwargs.get('cwd')
        try:
            if os.name == 'nt':
                result = self._run_windows(command, cwd=cwd)
            else:
                result = self._run_unix(command, cwd=cwd)
        except Exception as e:
            return {'ok': False, 'stdout': '', 'stderr': str(e)}
        # 路径类失败时回喂真实相对路径清单，避免模型把宿主前缀（E:/local-XXXX）
        # 硬编码进命令反复 no-such-file（与 LocalPythonTool 对齐）。
        if not result.get('ok') and any(tag in str(result.get('stderr', '')).lower() for tag in
                                        ('no such file', 'not found', 'cannot find',
                                         'not a directory', 'no such directory')):
            diag = self._path_diagnostic(cwd)
            if diag:
                result['stderr'] = str(result.get('stderr', '')) + diag
        return result

    def _path_diagnostic(self, cwd: str | None) -> str:
        base = Path(cwd) if cwd else None
        if base is None or not base.is_dir():
            return ''
        att = base / 'attachments'
        targets = list(att.rglob('*')) if att.is_dir() else list(base.iterdir())
        files = sorted(p for p in targets if p.is_file())[:25]
        if not files:
            return ''
        rows = '\n'.join(f'  - {p.relative_to(base)}' for p in files)
        return (f'\n当前工作目录 {base} 下真实相对路径（请用这些，不要带 E:/local- 等宿主前缀）:\n{rows}')

    def _run_unix(self, command: str, cwd: str | None = None) -> dict[str, Any]:
        from .environment import run_process, tool_environment
        env = tool_environment()
        bash = shutil.which('bash', path=env['PATH'])
        argv = [bash, '-e', '-o', 'pipefail', '-c', command] if bash else ['/bin/sh', '-c', command]
        result = run_process(argv, cwd=cwd, timeout=self.timeout, env=env)
        result.update(cwd=str(Path(cwd or '.').resolve()), pipefail=bool(bash))
        if result.get('returncode') == 141:
            result['failure_kind'] = 'sigpipe'
            result['hint'] = '管道接收端可能提前退出；不要直接认定工具不可用。预览优先xxd -l等有界输出，或显式检查每段状态。'
        if not result['ok']:
            result['error'] = result.get('stderr') or 'shell_exit_' + str(result.get('returncode'))
        return result

    def _run_windows(self, command: str, cwd: str | None = None) -> dict[str, Any]:
        # Git Bash accepts native Windows cwd paths. WSL does not, and emits
        # UTF-16 startup diagnostics when a Windows cwd cannot be translated.
        bash = shutil.which('bash')
        if bash:
            return self._run_bash(bash, command, cwd=cwd)
        wsl = shutil.which('wsl')
        if wsl:
            return self._run_bash(wsl, command, cwd=cwd, wsl=True)
        return self._run_cmd(command, cwd=cwd)

    def _run_bash(self, bash: str, command: str, cwd: str | None = None, wsl: bool = False) -> dict[str, Any]:
        argv = [bash, '-e', 'bash', '-c'] if wsl else [bash, '-lc']
        proc = subprocess.run(
            argv + [command],
            capture_output=True,
            text=True,
            encoding='utf-8',
            errors='replace',
            timeout=self.timeout,
            cwd=cwd,
        )
        return {
            'ok': proc.returncode == 0,
            'stdout': proc.stdout,
            'stderr': proc.stderr,
            'returncode': proc.returncode,
            'backend': 'wsl' if wsl else 'bash',
        }

    def _run_cmd(self, command: str, cwd: str | None = None) -> dict[str, Any]:
        proc = subprocess.run(
            ['cmd', '/c', command],
            capture_output=True,
            text=True,
            encoding='utf-8',
            errors='replace',
            timeout=self.timeout,
            cwd=cwd,
        )
        return {
            'ok': proc.returncode == 0,
            'stdout': proc.stdout,
            'stderr': proc.stderr,
            'returncode': proc.returncode,
            'backend': 'cmd',
        }

    @property
    def function_config(self) -> dict[str, Any]:
        return {
            'name': 'execute_shell_command',
            'description': '执行本地 Shell 命令。用 cwd 指定目录；Linux 开启 errexit/pipefail；预期失败请显式用 if 或 || 处理。管道失败必须处理，后台任务使用绝对路径和精确 PID，不能用宽泛 pkill -f 停止。Python 使用环境提供的 .tool-venv/python3，不要硬编码/usr/bin/python3。依赖通过 environment_check/install_dependency 管理。预览优先xxd -l，head管道可能触发SIGPIPE，需判断原因。',
            'parameters': {
                'type': 'object',
                'properties': {
                    'command': {'type': 'string', 'description': '要执行的单条命令'},
                    'cwd': {'type': 'string', 'description': '命令运行目录，通常由系统自动设置'},
                },
                'required': ['command'],
            },
        }
