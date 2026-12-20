"""Web 方向 Agent：走 solver -> attacks 确定性探测链。

原实现 override run() 且 solver_cls=None，导致 attacks/web.py 里的
recon / SQLi / SSTI / 命令注入 / JWT / LFI / SSRF / XXE / 路径扫描全部失效。
现在绑定 solver_cls，复用 BaseDomainAgent.run()。
"""
from __future__ import annotations
from .base import BaseDomainAgent
from ..solvers import WebSolver


class WebAgent(BaseDomainAgent):
    category = 'Web'
    solver_cls = WebSolver
    agent_name = 'WebAgent'
    tool_preferences = ['http_recon', 'curl', 'ffuf', 'base_decode', 'qr_decode']
