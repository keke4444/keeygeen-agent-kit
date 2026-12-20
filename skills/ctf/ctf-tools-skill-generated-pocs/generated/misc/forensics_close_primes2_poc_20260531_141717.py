# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: forensics_close_primes2
# Source: poc_20260531_141717.py
# Language: python
# Score: 7
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
# Curated at: 2026-05-31T17:44:36+08:00
# Digest: 2a097b83d7f9

from pathlib import Path
import zipfile, shutil, os, hashlib, math, hashlib as hl, subprocess, re, json
from cryptography.hazmat.primitives import serialization
base=Path('.')
fresh=base/'fresh_current'
if fresh.exists():
    shutil.rmtree(fresh)
fresh.mkdir()
# extract nested zip from current outer attachment
outer=base/'4：close_primes的附件.zip'
with zipfile.ZipFile(outer) as z:
    z.extractall(fresh/'outer')
inner=list((fresh/'outer').rglob('*.zip'))[0]
with zipfile.ZipFile(inner) as z:
    z.extractall(fresh/'inner')
pub_path=list((fresh/'inner').rglob('pubkey.pem'))[0]
ct_path=list((fresh/'inner').rglob('encrypted.bin'))[0]
out_png=fresh/'oaep_sha1.png'

def sha(p): return hashlib.sha256(Path(p).read_bytes()).hexdigest()
print('outer', outer.stat().st_size, sha(outer))
print('inner', inner, inner.stat().st_size, sha(inner))
print('pub', pub_path, pub_path.stat().st_size, sha(pub_path))
print('ct', ct_path, ct_path.stat().st_size, sha(ct_path))
pub=serialization.load_ssh_public_key(pub_path.read_bytes())
n,e=pub.public_numbers().n,pub.public_numbers().e
k=(n.bit_length()+7)//8
ct=ct_path.read_bytes()
a=math.isqrt(n); a += a*a<n
b=math.isqrt(a*a-n); p=a-b; q=a+b
assert p*q==n
print('rsa', 'n_bits', n.bit_length(), 'e', e, 'k', k, 'blocks', len(ct)//k, 'fermat_diff_bits', (q-p).bit_length())
d=pow(e,-1,(p-1)*(q-1))

def mgf1(seed, length, h):
    out=b''; c=0
    while len(out)<length:
        out += h(seed+c.to_bytes(4,'big')).digest(); c+=1
    return out[:length]
def oaep_unpad(em, h=hl.sha1, label=b''):
    hlen=h().digest_size
    masked_seed=em[1:1+hlen]; masked_db=em[1+hlen:]
    seed=bytes(x^y for x,y in zip(masked_seed, mgf1(masked_db, hlen, h)))
    db=bytes(x^y for x,y in zip(masked_db, mgf1(seed, len(em)-hlen-1, h)))
    assert db[:hlen]==h(label).digest()
    rest=db[hlen:]
    i=rest.index(b'\x01')
    assert not any(rest[:i])
    return rest[i+1:]
parts=[]
for i in range(0,len(ct),k):
    em=pow(int.from_bytes(ct[i:i+k],'big'),d,n).to_bytes(k,'big')
    parts.append(oaep_unpad(em))
data=b''.join(parts)
out_png.write_bytes(data)
print('png', out_png, len(data), hashlib.sha256(data).hexdigest(), data[:16].hex())
print(subprocess.check_output(['file', str(out_png)], text=True).strip())
# copy also a 6x enlarged version for OCR/manual
try:
    from PIL import Image, ImageOps, ImageFilter
    img=Image.open(out_png).convert('L')
    # bbox of dark pixels
    bw=img.point(lambda x: 0 if x<220 else 255, '1')
    inv=ImageOps.invert(img)
    bbox=inv.point(lambda x: 255 if x>30 else 0).getbbox()
    print('image size', img.size, 'dark_bbox', bbox)
    # crop bbox with margin
    if bbox:
        x0,y0,x1,y1=bbox; m=20
        crop=img.crop((max(0,x0-m), max(0,y0-m), min(img.width,x1+m), min(img.height,y1+m)))
        crop.save(fresh/'crop_bbox.png')
        big=crop.resize((crop.width*4,crop.height*4), Image.Resampling.NEAREST)
        big.save(fresh/'crop_bbox_x4.png')
        for thr in [80,100,120,140,160,180,200,220]:
            im=ImageOps.invert(crop).point(lambda x: 255 if x>(255-thr) else 0)
            im=im.resize((im.width*4, im.height*4), Image.Resampling.NEAREST)
            im.save(fresh/f'thr_{thr}_x4.png')
            # OCR if tesseract available
            try:
                out=subprocess.check_output(['tesseract', str(fresh/f'thr_{thr}_x4.png'), 'stdout', '--psm','7','-l','eng', '-c', 'tessedit_char_whitelist=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789{}-'], stderr=subprocess.DEVNULL, text=True)
                print('ocr_thr', thr, repr(out.strip()))
            except Exception as ex:
                print('ocr_thr', thr, 'ERR', ex)
        try:
            out=subprocess.check_output(['tesseract', str(fresh/'crop_bbox_x4.png'), 'stdout', '--psm','7','-l','eng'], stderr=subprocess.DEVNULL, text=True)
            print('ocr_raw_cropx4', repr(out.strip()))
        except Exception as ex: print('ocr raw err',ex)
except Exception as ex:
    print('PIL section error',repr(ex))