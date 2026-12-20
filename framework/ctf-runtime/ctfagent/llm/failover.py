"""LLM Failover（借鉴 LingXi 思想，适配当前项目）"""
from __future__ import annotations
import threading
import time
from dataclasses import dataclass, field
from typing import Any, Callable


@dataclass
class FailoverConfig:
    primary: Any
    fallback: Any | None = None
    fail_threshold: int = 3
    alternate: bool = False  # True：主/备用模型按调用轮次交替（不受失败触发），缓解单模型思维局限
    # 主模型超时等待模式（针对"使用模型超时报错"）：wait_on_timeout=True 时，
    # 主模型瞬时超时不切备用，而是保持等待 + 定期重试原请求，直到恢复或累计超阈值。
    wait_on_timeout: bool = True
    # 累计等待超过阈值（秒）后，调用 on_wait_decision 询问用户"继续等待/停止"。
    # on_wait_decision 由宿主（web 层）注入：负责挂起当前解题线程 + SSE 通知前端 +
    # 阻塞等待用户选择；返回 True=继续等待（重置计时），False=停止（抛超时异常终止）。
    # 未注入回调（None）时，超过阈值继续等待（不打扰），避免 CLI/测试环境卡死。
    wait_threshold_seconds: int = 1800  # 默认 30 分钟
    wait_ping_interval: float = 30.0    # 探活/重试间隔（秒）
    on_wait_decision: Callable[[int], bool] | None = None
    # 进入等待循环时通知一次（宿主可据此立刻把任务标记为"等待中"并在 UI 显示
    # 等待态+按钮，而不是等 30 分钟阈值才出现）。参数为已等待秒数（首次为 0）。
    on_wait_started: Callable[[int], None] | None = None


class _WaitTimeout(RuntimeError):
    """主模型持续超时且用户选择停止（或达到硬上限）后抛出，终止本轮。"""

    def __init__(self, waited: float):
        super().__init__(f'主模型持续超时 {int(waited / 60)} 分钟，已停止等待（用户选择或达到等待上限）。')
        self.waited = waited
        self.fatal = True  # 标记不可恢复：不是瞬时故障，用户已决定停止


class FailoverLLM:
    """多线程安全：失败计数/是否已切 fallback 按线程隔离。

    背景：web 服务单进程多线程并发解题，所有任务共享同一个 FailoverLLM 实例。
    若失败状态是全实例共享的，一道题的 LLM 连续失败就会把整个系统切到 fallback，
    其他并发题被无端牵连（"打架"）。这里用 threading.local 让每个解题线程独立
    管理自己的失败与切换：一道题 402/超时只影响它自己，其余并发题不受波及。

    alternate=True 时改为"双模型交替"（借鉴承影 Agent 的 main/alt 交替推理）：
    主/备用模型按每次 chat 调用的轮次轮流使用，不是失败才切。由于本项目每一步
    都构造完整 prompt（含全部观察/上下文/黑板），交替不会丢失上下文——比承影在
    同一持久会话内切换模型更简单安全。仅当 alternate=False 时退化为纯容错 failover。

    wait_on_timeout=True（默认）时：主模型瞬时超时不切 fallback，改为"保持等待"——
    定期重试原请求（每步 prompt 完整，恢复后直接返回结果，之前执行不丢弃），
    累计等待超阈值后经 on_wait_decision 询问用户"继续等待/停止"。这针对
    "使用模型超时报错"的解决方案：主模型是唯一模型，不自动切备用。
    """

    def __init__(self, cfg: FailoverConfig):
        self.primary = cfg.primary
        self.fallback = cfg.fallback
        self.fail_threshold = max(1, cfg.fail_threshold)
        _alternate = bool(cfg.alternate)
        self._alternate = _alternate and (self.fallback is not None)
        self.wait_on_timeout = bool(cfg.wait_on_timeout)
        self.wait_threshold_seconds = max(30, int(cfg.wait_threshold_seconds))
        self.wait_ping_interval = max(5.0, float(cfg.wait_ping_interval))
        self.on_wait_decision = cfg.on_wait_decision
        self.on_wait_started = cfg.on_wait_started
        self._local = threading.local()

    def _fail_count(self) -> int:
        return getattr(self._local, 'fail_count', 0)

    def _using_fallback(self) -> bool:
        return bool(getattr(self._local, 'using_fallback', False))

    def _pick(self):
        # 交替模式：按线程内的调用轮次取模选择主/备用（第1次主、第2次备、第3次主...）
        if self._alternate:
            n = getattr(self._local, 'call_count', 0)
            if self.fallback is not None and n % 2 == 0:
                return self.fallback
            return self.primary
        if self._using_fallback() and self.fallback is not None:
            return self.fallback
        return self.primary

    def _note_failure(self) -> None:
        self._local.fail_count = self._fail_count() + 1
        if self._fail_count() >= self.fail_threshold:
            self._local.using_fallback = True

    def _accum_usage(self, result: Any) -> None:
        """把一次成功调用的 token 用量累加到线程局部（用于任务卡展示）。

        并发解题线程各自独立累加（threading.local），完成时经 snapshot 取出。
        """
        usage = getattr(result, 'usage', None)
        if not usage:
            return
        acc = getattr(self._local, 'usage_acc', None)
        if acc is None:
            acc = {'prompt_tokens': 0, 'completion_tokens': 0, 'total_tokens': 0}
            self._local.usage_acc = acc
        for key in acc:
            val = usage.get(key)
            if isinstance(val, int) and val > 0:
                acc[key] += val

    def snapshot_usage(self) -> dict[str, int]:
        """当前线程累计的 token 用量（解完一轮后由上层写入任务记录）。"""
        return dict(getattr(self._local, 'usage_acc', {}) or {})

    def chat(self, *args, **kwargs):
        context_hook = getattr(self._local, 'collaboration_hook', None)
        if callable(context_hook):
            args, kwargs = context_hook(args, kwargs)
        if self._alternate:
            # 交替模式：本线程调用计数 +1，用于 _pick 取模选择主/备用
            self._local.call_count = getattr(self._local, 'call_count', 0) + 1
        client = self._pick()
        try:
            result = client.chat(*args, **kwargs)
        except Exception:
            # 主客户端抛出异常：无退路时上抛，否则切 fallback 重试本次调用
            self._note_failure()
            if self.fallback is None or self._using_fallback():
                raise
            self._local.using_fallback = True
            self._local.fail_count = 0
            return self.fallback.chat(*args, **kwargs)
        # 不可恢复硬错误（余额耗尽/鉴权失败）：上抛 RuntimeError，上层据此
        # 立即终止，避免 fallback 同账号白切、也避免继续烧剩余步数。
        if getattr(result, 'fatal', False):
            error = RuntimeError(result.text)
            error.fatal = True  # type: ignore[attr-defined]
            raise error
        text = str(getattr(result, 'text', '') or '')
        if text.startswith('(LLM ') or text == '(LLM 未配置)':
            # 瞬时故障（超时/断连/5xx）：wait_on_timeout 时保持等待主模型恢复，
            # 不切 fallback；否则（无等待模式）切 fallback 重试。
            if self.wait_on_timeout and self.fallback is None:
                return self._wait_and_retry(client, args, kwargs, result)
            if self.fallback is None or self._using_fallback():
                return result
            self._local.using_fallback = True
            self._local.fail_count = 0
            return self.fallback.chat(*args, **kwargs)
        else:
            self._local.fail_count = 0
        self._accum_usage(result)
        return result

    def _wait_and_retry(self, client, args, kwargs, first_result) -> Any:
        """主模型超时保持等待：定期重试原请求直到成功或累计超阈值。

        - 每次重试用完整原请求（每步 prompt 完整，恢复后直接返回结果，不丢执行）。
        - 累计等待超 wait_threshold_seconds 后，经 on_wait_decision 询问用户；
          用户选"继续等待"→ 重置计时继续；选"停止"→ 抛 _WaitTimeout 终止本轮。
        - 无 on_wait_decision 回调时超阈值继续等待（不打扰 CLI/测试）。
        - 等待期间线程可被取消：通过注入的 cancel_check（任务取消时快速退出）。
        """
        waited = 0.0
        self._local.wait_started = time.monotonic()
        # 进入等待循环立即通知宿主（UI 立刻显示"等待中+按钮"，而非等 30 分钟阈值）
        if self.on_wait_started is not None:
            try:
                self.on_wait_started(0)
            except Exception:
                pass
        while True:
            time.sleep(self.wait_ping_interval)
            waited = time.monotonic() - getattr(self._local, 'wait_started', time.monotonic())
            cancel_check = getattr(self._local, 'cancel_check', None)
            if callable(cancel_check) and cancel_check():
                raise _WaitTimeout(waited)
            # 累计等待达到阈值：先询问用户（无论下次重试结果如何），
            # 避免"重试成功就返回"导致用户永远没有选择机会。
            if waited >= self.wait_threshold_seconds and self.on_wait_decision is not None:
                if not self.on_wait_decision(int(waited)):
                    raise _WaitTimeout(waited)
                # 用户选择继续等待：重置计时
                self._local.wait_started = time.monotonic()
                waited = 0.0
            try:
                result = client.chat(*args, **kwargs)
            except Exception:
                # 重试仍抛异常：继续等待（瞬时故障），不累计为硬失败
                continue
            if getattr(result, 'fatal', False):
                error = RuntimeError(result.text)
                error.fatal = True  # type: ignore[attr-defined]
                raise error
            text = str(getattr(result, 'text', '') or '')
            if not (text.startswith('(LLM ') or text == '(LLM 未配置)'):
                # 恢复成功：返回结果（之前执行不丢弃）
                self._accum_usage(result)
                return result
            # 仍是错误文本：继续等待（下轮开头会再检查阈值）

    def available(self) -> bool:
        if self.primary is not None and self.primary.available():
            return True
        return bool(self.fallback is not None and self.fallback.available())


__all__ = ['FailoverLLM', 'FailoverConfig', '_WaitTimeout']
