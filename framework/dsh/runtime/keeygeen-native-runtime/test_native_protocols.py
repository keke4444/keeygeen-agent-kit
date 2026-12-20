import asyncio, importlib, json, os, tempfile, threading, types, unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
import sys
pkg=types.ModuleType('native_stage');pkg.__path__=[str(Path(__file__).parent/'runtime-patches')];sys.modules['native_stage']=pkg
wire=importlib.import_module('native_stage.native_protocols')

class ProtocolTests(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
  self.env=patch.dict(os.environ,{'KEEYGEEN_PROTOCOL_STATE':self.tmp.name+'/wire.json','OPENAI_API_KEY':'fixture-only'},clear=False);self.env.start();self.addCleanup(self.env.stop)
  self.options={'model':'fixture','messages':[{'role':'system','content':'Rules'},{'role':'user','content':'Check text'}],'max_tokens':128,'tools':[{'type':'function','function':{'name':'read_file','parameters':{'type':'object','properties':{'path':{'type':'string'}}}}}]}
 def fixtures(self, protocol):
  if protocol=='anthropic-messages':
   return [{'type':'message_start','message':{'id':'a1','model':'fixture','usage':{'input_tokens':5}}},{'type':'content_block_start','index':0,'content_block':{'type':'thinking','thinking':'','signature':''}},{'type':'content_block_delta','index':0,'delta':{'type':'thinking_delta','thinking':'summary'}},{'type':'content_block_delta','index':0,'delta':{'type':'signature_delta','signature':'signed'}},{'type':'content_block_start','index':1,'content_block':{'type':'tool_use','id':'tool1','name':'read_file','input':{}}},{'type':'content_block_delta','index':1,'delta':{'type':'input_json_delta','partial_json':'{"path":"fixture.txt"}'}},{'type':'message_delta','delta':{'stop_reason':'tool_use'},'usage':{'output_tokens':6}},{'type':'message_stop'}]
  return [{'type':'response.reasoning_summary_text.delta','delta':'summary'},{'type':'response.completed','response':{'id':'r1','status':'completed','model':'fixture','usage':{'input_tokens':5,'output_tokens':6},'output':[{'id':'rs1','type':'reasoning','summary':[{'type':'summary_text','text':'summary'}],'encrypted_content':'encrypted-fixture'},{'id':'fc1','type':'function_call','call_id':'tool1','name':'read_file','arguments':'{"path":"fixture.txt"}','status':'completed'}]}}]
 def test_mapped_effort_and_off_wire_parameters(self):
  settings=importlib.import_module('native_stage.native_settings')
  env=settings.apply_settings({},'keeygeen',dict(backend='keeygeen',baseUrl='https://fixture.invalid/v1',apiKey='fixture',model='fixture',effort='xhigh',reasoningMap={'xhigh':'high'},contextWindow=32768,maxOutputTokens=512,revision='fixture'))
  with patch.dict(os.environ,env,clear=False):
   opts=settings.request_options(self.options)
   a=wire.request_body(opts,'anthropic-messages',wire.WireLedger());b=wire.request_body(opts,'openai-responses',wire.WireLedger())
   self.assertEqual(a['output_config']['effort'],'high');self.assertEqual(b['reasoning']['effort'],'high')
   os.environ['KEEYGEEN_REASONING_EFFORT']='off';opts=settings.request_options(self.options)
   self.assertEqual(wire.request_body(opts,'anthropic-messages',wire.WireLedger())['thinking'],{'type':'disabled'})
   self.assertEqual(wire.request_body(opts,'openai-responses',wire.WireLedger())['reasoning'],{'effort':'none'})
 def test_protocol_tool_roundtrip_preserves_native_reasoning_state(self):
  for protocol in ['anthropic-messages','openai-responses']:
   events=[];acc=wire.NativeEvents(protocol,lambda *a,**kw:events.append((a,kw)),wire.WireLedger())
   for item in self.fixtures(protocol):acc.add(item)
   result=acc.result();message=result['choices'][0]['message'];self.assertEqual(message['tool_calls'][0]['id'],'tool1');self.assertEqual(result['usage']['total_tokens'],11)
   following={**self.options,'messages':[*self.options['messages'],message,{'role':'tool','tool_call_id':'tool1','content':'file contents'}]}
   body=wire.request_body(following,protocol,wire.WireLedger());raw=json.dumps(body)
   self.assertIn('file contents',raw);self.assertIn('signed' if protocol=='anthropic-messages' else 'encrypted-fixture',raw)
   self.assertIn('tool_result' if protocol=='anthropic-messages' else 'function_call_output',raw)
 def test_missing_completion_and_failed_responses_rejected(self):
  acc=wire.NativeEvents('openai-responses',lambda *a,**k:None,wire.WireLedger())
  with self.assertRaises(ValueError):acc.result()
  with self.assertRaises(RuntimeError):acc.add({'type':'response.incomplete','response':{'status':'incomplete'}})
 def test_unsupported_attachment_is_explicit(self):
  with self.assertRaises(ValueError):wire.plain_text([{'type':'image_url','image_url':{'url':'fixture'}}])
 def test_native_http_sync_and_async_paths(self):
  requests=[];outer=self
  class Handler(BaseHTTPRequestHandler):
   def log_message(self,*a):pass
   def do_POST(self):
    requests.append((self.path,dict(self.headers),json.loads(self.rfile.read(int(self.headers['Content-Length'])))))
    protocol='anthropic-messages' if self.path.endswith('messages') else 'openai-responses'
    content=''.join('data: '+json.dumps(item)+'\n\n' for item in outer.fixtures(protocol)).encode()
    self.send_response(200);self.send_header('Content-Type','text/event-stream');self.send_header('Content-Length',str(len(content)));self.end_headers();self.wfile.write(content)
  server=ThreadingHTTPServer(('127.0.0.1',0),Handler);thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
  try:
   for protocol in ['anthropic-messages','openai-responses']:
    with patch.dict(os.environ,{'KEEYGEEN_NATIVE_PROTOCOL':protocol,'OPENAI_BASE_URL':f'http://127.0.0.1:{server.server_port}/v1'}):
     self.assertEqual(wire.sync_native(self.options,lambda *a,**k:None)['choices'][0]['finish_reason'],'tool_calls')
     self.assertEqual(asyncio.run(wire.async_native(self.options,lambda *a,**k:None))['choices'][0]['finish_reason'],'tool_calls')
   self.assertEqual([r[0] for r in requests],['/v1/messages','/v1/messages','/v1/responses','/v1/responses'])
   self.assertEqual(requests[0][1].get('x-api-key'),'fixture-only');self.assertEqual(requests[2][1].get('Authorization'),'Bearer fixture-only')
  finally:server.shutdown();server.server_close();thread.join()

if __name__=='__main__':unittest.main(verbosity=2)
