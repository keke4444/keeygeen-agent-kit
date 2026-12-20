"""简化版 Provider Router：主/备端点选择入口"""
from __future__ import annotations
from .client import LLMClient
from .failover import FailoverLLM, FailoverConfig
from .local_gguf import LocalGGUFClient
from .anthropic import AnthropicClient


def _build_client(cfg: dict | None):
    if not cfg:
        return None
    provider = (cfg.get('provider') or '').lower()
    if provider == 'local':
        path = cfg.get('local_model_path') or cfg.get('model') or ''
        if not path:
            return None
        return LocalGGUFClient(
            model_path=path,
            model_name=cfg.get('local_model_name', '') or cfg.get('model', ''),
            n_ctx=int(cfg.get('local_n_ctx', 4096)),
            n_threads=int(cfg.get('local_n_threads', 0)),
            n_gpu_layers=int(cfg.get('local_n_gpu_layers', 0)),
            temperature=float(cfg.get('temperature', 0.2)),
            lang=cfg.get('system_prompt_lang', 'zh'),
            max_tokens=int(cfg.get('local_max_tokens', 1024)),
        )
    if provider == 'anthropic':
        if not cfg.get('api_key'):
            return None
        return AnthropicClient(
            cfg.get('base_url', 'https://api.anthropic.com'),
            cfg.get('api_key', ''),
            cfg.get('model', 'claude-3-5-sonnet-latest'),
            cfg.get('temperature', 0.2),
            cfg.get('system_prompt_lang', 'zh'),
        )
    if not cfg.get('api_key'):
        return None
    return LLMClient(
        cfg.get('base_url', 'https://api.openai.com/v1'),
        cfg.get('api_key', ''),
        cfg.get('model', 'gpt-4o-mini'),
        cfg.get('temperature', 0.2),
        cfg.get('system_prompt_lang', 'zh'),
    )


def build_vision_client(cfg: dict | None):
    """构建视觉读图客户端（多模态）；cfg 为空或无 API key 时返回 None（优雅降级）。"""
    if not cfg or not cfg.get('api_key'):
        return None
    client = _build_client({k: v for k, v in cfg.items() if k != 'max_side'})
    if client is None:
        return None
    client.max_side = int(cfg.get('max_side', 4096))
    return client


def build_failover(primary_cfg: dict, fallback_cfg: dict | None = None, alternate: bool | None = None,
                   primary_only: bool = False, wait_on_timeout: bool = True,
                   wait_threshold_seconds: int = 1800, on_wait_decision=None,
                   on_wait_started=None):
    """构造 FailoverLLM。

    primary_only=True：彻底只用主模型（用户决策），fallback 不构建、不参与——
    主模型超时进入"保持等待"模式而不是切备用。
    wait_on_timeout：主模型瞬时超时时保持等待（定期重试原请求），直到恢复或累计
    超 wait_threshold_seconds 后经 on_wait_decision 询问用户"继续等待/停止"。
    on_wait_started：进入等待循环时立即通知宿主（UI 立刻显示等待态+按钮）。
    """
    primary = _build_client(primary_cfg)
    if primary is None:
        primary = LLMClient(
            primary_cfg.get('base_url', 'https://api.openai.com/v1'),
            primary_cfg.get('api_key', ''),
            primary_cfg.get('model', 'gpt-4o-mini'),
            primary_cfg.get('temperature', 0.2),
            primary_cfg.get('system_prompt_lang', 'zh'),
        )
    fallback = None
    if not primary_only and fallback_cfg:
        fallback = _build_client(fallback_cfg)
    alternate_mode = bool(alternate) if alternate is not None else bool(primary_cfg.get('alternate'))
    # 彻底只用主模型时：交替与备用都不可用，退化为"等待主模型"模式
    if primary_only:
        alternate_mode = False
    return FailoverLLM(FailoverConfig(
        primary=primary, fallback=fallback, alternate=alternate_mode,
        wait_on_timeout=wait_on_timeout,
        wait_threshold_seconds=wait_threshold_seconds,
        on_wait_decision=on_wait_decision,
        on_wait_started=on_wait_started,
    ))
