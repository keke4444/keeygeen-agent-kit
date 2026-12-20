# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: reverse_Re_04.Nebula_VM_星云虚拟机
# Source: poc_20260523_104051.py
# Language: python
# Score: 9
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: brute, decode, extract, recover, solve; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
# Curated at: 2026-05-29T16:12:19+08:00
# Digest: 5689dabc1707

from pathlib import Path
import struct,string,subprocess,os
bc=Path('dumps/bytecode.bin').read_bytes()
# opcode semantics from recovered interpreter

def rol8(x,n):
    n &= 7
    return ((x<<n)|(x>>(8-n))) & 0xff if n else x&0xff

# linear disasm from pc 0
pc=0
regs=[0]*8; regs[1]=0xa7
constraints=[]
trace=[]
while pc < len(bc):
    op=bc[pc]
    if op==0xfe:
        trace.append((pc,'ACCEPT'))
        break
    if not (0x11 <= op <= 0x40):
        trace.append((pc,f'BAD {op:02x}'))
        break
    a,b=bc[pc+1],bc[pc+2]
    if op==0x11:
        trace.append((pc,f'load r{a}, in[{b}]'))
        pc+=3
    elif op==0x20:
        trace.append((pc,f'xor r{a}, {b:#x}'))
        pc+=3
    elif op==0x21:
        trace.append((pc,f'add r{a}, {b:#x}'))
        pc+=3
    elif op==0x22:
        trace.append((pc,f'rol r{a}, {b&7}'))
        pc+=3
    elif op==0x23:
        trace.append((pc,f'xor r{a}, r{b}'))
        pc+=3
    elif op==0x30:
        trace.append((pc,f'cmp r{a}, {b:#x}'))
        pc+=3
    elif op==0x31:
        off=struct.unpack_from('<h', bc, pc+1)[0]
        trace.append((pc,f'jtrue {off:+d} -> {pc+3+off:#x}'))
        # follow success path (jump over invalid)
        pc=pc+3+off
    elif op==0x40:
        trace.append((pc,f'mov r{a}, r{b}'))
        pc+=3
    else:
        trace.append((pc,f'invalid opcode {op:02x}'))
        break
Path('dumps/bytecode_disasm.txt').write_text('\n'.join(f'{pc:04x}: {s}' for pc,s in trace))
print('disasm first 80 lines:')
print('\n'.join(Path('dumps/bytecode_disasm.txt').read_text().splitlines()[:80]))

# solve symbolically by recognizing repeated pattern; brute per char while simulating between load/cmp
pass_bytes=[None]*20
regs=[0]*8; regs[1]=0xa7
pc=0
last_load=None
while pc < len(bc):
    op=bc[pc]
    if op==0xfe: break
    a,b=bc[pc+1],bc[pc+2]
    if op==0x11:
        last_load=(a,b,pc)
        # delay assigning until cmp; record current regs snapshot and op sequence
        seq=[(pc,op,a,b)]
        pc+=3
        # collect until cmp
        while bc[pc]!=0x30:
            op2=bc[pc]; a2=bc[pc+1]; b2=bc[pc+2]
            seq.append((pc,op2,a2,b2)); pc+=3
        target=bc[pc+2]; cmpreg=bc[pc+1]
        seq.append((pc,0x30,cmpreg,target)); pc+=3
        # branch should be 31 +1, invalid, mov
        assert bc[pc]==0x31
        pc=pc+3+struct.unpack_from('<h',bc,pc+1)[0]
        # brute char
        idx=b
        found=[]
        for ch in range(256):
            tr=regs.copy()
            for _,oo,aa,bb in seq:
                if oo==0x11: tr[aa]=ch
                elif oo==0x20: tr[aa]=(tr[aa]^bb)&0xff
                elif oo==0x21: tr[aa]=(tr[aa]+bb)&0xff
                elif oo==0x22: tr[aa]=rol8(tr[aa],bb)
                elif oo==0x23: tr[aa]=(tr[aa]^tr[bb])&0xff
                elif oo==0x30: pass
            if tr[cmpreg]==target:
                found.append((ch,tr))
        print('idx',idx,'target',hex(target),'found',[(c,chr(c) if 32<=c<127 else '.') for c,_ in found[:10]],'count',len(found),'prev_r1',hex(regs[1]))
        if len(found)!=1:
            # prefer printable if multiple
            fs=[x for x in found if 32<=x[0]<127]
            print('printable candidates',fs)
            chosen=fs[0] if fs else found[0]
        else:
            chosen=found[0]
        pass_bytes[idx]=chosen[0]
        regs=chosen[1]
        # execute mov success path at pc
        assert bc[pc]==0x40
        regs[bc[pc+1]]=regs[bc[pc+2]]
        pc+=3
    else:
        raise Exception((pc,op))
passcode=bytes(pass_bytes)
print('PASS repr',repr(passcode), 'ascii', passcode.decode('latin1'))
# run binary
r=subprocess.run(['./extracted/nebula_vm'],input=passcode+b'\n',stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
print('RUN OUTPUT:')
print(r.stdout.decode('latin1'))
