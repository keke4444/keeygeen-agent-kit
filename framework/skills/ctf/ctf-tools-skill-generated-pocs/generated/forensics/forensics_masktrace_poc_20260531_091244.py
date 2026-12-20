# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: forensics_MaskTrace
# Source: poc_20260531_091244.py
# Language: python
# Score: 6
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: extract, sqli; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
# Curated at: 2026-06-02T15:27:23+08:00
# Digest: 461f307f643a

import csv, hashlib, ipaddress, re, sqlite3
from datetime import date, datetime
from pathlib import Path
BASE=Path('.')
SQL_PATH=BASE/'inner_extract'/'MaskTrace附件'/'user_export.sql'
OUT_PATH=BASE/'answer.csv'
FIELDS=['id','username','password','name','idcard','phone','email','bankcard','address','ip','birthday']
PHONE_PREFIXES=set('134 135 136 137 138 139 147 148 150 151 152 157 158 159 172 178 182 183 184 187 188 195 198 130 131 132 140 145 146 155 156 166 167 171 175 176 185 186 196 133 149 153 173 174 177 180 181 189 190 191 193 199'.split())
ID_WEIGHTS=[7,9,10,5,8,4,2,1,6,3,7,9,10,5,8,4,2]
ID_CODES='10X98765432'
REF_DATE=date(2026,5,1)
EMAIL_RE=re.compile(r'^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$')
CHINESE_RE=re.compile(r'^[一-鿿]{2,}$')

def mask_username(s):
    s='' if s is None else str(s)
    if len(s)==2: return s[0]+'*'
    if len(s)>=3: return s[0]+'*'*(len(s)-2)+s[-1]
    return 'INVALID'
def mask_password(s): return hashlib.md5(('' if s is None else str(s)).encode()).hexdigest()
def mask_name(s):
    s='' if s is None else str(s)
    if not CHINESE_RE.fullmatch(s): return 'INVALID'
    if len(s)==2: return s[0]+'*'
    return s[0]+'*'*(len(s)-2)+s[-1]
def mask_idcard(s):
    s=('' if s is None else str(s)).strip().upper()
    if not re.fullmatch(r'\d{17}[\dX]',s): return 'INVALID'
    try: datetime.strptime(s[6:14],'%Y%m%d').date()
    except ValueError: return 'INVALID'
    total=sum(int(ch)*w for ch,w in zip(s[:17],ID_WEIGHTS))
    if ID_CODES[total%11]!=s[-1]: return 'INVALID'
    return '******'+s[6:10]+'********'
def digits(s): return ''.join(re.findall(r'\d+', '' if s is None else str(s)))
def mask_phone(s):
    d=digits(s)
    if len(d)==13 and d.startswith('86'): d=d[2:]
    if len(d)!=11 or d[:3] not in PHONE_PREFIXES: return 'INVALID'
    return d[:3]+'****'+d[7:]
def mask_email(s):
    s=('' if s is None else str(s)).strip().lower()
    if not EMAIL_RE.fullmatch(s): return 'INVALID'
    local,domain=s.split('@',1)
    return mask_username(local)+'@'+domain
def mask_bankcard(s):
    d=digits(s)
    if not (16<=len(d)<=19): return 'INVALID'
    return d[:6]+'*'*(len(d)-10)+d[-4:]
def mask_address(s):
    s='' if s is None else str(s)
    i=s.find('号')
    if i<0: return 'INVALID'
    return s[:i]+'***'
def mask_ip(s):
    s=('' if s is None else str(s)).strip()
    try: ip=ipaddress.IPv4Address(s)
    except Exception: return 'INVALID'
    p=str(ip).split('.')
    return '.'.join(p[:3]+['*'])
def mask_birthday(s):
    s=('' if s is None else str(s)).strip(); d=None
    for fmt in ('%Y-%m-%d','%Y/%m/%d'):
        try: d=datetime.strptime(s,fmt).date(); break
        except ValueError: pass
    if d is None or d>REF_DATE: return 'INVALID'
    age=REF_DATE.year-d.year-((REF_DATE.month,REF_DATE.day)<(d.month,d.day))
    lo=(age//10)*10
    return f'{lo}-{lo+9}'
MASK={'username':mask_username,'password':mask_password,'name':mask_name,'idcard':mask_idcard,'phone':mask_phone,'email':mask_email,'bankcard':mask_bankcard,'address':mask_address,'ip':mask_ip,'birthday':mask_birthday}
con=sqlite3.connect(':memory:'); con.row_factory=sqlite3.Row; con.executescript(SQL_PATH.read_text('utf-8'))
rows=con.execute('select * from user_export where status=? order by cast(id as integer)',('active',)).fetchall()
out=[]
for row in rows:
    r={'id':str(row['id'])}
    for f in FIELDS[1:]: r[f]=MASK[f](row[f])
    out.append(r)
with OUT_PATH.open('w',encoding='utf-8',newline='') as fp:
    w=csv.DictWriter(fp,fieldnames=FIELDS,lineterminator='\r\n'); w.writeheader(); w.writerows(out)
print('wrote',OUT_PATH,'rows',len(out),'bytes',OUT_PATH.stat().st_size)
print({f:sum(1 for r in out if r[f]=='INVALID') for f in FIELDS[1:]})
ex=Path('example.csv').read_text('utf-8').splitlines(); ans=OUT_PATH.read_text('utf-8').splitlines()
print('lines',len(ans),'example',len(ex))
for i,(a,e) in enumerate(zip(ans,ex),1):
    if a!=e:
        print('first_diff',i); print('A',a); print('E',e); break
else:
    print('example_prefix_match',len(ex))