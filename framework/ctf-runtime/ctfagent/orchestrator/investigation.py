"""跨层共享推理状态：假设 — 证据 — 下一实验。

治本目标：PMAgent 的 primary/collaborator/helper/autonomous/Hermes 五层此前各跑各的，
黑板里堆的是零散 step_output/fact，没有一个结构化的“当前工作假设 + 支撑/反驳证据 +
已排除死路 + 下一步实验”载体。结果是层多但不深：每层几乎从题面重新开始。

InvestigationState 以同一个 Blackboard 为持久后端（黑板负责落盘），提供一份精炼的
推理状态：后一层接的是“前一层的推理结论”，而不是原始题面。它刻意保持轻量——
只记录可决策的最小信息，不复制工具原始输出（那些仍在 step_output 里）。

黑板 item_type 约定：
- hypothesis: {id, text, status: open|confirmed|refuted, confidence}
- evidence:   {text, supports: hyp_id|'', refutes: hyp_id|'', source}
- ruled_out:  {approach, reason}（复用失败状态机的 failure_event 语义）
"""
from __future__ import annotations
from typing import Any


class InvestigationState:
    def __init__(self, board: Any):
        self.board = board

    # ---- 写入 ----
    def add_hypothesis(self, text: str, *, confidence: float = 0.5, source: str = '',
                       status: str = 'open') -> str:
        text = str(text or '').strip()
        if not text:
            return ''
        hyp_id = self._next_hyp_id()
        self.board.add(
            item_type='hypothesis',
            value={'id': hyp_id, 'text': text[:400], 'status': status,
                   'confidence': float(confidence)},
            source=source or 'InvestigationState',
            confidence=float(confidence),
            tags=['investigation', 'hypothesis'],
        )
        return hyp_id

    def add_evidence(self, text: str, *, supports: str = '', refutes: str = '',
                     source: str = '') -> None:
        text = str(text or '').strip()
        if not text:
            return
        self.board.add(
            item_type='evidence',
            value={'text': text[:400], 'supports': supports, 'refutes': refutes},
            source=source or 'InvestigationState',
            confidence=0.6,
            tags=['investigation', 'evidence'],
        )
        # 证据可直接推动假设状态流转
        if supports:
            self.set_status(supports, 'confirmed')
        if refutes:
            self.set_status(refutes, 'refuted')

    def rule_out(self, approach: str, reason: str = '', *, source: str = '') -> None:
        approach = str(approach or '').strip()
        if not approach:
            return
        # 去重：同一 approach 只记一次
        for it in self.board.find_by_type('ruled_out'):
            v = it.get('value')
            if isinstance(v, dict) and v.get('approach') == approach:
                return
        self.board.add(
            item_type='ruled_out',
            value={'approach': approach[:200], 'reason': str(reason or '')[:200]},
            source=source or 'InvestigationState',
            confidence=0.5,
            tags=['investigation', 'ruled_out'],
        )

    def set_status(self, hyp_id: str, status: str) -> None:
        if status not in ('open', 'confirmed', 'refuted'):
            return
        # 追加一条状态更新证据即可（黑板 append-only，读取时取最新状态）
        self.board.add(
            item_type='hypothesis_status',
            value={'id': hyp_id, 'status': status},
            source='InvestigationState',
            confidence=0.6,
            tags=['investigation', 'hypothesis_status'],
        )

    # ---- 读取 ----
    def hypotheses(self) -> list[dict[str, Any]]:
        """返回假设列表，状态取最新（被 hypothesis_status 覆盖）。"""
        latest: dict[str, dict[str, Any]] = {}
        for it in self.board.find_by_type('hypothesis'):
            v = it.get('value')
            if isinstance(v, dict) and v.get('id'):
                latest[v['id']] = dict(v)
        for it in self.board.find_by_type('hypothesis_status'):
            v = it.get('value')
            if isinstance(v, dict) and v.get('id') in latest:
                latest[v['id']]['status'] = v.get('status', latest[v['id']].get('status'))
        return list(latest.values())

    def ruled_out(self) -> list[dict[str, Any]]:
        out = []
        for it in self.board.find_by_type('ruled_out'):
            v = it.get('value')
            if isinstance(v, dict) and v.get('approach'):
                out.append(v)
        return out

    def _next_hyp_id(self) -> str:
        return f'H{len(self.board.find_by_type("hypothesis")) + 1}'

    def summary_text(self, *, max_chars: int = 1500) -> str:
        """渲染成可注入 prompt 的精炼推理状态；无内容返回空串。"""
        hyps = self.hypotheses()
        evis = [it.get('value') for it in self.board.find_by_type('evidence')]
        rules = self.ruled_out()
        if not (hyps or evis or rules):
            return ''
        parts: list[str] = ['== 跨层推理状态（假设/证据/已排除，请在此基础上继续，不要从题面重来）==']
        if hyps:
            parts.append('当前假设：')
            # 未被推翻的排前面
            order = {'confirmed': 0, 'open': 1, 'refuted': 2}
            for h in sorted(hyps, key=lambda x: order.get(x.get('status', 'open'), 1)):
                tag = {'confirmed': '✓已确认', 'refuted': '✗已推翻', 'open': '·待验证'}.get(
                    h.get('status', 'open'), '·待验证')
                parts.append(f'  [{h.get("id")}]{tag} {h.get("text", "")}')
        if evis:
            parts.append('关键证据：')
            for e in evis[-6:]:
                if not isinstance(e, dict):
                    continue
                link = ''
                if e.get('supports'):
                    link = f'（支持 {e["supports"]}）'
                elif e.get('refutes'):
                    link = f'（推翻 {e["refutes"]}）'
                parts.append(f'  - {e.get("text", "")}{link}')
        if rules:
            parts.append('已排除的死路（不要重试）：')
            for r in rules[-8:]:
                parts.append(f'  - {r.get("approach", "")}' +
                             (f'：{r.get("reason")}' if r.get('reason') else ''))
        return '\n'.join(parts)[:max_chars]

    # ---- 多步计划（先制定整体攻击计划，再分解执行）----
    # 黑板 item_type: plan_step {id, goal, tool, depends_on:[id], status: pending|done|skipped}
    # 计划让 Agent 从"走一步看一步"升级到"先想清楚整体，再按依赖分解执行"。
    # "第三步依赖第一步结果"通过 depends_on 显式表达，执行时未满足依赖的步骤不会被推进。
    def set_plan(self, steps: list[dict[str, Any]]) -> int:
        """设置整体攻击计划（覆盖旧计划）。steps 元素含 goal，可选 tool/depends_on。"""
        if not isinstance(steps, list) or not steps:
            return 0
        # 覆盖：把旧 plan_step 标记为作废（黑板 append-only，用新一批覆盖读取）
        existing = self.board.find_by_type('plan_step')
        gen = 0
        for it in existing:
            v = it.get('value')
            if isinstance(v, dict):
                gen = max(gen, int(v.get('gen', 0)))
        gen += 1
        count = 0
        for i, s in enumerate(steps, 1):
            if not isinstance(s, dict):
                continue
            goal = str(s.get('goal') or s.get('step') or '').strip()
            if not goal:
                continue
            depends = s.get('depends_on') or []
            depends = [str(d) for d in depends] if isinstance(depends, list) else []
            self.board.add(
                item_type='plan_step',
                value={'id': f'S{i}', 'goal': goal[:300],
                       'tool': str(s.get('tool') or '').strip(),
                       'depends_on': depends, 'status': 'pending', 'gen': gen},
                source='InvestigationState', confidence=0.6,
                tags=['investigation', 'plan'],
            )
            count += 1
        return count

    def _current_plan(self) -> list[dict[str, Any]]:
        """返回最新一代计划的步骤，状态取最新（被 plan_status 覆盖）。"""
        steps: dict[str, dict[str, Any]] = {}
        max_gen = 0
        for it in self.board.find_by_type('plan_step'):
            v = it.get('value')
            if isinstance(v, dict) and v.get('id'):
                max_gen = max(max_gen, int(v.get('gen', 0)))
        for it in self.board.find_by_type('plan_step'):
            v = it.get('value')
            if isinstance(v, dict) and v.get('id') and int(v.get('gen', 0)) == max_gen:
                steps[v['id']] = dict(v)
        for it in self.board.find_by_type('plan_status'):
            v = it.get('value')
            if isinstance(v, dict) and v.get('id') in steps:
                steps[v['id']]['status'] = v.get('status', steps[v['id']].get('status'))
        return sorted(steps.values(), key=lambda x: x.get('id', ''))

    def has_plan(self) -> bool:
        return bool(self._current_plan())

    def mark_plan_step(self, step_id: str, status: str) -> None:
        if status not in ('pending', 'done', 'skipped'):
            return
        self.board.add(
            item_type='plan_status', value={'id': step_id, 'status': status},
            source='InvestigationState', confidence=0.6,
            tags=['investigation', 'plan_status'],
        )

    def plan_progress(self) -> tuple[int, int]:
        """返回 (已完成步数, 总步数)。"""
        steps = self._current_plan()
        done = sum(1 for s in steps if s.get('status') == 'done')
        return done, len(steps)

    def plan_text(self, *, max_chars: int = 1200) -> str:
        steps = self._current_plan()
        if not steps:
            return ''
        parts = ['== 攻击计划（按依赖分解执行；完成一步用 update_task_state 标记，未满足依赖的步骤先别做）==']
        for s in steps:
            tag = {'done': '✓', 'skipped': '⤼', 'pending': '·'}.get(s.get('status', 'pending'), '·')
            dep = f' [依赖 {",".join(s["depends_on"])}]' if s.get('depends_on') else ''
            tool = f' → {s["tool"]}' if s.get('tool') else ''
            parts.append(f'  {tag}[{s.get("id")}] {s.get("goal", "")}{tool}{dep}')
        return '\n'.join(parts)[:max_chars]
