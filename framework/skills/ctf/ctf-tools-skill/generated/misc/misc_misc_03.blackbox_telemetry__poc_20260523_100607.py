# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: misc_Misc_03.Blackbox_Telemetry_黑匣子遥测
# Source: poc_20260523_100607.py
# Language: python
# Score: 10
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: decode, extract, parse, payload, unpack; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
# Curated at: 2026-05-29T16:50:30+08:00
# Digest: 6dfd52aea65b

import struct, zlib, binascii, os, pathlib, re, base64, hashlib

def parse_locals(data):
    out=[]; i=0
    while True:
        off=data.find(b'PK\x03\x04', i)
        if off<0: break
        sig,ver,flag,comp,mt,md,crc,cs,us,fnl,exl=struct.unpack_from('<IHHHHHIIIHH',data,off)
        name=data[off+30:off+30+fnl]
        start=off+30+fnl+exl
        cdata=data[start:start+cs]
        out.append((off,flag,comp,crc,cs,us,name,cdata))
        i=start+cs
    return out

for path in ['reconstructed_order_payload.bin','reconstructed_patched.bin']:
    data=open(path,'rb').read()
    print('---',path,len(data))
    outdir=path+'.extract'
    pathlib.Path(outdir).mkdir(exist_ok=True)
    for off,flag,comp,crc,cs,us,name,cdata in parse_locals(data):
        print('entry',off,name,'flag',hex(flag),'comp',comp,'cs/us',cs,us,'crc',hex(crc),'cdata_head',binascii.hexlify(cdata[:16]).decode())
        try:
            if comp==8:
                dec=zlib.decompress(cdata, -15)
            elif comp==0:
                dec=cdata
            else:
                dec=None
            if dec is not None:
                print(' dec len',len(dec),'crc',format(binascii.crc32(dec)&0xffffffff,'08x'),'repr',repr(dec[:200]))
                open(os.path.join(outdir,name.decode()),'wb').write(dec)
        except Exception as e:
            print(' decompress error',type(e).__name__,str(e))

# inspect extracted files
for root,dirs,files in os.walk('.'):
    if root.endswith('.extract'):
        print('DIR',root,files)
        for f in files:
            p=os.path.join(root,f); b=open(p,'rb').read()
            print(p,len(b),binascii.hexlify(b[:64]).decode(),repr(b[:200]))