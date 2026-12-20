# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: forensics_pclean
# Source: poc_20260531_091753.py
# Language: python
# Score: 5
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: decode, payload; 使用常见 CTF 编程/攻击库或接口
# Curated at: 2026-05-31T16:40:06+08:00
# Digest: 838c7692eac7

import base64,zlib,json
cookie='<REDACTED>'
parts=cookie.split('.')
print(parts)
payload=parts[1] if cookie.startswith('.') else parts[0]
# flask compressed has leading dot; add padding
data=base64.urlsafe_b64decode(payload+'='*((4-len(payload)%4)%4))
print(data[:20], len(data))
try:
    print(zlib.decompress(data))
except Exception as e:
    print('zlib err',e)
    print(data)
