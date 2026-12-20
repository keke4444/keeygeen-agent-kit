"""Native function-call envelope for the existing CTF registry/dispatcher."""
from __future__ import annotations
import inspect
import json

MARKER = '你是 KeeYGeeN CTF Agent，使用你原有的 CTF 引擎'


def tool_schema(registry, name):
    desc = registry.describe(name)
    tool = registry._tools[name]
    cfg = getattr(tool, 'function_config', None)
    if isinstance(cfg, dict):
        cfg = cfg.get('function', cfg)
        parameters = cfg.get('parameters')
    else:
        parameters = None
    if not isinstance(parameters, dict):
        properties, required = {}, []
        try:
            signature = inspect.signature(tool)
        except (ValueError, TypeError):
            signature = None
        for key, spec in desc.get('parameters', {}).items():
            kind = spec.get('type', 'string')
            param = signature.parameters.get(key) if signature else None
            if param is not None:
                # The old prompt descriptor calls all ordinary function params
                # strings; preserve concrete annotations/default types instead.
                annotation = str(param.annotation).replace('typing.', '')
                for text, value in [('bool', 'boolean'), ('int', 'integer'), ('float', 'number'), ('list', 'array'), ('dict', 'object')]:
                    if annotation == text or annotation == "<class '"+text+"'>" or annotation.startswith(text+'['):
                        kind = value;break
                if param.annotation is inspect.Parameter.empty and param.default is not inspect.Parameter.empty:
                    kind = {bool:'boolean', int:'integer', float:'number', list:'array', dict:'object'}.get(type(param.default), kind)
            prop = {'type': kind, 'description': spec.get('description', '')}
            if kind == 'array':prop['items'] = {}
            properties[key] = prop
            if spec.get('required'):required.append(key)
        parameters = {'type':'object','properties':properties,'required':required}
    return {'type':'function','function':{'name':name,'description':desc.get('description') or name,'parameters':parameters}}


def native_messages(messages):
    """Translate the CTF session's retained tool history into provider roles."""
    result=[]
    for message in messages:
        if message.get('role') != 'user':
            result.append(message);continue
        try:history=json.loads(message.get('content',''))
        except (ValueError, TypeError):history=None
        if not isinstance(history,list) or not all(isinstance(h,dict) and 'role' in h and 'text' in h for h in history):
            result.append(message);continue
        pending=None
        for index,item in enumerate(history):
            role,text=item['role'],item['text']
            if role=='assistant':
                try:call=json.loads(text)
                except (ValueError, TypeError):call=None
                if isinstance(call,dict) and isinstance(call.get('tool'),str):
                    pending='ctf_call_'+str(index)
                    result.append({'role':'assistant','content':None,'reasoning_content':item.get('reasoning_content',''),
                        'tool_calls':[{'id':pending,'type':'function','function':{'name':call['tool'],'arguments':json.dumps(call.get('arguments',call.get('args',{})),ensure_ascii=False)}}]})
                else:result.append({'role':'assistant','content':text})
            elif role=='tool' and pending:
                result.append({'role':'tool','tool_call_id':pending,'content':text});pending=None
            else:result.append({'role':'user','content':text})
    return result


def attach_tools(kwargs, registry):
    if not any(m.get('role') == 'system' and MARKER in str(m.get('content', '')) for m in kwargs.get('messages', [])):
        return kwargs, False
    return dict(kwargs, messages=native_messages(kwargs['messages']), tools=[tool_schema(registry,n) for n in registry.names()],
                tool_choice='auto', parallel_tool_calls=False), True


def dispatchable_reply(reply):
    message = reply.choices[0].message
    calls = message.tool_calls or []
    if not calls:
        return reply
    # Validate the entire provider batch before executing any member. Some
    # compatible providers ignore parallel_tool_calls=False; execute serially.
    normalized = []
    for call in calls:
        arguments = json.loads(call.function.arguments)
        if not isinstance(arguments, dict):
            raise ValueError('模型工具参数必须是对象')
        normalized.append({'tool': call.function.name, 'arguments': arguments})
    # Keep the original CTF registry execution, history, cancellation and UI
    # events. Only adapt the provider envelope into its existing dispatcher.
    message.content = json.dumps(normalized[0] if len(normalized) == 1 else {'tool_calls': normalized}, ensure_ascii=False)
    return reply
