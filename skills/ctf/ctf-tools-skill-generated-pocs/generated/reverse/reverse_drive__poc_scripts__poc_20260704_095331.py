from pathlib import Path
import pefile, capstone, re, struct, binascii

fn='dumps/Driver_fixed.sys'
pe=pefile.PE(fn); base=pe.OPTIONAL_HEADER.ImageBase; data=Path(fn).read_bytes()
md=capstone.Cs(capstone.CS_ARCH_X86, capstone.CS_MODE_64); md.detail=True

def insns(start,size):
    off=pe.get_offset_from_rva(start-base)
    return list(md.disasm(data[off:off+size], start))

for start,size,name in [(0x140001000,0x130,'helper'),(0x140001249,0x160,'branch_222000'),(0x140001391,0x100,'branch_222400')]:
    print('\n##', name)
    for i in insns(start,size):
        if i.address in range(start,start+size):
            print(f'{i.address:08x}: {i.mnemonic:7} {i.op_str}')

# dump table and common dec transforms
va=0x140003000; off=pe.get_offset_from_rva(va-base); tab=data[off:off+0x80]
print('\n## table')
print(binascii.hexlify(tab).decode())
for key in [0x34,0x44,0x66,0x52]:
    dec=bytes([x^key for x in tab])
    print('xor',hex(key), ''.join(chr(c) if 32<=c<127 else '.' for c in dec[:80]))
