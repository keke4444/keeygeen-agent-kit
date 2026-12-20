from pathlib import Path
import pefile, binascii, itertools, string
# table first 32 bytes from fixed driver
pe=pefile.PE('dumps/Driver_fixed.sys'); base=pe.OPTIONAL_HEADER.ImageBase; data=Path('dumps/Driver_fixed.sys').read_bytes(); off=pe.get_offset_from_rva(0x140003000-base)
tab=data[off:off+32]
print('table32', tab.hex())

# invert helper: given final o=tab, find transformed buffer t length 32.
# a[0]=t0^0x34; a[i]=ti^t[i-1]
# o[0]=a0^t31; o[i]=a[i]^a[i-1]
# For guess t31, derive a then t, require t31 matches.
solutions=[]
for last in range(256):
    a=[0]*32
    a[0]=tab[0]^last
    for i in range(1,32):
        a[i]=tab[i]^a[i-1]
    t=[0]*32
    t[0]=a[0]^0x34
    for i in range(1,32):
        t[i]=a[i]^t[i-1]
    if t[31]==last:
        solutions.append(bytes(t))
print('helper inverse solutions', len(solutions))
for idx,t in enumerate(solutions[:10]):
    print('t',idx,t.hex(), ''.join(chr(c) if 32<=c<127 else '.' for c in t))

# invert branch preproc: t[i-1] = b[i-1] ^ (((b[i-1] % 0x12) + b[i] + 5) ^ 0x34) for i=1..31; t31=b31
# Backward unique for each next byte? b31=t31, then solve b30..b0.
for t in solutions:
    b=[0]*32
    b[31]=t[31]
    ok=True
    for j in range(30,-1,-1):
        candidates=[]
        for x in range(256):
            val = x ^ (((x % 0x12) + b[j+1] + 5) ^ 0x34)
            if (val & 0xff)==t[j]:
                candidates.append(x)
        # prefer printable? record branches
        if len(candidates)!=1:
            print('nonunique at',j,len(candidates),candidates[:20])
        if not candidates:
            ok=False; break
        # branch search if needed; for now pick printable candidate if exists
        pr=[x for x in candidates if 32<=x<127]
        b[j]=(pr or candidates)[0]
    if ok:
        bb=bytes(b)
        print('input candidate:', bb, bb.hex())
        print('ascii:', ''.join(chr(c) if 32<=c<127 else '.' for c in bb))
        print('as flag?', bb.decode('latin1', errors='replace'))
