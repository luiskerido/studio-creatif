import type { ToolId } from "../lib/types";
import { useStudio } from "../state/store";

const TOOLS: { id: ToolId; label: string; glyph: string }[] = [
  { id: "select", label: "Sélect.", glyph: "▢" },
  { id: "hand", label: "Main", glyph: "✋" },
  { id: "mask", label: "Masque", glyph: "◐" },
  { id: "brush", label: "Pinceau", glyph: "✎" },
  { id: "eraser", label: "Gomme", glyph: "⌫" },
  { id: "text", label: "Texte", glyph: "T" },
  { id: "crop", label: "Recadrer", glyph: "✂" },
];

export function ToolRail() {
  const tool = useStudio((s) => s.tool);
  const setTool = useStudio((s) => s.setTool);
  const addTextLayer = useStudio((s) => s.addTextLayer);

  return (
    <aside className="tool-rail" aria-label="Outils">
      {TOOLS.map((t) => (
        <button
          key={t.id}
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
      ))}
    </aside>
  );
}
