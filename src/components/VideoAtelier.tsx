import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  fetchHandoffImage,
  fetchWanHistory,
  fetchWanStatus,
  generateWanVideo,
  listVideoHandoffs,
  renderVideoClip,
  type VideoHandoff,
  type WanStatus,
} from "../lib/api";
import {
  CAMERA_PRESETS,
  composeVideoPrompt,
  EMPTY_VIDEO_PARTS,
  MOTION_PRESETS,
  suggestNegative,
  type VideoPromptParts,
} from "../lib/videoPromptGuide";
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
  { id: "wan", label: "Clip IA" },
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
    label: "Dynamique",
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
    label: "Coupes nettes",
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
  const setJobProgress = useStudio((s) => s.setJobProgress);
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
  const [wanNegative, setWanNegative] = useState("");
  const [wanParts, setWanParts] = useState<VideoPromptParts>({ ...EMPTY_VIDEO_PARTS });
  const [wanLength, setWanLength] = useState(49);
  const [wanFps, setWanFps] = useState(16);
  const [wanSeed, setWanSeed] = useState(0);
  const [wanQuality, setWanQuality] = useState<"fast" | "balanced" | "quality">(
    "balanced",
  );
  const [wanEngine, setWanEngine] = useState<string>("");
  const [wanRes, setWanRes] = useState<"480p" | "720p">("480p");
  const [wanLora, setWanLora] = useState("");
  const [wanLoraStrength, setWanLoraStrength] = useState(0.8);
  const [wanHistory, setWanHistory] = useState<
    { name: string; path: string; size: number; mtime: number }[]
  >([]);
  const [wanBusy, setWanBusy] = useState(false);
  const [wanVideoUrl, setWanVideoUrl] = useState<string | null>(null);
  const [wanPosterUrl, setWanPosterUrl] = useState<string | null>(null);
  /** Photo dédiée image→vidéo (indépendante du plan timeline si besoin). */
  const [i2vSource, setI2vSource] = useState<{
    dataUrl: string;
    name: string;
  } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const i2vFileRef = useRef<HTMLInputElement>(null);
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
  const i2vImage =
    i2vSource?.dataUrl ??
    (selected && selected.kind !== "video" ? selected.dataUrl : null);
  const i2vName =
    i2vSource?.name ??
    (selected && selected.kind !== "video" ? selected.name : null);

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
      const st = await fetchWanStatus();
      setWanStatus(st);
      if (!wanEngine && st.engines?.length) {
        setWanEngine(st.engines[0]);
      }
      setWanHistory(await fetchWanHistory());
    } catch {
      setWanStatus(null);
    }
  }, [wanEngine]);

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

  const onLoadI2vPhoto = async (file: File) => {
    const dataUrl = await readFileAsDataUrl(file);
    const name = file.name.replace(/\.[^.]+$/, "") || "Photo source";
    setI2vSource({ dataUrl, name });
    const clip = defaultClip(dataUrl, name, 2.8);
    setClips((prev) => [...prev, clip]);
    setSelectedId(clip.id);
    setWanMode("i2v");
    setStatus(`Photo source prête : ${name}`);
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

  const applyWanCoach = () => {
    const composed = composeVideoPrompt(wanParts);
    if (composed) setWanPrompt(composed);
    const neg = suggestNegative(wanParts);
    setWanNegative(neg);
    setStatus("Prompt prêt — vérifiez le sujet et le mouvement");
  };

  const runWanGenerate = async () => {
    const modeOk =
      wanMode === "t2v" ? wanStatus?.t2v.available : wanStatus?.i2v.available;
    if (!modeOk) {
      setStatus(wanStatus?.reason || "Wan indisponible — Comfy + modèles requis");
      return;
    }
    const promptFinal = wanPrompt.trim() || composeVideoPrompt(wanParts).trim();
    if (wanMode === "t2v" && !promptFinal) {
      setStatus("Décrivez la scène et le mouvement (prompt Wan)");
      return;
    }
    if (wanMode === "i2v" && !i2vImage) {
      setStatus("Chargez une photo source pour image→vidéo");
      return;
    }
    const resW = wanRes === "720p" ? 1280 : 832;
    const resH = wanRes === "720p" ? 720 : 480;
    setWanBusy(true);
    setBusy(true);
    setJobProgress(1, "Wan");
    setStatus(
      wanMode === "i2v"
        ? "Image → vidéo en cours… (progression en bas)"
        : "Texte → vidéo en cours… (progression en bas)",
    );
    try {
      const { blob, meta } = await generateWanVideo({
        prompt: promptFinal,
        negative_prompt: wanNegative.trim(),
        mode: wanMode,
        length: wanLength,
        fps: wanFps,
        seed: wanSeed,
        width: resW,
        height: resH,
        image_b64: wanMode === "i2v" ? i2vImage : null,
        engine_prefer: wanEngine || null,
        quality: wanQuality,
        lora_name: wanLora,
        lora_strength: wanLoraStrength,
        onProgress: (p) => setJobProgress(p.percent, p.phase),
      });
      if (wanVideoUrl) URL.revokeObjectURL(wanVideoUrl);
      const url = URL.createObjectURL(blob);
      setWanVideoUrl(url);
      const usedFps =
        typeof meta?.fps === "number" ? Number(meta.fps) : wanFps;
      const dur =
        typeof meta?.duration_s === "number"
          ? Number(meta.duration_s)
          : wanLength / Math.max(usedFps, 1);
      let poster =
        wanMode === "i2v" && i2vImage
          ? i2vImage
          : await posterFromVideoUrl(url).catch(() => "");
      if (!poster) {
        const c = document.createElement("canvas");
        c.width = 4;
        c.height = 4;
        poster = c.toDataURL();
      }
      setWanPosterUrl(poster);
      const clip: VidClip = {
        id: uid(),
        name:
          wanMode === "i2v"
            ? `Clip · ${i2vName ?? "image"}`
            : "Clip · texte",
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
      void refreshWan();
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
      setJobProgress(null);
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
            {ffmpegOk ? "Export MP4 prêt" : "ffmpeg manquant"}
            {wanStatus?.available
              ? ` · Clip IA prêt`
              : wanStatus
                ? " · Clip IA à installer"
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
            <section className="panel-section panel-section--flush wan-panel">
              <div className="prompt-guide__head">
                <h2>Clip IA (Wan local)</h2>
                <button
                  type="button"
                  className="btn"
                  onClick={() => void refreshWan()}
                >
                  Actualiser
                </button>
              </div>

              <div className="engine-card">
                <strong>
                  Moteur ·{" "}
                  {wanEngine === "wan2.2-a14b" ||
                  (!wanEngine && wanStatus?.engine?.includes("a14b"))
                    ? "Wan2.2 A14B"
                    : wanEngine === "wan2.2-ti2v-5b"
                      ? "Wan2.2 TI2V 5B"
                      : wanEngine || wanStatus?.engine || "Wan2.2"}
                </strong>
                <p className="field-hint">
                  Via ComfyUI local (:8188). Pas de cloud. Une photo nette +
                  mouvement précis donne le meilleur résultat.
                </p>
              </div>

              {wanStatus ? (
                <p className="meta wan-panel__status">
                  {wanStatus.available
                    ? "Prêt"
                    : wanStatus.reason || "Modèles manquants"}
                  {wanStatus.t2v.available ? " · texte→vidéo" : ""}
                  {wanStatus.i2v.available ? " · image→vidéo" : ""}
                </p>
              ) : (
                <p className="guide guide--warn">
                  Hors ligne — démarrez le moteur Studio et Comfy Desktop.
                </p>
              )}

              <h3 className="wan-panel__h3">Mode</h3>
              <p className="field-hint">
                Image→vidéo : anime une photo. Texte→vidéo : invente tout depuis
                le prompt (plus risqué).
              </p>
              <div className="chip-row" role="group" aria-label="Mode">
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

              {wanMode === "i2v" ? (
                <>
                  <h3 className="wan-panel__h3">Photo source</h3>
                  <p className="field-hint">
                    Chargez la photo à animer ici. Elle est aussi ajoutée à la
                    timeline. Sujet isolé, bien cadré = plus fiable.
                  </p>
                  <div className="wan-source">
                    {i2vImage ? (
                      <div
                        className="wan-source__thumb"
                        style={{ backgroundImage: `url(${i2vImage})` }}
                        role="img"
                        aria-label={i2vName || "Photo source"}
                      />
                    ) : (
                      <div className="wan-source__thumb wan-source__thumb--empty">
                        Aucune
                        <br />
                        photo
                      </div>
                    )}
                    <div className="wan-source__body">
                      <span className="wan-source__name">
                        {i2vName || "Pas encore de photo"}
                      </span>
                      <WithHelp help="Ouvre l’explorateur pour choisir une image (JPG/PNG/WebP). C’est la base du clip image→vidéo.">
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() => i2vFileRef.current?.click()}
                        >
                          Charger une photo
                        </button>
                      </WithHelp>
                      {selected &&
                      selected.kind !== "video" &&
                      selected.dataUrl !== i2vSource?.dataUrl ? (
                        <button
                          type="button"
                          className="btn"
                          onClick={() =>
                            setI2vSource({
                              dataUrl: selected.dataUrl,
                              name: selected.name,
                            })
                          }
                        >
                          Utiliser le plan sélectionné
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <input
                    ref={i2vFileRef}
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void onLoadI2vPhoto(f);
                      e.target.value = "";
                    }}
                  />
                </>
              ) : null}

              {(wanStatus?.engines?.length ?? 0) > 1 ? (
                <div className="field">
                  <label htmlFor="wanEngine">Qualité moteur</label>
                  <select
                    id="wanEngine"
                    value={wanEngine}
                    onChange={(e) => setWanEngine(e.target.value)}
                  >
                    {(wanStatus?.engines ?? []).map((e) => (
                      <option key={e} value={e}>
                        {e === "wan2.2-a14b"
                          ? "Meilleure (A14B)"
                          : e === "wan2.2-ti2v-5b"
                            ? "Plus légère (5B)"
                            : "Repli Wan 2.1"}
                      </option>
                    ))}
                  </select>
                  <p className="field-hint">
                    A14B = meilleure qualité (plus lente). 5B = plus rapide, moins
                    fidèle.
                  </p>
                </div>
              ) : null}

              <div className="prompt-guide__body">
                <h3 className="wan-panel__h3">Scène</h3>
                <p className="field-hint">
                  Remplissez sujet / lieu / mouvement, puis « Remplir le prompt »
                  — ou écrivez directement en bas.
                </p>
                <div className="prompt-fields">
                  <div className="field">
                    <label htmlFor="wanSubject">Sujet</label>
                    <input
                      id="wanSubject"
                      value={wanParts.subject}
                      onChange={(e) =>
                        setWanParts((p) => ({ ...p, subject: e.target.value }))
                      }
                      placeholder="ex. baleine à bosse, grand corps, nageoires caudales"
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="wanSetting">Lieu</label>
                    <input
                      id="wanSetting"
                      value={wanParts.setting}
                      onChange={(e) =>
                        setWanParts((p) => ({ ...p, setting: e.target.value }))
                      }
                      placeholder="ex. surface de l’océan, plein jour"
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="wanMotion">Mouvement</label>
                    <input
                      id="wanMotion"
                      value={wanParts.motion}
                      onChange={(e) =>
                        setWanParts((p) => ({ ...p, motion: e.target.value }))
                      }
                      placeholder="ex. sort de l’eau, grosse éclaboussure"
                    />
                    <div className="chip-row" role="group" aria-label="Préréglages mouvement">
                      {MOTION_PRESETS.slice(0, 4).map((c) => (
                        <button
                          key={c.label}
                          type="button"
                          className={`chip chip-sm${wanParts.motion === c.value ? " active" : ""}`}
                          onClick={() =>
                            setWanParts((p) => ({ ...p, motion: c.value }))
                          }
                        >
                          {c.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="field">
                    <label htmlFor="wanCamera">Caméra</label>
                    <input
                      id="wanCamera"
                      value={wanParts.camera}
                      onChange={(e) =>
                        setWanParts((p) => ({ ...p, camera: e.target.value }))
                      }
                      placeholder="ex. travelling latéral"
                    />
                    <div className="chip-row" role="group" aria-label="Préréglages caméra">
                      {CAMERA_PRESETS.slice(0, 4).map((c) => (
                        <button
                          key={c.label}
                          type="button"
                          className={`chip chip-sm${wanParts.camera === c.value ? " active" : ""}`}
                          onClick={() =>
                            setWanParts((p) => ({ ...p, camera: c.value }))
                          }
                        >
                          {c.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
                <WithHelp help="Compose le prompt à partir des champs sujet, lieu, mouvement et caméra.">
                  <button type="button" className="btn" onClick={applyWanCoach}>
                    Remplir le prompt
                  </button>
                </WithHelp>

                <div className="field" style={{ marginTop: 12 }}>
                  <label htmlFor="wanPrompt">Prompt</label>
                  <textarea
                    id="wanPrompt"
                    rows={3}
                    value={wanPrompt}
                    onChange={(e) => setWanPrompt(e.target.value)}
                    placeholder="Texte envoyé au modèle (français OK)"
                  />
                </div>
                <div className="field">
                  <label htmlFor="wanNeg">À éviter</label>
                  <textarea
                    id="wanNeg"
                    rows={2}
                    value={wanNegative}
                    onChange={(e) => setWanNegative(e.target.value)}
                    placeholder="ex. orque, dauphin, voler, ailes…"
                  />
                  <p className="field-hint">
                    Listez ce que le modèle ne doit pas inventer (autre espèce,
                    ailes, texte…).
                  </p>
                </div>
              </div>

              <h3 className="wan-panel__h3">Rendu</h3>
              <p className="field-hint">
                Rapide = moins d’étapes. Soigné = plus long, souvent plus stable.
                832×480 est recommandé sur 16 Go VRAM avec A14B.
              </p>
              <div className="chip-row" role="group" aria-label="Qualité">
                {(
                  [
                    ["fast", "Rapide"],
                    ["balanced", "Équilibré"],
                    ["quality", "Soigné"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    className={`chip${wanQuality === id ? " active" : ""}`}
                    onClick={() => setWanQuality(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="chip-row" role="group" aria-label="Format">
                <button
                  type="button"
                  className={`chip${wanRes === "480p" ? " active" : ""}`}
                  onClick={() => setWanRes("480p")}
                >
                  832×480
                </button>
                <button
                  type="button"
                  className={`chip${wanRes === "720p" ? " active" : ""}`}
                  onClick={() => setWanRes("720p")}
                  title="Sur 16 Go, A14B peut rester en 832×480"
                >
                  1280×720
                </button>
              </div>

              <div className="field">
                <label htmlFor="wanLength">
                  Durée · {wanLength} images ≈{" "}
                  {(wanLength / Math.max(wanFps, 1)).toFixed(1)}&nbsp;s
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

              <details className="wan-panel__advanced">
                <summary>Options avancées</summary>
                <p className="field-hint" style={{ marginBottom: 8 }}>
                  LoRA Wan : placez des .safetensors dans le dossier loras de
                  Comfy. Pas de plugins cloud.
                </p>
                <div className="prompt-fields">
                  <div className="field">
                    <label htmlFor="wanFps">Images / seconde</label>
                    <input
                      id="wanFps"
                      type="number"
                      min={8}
                      max={30}
                      value={wanFps}
                      onChange={(e) => setWanFps(Number(e.target.value) || 16)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="wanSeed">Graine (0 = au hasard)</label>
                    <input
                      id="wanSeed"
                      type="number"
                      min={0}
                      value={wanSeed}
                      onChange={(e) => setWanSeed(Number(e.target.value) || 0)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="wanLora">Style LoRA</label>
                    <select
                      id="wanLora"
                      value={wanLora}
                      onChange={(e) => setWanLora(e.target.value)}
                    >
                      <option value="">Aucun</option>
                      {(wanStatus?.loras ?? []).map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                    {(wanStatus?.loras?.length ?? 0) === 0 ? (
                      <p className="field-hint">
                        Aucun LoRA détecté pour l’instant.
                      </p>
                    ) : (
                      <label htmlFor="wanLoraStr">
                        Intensité {wanLoraStrength.toFixed(2)}
                        <input
                          id="wanLoraStr"
                          type="range"
                          min={0}
                          max={1.5}
                          step={0.05}
                          value={wanLoraStrength}
                          onChange={(e) =>
                            setWanLoraStrength(Number(e.target.value))
                          }
                          disabled={!wanLora}
                        />
                      </label>
                    )}
                  </div>
                </div>
              </details>

              {wanHistory.length ? (
                <p className="meta">
                  Derniers clips :{" "}
                  {wanHistory
                    .slice(0, 3)
                    .map((c) => c.name)
                    .join(" · ")}
                </p>
              ) : null}

              <div className="row" style={{ marginTop: 12, gap: 8 }}>
                <WithHelp help="Lance Wan via Comfy. La barre en bas montre la progression. Un seul job lourd à la fois.">
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={
                      wanBusy ||
                      busy ||
                      !wanStatus?.available ||
                      (wanMode === "i2v" && !i2vImage)
                    }
                    onClick={() => void runWanGenerate()}
                  >
                    {wanBusy ? "Génération…" : "Générer le clip"}
                  </button>
                </WithHelp>
                {wanVideoUrl ? (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      const a = document.createElement("a");
                      a.href = wanVideoUrl;
                      a.download = `clip-ia-${wanMode}.mp4`;
                      a.click();
                    }}
                  >
                    Télécharger
                  </button>
                ) : null}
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

                  {selected.kind === "video" ? (
                    <p className="guide" style={{ marginTop: 14 }}>
                      Plan vidéo IA — le mouvement est déjà dans le clip
                      (effet photo désactivé).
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
                Zoom/travelling, fondus, titres et audio — rendu local, sans cloud.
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
