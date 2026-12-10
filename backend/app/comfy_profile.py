"""Profil Comfy Desktop pour Studio Créatif (moteur local, pack modèles)."""

from __future__ import annotations

import json
import os
import shutil
from pathlib import Path
from typing import Any

from .comfy_bridge import comfy_base_url, comfy_reachable, comfy_status
from .model_catalog import (
    comfy_models_root,
    detect_ideogram_4_6_files,
    detect_qwen_image_files,
    list_models,
)

_PACK_PATH = Path(__file__).resolve().parents[2] / "comfy" / "studio-pack.json"
_WORKFLOWS_SRC = Path(__file__).resolve().parents[1] / "workflows"


def pack_path() -> Path:
    return _PACK_PATH


def load_pack() -> dict[str, Any]:
    if not _PACK_PATH.is_file():
        return {"name": "Studio Créatif", "engines": [], "error": "studio-pack.json manquant"}
    return json.loads(_PACK_PATH.read_text(encoding="utf-8"))


def _file_exists(subdir: str, name: str) -> bool:
    root = comfy_models_root() / subdir
    if (root / name).is_file():
        return True
    if subdir == "text_encoders":
        return (comfy_models_root() / "clip" / name).is_file()
    if subdir == "clip":
        return (comfy_models_root() / "text_encoders" / name).is_file()
    return False


def _any_alt(subdir: str, names: list[str]) -> str | None:
    for n in names:
        if _file_exists(subdir, n):
            return n
    return None


def _engine_file_status(engine: dict[str, Any]) -> dict[str, Any]:
    missing: list[str] = []
    present: list[str] = []
    for f in engine.get("files") or []:
        sub = f["subdir"]
        candidates = [f["match"], *(f.get("alt") or [])]
        found = _any_alt(sub, candidates)
        if found:
            present.append(f"{sub}/{found}")
        elif f.get("required", True):
            missing.append(f"{sub}/{f['match']}")
    detect = engine.get("detect")
    if detect == "qwen_image":
        q = detect_qwen_image_files()
        ok = bool(q["unet"] and q["clip"] and q["vae"])
        return {
            "id": engine["id"],
            "label": engine.get("label"),
            "ready": ok,
            "present": [f"{k}:{v}" for k, v in q.items() if v],
            "missing": [
                x
                for x, v in (("unet", q["unet"]), ("clip", q["clip"]), ("vae", q["vae"]))
                if not v
            ],
            "source": engine.get("source"),
            "workflow": engine.get("workflow"),
        }
    if detect == "ideogram_4_6":
        ideo = detect_ideogram_4_6_files()
        present_d = [f"{k}:{v}" for k, v in ideo.items() if v]
        missing_d = [
            x
            for x, v in (("unet", ideo["unet"]), ("clip", ideo["clip"]), ("vae", ideo["vae"]))
            if not v
        ]
        return {
            "id": engine["id"],
            "label": engine.get("label"),
            "ready": len(missing_d) == 0,
            "present": present_d,
            "missing": missing_d,
            "source": engine.get("source"),
            "workflow": engine.get("workflow"),
        }
    ready = len(missing) == 0
    return {
        "id": engine["id"],
        "label": engine.get("label"),
        "ready": ready,
        "present": present,
        "missing": missing,
        "source": engine.get("source"),
        "workflow": engine.get("workflow"),
    }


def profile_status() -> dict[str, Any]:
    pack = load_pack()
    cstat = comfy_status()
    engines = [_engine_file_status(e) for e in pack.get("engines") or []]
    ready_ids = [e["id"] for e in engines if e.get("ready")]
    catalog = [m for m in list_models() if m.get("engine") == "comfy"]
    return {
        "ok": bool(cstat.get("reachable")) and bool(ready_ids),
        "pack": pack.get("name"),
        "pack_version": pack.get("version"),
        "principle": pack.get("principle"),
        "comfy_url": comfy_base_url(),
        "comfy_reachable": bool(cstat.get("reachable")),
        "comfy_gpu": cstat.get("gpu"),
        "models_root": str(comfy_models_root()),
        "vram_gb_target": pack.get("vram_gb_target"),
        "prefer_quant": pack.get("prefer_quant"),
        "engines": engines,
        "ready_engine_ids": ready_ids,
        "catalog": [
            {
                "id": m["id"],
                "label": m.get("label"),
                "available": m.get("available"),
                "reason": m.get("reason"),
            }
            for m in catalog
        ],
        "do_not": pack.get("do_not") or [],
        "desktop_recommended": pack.get("desktop") or {},
    }


def comfy_user_workflows_dir() -> Path | None:
    """Dossier workflows utilisateur Comfy Desktop (si install trouvé)."""
    base = (
        Path.home()
        / "AppData"
        / "Local"
        / "Comfy-Desktop"
        / "ComfyUI-Installs"
        / "ComfyUI"
        / "ComfyUI"
        / "user"
        / "default"
        / "workflows"
        / "StudioCreatif"
    )
    return base


def desktop_settings_path() -> Path:
    return Path.home() / "AppData" / "Roaming" / "Comfy Desktop" / "settings.json"


def desktop_installations_path() -> Path:
    return Path.home() / "AppData" / "Roaming" / "Comfy Desktop" / "installations.json"


def apply_desktop_profile(*, dry_run: bool = False) -> dict[str, Any]:
    """Applique télémétrie off, FR, launchArgs VRAM, sync workflows API."""
    pack = load_pack()
    desktop = pack.get("desktop") or {}
    actions: list[str] = []
    errors: list[str] = []

    # 1) settings.json Desktop
    sp = desktop_settings_path()
    if sp.is_file():
        data = json.loads(sp.read_text(encoding="utf-8"))
        wanted = {
            "telemetryEnabled": bool(desktop.get("telemetryEnabled", False)),
            "language": str(desktop.get("language") or "fr"),
        }
        changed = False
        for k, v in wanted.items():
            if data.get(k) != v:
                data[k] = v
                changed = True
                actions.append(f"settings.{k}={v}")
        # s’assurer que modelsDirs pointe bien le Shared
        models = str(comfy_models_root())
        dirs = list(data.get("modelsDirs") or [])
        if models not in dirs:
            dirs = [models] + dirs
            data["modelsDirs"] = dirs
            changed = True
            actions.append("settings.modelsDirs → Shared models")
        if changed and not dry_run:
            bak = sp.with_suffix(".json.bak-studio")
            if not bak.is_file():
                shutil.copy2(sp, bak)
            sp.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    else:
        errors.append(f"Comfy Desktop settings introuvable : {sp}")

    # 2) launchArgs sur l’install standalone locale (pas Cloud)
    ip = desktop_installations_path()
    launch = str(desktop.get("launchArgs") or "--enable-manager --reserve-vram 2")
    if ip.is_file():
        installs = json.loads(ip.read_text(encoding="utf-8"))
        changed_i = False
        for inst in installs:
            if inst.get("sourceId") == "cloud":
                continue
            if inst.get("status") != "installed":
                continue
            if inst.get("launchArgs") != launch:
                inst["launchArgs"] = launch
                changed_i = True
                actions.append(f"install {inst.get('name')}: launchArgs={launch}")
        if changed_i and not dry_run:
            bak = ip.with_suffix(".json.bak-studio")
            if not bak.is_file():
                shutil.copy2(ip, bak)
            ip.write_text(json.dumps(installs, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    else:
        errors.append(f"installations.json introuvable : {ip}")

    # 3) Sync workflows Studio → dossier Comfy
    dest_root = comfy_user_workflows_dir()
    synced: list[str] = []
    if dest_root is not None:
        if not dry_run:
            dest_root.mkdir(parents=True, exist_ok=True)
        for wf in _WORKFLOWS_SRC.glob("*.json"):
            dest = dest_root / wf.name
            if dry_run:
                synced.append(wf.name)
            else:
                shutil.copy2(wf, dest)
                synced.append(wf.name)
        actions.append(f"workflows sync → {dest_root} ({len(synced)} fichiers)")
    else:
        errors.append("Dossier workflows Comfy introuvable")

    return {
        "dry_run": dry_run,
        "actions": actions,
        "synced_workflows": synced,
        "errors": errors,
        "ok": len(errors) == 0,
        "hint": "Relancez Comfy Desktop pour prendre en compte launchArgs / télémétrie.",
    }


def format_profile_report(status: dict[str, Any] | None = None) -> str:
    st = status or profile_status()
    lines = [
        f"# {st.get('pack') or 'Profil Comfy'}",
        f"API : {st.get('comfy_url')} — {'OK' if st.get('comfy_reachable') else 'FERMÉ'}",
        f"Models : {st.get('models_root')}",
        f"VRAM cible : {st.get('vram_gb_target')} Go · quant préférée : {st.get('prefer_quant')}",
        "",
        "## Moteurs",
    ]
    for e in st.get("engines") or []:
        mark = "OK" if e.get("ready") else "MANQUE"
        lines.append(f"- [{mark}] {e.get('label')} ({e.get('id')})")
        for p in e.get("present") or []:
            lines.append(f"    + {p}")
        for m in e.get("missing") or []:
            lines.append(f"    - {m}")
        if e.get("source"):
            lines.append(f"    source: {e['source']}")
    lines.append("")
    lines.append("## Catalogue Studio")
    for c in st.get("catalog") or []:
        avail = "dispo" if c.get("available") else "indispo"
        reason = f" — {c['reason']}" if c.get("reason") else ""
        lines.append(f"- {c.get('label')} [{avail}]{reason}")
    if st.get("do_not"):
        lines.append("")
        lines.append("## Ne pas")
        for d in st["do_not"]:
            lines.append(f"- {d}")
    return "\n".join(lines) + "\n"
