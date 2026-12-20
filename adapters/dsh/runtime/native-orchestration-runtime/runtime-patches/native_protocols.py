"""Native text/tool protocol adapters. No model call is used for translation."""
import hashlib
import json
import os
from pathlib import Path
import time


def endpoint(base, protocol):
    base = base.rstrip('/')
    return base + (('/' if base.endswith('/v1') else '/v1/') + 'messages' if protocol == 'anthropic-messages' else '/responses')


def plain_text(content):
    if content is None:
        return ''
    if isinstance(content, str):
        return content
    if isinstance(content, list) and all(x.get('type') == 'text' for x in content):
        return '\n'.join(x.get('text', '') for x in content)
    raise ValueError('当前协议适配仅支持文本与原生工具消息，不能丢弃附件')


def ledger_key(message):
    calls = [{'id': t.get('id'), 'function': t.get('function')} for t in message.get('tool_calls', [])]
    return hashlib.sha256(json.dumps([plain_text(message.get('content')), calls], sort_keys=True, ensure_ascii=False).encode()).hexdigest()


class WireLedger:
    def __init__(self):
        state = os.environ.get('KEEYGEEN_PROTOCOL_STATE')
        self.path = Path(state) if state else None
        self.rows = json.loads(self.path.read_text()) if self.path and self.path.exists() else {}

    def get(self, protocol, message):
        return self.rows.get(protocol + ':' + ledger_key(message))

    def put(self, protocol, message, blocks):
        self.rows[protocol + ':' + ledger_key(message)] = blocks
        if self.path:
            temp = self.path.with_suffix('.tmp')
            temp.write_text(json.dumps(self.rows, ensure_ascii=False), encoding='utf-8')
            temp.chmod(0o600)
            temp.replace(self.path)


def request_body(options, protocol, ledger):
    model = options['model'].removeprefix('openai/')
    body = {'model': model, 'stream': True}
    tools = []
    for tool in options.get('tools', []):
        if tool.get('type') != 'function':
            raise ValueError('当前适配仅支持 function 工具')
        f = tool['function']
        tools.append({'name': f['name'], 'description': f.get('description', ''),
                      ('input_schema' if protocol == 'anthropic-messages' else 'parameters'): f.get('parameters', {'type': 'object', 'properties': {}}),
                      **({} if protocol == 'anthropic-messages' else {'type': 'function', 'strict': False})})
    if tools:
        body['tools'] = tools
    effort = options.get('reasoning_effort')
    if protocol == 'anthropic-messages':
        body['max_tokens'] = options.get('max_tokens', 32768)
        systems, messages = [], []
        for m in options['messages']:
            role, text = m['role'], plain_text(m.get('content'))
            if role in ('system', 'developer'):
                systems.append(text); continue
            if role == 'tool':
                role, blocks = 'user', [{'type': 'tool_result', 'tool_use_id': m['tool_call_id'], 'content': text}]
            elif role == 'assistant':
                blocks = ledger.get(protocol, m)
                if blocks is None:
                    blocks = ([{'type': 'text', 'text': text}] if text else [])
                    for t in m.get('tool_calls', []):
                        blocks.append({'type': 'tool_use', 'id': t['id'], 'name': t['function']['name'], 'input': json.loads(t['function']['arguments'])})
            else:
                blocks = [{'type': 'text', 'text': text}]
            if blocks:
                if messages and messages[-1]['role'] == role:
                    messages[-1]['content'].extend(blocks)
                else:
                    messages.append({'role': role, 'content': blocks})
        body.update(system='\n\n'.join(systems), messages=messages)
        if effort and effort not in ('off', 'none'):
            body.update(thinking={'type': 'adaptive'}, output_config={'effort': effort})
        elif effort in ('off','none'):
            body['thinking'] = {'type':'disabled'}
        elif 'temperature' in options:
            body['temperature'] = options['temperature']
    elif protocol == 'openai-responses':
        items = []
        for m in options['messages']:
            role, text = m['role'], plain_text(m.get('content'))
            if role == 'tool':
                items.append({'type': 'function_call_output', 'call_id': m['tool_call_id'], 'output': text})
            elif role == 'assistant':
                cached = ledger.get(protocol, m)
                if cached:
                    items.extend(cached); continue
                if text:
                    items.append({'role': role, 'content': text})
                for t in m.get('tool_calls', []):
                    items.append({'type': 'function_call', 'call_id': t['id'], 'name': t['function']['name'], 'arguments': t['function']['arguments']})
            else:
                items.append({'role': role, 'content': text})
        body.update(input=items, max_output_tokens=options.get('max_tokens', 32768), store=False, include=['reasoning.encrypted_content'])
        if effort and effort not in ('off', 'none'):
            body['reasoning'] = {'effort': effort, 'summary': 'auto'}
        elif effort in ('off', 'none'):
            body['reasoning'] = {'effort':'none'}
        elif 'temperature' in options:
            body['temperature'] = options['temperature']
    else:
        raise ValueError('未知协议 ' + protocol)
    choice = options.get('tool_choice')
    if choice:
        if protocol == 'anthropic-messages':
            body['tool_choice'] = {'type': 'tool', 'name': choice['function']['name']} if isinstance(choice, dict) else {'type': {'required': 'any'}.get(choice, choice)}
        else:
            body['tool_choice'] = {'type': 'function', 'name': choice['function']['name']} if isinstance(choice, dict) else choice
    return body


class NativeEvents:
    def __init__(self, protocol, emit, ledger):
        self.protocol, self.emit, self.ledger = protocol, emit, ledger
        self.blocks, self.done = {}, False
        self.model, self.identity, self.stop = '', 'native-wire', None
        self.usage, self.output = {}, []

    def add(self, data):
        if data.get('error') or data.get('type') in ('error', 'response.failed', 'response.incomplete'):
            raise RuntimeError('模型协议失败：' + json.dumps(data.get('error') or data.get('response') or data, ensure_ascii=False)[:2000])
        kind = data.get('type')
        if self.protocol == 'anthropic-messages':
            if kind == 'message_start':
                m = data['message']; self.model = m.get('model', ''); self.identity = m.get('id', self.identity); self.usage.update(m.get('usage', {}))
            elif kind == 'content_block_start':
                self.blocks[data['index']] = dict(data['content_block'])
            elif kind == 'content_block_delta':
                block = self.blocks[data['index']]; delta = data['delta']; typ = delta['type']
                key = {'text_delta': 'text', 'thinking_delta': 'thinking', 'signature_delta': 'signature', 'input_json_delta': '_json'}.get(typ)
                if key:
                    block[key] = block.get(key, '') + delta.get({'_json': 'partial_json'}.get(key, key), '')
                if typ == 'thinking_delta':
                    self.emit('thinking', text=delta.get('thinking', ''), delta=True)
            elif kind == 'message_delta':
                self.stop = data.get('delta', {}).get('stop_reason'); self.usage.update(data.get('usage', {}))
            elif kind == 'message_stop':
                self.done = True
        else:
            if kind in ('response.reasoning_summary_text.delta',):
                self.emit('thinking', text=data.get('delta', ''), delta=True)
            if kind == 'response.completed':
                response = data['response']
                if response.get('status') != 'completed':
                    raise ValueError('Responses 未完整结束')
                self.model, self.identity = response.get('model', ''), response.get('id', self.identity)
                self.output, self.usage = response.get('output', []), response.get('usage', {})
                self.done = True

    def result(self):
        if not self.done:
            raise ValueError('模型流未正常结束，本轮结果不完整')
        texts, thinking, calls = [], [], []
        blocks = [self.blocks[k] for k in sorted(self.blocks)] if self.protocol == 'anthropic-messages' else self.output
        for b in blocks:
            typ = b['type']
            if typ == 'text': texts.append(b['text'])
            elif typ == 'thinking': thinking.append(b.get('thinking', ''))
            elif typ == 'tool_use':
                if '_json' in b: b['input'] = json.loads(b.pop('_json'))
                calls.append({'id': b['id'], 'type': 'function', 'function': {'name': b['name'], 'arguments': json.dumps(b['input'], ensure_ascii=False)}})
            elif typ == 'function_call':
                calls.append({'id': b['call_id'], 'type': 'function', 'function': {'name': b['name'], 'arguments': b['arguments']}})
            elif typ == 'message':
                texts.extend(c['text'] for c in b.get('content', []) if c['type'] == 'output_text')
                texts.extend(c['refusal'] for c in b.get('content', []) if c['type'] == 'refusal')
            elif typ == 'reasoning':
                thinking.extend(c['text'] for c in b.get('summary', []) if c['type'] == 'summary_text')
        message = {'role': 'assistant', 'content': ''.join(texts), 'reasoning_content': ''.join(thinking)}
        if calls: message['tool_calls'] = calls
        self.ledger.put(self.protocol, message, blocks)
        usage = {'prompt_tokens': self.usage.get('input_tokens', 0), 'completion_tokens': self.usage.get('output_tokens', 0)}
        usage['total_tokens'] = sum(usage.values())
        return {'id': self.identity, 'object': 'chat.completion', 'created': int(time.time()), 'model': self.model,
                'choices': [{'index': 0, 'message': message, 'finish_reason': 'length' if self.stop == 'max_tokens' else 'tool_calls' if calls else 'stop'}], 'usage': usage}


def connection(options):
    protocol = os.environ.get('KEEYGEEN_NATIVE_PROTOCOL', 'openai-chat')
    base = options.get('api_base') or os.environ['OPENAI_BASE_URL']
    key = options.get('api_key') or os.environ['OPENAI_API_KEY']
    headers = {'x-api-key': key, 'anthropic-version': '2023-06-01'} if protocol == 'anthropic-messages' else {'Authorization': 'Bearer ' + key}
    return protocol, endpoint(base, protocol), headers


def sync_native(options, emit):
    import httpx
    from .stream_visibility import RelayEvents
    protocol, url, headers = connection(options)
    ledger = WireLedger(); events = NativeEvents(protocol, emit, ledger); parser = RelayEvents()
    with httpx.stream('POST', url, headers=headers, json=request_body(options, protocol, ledger), timeout=90, follow_redirects=False) as response:
        response.raise_for_status()
        for line in response.iter_lines():
            emit('checkpoint'); data = parser.line(line)
            if data: events.add(data)
        parser.finish()
    return events.result()


async def async_native(options, emit):
    import httpx
    from .stream_visibility import RelayEvents
    protocol, url, headers = connection(options)
    ledger = WireLedger(); events = NativeEvents(protocol, emit, ledger); parser = RelayEvents()
    async with httpx.AsyncClient(timeout=90, follow_redirects=False) as client:
        async with client.stream('POST', url, headers=headers, json=request_body(options, protocol, ledger)) as response:
            response.raise_for_status()
            async for line in response.aiter_lines():
                emit('checkpoint'); data = parser.line(line)
                if data: events.add(data)
            parser.finish()
    return events.result()
