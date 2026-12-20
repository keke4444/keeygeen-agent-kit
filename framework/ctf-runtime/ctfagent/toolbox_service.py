"""Shared CTF toolbox discovery and execution for the Agent and MCP server."""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterable
import os
import re
import shutil
import subprocess
import sys
import time
import json
import hashlib


TOOL_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$")
WINDOWS_PATH_RE = re.compile(r"^([A-Za-z]):[\\/](.*)$")
_CMD_METACHARS = re.compile(r"[&|<>^%!]")
LOCAL_EXTENSIONS = ("", ".exe", ".cmd", ".bat", ".py", ".ps1", ".sh")
WSL_CATALOG = (
    "file", "strings", "binwalk", "foremost", "exiftool", "pngcheck", "zsteg",
    "steghide", "identify", "convert", "zbarimg", "nmap", "sqlmap", "gdb",
    "checksec", "objdump", "readelf", "rabin2", "r2", "tshark", "volatility3",
    "john", "hashcat", "xxd", "hexdump", "unzip", "tar", "openssl",
    # P0: flower 实测缺口——nm 不在白名单导致 Agent 定位符号失败
    "nm", "objcopy", "upx",
    # 7z 解包缺口——llama-pwn 附件 .7z 无解压器时 Agent 只能 strings 硬看拿乱码当 flag
    "7z", "7za", "7zz", "bsdtar", "unar",
    # Pwn 方向缺口——解包后枚举目录/读文件/跑脚本分析必备（llama-pwn 实证：ls/find/python3 不在白名单，
    # Agent 解压出 rpc-server+libggml.so+diff.patch 后无法继续，12 步里 6+ 步浪费在工具试错）
    "ls", "find", "stat", "wc", "python3", "python", "git",
    # Web 方向基础缺口——在线靶机题第一步要发 HTTP 请求（curl/wget/nc 均不在旧清单）
    "curl", "wget", "nc",
    # Web 侦察常用文本处理（Agent 下载 HTML/JS 后需要 head/cat/grep 查看）
    "head", "cat", "sed", "grep", "cut", "sort", "uniq",
)
WINDOWS_PATH_BLACKLIST = {"convert.exe"}


def default_tools_dir() -> Path:
    configured = os.getenv("CTF_TOOLBOX_DIR", "").strip()
    if configured:
        return Path(configured).expanduser().resolve()
    project = Path(__file__).resolve().parents[1]
    return project / "toolbox" / "tools"


def windows_to_wsl(value: str) -> str:
    match = WINDOWS_PATH_RE.match(value)
    if not match:
        return value.replace("\\", "/") if "\\" in value else value
    drive, rest = match.groups()
    normalized = re.sub(r"/+", "/", rest.replace(chr(92), "/")).lstrip("/")
    return f"/mnt/{drive.lower()}/{normalized}"


def clean_wsl_stderr(value: str) -> str:
    """Drop known WSL NAT/localhost startup diagnostics, preserve tool errors."""
    kept: list[str] = []
    for line in value.splitlines():
        lowered = line.lower()
        if lowered.startswith("wsl:") and ("localhost" in lowered or "wsl" in lowered):
            continue
        kept.append(line)
    return "\n".join(kept)


def _kill_tree(proc: subprocess.Popen) -> None:
    """终止整棵进程树（.bat 孙进程 / WSL 内进程 / 反复超时的僵尸进程）。"""
    try:
        if os.name == "nt":
            subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"],
                           capture_output=True, timeout=5)
        else:
            os.killpg(proc.pid, 9)
    except Exception:
        try:
            proc.kill()
        except Exception:
            pass


def _run_bounded(command: list[str], cwd: str, timeout: int, max_output: int) -> dict[str, Any]:
    """Popen + 流式读取，输出截断到 max_output；超时杀整棵进程树。

    解决旧实现 `subprocess.run(capture_output=True)` 在无限输出下内存先被耗尽、
    timeout 只杀直接子进程（.bat 孙进程泄漏）两个问题。
    """
    import threading

    kwargs: dict[str, Any] = {"cwd": cwd, "stdout": subprocess.PIPE, "stderr": subprocess.PIPE}
    if os.name == "nt":
        kwargs["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP
    else:
        kwargs["start_new_session"] = True

    proc = subprocess.Popen(command, **kwargs)

    def _read_stream(stream, sink: dict[str, Any]):
        retained = bytearray()
        total = 0
        try:
            while True:
                chunk = stream.read(65536)
                if not chunk:
                    break
                total += len(chunk)
                if len(retained) < max_output:
                    retained += chunk[: max_output - len(retained)]
        finally:
            try:
                stream.close()
            except OSError:
                pass
        sink["text"] = bytes(retained).decode("utf-8", errors="replace").replace("\x00", "")
        sink["bytes"] = total

    out_sink: dict[str, Any] = {}
    err_sink: dict[str, Any] = {}
    out_thread = threading.Thread(target=_read_stream, args=(proc.stdout, out_sink), daemon=True)
    err_thread = threading.Thread(target=_read_stream, args=(proc.stderr, err_sink), daemon=True)
    out_thread.start()
    err_thread.start()

    timed_out = False
    returncode = -1
    try:
        returncode = proc.wait(timeout=timeout)
    except subprocess.TimeoutExpired:
        timed_out = True
        _kill_tree(proc)
    out_thread.join(timeout=3)
    err_thread.join(timeout=3)

    stdout = out_sink.get("text", "")
    stderr = err_sink.get("text", "")
    truncated = out_sink.get("bytes", 0) > max_output or err_sink.get("bytes", 0) > max_output
    return {
        "returncode": returncode,
        "stdout": stdout[:max_output],
        "stderr": stderr[:max_output],
        "truncated": truncated,
        "timed_out": timed_out,
    }


@dataclass(frozen=True)
class ToolSpec:
    name: str
    mode: str
    path: str
    source: str
    label: str = ''

    def payload(self) -> dict[str, str]:
        return {"name": self.name, "label": self.label or self.name, "mode": self.mode, "path": self.path, "source": self.source}


class CTFToolbox:
    def __init__(self, tools_dir: str | Path | None = None, wsl_dist: str = "kali-linux"):
        self.tools_dir = Path(tools_dir) if tools_dir else default_tools_dir()
        self.wsl_dist = os.getenv("CTF_TOOLBOX_WSL_DIST", wsl_dist).strip() or "kali-linux"
        self.max_output = int(os.getenv("CTF_TOOLBOX_MAX_OUTPUT", "200000"))
        self._wsl_cache: dict[str, str] | None = None

    @property
    def _manifest_path(self) -> Path:
        return self.tools_dir / '.keeygeen-tools.json'

    def _manifest(self) -> dict[str, str]:
        try:
            value = json.loads(self._manifest_path.read_text(encoding='utf-8'))
            return value if isinstance(value, dict) else {}
        except (OSError, ValueError):
            return {}

    def _save_manifest(self, value: dict[str, str]) -> None:
        self.tools_dir.mkdir(parents=True, exist_ok=True)
        self._manifest_path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')

    def _relative_key(self, path: Path) -> str:
        return path.resolve().relative_to(self.tools_dir.resolve()).as_posix()

    def _portable_name(self, path: Path, seen: set[str]) -> str:
        key = self._relative_key(path)
        stem = path.stem if path.suffix else path.name
        name = stem if TOOL_NAME_RE.fullmatch(stem) else ''
        if not name or name.lower() in seen:
            digest = hashlib.sha256(key.encode('utf-8')).hexdigest()[:10]
            base = re.sub(r'[^A-Za-z0-9._+-]+', '_', stem).strip('._+-')[:40]
            name = f'{base}_{digest}' if base else f'tool_{digest}'
        return name

    def set_label(self, path: str | Path, label: str) -> dict[str, str]:
        target = Path(path).resolve()
        key = self._relative_key(target)
        value = str(label).strip()
        manifest = self._manifest()
        if value:
            manifest[key] = value
        else:
            manifest.pop(key, None)
        self._save_manifest(manifest)
        return {'path': str(target), 'label': value}

    def remove(self, path: str | Path) -> dict[str, str]:
        target = Path(path).resolve()
        key = self._relative_key(target)
        if not target.is_file():
            raise FileNotFoundError('tool_not_found')
        target.unlink()
        manifest = self._manifest()
        manifest.pop(key, None)
        self._save_manifest(manifest)
        return {'path': str(target), 'removed': key}

    def _iter_toolbox_files(self) -> Iterable[Path]:
        """枚举便携工具文件：不跟随符号链接，resolve 后必须在 tools_dir 内。"""
        base = self.tools_dir.resolve()
        if not base.is_dir():
            return
        for root, dirs, files in os.walk(base, followlinks=False):
            dirs[:] = [d for d in dirs if not os.path.islink(os.path.join(root, d))]
            for name in sorted(files):
                if name.startswith("."):
                    continue
                fp = Path(root) / name
                try:
                    fp.resolve().relative_to(base)
                except ValueError:
                    continue  # 符号链接指向目录外，跳过
                yield fp

    def _local_specs(self) -> list[ToolSpec]:
        specs: list[ToolSpec] = []
        seen: set[str] = set()
        manifest = self._manifest()
        windows_only_exts = (".exe", ".cmd", ".bat", ".ps1")
        for item in sorted(self._iter_toolbox_files(), key=lambda path: str(path).lower()):
            if not item.is_file():
                continue
            suffix = item.suffix.lower()
            if suffix and suffix not in LOCAL_EXTENSIONS[1:]:
                continue
            if suffix in windows_only_exts and os.name != "nt":
                continue  # 非 Windows 平台不列出不可运行的便携工具
            name = self._portable_name(item, seen)
            key = self._relative_key(item)
            label = manifest.get(key, '') or (item.stem if item.suffix else item.name)
            specs.append(ToolSpec(name, "local", str(item), "toolbox", label))
            seen.add(name.lower())
        for name in WSL_CATALOG:
            found = shutil.which(name)
            if found and Path(found).name.lower() not in WINDOWS_PATH_BLACKLIST and name.lower() not in seen:
                specs.append(ToolSpec(name, "local", found, "path"))
                seen.add(name.lower())
        return specs

    def _wsl_specs(self, refresh: bool = False) -> list[ToolSpec]:
        if self._wsl_cache is None or refresh:
            found: dict[str, str] = {}
            if shutil.which("wsl"):
                try:
                    result = subprocess.run(
                        ["wsl", "-d", self.wsl_dist, "--", "which", *WSL_CATALOG],
                        capture_output=True, timeout=15,
                    )
                    output = result.stdout.decode("utf-8", errors="replace").replace("\x00", "")
                    for line in output.splitlines():
                        path = line.strip()
                        if path:
                            found[Path(path).name] = path
                except (OSError, subprocess.TimeoutExpired):
                    pass
            self._wsl_cache = found
        return [ToolSpec(name, "wsl", path, "kali") for name, path in sorted(self._wsl_cache.items())]

    def list_tools(self, mode: str = "all", refresh: bool = False) -> list[dict[str, str]]:
        specs: list[ToolSpec] = []
        if mode in ("all", "local"):
            specs.extend(self._local_specs())
        if mode in ("all", "wsl"):
            specs.extend(self._wsl_specs(refresh=refresh))
        return [spec.payload() for spec in specs]

    def status(self, refresh: bool = False) -> dict[str, Any]:
        local = self._local_specs()
        wsl = self._wsl_specs(refresh=refresh)
        return {
            "tools_dir": str(self.tools_dir),
            "tools_dir_exists": self.tools_dir.is_dir(),
            "wsl_available": bool(shutil.which("wsl")),
            "wsl_dist": self.wsl_dist,
            "local_tools": len(local),
            "wsl_tools": len(wsl),
            "tools": [item.payload() for item in local + wsl],
        }

    def resolve(self, tool: str, mode: str = "auto") -> ToolSpec:
        if not TOOL_NAME_RE.fullmatch(tool):
            raise ValueError("invalid_tool_name")
        # list_tools accepts mode="all" for discovery; LLMs naturally reuse that
        # value for execution. Treat it as auto so a listed local/WSL tool is
        # actually executable instead of returning tool_not_available:*:all.
        if mode == "all":
            mode = "auto"
        local = {item.name.lower(): item for item in self._local_specs()}
        wsl = {item.name.lower(): item for item in self._wsl_specs()}
        key = tool.lower()
        if mode in ("auto", "local") and key in local:
            return local[key]
        if mode in ("auto", "wsl") and key in wsl:
            return wsl[key]
        raise FileNotFoundError(f"tool_not_available:{tool}:{mode}")

    def help(self, tool: str, mode: str = "auto", timeout: int = 10) -> dict[str, Any]:
        last: dict[str, Any] | None = None
        for flag in ("--help", "-h", "--version"):
            last = self.execute(tool, [flag], mode=mode, timeout=timeout)
            if last.get("stdout") or last.get("stderr"):
                return last
        return last or {"ok": False, "error": "no_help_output"}

    def execute(
        self,
        tool: str,
        args: list[str] | None = None,
        *,
        mode: str = "auto",
        cwd: str = "",
        timeout: int = 60,
    ) -> dict[str, Any]:
        spec = self.resolve(tool, mode)
        # LLM 常把 args 序列化成字符串（" -s http://..." 或 "[\"-s\",\"http://...\"]"）：
        # 解析成 argv 数组，而不是当单个参数传给工具。
        if isinstance(args, str):
            text = args.strip()
            if text.startswith('['):
                parsed: Any = None
                try:
                    parsed = json.loads(text)
                except ValueError:
                    parsed = None
                if parsed is None:
                    # LLM 常写出非严格 JSON 的字符串化数组（单引号/Python 字面量），
                    # json.loads 失败时用 ast.literal_eval 容错解析（llama-pwn 实证：
                    # args=["-c", "import os"] 被写成 '[-c, "impo...' 等非法 JSON）。
                    import ast
                    try:
                        parsed = ast.literal_eval(text)
                    except Exception:
                        parsed = None
                if isinstance(parsed, list):
                    values = [str(value) for value in parsed]
                else:
                    import shlex
                    try:
                        values = shlex.split(text)
                    except ValueError:
                        values = text.split()
            elif text.startswith('-') or ' ' in text:
                import shlex
                try:
                    values = shlex.split(text)
                except ValueError:
                    values = text.split()
            else:
                values = [text]
        else:
            values = [str(value) for value in (args or [])]
        timeout = max(1, min(int(timeout), 600))
        if cwd:
            working_dir = Path(cwd).resolve()
        elif self.tools_dir.is_dir():
            working_dir = self.tools_dir.resolve()
        else:
            # VM 部署无本地 toolbox/tools 目录时退回进程工作目录（systemd WorkingDirectory=项目根）
            working_dir = Path.cwd()
        if not working_dir.is_dir():
            raise FileNotFoundError(f"working_directory_not_found:{working_dir}")

        if spec.mode == "wsl":
            command = ["wsl", "-d", self.wsl_dist, "--cd", windows_to_wsl(str(working_dir)), "--", spec.path]
            command.extend(windows_to_wsl(value) if WINDOWS_PATH_RE.match(value) else value for value in values)
        else:
            path = Path(spec.path)
            suffix = path.suffix.lower()
            if suffix == ".py":
                command = [sys.executable, str(path), *values]
            elif suffix in (".cmd", ".bat"):
                if any(_CMD_METACHARS.search(value) for value in values):
                    raise ValueError("bat/cmd 工具参数不允许包含 & | < > ^ % ! 等 cmd 元字符")
                command = ["cmd", "/d", "/c", str(path), *values]
            elif suffix == ".ps1":
                command = ["powershell", "-NoProfile", "-File", str(path), *values]
            elif suffix == ".sh":
                bash = shutil.which("bash")
                if not bash:
                    raise FileNotFoundError("bash_not_available")
                command = [bash, str(path), *values]
            else:
                command = [spec.path, *values]

        started = time.monotonic()
        result = _run_bounded(command, str(working_dir), timeout, self.max_output)
        stdout = result["stdout"]
        stderr = result["stderr"]
        if spec.mode == "wsl":
            stderr = clean_wsl_stderr(stderr)
        return {
            "ok": result["returncode"] == 0 and not result["timed_out"],
            "tool": spec.name,
            "mode": spec.mode,
            "source": spec.source,
            "argv": command,
            "cwd": str(working_dir),
            "returncode": result["returncode"],
            "stdout": stdout,
            "stderr": stderr,
            "truncated": result["truncated"],
            "timed_out": result["timed_out"],
            "duration": round(time.monotonic() - started, 3),
        }
