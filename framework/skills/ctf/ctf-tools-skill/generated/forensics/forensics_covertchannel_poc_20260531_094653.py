# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: forensics_CovertChannel
# Source: poc_20260531_094653.py
# Language: python
# Score: 6
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: decode, extract, payload; 使用常见 CTF 编程/攻击库或接口
# Curated at: 2026-06-02T16:09:48+08:00
# Digest: 3e5c707049c4

from scapy.all import rdpcap, IP, ICMP, DNS, DNSQR, DNSRR, Raw
from pathlib import Path
from collections import Counter, defaultdict
import re, base64, binascii, zlib, gzip, bz2, lzma, math
p=Path('work_extract/tempdir/MISC附件/suspicious_traffic.pcapng')
pkts=rdpcap(str(p))
out=Path('dumps/extracted'); out.mkdir(exist_ok=True)
# ICMP to <TARGET_HOST>, echo request only
flows=defaultdict(list)
for i,pkt in enumerate(pkts,1):
    if IP in pkt and ICMP in pkt:
        raw=bytes(pkt[ICMP].payload)
        flows[(pkt[IP].src,pkt[IP].dst,pkt[ICMP].type,getattr(pkt[ICMP],'id',None))].append((i,float(pkt.time),getattr(pkt[ICMP],'seq',None),raw,pkt[IP].ttl,len(pkt)))
print('ICMP flows:')
for k,v in sorted(flows.items(), key=lambda kv: -len(kv[1]))[:20]:
    seqs=[x[2] for x in v]
    lens=Counter(len(x[3]) for x in v)
    ttls=Counter(x[4] for x in v)
    print(k,'count',len(v),'seq_minmax', (min(seqs),max(seqs)) if seqs else None,'unique_seq',len(set(seqs)),'lens',lens,'ttls',ttls)
    if len(v)>10:
        bytime=b''.join(x[3] for x in sorted(v,key=lambda x:x[1]))
        byseq=b''.join(x[3] for x in sorted(v,key=lambda x:(x[2] if x[2] is not None else 0,x[1])))
        safe='_'.join(map(str,k)).replace('.','-')
        (out/f'{safe}_time.bin').write_bytes(bytime)
        (out/f'{safe}_seq.bin').write_bytes(byseq)
        print(' wrote',len(bytime),'bytes', safe)
        for name,data in [('time',bytime),('seq',byseq)]:
            print('  ',name,'headhex',data[:32].hex(),'ascii', ''.join(chr(b) if 32<=b<127 else '.' for b in data[:80]))
            # entropy
            c=Counter(data); ent=-sum((n/len(data))*math.log2(n/len(data)) for n in c.values()) if data else 0
            print('  ',name,'entropy',round(ent,3))
            for op in ['xor_ff','xor_aa','xor_55']:
                key={'xor_ff':0xff,'xor_aa':0xaa,'xor_55':0x55}[op]
                d=bytes(b^key for b in data[:80])
                if sum(32<=b<127 or b in b'\r\n\t' for b in d)>50:
                    print('  ',op, d[:80])
# DNS qnames and answer summaries
print('\nDNS qname counts:')
qrows=[]
for i,pkt in enumerate(pkts,1):
    if IP in pkt and DNS in pkt and pkt[DNS].qd:
        qname=pkt[DNSQR].qname.decode(errors='replace').rstrip('.')
        qrows.append((i,float(pkt.time),pkt[IP].src,pkt[IP].dst,pkt[DNS].qr,qname,pkt[DNS].ancount,pkt[DNS].qd.qtype))
for q,cnt in Counter(r[5] for r in qrows).most_common(50): print(cnt,q)
print('\nDNS suspicious rows:')
for r in qrows:
    if any(s in r[5].lower() for s in ['secret','exfil','flag']) or re.search(r'^[A-Za-z0-9+/=_-]{8,}\.', r[5]):
        print(r)
# collect labels not in common domains
labels=[]
for r in qrows:
    q=r[5]
    if q.endswith('exfil-cdn.com') or q.endswith('secret.exfil-cdn.com'):
        labels.append(q)
Path('dumps/dns_qnames.txt').write_text('\n'.join(r[5] for r in qrows))
print('wrote qnames',len(qrows))
