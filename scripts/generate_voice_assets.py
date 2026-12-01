#!/usr/bin/env python3
"""Generate voice report audio assets in data/media/.

Uses the Nexus AI TTS model (NEXUS_MODEL_TTS) via backend/nexus_client.py when
NEXUS_BASE_URL and NEXUS_API_KEY are configured. If Nexus TTS is unavailable,
attempts local Piper ONNX neural TTS if available, and preserves existing clear
spoken WAV files rather than overwriting them with cue tones.
"""
from __future__ import annotations

import json
import math
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import wave
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT_DIR))

from backend.nexus_client import NexusClient  # noqa: E402


def write_offline_wav(path: Path, duration_sec: float = 2.5, base_freq: float = 440.0) -> None:
    """Create a minimal playable PCM WAV cue only when no speech file exists."""
    sample_rate = 16000
    n_samples = int(sample_rate * duration_sec)
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "w") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        frames = bytearray()
        for i in range(n_samples):
            t = i / sample_rate
            freq = base_freq + 60.0 * math.sin(2.0 * math.pi * 2.5 * t)
            env = 0.25 * (1.0 - math.exp(-t * 8.0)) * math.exp(-max(0.0, t - (duration_sec - 0.3)) * 5.0)
            sample = int(32767 * env * math.sin(2.0 * math.pi * freq * t))
            frames.extend(struct.pack("<h", max(-32767, min(32767, sample))))
        wf.writeframes(bytes(frames))


def try_local_piper_tts(transcript: str, out_path: Path, voice_idx: int) -> bool:
    voices_dir = Path(os.getenv("PIPER_VOICES_DIR", "/tmp/piper-voices"))
    model_name = "en_US-ryan-medium.onnx" if voice_idx == 0 else "en_US-lessac-medium.onnx"
    model_path = voices_dir / model_name
    if not model_path.exists():
        return False
    try:
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
            raw_wav = Path(tmp.name)
        subprocess.run(
            [
                sys.executable,
                "-m",
                "piper",
                "-m",
                str(model_path),
                "-f",
                str(raw_wav),
                "--length-scale",
                "1.05",
                "--noise-scale",
                "0.45",
                "--sentence-silence",
                "0.25",
            ],
            input=transcript.encode("utf-8"),
            check=True,
        )
        out_path.parent.mkdir(parents=True, exist_ok=True)
        if shutil.which("ffmpeg"):
            subprocess.run(
                [
                    "ffmpeg",
                    "-y",
                    "-i",
                    str(raw_wav),
                    "-af",
                    "highpass=f=85,dynaudnorm=f=150:g=15",
                    "-ar",
                    "22050",
                    "-ac",
                    "1",
                    "-sample_fmt",
                    "s16",
                    str(out_path),
                ],
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            raw_wav.unlink(missing_ok=True)
        else:
            shutil.move(str(raw_wav), str(out_path))
        return True
    except Exception:
        return False


def main() -> None:
    reports_path = ROOT_DIR / "data" / "reports.json"
    reports = json.loads(reports_path.read_text(encoding="utf-8"))
    client = NexusClient()

    voice_reports = [r for r in reports if r.get("channel") == "voice" and r.get("media_path")]
    for idx, rep in enumerate(voice_reports):
        out_path = ROOT_DIR / rep["media_path"]
        transcript = rep.get("transcript") or ""
        audio_bytes = client.synthesize_speech(transcript)
        if audio_bytes:
            out_path.parent.mkdir(parents=True, exist_ok=True)
            out_path.write_bytes(audio_bytes)
            print(f"[nexus-tts] Wrote {out_path} ({len(audio_bytes)} bytes)")
        elif try_local_piper_tts(transcript, out_path, idx):
            print(f"[piper-local] Wrote clear spoken WAV {out_path}")
        elif out_path.exists() and out_path.stat().st_size > 120_000:
            print(f"[preserved] Kept existing spoken WAV {out_path} (Nexus TTS offline)")
        else:
            write_offline_wav(out_path, duration_sec=3.0, base_freq=380.0 + idx * 55.0)
            print(f"[offline-placeholder] Wrote {out_path} (Nexus TTS unconfigured/unavailable)")


if __name__ == "__main__":
    main()
