# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: pwn_Pwn_02.Format_Station_格式化空间站
# Source: poc_20260523_140129.py
# Language: python
# Score: 5
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: extract, payload; 使用常见 CTF 编程/攻击库或接口
# Curated at: 2026-05-29T15:49:19+08:00
# Digest: 19063a0d9fdf

import subprocess, re, pathlib
p='extracted_zip/format_station'
cmds=[('nm',['nm','-n',p]),('imports',['objdump','-T',p]),('strings',['strings','-a',p]),('disasm',['objdump','-d','-M','intel',p])]
out=pathlib.Path('/tmp/format_station_analysis.txt')
with out.open('w',encoding='utf-8',errors='ignore') as f:
    for name,cmd in cmds:
        f.write('===== %s =====\n' % name)
        r=subprocess.run(cmd,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,errors='ignore',timeout=30)
        f.write(r.stdout)
print(str(out))
pat=re.compile(r' main$| vuln|win|maintenance|beacon|format|printf|puts|read|gets|fgets|stack_chk|system|/bin|flag|Zero|Station|operator|input|send|access|auth|choice|menu|payload|name',re.I)
for line in out.read_text(errors='ignore').splitlines():
    if pat.search(line):
        print(line[:240])