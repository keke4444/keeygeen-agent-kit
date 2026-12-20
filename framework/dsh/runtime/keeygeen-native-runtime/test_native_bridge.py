"""No-model native bridge fixtures; Unix socket tests run on Linux only.

Run: python -m unittest test_native_bridge.py -v
Only the disposable fixture subprocess implements the worker stdin protocol.
"""
import asyncio
from dataclasses import dataclass
import importlib.util
import inspect
import json
import os
from pathlib import Path
import queue
import socket
import stat
import subprocess
import sys
import tempfile
import threading
import time
import types
import unittest
from unittest.mock import patch

ROOT = Path(__file__).parent
PATCHES = ROOT / 'runtime-patches'
PACKAGE = 'native_bridge_fixture'
pkg = types.ModuleType(PACKAGE)
pkg.__path__ = [str(PATCHES)]
sys.modules[PACKAGE] = pkg


def load(name, filename):
    spec = importlib.util.spec_from_file_location(name, PATCHES / filename)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


native = load(PACKAGE + '.native_control', 'native_control.py')


class FixtureWorker:
    def __init__(self):
        self.cancel = threading.Event()
        self.frames = queue.Queue()

    def wire(self, value):
        self.frames.put(value)


def reply(control, frame, result=None):
    control.receive({'op': 'control_result', 'id': frame['id'], 'ok': True,
                     'result': result if result is not None else {'settled': True}})


def async_run(coro):
    return asyncio.run(asyncio.wait_for(coro, 4))


class CoreTests(unittest.TestCase):
    def setUp(self):
        self.worker = FixtureWorker()
        self.control = native.NativeControl(self.worker)
        self.control.begin('parent-run')
        self.addCleanup(lambda: asyncio.run(self.control.close()))

    def test_idle_cancelled_and_invalid_calls_emit_nothing(self):
        self.control.finish()
        with self.assertRaises(InterruptedError):
            self.control.call('native_agents_list', {})
        self.control.begin('next-run')
        with self.assertRaises(ValueError):
            self.control.call('native_agents_list', {'owner': 'foreign'})
        with self.assertRaises(ValueError):
            self.control.call('native_agents_fake', {})
        self.worker.cancel.set()
        with self.assertRaises(InterruptedError):
            self.control.call('native_agents_dispatch', {'assignments': []})
        self.assertTrue(self.worker.frames.empty())

    def test_async_wait_keeps_event_loop_live_and_correlates_reverse_result(self):
        async def scenario():
            waiting = asyncio.create_task(self.control.acall('native_agents_wait', {'runIds': ['child'], 'timeoutMs': 500}))
            frame = await asyncio.to_thread(self.worker.frames.get, True, 1)
            self.assertEqual(set(frame), {'control', 'id', 'args'})
            self.assertEqual(frame['control'], 'native_agents_wait')
            self.control.receive({'id': 'other-request', 'ok': True, 'result': 'wrong'})
            await asyncio.sleep(.02)
            self.assertFalse(waiting.done())
            reply(self.control, frame, {'settled': True, 'runs': [{'id': 'child'}]})
            self.assertEqual((await waiting)['runs'][0]['id'], 'child')
            self.assertEqual(self.control.pending, {})
        async_run(scenario())

    def test_timeout_is_bounded_and_drops_pending_request(self):
        with patch.object(native, 'CONTROL_TIMEOUT', .01):
            with self.assertRaises(TimeoutError):
                self.control.call('native_agents_wait', {'runIds': ['child']})
        self.assertEqual(self.control.pending, {})

    def test_cancel_during_wait_and_close_wake_pending(self):
        async def scenario():
            waiting = asyncio.create_task(self.control.acall('native_agents_wait', {'runIds': ['child']}))
            await asyncio.to_thread(self.worker.frames.get, True, 1)
            self.worker.cancel.set()
            with self.assertRaises(InterruptedError):
                await waiting
            self.assertEqual(self.control.pending, {})
        async_run(scenario())

    def test_close_wakes_pending_wait_without_waiting_for_node(self):
        async def scenario():
            waiting = asyncio.create_task(self.control.acall('native_agents_wait', {'runIds': ['child']}))
            await asyncio.to_thread(self.worker.frames.get, True, 1)
            await self.control.close()
            with self.assertRaises(InterruptedError):
                await waiting
            self.assertEqual(self.control.pending, {})
        async_run(scenario())

    def test_previous_run_callback_does_not_enter_new_run(self):
        async def scenario():
            waiting = asyncio.create_task(self.control.acall('native_agents_wait', {'runIds': ['old-child']}))
            frame = await asyncio.to_thread(self.worker.frames.get, True, 1)
            self.control.finish()
            self.control.begin('new-run')
            reply(self.control, frame)
            with self.assertRaises(InterruptedError):
                await waiting
        async_run(scenario())

    def test_pa_public_add_tools_keeps_existing_tools_and_does_not_block(self):
        # Mirrors the inspected installed registry.py Tool/ToolSchema API.
        @dataclass
        class ToolSchema:
            type: str = 'object'
            properties: dict = None
            required: list = None

        @dataclass
        class Tool:
            name: str
            description: str
            schema: ToolSchema
            execute_fn: object
            category: str = 'general'
            enabled: bool = True

            async def execute(self, arguments, runtime):
                return await self.execute_fn(arguments, runtime)

        registry = types.ModuleType('pentestagent.tools.registry')
        registry.Tool, registry.ToolSchema = Tool, ToolSchema

        class Agent:
            def __init__(self):
                self.tools = [types.SimpleNamespace(name='terminal')]

            def add_tools(self, tools):
                self.tools.extend(tools)

        agent = Agent()
        with patch.dict(sys.modules, {'pentestagent.tools.registry': registry}):
            tools = self.control.register_pa(agent)
        self.assertEqual(len(tools), 9)
        self.assertEqual(agent.tools[0].name, 'terminal')
        self.assertEqual(tools[0].schema.required, ['assignments'])
        self.assertTrue(all(inspect.iscoroutinefunction(tool.execute_fn) for tool in tools))

        async def scenario():
            tool = next(t for t in tools if t.name == 'native_agents_wait')
            waiting = asyncio.create_task(tool.execute({'runIds': ['child']}, None))
            frame = await asyncio.to_thread(self.worker.frames.get, True, 1)
            await asyncio.sleep(.02)
            self.assertFalse(waiting.done())
            reply(self.control, frame)
            self.assertTrue(json.loads(await waiting)['settled'])
        async_run(scenario())


class PGRegistry:
    def __init__(self, name):
        self.name, self.tools = name, {}

    def tool(self, **options):
        def decorator(fn):
            self.tools[fn.__name__] = fn
            return fn
        return decorator


def load_pg():
    unified = types.ModuleType('unified_agent')
    unified.ToolRegistry = PGRegistry
    display = types.ModuleType('keeygeen_workbench.display')
    display.redact = lambda text: text
    with patch.dict(sys.modules, {'unified_agent': unified,
                                 'keeygeen_workbench.display': display,
                                 'keeygeen_workbench.native_control': native}):
        return load('pg_bridge_tools_fixture', 'pentestgpt_tools.py')


class PGToolTests(unittest.TestCase):
    def test_original_run_pentest_preserved_when_control_disabled(self):
        with patch.dict(os.environ, {'KEEYGEEN_NATIVE_CONTROL': '0'}, clear=False):
            tools = load_pg()
        self.assertEqual(set(tools.REGISTRY.tools), {'run_pentest'})
        self.assertTrue(inspect.iscoroutinefunction(tools.run_pentest))
        self.assertIn('resume_run_id', inspect.signature(tools.run_pentest).parameters)

    def test_pg_nine_async_tools_forward_with_typed_schema_without_model(self):
        with patch.dict(os.environ, {'KEEYGEEN_NATIVE_CONTROL': '1', native.SOCKET_ENV: '/fixture/control.sock'}):
            tools = load_pg()
        expected = {'native_agents_' + short for short in native.tool_specs()}
        self.assertEqual(set(tools.REGISTRY.tools), expected | {'run_pentest'})
        calls = []

        def transport(name, arguments):
            calls.append((name, arguments))
            time.sleep(.03)
            return {'tool': name}

        async def scenario():
            with patch.object(tools, 'socket_call', transport):
                waiting = asyncio.create_task(tools.native_agents_wait(['child'], 500))
                await asyncio.sleep(.005)
                self.assertFalse(waiting.done())
                self.assertEqual((await waiting)['tool'], 'native_agents_wait')
                await tools.native_agents_dispatch([{'key': 'a', 'backend': 'pentestagent', 'prompt': 'fixture'}])
                await tools.native_agents_list()
                await tools.native_agents_result('child', 1, 100)
                await tools.native_agents_events('child', 2)
                await tools.native_agents_send('child', 'continue')
                await tools.native_agents_steer('child', 'evidence')
                await tools.native_agents_publish(facts=['observed'])
                await tools.native_agents_cancel(all=True)
        async_run(scenario())
        self.assertEqual({name for name, args in calls}, expected)
        self.assertEqual(calls[0][1], {'runIds': ['child'], 'timeoutMs': 500})
        self.assertEqual(inspect.get_annotations(tools.native_agents_dispatch)['assignments'], list[dict])
        self.assertTrue(all(inspect.iscoroutinefunction(tools.REGISTRY.tools[name]) for name in expected))


@unittest.skipUnless(hasattr(socket, 'AF_UNIX'), 'Windows Python has no AF_UNIX; run these fixtures on Linux')
class UnixBridgeTests(unittest.TestCase):
    def setUp(self):
        self.worker = FixtureWorker()
        self.control = native.NativeControl(self.worker)
        self.token = self.control.begin('parent-run')
        self.path = self.control.start_bridge()
        self.addCleanup(lambda: asyncio.run(self.control.close()))

    def request(self, name='native_agents_list', arguments=None, token=None):
        return native.socket_call(name, arguments or {}, path=self.path, token=token or self.token)

    def test_private_modes_unix_only_roundtrip_and_cleanup(self):
        self.assertEqual(self.control.bridge.server.family, socket.AF_UNIX)
        self.assertEqual(stat.S_IMODE(self.path.stat().st_mode), 0o600)
        directory = self.path.parent
        self.assertEqual(stat.S_IMODE(directory.stat().st_mode), 0o700)

        async def scenario():
            waiting = asyncio.create_task(asyncio.to_thread(self.request))
            frame = await asyncio.to_thread(self.worker.frames.get, True, 1)
            self.assertNotIn('token', frame)
            self.assertNotIn(self.token, json.dumps(frame))
            reply(self.control, frame, {'runs': []})
            self.assertEqual(await waiting, {'runs': []})
            await self.control.close()
        async_run(scenario())
        self.assertFalse(self.path.exists())
        self.assertFalse(directory.exists())
        self.assertFalse(self.control.bridge)

    def test_reject_wrong_token_idle_cancel_and_stale_run(self):
        with self.assertRaisesRegex(RuntimeError, '当前父任务轮次'):
            self.request(token='wrong-fixture-token')
        self.control.finish()
        with self.assertRaisesRegex(RuntimeError, '父任务已结束'):
            self.request()
        self.control.begin('new-run')
        with self.assertRaisesRegex(RuntimeError, '当前父任务轮次'):
            self.request()
        self.worker.cancel.set()
        with self.assertRaisesRegex(RuntimeError, '父任务已结束'):
            self.request(token=self.control.run_token)
        self.assertTrue(self.worker.frames.empty())

    def test_owner_override_and_unknown_action_rejected_without_rpc(self):
        with self.assertRaises(ValueError):
            self.request(arguments={'owner': 'another-session'})
        with self.assertRaises(ValueError):
            self.request(name='native_agents_unknown')
        self.assertTrue(self.worker.frames.empty())

    def test_async_pg_calls_real_private_socket(self):
        with patch.dict(os.environ, {'KEEYGEEN_NATIVE_CONTROL': '1', native.SOCKET_ENV: str(self.path), native.TOKEN_ENV: self.token}):
            tools = load_pg()

            async def scenario():
                waiting = asyncio.create_task(tools.native_agents_wait(['child'], 500))
                frame = await asyncio.to_thread(self.worker.frames.get, True, 1)
                await asyncio.sleep(.02)
                self.assertFalse(waiting.done())
                reply(self.control, frame)
                self.assertTrue((await waiting)['settled'])
            async_run(scenario())

    def test_parent_cancel_interrupts_socket_wait(self):
        async def scenario():
            waiting = asyncio.create_task(asyncio.to_thread(self.request, 'native_agents_wait', {'runIds': ['child']}))
            await asyncio.to_thread(self.worker.frames.get, True, 1)
            self.worker.cancel.set()
            with self.assertRaisesRegex(RuntimeError, '父任务已结束'):
                await waiting
        async_run(scenario())


def load_worker_unit():
    """Only external SDK/model dependencies are stubbed; use real Worker methods."""
    package = types.ModuleType('bridge_worker_unit')
    package.__path__ = [str(PATCHES)]
    sys.modules[package.__name__] = package

    @dataclass
    class Snapshot:
        state: str = 'idle'
        limit: int = 32768

        @classmethod
        def configured(cls):
            return cls()

    display = types.ModuleType(package.__name__ + '.display')
    display.StatusSnapshot, display.redact = Snapshot, lambda value: value
    chat = types.ModuleType(package.__name__ + '.native_chat')
    chat.CTFSession, chat.clean_error = object, str
    store = types.ModuleType(package.__name__ + '.store')
    store.RunStore = types.SimpleNamespace(_write=lambda path, state: None)
    streaming = types.ModuleType(package.__name__ + '.stream_visibility')
    streaming.CHINESE_PROGRESS = ''
    streaming.sync_completion = None
    streaming.StreamingLiteLLM = lambda module, emit: module
    for module in (display, chat, store, streaming):
        sys.modules[module.__name__] = module
    return load(package.__name__ + '.workbench_worker', 'workbench_worker.py')


class WorkerStartupTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.module = load_worker_unit()
        self.environment = patch.dict(os.environ, {'OPENAI_MODEL': 'fixture', 'KEEYGEEN_NATIVE_CONTROL': '1'})
        self.environment.start()
        self.addCleanup(self.environment.stop)
        self.worker = self.module.Worker('pentestgpt', Path(self.temp.name) / 'engine.json', Path(self.temp.name))
        self.worker.wire = lambda value: None
        self.addCleanup(lambda: asyncio.run(self.worker.control.close()))

    def test_pa_start_calls_public_tool_registration_after_real_initializer_boundary(self):
        history = []
        agent = types.SimpleNamespace(llm=types.SimpleNamespace(_litellm=object(),
                                      config=types.SimpleNamespace(), memory=types.SimpleNamespace()),
                                      conversation_history=[])
        components = {'agent': agent, 'runtime': types.SimpleNamespace(), 'mcp_manager': None}

        async def build_agent_components(**kwargs):
            history.append('initialized')
            return components

        initializer = types.ModuleType('pentestagent.interface.initializer')
        initializer.build_agent_components = build_agent_components
        base = types.ModuleType('pentestagent.agents.base_agent')
        base.AgentMessage = types.SimpleNamespace(from_dict=lambda entry: entry)
        rag = types.ModuleType('bridge_worker_unit.native_rag')
        rag.prepare = lambda *args: None
        self.worker.backend = 'pentestagent'
        with patch.dict(sys.modules, {initializer.__name__: initializer, base.__name__: base, rag.__name__: rag}), \
                patch.object(self.worker.control, 'register_pa', side_effect=lambda value: history.append(('registered', value))):
            asyncio.run(self.worker.start())
        self.assertEqual(history, ['initialized', ('registered', agent)])
        self.assertIs(self.worker.agent, agent)
        self.assertEqual(self.worker.agent.llm.config.max_context_tokens, self.worker.stats.limit)

    def test_pg_start_passes_private_environment_and_keeps_run_pentest_registry(self):
        captured = {}

        class UnifiedAgent:
            def __init__(self, backend, **kwargs):
                captured.update(kwargs)

            def _prepare(self):
                pass

            def _run_options(self, *args):
                return types.SimpleNamespace()

        class SDKClient:
            def __init__(self, options):
                self.options = options
                self.connected = False

            async def connect(self):
                self.connected = True

        unified = types.ModuleType('unified_agent')
        unified.UnifiedAgent = UnifiedAgent
        unified.SandboxPolicy = types.SimpleNamespace(WORKSPACE_WRITE='fixture')
        backend = types.ModuleType('unified_agent.backends.claude_code')
        backend.build_options = lambda options: types.SimpleNamespace(hooks={})
        sdk = types.ModuleType('claude_agent_sdk')
        sdk.ClaudeSDKClient = SDKClient
        sdk.HookMatcher = lambda **kwargs: kwargs
        settings = types.ModuleType('bridge_worker_unit.native_settings')
        settings.api_effort, settings.pg_options = lambda: 'high', lambda options: options
        self.worker.control.begin('pg-run')
        private = {native.SOCKET_ENV: '/fixture/private.sock', native.TOKEN_ENV: 'fixture-token'}
        with patch.dict(sys.modules, {'unified_agent': unified, 'unified_agent.backends.claude_code': backend,
                                     'claude_agent_sdk': sdk, settings.__name__: settings}), \
                patch.object(self.worker.control, 'bridge_environment', return_value=private):
            asyncio.run(self.worker.start_pg())
        self.assertTrue(self.worker.client.connected)
        self.assertEqual(captured['tools'], 'keeygeen_workbench.drivers.pentestgpt_tools:REGISTRY')
        self.assertEqual(captured['extra_env'][native.SOCKET_ENV], private[native.SOCKET_ENV])
        self.assertEqual(captured['extra_env'][native.TOKEN_ENV], private[native.TOKEN_ENV])
        self.assertIn('run_pentest', captured['instructions'])
        self.assertEqual(self.worker.pg_control_token, self.worker.control.run_token)

    def test_pg_followup_rotates_capability_reopens_transport_and_ends_scope(self):
        tokens, disconnected = [], []

        class Client:
            async def disconnect(self):
                disconnected.append(True)

        async def start_pg():
            tokens.append(self.worker.control.run_token)
            self.worker.pg_control_token = self.worker.control.run_token
            self.worker.client = Client()

        async def start():
            await start_pg()

        async def send_pg(message):
            self.assertIsNotNone(self.worker.control.run_id)
            return 'fixture result'

        self.worker.start = start
        self.worker.start_pg = start_pg
        self.worker.send_pg = send_pg

        async def scenario():
            await self.worker.send('first', 'run-one')
            self.assertIsNone(self.worker.control.run_id)
            await self.worker.send('second', 'run-two')
            self.assertIsNone(self.worker.control.run_id)
        async_run(scenario())
        self.assertEqual(len(tokens), 2)
        self.assertEqual(len(disconnected), 1)
        self.assertNotEqual(tokens[0], tokens[1])


class WorkerIntegrationTests(unittest.TestCase):
    def test_pa_send_receives_control_results_while_waiting(self):
        self._exchange('pentestagent')

    @unittest.skipUnless(hasattr(socket, 'AF_UNIX'), 'Unix-only PG external tool bridge')
    def test_pg_external_process_wait_does_not_block_parent_stdin_reader(self):
        self._exchange('pentestgpt')

    def _exchange(self, backend):
        # Run the actual worker main/reader with stub model/runtime modules.
        # Parent exchanges only the real private JSONL protocol over stdio.
        with tempfile.TemporaryDirectory() as temporary:
            harness = Path(temporary) / 'worker_fixture.py'
            harness.write_text(WORKER_HARNESS, encoding='utf-8')
            env = {**os.environ, 'OPENAI_MODEL': 'fixture', 'KEEYGEEN_NATIVE_CONTROL': '1',
                   'FIXTURE_PATCHES': str(PATCHES), 'FIXTURE_STATE': str(Path(temporary) / 'engine.json'),
                   'FIXTURE_WORKSPACE': temporary, 'FIXTURE_BACKEND': backend, 'PYTHONIOENCODING': 'utf-8'}
            proc = subprocess.Popen([sys.executable, str(harness)], stdin=subprocess.PIPE,
                                    stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                                    encoding='utf-8', env=env)
            frames = queue.Queue()

            def read_frames():
                for line in proc.stdout:
                    frames.put(json.loads(line))
            reader = threading.Thread(target=read_frames, daemon=True)
            reader.start()

            def write(message):
                proc.stdin.write(json.dumps(message) + '\n')
                proc.stdin.flush()

            def until(predicate):
                end = time.monotonic() + 4
                while time.monotonic() < end:
                    value = frames.get(timeout=max(.01, end - time.monotonic()))
                    if predicate(value):
                        return value
                raise AssertionError('fixture worker frame timed out')

            try:
                until(lambda frame: frame.get('ready'))
                write({'op': 'send', 'id': 'send-one', 'runId': 'parent-run', 'text': 'fixture'})
                frame = until(lambda frame: frame.get('control') == 'native_agents_wait')
                self.assertNotIn('owner', frame)
                write({'op': 'control_result', 'id': frame['id'], 'ok': True, 'result': {'settled': True}})
                complete = until(lambda frame: frame.get('id') == 'send-one')
                self.assertTrue(complete['ok'], complete)
                self.assertEqual(complete['result']['text'], 'fixture complete')
                write({'op': 'close'})
                proc.wait(timeout=4)
                self.assertEqual(proc.returncode, 0, proc.stderr.read())
            finally:
                if proc.poll() is None:
                    proc.kill()
                    proc.wait()
                for pipe in (proc.stdin, proc.stdout, proc.stderr):
                    pipe.close()
                reader.join(timeout=1)


WORKER_HARNESS = r'''
import asyncio, importlib, json, os, signal, sys, types
from dataclasses import dataclass
from pathlib import Path
pkg=types.ModuleType('worker_fixture');pkg.__path__=[os.environ['FIXTURE_PATCHES']];sys.modules['worker_fixture']=pkg
@dataclass
class StatusSnapshot:
    state:str='idle'
    limit:int=32768
    @classmethod
    def configured(cls):return cls()
m=types.ModuleType('worker_fixture.display');m.StatusSnapshot=StatusSnapshot;m.redact=lambda x:x;sys.modules[m.__name__]=m
m=types.ModuleType('worker_fixture.native_chat');m.CTFSession=object;m.clean_error=str;sys.modules[m.__name__]=m
class RunStore:
    @staticmethod
    def _write(path,state):path.write_text(json.dumps(state),encoding='utf-8')
m=types.ModuleType('worker_fixture.store');m.RunStore=RunStore;sys.modules[m.__name__]=m
m=types.ModuleType('worker_fixture.stream_visibility');m.CHINESE_PROGRESS='';m.sync_completion=None;m.StreamingLiteLLM=object;sys.modules[m.__name__]=m
worker=importlib.import_module('worker_fixture.workbench_worker')
if not hasattr(signal,'SIGUSR1'):signal.SIGUSR1=signal.SIGTERM
class FixtureAgent:
    conversation_history=[]
    llm=object()
class FixtureClient:
    async def disconnect(self):pass
async def start_pg(self):
    self.fixture_env=self.control.bridge_environment()
    self.pg_control_token=self.control.run_token
    self.client=FixtureClient()
async def start(self):
    self.agent=FixtureAgent()
    if self.backend=='pentestgpt':await self.start_pg()
async def send_pa(self,message):
    result=await self.control.acall('native_agents_wait',{'runIds':['child'],'timeoutMs':500})
    assert result['settled']
    return 'fixture complete'
async def send_pg(self,message):
    # Real separate process reads the private socket capability from its env.
    code="import importlib,json,os,sys,types;pkg=types.ModuleType('child');pkg.__path__=[os.environ['FIXTURE_PATCHES']];sys.modules['child']=pkg;control=importlib.import_module('child.native_control');print(json.dumps(control.socket_call('native_agents_wait',{'runIds':['child'],'timeoutMs':500})))"
    process=await asyncio.create_subprocess_exec(sys.executable,'-c',code,
        env={**os.environ,**self.fixture_env},stdout=asyncio.subprocess.PIPE,stderr=asyncio.subprocess.PIPE)
    out,err=await process.communicate()
    assert process.returncode==0,err.decode()
    assert json.loads(out)['settled']
    return 'fixture complete'
worker.Worker.start=start
worker.Worker.start_pg=start_pg
worker.Worker.send_pa=send_pa
worker.Worker.send_pg=send_pg
sys.argv=['fixture',os.environ.get('FIXTURE_BACKEND','pentestagent'),os.environ['FIXTURE_STATE'],os.environ['FIXTURE_WORKSPACE']]
asyncio.run(worker.main())
'''


if __name__ == '__main__':
    unittest.main(verbosity=2)
