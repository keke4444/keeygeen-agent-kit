"""解题任务取消治理：DELETE 任务时真正停掉求解线程（修复幽灵任务）。

此前 `DELETE /api/tasks/{id}` 只删除前端任务记录，求解线程继续跑完（实测
flower 被删后 checkpoint 仍在更新）。本模块提供线程局部取消事件 + 全局注册表：

- web/server.py 的 run_solve_job 开头 begin_job(ws_name)，结束 end_job()；
- autonomous_loop / 攻击链循环每步调用 cancelled() 检查；
- DELETE 端点调用 cancel_job(ws_name) 置位事件。

取消是协作式的：循环在步骤边界退出，正在执行的单个工具调用不会被强杀。
"""
from __future__ import annotations

import threading

_active: dict[str, threading.Event] = {}
_lock = threading.Lock()
_local = threading.local()


def begin_job(job_key: str) -> None:
    """注册当前线程为某任务的求解线程，并绑定取消事件。"""
    event = threading.Event()
    with _lock:
        _active[job_key] = event
    _local.cancel_event = event
    _local.job_key = job_key


def end_job() -> None:
    """求解线程结束，注销注册表。"""
    key = getattr(_local, 'job_key', None)
    if key:
        with _lock:
            _active.pop(key, None)
    _local.cancel_event = None
    _local.job_key = None


def cancel_job(job_key: str) -> bool:
    """请求取消某任务；返回是否命中活跃线程。"""
    with _lock:
        event = _active.get(job_key)
    if event is not None:
        event.set()
        return True
    return False


def job_active(job_key: str) -> bool:
    """True only while an execution context exists in this process."""
    with _lock:
        return job_key in _active


def cancellation_requested() -> bool:
    """当前线程的任务是否已被请求取消。"""
    event = getattr(_local, 'cancel_event', None)
    return bool(event is not None and event.is_set())


def set_boundary_hook(hook):
    previous = getattr(_local, 'boundary_hook', None)
    _local.boundary_hook = hook
    return previous


def cancelled() -> bool:
    hook = getattr(_local, 'boundary_hook', None)
    if callable(hook) and not cancellation_requested():
        hook()
    return cancellation_requested()


from contextlib import contextmanager
_bound_users: dict[str, int] = {}
_bound_owned: set[str] = set()


@contextmanager
def bind_job(job_key: str):
    """Bind per-challenge workers to the existing workspace cancellation event."""
    previous_event = getattr(_local, 'cancel_event', None)
    previous_key = getattr(_local, 'job_key', None)
    with _lock:
        event = _active.get(job_key)
        if event is None:
            event = threading.Event()
            _active[job_key] = event
            _bound_owned.add(job_key)
        _bound_users[job_key] = _bound_users.get(job_key, 0) + 1
    _local.cancel_event = event
    _local.job_key = job_key
    try:
        yield
    finally:
        _local.cancel_event = previous_event
        _local.job_key = previous_key
        with _lock:
            remaining = _bound_users.get(job_key, 1) - 1
            if remaining > 0:
                _bound_users[job_key] = remaining
            else:
                _bound_users.pop(job_key, None)
                if job_key in _bound_owned:
                    if _active.get(job_key) is event:
                        _active.pop(job_key, None)
                    _bound_owned.discard(job_key)
