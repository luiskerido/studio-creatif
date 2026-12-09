"""Studio Créatif — local FastAPI engine."""

from __future__ import annotations

import base64
import json
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel, Field

from .engine import (
    apply_curves,
    apply_levels,
    decode_image,
    generate_studio_image,
    image_to_png_bytes,
)

app = FastAPI(title="Studio Créatif Engine", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

PROJECTS_ROOT = Path.home() / "Documents" / "StudioCreatif" / "projects"
PROJECTS_ROOT.mkdir(parents=True, exist_ok=True)


class Health(BaseModel):
    ok: bool
    engine: str
    cuda: bool
    projects_root: str


@app.get("/health", response_model=Health)
def health() -> Health:
    cuda = False
    try:
        import torch

        cuda = bool(torch.cuda.is_available())
    except Exception:
        pass
    return Health(
        ok=True,
        engine="studio-procedural" if not cuda else "studio-procedural+cuda-ready",
        cuda=cuda,
        projects_root=str(PROJECTS_ROOT),
    )


@app.post("/generate")
async def generate(
    prompt: str = Form(...),
    negative_prompt: str = Form(""),
    width: int = Form(1024),
    height: int = Form(1024),
    seed: int = Form(-1),
    mode: Literal["txt2img", "img2img", "inpaint"] = Form("txt2img"),
    strength: float = Form(0.65),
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
    )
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


@app.post("/adjust")
def adjust(body: AdjustRequest):
    raw = base64.b64decode(body.image_b64.split(",")[-1])
    img = decode_image(raw)
    img = apply_curves(img, body.shadow, body.mid, body.highlight)
    img = apply_levels(img, body.contrast, body.brightness)
    return Response(content=image_to_png_bytes(img), media_type="image/png")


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
    safe = "".join(c if c.isalnum() or c in "-_ " else "_" for c in body.name).strip()
    if not safe:
        raise HTTPException(400, "Nom de projet invalide.")
    path = PROJECTS_ROOT / f"{safe}.json"
    path.write_text(json.dumps(body.data, ensure_ascii=False, indent=2), encoding="utf-8")
    return {"ok": True, "path": str(path)}


@app.get("/projects/{project_id}")
def load_project(project_id: str):
    path = PROJECTS_ROOT / f"{project_id}.json"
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
    safe = "".join(c if c.isalnum() or c in "-_ " else "_" for c in project_name).strip()
    stem = f"{safe}-{kind}"
    img_path = out_dir / f"{stem}.png"
    meta_path = out_dir / f"{stem}.json"
    data = await image.read()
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
