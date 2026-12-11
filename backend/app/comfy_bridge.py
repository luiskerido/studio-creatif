"""Pont local vers l’API ComfyUI (Desktop, port 8188 par défaut)."""

from __future__ import annotations

import copy
import json
import os
import time
import uuid
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from PIL import Image

from .engine import decode_image, image_to_png_bytes

_DEFAULT_URL = "http://127.0.0.1:8188"
_WORKFLOW_PATH = Path(__file__).resolve().parents[1] / "workflows" / "flux3_klein_txt2img.json"


def comfy_base_url() -> str:
    return (os.environ.get("STUDIO_COMFY_URL") or _DEFAULT_URL).rstrip("/")


def comfy_enabled() -> bool:
    """True si l’utilisateur a choisi Comfy (auto|comfy) et qu’on peut l’utiliser."""
    mode = (os.environ.get("STUDIO_ENGINE") or "auto").strip().lower()
    return mode in ("auto", "comfy", "comfyui")


def _get_json(path: str, timeout: float = 3.0) -> Any:
    req = Request(f"{comfy_base_url()}{path}", method="GET")
    with urlopen(req, timeout=timeout) as res:
        return json.loads(res.read().decode("utf-8"))


def _post_json(path: str, payload: dict, timeout: float = 30.0) -> Any:
    data = json.dumps(payload).encode("utf-8")
    req = Request(
        f"{comfy_base_url()}{path}",
        data=data,
        method="POST",
        headers={"Content-Type": "application/json"},
    )
    with urlopen(req, timeout=timeout) as res:
        return json.loads(res.read().decode("utf-8"))


def comfy_reachable() -> bool:
    try:
        _get_json("/system_stats", timeout=2.0)
        return True
    except Exception:
        return False


def comfy_status() -> dict[str, Any]:
    url = comfy_base_url()
    try:
        stats = _get_json("/system_stats", timeout=2.0)
        devices = stats.get("devices") or []
        gpu = None
        if devices:
            gpu = devices[0].get("name") or devices[0].get("type")
        return {
            "ok": True,
            "url": url,
            "reachable": True,
            "gpu": gpu,
            "workflow": str(workflow_path()),
        }
    except Exception as exc:
        return {
            "ok": False,
            "url": url,
            "reachable": False,
            "error": str(exc),
            "workflow": str(workflow_path()),
        }


def workflow_path() -> Path:
    custom = (os.environ.get("STUDIO_COMFY_WORKFLOW") or "").strip()
    if custom:
        return Path(custom)
    return _WORKFLOW_PATH


def _load_workflow_template() -> dict:
    path = workflow_path()
    if not path.is_file():
        raise FileNotFoundError(f"Workflow Comfy introuvable : {path}")
    return json.loads(path.read_text(encoding="utf-8"))


def _fill_workflow(
    template: dict,
    *,
    prompt: str,
    negative: str,
    width: int,
    height: int,
    seed: int,
    denoise: float | None = None,
    extras: dict[str, str] | None = None,
) -> dict:
    """Remplace les placeholders {{PROMPT}} etc. (string ou nombre)."""
    width = max(256, min(width, 1536))
    height = max(256, min(height, 1536))
    width -= width % 16
    height -= height % 16
    if denoise is not None:
        denoise = max(0.05, min(float(denoise), 1.0))

    raw = json.dumps(template)
    raw = (
        raw.replace("{{PROMPT}}", json.dumps(prompt)[1:-1])
        .replace("{{NEGATIVE}}", json.dumps(negative or "")[1:-1])
        .replace('"{{WIDTH}}"', str(width))
        .replace('"{{HEIGHT}}"', str(height))
        .replace('"{{SEED}}"', str(int(seed)))
        .replace("{{WIDTH}}", str(width))
        .replace("{{HEIGHT}}", str(height))
        .replace("{{SEED}}", str(int(seed)))
    )
    if denoise is not None:
        raw = raw.replace('"{{DENOISE}}"', str(denoise)).replace("{{DENOISE}}", str(denoise))
    for key, value in (extras or {}).items():
        if value is None:
            continue
        token = "{{" + key.upper() + "}}"
        raw = raw.replace(token, json.dumps(str(value))[1:-1])
    return json.loads(raw)


def upload_image_to_comfy(image: Image.Image, filename: str | None = None) -> str:
    """Upload PNG vers Comfy /input et renvoie le nom de fichier à utiliser dans LoadImage."""
    name = filename or f"studio_{uuid.uuid4().hex[:12]}.png"
    if not name.lower().endswith(".png"):
        name = f"{name}.png"
    png = image_to_png_bytes(image.convert("RGBA"))
    boundary = f"----StudioUpload{uuid.uuid4().hex}"
    body = (
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="image"; filename="{name}"\r\n'
        f"Content-Type: image/png\r\n\r\n"
    ).encode("utf-8") + png + (
        f"\r\n--{boundary}\r\n"
        f'Content-Disposition: form-data; name="overwrite"\r\n\r\n'
        f"true\r\n"
        f"--{boundary}--\r\n"
    ).encode("utf-8")
    req = Request(
        f"{comfy_base_url()}/upload/image",
        data=body,
        method="POST",
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
    )
    try:
        with urlopen(req, timeout=60.0) as res:
            info = json.loads(res.read().decode("utf-8"))
    except HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"Upload Comfy échoué : {detail}") from exc
    except URLError as exc:
        raise ConnectionError(f"ComfyUI injoignable : {exc}") from exc
    uploaded = info.get("name") or name
    sub = info.get("subfolder") or ""
    return f"{sub}/{uploaded}" if sub else str(uploaded)


def _wait_history(
    prompt_id: str,
    timeout_s: float = 300.0,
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


def _fetch_image(filename: str, subfolder: str, folder_type: str) -> Image.Image:
    qs = urlencode(
        {"filename": filename, "subfolder": subfolder or "", "type": folder_type or "output"}
    )
    req = Request(f"{comfy_base_url()}/view?{qs}", method="GET")
    with urlopen(req, timeout=60.0) as res:
        return decode_image(res.read())


def generate_via_comfy(
    prompt: str,
    *,
    width: int = 1024,
    height: int = 1024,
    seed: int = 0,
    negative_prompt: str = "",
    workflow_file: str | None = None,
    workflow_vars: dict[str, str] | None = None,
    mode: str = "txt2img",
    init_image: Image.Image | None = None,
    mask_image: Image.Image | None = None,
    strength: float = 0.65,
    on_progress: Any = None,
) -> tuple[Image.Image, dict]:
    """Envoie un workflow Comfy (txt2img / img2img / inpaint) et renvoie l’image + meta."""
    if not comfy_reachable():
        raise ConnectionError(
            "ComfyUI injoignable — ouvrez Comfy Desktop (API http://127.0.0.1:8188)"
        )

    if workflow_file:
        custom = Path(__file__).resolve().parents[1] / "workflows" / workflow_file
        if not custom.is_file():
            raise FileNotFoundError(f"Workflow introuvable : {custom}")
        template = json.loads(custom.read_text(encoding="utf-8"))
    else:
        template = _load_workflow_template()

    extras = dict(workflow_vars or {})
    denoise = None
    if mode in ("img2img", "inpaint"):
        if init_image is None:
            raise ValueError("Image source requise pour img2img / inpaint Comfy")
        extras["init_image"] = upload_image_to_comfy(
            init_image, f"studio_init_{uuid.uuid4().hex[:10]}.png"
        )
        denoise = float(strength) if mode == "img2img" else 1.0
    if mode == "inpaint":
        if mask_image is None:
            raise ValueError("Masque requis pour inpaint Comfy")
        # Blanc = zone à régénérer (canal rouge)
        mask_rgb = mask_image.convert("L").convert("RGB")
        extras["mask_image"] = upload_image_to_comfy(
            mask_rgb, f"studio_mask_{uuid.uuid4().hex[:10]}.png"
        )

    graph = _fill_workflow(
        copy.deepcopy(template),
        prompt=prompt,
        negative=negative_prompt,
        width=width,
        height=height,
        seed=seed,
        denoise=denoise,
        extras=extras,
    )

    client_id = str(uuid.uuid4())
    try:
        queued = _post_json("/prompt", {"prompt": graph, "client_id": client_id}, timeout=60.0)
    except HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"ComfyUI a refusé le workflow : {body}") from exc
    except URLError as exc:
        raise ConnectionError(f"ComfyUI injoignable : {exc}") from exc

    prompt_id = queued.get("prompt_id")
    if not prompt_id:
        raise RuntimeError(f"Réponse Comfy invalide : {queued}")

    # Erreurs immédiates de file
    if queued.get("node_errors"):
        raise RuntimeError(f"Erreurs de nœuds Comfy : {queued['node_errors']}")

    entry = _wait_history(
        prompt_id, client_id=client_id, on_progress=on_progress
    )
    status = entry.get("status") or {}
    if status.get("status_str") == "error" or status.get("completed") is False:
        messages = status.get("messages") or entry.get("messages") or status
        raise RuntimeError(f"Échec ComfyUI : {messages}")

    outputs = entry.get("outputs") or {}
    images_meta: list[dict] = []
    for node_out in outputs.values():
        for img in node_out.get("images") or []:
            images_meta.append(img)

    if not images_meta:
        raise RuntimeError("ComfyUI n’a renvoyé aucune image")

    first = images_meta[0]
    image = _fetch_image(
        first["filename"],
        first.get("subfolder") or "",
        first.get("type") or "output",
    )

    meta = {
        "prompt": prompt,
        "negative_prompt": negative_prompt,
        "seed": seed,
        "width": image.size[0],
        "height": image.size[1],
        "mode": mode,
        "strength": strength,
        "engine": "comfyui",
        "comfy_prompt_id": prompt_id,
        "comfy_url": comfy_base_url(),
        "note": f"Généré via ComfyUI ({workflow_file or 'workflow par défaut'} · {mode}).",
    }
    return image.convert("RGBA"), meta


def detect_upscale_model() -> str | None:
    """Premier modèle RealESRGAN / ESRGAN dans upscale_models."""
    from .model_catalog import comfy_models_root

    root = comfy_models_root() / "upscale_models"
    if not root.is_dir():
        return None
    names = sorted(p.name for p in root.iterdir() if p.suffix.lower() in (".pth", ".safetensors"))
    for prefer in ("RealESRGAN_x2plus", "RealESRGAN_x4plus", "4x-UltraSharp", "ESRGAN"):
        hit = next((n for n in names if prefer.lower() in n.lower()), None)
        if hit:
            return hit
    return names[0] if names else None


def upscale_via_comfy(
    image: Image.Image,
    *,
    model_name: str | None = None,
    on_progress: Any = None,
) -> tuple[Image.Image, dict]:
    """Upscale IA local via Comfy (RealESRGAN…)."""
    if not comfy_reachable():
        raise ConnectionError("ComfyUI injoignable — ouvrez Comfy Desktop (port 8188)")
    model = model_name or detect_upscale_model()
    if not model:
        raise FileNotFoundError(
            "Aucun modèle dans upscale_models (ex. RealESRGAN_x2plus.pth)"
        )
    wf = Path(__file__).resolve().parents[1] / "workflows" / "upscale_realesrgan_x2.json"
    template = json.loads(wf.read_text(encoding="utf-8"))
    init_name = upload_image_to_comfy(image, f"studio_up_{uuid.uuid4().hex[:10]}.png")
    graph = _fill_workflow(
        copy.deepcopy(template),
        prompt="",
        negative="",
        width=max(image.size[0], 256),
        height=max(image.size[1], 256),
        seed=0,
        extras={"init_image": init_name, "upscale_model": model},
    )
    client_id = str(uuid.uuid4())
    queued = _post_json("/prompt", {"prompt": graph, "client_id": client_id}, timeout=60.0)
    if queued.get("node_errors"):
        raise RuntimeError(f"Erreurs de nœuds Comfy : {queued['node_errors']}")
    prompt_id = queued.get("prompt_id")
    if not prompt_id:
        raise RuntimeError(f"Réponse Comfy invalide : {queued}")
    entry = _wait_history(
        prompt_id,
        timeout_s=180.0,
        client_id=client_id,
        on_progress=on_progress,
    )
    status = entry.get("status") or {}
    if status.get("status_str") == "error" or status.get("completed") is False:
        raise RuntimeError(f"Échec upscale Comfy : {status}")
    images_meta: list[dict] = []
    for node_out in (entry.get("outputs") or {}).values():
        for img in node_out.get("images") or []:
            images_meta.append(img)
    if not images_meta:
        raise RuntimeError("ComfyUI n’a renvoyé aucune image (upscale)")
    first = images_meta[0]
    out = _fetch_image(
        first["filename"],
        first.get("subfolder") or "",
        first.get("type") or "output",
    )
    meta = {
        "engine": "comfyui-upscale",
        "model": model,
        "width": out.size[0],
        "height": out.size[1],
        "note": f"Upscale IA Comfy ({model}).",
    }
    return out.convert("RGBA"), meta
