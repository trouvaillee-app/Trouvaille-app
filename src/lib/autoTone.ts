import type { AutoTone } from "@/types";
import { srgbDecode } from "./filmLab";

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const round3 = (v: number): number => Math.round(v * 1000) / 1000;

export interface AutoToneOptions {
  mask?: Uint8ClampedArray;
  flashFired: boolean;
  frontCamera: boolean;
  /** True when the photographer explicitly adjusted EV compensation; prevents AutoTone from fighting manual EV. */
  manualEvActive?: boolean;
  /** Non-zero manual exposure slider offset; also disables AutoTone EV/shadow override. */
  lightOffset?: number;
}

/**
 * Pure per-photo exposure, highlight/shadow, and vibrance analyzer.
 * Prevents flash wash-out, respects manual EV intent, and sets `detail = 0` so digital sharpening
 * never fights pre-grain analog edge softening.
 */
export function computeAutoTone(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  opts: AutoToneOptions,
): AutoTone {
  const totalPixels = w * h;
  if (totalPixels <= 0) {
    return { ev: 0, highlights: 0, shadows: 0, vibrance: 0, detail: 0 };
  }

  let useMask = false;
  if (opts.mask && opts.mask.length >= totalPixels * 4) {
    let maskSum = 0;
    for (let i = 0; i < totalPixels; i++) {
      maskSum += opts.mask[i * 4] / 255;
    }
    useMask = maskSum / totalPixels > 0.03;
  }

  const hist = new Uint32Array(256);
  let wSum = 0;
  let logSum = 0;
  let linSum = 0;
  let clipSum = 0;
  let satSum = 0;

  for (let y = 0; y < h; y++) {
    const ny = (y + 0.5) / h;
    const dy = ny - 0.45;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const idx = i * 4;
      const r = rgba[idx] / 255;
      const g = rgba[idx + 1] / 255;
      const b = rgba[idx + 2] / 255;

      const linL = 0.2126 * srgbDecode(r) + 0.7152 * srgbDecode(g) + 0.0722 * srgbDecode(b);
      const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
      const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
      const sat = maxC - minC;

      const bin = Math.min(255, Math.max(0, Math.floor(linL * 255)));
      hist[bin] += 1;

      let weight: number;
      if (useMask && opts.mask) {
        weight = 0.25 + 0.75 * (opts.mask[idx] / 255);
      } else {
        const nx = (x + 0.5) / w;
        const dx = nx - 0.5;
        weight = Math.exp(-(dx * dx + dy * dy) / 0.08);
      }

      wSum += weight;
      logSum += weight * Math.log2(Math.max(linL, 1e-4));
      linSum += weight * linL;
      if (maxC >= 0.97) clipSum += weight;
      satSum += weight * sat;
    }
  }

  // For direct flash against dark rooms, geometric mean is skewed dark by unlit background;
  // linear weighted luminance measures the actual flash-lit subject reflectance accurately.
  const key = wSum > 0
    ? (opts.flashFired ? Math.max(linSum / wSum, 1e-4) : 2 ** (logSum / wSum))
    : 0.18;
  const clip = wSum > 0 ? clipSum / wSum : 0;
  const satMean = wSum > 0 ? satSum / wSum : 0.18;

  const p5Target = totalPixels * 0.05;
  const p99Target = totalPixels * 0.99;
  let acc = 0;
  let p5 = 0;
  let p5Found = false;
  let p99 = 1;
  for (let b = 0; b < 256; b++) {
    acc += hist[b];
    if (!p5Found && acc >= p5Target) {
      p5 = b / 255;
      p5Found = true;
    }
    if (acc >= p99Target) {
      p99 = (b + 1) / 255;
      break;
    }
  }

  let ev: number;
  let highlights: number;
  let shadows: number;
  let vibrance: number;

  const manualEv =
    Boolean(opts.manualEvActive) ||
    (opts.lightOffset !== undefined && Math.abs(opts.lightOffset) > 0.001);

  if (opts.flashFired) {
    const target = useMask ? 0.24 : 0.18;
    ev = manualEv ? 0 : clamp(Math.log2(target / Math.max(key, 1e-4)), -0.4, 0.35);
    highlights = -clamp(clip * 6, 0, 0.6);
    shadows = 0;
    vibrance = clamp(0.12 + Math.max(0, 0.22 - satMean) * 0.8, 0.12, 0.32);
  } else {
    const target = 0.17;
    if (manualEv) {
      ev = 0;
      shadows = 0;
    } else {
      ev = clamp(Math.log2(target / Math.max(key, 1e-4)) * 0.5, -0.6, 0.6);
      if (ev > 0) {
        const cap = Math.log2(0.95 / Math.max(p99, 1e-4));
        ev = Math.max(0, Math.min(ev, cap));
      }
      shadows = p5 < 0.004 ? clamp((0.004 - p5) * 60, 0, 0.3) : 0;
    }
    highlights = -clamp((clip - 0.01) * 5, 0, 0.45);
    vibrance = clamp((0.18 - satMean) * 0.8, 0, 0.15);
  }

  // Keep detail at 0 so AutoTone never injects digital unsharp-mask halos before analog film grain
  const detail = 0;

  return {
    ev: round3(ev),
    highlights: round3(highlights),
    shadows: round3(shadows),
    vibrance: round3(vibrance),
    detail,
  };
}

/**
 * Downsamples a captured photo (and optional Vision subject mask) to <=192px and runs computeAutoTone.
 */
export function analyzeAutoTone(
  image: CanvasImageSource,
  mask: HTMLImageElement | HTMLCanvasElement | undefined,
  opts: { flashFired: boolean; frontCamera: boolean; manualEvActive?: boolean; lightOffset?: number },
): AutoTone | undefined {
  try {
    const srcW =
      image instanceof HTMLImageElement
        ? image.naturalWidth
        : image instanceof HTMLVideoElement
          ? image.videoWidth
          : "width" in image
            ? Number(image.width)
            : 0;
    const srcH =
      image instanceof HTMLImageElement
        ? image.naturalHeight
        : image instanceof HTMLVideoElement
          ? image.videoHeight
          : "height" in image
            ? Number(image.height)
            : 0;
    if (!srcW || !srcH) return undefined;

    const scale = Math.min(1, 192 / Math.max(srcW, srcH));
    const w = Math.max(8, Math.round(srcW * scale));
    const h = Math.max(8, Math.round(srcH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return undefined;
    ctx.drawImage(image, 0, 0, w, h);
    const rgba = ctx.getImageData(0, 0, w, h).data;

    let maskData: Uint8ClampedArray | undefined;
    if (mask) {
      const mCanvas = document.createElement("canvas");
      mCanvas.width = w;
      mCanvas.height = h;
      const mCtx = mCanvas.getContext("2d", { willReadFrequently: true });
      if (mCtx) {
        mCtx.drawImage(mask, 0, 0, w, h);
        maskData = mCtx.getImageData(0, 0, w, h).data;
      }
    }

    return computeAutoTone(rgba, w, h, {
      mask: maskData,
      flashFired: opts.flashFired,
      frontCamera: opts.frontCamera,
      manualEvActive: opts.manualEvActive,
      lightOffset: opts.lightOffset,
    });
  } catch {
    return undefined;
  }
}
