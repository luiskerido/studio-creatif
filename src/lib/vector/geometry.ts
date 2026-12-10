import type { Anchor, BBox, HandleId, PathShape, Pt, VecShape } from "./types";

export function dist(a: Pt, b: Pt) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

export function uid(prefix = "v") {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

export function anchorsToPathD(anchors: Anchor[], closed: boolean): string {
  if (!anchors.length) return "";
  const parts: string[] = [`M${fmt(anchors[0].p.x)} ${fmt(anchors[0].p.y)}`];
  for (let i = 1; i < anchors.length; i++) {
    const prev = anchors[i - 1];
    const cur = anchors[i];
    const c1 = prev.hOut ?? prev.p;
    const c2 = cur.hIn ?? cur.p;
    if (!prev.hOut && !cur.hIn) {
      parts.push(`L${fmt(cur.p.x)} ${fmt(cur.p.y)}`);
    } else {
      parts.push(
        `C${fmt(c1.x)} ${fmt(c1.y)} ${fmt(c2.x)} ${fmt(c2.y)} ${fmt(cur.p.x)} ${fmt(cur.p.y)}`,
      );
    }
  }
  if (closed && anchors.length > 2) {
    const last = anchors[anchors.length - 1];
    const first = anchors[0];
    const c1 = last.hOut ?? last.p;
    const c2 = first.hIn ?? first.p;
    if (!last.hOut && !first.hIn) {
      parts.push("Z");
    } else {
      parts.push(
        `C${fmt(c1.x)} ${fmt(c1.y)} ${fmt(c2.x)} ${fmt(c2.y)} ${fmt(first.p.x)} ${fmt(first.p.y)} Z`,
      );
    }
  }
  return parts.join(" ");
}

function fmt(n: number) {
  return (Math.round(n * 10) / 10).toFixed(1);
}

export function shapeBounds(s: VecShape): BBox {
  if (s.kind === "rect" || s.kind === "ellipse") {
    return { x: s.x, y: s.y, w: Math.max(1, s.w), h: Math.max(1, s.h) };
  }
  if (s.kind === "text") {
    const w = Math.max(40, s.text.length * s.fontSize * 0.55);
    return { x: s.x, y: s.y - s.fontSize, w, h: s.fontSize * 1.2 };
  }
  return pathBounds(s);
}

function pathBounds(s: PathShape): BBox {
  const pts: Pt[] = [];
  for (const a of s.anchors) {
    pts.push(a.p);
    if (a.hIn) pts.push(a.hIn);
    if (a.hOut) pts.push(a.hOut);
  }
  if (!pts.length) return { x: 0, y: 0, w: 1, h: 1 };
  let minX = pts[0].x;
  let minY = pts[0].y;
  let maxX = pts[0].x;
  let maxY = pts[0].y;
  for (const p of pts) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return {
    x: minX,
    y: minY,
    w: Math.max(1, maxX - minX),
    h: Math.max(1, maxY - minY),
  };
}

export function moveShape(s: VecShape, dx: number, dy: number): VecShape {
  if (s.kind === "rect" || s.kind === "ellipse") {
    return { ...s, x: s.x + dx, y: s.y + dy };
  }
  if (s.kind === "text") {
    return { ...s, x: s.x + dx, y: s.y + dy };
  }
  return {
    ...s,
    anchors: s.anchors.map((a) => ({
      p: { x: a.p.x + dx, y: a.p.y + dy },
      hIn: a.hIn ? { x: a.hIn.x + dx, y: a.hIn.y + dy } : undefined,
      hOut: a.hOut ? { x: a.hOut.x + dx, y: a.hOut.y + dy } : undefined,
    })),
  };
}

export function resizeShape(s: VecShape, box: BBox, from: BBox): VecShape {
  const sx = box.w / from.w;
  const sy = box.h / from.h;
  const map = (p: Pt): Pt => ({
    x: box.x + (p.x - from.x) * sx,
    y: box.y + (p.y - from.y) * sy,
  });
  if (s.kind === "rect" || s.kind === "ellipse") {
    return { ...s, x: box.x, y: box.y, w: box.w, h: box.h };
  }
  if (s.kind === "text") {
    return {
      ...s,
      x: box.x,
      y: box.y + s.fontSize,
      fontSize: Math.max(8, s.fontSize * sy),
    };
  }
  return {
    ...s,
    anchors: s.anchors.map((a) => ({
      p: map(a.p),
      hIn: a.hIn ? map(a.hIn) : undefined,
      hOut: a.hOut ? map(a.hOut) : undefined,
    })),
  };
}

export function applyResizeFromHandle(
  startBox: BBox,
  handle: HandleId,
  cursor: Pt,
  keepAspect: boolean,
): BBox {
  let { x, y, w, h } = startBox;
  const right = x + w;
  const bottom = y + h;
  let nx = x;
  let ny = y;
  let nr = right;
  let nb = bottom;

  if (handle.includes("w")) nx = cursor.x;
  if (handle.includes("e")) nr = cursor.x;
  if (handle.includes("n")) ny = cursor.y;
  if (handle.includes("s")) nb = cursor.y;

  if (keepAspect && startBox.w > 0 && startBox.h > 0) {
    const ratio = startBox.w / startBox.h;
    const dw = Math.abs(nr - nx);
    const dh = Math.abs(nb - ny);
    if (dw / ratio > dh) {
      const targetH = dw / ratio;
      if (handle.includes("n")) ny = nb - targetH;
      else nb = ny + targetH;
    } else {
      const targetW = dh * ratio;
      if (handle.includes("w")) nx = nr - targetW;
      else nr = nx + targetW;
    }
  }

  x = Math.min(nx, nr);
  y = Math.min(ny, nb);
  w = Math.max(1, Math.abs(nr - nx));
  h = Math.max(1, Math.abs(nb - ny));
  return { x, y, w, h };
}

export function handlePositions(box: BBox): Record<HandleId, Pt> {
  const { x, y, w, h } = box;
  const cx = x + w / 2;
  const cy = y + h / 2;
  return {
    nw: { x, y },
    n: { x: cx, y },
    ne: { x: x + w, y },
    e: { x: x + w, y: cy },
    se: { x: x + w, y: y + h },
    s: { x: cx, y: y + h },
    sw: { x, y: y + h },
    w: { x, y: cy },
  };
}

export function alignShapes(
  shapes: VecShape[],
  ids: string[],
  mode:
    | "left"
    | "center"
    | "right"
    | "top"
    | "middle"
    | "bottom"
    | "board-center",
  board: { w: number; h: number },
): VecShape[] {
  const selected = shapes.filter((s) => ids.includes(s.id));
  if (!selected.length) return shapes;
  const boxes = selected.map(shapeBounds);
  const union = boxes.reduce(
    (acc, b) => ({
      x: Math.min(acc.x, b.x),
      y: Math.min(acc.y, b.y),
      r: Math.max(acc.r, b.x + b.w),
      b: Math.max(acc.b, b.y + b.h),
    }),
    {
      x: boxes[0].x,
      y: boxes[0].y,
      r: boxes[0].x + boxes[0].w,
      b: boxes[0].y + boxes[0].h,
    },
  );

  return shapes.map((s) => {
    if (!ids.includes(s.id)) return s;
    const box = shapeBounds(s);
    let dx = 0;
    let dy = 0;
    switch (mode) {
      case "left":
        dx = union.x - box.x;
        break;
      case "center":
        dx = (union.x + union.r) / 2 - (box.x + box.w / 2);
        break;
      case "right":
        dx = union.r - (box.x + box.w);
        break;
      case "top":
        dy = union.y - box.y;
        break;
      case "middle":
        dy = (union.y + union.b) / 2 - (box.y + box.h / 2);
        break;
      case "bottom":
        dy = union.b - (box.y + box.h);
        break;
      case "board-center":
        dx = board.w / 2 - (box.x + box.w / 2);
        dy = board.h / 2 - (box.y + box.h / 2);
        break;
    }
    return moveShape(s, dx, dy);
  });
}

export function updateAnchor(
  shape: PathShape,
  index: number,
  patch: Partial<Anchor>,
  mirrorHandles: boolean,
): PathShape {
  const anchors = shape.anchors.map((a, i) => {
    if (i !== index) return a;
    const next: Anchor = { ...a, ...patch };
    if (mirrorHandles && patch.hOut) {
      const dx = patch.hOut.x - a.p.x;
      const dy = patch.hOut.y - a.p.y;
      next.hIn = { x: a.p.x - dx, y: a.p.y - dy };
    }
    if (mirrorHandles && patch.hIn) {
      const dx = patch.hIn.x - a.p.x;
      const dy = patch.hIn.y - a.p.y;
      next.hOut = { x: a.p.x - dx, y: a.p.y - dy };
    }
    if (patch.p) {
      const dx = patch.p.x - a.p.x;
      const dy = patch.p.y - a.p.y;
      next.p = patch.p;
      if (a.hIn) next.hIn = { x: a.hIn.x + dx, y: a.hIn.y + dy };
      if (a.hOut) next.hOut = { x: a.hOut.x + dx, y: a.hOut.y + dy };
      if (patch.hIn) next.hIn = patch.hIn;
      if (patch.hOut) next.hOut = patch.hOut;
    }
    return next;
  });
  return { ...shape, anchors };
}

/** Parse simple SVG path (M/L/C/Z) → anchors. */
export function pathDToAnchors(d: string): { anchors: Anchor[]; closed: boolean } {
  const tokens = d.match(/[MmLlCcZz]|-?\d*\.?\d+(?:e[-+]?\d+)?/g) ?? [];
  const anchors: Anchor[] = [];
  let closed = false;
  let i = 0;
  let cur: Pt = { x: 0, y: 0 };
  let start: Pt = { x: 0, y: 0 };
  let lastOut: Pt | undefined;

  const readNum = () => Number(tokens[i++]);

  while (i < tokens.length) {
    const cmd = tokens[i++];
    if (cmd === "M" || cmd === "m") {
      const rel = cmd === "m";
      const x = readNum();
      const y = readNum();
      cur = rel ? { x: cur.x + x, y: cur.y + y } : { x, y };
      start = { ...cur };
      anchors.push({ p: { ...cur } });
      lastOut = undefined;
    } else if (cmd === "L" || cmd === "l") {
      const rel = cmd === "l";
      const x = readNum();
      const y = readNum();
      cur = rel ? { x: cur.x + x, y: cur.y + y } : { x, y };
      anchors.push({ p: { ...cur } });
      lastOut = undefined;
    } else if (cmd === "C" || cmd === "c") {
      const rel = cmd === "c";
      const x1 = readNum();
      const y1 = readNum();
      const x2 = readNum();
      const y2 = readNum();
      const x = readNum();
      const y = readNum();
      const c1 = rel ? { x: cur.x + x1, y: cur.y + y1 } : { x: x1, y: y1 };
      const c2 = rel ? { x: cur.x + x2, y: cur.y + y2 } : { x: x2, y: y2 };
      const end = rel ? { x: cur.x + x, y: cur.y + y } : { x, y };
      if (anchors.length) {
        const prev = anchors[anchors.length - 1];
        anchors[anchors.length - 1] = { ...prev, hOut: c1 };
      }
      anchors.push({ p: end, hIn: c2 });
      cur = end;
      lastOut = undefined;
    } else if (cmd === "Z" || cmd === "z") {
      closed = true;
      cur = { ...start };
    } else {
      // numeric leftover — ignore safely
      i -= 1;
      break;
    }
  }
  void lastOut;
  return { anchors, closed };
}
