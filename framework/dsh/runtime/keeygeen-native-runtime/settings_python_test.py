import importlib.util, os, unittest
from unittest.mock import patch
from pathlib import Path
spec=importlib.util.spec_from_file_location('native_settings',Path(__file__).parent/'runtime-patches/native_settings.py')
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
class SettingsTest(unittest.TestCase):
 def config(self, backend='keeygeen'):
  return dict(backend=backend,baseUrl='https://example.test/v1',apiKey='private-fixture',model='deepseek-fixture',effort='max',contextWindow=100000,maxOutputTokens=256,systemPrompt='VERIFY-MARKER',revision='r1')
 def test_env_maps_all_backends_without_history(self):
  for backend in ('keeygeen','pentestagent','pentestgpt'):
   env=module.apply_settings({},backend,self.config(backend))
   self.assertEqual(env['OPENAI_API_KEY'],'private-fixture');self.assertEqual(env['CLAUDE_CODE_MAX_CONTEXT_TOKENS'],'100000');self.assertEqual(env['CLAUDE_CODE_MAX_OUTPUT_TOKENS'],'256');self.assertEqual(env['ANTHROPIC_BASE_URL'],'https://example.test')
  with self.assertRaises(ValueError):module.apply_settings({},'pentestgpt',self.config())
 def test_options_apply_output_thinking_and_prompt(self):
  env=module.apply_settings({},'keeygeen',self.config())
  with patch.dict(os.environ,env,clear=True):
   o=module.request_options({'model':'deepseek-fixture','messages':[{'role':'system','content':'native'},{'role':'user','content':'hi'}],'max_tokens':32768})
   self.assertEqual(o['max_tokens'],256);self.assertEqual(o['reasoning_effort'],'max');self.assertIn('VERIFY-MARKER',o['messages'][0]['content']);self.assertIn('native',o['messages'][0]['content'])
   os.environ['KEEYGEEN_REASONING_EFFORT']='off';o=module.request_options(o);self.assertNotIn('reasoning_effort',o);self.assertEqual(o['extra_body']['thinking']['type'],'disabled')
 def test_over_budget_is_explicit_and_does_not_cut_input(self):
  env=module.apply_settings({},'keeygeen',self.config());env['KEEYGEEN_CONTEXT_WINDOW']='4096'
  original={'messages':[{'role':'user','content':'中'*10000}]}
  with patch.dict(os.environ,env,clear=True),self.assertRaisesRegex(ValueError,'预算'):module.request_options(original)
  self.assertEqual(original['messages'][0]['content'],'中'*10000)
 def test_legacy_cli_is_unchanged_without_web_config(self):
  with patch.dict(os.environ,{},clear=True):
   original={'max_tokens':10,'messages':[]};self.assertIs(module.request_options(original),original)
 def test_mapping_and_model_switch_reach_request(self):
  cfg=self.config();cfg.update(effort='xhigh',reasoningMap={'xhigh':'high'},models=[dict(id='model-b',effort='low',contextWindow=16384,maxOutputTokens=512,reasoningEnabled=True,reasoningMap={'low':'minimal'})])
  env=module.apply_settings({},'keeygeen',cfg)
  with patch.dict(os.environ,env,clear=True):
   self.assertEqual(module.request_options({'model':'fixture','messages':[]})['reasoning_effort'],'high')
   effort=module.configure_model(os.environ,'model-b',None);self.assertEqual(effort,'low')
   o=module.request_options({'model':'model-b','messages':[]});self.assertEqual(o['max_tokens'],512);self.assertEqual(o['reasoning_effort'],'minimal');self.assertEqual(os.environ['KEEYGEEN_CONTEXT_WINDOW'],'16384')
 def test_disabled_mapping_omits_parameters_and_pg_off_disables_thinking(self):
  from types import SimpleNamespace
  env=module.apply_settings({},'pentestgpt',self.config('pentestgpt'))
  with patch.dict(os.environ,env,clear=True):
   os.environ['KEEYGEEN_REASONING_EFFORT']='off';o=module.pg_options(SimpleNamespace(effort='high'));self.assertIsNone(o.effort);self.assertEqual(o.thinking,{'type':'disabled'})
   os.environ['KEEYGEEN_REASONING_ENABLED']='0';o=module.request_options({'messages':[],'reasoning_effort':'max','extra_body':{'thinking':{'type':'enabled'}}});self.assertNotIn('reasoning_effort',o);self.assertNotIn('extra_body',o)
if __name__=='__main__':unittest.main()
