"""Studio Créatif — local FastAPI engine."""

from __future__ import annotations

import base64
import json
import os
import tempfile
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
from .jobs import (
    clear_job_result,
    create_job,
    get_job,
    job_public,
    meta_header,
    set_job_error,
    set_job_result,
    start_worker,
    try_acquire_heavy,
    update_progress,
)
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
def _sanitize_cors_origins(raw: str) -> list[str]:
    """N’accepte que des origines locales explicites (pas de wildcard)."""
    out: list[str] = []
    for o in raw.split(","):
        origin = o.strip().rstrip("/")
        if not origin or origin == "*":
            continue
        low = origin.lower()
        if not (
            low.startswith("http://127.0.0.1")
            or low.startswith("http://localhost")
            or low.startswith("https://127.0.0.1")
            or low.startswith("https://localhost")
            or low.startswith("tauri://")
            or low.startswith("https://tauri.")
            or low.startswith("http://tauri.")
        ):
            continue
        out.append(origin)
    return out


_extra_cors = _sanitize_cors_origins(os.environ.get("STUDIO_CORS_ORIGINS") or "")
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


@app.get("/jobs/{job_id}")
def job_status(job_id: str):
    job = get_job(job_id)
    if not job:
        raise HTTPException(404, "Job inconnu ou expiré.")
    return job_public(job)


@app.get("/jobs/{job_id}/result")
def job_result(job_id: str):
    job = get_job(job_id)
    if not job:
        raise HTTPException(404, "Job inconnu ou expiré.")
    if job.status == "error":
        raise HTTPException(500, job.error or "Échec du job.")
    if job.status != "done" or not job.result_bytes:
        raise HTTPException(409, "Job pas encore terminé.")
    headers = {
        "X-Studio-Meta": meta_header(job.result_meta),
    }
    if "video" in job.result_media_type:
        headers["Content-Disposition"] = 'attachment; filename="studio-job.mp4"'
    payload = job.result_bytes
    media = job.result_media_type
    # Libère la RAM dès que le client a récupéré le résultat
    clear_job_result(job_id)
    return Response(
        content=payload,
        media_type=media,
        headers=headers,
    )


@app.post("/jobs/generate")
async def jobs_generate(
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
    if not try_acquire_heavy():
        raise HTTPException(429, "Un job local est déjà en cours — attendez la fin.")

    job = create_job("generate")
    update_progress(job.id, status="running", percent=1, phase="démarrage", message="Génération…")

    def work() -> None:
        try:
            def prog(p: dict) -> None:
                update_progress(
                    job.id,
                    percent=int(p.get("percent") or 0),
                    phase=str(p.get("phase") or ""),
                    message=str(p.get("message") or ""),
                )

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
                on_progress=prog,
            )
            set_job_result(
                job.id,
                image_to_png_bytes(img),
                media_type="image/png",
                meta=meta,
            )
        except Exception as exc:  # noqa: BLE001
            set_job_error(job.id, str(exc))
            raise

    start_worker(job.id, work)
    return {"job_id": job.id}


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


@app.post("/jobs/upscale")
def jobs_upscale(body: UpscaleRequest):
    from .jobs import release_heavy

    if not try_acquire_heavy():
        raise HTTPException(429, "Un job local est déjà en cours — attendez la fin.")
    try:
        raw = _decode_b64_limited(body.image_b64, label="Image")
        img = decode_image(raw)
    except HTTPException:
        release_heavy()
        raise
    except Exception as exc:
        release_heavy()
        raise HTTPException(400, f"Image illisible: {exc}") from exc

    job = create_job("upscale")
    update_progress(job.id, status="running", percent=1, phase="upscale", message="Upscale…")

    def work() -> None:
        try:

            def prog(p: dict) -> None:
                update_progress(
                    job.id,
                    percent=int(p.get("percent") or 0),
                    phase=str(p.get("phase") or "upscale"),
                    message=str(p.get("message") or ""),
                )

            try:
                from .comfy_bridge import comfy_reachable, upscale_via_comfy

                if body.prefer_ai and comfy_reachable():
                    out, meta = upscale_via_comfy(img, on_progress=prog)
                else:
                    out, meta = upscale_studio_image(img, prefer_ai=body.prefer_ai)
            except Exception:
                out, meta = upscale_studio_image(img, prefer_ai=False)
            set_job_result(
                job.id,
                image_to_png_bytes(out),
                media_type="image/png",
                meta=meta,
            )
        except Exception as exc:  # noqa: BLE001
            set_job_error(job.id, str(exc))
            raise

    start_worker(job.id, work)
    return {"job_id": job.id}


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
    engine_prefer: str | None = None
    quality: Literal["fast", "balanced", "quality"] = "balanced"
    lora_name: str = ""
    lora_strength: float = Field(0.8, ge=0.0, le=1.5)


def _wan_init_from_body(body: WanGenerateRequest):
    if body.mode != "i2v":
        return None
    if not body.image_b64:
        raise HTTPException(400, "Image source requise pour image→vidéo (Wan I2V).")
    try:
        raw = _decode_b64_limited(body.image_b64, label="Image Wan")
        return decode_image(raw)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(400, f"Image source illisible: {exc}") from exc


def _run_wan_generate(body: WanGenerateRequest, *, on_progress=None):
    init = _wan_init_from_body(body)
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
        engine_prefer=body.engine_prefer,
        quality=body.quality,
        lora_name=body.lora_name or "",
        lora_strength=body.lora_strength,
        on_progress=on_progress,
    )
    out_dir = PROJECTS_ROOT / "_handoffs" / "video"
    out_dir.mkdir(parents=True, exist_ok=True)
    stamp = str(meta.get("comfy_prompt_id") or "wan")[:12]
    saved = out_dir / f"wan_{body.mode}_{stamp}.mp4"
    try:
        saved.write_bytes(data)
        meta["saved_path"] = str(saved)
    except OSError:
        pass
    return data, meta


@app.get("/video/wan/status")
def video_wan_status():
    """Disponibilité Wan2.2 / repli 2.1 (Comfy + fichiers modèles)."""
    return wan_status()


@app.get("/video/wan/history")
def video_wan_history():
    """Clips Wan déjà générés dans les handoffs locaux."""
    root = PROJECTS_ROOT / "_handoffs" / "video"
    if not root.is_dir():
        return {"clips": []}
    clips = []
    for p in sorted(root.glob("wan_*.mp4"), key=lambda x: x.stat().st_mtime, reverse=True):
        clips.append(
            {
                "name": p.name,
                "path": str(p),
                "size": p.stat().st_size,
                "mtime": p.stat().st_mtime,
            }
        )
    return {"clips": clips[:40]}


@app.post("/video/generate")
def video_generate(body: WanGenerateRequest):
    """Génère un clip Wan local via Comfy (2.2 A14B prioritaire). Sync."""
    try:
        with _heavy_job("Wan vidéo"):
            data, meta = _run_wan_generate(body)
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

    return Response(
        content=data,
        media_type="video/mp4",
        headers={
            "X-Studio-Meta": meta_header(meta),
            "Content-Disposition": f'attachment; filename="wan-{body.mode}.mp4"',
        },
    )


@app.post("/jobs/video/generate")
def jobs_video_generate(body: WanGenerateRequest):
    if not try_acquire_heavy():
        raise HTTPException(429, "Un job local est déjà en cours — attendez la fin.")
    _wan_init_from_body(body)
    job = create_job("wan")
    update_progress(job.id, status="running", percent=1, phase="démarrage", message="Wan…")

    def work() -> None:
        try:

            def prog(p: dict) -> None:
                update_progress(
                    job.id,
                    percent=int(p.get("percent") or 0),
                    phase=str(p.get("phase") or ""),
                    message=str(p.get("message") or ""),
                )

            data, meta = _run_wan_generate(body, on_progress=prog)
            set_job_result(job.id, data, media_type="video/mp4", meta=meta)
        except Exception as exc:  # noqa: BLE001
            set_job_error(job.id, str(exc))
            raise

    start_worker(job.id, work)
    return {"job_id": job.id}


class MeshGenerateRequest(BaseModel):
    """Photo et/ou prompt → mesh. Prompt = image Comfy puis volume (Hunyuan)."""

    image_b64: str | None = None
    prompt: str = ""
    negative_prompt: str = ""
    mode: Literal["photo", "prompt"] = "photo"
    engine: Literal["relief", "triposr", "hunyuan21", "hunyuan"] = "hunyuan21"
    grid: int = Field(96, ge=24, le=160)
    depth: float = Field(0.45, ge=0.05, le=1.2)
    size_mm: float = Field(80.0, ge=10.0, le=300.0)
    printer: str = "bambu_x2d"
    add_base: bool = False
    quality: Literal["standard", "high"] = "standard"
    filament: Literal["pla", "petg", "abs", "asa"] = "pla"
    width: int = Field(1024, ge=512, le=1536)
    height: int = Field(1024, ge=512, le=1536)


class MeshOpenBambuRequest(BaseModel):
    path: str
    filament: Literal["pla", "petg", "abs", "asa"] | None = None


class MeshBambuProjectRequest(BaseModel):
    path: str
    filament: Literal["pla", "petg", "abs", "asa"] = "pla"


def _mesh_source_image(body: MeshGenerateRequest):
    """Retourne (PIL.Image, meta_extra) depuis photo et/ou prompt."""
    meta_extra: dict = {}
    if body.mode == "prompt" or (body.prompt.strip() and not body.image_b64):
        prompt = body.prompt.strip()
        if not prompt:
            raise HTTPException(400, "Décrivez l’objet (prompt) pour générer en 3D.")
        img, gen_meta = generate_studio_image(
            prompt,
            width=body.width,
            height=body.height,
            seed=None,
            mode="txt2img",
            negative_prompt=body.negative_prompt
            or "texte, filigrane, flou, bas relief plat, 2d drawing",
            model_id="auto",
        )
        meta_extra["prompt_image"] = gen_meta
        meta_extra["source"] = "prompt→image→mesh"
        return img, meta_extra

    if not body.image_b64:
        raise HTTPException(400, "Chargez une photo ou passez en mode prompt.")
    raw = _decode_b64_limited(body.image_b64, label="Image mesh")
    return decode_image(raw), {"source": "photo→mesh"}


def _attach_bambu_project(
    files: dict[str, str],
    *,
    filament: str,
    stamp: str,
    out_dir: Path,
    on_progress=None,
) -> dict[str, str]:
    """Ajoute un .3mf projet Bambu pré-paramétré (X2D + filament + qualité)."""
    from .bambu_project import write_bambu_project

    src = None
    for key in ("stl", "obj", "3mf"):
        p = files.get(key)
        if p and Path(p).is_file():
            src = Path(p)
            break
    if src is None:
        return files
    try:
        if on_progress:
            on_progress(96, f"Projet Bambu ({filament.upper()})…")
        bambu_path = out_dir / f"mesh_{stamp}_{filament}_bambu.3mf"
        info = write_bambu_project(src, bambu_path, filament=filament)  # type: ignore[arg-type]
        files = {**files, "bambu_3mf": str(bambu_path), "3mf": str(bambu_path)}
        files["_bambu_meta"] = json.dumps(info, ensure_ascii=False)
    except Exception as exc:  # noqa: BLE001
        files["_bambu_error"] = str(exc)
    return files


def _run_mesh_pipeline(
    body: MeshGenerateRequest,
    *,
    on_progress=None,
) -> dict:
    from .photo3d_bridge import obj_bytes_to_ascii_stl, run_photo3d_mesh

    image, meta_extra = _mesh_source_image(body)
    out_dir = PROJECTS_ROOT / "_handoffs" / "3d" / "exports"
    out_dir.mkdir(parents=True, exist_ok=True)

    # Moteurs Studio natifs
    if body.engine in ("relief", "triposr"):
        if on_progress:
            on_progress(20, "Relief…" if body.engine == "relief" else "TripoSR…")
        obj, meta = generate_mesh(
            image,
            engine=body.engine,  # type: ignore[arg-type]
            grid=body.grid,
            depth=body.depth,
        )
        meta.update(meta_extra)
        preview = obj_to_preview_json(obj)
        stamp = f"{body.engine}_{len(obj)}"
        obj_path = out_dir / f"mesh_{stamp}.obj"
        stl_path = out_dir / f"mesh_{stamp}.stl"
        obj_path.write_bytes(obj)
        stl_bytes = obj_bytes_to_ascii_stl(obj)
        stl_path.write_bytes(stl_bytes)
        files = {"obj": str(obj_path), "stl": str(stl_path)}
        files = _attach_bambu_project(
            files,
            filament=body.filament,
            stamp=stamp,
            out_dir=out_dir,
            on_progress=on_progress,
        )
        bambu_meta = {}
        if "_bambu_meta" in files:
            try:
                bambu_meta = json.loads(files.pop("_bambu_meta"))
            except Exception:
                files.pop("_bambu_meta", None)
        err = files.pop("_bambu_error", None)
        meta["saved_path"] = str(obj_path)
        meta["stl_path"] = str(stl_path)
        meta["files"] = {k: v for k, v in files.items() if not k.startswith("_")}
        meta["bambu"] = bambu_meta
        if err:
            meta["bambu_error"] = err
        return {
            "meta": meta,
            "preview": preview,
            "obj_b64": base64.b64encode(obj).decode("ascii"),
            "stl_b64": base64.b64encode(stl_bytes).decode("ascii"),
            "files": meta["files"],
        }

    # Hunyuan via Photo3D
    if on_progress:
        on_progress(8, "Préparation image pour Hunyuan…")
    with tempfile.TemporaryDirectory(prefix="studio-mesh-in-") as tmp:
        src = Path(tmp) / "source.png"
        src.write_bytes(image_to_png_bytes(image))
        result = run_photo3d_mesh(
            src,
            engine=body.engine,
            size_mm=body.size_mm,
            printer=body.printer,
            add_base=body.add_base,
            quality=body.quality,
            on_progress=on_progress,
        )

    files = result.get("files") or {}
    obj_path = Path(files.get("obj") or "")
    stl_path = Path(files.get("stl") or "")
    mf_path = Path(files.get("3mf") or "")

    # Copie durable sous les handoffs Studio
    saved: dict[str, str] = {}
    stamp = f"{body.engine}_{int(body.size_mm)}"
    for key, src_p in (("obj", obj_path), ("stl", stl_path), ("3mf", mf_path)):
        if src_p.is_file():
            dest = out_dir / f"mesh_{stamp}.{key}"
            dest.write_bytes(src_p.read_bytes())
            saved[key] = str(dest)

    saved = _attach_bambu_project(
        saved,
        filament=body.filament,
        stamp=stamp,
        out_dir=out_dir,
        on_progress=on_progress,
    )
    bambu_meta = {}
    if "_bambu_meta" in saved:
        try:
            bambu_meta = json.loads(saved.pop("_bambu_meta"))
        except Exception:
            saved.pop("_bambu_meta", None)
    bambu_err = saved.pop("_bambu_error", None)
    saved = {k: v for k, v in saved.items() if not k.startswith("_")}

    obj_bytes = Path(saved["obj"]).read_bytes() if "obj" in saved else b""
    if obj_bytes:
        preview = obj_to_preview_json(obj_bytes)
    else:
        preview = {
            "positions": [],
            "colors": [],
            "indices": [],
            "vertex_count": 0,
            "triangle_count": 0,
        }

    meta = {
        "engine": body.engine,
        "note": result.get("note"),
        "report": result.get("report"),
        "printer": body.printer,
        "size_mm": body.size_mm,
        "files": saved,
        "bambu": bambu_meta,
        **meta_extra,
    }
    if bambu_err:
        meta["bambu_error"] = bambu_err
    stl_b64 = ""
    if "stl" in saved:
        stl_b64 = base64.b64encode(Path(saved["stl"]).read_bytes()).decode("ascii")
    mf_b64 = ""
    if "3mf" in saved:
        # 3MF peut être gros — on expose le chemin ; b64 seulement si < 12 Mo
        raw_mf = Path(saved["3mf"]).read_bytes()
        if len(raw_mf) < 12 * 1024 * 1024:
            mf_b64 = base64.b64encode(raw_mf).decode("ascii")

    return {
        "meta": meta,
        "preview": preview,
        "obj_b64": base64.b64encode(obj_bytes).decode("ascii") if obj_bytes else "",
        "stl_b64": stl_b64,
        "threemf_b64": mf_b64,
        "files": saved,
    }


@app.get("/mesh/status")
def mesh_engine_status():
    return mesh_status()


@app.post("/mesh/generate")
def mesh_generate(body: MeshGenerateRequest):
    """Photo ou prompt → mesh local (relief / Hunyuan) + STL pour Bambu."""
    try:
        with _heavy_job("mesh 3D"):
            return _run_mesh_pipeline(body)
    except HTTPException:
        raise
    except FileNotFoundError as exc:
        raise HTTPException(503, str(exc)) from exc
    except Exception as exc:
        raise HTTPException(500, f"Mesh impossible: {exc}") from exc


@app.post("/jobs/mesh/generate")
def jobs_mesh_generate(body: MeshGenerateRequest):
    from .jobs import release_heavy

    if not try_acquire_heavy():
        raise HTTPException(429, "Un job local est déjà en cours — attendez la fin.")

    # Validation rapide source
    try:
        if body.mode == "photo" and not body.image_b64 and not body.prompt.strip():
            release_heavy()
            raise HTTPException(400, "Photo ou prompt requis.")
        if body.mode == "prompt" and not body.prompt.strip():
            release_heavy()
            raise HTTPException(400, "Prompt vide.")
        if body.image_b64:
            _decode_b64_limited(body.image_b64, label="Image mesh")
    except HTTPException:
        raise
    except Exception as exc:
        release_heavy()
        raise HTTPException(400, str(exc)) from exc

    job = create_job("mesh")
    label = {
        "hunyuan21": "Hunyuan3D-2.1",
        "hunyuan": "Hunyuan3D-2",
        "triposr": "TripoSR",
        "relief": "Relief",
    }.get(body.engine, body.engine)
    update_progress(
        job.id,
        status="running",
        percent=2,
        phase="mesh",
        message=f"{label}…",
    )

    def work() -> None:
        try:
            def prog(pct: int, msg: str) -> None:
                update_progress(job.id, percent=pct, phase="mesh", message=msg)

            payload_dict = _run_mesh_pipeline(body, on_progress=prog)
            payload = json.dumps(payload_dict, ensure_ascii=False).encode("utf-8")
            set_job_result(
                job.id,
                payload,
                media_type="application/json",
                meta=payload_dict.get("meta") or {},
            )
        except Exception as exc:  # noqa: BLE001
            set_job_error(job.id, str(exc))
            raise

    start_worker(job.id, work)
    return {"job_id": job.id}


def _assert_mesh_export_path(target: Path) -> None:
    allowed_roots = (
        (PROJECTS_ROOT / "_handoffs" / "3d" / "exports").resolve(),
        (PROJECTS_ROOT / "_handoffs" / "3d").resolve(),
    )
    if target.suffix.lower() not in {".stl", ".3mf", ".obj"}:
        raise HTTPException(400, "Format non supporté (STL, 3MF ou OBJ).")
    ok = False
    for root in allowed_roots:
        try:
            target.relative_to(root)
            ok = True
            break
        except ValueError:
            continue
    if not ok or not target.is_file():
        raise HTTPException(403, "Chemin hors zone d’export 3D autorisée.")


@app.get("/mesh/bambu-presets")
def mesh_bambu_presets():
    from .bambu_project import filament_catalog, profiles_available

    return {
        "available": profiles_available(),
        "printer": "Bambu Lab X2D 0.4 nozzle",
        "process": "0.12mm High Quality @BBL X2D",
        "filaments": filament_catalog(),
    }


@app.post("/mesh/bambu-project")
def mesh_bambu_project(body: MeshBambuProjectRequest):
    """Régénère un .3mf projet Bambu (X2D + filament + High Quality) depuis un mesh exporté."""
    from .bambu_project import write_bambu_project

    target = Path(body.path).resolve()
    _assert_mesh_export_path(target)
    out_dir = (PROJECTS_ROOT / "_handoffs" / "3d" / "exports").resolve()
    out = out_dir / f"{target.stem}_{body.filament}_bambu.3mf"
    try:
        info = write_bambu_project(target, out, filament=body.filament)
    except FileNotFoundError as exc:
        raise HTTPException(503, str(exc)) from exc
    except Exception as exc:
        raise HTTPException(500, f"Projet Bambu impossible: {exc}") from exc
    return info


@app.post("/mesh/open-bambu")
def mesh_open_bambu(body: MeshOpenBambuRequest):
    """Ouvre un mesh / projet dans Bambu Studio. Si filament fourni, reconstruit le projet qualité."""
    from .bambu_project import write_bambu_project
    from .photo3d_bridge import open_in_bambu

    target = Path(body.path).resolve()
    _assert_mesh_export_path(target)

    open_path = target
    bambu_info = None
    if body.filament:
        out_dir = (PROJECTS_ROOT / "_handoffs" / "3d" / "exports").resolve()
        out = out_dir / f"{target.stem}_{body.filament}_bambu.3mf"
        try:
            bambu_info = write_bambu_project(target, out, filament=body.filament)
            open_path = out
        except Exception as exc:
            raise HTTPException(500, f"Pré-réglage Bambu impossible: {exc}") from exc
    elif target.suffix.lower() != ".3mf":
        # Sans filament explicite : génère quand même un projet PLA qualité
        out_dir = (PROJECTS_ROOT / "_handoffs" / "3d" / "exports").resolve()
        out = out_dir / f"{target.stem}_pla_bambu.3mf"
        try:
            bambu_info = write_bambu_project(target, out, filament="pla")
            open_path = out
        except Exception:
            open_path = target

    try:
        exe = open_in_bambu(open_path)
    except FileNotFoundError as exc:
        raise HTTPException(404, str(exc)) from exc
    return {"ok": True, "bambu": exe, "path": str(open_path), "project": bambu_info}
