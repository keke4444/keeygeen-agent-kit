#!/usr/bin/env python3
import argparse
import json
import re
import shutil
import subprocess
import sys
import wave
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as pyplot
import numpy as np
from scipy.io import wavfile


FLAG_PATTERN = re.compile(rb"(?i)(?:flag|ctf|tq|xj)\{[\x20-\x7e]{1,200}\}")
FAST_DEMODULATORS = ("DTMF", "MORSE_CW")
DEEP_DEMODULATORS = ("AFSK1200", "AFSK2400", "FSK9600", "POCSAG512", "POCSAG1200", "POCSAG2400")
FAST_MODEMS = (("300", "-8"), ("1200", "-8"), ("2400", "-8"), ("rtty", "-5"))


def execute(command, output_path, timeout=120):
    output_path.parent.mkdir(parents=True, exist_ok=True)
    try:
        completed = subprocess.run(command, capture_output=True, timeout=timeout, check=False)
        stdout = completed.stdout or b""
        stderr = completed.stderr or b""
        return_code = completed.returncode
        timed_out = False
    except subprocess.TimeoutExpired as error:
        stdout = error.stdout or b""
        stderr = (error.stderr or b"") + b"\n[TIMEOUT]\n"
        return_code = 124
        timed_out = True
    output_path.write_bytes(stdout + (b"\n--- STDERR ---\n" if stderr else b"") + stderr)
    return {
        "command": command,
        "return_code": return_code,
        "timed_out": timed_out,
        "output": str(output_path),
    }, stdout


def tool_inventory():
    names = (
        "file",
        "xxd",
        "strings",
        "exiftool",
        "binwalk",
        "ffprobe",
        "ffmpeg",
        "sox",
        "multimon-ng",
        "minimodem",
        "steghide",
        "stegseek",
        "qsstv",
        "zbarimg",
        "tesseract",
    )
    return {name: shutil.which(name) for name in names}


def probe_media(input_path, metadata_dir, command_log):
    result, stdout = execute(
        ["ffprobe", "-v", "error", "-show_format", "-show_streams", "-of", "json", str(input_path)],
        metadata_dir / "ffprobe.json",
    )
    command_log.append(result)
    try:
        return json.loads(stdout.decode("utf-8", errors="replace"))
    except json.JSONDecodeError:
        return {"streams": [], "format": {}}


def render_visuals(wav_path, output_dir, command_log):
    output_dir.mkdir(parents=True, exist_ok=True)
    commands = (
        (
            ["sox", str(wav_path), "-n", "spectrogram", "-x", "2400", "-y", "1025", "-z", "120", "-o", str(output_dir / "spectrogram.png")],
            output_dir / "spectrogram.log",
        ),
        (
            ["ffmpeg", "-y", "-v", "error", "-i", str(wav_path), "-filter_complex", "showwavespic=s=2400x600:colors=white", "-frames:v", "1", str(output_dir / "waveform.png")],
            output_dir / "waveform.log",
        ),
    )
    for command, log_path in commands:
        result, _ = execute(command, log_path)
        command_log.append(result)
    for image_name in ("spectrogram.png", "waveform.png"):
        image_path = output_dir / image_name
        if not image_path.exists():
            continue
        if shutil.which("zbarimg"):
            result, _ = execute(["zbarimg", "--quiet", str(image_path)], output_dir / f"zbar_{image_path.stem}.txt", timeout=30)
            command_log.append(result)
        if shutil.which("tesseract"):
            result, _ = execute(["tesseract", str(image_path), "stdout", "--psm", "11"], output_dir / f"tesseract_{image_path.stem}.txt", timeout=60)
            command_log.append(result)


def normalized_values(values):
    if np.issubdtype(values.dtype, np.integer):
        info = np.iinfo(values.dtype)
        scale = float(max(abs(info.min), info.max))
        return values.astype(np.float64) / scale
    return values.astype(np.float64)


def analyze_pcm(wav_path, output_dir):
    sample_rate, samples = wavfile.read(wav_path, mmap=True)
    if samples.ndim == 1:
        samples = samples.reshape(-1, 1)
    sample_count, channel_count = samples.shape
    duration = sample_count / float(sample_rate) if sample_rate else 0.0
    preview_count = min(sample_count, 200000)
    preview_indices = np.linspace(0, max(sample_count - 1, 0), preview_count, dtype=np.int64)
    preview = normalized_values(np.asarray(samples[preview_indices])) if sample_count else np.empty((0, channel_count))

    channel_reports = []
    figure, axes = pyplot.subplots(channel_count, 1, figsize=(18, max(3, channel_count * 2.5)), squeeze=False)
    for channel_index in range(channel_count):
        values = preview[:, channel_index] if preview.size else np.array([], dtype=np.float64)
        rms = float(np.sqrt(np.mean(values * values))) if values.size else 0.0
        peak = float(np.max(np.abs(values))) if values.size else 0.0
        silence_fraction = float(np.mean(np.abs(values) < 1e-4)) if values.size else 1.0
        dominant = dominant_frequencies(samples[:, channel_index], sample_rate)
        channel_reports.append(
            {
                "channel": channel_index,
                "rms_sampled": rms,
                "peak_sampled": peak,
                "silence_fraction_sampled": silence_fraction,
                "dominant_frequencies_hz": dominant,
            }
        )
        axis = axes[channel_index][0]
        if values.size:
            times = preview_indices / float(sample_rate)
            axis.plot(times, values, linewidth=0.35)
        axis.set_title(f"Channel {channel_index}")
        axis.set_xlabel("seconds")
        axis.set_ylabel("amplitude")
        axis.grid(alpha=0.2)
    figure.tight_layout()
    figure.savefig(output_dir / "python_waveform.png", dpi=140)
    pyplot.close(figure)

    report = {
        "file": str(wav_path),
        "sample_rate": int(sample_rate),
        "sample_count": int(sample_count),
        "channels": int(channel_count),
        "duration_seconds": duration,
        "dtype": str(samples.dtype),
        "channel_reports": channel_reports,
    }
    (output_dir / "signal_report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    return report


def dominant_frequencies(samples, sample_rate):
    if len(samples) < 32 or not sample_rate:
        return []
    window_size = min(262144, len(samples))
    centers = (0.2, 0.5, 0.8)
    found = []
    for center_ratio in centers:
        center = int(len(samples) * center_ratio)
        start = max(0, min(len(samples) - window_size, center - window_size // 2))
        window = normalized_values(np.asarray(samples[start : start + window_size]))
        window = window - np.mean(window)
        if not np.any(window):
            continue
        spectrum = np.abs(np.fft.rfft(window * np.hanning(len(window))))
        frequencies = np.fft.rfftfreq(len(window), 1.0 / sample_rate)
        spectrum[0] = 0
        candidate_count = min(5, len(spectrum))
        indices = np.argpartition(spectrum, -candidate_count)[-candidate_count:]
        for index in indices[np.argsort(spectrum[indices])[::-1]]:
            frequency = round(float(frequencies[index]), 2)
            if frequency > 0 and all(abs(frequency - existing) > 2 for existing in found):
                found.append(frequency)
            if len(found) >= 10:
                return found
    return found


def extract_lsb(wav_path, output_dir, max_bit, command_log):
    output_dir.mkdir(parents=True, exist_ok=True)
    with wave.open(str(wav_path), "rb") as reader:
        if reader.getcomptype() != "NONE":
            return []
        sample_width = reader.getsampwidth()
        channel_count = reader.getnchannels()
        if sample_width not in (1, 2, 3, 4):
            return []
        stream_names = ["interleaved"] + [f"channel_{channel_index}" for channel_index in range(channel_count)]
        handles = {}
        paths = []
        for stream_name in stream_names:
            for bit_index in range(max_bit + 1):
                for bit_order in ("big", "little"):
                    path = output_dir / f"{stream_name}_bit{bit_index}_{bit_order}.bin"
                    handles[(stream_name, bit_index, bit_order)] = path.open("wb")
                    paths.append(path)
        try:
            while True:
                raw = reader.readframes(65536)
                if not raw:
                    break
                byte_values = np.frombuffer(raw, dtype=np.uint8)
                frame_width = sample_width * channel_count
                complete_size = len(byte_values) - (len(byte_values) % frame_width)
                frames = byte_values[:complete_size].reshape(-1, frame_width)
                sample_lsb = frames[:, 0::sample_width]
                streams = {"interleaved": sample_lsb.reshape(-1)}
                streams.update({f"channel_{channel_index}": sample_lsb[:, channel_index] for channel_index in range(channel_count)})
                for stream_name, least_bytes in streams.items():
                    for bit_index in range(max_bit + 1):
                        bits = (least_bytes >> bit_index) & 1
                        for bit_order in ("big", "little"):
                            packed = np.packbits(bits, bitorder=bit_order)
                            handles[(stream_name, bit_index, bit_order)].write(packed.tobytes())
        finally:
            for handle in handles.values():
                handle.close()
    for path in paths:
        result, _ = execute(["file", str(path)], path.with_suffix(".file.txt"), timeout=30)
        command_log.append(result)
        result, _ = execute(["strings", "-a", "-n", "4", str(path)], path.with_suffix(".strings.txt"), timeout=60)
        command_log.append(result)
    return [str(path) for path in paths]


def decode_signals(wav_path, output_dir, deep, command_log):
    output_dir.mkdir(parents=True, exist_ok=True)
    normalized_path = output_dir / "normalized_22050_mono.wav"
    result, _ = execute(
        ["sox", str(wav_path), "-r", "22050", "-c", "1", "-e", "signed-integer", "-b", "16", str(normalized_path)],
        output_dir / "normalize.log",
    )
    command_log.append(result)
    if not normalized_path.exists():
        return
    demodulators = FAST_DEMODULATORS + (DEEP_DEMODULATORS if deep else ())
    for demodulator in demodulators:
        result, _ = execute(
            ["multimon-ng", "-t", "wav", "-c", "-a", demodulator, str(normalized_path)],
            output_dir / f"multimon_{demodulator.lower()}.txt",
            timeout=30,
        )
        command_log.append(result)
    for modem, width_option in FAST_MODEMS:
        result, _ = execute(
            ["minimodem", "-r", width_option, "-f", str(normalized_path), modem],
            output_dir / f"minimodem_{modem}.txt",
            timeout=30,
        )
        command_log.append(result)


def build_variants(track_path, track_dir, channel_count, deep, command_log):
    variants = [("main", track_path)]
    if channel_count >= 2:
        left_path = track_dir / "left.wav"
        right_path = track_dir / "right.wav"
        difference_path = track_dir / "left_minus_right.wav"
        for command, path, log_name in (
            (["sox", str(track_path), str(left_path), "remix", "1"], left_path, "left.log"),
            (["sox", str(track_path), str(right_path), "remix", "2"], right_path, "right.log"),
            (["sox", str(track_path), str(difference_path), "remix", "1v1,2v-1"], difference_path, "difference.log"),
        ):
            result, _ = execute(command, track_dir / log_name)
            command_log.append(result)
            if path.exists():
                variants.append((path.stem, path))
    if deep:
        reverse_path = track_dir / "reverse.wav"
        slow_path = track_dir / "slow_half.wav"
        for command, path, log_name in (
            (["sox", str(track_path), str(reverse_path), "reverse"], reverse_path, "reverse.log"),
            (["sox", str(track_path), str(slow_path), "speed", "0.5", "rate", "-v"], slow_path, "slow.log"),
        ):
            result, _ = execute(command, track_dir / log_name)
            command_log.append(result)
            if path.exists():
                variants.append((path.stem, path))
    return variants


def collect_candidates(output_dir):
    candidates = []
    for path in output_dir.rglob("*.txt"):
        try:
            data = path.read_bytes()[:16 * 1024 * 1024]
        except OSError:
            continue
        for match in FLAG_PATTERN.finditer(data):
            value = match.group().decode("ascii", errors="replace")
            item = {"value": value, "source": str(path)}
            if item not in candidates:
                candidates.append(item)
    return candidates


def main():
    parser = argparse.ArgumentParser(description="Deterministic CTF audio/video-audio triage")
    parser.add_argument("input", type=Path)
    parser.add_argument("--output", type=Path, default=Path("audio_triage"))
    parser.add_argument("--deep", action="store_true", help="add more demodulators, transforms and LSB bit planes")
    arguments = parser.parse_args()
    input_path = arguments.input.resolve()
    output_dir = arguments.output.resolve()
    if not input_path.is_file():
        parser.error(f"input is not a file: {input_path}")
    output_dir.mkdir(parents=True, exist_ok=True)

    inventory = tool_inventory()
    required = ("file", "xxd", "strings", "exiftool", "binwalk", "ffprobe", "ffmpeg", "sox", "multimon-ng", "minimodem")
    missing = [name for name in required if not inventory[name]]
    if missing:
        raise SystemExit("missing required tools: " + ", ".join(missing))

    command_log = []
    metadata_dir = output_dir / "metadata"
    metadata_dir.mkdir(parents=True, exist_ok=True)
    metadata_commands = (
        (["file", "-k", str(input_path)], "file.txt"),
        (["xxd", "-l", "512", str(input_path)], "header_xxd.txt"),
        (["strings", "-a", "-n", "6", str(input_path)], "strings.txt"),
        (["exiftool", "-G1", "-a", "-u", str(input_path)], "exiftool.txt"),
        (["binwalk", str(input_path)], "binwalk.txt"),
    )
    for command, filename in metadata_commands:
        result, _ = execute(command, metadata_dir / filename)
        command_log.append(result)
    probe = probe_media(input_path, metadata_dir, command_log)
    audio_streams = [stream for stream in probe.get("streams", []) if stream.get("codec_type") == "audio"]

    track_reports = []
    extracted_tracks = []
    for ordinal, stream in enumerate(audio_streams):
        stream_index = int(stream.get("index", ordinal))
        track_dir = output_dir / f"track_{ordinal}_stream_{stream_index}"
        track_dir.mkdir(parents=True, exist_ok=True)
        track_path = track_dir / "track.wav"
        result, _ = execute(
            ["ffmpeg", "-y", "-v", "error", "-i", str(input_path), "-map", f"0:{stream_index}", "-vn", "-c:a", "pcm_s16le", str(track_path)],
            track_dir / "extract.log",
        )
        command_log.append(result)
        if not track_path.exists():
            continue
        extracted_tracks.append(track_path)
        channel_count = int(stream.get("channels") or 1)
        variants = build_variants(track_path, track_dir, channel_count, arguments.deep, command_log)
        for variant_name, variant_path in variants:
            variant_dir = track_dir / variant_name
            render_visuals(variant_path, variant_dir, command_log)
        signal_report = analyze_pcm(track_path, track_dir)
        lsb_paths = extract_lsb(track_path, track_dir / "lsb", 2 if arguments.deep else 0, command_log)
        decode_signals(track_path, track_dir / "decoders", arguments.deep, command_log)
        for candidate_label, candidate_path in (("original", input_path), ("track", track_path)):
            result, _ = execute(["steghide", "info", "-p", "", str(candidate_path)], track_dir / f"steghide_{candidate_label}.txt", timeout=30)
            command_log.append(result)
        track_reports.append(
            {
                "stream_index": stream_index,
                "codec": stream.get("codec_name"),
                "track": str(track_path),
                "signal": signal_report,
                "lsb_outputs": lsb_paths,
            }
        )

    if len(extracted_tracks) >= 2:
        difference_dir = output_dir / "track_differences"
        difference_dir.mkdir(parents=True, exist_ok=True)
        first_mono = difference_dir / "track0_mono.wav"
        second_mono = difference_dir / "track1_mono.wav"
        difference_path = difference_dir / "track0_minus_track1.wav"
        for source, destination in ((extracted_tracks[0], first_mono), (extracted_tracks[1], second_mono)):
            result, _ = execute(["sox", str(source), "-r", "44100", "-c", "1", str(destination)], destination.with_suffix(".log"))
            command_log.append(result)
        result, _ = execute(
            ["sox", "-m", "-v", "1", str(first_mono), "-v", "-1", str(second_mono), str(difference_path)],
            difference_dir / "subtract.log",
        )
        command_log.append(result)
        if difference_path.exists():
            render_visuals(difference_path, difference_dir, command_log)
            analyze_pcm(difference_path, difference_dir)

    summary = {
        "input": str(input_path),
        "deep": arguments.deep,
        "tools": inventory,
        "stream_count": len(probe.get("streams", [])),
        "audio_stream_count": len(audio_streams),
        "tracks": track_reports,
        "commands": command_log,
    }
    summary["flag_candidates"] = collect_candidates(output_dir)
    summary_path = output_dir / "summary.json"
    summary_path.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({
        "summary": str(summary_path),
        "audio_streams": len(audio_streams),
        "flag_candidates": summary["flag_candidates"],
    }, ensure_ascii=False, indent=2))
    if not audio_streams:
        print("No audio stream was detected; verify raw/container format before retrying.", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
