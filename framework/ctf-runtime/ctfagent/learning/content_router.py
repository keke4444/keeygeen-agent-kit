"""Classify learning inputs into content types."""
from __future__ import annotations

from pathlib import Path
import re


TEXT_SUFFIXES = {'.txt', '.md', '.html', '.htm', '.json', '.yaml', '.yml', '.csv', '.log'}
CODE_SUFFIXES = {'.py', '.js', '.php', '.java', '.c', '.cpp', '.h', '.go', '.rs', '.sh', '.ps1'}
IMAGE_SUFFIXES = {'.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp'}
ARCHIVE_SUFFIXES = {'.zip', '.tar', '.gz', '.tgz', '.7z', '.rar'}


def classify_path(path: Path) -> str:
    suffix = path.suffix.lower()
    if suffix in CODE_SUFFIXES:
        return 'script'
    if suffix in IMAGE_SUFFIXES:
        return 'image'
    if suffix in ARCHIVE_SUFFIXES:
        return 'archive'
    if suffix in TEXT_SUFFIXES:
        return 'text'
    if path.name in ('result.json', 'blackboard.json'):
        return 'solve_result'
    return 'binary'


def classify_text(text: str, source_uri: str = '') -> str:
    low = (text[:4000] + ' ' + source_uri).lower()
    if re.search(r'flag\{|ctf\{|writeup|wp|题解|payload|exploit', low):
        return 'writeup'
    if re.search(r'import\s+|def\s+|function\s+|#include|public\s+class', text[:3000]):
        return 'script'
    if '<html' in low or '<body' in low:
        return 'html'
    return 'text'


def guess_category(text: str, source_uri: str = '') -> str:
    low = (text[:6000] + ' ' + source_uri).lower()
    scores = {
        'Web': ['http', 'cookie', 'jwt', 'sql', 'xss', 'ssti', 'ssrf', 'upload', 'rce', 'flask', 'php'],
        'Crypto': ['rsa', 'aes', 'des', 'ecc', 'modulus', 'cipher', 'base64', 'hex', 'lcg', 'crt', 'hastad'],
        'Misc': ['qr', 'png', 'jpg', 'stego', 'binwalk', 'exif', 'audio', 'morse', 'zip'],
        'Reverse': ['elf', 'pe', 'apk', 'strings', 'ida', 'ghidra', 'decompile', 'xor', 'check function'],
        'Pwn': ['checksec', 'libc', 'rop', 'ret2libc', 'heap', 'stack', 'canary', 'pwntools'],
        'Forensics': ['pcap', 'wireshark', 'tcp stream', 'dns', 'http object', 'packet'],
    }
    best = ('Misc', 0)
    for cat, kws in scores.items():
        score = sum(1 for kw in kws if kw in low)
        if score > best[1]:
            best = (cat, score)
    return best[0]
