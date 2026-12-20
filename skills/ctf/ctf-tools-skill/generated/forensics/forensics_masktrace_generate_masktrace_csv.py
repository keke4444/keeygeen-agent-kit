# Auto-curated by CHYing-agent ScriptCurator
# Origin challenge: forensics_MaskTrace
# Source: generate_masktrace_csv.py
# Language: python
# Score: 6
# Reasons: 脚本扩展名可执行; 包含可复用解题关键词: extract, solve, sqli; 使用常见 CTF 编程/攻击库或接口
# Curated at: 2026-06-02T15:27:23+08:00
# Digest: ca7a83af8dad

#!/usr/bin/env python3
import csv, hashlib, ipaddress, re, sqlite3
from datetime import date, datetime
from pathlib import Path

BASE = Path(__file__).resolve().parent
SQL_PATH = BASE / inner_extract / MaskTrace附件 / user_export.sql
OUT_PATH = BASE / answer.csv
FIELDS = [id,username,password,name,idcard,phone,email,bankcard,address,ip,birthday]
PHONE_PREFIXES = set(134
