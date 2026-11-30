import { useEffect, useMemo, useRef, useState } from "react";
import { Check, FlipHorizontal2, RotateCcw, RotateCw, X } from "lucide-react";
import type { CropAspect, CropRect, RecipeCrop, RollPhotoItem } from "@/types";
import { getFilmCropRatio, isFullCropRect, normalizeCropRect } from "@/lib/filmEngine";
import { triggerSelectionHaptic } from "@/lib/haptics";
import { playDialTick } from "@/lib/soundEffects";
import { FilmCanvas } from "./FilmCanvas";

const CROP_ASPECTS: { id: CropAspect; label: string }[] = [
  { id: "free", label: "Free" },
  { id: "original", label: "Original" },
  { id: "1:1", label: "1:1" },
  { id: "4:5", label: "4:5" },
  { id: "3:4", label: "3:4" },
  { id: "3:2", label: "3:2" },
  { id: "9:16", label: "9:16" },
  { id: "16:9", label: "16:9" },
];

type DragHandle = "move" | "nw" | "ne" | "sw" | "se" | "n" | "s" | "e" | "w";

const MIN_FRAC = 0.14;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function fitRectToRatio(orientedRatio: number, targetPixelRatio: number | undefined, current?: CropRect): CropRect {
  if (!targetPixelRatio || !Number.isFinite(targetPixelRatio) || targetPixelRatio <= 0) {
    return current ? normalizeCropRect(current) : { x: 0, y: 0, w: 1, h: 1 };
  }
  const normRatio = targetPixelRatio / orientedRatio;
  let w = 1;
  let h = w / normRatio;
  if (h > 1) {
    h = 1;
    w = h * normRatio;
  }
  const cx = current ? current.x + current.w / 2 : 0.5;
  const cy = current ? current.y + current.h / 2 : 0.5;
  const x = clamp(cx - w / 2, 0, 1 - w);
  const y = clamp(cy - h / 2, 0, 1 - h);
  return { x, y, w, h };
}

export function InteractiveCropStage({
  photo,
  initialCrop,
  onCancel,
  onApply,
}: {
  photo: RollPhotoItem;
  initialCrop?: RecipeCrop;
  onCancel: () => void;
  onApply: (crop: RecipeCrop | undefined) => void;
}) {
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number }>({ w: 4, h: 5 });
  const stageRef = useRef<HTMLDivElement>(null);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 340, h: 420 });

  const [aspect, setAspect] = useState<CropAspect>(initialCrop?.aspect ?? "free");
  const [angle, setAngle] = useState<number>(initialCrop?.angle ?? 0);
  const [rotation, setRotation] = useState<0 | 90 | 180 | 270>(initialCrop?.rotation ?? 0);
  const [flipX, setFlipX] = useState<boolean>(Boolean(initialCrop?.flipX));
  const [rect, setRect] = useState<CropRect>(() =>
    initialCrop?.rect ? normalizeCropRect(initialCrop.rect) : { x: 0, y: 0, w: 1, h: 1 },
  );
  const [dragging, setDragging] = useState(false);
  const initializedAspectRef = useRef(Boolean(initialCrop?.rect));

  useEffect(() => {
    let active = true;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (!active) return;
      const w = img.naturalWidth || 4;
      const h = img.naturalHeight || 5;
      setNaturalSize({ w, h });
      if (!initializedAspectRef.current) {
        initializedAspectRef.current = true;
        const rot90 = rotation === 90 || rotation === 270;
        const oRatio = rot90 ? h / w : w / h;
        const fixed = getFilmCropRatio(initialCrop?.aspect);
        if (fixed) {
          setRect(fitRectToRatio(oRatio, fixed));
        }
      }
    };
    img.src = photo.originalDataUrl;
    return () => { active = false; };
  }, [photo.originalDataUrl, initialCrop?.aspect, rotation]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      const box = el.getBoundingClientRect();
      if (box.width > 0 && box.height > 0) {
        setStageSize({ w: box.width, h: box.height });
      }
    };
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : undefined;
    ro?.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  const orientedRatio = useMemo(() => {
    const rot90 = rotation === 90 || rotation === 270;
    const rw = rot90 ? naturalSize.h : naturalSize.w;
    const rh = rot90 ? naturalSize.w : naturalSize.h;
    return Math.max(0.2, rw / Math.max(1, rh));
  }, [naturalSize, rotation]);

  const frameBox = useMemo(() => {
    const availW = Math.max(120, stageSize.w - 36);
    const availH = Math.max(120, stageSize.h - 36);
    let w = availW;
    let h = w / orientedRatio;
    if (h > availH) {
      h = availH;
      w = h * orientedRatio;
    }
    return { w: Math.round(w), h: Math.round(h) };
  }, [stageSize, orientedRatio]);

  const lockedPixelRatio = useMemo(() => {
    if (aspect === "free") return undefined;
    if (aspect === "original") return orientedRatio;
    return getFilmCropRatio(aspect);
  }, [aspect, orientedRatio]);

  const previewRecipe = useMemo(() => ({
    ...photo.recipe,
    dateStamp: false,
    crop: Math.abs(angle) > 0.05 || rotation !== 0 || flipX
      ? { angle, rotation, flipX }
      : undefined,
  }), [photo.recipe, angle, rotation, flipX]);

  const dragRef = useRef<{
    handle: DragHandle;
    pointerId: number;
    startX: number;
    startY: number;
    startRect: CropRect;
  } | null>(null);

  const startDrag = (handle: DragHandle, event: React.PointerEvent) => {
    event.stopPropagation();
    if (event.button !== 0 && event.pointerType === "mouse") return;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    dragRef.current = {
      handle,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startRect: rect,
    };
    setDragging(true);
  };

  const handlePointerMove = (event: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = (event.clientX - drag.startX) / Math.max(1, frameBox.w);
    const dy = (event.clientY - drag.startY) / Math.max(1, frameBox.h);
    const s = drag.startRect;
    const normRatio = lockedPixelRatio ? lockedPixelRatio / orientedRatio : undefined;

    if (drag.handle === "move") {
      setRect({
        x: clamp(s.x + dx, 0, 1 - s.w),
        y: clamp(s.y + dy, 0, 1 - s.h),
        w: s.w,
        h: s.h,
      });
      return;
    }

    if (!normRatio) {
      let left = s.x;
      let right = s.x + s.w;
      let top = s.y;
      let bottom = s.y + s.h;
      if (drag.handle.includes("w")) left = clamp(s.x + dx, 0, right - MIN_FRAC);
      if (drag.handle.includes("e")) right = clamp(s.x + s.w + dx, left + MIN_FRAC, 1);
      if (drag.handle.includes("n")) top = clamp(s.y + dy, 0, bottom - MIN_FRAC);
      if (drag.handle.includes("s")) bottom = clamp(s.y + s.h + dy, top + MIN_FRAC, 1);
      setRect({ x: left, y: top, w: right - left, h: bottom - top });
      return;
    }

    // Aspect-locked resize
    const minW = Math.max(MIN_FRAC, MIN_FRAC * normRatio);
    if (drag.handle === "nw" || drag.handle === "ne" || drag.handle === "sw" || drag.handle === "se") {
      const fromLeft = drag.handle.includes("w");
      const fromTop = drag.handle.includes("n");
      const ax = fromLeft ? s.x + s.w : s.x;
      const ay = fromTop ? s.y + s.h : s.y;
      const maxW = fromLeft ? ax : 1 - ax;
      const maxH = fromTop ? ay : 1 - ay;
      const capW = Math.min(maxW, maxH * normRatio);

      const candW = fromLeft ? s.w - dx : s.w + dx;
      const candH = fromTop ? s.h - dy : s.h + dy;
      const wFromH = candH * normRatio;
      const rawW = Math.abs(dx) >= Math.abs(dy) ? candW : wFromH;
      const w = clamp(rawW, Math.min(minW, capW), capW);
      const h = w / normRatio;
      setRect({
        x: fromLeft ? ax - w : ax,
        y: fromTop ? ay - h : ay,
        w,
        h,
      });
      return;
    }

    if (drag.handle === "e" || drag.handle === "w") {
      const fromLeft = drag.handle === "w";
      const ax = fromLeft ? s.x + s.w : s.x;
      const cy = s.y + s.h / 2;
      const maxW = fromLeft ? ax : 1 - ax;
      const capW = Math.min(maxW, normRatio);
      const rawW = fromLeft ? s.w - dx : s.w + dx;
      const w = clamp(rawW, Math.min(minW, capW), capW);
      const h = w / normRatio;
      const y = clamp(cy - h / 2, 0, 1 - h);
      setRect({ x: fromLeft ? ax - w : ax, y, w, h });
      return;
    }

    // North or South aspect-locked edge handle
    const fromTop = drag.handle === "n";
    const ay = fromTop ? s.y + s.h : s.y;
    const cx = s.x + s.w / 2;
    const maxH = fromTop ? ay : 1 - ay;
    const capH = Math.min(maxH, 1 / normRatio);
    const minH = Math.max(MIN_FRAC, MIN_FRAC / normRatio);
    const rawH = fromTop ? s.h - dy : s.h + dy;
    const h = clamp(rawH, Math.min(minH, capH), capH);
    const w = h * normRatio;
    const x = clamp(cx - w / 2, 0, 1 - w);
    setRect({ x, y: fromTop ? ay - h : ay, w, h });
  };

  const endDrag = (event: React.PointerEvent) => {
    if (!dragRef.current || dragRef.current.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragging(false);
  };

  const selectAspect = (next: CropAspect) => {
    setAspect(next);
    if (next !== "free") {
      const targetRatio = next === "original" ? orientedRatio : getFilmCropRatio(next);
      setRect((prev) => fitRectToRatio(orientedRatio, targetRatio, prev));
    }
    void triggerSelectionHaptic();
  };

  const rotate90 = () => {
    const nextRot = ((rotation + 90) % 360) as 0 | 90 | 180 | 270;
    const nextRot90 = nextRot === 90 || nextRot === 270;
    const nextRatio = Math.max(0.2, (nextRot90 ? naturalSize.h : naturalSize.w) / Math.max(1, nextRot90 ? naturalSize.w : naturalSize.h));
    setRotation(nextRot);
    const targetRatio = aspect === "free" ? undefined : aspect === "original" ? nextRatio : getFilmCropRatio(aspect);
    setRect(targetRatio ? fitRectToRatio(nextRatio, targetRatio) : { x: 0, y: 0, w: 1, h: 1 });
    void triggerSelectionHaptic();
  };

  const toggleFlipX = () => {
    setFlipX((prev) => !prev);
    setRect((prev) => ({ ...prev, x: clamp(1 - prev.x - prev.w, 0, 1 - prev.w) }));
    void triggerSelectionHaptic();
  };

  const resetAll = () => {
    setAspect("free");
    setAngle(0);
    setRotation(0);
    setFlipX(false);
    setRect({ x: 0, y: 0, w: 1, h: 1 });
    void triggerSelectionHaptic();
  };

  const hasChanges = !isFullCropRect(rect) || Math.abs(angle) > 0.05 || rotation !== 0 || flipX || aspect !== "free";

  const commitCrop = () => {
    if (!hasChanges) {
      onApply(undefined);
    } else {
      onApply({
        aspect,
        angle: Math.abs(angle) > 0.05 ? angle : undefined,
        rect: isFullCropRect(rect) ? undefined : normalizeCropRect(rect),
        rotation: rotation !== 0 ? rotation : undefined,
        flipX: flipX || undefined,
      });
    }
    void triggerSelectionHaptic();
  };

  return (
    <div className="crop-modal" role="dialog" aria-modal="true" aria-label="Crop and straighten">
      <div className="crop-stage" ref={stageRef}>
        <div
          className="crop-canvas-frame"
          style={{ width: `${frameBox.w}px`, height: `${frameBox.h}px` }}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          <FilmCanvas
            sourceUrl={photo.originalDataUrl}
            subjectMaskUrl={photo.subjectMaskDataUrl}
            createdAt={photo.createdAt}
            recipe={previewRecipe}
            fitSource
            className="crop-preview-canvas"
          />

          <div
            className="crop-overlay-box"
            data-dragging={dragging ? "" : undefined}
            style={{
              left: `${rect.x * 100}%`,
              top: `${rect.y * 100}%`,
              width: `${rect.w * 100}%`,
              height: `${rect.h * 100}%`,
            }}
            onPointerDown={(e) => startDrag("move", e)}
          >
            <div className="crop-grid-lines" aria-hidden="true">
              <span className="crop-grid-v" style={{ left: "33.333%" }} />
              <span className="crop-grid-v" style={{ left: "66.666%" }} />
              <span className="crop-grid-h" style={{ top: "33.333%" }} />
              <span className="crop-grid-h" style={{ top: "66.666%" }} />
            </div>

            <button type="button" className="crop-handle crop-handle-nw" aria-label="Resize top left" onPointerDown={(e) => startDrag("nw", e)} />
            <button type="button" className="crop-handle crop-handle-ne" aria-label="Resize top right" onPointerDown={(e) => startDrag("ne", e)} />
            <button type="button" className="crop-handle crop-handle-sw" aria-label="Resize bottom left" onPointerDown={(e) => startDrag("sw", e)} />
            <button type="button" className="crop-handle crop-handle-se" aria-label="Resize bottom right" onPointerDown={(e) => startDrag("se", e)} />
            <button type="button" className="crop-handle crop-handle-n" aria-label="Resize top edge" onPointerDown={(e) => startDrag("n", e)} />
            <button type="button" className="crop-handle crop-handle-s" aria-label="Resize bottom edge" onPointerDown={(e) => startDrag("s", e)} />
            <button type="button" className="crop-handle crop-handle-w" aria-label="Resize left edge" onPointerDown={(e) => startDrag("w", e)} />
            <button type="button" className="crop-handle crop-handle-e" aria-label="Resize right edge" onPointerDown={(e) => startDrag("e", e)} />
          </div>
        </div>
      </div>

      <div className="liquid-glass crop-dock">
        <div className="crop-aspect-strip" role="group" aria-label="Crop aspect ratio">
          {CROP_ASPECTS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              className="crop-aspect-pill"
              aria-pressed={aspect === id}
              onClick={() => selectAspect(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="crop-straighten-row">
          <button
            type="button"
            className="liquid-glass liquid-circle crop-transform-btn"
            aria-label="Rotate 90 degrees"
            title="Rotate 90°"
            onClick={rotate90}
          >
            <RotateCw size={16} aria-hidden="true" />
          </button>

          <div className="crop-dial-wrap">
            <div className="develop-value">
              <label htmlFor="crop-straighten-range">Straighten</label>
              <output htmlFor="crop-straighten-range">
                {angle > 0 ? "+" : ""}{angle.toFixed(1)}°
              </output>
            </div>
            <div className="develop-ticks">
              <input
                id="crop-straighten-range"
                className="develop-range"
                type="range"
                min={-15}
                max={15}
                step={0.5}
                value={angle}
                onDoubleClick={() => setAngle(0)}
                onChange={(event) => {
                  const next = Number(event.target.value);
                  if (Math.round(next) !== Math.round(angle)) {
                    void triggerSelectionHaptic();
                    playDialTick();
                  }
                  setAngle(next);
                }}
              />
            </div>
          </div>

          <button
            type="button"
            className="liquid-glass liquid-circle crop-transform-btn"
            aria-label="Flip horizontally"
            aria-pressed={flipX}
            title="Flip horizontal"
            onClick={toggleFlipX}
          >
            <FlipHorizontal2 size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="crop-actions-bar">
          <button type="button" className="crop-action-btn" onClick={onCancel}>
            <X size={15} aria-hidden="true" /> Cancel
          </button>
          <button
            type="button"
            className="crop-action-btn crop-action-reset"
            disabled={!hasChanges}
            onClick={resetAll}
          >
            <RotateCcw size={14} aria-hidden="true" /> Reset
          </button>
          <button type="button" className="crop-action-btn crop-action-done" onClick={commitCrop}>
            <Check size={15} aria-hidden="true" /> Done
          </button>
        </div>
      </div>
    </div>
  );
}
