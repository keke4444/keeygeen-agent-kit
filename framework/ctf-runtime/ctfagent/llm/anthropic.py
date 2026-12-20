"""Anthropic Messages API client with the same interface as LLMClient."""
from __future__ import annotations

import os
from typing import Any, Sequence

import requests

from .client import LLMClient, LLMReply, SYSTEM_ZH
from .image_codec import anthropic_image_part


class AnthropicClient(LLMClient):
    def _messages_url(self) -> str:
        return self.base_url + ('/messages' if self.base_url.endswith('/v1') else '/v1/messages')

    @staticmethod
    def _build_anthropic_content(user: str, images: Sequence[str | object],
                                 max_side: int = 4096) -> str | list[dict[str, Any]]:
        """无图返回原字符串；有图用 Anthropic ``image`` block，全失败回落纯文本。"""
        if not images:
            return user
        parts: list[dict[str, Any]] = [{'type': 'text', 'text': user}]
        for img in images:
            part = anthropic_image_part(img, max_side=max_side)
            if part is not None:
                parts.append(part)
        return parts if len(parts) > 1 else user

    def chat(self, user: str, *, system: str | None = None, json_mode: bool = False,
             images: Sequence[str | object] = (), max_side: int = 4096) -> LLMReply:
        if not self.available():
            return LLMReply(text='(LLM 未配置)')
        system_prompt = system or (SYSTEM_ZH if self.lang == 'zh' else 'You are a CTF coach.')
        if json_mode:
            system_prompt += '\nReturn only a valid JSON object.'
        try:
            response = requests.post(
                self._messages_url(),
                headers={
                    'x-api-key': self.api_key,
                    'anthropic-version': '2023-06-01',
                    'content-type': 'application/json',
                },
                json={
                    'model': self.model,
                    'max_tokens': int(os.environ.get('LLM_MAX_TOKENS') or 8192),
                    'temperature': self.temperature,
                    'system': system_prompt,
                    'messages': [{'role': 'user', 'content': self._build_anthropic_content(user, images, max_side)}],
                },
                timeout=120,
            )
            response.raise_for_status()
            payload: dict[str, Any] = response.json()
            text = ''.join(
                str(item.get('text') or '')
                for item in payload.get('content', [])
                if isinstance(item, dict) and item.get('type') == 'text'
            )
            return LLMReply(text=text, raw=payload)
        except Exception as exc:
            message = str(exc)
            if any(marker in message.lower() for marker in ('401', '402', 'unauthorized', 'invalid x-api-key', 'credit balance')):
                self._disabled_reason = message[:500]
            return LLMReply(text=f'(LLM 调用失败: {message})', fatal=any(
                m in message.lower() for m in ('401', '402', 'unauthorized', 'invalid x-api-key', 'credit balance')))
