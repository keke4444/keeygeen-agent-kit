from pathlib import Path
import pefile,string
pe=pefile.PE('dumps/Driver_fixed.sys'); base=pe.OPTIONAL_HEADER.ImageBase; data=Path('dumps/Driver_fixed.sys').read_bytes(); off=pe.get_offset_from_rva(0x140003000-base)
tab=data[off:off+32]
# invert helper
sol=[]
for last in range(256):
    a=[0]*32; a[0]=tab[0]^last
    for i in range(1,32): a[i]=tab[i]^a[i-1]
    t=[0]*32; t[0]=a[0]^0x34
    for i in range(1,32): t[i]=a[i]^t[i-1]
    if t[31]==last: sol.append(bytes(t))
t=sol[0]
print('t=',t.hex())
print('t_ascii=' + ''.join(chr(c) if 32<=c<127 else '.' for c in t))

allowed=set(range(32,127))
# likely flag chars broader
flagchars=set(map(ord,string.ascii_letters+string.digits+'_{}-!@#$%^&*()+[]=;:,.<>?/'))

def candidates_for(tj,nextb):
    return [x for x in range(256) if (x ^ ((((x % 0x12) + nextb + 5) & 0xffffffff) ^ 0x34)) & 0xff == tj]

states=[(31, [t[31]])] # list is suffix b[j..31]? currently b31
for j in range(30,-1,-1):
    new=[]
    for _, suffix in states:
        nextb=suffix[0]
        cands=candidates_for(t[j], nextb)
        # prioritize printable; if current position matches known flag prefix enforce
        for x in cands:
            if x not in allowed: continue
            # enforce flag{ prefix at positions 0..4 when known
            pos=j
            pref=b'flag{'
            if pos < len(pref) and x != pref[pos]:
                continue
            new.append((j, [x]+suffix))
    states=new
    print('pos',j,'states',len(states))
    if len(states)>200000:
        states=states[:200000]
print('total',len(states))
for _, arr in states[:50]:
    b=bytes(arr)
    print(repr(b), b.decode('latin1'))

# If enforcing flag prefix killed, rerun printable only but summarize count and endings
if not states:
    states=[(31,[t[31]])]
    for j in range(30,-1,-1):
        new=[]
        for _,suffix in states:
            for x in candidates_for(t[j], suffix[0]):
                if x in allowed:
                    new.append((j,[x]+suffix))
        states=new[:500000]
        print('plain pos',j,'states',len(states))
    print('plain total',len(states))
    for _,arr in states[:100]:
        b=bytes(arr); s=b.decode('latin1')
        if 'flag' in s.lower() or s.startswith(('f','F')) or s.endswith('}'):
            print('hit',repr(b),s)
    print('first 20')
    for _,arr in states[:20]: print(bytes(arr).decode('latin1'))