import { PRESETS } from "../lib/presets";
import { useStudio } from "../state/store";
import { CanvasViewport } from "./CanvasViewport";
import { WithHelp } from "./HelpPin";
import { SidePanel } from "./SidePanel";
import { ToolRail } from "./ToolRail";

export function ImageAtelier() {
  const preset = useStudio((s) => s.preset);
  const setPreset = useStudio((s) => s.setPreset);
  const zoom = useStudio((s) => s.zoom);
  const bumpZoom = useStudio((s) => s.bumpZoom);
  const setZoom = useStudio((s) => s.setZoom);
  const canvasWidth = useStudio((s) => s.canvasWidth);
  const canvasHeight = useStudio((s) => s.canvasHeight);
  const tool = useStudio((s) => s.tool);

  return (
    <div className="workspace">
      <ToolRail />
      <div className="canvas-zone">
        <div className="preset-bar" role="toolbar" aria-label="Presets métiers">
          {PRESETS.map((p) => (
            <WithHelp key={p.id} help={`${p.hint}. Format ${p.width}×${p.height}.`}>
              <button
                type="button"
                className={`chip${preset === p.id ? " active" : ""}`}
                onClick={() => setPreset(p.id)}
              >
                {p.label}
              </button>
            </WithHelp>
          ))}
        </div>
        <div className="canvas-chrome">
          <span className="meta">
            {canvasWidth}×{canvasHeight} · outil {tool}
          </span>
          <div className="zoom-controls">
            <WithHelp help="Zoom arrière (−)">
              <button type="button" className="btn btn-ghost" onClick={() => bumpZoom(-0.1)}>
                −
              </button>
            </WithHelp>
            <button type="button" className="btn btn-ghost" onClick={() => setZoom(1)}>
              {Math.round(zoom * 100)}%
            </button>
            <WithHelp help="Zoom avant (+)">
              <button type="button" className="btn btn-ghost" onClick={() => bumpZoom(0.1)}>
                +
              </button>
            </WithHelp>
          </div>
          <span className="meta chrome-hints">
            Ctrl+Entrée générer · Ctrl+Z · V sélect · W baguette · S tampon · 3 réglages
          </span>
        </div>
        <CanvasViewport />
      </div>
      <SidePanel />
    </div>
  );
}
