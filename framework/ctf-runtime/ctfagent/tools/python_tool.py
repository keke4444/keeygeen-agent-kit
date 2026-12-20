from __future__ import annotations
from pathlib import Path
from typing import Any
import subprocess
import sys
import tempfile

from .base_tool import BaseTool


class LocalPythonTool(BaseTool):
    def __init__(self, python_bin: str | None = None, timeout: int = 30):
        from .environment import tool_python
        self.python_bin = python_bin or tool_python()
        self.timeout = timeout

    def _path_diagnostic(self, cwd: str | None) -> str:
        """执行失败且疑似路径问题时，给出当前工作目录下真实文件清单，避免模型
        把宿主前缀（E:/local-XXXX/…）硬编码进代码反复 file_not_found。"""
        base = Path(cwd) if cwd else None
        if base is None or not base.is_dir():
            return ''
        hints = []
        att = base / 'attachments'
        targets = list(base.iterdir())
        if att.is_dir():
            targets = list(att.rglob('*'))
        files = sorted(p for p in targets if p.is_file())[:25]
        if files:
            rows = '\n'.join(f'  - {p.relative_to(base)}' for p in files)
            hints.append(f'当前工作目录 {base} 下真实相对路径（请用这些，不要带 E:/local- 等宿主前缀）:\n{rows}')
        return '\n' + '\n'.join(hints)

    def execute(self, *args, **kwargs) -> dict[str, Any]:
        content = kwargs.get('content', '') or kwargs.get('code', '')
        if not content:
            return {'ok': False, 'stdout': '', 'stderr': 'missing_python_content'}
        try:
            with tempfile.NamedTemporaryFile('w', encoding='utf-8', suffix='.py', delete=False) as tmp:
                tmp.write(content)
                tmp_path = tmp.name
            from .environment import run_process
            try:
                result = run_process([self.python_bin, tmp_path], cwd=kwargs.get('cwd'), timeout=self.timeout)
            finally:
                Path(tmp_path).unlink(missing_ok=True)
            result['python'] = self.python_bin
            if not result['ok'] and 'ModuleNotFoundError' in result['stderr']:
                import re
                match = re.search(r"No module named ['\"]([^'\"]+)", result['stderr'])
                result['failure_kind'] = 'environment'
                result['missing_module'] = match.group(1) if match else ''
                result['hint'] = 'Use environment_check, then install_dependency with the matching package; this is not a refuted hypothesis.'
            if not result['ok'] and any(tag in result['stderr'].lower() for tag in
                                        ('filenotfounderror', 'no such file', 'is a directory',
                                         'not a directory', 'working_directory_not_found',
                                         'cannot find')):
                diag = self._path_diagnostic(kwargs.get('cwd'))
                if diag:
                    result['stderr'] += diag
            return result
        except Exception as e:
            return {'ok': False, 'stdout': '', 'stderr': str(e)}

    @property
    def function_config(self) -> dict[str, Any]:
        return {
            'name': 'execute_python_code',
            'description': '执行本地 Python 代码片段；多轮 socket/解析优先用它',
            'parameters': {
                'type': 'object',
                'properties': {
                    'content': {'type': 'string', 'description': '要执行的 Python 代码'},
                    'cwd': {'type': 'string', 'description': '代码运行目录，通常由系统自动设置'},
                },
                'required': ['content'],
            },
        }
