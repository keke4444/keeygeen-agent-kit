"""主控调度：fetch / solve / reproduce / wp"""
from __future__ import annotations
from pathlib import Path
from dataclasses import asdict
from typing import Any
import json
import threading

from .config import Config
from .logger import get_logger
from .workspace import Workspace, Challenge
from .classifier import classify, safe_slug
from .auth import build_session
from .platforms import detect_platform
from .instance import InstanceManager
from .llm import build_failover
from .llm.router import build_vision_client
from .solvers import get_solver
from .reproduce import build as build_reproduce
from .wp import write_wp
from .wp.generator import build_wp_evidence
from .diagnosis import analyze_failure, run_helper_chain
from .orchestrator import PMAgent
from .memory import KnowledgeWriteback


def _record_submit_to_ledger(cdir: Path, ch: Any, result: Any) -> str:
    """把平台提交回执写回 VerificationLedger —— 这是**唯一**能产生 solve_status=verified 的地方。

    此前台账只记到"本地 review 通过"（has_candidate），提交结果无处落地，
    于是"提交被拒"与"提交成功"在记录上不可区分，也无从追溯。
    用 verification.classify_submit_result 归一（accepted/rejected/timeout/network_error/error/skipped），
    只有 accepted 才回写 ch.flag_verified=True 与 solve_status=verified。

    返回归一后的 outcome（失败返回 ''）。
    """
    try:
        from .verification import (VerificationLedger, propose_candidate, record_verification,
                                   is_verified, solve_status_for, classify_submit_result,
                                   SOLVE_VERIFIED)
    except Exception:
        return ''
    try:
        ch_dict = asdict(ch) if hasattr(ch, '__dataclass_fields__') else dict(ch or {})
        ledger = VerificationLedger(cdir)
        outcome, detail = classify_submit_result(result)
        saved_path = cdir / 'solve' / 'result.json'
        saved = json.loads(saved_path.read_text(encoding='utf-8')) if saved_path.exists() else {}
        cand = propose_candidate(
            run_id=str(saved.get('run_id') or ''),
            challenge=ch_dict,
            flag=str(getattr(ch, 'flag', '') or ''),
            source='platform_submit',      # 非模型自报，不走注入校验：平台已判真伪
            evidence='',
            ledger=ledger,
        )
        if not getattr(cand, 'accepted_as_candidate', False):
            ledger.append('run', {
                'solve_status': solve_status_for(cand, None),
                'submit_outcome': outcome,
                'candidate_reject_reason': str(getattr(cand, 'reject_reason', '') or ''),
            })
            return outcome
        rec = record_verification(candidate=cand, method='platform_submit',
                                  outcome=outcome, detail=detail, ledger=ledger)
        status = solve_status_for(cand, is_verified([rec]))
        ledger.append('run', {
            'solve_status': status,
            'submit_outcome': outcome,
            'platform_detail': str(detail)[:200],
        })
        if status == SOLVE_VERIFIED:
            # 平台确认为真：这是唯一让 flag_verified 为真的信号
            try:
                ch.flag_verified = True
                ch.solved = True
                saved.update(flag_verified=True, success=True, solve_status=SOLVE_VERIFIED, verification=rec.to_dict())
                saved_path.write_text(json.dumps(saved, ensure_ascii=False, indent=2), encoding='utf-8')
                if hasattr(ch, 'solve_status'):
                    ch.solve_status = SOLVE_VERIFIED
            except Exception:
                pass
        return outcome
    except Exception:
        return ''


class Agent:
    @property
    def _skip_recon(self) -> bool:
        """线程局部 skip_recon：旧赋值点（agent._skip_recon = ...）自动转发到
        当前线程，多线程并发解题时互不污染。"""
        return bool(getattr(self._skip_recon_tl, 'value', False))

    @_skip_recon.setter
    def _skip_recon(self, value: Any) -> None:
        self._skip_recon_tl.value = bool(value)

    def __init__(self, cfg: Config, root: Path):
        self.cfg = cfg
        self.root = root
        self.log = get_logger("ctfagent", root / ".ctfagent.log")
        main_llm_cfg = cfg.llm.primary_cfg('main')
        main_fallback_cfg = cfg.llm.fallback_cfg('main')
        llm = build_failover(
            main_llm_cfg, main_fallback_cfg,
            alternate=cfg.llm.alternate,
            primary_only=cfg.llm.primary_only,
            wait_threshold_seconds=cfg.llm.wait_threshold_seconds,
        ) if main_llm_cfg.get('api_key') else None
        vision_cfg = cfg.llm.vision_cfg()
        vision_llm = build_vision_client(vision_cfg) if vision_cfg else None
        self.pm = PMAgent(
            llm=llm,
            root=root,
            tools_cfg=cfg.tools,
            vision_llm=vision_llm,
        )
        self.knowledge = KnowledgeWriteback(root / '.ctfagent_knowledge')
        self.llm = self.pm.llm
        # 线程局部 _skip_recon：web 多线程并发解题时，一道题的 no_recon 设置
        # 只影响它自己的线程，不会污染其他并发题（旧实现是共享实例属性会串线）。
        self._skip_recon_tl = threading.local()

    # ---- fetch ----
    def fetch(self, *, url: str, name: str,
              cookie_header: str = "", cookie_file: Path | None = None,
              username: str = "", password: str = "") -> Workspace:
        sess = build_session(
            user_agent=self.cfg.http.user_agent,
            proxy=self.cfg.http.proxy,
            cookie_header=cookie_header,
            cookie_file=cookie_file,
        )
        adapter = detect_platform(sess, url)
        self.log.info("识别平台为：%s", adapter.name)
        if username and password and adapter.name == "ctfd":
            from .auth import ctfd_login
            ok = ctfd_login(sess, url, username, password)
            self.log.info("CTFd 登录 %s", "成功" if ok else "失败")

        result = adapter.list_challenges()
        self.log.info("拉到 %d 道题", len(result.challenges))

        ws = Workspace(self.root, name)
        ws.save_meta({"url": url, "platform": adapter.name, "name": name,
                       "extra": result.meta})

        chs: list[Challenge] = []
        aliases = (self.cfg.categories or {}).get("aliases") or {}
        for raw in result.challenges:
            cat = classify(raw.get("raw_category", ""),
                            raw.get("name", ""),
                            raw.get("description", ""),
                            extra_aliases=aliases)
            ch = Challenge(
                id=str(raw.get("id", "")),
                name=raw.get("name", "") or "unnamed",
                category=cat,
                raw_category=raw.get("raw_category", ""),
                description=raw.get("description", ""),
                points=int(raw.get("points") or 0),
                files=raw.get("files") or [],
                tags=raw.get("tags") or [],
            )
            cdir = ws.challenge_dir(ch)
            for fi in ch.files:
                local = cdir / "attachments" / safe_slug(fi.get("name", "file.bin"))
                got = adapter.download(fi.get("url", ""), local)
                fi["local"] = str(got) if got else ""
                self.log.info("附件 %s -> %s", fi.get("name"), "OK" if got else "失败")
            chs.append(ch)

        ws.save_index(chs)
        self.log.info("索引已写入 %s", ws.index_file)
        return ws

    def solve(self, name: str, *, slug: str | None = None,
              auto: bool = True, progress_callback=None) -> dict[str, Any]:
        ws = Workspace(self.root, name)
        targets: list[Challenge]
        if slug:
            c = ws.find(slug)
            if not c:
                raise SystemExit(f"未找到题目: {slug}")
            targets = [c]
        else:
            targets = ws.load_index()

        skip_recon = bool(getattr(self._skip_recon_tl, 'value', False))
        # 并行解题：多题并发跑（比赛模式下串行会错过窗口；并发上限可配）
        parallel = max(1, int(self.cfg.tools.get('solve_parallel', '3') or 3))
        out: dict[str, Any] = {}
        if len(targets) <= 1 or parallel <= 1:
            for ch in targets:
                self._solve_one(ws, ch, auto=auto, skip_recon=skip_recon,
                                progress_callback=progress_callback, out=out)
        else:
            from concurrent.futures import ThreadPoolExecutor
            import threading
            lock = threading.Lock()
            self.log.info("并行解题：%d 题，并发 %d", len(targets), parallel)
            with ThreadPoolExecutor(max_workers=parallel) as pool:
                futures = {}
                for ch in targets:
                    futures[pool.submit(self._solve_one, ws, ch, auto=auto,
                                        skip_recon=skip_recon,
                                        progress_callback=None, out=None)] = ch
                for fut in futures:
                    ch = futures[fut]
                    payload = fut.result()
                    with lock:
                        out[ch.name] = payload

        # 必须传内存里那批对象：`ws.load_index()` 会从磁盘重读，
        # 把本轮到 _solve_one 里写下的 solved/flag/flag_verified 全部丢掉
        # （不带 slug 的批量解题因此永远存不下战果——实测：某题 result.json 为
        #   success=True/flag=CTF{...}，challenge.json 却是 solved=false/flag=""）。
        ws.save_index(targets)
        return out

    def _solve_one(self, ws: Workspace, ch: Challenge, *, auto: bool,
                   skip_recon: bool, progress_callback=None,
                   out: dict[str, Any] | None = None) -> dict[str, Any]:
        """解单题：供串行/并行共用。返回 {flag, ok} 并可选并入 out。"""
        cdir = ws.challenge_dir(ch)
        self.log.info("==> %s/%s", ch.category, ch.name)
        adapter = None
        recon: dict[str, Any] = {}
        meta_path = ws.meta_file
        meta = json.loads(meta_path.read_text(encoding="utf-8")) if meta_path.exists() else {}
        direct_local_target = meta.get("platform") == "local-workbench" and bool((ch.instance or {}).get("url"))
        if not skip_recon and not direct_local_target and not (ch.instance or "://" in (ch.description or "")):
            if meta.get("url"):
                sess = build_session(user_agent=self.cfg.http.user_agent, proxy=self.cfg.http.proxy)
                adapter = detect_platform(sess, meta["url"])
                im = InstanceManager(adapter)
                im.request(ch)
        if not skip_recon and ch.instance and not direct_local_target:
            im = InstanceManager(adapter) if adapter else None
            if im is None:
                meta = json.loads(ws.meta_file.read_text(encoding="utf-8"))
                sess = build_session(user_agent=self.cfg.http.user_agent, proxy=self.cfg.http.proxy)
                adapter = detect_platform(sess, meta.get("url", ""))
                im = InstanceManager(adapter)
            recon = im.explore(ch, cdir)
        payload: dict[str, Any] = {}
        if auto:
            payload = self.pm.run_challenge(work_dir=cdir, challenge=asdict(ch), recon=recon, progress_callback=progress_callback)
            (cdir / "solve" / "result.json").write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
            polish = ""
            if self.llm and self.llm.available():
                evidence = build_wp_evidence(asdict(ch), recon, payload)
                polish = self.llm.chat(
                    "你是 CTF 题解作者。请根据下面的真实执行证据，写一篇让初学者能照着复现的中文题解。\n"
                    "要求：\n"
                    "1. 直接从漏洞/编码/算法的关键判断讲起，不写空泛总结。\n"
                    "2. 按 0x00、0x01… 分步；每步写清为什么做、执行的命令或 Payload、关键输出、它如何导向下一步。\n"
                    "3. Pwn 解释偏移、地址、调用约定和 ROP 链；Web 解释入口、过滤与绕过；Crypto/Reverse/Misc 解释识别依据和算法。\n"
                    "4. 保留真实可复制的完整脚本或命令，并说明本地/远程参数如何切换。\n"
                    "5. 不得编造未执行的命令、地址、输出或 flag；证据不足就明确写出。\n"
                    "6. 不要输出文章标题、Flag 章节、泛泛的反思，也不要粘贴大段原始日志。\n\n"
                    "真实证据：\n" + evidence
                ).text
            write_wp(cdir, asdict(ch), recon, payload, polish)
            self.knowledge.write(challenge=asdict(ch), payload=payload)
            # flag_verified 只在"确实有 flag 且经过本地 review"时才为真。
            # 旧默认值 True 会让"没解出"也显示成"已验证"——实测某题 flag="" 却是
            # flag_verified=true，且与 workspace.py 里该字段的默认值 False 自相矛盾。
            # 注意：这不改变提交行为（提交循环本就要求 ch.flag 非空），只纠正记录。
            ch.flag_verified = bool(payload.get('flag_verified', False)) and payload.get('solve_status') == 'verified'
            ch.flag = str(payload.get('flag') or '')
            ch.solved = ch.flag_verified
            # 台账状态（verification.py 推导）：让"仅有候选"与"已验证"在题面记录上可区分。
            # 仅当 Challenge 数据类声明了该字段时才写——未声明则是空操作，
            # 既不报错也不会让 challenge.json 出现半截状态（字段随后续变更补上）。
            if hasattr(ch, 'solve_status'):
                ch.solve_status = str(payload.get('solve_status') or '')
            if ch.flag_verified and payload.get('flag'):
                ch.solved = True
                ch.flag = payload['flag']
        result = {"flag": payload.get('flag', ''), "ok": bool(payload.get('flag_verified')),
                  "solve_status": payload.get('solve_status', 'no_candidate'),
                  "run_status": payload.get('run_status', 'run_completed'),
                  "submit_eligible": bool(payload.get('submit_eligible')), "run_id": payload.get('run_id', ''),
                  "candidate": payload.get('candidate', {}), "evidence_refs": payload.get('evidence_refs', [])}
        if out is not None:
            out[ch.name] = result
        build_reproduce(asdict(ch), recon, cdir / "reproduce")
        return result

    def reproduce(self, name: str, slug: str | None = None) -> list[Path]:
        ws = Workspace(self.root, name)
        targets = [ws.find(slug)] if slug else ws.load_index()
        out: list[Path] = []
        for ch in [c for c in targets if c]:
            cdir = ws.challenge_dir(ch)
            recon_file = cdir / "recon.json"
            recon = json.loads(recon_file.read_text(encoding="utf-8")) if recon_file.exists() else {}
            out += build_reproduce(asdict(ch), recon, cdir / "reproduce")
        return out

    def write_wp(self, name: str, slug: str | None = None) -> list[Path]:
        ws = Workspace(self.root, name)
        targets = [ws.find(slug)] if slug else ws.load_index()
        outs: list[Path] = []
        for ch in [c for c in targets if c]:
            cdir = ws.challenge_dir(ch)
            recon_file = cdir / "recon.json"
            recon = json.loads(recon_file.read_text(encoding="utf-8")) if recon_file.exists() else None
            res_file = cdir / "solve" / "result.json"
            res = json.loads(res_file.read_text(encoding="utf-8")) if res_file.exists() else None
            polish = ""
            if self.llm and self.llm.available() and res:
                evidence = build_wp_evidence(asdict(ch), recon, res)
                polish = self.llm.chat(
                    "请把下面的真实执行证据整理成可复现的中文 CTF 题解。"
                    "按 0x00、0x01… 分步说明判断依据、实际命令/Payload、关键输出和结论；"
                    "给出完整可复制脚本。不得编造证据中没有的内容，不写泛泛反思，不输出标题或 Flag 章节。\n\n"
                    + evidence
                ).text
            outs.append(write_wp(cdir, asdict(ch), recon, res, polish))
        return outs


    def autopwn_ctf(self, *, url: str, name: str,
                    cookie_header: str = '', cookie_file: Path | None = None,
                    username: str = '', password: str = '',
                    slug: str | None = None, auto_submit: bool = True,
                    skip_recon: bool = False) -> dict[str, Any]:
        ws = self.fetch(url=url, name=name, cookie_header=cookie_header, cookie_file=cookie_file, username=username, password=password)
        if skip_recon:
            self._skip_recon_tl.value = True
        result = self.solve(name, slug=slug, auto=True)
        submissions, platform = self.submit_candidates(ws=ws, result=result, url=url, cookie_header=cookie_header, cookie_file=cookie_file, username=username, password=password, slug=slug) if auto_submit else ({}, '')
        return {'fetch_root': str(ws.root), 'solve': result, 'submit': submissions, 'platform': platform}

    def submit_candidates(self, *, ws, result, url='', cookie_header='', cookie_file=None,
                          username='', password='', slug=None):
        meta = json.loads(ws.meta_file.read_text(encoding='utf-8')) if ws.meta_file.exists() else {}
        sess = build_session(
            user_agent=self.cfg.http.user_agent,
            proxy=self.cfg.http.proxy,
            cookie_header=cookie_header,
            cookie_file=cookie_file,
        )
        adapter = detect_platform(sess, meta.get('url', url))
        if username and password and adapter.name == 'ctfd':
            from .auth import ctfd_login
            ctfd_login(sess, url, username, password)
        submissions: dict[str, Any] = {}
        if True:
            targets = [ws.find(slug)] if slug else ws.load_index()
            for ch in [c for c in targets if c and c.flag]:
                saved_path = ws.challenge_dir(ch) / 'solve' / 'result.json'
                saved = json.loads(saved_path.read_text(encoding='utf-8')) if saved_path.exists() else {}
                if not saved.get('submit_eligible'):
                    # 提交软闸门：未经确认（可疑图像来源）的 flag 不盲目 POST
                    submissions[ch.name] = {'skipped': 'suspicious_flag_unverified'}
                    _record_submit_to_ledger(ws.challenge_dir(ch), ch, submissions[ch.name])
                    continue
                submit = adapter.submit_flag(ch.id, ch.flag)
                submissions[ch.name] = submit
                # 回执写台账：只有平台 accepted 才产生 solve_status=verified
                outcome = _record_submit_to_ledger(ws.challenge_dir(ch), ch, submit)
                if outcome == 'accepted':
                    saved = json.loads((ws.challenge_dir(ch) / 'solve/result.json').read_text(encoding='utf-8'))
                    self.pm.method_learner.learn(challenge=asdict(ch), payload=saved, source='platform_verified')
                    self.knowledge.write(challenge=asdict(ch), payload=saved)
                    result.setdefault(ch.name, {}).update(ok=True, solve_status='verified', flag_verified=True)

                if outcome:
                    submissions[ch.name] = dict(submit) if isinstance(submit, dict) else submit
                    if isinstance(submissions[ch.name], dict):
                        submissions[ch.name]['submit_outcome'] = outcome
            # 台账可能把 ch.flag_verified/solve_status 提升为已验证，落盘一次
            try:
                ws.save_index(targets)
            except Exception:
                pass
        return submissions, adapter.name
