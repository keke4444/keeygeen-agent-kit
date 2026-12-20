#!/usr/bin/env python3
"""ldsk-src helper script - AUTHORIZED SECURITY RESEARCH ONLY."""
from __future__ import annotations

import argparse
import csv
import ipaddress
import json
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse

SKILL_NAME = "ldsk-src"
REPORT_STEM = "ldsk-src-report"
GENERATED_OUTPUTS = [
    "ldsk-scope-summary.json",
    "ldsk-test-queue.json",
    "ldsk-report.md",
]


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Generate an LDSK SRC / redteam workflow artifact.")
    p.add_argument("--scope", default="scope.json")
    p.add_argument("--target", required=True)
    p.add_argument("--input", default=".")
    p.add_argument("--output", default=".")
    p.add_argument("--format", choices=["json", "md", "csv"], default="json")
    p.add_argument("--dry-run", action="store_true")
    p.add_argument("--i-have-authorization", action="store_true", help="Confirm written authorization for live testing.")
    return p.parse_args()


def load_json(path: Path) -> dict:
    if not path.exists():
        return {}
    return json.loads(path.read_text(encoding="utf-8"))


def target_host(target: str) -> str:
    parsed = urlparse(target if "://" in target else "https://" + target)
    return parsed.hostname or target


def host_in_scope(host: str, scope: dict) -> bool:
    allowed = scope.get("allowed_targets") or scope.get("targets") or scope.get("domains") or []
    if not allowed:
        return False
    host = host.lower().strip(".")
    for item in allowed:
        item = str(item).lower().strip()
        if not item:
            continue
        if item.startswith("*.") and host.endswith(item[1:]):
            return True
        if host == item.strip(".") or host.endswith("." + item.strip(".")):
            return True
        try:
            if ipaddress.ip_address(host) in ipaddress.ip_network(item, strict=False):
                return True
        except ValueError:
            pass
    return False


def output_path(output: str, fmt: str) -> Path:
    out = Path(output)
    if out.suffix:
        out.parent.mkdir(parents=True, exist_ok=True)
        return out
    out.mkdir(parents=True, exist_ok=True)
    return out / f"{REPORT_STEM}.{fmt}"


def build_details(target: str, scope: dict, dry_run: bool) -> dict:
    return {
        "skill": SKILL_NAME,
        "target": target,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "dry_run": dry_run,
        "workflow": [
            "范围确认",
            "主体拆解",
            "入口识别",
            "链路选择",
            "基线记录",
            "单变量验证",
            "影响归因",
            "证据收束",
            "报告与复盘",
        ],
        "priority_queue": [
            "SRC / EduSRC 主体与资产优先级",
            "前端 JS / API / Swagger / source map",
            "登录注册验证码会话与 OAuth / SSO",
            "业务逻辑 / IDOR / 租户边界",
            "XSS / SQLi / SSRF / 上传 / 云存储",
            "小程序 / App / 签名逆向",
            "云 IAM / 对象存储 / metadata",
            "AD / 内网路径 / 凭据边界",
            "代码审计 / 威胁建模 / 应急报告",
        ],
        "scope": scope,
        "expected_outputs": GENERATED_OUTPUTS,
    }


def render(result: dict, report_path: Path, fmt: str) -> None:
    if fmt == "json":
        report_path.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    elif fmt == "md":
        d = result.get("details", {})
        lines = [
            f"# {SKILL_NAME} Report",
            "",
            f"- status: {result.get('status')}",
            f"- summary: {result.get('summary')}",
            f"- target: {d.get('target')}",
            "",
            "## Workflow",
        ]
        lines += [f"- {x}" for x in d.get("workflow", [])]
        lines += ["", "## Priority Queue"]
        lines += [f"- {x}" for x in d.get("priority_queue", [])]
        report_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    else:
        with report_path.open("w", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            w.writerow(["status", "summary", "target"])
            w.writerow([result.get("status"), result.get("summary"), result.get("details", {}).get("target")])


def main() -> int:
    args = parse_args()
    scope = load_json(Path(args.scope))
    host = target_host(args.target)
    report_path = output_path(args.output, args.format)

    if not host_in_scope(host, scope):
        result = {
            "status": "error",
            "summary": "TARGET NOT IN AUTHORIZED SCOPE - ABORTING",
            "artifacts": [str(report_path)],
            "details": build_details(args.target, scope, args.dry_run),
        }
        render(result, report_path, args.format)
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 1

    if not args.dry_run and not args.i_have_authorization:
        result = {
            "status": "error",
            "summary": "Pass --i-have-authorization for non-dry-run execution.",
            "artifacts": [str(report_path)],
            "details": build_details(args.target, scope, args.dry_run),
        }
        render(result, report_path, args.format)
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 1

    artifacts = [str(report_path)]
    if not args.dry_run:
        for rel in GENERATED_OUTPUTS:
            ap = report_path.parent / rel
            ap.write_text(json.dumps({"skill": SKILL_NAME, "target": args.target}, ensure_ascii=False, indent=2), encoding="utf-8")
            artifacts.append(str(ap))

    result = {
        "status": "ok",
        "summary": "Dry run completed" if args.dry_run else "Workflow artifacts generated",
        "artifacts": artifacts,
        "details": build_details(args.target, scope, args.dry_run),
    }
    render(result, report_path, args.format)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
