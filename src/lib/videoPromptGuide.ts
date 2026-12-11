/** Coach prompt Wan — UI française, prompts en français. */

export type VideoPromptParts = {
  subject: string;
  setting: string;
  motion: string;
  camera: string;
};

export const EMPTY_VIDEO_PARTS: VideoPromptParts = {
  subject: "",
  setting: "",
  motion: "",
  camera: "",
};

/** Libellé court (chip) + texte injecté dans le prompt. */
export const MOTION_PRESETS: { label: string; value: string }[] = [
  {
    label: "Saut hors de l’eau",
    value: "sort de l’eau d’un bond puissant, grosse éclaboussure",
  },
  {
    label: "Nage lente",
    value: "nage lentement sous l’eau, roulement naturel du corps",
  },
  {
    label: "Orbite douce",
    value: "orbite caméra douce autour du sujet, mouvement subtil",
  },
  {
    label: "Travelling avant",
    value: "lent travelling avant, mouvement naturel discret",
  },
  {
    label: "Marche vent",
    value: "marche vers la caméra, vent dans les cheveux",
  },
];

export const CAMERA_PRESETS: { label: string; value: string }[] = [
  { label: "Travelling latéral", value: "travelling latéral" },
  { label: "Contre-plongée", value: "contre-plongée, cadre bas" },
  { label: "Suivi fluide", value: "suivi caméra fluide" },
  { label: "Plan fixe", value: "plan fixe stable" },
  { label: "Léger tremblement", value: "caméra portée, léger tremblement" },
];

/** Négatifs anti-dérive (FR + termes EN utiles au modèle). */
export const WAN_NEG_BASE =
  "image fixe, figé, morphing, scintillement, filigrane, sous-titres, texte, logo, flou, basse qualité, anatomie déformée, static, still image, morphing, flicker, watermark, subtitles";

export const WAN_NEG_MARINE =
  "orque, dauphin, marsouin, voler, ailes d’oiseau, vol aérien, cartoon, plastique CGI, orca, dolphin, flying, bird wings, airborne flight";

export function composeVideoPrompt(parts: VideoPromptParts): string {
  return [parts.subject, parts.setting, parts.motion, parts.camera]
    .map((s) => s.trim())
    .filter(Boolean)
    .join(", ");
}

export function suggestNegative(parts: VideoPromptParts): string {
  const blob = `${parts.subject} ${parts.setting} ${parts.motion}`.toLowerCase();
  const marine =
    /baleine|whale|orque|orca|dauphin|dolphin|océan|ocean|mer|sea|marin/.test(
      blob,
    );
  return marine ? `${WAN_NEG_BASE}, ${WAN_NEG_MARINE}` : WAN_NEG_BASE;
}
