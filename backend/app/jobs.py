"""Jobs locaux asynchrones avec progression (un job lourd à la fois)."""

from __future__ import annotations

import base64
import threading
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, Literal

JobStatus = Literal["queued", "running", "done", "error"]


@dataclass
class StudioJob:
    id: str
    kind: str
    status: JobStatus = "queued"
    percent: int = 0
    phase: str = "en attente"
    message: str = ""
    error: str | None = None
    result_bytes: bytes | None = None
    result_media_type: str = "application/octet-stream"
    result_meta: dict[str, Any] = field(default_factory=dict)
    created_at: float = field(default_factory=time.time)
    updated_at: float = field(default_factory=time.time)


_LOCK = threading.Lock()
_JOBS: dict[str, StudioJob] = {}
_WORKER_BUSY = False
_HEAVY = threading.Lock()


def _touch(job: StudioJob, **kwargs: Any) -> None:
    for k, v in kwargs.items():
        setattr(job, k, v)
    job.updated_at = time.time()


def create_job(kind: str) -> StudioJob:
    job = StudioJob(id=str(uuid.uuid4()), kind=kind)
    with _LOCK:
        _JOBS[job.id] = job
        # purge vieux jobs (>2 h)
        cutoff = time.time() - 7200
        dead = [jid for jid, j in _JOBS.items() if j.updated_at < cutoff and j.status in ("done", "error")]
        for jid in dead:
            _JOBS.pop(jid, None)
    return job


def get_job(job_id: str) -> StudioJob | None:
    with _LOCK:
        return _JOBS.get(job_id)


def job_public(job: StudioJob) -> dict[str, Any]:
    return {
        "id": job.id,
        "kind": job.kind,
        "status": job.status,
        "percent": int(job.percent),
        "phase": job.phase,
        "message": job.message,
        "error": job.error,
        "meta": job.result_meta if job.status == "done" else None,
        "has_result": bool(job.result_bytes) and job.status == "done",
    }


def update_progress(
    job_id: str,
    *,
    percent: int | None = None,
    phase: str | None = None,
    message: str | None = None,
    status: JobStatus | None = None,
) -> None:
    with _LOCK:
        job = _JOBS.get(job_id)
        if not job:
            return
        kwargs: dict[str, Any] = {}
        if percent is not None:
            kwargs["percent"] = max(0, min(100, int(percent)))
        if phase is not None:
            kwargs["phase"] = phase
        if message is not None:
            kwargs["message"] = message
        if status is not None:
            kwargs["status"] = status
        _touch(job, **kwargs)


def set_job_result(
    job_id: str,
    data: bytes,
    *,
    media_type: str,
    meta: dict[str, Any],
) -> None:
    with _LOCK:
        job = _JOBS.get(job_id)
        if not job:
            return
        _touch(
            job,
            status="done",
            percent=100,
            phase="terminé",
            message="Terminé",
            result_bytes=data,
            result_media_type=media_type,
            result_meta=meta,
            error=None,
        )


def set_job_error(job_id: str, error: str) -> None:
    with _LOCK:
        job = _JOBS.get(job_id)
        if not job:
            return
        _touch(
            job,
            status="error",
            phase="erreur",
            message=error[:300],
            error=error[:500],
        )


def try_acquire_heavy() -> bool:
    return _HEAVY.acquire(blocking=False)


def release_heavy() -> None:
    if _HEAVY.locked():
        _HEAVY.release()


def start_worker(job_id: str, fn: Callable[[], None]) -> None:
    """Lance fn dans un thread ; fn doit gérer progress/result/error + heavy lock."""

    def run() -> None:
        try:
            fn()
        except Exception as exc:  # noqa: BLE001 — surface au client
            set_job_error(job_id, str(exc))
        finally:
            release_heavy()

    t = threading.Thread(target=run, name=f"studio-job-{job_id[:8]}", daemon=True)
    t.start()


def meta_header(meta: dict[str, Any]) -> str:
    return base64.b64encode(
        __import__("json").dumps(meta, ensure_ascii=False).encode("utf-8")
    ).decode("ascii")
