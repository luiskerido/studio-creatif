import type { PresetId } from "./types";

export interface PresetDef {
  id: PresetId;
  label: string;
  hint: string;
  width: number;
  height: number;
  promptSuffix: string;
  negativeHint: string;
}

export const PRESETS: PresetDef[] = [
  {
    id: "free",
    label: "Libre",
    hint: "Format libre",
    width: 1024,
    height: 1024,
    promptSuffix: "",
    negativeHint: "",
  },
  {
    id: "social",
    label: "Réseaux",
    hint: "Post carré 1080",
    width: 1080,
    height: 1080,
    promptSuffix: ", clean composition, social media ready, high contrast subject",
    negativeHint: "blurry text, watermark, low quality",
  },
  {
    id: "product",
    label: "Produit",
    hint: "Packshot fond neutre",
    width: 1024,
    height: 1024,
    promptSuffix:
      ", product photography, soft studio lighting, neutral seamless background, centered object",
    negativeHint: "hands, clutter, harsh shadows, text",
  },
  {
    id: "character",
    label: "Personnage",
    hint: "Illustration personnage",
    width: 896,
    height: 1152,
    promptSuffix: ", character illustration, clear silhouette, consistent style, detailed face",
    negativeHint: "extra fingers, deformed face, cropped head",
  },
  {
    id: "logo",
    label: "Logo raster",
    hint: "Icône nette (bitmap)",
    width: 1024,
    height: 1024,
    promptSuffix:
      ", minimal logo mark, flat vector-like shapes, solid colors, centered, high contrast on plain background",
    negativeHint: "photo noise, complex scene, tiny details",
  },
  {
    id: "video-prep",
    label: "Prêt vidéo",
    hint: "16:9 pour clip court",
    width: 1280,
    height: 720,
    promptSuffix: ", cinematic still, wide frame, clear subject, motion-friendly composition",
    negativeHint: "busy text overlays, extreme crop",
  },
  {
    id: "three-d-prep",
    label: "Prêt 3D",
    hint: "Sujet isolé fond uni",
    width: 1024,
    height: 1024,
    promptSuffix:
      ", single object centered, plain solid background, even lighting, no cast clutter, turntable ready",
    negativeHint: "busy background, multiple objects, text",
  },
];

export function getPreset(id: PresetId): PresetDef {
  return PRESETS.find((p) => p.id === id) ?? PRESETS[0];
}
