"""Rendu clip court local via ffmpeg (stills → MP4)."""

from __future__ import annotations

import json
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Any

from PIL import Image


def ffmpeg_available() -> bool:
    return shutil.which("ffmpeg") is not None


def render_slideshow(
    frames: list[dict[str, Any]],
    *,
    width: int = 1280,
    height: int = 720,
    fps: int = 24,
) -> tuple[bytes, dict[str, Any]]:
    """
    frames: [{ "path": Path|str, "duration": float seconds }]
    Retourne (mp4_bytes, meta).
    """
    if not frames:
        raise ValueError("Aucun plan à monter.")
    if not ffmpeg_available():
        raise RuntimeError("ffmpeg introuvable sur le PATH.")

    width = max(320, min(1920, int(width)))
    height = max(180, min(1080, int(height)))
    fps = max(12, min(60, int(fps)))

    with tempfile.TemporaryDirectory(prefix="studio-video-") as tmp:
        root = Path(tmp)
        prepared: list[tuple[Path, float]] = []
        for i, fr in enumerate(frames):
            src = Path(fr["path"])
            dur = float(fr.get("duration", 2.5))
            dur = max(0.4, min(30.0, dur))
            img = Image.open(src).convert("RGB")
            fitted = _fit_letterbox(img, width, height)
            out_png = root / f"frame_{i:03d}.png"
            fitted.save(out_png, "PNG")
            prepared.append((out_png, dur))

        # Un segment MP4 par still, puis concat
        parts: list[Path] = []
        for i, (png, dur) in enumerate(prepared):
            part = root / f"part_{i:03d}.mp4"
            cmd = [
                "ffmpeg",
                "-y",
                "-hide_banner",
                "-loglevel",
                "error",
                "-loop",
                "1",
                "-t",
                f"{dur:.3f}",
                "-i",
                str(png),
                "-vf",
                f"fps={fps},format=yuv420p",
                "-c:v",
                "libx264",
                "-pix_fmt",
                "yuv420p",
                "-movflags",
                "+faststart",
                str(part),
            ]
            subprocess.run(cmd, check=True, capture_output=True)
            parts.append(part)

        concat_list = root / "concat.txt"
        concat_list.write_text(
            "".join(f"file '{p.as_posix()}'\n" for p in parts),
            encoding="utf-8",
        )
        final = root / "out.mp4"
        cmd_cat = [
            "ffmpeg",
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            str(concat_list),
            "-c",
            "copy",
            str(final),
        ]
        subprocess.run(cmd_cat, check=True, capture_output=True)
        data = final.read_bytes()
        total = sum(d for _, d in prepared)
        meta = {
            "engine": "ffmpeg",
            "width": width,
            "height": height,
            "fps": fps,
            "clips": len(prepared),
            "duration": round(total, 3),
            "bytes": len(data),
        }
        return data, meta


def _fit_letterbox(img: Image.Image, tw: int, th: int) -> Image.Image:
    iw, ih = img.size
    scale = min(tw / iw, th / ih)
    nw = max(1, int(iw * scale))
    nh = max(1, int(ih * scale))
    resized = img.resize((nw, nh), Image.Resampling.LANCZOS)
    canvas = Image.new("RGB", (tw, th), (11, 12, 16))
    canvas.paste(resized, ((tw - nw) // 2, (th - nh) // 2))
    return canvas


def list_video_handoffs(projects_root: Path) -> list[dict[str, Any]]:
    folder = projects_root / "_handoffs" / "video"
    if not folder.exists():
        return []
    items: list[dict[str, Any]] = []
    for meta_path in sorted(folder.glob("*.json")):
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
        except Exception:
            continue
        img = Path(meta.get("image") or "")
        if not img.is_file():
            # fallback same stem png
            img = meta_path.with_suffix(".png")
        if not img.is_file():
            continue
        items.append(
            {
                "id": meta_path.stem,
                "project": meta.get("project") or meta_path.stem,
                "notes": meta.get("notes") or "",
                "image": str(img),
                "meta_path": str(meta_path),
            }
        )
    return items
