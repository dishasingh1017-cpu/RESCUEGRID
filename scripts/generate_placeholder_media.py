#!/usr/bin/env python3
"""Generate clean offline placeholder flood images & voice WAV files for /data/media."""
from __future__ import annotations

import math
import struct
import wave
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT_DIR = Path(__file__).resolve().parent.parent
MEDIA_DIR = ROOT_DIR / "data" / "media"


def draw_flood_scene(
    filename: str,
    title: str,
    subtitle: str,
    water_ratio: float,
    accent: tuple[int, int, int],
    show_rooftop: bool = False,
    show_hazard_bolt: bool = False,
) -> None:
    w, h = 800, 520
    img = Image.new("RGB", (w, h), (226, 232, 240))
    draw = ImageDraw.Draw(img)

    # Sky / storm clouds
    for y in range(0, int(h * (1 - water_ratio))):
        shade = 190 - int(55 * (y / max(1, h)))
        draw.line([(0, y), (w, y)], fill=(shade, shade + 10, shade + 24))

    water_top = int(h * (1 - water_ratio))

    # Buildings / road backdrop
    if show_rooftop:
        # Submerged building with pitched roof above water
        draw.rectangle([220, water_top - 90, 580, h], fill=(100, 116, 139), outline=(51, 65, 85), width=3)
        draw.polygon([(200, water_top - 90), (400, water_top - 165), (600, water_top - 90)], fill=(71, 85, 105))
        # People silhouettes on rooftop
        for px in (350, 385, 420, 455):
            draw.ellipse([px - 8, water_top - 150, px + 8, water_top - 134], fill=(220, 38, 38))
            draw.rectangle([px - 7, water_top - 134, px + 7, water_top - 108], fill=(220, 38, 38))
    else:
        # Road & poles
        draw.rectangle([60, water_top - 140, 210, water_top + 40], fill=(148, 163, 184), outline=(71, 85, 105), width=2)
        draw.rectangle([590, water_top - 160, 740, water_top + 40], fill=(148, 163, 184), outline=(71, 85, 105), width=2)
        # Utility pole
        draw.rectangle([480, 90, 496, water_top + 60], fill=(71, 85, 105))
        draw.rectangle([445, 120, 530, 130], fill=(51, 65, 85))
        if show_hazard_bolt:
            draw.polygon([(505, 150), (485, 190), (503, 190), (490, 230), (525, 180), (506, 180)], fill=(234, 179, 8))

    # Flood water with wave lines
    draw.rectangle([0, water_top, w, h], fill=(30, 64, 110))
    for wy in range(water_top + 12, h, 22):
        pts = []
        for wx in range(0, w + 20, 20):
            pts.append((wx, wy + int(4 * math.sin(wx * 0.05 + wy))))
        draw.line(pts, fill=(56, 130, 188), width=2)

    # Bottom caption bar
    draw.rectangle([0, h - 76, w, h], fill=(15, 23, 42))
    draw.rectangle([0, h - 76, 10, h], fill=accent)
    font = ImageFont.load_default()
    draw.text((24, h - 60), title, fill=(248, 250, 252), font=font)
    draw.text((24, h - 34), subtitle, fill=(148, 163, 184), font=font)

    MEDIA_DIR.mkdir(parents=True, exist_ok=True)
    img.save(MEDIA_DIR / filename, format="PNG")
    print(f"Generated {MEDIA_DIR / filename}")


def write_wav(filename: str, duration_sec: float = 2.8, base_freq: float = 410.0) -> None:
    sample_rate = 16000
    n_samples = int(sample_rate * duration_sec)
    MEDIA_DIR.mkdir(parents=True, exist_ok=True)
    out = MEDIA_DIR / filename
    with wave.open(str(out), "w") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        frames = bytearray()
        for i in range(n_samples):
            t = i / sample_rate
            freq = base_freq + 55.0 * math.sin(2.0 * math.pi * 2.2 * t)
            env = 0.25 * (1.0 - math.exp(-t * 8.0)) * math.exp(-max(0.0, t - (duration_sec - 0.3)) * 5.0)
            sample = int(32767 * env * math.sin(2.0 * math.pi * freq * t))
            frames.extend(struct.pack("<h", max(-32767, min(32767, sample))))
        wf.writeframes(bytes(frames))
    print(f"Generated {out}")


def main() -> None:
    draw_flood_scene(
        "flooded_road_ward8.png",
        "SYNTHETIC FIELD PHOTO — WARD 8 MAIN MARKET ROAD",
        "Waist-deep floodwater obstructing roadway and ambulance access (Placeholder CC0)",
        water_ratio=0.45,
        accent=(217, 119, 6),
    )
    draw_flood_scene(
        "rooftop_wave_unlocated.png",
        "SYNTHETIC FIELD PHOTO — NO GPS / NO CAPTION",
        "Stranded figures visible on submerged rooftop (Placeholder CC0)",
        water_ratio=0.55,
        accent=(220, 38, 38),
        show_rooftop=True,
    )
    draw_flood_scene(
        "submerged_transformer_ward6.png",
        "SYNTHETIC FIELD PHOTO — WARD 6 COMMUNITY HALL",
        "Submerged utility pole with visible electrical arc hazard (Placeholder CC0)",
        water_ratio=0.38,
        accent=(220, 38, 38),
        show_hazard_bolt=True,
    )
    for wav_name, dur, freq in (
        ("voice_ward5_school.wav", 3.0, 390.0),
        ("voice_unknown_loc.wav", 2.6, 450.0),
        ("voice_ward4_water.wav", 2.8, 420.0),
    ):
        target = MEDIA_DIR / wav_name
        if target.exists() and target.stat().st_size > 120_000:
            print(f"Preserved existing spoken voice WAV {target}")
        else:
            write_wav(wav_name, duration_sec=dur, base_freq=freq)


if __name__ == "__main__":
    main()
