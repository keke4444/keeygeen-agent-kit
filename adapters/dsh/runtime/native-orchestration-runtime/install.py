"""Idempotent installation; no model secrets are read or changed."""
import argparse,datetime,json,os,pathlib,shutil,ctypes.util,hashlib,subprocess
ROOT=pathlib.Path(__file__).resolve().parent
HOME=pathlib.Path.home()
DSH_HOME=pathlib.Path(os.environ.get('DSH_HOME',str(HOME/'.dsh')))
PROFILE=DSH_HOME/'profiles'/'web'
KEEYGEEN_HOME=pathlib.Path(os.environ.get('KEEYGEEN_HOME',str(HOME/'keeygcn')))
WORKBENCH_ROOT=pathlib.Path(os.environ.get('KEEYGEEN_WORKBENCH_ROOT','/opt/keeygeen-cli/src/keeygeen_workbench'))
STAMP=datetime.datetime.now().strftime('%Y%m%d-%H%M%S')
BACKUP=ROOT/'backups'/STAMP
def runtime_user():
 import pwd
 return os.environ.get('PURGE_RUNTIME_USER') or pwd.getpwuid(os.getuid()).pw_name
def save(path,data):
 if path.exists() and path.read_bytes()==data:return
 if path.exists():
  dest=BACKUP/path.relative_to('/');dest.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(path,dest)
 path.parent.mkdir(parents=True,exist_ok=True)
 mode=path.stat().st_mode&0o777 if path.exists() else 0o644
 temp=path.with_name(path.name+'.native-tmp');temp.write_bytes(data);temp.chmod(mode);os.replace(temp,path)
 print('updated',str(path))
def restore_opencl():
 if ctypes.util.find_library('OpenCL'):return
 manifest=ROOT/'system-deps/manifest.json'
 if not manifest.is_file():raise RuntimeError('OpenCL restore manifest missing')
 spec=json.loads(manifest.read_text());package=ROOT/'system-deps'/spec['file']
 if package.parent.resolve()!=(ROOT/'system-deps').resolve():raise RuntimeError('Invalid dependency path')
 if hashlib.sha256(package.read_bytes()).hexdigest()!=spec['sha256']:raise RuntimeError('OpenCL restore package hash mismatch')
 arch=subprocess.run(['dpkg','--print-architecture'],capture_output=True,text=True,check=True).stdout.strip()
 if arch!=spec['architecture']:raise RuntimeError('OpenCL restore architecture mismatch')
 subprocess.run(['dpkg','-i',str(package)],check=True,timeout=60)
 if not ctypes.util.find_library('OpenCL'):raise RuntimeError('OpenCL loader still unavailable')
def restore_tool_packages():
 python=pathlib.Path(os.environ.get('PURGE_RUNTIME_PYTHON',str(KEEYGEEN_HOME/'.tool-venv/bin/python')))
 probe=[str(python),'-c','import olefile,msoffcrypto']
 if subprocess.run(probe,capture_output=True).returncode==0:return
 wheels=[]
 for row in json.loads((ROOT/'python-deps/manifest.json').read_text()):
  p=ROOT/'python-deps'/row['file']
  if p.parent.resolve()!=(ROOT/'python-deps').resolve() or hashlib.sha256(p.read_bytes()).hexdigest()!=row['sha256']:raise RuntimeError('Tool dependency package hash mismatch')
  wheels.append(str(p))
 owner=python.parent.parent.stat()
 subprocess.run([str(python),'-m','pip','--isolated','install','--no-index','--no-deps','--no-cache-dir','--disable-pip-version-check',*wheels],check=True,timeout=60,user=owner.st_uid,group=owner.st_gid)
 subprocess.run(probe,check=True,timeout=20)
def restore_tool_install_access():
 # Container-only execution identity; no host sudo policy or plaintext password.
 target=pathlib.Path('/etc/sudoers.d/90-keeygeen-tool-install')
 content=(runtime_user()+' ALL=(ALL:ALL) NOPASSWD: ALL\n').encode()
 if target.exists() and target.read_bytes()==content:return
 check=ROOT/'.sudoers-check'
 try:
  check.write_bytes(content);check.chmod(0o440)
  subprocess.run(['/usr/sbin/visudo','-cf',str(check)],check=True,capture_output=True,timeout=10)
  save(target,content);target.chmod(0o440)
 finally:
  check.unlink(missing_ok=True)
def runtime():
 restore_tool_install_access()
 restore_opencl()
 restore_tool_packages()
 mapping={'native_inbox.py':'native_inbox.py','native_protocols.py':'native_protocols.py','native_worker_launcher.py':'native_worker_launcher.py','ctf_tool_transport.py':'ctf_tool_transport.py','chat.py':'drivers/chat.py','native_control.py':'native_control.py','native_ctf.py':'native_ctf.py','native_rag.py':'native_rag.py','pentestgpt_tools.py':'drivers/pentestgpt_tools.py','native_settings.py':'native_settings.py','workbench_worker.py':'workbench_worker.py','stream_visibility.py':'stream_visibility.py'}
 for name,target in mapping.items():save(WORKBENCH_ROOT/target,(ROOT/'runtime-patches'/name).read_bytes())
 for source in (ROOT/'core-patches').glob('tools/*.py'):
  save(KEEYGEEN_HOME/'ctfagent'/source.relative_to(ROOT/'core-patches'),source.read_bytes())

def cleanup_retired_presets(content):
 import re
 start=content.find('- insert:')
 if start>=0:
  end=re.search(r'^- id: ',content[start:],re.M)
  if end:
   stop=start+end.start();block=content[start:stop]
   if 'id: keeygeen-ctf' in block and block.count("name: '@deepseek-ai/dsh-agent-preset'")==1:content=content[:start]+content[stop:]
 return content.replace('selectedDefault: keeygeen-ctf','selectedDefault: keeygeen-pentest')

def main():
 p=argparse.ArgumentParser();p.add_argument('--runtime-only',action='store_true');a=p.parse_args()
 if a.runtime_only:
  if (ROOT/'.enabled').exists():runtime()
  return
 runtime()
 package=PROFILE/'package.json';data=json.loads(package.read_text())
 data.setdefault('dependencies',{})['@keeygeen/dsh-native-runtime']='link:'+str(ROOT)
 bundles=data['dsh']['profile']['bundles']
 if '@keeygeen/dsh-native-runtime' not in bundles:bundles.append('@keeygeen/dsh-native-runtime')
 save(package,(json.dumps(data,ensure_ascii=False,indent=2)+'\n').encode())
 link=PROFILE/'node_modules/@keeygeen/dsh-native-runtime';link.parent.mkdir(parents=True,exist_ok=True)
 if not link.exists():link.symlink_to(ROOT,target_is_directory=True)
 elif link.resolve()!=ROOT:raise RuntimeError('Plugin link points to a different directory')
 patch=PROFILE/'cordis.patch.yml';content=cleanup_retired_presets(patch.read_text())
 marker='# KeeYGeeN native-runtime 0.1.0'
 if marker not in content:
  content+='\n'+marker+'\n'
  for old in ['keeygeen-local-agent-control','keeygeen-local-agent-ui','preset-keeygeen-pentest']:content+='- id: '+old+'\n  disabled: true\n'
  save(patch,content.encode())
 save(patch,content.encode())
 (ROOT/'.enabled').write_text('enabled\n')
 # Profile and plugin belong to the runtime user; only touched paths, no recursive home chown.
 import pwd
 uid=pwd.getpwnam(runtime_user()).pw_uid
 for f in [package,patch,ROOT/'.enabled']:os.chown(f,uid,uid)
 print('backup',str(BACKUP))
if __name__=='__main__':main()
