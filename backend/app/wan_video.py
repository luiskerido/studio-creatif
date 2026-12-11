"""Génération vidéo locale Wan2.1 via ComfyUI (T2V 1.3B / I2V 480p)."""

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
    """Sur 16 Go : fp8 d’abord, puis fp16, puis bf16."""
    if not names:
        return None
    for pat in (r"fp8", r"int8", r"fp16", r"bf16"):
        hit = next((n for n in names if re.search(pat, n, re.I)), None)
        if hit:
            return hit
    return names[0]


def detect_wan_t2v_files() -> dict[str, str | None]:
    diffs = _list_safetensors("diffusion_models")
    clips = _list_safetensors("text_encoders") + _list_safetensors("clip")
    vaes = _list_safetensors("vae")
    unets = [
        n
        for n in diffs
        if re.search(r"wan2\.?1[_-]?t2v[_-]?1\.?3b", n, re.I)
        or re.search(r"wan[_-]?2\.?1[_-]?t2v[_-]?1\.?3", n, re.I)
    ]
    clip = next(
        (n for n in clips if re.search(r"umt5[_-]?xxl", n, re.I)),
        None,
    )
    if clip:
        # Préférer fp8 scaled pour VRAM
        scaled = [n for n in clips if re.search(r"umt5[_-]?xxl.*fp8", n, re.I)]
        clip = _prefer_wan(scaled) or clip
    vae = next((n for n in vaes if re.search(r"wan[_-]?2\.?1[_-]?vae", n, re.I)), None)
    return {"unet": _prefer_wan(unets), "clip": clip, "vae": vae}


def detect_wan_i2v_files() -> dict[str, str | None]:
    diffs = _list_safetensors("diffusion_models")
    clips = _list_safetensors("text_encoders") + _list_safetensors("clip")
    vaes = _list_safetensors("vae")
    visions = _list_safetensors("clip_vision")
    unets = [
        n
        for n in diffs
        if re.search(r"wan2\.?1[_-]?i2v[_-]?480p", n, re.I)
        or re.search(r"wan[_-]?2\.?1[_-]?i2v[_-]?480", n, re.I)
    ]
    clip = next(
        (n for n in clips if re.search(r"umt5[_-]?xxl", n, re.I)),
        None,
    )
    if clip:
        scaled = [n for n in clips if re.search(r"umt5[_-]?xxl.*fp8", n, re.I)]
        clip = _prefer_wan(scaled) or clip
    vae = next((n for n in vaes if re.search(r"wan[_-]?2\.?1[_-]?vae", n, re.I)), None)
    vision = next(
        (n for n in visions if re.search(r"clip[_-]?vision[_-]?h", n, re.I)),
        None,
    )
    return {
        "unet": _prefer_wan(unets),
        "clip": clip,
        "vae": vae,
        "clip_vision": vision,
    }


def wan_status() -> dict[str, Any]:
    """Disponibilité Comfy + fichiers Wan pour l’UI."""
    t2v = detect_wan_t2v_files()
    i2v = detect_wan_i2v_files()
    reachable = comfy_reachable()
    t2v_ok = bool(reachable and t2v["unet"] and t2v["clip"] and t2v["vae"])
    i2v_ok = bool(
        reachable
        and i2v["unet"]
        and i2v["clip"]
        and i2v["vae"]
        and i2v["clip_vision"]
    )
    reasons: list[str] = []
    if not reachable:
        reasons.append("ComfyUI fermé (8188)")
    if not t2v["unet"]:
        reasons.append("Manque wan2.1_t2v_1.3B (diffusion_models)")
    if not i2v["unet"]:
        reasons.append("Manque wan2.1_i2v_480p (diffusion_models)")
    if not (t2v["clip"] or i2v["clip"]):
        reasons.append("Manque umt5_xxl (text_encoders)")
    if not (t2v["vae"] or i2v["vae"]):
        reasons.append("Manque wan_2.1_vae")
    if not i2v["clip_vision"]:
        reasons.append("Manque clip_vision_h (clip_vision)")
    return {
        "comfy": reachable,
        "t2v": {**t2v, "available": t2v_ok},
        "i2v": {**i2v, "available": i2v_ok},
        "available": t2v_ok or i2v_ok,
        "reason": " · ".join(reasons) if reasons and not (t2v_ok or i2v_ok) else None,
        "hint": (
            "HF Comfy-Org/Wan_2.1_ComfyUI_repackaged — T2V 1.3B ~8 Go VRAM ; "
            "I2V 14B préfère fp8 sur 16 Go"
        ),
    }


def _clamp_length(length: int) -> int:
    """Wan attend 4n+1 frames."""
    length = max(5, min(int(length), 81))
    rem = (length - 1) % 4
    if rem:
        length = length - rem + (4 if rem >= 2 else 0)
        if (length - 1) % 4:
            length = ((length - 1) // 4) * 4 + 1
    return max(5, min(length, 81))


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
) -> dict:
    width = max(256, min(width, 1280))
    height = max(256, min(height, 720))
    width -= width % 16
    height -= height % 16
    length = _clamp_length(length)
    fps = max(8, min(int(fps), 30))
    raw = json.dumps(template)
    raw = (
        raw.replace("{{PROMPT}}", json.dumps(prompt)[1:-1])
        .replace("{{NEGATIVE}}", json.dumps(negative or _DEFAULT_NEGATIVE)[1:-1])
        .replace('"{{WIDTH}}"', str(width))
        .replace('"{{HEIGHT}}"', str(height))
        .replace('"{{SEED}}"', str(int(seed)))
        .replace('"{{LENGTH}}"', str(length))
        .replace('"{{FPS}}"', str(fps))
        .replace("{{WIDTH}}", str(width))
        .replace("{{HEIGHT}}", str(height))
        .replace("{{SEED}}", str(int(seed)))
        .replace("{{LENGTH}}", str(length))
        .replace("{{FPS}}", str(fps))
    )
    for key, value in extras.items():
        token = "{{" + key.upper() + "}}"
        raw = raw.replace(token, json.dumps(str(value))[1:-1])
    return json.loads(raw)


def _wait_history(prompt_id: str, timeout_s: float = 900.0) -> dict:
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        hist = _get_json(f"/history/{prompt_id}", timeout=15.0)
        if prompt_id in hist:
            return hist[prompt_id]
        time.sleep(1.0)
    raise TimeoutError("ComfyUI : délai dépassé (Wan vidéo)")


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
    """Cherche SaveVideo / gifs / images mp4 dans l’historique Comfy."""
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
    # Préférer mp4
    mp4 = next((c for c in candidates if c["filename"].lower().endswith(".mp4")), None)
    return mp4 or candidates[0]


def generate_wan_video(
    prompt: str,
    *,
    mode: WanMode = "t2v",
    negative_prompt: str = "",
    width: int = 832,
    height: int = 480,
    seed: int = 0,
    length: int = 33,
    fps: int = 16,
    init_image: Image.Image | None = None,
) -> tuple[bytes, dict[str, Any]]:
    """Lance Wan via Comfy et renvoie (octets vidéo, meta)."""
    if not comfy_reachable():
        raise ConnectionError(
            "ComfyUI injoignable — ouvrez Comfy Desktop (API http://127.0.0.1:8188)"
        )
    if not (prompt or "").strip() and mode == "t2v":
        raise ValueError("Prompt requis pour Wan texte→vidéo")

    if mode == "i2v":
        files = detect_wan_i2v_files()
        if not files["unet"]:
            raise FileNotFoundError(
                "Modèle Wan I2V manquant — placez wan2.1_i2v_480p_*.safetensors "
                "dans diffusion_models (fp8 recommandé sur 16 Go)"
            )
        if not files["clip"] or not files["vae"] or not files["clip_vision"]:
            raise FileNotFoundError(
                "Fichiers Wan I2V incomplets (umt5_xxl + wan_2.1_vae + clip_vision_h)"
            )
        if init_image is None:
            raise ValueError("Image source requise pour Wan image→vidéo")
        wf_name = "wan2_1_i2v_480p.json"
        extras = {
            "unet": str(files["unet"]),
            "clip": str(files["clip"]),
            "vae": str(files["vae"]),
            "clip_vision": str(files["clip_vision"]),
            "init_image": upload_image_to_comfy(
                init_image.convert("RGBA"),
                f"studio_wan_{uuid.uuid4().hex[:10]}.png",
            ),
        }
    else:
        files = detect_wan_t2v_files()
        if not files["unet"]:
            raise FileNotFoundError(
                "Modèle Wan T2V manquant — placez wan2.1_t2v_1.3B_*.safetensors "
                "dans diffusion_models"
            )
        if not files["clip"] or not files["vae"]:
            raise FileNotFoundError(
                "Fichiers Wan T2V incomplets (umt5_xxl + wan_2.1_vae)"
            )
        wf_name = "wan2_1_t2v_1_3b.json"
        extras = {
            "unet": str(files["unet"]),
            "clip": str(files["clip"]),
            "vae": str(files["vae"]),
        }

    template = json.loads((_WORKFLOWS / wf_name).read_text(encoding="utf-8"))
    graph = _fill_video_workflow(
        copy.deepcopy(template),
        prompt=(prompt or "subtle natural motion, gentle camera drift").strip(),
        negative=negative_prompt.strip() or _DEFAULT_NEGATIVE,
        width=width,
        height=height,
        seed=seed if seed else int(uuid.uuid4().int % (2**31)),
        length=length,
        fps=fps,
        extras=extras,
    )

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

    entry = _wait_history(prompt_id, timeout_s=900.0)
    status = entry.get("status") or {}
    if status.get("status_str") == "error" or status.get("completed") is False:
        messages = status.get("messages") or entry.get("messages") or status
        raise RuntimeError(f"Échec Wan ComfyUI : {messages}")

    meta_file = _pick_video_output(entry.get("outputs") or {})
    data = _fetch_bytes(
        meta_file["filename"], meta_file["subfolder"], meta_file["type"]
    )
    length_clamped = _clamp_length(length)
    meta = {
        "engine": "comfyui-wan2.1",
        "mode": mode,
        "prompt": prompt,
        "negative_prompt": negative_prompt or _DEFAULT_NEGATIVE,
        "seed": graph["3"]["inputs"]["seed"],
        "width": width - (width % 16),
        "height": height - (height % 16),
        "length": length_clamped,
        "fps": fps,
        "duration_s": round(length_clamped / max(fps, 1), 2),
        "unet": extras.get("unet"),
        "comfy_prompt_id": prompt_id,
        "filename": meta_file["filename"],
        "note": f"Wan2.1 {mode.upper()} via ComfyUI ({extras.get('unet')}).",
    }
    return data, meta
