"""CLI 入口"""
from __future__ import annotations
from pathlib import Path
from typing import Optional
import typer
import json

from .config import Config
from .agent import Agent
from .workspace import Workspace
from .interactive import GuideSession
from .instance import InstanceManager
from .platforms import detect_platform
from .auth import build_session
from .importer import import_dir
from .web import create_app

app = typer.Typer(add_completion=False, help="KeeYGeeN CTF Agent")


def _agent(config: Optional[Path]) -> Agent:
    cfg = Config.load(config)
    return Agent(cfg, Path.cwd())


@app.command()
def fetch(
    url: str = typer.Option(..., "--url", help="比赛站点 URL"),
    name: str = typer.Option(..., "--name", help="比赛名（作根目录名）"),
    cookie: str = typer.Option("", "--cookie", help="Cookie 头字符串"),
    cookie_file: Optional[Path] = typer.Option(None, "--cookie-file"),
    username: str = typer.Option("", "--user"),
    password: str = typer.Option("", "--password"),
    config: Optional[Path] = typer.Option(None, "--config"),
):
    """抓题：列表 + 附件 + 分类归档（在线 CTFd / 通用 HTML）"""
    ag = _agent(config)
    ag.fetch(url=url, name=name, cookie_header=cookie,
             cookie_file=cookie_file, username=username, password=password)
    typer.echo(f"完成。比赛根目录：{(Path.cwd() / name).resolve()}")


@app.command(name="import-local")
def import_local(
    source: Path = typer.Option(..., "--source", help="本地题目根目录"),
    name: str = typer.Option(..., "--name", help="比赛名"),
    config: Optional[Path] = typer.Option(None, "--config"),
):
    """从本地目录批量导入（适合离线赛后复盘）"""
    Config.load(config)
    ws = import_dir(Path.cwd(), Path(source), name)
    typer.echo(f"已导入 {len(list(ws.iter_challenges()))} 道题 -> {ws.root}")


@app.command()
def solve(
    name: str = typer.Option(..., "--name"),
    slug: Optional[str] = typer.Option(None, "--slug"),
    auto: bool = typer.Option(True, "--auto/--no-auto"),
    no_recon: bool = typer.Option(False, "--no-recon",
                                   help="跳过靶机请求/recon（离线复盘用）"),
    config: Optional[Path] = typer.Option(None, "--config"),
):
    """自动解题"""
    ag = _agent(config)
    if no_recon:
        ag._skip_recon = True  # type: ignore
    out = ag.solve(name, slug=slug, auto=auto)
    typer.echo(json.dumps(out, ensure_ascii=False, indent=2))


@app.command()
def guide(
    name: str = typer.Option(..., "--name"),
    slug: str = typer.Option(..., "--slug"),
    config: Optional[Path] = typer.Option(None, "--config"),
):
    """引导模式（学习时用）"""
    ag = _agent(config)
    ws = Workspace(Path.cwd(), name)
    ch = ws.find(slug)
    if not ch:
        raise typer.Exit(code=2)
    cdir = ws.challenge_dir(ch)
    recon = {}
    if (cdir / "recon.json").exists():
        recon = json.loads((cdir / "recon.json").read_text(encoding="utf-8"))
    elif ch.instance:
        meta = json.loads(ws.meta_file.read_text(encoding="utf-8"))
        if meta.get("url"):
            sess = build_session(user_agent=ag.cfg.http.user_agent,
                                  proxy=ag.cfg.http.proxy)
            adapter = detect_platform(sess, meta["url"])
            recon = InstanceManager(adapter).explore(ch, cdir)
    GuideSession(ag.llm, cdir, ch, recon, ag.cfg.tools).run()


@app.command()
def reproduce(
    name: str = typer.Option(..., "--name"),
    slug: Optional[str] = typer.Option(None, "--slug"),
    config: Optional[Path] = typer.Option(None, "--config"),
):
    """生成复现脚手架"""
    ag = _agent(config)
    paths = ag.reproduce(name, slug)
    for p in paths:
        typer.echo(f"写入 {p}")


@app.command()
def wp(
    name: str = typer.Option(..., "--name"),
    slug: Optional[str] = typer.Option(None, "--slug"),
    all_: bool = typer.Option(False, "--all"),
    config: Optional[Path] = typer.Option(None, "--config"),
):
    """生成 WP"""
    ag = _agent(config)
    target = None if all_ else slug
    outs = ag.write_wp(name, target)
    for p in outs:
        typer.echo(f"WP 已写入 {p}")


@app.command(name='autopwn-ctf')
def autopwn_ctf(
    url: str = typer.Option(..., '--url', help='比赛站点 URL'),
    name: str = typer.Option(..., '--name', help='比赛名（作根目录名）'),
    slug: Optional[str] = typer.Option(None, '--slug'),
    cookie: str = typer.Option('', '--cookie', help='Cookie 头字符串'),
    cookie_file: Optional[Path] = typer.Option(None, '--cookie-file'),
    username: str = typer.Option('', '--user'),
    password: str = typer.Option('', '--password'),
    no_submit: bool = typer.Option(False, '--no-submit', help='只拉题和解题，不自动提交'),
    no_recon: bool = typer.Option(False, '--no-recon', help='跳过靶机请求/recon（离线复盘用）'),
    config: Optional[Path] = typer.Option(None, '--config'),
):
    """主动 CTF 闭环：拉题 -> 解题 -> 自动提交 flag（仅平台 API）。"""
    ag = _agent(config)
    out = ag.autopwn_ctf(
        url=url,
        name=name,
        cookie_header=cookie,
        cookie_file=cookie_file,
        username=username,
        password=password,
        slug=slug,
        auto_submit=not no_submit,
        skip_recon=no_recon,
    )
    typer.echo(json.dumps(out, ensure_ascii=False, indent=2))


@app.command(name="list")
def list_cmd(
    name: str = typer.Option(..., "--name"),
):
    """列出已抓取的题目"""
    ws = Workspace(Path.cwd(), name)
    for ch in ws.iter_challenges():
        flag = ch.flag if ch.solved else ""
        typer.echo(f"[{ch.category:9}] {ch.name}  {flag}")


@app.command(name="web")
def web_cmd(
    root: Optional[Path] = typer.Option(None, "--root", help="工作根目录，默认当前目录"),
    host: str = typer.Option("127.0.0.1", "--host"),
    port: int = typer.Option(8000, "--port"),
):
    """启动 Web Dashboard"""
    import uvicorn

    app_obj = create_app(str((root or Path.cwd()).resolve()))
    uvicorn.run(app_obj, host=host, port=port)


if __name__ == "__main__":
    app()
