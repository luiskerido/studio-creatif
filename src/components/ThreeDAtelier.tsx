import { useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import {
  fetchHandoffImage,
  fetchMeshStatus,
  generateMesh,
  list3dHandoffs,
  fetchBambuPresets,
  openMeshInBambu,
  type BambuFilament,
  type MeshEngineId,
  type MeshPreview,
  type MeshStatus,
  type VideoHandoff,
} from "../lib/api";
import { useStudio } from "../state/store";
import { WithHelp } from "./HelpPin";

type PanelTab = "media" | "mesh" | "export";

const TABS: { id: PanelTab; label: string }[] = [
  { id: "media", label: "Médias" },
  { id: "mesh", label: "Générer" },
  { id: "export", label: "Bambu" },
];

type GenMode = "photo" | "prompt";

type LightPreset = "studio" | "doux" | "contraste";

const FILAMENT_OPTIONS: { id: BambuFilament; label: string }[] = [
  { id: "pla", label: "PLA" },
  { id: "petg", label: "PETG" },
  { id: "abs", label: "ABS" },
  { id: "asa", label: "ASA" },
];

const FILAMENT_NOTES: Record<BambuFilament, string> = {
  pla: "Plaque froide / PEI · 0.12 mm High Quality · murs ×3",
  petg: "PEI texturé · séchage recommandé · High Quality 0.12 mm",
  abs: "Enceinte fermée X2D · plateau chaud · High Quality 0.12 mm",
  asa: "Enceinte fermée · UV outdoor · High Quality 0.12 mm",
};

type ViewerState = {
  scene: THREE.Scene;
  renderer: THREE.WebGLRenderer;
  camera: THREE.PerspectiveCamera;
  mesh: THREE.Mesh | null;
  keyLight: THREE.DirectionalLight;
  fillLight: THREE.AmbientLight;
  rimLight: THREE.DirectionalLight;
  frame: number;
  dragging: boolean;
  lastX: number;
  lastY: number;
  rotY: number;
  rotX: number;
};

export function ThreeDAtelier() {
  const setStatus = useStudio((s) => s.setStatus);
  const [panelTab, setPanelTab] = useState<PanelTab>("media");
  const [handoffs, setHandoffs] = useState<VideoHandoff[]>([]);
  const [meshStatus, setMeshStatus] = useState<MeshStatus | null>(null);
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [sourceName, setSourceName] = useState("");
  const [genMode, setGenMode] = useState<GenMode>("photo");
  const [prompt, setPrompt] = useState("");
  const [engine, setEngine] = useState<MeshEngineId>("hunyuan21");
  const [grid, setGrid] = useState(96);
  const [depth, setDepth] = useState(0.45);
  const [sizeMm, setSizeMm] = useState(80);
  const [addBase, setAddBase] = useState(true);
  const [quality, setQuality] = useState<"standard" | "high">("standard");
  const [filament, setFilament] = useState<BambuFilament>("pla");
  const [bambuNote, setBambuNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<MeshPreview | null>(null);
  const [objB64, setObjB64] = useState<string | null>(null);
  const [exportFiles, setExportFiles] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [wireframe, setWireframe] = useState(false);
  const [lightPreset, setLightPreset] = useState<LightPreset>("studio");

  const hostRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const viewerRef = useRef<ViewerState | null>(null);

  const applyLights = useCallback((preset: LightPreset) => {
    const state = viewerRef.current;
    if (!state) return;
    if (preset === "studio") {
      state.keyLight.intensity = 1.15;
      state.keyLight.position.set(2, 3, 2);
      state.fillLight.intensity = 0.55;
      state.rimLight.intensity = 0.35;
      state.rimLight.position.set(-2, 1.5, -1.5);
    } else if (preset === "doux") {
      state.keyLight.intensity = 0.7;
      state.keyLight.position.set(1.5, 2.5, 2);
      state.fillLight.intensity = 0.85;
      state.rimLight.intensity = 0.15;
      state.rimLight.position.set(-1.5, 1, -1);
    } else {
      state.keyLight.intensity = 1.45;
      state.keyLight.position.set(2.5, 2.2, 1.2);
      state.fillLight.intensity = 0.28;
      state.rimLight.intensity = 0.7;
      state.rimLight.position.set(-2.2, 1.8, -2);
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      const [h, m, bp] = await Promise.all([
        list3dHandoffs(),
        fetchMeshStatus(),
        fetchBambuPresets().catch(() => null),
      ]);
      setHandoffs(h.handoffs);
      setMeshStatus(m);
      if (bp?.available) {
        setBambuNote((prev) => prev || FILAMENT_NOTES.pla);
      }
      setEngine((prev) => {
        if (prev === "hunyuan21" && m.hunyuan21) return prev;
        if (prev === "hunyuan" && m.hunyuan) return prev;
        if (prev === "triposr" && m.triposr) return prev;
        if (prev === "relief") return prev;
        if (m.hunyuan21) return "hunyuan21";
        if (m.hunyuan) return "hunyuan";
        if (m.triposr) return "triposr";
        return "relief";
      });
    } catch {
      setHandoffs([]);
      setMeshStatus(null);
    }
  }, []);

  useEffect(() => {
    setBambuNote(FILAMENT_NOTES[filament]);
  }, [filament]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b0c10);
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
    camera.position.set(0, 0.35, 2.6);
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    host.appendChild(renderer.domElement);

    const keyLight = new THREE.DirectionalLight(0xfff5e8, 1.15);
    keyLight.position.set(2, 3, 2);
    scene.add(keyLight);
    const fillLight = new THREE.AmbientLight(0x8899aa, 0.55);
    scene.add(fillLight);
    const rimLight = new THREE.DirectionalLight(0xa8c0ff, 0.35);
    rimLight.position.set(-2, 1.5, -1.5);
    scene.add(rimLight);
    const gridHelper = new THREE.GridHelper(3, 12, 0x2a3038, 0x1a1e24);
    gridHelper.position.y = -0.85;
    scene.add(gridHelper);

    const state: ViewerState = {
      scene,
      renderer,
      camera,
      mesh: null,
      keyLight,
      fillLight,
      rimLight,
      frame: 0,
      dragging: false,
      lastX: 0,
      lastY: 0,
      rotY: 0.55,
      rotX: 0.25,
    };
    viewerRef.current = state;

    const resize = () => {
      const w = host.clientWidth || 640;
      const h = host.clientHeight || 420;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    const onDown = (e: PointerEvent) => {
      state.dragging = true;
      state.lastX = e.clientX;
      state.lastY = e.clientY;
      host.setPointerCapture(e.pointerId);
    };
    const onMove = (e: PointerEvent) => {
      if (!state.dragging) return;
      state.rotY += (e.clientX - state.lastX) * 0.008;
      state.rotX = Math.max(
        -1.1,
        Math.min(1.1, state.rotX + (e.clientY - state.lastY) * 0.008),
      );
      state.lastX = e.clientX;
      state.lastY = e.clientY;
    };
    const onUp = (e: PointerEvent) => {
      state.dragging = false;
      try {
        host.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    };
    host.addEventListener("pointerdown", onDown);
    host.addEventListener("pointermove", onMove);
    host.addEventListener("pointerup", onUp);

    const tick = () => {
      if (state.mesh) {
        state.mesh.rotation.y = state.rotY;
        state.mesh.rotation.x = state.rotX;
      } else {
        state.rotY += 0.004;
      }
      renderer.render(scene, camera);
      state.frame = requestAnimationFrame(tick);
    };
    tick();

    return () => {
      cancelAnimationFrame(state.frame);
      ro.disconnect();
      host.removeEventListener("pointerdown", onDown);
      host.removeEventListener("pointermove", onMove);
      host.removeEventListener("pointerup", onUp);
      if (state.mesh) {
        scene.remove(state.mesh);
        state.mesh.geometry.dispose();
        (state.mesh.material as THREE.Material).dispose();
      }
      renderer.dispose();
      if (renderer.domElement.parentElement === host) {
        host.removeChild(renderer.domElement);
      }
      viewerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const state = viewerRef.current;
    if (!state) return;

    if (state.mesh) {
      state.scene.remove(state.mesh);
      state.mesh.geometry.dispose();
      (state.mesh.material as THREE.Material).dispose();
      state.mesh = null;
    }
    if (!preview?.positions.length) return;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(preview.positions, 3),
    );
    if (preview.colors.length === preview.positions.length) {
      geo.setAttribute(
        "color",
        new THREE.Float32BufferAttribute(preview.colors, 3),
      );
    }
    geo.setIndex(preview.indices);
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.55,
      metalness: 0.08,
      side: THREE.DoubleSide,
      wireframe: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    state.scene.add(mesh);
    state.mesh = mesh;
    state.rotY = 0.55;
    state.rotX = 0.25;
  }, [preview]);

  useEffect(() => {
    applyLights(lightPreset);
  }, [lightPreset, applyLights]);

  useEffect(() => {
    const mesh = viewerRef.current?.mesh;
    if (!mesh) return;
    const mat = mesh.material as THREE.MeshStandardMaterial;
    mat.wireframe = wireframe;
    mat.needsUpdate = true;
  }, [wireframe, preview]);

  const loadSource = (dataUrl: string, name: string) => {
    setSourceUrl(dataUrl);
    setSourceName(name);
    setPreview(null);
    setObjB64(null);
    setPanelTab("mesh");
    setStatus(`Source 3D : ${name}`);
  };

  const addHandoff = async (h: VideoHandoff) => {
    setBusy(true);
    try {
      loadSource(await fetchHandoffImage(h.image), h.project || h.id);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Handoff illisible");
    } finally {
      setBusy(false);
    }
  };

  const onImport = async (file: File) => {
    const url = await new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(new Error("Import impossible"));
      r.readAsDataURL(file);
    });
    loadSource(url, file.name.replace(/\.[^.]+$/, "") || "Import");
  };

  const downloadB64 = (b64: string, filename: string, mime: string) => {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const blob = new Blob([bytes], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const runMesh = async () => {
    if (genMode === "photo" && !sourceUrl) {
      setStatus("Chargez une photo ou passez en mode prompt");
      return;
    }
    if (genMode === "prompt" && !prompt.trim()) {
      setStatus("Décrivez l’objet à générer en 3D");
      return;
    }
    setBusy(true);
    const labels: Record<MeshEngineId, string> = {
      hunyuan21: "Hunyuan3D-2.1…",
      hunyuan: "Hunyuan3D-2…",
      triposr: "TripoSR…",
      relief: "Relief local…",
    };
    setStatus(
      genMode === "prompt"
        ? `Prompt → image → ${labels[engine]}`
        : labels[engine],
    );
    const setJobProgress = useStudio.getState().setJobProgress;
    setJobProgress(3, "mesh");
    try {
      const r = await generateMesh({
        image_b64: genMode === "photo" ? sourceUrl : null,
        prompt: genMode === "prompt" ? prompt.trim() : "",
        mode: genMode,
        engine,
        grid,
        depth,
        size_mm: sizeMm,
        printer: "bambu_x2d",
        add_base: addBase,
        quality,
        filament,
        onProgress: (p) => setJobProgress(p.percent, p.message || p.phase),
      });
      setPreview(r.preview);
      setObjB64(r.obj_b64 || null);
      setExportFiles(r.files || {});
      setNote(String(r.meta?.note || ""));
      const bambu = r.meta?.bambu as
        | { note?: string; process?: string; filament_label?: string }
        | undefined;
      if (bambu?.note) setBambuNote(bambu.note);
      setPanelTab("export");
      const dims = (r.meta?.report as { dimensions_mm?: number[] } | undefined)
        ?.dimensions_mm;
      setStatus(
        dims
          ? `Mesh prêt · ${dims.join("×")} mm · Bambu ${filament.toUpperCase()}`
          : bambu?.filament_label
            ? `Mesh prêt · projet Bambu ${bambu.filament_label}`
            : r.meta?.note
              ? String(r.meta.note)
              : `Mesh prêt · ${r.preview.triangle_count} triangles`,
      );
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Échec mesh");
    } finally {
      setBusy(false);
      setJobProgress(null);
    }
  };

  const downloadObj = () => {
    if (!objB64) return;
    downloadB64(objB64, `studio-${engine}.obj`, "model/obj");
    setStatus("OBJ téléchargé");
  };

  const openBambu = async () => {
    // Préférer STL/OBJ bruts : le backend reconstruit le .3mf projet avec le filament choisi
    const path =
      exportFiles.stl ||
      exportFiles.obj ||
      exportFiles.bambu_3mf ||
      exportFiles["3mf"];
    if (!path) {
      setStatus("Aucun fichier imprimable — générez d’abord un mesh");
      return;
    }
    try {
      const r = await openMeshInBambu(path, filament);
      const note =
        (r.project?.note as string | undefined) ||
        FILAMENT_NOTES[filament];
      setBambuNote(note);
      if (r.path) {
        setExportFiles((prev) => ({ ...prev, bambu_3mf: r.path!, "3mf": r.path! }));
      }
      setStatus(`Ouvert dans Bambu Studio — ${note}`);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Bambu Studio inaccessible");
    }
  };

  return (
    <div className="workspace three-atelier">
      <aside className="tool-rail" aria-label="Outils 3D">
        <WithHelp help="Importer une image isolée (sujet détouré de préférence).">
          <button
            type="button"
            className="tool"
            onClick={() => fileRef.current?.click()}
          >
            <span className="glyph" aria-hidden>
              ⬆
            </span>
            Importer
          </button>
        </WithHelp>
        <WithHelp help="Calcule le mesh avec le moteur choisi (Relief ou TripoSR).">
          <button
            type="button"
            className="tool"
            disabled={!sourceUrl || busy}
            onClick={() => void runMesh()}
          >
            <span className="glyph" aria-hidden>
              ◇
            </span>
            Générer
          </button>
        </WithHelp>
        <WithHelp help="Télécharger le mesh au format OBJ (Blender, etc.).">
          <button
            type="button"
            className="tool"
            disabled={!objB64}
            onClick={downloadObj}
          >
            <span className="glyph" aria-hidden>
              ↓
            </span>
            OBJ
          </button>
        </WithHelp>
        <WithHelp help="Afficher le maillage en fils de fer.">
          <button
            type="button"
            className={`tool${wireframe ? " active" : ""}`}
            disabled={!preview}
            onClick={() => setWireframe((w) => !w)}
          >
            <span className="glyph" aria-hidden>
              ▦
            </span>
            Filaire
          </button>
        </WithHelp>
        <WithHelp help="Remettre la caméra / rotation d’origine.">
          <button
            type="button"
            className="tool"
            disabled={!preview}
            onClick={() => {
              const s = viewerRef.current;
              if (!s) return;
              s.rotY = 0.55;
              s.rotX = 0.25;
              setStatus("Vue réinitialisée");
            }}
          >
            <span className="glyph" aria-hidden>
              ↻
            </span>
            Vue
          </button>
        </WithHelp>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void onImport(f);
            e.target.value = "";
          }}
        />
      </aside>

      <div className="canvas-zone three-canvas-zone">
        <div className="canvas-chrome">
          <span className="meta">
            {sourceName || "Aucune source"}
            {preview
              ? ` · ${preview.triangle_count} tri · ${preview.vertex_count} sommets`
              : ""}
          </span>
          <span className="meta chrome-hints">
            {meshStatus?.hunyuan21
              ? "Hunyuan3D-2.1"
              : meshStatus?.hunyuan
                ? "Hunyuan3D-2"
                : meshStatus?.triposr
                  ? "TripoSR"
                  : "Relief"}
            {meshStatus?.bambu_available ? " · Bambu Studio" : ""}
            {meshStatus?.gpu ? ` · ${meshStatus.gpu}` : ""}
            {" · orbit"}
          </span>
        </div>
        <div className="three-stage">
          <div className="three-stage-frame" ref={hostRef} />
          {sourceUrl && !preview ? (
            <img className="three-source-peek" src={sourceUrl} alt="Source" />
          ) : null}
        </div>
      </div>

      <aside className="side-panel side-panel--tabs" aria-label="Panneau 3D">
        <div className="panel-tabs" role="tablist">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              className={`panel-tab${panelTab === t.id ? " active" : ""}`}
              aria-selected={panelTab === t.id}
              onClick={() => setPanelTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="panel-body">
          {panelTab === "media" ? (
            <section className="panel-section panel-section--flush">
              <h2>Handoffs 3D</h2>
              <p className="guide">
                Atelier Image → Export → Prêt 3D. Sujet isolé recommandé.
              </p>
              <button type="button" className="btn" onClick={() => void refresh()}>
                Actualiser
              </button>
              {handoffs.length === 0 ? (
                <p className="guide" style={{ marginTop: 12 }}>
                  Aucun handoff — importez une image.
                </p>
              ) : (
                <ul className="layer-list" style={{ marginTop: 12 }}>
                  {handoffs.map((h) => (
                    <li key={h.id} className="layer-item">
                      <span className="meta">▣</span>
                      <span>{h.project}</span>
                      <button
                        type="button"
                        className="btn"
                        disabled={busy}
                        onClick={() => void addHandoff(h)}
                      >
                        Ouvrir
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="row" style={{ marginTop: 12 }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => fileRef.current?.click()}
                >
                  Importer image
                </button>
              </div>
            </section>
          ) : null}

          {panelTab === "mesh" ? (
            <section className="panel-section panel-section--flush">
              <div className="engine-card">
                <strong>
                  {engine === "hunyuan21"
                    ? "Hunyuan3D-2.1 (déjà sur ce PC)"
                    : engine === "hunyuan"
                      ? "Hunyuan3D-2"
                      : engine === "triposr"
                        ? "TripoSR"
                        : "Relief luminance"}
                </strong>
                <p className="field-hint">
                  {meshStatus?.hint ||
                    "Photo ou prompt → volume local. Export STL/3MF pour Bambu X2D."}
                </p>
              </div>

              <h3 className="wan-panel__h3">Source</h3>
              <div className="chip-row" role="group" aria-label="Source">
                <button
                  type="button"
                  className={`chip${genMode === "photo" ? " active" : ""}`}
                  onClick={() => setGenMode("photo")}
                >
                  Depuis une photo
                </button>
                <button
                  type="button"
                  className={`chip${genMode === "prompt" ? " active" : ""}`}
                  onClick={() => setGenMode("prompt")}
                >
                  Depuis un prompt
                </button>
              </div>
              {genMode === "prompt" ? (
                <div className="field" style={{ marginTop: 8 }}>
                  <label htmlFor="meshPrompt">Description 3D</label>
                  <textarea
                    id="meshPrompt"
                    rows={3}
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    placeholder="ex. figurine renard assis, style low-poly, socle plat"
                  />
                  <p className="field-hint">
                    Studio génère d’abord une image (Flux/Comfy), puis Hunyuan
                    la sculpte en volume — 100 % local.
                  </p>
                </div>
              ) : (
                <p className="field-hint" style={{ marginTop: 8 }}>
                  Photo :{" "}
                  {sourceName
                    ? `« ${sourceName} »`
                    : "importez via Médias ou le rail Importer"}
                  . Sujet détouré = bien meilleur.
                </p>
              )}

              <h3 className="wan-panel__h3">Moteur</h3>
              <div className="chip-row">
                <button
                  type="button"
                  className={`chip${engine === "hunyuan21" ? " active" : ""}`}
                  disabled={meshStatus != null && !meshStatus.hunyuan21}
                  onClick={() => setEngine("hunyuan21")}
                >
                  Hunyuan 2.1
                </button>
                <button
                  type="button"
                  className={`chip${engine === "hunyuan" ? " active" : ""}`}
                  disabled={meshStatus != null && !meshStatus.hunyuan}
                  onClick={() => setEngine("hunyuan")}
                >
                  Hunyuan 2.0
                </button>
                <button
                  type="button"
                  className={`chip${engine === "triposr" ? " active" : ""}`}
                  disabled={!meshStatus?.triposr}
                  onClick={() => setEngine("triposr")}
                >
                  TripoSR
                </button>
                <button
                  type="button"
                  className={`chip${engine === "relief" ? " active" : ""}`}
                  onClick={() => setEngine("relief")}
                >
                  Relief
                </button>
              </div>

              {(engine === "hunyuan21" || engine === "hunyuan") && (
                <>
                  <div className="slider-row">
                    <span>Taille</span>
                    <input
                      type="range"
                      min={30}
                      max={180}
                      step={5}
                      value={sizeMm}
                      onChange={(e) => setSizeMm(Number(e.target.value))}
                    />
                    <span className="mono-val">{sizeMm} mm</span>
                  </div>
                  <p className="field-hint">
                    Dimension max pour Bambu X2D (plateau 256×256×260).
                  </p>
                  <label className="vector-check" style={{ marginBottom: 8 }}>
                    <input
                      type="checkbox"
                      checked={addBase}
                      onChange={(e) => setAddBase(e.target.checked)}
                    />
                    Ajouter un socle plat (impression plus stable)
                  </label>
                  <div className="chip-row" role="group" aria-label="Qualité mesh">
                    <button
                      type="button"
                      className={`chip${quality === "standard" ? " active" : ""}`}
                      onClick={() => setQuality("standard")}
                    >
                      Standard
                    </button>
                    <button
                      type="button"
                      className={`chip${quality === "high" ? " active" : ""}`}
                      onClick={() => setQuality("high")}
                    >
                      Haute
                    </button>
                  </div>
                </>
              )}

              <h3 className="wan-panel__h3">Filament Bambu</h3>
              <div className="chip-row" role="group" aria-label="Filament">
                {FILAMENT_OPTIONS.map(({ id, label }) => (
                  <button
                    key={id}
                    type="button"
                    className={`chip${filament === id ? " active" : ""}`}
                    onClick={() => setFilament(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p className="field-hint">{bambuNote || FILAMENT_NOTES[filament]}</p>
              <p className="field-hint">
                Export pré-réglé : X2D 0.4 · 0.12 mm High Quality · supports arbre ·
                brim auto.
              </p>

              {engine === "relief" ? (
                <>
                  <div className="slider-row">
                    <span>Grille</span>
                    <input
                      type="range"
                      min={32}
                      max={144}
                      step={8}
                      value={grid}
                      onChange={(e) => setGrid(Number(e.target.value))}
                    />
                    <span className="mono-val">{grid}</span>
                  </div>
                  <div className="slider-row">
                    <span>Relief</span>
                    <input
                      type="range"
                      min={0.1}
                      max={1}
                      step={0.05}
                      value={depth}
                      onChange={(e) => setDepth(Number(e.target.value))}
                    />
                    <span className="mono-val">{depth.toFixed(2)}</span>
                  </div>
                </>
              ) : null}

              <h3 className="wan-panel__h3">Éclairage aperçu</h3>
              <div className="chip-row" role="group" aria-label="Éclairage">
                {(
                  [
                    ["studio", "Studio"],
                    ["doux", "Doux"],
                    ["contraste", "Contraste"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    className={`chip${lightPreset === id ? " active" : ""}`}
                    onClick={() => setLightPreset(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <WithHelp help="Job local unique. Hunyuan utilise le venv Photo3D déjà installé (~quelques minutes).">
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ marginTop: 12 }}
                  disabled={
                    busy ||
                    (genMode === "photo" && !sourceUrl) ||
                    (genMode === "prompt" && !prompt.trim())
                  }
                  onClick={() => void runMesh()}
                >
                  {busy ? "Génération…" : "Générer le mesh"}
                </button>
              </WithHelp>
            </section>
          ) : null}

          {panelTab === "export" ? (
            <section className="panel-section panel-section--flush">
              <h2>Bambu Lab X2D</h2>
              {exportFiles.stl || exportFiles["3mf"] || exportFiles.bambu_3mf || objB64 ? (
                <>
                  <p className="guide">{note || "Mesh prêt pour impression."}</p>
                  <h3 className="wan-panel__h3">Filament</h3>
                  <div className="chip-row" role="group" aria-label="Filament">
                    {FILAMENT_OPTIONS.map(({ id, label }) => (
                      <button
                        key={id}
                        type="button"
                        className={`chip${filament === id ? " active" : ""}`}
                        onClick={() => setFilament(id)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <div className="engine-card" style={{ marginTop: 10 }}>
                    <strong>
                      Projet pré-paramétré · {filament.toUpperCase()}
                    </strong>
                    <p className="field-hint">
                      {bambuNote || FILAMENT_NOTES[filament]}
                    </p>
                    <p className="field-hint">
                      Imprimante X2D 0.4 · process 0.12 mm High Quality · murs ×3 ·
                      top 6 / bottom 4 · infill 20 % · supports arbre · brim auto.
                    </p>
                  </div>
                  <WithHelp help="Ouvre un projet .3mf Bambu déjà réglé (imprimante, filament, qualité). Changez le filament ci-dessus avant d’ouvrir.">
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={
                        !exportFiles.stl &&
                        !exportFiles["3mf"] &&
                        !exportFiles.bambu_3mf
                      }
                      onClick={() => void openBambu()}
                    >
                      Ouvrir dans Bambu Studio
                    </button>
                  </WithHelp>
                  <div className="row" style={{ marginTop: 10, gap: 8 }}>
                    {objB64 ? (
                      <button type="button" className="btn" onClick={downloadObj}>
                        Télécharger OBJ
                      </button>
                    ) : null}
                  </div>
                  <p className="field-hint" style={{ marginTop: 12 }}>
                    Dans Bambu Studio : vérifiez le filament chargé → Slice →
                    Imprimer. Fichiers dans
                    Documents/StudioCreatif/projects/_handoffs/3d/exports.
                  </p>
                </>
              ) : (
                <p className="guide">
                  Générez un mesh (photo ou prompt) pour obtenir un projet Bambu
                  pré-réglé (PLA, PETG, ABS ou ASA).
                </p>
              )}
            </section>
          ) : null}
        </div>
      </aside>
    </div>
  );
}
