import type { AtelierId } from "../lib/types";
import { useStudio } from "../state/store";

const COPY: Record<
  Exclude<AtelierId, "image">,
  { title: string; body: string; phase: string }
> = {
  vector: {
    title: "Atelier vecteur",
    body: "Crayon, formes, texte, vectorisation d’image, export SVG. Prévu après l’atelier image stable.",
    phase: "Phase 5 — roadmap",
  },
  video: {
    title: "Atelier vidéo courte",
    body: "Importer, couper, image → clip de quelques secondes, export. Utilisez dès maintenant « Prêt vidéo » depuis l’atelier image.",
    phase: "Phase 5 — roadmap",
  },
  "three-d": {
    title: "Atelier 3D",
    body: "Image → objet à tourner et exporter. Utilisez « Prêt 3D » pour préparer un sujet isolé.",
    phase: "Phase 5 — roadmap",
  },
  animation: {
    title: "Atelier animation",
    body: "Timeline courte et motion sur calques. Après vecteur / vidéo.",
    phase: "Phase 5 — roadmap",
  },
};

export function PlaceholderAtelier({ id }: { id: Exclude<AtelierId, "image"> }) {
  const setAtelier = useStudio((s) => s.setAtelier);
  const info = COPY[id];

  return (
    <div className="placeholder-atelier">
      <div>
        <p className="meta">{info.phase}</p>
        <h1>{info.title}</h1>
        <p>{info.body}</p>
        <button type="button" className="btn btn-primary" onClick={() => setAtelier("image")}>
          Retour à l’atelier image
        </button>
      </div>
    </div>
  );
}
