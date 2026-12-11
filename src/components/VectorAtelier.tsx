import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchModels, generateImage, vectorizeImage } from "../lib/api";
import { downloadPdf, downloadSvg } from "../lib/vector/export";
import {
  alignShapes,
  anchorsToPathD,
  applyResizeFromHandle,
  dist,
  handlePositions,
  moveShape,
  pathDToAnchors,
  resizeShape,
  shapeBounds,
  uid,
  updateAnchor,
} from "../lib/vector/geometry";
import {
  AI_VECTOR_STYLES,
  aiStyleGroups,
  convertToPath,
  duplicateShape,
  mirrorShape,
  snapPoint,
  subtractPaths,
  unionPaths,
  withMeta,
} from "../lib/vector/ops";
import type {
  AiVectorStyle,
  Anchor,
  BBox,
  HandleId,
  PathShape,
  Pt,
  VecShape,
  VecTool,
} from "../lib/vector/types";
import { useStudio } from "../state/store";
import { WithHelp } from "./HelpPin";

const BOARD_W = 960;
const BOARD_H = 640;
const CLOSE_THRESH = 12;
const GRID = 16;

const TOOLS: { id: VecTool; label: string; glyph: string; help: string }[] = [
  { id: "select", label: "Sélect.", glyph: "↝", help: "Déplacer, redimensionner, éditer les ancres." },
  { id: "rect", label: "Rect.", glyph: "▢", help: "Glisser pour dessiner (arrondi dans Éditer)." },
  { id: "ellipse", label: "Ellipse", glyph: "◯", help: "Glisser pour dessiner une ellipse." },
  { id: "line", label: "Ligne", glyph: "/", help: "Glisser pour tracer une ligne." },
  {
    id: "polygon",
    label: "Poly.",
    glyph: "⬠",
    help: "Cliquer les sommets ; double-clic ou Entrée pour fermer.",
  },
  {
    id: "pen",
    label: "Plume",
    glyph: "✎",
    help: "Clic = coin ; glisser = Bézier ; recliquer le départ pour fermer.",
  },
  { id: "text", label: "Texte", glyph: "T", help: "Cliquer pour placer un texte." },
];

type VecPanelTab = "generate" | "edit" | "layers" | "export";
const VEC_TABS: { id: VecPanelTab; label: string }[] = [
  { id: "generate", label: "Générer" },
  { id: "edit", label: "Éditer" },
  { id: "layers", label: "Calques" },
  { id: "export", label: "Export" },
];

type DragState =
  | { kind: "create"; id: string; x0: number; y0: number; tool: "rect" | "ellipse" | "line" }
  | { kind: "move"; id: string; x0: number; y0: number; snapshot: VecShape }
  | { kind: "resize"; id: string; handle: HandleId; startBox: BBox; snapshot: VecShape }
  | { kind: "pen-handle"; index: number }
  | { kind: "edit-anchor"; id: string; index: number; part: "p" | "hIn" | "hOut" };

function pathD(s: PathShape) {
  return s.overrideD ?? anchorsToPathD(s.anchors, s.closed);
}

export function VectorAtelier() {
  const setStatus = useStudio((s) => s.setStatus);
  const modelId = useStudio((s) => s.modelId);
  const setModelId = useStudio((s) => s.setModelId);

  const [tool, setTool] = useState<VecTool>("select");
  const [shapes, setShapes] = useState<VecShape[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [fill, setFill] = useState("#e2a336");
  const [stroke, setStroke] = useState("#f2eee6");
  const [strokeWidth, setStrokeWidth] = useState(2);
  const [cornerRx, setCornerRx] = useState(0);
  const [snap, setSnap] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [traceMode, setTraceMode] = useState<"color" | "bw">("color");
  const [traceDetail, setTraceDetail] = useState(0.82);
  const [traceColors, setTraceColors] = useState(16);
  const [maxDetail, setMaxDetail] = useState(true);
  const [busy, setBusy] = useState(false);
  const [boolBaseId, setBoolBaseId] = useState<string | null>(null);

  const [panelTab, setPanelTab] = useState<VecPanelTab>("generate");
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiStyle, setAiStyle] = useState<AiVectorStyle>("corel-gallery-90s");
  const [aiPreview, setAiPreview] = useState<string | null>(null);
  const [modelOptions, setModelOptions] = useState<
    { id: string; label: string; available?: boolean; hint?: string }[]
  >([]);

  const history = useRef<VecShape[][]>([[]]);
  const histIndex = useRef(0);
  const dragRef = useRef<DragState | null>(null);
  const penDraft = useRef<Anchor[]>([]);
  const [penPreview, setPenPreview] = useState<Anchor[]>([]);
  const polyDraft = useRef<Pt[]>([]);
  const [polyPreview, setPolyPreview] = useState<Pt[]>([]);
  const svgRef = useRef<SVGSVGElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const selected = useMemo(
    () => shapes.find((s) => s.id === selectedId) ?? null,
    [shapes, selectedId],
  );

  useEffect(() => {
    void fetchModels()
      .then((r) => setModelOptions(r.models))
      .catch(() => setModelOptions([]));
  }, []);

  const commit = useCallback(
    (next: VecShape[] | ((prev: VecShape[]) => VecShape[]), status?: string) => {
      setShapes((prev) => {
        const resolved = typeof next === "function" ? next(prev) : next;
        const trimmed = history.current.slice(0, histIndex.current + 1);
        trimmed.push(structuredClone(resolved));
        if (trimmed.length > 60) trimmed.shift();
        history.current = trimmed;
        histIndex.current = trimmed.length - 1;
        return resolved;
      });
      if (status) setStatus(status);
    },
    [setStatus],
  );

  const undo = () => {
    if (histIndex.current <= 0) return;
    histIndex.current -= 1;
    setShapes(structuredClone(history.current[histIndex.current]));
    setStatus("Annulé");
  };

  const redo = () => {
    if (histIndex.current >= history.current.length - 1) return;
    histIndex.current += 1;
    setShapes(structuredClone(history.current[histIndex.current]));
    setStatus("Rétabli");
  };

  const snapPt = useCallback(
    (p: Pt) => snapPoint(p, GRID, snap && tool !== "pen"),
    [snap, tool],
  );

  const toLocal = useCallback((e: React.PointerEvent | React.MouseEvent): Pt => {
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

  const finishPenFixed = useCallback(
    (closed = false) => {
      const anchors = penDraft.current;
      if (anchors.length >= 2) {
        const id = uid();
        const meta = withMeta("path", shapes.length + 1);
        commit(
          (prev) => [
            ...prev,
            {
              id,
              ...meta,
              kind: "path",
              anchors: [...anchors],
              closed,
              fill: closed ? fill : "none",
              stroke,
              strokeWidth,
            },
          ],
          closed ? "Forme fermée" : "Tracé plume ajouté",
        );
        setSelectedId(id);
      }
      penDraft.current = [];
      setPenPreview([]);
    },
    [commit, fill, shapes.length, stroke, strokeWidth],
  );

  const finishPolygon = useCallback(() => {
    const pts = polyDraft.current;
    if (pts.length >= 3) {
      const id = uid();
      const meta = withMeta("path", shapes.length + 1);
      commit(
        (prev) => [
          ...prev,
          {
            id,
            ...meta,
            kind: "path",
            anchors: pts.map((p) => ({ p })),
            closed: true,
            fill,
            stroke,
            strokeWidth,
          },
        ],
        "Polygone ajouté",
      );
      setSelectedId(id);
    }
    polyDraft.current = [];
    setPolyPreview([]);
  }, [commit, fill, shapes.length, stroke, strokeWidth]);

  const cancelDrafts = () => {
    penDraft.current = [];
    setPenPreview([]);
    polyDraft.current = [];
    setPolyPreview([]);
    dragRef.current = null;
  };

  const patchSelected = (patch: Partial<VecShape>) => {
    if (!selectedId) return;
    commit((prev) =>
      prev.map((s) => {
        if (s.id !== selectedId || s.locked) return s;
        return { ...s, ...patch } as VecShape;
      }),
    );
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    let { x, y } = snapPt(toLocal(e));
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);

    if (tool === "text") {
      const text = window.prompt("Texte", "Studio");
      if (!text) return;
      const id = uid();
      const meta = withMeta("text", shapes.length + 1);
      commit(
        (prev) => [...prev, { id, ...meta, kind: "text", x, y, text, fill, fontSize: 28 }],
        "Texte placé",
      );
      setSelectedId(id);
      return;
    }

    if (tool === "pen") {
      const draft = penDraft.current;
      if (draft.length >= 3 && dist({ x, y }, draft[0].p) < CLOSE_THRESH) {
        finishPenFixed(true);
        return;
      }
      penDraft.current = [...draft, { p: { x, y } }];
      setPenPreview([...penDraft.current]);
      dragRef.current = { kind: "pen-handle", index: penDraft.current.length - 1 };
      return;
    }

    if (tool === "polygon") {
      const draft = polyDraft.current;
      if (draft.length >= 3 && dist({ x, y }, draft[0]) < CLOSE_THRESH) {
        finishPolygon();
        return;
      }
      polyDraft.current = [...draft, { x, y }];
      setPolyPreview([...polyDraft.current]);
      return;
    }

    if (tool === "select") {
      if (
        (e.target as Element) === svgRef.current ||
        (e.target as Element).getAttribute("data-bg")
      ) {
        setSelectedId(null);
      }
      return;
    }

    const id = uid();
    const meta = withMeta(tool === "line" ? "path" : tool, shapes.length + 1);
    if (tool === "rect" || tool === "ellipse") {
      dragRef.current = { kind: "create", id, x0: x, y0: y, tool };
      const shape: VecShape =
        tool === "rect"
          ? {
              id,
              ...meta,
              kind: "rect",
              x,
              y,
              w: 1,
              h: 1,
              rx: cornerRx,
              fill,
              stroke,
              strokeWidth,
            }
          : {
              id,
              ...meta,
              kind: "ellipse",
              x,
              y,
              w: 1,
              h: 1,
              fill,
              stroke,
              strokeWidth,
            };
      setShapes((prev) => [...prev, shape]);
      setSelectedId(id);
      return;
    }
    if (tool === "line") {
      dragRef.current = { kind: "create", id, x0: x, y0: y, tool: "line" };
      setShapes((prev) => [
        ...prev,
        {
          id,
          ...withMeta("path", shapes.length + 1),
          kind: "path",
          anchors: [{ p: { x, y } }, { p: { x: x + 1, y: y + 1 } }],
          closed: false,
          fill: "none",
          stroke,
          strokeWidth,
        },
      ]);
      setSelectedId(id);
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    const cursor = snapPt(toLocal(e));

    if (drag.kind === "pen-handle") {
      const anchors = [...penDraft.current];
      const a = anchors[drag.index];
      if (!a) return;
      const hOut = { ...cursor };
      const dx = hOut.x - a.p.x;
      const dy = hOut.y - a.p.y;
      anchors[drag.index] = {
        ...a,
        hOut,
        hIn: { x: a.p.x - dx, y: a.p.y - dy },
      };
      penDraft.current = anchors;
      setPenPreview(anchors);
      return;
    }

    if (drag.kind === "create") {
      setShapes((prev) =>
        prev.map((s) => {
          if (s.id !== drag.id) return s;
          if (drag.tool === "line" && s.kind === "path") {
            return { ...s, anchors: [s.anchors[0], { p: cursor }] };
          }
          if (s.kind !== "rect" && s.kind !== "ellipse") return s;
          return {
            ...s,
            x: Math.min(drag.x0, cursor.x),
            y: Math.min(drag.y0, cursor.y),
            w: Math.max(1, Math.abs(cursor.x - drag.x0)),
            h: Math.max(1, Math.abs(cursor.y - drag.y0)),
          };
        }),
      );
      return;
    }

    if (drag.kind === "move") {
      const dx = cursor.x - drag.x0;
      const dy = cursor.y - drag.y0;
      setShapes((prev) =>
        prev.map((s) => (s.id === drag.id ? moveShape(drag.snapshot, dx, dy) : s)),
      );
      return;
    }

    if (drag.kind === "resize") {
      const box = applyResizeFromHandle(drag.startBox, drag.handle, cursor, e.shiftKey);
      setShapes((prev) =>
        prev.map((s) =>
          s.id === drag.id ? resizeShape(drag.snapshot, box, drag.startBox) : s,
        ),
      );
      return;
    }

    if (drag.kind === "edit-anchor") {
      setShapes((prev) =>
        prev.map((s) => {
          if (s.id !== drag.id || s.kind !== "path" || s.locked) return s;
          if (drag.part === "p") return updateAnchor(s, drag.index, { p: cursor }, false);
          if (drag.part === "hOut")
            return updateAnchor(s, drag.index, { hOut: cursor }, !e.altKey);
          return updateAnchor(s, drag.index, { hIn: cursor }, !e.altKey);
        }),
      );
    }
  };

  const onPointerUp = () => {
    const kind = dragRef.current?.kind;
    dragRef.current = null;
    if (
      kind === "create" ||
      kind === "move" ||
      kind === "resize" ||
      kind === "edit-anchor"
    ) {
      setShapes((prev) => {
        const trimmed = history.current.slice(0, histIndex.current + 1);
        trimmed.push(structuredClone(prev));
        if (trimmed.length > 60) trimmed.shift();
        history.current = trimmed;
        histIndex.current = trimmed.length - 1;
        return prev;
      });
    }
  };

  const beginMove = (e: React.PointerEvent, id: string) => {
    if (tool !== "select") return;
    e.stopPropagation();
    const shape = shapes.find((s) => s.id === id);
    if (!shape || shape.locked || !shape.visible) return;
    const p = snapPt(toLocal(e));
    setSelectedId(id);
    dragRef.current = { kind: "move", id, x0: p.x, y0: p.y, snapshot: structuredClone(shape) };
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
  };

  const beginResize = (e: React.PointerEvent, id: string, handle: HandleId) => {
    e.stopPropagation();
    const shape = shapes.find((s) => s.id === id);
    if (!shape || shape.locked) return;
    setSelectedId(id);
    dragRef.current = {
      kind: "resize",
      id,
      handle,
      startBox: shapeBounds(shape),
      snapshot: structuredClone(shape),
    };
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
  };

  const beginEditAnchor = (
    e: React.PointerEvent,
    id: string,
    index: number,
    part: "p" | "hIn" | "hOut",
  ) => {
    e.stopPropagation();
    const shape = shapes.find((s) => s.id === id);
    if (!shape || shape.locked) return;
    setSelectedId(id);
    dragRef.current = { kind: "edit-anchor", id, index, part };
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
  };

  const removeSelected = () => {
    if (!selectedId) return;
    commit(
      (prev) => prev.filter((s) => s.id !== selectedId),
      "Forme supprimée",
    );
    setSelectedId(null);
  };

  const clearAll = () => {
    commit([], "Plan vecteur vidé");
    setSelectedId(null);
    cancelDrafts();
    setAiPreview(null);
  };

  const doDuplicate = () => {
    if (!selected) return;
    const copy = duplicateShape(selected);
    commit((prev) => [...prev, copy], "Dupliqué");
    setSelectedId(copy.id);
  };

  const doConvert = () => {
    if (!selected) return;
    const path = convertToPath(selected);
    if (!path) {
      setStatus("Conversion impossible pour ce type");
      return;
    }
    commit(
      (prev) => prev.map((s) => (s.id === selected.id ? path : s)),
      "Converti en tracé",
    );
  };

  const doBool = (mode: "union" | "sub") => {
    if (!selected || selected.kind !== "path" || !boolBaseId) {
      setStatus("Marquez une base, sélectionnez un tracé, puis union/soustraction");
      return;
    }
    const base = shapes.find((s) => s.id === boolBaseId);
    if (!base || base.kind !== "path" || base.id === selected.id) {
      setStatus("Base booléenne invalide");
      return;
    }
    const basePath = convertToPath(base) ?? base;
    const other = convertToPath(selected) ?? selected;
    if (basePath.kind !== "path" || other.kind !== "path") return;
    const result =
      mode === "union" ? unionPaths(basePath, other) : subtractPaths(basePath, other);
    commit(
      (prev) => [...prev.filter((s) => s.id !== base.id && s.id !== selected.id), result],
      mode === "union" ? "Union appliquée" : "Soustraction appliquée",
    );
    setSelectedId(result.id);
    setBoolBaseId(null);
  };

  const importPathsFromRaster = async (
    dataUrl: string,
    opts: {
      mode: "color" | "bw";
      detail: number;
      colors: number;
      maxSide?: number;
      clear?: boolean;
    },
  ) => {
    const result = await vectorizeImage(dataUrl, {
      mode: opts.mode,
      detail: opts.detail,
      colors: opts.colors,
      maxSide: opts.maxSide,
    });
    const parsed = result.paths
      .map((p, i) => {
        const { anchors, closed } = pathDToAnchors(p.d);
        if (anchors.length < 2) return null;
        return {
          i,
          anchors,
          closed,
          fill: p.fill || "#f2eee6",
          area: p.area ?? 0,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x != null);

    if (!parsed.length) throw new Error("Aucun contour détecté");

    // Bbox du contenu (pas le cadre image entier) → cadrage correct sur le plan
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const item of parsed) {
      for (const a of item.anchors) {
        minX = Math.min(minX, a.p.x);
        minY = Math.min(minY, a.p.y);
        maxX = Math.max(maxX, a.p.x);
        maxY = Math.max(maxY, a.p.y);
      }
    }
    const contentW = Math.max(1, maxX - minX);
    const contentH = Math.max(1, maxY - minY);
    const pad = 0.1;
    const s = Math.min(
      (BOARD_W * (1 - 2 * pad)) / contentW,
      (BOARD_H * (1 - 2 * pad)) / contentH,
    );
    const ox = (BOARD_W - contentW * s) / 2 - minX * s;
    const oy = (BOARD_H - contentH * s) / 2 - minY * s;

    const mapPt = (p: { x: number; y: number }) => ({
      x: p.x * s + ox,
      y: p.y * s + oy,
    });

    // area desc déjà côté API ; on conserve l’ordre pour le z (fond → détail)
    const imported: VecShape[] = parsed.map((item, idx) => ({
      id: uid("tr"),
      ...withMeta("path", idx + 1),
      name: `IA ${idx + 1}`,
      kind: "path" as const,
      anchors: item.anchors.map((a) => ({
        p: mapPt(a.p),
        hIn: a.hIn ? mapPt(a.hIn) : undefined,
        hOut: a.hOut ? mapPt(a.hOut) : undefined,
      })),
      closed: item.closed,
      fill: item.fill,
      stroke: "none" as const,
      strokeWidth: 0,
    }));

    commit(
      (prev) => (opts.clear ? imported : [...prev, ...imported]),
      `Vectorisé : ${imported.length} chemin(s)`,
    );
    setSelectedId(imported[imported.length - 1]?.id ?? null);
    return imported.length;
  };

  const onTraceFile = async (file: File) => {
    setBusy(true);
    setStatus("Vectorisation…");
    try {
      const dataUrl = await readFileAsDataUrl(file);
      await importPathsFromRaster(dataUrl, {
        mode: traceMode,
        detail: traceDetail,
        colors: traceColors,
        maxSide: traceColors >= 12 || traceDetail >= 0.8 ? 1600 : 1200,
      });
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Vectorisation échouée");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const runAiGenerate = async () => {
    const subject = aiPrompt.trim();
    if (!subject) {
      setStatus("Décrivez le motif à générer");
      return;
    }
    const style = AI_VECTOR_STYLES[aiStyle] ?? AI_VECTOR_STYLES["corel-gallery-90s"];
    const size = maxDetail ? Math.max(style.size ?? 768, 1024) : (style.size ?? 768);
    let detail = style.detail ?? (style.trace === "bw" ? 0.7 : 0.58);
    let colors = style.colors;
    let maxSide = style.maxSide ?? 1200;
    if (maxDetail) {
      detail = Math.min(1, Math.max(detail, 0.92));
      colors = Math.min(32, Math.max(colors, 20));
      maxSide = Math.max(maxSide, 1600);
    }
    setBusy(true);
    setStatus("Génération IA locale…");
    const setJobProgress = useStudio.getState().setJobProgress;
    setJobProgress(1, "génération");
    setAiPreview(null);
    try {
      const prefix = style.prefix ?? "clip art illustration of ";
      const detailBoost = maxDetail
        ? ", ultra detailed, intricate shapes, fine internal lines preserved for vector tracing"
        : "";
      const { dataUrl, meta } = await generateImage({
        prompt: `${prefix}${subject}${style.suffix}${detailBoost}`,
        negativePrompt: style.negative,
        width: size,
        height: size,
        seed: -1,
        mode: "txt2img",
        strength: 0.7,
        modelId,
        onProgress: (p) => setJobProgress(p.percent, p.phase),
      });
      setAiPreview(dataUrl);
      setStatus(
        `Image prête (${meta?.engine ?? "local"}) — vectorisation détaillée…`,
      );
      await importPathsFromRaster(dataUrl, {
        mode: style.trace,
        detail,
        colors,
        maxSide,
        clear: true,
      });
      setStatus(
        `Vectorisé · ${style.label} · ${colors} couleurs · ${meta?.engine ?? "local"}`,
      );
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Génération IA échouée");
    } finally {
      setBusy(false);
      setJobProgress(null);
    }
  };

  const selBox = selected && selected.visible ? shapeBounds(selected) : null;
  const handles = selBox ? handlePositions(selBox) : null;

  return (
    <div className="workspace vector-atelier">
      <aside className="tool-rail" aria-label="Outils vecteur">
        {TOOLS.map((t) => (
          <WithHelp key={t.id} help={t.help}>
            <button
              type="button"
              className={`tool${tool === t.id ? " active" : ""}`}
              onClick={() => {
                if (tool === "pen" && t.id !== "pen") finishPenFixed(false);
                if (tool === "polygon" && t.id !== "polygon") finishPolygon();
                setTool(t.id);
              }}
            >
              <span className="glyph" aria-hidden>
                {t.glyph}
              </span>
              {t.label}
            </button>
          </WithHelp>
        ))}
        <div className="tool-rail-sep" />
        <WithHelp help="Annuler la dernière action (Ctrl+Z).">
          <button type="button" className="tool" onClick={undo}>
            <span className="glyph" aria-hidden>
              ↺
            </span>
            Annuler
          </button>
        </WithHelp>
        <WithHelp help="Rétablir (Ctrl+Shift+Z).">
          <button type="button" className="tool" onClick={redo}>
            <span className="glyph" aria-hidden>
              ↻
            </span>
            Rétablir
          </button>
        </WithHelp>
        {(tool === "pen" || tool === "polygon") && (
          <>
            <button
              type="button"
              className="tool"
              onClick={() => (tool === "pen" ? finishPenFixed(false) : finishPolygon())}
            >
              <span className="glyph" aria-hidden>
                ✓
              </span>
              OK
            </button>
            <button type="button" className="tool" onClick={cancelDrafts}>
              <span className="glyph" aria-hidden>
                ×
              </span>
              Stop
            </button>
          </>
        )}
      </aside>

      <div className="canvas-zone vector-canvas-zone">
        <div className="canvas-chrome">
          <span className="meta">
            {BOARD_W}×{BOARD_H} · {shapes.length} forme(s)
            {selected ? ` · ${selected.name}` : ""}
          </span>
          <div className="zoom-controls">
            <label className="vector-check">
              <input
                type="checkbox"
                checked={showGrid}
                onChange={(e) => setShowGrid(e.target.checked)}
              />
              Grille
            </label>
            <label className="vector-check">
              <input
                type="checkbox"
                checked={snap}
                onChange={(e) => setSnap(e.target.checked)}
              />
              Snap
            </label>
          </div>
          <span className="meta chrome-hints">Ctrl+D · Ctrl+Z · Alt poignée · Maj proportionnel</span>
        </div>
        <div className="vector-stage">
          <div className="vector-stage-frame">
            <svg
              ref={svgRef}
              className="vector-board"
              width="100%"
              height="100%"
              viewBox={`0 0 ${BOARD_W} ${BOARD_H}`}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onDoubleClick={() => {
                if (tool === "pen") finishPenFixed(false);
                if (tool === "polygon") finishPolygon();
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && tool === "pen") finishPenFixed(false);
                if (e.key === "Enter" && tool === "polygon") finishPolygon();
                if (e.key === "Escape") cancelDrafts();
                if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
                  e.preventDefault();
                  if (e.shiftKey) redo();
                  else undo();
                }
                if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
                  e.preventDefault();
                  doDuplicate();
                }
                if (e.key === "Delete" || e.key === "Backspace") {
                  e.preventDefault();
                  removeSelected();
                }
                if (
                  selectedId &&
                  ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)
                ) {
                  e.preventDefault();
                  const step = e.shiftKey ? GRID : 1;
                  const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
                  const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
                  commit((prev) =>
                    prev.map((s) =>
                      s.id === selectedId && !s.locked ? moveShape(s, dx, dy) : s,
                    ),
                  );
                }
              }}
              tabIndex={0}
              role="img"
              aria-label="Plan de dessin SVG"
            >
              <defs>
                <pattern id="vecGrid" width={GRID} height={GRID} patternUnits="userSpaceOnUse">
                  <path
                    d={`M ${GRID} 0 L 0 0 0 ${GRID}`}
                    fill="none"
                    stroke="#1a1e28"
                    strokeWidth="1"
                  />
                </pattern>
              </defs>
              <rect data-bg="1" x={0} y={0} width={BOARD_W} height={BOARD_H} fill="#0b0c10" />
              {showGrid ? (
                <rect
                  data-bg="1"
                  x={0}
                  y={0}
                  width={BOARD_W}
                  height={BOARD_H}
                  fill="url(#vecGrid)"
                />
              ) : null}
              <rect
                data-bg="1"
                x={0.5}
                y={0.5}
                width={BOARD_W - 1}
                height={BOARD_H - 1}
                fill="none"
                stroke="#2c3342"
              />

              {shapes.map((s) =>
                s.visible ? (
                  <ShapeNode
                    key={s.id}
                    shape={s}
                    selected={s.id === selectedId}
                    tool={tool}
                    onPointerDown={(ev) => beginMove(ev, s.id)}
                  />
                ) : null,
              )}

              {penPreview.length > 0 ? (
                <path
                  d={anchorsToPathD(penPreview, false)}
                  fill="none"
                  stroke="#e2a336"
                  strokeWidth={2}
                  strokeDasharray="4 4"
                  pointerEvents="none"
                />
              ) : null}
              {polyPreview.length > 0 ? (
                <path
                  d={anchorsToPathD(
                    polyPreview.map((p) => ({ p })),
                    false,
                  )}
                  fill="none"
                  stroke="#e2a336"
                  strokeWidth={2}
                  strokeDasharray="4 4"
                  pointerEvents="none"
                />
              ) : null}

              {tool === "select" && selected && selBox && handles && !selected.locked ? (
                <g className="vector-selection" pointerEvents="none">
                  <rect
                    x={selBox.x}
                    y={selBox.y}
                    width={selBox.w}
                    height={selBox.h}
                    fill="none"
                    stroke="#e2a336"
                    strokeWidth={1}
                    strokeDasharray="3 2"
                  />
                  {(Object.keys(handles) as HandleId[]).map((hid) => {
                    const p = handles[hid];
                    return (
                      <rect
                        key={hid}
                        x={p.x - 4}
                        y={p.y - 4}
                        width={8}
                        height={8}
                        fill="#e2a336"
                        stroke="#1a1204"
                        strokeWidth={1}
                        pointerEvents="all"
                        style={{ cursor: `${hid}-resize` }}
                        onPointerDown={(ev) => beginResize(ev, selected.id, hid)}
                      />
                    );
                  })}
                  {selected.kind === "path" && !selected.overrideD
                    ? selected.anchors.map((a, i) => (
                        <g key={`a-${i}`}>
                          {a.hIn ? (
                            <>
                              <line
                                x1={a.p.x}
                                y1={a.p.y}
                                x2={a.hIn.x}
                                y2={a.hIn.y}
                                stroke="#9aa1b2"
                                strokeWidth={1}
                              />
                              <circle
                                cx={a.hIn.x}
                                cy={a.hIn.y}
                                r={3.5}
                                fill="#181b24"
                                stroke="#9aa1b2"
                                pointerEvents="all"
                                style={{ cursor: "crosshair" }}
                                onPointerDown={(ev) =>
                                  beginEditAnchor(ev, selected.id, i, "hIn")
                                }
                              />
                            </>
                          ) : null}
                          {a.hOut ? (
                            <>
                              <line
                                x1={a.p.x}
                                y1={a.p.y}
                                x2={a.hOut.x}
                                y2={a.hOut.y}
                                stroke="#9aa1b2"
                                strokeWidth={1}
                              />
                              <circle
                                cx={a.hOut.x}
                                cy={a.hOut.y}
                                r={3.5}
                                fill="#181b24"
                                stroke="#9aa1b2"
                                pointerEvents="all"
                                style={{ cursor: "crosshair" }}
                                onPointerDown={(ev) =>
                                  beginEditAnchor(ev, selected.id, i, "hOut")
                                }
                              />
                            </>
                          ) : null}
                          <rect
                            x={a.p.x - 4}
                            y={a.p.y - 4}
                            width={8}
                            height={8}
                            fill="#f2eee6"
                            stroke="#e2a336"
                            strokeWidth={1}
                            pointerEvents="all"
                            style={{ cursor: "move" }}
                            onPointerDown={(ev) =>
                              beginEditAnchor(ev, selected.id, i, "p")
                            }
                          />
                        </g>
                      ))
                    : null}
                </g>
              ) : null}
            </svg>
          </div>
        </div>
      </div>

      <aside className="side-panel side-panel--tabs" aria-label="Panneau vecteur">
        <div className="panel-tabs" role="tablist" aria-label="Panneau">
          {VEC_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={panelTab === t.id}
              className={`panel-tab${panelTab === t.id ? " active" : ""}`}
              onClick={() => setPanelTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="panel-body">
          {panelTab === "generate" ? (
            <section className="panel-section panel-section--flush">
              <h2>Clipart & réaliste → SVG</h2>
              <div className="engine-card">
                <strong>Moteur · image Comfy (Flux / Qwen / Ideogram) → tracé local</strong>
                <p className="field-hint">
                  Pas de LoRA ni de plugins vectoriels pour l’instant : la qualité
                  vient du modèle image + du style clipart + du tracé SVG. Les LoRA
                  Wan (vidéo) ne s’appliquent pas ici.
                </p>
              </div>
              <p className="guide">
                Galerie type CorelDRAW 90–2000, ou vecteur dense quasi-photo.
                Tout reste local — sans cloud.
              </p>
              <div className="field">
                <label htmlFor="aiPrompt">Motif / sujet</label>
                <textarea
                  id="aiPrompt"
                  rows={3}
                  value={aiPrompt}
                  onChange={(e) => setAiPrompt(e.target.value)}
                  placeholder="ex. renard géométrique, monogramme S…"
                />
                <p className="field-hint">
                  Décrivez le motif clairement ; le style ci-dessous oriente le rendu
                  avant vectorisation.
                </p>
              </div>
              <div className="field">
                <label htmlFor="aiStyle">Style clipart</label>
                <select
                  id="aiStyle"
                  value={aiStyle}
                  onChange={(e) => setAiStyle(e.target.value as AiVectorStyle)}
                >
                  {aiStyleGroups().map(({ group, styles }) => (
                    <optgroup key={group} label={group}>
                      {styles.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                <p className="field-hint">
                  {
                    (AI_VECTOR_STYLES[aiStyle] ?? AI_VECTOR_STYLES["corel-gallery-90s"])
                      .hint
                  }
                </p>
              </div>
              <label className="vector-check" style={{ marginBottom: 10 }}>
                <input
                  type="checkbox"
                  checked={maxDetail}
                  onChange={(e) => setMaxDetail(e.target.checked)}
                />
                Maximum de détails (plus de couleurs & contours)
              </label>
              <div className="field">
                <label htmlFor="vecModel">Modèle image</label>
                <select
                  id="vecModel"
                  value={modelId}
                  onChange={(e) => setModelId(e.target.value)}
                >
                  {(modelOptions.length
                    ? modelOptions
                    : [{ id: "auto", label: "Auto (recommandé)" }]
                  ).map((m) => (
                    <option key={m.id} value={m.id} disabled={m.available === false}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <p className="field-hint">
                  Auto choisit le meilleur modèle Comfy disponible (souvent Flux3
                  Klein). Aucun plugin SaaS.
                </p>
              </div>
              <WithHelp help="Génère une image locale via Comfy, puis la vectorise en SVG sur le plan.">
                <button
                  type="button"
                  className="btn btn-primary btn-xl"
                  disabled={busy}
                  onClick={() => void runAiGenerate()}
                >
                  {busy ? "Génération…" : "Générer en vecteur"}
                </button>
              </WithHelp>
              {aiPreview ? (
                <div className="vector-ai-preview">
                  <img src={aiPreview} alt="Aperçu IA avant vectorisation" />
                </div>
              ) : null}
            </section>
          ) : null}

          {panelTab === "edit" ? (
            <section className="panel-section panel-section--flush">
              <h2>Style & transforme</h2>
              <div className="vector-swatches">
                <div className="field">
                  <label htmlFor="vecFill">Remplissage</label>
                  <input
                    id="vecFill"
                    type="color"
                    value={fill === "none" ? "#000000" : fill}
                    onChange={(e) => {
                      setFill(e.target.value);
                      if (selected) patchSelected({ fill: e.target.value });
                    }}
                  />
                </div>
                <div className="field">
                  <label htmlFor="vecStroke">Contour</label>
                  <input
                    id="vecStroke"
                    type="color"
                    value={stroke === "none" ? "#000000" : stroke}
                    onChange={(e) => {
                      setStroke(e.target.value);
                      if (selected && selected.kind !== "text")
                        patchSelected({ stroke: e.target.value });
                    }}
                  />
                </div>
              </div>
              <div className="slider-row">
                <span>Épaisseur</span>
                <input
                  type="range"
                  min={0}
                  max={24}
                  value={strokeWidth}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setStrokeWidth(v);
                    if (selected && selected.kind !== "text")
                      patchSelected({ strokeWidth: v });
                  }}
                />
                <span className="mono-val">{strokeWidth}</span>
              </div>
              <div className="slider-row">
                <span>Arrondi</span>
                <input
                  type="range"
                  min={0}
                  max={80}
                  value={cornerRx}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setCornerRx(v);
                    if (selected?.kind === "rect") patchSelected({ rx: v });
                  }}
                />
                <span className="mono-val">{cornerRx}</span>
              </div>

              <h2 style={{ marginTop: 16 }}>Aligner</h2>
              <div className="chip-row">
                {(
                  [
                    ["left", "Gauche"],
                    ["center", "Centre H"],
                    ["right", "Droite"],
                    ["top", "Haut"],
                    ["middle", "Centre V"],
                    ["bottom", "Bas"],
                    ["board-center", "Plan"],
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    className="chip"
                    disabled={!selectedId}
                    onClick={() =>
                      commit((prev) =>
                        alignShapes(prev, [selectedId!], mode, {
                          w: BOARD_W,
                          h: BOARD_H,
                        }),
                      )
                    }
                  >
                    {label}
                  </button>
                ))}
              </div>

              <h2 style={{ marginTop: 16 }}>Actions</h2>
              <div className="chip-row">
                <button type="button" className="chip" disabled={!selected} onClick={doDuplicate}>
                  Dupliquer
                </button>
                <button
                  type="button"
                  className="chip"
                  disabled={!selected}
                  onClick={() =>
                    selected &&
                    commit(
                      (prev) =>
                        prev.map((s) =>
                          s.id === selected.id
                            ? mirrorShape(s, "h", { w: BOARD_W, h: BOARD_H })
                            : s,
                        ),
                      "Miroir H",
                    )
                  }
                >
                  Miroir H
                </button>
                <button
                  type="button"
                  className="chip"
                  disabled={!selected}
                  onClick={() =>
                    selected &&
                    commit(
                      (prev) =>
                        prev.map((s) =>
                          s.id === selected.id
                            ? mirrorShape(s, "v", { w: BOARD_W, h: BOARD_H })
                            : s,
                        ),
                      "Miroir V",
                    )
                  }
                >
                  Miroir V
                </button>
                <button type="button" className="chip" disabled={!selected} onClick={doConvert}>
                  → Tracé
                </button>
              </div>

              <h2 style={{ marginTop: 16 }}>Booléen</h2>
              <p className="field-hint">
                Marquez une base, sélectionnez l’autre tracé, puis Union ou Soustraire.
              </p>
              <div className="chip-row">
                <button
                  type="button"
                  className={`chip${boolBaseId ? " active" : ""}`}
                  disabled={!selected || selected.kind === "text"}
                  onClick={() => selected && setBoolBaseId(selected.id)}
                >
                  Base
                </button>
                <button
                  type="button"
                  className="chip"
                  disabled={!boolBaseId || !selected}
                  onClick={() => doBool("union")}
                >
                  Union
                </button>
                <button
                  type="button"
                  className="chip"
                  disabled={!boolBaseId || !selected}
                  onClick={() => doBool("sub")}
                >
                  Soustraire
                </button>
              </div>
              <div className="row" style={{ marginTop: 12 }}>
                <button
                  type="button"
                  className="btn"
                  onClick={removeSelected}
                  disabled={!selectedId}
                >
                  Supprimer
                </button>
                <button type="button" className="btn btn-danger" onClick={clearAll}>
                  Tout vider
                </button>
              </div>
            </section>
          ) : null}

          {panelTab === "layers" ? (
            <section className="panel-section panel-section--flush">
              <h2>Calques ({shapes.length})</h2>
              {shapes.length === 0 ? (
                <p className="guide">Aucune forme — dessinez ou générez un vecteur.</p>
              ) : (
                <ul className="layer-list vector-layer-list">
                  {[...shapes].reverse().map((s) => (
                    <li
                      key={s.id}
                      className={`layer-item${s.id === selectedId ? " active" : ""}`}
                      onClick={() => setSelectedId(s.id)}
                    >
                      <span className="meta" style={{ width: 24, textAlign: "center" }}>
                        {s.kind === "rect"
                          ? "▢"
                          : s.kind === "ellipse"
                            ? "◯"
                            : s.kind === "text"
                              ? "T"
                              : "✎"}
                      </span>
                      <span>{s.name}</span>
                      <span className="vector-layer-actions">
                        <button
                          type="button"
                          className="btn btn-ghost"
                          title="Visible"
                          onClick={(e) => {
                            e.stopPropagation();
                            commit((prev) =>
                              prev.map((x) =>
                                x.id === s.id ? { ...x, visible: !x.visible } : x,
                              ),
                            );
                          }}
                        >
                          {s.visible ? "V" : "·"}
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          title="Verrouiller"
                          onClick={(e) => {
                            e.stopPropagation();
                            commit((prev) =>
                              prev.map((x) =>
                                x.id === s.id ? { ...x, locked: !x.locked } : x,
                              ),
                            );
                          }}
                        >
                          {s.locked ? "L" : "·"}
                        </button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : null}

          {panelTab === "export" ? (
            <section className="panel-section panel-section--flush">
              <h2>Export & import</h2>
              <p className="guide">SVG et PDF vectoriels locaux. Import bitmap → contours.</p>
              <div className="field">
                <label htmlFor="traceMode">Vectoriser fichier</label>
                <select
                  id="traceMode"
                  value={traceMode}
                  onChange={(e) => setTraceMode(e.target.value as "color" | "bw")}
                >
                  <option value="color">Couleurs</option>
                  <option value="bw">Noir & blanc</option>
                </select>
              </div>
              <div className="chip-row" style={{ marginBottom: 8 }}>
                <button
                  type="button"
                  className={`chip${traceColors <= 8 && traceDetail < 0.75 ? " active" : ""}`}
                  onClick={() => {
                    setTraceColors(8);
                    setTraceDetail(0.65);
                  }}
                >
                  Clipart simple
                </button>
                <button
                  type="button"
                  className={`chip${traceColors >= 14 && traceColors < 24 ? " active" : ""}`}
                  onClick={() => {
                    setTraceColors(18);
                    setTraceDetail(0.9);
                    setTraceMode("color");
                  }}
                >
                  Fidèle photo
                </button>
                <button
                  type="button"
                  className={`chip${traceColors >= 24 ? " active" : ""}`}
                  onClick={() => {
                    setTraceColors(28);
                    setTraceDetail(0.96);
                    setTraceMode("color");
                  }}
                >
                  Détail max
                </button>
              </div>
              <div className="slider-row">
                <span>Couleurs</span>
                <input
                  type="range"
                  min={2}
                  max={32}
                  value={traceColors}
                  onChange={(e) => setTraceColors(Number(e.target.value))}
                />
                <span className="mono-val">{traceColors}</span>
              </div>
              <div className="slider-row">
                <span>Détail</span>
                <input
                  type="range"
                  min={5}
                  max={100}
                  value={Math.round(traceDetail * 100)}
                  onChange={(e) => setTraceDetail(Number(e.target.value) / 100)}
                />
                <span className="mono-val">{Math.round(traceDetail * 100)}</span>
              </div>
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void onTraceFile(f);
                }}
              />
              <div className="row" style={{ marginBottom: 12 }}>
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => fileRef.current?.click()}
                >
                  Importer & vectoriser
                </button>
              </div>
              <div className="row">
                <WithHelp help="Télécharger le dessin en fichier SVG.">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      downloadSvg(
                        shapes.filter((s) => s.visible),
                        BOARD_W,
                        BOARD_H,
                      );
                      setStatus("SVG exporté");
                    }}
                  >
                    Exporter SVG
                  </button>
                </WithHelp>
                <WithHelp help="Export PDF vectoriel local.">
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      downloadPdf(
                        shapes.filter((s) => s.visible),
                        BOARD_W,
                        BOARD_H,
                      );
                      setStatus("PDF exporté");
                    }}
                  >
                    Exporter PDF
                  </button>
                </WithHelp>
              </div>
            </section>
          ) : null}
        </div>
      </aside>
    </div>
  );
}

function ShapeNode({
  shape,
  selected,
  tool,
  onPointerDown,
}: {
  shape: VecShape;
  selected: boolean;
  tool: VecTool;
  onPointerDown: (e: React.PointerEvent) => void;
}) {
  const accent = selected && tool === "select" ? "#e2a336" : undefined;
  const common = {
    onPointerDown,
    style: {
      cursor: tool === "select" ? (shape.locked ? "not-allowed" : "move") : undefined,
    } as React.CSSProperties,
  };

  if (shape.kind === "rect") {
    return (
      <rect
        x={shape.x}
        y={shape.y}
        width={shape.w}
        height={shape.h}
        rx={shape.rx || 0}
        ry={shape.rx || 0}
        fill={shape.fill}
        stroke={accent ?? shape.stroke}
        strokeWidth={shape.strokeWidth}
        {...common}
      />
    );
  }
  if (shape.kind === "ellipse") {
    return (
      <ellipse
        cx={shape.x + shape.w / 2}
        cy={shape.y + shape.h / 2}
        rx={shape.w / 2}
        ry={shape.h / 2}
        fill={shape.fill}
        stroke={accent ?? shape.stroke}
        strokeWidth={shape.strokeWidth}
        {...common}
      />
    );
  }
  if (shape.kind === "path") {
    return (
      <path
        d={pathD(shape)}
        fill={shape.fill}
        fillRule={shape.fillRule ?? "nonzero"}
        stroke={accent ?? shape.stroke}
        strokeWidth={shape.strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        {...common}
      />
    );
  }
  return (
    <text
      x={shape.x}
      y={shape.y}
      fill={accent ?? shape.fill}
      fontSize={shape.fontSize}
      fontFamily="Public Sans, sans-serif"
      {...common}
    >
      {shape.text}
    </text>
  );
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Lecture fichier impossible"));
    reader.readAsDataURL(file);
  });
}
