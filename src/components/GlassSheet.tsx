import { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

export function GlassSheet({
  title,
  onClose,
  children,
  placement = "bottom",
  appearance = "dark",
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  placement?: "top" | "bottom";
  appearance?: "dark" | "light";
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const isLight = appearance === "light";

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  return (
    <dialog
      ref={ref}
      className={`glass-sheet ${isLight ? "glass-sheet-light liquid-glass-light" : "screen-dark-locked liquid-glass"} ${placement === "top" ? "glass-sheet-top" : ""}`}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="glass-sheet-content">
        <header className="flex items-center justify-between gap-3">
          <h2 id={titleId} className="font-serif-title text-3xl">{title}</h2>
          <button
            type="button"
            className={`${isLight ? "liquid-glass-light" : "liquid-glass"} liquid-circle`}
            aria-label="Close"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
