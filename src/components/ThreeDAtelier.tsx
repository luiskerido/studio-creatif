import { useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import {
  fetchHandoffImage,
  fetchMeshStatus,
  generateMesh,
  list3dHandoffs,
  type MeshPreview,
  type MeshStatus,
  type VideoHandoff,
} from "../lib/api";
import { useStudio } from "../state/store";
import { WithHelp } from "./HelpPin";

type PanelTab = "media" | "mesh" | "export";

const TABS: { id: PanelTab; label: string }[] = [
  { id: "media", label: "Médias" },
  { id: "mesh", label: "Mesh" },
  { id: "export", label: "Export" },
];

type ViewerState = {
  scene: THREE.Scene;
  renderer: THREE.WebGLRenderer;
  camera: THREE.PerspectiveCamera;
  mesh: THREE.Mesh | null;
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
  const [engine, setEngine] = useState<"relief" | "triposr">("relief");
  const [grid, setGrid] = useState(96);
  const [depth, setDepth] = useState(0.45);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<MeshPreview | null>(null);
  const [objB64, setObjB64] = useState<string | null>(null);
  const [note, setNote] = useState("");

  const hostRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const viewerRef = useRef<ViewerState | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [h, m] = await Promise.all([list3dHandoffs(), fetchMeshStatus()]);
      setHandoffs(h.handoffs);
      setMeshStatus(m);
      if (!m.triposr) setEngine((e) => (e === "triposr" ? "relief" : e));
    } catch {
      setHandoffs([]);
      setMeshStatus(null);
    }
  }, []);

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

    const light = new THREE.DirectionalLight(0xfff5e8, 1.15);
    light.position.set(2, 3, 2);
    scene.add(light);
    scene.add(new THREE.AmbientLight(0x8899aa, 0.55));
    const gridHelper = new THREE.GridHelper(3, 12, 0x2a3038, 0x1a1e24);
    gridHelper.position.y = -0.85;
    scene.add(gridHelper);

    const state: ViewerState = {
      scene,
      renderer,
      camera,
      mesh: null,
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
    });
    const mesh = new THREE.Mesh(geo, mat);
    state.scene.add(mesh);
    state.mesh = mesh;
    state.rotY = 0.55;
    state.rotX = 0.25;
  }, [preview]);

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

  const runMesh = async () => {
    if (!sourceUrl) {
      setStatus("Choisissez une image source");
      return;
    }
    setBusy(true);
    setStatus(engine === "triposr" ? "TripoSR… (GPU local)" : "Relief local…");
    try {
      const r = await generateMesh({
        image_b64: sourceUrl,
        engine,
        grid,
        depth,
      });
      setPreview(r.preview);
      setObjB64(r.obj_b64);
      setNote(String(r.meta?.note || ""));
      setPanelTab("export");
      setStatus(
        r.meta?.note
          ? String(r.meta.note)
          : `Mesh prêt · ${r.preview.triangle_count} triangles`,
      );
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Échec mesh");
    } finally {
      setBusy(false);
    }
  };

  const downloadObj = () => {
    if (!objB64) return;
    const bin = atob(objB64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const blob = new Blob([bytes], { type: "model/obj" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `studio-${engine}.obj`;
    a.click();
    URL.revokeObjectURL(url);
    setStatus("OBJ téléchargé");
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
            {meshStatus?.triposr ? "TripoSR prêt" : "Relief local"}
            {meshStatus?.gpu ? ` · ${meshStatus.gpu}` : ""}
            {" · glisser pour orbit"}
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
              <h2>Moteur</h2>
              <div className="chip-row">
                <button
                  type="button"
                  className={`chip${engine === "relief" ? " active" : ""}`}
                  onClick={() => setEngine("relief")}
                >
                  Relief local
                </button>
                <button
                  type="button"
                  className={`chip${engine === "triposr" ? " active" : ""}`}
                  disabled={!meshStatus?.triposr}
                  onClick={() => setEngine("triposr")}
                >
                  TripoSR
                </button>
              </div>
              <p className="guide" style={{ marginTop: 10 }}>
                {meshStatus?.hint ||
                  "Relief = hauteur depuis la luminance. TripoSR = vrai volume (optionnel)."}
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
              <button
                type="button"
                className="btn btn-primary"
                style={{ marginTop: 12 }}
                disabled={!sourceUrl || busy}
                onClick={() => void runMesh()}
              >
                {busy ? "Calcul…" : "Générer le mesh"}
              </button>
            </section>
          ) : null}

          {panelTab === "export" ? (
            <section className="panel-section panel-section--flush">
              <h2>Export</h2>
              {objB64 ? (
                <>
                  <p className="guide">{note || "Mesh prêt."}</p>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={downloadObj}
                  >
                    Télécharger OBJ
                  </button>
                  <p className="meta" style={{ marginTop: 12 }}>
                    Compatible Blender / visionneuse 3D. Local only.
                  </p>
                </>
              ) : (
                <p className="guide">Générez un mesh d’abord.</p>
              )}
            </section>
          ) : null}
        </div>
      </aside>
    </div>
  );
}
