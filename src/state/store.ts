import { create } from "zustand";
import {
  adjustImage,
  exportHandoff,
  fetchHealth,
  generateImage,
  loadProject,
  saveProject,
} from "../lib/api";
import { getPreset } from "../lib/presets";
import type {
  AtelierId,
  CurvesState,
  GenMode,
  Layer,
  PresetId,
  ProjectState,
  ToolId,
} from "../lib/types";

function uid(prefix = "id") {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

function snapshot(state: ProjectState) {
  return {
    id: uid("hist"),
    label: new Date().toLocaleTimeString(),
    layers: structuredClone(state.layers),
    activeLayerId: state.activeLayerId,
  };
}

const initialCurves: CurvesState = {
  shadow: 0,
  mid: 0,
  highlight: 0,
  contrast: 0,
  brightness: 0,
};

const initial: ProjectState = {
  name: "Sans titre",
  atelier: "image",
  tool: "select",
  preset: "free",
  canvasWidth: 1024,
  canvasHeight: 1024,
  layers: [],
  activeLayerId: null,
  maskDataUrl: null,
  prompt: "",
  negativePrompt: "",
  seed: -1,
  strength: 0.65,
  genMode: "txt2img",
  generating: false,
  status: "Prêt — démarrez le moteur local si besoin",
  engineLabel: "—",
  cuda: false,
  curves: initialCurves,
  brushSize: 28,
  brushColor: "#e2a336",
  selection: null,
  history: [],
  historyIndex: -1,
  textDraft: "Studio Créatif",
};

interface Actions {
  setAtelier: (id: AtelierId) => void;
  setTool: (tool: ToolId) => void;
  setPreset: (id: PresetId) => void;
  setPrompt: (v: string) => void;
  setNegativePrompt: (v: string) => void;
  setSeed: (v: number) => void;
  setStrength: (v: number) => void;
  setGenMode: (m: GenMode) => void;
  setBrushSize: (n: number) => void;
  setBrushColor: (c: string) => void;
  setTextDraft: (t: string) => void;
  setCurves: (c: Partial<CurvesState>) => void;
  setName: (name: string) => void;
  setStatus: (s: string) => void;
  setMaskDataUrl: (url: string | null) => void;
  setSelection: (sel: ProjectState["selection"]) => void;
  pushHistory: () => void;
  undo: () => void;
  redo: () => void;
  addLayer: (layer: Omit<Layer, "id"> & { id?: string }) => void;
  updateLayer: (id: string, patch: Partial<Layer>) => void;
  removeLayer: (id: string) => void;
  setActiveLayer: (id: string | null) => void;
  reorderLayer: (id: string, dir: "up" | "down") => void;
  clearMask: () => void;
  probeEngine: () => Promise<void>;
  generate: () => Promise<void>;
  applyCurvesToActive: () => Promise<void>;
  addTextLayer: () => void;
  exportComposite: (format: "png" | "jpeg" | "webp") => Promise<void>;
  handoff: (kind: "video" | "3d") => Promise<void>;
  save: () => Promise<void>;
  open: (id: string) => Promise<void>;
  newProject: () => void;
  importImageFile: (file: File) => Promise<void>;
}

export type StudioStore = ProjectState & Actions;

export const useStudio = create<StudioStore>((set, get) => ({
  ...initial,

  setAtelier: (atelier) => set({ atelier }),
  setTool: (tool) => set({ tool }),
  setPreset: (preset) => {
    const p = getPreset(preset);
    set({
      preset,
      canvasWidth: p.width,
      canvasHeight: p.height,
      negativePrompt: p.negativeHint || get().negativePrompt,
      status: `Preset ${p.label} — ${p.width}×${p.height}`,
    });
  },
  setPrompt: (prompt) => set({ prompt }),
  setNegativePrompt: (negativePrompt) => set({ negativePrompt }),
  setSeed: (seed) => set({ seed }),
  setStrength: (strength) => set({ strength }),
  setGenMode: (genMode) => set({ genMode }),
  setBrushSize: (brushSize) => set({ brushSize }),
  setBrushColor: (brushColor) => set({ brushColor }),
  setTextDraft: (textDraft) => set({ textDraft }),
  setCurves: (c) => set({ curves: { ...get().curves, ...c } }),
  setName: (name) => set({ name }),
  setStatus: (status) => set({ status }),
  setMaskDataUrl: (maskDataUrl) => set({ maskDataUrl }),
  setSelection: (selection) => set({ selection }),

  pushHistory: () => {
    const state = get();
    const entry = snapshot(state);
    const history = state.history.slice(0, state.historyIndex + 1).concat(entry);
    set({ history: history.slice(-40), historyIndex: Math.min(history.length - 1, 39) });
  },

  undo: () => {
    const { history, historyIndex } = get();
    if (historyIndex <= 0) return;
    const prev = history[historyIndex - 1];
    set({
      historyIndex: historyIndex - 1,
      layers: structuredClone(prev.layers),
      activeLayerId: prev.activeLayerId,
      status: "Annulé",
    });
  },

  redo: () => {
    const { history, historyIndex } = get();
    if (historyIndex >= history.length - 1) return;
    const next = history[historyIndex + 1];
    set({
      historyIndex: historyIndex + 1,
      layers: structuredClone(next.layers),
      activeLayerId: next.activeLayerId,
      status: "Rétabli",
    });
  },

  addLayer: (layer) => {
    get().pushHistory();
    const id = layer.id ?? uid("layer");
    const full: Layer = { ...layer, id };
    set({
      layers: [...get().layers, full],
      activeLayerId: id,
    });
  },

  updateLayer: (id, patch) => {
    set({
      layers: get().layers.map((l) => (l.id === id ? { ...l, ...patch } : l)),
    });
  },

  removeLayer: (id) => {
    get().pushHistory();
    const layers = get().layers.filter((l) => l.id !== id);
    set({
      layers,
      activeLayerId: layers.length ? layers[layers.length - 1].id : null,
    });
  },

  setActiveLayer: (activeLayerId) => set({ activeLayerId }),

  reorderLayer: (id, dir) => {
    const layers = [...get().layers];
    const i = layers.findIndex((l) => l.id === id);
    if (i < 0) return;
    const j = dir === "up" ? i + 1 : i - 1;
    if (j < 0 || j >= layers.length) return;
    [layers[i], layers[j]] = [layers[j], layers[i]];
    get().pushHistory();
    set({ layers });
  },

  clearMask: () => set({ maskDataUrl: null }),

  probeEngine: async () => {
    try {
      const h = await fetchHealth();
      set({
        engineLabel: h.engine,
        cuda: h.cuda,
        status: h.cuda
          ? `Moteur OK — CUDA détecté (${h.projects_root})`
          : `Moteur OK — procédural local (${h.projects_root})`,
      });
    } catch {
      set({
        engineLabel: "hors ligne",
        cuda: false,
        status: "Moteur injoignable — lancez npm run engine",
      });
    }
  },

  generate: async () => {
    const state = get();
    if (!state.prompt.trim()) {
      set({ status: "Écrivez un prompt (ou dictez)" });
      return;
    }
    const preset = getPreset(state.preset);
    const prompt = `${state.prompt.trim()}${preset.promptSuffix}`;
    const active = state.layers.find((l) => l.id === state.activeLayerId);

    let mode = state.genMode;
    let initDataUrl: string | null = null;
    if (mode === "txt2img" && active?.src) {
      // keep user choice
    }
    if (mode === "img2img" || mode === "inpaint") {
      initDataUrl = active?.src ?? null;
      if (!initDataUrl) {
        set({ status: "Sélectionnez un calque image pour img2img / inpaint" });
        return;
      }
    }
    if (mode === "inpaint" && !state.maskDataUrl) {
      set({ status: "Peignez un masque (outil Masque) avant l’inpainting" });
      return;
    }

    set({ generating: true, status: "Génération en cours…" });
    try {
      const { dataUrl, meta } = await generateImage({
        prompt,
        negativePrompt: state.negativePrompt,
        width: state.canvasWidth,
        height: state.canvasHeight,
        seed: state.seed,
        mode,
        strength: state.strength,
        initDataUrl,
        maskDataUrl: mode === "inpaint" ? state.maskDataUrl : null,
      });

      if (mode === "inpaint" && active) {
        get().pushHistory();
        get().updateLayer(active.id, {
          src: dataUrl,
          width: state.canvasWidth,
          height: state.canvasHeight,
          meta: meta ?? active.meta,
        });
        set({
          generating: false,
          status: `Zone regénérée — seed ${meta?.seed ?? "?"}`,
          maskDataUrl: null,
        });
      } else {
        get().addLayer({
          name: `Gen ${state.layers.length + 1}`,
          visible: true,
          opacity: 1,
          src: dataUrl,
          x: 0,
          y: 0,
          width: state.canvasWidth,
          height: state.canvasHeight,
          meta: meta ?? undefined,
        });
        set({
          generating: false,
          status: `Calque ajouté — ${meta?.engine ?? "studio"} · seed ${meta?.seed ?? "?"}`,
        });
      }
    } catch (e) {
      set({
        generating: false,
        status: e instanceof Error ? e.message : "Erreur de génération",
      });
    }
  },

  applyCurvesToActive: async () => {
    const state = get();
    const active = state.layers.find((l) => l.id === state.activeLayerId);
    if (!active) {
      set({ status: "Aucun calque actif" });
      return;
    }
    set({ status: "Application des courbes…" });
    try {
      const next = await adjustImage(active.src, state.curves);
      get().pushHistory();
      get().updateLayer(active.id, { src: next });
      set({ status: "Courbes appliquées", curves: initialCurves });
    } catch (e) {
      set({ status: e instanceof Error ? e.message : "Erreur courbes" });
    }
  },

  addTextLayer: () => {
    const state = get();
    const canvas = document.createElement("canvas");
    canvas.width = state.canvasWidth;
    canvas.height = state.canvasHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "rgba(16,18,24,0.0)";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#f2eee6";
    ctx.font = `600 ${Math.max(32, state.canvasWidth / 16)}px "Public Sans", system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(state.textDraft || "Texte", canvas.width / 2, canvas.height / 2);
    get().addLayer({
      name: "Texte",
      visible: true,
      opacity: 1,
      src: canvas.toDataURL("image/png"),
      x: 0,
      y: 0,
      width: state.canvasWidth,
      height: state.canvasHeight,
    });
    set({ status: "Calque texte ajouté", tool: "select" });
  },

  exportComposite: async (format) => {
    const dataUrl = await composeToDataUrl(get(), format);
    const a = document.createElement("a");
    a.href = dataUrl;
    a.download = `${get().name || "studio"}.${format === "jpeg" ? "jpg" : format}`;
    a.click();
    set({ status: `Export ${format.toUpperCase()} téléchargé` });
  },

  handoff: async (kind) => {
    const dataUrl = await composeToDataUrl(get(), "png");
    try {
      const meta = await exportHandoff({
        kind,
        dataUrl,
        projectName: get().name,
        notes:
          kind === "video"
            ? "Image 16:9 ou still prêt pour clip court"
            : "Sujet isolé prêt pour atelier 3D",
      });
      set({
        status: `Handoff ${kind} enregistré → ${meta.image}`,
      });
    } catch (e) {
      set({ status: e instanceof Error ? e.message : "Handoff échoué" });
    }
  },

  save: async () => {
    const state = get();
    const data = {
      name: state.name,
      canvasWidth: state.canvasWidth,
      canvasHeight: state.canvasHeight,
      layers: state.layers,
      activeLayerId: state.activeLayerId,
      prompt: state.prompt,
      negativePrompt: state.negativePrompt,
      preset: state.preset,
      seed: state.seed,
    };
    try {
      const res = await saveProject(state.name, data);
      set({ status: `Projet sauvé → ${res.path}` });
    } catch (e) {
      set({ status: e instanceof Error ? e.message : "Sauvegarde échouée" });
    }
  },

  open: async (id) => {
    try {
      const data = await loadProject(id);
      set({
        name: data.name ?? id,
        canvasWidth: data.canvasWidth ?? 1024,
        canvasHeight: data.canvasHeight ?? 1024,
        layers: data.layers ?? [],
        activeLayerId: data.activeLayerId ?? null,
        prompt: data.prompt ?? "",
        negativePrompt: data.negativePrompt ?? "",
        preset: data.preset ?? "free",
        seed: data.seed ?? -1,
        status: `Projet ouvert : ${data.name ?? id}`,
        history: [],
        historyIndex: -1,
      });
    } catch (e) {
      set({ status: e instanceof Error ? e.message : "Ouverture échouée" });
    }
  },

  newProject: () => {
    set({
      ...initial,
      name: `Projet ${new Date().toLocaleDateString("fr-FR")}`,
      status: "Nouveau projet",
    });
  },

  importImageFile: async (file) => {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    const img = await loadHtmlImage(dataUrl);
    get().addLayer({
      name: file.name,
      visible: true,
      opacity: 1,
      src: dataUrl,
      x: 0,
      y: 0,
      width: img.width,
      height: img.height,
    });
    set({
      canvasWidth: img.width,
      canvasHeight: img.height,
      status: `Image importée : ${file.name}`,
      genMode: "img2img",
    });
  },
}));

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

async function composeToDataUrl(
  state: ProjectState,
  format: "png" | "jpeg" | "webp",
): Promise<string> {
  const canvas = document.createElement("canvas");
  canvas.width = state.canvasWidth;
  canvas.height = state.canvasHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas indisponible");
  if (format === "jpeg") {
    ctx.fillStyle = "#e7e1d4";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  } else {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
  for (const layer of state.layers) {
    if (!layer.visible) continue;
    const img = await loadHtmlImage(layer.src);
    ctx.globalAlpha = layer.opacity;
    ctx.drawImage(img, layer.x, layer.y, layer.width, layer.height);
  }
  ctx.globalAlpha = 1;
  const mime =
    format === "jpeg" ? "image/jpeg" : format === "webp" ? "image/webp" : "image/png";
  return canvas.toDataURL(mime, format === "jpeg" ? 0.92 : 0.95);
}
