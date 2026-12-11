import type { CurvesState, GenMode, GenerationMeta } from "./types";

const API = import.meta.env.VITE_STUDIO_API ?? "http://127.0.0.1:8787";

function decodeMeta(header: string | null): GenerationMeta | null {
  if (!header) return null;
  try {
    const json = JSON.parse(atob(header));
    return {
      prompt: json.prompt ?? "",
      negativePrompt: json.negative_prompt,
      seed: json.seed ?? 0,
      width: json.width,
      height: json.height,
      mode: json.mode,
      engine: json.engine,
      strength: json.strength,
      createdAt: new Date().toISOString(),
      note: typeof json.note === "string" ? json.note : undefined,
    };
  } catch {
    return null;
  }
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

export async function fetchHealth(): Promise<{
  ok: boolean;
  engine: string;
  cuda: boolean;
  projects_root: string;
  model?: string | null;
  diffusion_ready?: boolean;
  diffusion_error?: string | null;
  gpu_name?: string | null;
  comfy_ok?: boolean;
  comfy_url?: string | null;
  comfy_error?: string | null;
}> {
  const res = await fetch(`${API}/health`);
  if (!res.ok) throw new Error("Moteur local injoignable");
  return res.json();
}

export async function fetchModels(): Promise<{
  models: {
    id: string;
    label: string;
    hint?: string;
    available?: boolean;
    reason?: string | null;
    engine?: string;
  }[];
}> {
  const res = await fetch(`${API}/models`);
  if (!res.ok) throw new Error("Liste des modèles indisponible");
  return res.json();
}

export type JobProgress = {
  id: string;
  kind: string;
  status: "queued" | "running" | "done" | "error";
  percent: number;
  phase: string;
  message: string;
  error?: string | null;
  meta?: Record<string, unknown> | null;
  has_result?: boolean;
};

export type ProgressHandler = (p: {
  percent: number;
  phase: string;
  message: string;
}) => void;

export async function fetchJob(jobId: string): Promise<JobProgress> {
  const res = await fetch(`${API}/jobs/${jobId}`);
  if (!res.ok) throw new Error("Suivi du job impossible");
  return res.json();
}

export async function waitForJob(
  jobId: string,
  onProgress?: ProgressHandler,
): Promise<JobProgress> {
  for (;;) {
    const st = await fetchJob(jobId);
    onProgress?.({
      percent: st.percent,
      phase: st.phase,
      message: st.message,
    });
    if (st.status === "done") return st;
    if (st.status === "error") {
      throw new Error(st.error || st.message || "Échec du job");
    }
    await new Promise((r) => setTimeout(r, 500));
  }
}

export async function fetchJobResultBlob(jobId: string): Promise<{
  blob: Blob;
  metaHeader: string | null;
}> {
  const res = await fetch(`${API}/jobs/${jobId}/result`);
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || "Résultat du job indisponible");
  }
  return {
    blob: await res.blob(),
    metaHeader: res.headers.get("X-Studio-Meta"),
  };
}

export async function generateImage(params: {
  prompt: string;
  negativePrompt?: string;
  width: number;
  height: number;
  seed: number;
  mode: GenMode;
  strength: number;
  modelId?: string;
  initDataUrl?: string | null;
  maskDataUrl?: string | null;
  onProgress?: ProgressHandler;
}): Promise<{ dataUrl: string; meta: GenerationMeta | null }> {
  const form = new FormData();
  form.append("prompt", params.prompt);
  form.append("negative_prompt", params.negativePrompt ?? "");
  form.append("width", String(params.width));
  form.append("height", String(params.height));
  form.append("seed", String(params.seed));
  form.append("mode", params.mode);
  form.append("strength", String(params.strength));
  form.append("model_id", params.modelId ?? "auto");

  if (params.initDataUrl) {
    const blob = await (await fetch(params.initDataUrl)).blob();
    form.append("init_image", blob, "init.png");
  }
  if (params.maskDataUrl) {
    const blob = await (await fetch(params.maskDataUrl)).blob();
    form.append("mask_image", blob, "mask.png");
  }

  // Préférer jobs async (barre de progression)
  try {
    const start = await fetch(`${API}/jobs/generate`, { method: "POST", body: form });
    if (start.ok) {
      const { job_id } = (await start.json()) as { job_id: string };
      await waitForJob(job_id, params.onProgress);
      const { blob, metaHeader } = await fetchJobResultBlob(job_id);
      return {
        dataUrl: await blobToDataUrl(blob),
        meta: decodeMeta(metaHeader),
      };
    }
  } catch {
    /* repli sync */
  }

  const res = await fetch(`${API}/generate`, { method: "POST", body: form });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || "Échec de génération");
  }
  const meta = decodeMeta(res.headers.get("X-Studio-Meta"));
  const blob = await res.blob();
  return { dataUrl: await blobToDataUrl(blob), meta };
}

export type TransformOp =
  | "flip_h"
  | "flip_v"
  | "rotate_90"
  | "rotate_180"
  | "upscale_2x"
  | "desaturate"
  | "blur"
  | "sharpen"
  | "vignette"
  | "grain"
  | "straighten_cw"
  | "straighten_ccw"
  | "denoise";

export async function transformImage(
  dataUrl: string,
  op: TransformOp,
): Promise<{ dataUrl: string; width?: number; height?: number }> {
  const res = await fetch(`${API}/transform`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ image_b64: dataUrl, op }),
  });
  if (!res.ok) throw new Error("Transformation impossible");
  const size = res.headers.get("X-Studio-Size");
  let width: number | undefined;
  let height: number | undefined;
  if (size?.includes("x")) {
    const [w, h] = size.split("x").map(Number);
    width = w;
    height = h;
  }
  return { dataUrl: await blobToDataUrl(await res.blob()), width, height };
}

export async function upscaleImage(
  dataUrl: string,
  preferAi = true,
  onProgress?: ProgressHandler,
): Promise<{ dataUrl: string; width?: number; height?: number; note?: string }> {
  try {
    const start = await fetch(`${API}/jobs/upscale`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image_b64: dataUrl, prefer_ai: preferAi }),
    });
    if (start.ok) {
      const { job_id } = (await start.json()) as { job_id: string };
      await waitForJob(job_id, onProgress);
      const { blob, metaHeader } = await fetchJobResultBlob(job_id);
      const meta = decodeMeta(metaHeader);
      return {
        dataUrl: await blobToDataUrl(blob),
        width: meta?.width,
        height: meta?.height,
        note: typeof meta?.note === "string" ? meta.note : undefined,
      };
    }
  } catch {
    /* sync fallback */
  }

  const res = await fetch(`${API}/upscale`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ image_b64: dataUrl, prefer_ai: preferAi }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || "Upscale impossible");
  }
  const size = res.headers.get("X-Studio-Size");
  let width: number | undefined;
  let height: number | undefined;
  if (size?.includes("x")) {
    const [w, h] = size.split("x").map(Number);
    width = w;
    height = h;
  }
  const meta = decodeMeta(res.headers.get("X-Studio-Meta"));
  return {
    dataUrl: await blobToDataUrl(await res.blob()),
    width,
    height,
    note: typeof meta?.note === "string" ? meta.note : undefined,
  };
}

export async function restoreImage(
  dataUrl: string,
  strength = 0.55,
): Promise<{ dataUrl: string; width?: number; height?: number; note?: string }> {
  const res = await fetch(`${API}/restore`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ image_b64: dataUrl, strength }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || "Restauration impossible");
  }
  const size = res.headers.get("X-Studio-Size");
  let width: number | undefined;
  let height: number | undefined;
  if (size?.includes("x")) {
    const [w, h] = size.split("x").map(Number);
    width = w;
    height = h;
  }
  const meta = decodeMeta(res.headers.get("X-Studio-Meta"));
  return {
    dataUrl: await blobToDataUrl(await res.blob()),
    width,
    height,
    note: typeof meta?.note === "string" ? meta.note : undefined,
  };
}

export async function adjustImage(
  dataUrl: string,
  curves: CurvesState,
): Promise<string> {
  const res = await fetch(`${API}/adjust`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      image_b64: dataUrl,
      shadow: curves.shadow,
      mid: curves.mid,
      highlight: curves.highlight,
      contrast: curves.contrast,
      brightness: curves.brightness,
      saturation: curves.saturation,
      temperature: curves.temperature,
      tint: curves.tint,
      sharpen: curves.sharpen,
      vignette: curves.vignette,
      grain: curves.grain,
    }),
  });
  if (!res.ok) throw new Error("Échec des réglages");
  return blobToDataUrl(await res.blob());
}

export type VectorizePath = {
  d: string;
  fill: string;
  stroke: string;
  strokeWidth: number;
  area?: number;
};

export async function vectorizeImage(
  dataUrl: string,
  opts?: {
    mode?: "color" | "bw";
    detail?: number;
    colors?: number;
    maxSide?: number;
  },
): Promise<{
  width: number;
  height: number;
  paths: VectorizePath[];
  meta?: { pathCount?: number; engine?: string };
}> {
  const res = await fetch(`${API}/vectorize`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      image_b64: dataUrl,
      mode: opts?.mode ?? "color",
      detail: opts?.detail ?? 0.55,
      colors: opts?.colors ?? 8,
      max_side: opts?.maxSide ?? 1200,
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || "Vectorisation impossible");
  }
  return res.json();
}

export async function listProjects() {
  const res = await fetch(`${API}/projects`);
  if (!res.ok) throw new Error("Liste projets impossible");
  return res.json();
}

export async function saveProject(name: string, data: unknown) {
  const res = await fetch(`${API}/projects`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, data }),
  });
  if (!res.ok) throw new Error("Sauvegarde impossible");
  return res.json();
}

export async function loadProject(id: string) {
  const res = await fetch(`${API}/projects/${encodeURIComponent(id)}`);
  if (!res.ok) throw new Error("Chargement impossible");
  return res.json();
}

export type VideoHandoff = {
  id: string;
  project: string;
  notes: string;
  image: string;
};

export async function listVideoHandoffs(): Promise<{
  handoffs: VideoHandoff[];
  ffmpeg: boolean;
}> {
  const res = await fetch(`${API}/handoffs/video`);
  if (!res.ok) throw new Error("Handoffs vidéo indisponibles");
  return res.json();
}

/** Charge une image disque via le moteur (chemin handoff). */
export async function fetchHandoffImage(filePath: string): Promise<string> {
  const res = await fetch(
    `${API}/handoffs/file?path=${encodeURIComponent(filePath)}`,
  );
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || "Image handoff illisible");
  }
  return blobToDataUrl(await res.blob());
}

export type VideoClipPayload = {
  image_b64?: string;
  video_b64?: string | null;
  kind?: "still" | "video";
  duration: number;
  effect?: "none" | "zoom-in" | "zoom-out" | "pan-left" | "pan-right";
  transition?:
    | "cut"
    | "fade"
    | "dissolve"
    | "wipeleft"
    | "slideright"
    | "circlecrop"
    | "pixelize";
  transition_duration?: number;
  title?: string;
  title_pos?: "bottom" | "center" | "top";
};

export async function renderVideoClip(params: {
  clips: VideoClipPayload[];
  width?: number;
  height?: number;
  fps?: number;
  audio_b64?: string | null;
  audio_volume?: number;
}): Promise<{ blob: Blob; meta: Record<string, unknown> | null }> {
  const res = await fetch(`${API}/video/render`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      clips: params.clips,
      width: params.width ?? 1280,
      height: params.height ?? 720,
      fps: params.fps ?? 24,
      audio_b64: params.audio_b64 ?? null,
      audio_volume: params.audio_volume ?? 0.28,
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || "Export vidéo impossible");
  }
  let meta: Record<string, unknown> | null = null;
  const header = res.headers.get("X-Studio-Meta");
  if (header) {
    try {
      meta = JSON.parse(atob(header));
    } catch {
      meta = null;
    }
  }
  return { blob: await res.blob(), meta };
}

export type WanStatus = {
  comfy: boolean;
  available: boolean;
  engine?: string | null;
  engines?: string[];
  loras?: string[];
  reason?: string | null;
  hint?: string;
  t2v: {
    available: boolean;
    unet?: string | null;
    variant?: string;
  };
  i2v: {
    available: boolean;
    unet?: string | null;
    variant?: string;
  };
};

export async function fetchWanStatus(): Promise<WanStatus> {
  const res = await fetch(`${API}/video/wan/status`);
  if (!res.ok) throw new Error("Statut Wan indisponible");
  return res.json();
}

export async function fetchWanHistory(): Promise<
  { name: string; path: string; size: number; mtime: number }[]
> {
  const res = await fetch(`${API}/video/wan/history`);
  if (!res.ok) return [];
  const data = await res.json();
  return data.clips ?? [];
}

export async function generateWanVideo(params: {
  prompt: string;
  negative_prompt?: string;
  mode: "t2v" | "i2v";
  width?: number;
  height?: number;
  seed?: number;
  length?: number;
  fps?: number;
  image_b64?: string | null;
  engine_prefer?: string | null;
  quality?: "fast" | "balanced" | "quality";
  lora_name?: string;
  lora_strength?: number;
  onProgress?: ProgressHandler;
}): Promise<{ blob: Blob; meta: Record<string, unknown> | null }> {
  const body = {
    prompt: params.prompt,
    negative_prompt: params.negative_prompt ?? "",
    mode: params.mode,
    width: params.width ?? 832,
    height: params.height ?? 480,
    seed: params.seed ?? 0,
    length: params.length ?? 33,
    fps: params.fps ?? 16,
    image_b64: params.image_b64 ?? null,
    engine_prefer: params.engine_prefer ?? null,
    quality: params.quality ?? "balanced",
    lora_name: params.lora_name ?? "",
    lora_strength: params.lora_strength ?? 0.8,
  };

  try {
    const start = await fetch(`${API}/jobs/video/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (start.ok) {
      const { job_id } = (await start.json()) as { job_id: string };
      await waitForJob(job_id, params.onProgress);
      const { blob, metaHeader } = await fetchJobResultBlob(job_id);
      let meta: Record<string, unknown> | null = null;
      if (metaHeader) {
        try {
          meta = JSON.parse(atob(metaHeader));
        } catch {
          meta = null;
        }
      }
      return { blob, meta };
    }
  } catch {
    /* repli sync */
  }

  const res = await fetch(`${API}/video/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || "Génération Wan impossible");
  }
  let meta: Record<string, unknown> | null = null;
  const header = res.headers.get("X-Studio-Meta");
  if (header) {
    try {
      meta = JSON.parse(atob(header));
    } catch {
      meta = null;
    }
  }
  return { blob: await res.blob(), meta };
}

export async function exportHandoff(params: {
  kind: "video" | "3d";
  dataUrl: string;
  projectName: string;
  notes: string;
}) {
  const form = new FormData();
  form.append("kind", params.kind);
  form.append("project_name", params.projectName);
  form.append("notes", params.notes);
  const blob = await (await fetch(params.dataUrl)).blob();
  form.append("image", blob, "export.png");
  const res = await fetch(`${API}/export/handoff`, { method: "POST", body: form });
  if (!res.ok) throw new Error("Export handoff impossible");
  return res.json();
}

export type MeshEngineId = "relief" | "triposr" | "hunyuan21" | "hunyuan";

export type MeshStatus = {
  relief: boolean;
  triposr: boolean;
  hunyuan21?: boolean;
  hunyuan?: boolean;
  bambu_available?: boolean;
  bambu_studio?: string | null;
  cuda: boolean;
  gpu?: string | null;
  hint?: string;
  photo3d?: {
    available?: boolean;
    root?: string | null;
    engines?: Record<
      string,
      { label?: string; available?: boolean; reason?: string | null }
    >;
  };
};

export type MeshPreview = {
  positions: number[];
  colors: number[];
  indices: number[];
  vertex_count: number;
  triangle_count: number;
};

export type MeshGenerateResult = {
  meta: Record<string, unknown>;
  preview: MeshPreview;
  obj_b64: string;
  stl_b64?: string;
  threemf_b64?: string;
  files?: Record<string, string>;
};

export async function list3dHandoffs(): Promise<{
  handoffs: VideoHandoff[];
  mesh: MeshStatus;
}> {
  const res = await fetch(`${API}/handoffs/3d`);
  if (!res.ok) throw new Error("Handoffs 3D indisponibles");
  return res.json();
}

export async function fetchMeshStatus(): Promise<MeshStatus> {
  const res = await fetch(`${API}/mesh/status`);
  if (!res.ok) throw new Error("Statut mesh indisponible");
  return res.json();
}

export type BambuFilament = "pla" | "petg" | "abs" | "asa";

export async function generateMesh(params: {
  image_b64?: string | null;
  prompt?: string;
  negative_prompt?: string;
  mode?: "photo" | "prompt";
  engine: MeshEngineId;
  grid?: number;
  depth?: number;
  size_mm?: number;
  printer?: string;
  add_base?: boolean;
  quality?: "standard" | "high";
  filament?: BambuFilament;
  onProgress?: ProgressHandler;
}): Promise<MeshGenerateResult> {
  const payload = {
    image_b64: params.image_b64 ?? null,
    prompt: params.prompt ?? "",
    negative_prompt: params.negative_prompt ?? "",
    mode: params.mode ?? (params.prompt ? "prompt" : "photo"),
    engine: params.engine,
    grid: params.grid ?? 96,
    depth: params.depth ?? 0.45,
    size_mm: params.size_mm ?? 80,
    printer: params.printer ?? "bambu_x2d",
    add_base: params.add_base ?? false,
    quality: params.quality ?? "standard",
    filament: params.filament ?? "pla",
  };
  try {
    const start = await fetch(`${API}/jobs/mesh/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (start.ok) {
      const { job_id } = (await start.json()) as { job_id: string };
      await waitForJob(job_id, params.onProgress);
      const { blob } = await fetchJobResultBlob(job_id);
      return JSON.parse(await blob.text()) as MeshGenerateResult;
    }
  } catch {
    /* sync */
  }

  const res = await fetch(`${API}/mesh/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || "Génération mesh impossible");
  }
  return res.json();
}

export async function openMeshInBambu(
  path: string,
  filament?: BambuFilament,
): Promise<{ path?: string; project?: Record<string, unknown> }> {
  const res = await fetch(`${API}/mesh/open-bambu`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path, filament: filament ?? null }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || "Impossible d’ouvrir Bambu Studio");
  }
  return res.json();
}

export async function fetchBambuPresets(): Promise<{
  available: boolean;
  printer: string;
  process: string;
  filaments: { id: string; label: string; preset: string; note: string }[];
}> {
  const res = await fetch(`${API}/mesh/bambu-presets`);
  if (!res.ok) throw new Error("Presets Bambu indisponibles");
  return res.json();
}

export async function buildBambuProject(
  path: string,
  filament: BambuFilament,
): Promise<Record<string, unknown>> {
  const res = await fetch(`${API}/mesh/bambu-project`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path, filament }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || "Projet Bambu impossible");
  }
  return res.json();
}

export { API as STUDIO_API };
