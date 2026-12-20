Exit Code: 0

--- STDOUT ---
## helper
140001000: mov     dword ptr [rsp + 0x10], edx
140001004: mov     qword ptr [rsp + 8], rcx
140001009: sub     rsp, 0x48
14000100d: mov     r8d, 0x504f4f4c
140001013: mov     edx, 0x100
140001018: xor     ecx, ecx
14000101a: call    qword ptr [rip + 0xff0]
140001020: mov     qword ptr [rsp + 0x30], rax
140001025: mov     byte ptr [rsp + 0x20], 0x34
14000102a: mov     dword ptr [rsp + 0x28], 0
140001032: jmp     0x14000103e
140001034: mov     eax, dword ptr [rsp + 0x28]
140001038: inc     eax
14000103a: mov     dword ptr [rsp + 0x28], eax
14000103e: mov     eax, dword ptr [rsp + 0x58]
140001042: cmp     dword ptr [rsp + 0x28], eax
140001046: jge     0x14000107e
140001048: movsxd  rax, dword ptr [rsp + 0x28]
14000104d: mov     rcx, qword ptr [rsp + 0x50]
140001052: movzx   eax, byte ptr [rcx + rax]
140001056: mov     byte ptr [rsp + 0x21], al
14000105a: movzx   eax, byte ptr [rsp + 0x21]
14000105f: movzx   ecx, byte ptr [rsp + 0x20]
140001064: xor     eax, ecx
140001066: movsxd  rcx, dword ptr [rsp + 0x28]
14000106b: mov     rdx, qword ptr [rsp + 0x30]
140001070: mov     byte ptr [rdx + rcx], al
140001073: movzx   eax, byte ptr [rsp + 0x21]
140001078: mov     byte ptr [rsp + 0x20], al
14000107c: jmp     0x140001034
14000107e: mov     dword ptr [rsp + 0x24], 0
140001086: jmp     0x140001092
140001088: mov     eax, dword ptr [rsp + 0x24]
14000108c: inc     eax
14000108e: mov     dword ptr [rsp + 0x24], eax
140001092: mov     eax, dword ptr [rsp + 0x58]
140001096: cmp     dword ptr [rsp + 0x24], eax
14000109a: jge     0x1400010f8
14000109c: movsxd  rax, dword ptr [rsp + 0x24]
1400010a1: mov     rcx, qword ptr [rsp + 0x30]
1400010a6: movzx   eax, byte ptr [rcx + rax]
1400010aa: mov     byte ptr [rsp + 0x22], al
1400010ae: movzx   eax, byte ptr [rsp + 0x22]
1400010b3: movzx   ecx, byte ptr [rsp + 0x20]
1400010b8: xor     eax, ecx
1400010ba: movsxd  rcx, dword ptr [rsp + 0x24]
1400010bf: mov     rdx, qword ptr [rsp + 0x30]
1400010c4: mov     byte ptr [rdx + rcx], al
1400010c7: movzx   eax, byte ptr [rsp + 0x22]
1400010cc: mov     byte ptr [rsp + 0x20], al
1400010d0: movsxd  rax, dword ptr [rsp + 0x24]
1400010d5: mov     rcx, qword ptr [rsp + 0x30]
1400010da: movzx   eax, byte ptr [rcx + rax]
1400010de: movsxd  rcx, dword ptr [rsp + 0x24]
1400010e3: lea     rdx, [rip + 0x1f16]
1400010ea: movzx   ecx, byte ptr [rdx + rcx]
1400010ee: cmp     eax, ecx
1400010f0: je      0x1400010f6
1400010f2: xor     eax, eax
1400010f4: jmp     0x1400010fd
1400010f6: jmp     0x140001088
1400010f8: mov     eax, 1
1400010fd: add     rsp, 0x48
140001101: ret     
140001102: int3    
140001103: int3    
140001104: int3    
140001105: int3    
140001106: int3    
140001107: int3    
140001108: int3    
140001109: int3    
14000110a: int3    
14000110b: int3    
14000110c: int3    
14000110d: int3    
14000110e: int3    
14000110f: int3    
140001110: mov     qword ptr [rsp + 0x10], rdx
140001115: mov     qword ptr [rsp + 8], rcx
14000111a: sub     rsp, 0x28
14000111e: lea     rcx, [rip + 0x62b]
140001125: call    0x140001637
14000112a: mov     rax, qword ptr [rsp + 0x38]

## branch_222000
140001249: lea     rcx, [rip + 0x510]
140001250: call    0x140001637
140001255: lea     rax, [rsp + 0x60]
14000125a: mov     rdi, rax
14000125d: xor     eax, eax
14000125f: mov     ecx, 0x20
140001264: rep stosb byte ptr [rdi], al
140001266: mov     rax, qword ptr [rsp + 0x30]
14000126b: mov     qword ptr [rsp + 0x50], rax
140001270: mov     dword ptr [rsp + 0x24], 0
140001278: jmp     0x140001284
14000127a: mov     eax, dword ptr [rsp + 0x24]
14000127e: inc     eax
140001280: mov     dword ptr [rsp + 0x24], eax
140001284: mov     eax, dword ptr [rsp + 0x2c]
140001288: cmp     dword ptr [rsp + 0x24], eax
14000128c: jae     0x1400012a7
14000128e: movsxd  rax, dword ptr [rsp + 0x24]
140001293: movsxd  rcx, dword ptr [rsp + 0x24]
140001298: mov     rdx, qword ptr [rsp + 0x50]
14000129d: movzx   eax, byte ptr [rdx + rax]
1400012a1: mov     byte ptr [rsp + rcx + 0x60], al
1400012a5: jmp     0x14000127a
1400012a7: mov     dword ptr [rsp + 0x20], 1
1400012af: jmp     0x1400012bb
1400012b1: mov     eax, dword ptr [rsp + 0x20]
1400012b5: inc     eax
1400012b7: mov     dword ptr [rsp + 0x20], eax
1400012bb: cmp     dword ptr [rsp + 0x20], 0x20
1400012c0: jge     0x140001318
1400012c2: mov     eax, dword ptr [rsp + 0x20]
1400012c6: dec     eax
1400012c8: cdqe    
1400012ca: mov     qword ptr [rsp + 0x58], rax
1400012cf: mov     ecx, dword ptr [rsp + 0x20]
1400012d3: dec     ecx
1400012d5: movsxd  rcx, ecx
1400012d8: movzx   ecx, byte ptr [rsp + rcx + 0x60]
1400012dd: xor     edx, edx
1400012df: mov     eax, ecx
1400012e1: mov     ecx, 0x12
1400012e6: div     ecx
1400012e8: mov     eax, edx
1400012ea: movsxd  rcx, dword ptr [rsp + 0x20]
1400012ef: movzx   ecx, byte ptr [rsp + rcx + 0x60]
1400012f4: lea     eax, [rax + rcx + 5]
1400012f8: xor     eax, 0x34
1400012fb: mov     rcx, qword ptr [rsp + 0x58]
140001300: movzx   ecx, byte ptr [rsp + rcx + 0x60]
140001305: xor     ecx, eax
140001307: mov     eax, ecx
140001309: mov     ecx, dword ptr [rsp + 0x20]
14000130d: dec     ecx
14000130f: movsxd  rcx, ecx
140001312: mov     byte ptr [rsp + rcx + 0x60], al
140001316: jmp     0x1400012b1
140001318: mov     edx, 0x20
14000131d: lea     rcx, [rsp + 0x60]
140001322: call    0x140001000
140001327: test    eax, eax
140001329: je      0x14000135f
14000132b: lea     rax, [rip + 0x43e]
140001332: mov     rdi, qword ptr [rsp + 0x30]
140001337: mov     rsi, rax
14000133a: mov     ecx, 0x12
14000133f: rep movsb byte ptr [rdi], byte ptr [rsi]
140001341: mov     rax, qword ptr [rsp + 0xb8]
140001349: mov     qword ptr [rax + 0x38], 0x12
140001351: lea     rcx, [rip + 0x438]
140001358: call    0x140001637
14000135d: jmp     0x140001391
14000135f: lea     rax, [rip + 0x43a]
140001366: mov     rdi, qword ptr [rsp + 0x30]
14000136b: mov     rsi, rax
14000136e: mov     ecx, 6
140001373: rep movsb byte ptr [rdi], byte ptr [rsi]
140001375: mov     rax, qword ptr [rsp + 0xb8]
14000137d: mov     qword ptr [rax + 0x38], 6
140001385: lea     rcx, [rip + 0x424]
14000138c: call    0x140001637
140001391: mov     edx, dword ptr [rsp + 0x2c]
140001395: lea     rcx, [rip + 0x424]
14000139c: call    0x140001637
1400013a1: mov     edx, 0x222400

## branch_222400
140001391: mov     edx, dword ptr [rsp + 0x2c]
140001395: lea     rcx, [rip + 0x424]
14000139c: call    0x140001637
1400013a1: mov     edx, 0x222400
1400013a6: lea     rcx, [rip + 0x443]
1400013ad: call    0x140001637
1400013b2: mov     rcx, qword ptr [rsp + 0x30]
1400013b7: call    0x140001637
1400013bc: mov     rax, qword ptr [rsp + 0xb8]
1400013c4: mov     qword ptr [rax + 0x38], 0
1400013cc: mov     rax, qword ptr [rsp + 0xb8]
1400013d4: mov     qword ptr [rax + 0x38], 0x41
1400013dc: xor     edx, edx
1400013de: mov     rcx, qword ptr [rsp + 0xb8]
1400013e6: call    qword ptr [rip + 0xc2c]
1400013ec: xor     eax, eax
1400013ee: mov     rcx, qword ptr [rsp + 0x80]
1400013f6: xor     rcx, rsp
1400013f9: call    0x140001610
1400013fe: add     rsp, 0x98
140001405: pop     rdi
140001406: pop     rsi
140001407: ret     
140001408: int3    
140001409: int3    
14000140a: int3    
14000140b: int3    
14000140c: int3    
14000140d: int3    
14000140e: int3    
14000140f: int3    
140001410: mov     qword ptr [rsp + 0x10], rdx
140001415: mov     qword ptr [rsp + 8], rcx
14000141a: sub     rsp, 0x78
14000141e: mov     rax, qword ptr [rsp + 0x80]
140001426: lea     rcx, [rip + 0x123]
14000142d: mov     qword ptr [rax + 0x68], rcx
140001431: lea     rdx, [rip + 0x3c8]
140001438: lea     rcx, [rsp + 0x50]
14000143d: call    qword ptr [rip + 0xbbd]
140001443: lea     rdx, [rip + 0x2c6]
14000144a: lea     rcx, [rsp + 0x60]
14000144f: call    qword ptr [rip + 0xbab]
140001455: lea     rax, [rsp + 0x48]
14000145a: mov     qword ptr [rsp + 0x30], rax
14000145f: mov     byte ptr [rsp + 0x28], 1
140001464: mov     dword ptr [rsp + 0x20], 0x100
14000146c: mov     r9d, 0x22
140001472: lea     r8, [rsp + 0x50]
140001477: xor     edx, edx
140001479: mov     rcx, qword ptr [rsp + 0x80]
140001481: call    qword ptr [rip + 0xb99]
140001487: mov     dword ptr [rsp + 0x40], eax
14000148b: cmp     dword ptr [rsp + 0x40], 0

## table
660a09e0e2e3cb0914150c38011f0542716e567a0020e4bfe6cd28302c75a03a32a2df2d992b0000cd5d20d266d4ffff0000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000
xor 0x34 R>=....= !8.5+1vEZbN4........A........44.i..R...44444444444444444444444444444444
xor 0x44 "NM....MPQH|E[A.5*.>Dd....lth1.~v..i.oDD..d."...DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD
xor 0x66 .lo....orsj^gyc$..0.fF....NVJ..\T..K.Mff.;F.....ffffffffffffffffffffffffffffffff
xor 0x52 4X[....[FG^jSMW.#<.(Rr....zb~'.h`....yRR..r.4...RRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRR

--- STDERR ---

