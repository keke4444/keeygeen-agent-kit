"""辅助Agent路由：主 Agent 自己决定调谁"""
from __future__ import annotations
from typing import Any
from pathlib import Path
from ..helpers import get_helper


def pick_helper(diagnosis: dict[str, Any]) -> str:
    return diagnosis.get('recommended_helper', '') or ''


def run_helper_chain(*, diagnosis: dict[str, Any], challenge: dict[str, Any], work_dir: Path, context: dict[str, Any] | None = None) -> dict[str, Any]:
    name = pick_helper(diagnosis)
    if not name:
        return {'helper': '', 'result': {}, 'note': '无可用辅助Agent'}

    first_cls = get_helper(name)
    if not first_cls:
        return {'helper': name, 'result': {}, 'note': '辅助Agent未注册'}

    first = first_cls(work_dir=work_dir, challenge=challenge, diagnosis=diagnosis, context=context)
    first_result = first.run()
    payload: dict[str, Any] = {'helper': name, 'result': first_result, 'note': ''}

    # 若第一阶段是“多层解码”，再自动递归消费第一阶段产出
    if name == 'LayeredDecodeHelper':
        second_cls = get_helper('RecursiveDecodeHelper')
        if second_cls:
            second = second_cls(
                work_dir=work_dir,
                challenge=challenge,
                diagnosis=diagnosis,
                context={'helper': payload, 'primary_context': context or {}},
            )
            payload['next_helper'] = 'RecursiveDecodeHelper'
            payload['next_result'] = second.run()

        # 再把递归产出的 URL/参数交给 ExternalArtifactHelper
        third_cls = get_helper('ExternalArtifactHelper')
        if third_cls:
            third = third_cls(
                work_dir=work_dir,
                challenge=challenge,
                diagnosis=diagnosis,
                context={'helper': payload, 'primary_context': context or {}},
            )
            payload['final_helper'] = 'ExternalArtifactHelper'
            payload['final_result'] = third.run()
    return payload
