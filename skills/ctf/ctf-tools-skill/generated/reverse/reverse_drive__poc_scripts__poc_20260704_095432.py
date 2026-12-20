from pathlib import Path
import pefile, capstone
fn='dumps/Driver_fixed.sys'; pe=pefile.PE(fn); base=pe.OPTIONAL_HEADER.ImageBase; data=Path(fn).read_bytes(); md=capstone.Cs(capstone.CS_ARCH_X86, capstone.CS_MODE_64)
start=0x140001000; off=pe.get_offset_from_rva(start-base)
for insn in md.disasm(data[off:off+0x110], start):
    print(f'{insn.address:08x}: {insn.mnemonic:7} {insn.op_str}')