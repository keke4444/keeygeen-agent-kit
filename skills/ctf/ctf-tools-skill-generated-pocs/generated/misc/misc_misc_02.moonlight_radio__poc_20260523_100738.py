# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: misc_Misc_02.Moonlight_Radio_月光电台
# Source: poc_20260523_100738.py
# Language: python
# Score: 9
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: decode, decrypt, extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
# Curated at: 2026-05-29T16:53:45+08:00
# Digest: 34fa7b1603fb

from pathlib import Path
import hashlib, re, zlib, gzip, bz2, lzma, base64
from Crypto.Cipher import AES, ChaCha20, ChaCha20_Poly1305

key = hashlib.sha256(b'ZeroG::lunar-1701::www.pwnstars.online').digest()
data = Path('extracted/moonlight_radio/telemetry.dat').read_bytes()
print('len', len(data), 'key', key.hex())
for off in range(0,33):
    print('off', off, 'len', len(data)-off, 'mod16', (len(data)-off)%16, 'first', data[off:off+16].hex(), 'last', data[-16:].hex())
print('header candidates:', data[:8], data[8:16], data[:16])

def show(label, pt):
    print('SUCCESS', label, 'len', len(pt), 'hex', pt[:32].hex())
    print(pt[:500])
    try:
        print(pt.decode())
    except Exception:
        print(pt.decode('utf-8','replace'))

headers = [b'', data[:8], data[:16], data[8:16], b'ZGTELv2', b'ZGTELv2\n', b'ZGRMOON2']
# AEAD exhaustive around plausible starts, nonce prefix/suffix, tag prefix/suffix
for start in range(0,33):
    blob = data[start:]
    for nonce_len in [8,12,16,24]:
        if len(blob) <= nonce_len + 16:
            continue
        layouts = []
        layouts.append(('nonce|ct|tag', blob[:nonce_len], blob[nonce_len:-16], blob[-16:]))
        layouts.append(('tag|nonce|ct', blob[16:16+nonce_len], blob[16+nonce_len:], blob[:16]))
        layouts.append(('nonce|tag|ct', blob[:nonce_len], blob[nonce_len+16:], blob[nonce_len:nonce_len+16]))
        layouts.append(('ct|nonce|tag', blob[-nonce_len-16:-16], blob[:-nonce_len-16], blob[-16:]))
        layouts.append(('ct|tag|nonce', blob[-nonce_len:], blob[:-nonce_len-16], blob[-nonce_len-16:-nonce_len]))
        for layout, nonce, ct, tag in layouts:
            for aad in headers:
                # AES-GCM only 1..16 nonce okay variable
                try:
                    c = AES.new(key, AES.MODE_GCM, nonce=nonce)
                    if aad: c.update(aad)
                    pt = c.decrypt_and_verify(ct, tag)
                    show('AES-GCM start=%d nonce=%d %s aad=%r'%(start,nonce_len,layout,aad), pt)
                except Exception:
                    pass
                try:
                    c = ChaCha20_Poly1305.new(key=key, nonce=nonce)
                    if aad: c.update(aad)
                    pt = c.decrypt_and_verify(ct, tag)
                    show('ChaCha20-Poly1305 start=%d nonce=%d %s aad=%r'%(start,nonce_len,layout,aad), pt)
                except Exception:
                    pass
# Non-authenticated modes with magic/printable criteria
needles = [b'flag{', b'FLAG{', b'Pwnsatrs{', b'Pwnstars{', b'ZeroG', b'{', b'PK\x03\x04', b'\x89PNG', b'\xff\xd8\xff']
for start in range(0,33):
    blob = data[start:]
    for ivlen in [0,8,12,16]:
        if len(blob)<=ivlen: continue
        iv = blob[:ivlen]; ct = blob[ivlen:]
        tests=[]
        if ivlen==16:
            tests += [('AES-CFB8', lambda: AES.new(key,AES.MODE_CFB,iv=iv,segment_size=8).decrypt(ct)), ('AES-CFB128', lambda: AES.new(key,AES.MODE_CFB,iv=iv,segment_size=128).decrypt(ct)), ('AES-OFB', lambda: AES.new(key,AES.MODE_OFB,iv=iv).decrypt(ct))]
            if len(ct)%16==0:
                tests.append(('AES-CBC', lambda: AES.new(key,AES.MODE_CBC,iv=iv).decrypt(ct)))
        for nlen in [0,1,4,8,11,12,15]:
            if len(blob)>nlen:
                nonce=blob[:nlen]; ct2=blob[nlen:]
                tests.append(('AES-CTR-n%d'%nlen, lambda nonce=nonce,ct2=ct2: AES.new(key,AES.MODE_CTR,nonce=nonce).decrypt(ct2)))
        for nlen in [8,12,24]:
            if len(blob)>nlen:
                nonce=blob[:nlen]; ct2=blob[nlen:]
                tests.append(('ChaCha20-n%d'%nlen, lambda nonce=nonce,ct2=ct2: ChaCha20.new(key=key,nonce=nonce).decrypt(ct2)))
        for name,fn in tests:
            try:
                pt=fn()
            except Exception:
                continue
            if any(x.lower() in pt.lower() for x in needles):
                show('%s start=%d ivlen=%d'%(name,start,ivlen), pt)
