"""Local image engine — Pillow studio pipeline with optional Diffusers hook."""

from __future__ import annotations

import hashlib
import io
import math
import random
from typing import Literal

import numpy as np
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont, ImageOps

Mode = Literal["txt2img", "img2img", "inpaint"]


def _seed_from_prompt(prompt: str, seed: int | None) -> int:
    if seed is not None and seed >= 0:
        return seed
    digest = hashlib.sha256(prompt.encode("utf-8")).hexdigest()
    return int(digest[:8], 16)


def _palette(seed: int) -> list[tuple[int, int, int]]:
    rng = random.Random(seed)
    base = [
        (rng.randint(20, 60), rng.randint(24, 70), rng.randint(40, 90)),
        (rng.randint(160, 230), rng.randint(140, 200), rng.randint(70, 130)),
        (rng.randint(210, 245), rng.randint(200, 235), rng.randint(180, 220)),
        (rng.randint(40, 90), rng.randint(90, 140), rng.randint(100, 160)),
    ]
    return base


def _try_diffusers(
    prompt: str,
    width: int,
    height: int,
    seed: int,
    init: Image.Image | None,
    strength: float,
) -> Image.Image | None:
    """Attempt real GPU generation when CUDA torch + diffusers are installed."""
    try:
        import torch
        from diffusers import AutoPipelineForText2Image, AutoPipelineForImage2Image
    except Exception:
        return None

    if not torch.cuda.is_available():
        return None

    # Lazy: only if a model id is configured via env
    import os

    model_id = os.environ.get("STUDIO_DIFFUSERS_MODEL")
    if not model_id:
        return None

    device = "cuda"
    generator = torch.Generator(device=device).manual_seed(seed)
    if init is None:
        pipe = AutoPipelineForText2Image.from_pretrained(
            model_id, torch_dtype=torch.float16
        ).to(device)
        out = pipe(prompt, width=width, height=height, generator=generator).images[0]
    else:
        pipe = AutoPipelineForImage2Image.from_pretrained(
            model_id, torch_dtype=torch.float16
        ).to(device)
        out = pipe(
            prompt,
            image=init.convert("RGB").resize((width, height)),
            strength=strength,
            generator=generator,
        ).images[0]
    return out


def generate_studio_image(
    prompt: str,
    *,
    width: int = 1024,
    height: int = 1024,
    seed: int | None = None,
    mode: Mode = "txt2img",
    init_image: Image.Image | None = None,
    mask_image: Image.Image | None = None,
    strength: float = 0.65,
    negative_prompt: str = "",
) -> tuple[Image.Image, dict]:
    """Generate an editable RGB image and metadata.

    Uses Diffusers+CUDA when configured; otherwise the local studio procedural
    engine (deterministic from prompt+seed) so the UI stays fully usable offline.
    """
    width = max(256, min(width, 1536))
    height = max(256, min(height, 1536))
    # Snap to multiples of 8 for future diffusion compatibility
    width = width - (width % 8)
    height = height - (height % 8)

    s = _seed_from_prompt(prompt + "|" + negative_prompt, seed)
    engine = "studio-procedural"

    diffused = _try_diffusers(
        prompt,
        width,
        height,
        s,
        init_image if mode != "txt2img" else None,
        strength,
    )
    if diffused is not None:
        img = diffused.convert("RGBA")
        engine = "diffusers-cuda"
    else:
        img = _procedural(prompt, width, height, s, init_image, strength, mode)

    if mode == "inpaint" and init_image is not None and mask_image is not None:
        img = _apply_inpaint(init_image, img, mask_image, width, height)

    meta = {
        "prompt": prompt,
        "negative_prompt": negative_prompt,
        "seed": s,
        "width": width,
        "height": height,
        "mode": mode,
        "strength": strength,
        "engine": engine,
        "note": (
            "Moteur studio local (procédural). Installez PyTorch CUDA + "
            "STUDIO_DIFFUSERS_MODEL pour la diffusion GPU."
            if engine == "studio-procedural"
            else "Généré via Diffusers CUDA."
        ),
    }
    return img.convert("RGBA"), meta


def _procedural(
    prompt: str,
    width: int,
    height: int,
    seed: int,
    init: Image.Image | None,
    strength: float,
    mode: Mode,
) -> Image.Image:
    rng = np.random.default_rng(seed)
    colors = _palette(seed)

    yy, xx = np.mgrid[0:height, 0:width]
    cx, cy = width / 2, height / 1.8
    dist = np.sqrt(((xx - cx) / width) ** 2 + ((yy - cy) / height) ** 2)

    angle = math.radians((seed % 360))
    stripe = (xx * math.cos(angle) + yy * math.sin(angle)) / max(width, height)

    noise = rng.random((height, width))
    field = 0.55 * (1 - np.clip(dist * 1.4, 0, 1)) + 0.25 * (
        0.5 + 0.5 * np.sin(stripe * (6 + seed % 5) * math.pi)
    )
    field = np.clip(field + (noise - 0.5) * 0.18, 0, 1)

    c0 = np.array(colors[0], dtype=np.float32)
    c1 = np.array(colors[1], dtype=np.float32)
    c2 = np.array(colors[2], dtype=np.float32)
    mix = field[..., None]
    mid = (np.sin(field * math.pi)[..., None])
    rgb = (1 - mix) * c0 + mix * c1
    rgb = (1 - mid * 0.45) * rgb + (mid * 0.45) * c2
    rgb = np.clip(rgb, 0, 255).astype(np.uint8)

    img = Image.fromarray(rgb, mode="RGB").convert("RGBA")

    # Soft vignette + grain
    vignette = Image.new("L", (width, height), 0)
    vdraw = ImageDraw.Draw(vignette)
    vdraw.ellipse(
        (-width * 0.1, -height * 0.1, width * 1.1, height * 1.1),
        fill=255,
    )
    vignette = vignette.filter(ImageFilter.GaussianBlur(radius=min(width, height) // 8))
    dark = Image.new("RGBA", (width, height), (8, 10, 14, 160))
    img = Image.composite(img, dark, vignette)

    # Prompt-driven light shape
    overlay = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    od = ImageDraw.Draw(overlay)
    accent = colors[1] + (90,)
    od.ellipse(
        (
            int(width * 0.25),
            int(height * 0.15),
            int(width * 0.75),
            int(height * 0.7),
        ),
        fill=accent,
    )
    overlay = overlay.filter(ImageFilter.GaussianBlur(radius=min(width, height) // 6))
    img = Image.alpha_composite(img, overlay)

    # Readable prompt chip (synthetic marker)
    label = _short_label(prompt)
    chip = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    cd = ImageDraw.Draw(chip)
    try:
        font = ImageFont.truetype("arial.ttf", size=max(18, width // 36))
    except OSError:
        font = ImageFont.load_default()
    pad = 16
    bbox = cd.textbbox((0, 0), label, font=font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    box = (pad, height - th - pad * 2, pad * 2 + tw + 8, height - pad)
    cd.rounded_rectangle(box, radius=8, fill=(16, 18, 24, 180))
    cd.text((pad + 8, height - th - pad * 2 + 6), label, fill=(242, 238, 230, 230), font=font)
    img = Image.alpha_composite(img, chip)

    if init is not None and mode in ("img2img", "inpaint"):
        base = init.convert("RGBA").resize((width, height), Image.Resampling.LANCZOS)
        img = Image.blend(base, img, alpha=max(0.15, min(strength, 0.95)))

    return img


def _short_label(prompt: str) -> str:
    text = " ".join(prompt.strip().split())
    if not text:
        return "Sans prompt"
    return text if len(text) <= 48 else text[:45] + "…"


def _apply_inpaint(
    init: Image.Image,
    generated: Image.Image,
    mask: Image.Image,
    width: int,
    height: int,
) -> Image.Image:
    base = init.convert("RGBA").resize((width, height), Image.Resampling.LANCZOS)
    gen = generated.convert("RGBA").resize((width, height), Image.Resampling.LANCZOS)
    m = mask.convert("L").resize((width, height), Image.Resampling.LANCZOS)
    # White = edit region
    m = ImageOps.autocontrast(m)
    m = m.point(lambda p: 255 if p > 127 else 0)
    m = m.filter(ImageFilter.GaussianBlur(radius=2))
    return Image.composite(gen, base, m)


def apply_curves(img: Image.Image, shadow: float, mid: float, highlight: float) -> Image.Image:
    """Simple RGB curves via tone mapping. Values in [-1, 1]."""
    arr = np.asarray(img.convert("RGBA"), dtype=np.float32) / 255.0
    rgb = arr[..., :3]
    luma = 0.2126 * rgb[..., 0] + 0.7152 * rgb[..., 1] + 0.0722 * rgb[..., 2]
    # Lift shadows / gamma mids / gain highlights
    rgb = rgb + shadow * (1.0 - luma)[..., None] * 0.35
    gamma = 1.0 / max(0.4, 1.0 + mid * 0.6)
    rgb = np.power(np.clip(rgb, 0, 1), gamma)
    rgb = rgb + highlight * luma[..., None] * 0.35
    arr[..., :3] = np.clip(rgb, 0, 1)
    out = (arr * 255).astype(np.uint8)
    return Image.fromarray(out, mode="RGBA")


def apply_levels(img: Image.Image, contrast: float, brightness: float) -> Image.Image:
    out = img.convert("RGBA")
    out = ImageEnhance.Brightness(out).enhance(1.0 + brightness)
    out = ImageEnhance.Contrast(out).enhance(1.0 + contrast)
    return out


def image_to_png_bytes(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def decode_image(data: bytes) -> Image.Image:
    return Image.open(io.BytesIO(data)).convert("RGBA")
