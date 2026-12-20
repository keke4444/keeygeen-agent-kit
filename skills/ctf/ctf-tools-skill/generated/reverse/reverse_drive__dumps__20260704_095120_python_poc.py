Exit Code: 0

--- STDOUT ---
### dumps/Driver_fixed.sys base=0x140000000 start=0x140001000 off=0x400
0000000140001000: mov      dword ptr [rsp + 0x10], edx
0000000140001004: mov      qword ptr [rsp + 8], rcx
0000000140001009: sub      rsp, 0x48
000000014000100d: mov      r8d, 0x504f4f4c
0000000140001013: mov      edx, 0x100
0000000140001018: xor      ecx, ecx
000000014000101a: call     qword ptr [rip + 0xff0]
0000000140001020: mov      qword ptr [rsp + 0x30], rax
0000000140001025: mov      byte ptr [rsp + 0x20], 0x34
000000014000102a: mov      dword ptr [rsp + 0x28], 0
0000000140001032: jmp      0x14000103e
0000000140001034: mov      eax, dword ptr [rsp + 0x28]
0000000140001038: inc      eax
000000014000103a: mov      dword ptr [rsp + 0x28], eax
000000014000103e: mov      eax, dword ptr [rsp + 0x58]
0000000140001042: cmp      dword ptr [rsp + 0x28], eax
0000000140001046: jge      0x14000107e
0000000140001048: movsxd   rax, dword ptr [rsp + 0x28]
000000014000104d: mov      rcx, qword ptr [rsp + 0x50]
0000000140001052: movzx    eax, byte ptr [rcx + rax]
0000000140001056: mov      byte ptr [rsp + 0x21], al
000000014000105a: movzx    eax, byte ptr [rsp + 0x21]
000000014000105f: movzx    ecx, byte ptr [rsp + 0x20]
0000000140001064: xor      eax, ecx
0000000140001066: movsxd   rcx, dword ptr [rsp + 0x28]
000000014000106b: mov      rdx, qword ptr [rsp + 0x30]
0000000140001070: mov      byte ptr [rdx + rcx], al
0000000140001073: movzx    eax, byte ptr [rsp + 0x21]
0000000140001078: mov      byte ptr [rsp + 0x20], al
000000014000107c: jmp      0x140001034
000000014000107e: mov      dword ptr [rsp + 0x24], 0
0000000140001086: jmp      0x140001092
0000000140001088: mov      eax, dword ptr [rsp + 0x24]
000000014000108c: inc      eax
000000014000108e: mov      dword ptr [rsp + 0x24], eax
0000000140001092: mov      eax, dword ptr [rsp + 0x58]
0000000140001096: cmp      dword ptr [rsp + 0x24], eax
000000014000109a: jge      0x1400010f8
000000014000109c: movsxd   rax, dword ptr [rsp + 0x24]
00000001400010a1: mov      rcx, qword ptr [rsp + 0x30]
00000001400010a6: movzx    eax, byte ptr [rcx + rax]
00000001400010aa: mov      byte ptr [rsp + 0x22], al
00000001400010ae: movzx    eax, byte ptr [rsp + 0x22]
00000001400010b3: movzx    ecx, byte ptr [rsp + 0x20]
00000001400010b8: xor      eax, ecx
00000001400010ba: movsxd   rcx, dword ptr [rsp + 0x24]
00000001400010bf: mov      rdx, qword ptr [rsp + 0x30]
00000001400010c4: mov      byte ptr [rdx + rcx], al
00000001400010c7: movzx    eax, byte ptr [rsp + 0x22]
00000001400010cc: mov      byte ptr [rsp + 0x20], al
00000001400010d0: movsxd   rax, dword ptr [rsp + 0x24]
00000001400010d5: mov      rcx, qword ptr [rsp + 0x30]
00000001400010da: movzx    eax, byte ptr [rcx + rax]
00000001400010de: movsxd   rcx, dword ptr [rsp + 0x24]
00000001400010e3: lea      rdx, [rip + 0x1f16]
00000001400010ea: movzx    ecx, byte ptr [rdx + rcx]
00000001400010ee: cmp      eax, ecx
00000001400010f0: je       0x1400010f6
00000001400010f2: xor      eax, eax
00000001400010f4: jmp      0x1400010fd
00000001400010f6: jmp      0x140001088
00000001400010f8: mov      eax, 1
00000001400010fd: add      rsp, 0x48
0000000140001101: ret      
0000000140001102: int3     
0000000140001103: int3     
0000000140001104: int3     
0000000140001105: int3     
0000000140001106: int3     
0000000140001107: int3     
0000000140001108: int3     
0000000140001109: int3     
000000014000110a: int3     
000000014000110b: int3     
000000014000110c: int3     
000000014000110d: int3     
000000014000110e: int3     
000000014000110f: int3     
0000000140001110: mov      qword ptr [rsp + 0x10], rdx
0000000140001115: mov      qword ptr [rsp + 8], rcx
000000014000111a: sub      rsp, 0x28
000000014000111e: lea      rcx, [rip + 0x62b]
0000000140001125: call     0x140001637
000000014000112a: mov      rax, qword ptr [rsp + 0x38]
000000014000112f: mov      qword ptr [rax + 0x38], 0
0000000140001137: mov      rax, qword ptr [rsp + 0x38]
000000014000113c: mov      qword ptr [rax + 0x38], 0
0000000140001144: xor      edx, edx
0000000140001146: mov      rcx, qword ptr [rsp + 0x38]
000000014000114b: call     qword ptr [rip + 0xec7]
0000000140001151: xor      eax, eax
0000000140001153: add      rsp, 0x28
0000000140001157: ret      
0000000140001158: int3     
0000000140001159: int3     
000000014000115a: int3     
000000014000115b: int3     
000000014000115c: int3     
000000014000115d: int3     
000000014000115e: int3     
000000014000115f: int3     
0000000140001160: mov      qword ptr [rsp + 0x10], rdx
0000000140001165: mov      qword ptr [rsp + 8], rcx
000000014000116a: sub      rsp, 0x28
000000014000116e: lea      rcx, [rip + 0x5cb]
0000000140001175: call     0x140001637
000000014000117a: mov      rax, qword ptr [rsp + 0x38]
000000014000117f: mov      qword ptr [rax + 0x38], 0
0000000140001187: mov      rax, qword ptr [rsp + 0x38]
000000014000118c: mov      qword ptr [rax + 0x38], 0
0000000140001194: xor      edx, edx
0000000140001196: mov      rcx, qword ptr [rsp + 0x38]
000000014000119b: call     qword ptr [rip + 0xe77]
00000001400011a1: xor      eax, eax
00000001400011a3: add      rsp, 0x28
00000001400011a7: ret      
00000001400011a8: int3     
00000001400011a9: int3     
00000001400011aa: int3     
00000001400011ab: int3     
00000001400011ac: int3     
00000001400011ad: int3     
00000001400011ae: int3     
00000001400011af: int3     
00000001400011b0: mov      qword ptr [rsp + 0x10], rdx
00000001400011b5: mov      qword ptr [rsp + 8], rcx
00000001400011ba: push     rsi
00000001400011bb: push     rdi
00000001400011bc: sub      rsp, 0x98
00000001400011c3: mov      rax, qword ptr [rip + 0x1e56]
00000001400011ca: xor      rax, rsp
00000001400011cd: mov      qword ptr [rsp + 0x80], rax
00000001400011d5: mov      dword ptr [rsp + 0x48], 0
00000001400011dd: mov      rcx, qword ptr [rsp + 0xb8]
00000001400011e5: call     0x1400015a0
00000001400011ea: mov      qword ptr [rsp + 0x40], rax
00000001400011ef: mov      rax, qword ptr [rsp + 0x40]
00000001400011f4: mov      eax, dword ptr [rax + 0x18]
00000001400011f7: mov      dword ptr [rsp + 0x38], eax
00000001400011fb: mov      rax, qword ptr [rsp + 0xb8]
0000000140001203: mov      rax, qword ptr [rax + 0x18]
0000000140001207: mov      qword ptr [rsp + 0x30], rax
000000014000120c: mov      rax, qword ptr [rsp + 0x40]
0000000140001211: mov      eax, dword ptr [rax + 0x10]
0000000140001214: mov      dword ptr [rsp + 0x2c], eax
0000000140001218: mov      rax, qword ptr [rsp + 0x40]
000000014000121d: mov      eax, dword ptr [rax + 8]
### dumps/Driver_fixed.sys base=0x140000000 start=0x1400011b0 off=0x5b0
00000001400011b0: mov      qword ptr [rsp + 0x10], rdx
00000001400011b5: mov      qword ptr [rsp + 8], rcx
00000001400011ba: push     rsi
00000001400011bb: push     rdi
00000001400011bc: sub      rsp, 0x98
00000001400011c3: mov      rax, qword ptr [rip + 0x1e56]
00000001400011ca: xor      rax, rsp
00000001400011cd: mov      qword ptr [rsp + 0x80], rax
00000001400011d5: mov      dword ptr [rsp + 0x48], 0
00000001400011dd: mov      rcx, qword ptr [rsp + 0xb8]
00000001400011e5: call     0x1400015a0
00000001400011ea: mov      qword ptr [rsp + 0x40], rax
00000001400011ef: mov      rax, qword ptr [rsp + 0x40]
00000001400011f4: mov      eax, dword ptr [rax + 0x18]
00000001400011f7: mov      dword ptr [rsp + 0x38], eax
00000001400011fb: mov      rax, qword ptr [rsp + 0xb8]
0000000140001203: mov      rax, qword ptr [rax + 0x18]
0000000140001207: mov      qword ptr [rsp + 0x30], rax
000000014000120c: mov      rax, qword ptr [rsp + 0x40]
0000000140001211: mov      eax, dword ptr [rax + 0x10]
0000000140001214: mov      dword ptr [rsp + 0x2c], eax
0000000140001218: mov      rax, qword ptr [rsp + 0x40]
000000014000121d: mov      eax, dword ptr [rax + 8]
0000000140001220: mov      dword ptr [rsp + 0x4c], eax
0000000140001224: mov      eax, dword ptr [rsp + 0x38]
0000000140001228: mov      dword ptr [rsp + 0x28], eax
000000014000122c: cmp      dword ptr [rsp + 0x28], 0x222000
0000000140001234: je       0x140001249
0000000140001236: cmp      dword ptr [rsp + 0x28], 0x222400
000000014000123e: je       0x140001391
0000000140001244: jmp      0x1400013cc
0000000140001249: lea      rcx, [rip + 0x510]
0000000140001250: call     0x140001637
0000000140001255: lea      rax, [rsp + 0x60]
000000014000125a: mov      rdi, rax
000000014000125d: xor      eax, eax
000000014000125f: mov      ecx, 0x20
0000000140001264: rep stosb byte ptr [rdi], al
0000000140001266: mov      rax, qword ptr [rsp + 0x30]
000000014000126b: mov      qword ptr [rsp + 0x50], rax
0000000140001270: mov      dword ptr [rsp + 0x24], 0
0000000140001278: jmp      0x140001284
000000014000127a: mov      eax, dword ptr [rsp + 0x24]
000000014000127e: inc      eax
0000000140001280: mov      dword ptr [rsp + 0x24], eax
0000000140001284: mov      eax, dword ptr [rsp + 0x2c]
0000000140001288: cmp      dword ptr [rsp + 0x24], eax
000000014000128c: jae      0x1400012a7
000000014000128e: movsxd   rax, dword ptr [rsp + 0x24]
0000000140001293: movsxd   rcx, dword ptr [rsp + 0x24]
0000000140001298: mov      rdx, qword ptr [rsp + 0x50]
000000014000129d: movzx    eax, byte ptr [rdx + rax]
00000001400012a1: mov      byte ptr [rsp + rcx + 0x60], al
00000001400012a5: jmp      0x14000127a
00000001400012a7: mov      dword ptr [rsp + 0x20], 1
00000001400012af: jmp      0x1400012bb
00000001400012b1: mov      eax, dword ptr [rsp + 0x20]
00000001400012b5: inc      eax
00000001400012b7: mov      dword ptr [rsp + 0x20], eax
00000001400012bb: cmp      dword ptr [rsp + 0x20], 0x20
00000001400012c0: jge      0x140001318
00000001400012c2: mov      eax, dword ptr [rsp + 0x20]
00000001400012c6: dec      eax
00000001400012c8: cdqe     
00000001400012ca: mov      qword ptr [rsp + 0x58], rax
00000001400012cf: mov      ecx, dword ptr [rsp + 0x20]
00000001400012d3: dec      ecx
00000001400012d5: movsxd   rcx, ecx
00000001400012d8: movzx    ecx, byte ptr [rsp + rcx + 0x60]
00000001400012dd: xor      edx, edx
00000001400012df: mov      eax, ecx
00000001400012e1: mov      ecx, 0x12
00000001400012e6: div      ecx
00000001400012e8: mov      eax, edx
00000001400012ea: movsxd   rcx, dword ptr [rsp + 0x20]
00000001400012ef: movzx    ecx, byte ptr [rsp + rcx + 0x60]
00000001400012f4: lea      eax, [rax + rcx + 5]
00000001400012f8: xor      eax, 0x34
00000001400012fb: mov      rcx, qword ptr [rsp + 0x58]
0000000140001300: movzx    ecx, byte ptr [rsp + rcx + 0x60]
0000000140001305: xor      ecx, eax
0000000140001307: mov      eax, ecx
0000000140001309: mov      ecx, dword ptr [rsp + 0x20]
000000014000130d: dec      ecx
000000014000130f: movsxd   rcx, ecx
0000000140001312: mov      byte ptr [rsp + rcx + 0x60], al
0000000140001316: jmp      0x1400012b1
0000000140001318: mov      edx, 0x20
000000014000131d: lea      rcx, [rsp + 0x60]
0000000140001322: call     0x140001000
0000000140001327: test     eax, eax
0000000140001329: je       0x14000135f
000000014000132b: lea      rax, [rip + 0x43e]
0000000140001332: mov      rdi, qword ptr [rsp + 0x30]
0000000140001337: mov      rsi, rax
000000014000133a: mov      ecx, 0x12
000000014000133f: rep movsb byte ptr [rdi], byte ptr [rsi]
0000000140001341: mov      rax, qword ptr [rsp + 0xb8]
0000000140001349: mov      qword ptr [rax + 0x38], 0x12
0000000140001351: lea      rcx, [rip + 0x438]
0000000140001358: call     0x140001637
000000014000135d: jmp      0x140001391
000000014000135f: lea      rax, [rip + 0x43a]
0000000140001366: mov      rdi, qword ptr [rsp + 0x30]
000000014000136b: mov      rsi, rax
000000014000136e: mov      ecx, 6
0000000140001373: rep movsb byte ptr [rdi], byte ptr [rsi]
0000000140001375: mov      rax, qword ptr [rsp + 0xb8]
000000014000137d: mov      qword ptr [rax + 0x38], 6
0000000140001385: lea      rcx, [rip + 0x424]
000000014000138c: call     0x140001637
0000000140001391: mov      edx, dword ptr [rsp + 0x2c]
0000000140001395: lea      rcx, [rip + 0x424]
000000014000139c: call     0x140001637
00000001400013a1: mov      edx, 0x222400
00000001400013a6: lea      rcx, [rip + 0x443]
00000001400013ad: call     0x140001637
00000001400013b2: mov      rcx, qword ptr [rsp + 0x30]
00000001400013b7: call     0x140001637
00000001400013bc: mov      rax, qword ptr [rsp + 0xb8]
00000001400013c4: mov      qword ptr [rax + 0x38], 0
00000001400013cc: mov      rax, qword ptr [rsp + 0xb8]
00000001400013d4: mov      qword ptr [rax + 0x38], 0x41
00000001400013dc: xor      edx, edx
00000001400013de: mov      rcx, qword ptr [rsp + 0xb8]
00000001400013e6: call     qword ptr [rip + 0xc2c]
00000001400013ec: xor      eax, eax
00000001400013ee: mov      rcx, qword ptr [rsp + 0x80]
00000001400013f6: xor      rcx, rsp
00000001400013f9: call     0x140001610
00000001400013fe: add      rsp, 0x98
0000000140001405: pop      rdi
0000000140001406: pop      rsi
0000000140001407: ret      
0000000140001408: int3     
0000000140001409: int3     
000000014000140a: int3     
000000014000140b: int3     
000000014000140c: int3     
000000014000140d: int3     
000000014000140e: int3     
000000014000140f: int3     
### dumps/Driver_fixed.sys base=0x140000000 start=0x140001249 off=0x649
0000000140001249: lea      rcx, [rip + 0x510]
0000000140001250: call     0x140001637
0000000140001255: lea      rax, [rsp + 0x60]
000000014000125a: mov      rdi, rax
000000014000125d: xor      eax, eax
000000014000125f: mov      ecx, 0x20
0000000140001264: rep stosb byte ptr [rdi], al
0000000140001266: mov      rax, qword ptr [rsp + 0x30]
000000014000126b: mov      qword ptr [rsp + 0x50], rax
0000000140001270: mov      dword ptr [rsp + 0x24], 0
0000000140001278: jmp      0x140001284
000000014000127a: mov      eax, dword ptr [rsp + 0x24]
000000014000127e: inc      eax
0000000140001280: mov      dword ptr [rsp + 0x24], eax
0000000140001284: mov      eax, dword ptr [rsp + 0x2c]
0000000140001288: cmp      dword ptr [rsp + 0x24], eax
000000014000128c: jae      0x1400012a7
000000014000128e: movsxd   rax, dword ptr [rsp + 0x24]
0000000140001293: movsxd   rcx, dword ptr [rsp + 0x24]
0000000140001298: mov      rdx, qword ptr [rsp + 0x50]
000000014000129d: movzx    eax, byte ptr [rdx + rax]
00000001400012a1: mov      byte ptr [rsp + rcx + 0x60], al
00000001400012a5: jmp      0x14000127a
00000001400012a7: mov      dword ptr [rsp + 0x20], 1
00000001400012af: jmp      0x1400012bb
00000001400012b1: mov      eax, dword ptr [rsp + 0x20]
00000001400012b5: inc      eax
00000001400012b7: mov      dword ptr [rsp + 0x20], eax
00000001400012bb: cmp      dword ptr [rsp + 0x20], 0x20
00000001400012c0: jge      0x140001318
00000001400012c2: mov      eax, dword ptr [rsp + 0x20]
00000001400012c6: dec      eax
00000001400012c8: cdqe     
00000001400012ca: mov      qword ptr [rsp + 0x58], rax
00000001400012cf: mov      ecx, dword ptr [rsp + 0x20]
00000001400012d3: dec      ecx
00000001400012d5: movsxd   rcx, ecx
00000001400012d8: movzx    ecx, byte ptr [rsp + rcx + 0x60]
00000001400012dd: xor      edx, edx
00000001400012df: mov      eax, ecx
00000001400012e1: mov      ecx, 0x12
00000001400012e6: div      ecx
00000001400012e8: mov      eax, edx
00000001400012ea: movsxd   rcx, dword ptr [rsp + 0x20]
00000001400012ef: movzx    ecx, byte ptr [rsp + rcx + 0x60]
00000001400012f4: lea      eax, [rax + rcx + 5]
00000001400012f8: xor      eax, 0x34
00000001400012fb: mov      rcx, qword ptr [rsp + 0x58]
0000000140001300: movzx    ecx, byte ptr [rsp + rcx + 0x60]
0000000140001305: xor      ecx, eax
0000000140001307: mov      eax, ecx
0000000140001309: mov      ecx, dword ptr [rsp + 0x20]
000000014000130d: dec      ecx
000000014000130f: movsxd   rcx, ecx
0000000140001312: mov      byte ptr [rsp + rcx + 0x60], al
0000000140001316: jmp      0x1400012b1
0000000140001318: mov      edx, 0x20
000000014000131d: lea      rcx, [rsp + 0x60]
0000000140001322: call     0x140001000
0000000140001327: test     eax, eax
0000000140001329: je       0x14000135f
000000014000132b: lea      rax, [rip + 0x43e]
0000000140001332: mov      rdi, qword ptr [rsp + 0x30]
0000000140001337: mov      rsi, rax
000000014000133a: mov      ecx, 0x12
000000014000133f: rep movsb byte ptr [rdi], byte ptr [rsi]
0000000140001341: mov      rax, qword ptr [rsp + 0xb8]
0000000140001349: mov      qword ptr [rax + 0x38], 0x12
0000000140001351: lea      rcx, [rip + 0x438]
0000000140001358: call     0x140001637
000000014000135d: jmp      0x140001391
000000014000135f: lea      rax, [rip + 0x43a]
0000000140001366: mov      rdi, qword ptr [rsp + 0x30]
000000014000136b: mov      rsi, rax
000000014000136e: mov      ecx, 6
0000000140001373: rep movsb byte ptr [rdi], byte ptr [rsi]
0000000140001375: mov      rax, qword ptr [rsp + 0xb8]
000000014000137d: mov      qword ptr [rax + 0x38], 6
0000000140001385: lea      rcx, [rip + 0x424]
000000014000138c: call     0x140001637
0000000140001391: mov      edx, dword ptr [rsp + 0x2c]
0000000140001395: lea      rcx, [rip + 0x424]
000000014000139c: call     0x140001637
00000001400013a1: mov      edx, 0x222400
00000001400013a6: lea      rcx, [rip + 0x443]
00000001400013ad: call     0x140001637
00000001400013b2: mov      rcx, qword ptr [rsp + 0x30]
### dumps/Driver_fixed.sys base=0x140000000 start=0x140001391 off=0x791
0000000140001391: mov      edx, dword ptr [rsp + 0x2c]
0000000140001395: lea      rcx, [rip + 0x424]
000000014000139c: call     0x140001637
00000001400013a1: mov      edx, 0x222400
00000001400013a6: lea      rcx, [rip + 0x443]
00000001400013ad: call     0x140001637
00000001400013b2: mov      rcx, qword ptr [rsp + 0x30]
00000001400013b7: call     0x140001637
00000001400013bc: mov      rax, qword ptr [rsp + 0xb8]
00000001400013c4: mov      qword ptr [rax + 0x38], 0
00000001400013cc: mov      rax, qword ptr [rsp + 0xb8]
00000001400013d4: mov      qword ptr [rax + 0x38], 0x41
00000001400013dc: xor      edx, edx
00000001400013de: mov      rcx, qword ptr [rsp + 0xb8]
00000001400013e6: call     qword ptr [rip + 0xc2c]
00000001400013ec: xor      eax, eax
00000001400013ee: mov      rcx, qword ptr [rsp + 0x80]
00000001400013f6: xor      rcx, rsp
00000001400013f9: call     0x140001610
00000001400013fe: add      rsp, 0x98
0000000140001405: pop      rdi
0000000140001406: pop      rsi
0000000140001407: ret      
0000000140001408: int3     
0000000140001409: int3     
000000014000140a: int3     
000000014000140b: int3     
000000014000140c: int3     
000000014000140d: int3     
000000014000140e: int3     
000000014000140f: int3     
0000000140001410: mov      qword ptr [rsp + 0x10], rdx
0000000140001415: mov      qword ptr [rsp + 8], rcx
000000014000141a: sub      rsp, 0x78
000000014000141e: mov      rax, qword ptr [rsp + 0x80]
0000000140001426: lea      rcx, [rip + 0x123]
000000014000142d: mov      qword ptr [rax + 0x68], rcx
0000000140001431: lea      rdx, [rip + 0x3c8]
0000000140001438: lea      rcx, [rsp + 0x50]
000000014000143d: call     qword ptr [rip + 0xbbd]
0000000140001443: lea      rdx, [rip + 0x2c6]
000000014000144a: lea      rcx, [rsp + 0x60]
000000014000144f: call     qword ptr [rip + 0xbab]
0000000140001455: lea      rax, [rsp + 0x48]
000000014000145a: mov      qword ptr [rsp + 0x30], rax
000000014000145f: mov      byte ptr [rsp + 0x28], 1
0000000140001464: mov      dword ptr [rsp + 0x20], 0x100
000000014000146c: mov      r9d, 0x22
0000000140001472: lea      r8, [rsp + 0x50]
0000000140001477: xor      edx, edx
0000000140001479: mov      rcx, qword ptr [rsp + 0x80]
0000000140001481: call     qword ptr [rip + 0xb99]
0000000140001487: mov      dword ptr [rsp + 0x40], eax
000000014000148b: cmp      dword ptr [rsp + 0x40], 0
0000000140001490: jge      0x1400014a7
0000000140001492: lea      rcx, [rip + 0x397]
0000000140001499: call     0x140001637
000000014000149e: mov      eax, dword ptr [rsp + 0x40]
00000001400014a2: jmp      0x14000154b
00000001400014a7: lea      rdx, [rsp + 0x50]
00000001400014ac: lea      rcx, [rsp + 0x60]
### link imports
0x1401af000 b'KERNEL32.dll' b'CreateFileA'
0x1401af010 b'KERNEL32.dll' b'DeviceIoControl'
0x1401af018 b'KERNEL32.dll' b'CreateFileW'
entry 0x140077238

--- STDERR ---

