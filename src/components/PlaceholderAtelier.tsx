import type { AtelierId } from "../lib/types";
import { useStudio } from "../state/store";

const COPY: Record<
  Exclude<AtelierId, "image" | "vector" | "video">,
  { title: string; body: string; phase: string }
> = {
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

export function PlaceholderAtelier({
  id,
}: {
  id: Exclude<AtelierId, "image" | "vector" | "video">;
}) {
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
