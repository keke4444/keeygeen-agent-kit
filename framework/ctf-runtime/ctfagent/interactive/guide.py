"""引导模式：把 Solver.guide() 的步骤交互式呈现，让用户自己做"""
from __future__ import annotations
from pathlib import Path
from typing import Any
from rich.console import Console
from rich.panel import Panel
from rich.markdown import Markdown
from rich.prompt import Prompt
from rich.table import Table

from ..solvers import get_solver, BaseSolver
from ..workspace import Challenge


class GuideSession:
    def __init__(self, llm, work_dir: Path, challenge: Challenge,
                 recon: dict[str, Any] | None = None,
                 tools_cfg: dict[str, str] | None = None):
        self.console = Console()
        self.llm = llm
        cls = get_solver(challenge.category)
        self.solver: BaseSolver = cls(
            llm=llm, work_dir=work_dir,
            challenge=challenge.__dict__,
            recon=recon or {}, tools_cfg=tools_cfg or {})
        self.challenge = challenge

    def _show_overview(self):
        c = self.challenge
        t = Table(title=f"题目：{c.name}", show_header=False)
        t.add_row("方向", c.category)
        t.add_row("分值", str(c.points))
        t.add_row("附件数", str(len(c.files or [])))
        t.add_row("在线环境", str(c.instance or {}))
        self.console.print(t)
        self.console.print(Panel(c.description or "_无描述_", title="题目描述"))

    def _llm_hint(self, step) -> str:
        if not (self.llm and self.llm.available()):
            return ""
        prompt = (
            f"你是 CTF 教练。学生正在做 {self.challenge.category} 题：{self.challenge.name}。\n"
            f"当前步骤：{step.title}\n要求：{step.detail}\n期望观察：{step.expected}\n"
            "请用中文给出：①看什么 ②怎么想 ③具体一条命令 ④如何验证。"
            "不要直接给 flag，引导思考。"
        )
        return self.llm.chat(prompt).text

    def run(self):
        self._show_overview()
        steps = self.solver.guide()
        for i, s in enumerate(steps, 1):
            md = f"### 步骤 {i}/{len(steps)}：{s.title}\n\n{s.detail}\n"
            if s.expected:
                md += f"\n**期望观察**：{s.expected}\n"
            if s.command:
                md += f"\n```bash\n{s.command}\n```\n"
            self.console.print(Panel(Markdown(md), border_style="cyan"))
            ans = Prompt.ask(
                "[h]更详细提示 / [n]下一步 / [q]退出", default="n",
                choices=["h", "n", "q"])
            if ans == "h":
                hint = self._llm_hint(s)
                if hint:
                    self.console.print(Panel(Markdown(hint),
                                              title="教练提示",
                                              border_style="yellow"))
                else:
                    self.console.print(
                        "[yellow]LLM 未配置，留意 step.detail 的关键词自行查阅。[/yellow]")
                Prompt.ask("回车继续", default="")
            elif ans == "q":
                self.console.print("[red]已退出引导。[/red]")
                return
        self.console.print("[green]引导完成。可在 solve/ 写脚本，运行 wp 命令生成 wp.md。[/green]")
