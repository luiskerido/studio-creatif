import { anchorsToPathD } from "./geometry";
import type { VecShape } from "./types";

export function escapeXml(s: string) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function shapeToSvgElement(s: VecShape): string {
  if (s.kind === "rect") {
    const rx = s.rx > 0 ? ` rx="${s.rx}" ry="${s.rx}"` : "";
    return `<rect x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}"${rx} fill="${s.fill}" stroke="${s.stroke}" stroke-width="${s.strokeWidth}" />`;
  }
  if (s.kind === "ellipse") {
    return `<ellipse cx="${s.x + s.w / 2}" cy="${s.y + s.h / 2}" rx="${s.w / 2}" ry="${s.h / 2}" fill="${s.fill}" stroke="${s.stroke}" stroke-width="${s.strokeWidth}" />`;
  }
  if (s.kind === "path") {
    const d = s.overrideD ?? anchorsToPathD(s.anchors, s.closed);
    const rule = s.fillRule ? ` fill-rule="${s.fillRule}"` : "";
    return `<path d="${d}" fill="${s.fill}" stroke="${s.stroke}" stroke-width="${s.strokeWidth}" stroke-linecap="round" stroke-linejoin="round"${rule} />`;
  }
  return `<text x="${s.x}" y="${s.y}" fill="${s.fill}" font-size="${s.fontSize}" font-family="Public Sans, sans-serif">${escapeXml(s.text)}</text>`;
}

export function buildSvgDocument(
  shapes: VecShape[],
  boardW: number,
  boardH: number,
  bg = "#0b0c10",
): string {
  const body = shapes.map(shapeToSvgElement).join("\n  ");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${boardW}" height="${boardH}" viewBox="0 0 ${boardW} ${boardH}">\n  <rect width="100%" height="100%" fill="${bg}"/>\n  ${body}\n</svg>\n`;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function downloadSvg(shapes: VecShape[], boardW: number, boardH: number) {
  const svg = buildSvgDocument(shapes, boardW, boardH);
  downloadBlob(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }), `studio-vecteur-${Date.now()}.svg`);
}

/** PDF vectoriel minimal (paths + rect + ellipse approx + texte). */
export function downloadPdf(shapes: VecShape[], boardW: number, boardH: number) {
  const ops: string[] = ["q", "0.043 0.047 0.063 rg", `0 0 ${boardW} ${boardH} re`, "f"];

  const yFlip = (y: number) => boardH - y;

  const setFill = (hex: string) => {
    const c = hexToRgb01(hex);
    if (!c) return false;
    ops.push(`${c.r} ${c.g} ${c.b} rg`);
    return true;
  };
  const setStroke = (hex: string, width: number) => {
    const c = hexToRgb01(hex);
    if (!c) return;
    ops.push(`${c.r} ${c.g} ${c.b} RG`, `${Math.max(0.1, width)} w`);
  };

  for (const s of shapes) {
    if (s.kind === "rect") {
      setStroke(s.stroke, s.strokeWidth);
      const hasFill = s.fill !== "none" && setFill(s.fill);
      ops.push(`${s.x} ${yFlip(s.y + s.h)} ${s.w} ${s.h} re`);
      ops.push(hasFill && s.strokeWidth > 0 ? "B" : hasFill ? "f" : "S");
    } else if (s.kind === "ellipse") {
      setStroke(s.stroke, s.strokeWidth);
      const hasFill = s.fill !== "none" && setFill(s.fill);
      ellipsePath(ops, s.x + s.w / 2, yFlip(s.y + s.h / 2), s.w / 2, s.h / 2);
      ops.push(hasFill && s.strokeWidth > 0 ? "B" : hasFill ? "f" : "S");
    } else if (s.kind === "path") {
      setStroke(s.stroke, s.strokeWidth);
      const hasFill = s.fill !== "none" && setFill(s.fill);
      pathOps(ops, s, yFlip);
      ops.push(hasFill && s.strokeWidth > 0 ? "B" : hasFill ? "f" : "S");
    } else if (s.kind === "text") {
      const c = hexToRgb01(s.fill) ?? { r: 1, g: 1, b: 1 };
      ops.push("BT", `/F1 ${s.fontSize} Tf`, `${c.r} ${c.g} ${c.b} rg`);
      ops.push(`1 0 0 1 ${s.x} ${yFlip(s.y)} Tm`, `(${pdfEscape(s.text)}) Tj`, "ET");
    }
  }
  ops.push("Q");

  const content = ops.join("\n");
  const objects: string[] = [];
  objects.push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  objects.push("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n");
  objects.push(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${boardW} ${boardH}] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n`,
  );
  objects.push(
    `4 0 obj\n<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`,
  );
  objects.push(
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
  );

  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj;
  }
  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += "0000000000 65535 f \n";
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  downloadBlob(new Blob([pdf], { type: "application/pdf" }), `studio-vecteur-${Date.now()}.pdf`);
}

function hexToRgb01(hex: string): { r: number; g: number; b: number } | null {
  if (!hex || hex === "none") return null;
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return { r: 0.9, g: 0.9, b: 0.9 };
  const n = parseInt(m[1], 16);
  return {
    r: ((n >> 16) & 255) / 255,
    g: ((n >> 8) & 255) / 255,
    b: (n & 255) / 255,
  };
}

function pdfEscape(s: string) {
  return s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

/** Ellipse via 4 cubic Beziers (kappa). */
function ellipsePath(
  ops: string[],
  cx: number,
  cy: number,
  rx: number,
  ry: number,
) {
  const k = 0.5522847498;
  const ox = rx * k;
  const oy = ry * k;
  ops.push(`${cx + rx} ${cy} m`);
  ops.push(`${cx + rx} ${cy + oy} ${cx + ox} ${cy + ry} ${cx} ${cy + ry} c`);
  ops.push(`${cx - ox} ${cy + ry} ${cx - rx} ${cy + oy} ${cx - rx} ${cy} c`);
  ops.push(`${cx - rx} ${cy - oy} ${cx - ox} ${cy - ry} ${cx} ${cy - ry} c`);
  ops.push(`${cx + ox} ${cy - ry} ${cx + rx} ${cy - oy} ${cx + rx} ${cy} c`);
}

function pathOps(
  ops: string[],
  s: Extract<VecShape, { kind: "path" }>,
  yFlip: (y: number) => number,
) {
  const a = s.anchors;
  if (!a.length) return;
  ops.push(`${a[0].p.x} ${yFlip(a[0].p.y)} m`);
  for (let i = 1; i < a.length; i++) {
    const prev = a[i - 1];
    const cur = a[i];
    const c1 = prev.hOut ?? prev.p;
    const c2 = cur.hIn ?? cur.p;
    if (!prev.hOut && !cur.hIn) {
      ops.push(`${cur.p.x} ${yFlip(cur.p.y)} l`);
    } else {
      ops.push(
        `${c1.x} ${yFlip(c1.y)} ${c2.x} ${yFlip(c2.y)} ${cur.p.x} ${yFlip(cur.p.y)} c`,
      );
    }
  }
  if (s.closed && a.length > 2) {
    const last = a[a.length - 1];
    const first = a[0];
    const c1 = last.hOut ?? last.p;
    const c2 = first.hIn ?? first.p;
    if (!last.hOut && !first.hIn) {
      ops.push("h");
    } else {
      ops.push(
        `${c1.x} ${yFlip(c1.y)} ${c2.x} ${yFlip(c2.y)} ${first.p.x} ${yFlip(first.p.y)} c`,
        "h",
      );
    }
  }
}
