"""Rendu clip premium local via ffmpeg (stills → MP4 + effets)."""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw, ImageFont


def ffmpeg_available() -> bool:
    return shutil.which("ffmpeg") is not None


def _font_path() -> Path | None:
    candidates = [
        Path(r"C:\Windows\Fonts\segoeui.ttf"),
        Path(r"C:\Windows\Fonts\arial.ttf"),
        Path(r"C:\Windows\Fonts\calibri.ttf"),
        Path("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"),
        Path("/System/Library/Fonts/Supplemental/Arial.ttf"),
    ]
    for p in candidates:
        if p.is_file():
            return p
    return None


def render_slideshow(
    frames: list[dict[str, Any]],
    *,
    width: int = 1280,
    height: int = 720,
    fps: int = 24,
    audio_path: Path | str | None = None,
    audio_volume: float = 0.28,
) -> tuple[bytes, dict[str, Any]]:
    """
    frames: [{
      path, duration,
      kind?: still|video,   # video = fichier mp4/webm déjà animé (ex. Wan)
      effect?: none|zoom-in|zoom-out|pan-left|pan-right,
      transition?: cut|fade|dissolve|wipeleft|slideright,
      transition_duration?: float,
      title?: str,
      title_pos?: bottom|center|top,
    }]
    """
    if not frames:
        raise ValueError("Aucun plan à monter.")
    if not ffmpeg_available():
        raise RuntimeError("ffmpeg introuvable sur le PATH.")

    width = max(320, min(1920, int(width)))
    height = max(180, min(1080, int(height)))
    fps = max(12, min(60, int(fps)))
    audio_volume = float(max(0.0, min(1.0, audio_volume)))
    font = _font_path()

    with tempfile.TemporaryDirectory(prefix="studio-video-") as tmp:
        root = Path(tmp)
        parts: list[Path] = []
        transitions: list[tuple[str, float]] = []
        durations: list[float] = []

        for i, fr in enumerate(frames):
            src = Path(fr["path"])
            dur = max(0.5, min(30.0, float(fr.get("duration", 2.5))))
            kind = str(fr.get("kind") or "still").lower()
            if kind != "video":
                suffix = src.suffix.lower()
                if suffix in {".mp4", ".webm", ".mov", ".mkv"}:
                    kind = "video"
            effect = str(fr.get("effect") or "none")
            title = str(fr.get("title") or "").strip()
            title_pos = str(fr.get("title_pos") or "bottom")
            trans = str(fr.get("transition") or "fade")
            trans_dur = float(fr.get("transition_duration", 0.45))
            trans_dur = max(0.0, min(1.5, trans_dur))

            part = root / f"part_{i:03d}.mp4"
            if kind == "video":
                _render_video_part(
                    src,
                    part,
                    width=width,
                    height=height,
                    duration=dur,
                    fps=fps,
                    title=title,
                    title_pos=title_pos,
                    font=font,
                )
            else:
                img = Image.open(src).convert("RGB")
                if effect == "none":
                    prepared = _fit_letterbox(img, width, height)
                else:
                    prepared = _fit_cover(img, int(width * 1.25), int(height * 1.25))
                if title:
                    prepared = _burn_title(
                        prepared, title, title_pos, prepared.size[0], prepared.size[1]
                    )
                png = root / f"frame_{i:03d}.png"
                prepared.save(png, "PNG")

                vf = _clip_vf(effect, width, height, dur, fps)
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
                    vf,
                    "-an",
                    "-c:v",
                    "libx264",
                    "-preset",
                    "veryfast",
                    "-pix_fmt",
                    "yuv420p",
                    "-movflags",
                    "+faststart",
                    str(part),
                ]
                _run(cmd)
            parts.append(part)
            durations.append(dur)
            if i < len(frames) - 1:
                transitions.append((trans if trans != "cut" else "cut", trans_dur))

        if len(parts) == 1:
            final = parts[0]
            timeline_dur = durations[0]
        elif all(t[0] == "cut" or t[1] <= 0.05 for t in transitions):
            final = _concat_copy(root, parts)
            timeline_dur = sum(durations)
        else:
            final, timeline_dur = _xfade_chain(root, parts, durations, transitions, fps)

        out = root / "out.mp4"
        if audio_path and Path(audio_path).is_file():
            _mux_audio(
                final,
                Path(audio_path),
                out,
                timeline_dur,
                audio_volume,
            )
        else:
            shutil.copyfile(final, out)

        data = out.read_bytes()
        meta = {
            "engine": "ffmpeg-premium",
            "width": width,
            "height": height,
            "fps": fps,
            "clips": len(parts),
            "duration": round(timeline_dur, 3),
            "bytes": len(data),
            "audio": bool(audio_path),
            "font": str(font) if font else None,
        }
        return data, meta


def _render_video_part(
    src: Path,
    out: Path,
    *,
    width: int,
    height: int,
    duration: float,
    fps: int,
    title: str,
    title_pos: str,
    font: Path | None,
) -> None:
    """Normalise un clip vidéo (Wan…) en part timeline : scale+pad, trim, titre optionnel."""
    # Letterbox vers la résolution du montage
    vf = (
        f"scale={width}:{height}:force_original_aspect_ratio=decrease,"
        f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:color=0x0b0c10,"
        f"fps={fps},format=yuv420p"
    )
    if title.strip() and font and font.is_file():
        # Échapper métacaractères drawtext / shell-adjacent
        safe = (
            title.replace("\\", "\\\\")
            .replace(":", "\\:")
            .replace("'", "")
            .replace('"', "")
            .replace("%", "%%")
            .replace("\n", " ")
            .replace("\r", " ")
            .replace(";", "")
            .replace("|", "")
        )[:80]
        size = max(28, width // 28)
        if title_pos == "top":
            y_expr = "h*0.08"
        elif title_pos == "center":
            y_expr = "(h-text_h)/2"
        else:
            y_expr = "h-text_h-h*0.08"
        fontfile = str(font).replace("\\", "/").replace(":", "\\:")
        vf += (
            f",drawtext=fontfile='{fontfile}':text='{safe}':"
            f"fontsize={size}:fontcolor=0xf2eee6:"
            f"borderw=2:bordercolor=0x000000@0.7:"
            f"x=(w-text_w)/2:y={y_expr}"
        )

    cmd = [
        "ffmpeg",
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        str(src),
        "-t",
        f"{duration:.3f}",
        "-vf",
        vf,
        "-an",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        str(out),
    ]
    _run(cmd)


def _clip_vf(effect: str, w: int, h: int, dur: float, fps: int) -> str:
    frames = max(1, int(dur * fps))
    # Normalise entrée → cover puis effet
    base = f"scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h}"
    if effect == "zoom-in":
        # zoom progressif
        return (
            f"scale=8000:-1,"
            f"zoompan=z='min(1.0+0.35*on/{frames},1.35)':"
            f"x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':"
            f"d=1:s={w}x{h}:fps={fps},format=yuv420p"
        )
    if effect == "zoom-out":
        return (
            f"scale=8000:-1,"
            f"zoompan=z='1.35-0.35*on/{frames}':"
            f"x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':"
            f"d=1:s={w}x{h}:fps={fps},format=yuv420p"
        )
    if effect == "pan-left":
        return (
            f"{base},zoompan=z=1.12:x='(iw-iw/zoom)*on/{frames}':y='(ih-ih/zoom)/2':"
            f"d=1:s={w}x{h}:fps={fps},format=yuv420p"
        )
    if effect == "pan-right":
        return (
            f"{base},zoompan=z=1.12:x='(iw-iw/zoom)*(1-on/{frames})':y='(ih-ih/zoom)/2':"
            f"d=1:s={w}x{h}:fps={fps},format=yuv420p"
        )
    # static
    return f"{base},fps={fps},format=yuv420p"


def _burn_title(
    img: Image.Image,
    text: str,
    pos: str,
    tw: int,
    th: int,
) -> Image.Image:
    canvas = img.copy()
    if canvas.size != (tw, th):
        canvas = _fit_letterbox(canvas, tw, th)
    draw = ImageDraw.Draw(canvas)
    font_file = _font_path()
    size = max(28, tw // 28)
    try:
        font = ImageFont.truetype(str(font_file), size) if font_file else ImageFont.load_default()
    except Exception:
        font = ImageFont.load_default()
    # wrap simple
    words = text.split()
    lines: list[str] = []
    cur = ""
    for w in words:
        trial = f"{cur} {w}".strip()
        bbox = draw.textbbox((0, 0), trial, font=font)
        if bbox[2] - bbox[0] > tw * 0.85 and cur:
            lines.append(cur)
            cur = w
        else:
            cur = trial
    if cur:
        lines.append(cur)
    line_h = size + 8
    block_h = line_h * len(lines)
    if pos == "top":
        y0 = int(th * 0.08)
    elif pos == "center":
        y0 = (th - block_h) // 2
    else:
        y0 = th - block_h - int(th * 0.08)
    for i, line in enumerate(lines):
        bbox = draw.textbbox((0, 0), line, font=font)
        lw = bbox[2] - bbox[0]
        x = (tw - lw) // 2
        y = y0 + i * line_h
        # ombre
        draw.text((x + 2, y + 2), line, font=font, fill=(0, 0, 0, 180))
        draw.text((x, y), line, font=font, fill=(242, 238, 230))
    return canvas


def _concat_copy(root: Path, parts: list[Path]) -> Path:
    concat_list = root / "concat.txt"
    concat_list.write_text(
        "".join(f"file '{p.as_posix()}'\n" for p in parts),
        encoding="utf-8",
    )
    final = root / "concat.mp4"
    _run(
        [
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
    )
    return final


def _xfade_chain(
    root: Path,
    parts: list[Path],
    durations: list[float],
    transitions: list[tuple[str, float]],
    fps: int,
) -> tuple[Path, float]:
    """Enchaîne les parts avec xfade."""
    # Normaliser transitions cut → durée 0
    tdurs = []
    tnames = []
    for name, d in transitions:
        if name == "cut" or d <= 0.01:
            tdurs.append(0.0)
            tnames.append("fade")  # unused
        else:
            # map dissolve → fade, wipe etc.
            mapped = {
                "fade": "fade",
                "dissolve": "dissolve",
                "wipeleft": "wipeleft",
                "slideright": "slideright",
                "circlecrop": "circlecrop",
                "pixelize": "pixelize",
            }.get(name, "fade")
            tdurs.append(d)
            tnames.append(mapped)

    inputs: list[str] = []
    for p in parts:
        inputs.extend(["-i", str(p)])

    filter_parts: list[str] = []
    current = "[0:v]"
    # running offset = end of current stream
    offset = durations[0]
    total = durations[0]
    for i in range(1, len(parts)):
        fade = tdurs[i - 1]
        tname = tnames[i - 1]
        out_label = f"[v{i}]" if i < len(parts) - 1 else "[vout]"
        if fade <= 0.01:
            # concat sans overlap
            filter_parts.append(
                f"{current}[{i}:v]concat=n=2:v=1:a=0{out_label}"
            )
            offset = offset + durations[i]
            total = total + durations[i]
        else:
            # xfade offset = current_timeline_end - fade
            xf_off = max(0.0, offset - fade)
            filter_parts.append(
                f"{current}[{i}:v]xfade=transition={tname}:duration={fade:.3f}:offset={xf_off:.3f}{out_label}"
            )
            offset = xf_off + durations[i]
            total = offset
        current = out_label

    if not filter_parts:
        return parts[0], durations[0]

    fc = ";".join(filter_parts)
    final = root / "xfade.mp4"
    cmd = [
        "ffmpeg",
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        *inputs,
        "-filter_complex",
        fc,
        "-map",
        "[vout]" if len(parts) > 1 else "0:v",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-pix_fmt",
        "yuv420p",
        "-r",
        str(fps),
        "-movflags",
        "+faststart",
        str(final),
    ]
    # single clip edge case already handled
    if len(parts) == 1:
        return parts[0], durations[0]
    # fix map for 2+ clips — last label is always [vout] in our loop when i == last
    # Actually for 2 clips out_label is [vout]; for 3: first [v1] then [vout]. Good.
    _run(cmd)
    return final, total


def _mux_audio(
    video: Path,
    audio: Path,
    out: Path,
    duration: float,
    volume: float,
) -> None:
    fade_start = max(0.0, duration - 1.2)
    cmd = [
        "ffmpeg",
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        str(video),
        "-stream_loop",
        "-1",
        "-i",
        str(audio),
        "-filter_complex",
        f"[1:a]volume={volume:.3f},afade=t=in:st=0:d=0.8,afade=t=out:st={fade_start:.3f}:d=1.1[a]",
        "-map",
        "0:v:0",
        "-map",
        "[a]",
        "-c:v",
        "copy",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-shortest",
        "-movflags",
        "+faststart",
        str(out),
    ]
    _run(cmd)


def _run(cmd: list[str]) -> None:
    try:
        subprocess.run(cmd, check=True, capture_output=True)
    except subprocess.CalledProcessError as exc:
        err = (exc.stderr or b"").decode("utf-8", errors="ignore")[-800:]
        raise RuntimeError(err or str(exc)) from exc


def _fit_letterbox(img: Image.Image, tw: int, th: int) -> Image.Image:
    iw, ih = img.size
    scale = min(tw / iw, th / ih)
    nw = max(1, int(iw * scale))
    nh = max(1, int(ih * scale))
    resized = img.resize((nw, nh), Image.Resampling.LANCZOS)
    canvas = Image.new("RGB", (tw, th), (11, 12, 16))
    canvas.paste(resized, ((tw - nw) // 2, (th - nh) // 2))
    return canvas


def _fit_cover(img: Image.Image, tw: int, th: int) -> Image.Image:
    iw, ih = img.size
    scale = max(tw / iw, th / ih)
    nw = max(1, int(iw * scale))
    nh = max(1, int(ih * scale))
    resized = img.resize((nw, nh), Image.Resampling.LANCZOS)
    left = (nw - tw) // 2
    top = (nh - th) // 2
    return resized.crop((left, top, left + tw, top + th))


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


def safe_label(text: str) -> str:
    return re.sub(r"[^\w\s\-'.]", "", text)[:80]
