"""Instance-local web configuration; never persists credentials in engine history."""
import json
import math
import os
from pathlib import Path


def apply_settings(env, backend, config):
    if config['backend'] != backend:
        raise ValueError('Settings backend mismatch')
    base, key, model = config['baseUrl'].rstrip('/'), config['apiKey'], config['model']
    protocol=config.get('protocol', 'anthropic-messages' if backend=='pentestgpt' else 'openai-chat')
    if protocol not in ('openai-chat','openai-responses','anthropic-messages') or (backend=='pentestgpt' and protocol!='anthropic-messages'):
        raise ValueError('当前后端不支持所选协议')
    env.update(KEEYGEEN_NATIVE_PROTOCOL=protocol, KEEYGEEN_CHAT_ROUTE='OPENAI', OPENAI_MODEL=model, OPENAI_API_KEY=key,
               OPENAI_BASE_URL=base, OPENAI_API_BASE=base, MODEL_BASE_URL=base,
               DEEPSEEK_MODEL=model, DEEPSEEK_API_KEY=key, DEEPSEEK_BASE_URL=base,
               ANTHROPIC_BASE_URL=base.removesuffix('/v1'), ANTHROPIC_API_KEY=key,
               ANTHROPIC_AUTH_TOKEN=key, ANTHROPIC_MODEL=model, PENTESTAGENT_MODEL='openai/'+model,
               KEEYGEEN_REASONING_EFFORT=config['effort'],
               KEEYGEEN_MODEL_CATALOG=json.dumps(config.get('models', [])),
               KEEYGEEN_REASONING_MAP=json.dumps(config.get('reasoningMap', {})),
               KEEYGEEN_REASONING_ENABLED='1' if config.get('reasoningEnabled', True) else '0',
               KEEYGEEN_CONTEXT_WINDOW=str(config['contextWindow']),
               KEEYGEEN_MAX_OUTPUT_TOKENS=str(config['maxOutputTokens']),
               KEEYGEEN_NATIVE_SYSTEM_PROMPT=config.get('systemPrompt',''),
               KEEYGEEN_NATIVE_CONFIG_REVISION=config['revision'],
               CLAUDE_CODE_MAX_OUTPUT_TOKENS=str(config['maxOutputTokens']),
               CLAUDE_CODE_MAX_CONTEXT_TOKENS=str(config['contextWindow']),
               CLAUDE_CODE_AUTO_COMPACT_WINDOW=str(config['contextWindow']))
    return env


def configure_model(env, model, effort):
    profile = next((p for p in json.loads(env.get('KEEYGEEN_MODEL_CATALOG','[]')) if p['id'] == model), None)
    if profile:
        env.update(KEEYGEEN_CONTEXT_WINDOW=str(profile['contextWindow']),
                   KEEYGEEN_MAX_OUTPUT_TOKENS=str(profile['maxOutputTokens']),
                   CLAUDE_CODE_MAX_CONTEXT_TOKENS=str(profile['contextWindow']),
                   CLAUDE_CODE_AUTO_COMPACT_WINDOW=str(profile['contextWindow']),
                   CLAUDE_CODE_MAX_OUTPUT_TOKENS=str(profile['maxOutputTokens']),
                   KEEYGEEN_REASONING_MAP=json.dumps(profile.get('reasoningMap',{})),
                   KEEYGEEN_REASONING_ENABLED='1' if profile.get('reasoningEnabled',True) else '0')
    effort = effort or (profile or {}).get('effort') or env.get('KEEYGEEN_REASONING_EFFORT','max')
    env.update(OPENAI_MODEL=model, ANTHROPIC_MODEL=model, PENTESTAGENT_MODEL='openai/'+model,
               KEEYGEEN_REASONING_EFFORT=effort)
    return effort


def api_effort():
    if os.environ.get('KEEYGEEN_REASONING_ENABLED','1') == '0':
        return None
    level = os.environ.get('KEEYGEEN_REASONING_EFFORT','off')
    if level == 'off':
        return 'none'
    return json.loads(os.environ.get('KEEYGEEN_REASONING_MAP','{}')).get(level, level)


def pg_options(options):
    effort = api_effort()
    options.effort = None if effort in (None, 'none') else effort
    if effort == 'none':
        options.thinking = {'type':'disabled'}
    return options


def request_options(options):
    if not os.environ.get('KEEYGEEN_NATIVE_CONFIG_REVISION'):
        return options
    result=dict(options)
    result['messages']=[dict(m) for m in result.get('messages',[])]
    prompt=os.environ.get('KEEYGEEN_NATIVE_SYSTEM_PROMPT','')
    if prompt:
        system=next((m for m in reversed(result['messages']) if m.get('role')=='system' and isinstance(m.get('content'),str)),None)
        if system is not None:system['content']+='\n\n'+prompt
        else:result['messages'].insert(0,{'role':'system','content':prompt})
    result['max_tokens']=int(os.environ['KEEYGEEN_MAX_OUTPUT_TOKENS'])
    effort=api_effort()
    extra=dict(result.get('extra_body') or {})
    deepseek='deepseek' in str(result.get('model','')).lower()
    if effort is None:
        result.pop('reasoning_effort',None);extra.pop('thinking',None)
    elif effort=='none':
        result['reasoning_effort']='none'
        if deepseek and os.environ.get('KEEYGEEN_NATIVE_PROTOCOL','openai-chat')=='openai-chat':
            result.pop('reasoning_effort',None);extra['thinking']={'type':'disabled'}
    else:
        result['reasoning_effort']=effort
        if deepseek:extra['thinking']={'type':'enabled'}
    if extra:result['extra_body']=extra
    else:result.pop('extra_body',None)
    # Conservative estimate, not a provider token count. Never silently cut tool history.
    serialized=json.dumps({'messages':result['messages'],'tools':result.get('tools',[])},ensure_ascii=False)
    estimate=math.ceil(len(serialized.encode('utf-8'))/2)
    if estimate+result['max_tokens']>int(os.environ['KEEYGEEN_CONTEXT_WINDOW']):
        raise ValueError('输入估算超过控制面板的上下文预算，请压缩会话、减少附件或调整预算；原始历史保留')
    return result
