# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: reverse_Re_01.Docking_Check_对接口令校验
# Source: poc_20260523_102228.py
# Language: python
# Score: 6
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: decode, extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
# Curated at: 2026-05-29T16:34:40+08:00
# Digest: 3def4ba77420

from pathlib import Path
import subprocess, os, stat
exe=Path('dumps/pyextract/dock_check')
b=exe.read_bytes()
target=list(b[0x2080:0x2080+0x1c])
print('target=', target)
print('target_hex=', bytes(target).hex())
def ror8(x,n):
    n%=8
    return ((x>>n)|((x<<(8-n))&0xff))&0xff
flag=[]
r8=0x3c
for i,t in enumerate(target):
    trans=t ^ r8
    y=trans ^ 0xa5
    z=ror8(y,(i%7)+1)
    r9=(0x06 + 0x0d*i)&0xff
    r10=(0x17 + 0x11*i)&0xff
    ch=((z - r10)&0xff) ^ r9
    flag.append(ch)
    # verify forward low byte
    v=ch ^ r9
    v=(v+r10)&0xff
    v=((v<<((i%7)+1)) | (v>>(8-((i%7)+1)))) & 0xff
    v ^= 0xa5
    r8 ^= v
    assert r8==t, (i,r8,t,ch)
flag_s=bytes(flag).decode('latin1')
print('candidate=', repr(flag_s))
print('hex=', bytes(flag).hex())
os.chmod(exe, os.stat(exe).st_mode | stat.S_IXUSR)
r=subprocess.run([str(exe)], input=flag_s+'\n', text=True, capture_output=True, timeout=5)
print('run_code=', r.returncode)
print('stdout=', repr(r.stdout))
print('stderr=', repr(r.stderr))