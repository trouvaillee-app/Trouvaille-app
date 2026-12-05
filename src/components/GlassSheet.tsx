import { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

export function GlassSheet({
  title,
  onClose,
  children,
  placement = "bottom",
  appearance = "dark",
  headerAction,
  footer,
  className = "",
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  placement?: "top" | "bottom";
  appearance?: "dark" | "light";
  headerAction?: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const isLight = appearance === "light";

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    dialog.focus({ preventScroll: true });
  }, []);

  return (
    <dialog
      ref={ref}
      tabIndex={-1}
      className={`glass-sheet ${isLight ? "glass-sheet-light liquid-glass-light" : "screen-dark-locked liquid-glass"} ${placement === "top" ? "glass-sheet-top" : ""} ${footer ? "glass-sheet-docked" : ""} ${className}`}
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
        <header className="glass-sheet-header flex items-center justify-between gap-3">
          <h2 id={titleId} className="font-serif-title text-3xl min-w-0 truncate">{title}</h2>
          <div className="glass-sheet-header-actions">
            {headerAction}
            <button
              type="button"
              className={`${isLight ? "liquid-glass-light" : "liquid-glass"} liquid-circle`}
              aria-label="Close"
              onClick={onClose}
            >
              <X size={18} />
            </button>
          </div>
        </header>
        {footer ? <div className="glass-sheet-scroll">{children}</div> : children}
        {footer && <footer className="glass-sheet-footer">{footer}</footer>}
      </div>
    </dialog>
  );
}
