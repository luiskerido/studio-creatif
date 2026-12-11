"""
Worker exécuté avec le Python du projet Photo3D (venv + Hunyuan).

Usage:
  PHOTO3D_ROOT/.venv/Scripts/python.exe -m app.photo3d_worker \\
    --image in.png --engine hunyuan21 --outdir out --size-mm 80
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
import traceback
from pathlib import Path


def _progress(pct: int, msg: str) -> None:
    # Ligne JSON pour le parent (Studio) — une progression par ligne.
    print(json.dumps({"type": "progress", "percent": int(pct), "message": str(msg)}), flush=True)


async def _run(
    *,
    image: Path,
    engine: str,
    outdir: Path,
    size_mm: float,
    bed_mm: list[float],
    add_base: bool,
    quality: str,
) -> dict:
    from app.engines import EngineError, InputFile, get_engine, unavailable_reason
    from app.printable import PrintOptions, make_printable

    reason = unavailable_reason(engine)
    if reason:
        raise EngineError(reason)

    outdir.mkdir(parents=True, exist_ok=True)
    work = outdir / "work"
    work.mkdir(parents=True, exist_ok=True)

    inputs = [InputFile(path=image, mime="image/png", view="front")]
    gen = get_engine(engine)

    def on_progress(pct: int, msg: str) -> None:
        _progress(pct, msg)

    raw = await gen(inputs, work, on_progress, quality=quality)

    _progress(92, "Préparation imprimable (STL / 3MF)")
    opts = PrintOptions(
        size_mm=size_mm,
        bed_mm=bed_mm,
        add_base=add_base,
        export_formats=["stl", "3mf", "obj"],
        max_faces=200_000,
    )
    report = make_printable(raw, outdir, opts)
    files = {k: str((outdir / v).resolve()) for k, v in report.get("files", {}).items()}
    return {
        "engine": engine,
        "files": files,
        "report": {
            "dimensions_mm": report.get("dimensions_mm"),
            "faces": report.get("faces"),
            "watertight": report.get("watertight"),
            "fits_bed": report.get("fits_bed"),
            "warnings": report.get("warnings") or [],
            "filament_g": report.get("filament_g"),
        },
        "note": f"Mesh {engine} via Photo3D local → STL/3MF pour Bambu Studio.",
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--image", required=True)
    parser.add_argument("--engine", default="hunyuan21")
    parser.add_argument("--outdir", required=True)
    parser.add_argument("--size-mm", type=float, default=80.0)
    parser.add_argument("--bed", default="256,256,260")
    parser.add_argument("--add-base", action="store_true")
    parser.add_argument("--quality", default="standard", choices=("standard", "high"))
    args = parser.parse_args()

    image = Path(args.image)
    outdir = Path(args.outdir)
    bed = [float(x) for x in args.bed.split(",")]
    if len(bed) != 3:
        print(json.dumps({"type": "error", "message": "bed invalide"}), flush=True)
        return 2
    if not image.is_file():
        print(json.dumps({"type": "error", "message": f"Image introuvable: {image}"}), flush=True)
        return 2

    try:
        result = asyncio.run(
            _run(
                image=image,
                engine=args.engine,
                outdir=outdir,
                size_mm=args.size_mm,
                bed_mm=bed,
                add_base=bool(args.add_base),
                quality=args.quality,
            )
        )
        print(json.dumps({"type": "done", "result": result}), flush=True)
        return 0
    except Exception as exc:  # noqa: BLE001
        print(
            json.dumps(
                {
                    "type": "error",
                    "message": str(exc),
                    "trace": traceback.format_exc()[-2000:],
                }
            ),
            flush=True,
        )
        return 1


if __name__ == "__main__":
    # Quand lancé depuis Studio, PYTHONPATH = Photo3D root ; ce fichier est
    # copié/exécuté via -c ou via chemin absolu. Pour -m, on s'attend à être
    # dans le package Studio — le bridge appelle plutôt ce fichier par chemin.
    sys.exit(main())
