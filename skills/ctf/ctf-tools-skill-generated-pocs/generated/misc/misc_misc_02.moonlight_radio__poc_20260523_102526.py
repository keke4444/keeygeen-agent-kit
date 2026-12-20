# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: misc_Misc_02.Moonlight_Radio_月光电台
# Source: poc_20260523_102526.py
# Language: python
# Score: 9
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: decode, decrypt, extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
# Curated at: 2026-05-29T16:53:45+08:00
# Digest: 4f70c8007e34

from pathlib import Path
import hashlib,re,zlib,gzip,bz2,lzma,base64
from Crypto.Cipher import AES,ChaCha20,ChaCha20_Poly1305
from Crypto.Util.Padding import unpad
import nacl.bindings,nacl.secret
D=Path('extracted/moonlight_radio/telemetry.dat').read_bytes(); header=D[:16]; body=D[16:]
base=b'ZeroG::lunar-1701::www.pwnstars.online'
keys=[('digest',hashlib.sha256(base).digest()),('hexfirst',hashlib.sha256(base).hexdigest().encode()[:32]),('hexlast',hashlib.sha256(base).hexdigest().encode()[32:])]
nonces=[b'ZGRMOON2',b'ZGTELv2',b'ZGTELv2\nZGRMOON2',b'moonlight',b'Moonlight',b'lunar-1701',b'www.pwnstars.online',hashlib.sha256(b'moonlight').digest()[:12],hashlib.sha256(b'ZGRMOON2').digest()[:12],hashlib.sha256(base).digest()[:12],hashlib.sha256(base).digest()[12:24],b'\0'*12,b'\0'*16]
aads=[None,b'',header,b'ZGTELv2',b'ZGTELv2\n',b'ZGRMOON2',b'moonlight']
chunks=[]
for off in range(0,33): chunks.append((f'D{off}',D[off:]))
for off in range(0,33): chunks.append((f'B{off}',body[off:]))
flagre=re.compile(rb'(flag|FLAG|CTF|Pwnsatrs|Pwnstars|aliyunctf|alictf)\{[^}]+\}')
def pr(x): return sum(1 for b in x[:300] if b in b'\r\n\t' or 32<=b<127)/max(1,min(len(x),300))
def out(label,pt):
    pts=[pt]
    for bs in [8,16]:
        try: pts.append(unpad(pt,bs))
        except Exception: pass
    for p in pts:
        m=flagre.search(p)
        de=[]
        for nm,func in [('zlib',zlib.decompress),('gzip',gzip.decompress),('bz2',bz2.decompress),('lzma',lzma.decompress)]:
            try: de.append((nm,func(p)))
            except Exception: pass
        if m or de or pr(p)>0.80 or p[:4] in [b'\xff\xd8\xff\xe0',b'\x89PNG',b'PK\x03\x04']:
            print('\nOK',label,'len',len(p),'pr',pr(p),'head',repr(p[:200]))
            if m: print('FLAG',m.group(0).decode(errors='ignore'))
            for nm,d in de:
                print('DECOMP',nm,len(d),repr(d[:300])); m2=flagre.search(d)
                if m2: print('FLAG_DECOMP',m2.group(0).decode(errors='ignore'))
for kl,k in keys:
  for cl,blob in chunks:
    if len(blob)<17: continue
    # tag suffix or prefix with external nonce
    for nonce in nonces:
      for aad in aads:
        if len(blob)>16:
          for lname,ct,tag in [('ct-tag',blob[:-16],blob[-16:]),('tag-ct',blob[16:],blob[:16])]:
            # AES GCM/EAX/OCB/CCM
            for mn,mode in [('GCM',AES.MODE_GCM),('EAX',AES.MODE_EAX),('OCB',getattr(AES,'MODE_OCB',None)),('CCM',AES.MODE_CCM)]:
              if mode is None: continue
              if mn=='CCM' and not (7<=len(nonce)<=13): continue
              if mn!='CCM' and len(nonce)<1: continue
              try:
                c=AES.new(k,mode,nonce=nonce,mac_len=16)
                if aad: c.update(aad)
                out(f'AES-{mn} {kl} {cl} {lname} nonce={nonce!r} aad={aad!r}',c.decrypt_and_verify(ct,tag))
              except Exception: pass
            if len(nonce)==12:
              try:
                c=ChaCha20_Poly1305.new(key=k,nonce=nonce)
                if aad: c.update(aad)
                out(f'ChaChaPoly {kl} {cl} {lname} nonce={nonce!r} aad={aad!r}',c.decrypt_and_verify(ct,tag))
              except Exception: pass
        # stream modes external nonce
        if len(k)==32 and len(nonce) in (8,12,24):
          try: out(f'ChaCha20 {kl} {cl} nonce={nonce!r}',ChaCha20.new(key=k,nonce=nonce).decrypt(blob))
          except Exception: pass
        if len(nonce)==16:
          try: out(f'AES-CFB {kl} {cl} iv={nonce!r}',AES.new(k,AES.MODE_CFB,iv=nonce,segment_size=128).decrypt(blob))
          except Exception: pass
          try: out(f'AES-OFB {kl} {cl} iv={nonce!r}',AES.new(k,AES.MODE_OFB,iv=nonce).decrypt(blob))
          except Exception: pass
          if len(blob)%16==0:
            try: out(f'AES-CBC {kl} {cl} iv={nonce!r}',AES.new(k,AES.MODE_CBC,iv=nonce).decrypt(blob))
            except Exception: pass
print('done')