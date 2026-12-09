import { useEffect, useRef, useState } from "react";
import { useStudio } from "../state/store";

type SpeechRec = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((ev: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
};

function getRecognition(): SpeechRec | null {
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRec;
    webkitSpeechRecognition?: new () => SpeechRec;
  };
  const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
  return Ctor ? new Ctor() : null;
}

export function VoiceButton() {
  const setPrompt = useStudio((s) => s.setPrompt);
  const prompt = useStudio((s) => s.prompt);
  const generate = useStudio((s) => s.generate);
  const undo = useStudio((s) => s.undo);
  const exportComposite = useStudio((s) => s.exportComposite);
  const setStatus = useStudio((s) => s.setStatus);
  const [listening, setListening] = useState(false);
  const recRef = useRef<SpeechRec | null>(null);

  useEffect(() => () => recRef.current?.stop(), []);

  const toggle = () => {
    if (listening) {
      recRef.current?.stop();
      setListening(false);
      return;
    }
    const rec = getRecognition();
    if (!rec) {
      setStatus("Dictée indisponible dans ce navigateur — saisissez le prompt");
      return;
    }
    rec.lang = "fr-FR";
    rec.continuous = false;
    rec.interimResults = false;
    rec.onresult = (ev) => {
      const text = ev.results[0]?.[0]?.transcript?.trim() ?? "";
      const lower = text.toLowerCase();
      if (lower === "générer" || lower === "generate") {
        void generate();
        setStatus("Commande vocale : générer");
        return;
      }
      if (lower === "annuler" || lower === "undo") {
        undo();
        return;
      }
      if (lower.startsWith("exporter")) {
        void exportComposite("png");
        return;
      }
      setPrompt(prompt ? `${prompt} ${text}` : text);
      setStatus(`Dictée : ${text}`);
    };
    rec.onerror = (ev) => {
      setListening(false);
      setStatus(`Voix : ${ev.error}`);
    };
    rec.onend = () => setListening(false);
    recRef.current = rec;
    rec.start();
    setListening(true);
    setStatus("Écoute… dictez le prompt ou « générer » / « annuler » / « exporter »");
  };

  return (
    <button
      type="button"
      className={`btn voice-btn${listening ? " listening" : ""}`}
      onClick={toggle}
      title="Dictée locale (Web Speech)"
    >
      {listening ? "Stop voix" : "Voix"}
    </button>
  );
}
