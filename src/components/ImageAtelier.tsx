import { PRESETS } from "../lib/presets";
import { useStudio } from "../state/store";
import { CanvasViewport } from "./CanvasViewport";
import { SidePanel } from "./SidePanel";
import { ToolRail } from "./ToolRail";

export function ImageAtelier() {
  const preset = useStudio((s) => s.preset);
  const setPreset = useStudio((s) => s.setPreset);

  return (
    <div className="workspace">
      <ToolRail />
      <div className="canvas-zone">
        <div className="preset-bar" role="toolbar" aria-label="Presets métiers">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`chip${preset === p.id ? " active" : ""}`}
              title={p.hint}
              onClick={() => setPreset(p.id)}
            >
              {p.label}
            </button>
          ))}
        </div>
        <CanvasViewport />
      </div>
      <SidePanel />
    </div>
  );
}
