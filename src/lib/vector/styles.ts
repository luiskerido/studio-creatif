/** Presets IA → vectorisation : Corel / clipart bureau + réaliste fidèle. */

export type AiVectorStyleId = string;

export type AiVectorStyleDef = {
  id: string;
  label: string;
  group: string;
  hint: string;
  /** Préfixe prompt (avant le sujet) — optionnel. */
  prefix?: string;
  suffix: string;
  negative: string;
  trace: "color" | "bw";
  colors: number;
  size?: number;
  /** 0–1, précision de vectorisation. */
  detail?: number;
  maxSide?: number;
};

const NEG_CLIP =
  "photo, photorealistic DSLR, film grain, blur, noise, watermark, busy background, soft airbrush, pencil sketch, handwriting, text overlay, mockup on screen, UI chrome";

const NEG_REAL =
  "cartoon, clipart, thick black outline, microsoft publisher, logo mark, watermark, text overlay, collage, low resolution, heavy noise, plastic doll";

export const AI_VECTOR_STYLE_LIST: AiVectorStyleDef[] = [
  // —— Corel / galerie bureau 90–2000 ——
  {
    id: "corel-gallery-90s",
    label: "Corel Gallery 90s",
    group: "Corel / bureau 90–2000",
    hint: "Bibliothèque CorelDRAW classique, objets du quotidien",
    prefix: "classic CorelDRAW clipart gallery illustration of ",
    suffix:
      ", 1990s Corel Gallery / Corel MegaGallery style, bright saturated solid colors, soft cel-like flat shading in few tones, clean commercial clip art, everyday object or character, white background, print-ready vector clipart like CorelDRAW CD-ROM libraries, no photo",
    negative: NEG_CLIP,
    trace: "color",
    colors: 12,
    size: 896,
    detail: 0.78,
    maxSide: 1400,
  },
  {
    id: "corel-2000",
    label: "Corel 2000 / XP",
    group: "Corel / bureau 90–2000",
    hint: "Cliparts Office / Corel début 2000, un peu plus lisses",
    prefix: "early 2000s CorelDRAW and Microsoft Office clip art of ",
    suffix:
      ", Windows XP era Office clipart, CorelDRAW 10 style, glossy but flat color cells, cheerful business and lifestyle motifs, fine internal details, pure white background, catalog clip art asset, vector friendly, high detail",
    negative: NEG_CLIP,
    trace: "color",
    colors: 14,
    size: 896,
    detail: 0.8,
    maxSide: 1400,
  },
  {
    id: "corel-hemera",
    label: "Détouré type Hemera",
    group: "Corel / bureau 90–2000",
    hint: "Sujet découpé net façon Photo-Objects",
    prefix: "cutout stock illustration of ",
    suffix:
      ", Hemera Photo-Objects / Corel cutout clipart style, subject isolated on pure white, clean silhouette edge, slightly realistic but posterized colors with many small facets, 2000s stock CD clipart, ready to drop in CorelDRAW, intricate detail",
    negative: `${NEG_CLIP}, full scene background, room interior`,
    trace: "color",
    colors: 16,
    size: 1024,
    detail: 0.86,
    maxSide: 1600,
  },
  {
    id: "corel-masterclips",
    label: "MasterClips / WordPerfect",
    group: "Corel / bureau 90–2000",
    hint: "Cliparts WordPerfect / MasterClips très colorés",
    prefix: "1990s MasterClips WordPerfect clipart of ",
    suffix:
      ", MasterClips style, loud primary colors, detailed cartoon commercial art, classroom and office metaphor, white background, classic desktop publishing clip art, crisp edges",
    negative: NEG_CLIP,
    trace: "color",
    colors: 12,
    size: 896,
    detail: 0.78,
    maxSide: 1400,
  },
  {
    id: "corel-business",
    label: "Métaphore business 90s",
    group: "Corel / bureau 90–2000",
    hint: "Poignées de main, cibles, graphiques cartoon",
    prefix: "1990s business metaphor clipart of ",
    suffix:
      ", CorelDRAW business clipart, handshake target rocket chart metaphors, flat bright colors with internal detail, white background, stock presentation art from the 90s",
    negative: NEG_CLIP,
    trace: "color",
    colors: 12,
    detail: 0.78,
    maxSide: 1400,
  },

  // —— Réaliste / quasi photo ——
  {
    id: "vector-photo",
    label: "Quasi-photo (aplat dense)",
    group: "Réaliste / fidèle",
    hint: "Beaucoup de tons — proche d’une photo posterisée",
    prefix: "extremely detailed vector illustration of ",
    suffix:
      ", photorealistic subject translated into dense flat color facets, Adobe Illustrator Image Trace high-fidelity, dozens of tonal regions, micro details preserved, sharp silhouette, plain neutral background, museum-quality vector posterization",
    negative: NEG_REAL,
    trace: "color",
    colors: 24,
    size: 1024,
    detail: 0.95,
    maxSide: 1600,
  },
  {
    id: "vector-portrait",
    label: "Portrait vectoriel fidèle",
    group: "Réaliste / fidèle",
    hint: "Visage / personne, tons chair détaillés",
    prefix: "ultra detailed vector portrait of ",
    suffix:
      ", realistic facial features as many layered flat color shapes, fine skin tone facets, hair strands as color cells, Illustrator live trace portrait max detail, plain background, faithful likeness",
    negative: `${NEG_REAL}, anime, chibi, logo`,
    trace: "color",
    colors: 28,
    size: 1024,
    detail: 0.96,
    maxSide: 1600,
  },
  {
    id: "vector-product",
    label: "Produit réaliste",
    group: "Réaliste / fidèle",
    hint: "Objet packshot quasi photo",
    prefix: "ultra detailed studio product vector study of ",
    suffix:
      ", realistic product packshot as dense vector flats, accurate materials reflections as color cells, logos and seams preserved, white or soft gray background, commercial catalog vector",
    negative: NEG_REAL,
    trace: "color",
    colors: 22,
    size: 1024,
    detail: 0.93,
    maxSide: 1600,
  },
  {
    id: "vector-nature",
    label: "Nature fidèle",
    group: "Réaliste / fidèle",
    hint: "Animal / plante détaillés",
    prefix: "ultra detailed natural history vector illustration of ",
    suffix:
      ", realistic animal or plant as fine flat-color vector, accurate anatomy markings fur feathers leaves, dense posterization, plain background, field-guide quality",
    negative: NEG_REAL,
    trace: "color",
    colors: 22,
    size: 1024,
    detail: 0.94,
    maxSide: 1600,
  },

  // —— Contemporain ——
  {
    id: "icon",
    label: "Icône plate",
    group: "Contemporain",
    hint: "Picto UI simple",
    suffix:
      ", flat vector icon, solid flat colors, simple geometric shapes, centered, plain solid background, high contrast, clip art clean",
    negative: NEG_CLIP,
    trace: "color",
    colors: 5,
    detail: 0.55,
  },
  {
    id: "mark",
    label: "Marque / logo",
    group: "Contemporain",
    hint: "Emblème 2–3 couleurs",
    suffix:
      ", minimal logo mark, bold flat shapes, 2-3 solid colors max, centered emblem, clean hard edges, plain solid background",
    negative: `${NEG_CLIP}, people, tiny details`,
    trace: "color",
    colors: 4,
    detail: 0.55,
  },
  {
    id: "mono",
    label: "Monochrome",
    group: "Contemporain",
    hint: "Silhouette N&B",
    suffix:
      ", single color silhouette pictogram, black on pure white, bold clip art, centered, ultra clean edges",
    negative: `${NEG_CLIP}, gray gradients, multiple colors`,
    trace: "bw",
    colors: 2,
    detail: 0.7,
  },
  {
    id: "sticker",
    label: "Sticker moderne",
    group: "Contemporain",
    hint: "Contour blanc épais",
    suffix:
      ", die-cut sticker, thick white outline, flat bright colors, centered, plain background",
    negative: NEG_CLIP,
    trace: "color",
    colors: 6,
    detail: 0.58,
  },

  // —— Autres époques ——
  {
    id: "clipart-50s",
    label: "Années 50",
    group: "Autres époques",
    hint: "Pub mid-century",
    suffix:
      ", 1950s mid-century advertising clip art, limited pastel solids, thick outlines, plain background",
    negative: NEG_CLIP,
    trace: "color",
    colors: 5,
    detail: 0.58,
  },
  {
    id: "clipart-70s",
    label: "Années 70",
    group: "Autres époques",
    hint: "Groovy / terre",
    suffix:
      ", 1970s groovy clip art, warm earth solid fills, thick outlines, plain background",
    negative: NEG_CLIP,
    trace: "color",
    colors: 5,
    detail: 0.58,
  },
  {
    id: "clipart-80s",
    label: "Années 80",
    group: "Autres époques",
    hint: "Memphis / néon",
    suffix:
      ", 1980s memphis clip art, neon solids, geometric flat shapes, plain background",
    negative: NEG_CLIP,
    trace: "color",
    colors: 6,
    detail: 0.58,
  },
  {
    id: "clipart-comic",
    label: "BD / comic",
    group: "Autres époques",
    hint: "Encre + aplats",
    suffix:
      ", comic book clip art, cel flat colors, thick ink outlines, plain background",
    negative: NEG_CLIP,
    trace: "color",
    colors: 5,
    detail: 0.6,
  },
];

export const AI_VECTOR_STYLES: Record<string, AiVectorStyleDef> = Object.fromEntries(
  AI_VECTOR_STYLE_LIST.map((s) => [s.id, s]),
);

export function aiStyleGroups(): { group: string; styles: AiVectorStyleDef[] }[] {
  const map = new Map<string, AiVectorStyleDef[]>();
  for (const s of AI_VECTOR_STYLE_LIST) {
    const list = map.get(s.group) ?? [];
    list.push(s);
    map.set(s.group, list);
  }
  return [...map.entries()].map(([group, styles]) => ({ group, styles }));
}
