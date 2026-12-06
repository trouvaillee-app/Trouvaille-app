import { useRef, type PointerEvent as ReactPointerEvent } from "react";
import { RotateCcw } from "lucide-react";
import type { TonePadValues } from "@/types";
import { triggerMechanicalDetent, triggerSelectionHaptic } from "@/lib/haptics";

interface TonePadPopoverProps {
  value: TonePadValues;
  onChange: (next: TonePadValues) => void;
  onReset: () => void;
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const formatSigned = (n: number) => `${n > 0 ? "+" : ""}${Math.round(n)}`;

export function TonePadPopover({ value, onChange, onReset }: TonePadPopoverProps) {
  const padRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const latestRef = useRef(value);
  latestRef.current = value;
  const lastCrossRef = useRef<{ xSign: number; ySign: number }>({
    xSign: Math.sign(value.warmth),
    ySign: Math.sign(value.tone),
  });

  const emit = (next: TonePadValues) => {
    latestRef.current = next;
    onChange(next);
  };

  const updateFromClient = (clientX: number, clientY: number) => {
    const el = padRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const nx = clamp((clientX - rect.left) / rect.width, 0, 1);
    const ny = clamp((clientY - rect.top) / rect.height, 0, 1);

    let warmth = Math.round((nx * 2 - 1) * 100);
    let tone = Math.round((1 - ny * 2) * 100);

    // Subtle Apple-style center axis snap when passing very close to zero
    if (Math.abs(warmth) <= 4) warmth = 0;
    if (Math.abs(tone) <= 4) tone = 0;

    const xSign = Math.sign(warmth);
    const ySign = Math.sign(tone);
    if (
      (xSign !== lastCrossRef.current.xSign && (xSign === 0 || lastCrossRef.current.xSign === 0)) ||
      (ySign !== lastCrossRef.current.ySign && (ySign === 0 || lastCrossRef.current.ySign === 0))
    ) {
      void triggerMechanicalDetent(0.32);
    }
    lastCrossRef.current = { xSign, ySign };

    if (warmth !== latestRef.current.warmth || tone !== latestRef.current.tone) {
      emit({ ...latestRef.current, tone, warmth });
    }
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    draggingRef.current = true;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic test events may lack active pointer capture.
    }
    updateFromClient(e.clientX, e.clientY);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    e.stopPropagation();
    updateFromClient(e.clientX, e.clientY);
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    e.stopPropagation();
    draggingRef.current = false;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore synthetic events.
    }
  };

  const puckLeft = `${((clamp(value.warmth, -100, 100) + 100) / 200) * 100}%`;
  const puckTop = `${((100 - clamp(value.tone, -100, 100)) / 200) * 100}%`;
  const isDirty = Math.abs(value.tone) > 0 || Math.abs(value.warmth) > 0 || Math.abs(value.palette) > 0;

  return (
    <div
      className="capture-tonepad-popover liquid-glass"
      role="dialog"
      aria-label="Tone and Warmth control pad"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="tonepad-head">
        <span className="tonepad-readout">
          T {formatSigned(value.tone)} · W {formatSigned(value.warmth)}
        </span>
        <button
          type="button"
          className="tonepad-reset-btn"
          aria-label="Reset tone pad"
          title="Reset Tone Pad"
          disabled={!isDirty}
          onClick={() => {
            onReset();
            void triggerSelectionHaptic();
          }}
        >
          <RotateCcw size={11} strokeWidth={2.2} aria-hidden="true" />
        </button>
      </div>

      <div
        ref={padRef}
        className="tonepad-surface"
        role="slider"
        tabIndex={0}
        aria-label="2D Tone and Warmth pad"
        aria-valuetext={`Tone ${formatSigned(value.tone)}, Warmth ${formatSigned(value.warmth)}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 15 : 5;
          const cur = latestRef.current;
          if (e.key === "ArrowLeft") {
            e.preventDefault();
            emit({ ...cur, warmth: clamp(cur.warmth - step, -100, 100) });
          } else if (e.key === "ArrowRight") {
            e.preventDefault();
            emit({ ...cur, warmth: clamp(cur.warmth + step, -100, 100) });
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            emit({ ...cur, tone: clamp(cur.tone + step, -100, 100) });
          } else if (e.key === "ArrowDown") {
            e.preventDefault();
            emit({ ...cur, tone: clamp(cur.tone - step, -100, 100) });
          }
        }}
      >
        <span className="tonepad-axis-h" aria-hidden="true" />
        <span className="tonepad-axis-v" aria-hidden="true" />
        <span
          className="tonepad-puck"
          style={{ left: puckLeft, top: puckTop }}
          aria-hidden="true"
        >
          <span className="tonepad-puck-core" />
        </span>
      </div>

      <label className="tonepad-rich-row">
        <span className="tonepad-rich-label">Rich</span>
        <input
          type="range"
          min={-50}
          max={50}
          step={1}
          value={Math.round(value.palette)}
          aria-label="Richness"
          className="tonepad-rich-slider"
          onChange={(e) => emit({ ...latestRef.current, palette: clamp(Number(e.target.value), -50, 50) })}
        />
        <span className="tonepad-rich-val">{formatSigned(value.palette)}</span>
      </label>
    </div>
  );
}
