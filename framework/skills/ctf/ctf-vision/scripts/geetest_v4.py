from __future__ import annotations

import argparse
import json
import sys


def main() -> int:
    parser = argparse.ArgumentParser(description="Solve a confirmed GeeTest v4 challenge with GeekedTest")
    parser.add_argument("captcha_id")
    parser.add_argument("risk_type", choices=["slide", "icon", "gobang", "ai"])
    parser.add_argument("--proxy")
    parser.add_argument("--insecure", action="store_true")
    args = parser.parse_args()

    from geeked import Geeked

    options = {"verify": not args.insecure}
    if args.proxy:
        options["proxy"] = args.proxy
    try:
        solver = Geeked(args.captcha_id, args.risk_type, **options)
        result = solver.solve()
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False, indent=2), file=sys.stderr)
        return 1

    print(json.dumps({"ok": True, "result": result}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
