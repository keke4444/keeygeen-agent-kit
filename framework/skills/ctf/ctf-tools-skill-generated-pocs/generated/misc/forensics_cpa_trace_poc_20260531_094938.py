# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: forensics_cpa_trace
# Source: poc_20260531_094938.py
# Language: python
# Score: 5
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: decrypt; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
# Curated at: 2026-05-31T16:47:31+08:00
# Digest: c299d21f6dab

from pathlib import Path
from Crypto.Cipher import AES
from Crypto.Util.Padding import unpad
from Crypto.Util import Counter
base=Path('<WORK_DIR>')
enc=base.joinpath('flag.enc').read_bytes()
key=bytes.fromhex('422c174a4a89d96af0b7de281dc01324')
def show(name,pt):
    print('\n',name,'len',len(pt),'score',sum(1 for x in pt if x in b'\r\n\t' or 32<=x<127)/len(pt))
    print(pt.hex())
    print(repr(pt))
    try:
        u=unpad(pt,16); print('unpad',repr(u),u.hex())
    except Exception as e: print('unpad_err',str(e))
show('ECB',AES.new(key,AES.MODE_ECB).decrypt(enc))
show('CBC0',AES.new(key,AES.MODE_CBC,iv=b'\0'*16).decrypt(enc))
show('CBC_iv_first',AES.new(key,AES.MODE_CBC,iv=enc[:16]).decrypt(enc[16:]))
show('CBC_iv_last',AES.new(key,AES.MODE_CBC,iv=enc[-16:]).decrypt(enc[:-16]))
show('CFB128',AES.new(key,AES.MODE_CFB,iv=enc[:16],segment_size=128).decrypt(enc[16:]))
show('OFB',AES.new(key,AES.MODE_OFB,iv=enc[:16]).decrypt(enc[16:]))
for nlen in (0,4,8,12,15):
    try: show('CTRnonce'+str(nlen),AES.new(key,AES.MODE_CTR,nonce=enc[:nlen]).decrypt(enc[nlen:]))
    except Exception as e: print('ctr err',nlen,e)
