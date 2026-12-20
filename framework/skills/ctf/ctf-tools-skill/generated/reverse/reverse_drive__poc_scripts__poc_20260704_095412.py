from pathlib import Path
p=Path('dumps/20260704_095332_python_poc.txt')
lines=p.read_text(errors='ignore').splitlines()
for lo,hi,title in [(0x140001000,0x140001130,'helper'),(0x140001249,0x1400013a0,'222000'),(0x140001391,0x140001490,'222400')]:
    print('##',title)
    c=0
    for line in lines:
        if len(line)>=9 and line[:9].startswith('140001'):
            try: addr=int(line.split(':',1)[0],16)
            except: continue
            if lo<=addr<hi and any(k in line for k in ['cmp','xor','movzx','mov     dword ptr [rsp','mov     byte ptr','lea','call','jge','jne','je ','jmp','inc','add     dword ptr [rsp','test','ret']):
                print(line); c+=1
    print('count',c)
