"""Pont local vers app_photo_to_3d_project (Hunyuan3D) + Bambu Studio."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any, Callable

ProgressCb = Callable[[int, str], None]

# Plateau Bambu Lab X2D (mm) — même preset que Photo3D.
BAMB_U_X2D_BED = [256.0, 256.0, 260.0]
PRINTER_BEDS = {
    "bambu_x2d": BAMB_U_X2D_BED,
    "bambu_p1s": [256.0, 256.0, 256.0],
    "bambu_a1": [256.0, 256.0, 256.0],
}

PHOTO3D_ENGINES = ("hunyuan21", "hunyuan", "relief")
PHOTO3D_QUALITIES = ("standard", "high")


def _default_photo3d_roots() -> list[Path]:
    env = os.environ.get("STUDIO_PHOTO3D_ROOT", "").strip()
    roots: list[Path] = []
    if env:
        roots.append(Path(env))
    # Frère typique du dépôt Studio
    here = Path(__file__).resolve()
    roots.append(here.parents[3] / "app_photo_to_3d_project")  # .../Projects/studio-creatif/backend/app → Projects
    roots.append(Path.home() / "Projects" / "app_photo_to_3d_project")
    return roots


def discover_photo3d() -> dict[str, Any]:
    root: Path | None = None
    for cand in _default_photo3d_roots():
        try:
            if (cand / "app" / "engines" / "hunyuan21.py").is_file():
                root = cand.resolve()
                break
        except OSError:
            continue

    python: Path | None = None
    if root:
        win = root / ".venv" / "Scripts" / "python.exe"
        nix = root / ".venv" / "bin" / "python"
        if win.is_file():
            python = win
        elif nix.is_file():
            python = nix

    bambu = _find_bambu()
    return {
        "root": str(root) if root else None,
        "python": str(python) if python else None,
        "available": bool(root and python),
        "bambu_studio": str(bambu) if bambu else None,
        "bambu_available": bambu is not None,
    }


def _find_bambu() -> Path | None:
    local = Path(os.environ.get("LOCALAPPDATA", ""))
    prog = Path(os.environ.get("PROGRAMFILES", r"C:\Program Files"))
    candidates = [
        prog / "Bambu Studio" / "bambu-studio.exe",
        local / "Programs" / "Bambu Studio" / "bambu-studio.exe",
    ]
    return next((p for p in candidates if p.is_file()), None)


def probe_photo3d_engines() -> dict[str, Any]:
    """Interroge le venv Photo3D pour savoir quels moteurs locaux marchent."""
    info = discover_photo3d()
    if not info["available"]:
        return {
            **info,
            "engines": {},
            "hint": "Projet Photo3D introuvable — relief Studio seul.",
        }
    code = r"""
import json
from app.engines import engines_status
s = engines_status()
out = {}
for name in ("hunyuan21", "hunyuan", "relief", "triposr", "trellis"):
    if name not in s:
        continue
    u = s[name].get("unavailable")
    out[name] = {
        "label": s[name].get("label"),
        "available": u is None,
        "reason": u,
        "description": s[name].get("description"),
    }
print(json.dumps(out))
"""
    try:
        env = os.environ.copy()
        env["PYTHONPATH"] = info["root"]
        env["PYTHONUTF8"] = "1"
        proc = subprocess.run(
            [info["python"], "-c", code],
            capture_output=True,
            text=True,
            timeout=90,
            env=env,
            cwd=info["root"],
        )
        engines = json.loads(proc.stdout.strip().splitlines()[-1]) if proc.returncode == 0 else {}
    except Exception as exc:  # noqa: BLE001
        engines = {}
        info["probe_error"] = str(exc)
    return {**info, "engines": engines}


def run_photo3d_mesh(
    image_path: Path,
    *,
    engine: str = "hunyuan21",
    size_mm: float = 80.0,
    printer: str = "bambu_x2d",
    add_base: bool = False,
    quality: str = "standard",
    on_progress: ProgressCb | None = None,
) -> dict[str, Any]:
    """Lance Hunyuan (ou relief Photo3D) dans le venv dédié → STL/3MF/OBJ."""
    info = discover_photo3d()
    if not info["available"]:
        raise FileNotFoundError(
            "Photo3D / Hunyuan introuvable. Installez app_photo_to_3d_project "
            "à côté de Studio, ou définissez STUDIO_PHOTO3D_ROOT."
        )
    if engine not in PHOTO3D_ENGINES:
        raise ValueError(f"Moteur non supporté via pont Photo3D : {engine}")
    if quality not in PHOTO3D_QUALITIES:
        raise ValueError(f"Qualité invalide : {quality}")

    worker = Path(__file__).resolve().parents[1] / "scripts" / "photo3d_worker.py"
    if not worker.is_file():
        raise FileNotFoundError(f"Worker manquant : {worker}")

    bed = PRINTER_BEDS.get(printer, BAMB_U_X2D_BED)
    outdir = Path(tempfile.mkdtemp(prefix="studio-photo3d-"))
    cmd = [
        info["python"],
        str(worker),
        "--image",
        str(image_path),
        "--engine",
        engine,
        "--outdir",
        str(outdir),
        "--size-mm",
        str(size_mm),
        "--bed",
        ",".join(str(x) for x in bed),
        "--quality",
        quality,
    ]
    if add_base:
        cmd.append("--add-base")

    env = os.environ.copy()
    env["PYTHONPATH"] = info["root"]
    env["PYTHONUTF8"] = "1"

    if on_progress:
        on_progress(3, f"Démarrage {engine} (Photo3D)…")

    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        env=env,
        cwd=info["root"],
        bufsize=1,
    )
    assert proc.stdout is not None
    result: dict[str, Any] | None = None
    last_err = ""
    for line in proc.stdout:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except json.JSONDecodeError:
            last_err = line[-500:]
            continue
        kind = msg.get("type")
        if kind == "progress" and on_progress:
            on_progress(int(msg.get("percent") or 0), str(msg.get("message") or ""))
        elif kind == "done":
            result = msg.get("result") or {}
        elif kind == "error":
            last_err = str(msg.get("message") or "Erreur Photo3D")
    code = proc.wait(timeout=2)
    if result is None:
        raise RuntimeError(last_err or f"Photo3D a échoué (code {code})")

    result["workdir"] = str(outdir)
    result["printer"] = printer
    result["bed_mm"] = bed
    return result


def open_in_bambu(mesh_path: Path) -> str:
    exe = _find_bambu()
    if exe is None:
        raise FileNotFoundError("Bambu Studio introuvable (Program Files\\Bambu Studio).")
    if not mesh_path.is_file():
        raise FileNotFoundError(f"Fichier modèle introuvable : {mesh_path}")
    subprocess.Popen([str(exe), str(mesh_path)], close_fds=True)
    return str(exe)


def obj_bytes_to_ascii_stl(obj_bytes: bytes) -> bytes:
    """Export STL ASCII minimal (sans trimesh) pour le mode relief Studio."""
    verts: list[tuple[float, float, float]] = []
    faces: list[tuple[int, int, int]] = []
    for line in obj_bytes.decode("utf-8", errors="replace").splitlines():
        if line.startswith("v "):
            parts = line.split()
            if len(parts) >= 4:
                verts.append((float(parts[1]), float(parts[2]), float(parts[3])))
        elif line.startswith("f "):
            ids = []
            for p in line.split()[1:]:
                idx = int(p.split("/")[0])
                ids.append(idx - 1 if idx > 0 else len(verts) + idx)
            for i in range(1, len(ids) - 1):
                faces.append((ids[0], ids[i], ids[i + 1]))

    lines = ["solid studio_creatif"]
    for a, b, c in faces:
        if max(a, b, c) >= len(verts) or min(a, b, c) < 0:
            continue
        v0, v1, v2 = verts[a], verts[b], verts[c]
        # normale grossière
        ux, uy, uz = v1[0] - v0[0], v1[1] - v0[1], v1[2] - v0[2]
        vx, vy, vz = v2[0] - v0[0], v2[1] - v0[1], v2[2] - v0[2]
        nx = uy * vz - uz * vy
        ny = uz * vx - ux * vz
        nz = ux * vy - uy * vx
        lines.append(f"  facet normal {nx:.6e} {ny:.6e} {nz:.6e}")
        lines.append("    outer loop")
        lines.append(f"      vertex {v0[0]:.6e} {v0[1]:.6e} {v0[2]:.6e}")
        lines.append(f"      vertex {v1[0]:.6e} {v1[1]:.6e} {v1[2]:.6e}")
        lines.append(f"      vertex {v2[0]:.6e} {v2[1]:.6e} {v2[2]:.6e}")
        lines.append("    endloop")
        lines.append("  endfacet")
    lines.append("endsolid studio_creatif")
    return ("\n".join(lines) + "\n").encode("ascii", errors="ignore")
