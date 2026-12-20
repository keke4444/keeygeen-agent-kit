"""Native CTF lifecycle helpers. No inference, replay, or solve at import time."""
from __future__ import annotations
import hashlib
import json
from pathlib import Path
import shutil


def failed_result(result):
    return isinstance(result, dict) and (result.get('ok') is False or
        isinstance(result.get('result'), dict) and result['result'].get('ok') is False)


def stage_summary(records, rounds, path):
    failures = sum(failed_result(r['result']) for r in records)
    rows = [f'本轮达到 {rounds} 轮执行预算，任务待续接，尚未确认解题完成。',
            f'本轮调用 {len(records)} 次工具，其中 {failures} 次返回失败。',
            '最近执行记录（工具输出摘录，不能直接视作结论）：']
    for record in records[-8:]:
        raw = record['result']
        detail = raw.get('result', raw) if isinstance(raw, dict) else raw
        if isinstance(detail, dict):
            detail = {k: detail[k] for k in ('ok', 'error', 'returncode', 'stdout', 'stderr', 'workspace', 'results') if k in detail} or detail
        rendered = json.dumps(detail, ensure_ascii=False, default=str)
        rows.append('- ' + record['tool'] + (' [失败] ' if failed_result(raw) else ' [已返回] ') + rendered[:1200])
    rows += [f'完整会话与工具结果已保存：{path}',
             '请在当前对话继续说明下一步；会延续同一实例和历史，不会自动重放已执行命令。']
    return '\n'.join(rows)


def register_solver_tools(agent, state, state_path, event=None):
    registry = agent.pm.tool_registry
    emit = event or (lambda *a, **kw: None)
    active = False

    def solve_challenge(competition: str, slug: str = '') -> dict:
        """对已导入的比赛工作区调用完整原生 Agent.solve；返回真实验证状态及证据。"""
        nonlocal active
        if active:
            return {'ok': False, 'error': 'recursive_solver_call'}
        from ctfagent.workspace import Workspace
        workspace = Workspace(agent.root, competition)
        if not workspace.load_index() or slug and not workspace.find(slug):
            return {'ok': False, 'error': 'challenge_not_imported', 'hint': '本地文件使用 solve_attachment(source, description)。'}
        active = True
        original = registry.run
        def traced(name, **args):
            emit('checkpoint')
            emit('tool', name='engine/' + name, arguments=args)
            result = original(name, **args)
            emit('tool_result', name='engine/' + name, result=result, is_error=failed_result(result))
            return result
        def progress(title, detail=''):
            emit('checkpoint')
            # The engine stores its full record itself; this channel is progress,
            # not a fabricated tool result or a replay of its reasoning.
            emit('notice', text='完整解题引擎 · ' + str(title))
        registry.run = traced
        try:
            emit('notice', text='已进入原生 Agent.solve：' + competition)
            result = agent.solve(competition, slug=slug or None, auto=True, progress_callback=progress)
            return {'ok': True, 'engine': 'Agent.solve', 'workspace': str(workspace.root),
                    'results': result, 'task_verified': bool(result) and all(isinstance(v, dict) and v.get('ok') is True for v in result.values())}
        except SystemExit as exc:
            return {'ok': False, 'error': str(exc)}
        finally:
            registry.run = original
            active = False

    def solve_attachment(source: str, description: str = '') -> dict:
        """用户要求解本地附件时使用：将一个真实文件导入独立题目工作区，再运行完整 Agent.solve。source 是实际附件绝对路径；description 为用户题面。不会猜测路径、解压或执行导入文件。"""
        if active:
            return {'ok': False, 'error': 'recursive_solver_call'}
        src = Path(source).expanduser()
        if not src.is_absolute() or not src.is_file():
            return {'ok': False, 'error': 'attachment_file_required', 'source': str(src)}
        from ctfagent.workspace import Workspace, Challenge
        from ctfagent.classifier import classify
        digest = hashlib.sha256()
        with src.open('rb') as stream:
            for chunk in iter(lambda: stream.read(1024 * 1024), b''):
                digest.update(chunk)
        identity = hashlib.sha256((str(state_path.resolve()) + str(src.resolve()) + digest.hexdigest()).encode()).hexdigest()[:24]
        name = 'native-attachment-' + identity
        ws = Workspace(agent.root, name)
        index = ws.load_index()
        if not index:
            ch = Challenge(id='N001', name=src.stem or 'attachment', category=classify('', src.name, description),
                           raw_category='', description=description)
            target = ws.challenge_dir(ch) / 'attachments' / src.name
            shutil.copy2(src, target)
            ch.files = [{'name': src.name, 'url': '', 'local': str(target.relative_to(ws.root))}]
            ws.save_meta({'name': name, 'platform': 'local-import', 'source': str(src.resolve()), 'sha256': digest.hexdigest()})
            ws.save_index([ch])
        elif description and index[0].description != description:
            index[0].description = description
            ws.save_index(index)
        state.setdefault('attachment_workspaces', {})[str(src.resolve())] = name
        from .store import RunStore
        RunStore._write(state_path, state)
        emit('notice', text='附件已导入：' + str(ws.root))
        return solve_challenge(name, 'N001')

    registry.register('solve_challenge', solve_challenge)
    registry.register('solve_attachment', solve_attachment)
