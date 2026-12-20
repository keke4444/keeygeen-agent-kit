# 自动收录脚本索引

这里存放 CHYing-agent 在成功解题后自动沉淀的脚本。

收录规则：
- 只来自当前题目工作目录中新写或修改的脚本。
- 只有在题目确认 solved 且找到 flag 后才会评估。
- 脚本会先经过复用价值评分和敏感信息脱敏。
- 复用前仍需按当前题目的输入、目标地址和 flag 格式重新检查。

## 2026-05-29T15:49:19+08:00 - pwn_Pwn_02.Format_Station_格式化空间站

- `pwn/pwn_pwn_02.format_station__poc_20260523_140235.py` | python | score=7 | 脚本扩展名可执行; 包含可复用解题关键词: decode, extract, payload; 使用常见 CTF 编程/攻击库或接口
- `pwn/pwn_pwn_02.format_station__poc_20260523_140253.py` | python | score=6 | 脚本扩展名可执行; 包含可复用解题关键词: decode, extract; 使用常见 CTF 编程/攻击库或接口
- `pwn/pwn_pwn_02.format_station__poc_20260523_140334.py` | python | score=6 | 脚本扩展名可执行; 包含可复用解题关键词: decode, extract, payload; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数; 包含当前题目的目标地址，复用性降低
- `pwn/pwn_pwn_02.format_station__poc_20260523_140401.py` | python | score=6 | 脚本扩展名可执行; 包含可复用解题关键词: decode, extract, payload; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数; 包含当前题目的目标地址，复用性降低
- `pwn/pwn_pwn_02.format_station__poc_20260523_140129.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: extract, payload; 使用常见 CTF 编程/攻击库或接口
- `pwn/pwn_pwn_02.format_station__poc_20260523_140215.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: extract; 使用常见 CTF 编程/攻击库或接口
- `pwn/pwn_pwn_02.format_station__poc_20260523_140314.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: decode, extract; 使用常见 CTF 编程/攻击库或接口; 包含当前题目的目标地址，复用性降低
## 2026-05-29T15:57:42+08:00 - reverse_Re_02.Lunar_License_许可证算法逆向

- `reverse/reverse_re_02.lunar_license__poc_20260523_111442.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: decode, solve; 包含可拆分复用的函数
- `reverse/reverse_re_02.lunar_license__solve_lunar_license.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: decode, solve; 包含可拆分复用的函数
## 2026-05-29T16:12:19+08:00 - reverse_Re_04.Nebula_VM_星云虚拟机

- `reverse/reverse_re_04.nebula_vm__poc_20260523_104051.py` | python | score=9 | 脚本扩展名可执行; 包含可复用解题关键词: brute, decode, extract, recover, solve; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
## 2026-05-29T16:24:01+08:00 - reverse_Re_05.Android_Re_Docking_Station

- `reverse/reverse_re_05.android_re_docking_station_poc_20260523_103140.py` | python | score=6 | 脚本扩展名可执行; 包含可复用解题关键词: decode, unpack; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
## 2026-05-29T16:28:17+08:00 - web_Web_03.Orbit_API_轨道接口

- `web/web_web_03.orbit_api__poc_20260523_103348.py` | python | score=7 | 脚本扩展名可执行; 包含可复用解题关键词: decode, extract, oracle, payload; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数; 包含当前题目的目标地址，复用性降低
- `web/web_web_03.orbit_api__poc_20260523_104337.py` | python | score=6 | 脚本扩展名可执行; 包含可复用解题关键词: decode, parse, payload; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数; 包含当前题目的目标地址，复用性降低
- `web/web_web_03.orbit_api__poc_20260523_102521.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: decode, payload; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数; 包含当前题目的目标地址，复用性降低
- `web/web_web_03.orbit_api__poc_20260523_103237.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: decode, payload; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数; 包含当前题目的目标地址，复用性降低
- `web/web_web_03.orbit_api__poc_20260523_104235.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: decode, payload; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数; 包含当前题目的目标地址，复用性降低
- `web/web_web_03.orbit_api__poc_20260523_105757.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: decode, recover; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数; 包含当前题目的目标地址，复用性降低
## 2026-05-29T16:34:40+08:00 - reverse_Re_01.Docking_Check_对接口令校验

- `reverse/reverse_re_01.docking_check__poc_20260523_102228.py` | python | score=6 | 脚本扩展名可执行; 包含可复用解题关键词: decode, extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
## 2026-05-29T16:40:44+08:00 - crypto_Cry_02.Lunar_LCG_月面伪随机

- `crypto/crypto_cry_02.lunar_lcg__poc_20260523_101506.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: decode, decrypt, recover
## 2026-05-29T16:43:09+08:00 - crypto_Cry_01.Twin_Orbit_双轨加密

- `crypto/crypto_cry_01.twin_orbit__poc_20260523_100733.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: decode; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
## 2026-05-29T16:50:30+08:00 - misc_Misc_03.Blackbox_Telemetry_黑匣子遥测

- `misc/misc_misc_03.blackbox_telemetry__poc_20260523_100607.py` | python | score=10 | 脚本扩展名可执行; 包含可复用解题关键词: decode, extract, parse, payload, unpack; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `misc/misc_misc_03.blackbox_telemetry__poc_20260523_100535.py` | python | score=8 | 脚本扩展名可执行; 包含可复用解题关键词: decode, extract, parse, payload, sqli; 使用常见 CTF 编程/攻击库或接口
- `misc/misc_misc_03.blackbox_telemetry__poc_20260523_100514.py` | python | score=7 | 脚本扩展名可执行; 包含可复用解题关键词: decode, extract, payload, sqli; 使用常见 CTF 编程/攻击库或接口
- `misc/misc_misc_03.blackbox_telemetry__poc_20260523_100624.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
## 2026-05-29T16:53:45+08:00 - misc_Misc_02.Moonlight_Radio_月光电台

- `misc/misc_misc_02.moonlight_radio__poc_20260523_102124.py` | python | score=10 | 脚本扩展名可执行; 包含可复用解题关键词: decode, decrypt, extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `misc/misc_misc_02.moonlight_radio__poc_20260523_100738.py` | python | score=9 | 脚本扩展名可执行; 包含可复用解题关键词: decode, decrypt, extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `misc/misc_misc_02.moonlight_radio__poc_20260523_102419.py` | python | score=9 | 脚本扩展名可执行; 包含可复用解题关键词: decode, decrypt, extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `misc/misc_misc_02.moonlight_radio__poc_20260523_102526.py` | python | score=9 | 脚本扩展名可执行; 包含可复用解题关键词: decode, decrypt, extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `misc/misc_misc_02.moonlight_radio__poc_20260523_103330.py` | python | score=9 | 脚本扩展名可执行; 包含可复用解题关键词: decode, decrypt, extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `misc/misc_misc_02.moonlight_radio__poc_20260523_100558.py` | python | score=8 | 脚本扩展名可执行; 包含可复用解题关键词: decode, decrypt, extract; 使用常见 CTF 编程/攻击库或接口
- `misc/misc_misc_02.moonlight_radio__poc_20260523_100825.py` | python | score=8 | 脚本扩展名可执行; 包含可复用解题关键词: decode, decrypt, extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `misc/misc_misc_02.moonlight_radio__poc_20260523_100902.py` | python | score=8 | 脚本扩展名可执行; 包含可复用解题关键词: decode, extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
## 2026-05-31T16:07:45+08:00 - forensics_InvisibleLeak

- `misc/forensics_invisibleleak_extract_chain.py` | python | score=9 | 脚本扩展名可执行; 包含可复用解题关键词: decode, extract, payload, unpack; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `misc/forensics_invisibleleak_poc_20260531_092241.py` | python | score=8 | 脚本扩展名可执行; 包含可复用解题关键词: extract, payload, unpack; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `misc/forensics_invisibleleak_poc_20260531_092312.py` | python | score=8 | 脚本扩展名可执行; 包含可复用解题关键词: decode, extract, payload; 使用常见 CTF 编程/攻击库或接口
- `misc/forensics_invisibleleak_analyze_payload_png.py` | python | score=7 | 脚本扩展名可执行; 包含可复用解题关键词: decode, extract, payload, unpack; 使用常见 CTF 编程/攻击库或接口
- `misc/forensics_invisibleleak_brute_keys.py` | python | score=7 | 脚本扩展名可执行; 包含可复用解题关键词: brute, decrypt; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `misc/forensics_invisibleleak_poc_20260531_092422.py` | python | score=6 | 脚本扩展名可执行; 包含可复用解题关键词: decode, decrypt; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `misc/forensics_invisibleleak_poc_20260531_092252.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: extract, payload; 使用常见 CTF 编程/攻击库或接口
- `misc/forensics_invisibleleak_poc_20260531_092352.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: decode; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
## 2026-05-31T16:16:36+08:00 - forensics_TracePurge

- `misc/forensics_tracepurge_poc_20260531_090752.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `misc/forensics_tracepurge_poc_20260531_090828.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
## 2026-05-31T16:32:52+08:00 - forensics_MaskTrace

- `misc/forensics_masktrace_generate_masktrace_csv.py` | python | score=6 | 脚本扩展名可执行; 包含可复用解题关键词: extract, solve, sqli; 使用常见 CTF 编程/攻击库或接口
- `misc/forensics_masktrace_poc_20260531_091244.py` | python | score=6 | 脚本扩展名可执行; 包含可复用解题关键词: extract, sqli; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
## 2026-05-31T16:40:06+08:00 - forensics_pclean

- `misc/forensics_pclean_poc_20260531_091753.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: decode, payload; 使用常见 CTF 编程/攻击库或接口
## 2026-05-31T16:47:31+08:00 - forensics_cpa_trace

- `misc/forensics_cpa_trace_poc_20260531_093612.py` | python | score=6 | 脚本扩展名可执行; 包含可复用解题关键词: decode, decrypt; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `misc/forensics_cpa_trace_poc_20260531_094938.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: decrypt; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
## 2026-05-31T16:59:52+08:00 - forensics_SecretBackup

- `misc/forensics_secretbackup_poc_20260531_095834.py` | python | score=8 | 脚本扩展名可执行; 包含可复用解题关键词: extract, unpack; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `misc/forensics_secretbackup_poc_20260531_095810.py` | python | score=7 | 脚本扩展名可执行; 包含可复用解题关键词: decode, extract, unpack; 使用常见 CTF 编程/攻击库或接口
- `misc/forensics_secretbackup_poc_20260531_094627.py` | python | score=6 | 脚本扩展名可执行; 包含可复用解题关键词: extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `misc/forensics_secretbackup_poc_20260531_094657.py` | python | score=6 | 脚本扩展名可执行; 包含可复用解题关键词: extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `misc/forensics_secretbackup_poc_20260531_095126.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `misc/forensics_secretbackup_poc_20260531_095147.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
## 2026-05-31T17:11:19+08:00 - forensics_CovertChannel

- `misc/forensics_covertchannel_poc_20260531_094653.py` | python | score=6 | 脚本扩展名可执行; 包含可复用解题关键词: decode, extract, payload; 使用常见 CTF 编程/攻击库或接口
- `misc/forensics_covertchannel_poc_20260531_094740.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: decode, decrypt, extract; 使用常见 CTF 编程/攻击库或接口; 包含多个硬编码 URL/IP
## 2026-05-31T17:34:07+08:00 - forensics_LLMDataAudit

- `misc/forensics_llmdataaudit_poc_20260531_135552.py` | python | score=7 | 脚本扩展名可执行; 包含可复用解题关键词: attack, decode, extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `misc/forensics_llmdataaudit_poc_20260531_140003.py` | python | score=6 | 脚本扩展名可执行; 包含可复用解题关键词: decode, extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `misc/forensics_llmdataaudit_poc_20260531_135824.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: decode, payload; 使用常见 CTF 编程/攻击库或接口
## 2026-05-31T17:44:36+08:00 - forensics_close_primes2

- `misc/forensics_close_primes2_poc_20260531_140004.py` | python | score=7 | 脚本扩展名可执行; 包含可复用解题关键词: decode, unpack; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `misc/forensics_close_primes2_poc_20260531_141717.py` | python | score=7 | 脚本扩展名可执行; 包含可复用解题关键词: extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `misc/forensics_close_primes2_poc_20260531_141748.py` | python | score=7 | 脚本扩展名可执行; 包含可复用解题关键词: extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `misc/forensics_close_primes2_poc_20260531_140520.py` | python | score=6 | 脚本扩展名可执行; 包含可复用解题关键词: decode, recover; 使用常见 CTF 编程/攻击库或接口
- `misc/forensics_close_primes2_poc_20260531_141619.py` | python | score=6 | 脚本扩展名可执行; 包含可复用解题关键词: decode, solve; 使用常见 CTF 编程/攻击库或接口
- `misc/forensics_close_primes2_poc_20260531_140553.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: decode, recover; 使用常见 CTF 编程/攻击库或接口
- `misc/forensics_close_primes2_poc_20260531_141939.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: recover, solve; 使用常见 CTF 编程/攻击库或接口
## 2026-06-02T15:09:46+08:00 - forensics_close_primes2

- `forensics/forensics_close_primes2_poc_20260531_140004.py` | python | score=7 | 脚本扩展名可执行; 包含可复用解题关键词: decode, unpack; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `forensics/forensics_close_primes2_poc_20260531_141717.py` | python | score=7 | 脚本扩展名可执行; 包含可复用解题关键词: extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `forensics/forensics_close_primes2_poc_20260531_141748.py` | python | score=7 | 脚本扩展名可执行; 包含可复用解题关键词: extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `forensics/forensics_close_primes2_poc_20260531_140520.py` | python | score=6 | 脚本扩展名可执行; 包含可复用解题关键词: decode, recover; 使用常见 CTF 编程/攻击库或接口
- `forensics/forensics_close_primes2_poc_20260531_141619.py` | python | score=6 | 脚本扩展名可执行; 包含可复用解题关键词: decode, solve; 使用常见 CTF 编程/攻击库或接口
- `forensics/forensics_close_primes2_poc_20260531_140553.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: decode, recover; 使用常见 CTF 编程/攻击库或接口
- `forensics/forensics_close_primes2_poc_20260531_141939.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: recover, solve; 使用常见 CTF 编程/攻击库或接口
## 2026-06-02T15:27:23+08:00 - forensics_MaskTrace

- `forensics/forensics_masktrace_generate_masktrace_csv.py` | python | score=6 | 脚本扩展名可执行; 包含可复用解题关键词: extract, solve, sqli; 使用常见 CTF 编程/攻击库或接口
- `forensics/forensics_masktrace_poc_20260531_091244.py` | python | score=6 | 脚本扩展名可执行; 包含可复用解题关键词: extract, sqli; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
## 2026-06-02T16:09:48+08:00 - forensics_CovertChannel

- `forensics/forensics_covertchannel_poc_20260531_094653.py` | python | score=6 | 脚本扩展名可执行; 包含可复用解题关键词: decode, extract, payload; 使用常见 CTF 编程/攻击库或接口
- `forensics/forensics_covertchannel_poc_20260531_094740.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: decode, decrypt, extract; 使用常见 CTF 编程/攻击库或接口; 包含多个硬编码 URL/IP
## 2026-06-02T16:18:04+08:00 - forensics_SecretBackup

- `forensics/forensics_secretbackup_poc_20260531_095834.py` | python | score=8 | 脚本扩展名可执行; 包含可复用解题关键词: extract, unpack; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `forensics/forensics_secretbackup_poc_20260531_095810.py` | python | score=7 | 脚本扩展名可执行; 包含可复用解题关键词: decode, extract, unpack; 使用常见 CTF 编程/攻击库或接口
- `forensics/forensics_secretbackup_poc_20260531_094627.py` | python | score=6 | 脚本扩展名可执行; 包含可复用解题关键词: extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `forensics/forensics_secretbackup_poc_20260531_094657.py` | python | score=6 | 脚本扩展名可执行; 包含可复用解题关键词: extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `forensics/forensics_secretbackup_poc_20260531_095126.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `forensics/forensics_secretbackup_poc_20260531_095147.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
## 2026-06-02T16:20:32+08:00 - forensics_cpa_trace

- `forensics/forensics_cpa_trace_poc_20260531_093612.py` | python | score=6 | 脚本扩展名可执行; 包含可复用解题关键词: decode, decrypt; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `forensics/forensics_cpa_trace_poc_20260531_094938.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: decrypt; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
## 2026-06-02T16:23:49+08:00 - forensics_pclean

- `forensics/forensics_pclean_poc_20260531_091753.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: decode, payload; 使用常见 CTF 编程/攻击库或接口
## 2026-06-02T16:27:52+08:00 - forensics_TracePurge

- `forensics/forensics_tracepurge_poc_20260531_090752.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `forensics/forensics_tracepurge_poc_20260531_090828.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
## 2026-06-02T16:32:09+08:00 - forensics_InvisibleLeak

- `forensics/forensics_invisibleleak_extract_chain.py` | python | score=9 | 脚本扩展名可执行; 包含可复用解题关键词: decode, extract, payload, unpack; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `forensics/forensics_invisibleleak_poc_20260531_092241.py` | python | score=8 | 脚本扩展名可执行; 包含可复用解题关键词: extract, payload, unpack; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `forensics/forensics_invisibleleak_poc_20260531_092312.py` | python | score=8 | 脚本扩展名可执行; 包含可复用解题关键词: decode, extract, payload; 使用常见 CTF 编程/攻击库或接口
- `forensics/forensics_invisibleleak_analyze_payload_png.py` | python | score=7 | 脚本扩展名可执行; 包含可复用解题关键词: decode, extract, payload, unpack; 使用常见 CTF 编程/攻击库或接口
- `forensics/forensics_invisibleleak_brute_keys.py` | python | score=7 | 脚本扩展名可执行; 包含可复用解题关键词: brute, decrypt; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `forensics/forensics_invisibleleak_poc_20260531_092422.py` | python | score=6 | 脚本扩展名可执行; 包含可复用解题关键词: decode, decrypt; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `forensics/forensics_invisibleleak_poc_20260531_092252.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: extract, payload; 使用常见 CTF 编程/攻击库或接口
- `forensics/forensics_invisibleleak_poc_20260531_092352.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: decode; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
## 2026-06-02T16:35:39+08:00 - forensics_LLMDataAudit

- `forensics/forensics_llmdataaudit_poc_20260531_135552.py` | python | score=7 | 脚本扩展名可执行; 包含可复用解题关键词: attack, decode, extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `forensics/forensics_llmdataaudit_poc_20260531_140003.py` | python | score=6 | 脚本扩展名可执行; 包含可复用解题关键词: decode, extract; 使用常见 CTF 编程/攻击库或接口; 包含可拆分复用的函数
- `forensics/forensics_llmdataaudit_poc_20260531_135824.py` | python | score=5 | 脚本扩展名可执行; 包含可复用解题关键词: decode, payload; 使用常见 CTF 编程/攻击库或接口
## 2026-06-24T19:32:22+08:00 - web_const_python

- `web/web_const_python_src.py` | python | score=8 | 脚本扩展名可执行; 包含可复用解题关键词: decode; 使用常见 CTF 编程/攻击库或接口; 有 Python CLI 入口; 包含可拆分复用的函数
