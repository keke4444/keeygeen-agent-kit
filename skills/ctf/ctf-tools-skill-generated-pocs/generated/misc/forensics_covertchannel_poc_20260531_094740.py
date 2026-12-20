# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: forensics_CovertChannel
# Source: poc_20260531_094740.py
# Language: python
# Score: 5
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: decode, decrypt, extract; 使用常见 CTF 编程/攻击库或接口; 包含多个硬编码 URL/IP
# Curated at: 2026-05-31T17:11:19+08:00
# Digest: 3c84e0317490

from scapy.all import rdpcap, IP, ICMP
from pathlib import Path
import base64, re
from Crypto.Cipher import AES
from Crypto.Util.Padding import unpad
pkts=rdpcap('work_extract/tempdir/MISC附件/suspicious_traffic.pcapng')
rows=[]
for p in pkts:
    if IP in p and ICMP in p and p[IP].src=='<TARGET_HOST>' and p[IP].dst=='<TARGET_HOST>' and p[ICMP].type==8:
        rows.append((p[ICMP].seq,p[IP].ttl))
bits=''.join(str(ttl) for seq,ttl in sorted(rows))
data=bytes(int(bits[i:i+8],2) for i in range(0,len(bits)//8*8,8))
print('ttl ascii:', data.decode('latin1'))
hexpart, hint = data.split(b'|',1)
ct=bytes.fromhex(hexpart.decode())
key=b'MoreSecureAes128'
print('ct len',len(ct),'key len',len(key),'hint',hint)
pt=AES.new(key,AES.MODE_ECB).decrypt(ct)
print('pt raw hex',pt.hex())
print('pt raw repr',repr(pt))
for padstyle in ['pkcs7','x923','iso7816']:
    try:
        u=unpad(pt,16,style=padstyle)
        print('unpad',padstyle,repr(u), u.decode(errors='replace'))
    except Exception as e:
        print('unpad',padstyle,'ERR',e)
print('regex', re.findall(rb'(?:flag|FLAG|ctf|CTF|aliyunctf|alictf)\{[^}]+\}', pt, flags=re.I))
Path('dumps/decrypted_aes_ecb.bin').write_bytes(pt)
