export type AtelierId = "image" | "vector" | "video" | "three-d" | "animation";

export type ToolId =
  | "select"
  | "hand"
  | "mask"
  | "brush"
  | "eraser"
  | "text"
  | "crop"
  | "eyedropper"
  | "clone"
  | "blur_local"
  | "wand";

export type GenMode = "txt2img" | "img2img" | "inpaint";

export type PresetId =
  | "free"
  | "social"
  | "product"
  | "character"
  | "logo"
  | "video-prep"
  | "three-d-prep";

export type PanelTab = "generate" | "layers" | "adjust" | "export";

export interface Layer {
  id: string;
  name: string;
  visible: boolean;
  opacity: number;
  /** data URL */
  src: string;
  x: number;
  y: number;
  width: number;
  height: number;
  locked?: boolean;
  meta?: GenerationMeta;
}

export interface GenerationMeta {
  prompt: string;
  negativePrompt?: string;
  seed: number;
  width: number;
  height: number;
  mode: GenMode;
  engine: string;
  strength?: number;
  createdAt: string;
  note?: string;
}

export interface HistoryEntry {
  id: string;
  label: string;
  layers: Layer[];
  activeLayerId: string | null;
}

/** Réglages style Photos.app — Lumière / Couleur / Effets. */
export interface CurvesState {
  shadow: number;
  mid: number;
  highlight: number;
  contrast: number;
  brightness: number;
  saturation: number;
  temperature: number;
  tint: number;
  sharpen: number;
  vignette: number;
  grain: number;
}

export interface ProjectState {
  name: string;
  atelier: AtelierId;
  tool: ToolId;
  preset: PresetId;
  canvasWidth: number;
  canvasHeight: number;
  layers: Layer[];
  activeLayerId: string | null;
  maskDataUrl: string | null;
  prompt: string;
  negativePrompt: string;
  seed: number;
  strength: number;
  genMode: GenMode;
  generating: boolean;
  /** Progression job lourd 0–100, ou null si inactif. */
  jobProgress: number | null;
  jobPhase: string;
  status: string;
  engineLabel: string;
  cuda: boolean;
  curves: CurvesState;
  brushSize: number;
  brushColor: string;
  selection: { x: number; y: number; w: number; h: number } | null;
  history: HistoryEntry[];
  historyIndex: number;
  textDraft: string;
  panelTab: PanelTab;
  zoom: number;
  promptGuideOpen: boolean;
  promptParts: import("./promptGuide").PromptParts;
  promptHistory: string[];
  showGrid: boolean;
  variationCount: number;
  /** Prompt d’édition IA — n’écrase pas le calque source. */
  editPrompt: string;
  editStrength: number;
  cropRatio: number;
  /** Choix catalogue : auto | comfy-flux3-klein | diffusers-sd-turbo | procedural */
  modelId: string;
  modelOptions: {
    id: string;
    label: string;
    hint?: string;
    available?: boolean;
    reason?: string | null;
    engine?: string;
  }[];
}
