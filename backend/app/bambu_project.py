"""Construit un .3mf projet Bambu Studio pré-paramétré (X2D + filament + qualité)."""

from __future__ import annotations

import json
import re
import struct
import zipfile
from pathlib import Path
from typing import Any, Literal
from xml.sax.saxutils import escape

FilamentKind = Literal["pla", "petg", "abs", "asa"]

BBL_PROFILES = Path(r"C:\Program Files\Bambu Studio\resources\profiles\BBL")

# Meilleure qualité pratique sur buse 0.4 (X2D).
MACHINE_NAME = "Bambu Lab X2D 0.4 nozzle"
PROCESS_NAME = "0.12mm High Quality @BBL X2D"

FILAMENT_PRESETS: dict[FilamentKind, dict[str, str]] = {
    "pla": {
        "label": "PLA",
        "preset": "Generic PLA @BBL X2D 0.4 nozzle",
        "type": "PLA",
        "note": "Plaque froide / PEI texturé · 0.12 mm High Quality · murs ×3",
    },
    "petg": {
        "label": "PETG",
        "preset": "Generic PETG @BBL X2D 0.4 nozzle",
        "type": "PETG",
        "note": "PEI texturé · séchage recommandé · High Quality 0.12 mm",
    },
    "abs": {
        "label": "ABS",
        "preset": "Generic ABS @BBL X2D 0.4 nozzle",
        "type": "ABS",
        "note": "Enceinte fermée X2D · plateau chaud · High Quality 0.12 mm",
    },
    "asa": {
        "label": "ASA",
        "preset": "Generic ASA @BBL X2D 0.4 nozzle",
        "type": "ASA",
        "note": "Enceinte fermée · UV outdoor · High Quality 0.12 mm",
    },
}

_META_KEYS = {
    "type",
    "name",
    "inherits",
    "from",
    "setting_id",
    "instantiation",
    "include",
    "version",
}


def profiles_available() -> bool:
    return (BBL_PROFILES / "machine" / f"{MACHINE_NAME}.json").is_file()


def filament_catalog() -> list[dict[str, str]]:
    return [
        {"id": k, "label": v["label"], "preset": v["preset"], "note": v["note"]}
        for k, v in FILAMENT_PRESETS.items()
    ]


def _index_presets() -> dict[str, Path]:
    idx: dict[str, Path] = {}
    if not BBL_PROFILES.is_dir():
        return idx
    for sub in ("machine", "filament", "process"):
        folder = BBL_PROFILES / sub
        if not folder.is_dir():
            continue
        for p in folder.glob("*.json"):
            try:
                data = json.loads(p.read_text(encoding="utf-8"))
            except Exception:
                continue
            name = data.get("name")
            if isinstance(name, str) and name:
                idx[name] = p
    return idx


def _flatten_preset(name: str, index: dict[str, Path], stack: set[str] | None = None) -> dict[str, Any]:
    stack = stack or set()
    if name in stack:
        return {}
    path = index.get(name)
    if path is None:
        # essaie nom de fichier exact
        for sub in ("machine", "filament", "process"):
            cand = BBL_PROFILES / sub / f"{name}.json"
            if cand.is_file():
                path = cand
                break
    if path is None or not path.is_file():
        raise FileNotFoundError(f"Preset Bambu introuvable : {name}")
    data = json.loads(path.read_text(encoding="utf-8"))
    stack.add(name)
    parent = data.get("inherits")
    base: dict[str, Any] = {}
    if isinstance(parent, str) and parent:
        try:
            base = _flatten_preset(parent, index, stack)
        except FileNotFoundError:
            base = {}
    for k, v in data.items():
        if k in _META_KEYS:
            continue
        base[k] = v
    base["name"] = data.get("name") or name
    base["type"] = data.get("type")
    base["setting_id"] = data.get("setting_id")
    return base


def _as_list(val: Any) -> list[Any]:
    if isinstance(val, list):
        return val
    return [val]


def build_project_settings(filament: FilamentKind = "pla") -> dict[str, Any]:
    if filament not in FILAMENT_PRESETS:
        raise ValueError(f"Filament inconnu : {filament}")
    index = _index_presets()
    machine = _flatten_preset(MACHINE_NAME, index)
    process = _flatten_preset(PROCESS_NAME, index)
    fil_name = FILAMENT_PRESETS[filament]["preset"]
    fil = _flatten_preset(fil_name, index)

    cfg: dict[str, Any] = {}
    for src in (machine, process):
        for k, v in src.items():
            if k in _META_KEYS or k in ("name", "type", "setting_id"):
                continue
            cfg[k] = v

    # Filament : valeurs en listes (1 slot)
    for k, v in fil.items():
        if k in _META_KEYS or k in ("name", "type", "setting_id"):
            continue
        cfg[k] = _as_list(v)

    # Overrides qualité (murs / remplissage / supports)
    cfg["wall_loops"] = "3"
    cfg["top_shell_layers"] = "6"
    cfg["bottom_shell_layers"] = "4"
    cfg["sparse_infill_density"] = "20%"
    cfg["enable_support"] = "1"
    cfg["support_type"] = "tree(auto)"
    cfg["brim_type"] = "auto_brim"
    cfg["curr_bed_type"] = (
        "Cool Plate" if filament == "pla" else "Textured PEI Plate"
    )

    cfg["printer_settings_id"] = MACHINE_NAME
    cfg["print_settings_id"] = PROCESS_NAME
    cfg["filament_settings_id"] = [fil_name]
    cfg["filament_type"] = [FILAMENT_PRESETS[filament]["type"]]
    cfg["filament_colour"] = ["#E2A336"]
    cfg["from"] = "project"
    cfg["name"] = "Studio Créatif"
    cfg["version"] = "2.0.0.0"
    return cfg


def _parse_stl(path: Path) -> tuple[list[tuple[float, float, float]], list[tuple[int, int, int]]]:
    raw = path.read_bytes()
    # Binary STL if not starting with "solid" as text, or solid with binary length
    if raw[:5].lower() != b"solid" or (len(raw) >= 84 and b"\n" not in raw[:80]):
        return _parse_stl_binary(raw)
    text = raw.decode("utf-8", errors="replace")
    if "facet" not in text.lower():
        # sometimes binary starts with solid
        return _parse_stl_binary(raw)
    return _parse_stl_ascii(text)


def _parse_stl_binary(raw: bytes) -> tuple[list[tuple[float, float, float]], list[tuple[int, int, int]]]:
    if len(raw) < 84:
        raise ValueError("STL binaire trop court")
    n = struct.unpack_from("<I", raw, 80)[0]
    verts: list[tuple[float, float, float]] = []
    faces: list[tuple[int, int, int]] = []
    index: dict[tuple[float, float, float], int] = {}
    off = 84
    for _ in range(n):
        if off + 50 > len(raw):
            break
        # normal 3f + 3 vertices 9f + attr 2
        nums = struct.unpack_from("<12fH", raw, off)
        off += 50
        tri: list[int] = []
        for i in range(3):
            v = (nums[3 + i * 3], nums[4 + i * 3], nums[5 + i * 3])
            # quantize lightly for weld
            key = (round(v[0], 5), round(v[1], 5), round(v[2], 5))
            if key not in index:
                index[key] = len(verts)
                verts.append(key)
            tri.append(index[key])
        faces.append((tri[0], tri[1], tri[2]))
    return verts, faces


def _parse_stl_ascii(text: str) -> tuple[list[tuple[float, float, float]], list[tuple[int, int, int]]]:
    verts: list[tuple[float, float, float]] = []
    faces: list[tuple[int, int, int]] = []
    index: dict[tuple[float, float, float], int] = {}
    cur: list[int] = []
    for line in text.splitlines():
        line = line.strip()
        if line.lower().startswith("vertex"):
            parts = line.split()
            if len(parts) >= 4:
                key = (round(float(parts[1]), 5), round(float(parts[2]), 5), round(float(parts[3]), 5))
                if key not in index:
                    index[key] = len(verts)
                    verts.append(key)
                cur.append(index[key])
                if len(cur) == 3:
                    faces.append((cur[0], cur[1], cur[2]))
                    cur = []
    if not faces:
        raise ValueError("STL ASCII sans facettes")
    return verts, faces


def _parse_obj(path: Path) -> tuple[list[tuple[float, float, float]], list[tuple[int, int, int]]]:
    verts: list[tuple[float, float, float]] = []
    faces: list[tuple[int, int, int]] = []
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        if line.startswith("v "):
            p = line.split()
            if len(p) >= 4:
                verts.append((float(p[1]), float(p[2]), float(p[3])))
        elif line.startswith("f "):
            ids = []
            for tok in line.split()[1:]:
                idx = int(tok.split("/")[0])
                ids.append(idx - 1 if idx > 0 else len(verts) + idx)
            for i in range(1, len(ids) - 1):
                faces.append((ids[0], ids[i], ids[i + 1]))
    if not faces:
        raise ValueError("OBJ sans faces")
    return verts, faces


def _mesh_from_path(path: Path) -> tuple[list[tuple[float, float, float]], list[tuple[int, int, int]]]:
    suf = path.suffix.lower()
    if suf == ".stl":
        return _parse_stl(path)
    if suf == ".obj":
        return _parse_obj(path)
    if suf == ".3mf":
        # extraire premier mesh du 3mf générique
        with zipfile.ZipFile(path, "r") as zf:
            names = [n for n in zf.namelist() if n.endswith(".model") or n.endswith(".stl")]
            if not names:
                raise ValueError("3MF sans modèle")
            # Prefer STL member if any
            stl_mem = next((n for n in names if n.lower().endswith(".stl")), None)
            if stl_mem:
                tmp = path.parent / "_tmp_extract.stl"
                tmp.write_bytes(zf.read(stl_mem))
                try:
                    return _parse_stl(tmp)
                finally:
                    tmp.unlink(missing_ok=True)
            model_xml = zf.read(names[0]).decode("utf-8", errors="replace")
        return _parse_3mf_model_xml(model_xml)
    raise ValueError(f"Format non supporté pour projet Bambu : {suf}")


def _parse_3mf_model_xml(xml: str) -> tuple[list[tuple[float, float, float]], list[tuple[int, int, int]]]:
    verts: list[tuple[float, float, float]] = []
    faces: list[tuple[int, int, int]] = []
    for m in re.finditer(r'<vertex\s+x="([^"]+)"\s+y="([^"]+)"\s+z="([^"]+)"', xml):
        verts.append((float(m.group(1)), float(m.group(2)), float(m.group(3))))
    for m in re.finditer(r'<triangle\s+v1="(\d+)"\s+v2="(\d+)"\s+v3="(\d+)"', xml):
        faces.append((int(m.group(1)), int(m.group(2)), int(m.group(3))))
    if not faces:
        raise ValueError("Modèle 3MF illisible")
    return verts, faces


def _write_3dmodel_xml(verts: list[tuple[float, float, float]], faces: list[tuple[int, int, int]]) -> str:
    lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">',
        '  <metadata name="Application">Studio Créatif</metadata>',
        "  <resources>",
        '    <object id="1" type="model">',
        "      <mesh>",
        "        <vertices>",
    ]
    for x, y, z in verts:
        lines.append(f'          <vertex x="{x:.5f}" y="{y:.5f}" z="{z:.5f}" />')
    lines += ["        </vertices>", "        <triangles>"]
    for a, b, c in faces:
        lines.append(f'          <triangle v1="{a}" v2="{b}" v3="{c}" />')
    lines += [
        "        </triangles>",
        "      </mesh>",
        "    </object>",
        "  </resources>",
        "  <build>",
        '    <item objectid="1" />',
        "  </build>",
        "</model>",
    ]
    return "\n".join(lines)


def _content_types() -> str:
    return """<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
  <Default Extension="config" ContentType="application/json"/>
</Types>
"""


def _rels() -> str:
    return """<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>
"""


def _model_settings() -> str:
    return """<?xml version="1.0" encoding="UTF-8"?>
<config>
  <object id="1" name="studio_creatif">
    <metadata key="name" value="Studio Créatif"/>
  </object>
  <plate>
    <metadata key="plater_id" value="1"/>
    <metadata key="plater_name" value="Plate 1"/>
    <metadata key="locked" value="false"/>
    <model instance_id="0" object_id="1"/>
  </plate>
</config>
"""


def write_bambu_project(
    mesh_path: Path,
    out_path: Path,
    *,
    filament: FilamentKind = "pla",
) -> dict[str, Any]:
    """Écrit un .3mf projet ouvrable dans Bambu Studio avec presets X2D."""
    if not profiles_available():
        raise FileNotFoundError(
            "Profils Bambu Studio introuvables (Program Files\\Bambu Studio\\resources\\profiles\\BBL)."
        )
    verts, faces = _mesh_from_path(mesh_path)
    settings = build_project_settings(filament)
    fil_info = FILAMENT_PRESETS[filament]
    index = _index_presets()

    out_path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(out_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", _content_types())
        zf.writestr("_rels/.rels", _rels())
        zf.writestr("3D/3dmodel.model", _write_3dmodel_xml(verts, faces))
        zf.writestr("Metadata/model_settings.config", _model_settings())
        zf.writestr(
            "Metadata/project_settings.config",
            json.dumps(settings, ensure_ascii=False, indent=4),
        )
        # Presets embarqués pour portabilité
        for dest, name in (
            ("Metadata/machine_settings_1.config", MACHINE_NAME),
            ("Metadata/print_setting_1.config", PROCESS_NAME),
            ("Metadata/filament_settings_1.config", fil_info["preset"]),
        ):
            src = index.get(name)
            if src and src.is_file():
                zf.writestr(dest, src.read_text(encoding="utf-8"))

    return {
        "path": str(out_path),
        "filament": filament,
        "filament_label": fil_info["label"],
        "filament_preset": fil_info["preset"],
        "process": PROCESS_NAME,
        "printer": MACHINE_NAME,
        "note": fil_info["note"],
        "triangles": len(faces),
    }
