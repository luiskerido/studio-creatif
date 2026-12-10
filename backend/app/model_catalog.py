"""Catalogue des moteurs / modèles sélectionnables dans Studio."""

from __future__ import annotations

import os
import re
from pathlib import Path
from typing import Any, Literal

EngineKind = Literal["auto", "comfy", "diffusers", "procedural"]

# id → meta catalogue (workflows Comfy sous backend/workflows/)
MODEL_DEFS: list[dict[str, Any]] = [
    {
        "id": "auto",
        "label": "Auto (recommandé)",
        "engine": "auto",
        "hint": "Comfy si ouvert, sinon Diffusers, sinon procédural",
        "txt2img": True,
        "img2img": True,
    },
    {
        "id": "comfy-flux3-klein",
        "label": "Comfy · Flux3 Klein",
        "engine": "comfy",
        "workflow": "flux3_klein_txt2img.json",
        "workflow_img2img": "flux3_klein_img2img.json",
        "workflow_inpaint": "flux3_klein_inpaint.json",
        "hint": "Nécessite Comfy Desktop (port 8188)",
        "txt2img": True,
        "img2img": True,
        "inpaint": True,
        "require_files": {
            "diffusion_models": ["flux3-image-klein-int8-convrot.safetensors"],
            "text_encoders": ["qwen3vl_4b_int8_convrot.safetensors"],
            "vae": ["flux2-vae.safetensors"],
        },
    },
    {
        "id": "comfy-qwen-image",
        "label": "Comfy · Qwen Image",
        "engine": "comfy",
        "workflow": "qwen_image_txt2img.json",
        "workflow_img2img": "qwen_image_img2img.json",
        "workflow_inpaint": "qwen_image_inpaint.json",
        "hint": "Qwen-Image 2.1 int8 (UNET + qwen3vl_8b + VAE)",
        "txt2img": True,
        "img2img": True,
        "inpaint": True,
        "detect": "qwen_image",
    },
    {
        "id": "comfy-ideogram-4.6",
        "label": "Comfy · Ideogram 4.6",
        "engine": "comfy",
        "workflow": "ideogram_4_6_txt2img.json",
        "workflow_img2img": "ideogram_4_6_img2img.json",
        "workflow_inpaint": "ideogram_4_6_inpaint.json",
        "hint": "Ideogram 4.6 · txt2img / img2img / inpaint",
        "txt2img": True,
        "img2img": True,
        "inpaint": True,
        "detect": "ideogram_4_6",
    },
    {
        "id": "diffusers-sd-turbo",
        "label": "Diffusers · SD-Turbo",
        "engine": "diffusers",
        "diffusers_model": "stabilityai/sd-turbo",
        "hint": "Local CUDA via PyTorch (rapide)",
        "txt2img": True,
        "img2img": True,
    },
    {
        "id": "procedural",
        "label": "Procédural (aperçu)",
        "engine": "procedural",
        "hint": "Toujours dispo — pas de vrai modèle IA",
        "txt2img": True,
        "img2img": True,
    },
]


def _workflows_dir() -> Path:
    return Path(__file__).resolve().parents[1] / "workflows"


def comfy_models_root() -> Path:
    custom = (os.environ.get("STUDIO_COMFY_MODELS") or "").strip()
    if custom:
        return Path(custom)
    return (
        Path.home()
        / "AppData"
        / "Local"
        / "Comfy-Desktop"
        / "ComfyUI-Shared"
        / "models"
    )


def _subdir_root(subdir: str) -> Path | None:
    root = comfy_models_root() / subdir
    if root.is_dir():
        return root
    # alias clip ↔ text_encoders
    alt = "text_encoders" if subdir == "clip" else "clip" if subdir == "text_encoders" else None
    if alt:
        root = comfy_models_root() / alt
        if root.is_dir():
            return root
    return None


def _list_safetensors(subdir: str) -> list[str]:
    root = _subdir_root(subdir)
    if root is None:
        return []
    return sorted(p.name for p in root.glob("*.safetensors"))


def _has_partial_download(subdir: str, pattern: str) -> bool:
    """True si un .safetensors.part correspondant est en cours."""
    root = _subdir_root(subdir)
    if root is None:
        return False
    return any(
        re.search(pattern, p.name, re.I)
        for p in root.glob("*.safetensors.part")
    )


def _prefer_quantized(names: list[str]) -> str | None:
    """Préfère int8_convrot / int8, sinon premier match."""
    if not names:
        return None
    for pat in (r"int8[_-]?convrot", r"int8", r"fp8", r"bf16"):
        hit = next((n for n in names if re.search(pat, n, re.I)), None)
        if hit:
            return hit
    return names[0]


def detect_qwen_image_files() -> dict[str, str | None]:
    """Trouve UNET / CLIP / VAE Qwen Image (1.x ou 2.1) dans le dossier Comfy."""
    diffs = _list_safetensors("diffusion_models")
    clips = _list_safetensors("text_encoders") + _list_safetensors("clip")
    vaes = _list_safetensors("vae")

    unet_candidates = [
        n
        for n in diffs
        if re.search(r"qwen[_-]?image", n, re.I)
        and "vae" not in n.lower()
        and "control" not in n.lower()
        and "layered" not in n.lower()
        and "lora" not in n.lower()
    ]
    unet = _prefer_quantized(unet_candidates)
    is_21 = bool(unet and re.search(r"2[._-]?1", unet, re.I))

    if is_21:
        clip = _prefer_quantized(
            [n for n in clips if re.search(r"qwen3vl[_-]?8b", n, re.I)]
        )
        vae_21 = [n for n in vaes if re.search(r"qwen[_-]?image[_-]?2[._-]?1[_-]?vae", n, re.I)]
        vae = _prefer_quantized(vae_21) if vae_21 else None
        if not vae:
            # VAE 1.x parfois OK en attendant 2.1
            vae = next(
                (n for n in vaes if re.search(r"qwen[_-]?image[_-]?vae", n, re.I)),
                None,
            )
    else:
        clip = next(
            (
                n
                for n in clips
                if re.search(
                    r"qwen[_-]?2\.?5[_-]?vl|qwen[_-]?vl[_-]?7b|qwen_2\.5_vl", n, re.I
                )
            ),
            None,
        )
        vae = next(
            (n for n in vaes if re.search(r"qwen[_-]?image[_-]?vae", n, re.I)),
            None,
        )

    return {"unet": unet, "clip": clip, "vae": vae}


def detect_ideogram_4_6_files() -> dict[str, str | None]:
    """UNET Ideogram 4.6 + CLIP qwen3vl_8b (type ideogram4) + flux2-vae."""
    diffs = _list_safetensors("diffusion_models")
    clips = _list_safetensors("text_encoders") + _list_safetensors("clip")
    vaes = _list_safetensors("vae")

    unets = [
        n
        for n in diffs
        if re.search(r"ideogram[_-]?4[._-]?6", n, re.I)
        and "vae" not in n.lower()
        and "lora" not in n.lower()
    ]
    clips_8b = [
        n
        for n in clips
        if re.search(r"qwen3vl[_-]?8b", n, re.I)
    ]
    vae = next((n for n in vaes if re.search(r"flux2[_-]?vae", n, re.I)), None)
    if not vae:
        vae = next((n for n in vaes if "flux2" in n.lower()), None)

    return {
        "unet": _prefer_quantized(unets),
        "clip": _prefer_quantized(clips_8b),
        "vae": vae,
    }


def _files_ok(require: dict[str, list[str]]) -> tuple[bool, str | None]:
    missing: list[str] = []
    for sub, names in require.items():
        have = set(_list_safetensors(sub))
        if sub == "text_encoders":
            have |= set(_list_safetensors("clip"))
        for name in names:
            if name not in have:
                missing.append(f"{sub}/{name}")
    if missing:
        return False, "Manque : " + ", ".join(missing[:3])
    return True, None


def list_models() -> list[dict[str, Any]]:
    """Liste les options + disponibilité runtime."""
    from .comfy_bridge import comfy_reachable
    from .engine import configured_model_id

    cuda = False
    try:
        import torch

        cuda = bool(torch.cuda.is_available())
    except Exception:
        pass

    comfy_ok = comfy_reachable()
    diff_model = configured_model_id()
    qwen = detect_qwen_image_files()
    ideo = detect_ideogram_4_6_files()
    out: list[dict[str, Any]] = []

    for m in MODEL_DEFS:
        item = dict(m)
        eng = m["engine"]
        available = True
        reason = None
        if eng == "comfy":
            available = comfy_ok
            wf = m.get("workflow")
            if wf and not (_workflows_dir() / wf).is_file():
                available = False
                reason = "workflow manquant"
            elif not comfy_ok:
                reason = "ComfyUI fermé (8188)"
            elif m.get("detect") == "qwen_image":
                if not qwen["unet"]:
                    available = False
                    if _has_partial_download("diffusion_models", r"qwen[_-]?image"):
                        reason = "UNET Qwen Image en cours de téléchargement"
                    else:
                        reason = (
                            "UNET Qwen Image manquant — HF Comfy-Org/Qwen-Image-2.1 "
                            "(qwen_image_2.1_int8_convrot)"
                        )
                elif not qwen["clip"]:
                    available = False
                    reason = "CLIP Qwen manquant (qwen3vl_8b pour 2.1, ou qwen_2.5_vl)"
                elif not qwen["vae"]:
                    available = False
                    reason = "VAE qwen_image(_2.1)_vae manquant"
                else:
                    item["unet"] = qwen["unet"]
                    item["clip"] = qwen["clip"]
                    item["vae"] = qwen["vae"]
                    item["hint"] = f"{qwen['unet']} · prêt"
            elif m.get("detect") == "ideogram_4_6":
                if not ideo["unet"]:
                    available = False
                    if _has_partial_download("diffusion_models", r"ideogram[_-]?4[._-]?6"):
                        reason = "UNET ideogram_4.6 en cours de téléchargement"
                    else:
                        reason = (
                            "UNET ideogram_4.6 manquant — pack HF "
                            "ideogram-ai/Ideogram-4.6-dev-Comfy"
                        )
                elif not ideo["clip"]:
                    available = False
                    if _has_partial_download("text_encoders", r"qwen3vl[_-]?8b") or _has_partial_download(
                        "clip", r"qwen3vl[_-]?8b"
                    ):
                        reason = "CLIP qwen3vl_8b en cours de téléchargement"
                    else:
                        reason = "CLIP qwen3vl_8b manquant (text_encoders)"
                elif not ideo["vae"]:
                    available = False
                    reason = "VAE flux2-vae manquant"
                else:
                    item["unet"] = ideo["unet"]
                    item["clip"] = ideo["clip"]
                    item["vae"] = ideo["vae"]
                    item["hint"] = f"{ideo['unet']} · prêt"
            elif m.get("require_files"):
                ok, why = _files_ok(m["require_files"])
                if not ok:
                    available = False
                    reason = why
        elif eng == "diffusers":
            available = bool(cuda and (m.get("diffusers_model") or diff_model))
            if not cuda:
                reason = "CUDA indisponible"
            elif not (m.get("diffusers_model") or diff_model):
                reason = "STUDIO_DIFFUSERS_MODEL non défini"
        elif eng == "auto":
            available = True
            reason = None
        item["available"] = available
        item["reason"] = reason
        out.append(item)
    return out


def resolve_model(model_id: str | None) -> dict[str, Any]:
    """Retourne la définition catalogue enrichie (fichiers détectés)."""
    mid = (model_id or os.environ.get("STUDIO_MODEL") or "auto").strip()
    base = dict(MODEL_DEFS[0])
    for m in MODEL_DEFS:
        if m["id"] == mid:
            base = dict(m)
            break
    if base.get("detect") == "qwen_image":
        qwen = detect_qwen_image_files()
        base["unet"] = qwen["unet"]
        base["clip"] = qwen["clip"]
        base["vae"] = qwen["vae"]
    elif base.get("detect") == "ideogram_4_6":
        ideo = detect_ideogram_4_6_files()
        base["unet"] = ideo["unet"]
        base["clip"] = ideo["clip"]
        base["vae"] = ideo["vae"]
    return base
