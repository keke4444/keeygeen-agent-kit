import argparse,pathlib,shutil,datetime,pwd,os
ROOT=pathlib.Path(__file__).resolve().parent
p=argparse.ArgumentParser();p.add_argument('--backup',required=True);a=p.parse_args()
backup=pathlib.Path(a.backup).resolve()
if backup.parent!=ROOT/'backups':raise SystemExit('backup must be an immediate child of this plugin backups directory')
required=['home/kali/.dsh/profiles/web/package.json','home/kali/.dsh/profiles/web/cordis.patch.yml']
if not all((backup/f).is_file() for f in required):raise SystemExit('backup lacks original web profile')
for relative in required+['opt/keeygeen-cli/src/keeygeen_workbench/ctf_tool_transport.py','opt/keeygeen-cli/src/keeygeen_workbench/drivers/chat.py']:
 source=backup/relative
 if source.exists():
  target=pathlib.Path('/')/relative;shutil.copy2(source,target)
  if relative.startswith('home/kali/.dsh/'):
   uid=pwd.getpwnam('kali').pw_uid;os.chown(target,uid,uid)
  print('restored',relative)
enabled=ROOT/'.enabled'
if enabled.exists():enabled.rename(ROOT/('.disabled-'+datetime.datetime.now().strftime('%Y%m%d-%H%M%S')))
print('Restart keeydsh-web. Existing task journals were preserved.')
