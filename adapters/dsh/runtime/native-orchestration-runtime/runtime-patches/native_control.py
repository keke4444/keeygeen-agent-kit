"""Run-scoped reverse RPC; Node retains owner identity and dispatch policy."""
import asyncio
import contextlib
import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import tempfile
import threading
import time
import uuid


SOCKET_ENV = 'KEEYGEEN_NATIVE_CONTROL_SOCKET'
TOKEN_ENV = 'KEEYGEEN_NATIVE_CONTROL_TOKEN'
MAX_BRIDGE_BYTES = 8 * 1024 * 1024
CONTROL_TIMEOUT = 135


def tool_specs():
    """Same public native actions for all three engines; no caller-owned scope ids."""
    return {
        'dispatch': ('创建真实子 Agent。assignments 为数组，每项 key/backend/prompt，可选 cwd/attachments/dependsOn。backend: keeygeen/pentestgpt/pentestagent；分工后必须 wait/result 核对，默认独立目录。', {'assignments': {'type': 'array', 'items': {'type': 'object'}}}, ['assignments']),
        'list': ('查看当前任务派生的子 Agent，不能访问其他会话。', {}, []),
        'wait': ('等待子 Agent；timeoutMs 默认25000，最多120000。等待时让出执行槽；未完成可再次等待。', {'runIds': {'type': 'array', 'items': {'type': 'string'}}, 'timeoutMs': {'type': 'integer'}}, ['runIds']),
        'result': ('读取子 Agent 完整结果分页；completed不代表Flag正确，必须核验证据。', {'runId': {'type': 'string'}, 'offset': {'type': 'integer'}, 'limit': {'type': 'integer'}}, ['runId']),
        'events': ('读取子 Agent 的真实工具和状态事件。', {'runId': {'type': 'string'}, 'after': {'type': 'integer'}}, ['runId']),
        'send': ('排队下一轮追问；不会更新正在执行的轮次。运行中纠正用steer。', {'runId': {'type': 'string'}, 'message': {'type': 'string'}}, ['runId', 'message']),
        'steer': ('向正在运行的子Agent发送证据；delivered只是送达，events的message_consumed表示进入模型上下文。', {'runId': {'type': 'string'}, 'message': {'type': 'string'}}, ['runId', 'message']),
        'publish': ('报告本任务阶段事实/阻塞/下一步/产物。公开事实摘要，不要写内部推理；取消后仍保留。', {key: {'type': 'array', 'items': {'type': 'string'}} for key in ('facts', 'blockers', 'nextSteps', 'artifacts')}, []),
        'cancel': ('停止指定子 Agent，或 all=true 停止当前任务全部子 Agent。', {'runId': {'type': 'string'}, 'all': {'type': 'boolean'}}, []),
    }


def _validate_call(name, arguments):
    specs = tool_specs()
    if not isinstance(name, str) or name not in {'native_agents_' + key for key in specs}:
        raise ValueError('未知原生子任务工具')
    if not isinstance(arguments, dict):
        raise ValueError('子任务参数必须是对象')
    _, props, required = specs[name.removeprefix('native_agents_')]
    if set(arguments) - set(props) or any(key not in arguments for key in required):
        raise ValueError('子任务参数不符合工具定义')
    return arguments


class NativeControl:
    def __init__(self, worker):
        self.worker = worker
        self.pending = {}
        self.lock = threading.RLock()
        self.run_id = None
        self.run_token = None
        self.closed = False
        self.bridge = None

    def begin(self, run_id):
        with self.lock:
            if self.closed:
                raise InterruptedError('原生控制通道已关闭')
            self.run_id = str(run_id) if run_id else None
            self.run_token = secrets.token_urlsafe(32) if self.run_id else None
            return self.run_token

    def finish(self):
        with self.lock:
            self.run_id = self.run_token = None
            for item in self.pending.values():
                item['reply'] = {'ok': False, 'error': '父任务本轮已结束'}
                item['ready'].set()

    def _require_alive(self, expected_run=None):
        if self.closed or not self.run_id or self.worker.cancel.is_set():
            raise InterruptedError('父任务已结束或中断')
        if expected_run is not None and expected_run != self.run_id:
            raise InterruptedError('父任务轮次已变更')
        return self.run_id

    def receive(self, message):
        with self.lock:
            item = self.pending.get(message.get('id'))
            if item:
                item['reply'] = message
                item['ready'].set()

    def call(self, name, arguments, *, run_id=None):
        _validate_call(name, arguments)
        ident = uuid.uuid4().hex
        item = {'ready': threading.Event()}
        with self.lock:
            current_run = self._require_alive(run_id)
            self.pending[ident] = item
        try:
            # This reverse frame intentionally carries neither owner nor parent id.
            # The Node WorkerProcess binds it to the actual executing parent run.
            with self.lock:
                self._require_alive(current_run)
                self.worker.wire({'control': name, 'id': ident, 'args': arguments})
            deadline = time.monotonic() + CONTROL_TIMEOUT
            while not item['ready'].wait(.1):
                with self.lock:
                    self._require_alive(current_run)
                if time.monotonic() >= deadline:
                    raise TimeoutError('子任务控制请求超时；请检查实际状态，不要重复派工')
            with self.lock:
                self._require_alive(current_run)
            reply = item['reply']
            if not reply.get('ok'):
                raise RuntimeError(reply.get('error', '子任务控制失败'))
            return reply['result']
        finally:
            with self.lock:
                self.pending.pop(ident, None)

    async def acall(self, name, arguments):
        # The event loop remains available for SDK transport and cancellation.
        with self.lock:
            run_id = self._require_alive()
        return await asyncio.to_thread(self.call, name, arguments, run_id=run_id)

    def start_bridge(self):
        with self.lock:
            if self.closed:
                raise InterruptedError('原生控制通道已关闭')
            if self.bridge is None:
                self.bridge = NativeSocketBridge(self)
            return self.bridge.path

    def bridge_environment(self):
        with self.lock:
            # Configuration/compaction may open an SDK client between runs. Its
            # empty capability stays unusable and is replaced on the next send.
            return {SOCKET_ENV: str(self.start_bridge()), TOKEN_ENV: self.run_token or ''}

    async def close(self):
        with self.lock:
            self.closed = True
            self.finish()
            bridge, self.bridge = self.bridge, None
        if bridge is not None:
            await bridge.close()

    def register(self, registry):
        from ctfagent.tools.base_tool import BaseTool
        from ctfagent.tools.registry import _NON_CACHEABLE
        bridge = self

        class ManagedTool(BaseTool):
            def __init__(self, name, spec):
                self.name, self.spec = name, spec

            @property
            def function_config(self):
                desc, props, required = self.spec
                return {'name': self.name, 'description': desc, 'parameters': {'type': 'object', 'properties': props, 'required': required, 'additionalProperties': False}}

            def execute(self, **kwargs):
                return bridge.call(self.name, kwargs)

        for short, spec in tool_specs().items():
            name = 'native_agents_' + short
            _NON_CACHEABLE.add(name)
            registry.register_tool(ManagedTool(name, spec))

    def register_pa(self, agent):
        """PA public Tool/ToolSchema and BaseAgent.add_tools, instance-local."""
        from pentestagent.tools.registry import Tool, ToolSchema
        registered = {tool.name for tool in agent.tools}
        tools = []
        for short, (description, properties, required) in tool_specs().items():
            name = 'native_agents_' + short
            if name in registered:
                raise ValueError('PentestAgent 已注册原生子任务工具：' + name)

            def handler(tool_name):
                async def execute(arguments, runtime):
                    result = await self.acall(tool_name, arguments)
                    return json.dumps(result, ensure_ascii=False)
                return execute

            tools.append(Tool(name=name, description=description,
                              schema=ToolSchema(type='object', properties=properties, required=required),
                              execute_fn=handler(name), category='native_agents'))
        agent.add_tools(tools)
        return tools


class NativeSocketBridge:
    """Private AF_UNIX endpoint for PG's external MCP tool process only."""
    def __init__(self, control):
        if not hasattr(socket, 'AF_UNIX'):
            raise RuntimeError('原生控制桥需要 Unix socket 支持')
        self.control = control
        self.directory = Path(tempfile.mkdtemp(prefix='kgn-bridge-'))
        self.directory.chmod(0o700)
        self.path = self.directory / 'control.sock'
        self.server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.stopped = threading.Event()
        self.connections = set()
        self.threads = set()
        self.lock = threading.Lock()
        try:
            self.server.bind(str(self.path))
            self.path.chmod(0o600)
            self.server.listen(8)
            self.server.settimeout(.2)
        except BaseException:
            self.server.close()
            shutil.rmtree(self.directory)
            raise
        self.thread = threading.Thread(target=self._serve, daemon=True, name='native-control-unix')
        self.thread.start()

    def _serve(self):
        while not self.stopped.is_set():
            try:
                connection, _ = self.server.accept()
            except socket.timeout:
                continue
            except OSError:
                break
            with self.lock:
                if self.stopped.is_set():
                    connection.close()
                    break
                self.connections.add(connection)
                thread = threading.Thread(target=self._handle, args=(connection,), daemon=True)
                self.threads.add(thread)
                thread.start()

    def _handle(self, connection):
        try:
            connection.settimeout(CONTROL_TIMEOUT + 5)
            with connection.makefile('rb') as stream:
                raw = stream.readline(MAX_BRIDGE_BYTES + 1)
            if len(raw) > MAX_BRIDGE_BYTES or not raw.endswith(b'\n'):
                raise ValueError('原生控制请求不完整或过大')
            request = json.loads(raw)
            if not isinstance(request, dict) or set(request) != {'name', 'arguments', 'token'}:
                raise ValueError('原生控制请求格式错误')
            with self.control.lock:
                run_id = self.control._require_alive()
                token = request.get('token')
                if not isinstance(token, str) or not secrets.compare_digest(token, self.control.run_token):
                    raise PermissionError('原生控制请求不属于当前父任务轮次')
            result = self.control.call(request['name'], request['arguments'], run_id=run_id)
            reply = {'ok': True, 'result': result}
        except Exception as error:
            reply = {'ok': False, 'error': str(error)}
        try:
            raw = json.dumps(reply, ensure_ascii=False).encode('utf-8') + b'\n'
            if len(raw) > MAX_BRIDGE_BYTES:
                raw = b'{"ok":false,"error":"native control response exceeds limit"}\n'
            connection.sendall(raw)
        except OSError:
            pass
        finally:
            connection.close()
            with self.lock:
                self.connections.discard(connection)
                self.threads.discard(threading.current_thread())

    async def close(self):
        self.stopped.set()
        self.server.close()
        with self.lock:
            connections = list(self.connections)
            threads = list(self.threads)
        for connection in connections:
            with contextlib.suppress(OSError):
                connection.shutdown(socket.SHUT_RDWR)
            connection.close()
        await asyncio.to_thread(self.thread.join, 1)
        for thread in threads:
            await asyncio.to_thread(thread.join, 1)
        # Only remove our freshly-created private directory, never a caller path.
        with contextlib.suppress(FileNotFoundError):
            self.path.unlink()
        self.directory.rmdir()


def socket_call(name, arguments, *, path=None, token=None):
    """PG client. No owner/parent identity is accepted from an external process."""
    _validate_call(name, arguments)
    path = path or os.environ.get(SOCKET_ENV)
    token = token or os.environ.get(TOKEN_ENV)
    if not path or not token:
        raise RuntimeError('当前 PentestGPT 会话未启用原生子 Agent 控制桥')
    request = json.dumps({'name': name, 'arguments': arguments, 'token': token}, ensure_ascii=False).encode('utf-8') + b'\n'
    if len(request) > MAX_BRIDGE_BYTES:
        raise ValueError('原生控制请求过大')
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as client:
        client.settimeout(CONTROL_TIMEOUT + 5)
        client.connect(str(path))
        client.sendall(request)
        with client.makefile('rb') as stream:
            raw = stream.readline(MAX_BRIDGE_BYTES + 1)
    if len(raw) > MAX_BRIDGE_BYTES or not raw.endswith(b'\n'):
        raise ValueError('原生控制响应不完整或过大')
    reply = json.loads(raw)
    if not reply.get('ok'):
        raise RuntimeError(reply.get('error', '原生子任务控制失败'))
    return reply['result']
