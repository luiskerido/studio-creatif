"""Studio Créatif — local FastAPI engine."""

from __future__ import annotations

import base64
import json
import os
import threading
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator, Literal

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel, Field
from starlette.middleware.base import BaseHTTPMiddleware

# Charge .env à la racine du projet (STUDIO_DIFFUSERS_MODEL, etc.)
_ROOT = Path(__file__).resolve().parents[2]
load_dotenv(_ROOT / ".env")
load_dotenv(_ROOT / "backend" / ".env")

from .comfy_bridge import comfy_status
from .comfy_profile import profile_status as comfy_profile_status
from .engine import (
    apply_color,
    apply_curves,
    apply_effects,
    apply_levels,
    configured_model_id,
    decode_image,
    diffusion_status,
    generate_studio_image,
    image_to_png_bytes,
    transform_image,
    upscale_studio_image,
    restore_studio_image,
)
from .model_catalog import list_models
from .vectorize import vectorize_image
from .video_render import ffmpeg_available, list_video_handoffs, render_slideshow
from .wan_video import generate_wan_video, wan_status
from .mesh_gen import (
    generate_mesh,
    list_3d_handoffs,
    mesh_status,
    obj_to_preview_json,
)

# Docs OpenAPI désactivées par défaut (activer avec STUDIO_DOCS=1)
_DOCS = (os.environ.get("STUDIO_DOCS") or "").strip() == "1"

app = FastAPI(
    title="Studio Créatif Engine",
    version="0.1.0",
    docs_url="/docs" if _DOCS else None,
    redoc_url="/redoc" if _DOCS else None,
    openapi_url="/openapi.json" if _DOCS else None,
)

_DEFAULT_CORS = [
    "http://127.0.0.1:1420",
    "http://localhost:1420",
    "tauri://localhost",
    "https://tauri.localhost",
    "http://tauri.localhost",
]
_extra_cors = [
    o.strip()
    for o in (os.environ.get("STUDIO_CORS_ORIGINS") or "").split(",")
    if o.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_DEFAULT_CORS + _extra_cors,
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)

# Limite corps HTTP (100 Mo) — jobs vidéo/mesh locaux
_MAX_BODY = int(os.environ.get("STUDIO_MAX_BODY_BYTES") or (100 * 1024 * 1024))
_MAX_UPLOAD = int(os.environ.get("STUDIO_MAX_UPLOAD_BYTES") or (40 * 1024 * 1024))
_MAX_B64 = int(os.environ.get("STUDIO_MAX_B64_BYTES") or (80 * 1024 * 1024))


class _BodyLimitMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        cl = request.headers.get("content-length")
        if cl is not None:
            try:
                if int(cl) > _MAX_BODY:
                    return Response("Corps de requête trop volumineux.", status_code=413)
            except ValueError:
                pass
        return await call_next(request)


app.add_middleware(_BodyLimitMiddleware)

_HEAVY_LOCK = threading.Lock()


@contextmanager
def _heavy_job(label: str) -> Iterator[None]:
    """Un seul job GPU/ffmpeg lourd à la fois."""
    if not _HEAVY_LOCK.acquire(blocking=False):
        raise HTTPException(
            429,
            f"Un job local est déjà en cours — attendez la fin ({label}).",
        )
    try:
        yield
    finally:
        _HEAVY_LOCK.release()


PROJECTS_ROOT = Path.home() / "Documents" / "StudioCreatif" / "projects"
PROJECTS_ROOT.mkdir(parents=True, exist_ok=True)
_PROJECTS_ROOT_RESOLVED = PROJECTS_ROOT.resolve()


def _safe_stem(name: str) -> str:
    safe = "".join(c if c.isalnum() or c in "-_ " else "_" for c in (name or "")).strip()
    if not safe or ".." in name or "/" in name or "\\" in name:
        raise HTTPException(400, "Identifiant de projet invalide.")
    return safe


def _project_json_path(project_id: str) -> Path:
    safe = _safe_stem(project_id)
    path = (_PROJECTS_ROOT_RESOLVED / f"{safe}.json").resolve()
    try:
        path.relative_to(_PROJECTS_ROOT_RESOLVED)
    except ValueError as exc:
        raise HTTPException(403, "Chemin projet hors dossier autorisé.") from exc
    return path


def _decode_b64_limited(data_b64: str, *, label: str) -> bytes:
    try:
        raw = base64.b64decode((data_b64 or "").split(",")[-1])
    except Exception as exc:
        raise HTTPException(400, f"{label} : base64 invalide.") from exc
    if len(raw) > _MAX_B64:
        raise HTTPException(413, f"{label} trop volumineux (max {_MAX_B64 // (1024 * 1024)} Mo).")
    return raw


class Health(BaseModel):
    ok: bool
    engine: str
    cuda: bool
    projects_root: str
    model: str | None = None
    diffusion_ready: bool = False
    diffusion_error: str | None = None
    gpu_name: str | None = None
    comfy_ok: bool = False
    comfy_url: str | None = None
    comfy_error: str | None = None


@app.get("/health", response_model=Health)
def health() -> Health:
    cuda = False
    gpu_name = None
    try:
        import torch

        cuda = bool(torch.cuda.is_available())
        if cuda:
            gpu_name = torch.cuda.get_device_name(0)
    except Exception:
        pass

    model = configured_model_id()
    status = diffusion_status()
    cstat = comfy_status()

    if cstat.get("reachable"):
        engine = "comfyui-ready"
        if cstat.get("gpu"):
            gpu_name = str(cstat["gpu"])
    elif model and cuda:
        engine = "diffusers-cuda" if status.get("ready") else "cuda-ready"
    elif cuda:
        engine = "studio-procedural+cuda-ready"
    else:
        engine = "studio-procedural"

    return Health(
        ok=True,
        engine=engine,
        cuda=cuda,
        projects_root=str(PROJECTS_ROOT),
        model=model,
        diffusion_ready=bool(status.get("ready")),
        diffusion_error=str(status["error"]) if status.get("error") else None,
        gpu_name=gpu_name,
        comfy_ok=bool(cstat.get("reachable")),
        comfy_url=str(cstat.get("url") or ""),
        comfy_error=str(cstat["error"]) if cstat.get("error") else None,
    )


@app.get("/models")
def models():
    return {"models": list_models()}


@app.get("/comfy/profile")
def comfy_profile():
    """État du profil Comfy Desktop (pack modèles Studio, local only)."""
    return comfy_profile_status()


@app.post("/generate")
async def generate(
    prompt: str = Form(...),
    negative_prompt: str = Form(""),
    width: int = Form(1024),
    height: int = Form(1024),
    seed: int = Form(-1),
    mode: Literal["txt2img", "img2img", "inpaint"] = Form("txt2img"),
    strength: float = Form(0.65),
    model_id: str = Form("auto"),
    init_image: UploadFile | None = File(None),
    mask_image: UploadFile | None = File(None),
):
    if not prompt.strip():
        raise HTTPException(400, "Le prompt est vide.")

    init = decode_image(await init_image.read()) if init_image is not None else None
    mask = decode_image(await mask_image.read()) if mask_image is not None else None

    if mode in ("img2img", "inpaint") and init is None:
        raise HTTPException(400, "Une image source est requise pour ce mode.")
    if mode == "inpaint" and mask is None:
        raise HTTPException(400, "Un masque est requis pour l'inpainting.")

    try:
        with _heavy_job("génération"):
            img, meta = generate_studio_image(
                prompt.strip(),
                width=width,
                height=height,
                seed=None if seed < 0 else seed,
                mode=mode,
                init_image=init,
                mask_image=mask,
                strength=strength,
                negative_prompt=negative_prompt,
                model_id=model_id,
            )
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(503, str(exc)) from exc
    png = image_to_png_bytes(img)
    return Response(
        content=png,
        media_type="image/png",
        headers={"X-Studio-Meta": base64.b64encode(json.dumps(meta).encode()).decode()},
    )


class AdjustRequest(BaseModel):
    image_b64: str
    shadow: float = Field(0, ge=-1, le=1)
    mid: float = Field(0, ge=-1, le=1)
    highlight: float = Field(0, ge=-1, le=1)
    contrast: float = Field(0, ge=-1, le=1)
    brightness: float = Field(0, ge=-1, le=1)
    saturation: float = Field(0, ge=-1, le=1)
    temperature: float = Field(0, ge=-1, le=1)
    tint: float = Field(0, ge=-1, le=1)
    sharpen: float = Field(0, ge=0, le=1)
    vignette: float = Field(0, ge=0, le=1)
    grain: float = Field(0, ge=0, le=1)


@app.post("/adjust")
def adjust(body: AdjustRequest):
    raw = base64.b64decode(body.image_b64.split(",")[-1])
    img = decode_image(raw)
    img = apply_curves(img, body.shadow, body.mid, body.highlight)
    img = apply_levels(img, body.contrast, body.brightness)
    img = apply_color(
        img,
        saturation=body.saturation,
        temperature=body.temperature,
        tint=body.tint,
    )
    img = apply_effects(
        img,
        sharpen=body.sharpen,
        vignette=body.vignette,
        grain=body.grain,
    )
    return Response(content=image_to_png_bytes(img), media_type="image/png")


class TransformRequest(BaseModel):
    image_b64: str
    op: Literal[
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


@app.post("/transform")
def transform(body: TransformRequest):
    raw = base64.b64decode(body.image_b64.split(",")[-1])
    img = decode_image(raw)
    out = transform_image(img, op=body.op)
    return Response(
        content=image_to_png_bytes(out),
        media_type="image/png",
        headers={
            "X-Studio-Size": f"{out.size[0]}x{out.size[1]}",
        },
    )


class UpscaleRequest(BaseModel):
    image_b64: str
    prefer_ai: bool = True


@app.post("/upscale")
def upscale(body: UpscaleRequest):
    """Upscale 2× : Comfy RealESRGAN si ouvert, sinon Lanczos."""
    raw = _decode_b64_limited(body.image_b64, label="Image")
    img = decode_image(raw)
    try:
        with _heavy_job("upscale"):
            out, meta = upscale_studio_image(img, prefer_ai=body.prefer_ai)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(503, str(exc)) from exc
    return Response(
        content=image_to_png_bytes(out),
        media_type="image/png",
        headers={
            "X-Studio-Size": f"{out.size[0]}x{out.size[1]}",
            "X-Studio-Meta": base64.b64encode(json.dumps(meta).encode()).decode(),
        },
    )


class RestoreRequest(BaseModel):
    image_b64: str
    strength: float = Field(0.55, ge=0, le=1)


@app.post("/restore")
def restore(body: RestoreRequest):
    """Denoise / restauration légère 100 % locale."""
    raw = base64.b64decode(body.image_b64.split(",")[-1])
    img = decode_image(raw)
    out, meta = restore_studio_image(img, strength=body.strength)
    return Response(
        content=image_to_png_bytes(out),
        media_type="image/png",
        headers={
            "X-Studio-Size": f"{out.size[0]}x{out.size[1]}",
            "X-Studio-Meta": base64.b64encode(json.dumps(meta).encode()).decode(),
        },
    )


class VectorizeRequest(BaseModel):
    image_b64: str
    mode: Literal["color", "bw"] = "color"
    detail: float = Field(0.55, ge=0.05, le=1)
    colors: int = Field(8, ge=2, le=32)
    max_side: int = Field(1200, ge=256, le=1600)


@app.post("/vectorize")
def vectorize(body: VectorizeRequest):
    """Bitmap → chemins SVG (contours locaux)."""
    raw = base64.b64decode(body.image_b64.split(",")[-1])
    img = decode_image(raw)
    try:
        result = vectorize_image(
            img,
            mode=body.mode,
            detail=body.detail,
            colors=body.colors,
            max_side=body.max_side,
        )
    except Exception as exc:
        raise HTTPException(500, f"Vectorisation impossible: {exc}") from exc
    return result


class ProjectPayload(BaseModel):
    name: str
    data: dict


@app.get("/projects")
def list_projects():
    items = []
    for path in sorted(PROJECTS_ROOT.glob("*.json")):
        items.append({"id": path.stem, "name": path.stem, "path": str(path)})
    return {"projects": items, "root": str(PROJECTS_ROOT)}


@app.post("/projects")
def save_project(body: ProjectPayload):
    path = _project_json_path(body.name)
    path.write_text(json.dumps(body.data, ensure_ascii=False, indent=2), encoding="utf-8")
    return {"ok": True, "path": str(path)}


@app.get("/projects/{project_id}")
def load_project(project_id: str):
    path = _project_json_path(project_id)
    if not path.exists():
        raise HTTPException(404, "Projet introuvable.")
    return json.loads(path.read_text(encoding="utf-8"))


@app.post("/export/handoff")
async def export_handoff(
    kind: Literal["video", "3d"] = Form(...),
    image: UploadFile = File(...),
    project_name: str = Form("untitled"),
    notes: str = Form(""),
):
    out_dir = PROJECTS_ROOT / "_handoffs" / kind
    out_dir.mkdir(parents=True, exist_ok=True)
    safe = _safe_stem(project_name)
    stem = f"{safe}-{kind}"
    img_path = out_dir / f"{stem}.png"
    meta_path = out_dir / f"{stem}.json"
    data = await image.read(_MAX_UPLOAD + 1)
    if len(data) > _MAX_UPLOAD:
        raise HTTPException(413, f"Image trop lourde (max {_MAX_UPLOAD // (1024 * 1024)} Mo).")
    img_path.write_bytes(data)
    meta = {
        "kind": kind,
        "project": project_name,
        "notes": notes,
        "image": str(img_path),
        "ready_for": (
            "Atelier vidéo courte (clip depuis image)"
            if kind == "video"
            else "Atelier 3D (image isolée → objet)"
        ),
    }
    meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    return meta


@app.get("/handoffs/video")
def handoffs_video():
    return {
        "handoffs": list_video_handoffs(PROJECTS_ROOT),
        "ffmpeg": ffmpeg_available(),
    }


@app.get("/handoffs/3d")
def handoffs_3d():
    return {
        "handoffs": list_3d_handoffs(PROJECTS_ROOT),
        "mesh": mesh_status(),
    }


@app.get("/handoffs/file")
def handoff_file(path: str):
    """Sert une image handoff locale (uniquement sous _handoffs/)."""
    target = Path(path).resolve()
    root = (PROJECTS_ROOT / "_handoffs").resolve()
    try:
        target.relative_to(root)
    except ValueError as exc:
        raise HTTPException(403, "Chemin hors handoffs.") from exc
    if not target.is_file():
        raise HTTPException(404, "Fichier introuvable.")
    suffix = target.suffix.lower()
    media = {
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".webp": "image/webp",
    }.get(suffix)
    if not media:
        raise HTTPException(400, "Type de fichier non supporté.")
    return Response(content=target.read_bytes(), media_type=media)


class VideoClipIn(BaseModel):
    image_b64: str = ""
    video_b64: str | None = None
    kind: Literal["still", "video"] = "still"
    duration: float = Field(2.5, ge=0.5, le=30)
    effect: Literal["none", "zoom-in", "zoom-out", "pan-left", "pan-right"] = "none"
    transition: Literal[
        "cut", "fade", "dissolve", "wipeleft", "slideright", "circlecrop", "pixelize"
    ] = "fade"
    transition_duration: float = Field(0.45, ge=0, le=1.5)
    title: str = ""
    title_pos: Literal["bottom", "center", "top"] = "bottom"


class VideoRenderRequest(BaseModel):
    clips: list[VideoClipIn]
    width: int = Field(1280, ge=320, le=1920)
    height: int = Field(720, ge=180, le=1080)
    fps: int = Field(24, ge=12, le=60)
    audio_b64: str | None = None
    audio_volume: float = Field(0.28, ge=0, le=1)


@app.post("/video/render")
def video_render(body: VideoRenderRequest):
    """Monte des stills en MP4 premium local (ffmpeg + effets)."""
    if not body.clips:
        raise HTTPException(400, "Ajoutez au moins un plan.")
    if len(body.clips) > 40:
        raise HTTPException(400, "Trop de plans (max 40).")
    if not ffmpeg_available():
        raise HTTPException(503, "ffmpeg introuvable — installez-le pour exporter.")
    import tempfile
    from pathlib import Path as P

    with _heavy_job("rendu vidéo"):
        with tempfile.TemporaryDirectory(prefix="studio-vid-up-") as tmp:
            frames = []
            root = P(tmp)
            for i, clip in enumerate(body.clips):
                kind = clip.kind
                if clip.video_b64:
                    kind = "video"
                    raw = _decode_b64_limited(clip.video_b64, label=f"Vidéo plan {i + 1}")
                    path = root / f"in_{i:03d}.mp4"
                    path.write_bytes(raw)
                elif clip.image_b64:
                    raw = _decode_b64_limited(clip.image_b64, label=f"Image plan {i + 1}")
                    path = root / f"in_{i:03d}.png"
                    path.write_bytes(raw)
                else:
                    raise HTTPException(400, f"Plan {i + 1} sans image ni vidéo.")
                frames.append(
                    {
                        "path": path,
                        "kind": kind,
                        "duration": clip.duration,
                        "effect": clip.effect if kind == "still" else "none",
                        "transition": clip.transition,
                        "transition_duration": clip.transition_duration,
                        "title": clip.title[:80],
                        "title_pos": clip.title_pos,
                    }
                )
            audio_path = None
            if body.audio_b64:
                audio_raw = _decode_b64_limited(body.audio_b64, label="Audio")
                audio_path = root / "bed.audio"
                audio_path.write_bytes(audio_raw)
            try:
                data, meta = render_slideshow(
                    frames,
                    width=body.width,
                    height=body.height,
                    fps=body.fps,
                    audio_path=audio_path,
                    audio_volume=body.audio_volume,
                )
            except Exception as exc:
                raise HTTPException(500, f"Rendu vidéo impossible: {exc}") from exc
    return Response(
        content=data,
        media_type="video/mp4",
        headers={
            "X-Studio-Meta": base64.b64encode(json.dumps(meta).encode()).decode(),
            "Content-Disposition": 'attachment; filename="studio-clip.mp4"',
        },
    )


class WanGenerateRequest(BaseModel):
    prompt: str = ""
    negative_prompt: str = ""
    mode: Literal["t2v", "i2v"] = "t2v"
    width: int = Field(832, ge=256, le=1280)
    height: int = Field(480, ge=256, le=720)
    seed: int = Field(0, ge=0)
    length: int = Field(49, ge=5, le=121)
    fps: int = Field(16, ge=8, le=30)
    image_b64: str | None = None


@app.get("/video/wan/status")
def video_wan_status():
    """Disponibilité Wan2.2 / repli 2.1 (Comfy + fichiers modèles)."""
    return wan_status()


@app.post("/video/generate")
def video_generate(body: WanGenerateRequest):
    """Génère un clip Wan local via Comfy (2.2 A14B prioritaire)."""
    init = None
    if body.mode == "i2v":
        if not body.image_b64:
            raise HTTPException(400, "Image source requise pour image→vidéo (Wan I2V).")
        try:
            raw = _decode_b64_limited(body.image_b64, label="Image Wan")
            init = decode_image(raw)
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(400, f"Image source illisible: {exc}") from exc
    try:
        with _heavy_job("Wan vidéo"):
            data, meta = generate_wan_video(
                body.prompt,
                mode=body.mode,
                negative_prompt=body.negative_prompt,
                width=body.width,
                height=body.height,
                seed=body.seed,
                length=body.length,
                fps=body.fps,
                init_image=init,
            )
    except HTTPException:
        raise
    except FileNotFoundError as exc:
        raise HTTPException(503, str(exc)) from exc
    except ConnectionError as exc:
        raise HTTPException(503, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    except Exception as exc:
        raise HTTPException(500, f"Génération Wan impossible: {exc}") from exc

    # Archive locale dans les handoffs vidéo
    out_dir = PROJECTS_ROOT / "_handoffs" / "video"
    out_dir.mkdir(parents=True, exist_ok=True)
    stamp = str(meta.get("comfy_prompt_id") or "wan")[:12]
    saved = out_dir / f"wan_{body.mode}_{stamp}.mp4"
    try:
        saved.write_bytes(data)
        meta["saved_path"] = str(saved)
    except OSError:
        pass

    return Response(
        content=data,
        media_type="video/mp4",
        headers={
            "X-Studio-Meta": base64.b64encode(json.dumps(meta).encode()).decode(),
            "Content-Disposition": f'attachment; filename="wan-{body.mode}.mp4"',
        },
    )


class MeshGenerateRequest(BaseModel):
    image_b64: str
    engine: Literal["relief", "triposr"] = "relief"
    grid: int = Field(96, ge=24, le=160)
    depth: float = Field(0.45, ge=0.05, le=1.2)


@app.get("/mesh/status")
def mesh_engine_status():
    return mesh_status()


@app.post("/mesh/generate")
def mesh_generate(body: MeshGenerateRequest):
    """Image → OBJ local (relief ou TripoSR)."""
    try:
        raw = _decode_b64_limited(body.image_b64, label="Image mesh")
        image = decode_image(raw)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(400, f"Image illisible: {exc}") from exc
    try:
        with _heavy_job("mesh 3D"):
            obj, meta = generate_mesh(
                image,
                engine=body.engine,
                grid=body.grid,
                depth=body.depth,
            )
    except HTTPException:
        raise
    except FileNotFoundError as exc:
        raise HTTPException(503, str(exc)) from exc
    except Exception as exc:
        raise HTTPException(500, f"Mesh impossible: {exc}") from exc

    preview = obj_to_preview_json(obj)
    out_dir = PROJECTS_ROOT / "_handoffs" / "3d"
    out_dir.mkdir(parents=True, exist_ok=True)
    stamp = body.engine
    saved = out_dir / f"mesh_{stamp}_{len(obj)}.obj"
    try:
        saved.write_bytes(obj)
        meta["saved_path"] = str(saved)
    except OSError:
        pass

    payload = {
        "meta": meta,
        "preview": preview,
        "obj_b64": base64.b64encode(obj).decode("ascii"),
    }
    return payload
