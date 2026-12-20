"""No remote models, target access, or CTF solving: regression fixtures only."""
import importlib
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from types import SimpleNamespace as NS
from keeygeen_workbench.drivers.chat import keeygeen_turn
from keeygeen_workbench.native_ctf import register_solver_tools
from ctfagent.tools.registry import ToolRegistry
from ctfagent.tools.shell_tool import LocalShellTool
from ctfagent.tools.environment import PYTHON_PACKAGES, tool_environment
search = importlib.import_module('ctfagent.tools.web_search')

class FixTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.events = []
        self.registry = ToolRegistry(self.root)
    def event(self, kind, **data):
        self.events.append((kind, data))
    def test_empty_search_has_no_unbound_error(self):
        response = NS(text='<html>no matching results</html>', raise_for_status=lambda: None)
        with patch('requests.get', return_value=response):
            result = search.web_search('fixture')
        self.assertEqual(result['error'], 'no_results')
        self.assertEqual(len(result['attempts']), 2)
    def test_search_http_and_network_errors_are_retained(self):
        with patch('requests.get', side_effect=RuntimeError('fixture network error')):
            result = search.web_search('fixture')
        self.assertEqual(result['error'], 'search_failed')
        self.assertIn('fixture network error', result['attempts'][0]['error'])
        bad = NS(text='ignored', raise_for_status=lambda: (_ for _ in ()).throw(RuntimeError('HTTP 403')))
        with patch('requests.get', return_value=bad):
            self.assertIn('403', search.web_search('fixture')['attempts'][0]['error'])
    def test_search_falls_back_to_success(self):
        response = NS(text='<html></html>', raise_for_status=lambda: None)
        with patch('requests.get', return_value=response), patch.object(search, 'parse_ddg', return_value=[]), patch.object(search, 'parse_bing', return_value=[{'title':'fixture','url':'https://fixture.invalid'}]):
            self.assertEqual(search.web_search('fixture')['engine'], 'bing')
    def test_shell_pipeline_failure_is_not_hidden(self):
        result = LocalShellTool().execute(command='false | cat', cwd=str(self.root))
        self.assertFalse(result['ok'])
        self.assertTrue(result['pipefail'])
        self.assertNotEqual(result['returncode'], 0)
    def test_shell_failure_stops_later_success_masking_it(self):
        result = LocalShellTool().execute(command='false; printf misleading-success', cwd=str(self.root))
        self.assertFalse(result['ok'])
        self.assertNotIn('misleading-success', result['stdout'])
    def test_shell_cwd_and_isolated_python(self):
        result = LocalShellTool().execute(command='pwd; python -c "import sys; print(sys.executable)"', cwd=str(self.root))
        self.assertTrue(result['ok'])
        self.assertIn(str(self.root), result['stdout'])
        self.assertIn('.tool-venv/bin/python', result['stdout'])
        self.assertIn('/usr/sbin', tool_environment()['PATH'].split(':'))
    def test_missing_command_does_not_disable_generic_shell(self):
        self.registry.register('local_shell', LocalShellTool())
        failure = self.registry.run('local_shell', command='fixture_command_that_does_not_exist | cat')
        self.assertFalse(failure['ok'])
        success = self.registry.run('local_shell', command='printf fixture')
        self.assertTrue(success['ok'])
    def test_failed_results_are_not_cached_or_marked_ok(self):
        count = []
        def tool():
            count.append(1)
            return {'ok':False, 'stderr':'fixture failure'}
        self.registry.register('fixture', tool)
        for _ in range(2):
            self.assertFalse(self.registry.run('fixture')['ok'])
        self.assertEqual(len(count), 2)
    def test_document_packages_are_catalogued(self):
        self.assertEqual(PYTHON_PACKAGES['olefile'], 'olefile')
        self.assertEqual(PYTHON_PACKAGES['msoffcrypto-tool'], 'msoffcrypto')
    def fixture_agent(self, replies):
        it = iter(replies)
        def chat(*args, **kwargs):
            return NS(text=next(it), fatal=False, raw=None, usage=None)
        return NS(root=self.root, pm=NS(tool_registry=self.registry), llm=NS(available=lambda:True, chat=chat))
    def test_budget_preserves_stage_and_followup(self):
        calls=[]
        self.registry.register('fixture', lambda: calls.append(1) or {'ok':False,'error':'missing fixture dependency'})
        answer=json.dumps({'tool':'fixture','arguments':{}})
        agent=self.fixture_agent([answer]*32+['Continued with preserved history'])
        state={};path=self.root/'state.json'
        with patch.dict(os.environ, {'KEEYGEEN_NATIVE_CONTROL':'1'}):
            text=keeygeen_turn('work',state,'',path,agent=agent,on_event=self.event)
            self.assertEqual(state['turn_outcome']['status'],'paused')
            self.assertIn('32',text);self.assertIn('missing fixture dependency',text)
            self.assertEqual(len(calls),32)
            self.assertEqual(json.loads(path.read_text())['turn_outcome']['status'],'paused')
            prior=len(state['messages'])
            self.assertEqual(keeygeen_turn('continue',state,'',path,agent=agent,on_event=self.event),'Continued with preserved history')
        self.assertEqual(state['turn_outcome']['status'],'completed')
        self.assertGreater(len(state['messages']),prior)
        self.assertEqual(len(calls),32)
    def test_last_round_summary_is_retained_as_paused(self):
        self.registry.register('fixture',lambda:{'ok':True})
        replies=[json.dumps({'tool':'fixture','arguments':{}})]*31+['Observed facts; still incomplete.']
        agent=self.fixture_agent(replies);state={}
        with patch.dict(os.environ, {'KEEYGEEN_NATIVE_CONTROL':'1'}):
            answer=keeygeen_turn('work',state,'',self.root/'state.json',agent=agent,on_event=self.event)
        self.assertEqual(answer,'Observed facts; still incomplete.')
        self.assertEqual(state['turn_outcome']['status'],'paused')
    def test_attachment_enters_full_engine_and_reuses_workspace(self):
        src=self.root/'input.txt';src.write_text('ordinary fixture, no challenge')
        seen=[]
        agent=NS(root=self.root,pm=NS(tool_registry=self.registry))
        def solve(name,**kwargs):
            seen.append((name,kwargs))
            self.registry.run('fixture')
            return {'fixture':{'ok':False,'solve_status':'no_candidate'}}
        agent.solve=solve
        self.registry.register('fixture',lambda:{'ok':True,'stdout':'observed fixture'})
        state={};path=self.root/'session'/'state.json'
        register_solver_tools(agent,state,path,self.event)
        for _ in range(2):
            result=self.registry.run('solve_attachment',source=str(src),description='fixture description')
            self.assertTrue(result['ok']);self.assertFalse(result['result']['task_verified'])
        self.assertEqual(len(seen),2)
        self.assertEqual(seen[0][0],seen[1][0])
        self.assertEqual(seen[0][1]['slug'],'N001')
        self.assertTrue(any(k=='tool_result' and d['name']=='engine/fixture' for k,d in self.events))
        self.assertTrue((self.root/seen[0][0]/'challenges.json').is_file())
    def test_plain_chat_does_not_start_solver(self):
        agent=self.fixture_agent(['Hello'])
        agent.solve=lambda *a,**kw:self.fail('solver must not run')
        self.assertEqual(keeygeen_turn('hello',{},'',self.root/'state.json',agent=agent),'Hello')
    def test_bad_attachment_returns_error_before_solver(self):
        agent=NS(root=self.root,pm=NS(tool_registry=self.registry),solve=lambda *a,**kw:self.fail('unexpected solve'))
        register_solver_tools(agent,{},self.root/'state.json')
        result=self.registry.run('solve_attachment',source='https://fixture.invalid/file.zip')
        self.assertFalse(result['ok'])

if __name__=='__main__':unittest.main(verbosity=2)
