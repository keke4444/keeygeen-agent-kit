from __future__ import annotations

import argparse
import json
import math
from pathlib import Path


def normalized_text(value: str) -> str:
    return " ".join(str(value or "").replace("\x0c", " ").split())


def make_contact_sheet(frames: list[dict], output: Path) -> str | None:
    if not frames:
        return None
    from PIL import Image, ImageDraw

    selected = frames[:64]
    thumbnails = []
    for item in selected:
        with Image.open(item["path"]) as source:
            image = source.convert("RGB")
            image.thumbnail((300, 190))
            tile = Image.new("RGB", (320, 225), "black")
            tile.paste(image, ((320 - image.width) // 2, 8))
            ImageDraw.Draw(tile).text((8, 202), f"#{item['frame']}  {item['time']:.3f}s", fill="white")
            thumbnails.append(tile)
    columns = 4
    rows = math.ceil(len(thumbnails) / columns)
    sheet = Image.new("RGB", (columns * 320, rows * 225), "black")
    for index, tile in enumerate(thumbnails):
        sheet.paste(tile, ((index % columns) * 320, (index // columns) * 225))
    sheet.save(output, quality=88, optimize=True)
    return str(output)


def main() -> int:
    parser = argparse.ArgumentParser(description="Extract scene/sample frames and run local OCR")
    parser.add_argument("video", type=Path)
    parser.add_argument("--output", type=Path, default=Path("vision_frames"))
    parser.add_argument("--interval", type=float, default=0.5)
    parser.add_argument("--scene-threshold", type=float, default=0.035)
    parser.add_argument("--max-frames", type=int, default=240)
    parser.add_argument("--all-frames", action="store_true")
    parser.add_argument("--ocr", choices=["none", "fast", "full"], default="full")
    args = parser.parse_args()

    if not args.video.is_file():
        parser.error(f"视频不存在: {args.video}")

    import cv2

    args.output.mkdir(parents=True, exist_ok=True)
    capture = cv2.VideoCapture(str(args.video))
    if not capture.isOpened():
        parser.error(f"视频打开失败: {args.video}")

    fps = float(capture.get(cv2.CAP_PROP_FPS) or 0.0)
    if fps <= 0:
        fps = 25.0
    frame_count = int(capture.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    sample_stride = max(1, int(round(fps * max(0.02, args.interval))))
    max_frames = max(1, args.max_frames)

    dddd_engine = None
    if args.ocr in {"fast", "full"}:
        import ddddocr

        dddd_engine = ddddocr.DdddOcr(show_ad=False)

    previous_gray = None
    selected = []
    index = 0
    while len(selected) < max_frames:
        ok, frame = capture.read()
        if not ok:
            break
        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        scene_delta = 0.0
        if previous_gray is not None:
            scene_delta = float(cv2.absdiff(gray, previous_gray).mean() / 255.0)
        take = args.all_frames or index % sample_stride == 0 or scene_delta >= args.scene_threshold
        previous_gray = gray
        if take:
            timestamp = index / fps
            frame_path = args.output / f"frame_{index:08d}_{timestamp:012.3f}s.jpg"
            cv2.imwrite(str(frame_path), frame, [int(cv2.IMWRITE_JPEG_QUALITY), 92])
            encoded_ok, encoded = cv2.imencode(".png", frame)
            dddd_text = ""
            tesseract_text = ""
            if encoded_ok and dddd_engine is not None:
                try:
                    dddd_text = normalized_text(dddd_engine.classification(encoded.tobytes()))
                except Exception:
                    dddd_text = ""
            if args.ocr == "full":
                try:
                    import pytesseract

                    tesseract_text = normalized_text(pytesseract.image_to_string(frame, config="--psm 11"))
                except Exception:
                    tesseract_text = ""
            selected.append(
                {
                    "frame": index,
                    "time": timestamp,
                    "scene_delta": round(scene_delta, 6),
                    "path": str(frame_path),
                    "ddddocr": dddd_text,
                    "tesseract": tesseract_text,
                }
            )
        index += 1
    capture.release()

    contact_sheet = make_contact_sheet(selected, args.output / "contact_sheet.jpg")
    report = {
        "video": str(args.video),
        "fps": fps,
        "frame_count": frame_count,
        "duration": frame_count / fps if frame_count else None,
        "all_frames": args.all_frames,
        "truncated": len(selected) >= max_frames and index < frame_count,
        "contact_sheet": contact_sheet,
        "selected_count": len(selected),
        "frames": selected,
    }
    report_path = args.output / "report.json"
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({key: value for key, value in report.items() if key != "frames"}, ensure_ascii=False, indent=2))
    print(f"report: {report_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
