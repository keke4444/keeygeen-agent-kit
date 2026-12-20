"""Expose provider-supplied streaming detail without replacing native engines."""
from __future__ import annotations
import asyncio
import time
import json
import os

CHINESE_PROGRESS = (
    "用户界面使用简体中文。面向用户的过程说明、计划、进度摘要和最终回答默认用简体中文，除非用户另有要求。"
    "用于界面公开展示的思考内容和思考摘要也必须用简体中文表达，不要用英文自述。"
    "在执行多步任务时简要说明正在检查什么、将使用什么工具以及结果意味着什么，只报告真实进展。"
    "保留代码、命令、路径、协议字段和工具原始输出，不编造尚未执行的动作。"
)

# DeepSeek relays occasionally stream reasoning_content that ends with an
# error event such as "upstream returned reasoning without output text; retry"
# and no content. The relay asks for a retry, so retry here instead of failing
# the whole native run; the last attempt disables thinking to force text.
MODEL_ATTEMPTS = 3
MODEL_RETRY_DELAYS = (2.0, 4.0)
_FATAL_MARKERS = (
    "invalid_api_key", "insufficient_balance", "insufficient quota",
    "insufficient", "unauthorized", "余额不足", "欠费", "authentication",
)
_REQUEST_MARKERS = (
    "invalid_request_error", "context length", "context_length",
    "maximum context", "bad request", "unsupported parameter",
    "invalid parameter", "tool_choice",
)
_REASONING_ONLY_MARKERS = ("reasoning without output", "upstream_error")


def _error_text(exc):
    text = str(exc).strip()
    return text or exc.__class__.__name__


def _should_retry(exc):
    text = _error_text(exc).lower()
    if any(marker in text for marker in _FATAL_MARKERS):
        return False
    if any(marker in text for marker in _REQUEST_MARKERS):
        return False
    # Everything else is treated as a transient relay/provider gap.
    return True


def _retry_notice(emit, exc, attempt):
    detail = " ".join(_error_text(exc).split())[:160]
    emit("notice", text=f"上游模型第 {attempt} 次调用异常，正在自动重试：{detail}")


def _without_thinking(options):
    relaxed = dict(options)
    relaxed.pop("reasoning_effort", None)
    extra = dict(relaxed.get("extra_body") or {})
    extra["thinking"] = {"type": "disabled"}
    relaxed["extra_body"] = extra
    return relaxed


def chinese_messages(messages):
    result = [dict(message) for message in messages]
    systems = [i for i, message in enumerate(result) if message.get('role') == 'system' and isinstance(message.get('content'), str)]
    if systems:
        index = systems[-1]
        result[index]['content'] += '\n\n' + CHINESE_PROGRESS
    else:
        result.insert(0, {'role': 'system', 'content': CHINESE_PROGRESS})
    return result


class CompletionAccumulator:
    def __init__(self, emit):
        self.emit = emit
        self.message = {"role": "assistant", "content": "", "reasoning_content": ""}
        self.tools = {}
        self.usage = None
        self.model = ""
        self.finish = None
        self.id = "keeygeen-stream"
        self.created = int(time.time())

    def add(self, chunk):
        data = chunk.model_dump() if hasattr(chunk, "model_dump") else chunk
        self.id = data.get("id") or self.id
        self.model = data.get("model") or self.model
        if data.get("usage") is not None:
            self.usage = data["usage"]
        for choice in data.get("choices", []):
            if choice.get("index", 0) != 0:
                continue
            self.finish = choice.get("finish_reason") or self.finish
            delta = choice.get("delta") or {}
            text = delta.get("content")
            if text:
                self.message["content"] += text
            reasoning = delta.get("reasoning_content") or delta.get("reasoning")
            if isinstance(reasoning, str) and reasoning:
                self.message["reasoning_content"] += reasoning
                self.emit("thinking", text=reasoning, delta=True)
            for tc in delta.get("tool_calls") or []:
                tool = self.tools.setdefault(tc.get("index", 0), {"id": "", "type": "function", "function": {"name": "", "arguments": ""}})
                if tc.get("id"):
                    tool["id"] = tc["id"]
                fn = tc.get("function") or {}
                for key in ("name", "arguments"):
                    if fn.get(key):
                        tool["function"][key] += fn[key]

    def result(self):
        if self.tools:
            self.message["tool_calls"] = [self.tools[i] for i in sorted(self.tools)]
        return {"id": self.id, "object": "chat.completion", "created": self.created,
                "model": self.model, "usage": self.usage,
                "choices": [{"index": 0, "message": self.message, "finish_reason": self.finish or "stop"}]}


class RelayEvents:
    """Accept standard SSE and a relay's adjacent, complete JSON data lines.

    Only complete JSON values split early; valid multiline JSON stays buffered.
    This fixes a missing blank line between the relay heartbeat and first chunk.
    """
    def __init__(self):
        self.pending = []
        self.done = False

    def line(self, line):
        if line.startswith('data:'):
            payload = line[5:].lstrip(' ')
            if payload == '[DONE]':
                if self.pending:
                    raise ValueError('模型流在不完整事件中结束')
                self.done = True
                return None
            self.pending.append(payload)
            value = '\n'.join(self.pending)
            if len(value) > 16 * 1024 * 1024:
                raise ValueError('模型流单个事件过大')
            try:
                event = json.loads(value)
            except json.JSONDecodeError:
                return None
            self.pending.clear()
            if not isinstance(event, dict):
                raise ValueError('模型流事件不是对象')
            if event.get('error'):
                raise RuntimeError(str(event['error']))
            return event
        if not line and self.pending:
            raise ValueError('模型流包含不完整 JSON 事件')
        return None

    def finish(self):
        if self.pending:
            raise ValueError('模型流意外结束，事件未收完整')


def _close_quietly(stream):
    try:
        stream.close()
    except Exception:
        pass


def _consume_stream(stream, emit):
    result = CompletionAccumulator(emit)
    try:
        # Consume the HTTP response with a tolerant event framer, leaving SDK
        # request auth, HTTP errors, timeouts and connection pooling intact.
        if hasattr(stream, 'response') and hasattr(stream.response, 'iter_lines'):
            parser = RelayEvents()
            for line in stream.response.iter_lines():
                emit('checkpoint')
                chunk = parser.line(line)
                if chunk is not None:
                    result.add(chunk)
                if parser.done:
                    break
            parser.finish()
        else:
            for chunk in stream:
                emit('checkpoint')
                result.add(chunk)
    finally:
        _close_quietly(stream)
    if not result.finish:
        raise ValueError('模型流未正常结束，本轮结果不完整')
    return result


def sync_completion(create, kwargs, emit):
    from openai.types.chat import ChatCompletion
    options = dict(kwargs, stream=True, stream_options={'include_usage': True})
    incoming = emit('model_input', messages=options.get('messages', []))
    options['messages'] = chinese_messages(incoming if incoming is not None else options.get('messages', []))
    from .native_settings import request_options
    options = request_options(options)
    if os.environ.get('KEEYGEEN_NATIVE_PROTOCOL','openai-chat') != 'openai-chat':
        from .native_protocols import sync_native
        return ChatCompletion.model_validate(sync_native(options, emit))
    attempt_options = options
    for attempt in range(1, MODEL_ATTEMPTS + 1):
        emit('state', state='waiting_model')
        try:
            stream = create(**attempt_options)
            return ChatCompletion.model_validate(_consume_stream(stream, emit).result())
        except Exception as exc:
            if attempt >= MODEL_ATTEMPTS or not _should_retry(exc):
                raise
            _retry_notice(emit, exc, attempt)
            if any(marker in _error_text(exc).lower() for marker in _REASONING_ONLY_MARKERS):
                attempt_options = _without_thinking(attempt_options)
            time.sleep(MODEL_RETRY_DELAYS[min(attempt - 1, len(MODEL_RETRY_DELAYS) - 1)])
    raise RuntimeError('模型调用重试状态异常')


class StreamingLiteLLM:
    """Instance-local streaming transport, preserving native response/tool types."""
    def __init__(self, module, emit):
        self.module, self.emit = module, emit
        self.client = None

    def __getattr__(self, key):
        return getattr(self.module, key)

    async def close(self):
        if self.client:
            await self.client.close()

    async def _consume(self, stream):
        result, parser = CompletionAccumulator(self.emit), RelayEvents()
        try:
            async for line in stream.response.aiter_lines():
                self.emit('checkpoint')
                chunk = parser.line(line)
                if chunk is not None:
                    result.add(chunk)
                if parser.done:
                    break
            parser.finish()
        finally:
            try:
                await stream.close()
            except Exception:
                pass
        if not result.finish:
            raise ValueError('模型流未正常结束，本轮结果不完整')
        return result

    async def acompletion(self, **kwargs):
        if not kwargs.get('model','').startswith('openai/'):
            return await self.module.acompletion(**kwargs)
        from openai import AsyncOpenAI
        options = dict(kwargs, stream=True, stream_options={'include_usage': True})
        options['model'] = options['model'].removeprefix('openai/')
        incoming = self.emit('model_input', messages=options.get('messages', []))
        options['messages'] = chinese_messages(incoming if incoming is not None else options.get('messages', []))
        base = options.pop('api_base', None) or os.environ['OPENAI_BASE_URL']
        key = options.pop('api_key', None) or os.environ['OPENAI_API_KEY']
        if self.client is None:
            self.client = AsyncOpenAI(base_url=base, api_key=key, timeout=90, max_retries=1)
        from .native_settings import request_options
        options = request_options(options)
        if os.environ.get('KEEYGEEN_NATIVE_PROTOCOL','openai-chat') != 'openai-chat':
            from .native_protocols import async_native
            return self.module.ModelResponse(**await async_native(options, self.emit))
        attempt_options = options
        for attempt in range(1, MODEL_ATTEMPTS + 1):
            self.emit('state', state='waiting_model')
            try:
                stream = await self.client.chat.completions.create(**attempt_options)
                return self.module.ModelResponse(**(await self._consume(stream)).result())
            except Exception as exc:
                if attempt >= MODEL_ATTEMPTS or not _should_retry(exc):
                    raise
                _retry_notice(self.emit, exc, attempt)
                if any(marker in _error_text(exc).lower() for marker in _REASONING_ONLY_MARKERS):
                    attempt_options = _without_thinking(attempt_options)
                await asyncio.sleep(MODEL_RETRY_DELAYS[min(attempt - 1, len(MODEL_RETRY_DELAYS) - 1)])
        raise RuntimeError('模型调用重试状态异常')
