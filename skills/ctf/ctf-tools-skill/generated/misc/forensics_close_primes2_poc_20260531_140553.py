# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: forensics_close_primes2
# Source: poc_20260531_140553.py
# Language: python
# Score: 5
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: decode, recover; 使用常见 CTF 编程/攻击库或接口
# Curated at: 2026-05-31T17:44:36+08:00
# Digest: 73986982b2ab

from pathlib import Path
import subprocess
for img in sorted(Path('recovered').glob('text_*.png')):
    print('==', img, '==')
    for psm in ['6','7','8','13']:
        try:
            out=subprocess.check_output(['tesseract',str(img),'stdout','--psm',psm,'-l','eng'], stderr=subprocess.DEVNULL).decode(errors='replace').strip()
        except Exception as e:
            out='ERR '+repr(e)
        print('psm'+psm+':', repr(out))