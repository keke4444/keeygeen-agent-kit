"""PMAgent：1+5 中的 1，负责监督与调度，不做底层具体求解"""
from __future__ import annotations
from pathlib import Path
from typing import Any
from copy import deepcopy

from .dispatcher import Dispatcher
from .thresholds import ThresholdController
from .autonomous_loop import AutonomousSolveLoop
from ..diagnosis import analyze_failure, run_helper_chain
from ..blackboard import Blackboard
from ..tools.registry import ToolRegistry
from ..tools.inspect import inspect_file, tail_decode
from ..tools import LocalPythonTool, LocalShellTool, SSHShellTool
from ..review import validate_flag_candidate
from ..rag import RAGRetriever
from ..checkpoint import CheckpointManager
from ..skills_manager import SkillManager
from ..toolbox_service import CTFToolbox


class PMAgent:
    def __init__(self, *, llm, root: Path, tools_cfg: dict[str, str] | None = None):
        self.llm = llm
        self.root = Path(root)
        self.tools_cfg = tools_cfg or {}
        self.dispatcher = Dispatcher()
        self.thresholds = ThresholdController()
        self.tool_registry = ToolRegistry(self.root)
        self.rag = RAGRetriever(self.root)
        self.checkpoint = CheckpointManager(str(root / "checkpoints"))
        self.skills = SkillManager(extra_paths=[str(Path(__file__).resolve().parent.parent / "skills")])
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

        def tool_parse_url(url: str):
            pu = urlparse(url)
            return {'host': f'{pu.scheme}://{pu.netloc}{pu.path}', 'query': {k: [unquote(v) for v in vals] for k, vals in parse_qs(pu.query).items()}}

        def tool_ascii_extract(path: str, min_len: int = 6):
            data = Path(path).read_bytes()
            return [x.decode('utf-8', errors='replace') for x in re.findall(rb'[ -~]{%d,}' % min_len, data)]

        def tool_strings(path: str, min_len: int = 6):
            strings_bin = shutil.which('strings')
            if not strings_bin:
                return tool_ascii_extract(path, min_len)
            proc = subprocess.run([strings_bin, str(path), '-n', str(min_len)], capture_output=True, text=True, errors='replace')
            return proc.stdout.splitlines()

        def tool_http_recon(url: str):
            from ..instance.recon import http_recon
            return http_recon(url)

        def tool_checksec(path: str):
            checksec_bin = shutil.which('checksec')
            if not checksec_bin:
                return {'error': 'checksec_not_found'}
            proc = subprocess.run([checksec_bin, '--file=' + str(path)], capture_output=True, text=True, errors='replace')
            return {'stdout': proc.stdout, 'stderr': proc.stderr, 'returncode': proc.returncode}

        self.tool_registry.register('inspect_file', tool_inspect_file)
        self.tool_registry.register('ctf_environment', tool_ctf_environment)
        self.tool_registry.register('ctf_list_tools', tool_ctf_list_tools)
        self.tool_registry.register('ctf_tool_help', tool_ctf_tool_help)
        self.tool_registry.register('ctf_run_tool', tool_ctf_run_tool)
        self.tool_registry.register('tail_decode', tool_tail_decode)
        self.tool_registry.register('base_decode', tool_base_decode)
        self.tool_registry.register('qr_decode', tool_qr_decode)
        self.tool_registry.register('parse_url', tool_parse_url)
        self.tool_registry.register('ascii_extract', tool_ascii_extract)
        self.tool_registry.register('strings', tool_strings)
        self.tool_registry.register('http_recon', tool_http_recon)
        self.tool_registry.register('checksec', tool_checksec)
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
            if 'http' in values or 'https://' in values:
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

    def _merge_autonomous_payload(self, payload: dict[str, Any], auto_payload: dict[str, Any]) -> dict[str, Any]:
        payload.setdefault('autonomous_loop', auto_payload)
        payload.setdefault('steps_run', [])
        payload['steps_run'].extend(auto_payload.get('steps_run', []) or [])
        if auto_payload.get('react_steps'):
            payload['react_steps'] = (payload.get('react_steps') or []) + auto_payload.get('react_steps', [])
        if auto_payload.get('success') and auto_payload.get('flag'):
            payload['flag'] = auto_payload.get('flag', '')
            payload['success'] = True
            payload['summary'] = (payload.get('summary') or '') + ' [autonomous_loop] 找到通过 review 的 flag。'
        else:
            payload['summary'] = (payload.get('summary') or '') + ' [autonomous_loop] ' + str(auto_payload.get('summary', ''))
        return payload

    def _run_autonomous_loop(self, *, work_dir: Path, challenge: dict[str, Any], recon: dict[str, Any], board: Blackboard, context: dict[str, Any], progress_callback=None) -> dict[str, Any]:
        # 注入对应分类的 skill 知识
        cat = challenge.get('category', 'Misc')
        skills_text = self.skills.format_for_prompt(selected=[cat.lower()] if self.skills.get(cat.lower()) else None)
        if skills_text:
            context = dict(context)
            context['_skills_text'] = skills_text[:3000]
        loop = AutonomousSolveLoop(
            llm=self.llm,
            work_dir=work_dir,
            challenge=challenge,
            recon=recon,
            tool_registry=self.tool_registry,
            board=board,
            max_steps=int(self.tools_cfg.get('autonomous_max_steps', 12)),
            progress_callback=progress_callback,
        )
        return loop.run(context=context)

    def run_challenge(self, *, work_dir: Path, challenge: dict[str, Any], recon: dict[str, Any] | None = None, progress_callback=None) -> dict[str, Any]:
        work_dir = Path(work_dir)
        recon = recon or {}
        board = Blackboard(work_dir)

        try:
            rag_hits = self.rag.retrieve(challenge=challenge, work_dir=work_dir, limit=8)
        except Exception:
            rag_hits = []
        self._inject_rag_hits(board, rag_hits)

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
        payload['rag_hits'] = rag_hits
        if payload.get('success'):
            self.checkpoint.delete(cid)  # 成功解题，清理存档
        return payload
