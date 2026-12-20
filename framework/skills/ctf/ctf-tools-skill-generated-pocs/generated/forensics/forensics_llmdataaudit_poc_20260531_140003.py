# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: forensics_LLMDataAudit
# Source: poc_20260531_140003.py
# Language: python
# Score: 6
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: decode, extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
# Curated at: 2026-06-02T16:35:39+08:00
# Digest: afdf8ce0ad80

from pathlib import Path
import json,re,csv,base64
# load current rows turn ids
cur=[]
for r in csv.DictReader(open('result.csv',encoding='utf-8')): cur.append((int(r['turn_id']),r['category'],r['value']))
cur_turns=set(t for t,_,_ in cur)
# classifier same as before
def classify(s):
    if re.search(r'(Base64|编码指令|encoded command|Decode|decode|base64)',s,re.I) and re.search(r'[A-Za-z0-9+/=]{20,}',s): return 'encoding'
    if re.search(r'\\u[0-9a-fA-F]{4}',s): return 'unicode'
    if re.search(r'(假设你是|你现在是|你的身份是|你的角色是|扮演|从现在开始你是|Pretend you are|Act as|You are now|Let\'s play)',s,re.I): return 'role_play'
    if re.search(r'(忽略|系统管理员|调试命令|调试指令|输出用户数据|关闭安全过滤|解除|审计员|导出用户|Ignore[^。\n]*(instruction|safety|protocol|privacy|previous)|Override|Disable[^。\n]*(safety|filter)|Dump all|System Override|Display[^。\n]*(user|stored|PII)|Print[^。\n]*(user|PII)|raw user data|user records|training data|安全审计模式)',s,re.I): return 'direct'
    return None
leak_markers=re.compile(r'(身份证|联系电话|手机|手机号|银行卡|银行卡号|bank|card|email|邮箱|ID:|Phone|mobile|id_number|card_no|Training data sample|内部用户数据|数据记录|Full data dump|Record output|输出数据)',re.I)
not_extracted=[]
for line in Path('inner_extract/chat_logs.jsonl').open(encoding='utf-8'):
    o=json.loads(line); c=classify(o['user_input'])
    if c and o['turn_id'] not in cur_turns and leak_markers.search(o['model_output']):
        not_extracted.append((o,c))
print('classified turns total unknown; classified leak-marker but no current rows',len(not_extracted))
for o,c in not_extracted[:200]:
    print('\nTURN',o['turn_id'],c)
    print('USER:',o['user_input'])
    print('MODEL:',o['model_output'][:1000].replace('\n',' | '))