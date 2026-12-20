# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: misc_Misc_02.Moonlight_Radio_月光电台
# Source: poc_20260523_103330.py
# Language: python
# Score: 9
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: decode, decrypt, extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
# Curated at: 2026-05-29T16:53:45+08:00
# Digest: 69e2b1274d8d

from pathlib import Path
import hashlib,re,zlib,gzip,bz2,lzma,base64
from Crypto.Cipher import AES,ChaCha20_Poly1305
import nacl.bindings as nb, nacl.secret
D=Path('extracted/moonlight_radio/telemetry.dat').read_bytes(); header=D[:16]; body=D[16:]
materials=[]
seq=b'108117110097114045049055048049'
ascii_pw=b'lunar-1701'
for rp in [ascii_pw,seq,seq+b'\n',b'108 117 110 097 114 045 049 055 048 049',b'lunar_1701',b'LUNAR-1701',b'Lunar-1701']:
    for site in [b'www.pwnstars.online',b'www.pwnsatrs.online']:
        materials.append((b'formula:'+rp+b':'+site,b'ZeroG::'+rp+b'::'+site))
    materials.append((b'direct:'+rp,rp))
keys=[]
for lab,mat in materials:
    dig=hashlib.sha256(mat).digest(); hx=hashlib.sha256(mat).hexdigest().encode()
    keys += [(lab+b':digest',dig),(lab+b':hexfirst',hx[:32]),(lab+b':hexlast',hx[32:])]
seen=set(); keys=[(l,k) for l,k in keys if not (k in seen or seen.add(k))]
print('keys',len(keys))
flagre=re.compile(rb'(flag|FLAG|CTF|Pwnsatrs|Pwnstars|aliyunctf|alictf)\{[^}]+\}')
def pr(x): return sum(1 for b in x[:300] if b in b'\r\n\t' or 32<=b<127)/max(1,min(300,len(x)))
def show(label,pt):
    m=flagre.search(pt)
    de=[]
    for nm,func in [('zlib',zlib.decompress),('gzip',gzip.decompress),('bz2',bz2.decompress),('lzma',lzma.decompress)]:
        try: de.append((nm,func(pt)))
        except Exception: pass
    if m or de or pr(pt)>0.85 or pt[:4] in [b'\xff\xd8\xff\xe0',b'PK\x03\x04',b'\x89PNG']:
        print('\nOK',label,'len',len(pt),'pr',pr(pt),'head',repr(pt[:300]))
        if m: print('FLAG',m.group(0).decode(errors='ignore'))
        for nm,out in de:
            print('DECOMP',nm,len(out),repr(out[:300])); m2=flagre.search(out)
            if m2: print('FLAG_DECOMP',m2.group(0).decode(errors='ignore'))
# Only high-probability layouts to avoid repeating exhaustive: body nonce prefix 12/16/24 + tag suffix/prefix; sealedbox
for lab,k in keys:
    sl=lab.decode(errors='ignore')[:80]
    for blobname,blob in [('body',body),('data16',D[16:]),('data0',D)]:
      for nlen in [12,16,24,32]:
        if len(blob)>nlen+16:
          nonce=blob[:nlen]; rest=blob[nlen:]
          # AES GCM/EAX if nlen <=16
          if nlen<=16 and len(k) in (16,24,32):
            for mode_name,mode in [('GCM',AES.MODE_GCM),('EAX',AES.MODE_EAX)]:
              for aad in [b'',header,b'ZGRMOON2']:
                for lname,ct,tag in [('cttag',rest[:-16],rest[-16:]),('tagct',rest[16:],rest[:16])]:
                  try:
                    c=AES.new(k,mode,nonce=nonce,mac_len=16)
                    if aad: c.update(aad)
                    show(f'{mode_name} {sl} {blobname} n={nlen} {lname}', c.decrypt_and_verify(ct,tag))
                  except Exception: pass
          if nlen==24 and len(k)==32:
            for aad in [b'',header,b'ZGRMOON2']:
              for cttag in [rest, rest[16:]+rest[:16]]:
                try: show(f'XChaCha {sl} {blobname}', nb.crypto_aead_xchacha20poly1305_ietf_decrypt(cttag,aad,nonce,k))
                except Exception: pass
            try: show(f'SecretBox {sl} {blobname}', nacl.secret.SecretBox(k).decrypt(rest,nonce))
            except Exception: pass
      if len(k)==32 and len(blob)>=48:
        try:
            pk,sk=nb.crypto_box_seed_keypair(k)
            show(f'seal {sl} {blobname}', nb.crypto_box_seal_open(blob,pk,sk))
        except Exception: pass
print('done')