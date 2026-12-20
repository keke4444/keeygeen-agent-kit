"""Read local Git evidence and decode numbered parts, without exposing raw credentials."""
from __future__ import annotations
from pathlib import Path
import base64
import hashlib
import json
import re
import shutil
import time
from .environment import run_process


def git_history_scan(path: str, max_commits: int = 80, context_dir: str = ""):
    """Inspect current text files and Git history; retain commit/path/hash for each decoded part."""
    repo = Path(path).resolve()
    if not (repo / '.git').exists() or not shutil.which('git'):
        return {'ok': False, 'error': 'git_repository_or_command_missing', 'failure_kind': 'environment'}
    started = time.monotonic()
    evidence = []
    attempted = []
    def scan(content, source):
        if len(content) > 1000000:
            return
        for token in re.findall(rb'sk-([A-Za-z0-9+/=_-]{12,})', content):
            try:
                decoded = base64.b64decode(token + b'=' * (-len(token) % 4), altchars=b'-_').decode('utf-8', 'replace')
            except (ValueError, UnicodeError):
                continue
            for number, value in re.findall(r'part(\d+)\s*:\s*([^\r\n\x00]+)', decoded, re.I):
                value = value.strip()
                item = {'part': int(number), 'value': value, 'source': source,
                        'sha256': hashlib.sha256(content).hexdigest(), 'method': 'remove sk- prefix; Base64 decode; select text after partN:'}
                if item not in evidence:
                    evidence.append(item)
    context = Path(context_dir).resolve() if context_dir else repo
    if not context.is_dir():
        return {'ok': False, 'error': 'context_directory_missing', 'failure_kind': 'environment'}
    if not repo.is_relative_to(context):
        return {'ok': False, 'error': 'repository_outside_context'}
    for file in context.rglob('*'):
        if time.monotonic() - started > 45:
            return {'ok': False, 'error': 'git_scan_time_budget', 'evidence': evidence, 'attempted': attempted}
        if not file.is_file() or '.git' in file.relative_to(context).parts or file.is_symlink():
            continue
        if file.suffix.lower() not in ('.py','.json','.txt','.md','.env','.yml','.yaml') and file.name != '.env':
            continue
        if file.stat().st_size <= 1000000:
            scan(file.read_bytes(), {'kind': 'file', 'path': str(file.relative_to(context))})
    base = ['git', '-c', 'safe.directory='+str(repo)]
    commits = run_process([*base, 'log', '--all', '--format=%H', '-n', str(max(1,min(200,max_commits)))], cwd=str(repo), timeout=15)
    attempted.append({'command': [*base,'log','--all','--format=%H'], 'ok': commits['ok']})
    if not commits['ok']:
        return {**commits, 'evidence': evidence}
    for commit in commits['stdout'].splitlines():
        if time.monotonic() - started > 45:
            break
        listing = run_process([*base, 'ls-tree', '-r', '--name-only', commit], cwd=str(repo), timeout=10)
        for filename in listing['stdout'].splitlines()[:200]:
            if time.monotonic() - started > 45:
                break
            if not (filename.endswith(('.py','.json','.txt','.md','.env','.yml','.yaml')) or Path(filename).name == '.env'):
                continue
            result = run_process([*base, 'show', commit+':'+filename], cwd=str(repo), timeout=10)
            if result['ok']:
                scan(result['stdout'].encode(), {'kind': 'git_object', 'commit': commit, 'path': filename})
    parts = {}
    for item in evidence:
        parts.setdefault(item['part'], set()).add(item['value'])
    complete = len(parts) >= 2 and sorted(parts) == list(range(1,max(parts)+1)) and all(len(v)==1 for v in parts.values())
    candidate = ''.join(next(iter(parts[n])) for n in sorted(parts)) if complete else ''
    from ..review import validate_flag_candidate
    if candidate and not validate_flag_candidate(candidate, {}).get('ok'):
        candidate = ''
    return {'ok': True, 'repo': str(repo), 'evidence': evidence, 'candidate': candidate,
            'assembly': 'Concatenate part1, part2, ... only when each part is unambiguous and contiguous.',
            'conflicting_parts': [n for n,v in parts.items() if len(v)>1],
            'commits_scanned': len(commits['stdout'].splitlines()), 'attempted': attempted,
            'duration_seconds': round(time.monotonic()-started,2)}
