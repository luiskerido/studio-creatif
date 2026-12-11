"""Local image engine — Pillow studio pipeline with optional Diffusers hook."""

from __future__ import annotations

import hashlib
import io
import math
import os
import random
from typing import Literal

import numpy as np
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont, ImageOps

TransformOp = Literal[
    "flip_h",
    "flip_v",
    "rotate_90",
    "rotate_180",
    "upscale_2x",
    "desaturate",
    "blur",
    "sharpen",
    "vignette",
    "grain",
    "straighten_cw",
    "straighten_ccw",
    "denoise",
]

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


_PIPE_CACHE: dict[str, object] = {}
_DIFFUSION_STATUS: dict[str, str | bool | None] = {
    "model": None,
    "ready": False,
    "error": None,
}


def diffusion_status() -> dict[str, str | bool | None]:
    return dict(_DIFFUSION_STATUS)


def configured_model_id() -> str | None:
    import os

    mid = (os.environ.get("STUDIO_DIFFUSERS_MODEL") or "").strip()
    return mid or None


def _is_turbo(model_id: str) -> bool:
    m = model_id.lower()
    return "turbo" in m or "lcm" in m


def _get_pipe(kind: str, model_id: str):
    """Load and cache Diffusers pipelines (txt / img2img)."""
    import torch
    from diffusers import AutoPipelineForImage2Image, AutoPipelineForText2Image

    key = f"{model_id}::{kind}"
    if key in _PIPE_CACHE:
        return _PIPE_CACHE[key]

    dtype = torch.float16 if torch.cuda.is_available() else torch.float32
    if kind == "txt":
        pipe = AutoPipelineForText2Image.from_pretrained(model_id, torch_dtype=dtype)
    else:
        pipe = AutoPipelineForImage2Image.from_pretrained(model_id, torch_dtype=dtype)

    if torch.cuda.is_available():
        pipe = pipe.to("cuda")
        try:
            pipe.enable_attention_slicing()
        except Exception:
            pass

    _PIPE_CACHE[key] = pipe
    _DIFFUSION_STATUS["model"] = model_id
    _DIFFUSION_STATUS["ready"] = True
    _DIFFUSION_STATUS["error"] = None
    return pipe


def _try_diffusers(
    prompt: str,
    width: int,
    height: int,
    seed: int,
    init: Image.Image | None,
    strength: float,
    negative_prompt: str = "",
) -> Image.Image | None:
    """Attempt real GPU generation when CUDA torch + diffusers are installed."""
    model_id = configured_model_id()
    if not model_id:
        return None

    try:
        import torch
    except Exception as exc:
        _DIFFUSION_STATUS["error"] = f"torch: {exc}"
        return None

    if not torch.cuda.is_available():
        _DIFFUSION_STATUS["error"] = "CUDA indisponible"
        return None

    try:
        device = "cuda"
        generator = torch.Generator(device=device).manual_seed(seed)
        turbo = _is_turbo(model_id)
        steps = 4 if turbo else 20
        guidance = 0.0 if turbo else 7.0

        # Turbo pipelines prefer multiples of 8 around 512–768 for speed/VRAM
        if turbo:
            width = max(512, min(width, 768))
            height = max(512, min(height, 768))
            width = width - (width % 8)
            height = height - (height % 8)

        if init is None:
            pipe = _get_pipe("txt", model_id)
            kwargs = {
                "prompt": prompt,
                "width": width,
                "height": height,
                "generator": generator,
                "num_inference_steps": steps,
                "guidance_scale": guidance,
            }
            if negative_prompt and not turbo:
                kwargs["negative_prompt"] = negative_prompt
            out = pipe(**kwargs).images[0]
        else:
            pipe = _get_pipe("img", model_id)
            kwargs = {
                "prompt": prompt,
                "image": init.convert("RGB").resize((width, height), Image.Resampling.LANCZOS),
                "strength": max(0.15, min(strength, 0.95)),
                "generator": generator,
                "num_inference_steps": max(2, steps),
                "guidance_scale": guidance,
            }
            if negative_prompt and not turbo:
                kwargs["negative_prompt"] = negative_prompt
            out = pipe(**kwargs).images[0]
        return out
    except Exception as exc:
        _DIFFUSION_STATUS["error"] = str(exc)
        _DIFFUSION_STATUS["ready"] = False
        return None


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
    model_id: str | None = None,
    on_progress: object | None = None,
) -> tuple[Image.Image, dict]:
    """Generate an editable RGB image and metadata.

    model_id sélectionne Comfy / Diffusers / procédural (voir model_catalog).
    """
    from .model_catalog import resolve_model

    choice = resolve_model(model_id)
    prefer = choice.get("engine") or "auto"
    note_override = None
    # Comfy img2img/inpaint seulement si workflow dédié dans le catalogue
    if prefer == "comfy" and mode == "img2img" and not choice.get("workflow_img2img"):
        prefer = "diffusers"
        note_override = "Ce modèle Comfy n’a pas d’img2img — Diffusers utilisé."
    elif prefer == "comfy" and mode == "inpaint" and not choice.get("workflow_inpaint"):
        prefer = "diffusers"
        note_override = "Ce modèle Comfy n’a pas d’inpaint — Diffusers utilisé."

    width = max(256, min(width, 1536))
    height = max(256, min(height, 1536))
    # Snap to multiples of 8 for future diffusion compatibility
    width = width - (width % 8)
    height = height - (height % 8)

    s = _seed_from_prompt(prompt + "|" + negative_prompt, seed)
    engine = "studio-procedural"
    note = (
        "Moteur studio local (procédural). Branchez ComfyUI ou Diffusers CUDA."
    )
    img: Image.Image | None = None
    allow_comfy = prefer in ("auto", "comfy")
    allow_diffusers = prefer in ("auto", "diffusers")
    allow_procedural = prefer in ("auto", "procedural")
    force_no_fallback = prefer in ("comfy", "diffusers", "procedural")

    # Override temporaire du modèle Diffusers si le catalogue le précise
    prev_diff = os.environ.get("STUDIO_DIFFUSERS_MODEL")
    catalog_diff = choice.get("diffusers_model")
    if catalog_diff and prefer == "diffusers":
        os.environ["STUDIO_DIFFUSERS_MODEL"] = str(catalog_diff)

    try:
        # 1) ComfyUI — txt2img / img2img / inpaint selon workflows catalogue
        # Auto → Flux3 Klein par défaut (fichiers Shared models)
        if mode == "img2img":
            wf_file = choice.get("workflow_img2img") or (
                "flux3_klein_img2img.json" if prefer == "auto" else None
            )
        elif mode == "inpaint":
            wf_file = choice.get("workflow_inpaint") or (
                "flux3_klein_inpaint.json" if prefer == "auto" else None
            )
        else:
            wf_file = choice.get("workflow")  # None → workflow Flux3 par défaut

        comfy_mode_ok = bool(wf_file) or mode == "txt2img"
        if allow_comfy and prefer in ("auto", "comfy") and comfy_mode_ok:
            try:
                from .comfy_bridge import comfy_reachable, generate_via_comfy

                if prefer == "comfy" and not comfy_reachable():
                    raise ConnectionError(
                        "ComfyUI injoignable — ouvrez Comfy Desktop (port 8188)"
                    )
                if prefer == "comfy" or comfy_reachable():
                    wf_vars = None
                    if choice.get("detect") == "qwen_image":
                        if not (
                            choice.get("unet")
                            and choice.get("clip")
                            and choice.get("vae")
                        ):
                            raise FileNotFoundError(
                                "Fichiers Qwen Image incomplets "
                                "(UNET + CLIP + VAE requis)"
                            )
                        wf_vars = {
                            "unet": str(choice["unet"]),
                            "clip": str(choice["clip"]),
                            "vae": str(choice["vae"]),
                        }
                    elif choice.get("detect") == "ideogram_4_6":
                        if not (
                            choice.get("unet")
                            and choice.get("clip")
                            and choice.get("vae")
                        ):
                            raise FileNotFoundError(
                                "Fichiers Ideogram 4.6 incomplets "
                                "(UNET ideogram_4.6 + CLIP qwen3vl_8b + flux2-vae)"
                            )
                        wf_vars = {
                            "unet": str(choice["unet"]),
                            "clip": str(choice["clip"]),
                            "vae": str(choice["vae"]),
                        }
                    img, cmeta = generate_via_comfy(
                        prompt,
                        width=width,
                        height=height,
                        seed=s,
                        negative_prompt=negative_prompt,
                        workflow_file=wf_file,
                        workflow_vars=wf_vars,
                        mode=mode,
                        init_image=init_image,
                        mask_image=mask_image,
                        strength=strength,
                        on_progress=on_progress,
                    )
                    engine = "comfyui"
                    note = cmeta.get("note") or "Généré via ComfyUI."
                    width, height = img.size
            except Exception as exc:
                if prefer == "comfy" and force_no_fallback:
                    raise
                note = f"ComfyUI indisponible ({exc}) — fallback."

        # 2) Diffusers CUDA
        if img is None and allow_diffusers:
            diffused = _try_diffusers(
                prompt,
                width,
                height,
                s,
                init_image if mode != "txt2img" else None,
                strength,
                negative_prompt=negative_prompt,
            )
            if diffused is not None:
                img = diffused.convert("RGBA")
                engine = "diffusers-cuda"
                note = note_override or "Généré via Diffusers CUDA."
            elif prefer == "diffusers" and force_no_fallback:
                raise RuntimeError(
                    "Diffusers indisponible — vérifiez CUDA et STUDIO_DIFFUSERS_MODEL"
                )

        # 3) Procédural
        if img is None and allow_procedural:
            img = _procedural(prompt, width, height, s, init_image, strength, mode)
            engine = "studio-procedural"
            if "ComfyUI indisponible" not in note:
                note = (
                    "Moteur studio local (procédural). Ouvrez Comfy Desktop ou "
                    "configurez STUDIO_DIFFUSERS_MODEL."
                )
        elif img is None:
            raise RuntimeError(
                f"Aucun moteur n’a produit d’image pour le choix « {choice.get('id')} »"
            )
    finally:
        if catalog_diff and prefer == "diffusers":
            if prev_diff is None:
                os.environ.pop("STUDIO_DIFFUSERS_MODEL", None)
            else:
                os.environ["STUDIO_DIFFUSERS_MODEL"] = prev_diff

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
        "model_id": choice.get("id"),
        "note": note,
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


def apply_color(
    img: Image.Image,
    *,
    saturation: float = 0.0,
    temperature: float = 0.0,
    tint: float = 0.0,
) -> Image.Image:
    """Color grade. Values typically in [-1, 1]."""
    out = img.convert("RGBA")
    out = ImageEnhance.Color(out).enhance(1.0 + saturation)
    if abs(temperature) < 0.001 and abs(tint) < 0.001:
        return out
    arr = np.asarray(out, dtype=np.float32)
    # temperature: warm (+) boosts R, cool (-) boosts B
    arr[..., 0] = np.clip(arr[..., 0] + temperature * 28, 0, 255)
    arr[..., 2] = np.clip(arr[..., 2] - temperature * 28, 0, 255)
    # tint: green (+) / magenta (-)
    arr[..., 1] = np.clip(arr[..., 1] + tint * 22, 0, 255)
    arr[..., 0] = np.clip(arr[..., 0] - tint * 10, 0, 255)
    arr[..., 2] = np.clip(arr[..., 2] - tint * 10, 0, 255)
    return Image.fromarray(arr.astype(np.uint8), mode="RGBA")


def apply_effects(
    img: Image.Image,
    *,
    sharpen: float = 0.0,
    vignette: float = 0.0,
    grain: float = 0.0,
) -> Image.Image:
    """Finish effects. Values typically in [0, 1]."""
    out = img.convert("RGBA")
    if sharpen > 0.01:
        # Unsharp-ish via detail blend
        detail = out.filter(ImageFilter.SHARPEN)
        out = Image.blend(out, detail, alpha=min(1.0, sharpen))
    if vignette > 0.01:
        w, h = out.size
        overlay = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        draw = ImageDraw.Draw(overlay)
        # concentric darken toward edges
        steps = 24
        max_a = int(140 * vignette)
        for i in range(steps):
            t = i / max(1, steps - 1)
            a = int(max_a * (t**1.6))
            inset = int(min(w, h) * 0.02 * i)
            draw.rectangle(
                [inset, inset, w - 1 - inset, h - 1 - inset],
                outline=(0, 0, 0, a),
            )
        overlay = overlay.filter(ImageFilter.GaussianBlur(radius=min(w, h) // 18))
        out = Image.alpha_composite(out, overlay)
    if grain > 0.01:
        w, h = out.size
        noise = np.random.default_rng(42).integers(
            -int(28 * grain), int(28 * grain) + 1, size=(h, w, 3), dtype=np.int16
        )
        arr = np.asarray(out, dtype=np.int16)
        arr[..., :3] = np.clip(arr[..., :3] + noise, 0, 255)
        out = Image.fromarray(arr.astype(np.uint8), mode="RGBA")
    return out


def image_to_png_bytes(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def decode_image(data: bytes) -> Image.Image:
    return Image.open(io.BytesIO(data)).convert("RGBA")


def transform_image(img: Image.Image, *, op: TransformOp) -> Image.Image:
    """Premium-local transforms without cloud."""
    out = img.convert("RGBA")
    if op == "flip_h":
        return ImageOps.mirror(out)
    if op == "flip_v":
        return ImageOps.flip(out)
    if op == "rotate_90":
        return out.transpose(Image.Transpose.ROTATE_90)
    if op == "rotate_180":
        return out.transpose(Image.Transpose.ROTATE_180)
    if op == "upscale_2x":
        w, h = out.size
        return out.resize((w * 2, h * 2), Image.Resampling.LANCZOS)
    if op == "desaturate":
        gray = ImageOps.grayscale(out).convert("RGBA")
        gray.putalpha(out.getchannel("A"))
        return gray
    if op == "blur":
        return out.filter(ImageFilter.GaussianBlur(radius=2.5))
    if op == "sharpen":
        return apply_effects(out, sharpen=0.7)
    if op == "vignette":
        return apply_effects(out, vignette=0.55)
    if op == "grain":
        return apply_effects(out, grain=0.45)
    if op == "straighten_cw":
        return out.rotate(-2, expand=True, resample=Image.Resampling.BICUBIC, fillcolor=(0, 0, 0, 0))
    if op == "straighten_ccw":
        return out.rotate(2, expand=True, resample=Image.Resampling.BICUBIC, fillcolor=(0, 0, 0, 0))
    if op == "denoise":
        return restore_denoise(out, strength=0.55)
    return out


def restore_denoise(img: Image.Image, *, strength: float = 0.55) -> Image.Image:
    """Réduction de bruit locale (médiane + mélange) — sans cloud."""
    strength = max(0.0, min(float(strength), 1.0))
    src = img.convert("RGBA")
    alpha = src.getchannel("A")
    rgb = src.convert("RGB")
    # Médiane 3×3 (léger) ou 5×5 (fort)
    size = 3 if strength < 0.7 else 5
    cleaned = rgb.filter(ImageFilter.MedianFilter(size=size))
    # Léger lissage pour le résidu haute fréquence
    cleaned = cleaned.filter(ImageFilter.SMOOTH)
    if strength < 0.05:
        out = rgb
    else:
        out = Image.blend(rgb, cleaned, strength)
    # Petite netteté pour ne pas « savonner » trop
    if strength > 0.25:
        out = ImageEnhance.Sharpness(out).enhance(1.0 + 0.15 * strength)
    result = out.convert("RGBA")
    result.putalpha(alpha)
    return result


def upscale_studio_image(
    img: Image.Image,
    *,
    prefer_ai: bool = True,
) -> tuple[Image.Image, dict]:
    """Upscale 2× : RealESRGAN via Comfy si dispo, sinon Lanczos (honnête)."""
    note = ""
    if prefer_ai:
        try:
            from .comfy_bridge import upscale_via_comfy

            out, meta = upscale_via_comfy(img)
            return out, meta
        except Exception as exc:
            note = f"Upscale IA indisponible ({exc}) — Lanczos 2×."
    w, h = img.size
    out = img.convert("RGBA").resize((w * 2, h * 2), Image.Resampling.LANCZOS)
    return out, {
        "engine": "lanczos",
        "width": out.size[0],
        "height": out.size[1],
        "note": note or "Upscale Lanczos 2× (local, sans modèle IA).",
    }


def restore_studio_image(
    img: Image.Image,
    *,
    strength: float = 0.55,
) -> tuple[Image.Image, dict]:
    """Restauration légère / denoise 100 % local (Pillow)."""
    out = restore_denoise(img, strength=strength)
    return out, {
        "engine": "studio-denoise",
        "width": out.size[0],
        "height": out.size[1],
        "strength": max(0.0, min(float(strength), 1.0)),
        "note": "Denoise local (médiane) — pas de modèle IA cloud.",
    }
