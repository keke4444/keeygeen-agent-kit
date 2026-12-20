import os, random, base64, re
# 按需修改为当前题目的工作目录，默认使用脚本所在目录。
WORKDIR = os.environ.get('CTF_WORKDIR', os.path.dirname(os.path.abspath(__file__)))
os.chdir(WORKDIR)
ct = b'mwCBYZmOByyj1mN2NxjYTYYQhWTLUN3ys2iTQFOIMjZZt2Qh3CiZO9z1'
flag_re = re.compile(rb'(flag|ctf|aliyunctf|alictf)\{[^}]+\}', re.I)
chars = list(ct)
found=[]
for seed in range(999999):
    idx=list(range(len(chars)))
    random.seed(seed)
    random.shuffle(idx)
    orig=[None]*len(chars)
    # after shuffle, output[j] = input[idx[j]]; invert to recover input
    for j, old_i in enumerate(idx):
        orig[old_i]=chars[j]
    b64=bytes(orig)
    try:
        plain=base64.b64decode(b64, validate=True)
    except Exception:
        continue
    if flag_re.search(plain):
        print('SEED', seed)
        print('B64', b64)
        print('PLAIN', plain)
        found.append((seed,b64,plain))
        break
print('found_count', len(found))
