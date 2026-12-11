import { create } from "zustand";
import {
  adjustImage,
  exportHandoff,
  fetchHealth,
  fetchModels,
  generateImage,
  loadProject,
  saveProject,
  transformImage,
  upscaleImage,
  type TransformOp,
} from "../lib/api";
import {
  composePrompt,
  EMPTY_PROMPT_PARTS,
  type PromptParts,
} from "../lib/promptGuide";
import { getPreset } from "../lib/presets";
import type {
  AtelierId,
  CurvesState,
  GenMode,
  Layer,
  PanelTab,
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
  saturation: 0,
  temperature: 0,
  tint: 0,
  sharpen: 0,
  vignette: 0,
  grain: 0,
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
  jobProgress: null as number | null,
  jobPhase: "" as string,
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
  panelTab: "generate" as PanelTab,
  zoom: 1,
  promptGuideOpen: true,
  promptParts: { ...EMPTY_PROMPT_PARTS },
  promptHistory: [],
  showGrid: false,
  variationCount: 1,
  editPrompt: "",
  editStrength: 0.45,
  cropRatio: 0,
  modelId: "auto",
  modelOptions: [],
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
  setJobProgress: (percent: number | null, phase?: string) => void;
  setMaskDataUrl: (url: string | null) => void;
  setSelection: (sel: ProjectState["selection"]) => void;
  setPanelTab: (tab: PanelTab) => void;
  setZoom: (z: number) => void;
  bumpZoom: (delta: number) => void;
  setPromptGuideOpen: (open: boolean) => void;
  setPromptPart: (key: keyof PromptParts, value: string) => void;
  setPromptParts: (parts: PromptParts) => void;
  applyComposedPrompt: () => void;
  applyPromptHistory: (prompt: string) => void;
  setShowGrid: (v: boolean) => void;
  toggleGrid: () => void;
  setVariationCount: (n: number) => void;
  setCanvasSize: (width: number, height: number) => void;
  setEditPrompt: (v: string) => void;
  setEditStrength: (n: number) => void;
  setCropRatio: (r: number) => void;
  setModelId: (id: string) => void;
  refreshModels: () => Promise<void>;
  applyLookPreset: (values: CurvesState) => void;
  resetCurves: () => void;
  setSelectionToRatio: (ratio: number) => void;
  editByPrompt: () => Promise<void>;
  randomizeSeed: () => void;
  duplicateActiveLayer: () => void;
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
  generateVariations: () => Promise<void>;
  transformActive: (op: TransformOp) => Promise<void>;
  upscaleActive: () => Promise<void>;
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
  setJobProgress: (percent, phase) =>
    set({
      jobProgress: percent,
      jobPhase: phase ?? "",
      ...(percent != null
        ? {
            status:
              phase && percent < 100
                ? `${phase} · ${percent} %`
                : percent >= 100
                  ? "Terminé"
                  : `Progression · ${percent} %`,
          }
        : {}),
    }),
  setMaskDataUrl: (maskDataUrl) => set({ maskDataUrl }),
  setSelection: (selection) => set({ selection }),
  setPanelTab: (panelTab) => set({ panelTab }),
  setZoom: (zoom) => set({ zoom: Math.min(3, Math.max(0.25, zoom)) }),
  bumpZoom: (delta) => {
    const next = get().zoom + delta;
    set({ zoom: Math.min(3, Math.max(0.25, Math.round(next * 100) / 100)) });
  },
  setPromptGuideOpen: (promptGuideOpen) => set({ promptGuideOpen }),
  setPromptPart: (key, value) =>
    set({ promptParts: { ...get().promptParts, [key]: value } }),
  setPromptParts: (parts) => set({ promptParts: { ...parts } }),
  applyComposedPrompt: () => {
    const composed = composePrompt(get().promptParts);
    if (!composed.trim()) {
      set({ status: "Remplissez au moins un champ du guide" });
      return;
    }
    set({ prompt: composed, status: "Prompt composé appliqué" });
  },
  applyPromptHistory: (prompt) => set({ prompt, status: "Prompt restauré" }),
  setShowGrid: (showGrid) => set({ showGrid }),
  toggleGrid: () => set({ showGrid: !get().showGrid }),
  setVariationCount: (n) =>
    set({ variationCount: Math.min(4, Math.max(1, Math.round(n))) }),
  setCanvasSize: (width, height) =>
    set({
      canvasWidth: width,
      canvasHeight: height,
      status: `Format ${width}×${height}`,
    }),
  setEditPrompt: (editPrompt) => set({ editPrompt }),
  setEditStrength: (editStrength) =>
    set({ editStrength: Math.min(0.95, Math.max(0.1, editStrength)) }),
  setCropRatio: (cropRatio) => set({ cropRatio }),
  setModelId: (modelId) => set({ modelId, status: `Modèle : ${modelId}` }),
  refreshModels: async () => {
    try {
      const { models } = await fetchModels();
      set({ modelOptions: models });
    } catch {
      /* ignore — menu reste vide / défaut */
    }
  },
  applyLookPreset: (values) =>
    set({ curves: { ...values }, status: "Look appliqué — cliquez Appliquer" }),
  resetCurves: () => set({ curves: { ...initialCurves }, status: "Réglages remis à zéro" }),
  setSelectionToRatio: (ratio) => {
    const { canvasWidth, canvasHeight } = get();
    if (ratio <= 0) {
      set({
        cropRatio: 0,
        selection: {
          x: canvasWidth * 0.1,
          y: canvasHeight * 0.1,
          w: canvasWidth * 0.8,
          h: canvasHeight * 0.8,
        },
        tool: "select",
        status: "Sélection libre — ajustez puis Recadrer",
      });
      return;
    }
    let w = canvasWidth * 0.85;
    let h = w / ratio;
    if (h > canvasHeight * 0.85) {
      h = canvasHeight * 0.85;
      w = h * ratio;
    }
    set({
      cropRatio: ratio,
      selection: {
        x: (canvasWidth - w) / 2,
        y: (canvasHeight - h) / 2,
        w,
        h,
      },
      tool: "select",
      status: "Cadre prêt — outil Recadrer pour confirmer",
    });
  },
  randomizeSeed: () =>
    set({ seed: Math.floor(Math.random() * 2_147_483_647), status: "Nouveau seed" }),
  duplicateActiveLayer: () => {
    const state = get();
    const active = state.layers.find((l) => l.id === state.activeLayerId);
    if (!active) {
      set({ status: "Aucun calque à dupliquer" });
      return;
    }
    get().addLayer({
      name: `${active.name} copie`,
      visible: active.visible,
      opacity: active.opacity,
      src: active.src,
      x: active.x + 12,
      y: active.y + 12,
      width: active.width,
      height: active.height,
      meta: active.meta ? structuredClone(active.meta) : undefined,
    });
    set({ status: "Calque dupliqué", panelTab: "layers" });
  },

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
      const model = h.model?.trim();
      let status: string;
      let engineLabel = h.engine;

      if (h.comfy_ok) {
        status = `ComfyUI prêt — Flux3 Klein (${h.comfy_url || "8188"})`;
        engineLabel = "comfyui · flux3-klein";
      } else if (h.cuda && model) {
        const gpu = h.gpu_name ? ` · ${h.gpu_name}` : "";
        status = h.diffusion_ready
          ? `Diffusion GPU prête — ${model}${gpu}`
          : `CUDA OK — ${model} (1er Générer charge le modèle)${gpu}`;
        if (h.diffusion_error) status = `Diffusion : ${h.diffusion_error}`;
        engineLabel = `${h.engine} · ${model.split("/").pop()}`;
      } else if (h.cuda) {
        status =
          "CUDA prêt — ouvrez Comfy Desktop, ou définissez STUDIO_DIFFUSERS_MODEL";
      } else {
        status = `Moteur procédural local (${h.projects_root})`;
      }

      if (!h.comfy_ok && h.comfy_error) {
        status += ` · Comfy: fermé`;
      }

      set({
        engineLabel,
        cuda: h.cuda,
        status,
      });
      void get().refreshModels();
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
      const composed = composePrompt(state.promptParts);
      if (composed.trim()) {
        set({ prompt: composed });
      } else {
        set({ status: "Écrivez un prompt (ou utilisez le guide)" });
        return;
      }
    }
    const latest = get();
    const preset = getPreset(latest.preset);
    const prompt = `${latest.prompt.trim()}${preset.promptSuffix}`;
    const active = latest.layers.find((l) => l.id === latest.activeLayerId);

    const mode = latest.genMode;
    let initDataUrl: string | null = null;
    if (mode === "img2img" || mode === "inpaint") {
      initDataUrl = active?.src ?? null;
      if (!initDataUrl) {
        set({ status: "Sélectionnez un calque image pour img2img / inpaint" });
        return;
      }
    }
    if (mode === "inpaint" && !latest.maskDataUrl) {
      set({ status: "Peignez un masque (outil Masque) avant l’inpainting" });
      return;
    }

    set({ generating: true, status: "Génération en cours…", jobProgress: 1, jobPhase: "démarrage" });
    try {
      const { dataUrl, meta } = await generateImage({
        prompt,
        negativePrompt: latest.negativePrompt,
        width: latest.canvasWidth,
        height: latest.canvasHeight,
        seed: latest.seed,
        mode,
        strength: latest.strength,
        modelId: latest.modelId,
        initDataUrl,
        maskDataUrl: mode === "inpaint" ? latest.maskDataUrl : null,
        onProgress: (p) => get().setJobProgress(p.percent, p.phase),
      });

      rememberPrompt(get, set, latest.prompt.trim());

      if (mode === "inpaint" && active) {
        get().pushHistory();
        get().updateLayer(active.id, {
          src: dataUrl,
          width: latest.canvasWidth,
          height: latest.canvasHeight,
          meta: meta ?? active.meta,
        });
        set({
          generating: false,
          jobProgress: null,
          jobPhase: "",
          status: `Zone regénérée — seed ${meta?.seed ?? "?"}`,
          maskDataUrl: null,
        });
      } else {
        get().addLayer({
          name: `Gen ${get().layers.length + 1}`,
          visible: true,
          opacity: 1,
          src: dataUrl,
          x: 0,
          y: 0,
          width: latest.canvasWidth,
          height: latest.canvasHeight,
          meta: meta ?? undefined,
        });
        set({
          generating: false,
          jobProgress: null,
          jobPhase: "",
          status: `Calque ajouté — ${meta?.engine ?? "studio"} · seed ${meta?.seed ?? "?"}`,
        });
      }
    } catch (e) {
      set({
        generating: false,
        jobProgress: null,
        jobPhase: "",
        status: e instanceof Error ? e.message : "Erreur de génération",
      });
    }
  },

  generateVariations: async () => {
    const state = get();
    const count = state.variationCount;
    if (count < 2) {
      await get().generate();
      return;
    }
    if (!state.prompt.trim() && !composePrompt(state.promptParts).trim()) {
      set({ status: "Écrivez un prompt avant les variations" });
      return;
    }
    if (state.genMode === "inpaint") {
      set({ status: "Les variations ne sont pas dispo en inpaint — utilisez Générer" });
      return;
    }
    set({ generating: true, status: `Variations 1/${count}…` });
    try {
      if (!get().prompt.trim()) {
        set({ prompt: composePrompt(get().promptParts) });
      }
      rememberPrompt(get, set, get().prompt.trim());
      const preset = getPreset(get().preset);
      const prompt = `${get().prompt.trim()}${preset.promptSuffix}`;
      const active = get().layers.find((l) => l.id === get().activeLayerId);
      const mode = get().genMode;
      let initDataUrl: string | null = null;
      if (mode === "img2img") {
        initDataUrl = active?.src ?? null;
        if (!initDataUrl) {
          set({ generating: false, status: "Calque image requis pour img2img" });
          return;
        }
      }

      for (let i = 0; i < count; i++) {
        set({ status: `Variation ${i + 1}/${count}…` });
        const seed =
          get().seed < 0
            ? Math.floor(Math.random() * 2_147_483_647)
            : get().seed + i;
        const { dataUrl, meta } = await generateImage({
          prompt,
          negativePrompt: get().negativePrompt,
          width: get().canvasWidth,
          height: get().canvasHeight,
          seed,
          mode,
          strength: get().strength,
          modelId: get().modelId,
          initDataUrl,
          maskDataUrl: null,
        });
        get().addLayer({
          name: `Var ${i + 1}`,
          visible: true,
          opacity: 1,
          src: dataUrl,
          x: (i % 2) * 24,
          y: Math.floor(i / 2) * 24,
          width: get().canvasWidth,
          height: get().canvasHeight,
          meta: meta ?? undefined,
        });
      }
      set({
        generating: false,
        status: `${count} variations ajoutées`,
      });
    } catch (e) {
      set({
        generating: false,
        status: e instanceof Error ? e.message : "Erreur variations",
      });
    }
  },

  editByPrompt: async () => {
    const state = get();
    const active = state.layers.find((l) => l.id === state.activeLayerId);
    if (!active) {
      set({ status: "Sélectionnez un calque à améliorer" });
      return;
    }
    const instruction = state.editPrompt.trim() || state.prompt.trim();
    if (!instruction) {
      set({ status: "Décrivez l’amélioration (ex. plus net, lumière plus douce)" });
      return;
    }
    set({ generating: true, status: "Édition IA… l’original est conservé" });
    try {
      const { dataUrl, meta } = await generateImage({
        prompt: instruction,
        negativePrompt: state.negativePrompt,
        width: active.width,
        height: active.height,
        seed: state.seed < 0 ? Math.floor(Math.random() * 2_147_483_647) : state.seed,
        mode: "img2img",
        strength: state.editStrength,
        modelId: state.modelId,
        initDataUrl: active.src,
        maskDataUrl: null,
      });
      rememberPrompt(get, set, instruction);
      get().addLayer({
        name: `Édit · ${instruction.slice(0, 28)}`,
        visible: true,
        opacity: 1,
        src: dataUrl,
        x: active.x,
        y: active.y,
        width: active.width,
        height: active.height,
        meta: meta ?? undefined,
      });
      set({
        generating: false,
        status: `Nouveau calque d’édition — original intact · seed ${meta?.seed ?? "?"}`,
        panelTab: "layers",
      });
    } catch (e) {
      set({
        generating: false,
        status: e instanceof Error ? e.message : "Édition IA échouée",
      });
    }
  },

  transformActive: async (op) => {
    const state = get();
    const active = state.layers.find((l) => l.id === state.activeLayerId);
    if (!active) {
      set({ status: "Aucun calque actif" });
      return;
    }
    set({ status: "Transformation…" });
    try {
      const { dataUrl, width, height } = await transformImage(active.src, op);
      get().pushHistory();
      const patch: Partial<Layer> = { src: dataUrl };
      if (width && height) {
        patch.width = width;
        patch.height = height;
        if (
          op === "upscale_2x" ||
          op.startsWith("rotate") ||
          op.startsWith("straighten")
        ) {
          set({
            canvasWidth: Math.max(get().canvasWidth, width),
            canvasHeight: Math.max(get().canvasHeight, height),
          });
        }
      }
      get().updateLayer(active.id, patch);
      const labels: Record<TransformOp, string> = {
        flip_h: "Miroir horizontal",
        flip_v: "Miroir vertical",
        rotate_90: "Rotation 90°",
        rotate_180: "Rotation 180°",
        upscale_2x: "Agrandissement 2×",
        desaturate: "Désaturation",
        blur: "Flou doux",
        sharpen: "Netteté",
        vignette: "Vignette",
        grain: "Grain",
        straighten_cw: "Redressé +2°",
        straighten_ccw: "Redressé −2°",
        denoise: "Bruit réduit (local)",
      };
      set({ status: labels[op] });
    } catch (e) {
      set({ status: e instanceof Error ? e.message : "Transformation échouée" });
    }
  },

  upscaleActive: async () => {
    const state = get();
    const active = state.layers.find((l) => l.id === state.activeLayerId);
    if (!active) {
      set({ status: "Aucun calque actif" });
      return;
    }
    set({ status: "Upscale…", generating: true, jobProgress: 1, jobPhase: "upscale" });
    try {
      const { dataUrl, width, height, note } = await upscaleImage(
        active.src,
        true,
        (p) => get().setJobProgress(p.percent, p.phase),
      );
      get().pushHistory();
      const patch: Partial<Layer> = { src: dataUrl };
      if (width && height) {
        patch.width = width;
        patch.height = height;
        set({
          canvasWidth: Math.max(get().canvasWidth, width),
          canvasHeight: Math.max(get().canvasHeight, height),
        });
      }
      get().updateLayer(active.id, patch);
      set({
        status: note || "Upscale 2× terminé",
        generating: false,
        jobProgress: null,
        jobPhase: "",
      });
    } catch (e) {
      set({
        status: e instanceof Error ? e.message : "Upscale échoué",
        generating: false,
        jobProgress: null,
        jobPhase: "",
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

function rememberPrompt(
  get: () => StudioStore,
  set: (partial: Partial<StudioStore>) => void,
  prompt: string,
) {
  if (!prompt.trim()) return;
  const prev = get().promptHistory.filter((p) => p !== prompt);
  set({ promptHistory: [prompt, ...prev].slice(0, 12) });
}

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
