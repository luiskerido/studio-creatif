"""Attente Comfy avec progression (WebSocket + repli history)."""

from __future__ import annotations

import json
import threading
import time
from collections.abc import Callable
from typing import Any
from urllib.parse import urlparse

from .comfy_bridge import _get_json, comfy_base_url

ProgressCb = Callable[[dict[str, Any]], None]


def _ws_url(client_id: str) -> str:
    base = comfy_base_url()
    parsed = urlparse(base)
    scheme = "wss" if parsed.scheme == "https" else "ws"
    host = parsed.netloc or "127.0.0.1:8188"
    return f"{scheme}://{host}/ws?clientId={client_id}"


def _phase_from_node(node: str | None) -> str:
    if not node:
        return "finalisation"
    n = str(node).lower()
    if "loader" in n or "clip" in n or "vae" in n or "unet" in n:
        return "chargement modèles"
    if "sampl" in n or "ksampler" in n:
        return "échantillonnage"
    if "decode" in n:
        return "décodage"
    if "video" in n or "save" in n or "create" in n:
        return "encodage vidéo"
    if "upscale" in n:
        return "upscale"
    return "calcul"


def wait_comfy_prompt(
    prompt_id: str,
    client_id: str,
    *,
    timeout_s: float = 300.0,
    on_progress: ProgressCb | None = None,
) -> dict:
    """Attend la fin d’un prompt Comfy ; appelle on_progress({percent, phase, message})."""

    state: dict[str, Any] = {
        "percent": 2,
        "phase": "file d’attente",
        "message": "En file Comfy…",
        "done": False,
        "error": None,
        "entry": None,
    }
    lock = threading.Lock()

    def emit(**kwargs: Any) -> None:
        with lock:
            state.update(kwargs)
            if on_progress:
                on_progress(
                    {
                        "percent": int(state["percent"]),
                        "phase": str(state["phase"]),
                        "message": str(state["message"]),
                    }
                )

    def listen_ws() -> None:
        try:
            import websocket  # type: ignore
        except ImportError:
            return

        url = _ws_url(client_id)

        def on_message(_ws: Any, message: str) -> None:
            try:
                msg = json.loads(message)
            except json.JSONDecodeError:
                return
            mtype = msg.get("type")
            data = msg.get("data") or {}
            if mtype == "progress":
                value = float(data.get("value") or 0)
                maximum = float(data.get("max") or 1) or 1.0
                pct = max(3, min(95, int(100 * value / maximum)))
                emit(
                    percent=pct,
                    phase="échantillonnage",
                    message=f"Étape {int(value)}/{int(maximum)}",
                )
            elif mtype == "executing":
                node = data.get("node")
                if node is None and data.get("prompt_id") in (None, prompt_id):
                    # fin d’exécution côté WS — history confirmera
                    emit(percent=96, phase="finalisation", message="Récupération sortie…")
                else:
                    phase = _phase_from_node(str(node) if node else None)
                    emit(
                        percent=max(int(state["percent"]), 8),
                        phase=phase,
                        message=f"Nœud {node}" if node else phase,
                    )
            elif mtype == "execution_error":
                emit(
                    percent=int(state["percent"]),
                    phase="erreur",
                    message=str(data.get("exception_message") or data)[:200],
                )
            elif mtype == "status":
                exec_info = (data.get("status") or {}).get("exec_info") or {}
                remaining = exec_info.get("queue_remaining")
                if remaining is not None and int(remaining) > 0 and int(state["percent"]) < 5:
                    emit(
                        percent=3,
                        phase="file d’attente",
                        message=f"File Comfy · {remaining} restant(s)",
                    )

        try:
            ws = websocket.WebSocketApp(url, on_message=on_message)
            # run_forever bloque ; on le coupe via close depuis le thread principal
            ws.run_forever(ping_interval=20, ping_timeout=10)
        except Exception:
            return

    ws_thread = threading.Thread(target=listen_ws, name="comfy-ws", daemon=True)
    ws_thread.start()
    emit(percent=2, phase="file d’attente", message="Job envoyé à Comfy…")

    deadline = time.time() + timeout_s
    try:
        while time.time() < deadline:
            try:
                hist = _get_json(f"/history/{prompt_id}", timeout=10.0)
            except Exception:
                time.sleep(0.8)
                continue
            if prompt_id in hist:
                entry = hist[prompt_id]
                emit(percent=100, phase="terminé", message="Terminé")
                return entry
            # Repli sans WS : progression lente estimée
            if int(state["percent"]) < 15:
                emit(
                    percent=min(14, int(state["percent"]) + 1),
                    phase=str(state["phase"]),
                    message=str(state["message"]),
                )
            time.sleep(0.5)
        raise TimeoutError("ComfyUI : délai dépassé en attendant le rendu")
    finally:
        # laisser le thread WS mourir (daemon)
        pass
