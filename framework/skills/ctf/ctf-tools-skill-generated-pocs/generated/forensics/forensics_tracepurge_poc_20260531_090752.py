# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: forensics_TracePurge
# Source: poc_20260531_090752.py
# Language: python
# Score: 5
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
# Curated at: 2026-06-02T16:27:52+08:00
# Digest: e781afe29b79

from pathlib import Path
import csv, collections, hashlib
base=Path('extracted_py/TracePurge附件')

def rows(fn):
    with (base/fn).open(encoding='utf-8-sig', newline='') as f:
        return list(csv.DictReader(f))
leak=rows('leak_sample.csv'); cust=rows('customer_index.csv'); exp=rows('export_log.csv'); trans=rows('transfer_log.csv')
print('export_log')
for r in exp: print(r)
print('\ntransfer_log')
for r in trans: print(r)
print('\nleak batch counts', collections.Counter(r['batch_tag'] for r in leak))
print('export status by batch', {r['batch_tag']:(r['export_id'],r['operator'],r['status']) for r in exp})
# matching stats by batch
email_idx={r['email_hash']:r for r in cust}
name_phone=collections.defaultdict(list)
for r in cust: name_phone[(r['name'],r['phone_mask'])].append(r)
for batch in sorted(set(r['batch_tag'] for r in leak)):
    matched=fail=amb=0; subjects=set(); actions=collections.Counter(); via=collections.Counter()
    for r in leak:
        if r['batch_tag']!=batch: continue
        hit=None; method=''
        if r['email'].strip():
            h=hashlib.sha256(r['email'].strip().lower().encode()).hexdigest()
            if h in email_idx:
                hit=email_idx[h]; method='email'
        if hit is None:
            cand=name_phone[(r['name'],r['phone_mask'])]
            if len(cand)==1:
                hit=cand[0]; method='name_phone'
            elif len(cand)>1:
                amb+=1
        if hit:
            matched+=1; subjects.add(hit['subject_id']); via[method]+=1
            if hit['erase_requested']=='true': actions['PURGE']+=1
            elif hit['risk']=='high': actions['NOTIFY']+=1
            else: actions['MONITOR']+=1
        else:
            fail+=1
    print(batch, 'rows', sum(1 for r in leak if r['batch_tag']==batch), 'matched', matched, 'unique', len(subjects), 'fail', fail, 'amb', amb, 'via', dict(via), 'actions', dict(actions))