import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";
import { useStudio } from "../state/store";

export function CanvasViewport() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const maskRef = useRef<HTMLCanvasElement>(null);
  const painting = useRef(false);
  const cloneSource = useRef<{ x: number; y: number } | null>(null);
  const cloneOffset = useRef<{ x: number; y: number } | null>(null);

  const layers = useStudio((s) => s.layers);
  const canvasWidth = useStudio((s) => s.canvasWidth);
  const canvasHeight = useStudio((s) => s.canvasHeight);
  const tool = useStudio((s) => s.tool);
  const brushSize = useStudio((s) => s.brushSize);
  const brushColor = useStudio((s) => s.brushColor);
  const maskDataUrl = useStudio((s) => s.maskDataUrl);
  const setMaskDataUrl = useStudio((s) => s.setMaskDataUrl);
  const activeLayerId = useStudio((s) => s.activeLayerId);
  const updateLayer = useStudio((s) => s.updateLayer);
  const pushHistory = useStudio((s) => s.pushHistory);
  const selection = useStudio((s) => s.selection);
  const setSelection = useStudio((s) => s.setSelection);
  const setBrushColor = useStudio((s) => s.setBrushColor);
  const setStatus = useStudio((s) => s.setStatus);
  const zoom = useStudio((s) => s.zoom);
  const showGrid = useStudio((s) => s.showGrid);
  const setPanelTab = useStudio((s) => s.setPanelTab);
  const setPrompt = useStudio((s) => s.setPrompt);
  const setPromptGuideOpen = useStudio((s) => s.setPromptGuideOpen);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let cancelled = false;
    (async () => {
      ctx.clearRect(0, 0, canvasWidth, canvasHeight);
      for (const layer of layers) {
        if (!layer.visible) continue;
        const img = await loadImage(layer.src);
        if (cancelled) return;
        ctx.globalAlpha = layer.opacity;
        ctx.drawImage(img, layer.x, layer.y, layer.width, layer.height);
      }
      ctx.globalAlpha = 1;
      if (selection) {
        ctx.save();
        ctx.strokeStyle = "#e2a336";
        ctx.setLineDash([6, 4]);
        ctx.strokeRect(selection.x, selection.y, selection.w, selection.h);
        ctx.restore();
      }
      if (showGrid) {
        ctx.save();
        ctx.strokeStyle = "rgba(226, 163, 54, 0.35)";
        ctx.lineWidth = 1;
        ctx.setLineDash([]);
        const cols = 3;
        const rows = 3;
        for (let i = 1; i < cols; i++) {
          const x = (canvasWidth * i) / cols;
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, canvasHeight);
          ctx.stroke();
        }
        for (let j = 1; j < rows; j++) {
          const y = (canvasHeight * j) / rows;
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(canvasWidth, y);
          ctx.stroke();
        }
        ctx.restore();
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [layers, canvasWidth, canvasHeight, selection, showGrid]);

  useEffect(() => {
    const mask = maskRef.current;
    if (!mask) return;
    const ctx = mask.getContext("2d");
    if (!ctx) return;
    if (maskDataUrl) {
      void loadImage(maskDataUrl).then((img) => {
        ctx.clearRect(0, 0, mask.width, mask.height);
        ctx.drawImage(img, 0, 0);
      });
    } else {
      ctx.clearRect(0, 0, mask.width, mask.height);
    }
  }, [maskDataUrl, canvasWidth, canvasHeight]);

  const pos = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = e.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const paintMask = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const mask = maskRef.current;
    if (!mask) return;
    const ctx = mask.getContext("2d");
    if (!ctx) return;
    const { x, y } = pos(e);
    ctx.fillStyle = tool === "eraser" ? "rgba(0,0,0,1)" : "rgba(255,255,255,1)";
    if (tool === "eraser") {
      ctx.globalCompositeOperation = "destination-out";
    } else {
      ctx.globalCompositeOperation = "source-over";
      ctx.fillStyle = "#ffffff";
    }
    ctx.beginPath();
    ctx.arc(x, y, brushSize / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalCompositeOperation = "source-over";
  };

  const paintBrush = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const active = layers.find((l) => l.id === activeLayerId);
    if (!active) return;
    const canvas = document.createElement("canvas");
    canvas.width = active.width;
    canvas.height = active.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    void loadImage(active.src).then((img) => {
      ctx.drawImage(img, 0, 0);
      const main = canvasRef.current;
      if (!main) return;
      const rect = main.getBoundingClientRect();
      const scaleX = main.width / rect.width;
      const scaleY = main.height / rect.height;
      const x = (e.clientX - rect.left) * scaleX - active.x;
      const y = (e.clientY - rect.top) * scaleY - active.y;
      if (tool === "eraser") {
        ctx.globalCompositeOperation = "destination-out";
        ctx.beginPath();
        ctx.arc(x, y, brushSize / 2, 0, Math.PI * 2);
        ctx.fill();
      } else if (tool === "clone") {
        if (!cloneSource.current || !cloneOffset.current) return;
        const sx = x + cloneOffset.current.x;
        const sy = y + cloneOffset.current.y;
        const r = brushSize / 2;
        ctx.save();
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(img, sx - r, sy - r, r * 2, r * 2, x - r, y - r, r * 2, r * 2);
        ctx.restore();
      } else if (tool === "blur_local") {
        const r = Math.max(4, brushSize / 2);
        const size = Math.ceil(r * 2);
        const tmp = document.createElement("canvas");
        tmp.width = size;
        tmp.height = size;
        const tctx = tmp.getContext("2d");
        if (!tctx) return;
        tctx.filter = "blur(2.8px)";
        tctx.drawImage(img, x - r, y - r, size, size, 0, 0, size, size);
        ctx.save();
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(tmp, x - r, y - r);
        ctx.restore();
      } else {
        ctx.fillStyle = brushColor;
        ctx.beginPath();
        ctx.arc(x, y, brushSize / 2, 0, Math.PI * 2);
        ctx.fill();
      }
      updateLayer(active.id, { src: canvas.toDataURL("image/png") });
    });
  };

  const sampleEyedropper = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const main = canvasRef.current;
    if (!main) return;
    const ctx = main.getContext("2d");
    if (!ctx) return;
    const { x, y } = pos(e);
    const px = ctx.getImageData(Math.floor(x), Math.floor(y), 1, 1).data;
    const hex = `#${[px[0], px[1], px[2]]
      .map((n) => n.toString(16).padStart(2, "0"))
      .join("")}`;
    setBrushColor(hex);
    setStatus(`Couleur ${hex}`);
  };

  const wandSelect = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const main = canvasRef.current;
    if (!main) return;
    const ctx = main.getContext("2d");
    if (!ctx) return;
    const { x, y } = pos(e);
    const sx = Math.floor(x);
    const sy = Math.floor(y);
    const { data, width, height } = ctx.getImageData(0, 0, canvasWidth, canvasHeight);
    const idx = (sy * width + sx) * 4;
    const tr = data[idx]!;
    const tg = data[idx + 1]!;
    const tb = data[idx + 2]!;
    const tol = 36;
    const visited = new Uint8Array(width * height);
    const stack = [[sx, sy]];
    let minX = sx;
    let maxX = sx;
    let minY = sy;
    let maxY = sy;
    let count = 0;
    const maxPixels = Math.min(width * height, 200_000);
    while (stack.length && count < maxPixels) {
      const pt = stack.pop();
      if (!pt) break;
      const [cx, cy] = pt;
      if (cx < 0 || cy < 0 || cx >= width || cy >= height) continue;
      const vi = cy * width + cx;
      if (visited[vi]) continue;
      visited[vi] = 1;
      const i = vi * 4;
      const dr = Math.abs(data[i]! - tr);
      const dg = Math.abs(data[i + 1]! - tg);
      const db = Math.abs(data[i + 2]! - tb);
      if (dr + dg + db > tol * 3) continue;
      count += 1;
      minX = Math.min(minX, cx);
      maxX = Math.max(maxX, cx);
      minY = Math.min(minY, cy);
      maxY = Math.max(maxY, cy);
      stack.push([cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]);
    }
    const pad = 4;
    setSelection({
      x: Math.max(0, minX - pad),
      y: Math.max(0, minY - pad),
      w: Math.min(canvasWidth, maxX - minX + pad * 2),
      h: Math.min(canvasHeight, maxY - minY + pad * 2),
    });
    setStatus("Sélection rapide — Recadrer ou Masque ensuite");
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    painting.current = true;
    if (tool === "eyedropper") {
      sampleEyedropper(e);
      painting.current = false;
      return;
    }
    if (tool === "wand") {
      wandSelect(e);
      painting.current = false;
      return;
    }
    if (tool === "clone") {
      const { x, y } = pos(e);
      if (e.altKey) {
        cloneSource.current = { x, y };
        cloneOffset.current = null;
        setStatus("Source tampon définie — peignez sans Alt");
        painting.current = false;
        return;
      }
      if (!cloneSource.current) {
        setStatus("Alt+clic pour définir la source du tampon");
        painting.current = false;
        return;
      }
      cloneOffset.current = {
        x: cloneSource.current.x - x,
        y: cloneSource.current.y - y,
      };
      pushHistory();
      paintBrush(e);
      return;
    }
    if (tool === "mask" || tool === "eraser") {
      if (tool === "mask" && !maskDataUrl) {
        const mask = maskRef.current;
        mask?.getContext("2d")?.clearRect(0, 0, canvasWidth, canvasHeight);
      }
      paintMask(e);
    } else if (tool === "brush" || tool === "blur_local") {
      pushHistory();
      paintBrush(e);
    } else if (tool === "select") {
      const { x, y } = pos(e);
      setSelection({ x, y, w: 0, h: 0 });
      (e.currentTarget as HTMLCanvasElement & { _selOrigin?: { x: number; y: number } })._selOrigin =
        { x, y };
    } else if (tool === "crop" && selection) {
      void cropToSelection();
    }
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!painting.current) return;
    if (tool === "mask" || tool === "eraser") paintMask(e);
    else if (tool === "brush" || tool === "clone" || tool === "blur_local") paintBrush(e);
    else if (tool === "select") {
      const origin = (
        e.currentTarget as HTMLCanvasElement & { _selOrigin?: { x: number; y: number } }
      )._selOrigin;
      if (!origin) return;
      const { x, y } = pos(e);
      setSelection({
        x: Math.min(origin.x, x),
        y: Math.min(origin.y, y),
        w: Math.abs(x - origin.x),
        h: Math.abs(y - origin.y),
      });
    }
  };

  const onPointerUp = () => {
    painting.current = false;
    if (tool === "mask" || tool === "eraser") {
      const mask = maskRef.current;
      if (mask) setMaskDataUrl(mask.toDataURL("image/png"));
    }
  };

  const cropToSelection = async () => {
    if (!selection || selection.w < 2 || selection.h < 2) return;
    const main = canvasRef.current;
    if (!main) return;
    const crop = document.createElement("canvas");
    crop.width = Math.floor(selection.w);
    crop.height = Math.floor(selection.h);
    const ctx = crop.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(
      main,
      selection.x,
      selection.y,
      selection.w,
      selection.h,
      0,
      0,
      crop.width,
      crop.height,
    );
    const dataUrl = crop.toDataURL("image/png");
    pushHistory();
    useStudio.setState({
      layers: [
        {
          id: `layer_${Math.random().toString(36).slice(2, 8)}`,
          name: "Recadrage",
          visible: true,
          opacity: 1,
          src: dataUrl,
          x: 0,
          y: 0,
          width: crop.width,
          height: crop.height,
        },
      ],
      canvasWidth: crop.width,
      canvasHeight: crop.height,
      activeLayerId: null,
      selection: null,
      status: "Image recadrée",
    });
    const layersNow = useStudio.getState().layers;
    useStudio.setState({ activeLayerId: layersNow[0]?.id ?? null });
  };

  const displayW = Math.round(canvasWidth * zoom);

  return (
    <div className="viewport">
      {layers.length === 0 ? (
        <div className="empty-canvas">
          <p>
            <strong>Commencer en 3 gestes</strong>
          </p>
          <ol className="empty-steps">
            <li>
              Écrivez un prompt à droite (onglet <strong>Générer</strong>)
            </li>
            <li>
              Cliquez <strong>Générer</strong> ou Ctrl+Entrée
            </li>
            <li>Retouchez avec les outils à gauche, puis Export</li>
          </ol>
          <div className="row" style={{ justifyContent: "center", marginTop: 12 }}>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setPanelTab("generate");
                setPromptGuideOpen(true);
                setPrompt(
                  "bouteille de parfum en verre, fond seamless beige, photo produit réaliste, softbox latérale, ambiance premium, plan rapproché 85 mm, reflets nets, tons terre accent or",
                );
              }}
            >
              Essayer un prompt exemple
            </button>
          </div>
        </div>
      ) : null}
      <div
        className="stage"
        style={{
          width: displayW,
          maxWidth: "none",
          display: layers.length === 0 ? "none" : "block",
        }}
      >
        <canvas
          ref={canvasRef}
          width={canvasWidth}
          height={canvasHeight}
          style={{ width: displayW, height: "auto" }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
        />
        <canvas
          ref={maskRef}
          width={canvasWidth}
          height={canvasHeight}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            opacity: tool === "mask" || tool === "eraser" || maskDataUrl ? 0.45 : 0,
            pointerEvents: "none",
            mixBlendMode: "screen",
          }}
        />
      </div>
    </div>
  );
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}
