"""解题过程记忆管理模块。
移植自 BUUCTF_Agent 的记忆压缩设计。
"""

from __future__ import annotations

import json
import logging
from typing import Any, Dict, List

logger = logging.getLogger(__name__)


class StepMemory:
    """管理解题历史、关键事实与压缩记忆。

    当历史步骤超过阈值时自动调用 LLM 压缩上下文，
    保留关键发现和失败尝试，减少 prompt token 消耗。
    """

    def __init__(
        self,
        max_steps_before_compress: int = 8,
        keep_last_steps: int = 3,
    ) -> None:
        self.max_steps_before_compress = max_steps_before_compress
        self.keep_last_steps = keep_last_steps
        self.steps: List[Dict[str, Any]] = []
        self.key_facts: Dict[str, str] = {}
        self.failed_attempts: Dict[str, int] = {}
        self.compressed_blocks: List[Dict[str, Any]] = []

    def add_step(
        self,
        thought: str,
        tool: str,
        args: Dict[str, Any],
        observation: str,
        analysis: Dict[str, Any] | None = None,
    ) -> None:
        """记录一个执行步骤。"""
        step = {
            'step': len(self.steps) + 1,
            'thought': thought[:500],
            'tool': tool,
            'args': args,
            'observation': observation[:2000],
            'analysis': analysis,
        }
        self.steps.append(step)

        # 提取关键事实
        self._extract_key_facts(step)

        # 跟踪失败
        if self._is_failed(observation, analysis):
            fail_key = f'{tool}:{json.dumps(args, sort_keys=True, default=str)[:80]}'
            self.failed_attempts[fail_key] = self.failed_attempts.get(fail_key, 0) + 1

    def _is_failed(self, observation: str, analysis: Dict[str, Any] | None) -> bool:
        """判断步骤是否失败。"""
        if analysis and analysis.get('success') is False:
            return True
        low = observation.lower()
        fail_markers = ['traceback', 'error:', 'failed', 'permission denied',
                        'not found', 'no such file', 'command not found',
                        'module not found', 'syntax error']
        if any(m in low for m in fail_markers):
            return True
        # 检查工具执行输出中的 exit_code
        if '[exit_code] 0' not in observation and '[exit_code]' in observation:
            return True
        return False

    def _extract_key_facts(self, step: Dict[str, Any]) -> None:
        """从步骤中提取关键发现。"""
        obs = step.get('observation', '')
        # 提取 flag
        import re
        flags = re.findall(r'[A-Za-z0-9_]+\{[^}\r\n]{1,200}\}', obs)
        if flags:
            self.key_facts[f'flag_candidate_{len(self.key_facts)}'] = flags[0]

        # 提取文件路径
        paths = re.findall(r'(?:/[\w./-]+|\./[\w./-]+)', obs)
        if paths:
            self.key_facts[f'paths_{len(self.key_facts)}'] = ', '.join(paths[:5])

        # 分析结果
        analysis = step.get('analysis', {})
        if isinstance(analysis, dict) and analysis.get('analysis'):
            self.key_facts[f'analysis_{len(self.key_facts)}'] = str(analysis['analysis'])[:300]

    def get_summary(self) -> str:
        """生成综合记忆摘要文本。"""
        parts = []

        # 关键事实
        if self.key_facts:
            parts.append('关键发现：')
            for k, v in list(self.key_facts.items())[-8:]:
                parts.append(f'  - {v}')
            parts.append('')

        # 压缩记忆块
        if self.compressed_blocks:
            parts.append('压缩记忆：')
            for block in self.compressed_blocks[-2:]:
                if block.get('summary'):
                    parts.append(f'  {block["summary"][:300]}')
            parts.append('')

        # 失败记录
        if self.failed_attempts:
            failed = [f'{k}(×{v})' for k, v in self.failed_attempts.items() if v >= 2]
            if failed:
                parts.append(f'已失败方法（请避免重复）：{", ".join(failed[:5])}')
                parts.append('')

        # 最近步骤
        if self.steps:
            parts.append(f'最近步骤（共 {len(self.steps)} 步）：')
            for step in self.steps[-self.keep_last_steps:]:
                parts.append(
                    f'  步骤 {step["step"]}: {step["tool"]}'
                    f' — {step["thought"][:100]}'
                )
                parts.append(f'    输出摘要: {step["observation"][:200]}')
            parts.append('')

        return '\n'.join(parts) if parts else '无历史记录'

    def should_compress(self) -> bool:
        """判断是否需要触发上下文压缩。"""
        return len(self.steps) >= self.max_steps_before_compress

    def compress(self, llm=None) -> None:
        """压缩历史记忆（需要 LLM 实例）。"""
        if not self.steps:
            return

        if llm is None:
            # 无 LLM 时做简单截断
            self._simple_compress()
            return

        # LLM 压缩
        try:
            prompt = (
                '你是 CTF 解题助手，需要压缩以下解题历史。\n'
                '请提取：关键发现、失败尝试、当前状态、下一步建议。\n'
                '输出 JSON：{"key_findings":[],"failed_attempts":[],"current_status":"","next_steps":[]}\n\n'
                '历史记录：\n'
            )
            for step in self.steps[-10:]:
                prompt += (
                    f'步骤 {step["step"]}: {step["tool"]}({json.dumps(step["args"], default=str)[:200]})\n'
                    f'  输出: {step["observation"][:300]}\n'
                    f'  分析: {json.dumps(step.get("analysis", {}), default=str)[:200]}\n'
                )

            rep = llm.chat(prompt, json_mode=True)
            data = json.loads(rep.text)
            if isinstance(data, dict):
                data['source_steps'] = len(self.steps)
                self.compressed_blocks.append(data)
                logger.info('记忆压缩成功: %d 步 → 压缩块', len(self.steps))
        except Exception as e:
            logger.warning('LLM 压缩失败，使用简单截断: %s', e)
            self._simple_compress()

        # 压缩后保留最近几步
        self.steps = self.steps[-self.keep_last_steps:]

    def _simple_compress(self) -> None:
        """简单截断压缩（无 LLM）。"""
        if len(self.steps) <= self.max_steps_before_compress:
            return
        # 保留最近步骤，汇总前面的
        old = self.steps[:-self.keep_last_steps]
        summary = {
            'summary': f'前 {len(old)} 步已压缩',
            'tools_used': list(set(s.get('tool', '') for s in old)),
            'flags_found': [v for k, v in self.key_facts.items() if 'flag' in k],
            'source_steps': len(old),
        }
        self.compressed_blocks.append(summary)
        self.steps = self.steps[-self.keep_last_steps:]

    def to_dict(self) -> Dict[str, Any]:
        """导出序列化状态。"""
        return {
            'steps': self.steps,
            'key_facts': self.key_facts,
            'failed_attempts': self.failed_attempts,
            'compressed_blocks': self.compressed_blocks,
        }

    def restore_from_dict(self, data: Dict[str, Any]) -> None:
        """从字典恢复状态。"""
        self.steps = data.get('steps', [])
        self.key_facts = data.get('key_facts', {})
        self.failed_attempts = data.get('failed_attempts', {})
        self.compressed_blocks = data.get('compressed_blocks', [])
