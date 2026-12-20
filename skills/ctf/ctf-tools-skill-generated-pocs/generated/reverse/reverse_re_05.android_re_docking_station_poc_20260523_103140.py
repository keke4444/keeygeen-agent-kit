# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: reverse_Re_05.Android_Re_Docking_Station
# Source: poc_20260523_103140.py
# Language: python
# Score: 6
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: decode, unpack; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
# Curated at: 2026-05-29T16:24:01+08:00
# Digest: 124eb8a62eeb

import struct, re, os
p='dumps/apk_unzip/classes4.dex'
data=open(p,'rb').read()
U=lambda off: struct.unpack_from('<I',data,off)[0]
H=lambda off: struct.unpack_from('<H',data,off)[0]
B=lambda off: data[off]
def uleb(off):
    res=0; shift=0; start=off
    while True:
        b=data[off]; off+=1; res|=(b&0x7f)<<shift
        if b<0x80: break
        shift+=7
    return res,off
string_ids_size=U(0x38); string_ids_off=U(0x3c)
type_ids_size=U(0x40); type_ids_off=U(0x44)
proto_ids_size=U(0x48); proto_ids_off=U(0x4c)
field_ids_size=U(0x50); field_ids_off=U(0x54)
method_ids_size=U(0x58); method_ids_off=U(0x5c)
class_defs_size=U(0x60); class_defs_off=U(0x64)
strings=[]
for i in range(string_ids_size):
    off=U(string_ids_off+4*i); ln, pos=uleb(off); end=data.find(b'\0',pos); strings.append(data[pos:end].decode('utf-8','replace'))
types=[strings[U(type_ids_off+4*i)] for i in range(type_ids_size)]
protos=[]
for i in range(proto_ids_size):
    shorty_idx=U(proto_ids_off+12*i); ret_idx=U(proto_ids_off+12*i+4); params_off=U(proto_ids_off+12*i+8)
    params=[]
    if params_off:
        sz=U(params_off)
        params=[types[H(params_off+4+2*j)] for j in range(sz)]
    protos.append((strings[shorty_idx], types[ret_idx], params))
methods=[]
for i in range(method_ids_size):
    class_idx=H(method_ids_off+8*i); proto_idx=H(method_ids_off+8*i+2); name_idx=U(method_ids_off+8*i+4)
    methods.append((types[class_idx], strings[name_idx], protos[proto_idx]))
fields=[]
for i in range(field_ids_size):
    class_idx=H(field_ids_off+8*i); type_idx=H(field_ids_off+8*i+2); name_idx=U(field_ids_off+8*i+4)
    fields.append((types[class_idx], strings[name_idx], types[type_idx]))
print('sizes', string_ids_size,type_ids_size,method_ids_size,class_defs_size)
for i,m in enumerate(methods):
    if 'zerog/re/MainActivity' in m[0] or m[1] in ('basicCheck','checkFlagCore','onCreate','onCreate$lambda$0'):
        print('method_id',i,m)
for i,f in enumerate(fields):
    if 'zerog/re/MainActivity' in f[0] or f[1] in ('Companion',): print('field_id',i,f)
print('--- class defs ---')
for ci in range(class_defs_size):
    off=class_defs_off+32*ci
    class_idx=U(off); class_data_off=U(off+24)
    cname=types[class_idx]
    if 'zerog/re' in cname:
        print(ci,cname,'class_data',hex(class_data_off))
        if class_data_off:
            pos=class_data_off
            static_fields_size,pos=uleb(pos); instance_fields_size,pos=uleb(pos); direct_methods_size,pos=uleb(pos); virtual_methods_size,pos=uleb(pos)
            print(' sizes',static_fields_size,instance_fields_size,direct_methods_size,virtual_methods_size)
            for sec,sz in [('sfield',static_fields_size),('ifield',instance_fields_size)]:
                idx=0
                for k in range(sz):
                    diff,pos=uleb(pos); acc,pos=uleb(pos); idx+=diff
                    print(' ',sec,idx,fields[idx],hex(acc))
            for sec,sz in [('direct',direct_methods_size),('virtual',virtual_methods_size)]:
                idx=0
                for k in range(sz):
                    diff,pos=uleb(pos); acc,pos=uleb(pos); code_off,pos=uleb(pos); idx+=diff
                    print(' ',sec,idx,methods[idx],hex(acc),'code',hex(code_off))
