import { useCallback, useMemo, useRef, useState } from "react";
import { WithHelp } from "./HelpPin";
import { useStudio } from "../state/store";

type VecTool = "select" | "rect" | "ellipse" | "pen" | "text";

type VecShape =
  | {
      id: string;
      kind: "rect";
      x: number;
      y: number;
      w: number;
      h: number;
      fill: string;
      stroke: string;
      strokeWidth: number;
    }
  | {
      id: string;
      kind: "ellipse";
      x: number;
      y: number;
      w: number;
      h: number;
      fill: string;
      stroke: string;
      strokeWidth: number;
    }
  | {
      id: string;
      kind: "path";
      points: { x: number; y: number }[];
      fill: string;
      stroke: string;
      strokeWidth: number;
    }
  | {
      id: string;
      kind: "text";
      x: number;
      y: number;
      text: string;
      fill: string;
      fontSize: number;
    };

const TOOLS: { id: VecTool; label: string; help: string }[] = [
  { id: "select", label: "Sélection", help: "Sélectionner une forme (clic)." },
  { id: "rect", label: "Rectangle", help: "Glisser pour dessiner un rectangle." },
  { id: "ellipse", label: "Ellipse", help: "Glisser pour dessiner une ellipse." },
  { id: "pen", label: "Crayon", help: "Cliquer des points ; Entrée ou double-clic pour terminer." },
  { id: "text", label: "Texte", help: "Cliquer pour placer un texte." },
];

function uid() {
  return `v_${Math.random().toString(36).slice(2, 10)}`;
}

function pointsToPath(points: { x: number; y: number }[]) {
  if (!points.length) return "";
  return points
    .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(" ");
}

export function VectorAtelier() {
  const setStatus = useStudio((s) => s.setStatus);
  const [tool, setTool] = useState<VecTool>("rect");
  const [shapes, setShapes] = useState<VecShape[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [fill, setFill] = useState("#e2a336");
  const [stroke, setStroke] = useState("#f2eee6");
  const [strokeWidth, setStrokeWidth] = useState(2);
  const [boardW] = useState(960);
  const [boardH] = useState(640);
  const dragRef = useRef<{
    id: string;
    x0: number;
    y0: number;
  } | null>(null);
  const penPoints = useRef<{ x: number; y: number }[]>([]);
  const [penPreview, setPenPreview] = useState<{ x: number; y: number }[]>([]);
  const svgRef = useRef<SVGSVGElement>(null);

  const selected = useMemo(
    () => shapes.find((s) => s.id === selectedId) ?? null,
    [shapes, selectedId],
  );

  const toLocal = useCallback((e: React.PointerEvent | React.MouseEvent) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    const p = pt.matrixTransform(ctm.inverse());
    return { x: p.x, y: p.y };
  }, []);

  const finishPen = useCallback(() => {
    const pts = penPoints.current;
    if (pts.length >= 2) {
      const id = uid();
      setShapes((prev) => [
        ...prev,
        {
          id,
          kind: "path",
          points: [...pts],
          fill: "none",
          stroke,
          strokeWidth,
        },
      ]);
      setSelectedId(id);
      setStatus("Tracé crayon ajouté");
    }
    penPoints.current = [];
    setPenPreview([]);
  }, [setStatus, stroke, strokeWidth]);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const { x, y } = toLocal(e);
    (e.target as Element).setPointerCapture?.(e.pointerId);

    if (tool === "select") {
      return;
    }
    if (tool === "text") {
      const text = window.prompt("Texte", "Studio");
      if (!text) return;
      const id = uid();
      setShapes((prev) => [
        ...prev,
        { id, kind: "text", x, y, text, fill, fontSize: 28 },
      ]);
      setSelectedId(id);
      setStatus("Texte placé");
      return;
    }
    if (tool === "pen") {
      penPoints.current = [...penPoints.current, { x, y }];
      setPenPreview([...penPoints.current]);
      return;
    }
    const id = uid();
    dragRef.current = { id, x0: x, y0: y };
    if (tool === "rect") {
      setShapes((prev) => [
        ...prev,
        { id, kind: "rect", x, y, w: 1, h: 1, fill, stroke, strokeWidth },
      ]);
    } else if (tool === "ellipse") {
      setShapes((prev) => [
        ...prev,
        { id, kind: "ellipse", x, y, w: 1, h: 1, fill, stroke, strokeWidth },
      ]);
    }
    setSelectedId(id);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    const { x, y } = toLocal(e);
    setShapes((prev) =>
      prev.map((s) => {
        if (s.id !== drag.id || (s.kind !== "rect" && s.kind !== "ellipse")) return s;
        const nx = Math.min(drag.x0, x);
        const ny = Math.min(drag.y0, y);
        const w = Math.abs(x - drag.x0);
        const h = Math.abs(y - drag.y0);
        return { ...s, x: nx, y: ny, w: Math.max(1, w), h: Math.max(1, h) };
      }),
    );
  };

  const onPointerUp = () => {
    dragRef.current = null;
  };

  const onShapeClick = (e: React.MouseEvent, id: string) => {
    if (tool !== "select") return;
    e.stopPropagation();
    setSelectedId(id);
  };

  const removeSelected = () => {
    if (!selectedId) return;
    setShapes((prev) => prev.filter((s) => s.id !== selectedId));
    setSelectedId(null);
    setStatus("Forme supprimée");
  };

  const clearAll = () => {
    setShapes([]);
    setSelectedId(null);
    penPoints.current = [];
    setPenPreview([]);
    setStatus("Plan vecteur vidé");
  };

  const exportSvg = () => {
    const body = shapes
      .map((s) => {
        if (s.kind === "rect") {
          return `<rect x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" fill="${s.fill}" stroke="${s.stroke}" stroke-width="${s.strokeWidth}" />`;
        }
        if (s.kind === "ellipse") {
          return `<ellipse cx="${s.x + s.w / 2}" cy="${s.y + s.h / 2}" rx="${s.w / 2}" ry="${s.h / 2}" fill="${s.fill}" stroke="${s.stroke}" stroke-width="${s.strokeWidth}" />`;
        }
        if (s.kind === "path") {
          return `<path d="${pointsToPath(s.points)}" fill="${s.fill}" stroke="${s.stroke}" stroke-width="${s.strokeWidth}" stroke-linecap="round" stroke-linejoin="round" />`;
        }
        return `<text x="${s.x}" y="${s.y}" fill="${s.fill}" font-size="${s.fontSize}" font-family="Public Sans, sans-serif">${escapeXml(s.text)}</text>`;
      })
      .join("\n  ");
    const svg = `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${boardW}" height="${boardH}" viewBox="0 0 ${boardW} ${boardH}">\n  <rect width="100%" height="100%" fill="#0b0c10"/>\n  ${body}\n</svg>\n`;
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `studio-vecteur-${Date.now()}.svg`;
    a.click();
    URL.revokeObjectURL(url);
    setStatus("SVG exporté");
  };

  return (
    <div className="vector-atelier">
      <aside className="vector-rail" aria-label="Outils vecteur">
        {TOOLS.map((t) => (
          <WithHelp key={t.id} help={t.help}>
            <button
              type="button"
              className={`tool-btn${tool === t.id ? " active" : ""}`}
              onClick={() => {
                if (tool === "pen" && t.id !== "pen") finishPen();
                setTool(t.id);
              }}
            >
              {t.label}
            </button>
          </WithHelp>
        ))}
        {tool === "pen" ? (
          <button type="button" className="btn" onClick={finishPen}>
            Terminer trait
          </button>
        ) : null}
      </aside>

      <div className="vector-stage">
        <svg
          ref={svgRef}
          className="vector-board"
          width="100%"
          height="100%"
          viewBox={`0 0 ${boardW} ${boardH}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onDoubleClick={() => {
            if (tool === "pen") finishPen();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && tool === "pen") finishPen();
            if (e.key === "Delete" || e.key === "Backspace") removeSelected();
          }}
          tabIndex={0}
          role="img"
          aria-label="Plan de dessin SVG"
        >
          <rect x={0} y={0} width={boardW} height={boardH} fill="#0b0c10" />
          <rect
            x={0.5}
            y={0.5}
            width={boardW - 1}
            height={boardH - 1}
            fill="none"
            stroke="#2c3342"
          />
          {shapes.map((s) => {
            const sel = s.id === selectedId;
            if (s.kind === "rect") {
              return (
                <rect
                  key={s.id}
                  x={s.x}
                  y={s.y}
                  width={s.w}
                  height={s.h}
                  fill={s.fill}
                  stroke={sel ? "#e2a336" : s.stroke}
                  strokeWidth={sel ? s.strokeWidth + 1 : s.strokeWidth}
                  onClick={(e) => onShapeClick(e, s.id)}
                />
              );
            }
            if (s.kind === "ellipse") {
              return (
                <ellipse
                  key={s.id}
                  cx={s.x + s.w / 2}
                  cy={s.y + s.h / 2}
                  rx={s.w / 2}
                  ry={s.h / 2}
                  fill={s.fill}
                  stroke={sel ? "#e2a336" : s.stroke}
                  strokeWidth={sel ? s.strokeWidth + 1 : s.strokeWidth}
                  onClick={(e) => onShapeClick(e, s.id)}
                />
              );
            }
            if (s.kind === "path") {
              return (
                <path
                  key={s.id}
                  d={pointsToPath(s.points)}
                  fill={s.fill}
                  stroke={sel ? "#e2a336" : s.stroke}
                  strokeWidth={sel ? s.strokeWidth + 1 : s.strokeWidth}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  onClick={(e) => onShapeClick(e, s.id)}
                />
              );
            }
            return (
              <text
                key={s.id}
                x={s.x}
                y={s.y}
                fill={sel ? "#e2a336" : s.fill}
                fontSize={s.fontSize}
                fontFamily="Public Sans, sans-serif"
                onClick={(e) => onShapeClick(e, s.id)}
              >
                {s.text}
              </text>
            );
          })}
          {penPreview.length > 0 ? (
            <path
              d={pointsToPath(penPreview)}
              fill="none"
              stroke="#e2a336"
              strokeWidth={2}
              strokeDasharray="4 4"
            />
          ) : null}
        </svg>
      </div>

      <aside className="vector-panel" aria-label="Propriétés vecteur">
        <h2>Vecteur</h2>
        <p className="guide">Formes SVG locales — pas de cloud. Export SVG prêt.</p>

        <div className="field">
          <label htmlFor="vecFill">Remplissage</label>
          <input
            id="vecFill"
            type="color"
            value={fill}
            onChange={(e) => setFill(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="vecStroke">Contour</label>
          <input
            id="vecStroke"
            type="color"
            value={stroke}
            onChange={(e) => setStroke(e.target.value)}
          />
        </div>
        <div className="slider-row">
          <span>Épaisseur</span>
          <input
            type="range"
            min={0}
            max={16}
            value={strokeWidth}
            onChange={(e) => setStrokeWidth(Number(e.target.value))}
          />
          <span>{strokeWidth}</span>
        </div>

        {selected ? (
          <p className="meta">Sélection : {selected.kind}</p>
        ) : (
          <p className="meta">{shapes.length} forme(s)</p>
        )}

        <div className="row" style={{ marginTop: 12, gap: 8, flexWrap: "wrap" }}>
          <WithHelp help="Télécharger le dessin en fichier SVG.">
            <button type="button" className="btn btn-primary" onClick={exportSvg}>
              Exporter SVG
            </button>
          </WithHelp>
          <button type="button" className="btn" onClick={removeSelected} disabled={!selectedId}>
            Supprimer
          </button>
          <button type="button" className="btn" onClick={clearAll}>
            Tout vider
          </button>
        </div>

        <p className="guide" style={{ marginTop: 16 }}>
          Pas encore : vectorisation bitmap, PDF. Phase 5.1 — première pierre.
        </p>
      </aside>
    </div>
  );
}

function escapeXml(s: string) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
