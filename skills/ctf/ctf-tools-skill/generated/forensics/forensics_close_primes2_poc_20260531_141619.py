# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: forensics_close_primes2
# Source: poc_20260531_141619.py
# Language: python
# Score: 6
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: decode, solve; 使用常见 CTF 编程/攻击库或接口
# Curated at: 2026-06-02T15:09:46+08:00
# Digest: c0f44b8a6c93

import os, hashlib, zipfile, glob, subprocess, json
root='.'
print('[files]')
for dirpath, dirs, files in os.walk(root):
    depth=dirpath.count(os.sep)
    if depth>=3:
        dirs[:] = []
    for f in sorted(files):
        p=os.path.join(dirpath,f)
        st=os.stat(p)
        print(f'{st.st_size:8d} {p}')
print('\n[interesting hashes]')
for pat in ['**/*.zip','**/pubkey.pem','**/encrypted.bin','**/oaep_sha1.bin','**/*.png','solve_close_primes.py','oaep_decode.py']:
    for p in sorted(glob.glob(pat, recursive=True)):
        if os.path.isfile(p):
            h=hashlib.sha256(open(p,'rb').read()).hexdigest()
            print(h, p)
print('\n[zip members]')
for z in glob.glob('*.zip'):
    print('ZIP', z)
    with zipfile.ZipFile(z) as zz:
        for info in zz.infolist():
            print(info.file_size, info.filename)
