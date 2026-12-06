import type { HslBandAdjustment, HslBandId, RecipeValues, SplitToneValues, TonePadValues } from "@/types";
import { oklabToLinearRgb, oklabToOklch, srgbEncode, srgbToOklab } from "./filmLab";

export interface HslBandSpec {
  id: HslBandId;
  label: string;
  swatch: string;
  hueCenter: number; // OKLCh degrees [0, 360)
  sigma: number;
  maxHueShift: number;
}

export const HSL_BANDS: readonly HslBandSpec[] = [
  { id: "red", label: "Red", swatch: "#b4534e", hueCenter: 24, sigma: 28, maxHueShift: 26 },
  { id: "orange", label: "Skin", swatch: "#c28456", hueCenter: 55, sigma: 24, maxHueShift: 18 },
  { id: "yellow", label: "Yellow", swatch: "#bda664", hueCenter: 92, sigma: 26, maxHueShift: 26 },
  { id: "green", label: "Green", swatch: "#5d876a", hueCenter: 142, sigma: 32, maxHueShift: 28 },
  { id: "blue", label: "Blue", swatch: "#5578a4", hueCenter: 242, sigma: 38, maxHueShift: 28 },
  { id: "purple", label: "Purple", swatch: "#82689b", hueCenter: 310, sigma: 34, maxHueShift: 26 },
];

export const SPLIT_TONE_SWATCHES: readonly { label: string; hue: number; color: string }[] = [
  { label: "Amber", hue: 38, color: "#b58458" },
  { label: "Gold", hue: 68, color: "#afa068" },
  { label: "Emerald", hue: 148, color: "#5b8570" },
  { label: "Teal", hue: 196, color: "#527f91" },
  { label: "Cobalt", hue: 242, color: "#5c719e" },
  { label: "Rose", hue: 344, color: "#a6687a" },
];

const clamp01 = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v);

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function circularDegDist(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

function oklchToGamutSrgb(L: number, C: number, hDeg: number): [number, number, number] {
  const rad = (hDeg * Math.PI) / 180;
  const cosH = Math.cos(rad);
  const sinH = Math.sin(rad);
  const inCube = (rgb: readonly [number, number, number]) =>
    rgb[0] >= -1e-5 && rgb[0] <= 1 + 1e-5 &&
    rgb[1] >= -1e-5 && rgb[1] <= 1 + 1e-5 &&
    rgb[2] >= -1e-5 && rgb[2] <= 1 + 1e-5;

  const direct = oklabToLinearRgb(L, C * cosH, C * sinH);
  if (inCube(direct)) {
    return [srgbEncode(clamp01(direct[0])), srgbEncode(clamp01(direct[1])), srgbEncode(clamp01(direct[2]))];
  }
  let lo = 0;
  let hi = C;
  let best = oklabToLinearRgb(L, 0, 0);
  for (let i = 0; i < 10; i++) {
    const mid = (lo + hi) * 0.5;
    const trial = oklabToLinearRgb(L, mid * cosH, mid * sinH);
    if (inCube(trial)) {
      best = trial;
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return [srgbEncode(clamp01(best[0])), srgbEncode(clamp01(best[1])), srgbEncode(clamp01(best[2]))];
}

export function hasActiveHsl(hsl?: Partial<Record<HslBandId, HslBandAdjustment>>): boolean {
  if (!hsl) return false;
  for (const band of HSL_BANDS) {
    const adj = hsl[band.id];
    if (!adj) continue;
    if (Math.abs(adj.hue ?? 0) > 0.5 || Math.abs(adj.sat ?? 0) > 0.5 || Math.abs(adj.lum ?? 0) > 0.5) {
      return true;
    }
  }
  return false;
}

export function hasActiveSplitTone(splitTone?: SplitToneValues): boolean {
  if (!splitTone) return false;
  return (splitTone.shadowAmount ?? 0) > 0.5 || (splitTone.highlightAmount ?? 0) > 0.5;
}

export function hasActiveCurve(curve?: RecipeValues["curve"]): boolean {
  if (!curve) return false;
  return (
    Math.abs(curve.shadows) > 0.5 ||
    Math.abs(curve.darks) > 0.5 ||
    Math.abs(curve.lights) > 0.5 ||
    Math.abs(curve.highlights) > 0.5
  );
}

export function hasCustomColorGrade(recipe: Pick<RecipeValues, "hsl" | "splitTone" | "curve">): boolean {
  return hasActiveHsl(recipe.hsl) || hasActiveSplitTone(recipe.splitTone) || hasActiveCurve(recipe.curve);
}

export const DEFAULT_TONE_PAD: TonePadValues = { tone: 0, warmth: 0, palette: 0 };

export function hasNonNeutralTonePad(tonePad?: TonePadValues): boolean {
  if (!tonePad) return false;
  return (
    Math.abs(tonePad.tone ?? 0) > 0.5 ||
    Math.abs(tonePad.warmth ?? 0) > 0.5 ||
    Math.abs(tonePad.palette ?? 0) > 0.5
  );
}

export function tonePadCacheKey(tonePad?: TonePadValues): string {
  if (!hasNonNeutralTonePad(tonePad) || !tonePad) return "";
  return `tp:${Math.round(tonePad.tone)},${Math.round(tonePad.warmth)},${Math.round(tonePad.palette)}`;
}

/**
 * Real-time Apple Photographic Styles-inspired 2D Tone x Warmth + Richness transform in [0, 1] sRGB.
 * Pure analytic float polynomial — mirrored 1:1 in `TrouvailleFilmShaders.metal::applyTonePad`.
 */
export function applyTonePadRgb(
  rIn: number,
  gIn: number,
  bIn: number,
  tonePad?: TonePadValues,
): [number, number, number] {
  if (!hasNonNeutralTonePad(tonePad) || !tonePad) {
    return [clamp01(rIn), clamp01(gIn), clamp01(bIn)];
  }
  const t = Math.max(-1, Math.min(1, (tonePad.tone ?? 0) / 100));
  const w = Math.max(-1, Math.min(1, (tonePad.warmth ?? 0) / 100));
  const p = Math.max(-1, Math.min(1, (tonePad.palette ?? 0) / 50));

  let sr = clamp01(rIn);
  let sg = clamp01(gIn);
  let sb = clamp01(bIn);

  if (Math.abs(t) > 0.004) {
    const mr = 4 * sr * (1 - sr);
    const mg = 4 * sg * (1 - sg);
    const mb = 4 * sb * (1 - sb);
    sr = clamp01(sr + (t * 0.14 - t * 0.16 * (sr - 0.5)) * mr);
    sg = clamp01(sg + (t * 0.14 - t * 0.16 * (sg - 0.5)) * mg);
    sb = clamp01(sb + (t * 0.14 - t * 0.16 * (sb - 0.5)) * mb);
  }

  if (Math.abs(w) > 0.004) {
    const lum = clamp01(0.2126 * sr + 0.7152 * sg + 0.0722 * sb);
    const u = 2 * lum - 1;
    const u2 = u * u;
    const wBell = Math.max(0, 1 - u2 * u2);
    const shift = w * wBell;
    sr = clamp01(sr + shift * 0.088);
    sg = clamp01(sg + shift * 0.014);
    sb = clamp01(sb - shift * 0.108);
  }

  if (Math.abs(p) > 0.004) {
    const luma = 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;
    const ch = Math.max(sr, sg, sb) - Math.min(sr, sg, sb);
    const satScale =
      p >= 0
        ? 1 + p * 0.36 * (1 - smoothstep(0.15, 0.7, ch) * 0.65)
        : 1 + p * 0.42;
    sr = clamp01(luma + (sr - luma) * satScale);
    sg = clamp01(luma + (sg - luma) * satScale);
    sb = clamp01(luma + (sb - luma) * satScale);
  }

  return [sr, sg, sb];
}

export function cloneColorGrade(recipe: Pick<RecipeValues, "hsl" | "splitTone" | "curve">): {
  splitTone?: SplitToneValues;
  hsl?: Partial<Record<HslBandId, HslBandAdjustment>>;
  curve?: RecipeValues["curve"];
} {
  const splitTone = hasActiveSplitTone(recipe.splitTone)
    ? { ...recipe.splitTone }
    : undefined;
  let hsl: Partial<Record<HslBandId, HslBandAdjustment>> | undefined;
  if (hasActiveHsl(recipe.hsl) && recipe.hsl) {
    hsl = {};
    for (const band of HSL_BANDS) {
      const adj = recipe.hsl[band.id];
      if (adj && (Math.abs(adj.hue ?? 0) > 0.5 || Math.abs(adj.sat ?? 0) > 0.5 || Math.abs(adj.lum ?? 0) > 0.5)) {
        hsl[band.id] = { ...adj };
      }
    }
  }
  const curve = hasActiveCurve(recipe.curve) && recipe.curve ? { ...recipe.curve } : undefined;
  return { splitTone, hsl, curve };
}

export function colorGradeCacheKey(
  hsl?: Partial<Record<HslBandId, HslBandAdjustment>>,
  splitTone?: SplitToneValues,
  curve?: RecipeValues["curve"],
): string {
  const parts: string[] = [];
  if (hasActiveHsl(hsl) && hsl) {
    for (const band of HSL_BANDS) {
      const a = hsl[band.id];
      if (!a) continue;
      const h = Math.round(a.hue ?? 0);
      const s = Math.round(a.sat ?? 0);
      const l = Math.round(a.lum ?? 0);
      if (h || s || l) parts.push(`${band.id}:${h},${s},${l}`);
    }
  }
  if (hasActiveSplitTone(splitTone) && splitTone) {
    const shA = Math.round(splitTone.shadowAmount ?? 0);
    const shH = Math.round(splitTone.shadowHue ?? 210);
    const hiA = Math.round(splitTone.highlightAmount ?? 0);
    const hiH = Math.round(splitTone.highlightHue ?? 42);
    parts.push(`st:${shH},${shA},${hiH},${hiA}`);
  }
  if (hasActiveCurve(curve) && curve) {
    parts.push(
      `cv:${Math.round(curve.shadows)},${Math.round(curve.darks)},${Math.round(curve.lights)},${Math.round(curve.highlights)}`,
    );
  }
  return parts.join("|");
}

// Lightroom-style parametric tone regions; smooth bell weights with pinned 0/1 endpoints, monotonic for |amount| <= 100.
function applyParametricCurveChannel(v: number, c: NonNullable<RecipeValues["curve"]>): number {
  const bell = (x: number, center: number, width: number) => Math.exp(-(((x - center) / width) ** 2));
  const u = 2 * v - 1;
  const u2 = u * u;
  const taper = 1 - u2 * u2 * u2;
  const delta =
    ((c.shadows / 100) * 0.078 * bell(v, 0.12, 0.12) +
      (c.darks / 100) * 0.078 * bell(v, 0.35, 0.14) +
      (c.lights / 100) * 0.078 * bell(v, 0.65, 0.14) +
      (c.highlights / 100) * 0.078 * bell(v, 0.88, 0.12)) *
    taper;
  return clamp01(v + delta);
}

/**
 * Applies Parametric Tone Curve, perceptual OKLCh 6-band HSL Color Mix, and sculpted darkroom Split-Tone in display sRGB [0, 1].
 * Shared identically by CPU pixel transforms, WebGL2 preview LUTs, and 16-bit native Metal export LUTs.
 */
export function applyColorGradeRgb(
  rIn: number,
  gIn: number,
  bIn: number,
  hsl?: Partial<Record<HslBandId, HslBandAdjustment>>,
  splitTone?: SplitToneValues,
  curve?: RecipeValues["curve"],
): [number, number, number] {
  let r = clamp01(rIn);
  let g = clamp01(gIn);
  let b = clamp01(bIn);

  if (hasActiveCurve(curve) && curve) {
    r = applyParametricCurveChannel(r, curve);
    g = applyParametricCurveChannel(g, curve);
    b = applyParametricCurveChannel(b, curve);
  }

  const doHsl = hasActiveHsl(hsl);
  const doSplit = hasActiveSplitTone(splitTone);
  if (!doHsl && !doSplit) return [r, g, b];

  const [L0, a0, b0] = srgbToOklab(r, g, b);
  let L = L0;
  let a = a0;
  let bk = b0;

  if (doHsl && hsl) {
    const [, C, hDeg] = oklabToOklch(L, a, bk);
    if (C > 1e-5) {
      const chromaGate = smoothstep(0.008, 0.036, C);
      let hShift = 0;
      let cMult = 1;
      let lAdd = 0;
      for (const band of HSL_BANDS) {
        const adj = hsl[band.id];
        if (!adj) continue;
        const hVal = adj.hue ?? 0;
        const sVal = adj.sat ?? 0;
        const lVal = adj.lum ?? 0;
        if (Math.abs(hVal) <= 0.5 && Math.abs(sVal) <= 0.5 && Math.abs(lVal) <= 0.5) continue;
        const dist = circularDegDist(hDeg, band.hueCenter);
        const w = Math.exp(-((dist / band.sigma) ** 2)) * chromaGate;
        hShift += (hVal / 100) * band.maxHueShift * w;
        cMult *= 1 + (sVal / 100) * 0.72 * w;
        lAdd += (lVal / 100) * 0.12 * w;
      }
      const newH = (((hDeg + hShift) % 360) + 360) % 360;
      const newC = Math.max(0, C * Math.max(0.15, cMult));
      const rad = (newH * Math.PI) / 180;
      L = clamp01(L + lAdd);
      a = newC * Math.cos(rad);
      bk = newC * Math.sin(rad);
    }
  }

  if (doSplit && splitTone) {
    const shAmt = clamp01((splitTone.shadowAmount ?? 0) / 100);
    const hiAmt = clamp01((splitTone.highlightAmount ?? 0) / 100);
    if (shAmt > 0.004) {
      const shRad = (((splitTone.shadowHue ?? 210) % 360) * Math.PI) / 180;
      // Preserve pure black anchor while tinting dark-to-lower-mid tones smoothly.
      const shW = (1 - L) ** 2.6 * smoothstep(0.03, 0.14, L) * shAmt * 0.095;
      a += Math.cos(shRad) * shW;
      bk += Math.sin(shRad) * shW;
    }
    if (hiAmt > 0.004) {
      const hiRad = (((splitTone.highlightHue ?? 42) % 360) * Math.PI) / 180;
      // Roll off at peak white so speculars stay luminous and unclipped.
      const hiW = L ** 2.2 * (1 - smoothstep(0.92, 0.995, L)) * hiAmt * 0.085;
      a += Math.cos(hiRad) * hiW;
      bk += Math.sin(hiRad) * hiW;
    }
  }

  const outC = Math.hypot(a, bk);
  const outH = ((Math.atan2(bk, a) * 180) / Math.PI + 360) % 360;
  return oklchToGamutSrgb(L, outC, outH);
}
