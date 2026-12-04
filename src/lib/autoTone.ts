import type { AutoTone, FilmStockSpec, SmartSceneProfile } from "@/types";
import { srgbDecode } from "./filmLab";

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const round3 = (v: number): number => Math.round(v * 1000) / 1000;
const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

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
 * Scales Smart Scene-Aware shadow-toe lift per film stock so monochrome & high-punch stocks
 * preserve intentional noir contrast while normal negative stocks get full backlit latitude rescue.
 * Shared across WebGL2 (`filmEngine.ts`) and native iOS Metal (`setNativePreviewLook`).
 */
export function getSmartLightScale(stock: Pick<FilmStockSpec, "monochrome" | "agxPunch">): number {
  if (stock.monochrome) return 0.78;
  if ((stock.agxPunch ?? 0) >= 0.45) return 0.80;
  return 1.0;
}

/**
 * Smart Scene-Aware Pre-LUT Adaptive Light Analyzer (Engine v4.1).
 *
 * Uses exact linear-luminance percentiles (`p05/p25/p50/p75/p95/p99`) paired with a foreground-biased
 * subject region (`keySubj` + `subjP75` chiaroscuro guard) to rescue dark backlit scenes (`RAW-1`)
 * without blowing skies, washing out well-exposed architecture (`RAW-2`), or flattening intentional
 * chiaroscuro portraits (`RAW-3`).
 *
 * Respects manual EV intent (`manualEvActive` / `lightOffset !== 0`), prevents flash wash-out,
 * and keeps `detail = 0` so digital sharpening never fights pre-grain analog edge softening.
 */
export function computeAutoTone(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  opts: AutoToneOptions,
): AutoTone {
  const totalPixels = w * h;
  if (totalPixels <= 0) {
    return {
      ev: 0,
      highlights: 0,
      shadows: 0,
      vibrance: 0,
      detail: 0,
      smartEv: 0,
      smartShadow: 0,
      smartHighlight: 0,
      localContrast: 0,
      sceneProfile: "normal",
      version: 2,
    };
  }

  let useMask = false;
  if (opts.mask && opts.mask.length >= totalPixels * 4) {
    let maskSum = 0;
    for (let i = 0; i < totalPixels; i++) {
      maskSum += opts.mask[i * 4] / 255;
    }
    useMask = maskSum / totalPixels > 0.03;
  }

  const lins = new Float32Array(totalPixels);
  const subjSamples: number[] = [];
  let wSum = 0;
  let logSubjSum = 0;
  let linSum = 0;
  let clipSum = 0;
  let satSum = 0;

  for (let y = 0; y < h; y++) {
    const ny = (y + 0.5) / h;
    // Slight lower-center foreground bias (0.55) aligns with portrait subjects & street foregrounds
    const dy = ny - (opts.flashFired ? 0.45 : 0.55);
    const inCenterY = ny >= 0.30 && ny <= 0.88;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const idx = i * 4;
      const r = rgba[idx] / 255;
      const g = rgba[idx + 1] / 255;
      const b = rgba[idx + 2] / 255;

      const linL = 0.2126 * srgbDecode(r) + 0.7152 * srgbDecode(g) + 0.0722 * srgbDecode(b);
      lins[i] = linL;

      const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
      const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
      const sat = maxC - minC;

      const nx = (x + 0.5) / w;
      const dx = nx - 0.5;
      let weight: number;
      if (useMask && opts.mask) {
        const m = opts.mask[idx] / 255;
        weight = opts.flashFired ? 0.25 + 0.75 * m : 0.12 + 0.88 * m;
        if (m > 0.45) subjSamples.push(linL);
      } else {
        weight = Math.exp(-(dx * dx + dy * dy) / (opts.flashFired ? 0.08 : 0.10));
        if (inCenterY && Math.abs(dx) <= 0.26) subjSamples.push(linL);
      }

      wSum += weight;
      logSubjSum += weight * Math.log2(Math.max(linL, 1e-4));
      linSum += weight * linL;
      if (maxC >= 0.97) clipSum += weight;
      satSum += weight * sat;
    }
  }

  const sorted = Float32Array.from(lins).sort();
  const pct = (p: number) => sorted[Math.min(totalPixels - 1, Math.floor(totalPixels * p))];
  const p05 = pct(0.05);
  const p50 = pct(0.50);
  const p95 = pct(0.95);
  const p99 = pct(0.99);

  let subjP75 = p50;
  if (subjSamples.length > 0) {
    subjSamples.sort((a, b) => a - b);
    subjP75 = subjSamples[Math.min(subjSamples.length - 1, Math.floor(subjSamples.length * 0.75))];
  }

  // For direct flash against dark rooms, linear weighted luminance accurately reflects flash-lit subject brightness
  const keySubj = wSum > 0
    ? (opts.flashFired ? Math.max(linSum / wSum, 1e-4) : 2 ** (logSubjSum / wSum))
    : 0.18;
  const clip = wSum > 0 ? clipSum / wSum : 0;
  const satMean = wSum > 0 ? satSum / wSum : 0.18;

  const manualEv =
    Boolean(opts.manualEvActive) ||
    (opts.lightOffset !== undefined && Math.abs(opts.lightOffset) > 0.001);

  let ev = 0;
  let highlights = 0;
  let shadows = 0;
  let vibrance = 0;
  let smartEv = 0;
  let smartShadow = 0;
  let smartHighlight = 0;
  let localContrast = 0;
  let sceneProfile: SmartSceneProfile = "normal";

  if (opts.flashFired) {
    const target = useMask ? 0.24 : 0.18;
    // Trust Apple True Tone flash exposure on dark rooms (+0.10 EV max lift prevents lifting black backgrounds)
    // while pulling down close-up overexposed flash faces cleanly up to -0.40 EV.
    ev = manualEv ? 0 : clamp(Math.log2(target / Math.max(keySubj, 1e-4)), -0.4, 0.10);
    highlights = -clamp(clip * 5, 0, 0.45);
    shadows = 0;
    vibrance = clamp(0.12 + Math.max(0, 0.22 - satMean) * 0.45, 0.12, 0.22);
    sceneProfile = "flash";
  } else {
    const lowLight = smoothstep(0.14, 0.025, p50);
    const backlit = smoothstep(0.12, 0.032, p50) * smoothstep(0.42, 0.68, p95);
    // Chiaroscuro guard: if the foreground subject already has well-lit highlights (e.g. bright white shirt/lit cheek > 0.22-0.45),
    // damp subjectDark so moody dark surroundings stay atmospheric instead of flattening.
    const chiaroscuroGuard = 1 - 0.55 * smoothstep(0.22, 0.45, subjP75);
    const subjectDark = smoothstep(0.11, 0.032, keySubj) * chiaroscuroGuard;
    const nightDark = lowLight * (1 - smoothstep(0.28, 0.55, p95));

    const clipPull = clamp((clip - 0.01) * 5, 0, 0.45);
    smartHighlight = -clamp(backlit * 0.42 + smoothstep(0.76, 0.94, p99) * 0.25 + clipPull, 0, 0.55);
    highlights = smartHighlight;

    if (manualEv) {
      ev = 0;
      shadows = 0;
      smartEv = 0;
      smartShadow = 0;
      localContrast = 0;
    } else {
      const cap = Math.max(0, Math.log2(0.95 / Math.max(p99, 0.08)));
      const rawSmartEv =
        nightDark * 0.56 +
        backlit * subjectDark * 0.32 +
        smoothstep(0.13, 0.06, p50) * 0.10;
      smartEv = clamp(rawSmartEv, 0, Math.min(0.6, cap));
      // Gentle downward pull only on genuinely overexposed daytime scenes (p50 > 0.36)
      ev = smartEv > 0.001
        ? smartEv
        : p50 > 0.36
          ? clamp(Math.log2(0.24 / p50) * 0.4, -0.45, 0)
          : 0;
      if (ev < 0) smartEv = ev;

      smartShadow = clamp(
        backlit * (0.35 + 1.35 * subjectDark) +
        nightDark * 0.95 +
        (p05 < 0.005 ? 0.20 * Math.max(backlit, nightDark) : 0),
        0,
        1.75,
      );
      localContrast = clamp(0.18 * smartShadow, 0, 0.32);
      // Legacy scalar shadows stays 0 when version=2 so v3Pipeline never double-applies shadow lift
      shadows = 0;
    }

    if (backlit > 0.45) {
      sceneProfile = subjectDark >= 0.48 ? "backlit" : "chiaroscuro";
    } else if (nightDark > 0.45) {
      sceneProfile = "low-light";
    } else {
      sceneProfile = "normal";
    }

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
    smartEv: round3(smartEv),
    smartShadow: round3(smartShadow),
    smartHighlight: round3(smartHighlight),
    localContrast: round3(localContrast),
    sceneProfile,
    version: 2,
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
