import { VoiceButton } from "./VoiceButton";
import { useStudio } from "../state/store";

export function SidePanel() {
  const prompt = useStudio((s) => s.prompt);
  const negativePrompt = useStudio((s) => s.negativePrompt);
  const seed = useStudio((s) => s.seed);
  const strength = useStudio((s) => s.strength);
  const genMode = useStudio((s) => s.genMode);
  const generating = useStudio((s) => s.generating);
  const layers = useStudio((s) => s.layers);
  const activeLayerId = useStudio((s) => s.activeLayerId);
  const curves = useStudio((s) => s.curves);
  const brushSize = useStudio((s) => s.brushSize);
  const brushColor = useStudio((s) => s.brushColor);
  const textDraft = useStudio((s) => s.textDraft);
  const canvasWidth = useStudio((s) => s.canvasWidth);
  const canvasHeight = useStudio((s) => s.canvasHeight);

  const setPrompt = useStudio((s) => s.setPrompt);
  const setNegativePrompt = useStudio((s) => s.setNegativePrompt);
  const setSeed = useStudio((s) => s.setSeed);
  const setStrength = useStudio((s) => s.setStrength);
  const setGenMode = useStudio((s) => s.setGenMode);
  const generate = useStudio((s) => s.generate);
  const setActiveLayer = useStudio((s) => s.setActiveLayer);
  const updateLayer = useStudio((s) => s.updateLayer);
  const removeLayer = useStudio((s) => s.removeLayer);
  const reorderLayer = useStudio((s) => s.reorderLayer);
  const clearMask = useStudio((s) => s.clearMask);
  const setCurves = useStudio((s) => s.setCurves);
  const applyCurvesToActive = useStudio((s) => s.applyCurvesToActive);
  const setBrushSize = useStudio((s) => s.setBrushSize);
  const setBrushColor = useStudio((s) => s.setBrushColor);
  const setTextDraft = useStudio((s) => s.setTextDraft);
  const exportComposite = useStudio((s) => s.exportComposite);
  const handoff = useStudio((s) => s.handoff);
  const undo = useStudio((s) => s.undo);
  const redo = useStudio((s) => s.redo);

  const active = layers.find((l) => l.id === activeLayerId);

  return (
    <aside className="side-panel">
      <section className="panel-section">
        <h2>Génération</h2>
        <div className="field">
          <label htmlFor="prompt">Prompt</label>
          <textarea
            id="prompt"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Décrivez l’image…"
          />
        </div>
        <div className="row" style={{ marginBottom: 10 }}>
          <VoiceButton />
          <button type="button" className="btn" onClick={undo}>
            Annuler
          </button>
          <button type="button" className="btn" onClick={redo}>
            Rétablir
          </button>
        </div>
        <div className="field">
          <label htmlFor="neg">Négatif</label>
          <input
            id="neg"
            value={negativePrompt}
            onChange={(e) => setNegativePrompt(e.target.value)}
          />
        </div>
        <div className="row">
          <div className="field">
            <label htmlFor="mode">Mode</label>
            <select
              id="mode"
              value={genMode}
              onChange={(e) => setGenMode(e.target.value as typeof genMode)}
            >
              <option value="txt2img">Texte → image</option>
              <option value="img2img">Image → image</option>
              <option value="inpaint">Regénérer zone</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="seed">Seed</label>
            <input
              id="seed"
              type="number"
              value={seed}
              onChange={(e) => setSeed(Number(e.target.value))}
            />
          </div>
        </div>
        <div className="slider-row">
          <span>Force</span>
          <input
            type="range"
            min={0.1}
            max={1}
            step={0.05}
            value={strength}
            onChange={(e) => setStrength(Number(e.target.value))}
          />
          <span>{strength.toFixed(2)}</span>
        </div>
        <div className="meta" style={{ marginBottom: 8 }}>
          {canvasWidth}×{canvasHeight}
          {active?.meta ? ` · ${active.meta.engine} · seed ${active.meta.seed}` : ""}
        </div>
        <div className="row">
          <button
            type="button"
            className="btn btn-primary"
            disabled={generating}
            onClick={() => void generate()}
          >
            {generating ? "Génération…" : "Générer"}
          </button>
          <button type="button" className="btn" onClick={clearMask}>
            Effacer masque
          </button>
        </div>
      </section>

      <section className="panel-section">
        <h2>Calques</h2>
        <div className="layer-list">
          {[...layers].reverse().map((layer) => (
            <div
              key={layer.id}
              className={`layer-item${layer.id === activeLayerId ? " active" : ""}`}
              onClick={() => setActiveLayer(layer.id)}
            >
              <input
                type="checkbox"
                checked={layer.visible}
                onChange={(e) => {
                  e.stopPropagation();
                  updateLayer(layer.id, { visible: e.target.checked });
                }}
                aria-label="Visible"
              />
              <div>
                <div>{layer.name}</div>
                <div className="meta">
                  opacité {Math.round(layer.opacity * 100)}%
                </div>
              </div>
              <img src={layer.src} alt="" />
            </div>
          ))}
          {layers.length === 0 ? (
            <p className="meta">Aucun calque pour l’instant.</p>
          ) : null}
        </div>
        {active ? (
          <div style={{ marginTop: 10 }}>
            <div className="slider-row">
              <span>Opacité</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={active.opacity}
                onChange={(e) =>
                  updateLayer(active.id, { opacity: Number(e.target.value) })
                }
              />
              <span>{Math.round(active.opacity * 100)}</span>
            </div>
            <div className="row">
              <button
                type="button"
                className="btn"
                onClick={() => reorderLayer(active.id, "up")}
              >
                Monter
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => reorderLayer(active.id, "down")}
              >
                Descendre
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => removeLayer(active.id)}
              >
                Suppr.
              </button>
            </div>
          </div>
        ) : null}
      </section>

      <section className="panel-section">
        <h2>Réglages (édition lourde)</h2>
        {(
          [
            ["shadow", "Ombres"],
            ["mid", "Milieux"],
            ["highlight", "Hautes lumières"],
            ["contrast", "Contraste"],
            ["brightness", "Luminosité"],
          ] as const
        ).map(([key, label]) => (
          <div className="slider-row" key={key}>
            <span>{label}</span>
            <input
              type="range"
              min={-1}
              max={1}
              step={0.05}
              value={curves[key]}
              onChange={(e) => setCurves({ [key]: Number(e.target.value) })}
            />
            <span>{curves[key].toFixed(2)}</span>
          </div>
        ))}
        <div className="slider-row">
          <span>Pinceau</span>
          <input
            type="range"
            min={4}
            max={120}
            value={brushSize}
            onChange={(e) => setBrushSize(Number(e.target.value))}
          />
          <span>{brushSize}</span>
        </div>
        <div className="field">
          <label htmlFor="brushColor">Couleur pinceau</label>
          <input
            id="brushColor"
            type="color"
            value={brushColor}
            onChange={(e) => setBrushColor(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="textDraft">Texte calque</label>
          <input
            id="textDraft"
            value={textDraft}
            onChange={(e) => setTextDraft(e.target.value)}
          />
        </div>
        <button
          type="button"
          className="btn btn-primary"
          style={{ width: "100%" }}
          onClick={() => void applyCurvesToActive()}
        >
          Appliquer courbes au calque
        </button>
      </section>

      <section className="panel-section">
        <h2>Export & ponts</h2>
        <div className="row" style={{ marginBottom: 8 }}>
          <button type="button" className="btn" onClick={() => void exportComposite("png")}>
            PNG
          </button>
          <button type="button" className="btn" onClick={() => void exportComposite("jpeg")}>
            JPG
          </button>
          <button type="button" className="btn" onClick={() => void exportComposite("webp")}>
            WebP
          </button>
        </div>
        <div className="row">
          <button type="button" className="btn" onClick={() => void handoff("video")}>
            Prêt vidéo
          </button>
          <button type="button" className="btn" onClick={() => void handoff("3d")}>
            Prêt 3D
          </button>
        </div>
        <p className="meta" style={{ marginTop: 8 }}>
          Les ponts enregistrent image + JSON dans Documents/StudioCreatif/projects/_handoffs
          pour les futurs ateliers.
        </p>
      </section>
    </aside>
  );
}
