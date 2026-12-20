"""共享工具注册表：五个方向 Agent 共用同一套工具池"""
from __future__ import annotations
from pathlib import Path
from typing import Any, Callable
import hashlib
import inspect
import json
import os

from .base_tool import BaseTool
from .cache import ToolCache
from .capability_health import CapabilityHealthDirectory

# 外部命令/远程执行类工具：结果依赖当前文件与进程状态，禁止磁盘缓存重放
# dsh_task 会真实拉起一次 DSH agent 运行，同样不可缓存（否则相同 prompt 返回陈旧结论）
_NON_CACHEABLE = {'environment_check', 'install_dependency', 'git_history_scan', 'local_shell', 'local_python', 'ssh_shell',
                  'dsh_task', 'dsh_task_status', 'dsh_task_cancel', 'dsh_task_resume',
                  'dsh_capability_health', 'dsh_budget_status', 'solve_challenge', 'solve_attachment', 'web_search'}


class ToolRegistry:
    def __init__(self, root: Path):
        self.root = Path(root)
        self.cache = ToolCache(self.root / '.ctfagent_cache')
        # 与 DSH bridge 共用同一健康目录；root 通常是 data，兼容传项目根目录的调用方。
        health_path = Path(os.environ.get('DSH_HEALTH_PATH') or
                           ((self.root / '.capability_health.json') if self.root.name == 'data'
                            else (self.root / 'data/.capability_health.json')))
        self.health = CapabilityHealthDirectory(health_path)
        self._tools: dict[str, Callable[..., Any] | BaseTool] = {}
        self._descriptions: dict[str, str] = {}  # 工具描述缓存

    def register(self, name: str, fn: Callable[..., Any] | BaseTool) -> None:
        self._tools[name] = fn
        self._descriptions.pop(name, None)  # 清除缓存

    def register_tool(self, tool: BaseTool) -> None:
        cfg = tool.function_config or {}
        name = cfg.get('name') or tool.__class__.__name__
        self._tools[name] = tool

    def names(self) -> list[str]:
        return sorted(self._tools.keys())

    def describe(self, name: str) -> dict[str, Any]:
        """生成工具的 prompt 友好描述。"""
        tool = self._tools.get(name)
        if tool is None:
            return {'name': name, 'error': 'not_found'}

        desc: dict[str, Any] = {'name': name}

        if isinstance(tool, BaseTool):
            cfg = tool.function_config or {}
            # 兼容 OpenAI function schema 和旧的扁平 schema；旧实现只读
            # cfg['function']，导致 local_python/local_shell 在 prompt 中显示“无描述”。
            func = cfg.get('function') if isinstance(cfg, dict) else None
            if not isinstance(func, dict):
                func = cfg if isinstance(cfg, dict) else {}
            desc['description'] = func.get('description', '无描述')
            meta = func.get('x-keeygeen') or cfg.get('x-keeygeen')
            if isinstance(meta, dict):
                desc['metadata'] = dict(meta)
            params = func.get('parameters', {})
            if isinstance(params, dict):
                props = params.get('properties', {})
                required = params.get('required', [])
                desc['parameters'] = {}
                for pname, pinfo in (props if isinstance(props, dict) else {}).items():
                    desc['parameters'][pname] = {
                        'type': pinfo.get('type', 'string') if isinstance(pinfo, dict) else 'string',
                        'description': pinfo.get('description', '') if isinstance(pinfo, dict) else '',
                        'required': pname in (required if isinstance(required, list) else []),
                    }
        else:
            # 普通函数：从签名和 docstring 推断
            try:
                sig = inspect.signature(tool)
                doc = inspect.getdoc(tool) or '无描述'
                desc['description'] = doc.split('\n')[0][:200]
                desc['parameters'] = {}
                for pname, param in sig.parameters.items():
                    desc['parameters'][pname] = {
                        'type': 'string',
                        'description': '',
                        'required': param.default is inspect.Parameter.empty,
                    }
            except Exception:
                desc['description'] = '无描述'
                desc['parameters'] = {}

        return desc

    def format_for_prompt(self) -> str:
        """将所有工具格式化为 prompt 可注入的文本。"""
        names = self.names()
        if not names:
            return '无可用工具'

        lines = ['可用工具列表：', '']
        for i, name in enumerate(names, 1):
            d = self.describe(name)
            lines.append(f'{i}. {name}')
            lines.append(f'   描述: {d.get("description", "无描述")}')
            params = d.get('parameters', {})
            if params:
                lines.append('   参数:')
                for pname, pinfo in params.items():
                    req = '必填' if pinfo.get('required') else '可选'
                    ptype = pinfo.get('type', 'string')
                    pdesc = pinfo.get('description', '')
                    lines.append(f'     - {pname} ({ptype}, {req}): {pdesc}')
            lines.append('')
        return '\n'.join(lines)

    def format_compact(self, max_desc: int = 80, include: list[str] | None = None,
                       omit: list[str] | None = None) -> str:
        """紧凑工具目录：每个工具一行（名字 + 一句话描述），保证全部工具可见。

        format_for_prompt 全量输出 30+ 工具时动辄 5000+ 字符，prompt 里被截断后
        排在后面的工具 LLM 根本看不到（llama-pwn 实证：disasm_func/skill_info 等
        重要工具在列表尾部，LLM 反复误用 ctf_run_tool 硬拼 objdump）。

        include：只列出这些工具（可见性隔离：按解题目类别路由相关工具子集，
        上下文让给策略而不是工具描述）。omit：排除这些工具。include 优先于 omit。
        """
        names = self.names()
        if not names:
            return '无可用工具'
        if include:
            names = [n for n in names if n in include]
        elif omit:
            names = [n for n in names if n not in omit]
        if not names:
            return '无可用工具'
        lines = ['可用工具（共 %d 个）：' % len(names)]
        for name in names:
            d = self.describe(name)
            desc = str(d.get('description') or '').replace('\n', ' ').strip()
            if len(desc) > max_desc:
                desc = desc[:max_desc - 1].rstrip() + '…'
            params = d.get('parameters') or {}
            arg_names = []
            if isinstance(params, dict):
                required = params.get('required', [])
                required = required if isinstance(required, list) else []
                props = params.get('properties', {})
                if isinstance(props, dict):
                    arg_names = [str(p) + ('' if p in required else '?') for p in props]
                # 普通函数的 describe 已把参数展平为 name -> metadata。
                if not arg_names and params:
                    arg_names = [str(p) + ('' if isinstance(v, dict) and v.get('required') else '?')
                                 for p, v in params.items()]
            signature = f"{name}({', '.join(arg_names)})" if arg_names else name
            # 工具名保持可直接复制：签名放在名字后，而不是替换名字，避免
            # LLM 把 local_python(content) 错当成实际工具名。
            lines.append(f'- {name}: {signature} — {desc}')
        return '\n'.join(lines)

    def run(self, name: str, *, health_scope: str = 'global', **kwargs) -> dict[str, Any]:
        if name not in self._tools:
            return {'ok': False, 'error': f'tool_not_registered:{name}', 'cached': False, 'result': None}
        # 先过滤仍在有效 TTL 内的 unavailable 能力；unknown/degraded 允许执行以便恢复健康。
        if not name.startswith('dsh_'):
            usable, health = self.health.usable('keeygeen-local', name, health_scope)
            if not usable:
                return {'ok': False, 'cached': False,
                        'error': f'capability_unavailable:{name}:{health.get("reason")}',
                        'health': health, 'result': None}

        # 统一调用契约：在缓存和执行前发现参数错误，避免模型用一轮工具调用
        # 换取 Python TypeError。只对明确的 schema/signature 做校验。
        schema = self.describe(name).get('parameters') or {}
        if isinstance(schema, dict) and schema:
            required = [p for p, info in schema.items()
                        if isinstance(info, dict) and info.get('required')]
            missing = [p for p in required if p not in kwargs]
            if missing:
                return {'ok': False, 'cached': False,
                        'error': f'missing_tool_args:{name}:{",".join(missing)}',
                        'hint': f'请补齐必填参数: {", ".join(missing)}', 'result': None}
            tool = self._tools[name]
            if not isinstance(tool, BaseTool):
                try:
                    sig = inspect.signature(tool)
                    accepts_extra = any(p.kind == inspect.Parameter.VAR_KEYWORD
                                        for p in sig.parameters.values())
                    if not accepts_extra:
                        unknown = sorted(set(kwargs) - set(sig.parameters))
                        if unknown:
                            return {'ok': False, 'cached': False,
                                    'error': f'unknown_tool_args:{name}:{",".join(unknown)}',
                                    'hint': f'可用参数: {", ".join(sig.parameters)}', 'result': None}
                except (TypeError, ValueError):
                    pass
        key = self._cache_key(name, kwargs)
        # External command execution must always observe current files and
        # process state; never replay cached stdout for toolbox tools.
        cacheable = not name.startswith('ctf_') and name not in _NON_CACHEABLE
        cached = self.cache.get(key) if cacheable else None
        if cached is not None:
            return {'ok': not (isinstance(cached, dict) and cached.get('ok') is False), 'cached': True, 'result': cached}
        try:
            tool = self._tools[name]
            if isinstance(tool, BaseTool):
                result = tool.execute(**kwargs)
            else:
                result = tool(**kwargs)
            # 生命周期型工具需要保留自己的多维 envelope，不能再压成外层 ok + result。
            if isinstance(result, dict) and result.get('_keey_passthrough'):
                direct = dict(result)
                direct.pop('_keey_passthrough', None)
                direct.setdefault('cached', False)
                return direct
            error = ''
            if isinstance(result, dict) and result.get('ok') is False:
                error = str(result.get('error') or result.get('stderr') or 'tool_returned_failure')
            low = error.lower()
            if name not in {'local_shell', 'local_python', 'install_dependency'} and any(x in low for x in ('tool_not_available', 'command not found', 'modulenotfounderror', 'no module named')):
                self.health.record(provider='keeygeen-local', capability=name, scope='global',
                                   state='unavailable', reason=error, ttl_s=600)
            elif any(x in low for x in ('timeout', 'timed out', 'connection error', 'connection refused')):
                self.health.record(provider='keeygeen-local', capability=name, scope=health_scope,
                                   state='degraded', reason=error, ttl_s=60)
            elif error:
                self.health.record(provider='keeygeen-local', capability=name, scope=health_scope,
                                   state='degraded', reason=error, ttl_s=60)
            else:
                self.health.record(provider='keeygeen-local', capability=name, scope=health_scope,
                                   state='healthy', reason='tool_execution_completed', ttl_s=300)
            success = not (isinstance(result, dict) and result.get('ok') is False)
            if cacheable and success:
                self.cache.set(key, result)
            return {'ok': success, 'cached': False, 'result': result, **({'error': error} if not success else {})}
        except Exception as e:
            error = str(e)
            self.health.record(provider='keeygeen-local', capability=name, scope=health_scope,
                               state='degraded', reason=error, ttl_s=60)
            return {'ok': False, 'cached': False, 'error': error, 'result': None}

    def _cache_key(self, name: str, kwargs: dict[str, Any]) -> str:
        raw = json.dumps({'tool': name, 'kwargs': kwargs}, ensure_ascii=False, sort_keys=True, default=str)
        return hashlib.sha256(raw.encode('utf-8')).hexdigest()
