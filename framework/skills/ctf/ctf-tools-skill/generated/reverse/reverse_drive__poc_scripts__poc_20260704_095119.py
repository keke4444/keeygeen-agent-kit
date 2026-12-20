from pathlib import Path
import pefile, capstone

def dis(fn, start, size):
    pe=pefile.PE(fn); base=pe.OPTIONAL_HEADER.ImageBase; data=Path(fn).read_bytes(); off=pe.get_offset_from_rva(start-base)
    md=capstone.Cs(capstone.CS_ARCH_X86, capstone.CS_MODE_64); md.detail=True
    print(f'### {fn} base={base:#x} start={start:#x} off={off:#x}')
    for insn in md.disasm(data[off:off+size], start):
        print(f'{insn.address:016x}: {insn.mnemonic:8} {insn.op_str}')

# driver helper and ioctl dispatch
for st,sz in [(0x140001000,0x220),(0x1400011b0,0x260),(0x140001249,0x170),(0x140001391,0x120)]:
    dis('dumps/Driver_fixed.sys', st, sz)
# link likely main; print around .text entry and call sites to imported DeviceIoControl using objdump-ish full maybe targeted later
pe=pefile.PE('extracted/link.exe')
print('### link imports')
for entry in pe.DIRECTORY_ENTRY_IMPORT:
    for imp in entry.imports:
        if imp.name and imp.name.decode(errors='ignore') in ['DeviceIoControl','CreateFileA','CreateFileW','scanf','printf','puts']:
            print(hex(imp.address), entry.dll, imp.name)
print('entry', hex(pe.OPTIONAL_HEADER.ImageBase+pe.OPTIONAL_HEADER.AddressOfEntryPoint))
