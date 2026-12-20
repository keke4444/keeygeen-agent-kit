"""视觉读图：把多模态模型当作 Agent 的"眼睛"。

核心信念：模型能力是自带的。这里只是把抠出的嵌入图片（已放大）交给多模态模型
逐字读出，让 Agent 自己认字，而不是依赖我们堆的规则。OCR 只作为无多模态时的兜底
（见 ctfagent/tools/image_ops.py）。
"""
from __future__ import annotations

from pathlib import Path
from typing import Any, Sequence

from .client import LLMClient, LLMReply

_LLM_FAILURE_PREFIXES = ('(LLM 调用失败', '(LLM 未配置', '(LLM 响应格式不兼容')


class VisionReader:
    """多模态读图：read_image_text 返回结构化结果，失败时 ok=False 让上层降级。"""

    def __init__(self, client, max_images: int = 3, max_side: int | None = None):
        self.client = client
        self.max_images = int(max_images)
        self.max_side = int(max_side) if max_side else (getattr(client, 'max_side', 4096) or 4096)

    def available(self) -> bool:
        return bool(getattr(self.client, 'available', lambda: False)())

    def read_image_text(self, paths: Sequence[str | Path], hint: str = '') -> dict[str, Any]:
        """让多模态模型读出图片文字。返回 {'ok','text','error','source':'vision'}。"""
        if not self.available():
            return {'ok': False, 'error': 'vision_unavailable', 'source': 'vision'}
        if not paths:
            return {'ok': False, 'error': 'no_images', 'source': 'vision'}
        prompt = (
            '以下是题目文件中抠出的嵌入图片（已放大，保持像素）。\n'
            '请用 OCR 级精确度逐张读出所有文字，原样输出，并按文件名标注是哪张图。\n'
            '不要猜测补全、不要解释、不要输出 markdown。\n'
            '特别注意区分：0（数字零）与 8（数字八）、1（数字一）与 l（小写L）、'
            'O（大写O）与 0（数字零）、S（大写S）与 5（数字五）。\n'
            '逐字符读，宁可多读也不要漏读或改字符。\n'
            '若某张图没有文字，写"无文字"。'
        )
        if hint:
            prompt += f'\n提示：{hint}'
        try:
            rep: LLMReply = self.client.chat(
                prompt, images=[str(p) for p in paths[: self.max_images]],
                max_side=self.max_side,
            )
        except Exception as exc:  # noqa: BLE001 —— 读图失败不影响主循环
            return {'ok': False, 'error': f'vision_exception:{exc}', 'source': 'vision'}
        text = (rep.text or '').strip()
        if text.startswith(_LLM_FAILURE_PREFIXES):
            return {'ok': False, 'error': text, 'source': 'vision'}
        return {'ok': True, 'text': text, 'source': 'vision'}
