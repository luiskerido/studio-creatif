import { lazy, Suspense, useEffect, useRef } from "react";
import { ImageAtelier } from "./components/ImageAtelier";
import { PlaceholderAtelier } from "./components/PlaceholderAtelier";
import { VectorAtelier } from "./components/VectorAtelier";
import { VideoAtelier } from "./components/VideoAtelier";
import { WithHelp } from "./components/HelpPin";
import { KeyboardShortcuts } from "./components/KeyboardShortcuts";
import type { AtelierId } from "./lib/types";
import { listProjects } from "./lib/api";
import { useStudio } from "./state/store";

const ThreeDAtelier = lazy(() =>
  import("./components/ThreeDAtelier").then((m) => ({ default: m.ThreeDAtelier })),
);

const ATELIERS: { id: AtelierId; label: string; help: string }[] = [
  { id: "image", label: "Image", help: "Atelier image : générer et retoucher des images." },
  {
    id: "vector",
    label: "Vecteur",
    help: "Atelier vecteur : outils pro, IA locale → SVG, export SVG/PDF.",
  },
  {
    id: "video",
    label: "Vidéo",
    help: "Atelier vidéo : timeline stills / Wan, export MP4 local.",
  },
  {
    id: "three-d",
    label: "3D",
    help: "Atelier 3D : photo ou prompt → Hunyuan/relief, export STL/3MF vers Bambu Studio (X2D).",
  },
  {
    id: "animation",
    label: "Animation",
    help: "Atelier animation — prévu plus tard dans la feuille de route.",
  },
];

export default function App() {
  const atelier = useStudio((s) => s.atelier);
  const setAtelier = useStudio((s) => s.setAtelier);
  const name = useStudio((s) => s.name);
  const setName = useStudio((s) => s.setName);
  const status = useStudio((s) => s.status);
  const jobProgress = useStudio((s) => s.jobProgress);
  const jobPhase = useStudio((s) => s.jobPhase);
  const engineLabel = useStudio((s) => s.engineLabel);
  const cuda = useStudio((s) => s.cuda);
  const probeEngine = useStudio((s) => s.probeEngine);
  const save = useStudio((s) => s.save);
  const open = useStudio((s) => s.open);
  const newProject = useStudio((s) => s.newProject);
  const importImageFile = useStudio((s) => s.importImageFile);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void probeEngine();
    const id = window.setInterval(() => void probeEngine(), 15000);
    return () => window.clearInterval(id);
  }, [probeEngine]);

  const openExisting = async () => {
    try {
      const data = await listProjects();
      const projects = data.projects as { id: string; name: string }[];
      if (!projects.length) {
        useStudio.getState().setStatus("Aucun projet sauvé pour l’instant");
        return;
      }
      const choice = window.prompt(
        `Projets disponibles:\n${projects.map((p) => p.id).join("\n")}\n\nEntrez l’id :`,
        projects[0].id,
      );
      if (choice) await open(choice);
    } catch (e) {
      useStudio
        .getState()
        .setStatus(e instanceof Error ? e.message : "Ouverture impossible");
    }
  };

  return (
    <div className="shell">
      <KeyboardShortcuts />
      <header className="topbar">
        <div className="brand">
          <img
            className="brand-mark"
            src="/logo.svg"
            width={28}
            height={28}
            alt=""
            aria-hidden
          />
          <div>
            <div className="brand-name">Studio Créatif</div>
            <input
              aria-label="Nom du projet"
              value={name}
              onChange={(e) => setName(e.target.value)}
              style={{
                background: "transparent",
                border: "none",
                color: "var(--ink-muted)",
                padding: 0,
                width: 160,
                fontSize: 12,
              }}
            />
          </div>
        </div>

        <nav className="atelier-tabs" aria-label="Ateliers">
          {ATELIERS.map((a) => (
            <WithHelp key={a.id} help={a.help}>
              <button
                type="button"
                className={`tab${atelier === a.id ? " active" : ""}`}
                onClick={() => setAtelier(a.id)}
              >
                {a.label}
              </button>
            </WithHelp>
          ))}
        </nav>

        <div className="top-actions">
          <WithHelp help="Créer un projet vide et réinitialiser le canevas.">
            <button type="button" className="btn" onClick={newProject}>
              Nouveau
            </button>
          </WithHelp>
          <WithHelp help="Ouvrir un projet déjà sauvé dans Documents/StudioCreatif.">
            <button type="button" className="btn" onClick={() => void openExisting()}>
              Ouvrir
            </button>
          </WithHelp>
          <WithHelp help="Enregistrer le projet (calques, prompt, format) sur le disque local.">
            <button type="button" className="btn" onClick={() => void save()}>
              Sauver
            </button>
          </WithHelp>
          <WithHelp help="Importer une image depuis votre ordinateur comme nouveau calque.">
            <button type="button" className="btn" onClick={() => fileRef.current?.click()}>
              Importer
            </button>
          </WithHelp>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void importImageFile(file);
              e.target.value = "";
            }}
          />
        </div>
      </header>

      <main style={{ minHeight: 0, height: "100%" }}>
        {atelier === "image" ? (
          <ImageAtelier />
        ) : atelier === "vector" ? (
          <VectorAtelier />
        ) : atelier === "video" ? (
          <VideoAtelier />
        ) : atelier === "three-d" ? (
          <Suspense
            fallback={
              <div className="placeholder-atelier">
                <p className="meta">Chargement atelier 3D…</p>
              </div>
            }
          >
            <ThreeDAtelier />
          </Suspense>
        ) : (
          <PlaceholderAtelier id={atelier} />
        )}
      </main>

      <footer className="status">
        <span className="status-main">
          <span className={`dot${engineLabel !== "hors ligne" && engineLabel !== "—" ? " ok" : ""}`} />
          <strong>{status}</strong>
          {jobProgress != null ? (
            <span className="job-progress" aria-live="polite">
              <span className="job-progress-track">
                <span
                  className="job-progress-fill"
                  style={{ width: `${Math.max(2, Math.min(100, jobProgress))}%` }}
                />
              </span>
              <span className="job-progress-label">
                {jobPhase ? `${jobPhase} · ` : ""}
                {jobProgress}&nbsp;%
              </span>
            </span>
          ) : null}
        </span>
        <span className="meta">
          Moteur {engineLabel}
          {cuda ? " · CUDA" : " · CPU/procédural"}
        </span>
      </footer>
    </div>
  );
}
