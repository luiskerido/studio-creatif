"""Vectorisation bitmap locale (numpy + Pillow) — sans cloud."""

from __future__ import annotations

from typing import Any

import numpy as np
from PIL import Image


def vectorize_image(
    img: Image.Image,
    *,
    mode: str = "color",
    detail: float = 0.55,
    max_side: int = 900,
    colors: int = 6,
) -> dict[str, Any]:
    detail = float(np.clip(detail, 0.05, 1.0))
    colors = int(np.clip(colors, 2, 32))
    # Haute définition : plus de pixels pour les petits contours
    if colors >= 10 or detail >= 0.7:
        max_side = max(max_side, 1400)
    if colors >= 16 or detail >= 0.85:
        max_side = max(max_side, 1600)
    work = img.convert("RGBA")
    w0, h0 = work.size
    scale = 1.0
    if max(w0, h0) > max_side:
        scale = max_side / max(w0, h0)
        work = work.resize(
            (max(1, int(w0 * scale)), max(1, int(h0 * scale))),
            Image.Resampling.LANCZOS,
        )
    tw, th = work.size
    arr = np.asarray(work)
    rgb = arr[:, :, :3].astype(np.float32)
    alpha = arr[:, :, 3] if arr.shape[2] == 4 else np.full((th, tw), 255, dtype=np.uint8)
    opaque = alpha >= 16

    paths: list[dict[str, Any]] = []
    # detail 1.0 → epsilon ~0.25 (contours serrés) ; 0.5 → ~3.5
    epsilon = 0.25 + (1.0 - detail) * 6.5
    img_area = float(tw * th)
    area_cut = 0.78 if detail >= 0.75 else 0.55
    min_pixels = 4 if detail >= 0.85 else (8 if detail >= 0.7 else 28)
    min_cover = min_pixels / img_area
    max_cover = 0.9 if detail >= 0.75 else 0.72
    min_contour_pts = 4 if detail >= 0.75 else 8
    max_paths = 900 if detail >= 0.85 else (500 if detail >= 0.7 else 250)

    def emit(contour: list[tuple[float, float]], fill: str) -> None:
        if len(contour) < min_contour_pts:
            return
        simplified = _rdp(contour, epsilon)
        if len(simplified) < 3:
            return
        area = abs(_polygon_area(simplified))
        if area / img_area > area_cut:
            return
        # Trop petit en pixels source
        if area < min_pixels * 0.5:
            return
        xs = [p[0] for p in simplified]
        ys = [p[1] for p in simplified]
        bw = max(xs) - min(xs)
        bh = max(ys) - min(ys)
        if bw / tw > 0.96 and bh / th > 0.96:
            return
        if scale != 1.0:
            simplified = [(x / scale, y / scale) for x, y in simplified]
            area = area / (scale * scale)
        d = _points_to_path(simplified, closed=True)
        paths.append(
            {
                "d": d,
                "fill": fill,
                "stroke": "none",
                "strokeWidth": 0,
                "area": float(area),
            }
        )

    if mode == "bw":
        gray = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
        gray = np.where(~opaque, 255, gray)
        # Sujet = pixels plus sombres que le fond (bord)
        border = _border_gray(gray, opaque)
        thr = float(np.median(border)) if border.size else float(np.median(gray))
        # Si fond clair → sujet sombre ; si fond sombre → sujet clair
        if thr > 127:
            mask = (gray < thr - 8) & opaque
            fill = "#f2eee6"
        else:
            mask = (gray > thr + 8) & opaque
            fill = "#f2eee6"
        for contour in _trace_mask(mask, min_len=min_contour_pts):
            emit(contour, fill)
    else:
        bg_label = _border_background_label(rgb, opaque)
        flat = rgb.reshape(-1, 3)
        sample = flat[opaque.reshape(-1)]
        if sample.size == 0:
            return {
                "width": w0,
                "height": h0,
                "paths": [],
                "meta": {"engine": "local-contour"},
            }
        palette = _quantize_colors(sample, max(2, min(colors, 32)))
        labels = _nearest_palette(rgb, palette)
        skip_i = -1
        if bg_label is not None:
            skip_i = int(((palette - bg_label) ** 2).sum(axis=1).argmin())
        for i, color in enumerate(palette):
            if i == skip_i:
                continue
            mask = (labels == i) & opaque
            pix = int(mask.sum())
            if pix < min_pixels:
                continue
            cover = pix / img_area
            if cover < min_cover or cover > max_cover:
                continue
            hex_fill = _rgb_to_hex(color)
            for contour in _trace_mask(mask, min_len=min_contour_pts):
                emit(contour, hex_fill)

    # Grands plans d’abord ; plafonner pour garder l’UI fluide
    paths.sort(key=lambda p: p.get("area", 0), reverse=True)
    if len(paths) > max_paths:
        paths = paths[:max_paths]

    return {
        "width": w0,
        "height": h0,
        "paths": paths,
        "meta": {
            "engine": "local-contour",
            "mode": mode,
            "detail": detail,
            "pathCount": len(paths),
            "colors": colors,
        },
    }


def _border_gray(gray: np.ndarray, opaque: np.ndarray) -> np.ndarray:
    h, w = gray.shape
    band = max(2, min(h, w) // 40)
    border = np.zeros((h, w), dtype=bool)
    border[:band, :] = True
    border[-band:, :] = True
    border[:, :band] = True
    border[:, -band:] = True
    vals = gray[border & opaque]
    return vals


def _border_background_label(
    rgb: np.ndarray, opaque: np.ndarray
) -> np.ndarray | None:
    h, w, _ = rgb.shape
    band = max(2, min(h, w) // 40)
    border = np.zeros((h, w), dtype=bool)
    border[:band, :] = True
    border[-band:, :] = True
    border[:, :band] = True
    border[:, -band:] = True
    pix = rgb[border & opaque]
    if pix.size == 0:
        return None
    return pix.mean(axis=0)


def _polygon_area(points: list[tuple[float, float]]) -> float:
    if len(points) < 3:
        return 0.0
    x = np.array([p[0] for p in points], dtype=np.float64)
    y = np.array([p[1] for p in points], dtype=np.float64)
    return 0.5 * float(np.dot(x, np.roll(y, -1)) - np.dot(y, np.roll(x, -1)))


def _quantize_colors(samples: np.ndarray, k: int) -> np.ndarray:
    """K-means léger sur un sous-échantillon."""
    rng = np.random.default_rng(42)
    n = samples.shape[0]
    idx = rng.choice(n, size=min(n, 4000), replace=False)
    pts = samples[idx]
    centers = [pts[0]]
    for _ in range(1, k):
        dist = np.min(
            [np.sum((pts - c) ** 2, axis=1) for c in centers],
            axis=0,
        )
        centers.append(pts[int(np.argmax(dist))])
    centers_arr = np.stack(centers).astype(np.float32)
    iters = 12 if k >= 12 else 8
    for _ in range(iters):
        d = ((pts[:, None, :] - centers_arr[None, :, :]) ** 2).sum(axis=2)
        labels = d.argmin(axis=1)
        for i in range(k):
            members = pts[labels == i]
            if len(members):
                centers_arr[i] = members.mean(axis=0)
    return centers_arr


def _nearest_palette(rgb: np.ndarray, palette: np.ndarray) -> np.ndarray:
    h, w, _ = rgb.shape
    flat = rgb.reshape(-1, 3)
    d = ((flat[:, None, :] - palette[None, :, :]) ** 2).sum(axis=2)
    return d.argmin(axis=1).reshape(h, w)


def _rgb_to_hex(c: np.ndarray) -> str:
    r, g, b = [int(np.clip(v, 0, 255)) for v in c]
    return f"#{r:02x}{g:02x}{b:02x}"


def _trace_mask(
    mask: np.ndarray, *, min_len: int = 8
) -> list[list[tuple[float, float]]]:
    """Contours externes via parcours de frontière (Moore)."""
    m = mask.astype(bool)
    h, w = m.shape
    visited = np.zeros_like(m, dtype=bool)
    contours: list[list[tuple[float, float]]] = []
    dirs = [(1, 0), (1, 1), (0, 1), (-1, 1), (-1, 0), (-1, -1), (0, -1), (1, -1)]

    for y in range(h):
        for x in range(w):
            if not m[y, x] or visited[y, x]:
                continue
            if x > 0 and m[y, x - 1]:
                continue
            contour = _moore(m, visited, x, y, dirs)
            if len(contour) >= min_len:
                contours.append(contour)
    return contours


def _moore(
    m: np.ndarray,
    visited: np.ndarray,
    sx: int,
    sy: int,
    dirs: list[tuple[int, int]],
) -> list[tuple[float, float]]:
    h, w = m.shape
    contour: list[tuple[float, float]] = []
    x, y = sx, sy
    back = 4
    start = (sx, sy)
    for _ in range(h * w * 2):
        visited[y, x] = True
        contour.append((x + 0.5, y + 0.5))
        found = False
        for step in range(8):
            di = (back + step) % 8
            nx, ny = x + dirs[di][0], y + dirs[di][1]
            if 0 <= nx < w and 0 <= ny < h and m[ny, nx]:
                back = (di + 4 + 2) % 8
                x, y = nx, ny
                found = True
                break
        if not found:
            break
        if (x, y) == start and len(contour) > 3:
            break
    return contour


def _rdp(points: list[tuple[float, float]], epsilon: float) -> list[tuple[float, float]]:
    if len(points) < 3:
        return points
    stack = [(0, len(points) - 1)]
    keep = np.zeros(len(points), dtype=bool)
    keep[0] = True
    keep[-1] = True
    while stack:
        start, end = stack.pop()
        a = points[start]
        b = points[end]
        max_d = 0.0
        idx = -1
        for i in range(start + 1, end):
            d = _perp_dist(points[i], a, b)
            if d > max_d:
                max_d = d
                idx = i
        if max_d > epsilon and idx >= 0:
            keep[idx] = True
            stack.append((start, idx))
            stack.append((idx, end))
    return [p for p, k in zip(points, keep) if k]


def _perp_dist(
    p: tuple[float, float],
    a: tuple[float, float],
    b: tuple[float, float],
) -> float:
    ax, ay = a
    bx, by = b
    px, py = p
    dx, dy = bx - ax, by - ay
    if dx == 0 and dy == 0:
        return float(np.hypot(px - ax, py - ay))
    t = ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)
    t = max(0.0, min(1.0, t))
    qx, qy = ax + t * dx, ay + t * dy
    return float(np.hypot(px - qx, py - qy))


def _points_to_path(points: list[tuple[float, float]], closed: bool) -> str:
    if not points:
        return ""
    parts = [f"M{points[0][0]:.1f} {points[0][1]:.1f}"]
    for x, y in points[1:]:
        parts.append(f"L{x:.1f} {y:.1f}")
    if closed:
        parts.append("Z")
    return " ".join(parts)
