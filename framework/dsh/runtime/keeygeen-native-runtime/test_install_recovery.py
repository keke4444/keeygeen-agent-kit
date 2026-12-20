import importlib.util,json,hashlib,tempfile,unittest
from pathlib import Path
from types import SimpleNamespace as NS
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('installer',Path(__file__).parent/'install.py')
i=importlib.util.module_from_spec(spec);spec.loader.exec_module(i)
class InstallerTests(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup);self.root=Path(self.tmp.name)
  p=patch.object(i,'ROOT',self.root);p.start();self.addCleanup(p.stop)
 def test_existing_dependencies_are_noop(self):
  with patch.object(i.ctypes.util,'find_library',return_value='libOpenCL.so.1'),patch.object(i.subprocess,'run',return_value=NS(returncode=0)) as run:
   i.restore_opencl();self.assertEqual(run.call_count,0)
   i.restore_tool_packages();self.assertEqual(run.call_count,1)
 def test_corrupt_opencl_package_rejected_before_install(self):
  d=self.root/'system-deps';d.mkdir();(d/'fixture.deb').write_bytes(b'bad')
  (d/'manifest.json').write_text(json.dumps({'file':'fixture.deb','sha256':'wrong','architecture':'amd64'}))
  with patch.object(i.ctypes.util,'find_library',return_value=None),patch.object(i.subprocess,'run') as run:
   with self.assertRaisesRegex(RuntimeError,'hash mismatch'):i.restore_opencl()
   run.assert_not_called()
 def test_opencl_restore_is_verified_and_arch_checked(self):
  d=self.root/'system-deps';d.mkdir();data=b'fixture';(d/'fixture.deb').write_bytes(data)
  (d/'manifest.json').write_text(json.dumps({'file':'fixture.deb','sha256':hashlib.sha256(data).hexdigest(),'architecture':'amd64'}))
  with patch.object(i.ctypes.util,'find_library',side_effect=[None,'libOpenCL.so.1']),patch.object(i.subprocess,'run',return_value=NS(stdout='amd64\n',returncode=0)) as run:
   i.restore_opencl();self.assertEqual(run.call_args_list[1].args[0],['dpkg','-i',str(d/'fixture.deb')])
 def test_python_restore_is_offline_and_verified(self):
  d=self.root/'python-deps';d.mkdir();data=b'wheel fixture';(d/'fixture.whl').write_bytes(data)
  (d/'manifest.json').write_text(json.dumps([{'file':'fixture.whl','sha256':hashlib.sha256(data).hexdigest()}]))
  with patch.object(i.subprocess,'run',side_effect=[NS(returncode=1),NS(returncode=0),NS(returncode=0)]) as run:
   i.restore_tool_packages();args=run.call_args_list[1].args[0]
   self.assertIn('--no-index',args);self.assertIn('--no-deps',args);self.assertIn(str(d/'fixture.whl'),args)
if __name__=='__main__':unittest.main(verbosity=2)
