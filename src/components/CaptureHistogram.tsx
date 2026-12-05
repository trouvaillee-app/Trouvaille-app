import { useEffect, useRef } from "react";

const SAMPLE_W = 48;
const SAMPLE_H = 36;
const BINS = 64;

function drawHistogramBars(
  dst: HTMLCanvasElement,
  bins: ArrayLike<number>,
  clipHighlight: boolean,
) {
  const dctx = dst.getContext("2d");
  if (!dctx) return;

  const count = Math.min(BINS, bins.length);
  let peak = 1;
  for (let b = 0; b < count; b++) {
    if (bins[b] > peak) peak = bins[b];
  }

  const w = dst.width;
  const h = dst.height;
  dctx.clearRect(0, 0, w, h);

  // Subtle quarter-stop vertical hairline guides
  dctx.strokeStyle = "rgba(255,255,255,0.12)";
  dctx.lineWidth = 1;
  for (const frac of [0.25, 0.5, 0.75]) {
    const x = Math.round(w * frac) + 0.5;
    dctx.beginPath();
    dctx.moveTo(x, 0);
    dctx.lineTo(x, h);
    dctx.stroke();
  }

  if (count > 0) {
    dctx.fillStyle = "rgba(246, 244, 239, 0.82)";
    const barW = w / count;
    for (let b = 0; b < count; b++) {
      const barH = Math.max(1, (bins[b] / peak) * (h - 3));
      dctx.fillRect(b * barW, h - barH, Math.max(1, barW - 0.5), barH);
    }
  }

  if (clipHighlight) {
    dctx.fillStyle = "rgba(255, 118, 72, 0.9)";
    dctx.fillRect(w - 3, 2, 2, h - 4);
  }
}

/**
 * Live 64-bin luminance & clipping histogram sampled from the viewfinder canvas
 * or driven directly from native Metal preview telemetry (`bins`).
 */
export function CaptureHistogram({
  sourceCanvasRef,
  active,
  bins,
  clipHi,
}: {
  sourceCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  active: boolean;
  bins?: number[];
  clipHi?: number;
}) {
  const histCanvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!active || bins === undefined) return;
    const dst = histCanvasRef.current;
    if (!dst) return;
    drawHistogramBars(dst, bins, (clipHi ?? 0) > 0.03);
  }, [active, bins, clipHi]);

  useEffect(() => {
    if (!active || bins !== undefined) return;
    const probe = document.createElement("canvas");
    probe.width = SAMPLE_W;
    probe.height = SAMPLE_H;
    const probeCtx = probe.getContext("2d", { willReadFrequently: true });
    if (!probeCtx) return;

    const lumaBins = new Uint16Array(BINS);

    const sample = () => {
      const src = sourceCanvasRef.current;
      const dst = histCanvasRef.current;
      if (!src || !dst || src.width === 0 || src.height === 0) return;

      probeCtx.drawImage(src, 0, 0, SAMPLE_W, SAMPLE_H);
      const data = probeCtx.getImageData(0, 0, SAMPLE_W, SAMPLE_H).data;
      lumaBins.fill(0);
      let clipped = 0;

      for (let i = 0; i < data.length; i += 4) {
        const y = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
        const bin = Math.min(BINS - 1, Math.floor((y / 255) * BINS));
        lumaBins[bin] += 1;
        if (data[i] >= 250 && data[i + 1] >= 250 && data[i + 2] >= 250) clipped += 1;
      }

      drawHistogramBars(dst, lumaBins, clipped > SAMPLE_W * SAMPLE_H * 0.03);
    };

    sample();
    const timer = window.setInterval(sample, 130);
    return () => window.clearInterval(timer);
  }, [active, bins, sourceCanvasRef]);

  if (!active) return null;

  return (
    <div className="capture-histogram liquid-glass" aria-label="Live exposure histogram">
      <canvas ref={histCanvasRef} width={128} height={34} />
    </div>
  );
}

/**
 * Live highlight clipping zebra overlay (>97% white) kept strictly out of saved captures.
 */
export function CaptureZebraOverlay({
  sourceCanvasRef,
  active,
}: {
  sourceCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  active: boolean;
}) {
  const zebraRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!active) return;
    const probe = document.createElement("canvas");
    probe.width = 72;
    probe.height = 96;
    const probeCtx = probe.getContext("2d", { willReadFrequently: true });
    if (!probeCtx) return;

    const update = () => {
      const src = sourceCanvasRef.current;
      const dst = zebraRef.current;
      if (!src || !dst || src.width === 0 || src.height === 0) return;
      const dctx = dst.getContext("2d");
      if (!dctx) return;

      probeCtx.drawImage(src, 0, 0, probe.width, probe.height);
      const px = probeCtx.getImageData(0, 0, probe.width, probe.height).data;
      const mask = probeCtx.createImageData(probe.width, probe.height);
      const md = mask.data;
      for (let y = 0; y < probe.height; y++) {
        for (let x = 0; x < probe.width; x++) {
          const i = (y * probe.width + x) * 4;
          const lum = 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
          if (lum >= 247 && (x + y) % 4 < 2) {
            md[i] = 255;
            md[i + 1] = 104;
            md[i + 2] = 68;
            md[i + 3] = 185;
          }
        }
      }
      probeCtx.putImageData(mask, 0, 0);
      dctx.clearRect(0, 0, dst.width, dst.height);
      dctx.imageSmoothingEnabled = false;
      dctx.drawImage(probe, 0, 0, dst.width, dst.height);
    };

    update();
    const timer = window.setInterval(update, 140);
    return () => window.clearInterval(timer);
  }, [active, sourceCanvasRef]);

  if (!active) return null;

  return <canvas ref={zebraRef} width={144} height={192} className="capture-zebra-overlay" aria-hidden="true" />;
}
