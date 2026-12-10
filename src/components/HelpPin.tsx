import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

function useTipPosition(open: boolean) {
  const pinRef = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState({ top: 0, left: 0 });

  const place = useCallback(() => {
    const el = pinRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const tipW = 220;
    const tipH = 80;
    const gap = 8;
    let left = r.right - tipW;
    let top = r.top - tipH - gap;
    if (left < 8) left = 8;
    if (left + tipW > window.innerWidth - 8) left = window.innerWidth - tipW - 8;
    if (top < 8) top = r.bottom + gap;
    if (top + tipH > window.innerHeight - 8) {
      top = Math.max(8, window.innerHeight - tipH - 8);
    }
    setPos({ top, left });
  }, []);

  useEffect(() => {
    if (!open) return;
    place();
    const onMove = () => place();
    window.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onMove);
    return () => {
      window.removeEventListener("scroll", onMove, true);
      window.removeEventListener("resize", onMove);
    };
  }, [open, place]);

  return { pinRef, pos, place };
}

/** Petit pin d’aide : bulle en position fixe pour ne jamais être coupée. */
export function HelpPin({
  text,
  open: openProp,
}: {
  text: string;
  open?: boolean;
}) {
  const tipId = useId();
  const [localOpen, setLocalOpen] = useState(false);
  const open = openProp ?? localOpen;
  const { pinRef, pos, place } = useTipPosition(open);

  const show = () => {
    place();
    setLocalOpen(true);
  };
  const hide = () => setLocalOpen(false);

  return (
    <>
      <span
        ref={pinRef}
        className="help-pin"
        tabIndex={0}
        aria-label={`Aide : ${text}`}
        aria-describedby={open ? tipId : undefined}
        onMouseEnter={openProp === undefined ? show : undefined}
        onMouseLeave={openProp === undefined ? hide : undefined}
        onFocus={show}
        onBlur={hide}
      >
        <span className="help-pin__dot" aria-hidden>
          ?
        </span>
      </span>
      {open
        ? createPortal(
            <span
              id={tipId}
              className="help-pin__tip help-pin__tip--fixed"
              role="tooltip"
              style={{ top: pos.top, left: pos.left }}
            >
              {text}
            </span>,
            document.body,
          )
        : null}
    </>
  );
}

/** Enveloppe un bouton (ou contrôle) avec un pin d’aide. */
export function WithHelp({
  help,
  children,
  className = "",
}: {
  help: string;
  children: ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <span
      className={`with-help ${className}`.trim()}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      {children}
      <HelpPin text={help} open={open} />
    </span>
  );
}
