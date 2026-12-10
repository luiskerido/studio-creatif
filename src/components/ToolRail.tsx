import type { ToolId } from "../lib/types";
import { useStudio } from "../state/store";
import { WithHelp } from "./HelpPin";

const TOOLS: { id: ToolId; label: string; glyph: string; help: string }[] = [
  {
    id: "select",
    label: "Sélect.",
    glyph: "▢",
    help: "Tracer un rectangle de sélection (recadrage, composition).",
  },
  {
    id: "wand",
    label: "Baguette",
    glyph: "✧",
    help: "Sélection rapide par couleur proche du clic (approximation locale).",
  },
  {
    id: "hand",
    label: "Main",
    glyph: "✋",
    help: "Navigation — déplacer la vue sans modifier l’image.",
  },
  {
    id: "mask",
    label: "Masque",
    glyph: "◐",
    help: "Peindre la zone à regénérer (mode Regénérer zone).",
  },
  {
    id: "brush",
    label: "Pinceau",
    glyph: "✎",
    help: "Dessiner à main levée sur le calque actif.",
  },
  {
    id: "clone",
    label: "Tampon",
    glyph: "◎",
    help: "Retouche locale : Alt+clic pour la source, puis peindre pour cloner.",
  },
  {
    id: "blur_local",
    label: "Flou",
    glyph: "◌",
    help: "Adoucir localement en peignant sur le calque.",
  },
  {
    id: "eraser",
    label: "Gomme",
    glyph: "⌫",
    help: "Effacer des pixels du calque, ou du masque si masque actif.",
  },
  {
    id: "text",
    label: "Texte",
    glyph: "T",
    help: "Ajouter un calque texte (contenu dans Réglages).",
  },
  {
    id: "crop",
    label: "Recadrer",
    glyph: "✂",
    help: "Découpe le canevas à la sélection active.",
  },
  {
    id: "eyedropper",
    label: "Pipette",
    glyph: "⌖",
    help: "Prélever une couleur sur le canvas pour le pinceau.",
  },
];

export function ToolRail() {
  const tool = useStudio((s) => s.tool);
  const setTool = useStudio((s) => s.setTool);
  const addTextLayer = useStudio((s) => s.addTextLayer);

  return (
    <aside className="tool-rail" aria-label="Outils">
      {TOOLS.map((t) => (
        <WithHelp key={t.id} help={t.help}>
          <button
            type="button"
            className={`tool${tool === t.id ? " active" : ""}`}
            onClick={() => {
              setTool(t.id);
              if (t.id === "text") addTextLayer();
            }}
          >
            <span className="glyph" aria-hidden>
              {t.glyph}
            </span>
            {t.label}
          </button>
        </WithHelp>
      ))}
    </aside>
  );
}
