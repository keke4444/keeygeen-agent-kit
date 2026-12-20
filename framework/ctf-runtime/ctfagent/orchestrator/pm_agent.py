"""PMAgent：1+5 中的 1，负责监督与调度，不做底层具体求解"""
from __future__ import annotations
import json
from pathlib import Path
from typing import Any
from copy import deepcopy

from .dispatcher import Dispatcher
from .thresholds import ThresholdController
from .autonomous_loop import AutonomousSolveLoop
from .hermes import Hermes
from .method_learner import MethodLearner
from ..diagnosis import analyze_failure, run_helper_chain
from ..blackboard import Blackboard
from ..tools.registry import ToolRegistry
from ..tools.inspect import inspect_file, png_hidden_zip, tail_decode
from ..solvers.base import SolverResult
from ..tools import LocalPythonTool, LocalShellTool, SSHShellTool
from ..tools.image_ops import extract_embedded_images as _extract_embedded, ocr_image as _ocr_image
from ..tools.image_ops import verify_zero_eight as _verify_zero_eight
from ..review import validate_flag_candidate
from ..rag import RAGRetriever
from ..checkpoint import CheckpointManager
from ..skills_manager import SkillManager
from ..toolbox_service import CTFToolbox
from ..tools.dsh_bridge import (DSHTaskTool, DSHTaskStatusTool, DSHTaskCancelTool,
                                DSHTaskResumeTool, DSHCapabilityHealthTool,
                                DSHBudgetStatusTool)


def _strip_answer_fields(cards):
    """剥离方法卡里的历史答案（flag 等），保留方法与计划序列。

    优先用 verification.strip_answer_fields（该模块本就为此而写）；不可用时退化为
    字段级 + 正则兜底，绝不因为导入失败而把带 flag 的原始卡放行。
    """
    try:
        from ..verification import strip_answer_fields
        return strip_answer_fields(cards)
    except Exception:
        import re as _re
        _flag_re = _re.compile(r'[A-Za-z0-9_]+\{[^}\r\n]{2,200}\}')
        out = []
        for c in (cards or []):
            if not isinstance(c, dict):
                continue
            item = {k: v for k, v in c.items()
                    if k not in ('flag', 'final_flag', 'answer', 'flag_value', 'verified_flag')}
            for k in ('summary', 'evidence', 'tool_hints', 'steps'):
                v = item.get(k)
                if isinstance(v, str):
                    item[k] = _flag_re.sub('<历史答案已剥离>', v)
                elif isinstance(v, (list, dict)):
                    item[k] = json.loads(_flag_re.sub('<历史答案已剥离>',
                                                      json.dumps(v, ensure_ascii=False, default=str)))
            out.append(item)
        return out


def _fix_http_host_header(payload: bytes, host: str, port: int) -> tuple[bytes, bool]:
    """HTTP 原始请求的 Host 头自动修正（remote_raw 手拼 hex 防护）。

    当 payload 形如 "GET /path HTTP/1.1\r\nHost: xxx\r\n..." 且 Host 与连接目标
    (host, port) 不一致时，重写 Host 头为正确值。返回 (新 payload, 是否修正)。
    非 HTTP 请求 / 无 Host 头 / 已正确则原样返回。
    """
    try:
        text = payload.decode('latin-1')
    except Exception:
        return payload, False
    # 只处理 HTTP 请求行：METHOD SP PATH SP HTTP/x.y
    head, sep, tail = text.partition('\r\n')
    if not sep:
        head, sep, tail = text.partition('\n')
    if not sep:
        return payload, False
    import re as _re
    if not _re.match(r'^[A-Z]+\s+\S+\s+HTTP/\d\.\d\s*$', head.strip()):
        return payload, False
    expected = host
    if port not in (80, 443):
        expected = f'{host}:{port}'
    lines = tail.split('\r\n') if '\r\n' in tail else tail.split('\n')
    fixed = False
    new_lines: list[str] = []
    host_seen = False
    for ln in lines:
        low = ln.lower()
        if low.startswith('host:'):
            host_seen = True
            cur = ln.split(':', 1)[1].strip()
            # 忽略端口差异（80/443 默认端口可省略），只按主机名比较
            cur_noport = cur
            if cur.endswith(':80') and port == 80:
                cur_noport = cur[:-3]
            elif cur.endswith(':443') and port == 443:
                cur_noport = cur[:-4]
            if cur_noport != expected and cur_noport != host:
                new_lines.append(f'Host: {expected}')
                fixed = True
            else:
                new_lines.append(ln)
        else:
            new_lines.append(ln)
    if not host_seen and fixed is False:
        # 没有 Host 头：补上（HTTP/1.1 必需）
        new_lines = [f'Host: {expected}'] + new_lines
        fixed = True
    if not fixed:
        return payload, False
    sep_used = '\r\n' if '\r\n' in tail else '\n'
    rebuilt = head + sep + sep_used.join(new_lines)
    return rebuilt.encode('latin-1'), True


class PMAgent:
    def __init__(self, *, llm, root: Path, tools_cfg: dict[str, str] | None = None,
                 vision_llm=None):
        self.llm = llm
        self.vision_llm = vision_llm
        self.root = Path(root)
        self.tools_cfg = tools_cfg or {}
        self.dispatcher = Dispatcher()
        self.thresholds = ThresholdController()
        self.tool_registry = ToolRegistry(self.root)
        self.rag = RAGRetriever(self.root)
        self.method_learner = MethodLearner(self.root)
        self.checkpoint = CheckpointManager(str(root / "checkpoints"))
        self.skills = SkillManager(extra_paths=[
            str(Path(__file__).resolve().parent.parent / "skills"),
            # 扩展 CTF 知识库（用户提供 skills_ctf，按方向名覆盖内置 skill：后加载者覆盖）
            str(Path(__file__).resolve().parent.parent.parent / "skills_ctf"),
            # 完整 CTF skill 库（原名 ctf-web/ctf-crypto/...，供 skill_info 按需查询）
            str(Path(__file__).resolve().parent.parent.parent / "skills_ctf_full"),
            # 渗透测试 skill 库（36 个，供 skill_info 按需查询）
            str(Path(__file__).resolve().parent.parent.parent / "skills_pentest"),
            # GitHub ljagiello/ctf-skills（Anthropic 风格，Pwn/Web/Crypto/Misc/Reverse/
            # Forensics/OSINT/Malware/AI-ML/Writeup/solve-challenge，后加载覆盖同名旧库）
            str(Path(__file__).resolve().parent.parent.parent / "skills_github_ctf"),
        ])
        self.ctf_toolbox = CTFToolbox()
        self._register_shared_tools()

    def _register_shared_tools(self) -> None:
        from urllib.parse import urlparse, parse_qs, unquote
        import re, base64, shutil, subprocess
        try:
            import cv2  # type: ignore
        except Exception:  # pragma: no cover - optional dependency
            cv2 = None  # type: ignore

        def tool_inspect_file(path: str):
            return inspect_file(Path(path))

        def tool_ctf_environment(refresh: bool = False):
            """列出 Windows、本地工具箱和 Kali WSL 中实际可用的 CTF 工具。"""
            return self.ctf_toolbox.status(refresh=bool(refresh))

        def tool_ctf_list_tools(mode: str = 'all', refresh: bool = False):
            """按 local/wsl/all 模式列出实际可执行的 CTF CLI 工具。"""
            return self.ctf_toolbox.list_tools(mode=mode, refresh=bool(refresh))

        def tool_ctf_tool_help(tool: str, mode: str = 'auto'):
            """读取一个已发现 CTF 工具的帮助或版本信息。"""
            return self.ctf_toolbox.help(tool, mode=mode)

        def tool_ctf_run_tool(tool: str, args: list[str] | None = None, mode: str = 'auto', cwd: str = '', timeout: int = 60):
            """以参数数组运行已发现的本地或 Kali CTF 工具，不经过 Shell 字符串。"""
            return self.ctf_toolbox.execute(tool, args or [], mode=mode, cwd=cwd, timeout=timeout)

        def tool_tail_decode(path: str, scan_bytes: int = 8192):
            return tail_decode(Path(path), scan_bytes=scan_bytes)

        def tool_png_hidden_zip(path: str, scratch_dir: str = ''):
            """解析 PNG IEND 后尾随 ZIP；按成员名数字位数提示进行有界爆破并扫描 flag。"""
            scratch = Path(scratch_dir) if scratch_dir else None
            return png_hidden_zip(Path(path), scratch)

        def tool_base_decode(text: str):
            outs = []
            t = text.strip()
            if '%' in t:
                try:
                    u = unquote(t)
                    if u != t:
                        outs.append({'type': 'urldecode', 'value': u})
                except Exception:
                    pass
            hs = re.sub(r'[^0-9a-fA-F]', '', t)
            if len(hs) >= 8:
                for cand in (hs, ('0' + hs) if len(hs) % 2 else ''):
                    if cand and len(cand) % 2 == 0:
                        try:
                            outs.append({'type': 'hexdecode', 'value': bytes.fromhex(cand).decode('utf-8', errors='replace')})
                        except Exception:
                            pass
            compact = re.sub(r'[^A-Za-z0-9+/=_-]', '', t)
            if len(compact) >= 8:
                try:
                    raw = base64.b64decode(compact + '=' * (-len(compact) % 4), validate=False)
                    outs.append({'type': 'b64decode', 'value': raw.decode('utf-8', errors='replace')})
                except Exception:
                    pass
            return outs

        def tool_qr_decode(path: str):
            if cv2 is None:
                return {'value': '', 'error': 'cv2_not_available'}
            img = cv2.imread(str(path), cv2.IMREAD_GRAYSCALE)
            if img is None:
                return {'value': ''}
            det = cv2.QRCodeDetector()
            for im in (img, 255 - img):
                for scale in (1, 2, 3, 4, 6, 8):
                    im2 = cv2.resize(im, (im.shape[1]*scale, im.shape[0]*scale), interpolation=cv2.INTER_NEAREST) if scale != 1 else im
                    val, pts, _ = det.detectAndDecode(im2)
                    if val:
                        return {'value': val, 'variant': 'inv' if im is not img else 'orig', 'scale': scale}
            return {'value': ''}

        def tool_extract_embedded_images(path: str, scale: int = 8, scratch_dir: str = ''):
            """从文件里抠出所有内嵌 JPEG（Exif 缩略图 / Photoshop 预览 / 附加图）并放大保存。"""
            return _extract_embedded(path, scratch_dir, scale=int(scale))

        def tool_read_image_text(path: str, scale: int = 8):
            """tesseract OCR 兜底：读出图片里的文字（放大 + 反色多变体）。"""
            return _ocr_image(path, scale=int(scale))

        def tool_verify_08_glyphs(path: str, candidate: str):
            """像素级 0/8 核对：对图像来源的 flag 候选做中缝检测，纠正 vision/OCR 的 0/8 误读。

            前提：该字体把 0 渲染成实心横条、8 中间有水平镂空缝。对 candidate 中每个
            0/8 字符位置，从 path 图片的字形像素判定实心（→0）还是镂空（→8）。
            返回 {ok, corrections:[{position,from,to}], corrected, note}；任何不置信
            情况返回空纠正，不会误改。
            """
            return _verify_zero_eight(path, candidate)

        def tool_parse_url(url: str):
            value = str(url or '').strip()
            if not value.lower().startswith(('http://', 'https://')):
                return {'ok': False, 'error': 'not_http_url', 'value': value}
            pu = urlparse(value)
            return {'ok': True, 'host': f'{pu.scheme}://{pu.netloc}{pu.path}', 'query': {k: [unquote(v) for v in vals] for k, vals in parse_qs(pu.query).items()}}

        def tool_ascii_extract(path: str, min_len: int = 6):
            try:
                min_len = int(min_len)
            except (TypeError, ValueError):
                min_len = 6
            data = Path(path).read_bytes()
            return [x.decode('utf-8', errors='replace') for x in re.findall(rb'[ -~]{%d,}' % min_len, data)]

        def tool_web_search(query: str, max_results: int = 6, timeout: int = 20):
            """上网搜索（DuckDuckGo/Bing）。CTF 场景搜 WP：\"ctf 题目名 writeup\"。"""
            from ..tools.web_search import web_search
            return web_search(query, max_results=int(max_results) if str(max_results).isdigit() else 6,
                              timeout=int(timeout) if str(timeout).isdigit() else 20)

        def tool_read_text(path: str, max_chars: int = 8000):
            """读取文本文件全文（HTML/JS/源码），比 strings 提取更适合分析页面逻辑。"""
            try:
                max_chars = int(max_chars)
            except (TypeError, ValueError):
                max_chars = 8000
            p = Path(path)
            if not p.is_file():
                return {'ok': False, 'error': f'file_not_found:{path}',
                        'hint': '本地没有这个文件。若这是在线靶机（Web/Pwn）题，目标文件在远程服务器上，'
                                '应改用 http_recon/fetch_source/curl/local_python 拉取，而不是读本地路径。'}
            data = p.read_bytes()
            try:
                text = data.decode('utf-8')
            except UnicodeDecodeError:
                text = data.decode('latin-1', errors='replace')
            return {'ok': True, 'size': len(data),
                    'text': text[:max_chars], 'truncated': len(text) > max_chars}

        def tool_read_file(path: str, start_line: int = 1, end_line: int = 0, max_lines: int = 80):
            """按行号精确读取文本文件（源码/补丁/脚本）。带行号输出；
            指定 start_line/end_line 分段读取大文件，避免单次输出被截断看不全。
            返回 total_lines 与 next_start，方便继续读下一段。
            """
            try:
                start_line = max(1, int(start_line))
            except (TypeError, ValueError):
                start_line = 1
            try:
                end_line = int(end_line)
            except (TypeError, ValueError):
                end_line = 0
            try:
                max_lines = max(1, min(500, int(max_lines)))
            except (TypeError, ValueError):
                max_lines = 80
            p = Path(path)
            if not p.is_file():
                return {'ok': False, 'error': f'file_not_found:{path}',
                        'hint': '本地没有这个文件。若这是在线靶机（Web/Pwn）题，目标文件在远程服务器上，'
                                '应改用 http_recon/fetch_source/curl/local_python 拉取，而不是读本地路径。'}
            data = p.read_bytes()
            try:
                text = data.decode('utf-8')
            except UnicodeDecodeError:
                text = data.decode('latin-1', errors='replace')
            lines = text.splitlines()
            total = len(lines)
            if end_line <= 0 or end_line > total:
                end_line = total
            end = min(end_line, start_line + max_lines - 1, total)
            if start_line > end:
                return {'ok': True, 'total_lines': total, 'start_line': start_line, 'end_line': end,
                        'lines': [], 'note': f'start_line {start_line} 超出文件总行数 {total}',
                        'next_start': 0}
            numbered = [f'{i:5d} | {lines[i-1]}' for i in range(start_line, end + 1)]
            return {
                'ok': True, 'total_lines': total, 'size': len(data),
                'start_line': start_line, 'end_line': end,
                'lines': numbered,
                'next_start': end + 1 if end < total else 0,
                'note': f'共 {total} 行，已显示 {start_line}-{end}。' + (f'继续用 read_file(path, start_line={end+1}) 读下一段。' if end < total else ''),
            }

        def _skill_resolve(name: str):
            skills = self.skills
            direct = skills.get(name)
            if direct is not None:
                return direct
            lowered = name.lower()
            for n in skills.get_names():
                if lowered in n.lower():
                    return skills.get(n)
            return None

        def tool_skill_info(name: str = '', max_chars: int = 4000):
            """查询 CTF skill 库：无 name 列全部 skill 名；有 name 返回该 skill 的描述、
            核心内容与同目录知识点文件清单（几十个专题库全部按需可查）。"""
            try:
                max_chars = int(max_chars)
            except (TypeError, ValueError):
                max_chars = 4000
            skills = self.skills
            if not name:
                return {'ok': True, 'names': skills.get_names()}
            s = _skill_resolve(name)
            if s is None:
                return {'ok': False, 'error': f'skill_not_found:{name}',
                        'available': skills.get_names()}
            import os as _os
            related: list[str] = []
            d = _os.path.dirname(s.location)
            if _os.path.isdir(d):
                related = sorted(f for f in _os.listdir(d)
                                 if f.lower() != 'skill.md' and not _os.path.isdir(_os.path.join(d, f)))
            return {'ok': True, 'name': s.name, 'description': s.description,
                    'content': s.content[:max_chars], 'related_files': related[:40]}

        def tool_skill_file(name: str, file: str, max_chars: int = 6000):
            """读取指定 skill 目录下的知识点文件（如 sql-injection.md、rsa-attacks.md）。
            先用 skill_info(name) 看 related_files 清单，再按名读取。"""
            try:
                max_chars = int(max_chars)
            except (TypeError, ValueError):
                max_chars = 6000
            s = _skill_resolve(name)
            if s is None:
                return {'ok': False, 'error': f'skill_not_found:{name}'}
            import os as _os
            base = _os.path.dirname(s.location)
            target = _os.path.join(base, _os.path.basename(str(file)))
            if not _os.path.isfile(target):
                return {'ok': False, 'error': f'file_not_found:{file}'}
            try:
                with open(target, 'r', encoding='utf-8', errors='replace') as fh:
                    content = fh.read()
            except OSError as exc:
                return {'ok': False, 'error': f'read_failed:{exc}'}
            return {'ok': True, 'file': _os.path.basename(target), 'size': len(content),
                    'content': content[:max_chars], 'truncated': len(content) > max_chars}

        def tool_search_skills(query: str, limit: int = 8):
            """全文检索 skill 库（74+ 专题技能）：按漏洞类型/协议/算法等具体特征检索，
            返回命中 skill 的名称、描述、匹配分和相关章节主题（matched_topics）。
            拿到结果后用 skill_info(name)/skill_file(name, file) 读方法论全文。"""
            try:
                limit = max(1, min(int(limit), 15))
            except (TypeError, ValueError):
                limit = 8
            results = self.skills.search(query, limit)
            if not results:
                return {'ok': True, 'query': query, 'results': [],
                        'hint': '无命中。换更具体的术语试试（如 heap overflow / format string / rsa / stego / rpc protocol），或用 skill_info() 列全部技能名'}
            return {'ok': True, 'query': query, 'count': len(results), 'results': results,
                    'hint': '用 skill_info(名称) 看方法论与文件清单，skill_file(名称, 文件) 读专题全文'}

        def tool_strings(path: str, min_len: int = 4):
            try:
                min_len = int(min_len)
            except (TypeError, ValueError):
                min_len = 4
            strings_bin = shutil.which('strings')
            if not strings_bin:
                return tool_ascii_extract(path, max(6, min_len))
            proc = subprocess.run([strings_bin, str(path), '-n', str(max(4, min_len))],
                                  capture_output=True, text=True, errors='replace', timeout=60)
            # P0: 智能过滤——高价值串（flag/ctf 等）置顶、剔除汇编乱码，避免关键线索被淹没
            from ..tools.binary import filter_strings
            return filter_strings(proc.stdout.splitlines(), min_len=max(4, min_len))

        def tool_elf_symbols(path: str, filter_: str = '', max_lines: int = 80):
            """ELF/PE 符号表（nm -C），filter 可选过滤子串（如 main/flag/solve）。"""
            from ..tools.binary import elf_symbols
            return elf_symbols(path, filter_=filter_, max_lines=int(max_lines))

        def tool_disasm_func(path: str, func: str = 'main', max_lines: int = 150):
            """反汇编指定函数（intel 语法，ELF/PE 均支持），func 为符号名或地址。"""
            from ..tools.binary import disasm_func
            return disasm_func(path, func=func, max_lines=int(max_lines))

        def tool_run_binary(path: str, input_text: str = '', args: list[str] | None = None, timeout: int = 20):
            """运行二进制并注入 stdin，用于运行验证 flag 候选。"""
            from ..tools.binary import run_binary
            return run_binary(path, input_text=input_text, args=args, timeout=int(timeout))

        def tool_gdb_dump(path: str, break_at: str = 'strcmp', input_text: str = '', timeout: int = 90):
            """gdb 批处理断点 dump：断在比较函数处取参数字符串。"""
            from ..tools.binary import gdb_dump
            return gdb_dump(path, break_at=break_at, input_text=input_text, timeout=int(timeout))

        def tool_extract_data_tables(path: str, section: str = '.data', min_len: int = 12):
            """提取数据段疑似比较表（ELF: readelf / PE: objdump，连续整数段）。"""
            from ..tools.binary import extract_data_tables
            return extract_data_tables(path, section=section, min_len=int(min_len))

        def tool_angr_solve(path: str, find: str = '', avoid: str = '', stdin_len: int = 64, timeout: int = 300):
            """angr 符号执行兜底（可选，需环境已装 angr）。find=成功路径地址。"""
            from ..tools.binary import angr_solve
            return angr_solve(path, find=find, avoid=avoid, stdin_len=int(stdin_len), timeout=int(timeout))

        def tool_http_recon(url: str):
            from ..instance.recon import http_recon
            return http_recon(url)

        def tool_fetch_source(url: str, timeout: int = 15):
            """拉取远程 URL 内容：若返回的是 PHP 语法高亮 HTML（highlight_file 等），
            自动清洗成纯文本源码返回，让 Agent 一次读懂的 checkFile/过滤逻辑，
            避免反复 GET 同一个 source.php 却读不懂。普通 HTML/JSON 原样返回。
            """
            from ..tools.html_source import clean_highlighted_source
            import requests as _requests
            try:
                timeout = int(timeout)
            except (TypeError, ValueError):
                timeout = 15
            r = _requests.get(url, timeout=timeout, allow_redirects=True)
            body = r.text or ''
            cleaned = clean_highlighted_source(body)
            return {
                'ok': True,
                'status': r.status_code,
                'final_url': r.url,
                'content_type': r.headers.get('Content-Type', ''),
                'cleaned_highlighted_source': cleaned != body.strip(),
                'source': cleaned[:8000],
                'truncated': len(cleaned) > 8000,
            }

        def tool_remote_raw(host: str, port: int, data_hex: str = '', recv_bytes: int = 4096, timeout: int = 10):
            """向远程靶机发送原始字节并接收响应（Pwn/协议题连 instance 用）。

            data_hex: 要发送的十六进制字符串；留空则只连并读 banner。
            返回 sent_hex / received_hex / received_text（不可打印字节显示为 .）。
            单次 send+recv；需要多轮交互（如 RPC 协议）时用 local_python 写
            socket 脚本（见 local_python 工具）。

            自动防护：若 payload 是 HTTP 请求（GET/POST…）且含 Host 头，会校验 Host
            与连接目标 (host:port) 是否一致；不一致则自动重写为正确 Host 并标注
            host_auto_fixed=True——避免手拼 hex 时 Host 写错导致 404（HCTF WarmUp 实证）。
            """
            import socket as _socket
            try:
                port = int(port)
            except (TypeError, ValueError):
                return {'ok': False, 'error': f'invalid_port:{port}'}
            try:
                payload = bytes.fromhex(str(data_hex or '').strip())
            except ValueError as exc:
                return {'ok': False, 'error': f'invalid_hex:{exc}'}
            host_fixed = False
            if payload and payload[:1] in (b'G', b'P', b'H', b'O', b'D', b'C', b'T', b'U', b'R'):
                payload, host_fixed = _fix_http_host_header(payload, str(host), port)
            s = _socket.socket(_socket.AF_INET, _socket.SOCK_STREAM)
            s.settimeout(int(timeout))
            data = b''
            try:
                s.connect((str(host), port))
                if payload:
                    s.sendall(payload)
                try:
                    while len(data) < int(recv_bytes):
                        chunk = s.recv(4096)
                        if not chunk:
                            break
                        data += chunk
                except _socket.timeout:
                    pass
            except OSError as exc:
                return {'ok': False, 'error': f'connect_failed:{exc}'}
            finally:
                s.close()
            printable = ''.join(ch if 32 <= ord(ch) < 127 or ch in '\n\r\t' else '.' for ch in data.decode('latin-1', errors='replace'))
            result = {'ok': True, 'sent_hex': payload.hex(), 'sent_len': len(payload),
                      'received_hex': data.hex(), 'received_len': len(data),
                      'received_text': printable[:4000]}
            if host_fixed:
                result['host_auto_fixed'] = True
                result['note'] = '已自动把 HTTP Host 头修正为连接目标，避免手拼 Host 写错。'
            return result

        def tool_checksec(path: str):
            checksec_bin = shutil.which('checksec')
            if not checksec_bin:
                return {'error': 'checksec_not_found'}
            proc = subprocess.run([checksec_bin, '--file=' + str(path)], capture_output=True, text=True, errors='replace')
            return {'stdout': proc.stdout, 'stderr': proc.stderr, 'returncode': proc.returncode}

        from ..tools.environment import EnvironmentManager
        environment = EnvironmentManager()
        from ..tools.git_history import git_history_scan
        self.tool_registry.register('git_history_scan', git_history_scan)
        self.tool_registry.register('environment_check', environment.check)
        self.tool_registry.register('install_dependency', environment.install)
        self.tool_registry.register('inspect_file', tool_inspect_file)
        self.tool_registry.register('png_hidden_zip', tool_png_hidden_zip)
        self.tool_registry.register('ctf_environment', tool_ctf_environment)
        self.tool_registry.register('ctf_list_tools', tool_ctf_list_tools)
        self.tool_registry.register('ctf_tool_help', tool_ctf_tool_help)
        self.tool_registry.register('ctf_run_tool', tool_ctf_run_tool)
        self.tool_registry.register('tail_decode', tool_tail_decode)
        self.tool_registry.register('base_decode', tool_base_decode)
        self.tool_registry.register('qr_decode', tool_qr_decode)
        self.tool_registry.register('extract_embedded_images', tool_extract_embedded_images)
        self.tool_registry.register('read_image_text', tool_read_image_text)
        self.tool_registry.register('verify_08_glyphs', tool_verify_08_glyphs)
        self.tool_registry.register('parse_url', tool_parse_url)
        self.tool_registry.register('ascii_extract', tool_ascii_extract)
        self.tool_registry.register('strings', tool_strings)
        self.tool_registry.register('read_text', tool_read_text)
        self.tool_registry.register('read_file', tool_read_file)
        self.tool_registry.register('web_search', tool_web_search)
        self.tool_registry.register('skill_info', tool_skill_info)
        self.tool_registry.register('skill_file', tool_skill_file)
        self.tool_registry.register('search_skills', tool_search_skills)
        self.tool_registry.register('elf_symbols', tool_elf_symbols)
        self.tool_registry.register('disasm_func', tool_disasm_func)
        self.tool_registry.register('run_binary', tool_run_binary)
        self.tool_registry.register('gdb_dump', tool_gdb_dump)
        self.tool_registry.register('extract_data_tables', tool_extract_data_tables)
        self.tool_registry.register('angr_solve', tool_angr_solve)
        self.tool_registry.register('http_recon', tool_http_recon)
        self.tool_registry.register('fetch_source', tool_fetch_source)
        self.tool_registry.register('remote_raw', tool_remote_raw)
        self.tool_registry.register('checksec', tool_checksec)
        # KeeYGeeN 持有任务状态/预算/验收；DSH 只作为有操作编号、可查询/取消的执行提供者。
        self.tool_registry.register('dsh_task', DSHTaskTool())
        self.tool_registry.register('dsh_task_status', DSHTaskStatusTool())
        self.tool_registry.register('dsh_task_cancel', DSHTaskCancelTool())
        self.tool_registry.register('dsh_task_resume', DSHTaskResumeTool())
        self.tool_registry.register('dsh_capability_health', DSHCapabilityHealthTool())
        self.tool_registry.register('dsh_budget_status', DSHBudgetStatusTool())
        self.tool_registry.register('local_python', LocalPythonTool(python_bin=self.tools_cfg.get('python_bin') or None, timeout=int(self.tools_cfg.get('python_timeout', 30))))
        self.tool_registry.register('local_shell', LocalShellTool(timeout=int(self.tools_cfg.get('shell_timeout', 30))))
        if self.tools_cfg.get('ssh_host') and self.tools_cfg.get('ssh_username'):
            self.tool_registry.register('ssh_shell', SSHShellTool(
                host=str(self.tools_cfg.get('ssh_host')),
                port=int(self.tools_cfg.get('ssh_port', 22)),
                username=str(self.tools_cfg.get('ssh_username')),
                password=str(self.tools_cfg.get('ssh_password', '')),
                read_timeout=int(self.tools_cfg.get('ssh_read_timeout', 20)),
                known_hosts=self.tools_cfg.get('ssh_known_hosts') or None,
                accept_unknown_keys=bool(self.tools_cfg.get('ssh_accept_unknown_keys', False)),
            ))

    def _inject_rag_hits(self, board: Blackboard, hits: list[dict[str, Any]]) -> None:
        for hit in hits:
            board.add(item_type='rag_hit', value={'source': hit.get('source', ''), 'title': hit.get('title', ''), 'summary': hit.get('summary', ''), 'evidence': hit.get('evidence', []), 'tool_hints': hit.get('tool_hints', [])}, source='AgentRAG', confidence=float(hit.get('confidence', 0.5)), tags=['rag', hit.get('kind', 'reference')], meta=hit.get('metadata', {}))

    def _pick_collaborators(self, challenge: dict[str, Any], board: Blackboard) -> list[type]:
        cat = challenge.get('category', 'Misc')
        items = board.all()
        values = '\n'.join(str(x.get('value', '')) for x in items)
        collabs = []
        from ..agents import CryptoAgent, MiscAgent, WebAgent, ReverseAgent, PwnAgent
        if cat == 'Misc':
            from urllib.parse import urlparse
            instance = challenge.get('instance') or {}
            target = str(instance.get('url') or '').strip()
            parsed_target = urlparse(target)
            if parsed_target.scheme in ('http', 'https') and parsed_target.netloc:
                collabs.append(WebAgent)
            if any(k in values.lower() for k in ('base64', 'hex', 'rsa', 'lcg', '数字分组', 'query_param', 'q=', 'm=')):
                collabs.append(CryptoAgent)
        elif cat == 'Web':
            if any(k in values.lower() for k in ('base64', 'hex', 'jwt', 'rsa')):
                collabs.append(CryptoAgent)
            collabs.append(MiscAgent)
        elif cat == 'Reverse':
            collabs.append(CryptoAgent)
            collabs.append(MiscAgent)
        elif cat == 'Pwn':
            collabs.append(ReverseAgent)
        elif cat == 'Crypto':
            collabs.append(MiscAgent)
        uniq = []
        seen = set()
        for c in collabs:
            if c.__name__ not in seen and c.__name__ != self.dispatcher.pick(cat).__name__:
                seen.add(c.__name__)
                uniq.append(c)
        return uniq

    def _extract_final_flag_from_helper(self, helper_payload: dict[str, Any], challenge: dict[str, Any]) -> str:
        candidates = []
        texts = [str(helper_payload)]
        for key in ('result', 'next_result', 'final_result'):
            blk = helper_payload.get(key) or {}
            for item in blk.get('findings', []) or []:
                v = item.get('value')
                if isinstance(v, str):
                    texts.append(v)
        import re
        for txt in texts:
            candidates.extend(re.findall(r'[A-Za-z0-9_]+\{[^}\r\n]{1,200}\}', txt))
        seen = set()
        uniq = []
        for c in candidates:
            if c not in seen:
                seen.add(c)
                uniq.append(c)
        for cand in uniq:
            check = validate_flag_candidate(cand, challenge)
            if check.get('ok'):
                return cand
        return ''

    def _summarize_blackboard(self, board: Blackboard) -> dict[str, Any]:
        items = board.all()
        return {'dispatches': [x.get('value') for x in items if x.get('type') in ('dispatch', 'collaborator_dispatch')], 'flag_candidates': [x.get('value') for x in items if x.get('type') == 'flag_candidate'], 'final_flags': [x.get('value') for x in items if x.get('type') == 'final_flag'], 'step_outputs': len([x for x in items if x.get('type') == 'step_output']), 'react_steps': len([x for x in items if x.get('type') == 'react_steps']), 'rag_hits': len([x for x in items if x.get('type') == 'rag_hit']), 'types': sorted(set(x.get('type', '') for x in items))}

    def _build_takeover_report(self, challenge: dict[str, Any], payload: dict[str, Any], board: Blackboard) -> dict[str, Any]:
        return {'challenge': challenge.get('name', ''), 'category': challenge.get('category', ''), 'why_stopped': payload.get('threshold_state', {}), 'summary': payload.get('summary', ''), 'blackboard_summary': self._summarize_blackboard(board), 'next_human_steps': ['检查黑板中的高置信度线索', '优先复核 helper 链产出的最高分候选', '必要时手工验证外部工件或协议细节']}

    def _threshold_actions(self, payload: dict[str, Any], board: Blackboard, challenge: dict[str, Any]) -> dict[str, Any]:
        state = payload.get('threshold_state', {}) or {}
        level = state.get('level', 'normal')
        actions: dict[str, Any] = {}
        if level == 'soft_warn':
            actions['blackboard_summary'] = self._summarize_blackboard(board)
        elif level == 'inject_hint':
            actions['hint_injection'] = {'recommendation': '切换提示模板 / 降低盲试 / 强化已知线索总结', 'prompt_patch': '请先总结已确认事实，再列出 3 个最可能的下一步，不要重复已失败路径。'}
        elif level == 'reroute':
            actions['expand_collaboration'] = True
        elif level == 'hard_stop':
            actions['takeover_report'] = self._build_takeover_report(challenge, payload, board)
        return actions

    def _make_step_hook(self):
        thresholds = self.thresholds
        def hook(step_count: int) -> dict[str, Any]:
            return thresholds.evaluate(step_count)
        return hook

    def _augment_challenge_for_retry(self, challenge: dict[str, Any], actions: dict[str, Any]) -> dict[str, Any]:
        ch = deepcopy(challenge)
        if actions.get('blackboard_summary'):
            ch['_threshold_blackboard_summary'] = actions['blackboard_summary']
        if actions.get('hint_injection'):
            ch['_threshold_hint'] = actions['hint_injection'].get('prompt_patch', '')
        return ch

    def _run_primary_once(self, *, work_dir: Path, challenge: dict[str, Any], recon: dict[str, Any], board: Blackboard, progress_callback=None) -> tuple[dict[str, Any], type]:
        agent_cls = self.dispatcher.pick(challenge.get('category', 'Misc'))
        board.add(item_type='dispatch', value=agent_cls.__name__, source='PMAgent', confidence=1.0, tags=['dispatch'], meta={'category': challenge.get('category', '')})
        domain_agent = agent_cls(llm=self.llm, work_dir=work_dir, challenge=challenge, recon=recon or {}, tools_cfg=self.tools_cfg, tool_registry=self.tool_registry, step_hook=self._make_step_hook(), progress_callback=progress_callback)
        payload = domain_agent.run()
        payload = self.thresholds.apply(payload)
        payload['threshold_actions'] = self._threshold_actions(payload, board, challenge)
        return payload, agent_cls

    def _run_hermes_replay(self, *, work_dir: Path, challenge: dict[str, Any], payload: dict[str, Any], progress_callback=None) -> dict[str, Any] | None:
        """Hermes 兜底解题：按同类题最近成功方法卡的计划序列重放攻击（不用 LLM）。

        子 Agent（primary/collab/helper/autonomous）仍为主解；Hermes 只在全部失败后，
        用沉淀的方法卡快速重放一遍成功套路，找 flag。
        """
        category = challenge.get('category', 'Misc')
        # 跨题防污染：方法卡只按 category 归堆，同类目（尤其 Web）之间可以毫无共性。
        # 变量1 实证：备份题（文件备份泄露）的方法卡被套到 PHP 变量变量题上，整轮重放无关计划。
        # 因此重放前要求方法卡与本题题面/侦察证据有实际词面重合；无重合就跳过并如实上报，
        # 而不是"抓最近一张同类卡照着重放"。
        ctx = json.dumps({'challenge': challenge, 'recon': payload.get('recon') or {}},
                         ensure_ascii=False, default=str)
        cards = self.method_learner.retrieve(category, limit=1, context_text=ctx,
                                             require_match=True)
        if not cards:
            if progress_callback is not None:
                try:
                    progress_callback('⏭ hermes 跳过跨题重放', json.dumps({
                        'event_id': f"hermes-skip-{int(__import__('time').time() * 1000)}",
                        'stage': 'hermes', 'tool': 'hermes', 'status': 'completed',
                        'thought': '同类目方法卡与本题证据无相关，不做跨题重放',
                        'summary': f'同类别({category})没有与本题题面/证据相关的方法卡，'
                                   '已跳过跨题重放（避免把别题套路套到本题）。',
                        'observation': '',
                    }, ensure_ascii=False))
                except Exception:
                    pass
            return None
        card = cards[0]
        plan_names = [s.get('tool', '') for s in card.get('steps', []) if s.get('tool')]
        if not plan_names:
            return None
        try:
            from ..attacks import get_attacker
            attacker = get_attacker(
                category, work_dir=work_dir, llm=self.llm,
                tools_cfg=self.tools_cfg, challenge=challenge,
            )
            att_dir = Path(work_dir) / 'attachments'
            attacker.set_attachments(
                sorted(p for p in att_dir.rglob('*') if p.is_file()) if att_dir.exists() else [])
            try:
                rag_hits = self.rag.retrieve(challenge=challenge, work_dir=work_dir, limit=8)
                plans = {p.name: p for p in attacker.analyze(challenge, payload.get('recon') or {}, rag_hits)}
            except Exception:
                plans = {}
            if not plans:
                return None
            if progress_callback is not None:
                try:
                    progress_callback('🔁 hermes 方法卡重放', json.dumps({
                        'event_id': f"hermes-replay-{int(__import__('time').time() * 1000)}",
                        'stage': 'hermes', 'tool': 'hermes', 'status': 'completed',
                        'thought': '子 Agent 均未解出，Hermes 按方法卡重放成功套路',
                        'summary': f"按方法卡「{card.get('challenge_name', '')}」重放计划: "
                                   f"{' → '.join(plan_names[:8])}",
                        'observation': card.get('summary', ''),
                    }, ensure_ascii=False))
                except Exception:
                    pass
            result = SolverResult()
            if progress_callback is not None:
                result.attach_progress_callback(progress_callback)
            replayed: list[str] = []
            for name in plan_names:
                plan = plans.get(name)
                if plan is None:
                    continue
                replayed.append(name)
                try:
                    attack_res = attacker.execute(plan)
                    if attack_res.flag:
                        result.flag = attack_res.flag
                        result.success = True
                        return {'success': True, 'flag': attack_res.flag, 'plan': name,
                                'replayed': replayed, 'card': card.get('challenge_name', '')}
                    if attack_res.output:
                        result.add(plan.name, attack_res.output)
                except Exception as exc:
                    result.add(name, f'错误: {exc}')
            return {'success': False, 'replayed': replayed, 'steps': result.steps_run[:10]}
        except Exception:
            return None

    def _merge_autonomous_payload(self, payload: dict[str, Any], auto_payload: dict[str, Any]) -> dict[str, Any]:
        payload.setdefault('autonomous_loop', auto_payload)
        payload.setdefault('steps_run', [])
        payload['steps_run'].extend(auto_payload.get('steps_run', []) or [])
        if auto_payload.get('react_steps'):
            payload['react_steps'] = (payload.get('react_steps') or []) + auto_payload.get('react_steps', [])
        if auto_payload.get('success') and auto_payload.get('flag'):
            payload['flag'] = auto_payload.get('flag', '')
            payload['success'] = True
            # 缺省 False + 必须有 flag，与 agent.py 的口径完全一致。
            # 旧写法 `auto_payload.get('flag_verified', True)` 默认 True，
            # 会让"没解出"也可能被标成已验证（实测 flag="" 配 flag_verified=true）。
            payload['flag_verified'] = (bool(auto_payload.get('flag_verified', False))
                                        and bool(auto_payload.get('flag')))
            # 台账信息透传：来源与 solve_status 让下游能区分"仅有候选"与"已验证"
            for _k in ('flag_origin', 'solve_status', 'ledger_reject'):
                if auto_payload.get(_k):
                    payload[_k] = auto_payload.get(_k)
            payload['summary'] = (payload.get('summary') or '') + ' [autonomous_loop] 自治循环找到通过 review 的 flag。'
        else:
            payload['summary'] = (payload.get('summary') or '') + ' [autonomous_loop] ' + str(auto_payload.get('summary', ''))

        # 阈值按累计步数重评估：autonomous_loop 自身的 steps_run 合入后，
        # 主循环末尾用旧 threshold_state 判断 hard_stop 会看不到自主循环烧掉的步数。
        # 用当前累计 steps_run 重新 evaluate/apply，让 100 步强停/接管在跨 autonomous 时真正生效。
        if not payload.get('success') and payload.get('steps_run'):
            self.thresholds.apply(payload)  # 只重算 threshold_state（供 836 行 hard_stop 判定）
        return payload

    def _run_autonomous_loop(self, *, work_dir: Path, challenge: dict[str, Any], recon: dict[str, Any], board: Blackboard, context: dict[str, Any], progress_callback=None) -> dict[str, Any]:
        # 注入对应分类的 skill 知识 + skill 库导航提示
        cat = challenge.get('category', 'Misc')
        # 模糊匹配分类：get(cat.lower()) 精确匹配会 miss 掉 ctf-pwn 等带前缀的库名
        # （llama-pwn 实证：category=Pwn 时精确找 "pwn"，github 库的 "ctf-pwn" 注不进去）
        cat_skill = self.skills.get_for_category(cat)
        # 未命中分类时只注入导航，不把全部专题正文灌入 prompt；需要时由
        # search_skills -> skill_info -> skill_file 按需取用，显著降低 token。
        skills_text = self.skills.format_for_prompt(selected=[cat_skill.name]) if cat_skill else ''
        lib_hint = (
            f'\n\n[skill 库] 本环境内置 {len(self.skills.get_names())} 个 CTF/渗透专题 skill，可按需查询：\n'
            ' - skill_info(name)：查某 skill 的方法论与知识点清单（如 skill_info("ctf-web")、skill_info("ctf-misc")）；\n'
            ' - skill_info()：列出全部 skill 名；\n'
            ' - skill_file(name, file)：读专题知识点全文（如 skill_file("ctf-crypto", "rsa-attacks.md")）。\n'
            '遇到不熟悉的方向、漏洞类型或卡住时，先查 skill 库再动手。\n'
            '[上网搜索] 用 web_search(query) 搜 WP/资料，如 web_search("ctf 题目名 writeup")——卡壳时优先搜同类题解。'
        )
        if skills_text:
            context = dict(context)
            # 导航放前面：自主循环有预算截断，旧顺序会把 skill_info/search_skills
            # 提示截掉，Agent 只看到正文却不会按需取专题全文。
            context['_skills_text'] = lib_hint + '\n\n' + skills_text[:2200]
        else:
            context = dict(context)
            context['_skills_text'] = lib_hint
        # Hermes 方法卡注入：同类题成功套路供 ReAct 参考
        methods_text = self.method_learner.to_text(challenge.get('category', 'Misc'))
        if methods_text:
            context = dict(context)
            context['_hermes_methods'] = methods_text
        # 把前序子 Agent / helper 已确认的有效输出固化进黑板。此前它们只在
        # autonomous 初始 context 出现一次，下一轮被 observation 覆盖后就会遗忘，
        # 导致已经拿到 "secret is here" 还重复扫码。
        for step in (context.get('steps_run') or [])[-12:]:
            title = str(step.get('title') or '').strip()
            output = str(step.get('output') or '').strip()
            if not title or not output:
                continue
            lowered = output.lower()
            if any(token in lowered for token in ('tool_not_available', 'tool_banned_after_stall', '调用失败')):
                continue
            board.add(
                item_type='confirmed_fact',
                value={'title': title, 'observation': output[:700]},
                source='Hermes', confidence=0.8,
                tags=['hermes', 'confirmed_fact'], meta={},
            )
        helper = context.get('helper') or {}
        findings = ((helper.get('result') or {}).get('findings') or []) if isinstance(helper, dict) else []
        for finding in findings[:8]:
            board.add(
                item_type='confirmed_fact', value=finding, source='Hermes',
                confidence=0.85, tags=['hermes', 'helper_fact'], meta={},
            )

        # 把前几层（primary/collab/helper）的推理结论播种为初始假设/已排除死路，
        # 让 autonomous 接的是“前面的推理”，而非从题面重来——这是五层共享推理状态的入口。
        self._seed_investigation(board, challenge, context)

        loop = AutonomousSolveLoop(
            llm=self.llm,
            work_dir=work_dir,
            challenge=challenge,
            recon=recon,
            tool_registry=self.tool_registry,
            board=board,
            max_steps=int(self.tools_cfg.get('autonomous_max_steps', 12)),
            progress_callback=progress_callback,
            vision_llm=self.vision_llm,
        )
        return loop.run(context=context)

    def _seed_investigation(self, board, challenge: dict[str, Any], context: dict[str, Any]) -> None:
        """把前几层的结论浓缩成初始假设/已排除死路写入跨层推理状态。

        只播种一次（黑板已有 hypothesis 则跳过），保持轻量：不复制工具原始输出。
        """
        try:
            from .investigation import InvestigationState
            inv = InvestigationState(board)
            if board.find_by_type('hypothesis'):
                return  # 已播种，避免重复
            cat = str(challenge.get('category') or 'Misc')
            # 1) helper 诊断给出的失败方向 → 一条待验证假设
            diag = context.get('diagnosis') or {}
            if isinstance(diag, dict):
                reason = str(diag.get('why_failed') or diag.get('failure_reason') or '').strip()
                nxt = str(diag.get('next_action') or '').strip()
                if nxt:
                    inv.add_hypothesis(f'[{cat}] 下一步方向：{nxt}', confidence=0.5, source='helper')
                if reason:
                    inv.add_evidence(f'前几层未解出：{reason}', source='helper')
            # 2) 前几层已确认事实 → 证据（取黑板 confirmed_fact 的前几条，避免噪音）
            for it in board.find_by_type('confirmed_fact')[:4]:
                v = it.get('value')
                if isinstance(v, dict) and v.get('observation'):
                    inv.add_evidence(f'{v.get("title", "事实")}: {str(v.get("observation"))[:160]}',
                                     source='prior_layers')
            # 3) 前几层已记录的失败事件 → 已排除死路
            for it in board.find_by_type('failure_event')[:8]:
                v = it.get('value')
                if isinstance(v, dict) and v.get('tool'):
                    inv.rule_out(f'{v.get("tool")}（{v.get("category", "失败")}）',
                                 reason='前几层已失败', source='prior_layers')
        except Exception:
            pass  # 播种失败不能影响主流程

    def run_challenge(self, *, work_dir: Path, challenge: dict[str, Any], recon: dict[str, Any] | None = None, progress_callback=None) -> dict[str, Any]:
        """Hermes 包装：时间级 watchdog + 异常兜底（不静默崩溃卡 running）。

        watchdog 监测进度事件间隔：超 quiet_seconds 推"⚠️ 仍在运行"提示，超 hard_seconds
        推"🔴 疑似卡死"告警；任何未捕获异常转成可见失败事件并返回失败 payload。
        """
        hermes = Hermes(
            progress_callback,
            quiet_seconds=int(self.tools_cfg.get('hermes_quiet_seconds', 120)),
            hard_seconds=int(self.tools_cfg.get('hermes_hard_seconds', 600)),
        )
        wrapped_cb = hermes.emit_step
        watchdog = hermes.start_watchdog()
        try:
            from ..verification import finalize_payload
            from ..execution_context import evidence_run, current_run_id
            with evidence_run(current_run_id()) as run_id:
                payload = self._run_challenge_impl(
                    work_dir=work_dir, challenge=challenge, recon=recon,
                    progress_callback=wrapped_cb,
                )
                payload = finalize_payload(work_dir=work_dir, challenge=challenge, payload=payload, run_id=run_id)
                if payload.get('flag_verified'):
                    self.method_learner.learn(challenge=challenge, payload=payload)
                return payload
        except Exception as exc:  # noqa: BLE001
            import traceback as _tb
            _tb.print_exc()
            hermes._push(
                '❌ hermes 异常兜底',
                '解题线程发生未捕获异常',
                f'{type(exc).__name__}: {exc}\n已上报，任务标记失败而不是卡死。可删除任务重跑。',
                status='failed',
            )
            return {
                'success': False, 'flag': '', 'summary': f'解题异常: {exc}',
                'error': str(exc), 'exception': f'{type(exc).__name__}: {exc}',
            }
        finally:
            hermes.stop()

    def _run_challenge_impl(self, *, work_dir: Path, challenge: dict[str, Any], recon: dict[str, Any] | None = None, progress_callback=None) -> dict[str, Any]:
        work_dir = Path(work_dir)
        recon = recon or {}
        board = Blackboard(work_dir)

        # 断点续跑：上次尝试的事实回灌到干净黑板（prior_attempt.json 由 web 层失败/重试时打包），
        # 让 primary/collaborator/autonomous 各阶段一开局就能看到上一轮确认的成果。
        try:
            prior_path = work_dir / 'prior_attempt.json'
            if prior_path.exists() and not board.find_by_type('confirmed_fact'):
                prior = json.loads(prior_path.read_text(encoding='utf-8')) or {}
                for f in (prior.get('confirmed_facts') or [])[-15:]:
                    if isinstance(f, dict) and f.get('observation'):
                        board.add(
                            item_type='confirmed_fact',
                            value={'title': str(f.get('title') or '事实'), 'observation': str(f.get('observation') or '')},
                            source='PriorAttempt',
                            confidence=0.9,
                            tags=['prior', 'confirmed_fact'],
                        )
        except Exception:
            pass

        # Hermes 方法卡注入：同类题最近成功方法卡（局部副本，不污染调用方）
        category = challenge.get('category', 'Misc')
        hermes_cards = self.method_learner.retrieve(category, limit=3)
        if hermes_cards:
            challenge = dict(challenge)
            # 纵深防御：放进 challenge 的方法卡必须先剥离历史答案。
            # 该 challenge 会被下游 json.dumps 进提示词（autonomous_loop 的 question 段
            # 取前 2000 字符），原始 card dict 携带的 flag 会随之泄漏——
            # 实测：3 张 Web 卡即可让别题 flag 落进该窗口。
            challenge['_hermes_methods'] = _strip_answer_fields(hermes_cards)
            challenge['_hermes_methods_text'] = self.method_learner.to_text(category)

        try:
            rag_hits = self.rag.retrieve(challenge=challenge, work_dir=work_dir, limit=8)
        except Exception:
            rag_hits = []
        self._inject_rag_hits(board, rag_hits)

        # A Git attachment has a direct evidence path; do not mistake documentation URLs for targets.
        for git_dir in (work_dir / 'attachments').rglob('.git'):
            from ..tools.git_history import git_history_scan
            git_result = git_history_scan(str(git_dir.parent), context_dir=str(work_dir / 'attachments'))
            board.add(item_type='git_history_evidence', value=git_result, source='GitHistory', confidence=0.9)
            if progress_callback:
                progress_callback('Git 历史与分段解码', json.dumps({
                    'tool': 'git_history_scan', 'args': {'path': str(git_dir.parent), 'context_dir': str(work_dir / 'attachments')},
                    'thought': '附件保留了 Git 历史；检查当前文件和历史版本中的编码片段，并保留提交与文件来源。',
                    'observation': git_result,
                    'conclusion': '按编号拼接已提取且没有冲突的片段。' if git_result.get('candidate') else '尚未得到完整且无冲突的分段答案，继续分析其他证据。',
                    'next_action': '对候选答案进行独立验收。' if git_result.get('candidate') else '结合已读取的 Git 证据选择下一项实验。'
                }, ensure_ascii=False))
            if git_result.get('candidate'):
                return {'flag': git_result['candidate'], 'success': True,
                        'summary': '从附件和 Git 历史中解码编号片段，再按编号拼接出候选。',
                        'steps_run': [{'title': 'Git 历史与分段解码', 'output': json.dumps(git_result, ensure_ascii=False)}]}
            break

        # round 1: primary
        payload, agent_cls = self._run_primary_once(work_dir=work_dir, challenge=challenge, recon=recon, board=board, progress_callback=progress_callback)
        payload['rag_hits'] = rag_hits
        cid = f"{challenge.get('category','?')}:{challenge.get('name','?')}"
        self.checkpoint.save(cid, "primary", challenge, payload, {"agent": agent_cls.__name__})

        # 行为驱动闭环：在 primary 轮被阈值打断时，真实采取动作
        if payload.get('stopped_by_threshold'):
            level = (payload.get('threshold_state') or {}).get('level', 'normal')
            actions = payload.get('threshold_actions', {}) or {}
            if level in ('soft_warn', 'inject_hint'):
                retry_challenge = self._augment_challenge_for_retry(challenge, actions)
                board.add(item_type='threshold_retry', value=level, source='PMAgent', confidence=0.9, tags=['threshold', level], meta=actions)
                payload2, _ = self._run_primary_once(work_dir=work_dir, challenge=retry_challenge, recon=recon, board=board, progress_callback=progress_callback)
                payload2['rag_hits'] = rag_hits
                payload2['threshold_round'] = level
                payload = payload2
            elif level == 'hard_stop':
                payload['forced_review'] = True
                payload['takeover_report'] = self._build_takeover_report(challenge, payload, board)
                payload['rag_hits'] = rag_hits
                return payload

        collaborators = []
        if not payload.get('success'):
            collab_candidates = self._pick_collaborators(challenge, board)
            chosen = collab_candidates if payload.get('threshold_state', {}).get('level') == 'reroute' or payload.get('threshold_actions', {}).get('expand_collaboration') else collab_candidates[:1]
            for collab_cls in chosen:
                board.add(item_type='collaborator_dispatch', value=collab_cls.__name__, source='PMAgent', confidence=0.8, tags=['collaborator'], meta={})
                collab = collab_cls(llm=self.llm, work_dir=work_dir, challenge=challenge, recon=recon or {}, tools_cfg=self.tools_cfg, tool_registry=self.tool_registry, step_hook=self._make_step_hook(), progress_callback=progress_callback)
                collab_payload = collab.run()
                collab_payload = self.thresholds.apply(collab_payload)
                collaborators.append({'agent': collab_cls.__name__, 'result': collab_payload})
                if collab_payload.get('success'):
                    payload['collaborators'] = collaborators
                    collab_payload['rag_hits'] = rag_hits
                    self.checkpoint.delete(cid)  # 成功解题，清理存档
                    return collab_payload
                if collab_payload.get('stopped_by_threshold') and (collab_payload.get('threshold_state') or {}).get('level') == 'hard_stop':
                    collab_payload['forced_review'] = True
                    collab_payload['takeover_report'] = self._build_takeover_report(challenge, collab_payload, board)
                    collab_payload['rag_hits'] = rag_hits
                    return collab_payload

        # hard_stop 后不再进入普通 helper 链
        if (payload.get('threshold_state') or {}).get('level') == 'hard_stop' and not payload.get('success'):
            payload['forced_review'] = True
            payload['takeover_report'] = self._build_takeover_report(challenge, payload, board)
            payload['rag_hits'] = rag_hits
            return payload

        if not payload.get('success'):
            diagnosis = analyze_failure(challenge, payload, work_dir)
            helper_payload = run_helper_chain(diagnosis=diagnosis, challenge=challenge, work_dir=work_dir, context=payload)
            payload['diagnosis'] = diagnosis
            payload['helper'] = helper_payload
            self.checkpoint.save(cid, "helper", challenge, payload, {"diagnosis": str(diagnosis)[:500]})
            final_flag = self._extract_final_flag_from_helper(helper_payload, challenge)
            if final_flag:
                payload['flag'] = final_flag
                payload['success'] = True
                board.add(item_type='final_flag', value=final_flag, source='PMAgent', confidence=0.95, tags=['final_flag'], meta={'source': 'helper_chain'})
                self.checkpoint.delete(cid)  # 成功，清理存档

        # 最后进入真正的自主续跑循环
        if not payload.get('success'):
            board.add(item_type='autonomous_dispatch', value='AutonomousSolveLoop', source='PMAgent', confidence=0.9, tags=['autonomous', 'dispatch'], meta={'reason': 'primary_collaborator_helper_failed'})
            auto_payload = self._run_autonomous_loop(work_dir=work_dir, challenge=challenge, recon=recon, board=board, context=payload, progress_callback=progress_callback)
            payload = self._merge_autonomous_payload(payload, auto_payload)
            self.checkpoint.save(cid, "autonomous", challenge, payload, {"auto_steps": auto_payload.get('steps_run', [])[:5]})

        if payload.get('threshold_state', {}).get('level') == 'hard_stop' and not payload.get('success'):
            payload['forced_review'] = True
            payload['takeover_report'] = self._build_takeover_report(challenge, payload, board)

        # Hermes 兜底解题（主解仍以子 Agent 为主）：按最近成功方法卡的计划序列重放攻击
        if not payload.get('success'):
            replay_payload = self._run_hermes_replay(
                work_dir=work_dir, challenge=challenge, payload=payload,
                progress_callback=progress_callback,
            )
            if replay_payload and replay_payload.get('success') and replay_payload.get('flag'):
                payload['flag'] = replay_payload['flag']
                payload['success'] = True
                payload['hermes_replay'] = replay_payload

        payload['rag_hits'] = rag_hits
        if payload.get('success'):
            # Hermes 学习：成功解题 → 提炼方法卡（构成可复用方法）
            try:
                card = self.method_learner.learn(challenge=challenge, payload=payload)
                if card and progress_callback is not None:
                    progress_callback('📚 hermes 学习方法卡', json.dumps({
                        'event_id': f"hermes-learn-{card.get('created_at', '')}",
                        'stage': 'hermes', 'tool': 'hermes', 'status': 'completed',
                        'thought': '解题成功，Hermes 已提炼方法卡供下次同类题参考',
                        'summary': f"方法卡: {card.get('challenge_name', '')} → "
                                   f"工具链 {', '.join(card.get('tools_used', [])[:6])}",
                        'observation': card.get('summary', ''),
                    }, ensure_ascii=False))
            except Exception:
                pass
            self.checkpoint.delete(cid)  # 成功解题，清理存档
        return payload
