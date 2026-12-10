import { useEffect } from "react";
import { useStudio } from "../state/store";

/** Raccourcis clavier type éditeur premium. */
export function KeyboardShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      const mod = e.ctrlKey || e.metaKey;

      if (mod && e.key === "Enter") {
        e.preventDefault();
        void useStudio.getState().generate();
        return;
      }

      if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void useStudio.getState().save();
        return;
      }

      if (mod && e.key.toLowerCase() === "z" && !e.shiftKey) {
        e.preventDefault();
        useStudio.getState().undo();
        return;
      }

      if (mod && (e.key.toLowerCase() === "y" || (e.key.toLowerCase() === "z" && e.shiftKey))) {
        e.preventDefault();
        useStudio.getState().redo();
        return;
      }

      if (mod && e.key.toLowerCase() === "d" && !typing) {
        e.preventDefault();
        useStudio.getState().duplicateActiveLayer();
        return;
      }

      if (typing) return;

      const map: Record<string, () => void> = {
        v: () => useStudio.getState().setTool("select"),
        w: () => useStudio.getState().setTool("wand"),
        h: () => useStudio.getState().setTool("hand"),
        m: () => useStudio.getState().setTool("mask"),
        b: () => useStudio.getState().setTool("brush"),
        s: () => useStudio.getState().setTool("clone"),
        r: () => useStudio.getState().setTool("blur_local"),
        e: () => useStudio.getState().setTool("eraser"),
        i: () => useStudio.getState().setTool("eyedropper"),
        t: () => {
          useStudio.getState().setTool("text");
          useStudio.getState().addTextLayer();
        },
        c: () => useStudio.getState().setTool("crop"),
        "1": () => useStudio.getState().setPanelTab("generate"),
        "2": () => useStudio.getState().setPanelTab("layers"),
        "3": () => useStudio.getState().setPanelTab("adjust"),
        "4": () => useStudio.getState().setPanelTab("export"),
        "=": () => useStudio.getState().bumpZoom(0.1),
        "+": () => useStudio.getState().bumpZoom(0.1),
        "-": () => useStudio.getState().bumpZoom(-0.1),
        "0": () => useStudio.getState().setZoom(1),
      };
      const action = map[e.key.toLowerCase()];
      if (action) {
        e.preventDefault();
        action();
      }
    };

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return null;
}
