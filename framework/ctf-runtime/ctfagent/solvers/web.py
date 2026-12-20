"""Web Solver — 调用 attacks 模块"""
from __future__ import annotations
from .base import BaseSolver, SolverResult, Step


class WebSolver(BaseSolver):
    category = "Web"

    def auto(self) -> SolverResult:
        res = self.make_result()
        self.run_attacks(res)
        return res

    def guide(self) -> list[Step]:
        return [
            Step("先看题目描述", "把题面读三遍，标出所有名词与动词；猜测漏洞类型。", "明确这道题考的是注入/反序列化/SSRF/命令注入..."),
            Step("打开靶机首页", "访问 URL，F12 看 Network、Source、Cookies、Storage。", "找到框架指纹、关键路由、隐藏注释。", command="curl -i <URL>"),
            Step("常规探针", "看 robots.txt、sitemap.xml、.git/、.env、/admin、/api。", "出现 200 就是线索。", command="for p in /robots.txt /.git/HEAD /.env; do curl -sI <URL>$p; done"),
            Step("功能点遍历", "登录、注册、上传、搜索、留言、跳转。每个功能点猜对应漏洞。", "找到可控参数、可控文件名、可控 URL。"),
            Step("SQL 注入检测", "参数点逐个测单引号、恒真、时间盲注。", "用 SQLMap 或手动确认注入点。"),
            Step("构造最小 PoC", "把猜测压缩成一行可重放的 curl 或 burp 包。", "拿到 flag 或可控的服务端响应。"),
            Step("写 wp", "记录：题目→指纹→漏洞点→payload→flag→反思。", "wp.md 已保存"),
        ]
