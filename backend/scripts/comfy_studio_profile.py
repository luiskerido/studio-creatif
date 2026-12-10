#!/usr/bin/env python3
"""Vérifie / applique le profil Comfy Desktop pour Studio Créatif.

Usage:
  python backend/scripts/comfy_studio_profile.py
  python backend/scripts/comfy_studio_profile.py --apply
  python backend/scripts/comfy_studio_profile.py --apply --dry-run
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

# Permet `python backend/scripts/...` depuis la racine du repo
_ROOT = Path(__file__).resolve().parents[2]
_BACKEND = _ROOT / "backend"
if str(_BACKEND) not in sys.path:
    sys.path.insert(0, str(_BACKEND))

from dotenv import load_dotenv

load_dotenv(_ROOT / ".env")
load_dotenv(_BACKEND / ".env")

from app.comfy_profile import apply_desktop_profile, format_profile_report, profile_status


def main() -> int:
    parser = argparse.ArgumentParser(description="Profil Comfy Studio Créatif")
    parser.add_argument(
        "--apply",
        action="store_true",
        help="Applique télémétrie off, FR, launchArgs VRAM, sync workflows",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Avec --apply : montre les actions sans écrire",
    )
    args = parser.parse_args()

    if args.apply:
        result = apply_desktop_profile(dry_run=args.dry_run)
        print("## Apply" + (" (dry-run)" if args.dry_run else ""))
        for a in result.get("actions") or []:
            print(f"  · {a}")
        for e in result.get("errors") or []:
            print(f"  ! {e}")
        print(f"  → {result.get('hint')}")
        print()

    status = profile_status()
    print(format_profile_report(status))
    # exit 0 si Comfy joignable et au moins Flux prêt, sinon 1
    engines = {e["id"]: e for e in status.get("engines") or []}
    flux_ok = bool(engines.get("comfy-flux3-klein", {}).get("ready"))
    if not status.get("comfy_reachable"):
        print("Conseil : ouvrez Comfy Desktop (API 8188) puis relancez.")
        return 2
    if not flux_ok:
        print("Conseil : installez Flux3 Klein (minimum) via Comfy Manager.")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
