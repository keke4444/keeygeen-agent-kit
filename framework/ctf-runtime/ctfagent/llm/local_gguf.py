"""本地 GGUF 模型客户端：通过 llama-cpp-python 提供 OpenAI 兼容的 chat 接口"""
from __future__ import annotations
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Sequence

from .client import LLMReply


SYSTEM_ZH = (
    "你是一个 CTF 战队的资深教练与解题手。"
    "用中文回答，先给结论再给推理。"
    "面对题目时遵循：观察→指纹→假设→实验→验证→反思。"
    "若工具调用建议，请输出 JSON。"
)


class LocalGGUFClient:
    def __init__(self, *, model_path: str, model_name: str = '',
                 n_ctx: int = 4096, n_threads: int = 0, n_gpu_layers: int = 0,
                 temperature: float = 0.2, lang: str = 'zh',
                 max_tokens: int = 1024):
        self.model_path = str(model_path)
        self.model_name = model_name or Path(self.model_path).stem or 'local-gguf'
        self.n_ctx = int(n_ctx)
        self.n_threads = int(n_threads)
        self.n_gpu_layers = int(n_gpu_layers)
        self.temperature = float(temperature)
        self.lang = lang
        self.max_tokens = int(max_tokens)
        self.model = self.model_name
        self.base_url = f'local://{self.model_path}'
        self.api_key = 'local'
        self._llm = None
        self._import_error: Exception | None = None

    def available(self) -> bool:
        if not Path(self.model_path).exists():
            return False
        if self._llm is not None:
            return True
        if self._import_error is not None:
            return False
        try:
            self._load()
            return True
        except Exception as e:
            self._import_error = e
            return False

    def _load(self) -> None:
        if self._llm is not None:
            return
        try:
            from llama_cpp import Llama  # type: ignore
        except ImportError as e:
            raise RuntimeError(
                'local_gguf_unavailable: 缺少 llama-cpp-python，请先 `pip install llama-cpp-python`'
            ) from e
        kwargs: dict[str, Any] = {'model_path': self.model_path, 'n_ctx': self.n_ctx, 'verbose': False}
        if self.n_threads > 0:
            kwargs['n_threads'] = self.n_threads
        if self.n_gpu_layers > 0:
            kwargs['n_gpu_layers'] = self.n_gpu_layers
        self._llm = Llama(**kwargs)

    def chat(self, user: str, *, system: str | None = None,
             json_mode: bool = False,
             images: Sequence[object] = (), max_side: int = 4096) -> LLMReply:
        # 本地模型纯文本：忽略 images/max_side（上层在带图调用失败时会自动去图重试）
        if not Path(self.model_path).exists():
            return LLMReply(text=f'(本地 GGUF 文件不存在: {self.model_path})')
        try:
            self._load()
        except Exception as e:
            return LLMReply(text=f'(本地 GGUF 加载失败: {e})')

        sys_p = system or (SYSTEM_ZH if self.lang == 'zh' else 'You are a CTF coach.')
        if json_mode:
            sys_p = sys_p + '\n严格输出 JSON 对象，不要附加文字。'
        messages = [
            {'role': 'system', 'content': sys_p},
            {'role': 'user', 'content': user},
        ]
        try:
            resp = self._llm.create_chat_completion(
                messages=messages,
                temperature=self.temperature,
                max_tokens=self.max_tokens,
            )
        except Exception as e:
            return LLMReply(text=f'(本地 GGUF 推理失败: {e})')
        try:
            text = resp['choices'][0]['message']['content'] or ''
        except Exception:
            text = ''
        return LLMReply(text=text, raw=resp)
