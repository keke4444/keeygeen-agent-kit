import unittest,json,sys,types,tempfile
from pathlib import Path
from types import SimpleNamespace as NS
from keeygeen_workbench.ctf_tool_transport import dispatchable_reply,native_messages
from keeygeen_workbench.drivers.chat import keeygeen_turn,decode_tools
class BatchTests(unittest.TestCase):
 def reply(self,args):
  return NS(choices=[NS(message=NS(tool_calls=[NS(function=NS(name=n,arguments=a)) for n,a in args],content=None))])
 def test_batch_normalization_and_validation(self):
  r=dispatchable_reply(self.reply([('first','{"x":1}'),('second','{"x":2}')]))
  self.assertEqual([c['tool'] for c in decode_tools(r.choices[0].message.content)],['first','second'])
  with self.assertRaises(ValueError):dispatchable_reply(self.reply([('first','{}'),('bad','[]')]))
  with self.assertRaises(ValueError):decode_tools('{"tool_calls":[{"tool":"a","arguments":[]}]}')
 def test_real_dispatch_loop_preserves_each_result(self):
  for name in ['ctfagent','ctfagent.agent','ctfagent.config','ctfagent.llm','ctfagent.llm.client']:
   sys.modules[name]=types.ModuleType(name)
  sys.modules['ctfagent.agent'].Agent=object;sys.modules['ctfagent.config'].Config=object
  sys.modules['ctfagent.llm.client'].set_model_override=lambda model:None
  calls=[];events=[]
  registry=NS(register=lambda *a:None,format_for_prompt=lambda:'fixture',run=lambda n,**a:calls.append((n,a)) or {'result':n})
  replies=iter([NS(text=json.dumps({'tool_calls':[{'tool':'first','arguments':{'x':1}},{'tool':'second','arguments':{'x':2}}]}),fatal=False,raw=None,usage=None),NS(text='done',fatal=False,raw=None,usage=None)])
  agent=NS(llm=NS(available=lambda:True,chat=lambda *a,**kw:next(replies)),pm=NS(tool_registry=registry))
  with tempfile.TemporaryDirectory() as d:
   state={};answer=keeygeen_turn('read',state,'',Path(d)/'state.json',agent=agent,on_event=lambda kind,**data:events.append((kind,data)))
  self.assertEqual(answer,'done');self.assertEqual([x[0] for x in calls],['first','second'])
  history=native_messages([{'role':'user','content':json.dumps(state['messages'])}])
  self.assertEqual([m['role'] for m in history],['user','assistant','tool','assistant','tool','assistant'])
  self.assertEqual(len([e for e in events if e[0]=='tool_result']),2)
if __name__=='__main__':unittest.main()
