"""LLM 客户端：OpenAI 兼容协议"""
from __future__ import annotations
from dataclasses import dataclass
import json
import os
import threading
from typing import Any, Sequence

from .image_codec import image_url_part


# 线程局部模型覆盖：解题线程通过 set_model_override 临时指定模型，
# 不影响其他线程（聊天/其他任务）的模型选择，也无需对共享 client 加锁。
_model_override = threading.local()


def set_model_override(model: str) -> None:
    _model_override.value = model or ''


def clear_model_override() -> None:
    _model_override.value = None


def current_model_override() -> str:
    return getattr(_model_override, 'value', None) or ''


SYSTEM_ZH = (
    "你是一个 CTF 战队的资深教练与解题手。"
    "用中文回答，先给结论再给推理。"
    "面对题目时遵循：观察→指纹→假设→实验→验证→反思。"
    "若工具调用建议，请输出 JSON。"
)


@dataclass
class LLMReply:
    text: str
    raw: Any = None
    # 不可恢复硬错误（余额耗尽/鉴权失败/字段被禁用）：置 True 后上层应
    # 立即终止本轮/本任务，而不是当作普通输出重试或切 fallback 白试。
    fatal: bool = False
    # token 用量（从 SDK 响应 usage 提取；拿不到时为 None）
    usage: dict[str, int] | None = None


class LLMClient:
    """OpenAI 兼容客户端。多线程安全：禁用原因/最近错误按线程隔离。

    背景：web 服务单进程多线程并发解题，同一 LLMClient 被所有解题线程共享。
    _disabled_reason 若全实例共享，一道题的 402/鉴权错误会把整个系统置为不可用，
    其他并发题全部跟着"LLM 未配置"失败（打架）。这里用 threading.local 隔离：
    一道题的硬错误只在本线程置位，只终止这一道题，其余并发题不受影响。
    _cli 懒初始化加锁，避免多线程同时重复创建（创建本身幂等但浪费）。
    """

    def __init__(self, base_url: str, api_key: str, model: str,
                 temperature: float = 0.2, lang: str = "zh"):
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.model = model
        self.temperature = temperature
        self.lang = lang
        self._cli = None
        self._local = threading.local()
        self._create_lock = threading.Lock()

    def _tl(self, name: str, fallback: str) -> str:
        return str(getattr(self._local, name, fallback) or '')

    @property
    def _disabled_reason(self) -> str:
        return self._tl('disabled_reason', '')

    @_disabled_reason.setter
    def _disabled_reason(self, value: str) -> None:
        self._local.disabled_reason = value

    @property
    def last_error(self) -> str:
        return self._tl('last_error', '')

    @last_error.setter
    def last_error(self, value: str) -> None:
        self._local.last_error = value

    def available(self) -> bool:
        return bool(self.api_key) and not self._disabled_reason

    def _client(self):
        # 懒初始化加锁：多线程并发首个调用只创建一个 OpenAI client
        if self._cli is None:
            with self._create_lock:
                if self._cli is None:
                    from openai import OpenAI
                    # 显式超时：SDK 默认 600s，网络挂起时一次调用会卡 10 分钟；
                    # 这里收紧到读 90s（正常调用实测 1-10s），让 failover/循环能快速失败重来。
                    self._cli = OpenAI(
                        base_url=self.base_url,
                        api_key=self.api_key,
                        timeout=90.0,
                        max_retries=1,
                    )
        return self._cli

    def chat(self, user: str, *, system: str | None = None,
             json_mode: bool = False,
             images: Sequence[str | object] = (),
             max_side: int = 4096) -> LLMReply:
        if not self.available():
            return LLMReply(text="(LLM 未配置)")
        sys_p = system or (SYSTEM_ZH if self.lang == "zh" else "You are a CTF coach.")
        kwargs: dict[str, Any] = {
            "model": current_model_override() or self.model,
            "temperature": self.temperature,
            "messages": [
                {"role": "system", "content": sys_p},
                {"role": "user", "content": self._build_user_content(user, images, max_side)},
            ],
        }
        # KeeYGeeN configured DeepSeek thinking effort.
        effort = os.environ.get('KEEYGEEN_REASONING_EFFORT', '')
        if effort and 'deepseek' in kwargs['model'].lower():
            kwargs['reasoning_effort'] = effort
            kwargs['extra_body'] = {'thinking': {'type': 'enabled'}}
        if json_mode:
            kwargs["response_format"] = {"type": "json_object"}
        try:
            resp = self._client().chat.completions.create(**kwargs)
        except Exception as e:
            message = str(e)
            self.last_error = message
            lowered = message.lower()
            if any(marker in lowered for marker in ('402', '403', '401', 'insufficient', 'invalid_api_key', '余额不足', 'unauthorized')):
                # 余额/鉴权类硬错误：客户端永久不可用，附明确处置提示
                # （yuzapi 403 INSUFFICIENT_BALANCE 实证：用户只能充值/换 key，重试无效）
                self._disabled_reason = message[:500]
                if 'insufficient' in lowered or '余额不足' in lowered or '402' in lowered:
                    message += ' 【该 key/中转站余额已耗尽，请充值或更换 provider，重试无效】'
                elif '401' in lowered or 'invalid_api_key' in lowered or 'unauthorized' in lowered:
                    message += ' 【API key 无效或未授权，请检查/更换 key】'
                return LLMReply(text=f"(LLM 调用失败: {message})", fatal=True)
            # 瞬时故障（超时/连接错误/5xx/服务端繁忙）：不置 fatal——
            # 应让 failover 切备用模型、上层退避重试，而不是一刀切终止整轮。
            # （实证：Pwn overflow step13 主模型 Request timed out，fatal=True 误判
            #   导致整轮 llm_unavailable 终止，fallback 完全没机会试。）
            return LLMReply(text=f"(LLM 调用失败: {message})", fatal=False)
        self.last_error = ''
        try:
            text = self._response_text(resp)
        except Exception as exc:
            self.last_error = str(exc)
            return LLMReply(text=f"(LLM 响应格式不兼容: {exc})", raw=resp)
        return LLMReply(text=text, raw=resp, usage=self._extract_usage(resp))

    @staticmethod
    def _extract_usage(resp: Any) -> dict[str, int] | None:
        """从 SDK 响应里提取 token 用量（prompt/completion/total）。

        兼容对象属性（resp.usage.prompt_tokens）与 dict 两种形态；
        拿不到时返回 None（不影响主流程）。
        """
        try:
            usage = getattr(resp, 'usage', None)
            if usage is None and isinstance(resp, dict):
                usage = resp.get('usage')
            if usage is None:
                return None
            def _g(obj, *keys):
                for k in keys:
                    v = obj.get(k) if isinstance(obj, dict) else getattr(obj, k, None)
                    if isinstance(v, int) and v >= 0:
                        return v
                return None
            return {
                'prompt_tokens': _g(usage, 'prompt_tokens'),
                'completion_tokens': _g(usage, 'completion_tokens'),
                'total_tokens': _g(usage, 'total_tokens'),
            }
        except Exception:
            return None

    @staticmethod
    def _build_user_content(user: str, images: Sequence[str | object],
                            max_side: int = 4096) -> str | list[dict[str, Any]]:
        """构造 user content：无图返回原字符串（零回归）；有图用 image_url content part。

        全部图片编码失败时回落到纯文本，避免向文本模型发空列表。
        """
        if not images:
            return user
        parts: list[dict[str, Any]] = [{"type": "text", "text": user}]
        for img in images:
            part = image_url_part(img, max_side=max_side)
            if part is not None:
                parts.append(part)
        return parts if len(parts) > 1 else user

    @staticmethod
    def _response_text(resp: Any) -> str:
        """Extract content from SDK objects and common OpenAI-compatible JSON variants."""
        if isinstance(resp, str):
            return LLMClient._reject_html(resp)
        if isinstance(resp, bytes):
            return LLMClient._reject_html(resp.decode('utf-8', errors='replace'))
        if isinstance(resp, dict):
            choices = resp.get('choices')
            if isinstance(choices, list) and choices:
                first = choices[0]
                if isinstance(first, dict):
                    message = first.get('message') or first.get('delta') or first
                    if isinstance(message, dict):
                        content = message.get('content') or message.get('text')
                        if isinstance(content, list):
                            return ''.join(str(item.get('text') or '') if isinstance(item, dict) else str(item) for item in content)
                        if content is not None:
                            return LLMClient._reject_html(str(content))
                    if isinstance(message, str):
                        return LLMClient._reject_html(message)
            for key in ('output_text', 'text', 'content', 'response'):
                value = resp.get(key)
                if value is not None:
                    return LLMClient._reject_html(str(value))
            raise ValueError('JSON 中没有 choices/message/content/text 字段')
        choices = getattr(resp, 'choices', None)
        if isinstance(choices, (list, tuple)) and choices:
            first = choices[0]
            message = getattr(first, 'message', None) or getattr(first, 'delta', None) or first
            content = getattr(message, 'content', None)
            if isinstance(content, list):
                return ''.join(str(getattr(item, 'text', item)) for item in content)
            if content is not None:
                return LLMClient._reject_html(str(content))
            text = getattr(message, 'text', None)
            if text is not None:
                return LLMClient._reject_html(str(text))
        for key in ('output_text', 'text', 'content', 'response'):
            value = getattr(resp, key, None)
            if value is not None:
                return LLMClient._reject_html(str(value))
        raise ValueError(f'返回类型为 {type(resp).__name__}，无法提取模型文本')

    @staticmethod
    def _reject_html(value: str) -> str:
        """Prevent an API landing page from being shown as a model answer."""
        sample = value.lstrip().lower()
        if sample.startswith('<!doctype html') or sample.startswith('<html') or '<head>' in sample[:500]:
            raise ValueError(
                'API 返回了 HTML 网页而不是模型响应；请检查 Base URL '
                '是否填写为 OpenAI 兼容接口（通常以 /v1 结尾）'
            )
        return value

    def plan_tools(self, challenge: dict[str, Any], recon: dict[str, Any] | None,
                   available_tools: list[str] | None = None,
                   rag_hits: list[dict[str, Any]] | None = None) -> list[dict[str, Any]]:
        """让 LLM 给出工具调用计划。返回 [{tool, args, why}]"""
        tools = available_tools or [
            'inspect_file', 'base_decode', 'qr_decode', 'parse_url',
            'ascii_extract', 'strings', 'http_recon', 'checksec',
            'local_python', 'local_shell', 'ssh_shell',
        ]
        # 纵深防御：RAG 命中来自历史题（知识库 31/69 条含 flag）与当前题目录文本，
        # 直接 json.dumps 进 prompt 会把别题 flag 摆到模型眼前。
        # 检索层（RAGRetriever.retrieve）已统一剥离，这里再兜一次，防调用方绕过。
        try:
            from ..rag.retriever import strip_answers_from_hits as _strip
            _hits = _strip(list(rag_hits or []))
        except Exception:
            _hits = list(rag_hits or [])
        rag_section = json.dumps(_hits, ensure_ascii=False, indent=2)[:3000]
        prompt = (
            "题目信息：\n" + json.dumps(challenge, ensure_ascii=False, indent=2) +
            "\n\n已有侦察数据：\n" + json.dumps(recon or {}, ensure_ascii=False, indent=2) +
            "\n\n当前 RAG 召回：\n" + rag_section +
            "\n\n请给出 1-5 个最有价值的工具调用建议。"
            "只能从以下真实可用工具中选择：" + ', '.join(tools) + "。"
            '严格输出 JSON：{"steps":[{"tool":"...","args":"...","why":"..."}]}'
        )
        rep = self.chat(prompt, json_mode=True)
        try:
            data = json.loads(rep.text)
            steps = list(data.get("steps", []))
        except (ValueError, TypeError):
            return []
        out = []
        for s in steps:
            tool = s.get('tool', '')
            if tool in tools:
                out.append(s)
        return out
