"""文件特征识别（不依赖 libmagic 也能用）"""
from __future__ import annotations
from pathlib import Path
import hashlib
import re
import zipfile
import zlib

MAGIC = {
    b"\x7fELF": "ELF",
    b"MZ": "PE",
    b"PK\x03\x04": "ZIP",
    b"Rar!": "RAR",
    b"\x89PNG\r\n\x1a\n": "PNG",
    b"\xff\xd8\xff": "JPEG",
    b"GIF8": "GIF",
    b"%PDF": "PDF",
    b"\x1f\x8b": "GZIP",
    b"7z\xbc\xaf\x27\x1c": "7Z",
    b"OggS": "OGG",
    b"RIFF": "RIFF/WAV/AVI",
    b"\xd0\xcf\x11\xe0": "OLE/MS Office",
    b"PK\x05\x06": "ZIP-empty",
    b"\xca\xfe\xba\xbe": "Java class / Mach-O fat",
    b"dex\n": "Android DEX",
    b"\xed\xab\xee\xdb": "RPM",
    b"\xd4\xc3\xb2\xa1": "PCAP (LE)",
    b"\xa1\xb2\xc3\xd4": "PCAP (BE)",
    b"\n\r\r\n": "PCAPNG",
}


def inspect_file(path: Path) -> dict:
    p = Path(path)
    info: dict = {"path": str(p)}
    if not p.exists():
        info.update({"exists": False, "size": 0, "error": "file_not_found"})
        return info
    info["exists"] = True
    info["size"] = p.stat().st_size
    with p.open("rb") as f:
        head = f.read(16)
    info["magic_hex"] = head[:8].hex()
    info["type"] = "Unknown"
    for sig, name in MAGIC.items():
        if head.startswith(sig):
            info["type"] = name
            break
    h = hashlib.sha256()
    with p.open("rb") as f:
        for chunk in iter(lambda: f.read(8192), b""):
            h.update(chunk)
    info["sha256"] = h.hexdigest()
    return info


def fingerprint_dir(d: Path) -> list[dict]:
    out = []
    for p in Path(d).rglob("*"):
        if p.is_file():
            out.append(inspect_file(p))
    return out


def png_hidden_zip(path: Path, scratch_dir: Path | None = None) -> dict:
    """Extract and solve a ZIP appended after a PNG IEND chunk.

    Handles the common CTF chain: PNG -> appended encrypted ZIP -> member name
    hints a fixed-width numeric password (for example ``4number.txt``) -> brute
    force 0000-9999 -> extract text/flag. This is deterministic and bounded.
    """
    p = Path(path)
    if not p.is_file():
        return {'ok': False, 'error': 'file_not_found', 'path': str(p)}
    data = p.read_bytes()
    if not data.startswith(b'\x89PNG\r\n\x1a\n'):
        return {'ok': True, 'found': False, 'reason': 'not_png'}

    position = 8
    tail_offset: int | None = None
    while position + 12 <= len(data):
        length = int.from_bytes(data[position:position + 4], 'big')
        chunk_type = data[position + 4:position + 8]
        end = position + 12 + length
        if end > len(data):
            break
        if chunk_type == b'IEND':
            tail_offset = end
            break
        position = end
    if tail_offset is None or tail_offset >= len(data):
        return {'ok': True, 'found': False, 'reason': 'no_trailing_data'}

    tail = data[tail_offset:]
    zip_at = tail.find(b'PK\x03\x04')
    if zip_at < 0:
        return {'ok': True, 'found': False, 'reason': 'trailing_data_not_zip',
                'tail_offset': tail_offset, 'tail_size': len(tail)}

    out_dir = Path(scratch_dir) if scratch_dir else p.parent / '.hermes_png'
    out_dir.mkdir(parents=True, exist_ok=True)
    zip_path = out_dir / f'{p.stem}_hidden.zip'
    zip_path.write_bytes(tail[zip_at:])

    try:
        with zipfile.ZipFile(zip_path) as zf:
            members = zf.namelist()
            encrypted = any(info.flag_bits & 0x1 for info in zf.infolist())
    except (OSError, zipfile.BadZipFile) as exc:
        return {'ok': False, 'found': True, 'error': f'bad_hidden_zip:{exc}',
                'zip_path': str(zip_path)}

    result: dict = {
        'ok': True, 'found': True, 'tail_offset': tail_offset,
        'zip_offset': tail_offset + zip_at, 'tail_size': len(tail),
        'zip_path': str(zip_path), 'members': members, 'encrypted': encrypted,
        'password_hint': '', 'password': '', 'extracted': [], 'flag': '',
    }
    hint_text = ' '.join(members).lower()
    width_match = re.search(r'([1-6])\s*(?:number|digit)', hint_text)
    if width_match:
        result['password_hint'] = f'{width_match.group(1)}-digit numeric password'

    password: bytes | None = None
    with zipfile.ZipFile(zip_path) as zf:
        if encrypted and width_match:
            width = int(width_match.group(1))
            # Keep the built-in path bounded. Six digits is too expensive here.
            if width <= 4:
                first = zf.infolist()[0]
                for number in range(10 ** width):
                    candidate = f'{number:0{width}d}'.encode()
                    try:
                        # Read the complete member so ZipCrypto header checks plus
                        # decompression CRC validate the password. A one-byte read
                        # can accept a false positive with probability about 1/256.
                        with zf.open(first, pwd=candidate) as fh:
                            fh.read()
                        password = candidate
                        break
                    except (RuntimeError, zipfile.BadZipFile, zlib.error):
                        continue
        elif not encrypted:
            password = None

        if encrypted and password is None:
            return result
        result['password'] = password.decode() if password else ''
        extract_dir = out_dir / f'{p.stem}_extracted'
        extract_dir.mkdir(parents=True, exist_ok=True)
        for info in zf.infolist():
            try:
                raw = zf.read(info, pwd=password)
            except (RuntimeError, zipfile.BadZipFile):
                continue
            target = extract_dir / Path(info.filename).name
            target.write_bytes(raw)
            text = raw.decode('utf-8', errors='replace')
            result['extracted'].append({
                'name': info.filename, 'path': str(target), 'size': len(raw),
                'text': text[:2000],
            })
            m = re.search(r'(?i)(?:flag|ctf|key)\{[^}\r\n]{2,200}\}', text)
            if m and not result['flag']:
                result['flag'] = m.group(0)
    return result


def tail_decode(path: Path, scan_bytes: int = 8192) -> dict:
    """Find common alternating-byte flag encodings in a file tail."""
    p = Path(path)
    if not p.exists():
        return {'ok': False, 'error': 'file_not_found', 'path': str(p)}
    data = p.read_bytes()
    start = max(0, len(data) - max(256, int(scan_bytes)))
    blob = data[start:]
    offset_hint: int | None = None
    if data.startswith(b'\x89PNG\r\n\x1a\n'):
        position = 8
        while position + 12 <= len(data):
            length = int.from_bytes(data[position:position + 4], 'big')
            chunk_type = data[position + 4:position + 8]
            chunk_data = data[position + 8:position + 8 + length]
            if chunk_type == b'IEND' and chunk_data:
                offset_hint = int.from_bytes(chunk_data, 'big')
                break
            position += 12 + length
    flag_patterns = [
        (re.compile(r'(?i)(?:flag|ctfshow|ctf|key)\{[^\r\n}]{2,200}\}'), 2),
        (re.compile(r'(?i)[a-z][a-z0-9_]{2,24}\{[^\r\n}]{2,200}\}'), 1),
    ]
    candidates: list[dict] = []
    for parity in (0, 1):
        selected = blob[parity::2]
        text = selected.decode('latin-1', errors='replace')
        for pattern, prefix_score in flag_patterns:
            for match in pattern.finditer(text):
                value = match.group(0)
                if sum(32 <= ord(ch) < 127 for ch in value) / len(value) < 0.9:
                    continue
                absolute = start + parity + match.start() * 2
                candidates.append({
                    'value': value,
                    'offset': absolute,
                    'parity': parity,
                    'encoding': 'every_other_byte',
                    'matches_offset_hint': absolute == offset_hint,
                    'prefix_score': prefix_score,
                })
    def ratio(value: bytes) -> float:
        return sum(32 <= b < 127 for b in value) / max(1, len(value))
    candidates.sort(key=lambda item: (bool(item['matches_offset_hint']), item['prefix_score'], item['offset']), reverse=True)
    return {
        'ok': True, 'path': str(p), 'size': len(data), 'tail_offset': start,
        'offset_hint': offset_hint,
        'tail_hex': blob[-256:].hex(),
        'even_printable_ratio': round(ratio(blob[0::2]), 3),
        'odd_printable_ratio': round(ratio(blob[1::2]), 3),
        'candidates': candidates[:20],
        'primary_candidate': candidates[0] if candidates else None,
        'hint': 'Try bytes[offset::2] for alternating-byte candidates.' if candidates else 'Inspect tail_hex and even/odd printable ratios.',
    }
