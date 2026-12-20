import importlib.util,json,os,sys,tempfile,unittest,asyncio
from pathlib import Path
from unittest.mock import patch
ROOT=Path(__file__).parent
def load(name,file):
 spec=importlib.util.spec_from_file_location(name,ROOT/'runtime-patches'/file);m=importlib.util.module_from_spec(spec);sys.modules[name]=m;spec.loader.exec_module(m);return m
inbox=load('keeygeen_workbench.native_inbox','native_inbox.py')
class InboxTests(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup);self.events=[];self.box=inbox.SteeringInbox(Path(self.tmp.name)/'inbox.json',lambda kind,**kw:self.events.append((kind,kw)));self.box.begin('run-a')
 def test_inclusion_repeated_without_duplicate_ack(self):
  ack=self.box.enqueue('run-a','one','fixture evidence');self.assertEqual(ack['delivery'],'delivered');self.assertEqual(self.events,[])
  out=self.box.inject([{'role':'user','content':'original'}]);self.assertIn('fixture evidence',out[-1]['content']);self.assertEqual(self.events[0][0],'message_consumed')
  self.box.inject([]);self.assertEqual(len(self.events),1);self.assertTrue(json.loads(self.box.path.read_text())['entries'][0]['consumed'])
 def test_round_isolation_and_finish(self):
  with self.assertRaises(ValueError):self.box.enqueue('other','x','wrong')
  self.box.enqueue('run-a','a','not consumed');self.assertFalse(self.box.finish()[0]['consumed'])
  with self.assertRaises(ValueError):self.box.enqueue('run-a','x','late')
  self.box.begin('run-b');self.assertEqual(self.box.inject([]),[])
 def test_bounds_and_idempotency(self):
  self.box.enqueue('run-a','a','data');self.box.enqueue('run-a','a','data');self.assertEqual(len(self.box.entries),1)
  with self.assertRaises(ValueError):self.box.enqueue('run-a','b','x'*8001)
 def test_pg_pending_hook_consumes_once(self):
  self.box.enqueue('run-a','a','context');self.assertIn('context',self.box.context(True));self.assertEqual(self.box.context(True),'')
 def test_worker_config_and_state_snapshot(self):
  worker_mod=load('keeygeen_workbench.worker_under_test','workbench_worker.py')
  with patch.dict(os.environ,{'OPENAI_MODEL':'fixture','KEEYGEEN_REASONING_EFFORT':'max'}):
   worker=worker_mod.Worker('keeygeen',Path(self.tmp.name)/'engine.json',Path(self.tmp.name));worker.wire=lambda x:None
   asyncio.run(worker.configure({'model':'fixture','effort':'high'}));self.assertEqual(worker.stats.effort,'high')
   worker.event('state',state='waiting_model');self.assertEqual(worker.stats.state,'waiting_model')
if __name__=='__main__':unittest.main(verbosity=2)
