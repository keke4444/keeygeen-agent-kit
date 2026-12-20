"""共享工具注册表：五个方向 Agent 共用同一套工具池"""
from __future__ import annotations
from pathlib import Path
from typing import Any, Callable
import hashlib
import inspect
import json

from .base_tool import BaseTool
from .cache import ToolCache


class ToolRegistry:
    def __init__(self, root: Path):
        self.root = Path(root)
        self.cache = ToolCache(self.root / '.ctfagent_cache')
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
            func = cfg.get('function', {}) if isinstance(cfg, dict) else {}
            desc['description'] = func.get('description', '无描述')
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

    def run(self, name: str, **kwargs) -> dict[str, Any]:
        if name not in self._tools:
            return {'ok': False, 'error': f'tool_not_registered:{name}', 'cached': False, 'result': None}
        key = self._cache_key(name, kwargs)
        cached = self.cache.get(key)
        if cached is not None:
            return {'ok': True, 'cached': True, 'result': cached}
        try:
            tool = self._tools[name]
            if isinstance(tool, BaseTool):
                result = tool.execute(**kwargs)
            else:
                result = tool(**kwargs)
            self.cache.set(key, result)
            return {'ok': True, 'cached': False, 'result': result}
        except Exception as e:
            return {'ok': False, 'cached': False, 'error': str(e), 'result': None}

    def _cache_key(self, name: str, kwargs: dict[str, Any]) -> str:
        raw = json.dumps({'tool': name, 'kwargs': kwargs}, ensure_ascii=False, sort_keys=True, default=str)
        return hashlib.sha256(raw.encode('utf-8')).hexdigest()
