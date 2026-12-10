import { anchorsToPathD, uid } from "./geometry";
import type { Anchor, EllipseShape, PathShape, Pt, RectShape, VecShape } from "./types";

export function withMeta(
  kind: VecShape["kind"],
  index: number,
): Pick<VecShape, "name" | "visible" | "locked"> {
  const labels: Record<VecShape["kind"], string> = {
    rect: "Rectangle",
    ellipse: "Ellipse",
    path: "Tracé",
    text: "Texte",
  };
  return {
    name: `${labels[kind]} ${index}`,
    visible: true,
    locked: false,
  };
}

export function snapPoint(p: Pt, grid: number, enabled: boolean): Pt {
  if (!enabled || grid <= 0) return p;
  return {
    x: Math.round(p.x / grid) * grid,
    y: Math.round(p.y / grid) * grid,
  };
}

export function duplicateShape(s: VecShape, offset = 16): VecShape {
  const id = uid();
  const name = `${s.name} copie`;
  if (s.kind === "rect" || s.kind === "ellipse") {
    return { ...s, id, name, x: s.x + offset, y: s.y + offset };
  }
  if (s.kind === "text") {
    return { ...s, id, name, x: s.x + offset, y: s.y + offset };
  }
  return {
    ...s,
    id,
    name,
    anchors: s.anchors.map((a) => ({
      p: { x: a.p.x + offset, y: a.p.y + offset },
      hIn: a.hIn ? { x: a.hIn.x + offset, y: a.hIn.y + offset } : undefined,
      hOut: a.hOut ? { x: a.hOut.x + offset, y: a.hOut.y + offset } : undefined,
    })),
  };
}

export function mirrorShape(s: VecShape, axis: "h" | "v", board: { w: number; h: number }): VecShape {
  const cx = board.w / 2;
  const cy = board.h / 2;
  const map = (p: Pt): Pt =>
    axis === "h" ? { x: 2 * cx - p.x, y: p.y } : { x: p.x, y: 2 * cy - p.y };

  if (s.kind === "rect" || s.kind === "ellipse") {
    if (axis === "h") return { ...s, x: 2 * cx - s.x - s.w };
    return { ...s, y: 2 * cy - s.y - s.h };
  }
  if (s.kind === "text") {
    return { ...s, x: map({ x: s.x, y: s.y }).x, y: map({ x: s.x, y: s.y }).y };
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

export function convertToPath(s: VecShape): PathShape | null {
  if (s.kind === "path") return s;
  if (s.kind === "text") return null;

  let anchors: Anchor[] = [];
  if (s.kind === "rect") {
    anchors = rectToAnchors(s);
  } else if (s.kind === "ellipse") {
    anchors = ellipseToAnchors(s);
  }
  return {
    id: s.id,
    name: s.name,
    visible: s.visible,
    locked: s.locked,
    kind: "path",
    anchors,
    closed: true,
    fill: s.fill,
    stroke: s.stroke,
    strokeWidth: s.strokeWidth,
  };
}

function rectToAnchors(s: RectShape): Anchor[] {
  const { x, y, w, h, rx } = s;
  const r = Math.max(0, Math.min(rx, w / 2, h / 2));
  if (r <= 0.5) {
    return [
      { p: { x, y } },
      { p: { x: x + w, y } },
      { p: { x: x + w, y: y + h } },
      { p: { x, y: y + h } },
    ];
  }
  // coins arrondis approx quart-cercle
  const k = 0.5522847498;
  const pts: Anchor[] = [];
  const pushCorner = (cx: number, cy: number, sx: number, sy: number) => {
    // from horizontal to vertical around corner center
    const start = { x: cx - sx * r, y: cy - sy * r + sy * r }; // simplify below
    void start;
    pts.push({
      p: { x: cx - sx * r, y: cy },
      hOut: { x: cx - sx * r + sx * r * k, y: cy },
    });
    pts.push({
      p: { x: cx, y: cy + sy * r },
      hIn: { x: cx, y: cy + sy * r - sy * r * k },
    });
  };
  // Simpler: 4 corners as cubic pairs — use 8 anchors
  const corners: [number, number, number, number][] = [
    [x + r, y, 1, 0], // top-left going right-ish — rewrite cleanly
  ];
  void corners;
  void pushCorner;

  const tl = { x: x + r, y };
  const tr = { x: x + w - r, y };
  const rt = { x: x + w, y: y + r };
  const rb = { x: x + w, y: y + h - r };
  const br = { x: x + w - r, y: y + h };
  const bl = { x: x + r, y: y + h };
  const lb = { x, y: y + h - r };
  const lt = { x, y: y + r };
  const o = r * k;

  return [
    { p: tl, hIn: { x: tl.x - o, y: tl.y }, hOut: { x: tl.x + o, y: tl.y } },
    { p: tr, hIn: { x: tr.x - o, y: tr.y }, hOut: { x: tr.x + o, y: tr.y } },
    { p: rt, hIn: { x: rt.x, y: rt.y - o }, hOut: { x: rt.x, y: rt.y + o } },
    { p: rb, hIn: { x: rb.x, y: rb.y - o }, hOut: { x: rb.x, y: rb.y + o } },
    { p: br, hIn: { x: br.x + o, y: br.y }, hOut: { x: br.x - o, y: br.y } },
    { p: bl, hIn: { x: bl.x + o, y: bl.y }, hOut: { x: bl.x - o, y: bl.y } },
    { p: lb, hIn: { x: lb.x, y: lb.y + o }, hOut: { x: lb.x, y: lb.y - o } },
    { p: lt, hIn: { x: lt.x, y: lt.y + o }, hOut: { x: lt.x, y: lt.y - o } },
  ];
}

function ellipseToAnchors(s: EllipseShape): Anchor[] {
  const cx = s.x + s.w / 2;
  const cy = s.y + s.h / 2;
  const rx = s.w / 2;
  const ry = s.h / 2;
  const k = 0.5522847498;
  const ox = rx * k;
  const oy = ry * k;
  return [
    { p: { x: cx + rx, y: cy }, hIn: { x: cx + rx, y: cy - oy }, hOut: { x: cx + rx, y: cy + oy } },
    { p: { x: cx, y: cy + ry }, hIn: { x: cx + ox, y: cy + ry }, hOut: { x: cx - ox, y: cy + ry } },
    { p: { x: cx - rx, y: cy }, hIn: { x: cx - rx, y: cy + oy }, hOut: { x: cx - rx, y: cy - oy } },
    { p: { x: cx, y: cy - ry }, hIn: { x: cx - ox, y: cy - ry }, hOut: { x: cx + ox, y: cy - ry } },
  ];
}

/** Soustraction visuelle evenodd : A moins B (chemins fermés). */
export function subtractPaths(a: PathShape, b: PathShape): PathShape {
  const dA = a.overrideD ?? anchorsToPathD(a.anchors, true);
  const dB = b.overrideD ?? anchorsToPathD(b.anchors, true);
  return {
    ...a,
    id: uid(),
    name: `${a.name} − ${b.name}`,
    anchors: a.anchors,
    closed: true,
    overrideD: `${dA} ${dB}`,
    fillRule: "evenodd",
    fill: a.fill,
    stroke: a.stroke,
    strokeWidth: a.strokeWidth,
  };
}

/** Union visuelle : deux chemins, même remplissage (composé). */
export function unionPaths(a: PathShape, b: PathShape): PathShape {
  const dA = a.overrideD ?? anchorsToPathD(a.anchors, true);
  const dB = b.overrideD ?? anchorsToPathD(b.anchors, true);
  return {
    ...a,
    id: uid(),
    name: `${a.name} + ${b.name}`,
    anchors: [...a.anchors, ...b.anchors],
    closed: true,
    overrideD: `${dA} ${dB}`,
    fillRule: "nonzero",
    fill: a.fill,
    stroke: a.stroke,
    strokeWidth: a.strokeWidth,
  };
}

export {
  AI_VECTOR_STYLES,
  AI_VECTOR_STYLE_LIST,
  aiStyleGroups,
} from "./styles";
export type { AiVectorStyleDef, AiVectorStyleId } from "./styles";
