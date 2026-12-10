/** Guide de prompt structuré — compose un prompt pro à partir de champs. */

export interface PromptParts {
  subject: string;
  setting: string;
  style: string;
  lighting: string;
  mood: string;
  camera: string;
  details: string;
  colors: string;
}

export const EMPTY_PROMPT_PARTS: PromptParts = {
  subject: "",
  setting: "",
  style: "",
  lighting: "",
  mood: "",
  camera: "",
  details: "",
  colors: "",
};

export const PROMPT_FIELDS: {
  key: keyof PromptParts;
  label: string;
  hint: string;
  placeholder: string;
  examples: string[];
}[] = [
  {
    key: "subject",
    label: "Sujet",
    hint: "Qui ou quoi est au centre de l’image ?",
    placeholder: "ex. une bouteille de parfum en verre",
    examples: [
      "une bouteille de parfum en verre",
      "un portrait de femme",
      "une sneaker blanche moderne",
      "un chat roux assis",
      "un bol de ramen fumant",
      "un logo marque café",
      "un explorateur en manteau",
      "une goutte d’eau sur une feuille",
      "un salon haussmannien",
      "une rue nocturne sous la pluie",
    ],
  },
  {
    key: "setting",
    label: "Lieu / décor",
    hint: "Où se passe la scène ?",
    placeholder: "ex. studio photo, fond seamless gris",
    examples: [
      "fond seamless beige",
      "studio photo, fond gris clair",
      "forêt brumeuse au petit matin",
      "appartement haussmannien",
      "intérieur près d’une grande fenêtre",
      "table de restaurant, bois sombre",
      "quartier tokyoïte, enseignes néon",
      "falaise face à une mer orageuse",
      "jardin après la pluie",
      "fond uni blanc",
    ],
  },
  {
    key: "style",
    label: "Style",
    hint: "Médium ou esthétique visuelle.",
    placeholder: "ex. photo produit réaliste",
    examples: [
      "photo produit réaliste",
      "photo cinéma 35 mm",
      "illustration plate",
      "aquarelle",
      "rendu 3D",
      "photo culinaire",
      "cinéma cyberpunk",
      "illustration digitale semi-réaliste",
      "photo architecture d’intérieur",
      "photo macro réaliste",
    ],
  },
  {
    key: "lighting",
    label: "Éclairage",
    hint: "Comment la lumière tombe-t-elle ?",
    placeholder: "ex. softbox latérale, ombres douces",
    examples: [
      "softbox latérale, ombres douces",
      "heure dorée",
      "néon coloré",
      "lumière naturelle fenêtre",
      "éclairage trois points",
      "heure bleue, brume diffuse",
      "éclairage plat sans ombre",
      "lumière latérale chaude",
      "ciel orageux, éclairage dramatique",
      "contre-jour léger, lumière diffuse",
    ],
  },
  {
    key: "mood",
    label: "Ambiance",
    hint: "Émotion ou ton de l’image.",
    placeholder: "ex. premium, calme, luxueux",
    examples: [
      "premium, calme, luxueux",
      "dramatique",
      "joyeux",
      "mystérieux",
      "minimal",
      "intime, contemplatif",
      "gourmand, accueillant",
      "urbain, mélancolique",
      "aventure, détermination",
      "fragile, poétique",
    ],
  },
  {
    key: "camera",
    label: "Cadrage / caméra",
    hint: "Angle, focale, composition.",
    placeholder: "ex. plan rapproché, 85 mm, centré",
    examples: [
      "plan rapproché, 85 mm, centré",
      "vue de dessus",
      "contre-plongée",
      "règle des tiers",
      "macro",
      "plan poitrine, profondeur de champ",
      "vue 3/4 légère, 50 mm",
      "grand angle, ligne de fuite",
      "plan américain",
      "grand angle rectifié, vue d’angle",
    ],
  },
  {
    key: "details",
    label: "Détails",
    hint: "Textures, qualité, éléments importants.",
    placeholder: "ex. reflets nets, texture verre, haute définition",
    examples: [
      "reflets nets, texture verre",
      "peau détaillée",
      "bokeh",
      "grain film",
      "bord net",
      "ombre portée douce",
      "vapeur visible",
      "gouttes de pluie, asphalté mouillé",
      "textures lin, bois, plantes",
      "reflets dans la goutte, nervures",
    ],
  },
  {
    key: "colors",
    label: "Couleurs",
    hint: "Palette dominante.",
    placeholder: "ex. tons terre, accent or",
    examples: [
      "tons terre, accent or",
      "noir et blanc",
      "pastel",
      "contraste cyan/orange",
      "blanc, gris, accent noir",
      "verts profonds, gris bleuté",
      "brun café et crème",
      "roux, beige, vert ciboule",
      "contraste cyan/magenta",
      "beige, blanc cassé, vert olive",
    ],
  },
];

export function composePrompt(parts: PromptParts): string {
  return PROMPT_FIELDS.map((f) => parts[f.key].trim())
    .filter(Boolean)
    .join(", ");
}

export function promptCompleteness(parts: PromptParts): {
  score: number;
  missing: string[];
} {
  const essential: (keyof PromptParts)[] = ["subject", "style", "lighting"];
  const useful: (keyof PromptParts)[] = [
    "setting",
    "mood",
    "camera",
    "details",
    "colors",
  ];
  const missing: string[] = [];
  let score = 0;
  for (const key of essential) {
    if (parts[key].trim()) score += 22;
    else missing.push(PROMPT_FIELDS.find((f) => f.key === key)!.label);
  }
  for (const key of useful) {
    if (parts[key].trim()) score += 7;
  }
  return { score: Math.min(100, score), missing };
}

/** Exemples pour le champ négatif (à éviter) — ~10. */
export const NEGATIVE_EXAMPLES: string[] = [
  "flou, basse résolution, filigrane, texte illisible, artefacts, surexposition",
  "mains déformées, doigts en trop, visage asymétrique, yeux croisés",
  "mains, fond encombré, ombres dures, reflets brûlants, logo illisible",
  "photo bruitée, détails minuscules, scène complexe, dégradés sales",
  "surimpression, double exposition, cadre coupé, composition bancale",
  "couleurs criardes, saturation excessive, contraste brûlé",
  "plastique cheap, texture plastique, rendu CGI bas de gamme",
  "personnes en arrière-plan, foule, éléments distrayants",
  "texte illisible, typographie cassée, lettres manquantes",
  "bruit numérique, JPEG artefacts, banding, moiré",
];

/** @deprecated préférer NEGATIVE_EXAMPLES */
export const NEGATIVE_PRESETS: { id: string; label: string; value: string }[] = [
  { id: "photo", label: "Photo propre", value: NEGATIVE_EXAMPLES[0]! },
  { id: "people", label: "Personnes", value: NEGATIVE_EXAMPLES[1]! },
  { id: "product", label: "Produit", value: NEGATIVE_EXAMPLES[2]! },
  { id: "logo", label: "Logo / icône", value: NEGATIVE_EXAMPLES[3]! },
];

export const SIZE_PRESETS: { label: string; width: number; height: number }[] = [
  { label: "Carré 1:1", width: 1024, height: 1024 },
  { label: "Portrait 3:4", width: 896, height: 1152 },
  { label: "Paysage 4:3", width: 1152, height: 896 },
  { label: "Wide 16:9", width: 1280, height: 720 },
  { label: "Story 9:16", width: 768, height: 1344 },
];
