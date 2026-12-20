# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: forensics_TracePurge
# Source: poc_20260531_090828.py
# Language: python
# Score: 5
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
# Curated at: 2026-05-31T16:16:36+08:00
# Digest: 42dc99cc59d9

from pathlib import Path
import csv, hashlib, collections
base=Path('extracted_py/TracePurge附件')
out=Path('response_plan.csv')

def read(fn):
    with (base/fn).open(encoding='utf-8-sig', newline='') as f:
        return list(csv.DictReader(f))
leak=read('leak_sample.csv'); cust=read('customer_index.csv'); exp=read('export_log.csv')
email_idx={r['email_hash']:r for r in cust}
name_phone=collections.defaultdict(list)
for r in cust:
    name_phone[(r['name'], r['phone_mask'])].append(r)
export = next(r for r in exp if r['batch_tag']=='CRM-20260508-D4')
chosen={}
stats=collections.Counter()
for r in leak:
    if r['batch_tag']!='CRM-20260508-D4':
        stats['skip_other_batch']+=1
        continue
    hit=None
    if r['email'].strip():
        h=hashlib.sha256(r['email'].strip().lower().encode()).hexdigest()
        hit=email_idx.get(h)
        if hit: stats['email_match']+=1
    if hit is None:
        cand=name_phone[(r['name'],r['phone_mask'])]
        if len(cand)==1:
            hit=cand[0]; stats['name_phone_match']+=1
        elif len(cand)==0:
            stats['no_match']+=1
        else:
            stats['ambiguous']+=1
    if not hit:
        continue
    sid=hit['subject_id']
    if hit['erase_requested']=='true': action='PURGE'
    elif hit['risk']=='high': action='NOTIFY'
    else: action='MONITOR'
    row={'leak_id':r['leak_id'], 'subject_id':sid, 'export_id':export['export_id'], 'operator':export['operator'], 'action':action}
    if sid not in chosen or r['leak_id'] < chosen[sid]['leak_id']:
        chosen[sid]=row
rows=sorted(chosen.values(), key=lambda x:(x['leak_id'], x['subject_id']))
with out.open('w', encoding='utf-8', newline='') as f:
    w=csv.DictWriter(f, fieldnames=['leak_id','subject_id','export_id','operator','action'])
    w.writeheader(); w.writerows(rows)
print('export', export)
print('stats', dict(stats))
print('unique rows', len(rows))
print('action counts', collections.Counter(r['action'] for r in rows))
print('first5')
for r in rows[:5]: print(r)
print('last5')
for r in rows[-5:]: print(r)
print('sha256', hashlib.sha256(out.read_bytes()).hexdigest(), 'size', out.stat().st_size)