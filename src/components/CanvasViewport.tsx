import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";
import { useStudio } from "../state/store";

export function CanvasViewport() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const maskRef = useRef<HTMLCanvasElement>(null);
  const painting = useRef(false);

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
    })();

    return () => {
      cancelled = true;
    };
  }, [layers, canvasWidth, canvasHeight, selection]);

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
      } else {
        ctx.fillStyle = brushColor;
        ctx.beginPath();
        ctx.arc(x, y, brushSize / 2, 0, Math.PI * 2);
        ctx.fill();
      }
      updateLayer(active.id, { src: canvas.toDataURL("image/png") });
    });
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    painting.current = true;
    if (tool === "mask" || tool === "eraser") {
      if (tool === "mask" && !maskDataUrl) {
        const mask = maskRef.current;
        mask?.getContext("2d")?.clearRect(0, 0, canvasWidth, canvasHeight);
      }
      paintMask(e);
    } else if (tool === "brush") {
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
    else if (tool === "brush") paintBrush(e);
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

  return (
    <div className="viewport">
      {layers.length === 0 ? (
        <div className="empty-canvas">
          <p>
            <strong>Canevas vide.</strong> Écrivez un prompt à droite, puis{" "}
            <strong>Générer</strong> — ou importez une image.
          </p>
        </div>
      ) : null}
      <div className="stage" style={{ width: canvasWidth, maxWidth: "100%" }}>
        <canvas
          ref={canvasRef}
          width={canvasWidth}
          height={canvasHeight}
          style={{ width: "100%", height: "auto" }}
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
