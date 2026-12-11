import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  fetchHandoffImage,
  listVideoHandoffs,
  renderVideoClip,
  type VideoHandoff,
} from "../lib/api";
import { useStudio } from "../state/store";
import { WithHelp } from "./HelpPin";

type EffectId = "none" | "zoom-in" | "zoom-out" | "pan-left" | "pan-right";
type TransitionId =
  | "cut"
  | "fade"
  | "dissolve"
  | "wipeleft"
  | "slideright"
  | "circlecrop"
  | "pixelize";
type TitlePos = "bottom" | "center" | "top";

type VidClip = {
  id: string;
  name: string;
  dataUrl: string;
  duration: number;
  effect: EffectId;
  transition: TransitionId;
  transitionDuration: number;
  title: string;
  titlePos: TitlePos;
};

type PanelTab = "media" | "edit" | "export";

const TABS: { id: PanelTab; label: string }[] = [
  { id: "media", label: "Médias" },
  { id: "edit", label: "Plan" },
  { id: "export", label: "Export" },
];

const EFFECTS: { id: EffectId; label: string }[] = [
  { id: "none", label: "Fixe" },
  { id: "zoom-in", label: "Zoom +" },
  { id: "zoom-out", label: "Zoom −" },
  { id: "pan-left", label: "Pan ←" },
  { id: "pan-right", label: "Pan →" },
];

const TRANSITIONS: { id: TransitionId; label: string }[] = [
  { id: "cut", label: "Coupe" },
  { id: "fade", label: "Fondu" },
  { id: "dissolve", label: "Dissolve" },
  { id: "wipeleft", label: "Wipe" },
  { id: "slideright", label: "Slide" },
  { id: "circlecrop", label: "Cercle" },
  { id: "pixelize", label: "Pixels" },
];

const LOOKS: {
  id: string;
  label: string;
  apply: (c: VidClip, i: number, n: number) => Partial<VidClip>;
}[] = [
  {
    id: "cinema",
    label: "Cinéma",
    apply: (c, i, n) => ({
      effect: i % 2 === 0 ? "zoom-in" : "zoom-out",
      transition: i < n - 1 ? "fade" : "cut",
      transitionDuration: 0.7,
      duration: Math.max(c.duration, 3.2),
    }),
  },
  {
    id: "punchy",
    label: "Punchy",
    apply: (c, i, n) => ({
      effect: "none",
      transition: i < n - 1 ? "wipeleft" : "cut",
      transitionDuration: 0.35,
      duration: Math.min(c.duration, 2.0),
    }),
  },
  {
    id: "soft",
    label: "Doux",
    apply: (_c, i, n) => ({
      effect: "pan-right",
      transition: i < n - 1 ? "dissolve" : "cut",
      transitionDuration: 0.9,
    }),
  },
  {
    id: "clean",
    label: "Clean cut",
    apply: () => ({
      effect: "none",
      transition: "cut",
      transitionDuration: 0,
    }),
  },
];

function uid() {
  return `c_${Math.random().toString(36).slice(2, 9)}`;
}

function defaultClip(dataUrl: string, name: string, duration = 2.8): VidClip {
  return {
    id: uid(),
    name,
    dataUrl,
    duration,
    effect: "zoom-in",
    transition: "fade",
    transitionDuration: 0.5,
    title: "",
    titlePos: "bottom",
  };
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
  const [audioDataUrl, setAudioDataUrl] = useState<string | null>(null);
  const [audioName, setAudioName] = useState<string | null>(null);
  const [audioVolume, setAudioVolume] = useState(0.28);
  const [globalTitle, setGlobalTitle] = useState("");

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const audioRef = useRef<HTMLInputElement>(null);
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

  const clipAtTime = useCallback(
    (t: number) => {
      let acc = 0;
      for (let i = 0; i < clips.length; i++) {
        const c = clips[i];
        if (t < acc + c.duration) {
          return { clip: c, local: t - acc, index: i, start: acc };
        }
        acc += c.duration;
      }
      const last = clips[clips.length - 1];
      return last
        ? { clip: last, local: last.duration, index: clips.length - 1, start: acc - last.duration }
        : null;
    },
    [clips],
  );

  const drawAt = useCallback(
    async (t: number) => {
      const canvas = canvasRef.current;
      if (!canvas || !clips.length) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const hit = clipAtTime(t);
      if (!hit) return;
      const { clip, local, index } = hit;
      const img = await ensureImage(clip);
      const w = canvas.width;
      const h = canvas.height;
      ctx.fillStyle = "#0b0c10";
      ctx.fillRect(0, 0, w, h);
      if (!img.width) return;

      const p = Math.min(1, Math.max(0, local / Math.max(0.001, clip.duration)));
      let scale = Math.min(w / img.width, h / img.height);
      let ox = 0;
      let oy = 0;
      if (clip.effect === "zoom-in") scale *= 1 + 0.12 * p;
      if (clip.effect === "zoom-out") scale *= 1.12 - 0.12 * p;
      if (clip.effect === "pan-left") ox = (w * 0.08) * (p - 0.5) * 2;
      if (clip.effect === "pan-right") ox = (w * 0.08) * (0.5 - p) * 2;
      const dw = img.width * scale;
      const dh = img.height * scale;
      const x = (w - dw) / 2 + ox;
      const y = (h - dh) / 2 + oy;
      ctx.drawImage(img, x, y, dw, dh);

      // Fondu preview vers plan suivant
      const next = clips[index + 1];
      const fade = clip.transition !== "cut" ? clip.transitionDuration : 0;
      if (next && fade > 0 && local > clip.duration - fade) {
        const a = (local - (clip.duration - fade)) / fade;
        const img2 = await ensureImage(next);
        ctx.globalAlpha = Math.min(1, a);
        const s2 = Math.min(w / img2.width, h / img2.height);
        const dw2 = img2.width * s2;
        const dh2 = img2.height * s2;
        ctx.drawImage(img2, (w - dw2) / 2, (h - dh2) / 2, dw2, dh2);
        ctx.globalAlpha = 1;
      }

      const title = clip.title.trim();
      if (title) {
        ctx.save();
        const fs = Math.max(22, Math.round(w / 28));
        ctx.font = `600 ${fs}px "Public Sans", sans-serif`;
        ctx.textAlign = "center";
        ctx.fillStyle = "rgba(0,0,0,0.55)";
        const ty =
          clip.titlePos === "top"
            ? h * 0.12
            : clip.titlePos === "center"
              ? h * 0.5
              : h * 0.88;
        ctx.fillText(title, w / 2 + 2, ty + 2);
        ctx.fillStyle = "#f2eee6";
        ctx.fillText(title, w / 2, ty);
        ctx.restore();
      }
    },
    [clipAtTime, clips, ensureImage],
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
          return Math.max(0, totalDur - 0.001);
        }
        return next;
      });
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [playing, totalDur]);

  const addDataUrl = (dataUrl: string, name: string, duration = 2.8) => {
    const clip = defaultClip(dataUrl, name, duration);
    setClips((prev) => [...prev, clip]);
    setSelectedId(clip.id);
    setStatus(`Plan ajouté : ${name}`);
    setPanelTab("edit");
  };

  const onImportFile = async (file: File) => {
    addDataUrl(await readFileAsDataUrl(file), file.name.replace(/\.[^.]+$/, "") || "Import");
  };

  const addHandoff = async (h: VideoHandoff) => {
    setBusy(true);
    try {
      addDataUrl(await fetchHandoffImage(h.image), h.project || h.id, 3.2);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Handoff illisible");
    } finally {
      setBusy(false);
    }
  };

  const patchSelected = (patch: Partial<VidClip>) => {
    if (!selectedId) return;
    setClips((prev) =>
      prev.map((c) => (c.id === selectedId ? { ...c, ...patch } : c)),
    );
  };

  const applyLook = (lookId: string) => {
    const look = LOOKS.find((l) => l.id === lookId);
    if (!look || !clips.length) return;
    setClips((prev) =>
      prev.map((c, i) => ({ ...c, ...look.apply(c, i, prev.length) })),
    );
    setStatus(`Look « ${look.label} » appliqué`);
  };

  const applyGlobalTitle = () => {
    const t = globalTitle.trim();
    if (!t || !clips.length) return;
    setClips((prev) =>
      prev.map((c, i) => (i === 0 ? { ...c, title: t, titlePos: "center" } : c)),
    );
    setStatus("Titre sur le premier plan");
  };

  const removeSelected = () => {
    if (!selectedId) return;
    imagesRef.current.delete(selectedId);
    setClips((prev) => prev.filter((c) => c.id !== selectedId));
    setSelectedId(null);
    setStatus("Plan retiré");
  };

  const duplicateSelected = () => {
    if (!selected) return;
    const copy: VidClip = { ...selected, id: uid(), name: `${selected.name} copie` };
    setClips((prev) => {
      const i = prev.findIndex((c) => c.id === selected.id);
      const next = [...prev];
      next.splice(i + 1, 0, copy);
      return next;
    });
    setSelectedId(copy.id);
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
    setStatus("Rendu MP4 premium (ffmpeg)…");
    try {
      const { blob, meta } = await renderVideoClip({
        clips: clips.map((c) => ({
          image_b64: c.dataUrl,
          duration: c.duration,
          effect: c.effect,
          transition: c.transition,
          transition_duration: c.transitionDuration,
          title: c.title,
          title_pos: c.titlePos,
        })),
        width,
        height,
        fps,
        audio_b64: audioDataUrl,
        audio_volume: audioVolume,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `studio-clip-${Date.now()}.mp4`;
      a.click();
      URL.revokeObjectURL(url);
      const dur = typeof meta?.duration === "number" ? meta.duration : totalDur;
      setStatus(
        `MP4 premium · ${dur}s · ${width}×${height}${audioDataUrl ? " · audio" : ""}`,
      );
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Export vidéo échoué");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="workspace video-atelier">
      <aside className="tool-rail" aria-label="Outils vidéo">
        <WithHelp help="Lecture / pause.">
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
        <div className="tool-rail-sep" />
        <button type="button" className="tool" onClick={() => fileRef.current?.click()}>
          <span className="glyph" aria-hidden>
            ＋
          </span>
          Image
        </button>
        <button
          type="button"
          className="tool"
          disabled={!selected}
          onClick={duplicateSelected}
        >
          <span className="glyph" aria-hidden>
            ⧉
          </span>
          Dupliquer
        </button>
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
      </aside>

      <div className="canvas-zone video-canvas-zone">
        <div className="canvas-chrome">
          <span className="meta">
            {width}×{height} · {clips.length} plan(s) · {totalDur.toFixed(1)}s
            {selected ? ` · ${selected.name}` : ""}
          </span>
          <span className="meta chrome-hints">
            {ffmpegOk ? "ffmpeg premium prêt" : "ffmpeg manquant"}
            {audioName ? ` · ${audioName}` : ""}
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
            {clips.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`video-strip-clip${c.id === selectedId ? " active" : ""}`}
                style={{ flex: c.duration }}
                onClick={() => {
                  setSelectedId(c.id);
                  let t = 0;
                  for (const x of clips) {
                    if (x.id === c.id) break;
                    t += x.duration;
                  }
                  setPlayhead(t);
                  setPanelTab("edit");
                }}
                title={`${c.name} · ${c.effect} · ${c.transition}`}
              >
                <span className="video-strip-thumb" style={{ backgroundImage: `url(${c.dataUrl})` }} />
                <span className="video-strip-meta">
                  <strong>{c.name}</strong>
                  <span className="meta">
                    {c.duration.toFixed(1)}s · {c.effect}
                  </span>
                </span>
              </button>
            ))}
            {!clips.length ? (
              <p className="meta video-strip-empty">
                Importez des stills ou des handoffs « Prêt vidéo ».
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
              <h2>Looks rapides</h2>
              <div className="chip-row">
                {LOOKS.map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    className="chip"
                    disabled={!clips.length}
                    onClick={() => applyLook(l.id)}
                  >
                    {l.label}
                  </button>
                ))}
              </div>
              <div className="field" style={{ marginTop: 12 }}>
                <label htmlFor="globalTitle">Titre d’ouverture</label>
                <input
                  id="globalTitle"
                  value={globalTitle}
                  onChange={(e) => setGlobalTitle(e.target.value)}
                  placeholder="ex. Studio Créatif — printemps"
                />
              </div>
              <button
                type="button"
                className="btn"
                disabled={!clips.length || !globalTitle.trim()}
                onClick={applyGlobalTitle}
              >
                Poser sur le 1er plan
              </button>

              <hr className="vector-hr" />
              <h2>Handoffs image</h2>
              <p className="guide">
                Atelier Image → Export → Prêt vidéo. Montage stills premium, 100 % local.
              </p>
              <button type="button" className="btn" onClick={() => void refreshHandoffs()}>
                Actualiser
              </button>
              {handoffs.length === 0 ? (
                <p className="guide" style={{ marginTop: 12 }}>
                  Aucun handoff — importez une image ci-dessous.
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
                        Ajouter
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

          {panelTab === "edit" ? (
            <section className="panel-section panel-section--flush">
              <h2>Édition du plan</h2>
              {!selected ? (
                <p className="guide">Sélectionnez un plan sur la timeline.</p>
              ) : (
                <>
                  <div className="field">
                    <label htmlFor="clipName">Nom</label>
                    <input
                      id="clipName"
                      value={selected.name}
                      onChange={(e) => patchSelected({ name: e.target.value })}
                    />
                  </div>
                  <div className="slider-row">
                    <span>Durée</span>
                    <input
                      type="range"
                      min={0.5}
                      max={12}
                      step={0.1}
                      value={selected.duration}
                      onChange={(e) =>
                        patchSelected({ duration: Number(e.target.value) })
                      }
                    />
                    <span className="mono-val">{selected.duration.toFixed(1)}s</span>
                  </div>

                  <h2 style={{ marginTop: 14 }}>Mouvement</h2>
                  <div className="chip-row">
                    {EFFECTS.map((e) => (
                      <button
                        key={e.id}
                        type="button"
                        className={`chip${selected.effect === e.id ? " active" : ""}`}
                        onClick={() => patchSelected({ effect: e.id })}
                      >
                        {e.label}
                      </button>
                    ))}
                  </div>

                  <h2 style={{ marginTop: 14 }}>Transition → suivant</h2>
                  <div className="chip-row">
                    {TRANSITIONS.map((tr) => (
                      <button
                        key={tr.id}
                        type="button"
                        className={`chip${selected.transition === tr.id ? " active" : ""}`}
                        onClick={() => patchSelected({ transition: tr.id })}
                      >
                        {tr.label}
                      </button>
                    ))}
                  </div>
                  <div className="slider-row">
                    <span>Fondu</span>
                    <input
                      type="range"
                      min={0}
                      max={1.5}
                      step={0.05}
                      value={selected.transitionDuration}
                      disabled={selected.transition === "cut"}
                      onChange={(e) =>
                        patchSelected({
                          transitionDuration: Number(e.target.value),
                        })
                      }
                    />
                    <span className="mono-val">
                      {selected.transitionDuration.toFixed(2)}s
                    </span>
                  </div>

                  <h2 style={{ marginTop: 14 }}>Titre</h2>
                  <div className="field">
                    <label htmlFor="clipTitle">Texte</label>
                    <input
                      id="clipTitle"
                      value={selected.title}
                      onChange={(e) => patchSelected({ title: e.target.value })}
                      placeholder="Optionnel"
                    />
                  </div>
                  <div className="chip-row">
                    {(
                      [
                        ["bottom", "Bas"],
                        ["center", "Centre"],
                        ["top", "Haut"],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        className={`chip${selected.titlePos === id ? " active" : ""}`}
                        onClick={() => patchSelected({ titlePos: id })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <div className="row" style={{ marginTop: 12 }}>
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
              <h2>Export MP4 premium</h2>
              <p className="guide">
                Ken Burns, transitions xfade, titres et piste audio — rendu ffmpeg
                local, sans cloud.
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

              <h2 style={{ marginTop: 12 }}>Audio (optionnel)</h2>
              <div className="row">
                <button
                  type="button"
                  className="btn"
                  onClick={() => audioRef.current?.click()}
                >
                  {audioName ? "Changer le bed" : "Importer MP3/WAV"}
                </button>
                {audioDataUrl ? (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      setAudioDataUrl(null);
                      setAudioName(null);
                    }}
                  >
                    Retirer
                  </button>
                ) : null}
              </div>
              {audioName ? <p className="field-hint">{audioName}</p> : null}
              <div className="slider-row">
                <span>Volume</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(audioVolume * 100)}
                  disabled={!audioDataUrl}
                  onChange={(e) => setAudioVolume(Number(e.target.value) / 100)}
                />
                <span className="mono-val">{Math.round(audioVolume * 100)}</span>
              </div>

              <WithHelp help="Encode H.264 + AAC via ffmpeg sur cette machine.">
                <button
                  type="button"
                  className="btn btn-primary btn-xl"
                  disabled={busy || !clips.length || !ffmpegOk}
                  onClick={() => void exportMp4()}
                >
                  {busy ? "Rendu premium…" : "Exporter MP4 premium"}
                </button>
              </WithHelp>
              {!ffmpegOk ? (
                <p className="guide guide--warn" style={{ marginTop: 12 }}>
                  ffmpeg introuvable sur le PATH — l’aperçu marche, pas l’export.
                </p>
              ) : null}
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
      <input
        ref={audioRef}
        type="file"
        accept="audio/mpeg,audio/mp3,audio/wav,audio/x-wav,audio/aac,audio/mp4"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          void readFileAsDataUrl(f).then((url) => {
            setAudioDataUrl(url);
            setAudioName(f.name);
            setStatus(`Audio : ${f.name}`);
          });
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
