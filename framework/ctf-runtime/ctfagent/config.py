"""配置加载：兼容现有 config.yaml，并吸收 LingXi 风格 .env / provider / fallback 命名。"""
from __future__ import annotations
from pathlib import Path
from dataclasses import dataclass, field
from typing import Any
import os
import yaml

try:
    from dotenv import load_dotenv
except ImportError:  # pragma: no cover
    def load_dotenv(path: str | Path | None = None, override: bool = False, **_kwargs) -> bool:
        """Small fallback loader so a missing optional package cannot disable the LLM."""
        candidate = Path(path) if path else Path(__file__).resolve().parents[1] / '.env'
        if not candidate.is_file():
            return False
        loaded = False
        for raw_line in candidate.read_text(encoding='utf-8-sig', errors='replace').splitlines():
            line = raw_line.strip()
            if not line or line.startswith('#') or '=' not in line:
                continue
            key, value = line.split('=', 1)
            key = key.strip()
            if key.startswith('export '):
                key = key[7:].strip()
            if not key or not (key[0].isalpha() or key[0] == '_'):
                continue
            value = value.strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in ('"', "'"):
                value = value[1:-1]
            if override or key not in os.environ:
                os.environ[key] = value
                loaded = True
        return loaded


load_dotenv(Path(__file__).resolve().parents[1] / '.env', override=False)


def _env_or_default(name: str, default: str) -> str:
    value = os.getenv(name)
    if value is None:
        return default
    stripped = value.strip()
    return stripped if stripped else default


def _env_bool(name: str, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    return raw.strip().lower() == 'true'


@dataclass
class PlatformConfig:
    base_url: str = ''
    api_base_url: str = ''
    server_host: str = ''
    server_host_fallback: str = ''
    api_token: str = ''

    def load_env(self) -> None:
        self.base_url = _env_or_default('COMPETITION_BASE_URL', self.base_url)
        self.api_base_url = _env_or_default('COMPETITION_API_BASE_URL', self.api_base_url or self.base_url)
        self.server_host = _env_or_default('COMPETITION_SERVER_HOST', self.server_host or self.api_base_url or self.base_url)
        self.server_host_fallback = _env_or_default('COMPETITION_SERVER_HOST_FALLBACK', self.server_host_fallback)
        self.api_token = _env_or_default('AGENT_TOKEN', _env_or_default('COMPETITION_API_TOKEN', self.api_token))


@dataclass
class KnowledgeServiceConfig:
    enabled: bool = False
    host: str = '127.0.0.1'
    port: int = 8791

    def load_env(self) -> None:
        self.enabled = _env_bool('KNOWLEDGE_SERVICE_ENABLED', self.enabled)
        self.host = _env_or_default('KNOWLEDGE_SERVICE_HOST', self.host)
        self.port = int(_env_or_default('KNOWLEDGE_SERVICE_PORT', str(self.port)))


@dataclass
class LLMConfig:
    enabled: bool = False
    base_url: str = 'https://api.openai.com/v1'
    api_key: str = ''
    model: str = 'gpt-4o-mini'
    temperature: float = 0.2
    system_prompt_lang: str = 'zh'
    # 双模型交替（ALT_ALTERNATE=1 时开启）：主/备用模型按每次调用轮次交替推理，
    # 借鉴承影 Agent 的 main/alt 交替。仅当主模型和备用(fallback)模型都可用时生效。
    alternate: bool = False
    # 彻底只用主模型（PRIMARY_ONLY=1 时开启）：永不构建/使用备用模型。
    # 主模型瞬时超时不切备用，而是"保持等待 + 定期重试"，累计超 wait_threshold_seconds
    # 后经 web 层询问用户"继续等待/停止"。这是针对"使用模型超时报错"的解决方案。
    primary_only: bool = False
    # 主模型超时等待阈值（秒），默认 30 分钟
    wait_threshold_seconds: int = 1800

    main_provider: str = 'openai'
    advisor_provider: str = 'anthropic'
    forum_llm_provider: str = 'openai'

    deepseek_base_url: str = 'https://api.deepseek.com/v1'
    deepseek_api_key: str = ''
    deepseek_model: str = 'deepseek-chat'

    anthropic_base_url: str = 'https://api.anthropic.com'
    anthropic_api_key: str = ''
    anthropic_model: str = 'claude-3-5-sonnet-latest'

    openai_base_url: str = 'https://api.openai.com/v1'
    openai_api_key: str = ''
    openai_model: str = 'gpt-4o-mini'

    siliconflow_base_url: str = 'https://api.siliconflow.cn/v1'
    siliconflow_api_key: str = ''
    siliconflow_model: str = 'Qwen/Qwen3-32B'

    forum_llm_base_url: str = ''
    forum_llm_api_key: str = ''
    forum_llm_model: str = ''

    openai_fallback_base_url: str = ''
    openai_fallback_api_key: str = ''
    openai_fallback_model: str = ''

    main_fallback_base_url: str = ''
    main_fallback_api_key: str = ''
    main_fallback_model: str = ''
    advisor_fallback_base_url: str = ''
    advisor_fallback_api_key: str = ''
    advisor_fallback_model: str = ''
    forum_fallback_base_url: str = ''
    forum_fallback_api_key: str = ''
    forum_fallback_model: str = ''

    # 本地 GGUF 模型
    local_model_path: str = ''
    local_model_name: str = ''
    local_n_ctx: int = 4096
    local_n_threads: int = 0
    local_n_gpu_layers: int = 0
    local_max_tokens: int = 1024
    local_fallback_provider: str = 'openai'

    # 视觉模型（可选）：未配置时读图走 OCR/文本降级
    vision_provider: str = ''
    vision_base_url: str = ''
    vision_api_key: str = ''
    vision_model: str = 'gpt-4o-mini'
    vision_max_side: int = 4096

    def load_env(self) -> None:
        self.main_provider = _env_or_default('MAIN_LLM_PROVIDER', self.main_provider)
        self.advisor_provider = _env_or_default('ADVISOR_LLM_PROVIDER', self.advisor_provider)
        self.forum_llm_provider = _env_or_default('FORUM_LLM_PROVIDER', self.forum_llm_provider)
        self.deepseek_base_url = _env_or_default('DEEPSEEK_BASE_URL', self.deepseek_base_url)
        self.deepseek_api_key = _env_or_default('DEEPSEEK_API_KEY', self.deepseek_api_key)
        self.deepseek_model = _env_or_default('DEEPSEEK_MODEL', self.deepseek_model)
        self.anthropic_base_url = _env_or_default('ANTHROPIC_BASE_URL', self.anthropic_base_url)
        self.anthropic_api_key = _env_or_default('ANTHROPIC_API_KEY', self.anthropic_api_key)
        self.anthropic_model = _env_or_default('ANTHROPIC_MODEL', self.anthropic_model)
        self.openai_base_url = _env_or_default('OPENAI_BASE_URL', self.openai_base_url)
        self.openai_api_key = _env_or_default('OPENAI_API_KEY', self.openai_api_key)
        self.openai_model = _env_or_default('OPENAI_MODEL', self.openai_model)
        self.siliconflow_base_url = _env_or_default('SILICONFLOW_BASE_URL', self.siliconflow_base_url)
        self.siliconflow_api_key = _env_or_default('SILICONFLOW_API_KEY', self.siliconflow_api_key)
        self.siliconflow_model = _env_or_default('SILICONFLOW_MODEL', self.siliconflow_model)
        self.forum_llm_base_url = _env_or_default('FORUM_LLM_BASE_URL', self.forum_llm_base_url)
        self.forum_llm_api_key = _env_or_default('FORUM_LLM_API_KEY', self.forum_llm_api_key)
        self.forum_llm_model = _env_or_default('FORUM_LLM_MODEL', self.forum_llm_model)
        self.openai_fallback_base_url = _env_or_default('OPENAI_FALLBACK_BASE_URL', self.openai_fallback_base_url)
        self.openai_fallback_api_key = _env_or_default('OPENAI_FALLBACK_API_KEY', self.openai_fallback_api_key)
        self.openai_fallback_model = _env_or_default('OPENAI_FALLBACK_MODEL', self.openai_fallback_model)
        self.main_fallback_base_url = _env_or_default('MAIN_FALLBACK_BASE_URL', self.main_fallback_base_url)
        self.main_fallback_api_key = _env_or_default('MAIN_FALLBACK_API_KEY', self.main_fallback_api_key)
        self.main_fallback_model = _env_or_default('MAIN_FALLBACK_MODEL', self.main_fallback_model)
        self.advisor_fallback_base_url = _env_or_default('ADVISOR_FALLBACK_BASE_URL', self.advisor_fallback_base_url)
        self.advisor_fallback_api_key = _env_or_default('ADVISOR_FALLBACK_API_KEY', self.advisor_fallback_api_key)
        self.advisor_fallback_model = _env_or_default('ADVISOR_FALLBACK_MODEL', self.advisor_fallback_model)
        self.forum_fallback_base_url = _env_or_default('FORUM_FALLBACK_BASE_URL', self.forum_fallback_base_url)
        self.forum_fallback_api_key = _env_or_default('FORUM_FALLBACK_API_KEY', self.forum_fallback_api_key)
        self.forum_fallback_model = _env_or_default('FORUM_FALLBACK_MODEL', self.forum_fallback_model)
        self.local_model_path = _env_or_default('LOCAL_MODEL_PATH', self.local_model_path)
        self.local_model_name = _env_or_default('LOCAL_MODEL_NAME', self.local_model_name)
        self.local_n_ctx = int(_env_or_default('LOCAL_N_CTX', str(self.local_n_ctx)))
        self.local_n_threads = int(_env_or_default('LOCAL_N_THREADS', str(self.local_n_threads)))
        self.local_n_gpu_layers = int(_env_or_default('LOCAL_N_GPU_LAYERS', str(self.local_n_gpu_layers)))
        self.local_max_tokens = int(_env_or_default('LOCAL_MAX_TOKENS', str(self.local_max_tokens)))
        self.local_fallback_provider = _env_or_default('LOCAL_FALLBACK_PROVIDER', self.local_fallback_provider)
        self.vision_provider = _env_or_default('VISION_PROVIDER', self.vision_provider)
        self.vision_base_url = _env_or_default('VISION_BASE_URL', self.vision_base_url)
        self.vision_api_key = _env_or_default('VISION_API_KEY', self.vision_api_key)
        self.vision_model = _env_or_default('VISION_MODEL', self.vision_model)
        self.vision_max_side = int(_env_or_default('VISION_MAX_SIDE', str(self.vision_max_side)))
        if os.getenv('LLM_TEMPERATURE'):
            self.temperature = float(os.getenv('LLM_TEMPERATURE', str(self.temperature)))
        if os.getenv('SYSTEM_PROMPT_LANG'):
            self.system_prompt_lang = os.getenv('SYSTEM_PROMPT_LANG', self.system_prompt_lang)
        if os.getenv('ALT_ALTERNATE') or os.getenv('LLM_ALTERNATE'):
            self.alternate = True
        # 彻底只用主模型：默认开启（用户决策：主模型超时保持等待，不切备用）。
        # 设 LLM_PRIMARY_ONLY=0 可关闭（回到"超时切备用"或"交替"模式）。
        po = (os.getenv('LLM_PRIMARY_ONLY') or '1').strip().lower()
        self.primary_only = po not in ('0', 'false', 'no', 'off')
        wt = os.getenv('LLM_WAIT_THRESHOLD_SECONDS')
        if wt:
            try:
                self.wait_threshold_seconds = max(30, int(wt))
            except ValueError:
                pass
        primary = self.primary_cfg()
        self.base_url = primary.get('base_url', self.base_url)
        self.api_key = primary.get('api_key', self.api_key)
        self.model = primary.get('model', self.model)
        self.enabled = bool(self.api_key) or self.main_provider.lower() == 'local'

    def _provider_triplet(self, provider: str) -> dict[str, str]:
        provider = (provider or 'openai').lower()
        if provider == 'deepseek':
            return {'provider': 'deepseek', 'base_url': self.deepseek_base_url, 'api_key': self.deepseek_api_key, 'model': self.deepseek_model}
        if provider == 'anthropic':
            return {'provider': 'anthropic', 'base_url': self.anthropic_base_url, 'api_key': self.anthropic_api_key, 'model': self.anthropic_model}
        if provider == 'siliconflow':
            return {'provider': 'siliconflow', 'base_url': self.siliconflow_base_url, 'api_key': self.siliconflow_api_key, 'model': self.siliconflow_model}
        if provider == 'forum':
            return {'provider': 'forum', 'base_url': self.forum_llm_base_url, 'api_key': self.forum_llm_api_key, 'model': self.forum_llm_model}
        if provider == 'local':
            return {
                'provider': 'local',
                'base_url': f'local://{self.local_model_path}',
                'api_key': 'local',
                'model': self.local_model_name or self.local_model_path,
                'local_model_path': self.local_model_path,
                'local_model_name': self.local_model_name,
                'local_n_ctx': self.local_n_ctx,
                'local_n_threads': self.local_n_threads,
                'local_n_gpu_layers': self.local_n_gpu_layers,
                'local_max_tokens': self.local_max_tokens,
            }
        return {'provider': 'openai', 'base_url': self.openai_base_url, 'api_key': self.openai_api_key, 'model': self.openai_model}

    def primary_cfg(self, role: str = 'main') -> dict[str, Any]:
        provider = self.main_provider if role == 'main' else self.advisor_provider if role == 'advisor' else self.forum_llm_provider
        triplet = self._provider_triplet(provider)
        return {**triplet, 'temperature': self.temperature, 'system_prompt_lang': self.system_prompt_lang}

    def fallback_cfg(self, role: str = 'main') -> dict[str, Any] | None:
        # 主链路是本地模型时，给一个云端兜底，避免推理失败导致服务不可用
        if role == 'main' and self.main_provider.lower() == 'local':
            triplet = self._provider_triplet(self.local_fallback_provider)
            if triplet.get('api_key'):
                return {**triplet, 'temperature': self.temperature, 'system_prompt_lang': self.system_prompt_lang}
        if role == 'main' and self.main_fallback_api_key:
            return {'provider': 'openai', 'base_url': self.main_fallback_base_url or self.openai_fallback_base_url or self.openai_base_url, 'api_key': self.main_fallback_api_key, 'model': self.main_fallback_model or self.openai_fallback_model or self.openai_model, 'temperature': self.temperature, 'system_prompt_lang': self.system_prompt_lang}
        if role == 'advisor' and self.advisor_fallback_api_key:
            return {'provider': 'openai', 'base_url': self.advisor_fallback_base_url or self.openai_fallback_base_url or self.openai_base_url, 'api_key': self.advisor_fallback_api_key, 'model': self.advisor_fallback_model or self.openai_fallback_model or self.openai_model, 'temperature': self.temperature, 'system_prompt_lang': self.system_prompt_lang}
        if role == 'forum' and self.forum_fallback_api_key:
            return {'provider': 'openai', 'base_url': self.forum_fallback_base_url or self.openai_fallback_base_url or self.openai_base_url, 'api_key': self.forum_fallback_api_key, 'model': self.forum_fallback_model or self.openai_fallback_model or self.openai_model, 'temperature': self.temperature, 'system_prompt_lang': self.system_prompt_lang}
        if self.openai_fallback_api_key:
            return {'provider': 'openai', 'base_url': self.openai_fallback_base_url or self.openai_base_url, 'api_key': self.openai_fallback_api_key, 'model': self.openai_fallback_model or self.openai_model, 'temperature': self.temperature, 'system_prompt_lang': self.system_prompt_lang}
        return None

    def vision_cfg(self) -> dict[str, Any] | None:
        """视觉模型配置；未配置 VISION_API_KEY 时返回 None（上层走 OCR/文本降级）。"""
        if not self.vision_api_key:
            return None
        provider = (self.vision_provider or '').lower()
        if provider not in ('anthropic', 'openai'):
            provider = 'anthropic' if 'anthropic.com' in (self.vision_base_url or '') else 'openai'
        return {
            'provider': provider,
            'base_url': self.vision_base_url or self.base_url,
            'api_key': self.vision_api_key,
            'model': self.vision_model or 'gpt-4o-mini',
            'temperature': 0.1,
            'system_prompt_lang': self.system_prompt_lang,
            'max_side': self.vision_max_side,
        }


@dataclass
class HTTPConfig:
    proxy: str = ''
    timeout: int = 30
    user_agent: str = 'Mozilla/5.0 KeeYGeeNctfAgent/1.0'


@dataclass
class RunConfig:
    max_concurrency: int = 4
    recon_timeout: int = 60
    solve_timeout: int = 600
    max_attempts: int = 70
    initial_attempt_budget: int = 50
    retry_attempt_budget_step: int = 10
    max_retries: int = 4
    retry_backoff_seconds: int = 60
    single_task_timeout: int = 1800
    tool_loop_break_threshold: int = 20
    consecutive_failures_threshold: int = 3

    def load_env(self) -> None:
        self.max_concurrency = int(_env_or_default('MAX_CONCURRENT_TASKS', str(self.max_concurrency)))
        self.recon_timeout = int(_env_or_default('RECON_TIMEOUT', str(self.recon_timeout)))
        self.solve_timeout = int(_env_or_default('SOLVE_TIMEOUT', str(self.solve_timeout)))
        self.max_attempts = int(_env_or_default('MAX_ATTEMPTS', str(self.max_attempts)))
        self.initial_attempt_budget = int(_env_or_default('INITIAL_ATTEMPT_BUDGET', str(self.initial_attempt_budget)))
        self.retry_attempt_budget_step = int(_env_or_default('RETRY_ATTEMPT_BUDGET_STEP', str(self.retry_attempt_budget_step)))
        self.max_retries = int(_env_or_default('MAX_RETRIES', str(self.max_retries)))
        self.retry_backoff_seconds = int(_env_or_default('RETRY_BACKOFF_SECONDS', str(self.retry_backoff_seconds)))
        self.single_task_timeout = int(_env_or_default('SINGLE_TASK_TIMEOUT', str(self.single_task_timeout)))
        self.tool_loop_break_threshold = int(_env_or_default('TOOL_LOOP_BREAK_THRESHOLD', str(self.tool_loop_break_threshold)))
        self.consecutive_failures_threshold = int(_env_or_default('CONSECUTIVE_FAILURES_THRESHOLD', str(self.consecutive_failures_threshold)))


@dataclass
class Config:
    llm: LLMConfig = field(default_factory=LLMConfig)
    http: HTTPConfig = field(default_factory=HTTPConfig)
    tools: dict[str, Any] = field(default_factory=dict)
    run: RunConfig = field(default_factory=RunConfig)
    categories: dict[str, Any] = field(default_factory=lambda: {'aliases': {}})
    platform: PlatformConfig = field(default_factory=PlatformConfig)
    knowledge_service: KnowledgeServiceConfig = field(default_factory=KnowledgeServiceConfig)

    @classmethod
    def load(cls, path: Path | None = None) -> 'Config':
        cfg = cls()
        candidate = path or Path('config.yaml')
        if candidate.exists():
            data = yaml.safe_load(candidate.read_text(encoding='utf-8')) or {}
            cfg.llm = LLMConfig(**(data.get('llm') or {}))
            cfg.http = HTTPConfig(**(data.get('http') or {}))
            cfg.tools = data.get('tools') or {}
            cfg.run = RunConfig(**(data.get('run') or {}))
            cfg.categories = data.get('categories') or {'aliases': {}}
            cfg.platform = PlatformConfig(**(data.get('platform') or {}))
            cfg.knowledge_service = KnowledgeServiceConfig(**(data.get('knowledge_service') or {}))
        cfg.llm.load_env()
        cfg.platform.load_env()
        cfg.knowledge_service.load_env()
        cfg.run.load_env()
        if os.getenv('HTTP_PROXY') or os.getenv('HTTPS_PROXY'):
            cfg.http.proxy = os.getenv('HTTPS_PROXY') or os.getenv('HTTP_PROXY', '')
        cfg.tools.setdefault('python_bin', _env_or_default('PYTHON_BIN', ''))
        cfg.tools.setdefault('shell_timeout', int(_env_or_default('SHELL_TIMEOUT', '30')))
        cfg.tools.setdefault('python_timeout', int(_env_or_default('PYTHON_TIMEOUT', '30')))
        cfg.tools.setdefault('hermes_quiet_seconds', int(_env_or_default('HERMES_QUIET_SECONDS', '120')))
        cfg.tools.setdefault('hermes_hard_seconds', int(_env_or_default('HERMES_HARD_SECONDS', '600')))
        # autonomous ReAct 步数上限：复杂 Pwn 题（解包→读 patch→分析→写 exploit→连远程）12 步不够
        cfg.tools.setdefault('autonomous_max_steps', int(_env_or_default('AUTONOMOUS_MAX_STEPS', '12')))
        cfg.tools.setdefault('ssh_host', _env_or_default('SSH_HOST', ''))
        cfg.tools.setdefault('ssh_port', int(_env_or_default('SSH_PORT', '22')))
        cfg.tools.setdefault('ssh_username', _env_or_default('SSH_USERNAME', ''))
        cfg.tools.setdefault('ssh_password', _env_or_default('SSH_PASSWORD', ''))
        return cfg
