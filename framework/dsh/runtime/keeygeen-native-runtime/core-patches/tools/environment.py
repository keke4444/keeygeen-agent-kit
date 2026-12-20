"""Inspectable, bounded installation of common CTF tools into an isolated interpreter."""
from __future__ import annotations
from pathlib import Path
from typing import Any
import importlib.util
import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import uuid

PROJECT = Path(__file__).resolve().parents[2]
PYTHON_PACKAGES = {'pwntools': 'pwn', 'z3-solver': 'z3', 'angr': 'angr',
    'sympy': 'sympy', 'gmpy2': 'gmpy2', 'pycryptodome': 'Crypto',
    'pillow': 'PIL', 'opencv-python-headless': 'cv2', 'pyzbar': 'pyzbar',
    'requests': 'requests', 'numpy': 'numpy', 'scipy': 'scipy',
    'beautifulsoup4': 'bs4', 'pyelftools': 'elftools', 'capstone': 'capstone',
    'keystone-engine': 'keystone', 'unicorn': 'unicorn', 'scapy': 'scapy',
    'python-magic': 'magic', 'py7zr': 'py7zr',
    'olefile': 'olefile', 'msoffcrypto-tool': 'msoffcrypto'}
ALIASES = {'pwn': 'pwntools', 'z3': 'z3-solver', 'crypto': 'pycryptodome',
           'pil': 'pillow', 'cv2': 'opencv-python-headless', 'bs4': 'beautifulsoup4',
           'msoffcrypto': 'msoffcrypto-tool'}
APT_PACKAGES = {'nmap': 'nmap', 'sqlmap': 'sqlmap', 'binwalk': 'binwalk',
    'exiftool': 'libimage-exiftool-perl', 'foremost': 'foremost', 'pngcheck': 'pngcheck',
    'steghide': 'steghide', 'tshark': 'tshark', 'gdb': 'gdb', 'checksec': 'checksec',
    'radare2': 'radare2', 'john': 'john', 'hashcat': 'hashcat', '7z': 'p7zip-full',
    'unzip': 'unzip', 'git': 'git', 'zbarimg': 'zbar-tools',
    'libzbar0': 'libzbar0', 'libmagic1': 'libmagic1'}
_INSTALL_LOCK = threading.Lock()

def tool_python() -> str:
    override = os.environ.get('CTF_TOOL_PYTHON', '')
    dedicated = PROJECT / '.tool-venv' / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')
    return override or (str(dedicated) if dedicated.is_file() else sys.executable)

def tool_environment():
    """Match command discovery and shell execution to the isolated tool Python."""
    env = dict(os.environ)
    entries = env.get('PATH', '').split(os.pathsep)
    if os.name != 'nt':
        entries += ['/usr/local/sbin', '/usr/sbin', '/sbin']
    interpreter = Path(tool_python())
    if interpreter.is_file() and str(interpreter) != sys.executable:
        entries.insert(0, str(interpreter.parent))
    env['PATH'] = os.pathsep.join(dict.fromkeys(p for p in entries if p))
    if os.name != 'nt':
        cache = Path.home() / '.cache' / ('keeygeen-pocl-' + str(os.getuid()))
        cache.mkdir(parents=True, exist_ok=True, mode=0o700)
        if not os.access(cache, os.W_OK):
            raise PermissionError('本用户PoCL缓存不可写：'+str(cache))
        env['POCL_CACHE_DIR'] = str(cache)
    return env


def run_process(argv, *, cwd=None, timeout=30, env=None):
    """Kill this invocation's process group on timeout/cancel; never kill other tasks."""
    started = time.monotonic()
    with tempfile.TemporaryFile() as out, tempfile.TemporaryFile() as err:
        proc = subprocess.Popen(argv, cwd=cwd, env=env, stdout=out, stderr=err,
                                start_new_session=os.name != 'nt')
        reason = ''
        from ..jobs import cancelled
        while proc.poll() is None:
            if cancelled():
                reason = 'cancelled'; break
            if time.monotonic() - started >= timeout:
                reason = 'timeout'; break
            time.sleep(0.1)
        if reason:
            if os.name != 'nt':
                try: os.killpg(proc.pid, signal.SIGKILL)
                except ProcessLookupError: pass
            else:
                proc.kill()
        proc.wait()
        out.seek(0); err.seek(0)
        return {'ok': proc.returncode == 0 and not reason, 'returncode': proc.returncode,
                'stdout': out.read().decode('utf-8', 'replace'),
                'stderr': err.read().decode('utf-8', 'replace'),
                'timed_out': reason == 'timeout', 'cancelled': reason == 'cancelled',
                'duration_seconds': round(time.monotonic() - started, 2)}

class EnvironmentManager:
    def __init__(self):
        self.log_dir = PROJECT / 'data' / '.tool_environment'

    def check(self) -> dict[str, Any]:
        """Check actual Python imports and commands in the tool environment before an experiment."""
        code = "import importlib,json,sys; r={}\n"
        code += "for p,m in " + repr(PYTHON_PACKAGES) + ".items():\n"
        code += " try:\n  mod=importlib.import_module(m); r[p]={'available':True,'module':m,'version':str(getattr(mod,'__version__',''))}\n"
        code += " except Exception as e: r[p]={'available':False,'module':m,'error':type(e).__name__+': '+str(e)}\n"
        code += "print(json.dumps({'python':sys.executable,'version':sys.version,'packages':r}))"
        result = run_process([tool_python(), '-c', code], timeout=60)
        try:
            packages = json.loads(result['stdout'].splitlines()[-1])
        except (ValueError, IndexError):
            packages = {'python': tool_python(), 'packages': {}, 'probe_error': result['stderr'][-1500:]}
        return {'ok': result['ok'], 'service_python': sys.executable, **packages,
                'commands': {n: shutil.which(n, path=tool_environment()['PATH']) or '' for n in APT_PACKAGES},
                'installable_python': list(PYTHON_PACKAGES), 'installable_commands': list(APT_PACKAGES),
                'installation_scope': 'Python packages use .tool-venv; system tools use apt without upgrades/removals.'}

    def install(self, package: str, manager: str = 'pip', reason: str = '') -> dict[str, Any]:
        """Install an exact catalogued missing package (pip/apt), with experimental reason, log and import check."""
        name = str(package).strip().lower()
        name = ALIASES.get(name, name)
        allowed = PYTHON_PACKAGES if manager == 'pip' else APT_PACKAGES if manager == 'apt' else {}
        if name not in allowed:
            return {'ok': False, 'error': 'package_not_in_catalog', 'package': name,
                    'allowed': list(allowed), 'failure_kind': 'environment',
                    'hint': 'Choose an exact catalog entry. No shell commands, URLs or arbitrary install scripts.'}
        if not reason.strip():
            return {'ok': False, 'error': 'installation_reason_required', 'failure_kind': 'environment'}
        with _INSTALL_LOCK:
            self.log_dir.mkdir(parents=True, exist_ok=True)
            operation_id = uuid.uuid4().hex
            report = self.log_dir / (operation_id + '.pip-report.json')
            if manager == 'pip':
                if tool_python() == sys.executable:
                    return {'ok': False, 'error': 'isolated_tool_environment_missing',
                            'failure_kind': 'environment', 'hint': 'Create PROJECT/.tool-venv first.'}
                argv = [tool_python(), '-m', 'pip', '--isolated', 'install', '--disable-pip-version-check',
                        '--no-input', '--index-url', 'https://pypi.org/simple', '--timeout', '30',
                        '--retries', '1', '--report', str(report), name]
            else:
                if not shutil.which('apt-get'):
                    return {'ok': False, 'error': 'apt_get_unavailable', 'failure_kind': 'environment'}
                argv = ['apt-get', '-y', '--no-upgrade', '--no-remove',
                        '-o', 'DPkg::Lock::Timeout=60', 'install', APT_PACKAGES[name]]
                if hasattr(os, 'geteuid') and os.geteuid() != 0:
                    argv = ['sudo', '-n', *argv]
            if manager == 'pip' and hasattr(os, 'geteuid') and os.geteuid() == 0:
                import pwd
                owner = pwd.getpwuid((PROJECT / '.tool-venv').stat().st_uid).pw_name
                if owner != 'root':
                    argv = ['sudo', '-u', owner, *argv]
            result = run_process(argv, cwd=str(PROJECT), timeout=600,
                                 env={**os.environ, 'DEBIAN_FRONTEND': 'noninteractive'})
            if result['ok'] and manager == 'pip':
                probe = run_process([tool_python(), '-c', 'import importlib; importlib.import_module('+repr(PYTHON_PACKAGES[name])+'); print("import_ok")'], timeout=60)
                result['usable'] = probe['ok']
                result['probe'] = probe
                result['ok'] = probe['ok']
            elif result['ok']:
                result['usable'] = bool(shutil.which(name)) if not name.startswith('lib') else True
                result['ok'] = result['usable']
            if not result['ok']:
                result['failure_kind'] = 'environment'
            from ..execution_context import current_run_id
            record = {'operation_id': operation_id, 'run_id': current_run_id(), 'package': name,
                      'manager': manager, 'reason': reason, 'python': tool_python(),
                      'command': argv, **result}
            path = self.log_dir / (operation_id + '.json')
            path.write_text(json.dumps(record, ensure_ascii=False, indent=2), encoding='utf-8')
            return {**record, 'log_path': str(path), 'stdout': result['stdout'][-12000:],
                    'stderr': result['stderr'][-4000:]}
