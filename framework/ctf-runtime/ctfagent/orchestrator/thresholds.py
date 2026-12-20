"""阈值调度骨架"""
from __future__ import annotations
from typing import Any


class ThresholdController:
    def __init__(self, thresholds: tuple[int, int, int, int] = (30, 50, 70, 100)):
        self.thresholds = thresholds

    def evaluate(self, steps: int) -> dict[str, Any]:
        t30, t50, t70, t100 = self.thresholds
        if steps >= t100:
            return {'level': 'hard_stop', 'action': 'review_and_human_takeover', 'reason': 'step_limit_100'}
        if steps >= t70:
            return {'level': 'reroute', 'action': 'switch_or_add_collaborator', 'reason': 'step_limit_70'}
        if steps >= t50:
            return {'level': 'inject_hint', 'action': 'change_temperature_or_prompt', 'reason': 'step_limit_50'}
        if steps >= t30:
            return {'level': 'soft_warn', 'action': 'summarize_and_replan', 'reason': 'step_limit_30'}
        return {'level': 'normal', 'action': 'continue', 'reason': ''}

    def apply(self, payload: dict[str, Any]) -> dict[str, Any]:
        state = payload.get('threshold_state') or self.evaluate(len(payload.get('steps_run', []) or []))
        payload['threshold_state'] = state
        if state['level'] == 'soft_warn':
            payload['summary'] = (payload.get('summary') or '') + ' [threshold] 已到 30 步附近，建议总结线索并重规划。'
        elif state['level'] == 'inject_hint':
            payload['summary'] = (payload.get('summary') or '') + ' [threshold] 已到 50 步附近，建议注入提示或调整搜索策略。'
        elif state['level'] == 'reroute':
            payload['summary'] = (payload.get('summary') or '') + ' [threshold] 已到 70 步附近，建议增加协作 Agent。'
        elif state['level'] == 'hard_stop':
            payload['summary'] = (payload.get('summary') or '') + ' [threshold] 已到 100 步附近，进入强制 review。'
        return payload
