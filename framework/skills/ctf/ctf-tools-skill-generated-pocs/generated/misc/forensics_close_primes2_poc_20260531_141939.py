# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: forensics_close_primes2
# Source: poc_20260531_141939.py
# Language: python
# Score: 5
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: recover, solve; 使用常见 CTF 编程/攻击库或接口
# Curated at: 2026-05-31T17:44:36+08:00
# Digest: 4d830ff4b02f

import os, subprocess
print('exists', os.path.exists('/usr/bin/tesseract'))
print('isfile', os.path.isfile('/usr/bin/tesseract'))
print('path', os.environ.get('PATH'))
try:
    print(subprocess.check_output(['/usr/bin/tesseract','--version'], stderr=subprocess.STDOUT, text=True)[:80])
except Exception as e:
    print(type(e).__name__, repr(e))
print('files exist')
from pathlib import Path
for f in ['fresh_current/crop_bbox_x5.png','recovered/text_crop.png']:
    print(f, Path(f).exists(), Path(f).resolve())