# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: misc_Misc_03.Blackbox_Telemetry_黑匣子遥测
# Source: poc_20260523_100514.py
# Language: python
# Score: 7
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: decode, extract, payload, sqli; 使用常见 CTF 编程/攻击库或接口
# Curated at: 2026-05-29T16:50:30+08:00
# Digest: 0ee889507889

import sqlite3, os, binascii, pathlib, re, json, base64
base='work_extract/blackbox_telemetry'
print('files:')
for p in pathlib.Path(base).iterdir():
    print(p.name, p.stat().st_size)
print('\nREADME:')
print(open(os.path.join(base,'README.txt'),encoding='utf-8').read())
print('\nevents.log:')
print(open(os.path.join(base,'events.log'),encoding='utf-8').read())
con=sqlite3.connect(os.path.join(base,'blackbox.db'))
cur=con.cursor()
print('\ntables:')
for r in cur.execute("select name,sql from sqlite_master where type='table'"):
    print(r)
rows=cur.execute('select frame_id,timestamp,payload from telemetry').fetchall()
print('row count',len(rows))
for r in rows:
    fid,ts,pay=r
    b=pay if isinstance(pay, bytes) else str(pay).encode()
    show=pay if isinstance(pay,str) else b[:40]
    print('ROW',fid,ts,type(pay).__name__,len(b),repr(show), 'hex',binascii.hexlify(b[:16]).decode())
frag=open(os.path.join(base,'fragment.bin'),'rb').read()
print('\nfragment len/head/ascii:',len(frag),binascii.hexlify(frag).decode(),repr(frag))