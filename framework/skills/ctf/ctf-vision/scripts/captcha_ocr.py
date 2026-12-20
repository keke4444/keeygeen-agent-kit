from __future__ import annotations

import argparse
import io
import json
from collections import Counter
from pathlib import Path


def image_bytes(image) -> bytes:
    output = io.BytesIO()
    image.save(output, format="PNG")
    return output.getvalue()


def build_variants(path: Path, thresholds: list[int], scale: float) -> list[tuple[str, bytes]]:
    from PIL import Image, ImageEnhance, ImageOps

    source = Image.open(path).convert("RGB")
    if scale != 1.0:
        source = source.resize(
            (max(1, int(source.width * scale)), max(1, int(source.height * scale))),
            Image.Resampling.LANCZOS,
        )
    gray = ImageOps.grayscale(source)
    variants = [
        ("original", image_bytes(source)),
        ("gray", image_bytes(gray)),
        ("autocontrast", image_bytes(ImageOps.autocontrast(gray))),
        ("invert", image_bytes(ImageOps.invert(gray))),
        ("contrast", image_bytes(ImageEnhance.Contrast(gray).enhance(2.0))),
    ]
    for threshold in thresholds:
        binary = gray.point(lambda value, boundary=threshold: 255 if value >= boundary else 0)
        variants.append((f"threshold-{threshold}", image_bytes(binary)))
        variants.append((f"threshold-{threshold}-invert", image_bytes(ImageOps.invert(binary))))
    return variants


def classify(path: Path, thresholds: list[int], scale: float) -> dict:
    import ddddocr

    engine = ddddocr.DdddOcr(show_ad=False)
    attempts = []
    counts: Counter[str] = Counter()
    for variant, data in build_variants(path, thresholds, scale):
        try:
            value = str(engine.classification(data) or "").strip()
            attempts.append({"variant": variant, "text": value})
            if value:
                counts[value] += 1
        except Exception as exc:
            attempts.append({"variant": variant, "error": str(exc)})
    candidates = [
        {"text": text, "votes": votes}
        for text, votes in sorted(counts.items(), key=lambda item: (-item[1], item[0]))
    ]
    return {"mode": "classify", "image": str(path), "candidates": candidates, "attempts": attempts}


def detect(path: Path) -> dict:
    import ddddocr

    engine = ddddocr.DdddOcr(det=True, show_ad=False)
    boxes = engine.detection(path.read_bytes())
    return {"mode": "detect", "image": str(path), "boxes": boxes}


def slide(target: Path, background: Path) -> dict:
    import ddddocr

    engine = ddddocr.DdddOcr(det=False, ocr=False, show_ad=False)
    result = engine.slide_match(target.read_bytes(), background.read_bytes(), simple_target=True)
    return {
        "mode": "slide",
        "target": str(target),
        "background": str(background),
        "result": result,
    }


def parse_thresholds(value: str) -> list[int]:
    thresholds = []
    for item in value.split(","):
        number = int(item.strip())
        if not 0 <= number <= 255:
            raise argparse.ArgumentTypeError("threshold 必须在 0 到 255 之间")
        thresholds.append(number)
    return thresholds


def main() -> int:
    parser = argparse.ArgumentParser(description="Run ddddocr with deterministic image variants")
    parser.add_argument("image", type=Path)
    parser.add_argument("--mode", choices=["classify", "detect", "slide"], default="classify")
    parser.add_argument("--background", type=Path)
    parser.add_argument("--thresholds", type=parse_thresholds, default=[80, 120, 160, 200])
    parser.add_argument("--scale", type=float, default=2.0)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()

    if not args.image.is_file():
        parser.error(f"图片不存在: {args.image}")
    if args.mode == "slide":
        if args.background is None or not args.background.is_file():
            parser.error("slide 模式必须提供存在的 --background")
        result = slide(args.image, args.background)
    elif args.mode == "detect":
        result = detect(args.image)
    else:
        result = classify(args.image, args.thresholds, max(0.25, min(8.0, args.scale)))

    rendered = json.dumps(result, ensure_ascii=False, indent=2)
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(rendered + "\n", encoding="utf-8")
    print(rendered)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
