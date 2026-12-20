"""Input ingestion for the RAG Learning Agent."""
from __future__ import annotations

from pathlib import Path
from typing import Any
import json
import re

from .content_router import classify_path, classify_text


class Ingestor:
    def ingest_path(self, path: Path, *, max_files: int = 80) -> list[dict[str, Any]]:
        path = Path(path)
        if path.is_dir():
            items: list[dict[str, Any]] = []
            for p in sorted([x for x in path.rglob('*') if x.is_file()])[:max_files]:
                items.extend(self.ingest_path(p, max_files=max_files))
            return items
        ctype = classify_path(path)
        data: dict[str, Any] = {'source': 'file', 'source_uri': str(path), 'content_type': ctype, 'title': path.name, 'text': '', 'metadata': {'size': path.stat().st_size if path.exists() else 0}}
        if ctype in ('text', 'script') or path.suffix.lower() in ('.json', '.md', '.txt', '.html', '.htm', '.py'):
            data['text'] = path.read_text(encoding='utf-8', errors='replace')[:120000]
            data['content_type'] = classify_text(data['text'], str(path)) if ctype == 'text' else ctype
        elif ctype == 'image':
            data['text'] = self._image_text(path)
        elif path.name in ('result.json', 'blackboard.json'):
            data['text'] = path.read_text(encoding='utf-8', errors='replace')[:120000]
            data['content_type'] = 'solve_result'
        else:
            data['text'] = self._binary_preview(path)
        return [data]

    def ingest_text(self, text: str, *, source_uri: str = 'manual', title: str = '') -> list[dict[str, Any]]:
        return [{'source': 'manual', 'source_uri': source_uri, 'content_type': classify_text(text, source_uri), 'title': title or source_uri, 'text': text[:120000], 'metadata': {}}]

    def _binary_preview(self, path: Path) -> str:
        try:
            data = path.read_bytes()[:200000]
        except Exception as e:
            return f'binary_read_error: {e}'
        strings = [m.decode('utf-8', errors='replace') for m in re.findall(rb'[ -~]{6,}', data)]
        return '\n'.join(strings[:200])

    def _image_text(self, path: Path) -> str:
        parts = [f'image_file={path.name}']
        try:
            import cv2  # type: ignore
            img = cv2.imread(str(path), cv2.IMREAD_GRAYSCALE)
            if img is not None:
                parts.append(f'image_shape={img.shape}')
                det = cv2.QRCodeDetector()
                for im in (img, 255 - img):
                    val, _, _ = det.detectAndDecode(im)
                    if val:
                        parts.append(f'qr_payload={val}')
                        break
        except Exception as e:
            parts.append(f'image_analysis_limited={e}')
        return '\n'.join(parts)

    def ingest_solve_result(self, *, challenge: dict[str, Any], payload: dict[str, Any]) -> list[dict[str, Any]]:
        text = json.dumps({'challenge': challenge, 'payload': payload}, ensure_ascii=False, indent=2)
        return [{'source': 'solve_result', 'source_uri': challenge.get('name', 'solve_result'), 'content_type': 'solve_result', 'title': challenge.get('name', ''), 'text': text[:120000], 'metadata': {'category': challenge.get('category', ''), 'success': bool(payload.get('success'))}}]
