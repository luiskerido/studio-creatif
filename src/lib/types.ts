export type AtelierId = "image" | "vector" | "video" | "three-d" | "animation";

export type ToolId =
  | "select"
  | "hand"
  | "mask"
  | "brush"
  | "eraser"
  | "text"
  | "crop"
  | "eyedropper";

export type GenMode = "txt2img" | "img2img" | "inpaint";

export type PresetId =
  | "free"
  | "social"
  | "product"
  | "character"
  | "logo"
  | "video-prep"
  | "three-d-prep";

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
}

export interface HistoryEntry {
  id: string;
  label: string;
  layers: Layer[];
  activeLayerId: string | null;
}

export interface CurvesState {
  shadow: number;
  mid: number;
  highlight: number;
  contrast: number;
  brightness: number;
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
}
