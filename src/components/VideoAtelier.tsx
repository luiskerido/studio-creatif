import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  fetchHandoffImage,
  fetchWanStatus,
  generateWanVideo,
  listVideoHandoffs,
  renderVideoClip,
  type VideoHandoff,
  type WanStatus,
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
  /** URL blob du MP4 (Wan) — plan vidéo réel dans le montage */
  videoUrl?: string;
  kind: "still" | "video";
  duration: number;
  effect: EffectId;
  transition: TransitionId;
  transitionDuration: number;
  title: string;
  titlePos: TitlePos;
};

type PanelTab = "media" | "wan" | "edit" | "export";

const TABS: { id: PanelTab; label: string }[] = [
  { id: "media", label: "Médias" },
  { id: "wan", label: "Wan AI" },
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
      effect: c.kind === "video" ? "none" : i % 2 === 0 ? "zoom-in" : "zoom-out",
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
      duration: c.kind === "video" ? c.duration : Math.min(c.duration, 2.0),
    }),
  },
  {
    id: "soft",
    label: "Doux",
    apply: (c, i, n) => ({
      effect: c.kind === "video" ? "none" : "pan-right",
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
    kind: "still",
    duration,
    effect: "zoom-in",
    transition: "fade",
    transitionDuration: 0.5,
    title: "",
    titlePos: "bottom",
  };
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error("Lecture blob impossible"));
    r.readAsDataURL(blob);
  });
}

async function posterFromVideoUrl(url: string): Promise<string> {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = url;
  await new Promise<void>((resolve, reject) => {
    video.onloadeddata = () => resolve();
    video.onerror = () => reject(new Error("Vidéo illisible"));
  });
  video.currentTime = 0;
  await new Promise<void>((resolve) => {
    video.onseeked = () => resolve();
    if (video.readyState >= 2) resolve();
  });
  const c = document.createElement("canvas");
  c.width = video.videoWidth || 832;
  c.height = video.videoHeight || 480;
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("Canvas indisponible");
  ctx.drawImage(video, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.92);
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
  const [wanStatus, setWanStatus] = useState<WanStatus | null>(null);
  const [wanMode, setWanMode] = useState<"t2v" | "i2v">("i2v");
  const [wanPrompt, setWanPrompt] = useState("");
  const [wanLength, setWanLength] = useState(49);
  const [wanBusy, setWanBusy] = useState(false);
  const [wanVideoUrl, setWanVideoUrl] = useState<string | null>(null);
  const [wanPosterUrl, setWanPosterUrl] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const audioRef = useRef<HTMLInputElement>(null);
  const rafRef = useRef<number>(0);
  const lastTs = useRef<number>(0);
  const imagesRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const videosRef = useRef<Map<string, HTMLVideoElement>>(new Map());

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

  const refreshWan = useCallback(async () => {
    try {
      setWanStatus(await fetchWanStatus());
    } catch {
      setWanStatus(null);
    }
  }, []);

  useEffect(() => {
    void refreshHandoffs();
    void refreshWan();
  }, [refreshHandoffs, refreshWan]);

  useEffect(() => {
    return () => {
      if (wanVideoUrl) URL.revokeObjectURL(wanVideoUrl);
    };
  }, [wanVideoUrl]);

  const ensureImage = useCallback(async (clip: VidClip) => {
    const cached = imagesRef.current.get(clip.id);
    if (cached?.complete) return cached;
    const img = new Image();
    img.src = clip.dataUrl;
    await img.decode().catch(() => undefined);
    imagesRef.current.set(clip.id, img);
    return img;
  }, []);

  const ensureVideo = useCallback(async (clip: VidClip) => {
    if (!clip.videoUrl) return null;
    const cached = videosRef.current.get(clip.id);
    if (cached && cached.src === clip.videoUrl) return cached;
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.src = clip.videoUrl;
    await new Promise<void>((resolve) => {
      video.onloadeddata = () => resolve();
      video.onerror = () => resolve();
    });
    videosRef.current.set(clip.id, video);
    return video;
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
      const w = canvas.width;
      const h = canvas.height;
      ctx.fillStyle = "#0b0c10";
      ctx.fillRect(0, 0, w, h);

      const drawMedia = async (c: VidClip, tLocal: number, alpha = 1) => {
        ctx.globalAlpha = alpha;
        if (c.kind === "video" && c.videoUrl) {
          const video = await ensureVideo(c);
          if (video && video.videoWidth) {
            const seek = Math.min(
              Math.max(0, tLocal),
              Math.max(0.01, (video.duration || c.duration) - 0.05),
            );
            if (Math.abs(video.currentTime - seek) > 0.08) {
              video.currentTime = seek;
              await new Promise<void>((r) => {
                const done = () => {
                  video.removeEventListener("seeked", done);
                  r();
                };
                video.addEventListener("seeked", done);
                setTimeout(r, 80);
              });
            }
            const scale = Math.min(w / video.videoWidth, h / video.videoHeight);
            const dw = video.videoWidth * scale;
            const dh = video.videoHeight * scale;
            ctx.drawImage(video, (w - dw) / 2, (h - dh) / 2, dw, dh);
            ctx.globalAlpha = 1;
            return;
          }
        }
        const img = await ensureImage(c);
        if (!img.width) {
          ctx.globalAlpha = 1;
          return;
        }
        const p = Math.min(1, Math.max(0, tLocal / Math.max(0.001, c.duration)));
        let scale = Math.min(w / img.width, h / img.height);
        let ox = 0;
        let oy = 0;
        if (c.kind === "still") {
          if (c.effect === "zoom-in") scale *= 1 + 0.12 * p;
          if (c.effect === "zoom-out") scale *= 1.12 - 0.12 * p;
          if (c.effect === "pan-left") ox = w * 0.08 * (p - 0.5) * 2;
          if (c.effect === "pan-right") ox = w * 0.08 * (0.5 - p) * 2;
        }
        const dw = img.width * scale;
        const dh = img.height * scale;
        ctx.drawImage(img, (w - dw) / 2 + ox, (h - dh) / 2 + oy, dw, dh);
        ctx.globalAlpha = 1;
      };

      await drawMedia(clip, local);

      const next = clips[index + 1];
      const fade = clip.transition !== "cut" ? clip.transitionDuration : 0;
      if (next && fade > 0 && local > clip.duration - fade) {
        const a = (local - (clip.duration - fade)) / fade;
        await drawMedia(next, 0, Math.min(1, a));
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
    [clipAtTime, clips, ensureImage, ensureVideo],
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
    const doomed = clips.find((c) => c.id === selectedId);
    if (doomed?.videoUrl) URL.revokeObjectURL(doomed.videoUrl);
    imagesRef.current.delete(selectedId);
    videosRef.current.delete(selectedId);
    setClips((prev) => prev.filter((c) => c.id !== selectedId));
    setSelectedId(null);
    setStatus("Plan retiré");
  };

  const duplicateSelected = () => {
    if (!selected) return;
    const copy: VidClip = {
      ...selected,
      id: uid(),
      name: `${selected.name} copie`,
      // partage l’URL blob (révoquée seulement à la suppression de tous)
      videoUrl: selected.videoUrl,
    };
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

  const runWanGenerate = async () => {
    const modeOk =
      wanMode === "t2v" ? wanStatus?.t2v.available : wanStatus?.i2v.available;
    if (!modeOk) {
      setStatus(wanStatus?.reason || "Wan indisponible — Comfy + modèles requis");
      return;
    }
    if (wanMode === "t2v" && !wanPrompt.trim()) {
      setStatus("Décrivez la scène et le mouvement (prompt Wan)");
      return;
    }
    if (wanMode === "i2v" && !selected?.dataUrl) {
      setStatus("Sélectionnez un plan image source pour image→vidéo");
      return;
    }
    setWanBusy(true);
    setBusy(true);
    setStatus(
      wanMode === "i2v"
        ? "Wan image→vidéo… (quelques minutes sur GPU local)"
        : "Wan texte→vidéo… (quelques minutes sur GPU local)",
    );
    try {
      const { blob, meta } = await generateWanVideo({
        prompt: wanPrompt.trim(),
        mode: wanMode,
        length: wanLength,
        width: 832,
        height: 480,
        image_b64: wanMode === "i2v" ? selected?.dataUrl : null,
      });
      if (wanVideoUrl) URL.revokeObjectURL(wanVideoUrl);
      const url = URL.createObjectURL(blob);
      setWanVideoUrl(url);
      const dur =
        typeof meta?.duration_s === "number"
          ? Number(meta.duration_s)
          : wanLength / 16;
      let poster =
        wanMode === "i2v" && selected?.dataUrl
          ? selected.dataUrl
          : await posterFromVideoUrl(url).catch(() => "");
      if (!poster) {
        // fallback 1×1
        const c = document.createElement("canvas");
        c.width = 4;
        c.height = 4;
        poster = c.toDataURL();
      }
      setWanPosterUrl(poster);
      const clip: VidClip = {
        id: uid(),
        name: wanMode === "i2v" ? `Wan · ${selected?.name ?? "I2V"}` : "Wan · T2V",
        dataUrl: poster,
        videoUrl: url,
        kind: "video",
        duration: Math.max(1.2, dur),
        effect: "none",
        transition: "fade",
        transitionDuration: 0.5,
        title: "",
        titlePos: "bottom",
      };
      setClips((prev) => [...prev, clip]);
      setSelectedId(clip.id);
      setPanelTab("edit");
      const a = document.createElement("a");
      a.href = url;
      a.download = `wan-${wanMode}.mp4`;
      a.click();
      setStatus(
        meta?.note
          ? `${String(meta.note)} — plan vidéo ajouté à la timeline`
          : `Clip Wan ~${dur.toFixed(1)}s ajouté à la timeline`,
      );
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Échec Wan");
    } finally {
      setWanBusy(false);
      setBusy(false);
    }
  };

  const exportMp4 = async () => {
    if (!clips.length) {
      setStatus("Ajoutez au moins un plan");
      return;
    }
    setBusy(true);
    setStatus("Rendu MP4 premium (ffmpeg)…");
    try {
      const payload = await Promise.all(
        clips.map(async (c) => {
          if (c.kind === "video" && c.videoUrl) {
            const vblob = await fetch(c.videoUrl).then((r) => r.blob());
            const video_b64 = await blobToDataUrl(vblob);
            return {
              kind: "video" as const,
              video_b64,
              image_b64: c.dataUrl,
              duration: c.duration,
              effect: "none" as const,
              transition: c.transition,
              transition_duration: c.transitionDuration,
              title: c.title,
              title_pos: c.titlePos,
            };
          }
          return {
            kind: "still" as const,
            image_b64: c.dataUrl,
            duration: c.duration,
            effect: c.effect,
            transition: c.transition,
            transition_duration: c.transitionDuration,
            title: c.title,
            title_pos: c.titlePos,
          };
        }),
      );
      const { blob, meta } = await renderVideoClip({
        clips: payload,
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
            {wanStatus?.available
              ? ` · Wan ${wanStatus.engine?.replace("wan", "") ?? "prêt"}`
              : wanStatus
                ? " · Wan à installer"
                : ""}
            {audioName ? ` · ${audioName}` : ""}
          </span>
        </div>
        <div className="video-stage">
          <div className="video-stage-frame">
            {wanVideoUrl && panelTab === "wan" ? (
              <video
                key={wanVideoUrl}
                className="video-board"
                src={wanVideoUrl}
                controls
                autoPlay
                loop
                playsInline
                poster={wanPosterUrl ?? undefined}
                aria-label="Aperçu clip Wan"
              />
            ) : (
              <canvas
                ref={canvasRef}
                width={width}
                height={height}
                className="video-board"
                aria-label="Aperçu vidéo"
              />
            )}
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
                title={`${c.name} · ${c.kind === "video" ? "Wan" : c.effect} · ${c.transition}`}
              >
                <span className="video-strip-thumb" style={{ backgroundImage: `url(${c.dataUrl})` }} />
                <span className="video-strip-meta">
                  <strong>{c.name}</strong>
                  <span className="meta">
                    {c.duration.toFixed(1)}s ·{" "}
                    {c.kind === "video" ? "vidéo IA" : c.effect}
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

          {panelTab === "wan" ? (
            <section className="panel-section panel-section--flush">
              <h2>Wan AI (local)</h2>
              <p className="guide">
                Wan2.2 via Comfy — priorité A14B (meilleure qualité), sinon TI2V 5B.
                Texte ou image → vidéo, 100 % local.
              </p>
              <button type="button" className="btn" onClick={() => void refreshWan()}>
                Actualiser modèles
              </button>
              {wanStatus ? (
                <p className="meta" style={{ marginTop: 10 }}>
                  Moteur : {wanStatus.engine ?? "—"}
                  <br />
                  {wanStatus.t2v.available
                    ? `T2V · ${wanStatus.t2v.variant} · ${wanStatus.t2v.unet}`
                    : "T2V · modèles manquants"}
                  <br />
                  {wanStatus.i2v.available
                    ? `I2V · ${wanStatus.i2v.variant} · ${wanStatus.i2v.unet}`
                    : "I2V · modèles manquants"}
                  {wanStatus.reason ? (
                    <>
                      <br />
                      {wanStatus.reason}
                    </>
                  ) : null}
                </p>
              ) : (
                <p className="guide" style={{ marginTop: 10 }}>
                  Moteur hors ligne — lancez `npm run engine` + Comfy Desktop.
                </p>
              )}

              <div className="chip-row" style={{ marginTop: 12 }}>
                <button
                  type="button"
                  className={`chip${wanMode === "i2v" ? " active" : ""}`}
                  onClick={() => setWanMode("i2v")}
                  disabled={!wanStatus?.i2v.available && !!wanStatus}
                >
                  Image → vidéo
                </button>
                <button
                  type="button"
                  className={`chip${wanMode === "t2v" ? " active" : ""}`}
                  onClick={() => setWanMode("t2v")}
                  disabled={!wanStatus?.t2v.available && !!wanStatus}
                >
                  Texte → vidéo
                </button>
              </div>

              <div className="field" style={{ marginTop: 12 }}>
                <label htmlFor="wanPrompt">
                  {wanMode === "i2v"
                    ? "Mouvement (prompt)"
                    : "Scène + mouvement"}
                </label>
                <textarea
                  id="wanPrompt"
                  rows={4}
                  value={wanPrompt}
                  onChange={(e) => setWanPrompt(e.target.value)}
                  placeholder={
                    wanMode === "i2v"
                      ? "ex. lent travelling avant, vent dans les cheveux, lumière douce"
                      : "ex. un renard court dans la neige, travelling latéral, jour"
                  }
                />
              </div>

              <div className="field">
                <label htmlFor="wanLength">
                  Frames ({wanLength} ≈ {(wanLength / 16).toFixed(1)}s @ 16 fps)
                </label>
                <input
                  id="wanLength"
                  type="range"
                  min={17}
                  max={81}
                  step={4}
                  value={wanLength}
                  onChange={(e) => setWanLength(Number(e.target.value))}
                />
              </div>

              {wanMode === "i2v" ? (
                <p className="guide">
                  Source :{" "}
                  {selected
                    ? `plan « ${selected.name} »`
                    : "aucun — sélectionnez un plan ou importez une image"}
                </p>
              ) : null}

              <button
                type="button"
                className="btn btn-primary"
                disabled={wanBusy || busy || !wanStatus?.available}
                onClick={() => void runWanGenerate()}
              >
                {wanBusy ? "Génération Wan…" : "Générer clip Wan"}
              </button>
              {wanVideoUrl ? (
                <button
                  type="button"
                  className="btn"
                  style={{ marginTop: 8 }}
                  onClick={() => {
                    const a = document.createElement("a");
                    a.href = wanVideoUrl;
                    a.download = `wan-${wanMode}.mp4`;
                    a.click();
                  }}
                >
                  Retélécharger MP4
                </button>
              ) : null}
              <p className="guide" style={{ marginTop: 12 }}>
                Pack HF : Comfy-Org/Wan_2.2_ComfyUI_Repackaged — A14B high+low fp8
                (meilleur) ou TI2V 5B (plus léger).
              </p>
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

                  {selected.kind === "video" ? (
                    <p className="guide" style={{ marginTop: 14 }}>
                      Plan vidéo Wan — le mouvement est déjà dans le clip (Ken Burns
                      désactivé).
                    </p>
                  ) : (
                    <>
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
                    </>
                  )}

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
