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

# Garde-fous mémoire (jobs locaux, pas de file cloud)
_JOB_TTL_S = 30 * 60  # 30 min
_MAX_JOBS = 24
_MAX_RESULT_BYTES = 120 * 1024 * 1024  # 120 Mo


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


def _purge_locked() -> None:
    """À appeler sous _LOCK."""
    now = time.time()
    cutoff = now - _JOB_TTL_S
    dead = [
        jid
        for jid, j in _JOBS.items()
        if j.updated_at < cutoff and j.status in ("done", "error")
    ]
    for jid in dead:
        _JOBS.pop(jid, None)
    # Cap nombre de jobs terminés (garde les plus récents)
    finished = sorted(
        (
            (j.updated_at, jid)
            for jid, j in _JOBS.items()
            if j.status in ("done", "error")
        ),
    )
    overflow = len(_JOBS) - _MAX_JOBS
    if overflow > 0:
        for _, jid in finished[:overflow]:
            _JOBS.pop(jid, None)


def create_job(kind: str) -> StudioJob:
    job = StudioJob(id=str(uuid.uuid4()), kind=kind)
    with _LOCK:
        _JOBS[job.id] = job
        _purge_locked()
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
    if len(data) > _MAX_RESULT_BYTES:
        set_job_error(
            job_id,
            f"Résultat trop volumineux ({len(data) // (1024 * 1024)} Mo, max "
            f"{_MAX_RESULT_BYTES // (1024 * 1024)} Mo).",
        )
        return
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
        _purge_locked()


def clear_job_result(job_id: str) -> None:
    """Libère la RAM après téléchargement du résultat."""
    with _LOCK:
        job = _JOBS.get(job_id)
        if not job:
            return
        job.result_bytes = None
        job.updated_at = time.time()
        _purge_locked()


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
