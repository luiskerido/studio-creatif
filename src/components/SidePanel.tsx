import { CROP_RATIOS, LOOK_PRESETS } from "../lib/adjustPresets";
import { SIZE_PRESETS } from "../lib/promptGuide";
import type { PanelTab } from "../lib/types";
import { PromptGuide } from "./PromptGuide";
import { VoiceButton } from "./VoiceButton";
import { WithHelp } from "./HelpPin";
import { useStudio } from "../state/store";

const TABS: { id: PanelTab; label: string }[] = [
  { id: "generate", label: "Générer" },
  { id: "layers", label: "Calques" },
  { id: "adjust", label: "Réglages" },
  { id: "export", label: "Export" },
];

const MODE_HELP: Record<string, string> = {
  txt2img: "Crée une image neuve à partir du texte.",
  img2img: "Transforme le calque actif selon le prompt (force = intensité).",
  inpaint: "Regénère seulement la zone blanche du masque.",
};

const TRANSFORM_OPS = [
  { op: "flip_h" as const, label: "Miroir H", help: "Retourner horizontalement." },
  { op: "flip_v" as const, label: "Miroir V", help: "Retourner verticalement." },
  { op: "rotate_90" as const, label: "90°", help: "Rotation 90° horaire." },
  { op: "straighten_ccw" as const, label: "−2°", help: "Redresser antihoraire." },
  { op: "straighten_cw" as const, label: "+2°", help: "Redresser horaire." },
  { op: "upscale_2x" as const, label: "2×", help: "Agrandir 2× (Lanczos, toujours local)." },
  { op: "denoise" as const, label: "Nettoyer", help: "Réduire le grain / bruit (filtre local, pas de cloud)." },
  { op: "sharpen" as const, label: "Netteté", help: "Renforcer les détails." },
  { op: "vignette" as const, label: "Vignette", help: "Assombrir les bords." },
  { op: "grain" as const, label: "Grain", help: "Grain film léger." },
  { op: "desaturate" as const, label: "N&B", help: "Désaturer le calque." },
  { op: "blur" as const, label: "Flou", help: "Flou gaussien léger." },
];

export function SidePanel() {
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
  const panelTab = useStudio((s) => s.panelTab);
  const engineLabel = useStudio((s) => s.engineLabel);
  const variationCount = useStudio((s) => s.variationCount);
  const showGrid = useStudio((s) => s.showGrid);
  const editPrompt = useStudio((s) => s.editPrompt);
  const editStrength = useStudio((s) => s.editStrength);
  const modelId = useStudio((s) => s.modelId);
  const modelOptions = useStudio((s) => s.modelOptions);

  const setSeed = useStudio((s) => s.setSeed);
  const setStrength = useStudio((s) => s.setStrength);
  const setGenMode = useStudio((s) => s.setGenMode);
  const generate = useStudio((s) => s.generate);
  const generateVariations = useStudio((s) => s.generateVariations);
  const transformActive = useStudio((s) => s.transformActive);
  const upscaleActive = useStudio((s) => s.upscaleActive);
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
  const setPanelTab = useStudio((s) => s.setPanelTab);
  const randomizeSeed = useStudio((s) => s.randomizeSeed);
  const duplicateActiveLayer = useStudio((s) => s.duplicateActiveLayer);
  const setTool = useStudio((s) => s.setTool);
  const setVariationCount = useStudio((s) => s.setVariationCount);
  const setCanvasSize = useStudio((s) => s.setCanvasSize);
  const toggleGrid = useStudio((s) => s.toggleGrid);
  const addTextLayer = useStudio((s) => s.addTextLayer);
  const setEditPrompt = useStudio((s) => s.setEditPrompt);
  const setEditStrength = useStudio((s) => s.setEditStrength);
  const setModelId = useStudio((s) => s.setModelId);
  const refreshModels = useStudio((s) => s.refreshModels);
  const editByPrompt = useStudio((s) => s.editByPrompt);
  const applyLookPreset = useStudio((s) => s.applyLookPreset);
  const resetCurves = useStudio((s) => s.resetCurves);
  const setSelectionToRatio = useStudio((s) => s.setSelectionToRatio);

  const active = layers.find((l) => l.id === activeLayerId);

  return (
    <aside className="side-panel side-panel--tabs">
      <div className="panel-tabs" role="tablist" aria-label="Panneau">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={panelTab === t.id}
            className={`panel-tab${panelTab === t.id ? " active" : ""}`}
            onClick={() => setPanelTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="panel-body" role="tabpanel">
        {panelTab === "generate" ? (
          <section className="panel-section panel-section--flush">
            <p className="guide">
              1. Guide ou prompt · 2. Générer · 3. Retouchez dans Calques / Réglages
            </p>

            <PromptGuide />

            <div className="field">
              <label htmlFor="modelId">Modèle</label>
              <div className="row">
                <select
                  id="modelId"
                  value={modelId}
                  onChange={(e) => setModelId(e.target.value)}
                  onFocus={() => void refreshModels()}
                >
                  {(modelOptions.length
                    ? modelOptions
                    : [
                        {
                          id: "auto",
                          label: "Auto (recommandé)",
                          available: true,
                        },
                      ]
                  ).map((m) => (
                    <option key={m.id} value={m.id} disabled={m.available === false}>
                      {m.label}
                      {m.available === false ? " — indisponible" : ""}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn"
                  onClick={() => void refreshModels()}
                  title="Actualiser la disponibilité"
                >
                  ↻
                </button>
              </div>
              <span className="field-hint">
                {modelOptions.find((m) => m.id === modelId)?.hint ||
                  "Choisissez Comfy, Diffusers ou Auto"}
                {modelOptions.find((m) => m.id === modelId)?.reason
                  ? ` · ${modelOptions.find((m) => m.id === modelId)?.reason}`
                  : ""}
              </span>
            </div>

            <div className="row" style={{ marginBottom: 10 }}>
              <WithHelp help="Dicter le prompt, ou dire « générer », « annuler », « exporter ».">
                <VoiceButton />
              </WithHelp>
              <WithHelp help="Annuler (Ctrl+Z).">
                <button type="button" className="btn" onClick={undo}>
                  Annuler
                </button>
              </WithHelp>
              <WithHelp help="Rétablir (Ctrl+Y).">
                <button type="button" className="btn" onClick={redo}>
                  Rétablir
                </button>
              </WithHelp>
            </div>

            <div className="field">
              <label>Format canvas</label>
              <div className="chip-row">
                {SIZE_PRESETS.map((s) => (
                  <button
                    key={s.label}
                    type="button"
                    className={`chip chip-sm${
                      canvasWidth === s.width && canvasHeight === s.height
                        ? " chip-active"
                        : ""
                    }`}
                    onClick={() => setCanvasSize(s.width, s.height)}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="row">
              <div className="field">
                <label htmlFor="mode">Mode</label>
                <select
                  id="mode"
                  value={genMode}
                  onChange={(e) => {
                    const mode = e.target.value as typeof genMode;
                    setGenMode(mode);
                    if (mode === "inpaint") setTool("mask");
                  }}
                >
                  <option value="txt2img">Texte → image</option>
                  <option value="img2img">Image → image</option>
                  <option value="inpaint">Regénérer zone</option>
                </select>
                <span className="field-hint">{MODE_HELP[genMode]}</span>
              </div>
              <div className="field">
                <label htmlFor="seed">Seed</label>
                <div className="row">
                  <input
                    id="seed"
                    type="number"
                    value={seed}
                    onChange={(e) => setSeed(Number(e.target.value))}
                  />
                  <WithHelp help="Tirer un seed au hasard pour une nouvelle variante.">
                    <button type="button" className="btn" onClick={randomizeSeed}>
                      🎲
                    </button>
                  </WithHelp>
                </div>
                <span className="field-hint">−1 = aléatoire à chaque fois</span>
              </div>
            </div>

            {(genMode === "img2img" || genMode === "inpaint") && (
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
            )}

            <div className="slider-row">
              <span>Variations</span>
              <input
                type="range"
                min={1}
                max={4}
                step={1}
                value={variationCount}
                onChange={(e) => setVariationCount(Number(e.target.value))}
              />
              <span>{variationCount}</span>
            </div>

            <div className="meta" style={{ marginBottom: 8 }}>
              {canvasWidth}×{canvasHeight} · {engineLabel}
              {active?.meta ? ` · seed ${active.meta.seed}` : ""}
            </div>
            {genMode === "inpaint" ? (
              <p className="guide guide--warn">
                Peignez d’abord un masque (outil Masque à gauche), puis Générer.
              </p>
            ) : null}
            <div className="row">
              <WithHelp help="Créer / transformer l’image (Ctrl+Entrée).">
                <button
                  type="button"
                  className="btn btn-primary btn-xl"
                  disabled={generating}
                  onClick={() => void generate()}
                >
                  {generating ? "Génération…" : "Générer"}
                </button>
              </WithHelp>
              <WithHelp help="Générer plusieurs seeds d’un coup (1 à 4).">
                <button
                  type="button"
                  className="btn btn-xl"
                  disabled={generating || genMode === "inpaint"}
                  onClick={() => void generateVariations()}
                >
                  {variationCount > 1 ? `${variationCount} vars` : "Variantes"}
                </button>
              </WithHelp>
            </div>
            <div className="row" style={{ marginTop: 8 }}>
              <WithHelp help="Effacer le masque de zone.">
                <button type="button" className="btn" onClick={clearMask}>
                  Effacer masque
                </button>
              </WithHelp>
              <WithHelp help="Afficher une grille de composition sur le canvas.">
                <button
                  type="button"
                  className={`btn${showGrid ? " btn-active" : ""}`}
                  onClick={toggleGrid}
                >
                  Grille {showGrid ? "on" : "off"}
                </button>
              </WithHelp>
            </div>

            <div className="ai-edit">
              <h2>Éditer sans remplacer</h2>
              <p className="guide">
                Améliore le calque actif via prompt. L’original reste — un nouveau
                calque « Édit » est créé par-dessus.
              </p>
              <div className="field">
                <label htmlFor="editPrompt">Instruction</label>
                <textarea
                  id="editPrompt"
                  rows={2}
                  value={editPrompt}
                  onChange={(e) => setEditPrompt(e.target.value)}
                  placeholder="ex. plus de netteté, lumière plus douce, fond plus propre…"
                />
              </div>
              <div className="slider-row">
                <span>Force</span>
                <input
                  type="range"
                  min={0.15}
                  max={0.85}
                  step={0.05}
                  value={editStrength}
                  onChange={(e) => setEditStrength(Number(e.target.value))}
                />
                <span>{editStrength.toFixed(2)}</span>
              </div>
              <WithHelp help="Crée un calque d’édition. L’original n’est pas écrasé.">
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ width: "100%" }}
                  disabled={generating || !active}
                  onClick={() => void editByPrompt()}
                >
                  {generating ? "Édition…" : "Améliorer (nouveau calque)"}
                </button>
              </WithHelp>
            </div>
          </section>
        ) : null}

        {panelTab === "layers" ? (
          <section className="panel-section panel-section--flush">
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
                <p className="meta">
                  Aucun calque. Allez dans <strong>Générer</strong> ou Importer une image.
                </p>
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
                  <WithHelp help="Dupliquer le calque actif.">
                    <button type="button" className="btn" onClick={duplicateActiveLayer}>
                      Dupliquer
                    </button>
                  </WithHelp>
                  <WithHelp help="Monter le calque.">
                    <button
                      type="button"
                      className="btn"
                      onClick={() => reorderLayer(active.id, "up")}
                    >
                      Monter
                    </button>
                  </WithHelp>
                  <WithHelp help="Descendre le calque.">
                    <button
                      type="button"
                      className="btn"
                      onClick={() => reorderLayer(active.id, "down")}
                    >
                      Descendre
                    </button>
                  </WithHelp>
                  <WithHelp help="Supprimer le calque.">
                    <button
                      type="button"
                      className="btn btn-danger"
                      onClick={() => removeLayer(active.id)}
                    >
                      Suppr.
                    </button>
                  </WithHelp>
                </div>
              </div>
            ) : null}
          </section>
        ) : null}

        {panelTab === "adjust" ? (
          <section className="panel-section panel-section--flush">
            <p className="guide">
              Style Photos — looks un clic, puis quelques curseurs. Tout est local.
            </p>

            <h2>Looks</h2>
            <div className="chip-row" style={{ marginBottom: 10 }}>
              {LOOK_PRESETS.map((look) => (
                <button
                  key={look.id}
                  type="button"
                  className="chip chip-sm"
                  onClick={() => applyLookPreset(look.values)}
                >
                  {look.label}
                </button>
              ))}
              <button type="button" className="chip chip-sm" onClick={resetCurves}>
                Reset
              </button>
            </div>

            <h2>Lumière</h2>
            {(
              [
                ["brightness", "Exposition"],
                ["contrast", "Contraste"],
                ["shadow", "Ombres"],
                ["highlight", "Lumières"],
                ["mid", "Milieux"],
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

            <h2>Couleur</h2>
            {(
              [
                ["saturation", "Saturation"],
                ["temperature", "Température"],
                ["tint", "Teinte"],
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

            <h2>Effets</h2>
            {(
              [
                ["sharpen", "Netteté"],
                ["vignette", "Vignette"],
                ["grain", "Grain"],
              ] as const
            ).map(([key, label]) => (
              <div className="slider-row" key={key}>
                <span>{label}</span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={curves[key]}
                  onChange={(e) => setCurves({ [key]: Number(e.target.value) })}
                />
                <span>{curves[key].toFixed(2)}</span>
              </div>
            ))}

            <WithHelp
              help="Appliquer tous les réglages au calque actif (avec historique)."
              className="block-help"
            >
              <button
                type="button"
                className="btn btn-primary"
                style={{ width: "100%", marginBottom: 12 }}
                disabled={!active}
                onClick={() => void applyCurvesToActive()}
              >
                Appliquer au calque
              </button>
            </WithHelp>

            <h2>Composition</h2>
            <div className="chip-row" style={{ marginBottom: 10 }}>
              {CROP_RATIOS.map((r) => (
                <button
                  key={r.label}
                  type="button"
                  className="chip chip-sm"
                  onClick={() => setSelectionToRatio(r.ratio)}
                >
                  {r.label}
                </button>
              ))}
              <button
                type="button"
                className={`chip chip-sm${showGrid ? " chip-active" : ""}`}
                onClick={toggleGrid}
              >
                Grille
              </button>
            </div>

            <h2>Transformer</h2>
            <div className="chip-row" style={{ marginBottom: 12 }}>
              <WithHelp help="Upscale 2× RealESRGAN via Comfy si ouvert, sinon Lanczos (message clair).">
                <button
                  type="button"
                  className="chip"
                  disabled={!active}
                  onClick={() => void upscaleActive()}
                >
                  IA 2×
                </button>
              </WithHelp>
              {TRANSFORM_OPS.map((t) => (
                <WithHelp key={t.op} help={t.help}>
                  <button
                    type="button"
                    className="chip"
                    disabled={!active}
                    onClick={() => void transformActive(t.op)}
                  >
                    {t.label}
                  </button>
                </WithHelp>
              ))}
            </div>

            <h2>Pinceau & texte</h2>
            <div className="slider-row">
              <span>Taille</span>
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
              <label htmlFor="brushColor">Couleur</label>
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
            <WithHelp help="Ajouter un calque texte au centre.">
              <button type="button" className="btn" onClick={addTextLayer}>
                Ajouter texte
              </button>
            </WithHelp>
          </section>
        ) : null}

        {panelTab === "export" ? (
          <section className="panel-section panel-section--flush">
            <p className="guide">Téléchargez le rendu final, ou préparez un pont vers vidéo / 3D.</p>
            <div className="row" style={{ marginBottom: 8 }}>
              <WithHelp help="PNG avec transparence.">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void exportComposite("png")}
                >
                  PNG
                </button>
              </WithHelp>
              <WithHelp help="JPG fond opaque.">
                <button type="button" className="btn" onClick={() => void exportComposite("jpeg")}>
                  JPG
                </button>
              </WithHelp>
              <WithHelp help="WebP léger.">
                <button type="button" className="btn" onClick={() => void exportComposite("webp")}>
                  WebP
                </button>
              </WithHelp>
            </div>
            <div className="row">
              <WithHelp help="Fiche + image pour le futur atelier vidéo.">
                <button type="button" className="btn" onClick={() => void handoff("video")}>
                  Prêt vidéo
                </button>
              </WithHelp>
              <WithHelp help="Fiche + image pour le futur atelier 3D.">
                <button type="button" className="btn" onClick={() => void handoff("3d")}>
                  Prêt 3D
                </button>
              </WithHelp>
            </div>
            <p className="meta" style={{ marginTop: 8 }}>
              Fichiers dans Documents/StudioCreatif/projects
            </p>
          </section>
        ) : null}
      </div>
    </aside>
  );
}
