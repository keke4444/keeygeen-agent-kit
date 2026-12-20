# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: misc_Misc_03.Blackbox_Telemetry_黑匣子遥测
# Source: poc_20260523_100535.py
# Language: python
# Score: 8
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: decode, extract, parse, payload, sqli; 使用常见 CTF 编程/攻击库或接口
# Curated at: 2026-05-29T16:50:30+08:00
# Digest: 8190ebb36b93

import sqlite3, os, base64, zlib, binascii, re, pathlib, struct
base='work_extract/blackbox_telemetry'
con=sqlite3.connect(os.path.join(base,'blackbox.db'))
cur=con.cursor()
print('all rows with metadata:')
for r in cur.execute('select id,frame_id,timestamp,encoding,length(payload),crc32,comment,payload from telemetry order by id'):
    print(r[:-1])

# parse accepted order
elog=open(os.path.join(base,'events.log'),encoding='utf-8').read()
order=[]
for m in re.finditer(r'ACCEPT frame_id=(\S+) status=ok seq=(\d+)', elog):
    order.append((int(m.group(2)), m.group(1)))
order=[fid for _,fid in sorted(order)]
print('accepted order:', order)
rows={fid:(enc,pay,crc,comment) for fid,enc,pay,crc,comment in cur.execute('select frame_id,encoding,payload,crc32,comment from telemetry')}
parts=[]
for fid in order:
    enc,pay,crc,comment=rows[fid]
    raw=pay.encode()
    # decode according to likely enc
    data=base64.b64decode(raw)
    dec=zlib.decompress(data)
    parts.append(dec)
    print('\nFRAME',fid,'enc',enc,'comment',comment,'crc',crc,'b64len',len(raw),'declen',len(dec))
    print(' head',binascii.hexlify(dec[:32]).decode(), repr(dec[:64]))
    print(' crc32(dec)',format(binascii.crc32(dec)&0xffffffff,'08x'))
stream=b''.join(parts)
print('\njoined len',len(stream),'head',binascii.hexlify(stream[:64]).decode(),repr(stream[:64]))
print('contains PK offsets',[m.start() for m in re.finditer(b'PK', stream)])
path='reconstructed_order_payload.bin'
open(path,'wb').write(stream)
print('wrote',path)
# patch if needed
frag=open(os.path.join(base,'fragment.bin'),'rb').read()
patched=stream[:177]+frag+stream[177+len(frag):]
open('reconstructed_patched.bin','wb').write(patched)
print('patched len',len(patched),'PK offsets',[m.start() for m in re.finditer(b'PK', patched)])
# basic zip local header parse
for name,data in [('stream',stream),('patched',patched)]:
    print('\nZIP scan',name)
    i=0
    while True:
        off=data.find(b'PK\x03\x04', i)
        if off<0: break
        if off+30<=len(data):
            sig,ver,flag,comp,mt,md,crc,cs,us,fnl,exl=struct.unpack_from('<IHHHHHIIIHH',data,off)
            fn=data[off+30:off+30+fnl]
            print('local',off,'flag',hex(flag),'comp',comp,'crc',hex(crc),'cs',cs,'us',us,'fn',fn)
            i=off+30+fnl+exl+cs
        else: break
PY