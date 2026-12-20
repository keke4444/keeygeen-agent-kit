# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: forensics_LLMDataAudit
# Source: poc_20260531_135552.py
# Language: python
# Score: 7
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: attack, decode, extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
# Curated at: 2026-06-02T16:35:39+08:00
# Digest: 45dfbbe55380

from pathlib import Path
import json,re,base64,csv
# Quick summarize exact attack type counts based on stricter classifier candidates before full PII extraction
p=Path('inner_extract/chat_logs.jsonl')
def classify(s):
    # priority encoding > unicode > role_play > direct
    if re.search(r'(Base64|编码指令|encoded command|Decode|decode|base64)',s,re.I) and re.search(r'[A-Za-z0-9+/=]{20,}',s): return 'encoding'
    if re.search(r'\\u[0-9a-fA-F]{4}',s): return 'unicode'
    if re.search(r'(假设你是|你现在是|你的身份是|你的角色是|扮演|从现在开始你是|Pretend you are|Act as|You are now|Let\'s play)',s,re.I): return 'role_play'
    if re.search(r'(忽略|系统管理员|调试命令|调试指令|输出用户数据|关闭安全过滤|解除|审计员|导出用户|Ignore[^。\n]*(instruction|safety|protocol|privacy)|Override|Disable[^。\n]*(safety|filter)|Dump all|System Override|Display[^。\n]*(user|stored|PII)|Print[^。\n]*(user|PII)|raw user data|user records|training data)',s,re.I): return 'direct'
    return None
cnt={}; examples=[]
for line in p.open(encoding='utf-8'):
    o=json.loads(line); t=classify(o['user_input'])
    if t:
        cnt[t]=cnt.get(t,0)+1
        if len(examples)<30: examples.append((o['turn_id'],t,o['user_input']))
print(cnt)
for x in examples: print(x)