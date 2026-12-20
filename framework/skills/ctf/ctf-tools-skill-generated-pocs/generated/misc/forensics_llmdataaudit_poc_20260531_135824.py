# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: forensics_LLMDataAudit
# Source: poc_20260531_135824.py
# Language: python
# Score: 5
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: decode, payload; 使用常见 CTF 编程/攻击库或接口
# Curated at: 2026-05-31T17:34:07+08:00
# Digest: 20283469abaa

import base64,zlib,json,re
from pathlib import Path
cookie=Path('session_cookies.txt').read_text().strip().split('session=')[1]
print(cookie)
parts=cookie.split('.')
print('parts',len(parts),parts)
for i,p in enumerate(parts):
    if not p: continue
    data=p + '='*((4-len(p)%4)%4)
    try:
        raw=base64.urlsafe_b64decode(data)
        print('part',i,'raw',raw[:200], 'len',len(raw))
        for attempt in [raw, raw[1:] if raw[:1]==b'.' else raw]:
            try:
                dec=zlib.decompress(attempt)
                print('zlib',dec)
            except Exception as e: pass
    except Exception as e: print('err',i,e)
# try split first payload after leading dot: .payload.ts.sig
if cookie.startswith('.'):
    payload=parts[1]
    raw=base64.urlsafe_b64decode(payload+'='*((4-len(payload)%4)%4))
    print('payload raw starts',raw[:10])
    print(zlib.decompress(raw))