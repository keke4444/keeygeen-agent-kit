# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: misc_Misc_02.Moonlight_Radio_月光电台
# Source: poc_20260523_100558.py
# Language: python
# Score: 8
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: decode, decrypt, extract; 使用常见 CTF 编程/攻击库或接口
# Curated at: 2026-05-29T16:53:45+08:00
# Digest: 66ce5d03c3d9

import hashlib, re, zlib, base64, json
from pathlib import Path
key=hashlib.sha256(b'ZeroG::lunar-1701::www.pwnstars.online').digest()
data=Path('extracted/moonlight_radio/telemetry.dat').read_bytes()
print('len',len(data),'key',key.hex())
print('prefix',data[:16],data[:16].hex())
body=data[16:]
print('body len',len(body))
# Try common AEAD layouts
for name in ['Crypto']:
    try:
        from Crypto.Cipher import AES, ChaCha20_Poly1305
        print('pycryptodome ok')
    except Exception as e:
        print('no crypto',e)
        raise SystemExit
# AES-GCM: nonce at body[:12], tag at end
attempts=[]
for nonce_len in [12,16,8]:
    if len(body)>nonce_len+16:
        nonce=body[:nonce_len]; ct=body[nonce_len:-16]; tag=body[-16:]
        attempts.append(('AES-GCM nonce-prefix',nonce,ct,tag))
        nonce=body[-nonce_len:]; ct=body[:-nonce_len-16]; tag=body[-nonce_len-16:-nonce_len]
for label,nonce,ct,tag in attempts:
    try:
        cipher=AES.new(key,AES.MODE_GCM,nonce=nonce)
        pt=cipher.decrypt_and_verify(ct,tag)
        print('OK',label,'nonce',nonce.hex(),'ptlen',len(pt),pt[:200])
        print(pt.decode('utf-8','replace'))
    except Exception as e:
        print('FAIL',label,'nonce_len',len(nonce),type(e).__name__,str(e)[:80])
# Try with AAD header
for nonce_len in [12,16,8]:
    nonce=body[:nonce_len]; ct=body[nonce_len:-16]; tag=body[-16:]
    for aad in [data[:8],data[:16],b'ZGTELv2',b'ZGRMOON2']:
        try:
            cipher=AES.new(key,AES.MODE_GCM,nonce=nonce); cipher.update(aad)
            pt=cipher.decrypt_and_verify(ct,tag)
            print('OK AES-GCM AAD',aad,'nonce_len',nonce_len,pt[:200])
            print(pt.decode('utf-8','replace'))
        except Exception:
            pass
# ChaCha20-Poly1305
for nonce_len in [12,8,24]:
    if len(body)>nonce_len+16:
        nonce=body[:nonce_len]; ct=body[nonce_len:-16]; tag=body[-16:]
        for aad in [None,data[:8],data[:16],b'ZGTELv2',b'ZGRMOON2']:
            try:
                c=ChaCha20_Poly1305.new(key=key,nonce=nonce)
                if aad: c.update(aad)
                pt=c.decrypt_and_verify(ct,tag)
                print('OK CHACHA',nonce_len,aad,pt[:200])
                print(pt.decode('utf-8','replace'))
            except Exception:
                pass