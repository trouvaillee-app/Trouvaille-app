import { useEffect, useRef, useState } from "react";
import { Images, SlidersHorizontal, X } from "lucide-react";
import type { RollPhotoItem } from "@/types";
import { FilmCanvas } from "./FilmCanvas";

export function CaptureReview({ photo, onClose, onRoll, onDevelop }: {
  photo: RollPhotoItem;
  onClose: () => void;
  onRoll: () => void;
  onDevelop: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const gesture = useRef<{ id: number; x: number; y: number }>(undefined);
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    return () => element.close();
  }, []);

  const close = (action?: () => void) => {
    dialog.current?.close();
    onClose();
    action?.();
  };

  return (
    <dialog ref={dialog} className="capture-review screen-dark-locked" aria-label="Last photo" onCancel={(event) => {
      event.preventDefault();
      close();
    }}>
      <div className="capture-review-content">
        <img className="capture-review-ambience" src={photo.originalDataUrl} alt="" />
        <header>
          <button type="button" autoFocus className="liquid-glass liquid-circle" aria-label="Back to camera" onClick={() => close()}>
            <X size={19} strokeWidth={1.7} aria-hidden="true" />
          </button>
        </header>
        <div className="capture-review-stage" role="img" aria-label={photo.caption || "Latest photo"}
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0) return;
            gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            const start = gesture.current;
            if (start?.id !== event.pointerId) return;
            const distance = event.clientY - start.y;
            setOffset(distance > Math.abs(event.clientX - start.x) ? Math.min(distance * .5, 72) : 0);
          }}
          onPointerUp={(event) => {
            const start = gesture.current;
            if (start?.id !== event.pointerId) return;
            gesture.current = undefined;
            setOffset(0);
            const distance = event.clientY - start.y;
            if (distance > 65 && distance > Math.abs(event.clientX - start.x)) close();
          }}
          onLostPointerCapture={() => { gesture.current = undefined; setOffset(0); }}
        >
          <FilmCanvas sourceUrl={photo.originalDataUrl} recipe={photo.recipe} createdAt={photo.createdAt} fitSource
            className="capture-review-image" style={{ translate: `0 ${offset}px` }} />
        </div>
        <footer className="liquid-glass liquid-pill capture-review-actions">
          <button type="button" onClick={() => close(onRoll)}><Images size={16} aria-hidden="true" /> Roll</button>
          <button type="button" onClick={() => close(onDevelop)}><SlidersHorizontal size={16} aria-hidden="true" /> Develop</button>
        </footer>
      </div>
    </dialog>
  );
}
