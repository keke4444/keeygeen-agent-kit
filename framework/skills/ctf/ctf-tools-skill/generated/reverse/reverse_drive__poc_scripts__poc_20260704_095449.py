from pathlib import Path
import pefile, capstone
fn='dumps/Driver_fixed.sys'; pe=pefile.PE(fn); base=pe.OPTIONAL_HEADER.ImageBase; data=Path(fn).read_bytes(); md=capstone.Cs(capstone.CS_ARCH_X86, capstone.CS_MODE_64)
for start,size,title in [(0x140001249,0x150,'222000 full'),(0x140001426,0x100,'link-like function?')]:
    print('##',title)
    off=pe.get_offset_from_rva(start-base)
    for insn in md.disasm(data[off:off+size], start):
        print(f'{insn.address:08x}: {insn.mnemonic:7} {insn.op_str}')