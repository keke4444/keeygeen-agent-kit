# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: forensics_SecretBackup
# Source: poc_20260531_095810.py
# Language: python
# Score: 7
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: decode, extract, unpack; 使用常见 CTF 编程/攻击库或接口
# Curated at: 2026-05-31T16:59:52+08:00
# Digest: 727e9d11eafc

from pathlib import Path
import struct,zlib,re,subprocess,math,collections
p=Path('dumps/inner_extracted/202501_secret_recrc.png')
data=p.read_bytes()
pos=8; chunks=[]; idat=b''
while pos+8<=len(data):
    ln=struct.unpack('>I',data[pos:pos+4])[0]; typ=data[pos+4:pos+8]; body=data[pos+8:pos+8+ln]; crc=data[pos+8+ln:pos+12+ln]
    chunks.append((typ.decode('latin1'),pos,ln,crc.hex()))
    if typ==b'IDAT': idat+=body
    pos += 12+ln
print('chunks',chunks,'endpos',pos,'filelen',len(data),'trailing',len(data)-pos)
print('idat len',len(idat), 'head',idat[:16].hex())
d=zlib.decompressobj(); raw=d.decompress(idat); unused=d.unused_data; unconsumed=d.unconsumed_tail
expected=400*(1+800*3)
print('raw len',len(raw),'expected',expected,'extra raw',len(raw)-expected,'unused compressed',len(unused),'unconsumed',len(unconsumed),'eof',d.eof)
print('raw head',raw[:64].hex())
print('raw tail expected +/-', raw[expected-64:expected+256].hex())
extra=raw[expected:]
print('extra ascii', ''.join(chr(b) if 32<=b<127 else '.' for b in extra[:512]))
print('extra file?')
Path('dumps/analysis/idat_raw_extra.bin').write_bytes(extra)
subprocess.run(['file','dumps/analysis/idat_raw_extra.bin'])
# examine filter bytes distribution and first bytes per scanline
filters=[raw[y*(1+2400)] for y in range(400)]
print('filter counts',collections.Counter(filters))
print('first 50 filters',filters[:50])
print('last 20 filters',filters[-20:])
# Search flag in raw, idat, original file
for name,blob in [('file',data),('idat_compressed',idat),('raw_scanlines',raw),('extra_raw',extra)]:
    hits=re.findall(rb'(?i)(?:flag|ctf|aliyunctf|alictf)\{[^}]+\}', blob)
    print(name,'flag hits',hits[:5])
    for pat in [b'flag',b'ctf',b'secret',b'key',b'pass',b'backup',b'2025']:
        i=blob.lower().find(pat)
        if i>=0: print(name, pat, i, blob[max(0,i-50):i+100])