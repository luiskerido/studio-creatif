import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  fetchHandoffImage,
  listVideoHandoffs,
  renderVideoClip,
  type VideoHandoff,
} from "../lib/api";
import { useStudio } from "../state/store";
import { WithHelp } from "./HelpPin";

type VidClip = {
  id: string;
  name: string;
  dataUrl: string;
  duration: number;
};

type PanelTab = "media" | "timeline" | "export";

const TABS: { id: PanelTab; label: string }[] = [
  { id: "media", label: "Médias" },
  { id: "timeline", label: "Timeline" },
  { id: "export", label: "Export" },
];

function uid() {
  return `c_${Math.random().toString(36).slice(2, 9)}`;
}

export function VideoAtelier() {
  const setStatus = useStudio((s) => s.setStatus);
  const [clips, setClips] = useState<VidClip[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [panelTab, setPanelTab] = useState<PanelTab>("media");
  const [handoffs, setHandoffs] = useState<VideoHandoff[]>([]);
  const [ffmpegOk, setFfmpegOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [playhead, setPlayhead] = useState(0);
  const [width, setWidth] = useState(1280);
  const [height, setHeight] = useState(720);
  const [fps, setFps] = useState(24);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const rafRef = useRef<number>(0);
  const lastTs = useRef<number>(0);
  const imagesRef = useRef<Map<string, HTMLImageElement>>(new Map());

  const totalDur = useMemo(
    () => clips.reduce((s, c) => s + c.duration, 0),
    [clips],
  );
  const selected = clips.find((c) => c.id === selectedId) ?? null;

  const refreshHandoffs = useCallback(async () => {
    try {
      const r = await listVideoHandoffs();
      setHandoffs(r.handoffs);
      setFfmpegOk(r.ffmpeg);
    } catch {
      setHandoffs([]);
      setFfmpegOk(false);
    }
  }, []);

  useEffect(() => {
    void refreshHandoffs();
  }, [refreshHandoffs]);

  const ensureImage = useCallback(async (clip: VidClip) => {
    const cached = imagesRef.current.get(clip.id);
    if (cached?.complete) return cached;
    const img = new Image();
    img.src = clip.dataUrl;
    await img.decode().catch(() => undefined);
    imagesRef.current.set(clip.id, img);
    return img;
  }, []);

  const drawAt = useCallback(
    async (t: number) => {
      const canvas = canvasRef.current;
      if (!canvas || !clips.length) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      let acc = 0;
      let active = clips[0];
      for (const c of clips) {
        if (t < acc + c.duration) {
          active = c;
          break;
        }
        acc += c.duration;
        active = c;
      }
      const img = await ensureImage(active);
      ctx.fillStyle = "#0b0c10";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      if (!img.width) return;
      const scale = Math.min(canvas.width / img.width, canvas.height / img.height);
      const dw = img.width * scale;
      const dh = img.height * scale;
      ctx.drawImage(
        img,
        (canvas.width - dw) / 2,
        (canvas.height - dh) / 2,
        dw,
        dh,
      );
    },
    [clips, ensureImage],
  );

  useEffect(() => {
    void drawAt(playhead);
  }, [drawAt, playhead, clips]);

  useEffect(() => {
    if (!playing) {
      cancelAnimationFrame(rafRef.current);
      return;
    }
    lastTs.current = performance.now();
    const tick = (now: number) => {
      const dt = (now - lastTs.current) / 1000;
      lastTs.current = now;
      setPlayhead((prev) => {
        const next = prev + dt;
        if (next >= totalDur) {
          setPlaying(false);
          return totalDur > 0 ? totalDur - 0.001 : 0;
        }
        return next;
      });
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [playing, totalDur]);

  const addDataUrl = (dataUrl: string, name: string, duration = 2.5) => {
    const id = uid();
    const clip: VidClip = { id, name, dataUrl, duration };
    setClips((prev) => [...prev, clip]);
    setSelectedId(id);
    setStatus(`Plan ajouté : ${name}`);
    setPanelTab("timeline");
  };

  const onImportFile = async (file: File) => {
    const dataUrl = await readFileAsDataUrl(file);
    addDataUrl(dataUrl, file.name.replace(/\.[^.]+$/, "") || "Import", 2.5);
  };

  const addHandoff = async (h: VideoHandoff) => {
    setBusy(true);
    try {
      const dataUrl = await fetchHandoffImage(h.image);
      addDataUrl(dataUrl, h.project || h.id, 3);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Handoff illisible");
    } finally {
      setBusy(false);
    }
  };

  const removeSelected = () => {
    if (!selectedId) return;
    setClips((prev) => prev.filter((c) => c.id !== selectedId));
    setSelectedId(null);
    setStatus("Plan retiré");
  };

  const moveClip = (dir: -1 | 1) => {
    if (!selectedId) return;
    setClips((prev) => {
      const i = prev.findIndex((c) => c.id === selectedId);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= prev.length) return prev;
      const next = [...prev];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  };

  const exportMp4 = async () => {
    if (!clips.length) {
      setStatus("Ajoutez au moins un plan");
      return;
    }
    setBusy(true);
    setStatus("Rendu MP4 (ffmpeg)…");
    try {
      const { blob, meta } = await renderVideoClip({
        clips: clips.map((c) => ({ image_b64: c.dataUrl, duration: c.duration })),
        width,
        height,
        fps,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `studio-clip-${Date.now()}.mp4`;
      a.click();
      URL.revokeObjectURL(url);
      const dur = typeof meta?.duration === "number" ? meta.duration : totalDur;
      setStatus(`MP4 exporté · ${dur}s · ${width}×${height}`);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Export vidéo échoué");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="workspace video-atelier">
      <aside className="tool-rail" aria-label="Outils vidéo">
        <WithHelp help="Lecture / pause de l’aperçu.">
          <button
            type="button"
            className={`tool${playing ? " active" : ""}`}
            onClick={() => {
              if (!clips.length) return;
              if (playhead >= totalDur - 0.05) setPlayhead(0);
              setPlaying((p) => !p);
            }}
          >
            <span className="glyph" aria-hidden>
              {playing ? "❚❚" : "▶"}
            </span>
            {playing ? "Pause" : "Lecture"}
          </button>
        </WithHelp>
        <WithHelp help="Revenir au début.">
          <button
            type="button"
            className="tool"
            onClick={() => {
              setPlaying(false);
              setPlayhead(0);
            }}
          >
            <span className="glyph" aria-hidden>
              ⏮
            </span>
            Début
          </button>
        </WithHelp>
        <div className="tool-rail-sep" />
        <WithHelp help="Importer une image comme plan.">
          <button type="button" className="tool" onClick={() => fileRef.current?.click()}>
            <span className="glyph" aria-hidden>
              ＋
            </span>
            Import
          </button>
        </WithHelp>
        <WithHelp help="Supprimer le plan sélectionné.">
          <button
            type="button"
            className="tool"
            disabled={!selectedId}
            onClick={removeSelected}
          >
            <span className="glyph" aria-hidden>
              ×
            </span>
            Retirer
          </button>
        </WithHelp>
      </aside>

      <div className="canvas-zone video-canvas-zone">
        <div className="canvas-chrome">
          <span className="meta">
            {width}×{height} · {clips.length} plan(s) · {totalDur.toFixed(1)}s
          </span>
          <span className="meta chrome-hints">
            {ffmpegOk ? "ffmpeg prêt" : "ffmpeg manquant pour l’export MP4"}
          </span>
        </div>
        <div className="video-stage">
          <div className="video-stage-frame">
            <canvas
              ref={canvasRef}
              width={width}
              height={height}
              className="video-board"
              aria-label="Aperçu vidéo"
            />
          </div>
        </div>
        <div className="video-timeline" aria-label="Timeline">
          <input
            type="range"
            className="video-scrub"
            min={0}
            max={Math.max(0.01, totalDur)}
            step={0.01}
            value={Math.min(playhead, totalDur)}
            onChange={(e) => {
              setPlaying(false);
              setPlayhead(Number(e.target.value));
            }}
            disabled={!clips.length}
          />
          <div className="video-tracks">
            {clips.map((c) => {
              const flex = c.duration;
              return (
                <button
                  key={c.id}
                  type="button"
                  className={`video-strip-clip${c.id === selectedId ? " active" : ""}`}
                  style={{ flex }}
                  onClick={() => {
                    setSelectedId(c.id);
                    let t = 0;
                    for (const x of clips) {
                      if (x.id === c.id) break;
                      t += x.duration;
                    }
                    setPlayhead(t);
                    setPanelTab("timeline");
                  }}
                  title={`${c.name} · ${c.duration}s`}
                >
                  <span>{c.name}</span>
                  <span className="meta">{c.duration.toFixed(1)}s</span>
                </button>
              );
            })}
            {!clips.length ? (
              <p className="meta video-strip-empty">
                Ajoutez des plans depuis Médias ou Import.
              </p>
            ) : null}
          </div>
        </div>
      </div>

      <aside className="side-panel side-panel--tabs" aria-label="Panneau vidéo">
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
              <h2>Handoffs « Prêt vidéo »</h2>
              <p className="guide">
                Depuis l’atelier Image → Export → Prêt vidéo. Les stills arrivent ici.
              </p>
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => void refreshHandoffs()}
              >
                Actualiser
              </button>
              {handoffs.length === 0 ? (
                <p className="guide" style={{ marginTop: 12 }}>
                  Aucun handoff pour l’instant.
                </p>
              ) : (
                <ul className="layer-list" style={{ marginTop: 12 }}>
                  {handoffs.map((h) => (
                    <li key={h.id} className="layer-item">
                      <span className="meta">▣</span>
                      <span>
                        {h.project}
                        {h.notes ? (
                          <span className="field-hint"> — {h.notes}</span>
                        ) : null}
                      </span>
                      <button
                        type="button"
                        className="btn"
                        disabled={busy}
                        onClick={() => void addHandoff(h)}
                      >
                        Ajouter
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <hr className="vector-hr" />
              <WithHelp help="PNG / JPG / WebP comme plan still.">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => fileRef.current?.click()}
                >
                  Importer une image
                </button>
              </WithHelp>
            </section>
          ) : null}

          {panelTab === "timeline" ? (
            <section className="panel-section panel-section--flush">
              <h2>Plan sélectionné</h2>
              {!selected ? (
                <p className="guide">Cliquez un segment sur la timeline.</p>
              ) : (
                <>
                  <div className="field">
                    <label htmlFor="clipName">Nom</label>
                    <input
                      id="clipName"
                      value={selected.name}
                      onChange={(e) =>
                        setClips((prev) =>
                          prev.map((c) =>
                            c.id === selected.id ? { ...c, name: e.target.value } : c,
                          ),
                        )
                      }
                    />
                  </div>
                  <div className="slider-row">
                    <span>Durée</span>
                    <input
                      type="range"
                      min={0.4}
                      max={12}
                      step={0.1}
                      value={selected.duration}
                      onChange={(e) =>
                        setClips((prev) =>
                          prev.map((c) =>
                            c.id === selected.id
                              ? { ...c, duration: Number(e.target.value) }
                              : c,
                          ),
                        )
                      }
                    />
                    <span className="mono-val">{selected.duration.toFixed(1)}s</span>
                  </div>
                  <div className="row" style={{ marginTop: 10 }}>
                    <button type="button" className="btn" onClick={() => moveClip(-1)}>
                      ← Avant
                    </button>
                    <button type="button" className="btn" onClick={() => moveClip(1)}>
                      Après →
                    </button>
                  </div>
                  <div className="video-thumb">
                    <img src={selected.dataUrl} alt="" />
                  </div>
                </>
              )}
            </section>
          ) : null}

          {panelTab === "export" ? (
            <section className="panel-section panel-section--flush">
              <h2>Export MP4</h2>
              <p className="guide">
                Rendu local ffmpeg — stills montés en clip. Pas de cloud.
              </p>
              <div className="field">
                <label htmlFor="vidSize">Format</label>
                <select
                  id="vidSize"
                  value={`${width}x${height}`}
                  onChange={(e) => {
                    const [w, h] = e.target.value.split("x").map(Number);
                    setWidth(w);
                    setHeight(h);
                  }}
                >
                  <option value="1280x720">720p 16:9</option>
                  <option value="1920x1080">1080p 16:9</option>
                  <option value="1080x1080">Carré 1080</option>
                  <option value="1080x1920">Story 9:16</option>
                </select>
              </div>
              <div className="slider-row">
                <span>FPS</span>
                <input
                  type="range"
                  min={12}
                  max={30}
                  value={fps}
                  onChange={(e) => setFps(Number(e.target.value))}
                />
                <span className="mono-val">{fps}</span>
              </div>
              <WithHelp help="Génère un MP4 H.264 via ffmpeg sur cette machine.">
                <button
                  type="button"
                  className="btn btn-primary btn-xl"
                  disabled={busy || !clips.length || !ffmpegOk}
                  onClick={() => void exportMp4()}
                >
                  {busy ? "Rendu…" : "Exporter MP4"}
                </button>
              </WithHelp>
              {!ffmpegOk ? (
                <p className="guide guide--warn" style={{ marginTop: 12 }}>
                  ffmpeg n’est pas détecté. L’aperçu marche ; l’export MP4 nécessite
                  ffmpeg sur le PATH.
                </p>
              ) : null}
              <p className="field-hint" style={{ marginTop: 12 }}>
                Suite prévue : coupe fine, transitions, image→clip IA local.
              </p>
            </section>
          ) : null}
        </div>
      </aside>

      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void onImportFile(f);
          e.target.value = "";
        }}
      />
    </div>
  );
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Lecture impossible"));
    reader.readAsDataURL(file);
  });
}
