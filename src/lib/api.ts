import type { CurvesState, GenMode, GenerationMeta } from "./types";

const API = import.meta.env.VITE_STUDIO_API ?? "http://127.0.0.1:8787";

function decodeMeta(header: string | null): GenerationMeta | null {
  if (!header) return null;
  try {
    const json = JSON.parse(atob(header));
    return {
      prompt: json.prompt,
      negativePrompt: json.negative_prompt,
      seed: json.seed,
      width: json.width,
      height: json.height,
      mode: json.mode,
      engine: json.engine,
      strength: json.strength,
      createdAt: new Date().toISOString(),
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
}> {
  const res = await fetch(`${API}/health`);
  if (!res.ok) throw new Error("Moteur local injoignable");
  return res.json();
}

export async function generateImage(params: {
  prompt: string;
  negativePrompt?: string;
  width: number;
  height: number;
  seed: number;
  mode: GenMode;
  strength: number;
  initDataUrl?: string | null;
  maskDataUrl?: string | null;
}): Promise<{ dataUrl: string; meta: GenerationMeta | null }> {
  const form = new FormData();
  form.append("prompt", params.prompt);
  form.append("negative_prompt", params.negativePrompt ?? "");
  form.append("width", String(params.width));
  form.append("height", String(params.height));
  form.append("seed", String(params.seed));
  form.append("mode", params.mode);
  form.append("strength", String(params.strength));

  if (params.initDataUrl) {
    const blob = await (await fetch(params.initDataUrl)).blob();
    form.append("init_image", blob, "init.png");
  }
  if (params.maskDataUrl) {
    const blob = await (await fetch(params.maskDataUrl)).blob();
    form.append("mask_image", blob, "mask.png");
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
    }),
  });
  if (!res.ok) throw new Error("Échec des réglages");
  return blobToDataUrl(await res.blob());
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

export { API as STUDIO_API };
