"""Génération vidéo locale Wan2.2 (priorité) via ComfyUI.

Ordre de qualité / choix auto :
1. Wan2.2 A14B MoE (high+low noise fp8) — meilleure qualité sur 16 Go
2. Wan2.2 TI2V 5B — hybride T2V+I2V, plus léger
3. Wan2.1 (repli) — T2V 1.3B / I2V 480p
"""

from __future__ import annotations

import copy
import json
import re
import time
import uuid
from pathlib import Path
from typing import Any, Literal
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from PIL import Image

from .comfy_bridge import (
    _get_json,
    _post_json,
    comfy_base_url,
    comfy_reachable,
    upload_image_to_comfy,
)
from .model_catalog import _list_safetensors

WanMode = Literal["t2v", "i2v"]

_DEFAULT_NEGATIVE = (
    "色调艳丽，过曝，静态，细节模糊不清，字幕，风格，作品，画作，画面，静止，"
    "整体发灰，最差质量，低质量，JPEG压缩残留，丑陋的，残缺的，多余的手指，"
    "画得不好的手部，画得不好的脸部，畸形的，毁容的，形态畸形的肢体，手指融合，"
    "静止不动的画面，杂乱的背景，三条腿，背景人很多，倒着走"
)

_WORKFLOWS = Path(__file__).resolve().parents[1] / "workflows"


def _prefer_wan(names: list[str]) -> str | None:
    if not names:
        return None
    for pat in (r"fp8", r"int8", r"fp16", r"bf16"):
        hit = next((n for n in names if re.search(pat, n, re.I)), None)
        if hit:
            return hit
    return names[0]


def _umt5_clip() -> str | None:
    clips = _list_safetensors("text_encoders") + _list_safetensors("clip")
    scaled = [n for n in clips if re.search(r"umt5[_-]?xxl.*fp8", n, re.I)]
    if scaled:
        return _prefer_wan(scaled)
    hit = next((n for n in clips if re.search(r"umt5[_-]?xxl", n, re.I)), None)
    return hit


def _wan_vae(*, prefer22: bool = True) -> str | None:
    vaes = _list_safetensors("vae")
    if prefer22:
        v22 = next((n for n in vaes if re.search(r"wan2\.?2[_-]?vae", n, re.I)), None)
        if v22:
            return v22
    return next((n for n in vaes if re.search(r"wan[_-]?2\.?1[_-]?vae", n, re.I)), None)


def detect_wan22_14b_t2v() -> dict[str, str | None]:
    diffs = _list_safetensors("diffusion_models")
    high = [
        n
        for n in diffs
        if re.search(r"wan2\.?2[_-]?t2v.*high[_-]?noise.*14b", n, re.I)
        or re.search(r"wan2\.?2[_-]?t2v[_-]?high", n, re.I)
    ]
    low = [
        n
        for n in diffs
        if re.search(r"wan2\.?2[_-]?t2v.*low[_-]?noise.*14b", n, re.I)
        or re.search(r"wan2\.?2[_-]?t2v[_-]?low", n, re.I)
    ]
    return {
        "unet_high": _prefer_wan(high),
        "unet_low": _prefer_wan(low),
        "clip": _umt5_clip(),
        "vae": _wan_vae(prefer22=False),  # 14B docs: wan_2.1_vae
    }


def detect_wan22_14b_i2v() -> dict[str, str | None]:
    diffs = _list_safetensors("diffusion_models")
    visions = _list_safetensors("clip_vision")
    high = [
        n
        for n in diffs
        if re.search(r"wan2\.?2[_-]?i2v.*high[_-]?noise.*14b", n, re.I)
        or re.search(r"wan2\.?2[_-]?i2v[_-]?high", n, re.I)
    ]
    low = [
        n
        for n in diffs
        if re.search(r"wan2\.?2[_-]?i2v.*low[_-]?noise.*14b", n, re.I)
        or re.search(r"wan2\.?2[_-]?i2v[_-]?low", n, re.I)
    ]
    vision = next(
        (n for n in visions if re.search(r"clip[_-]?vision[_-]?h", n, re.I)),
        None,
    )
    return {
        "unet_high": _prefer_wan(high),
        "unet_low": _prefer_wan(low),
        "clip": _umt5_clip(),
        "vae": _wan_vae(prefer22=False),
        "clip_vision": vision,
    }


def detect_wan22_5b() -> dict[str, str | None]:
    diffs = _list_safetensors("diffusion_models")
    unets = [
        n
        for n in diffs
        if re.search(r"wan2\.?2[_-]?ti2v[_-]?5b", n, re.I)
        or re.search(r"wan2\.?2[_-]?ti2v", n, re.I)
    ]
    return {
        "unet": _prefer_wan(unets) or (unets[0] if unets else None),
        "clip": _umt5_clip(),
        "vae": _wan_vae(prefer22=True),
    }


def detect_wan21_t2v() -> dict[str, str | None]:
    diffs = _list_safetensors("diffusion_models")
    unets = [
        n
        for n in diffs
        if re.search(r"wan2\.?1[_-]?t2v[_-]?1\.?3b", n, re.I)
    ]
    return {
        "unet": _prefer_wan(unets),
        "clip": _umt5_clip(),
        "vae": _wan_vae(prefer22=False),
    }


def detect_wan21_i2v() -> dict[str, str | None]:
    diffs = _list_safetensors("diffusion_models")
    visions = _list_safetensors("clip_vision")
    unets = [
        n
        for n in diffs
        if re.search(r"wan2\.?1[_-]?i2v[_-]?480p", n, re.I)
    ]
    vision = next(
        (n for n in visions if re.search(r"clip[_-]?vision[_-]?h", n, re.I)),
        None,
    )
    return {
        "unet": _prefer_wan(unets),
        "clip": _umt5_clip(),
        "vae": _wan_vae(prefer22=False),
        "clip_vision": vision,
    }


def wan_status() -> dict[str, Any]:
    reachable = comfy_reachable()
    a14_t2v = detect_wan22_14b_t2v()
    a14_i2v = detect_wan22_14b_i2v()
    ti2v = detect_wan22_5b()
    w21_t2v = detect_wan21_t2v()
    w21_i2v = detect_wan21_i2v()

    t2v_14 = bool(
        a14_t2v["unet_high"] and a14_t2v["unet_low"] and a14_t2v["clip"] and a14_t2v["vae"]
    )
    i2v_14 = bool(
        a14_i2v["unet_high"]
        and a14_i2v["unet_low"]
        and a14_i2v["clip"]
        and a14_i2v["vae"]
        and a14_i2v["clip_vision"]
    )
    t2v_5 = bool(ti2v["unet"] and ti2v["clip"] and ti2v["vae"])
    i2v_5 = t2v_5  # même modèle hybride
    t2v_21 = bool(w21_t2v["unet"] and w21_t2v["clip"] and w21_t2v["vae"])
    i2v_21 = bool(
        w21_i2v["unet"] and w21_i2v["clip"] and w21_i2v["vae"] and w21_i2v["clip_vision"]
    )

    t2v_ok = reachable and (t2v_14 or t2v_5 or t2v_21)
    i2v_ok = reachable and (i2v_14 or i2v_5 or i2v_21)

    if t2v_14:
        t2v_label = a14_t2v["unet_high"]
        t2v_variant = "wan2.2-a14b"
        engine = "wan2.2-a14b"
    elif t2v_5:
        t2v_label = ti2v["unet"]
        t2v_variant = "wan2.2-ti2v-5b"
        engine = "wan2.2-ti2v-5b"
    elif t2v_21:
        t2v_label = w21_t2v["unet"]
        t2v_variant = "wan2.1"
        engine = "wan2.1"
    else:
        t2v_label = None
        t2v_variant = None
        engine = None

    if i2v_14:
        i2v_label = a14_i2v["unet_high"]
        i2v_variant = "wan2.2-a14b"
    elif i2v_5:
        i2v_label = ti2v["unet"]
        i2v_variant = "wan2.2-ti2v-5b"
    elif i2v_21:
        i2v_label = w21_i2v["unet"]
        i2v_variant = "wan2.1"
    else:
        i2v_label = None
        i2v_variant = None

    reasons: list[str] = []
    if not reachable:
        reasons.append("ComfyUI fermé (8188)")
    if not (t2v_14 or t2v_5 or t2v_21):
        reasons.append(
            "Manque Wan2.2 A14B (high+low) ou TI2V 5B — HF Comfy-Org/Wan_2.2_ComfyUI_Repackaged"
        )

    engines_avail: list[str] = []
    if t2v_14 or i2v_14:
        engines_avail.append("wan2.2-a14b")
    if t2v_5 or i2v_5:
        engines_avail.append("wan2.2-ti2v-5b")
    if t2v_21 or i2v_21:
        engines_avail.append("wan2.1")

    return {
        "comfy": reachable,
        "engine": engine if reachable and (t2v_ok or i2v_ok) else None,
        "engines": engines_avail,
        "loras": list_wan_loras() if reachable else [],
        "t2v": {
            "available": bool(t2v_ok),
            "unet": t2v_label,
            "variant": t2v_variant,
        },
        "i2v": {
            "available": bool(i2v_ok),
            "unet": i2v_label,
            "variant": i2v_variant,
        },
        "available": bool(t2v_ok or i2v_ok),
        "reason": " · ".join(reasons) if reasons and not (t2v_ok or i2v_ok) else None,
        "hint": (
            "Meilleur : Wan2.2 A14B fp8 (high+low noise). "
            "Repli : TI2V 5B. Pack HF Comfy-Org/Wan_2.2_ComfyUI_Repackaged"
        ),
    }


def _clamp_length(length: int, *, max_frames: int = 121) -> int:
    length = max(5, min(int(length), max_frames))
    rem = (length - 1) % 4
    if rem:
        length = length - rem
        if (length - 1) % 4:
            length = ((length - 1) // 4) * 4 + 1
    return max(5, min(length, max_frames))


def _fill_video_workflow(
    template: dict,
    *,
    prompt: str,
    negative: str,
    width: int,
    height: int,
    seed: int,
    length: int,
    fps: int,
    extras: dict[str, str],
    align: int = 16,
    steps: int = 20,
    cfg: float = 3.5,
) -> dict:
    width = max(256, min(width, 1280))
    height = max(256, min(height, 720))
    width -= width % align
    height -= height % align
    length = _clamp_length(length)
    fps = max(8, min(int(fps), 30))
    steps = max(4, min(int(steps), 40))
    cfg = max(1.0, min(float(cfg), 12.0))
    end_high = max(1, steps // 2)
    raw = json.dumps(template)
    raw = (
        raw.replace("{{PROMPT}}", json.dumps(prompt)[1:-1])
        .replace("{{NEGATIVE}}", json.dumps(negative or _DEFAULT_NEGATIVE)[1:-1])
        .replace('"{{WIDTH}}"', str(width))
        .replace('"{{HEIGHT}}"', str(height))
        .replace('"{{SEED}}"', str(int(seed)))
        .replace('"{{LENGTH}}"', str(length))
        .replace('"{{FPS}}"', str(fps))
        .replace('"{{STEPS}}"', str(steps))
        .replace('"{{CFG}}"', str(cfg))
        .replace('"{{END_HIGH}}"', str(end_high))
        .replace("{{WIDTH}}", str(width))
        .replace("{{HEIGHT}}", str(height))
        .replace("{{SEED}}", str(int(seed)))
        .replace("{{LENGTH}}", str(length))
        .replace("{{FPS}}", str(fps))
        .replace("{{STEPS}}", str(steps))
        .replace("{{CFG}}", str(cfg))
        .replace("{{END_HIGH}}", str(end_high))
    )
    for key, value in extras.items():
        token = "{{" + key.upper() + "}}"
        raw = raw.replace(token, json.dumps(str(value))[1:-1])
    return json.loads(raw)


def _wait_history(
    prompt_id: str,
    timeout_s: float = 1200.0,
    *,
    client_id: str | None = None,
    on_progress: Any = None,
) -> dict:
    from .comfy_progress import wait_comfy_prompt

    return wait_comfy_prompt(
        prompt_id,
        client_id or str(uuid.uuid4()),
        timeout_s=timeout_s,
        on_progress=on_progress,
    )


def list_wan_loras() -> list[str]:
    """LoRAs locaux (dossier Comfy loras/), filtrés Wan si possible."""
    names = _list_safetensors("loras")
    wanish = [
        n
        for n in names
        if re.search(r"wan|i2v|t2v|ti2v|video", n, re.I)
    ]
    return wanish or names


def _quality_params(quality: str, engine: str) -> tuple[int, float]:
    q = (quality or "balanced").strip().lower()
    if engine == "wan2.2-a14b":
        table = {
            "fast": (12, 3.0),
            "rapide": (12, 3.0),
            "balanced": (20, 3.5),
            "equilibre": (20, 3.5),
            "équilibre": (20, 3.5),
            "quality": (28, 4.0),
            "soigne": (28, 4.0),
            "soigné": (28, 4.0),
        }
    else:
        table = {
            "fast": (12, 4.0),
            "rapide": (12, 4.0),
            "balanced": (20, 5.0),
            "equilibre": (20, 5.0),
            "équilibre": (20, 5.0),
            "quality": (28, 6.0),
            "soigne": (28, 6.0),
            "soigné": (28, 6.0),
        }
    return table.get(q, table["balanced"])


def _apply_lora_to_graph(
    graph: dict,
    *,
    lora_name: str,
    strength: float,
    engine: str,
) -> dict:
    """Insère LoraLoaderModelOnly sur le(s) UNET Wan."""
    if not lora_name.strip():
        return graph
    strength = max(0.0, min(float(strength), 1.5))
    g = copy.deepcopy(graph)
    if engine == "wan2.2-a14b" and "1" in g and "2" in g and "3" in g and "4" in g:
        g["100"] = {
            "class_type": "LoraLoaderModelOnly",
            "inputs": {
                "model": ["1", 0],
                "lora_name": lora_name,
                "strength_model": strength,
            },
        }
        g["101"] = {
            "class_type": "LoraLoaderModelOnly",
            "inputs": {
                "model": ["2", 0],
                "lora_name": lora_name,
                "strength_model": strength,
            },
        }
        g["3"]["inputs"]["model"] = ["100", 0]
        g["4"]["inputs"]["model"] = ["101", 0]
        return g
    # 5B / autres : UNET 37 → ModelSampling 48
    if "37" in g and "48" in g:
        g["100"] = {
            "class_type": "LoraLoaderModelOnly",
            "inputs": {
                "model": ["37", 0],
                "lora_name": lora_name,
                "strength_model": strength,
            },
        }
        g["48"]["inputs"]["model"] = ["100", 0]
        return g
    return g


def _fetch_bytes(filename: str, subfolder: str, folder_type: str) -> bytes:
    qs = urlencode(
        {
            "filename": filename,
            "subfolder": subfolder or "",
            "type": folder_type or "output",
        }
    )
    req = Request(f"{comfy_base_url()}/view?{qs}", method="GET")
    with urlopen(req, timeout=120.0) as res:
        return res.read()


def _pick_video_output(outputs: dict) -> dict[str, str]:
    candidates: list[dict[str, str]] = []
    for node_out in outputs.values():
        for key in ("videos", "gifs", "images"):
            for item in node_out.get(key) or []:
                name = str(item.get("filename") or "")
                lower = name.lower()
                if key == "images" and not lower.endswith(
                    (".mp4", ".webm", ".mov", ".mkv", ".webp")
                ):
                    continue
                candidates.append(
                    {
                        "filename": name,
                        "subfolder": str(item.get("subfolder") or ""),
                        "type": str(item.get("type") or "output"),
                    }
                )
    if not candidates:
        raise RuntimeError("ComfyUI n’a renvoyé aucune vidéo (SaveVideo)")
    mp4 = next((c for c in candidates if c["filename"].lower().endswith(".mp4")), None)
    return mp4 or candidates[0]


def _stack_candidates(mode: WanMode) -> list[tuple[str, dict[str, str], str, int]]:
    """Liste ordonnée (meilleur → repli) des stacks installés."""
    out: list[tuple[str, dict[str, str], str, int]] = []
    if mode == "i2v":
        a14 = detect_wan22_14b_i2v()
        if a14["unet_high"] and a14["unet_low"] and a14["clip"] and a14["vae"] and a14["clip_vision"]:
            out.append(
                (
                    "wan2_2_i2v_14b.json",
                    {
                        "unet_high": str(a14["unet_high"]),
                        "unet_low": str(a14["unet_low"]),
                        "clip": str(a14["clip"]),
                        "vae": str(a14["vae"]),
                        "clip_vision": str(a14["clip_vision"]),
                    },
                    "wan2.2-a14b",
                    16,
                )
            )
        five = detect_wan22_5b()
        if five["unet"] and five["clip"] and five["vae"]:
            out.append(
                (
                    "wan2_2_ti2v_5b_i2v.json",
                    {
                        "unet": str(five["unet"]),
                        "clip": str(five["clip"]),
                        "vae": str(five["vae"]),
                    },
                    "wan2.2-ti2v-5b",
                    32,
                )
            )
        legacy = detect_wan21_i2v()
        if legacy["unet"] and legacy["clip"] and legacy["vae"] and legacy["clip_vision"]:
            out.append(
                (
                    "wan2_1_i2v_480p.json",
                    {
                        "unet": str(legacy["unet"]),
                        "clip": str(legacy["clip"]),
                        "vae": str(legacy["vae"]),
                        "clip_vision": str(legacy["clip_vision"]),
                    },
                    "wan2.1",
                    16,
                )
            )
        return out

    a14 = detect_wan22_14b_t2v()
    if a14["unet_high"] and a14["unet_low"] and a14["clip"] and a14["vae"]:
        out.append(
            (
                "wan2_2_t2v_14b.json",
                {
                    "unet_high": str(a14["unet_high"]),
                    "unet_low": str(a14["unet_low"]),
                    "clip": str(a14["clip"]),
                    "vae": str(a14["vae"]),
                },
                "wan2.2-a14b",
                16,
            )
        )
    five = detect_wan22_5b()
    if five["unet"] and five["clip"] and five["vae"]:
        out.append(
            (
                "wan2_2_ti2v_5b_t2v.json",
                {
                    "unet": str(five["unet"]),
                    "clip": str(five["clip"]),
                    "vae": str(five["vae"]),
                },
                "wan2.2-ti2v-5b",
                32,
            )
        )
    legacy = detect_wan21_t2v()
    if legacy["unet"] and legacy["clip"] and legacy["vae"]:
        out.append(
            (
                "wan2_1_t2v_1_3b.json",
                {
                    "unet": str(legacy["unet"]),
                    "clip": str(legacy["clip"]),
                    "vae": str(legacy["vae"]),
                },
                "wan2.1",
                16,
            )
        )
    return out


def _resolve_stack(
    mode: WanMode,
    prefer: str | None = None,
) -> tuple[str, dict[str, str], str, int]:
    """Retourne (workflow, extras, engine_label, align_px)."""
    cands = _stack_candidates(mode)
    if not cands:
        raise FileNotFoundError(
            f"Wan {mode.upper()} manquant — installez Wan2.2 A14B ou TI2V 5B "
            "(Comfy-Org/Wan_2.2_ComfyUI_Repackaged)"
        )
    if prefer:
        hit = next((c for c in cands if c[2] == prefer), None)
        if hit:
            return hit
    return cands[0]


def generate_wan_video(
    prompt: str,
    *,
    mode: WanMode = "t2v",
    negative_prompt: str = "",
    width: int = 832,
    height: int = 480,
    seed: int = 0,
    length: int = 49,
    fps: int = 16,
    init_image: Image.Image | None = None,
    engine_prefer: str | None = None,
    quality: str = "balanced",
    lora_name: str = "",
    lora_strength: float = 0.8,
    on_progress: Any = None,
) -> tuple[bytes, dict[str, Any]]:
    if not comfy_reachable():
        raise ConnectionError(
            "ComfyUI injoignable — ouvrez Comfy Desktop (API http://127.0.0.1:8188)"
        )
    if not (prompt or "").strip() and mode == "t2v":
        raise ValueError("Prompt requis pour Wan texte→vidéo")
    if mode == "i2v" and init_image is None:
        raise ValueError("Image source requise pour Wan image→vidéo")

    if on_progress:
        on_progress({"percent": 1, "phase": "préparation", "message": "Résolution stack Wan…"})

    wf_name, extras, engine, align = _resolve_stack(mode, prefer=engine_prefer)
    if mode == "i2v":
        extras = dict(extras)
        extras["init_image"] = upload_image_to_comfy(
            init_image.convert("RGBA"),  # type: ignore[union-attr]
            f"studio_wan_{uuid.uuid4().hex[:10]}.png",
        )

    # 5B : fps natif 24 ; 14B : 16 ok
    if engine == "wan2.2-ti2v-5b" and fps == 16:
        fps = 24
    if engine == "wan2.2-a14b" and width > 832:
        width, height = 832, 480

    steps, cfg = _quality_params(quality, engine)
    template = json.loads((_WORKFLOWS / wf_name).read_text(encoding="utf-8"))
    used_seed = seed if seed else int(uuid.uuid4().int % (2**31))
    graph = _fill_video_workflow(
        copy.deepcopy(template),
        prompt=(prompt or "subtle natural motion, gentle camera drift").strip(),
        negative=negative_prompt.strip() or _DEFAULT_NEGATIVE,
        width=width,
        height=height,
        seed=used_seed,
        length=length,
        fps=fps,
        extras=extras,
        align=align,
        steps=steps,
        cfg=cfg,
    )
    graph = _apply_lora_to_graph(
        graph,
        lora_name=lora_name or "",
        strength=lora_strength,
        engine=engine,
    )

    if on_progress:
        on_progress({"percent": 4, "phase": "envoi", "message": f"Comfy · {engine}"})

    client_id = str(uuid.uuid4())
    try:
        queued = _post_json(
            "/prompt", {"prompt": graph, "client_id": client_id}, timeout=60.0
        )
    except HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"ComfyUI a refusé le workflow Wan : {body}") from exc
    except URLError as exc:
        raise ConnectionError(f"ComfyUI injoignable : {exc}") from exc

    if queued.get("node_errors"):
        raise RuntimeError(f"Erreurs de nœuds Comfy : {queued['node_errors']}")
    prompt_id = queued.get("prompt_id")
    if not prompt_id:
        raise RuntimeError(f"Réponse Comfy invalide : {queued}")

    entry = _wait_history(
        prompt_id,
        timeout_s=1200.0,
        client_id=client_id,
        on_progress=on_progress,
    )
    status = entry.get("status") or {}
    if status.get("status_str") == "error" or status.get("completed") is False:
        messages = status.get("messages") or entry.get("messages") or status
        raise RuntimeError(f"Échec Wan ComfyUI : {messages}")

    meta_file = _pick_video_output(entry.get("outputs") or {})
    data = _fetch_bytes(
        meta_file["filename"], meta_file["subfolder"], meta_file["type"]
    )
    length_clamped = _clamp_length(length)
    unet_note = extras.get("unet_high") or extras.get("unet")
    meta = {
        "engine": f"comfyui-{engine}",
        "mode": mode,
        "prompt": prompt,
        "negative_prompt": negative_prompt or _DEFAULT_NEGATIVE,
        "seed": used_seed,
        "width": width - (width % align),
        "height": height - (height % align),
        "length": length_clamped,
        "fps": fps,
        "duration_s": round(length_clamped / max(fps, 1), 2),
        "steps": steps,
        "cfg": cfg,
        "quality": quality,
        "lora": lora_name or None,
        "lora_strength": lora_strength if lora_name else None,
        "unet": unet_note,
        "comfy_prompt_id": prompt_id,
        "filename": meta_file["filename"],
        "note": f"Wan {engine} {mode.upper()} via ComfyUI ({unet_note}).",
    }
    return data, meta
