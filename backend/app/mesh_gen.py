"""Image → mesh 3D local (relief honnête + TripoSR optionnel)."""

from __future__ import annotations

import json
import tempfile
from pathlib import Path
from typing import Any, Literal

from PIL import Image

MeshEngine = Literal["relief", "triposr"]  # Hunyuan passe par photo3d_bridge


def list_3d_handoffs(projects_root: Path) -> list[dict[str, Any]]:
    folder = projects_root / "_handoffs" / "3d"
    if not folder.is_dir():
        return []
    items: list[dict[str, Any]] = []
    for meta_path in sorted(folder.glob("*.json"), reverse=True):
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


def triposr_available() -> bool:
    try:
        import torch  # noqa: F401
        from tsr.system import TSR  # type: ignore  # noqa: F401

        return True
    except Exception:
        return False


def mesh_status() -> dict[str, Any]:
    cuda = False
    gpu = None
    try:
        import torch

        cuda = bool(torch.cuda.is_available())
        if cuda:
            gpu = torch.cuda.get_device_name(0)
    except Exception:
        pass
    tsr = triposr_available()
    photo3d: dict[str, Any] = {}
    try:
        from .photo3d_bridge import probe_photo3d_engines

        photo3d = probe_photo3d_engines()
    except Exception as exc:  # noqa: BLE001
        photo3d = {"available": False, "engines": {}, "probe_error": str(exc)}

    hy = (photo3d.get("engines") or {}).get("hunyuan21") or {}
    hy0 = (photo3d.get("engines") or {}).get("hunyuan") or {}
    hunyuan_ok = bool(hy.get("available") or hy0.get("available"))
    if hunyuan_ok:
        hint = "Hunyuan3D local prêt (Photo3D) · relief Studio · export Bambu"
    elif tsr:
        hint = "TripoSR prêt · relief Studio"
    else:
        hint = "Relief local · branchez Photo3D/Hunyuan pour un vrai volume"

    return {
        "relief": True,
        "triposr": tsr,
        "hunyuan21": bool(hy.get("available")),
        "hunyuan": bool(hy0.get("available")),
        "photo3d": photo3d,
        "bambu_available": bool(photo3d.get("bambu_available")),
        "bambu_studio": photo3d.get("bambu_studio"),
        "cuda": cuda,
        "gpu": gpu,
        "hint": hint,
    }


def image_to_relief_obj(
    image: Image.Image,
    *,
    grid: int = 96,
    depth: float = 0.45,
) -> tuple[bytes, dict[str, Any]]:
    """
    Mesh relief à partir de la luminance (et alpha si présent).
    Toujours local, sans GPU — honnête pour un aperçu 3D / export OBJ.
    """
    grid = max(24, min(160, int(grid)))
    depth = max(0.05, min(1.2, float(depth)))

    img = image.convert("RGBA")
    # Carré centré
    side = min(img.size)
    left = (img.size[0] - side) // 2
    top = (img.size[1] - side) // 2
    img = img.crop((left, top, left + side, top + side)).resize(
        (grid, grid), Image.Resampling.LANCZOS
    )
    px = img.load()
    assert px is not None

    verts: list[tuple[float, float, float]] = []
    colors: list[tuple[float, float, float]] = []
    # z up for OBJ viewers that expect Y-up we'll use Y as height
    for y in range(grid):
        for x in range(grid):
            r, g, b, a = px[x, y]
            alpha = a / 255.0
            lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255.0
            # hors sujet → plat
            h = lum * depth * alpha
            nx = (x / (grid - 1)) * 2 - 1
            nz = (y / (grid - 1)) * 2 - 1
            verts.append((nx, h, -nz))
            colors.append((r / 255.0, g / 255.0, b / 255.0))

    faces: list[tuple[int, int, int]] = []
    for y in range(grid - 1):
        for x in range(grid - 1):
            i = y * grid + x
            # skip nearly transparent quads
            a00 = px[x, y][3]
            a11 = px[x + 1, y + 1][3]
            if a00 < 8 and a11 < 8:
                continue
            faces.append((i + 1, i + 2, i + grid + 2))
            faces.append((i + 1, i + grid + 2, i + grid + 1))

    lines = [
        "# Studio Créatif — mesh relief local",
        f"# grid={grid} depth={depth} faces={len(faces)}",
        "mtllib relief.mtl",
        "o studio_relief",
        "usemtl colored",
    ]
    for (vx, vy, vz), (cr, cg, cb) in zip(verts, colors):
        lines.append(f"v {vx:.6f} {vy:.6f} {vz:.6f} {cr:.4f} {cg:.4f} {cb:.4f}")
    for a, b, c in faces:
        lines.append(f"f {a} {b} {c}")

    obj = ("\n".join(lines) + "\n").encode("utf-8")
    meta = {
        "engine": "relief",
        "grid": grid,
        "depth": depth,
        "vertices": len(verts),
        "faces": len(faces),
        "note": "Mesh relief luminance (aperçu local). TripoSR donne un vrai volume si installé.",
    }
    return obj, meta


def image_to_triposr_obj(image: Image.Image) -> tuple[bytes, dict[str, Any]]:
    """Appelle TripoSR si le package `tsr` est installé."""
    import torch
    from tsr.system import TSR  # type: ignore

    device = "cuda:0" if torch.cuda.is_available() else "cpu"
    model = TSR.from_pretrained(
        "stabilityai/TripoSR",
        config_name="config.yaml",
        weight_name="model.ckpt",
    )
    model.renderer.set_chunk_size(8192)
    model.to(device)

    rgb = image.convert("RGBA")
    # fond gris comme attendu par TripoSR si pas de rembg
    bg = Image.new("RGBA", rgb.size, (128, 128, 128, 255))
    composed = Image.alpha_composite(bg, rgb).convert("RGB")

    with tempfile.TemporaryDirectory(prefix="studio-triposr-") as tmp:
        inp = Path(tmp) / "input.png"
        composed.save(inp)
        with torch.no_grad():
            scene_codes = model([composed], device=device)
        meshes = model.extract_mesh(scene_codes, True, resolution=192)
        out = Path(tmp) / "mesh.obj"
        meshes[0].export(str(out))
        data = out.read_bytes()

    meta = {
        "engine": "triposr",
        "device": device,
        "note": "Mesh TripoSR local (stabilityai/TripoSR).",
    }
    return data, meta


def generate_mesh(
    image: Image.Image,
    *,
    engine: MeshEngine = "relief",
    grid: int = 96,
    depth: float = 0.45,
) -> tuple[bytes, dict[str, Any]]:
    if engine == "triposr":
        if not triposr_available():
            raise FileNotFoundError(
                "TripoSR non installé — utilisez le mode relief, ou installez "
                "le dépôt VAST-AI-Research/TripoSR dans le venv."
            )
        return image_to_triposr_obj(image)
    return image_to_relief_obj(image, grid=grid, depth=depth)


def obj_to_preview_json(obj_bytes: bytes) -> dict[str, Any]:
    """Parse un OBJ simple (v + f) pour le viewer three.js."""
    positions: list[float] = []
    colors: list[float] = []
    indices: list[int] = []
    verts: list[list[float]] = []
    cols: list[list[float]] = []

    text = obj_bytes.decode("utf-8", errors="replace")
    for line in text.splitlines():
        if line.startswith("v "):
            parts = line.split()
            if len(parts) < 4:
                continue
            x, y, z = float(parts[1]), float(parts[2]), float(parts[3])
            verts.append([x, y, z])
            if len(parts) >= 7:
                cols.append([float(parts[4]), float(parts[5]), float(parts[6])])
            else:
                cols.append([0.75, 0.72, 0.68])
        elif line.startswith("f "):
            parts = line.split()[1:]
            ids = []
            for p in parts:
                idx = int(p.split("/")[0])
                ids.append(idx - 1 if idx > 0 else len(verts) + idx)
            for i in range(1, len(ids) - 1):
                indices.extend([ids[0], ids[i], ids[i + 1]])

    for v, c in zip(verts, cols):
        positions.extend(v)
        colors.extend(c)

    # Normaliser bounding box
    if positions:
        xs = positions[0::3]
        ys = positions[1::3]
        zs = positions[2::3]
        min_x, max_x = min(xs), max(xs)
        min_y, max_y = min(ys), max(ys)
        min_z, max_z = min(zs), max(zs)
        cx = (min_x + max_x) / 2
        cy = (min_y + max_y) / 2
        cz = (min_z + max_z) / 2
        span = max(max_x - min_x, max_y - min_y, max_z - min_z, 1e-6)
        scale = 1.6 / span
        for i in range(0, len(positions), 3):
            positions[i] = (positions[i] - cx) * scale
            positions[i + 1] = (positions[i + 1] - cy) * scale
            positions[i + 2] = (positions[i + 2] - cz) * scale

    return {
        "positions": positions,
        "colors": colors,
        "indices": indices,
        "vertex_count": len(verts),
        "triangle_count": len(indices) // 3,
    }
