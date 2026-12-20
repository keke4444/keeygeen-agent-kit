from __future__ import annotations
from pathlib import Path
import re
import os
from .base import BaseDomainAgent
from ..react import ReactLoop
from ..solvers.base import SolverResult


class MiscAgent(BaseDomainAgent):
    category = 'Misc'
    solver_cls = None
    agent_name = 'MiscAgent'
    tool_preferences = ['png_hidden_zip', 'qr_decode', 'extract_embedded_images', 'read_image_text', 'verify_08_glyphs', 'base_decode', 'binwalk', 'external_artifact']

    def run(self) -> dict:
        loop = ReactLoop()
        result = SolverResult()
        # 进度回调：MiscAgent override run()，必须手动 attach，否则 result.add() 的
        # 实时推理事件全部丢失（与其他方向 BaseDomainAgent.run() 的时序 bug 同类）。
        if self.progress_callback is not None:
            result.attach_progress_callback(self.progress_callback)
        attachments = []
        repositories = []
        for directory, dirs, files in os.walk(self.work_dir / 'attachments'):
            if '.git' in dirs:
                repositories.append(Path(directory))
            dirs[:] = sorted(d for d in dirs if d not in {'.git', 'node_modules', '__pycache__', '.venv'})
            attachments.extend(Path(directory) / name for name in sorted(files))
        for repo in repositories:
            result.add('发现 Git 仓库', str(repo.relative_to(self.work_dir)) + '；用 git -C 查看提交、分支和历史文件，无需逐个扫描 Git 内部对象。')
        loop.record(thought='先识别附件类型', action='enumerate_attachments', observation=f'count={len(attachments)}', progress_score=0.1, confidence=0.7)

        for f in attachments:
            # 共享工具：inspect_file
            info_r = self.tool_registry.run('inspect_file', path=str(f)) if self.tool_registry else {'ok': False, 'result': {}}
            info = info_r.get('result') or {'path': str(f), 'type': 'Unknown'}
            result.add(f'指纹 {f.name}', str(info))

            # 图片优先走确定性容器链，再试 QR。
            if info.get('type') in ('PNG', 'JPEG', 'GIF') and self.tool_registry:
                # PNG IEND 后尾随 ZIP 是高频 CTF 套路。成员名若含 4number/4digit，
                # 工具会有界爆破 0000-9999 并提取 flag，避免把 12 步浪费在重复扫码。
                if info.get('type') == 'PNG':
                    hidden_r = self.tool_registry.run(
                        'png_hidden_zip', path=str(f),
                        scratch_dir=str(self.work_dir / 'scratch' / 'png_hidden'),
                    )
                    hidden = hidden_r.get('result') or {}
                    if hidden.get('found'):
                        result.add(f'PNG 尾随 ZIP {f.name}', str({
                            'offset': hidden.get('zip_offset'),
                            'members': hidden.get('members'),
                            'encrypted': hidden.get('encrypted'),
                            'password_hint': hidden.get('password_hint'),
                        }))
                    if hidden.get('password'):
                        result.add(f'ZIP 密码 {f.name}', str(hidden.get('password')))
                    for item in hidden.get('extracted') or []:
                        result.add(f"ZIP 提取 {item.get('name', '')}", str(item.get('text', '')))
                    if hidden.get('flag'):
                        result.flag = str(hidden['flag'])
                        result.success = True
                        loop.record(
                            thought='检测到 PNG IEND 后尾随加密 ZIP，按成员名数字位数提示完成有界爆破并提取 flag',
                            action='png_hidden_zip', tool='png_hidden_zip',
                            args={'path': str(f)}, observation=str(hidden)[:2000],
                            progress_score=1.0, confidence=0.99,
                        )
                        continue

                # “图片末尾”是常见提示：先检查原始文件尾部的交错字节，
                # 再尝试二维码/像素隐写，避免把简单编码误判成复杂图像结构。
                tail_r = self.tool_registry.run('tail_decode', path=str(f))
                tail = tail_r.get('result') or {}
                candidate = tail.get('primary_candidate') if isinstance(tail, dict) else None
                value = str((candidate or {}).get('value') or '')
                if value:
                    result.add(f'文件尾部交错字节 {f.name}', value)
                    result.flag = value
                    result.success = True
                    loop.record(
                        thought='IEND 异常数据给出文件偏移，检测到隔位字节编码的 Flag',
                        action='tail_decode',
                        tool='tail_decode',
                        args={'path': str(f)},
                        observation=value,
                        progress_score=1.0,
                        confidence=0.99,
                    )
                    continue
                loop.record(thought='检测到图片，优先尝试二维码识别', action='qr_decode', tool='qr_decode', args={'path': str(f)}, observation='running', progress_score=0.3, confidence=0.8)
                qr_r = self.tool_registry.run('qr_decode', path=str(f))
                qr = (qr_r.get('result') or {}).get('value', '') if qr_r.get('ok') else ''
                if qr:
                    result.add(f'QR 识别 {f.name}', qr)
                    # 只有真正的 HTTP(S) URL 才拆参数。普通文本（例如 secret is here）
                    # 是已确认线索，不得错误拼成 "://secret is here"。
                    if qr.strip().lower().startswith(('http://', 'https://')):
                        loop.record(thought='二维码已识别为 URL，继续拆 URL 参数', action='parse_url', tool='parse_url', args={'url': qr}, observation='qr_url_found', progress_score=0.5, confidence=0.85)
                        parse_r = self.tool_registry.run('parse_url', url=qr)
                        parsed = parse_r.get('result') if parse_r.get('ok') else {}
                        if parsed and parsed.get('ok', True):
                            result.add(f'QR URL 主机 {f.name}', str(parsed.get('host', '')))
                            for k, vals in (parsed.get('query') or {}).items():
                                for v in vals:
                                    result.add(f'QR 参数 {k} {f.name}', str(v))
                                    # 长参数再走共享 base_decode
                                    if self.tool_registry and len(str(v)) >= 8:
                                        dec_r = self.tool_registry.run('base_decode', text=str(v))
                                        if dec_r.get('ok'):
                                            for item in dec_r.get('result', []):
                                                result.add(f"QR 参数解码 {k}/{item.get('type')} {f.name}", str(item.get('value', '')))
                    else:
                        loop.record(thought='二维码已识别为普通文本，保留为已确认线索并继续检查图片容器/隐写', action='qr_signal', tool='qr_decode', args={'path': str(f)}, observation=qr, progress_score=0.5, confidence=0.95)

            # 兜底：原始文本扫描
            try:
                data = f.read_bytes()
                strings = [x.decode('utf-8', errors='replace') for x in re.findall(rb'[ -~]{6,}', data)]
                hot = [s for s in strings if any(k in s.lower() for k in ('flag', 'ctf', 'http', 'key', 'qr'))]
                if hot:
                    if len(data) > 20000:
                        # 大随机文件（如"谁多谁少"类 63KB 噪声）里 FLAG_RE 极易命中假 flag
                        # （如 ibdR1{^e9iG%}）：只喂带 flag{/ctf{/key{ 前缀的线索，避免假 success。
                        strict = [s for s in hot if re.search(r'\b(?:flag|ctf|key)\{[^}\s]{4,}', s, re.IGNORECASE)]
                        if strict:
                            result.add(f'ASCII 线索 {f.name}', '\n'.join(strict[:80]))
                    else:
                        result.add(f'ASCII 线索 {f.name}', '\n'.join(hot[:80]))
            except Exception:
                pass

        # 只序列化公开字段：result.__dict__ 含 _progress_cb/_step_hook 函数对象，
        # 直接 copy 会导致 checkpoint.save 的 json.dumps 崩溃（任务线程死掉、状态卡 running）。
        payload = {k: v for k, v in result.__dict__.items() if not k.startswith('_')}
        payload['react_steps'] = loop.summary()
        self.blackboard.add(item_type='react_steps', value=payload['react_steps'], source=self.agent_name, confidence=0.7, tags=['react', 'misc'], meta={})
        if payload.get('flag'):
            from ..review import validate_flag_candidate
            check = validate_flag_candidate(payload['flag'], self.challenge)
            if not check['ok']:
                payload['summary'] = f"候选值 {payload['flag']!r} 未通过 review: {check['reason']}"
                payload['success'] = False
                payload['flag'] = ''
        return payload
