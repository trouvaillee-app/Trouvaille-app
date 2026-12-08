import type { CropAspect, CropRect, DateStampColor, DateStampSettings, DateStampStyle, FilmStockSpec, RecipeCrop, RecipeValues } from "@/types";
import { getFilmStock } from "./filmStocks";
import { getSmartEvCap, getSmartLightScale } from "./autoTone";
import { applyFilmMood } from "./filmMoods";
import { applyFilmTone } from "./filmTones";
import { DEFAULT_OPTICS_INTENSITY, type FilmOptics } from "./filmOptics";
import { drawFilmOptics, type OpticsFrame } from "./filmOpticsRenderer";
import { CUBE_SIZE, getPrintLut, getV3PrintLut, getV3PrintLutFloat, getV3PrintLutHalfFloat, samplePrintLut, samplePrintLutFloat, V3_EXPORT_LUT_SIZE, V3_LUT_SIZE } from "./printLut";
import { decodeCustomLut } from "./cubeLutParser";
import { applyColorGradeRgb, applyTonePadRgb, colorGradeCacheKey, DEFAULT_TONE_PAD, hasCustomColorGrade, hasNonNeutralTonePad, tonePadCacheKey } from "./colorGrade";

export { applyTonePadRgb, DEFAULT_TONE_PAD, hasNonNeutralTonePad, tonePadCacheKey };
import { getFlashExposureGain, getFlashHighlightChroma, XENON_COMPACT_FALLOFF_EV, XENON_DEFAULT_FALLOFF_EV } from "./flashGrade";
import { makePrintLightField, finishPrintPixel, PRINT_SHADER } from "./printFinish";
import { agxToneMapRGB, linearToSrgbChannel, srgbToLinearChannel } from "./shaders/agxToneMap";
import { applyOrganicFilmGrainCPU } from "./shaders/filmGrain";
import { getCanvas2DContext, getFilmGL, type FilmGLContext } from "./shaders/glContext";
import { encodeQuartzDateStamp, mapFlareIdToGpuMode, mapLeakIdToGpuMode, mapLensIdToGpuMode, renderV3WebGL, resolveV3EffectiveHalation, shrinkV3Fbos, skinHueWeightCPU } from "./shaders/v3Pipeline";
import { isNativeIosCameraSupported, renderRawDevelop, resolveNativeFileSrc } from "./nativeCamera";

const neutralStock: FilmStockSpec = {
  ...getFilmStock("aster-400"),
  monochrome: false, warmth: 0, contrast: 1, saturation: 1, halation: 0,
  bloom: 0, chromaticAberration: 0, colorGrain: 0, agxPunch: 0, vignette: 0,
  grainSize: 1, shadowTint: [0, 0, 0], highlightTint: [0, 0, 0],
};

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

let wideColorGamutEnabled = false;

export function setWideColorGamutEnabled(enabled: boolean): void {
  wideColorGamutEnabled = Boolean(enabled);
}

export function isWideColorGamutEnabled(): boolean {
  return wideColorGamutEnabled;
}

/**
 * Bradford D65 Display P3 linear -> sRGB linear with luma-preserving gamut compression.
 * Leaves in-gamut sRGB colors untouched (deltaE ~= 0) while bringing out-of-gamut P3 primaries
 * smoothly onto the [0, 1] sRGB gamut boundary at constant luminance Y.
 */
export function p3LinearToSrgbGamutMapped(
  r: number,
  g: number,
  b: number,
): [number, number, number] {
  const sr = 1.2249401 * r - 0.2249401 * g;
  const sg = -0.0420569 * r + 1.0420569 * g;
  const sb = -0.0196376 * r - 0.0786361 * g + 1.0982737 * b;
  const y = clamp01(0.2126 * sr + 0.7152 * sg + 0.0722 * sb);
  const minC = Math.min(sr, sg, sb);
  const maxC = Math.max(sr, sg, sb);
  const sNeg = minC < 0 ? y / Math.max(y - minC, 1e-5) : 1;
  const sPos = maxC > 1 ? (1 - y) / Math.max(maxC - y, 1e-5) : 1;
  const s = clamp01(Math.min(sNeg, sPos));
  return [
    clamp01(y + (sr - y) * s),
    clamp01(y + (sg - y) * s),
    clamp01(y + (sb - y) * s),
  ];
}

/** Exact inverse Bradford D65 sRGB linear -> Display P3 linear (row-sum-1). */
export function srgbLinearToP3(
  r: number,
  g: number,
  b: number,
): [number, number, number] {
  return [
    0.8224621 * r + 0.1775379 * g,
    0.0331941 * r + 0.9668059 * g,
    0.0170827 * r + 0.0723974 * g + 0.9105199 * b,
  ];
}

/**
 * Deterministic spatial hash in [-1, 1] for reproducible v1 film grain.
 */
function filmGrainHash(u: number, v: number, seed: number, grainSize: number): number {
  const gx = Math.floor((u * 640) / Math.max(0.6, grainSize));
  const gy = Math.floor((v * 800) / Math.max(0.6, grainSize));
  const dot = gx * 12.9898 + gy * 78.233 + seed * 37.719;
  const s = Math.sin(dot) * 43758.5453123;
  const frac = s - Math.floor(s);
  return frac * 2 - 1;
}

/**
 * Filmic toe-and-shoulder S-curve applied per channel (v1).
 */
function filmicCurve(x: number, contrast: number): number {
  const c = clamp01(x);
  const centered = (c - 0.5) * contrast + 0.5;
  const s = clamp01(centered);
  return s * s * (3 - 2 * s) * 0.45 + s * 0.55;
}

/**
 * Pure pixel-level film transform shared conceptually with the WebGL fragment shader.
 * When showOriginal is true, returns unmodified [r, g, b].
 */
/**
 * CPU pixel parity transform (Engine v1/v2/v3).
 * Note: CPU parity ignores GPU-only `subjectMask` (Vision subject falloff & skin finish run in WebGL v3).
 */
export function computeFilmPixelTransform(
  r: number,
  g: number,
  b: number,
  u: number,
  v: number,
  recipe: RecipeValues,
  stockSpec: FilmStockSpec,
  seed = 1,
  showOriginal = false,
): [number, number, number] {
  if (showOriginal) {
    return [clamp255(r), clamp255(g), clamp255(b)];
  }

  const hasCustomLut = Boolean(recipe.customLutData);
  const linear = recipe.base === "original" && !recipe.tone && !recipe.mood && !hasCustomLut;
  const moodMix = recipe.dualMix !== undefined ? clamp01(recipe.dualMix / 100) : 1;
  const baseOrNeutral = recipe.base === "original" ? neutralStock : stockSpec;
  const moodedStock = recipe.mood ? applyFilmMood(baseOrNeutral, recipe.mood, moodMix) : baseOrNeutral;
  const effectiveStock = recipe.tone ? applyFilmTone(moodedStock, recipe.tone, moodMix) : moodedStock;
  const autoToneActive = Boolean(recipe.autoTone) && recipe.autoToneEnabled !== false;
  const hasV3Adjust =
    (recipe.temp !== undefined && recipe.temp !== 50) ||
    (recipe.tint !== undefined && recipe.tint !== 50) ||
    (recipe.contrast !== undefined && recipe.contrast !== 50) ||
    (recipe.highlights !== undefined && recipe.highlights !== 50) ||
    (recipe.shadows !== undefined && recipe.shadows !== 50) ||
    (recipe.vibrance !== undefined && recipe.vibrance > 0) ||
    (recipe.sharpen !== undefined && recipe.sharpen > 0) ||
    autoToneActive;

  if (recipe.engineVersion === 3 && (!linear || hasV3Adjust || recipe.flashFired || recipe.light !== 50 || recipe.color !== 50 || recipe.fade !== 0 || recipe.grain !== 0)) {
    // Engine v3/v4 CPU parity: Linearize -> Smart Adaptive -> WB/Exposure -> Highlights/Shadows -> AgX -> 33³ LUT -> Vibrance -> Contrast/Fade -> Vignette -> Organic Grain
    let lr = srgbToLinearChannel(r / 255);
    let lg = srgbToLinearChannel(g / 255);
    let lb = srgbToLinearChannel(b / 255);

    const at = autoToneActive ? recipe.autoTone : undefined;
    const useSmartAuto = Boolean(at && at.version === 2 && !recipe.flashFired);
    const smartScale = getSmartLightScale(effectiveStock);
    const rawSEv = useSmartAuto ? (at?.smartEv ?? 0) : 0;
    const sEv = rawSEv > 0 ? Math.min(rawSEv, getSmartEvCap(effectiveStock)) : rawSEv;

    if (useSmartAuto && at) {
      const sSh = (at.smartShadow ?? 0) * smartScale;
      const sHi = at.smartHighlight ?? 0;
      if (Math.abs(sEv) > 0.0005 || sSh > 0.0005 || Math.abs(sHi) > 0.0005) {
        const sLum = Math.max(0.2126 * lr + 0.7152 * lg + 0.0722 * lb, 1e-5);
        const logL = Math.log2(sLum);
        const ss = (e0: number, e1: number, x: number) => {
          const t = clamp01((x - e0) / (e1 - e0));
          return t * t * (3 - 2 * t);
        };
        const shW = 1 - ss(-6.4, -1.5, logL);
        const toeGuard = ss(-10.2, -7.2, logL);
        const hiW = ss(-1.4, 0.0, logL);
        const gainEV = sEv + sSh * shW * toeGuard + sHi * hiW;
        const gMul = 2 ** gainEV;
        lr = Math.max(0, lr * gMul);
        lg = Math.max(0, lg * gMul);
        lb = Math.max(0, lb * gMul);

        const liftAmt = clamp01((gainEV - sEv) / 1.6) * shW;
        if (liftAmt > 0.01) {
          const nl = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
          const satKeep = 1 - 0.14 * liftAmt;
          lr = Math.max(0, nl + (lr - nl) * satKeep);
          lg = Math.max(0, nl + (lg - nl) * satKeep);
          lb = Math.max(0, nl + (lb - nl) * satKeep);
        }
        const roll = (ch: number) => (ch <= 0.90 ? ch : 0.90 + (ch - 0.90) / (1 + (ch - 0.90) * 2.2));
        lr = roll(lr);
        lg = roll(lg);
        lb = roll(lb);
      }
    }

    const legacyAtEv = !useSmartAuto ? (at?.ev ?? 0) : 0;
    const legacyAtShadows = !useSmartAuto ? (at?.shadows ?? 0) : 0;
    const legacyAtHighlights = !useSmartAuto ? (at?.highlights ?? 0) : 0;

    const exposure = (recipe.light - 50) / 46 + legacyAtEv;
    const autoWbTemp = useSmartAuto && (recipe.temp ?? 50) === 50 ? (at?.wbTemp ?? 0) : 0;
    const autoWbTint = useSmartAuto && (recipe.tint ?? 50) === 50 ? (at?.wbTint ?? 0) : 0;
    const temp = ((recipe.temp ?? 50) - 50) / 50 + autoWbTemp;
    const tint = ((recipe.tint ?? 50) - 50) / 50 + autoWbTint;
    const expGain = 2 ** exposure;
    lr *= expGain * 2 ** (temp * 0.36 + tint * 0.12);
    lg *= expGain * 2 ** (-tint * 0.20);
    lb *= expGain * 2 ** (-temp * 0.38 + tint * 0.12);

    const lum = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
    const shadowMask = (1 - clamp01(lum)) ** 3.0;
    const hiT = clamp01((lum - 0.32) / 0.68);
    const highMask = hiT * hiT * (3 - 2 * hiT);
    const shadows = ((recipe.shadows ?? 50) - 50) / 50 + legacyAtShadows;
    const highlights = ((recipe.highlights ?? 50) - 50) / 50 + legacyAtHighlights;
    const hsGain = 2 ** (shadows * 0.55 * shadowMask + highlights * 0.9 * highMask);
    lr *= hsGain;
    lg *= hsGain;
    lb *= hsGain;

    if (recipe.flashFired) {
      const gain = getFlashExposureGain(Math.max(lr, lg, lb), lum * hsGain);
      lr *= gain;
      lg *= gain;
      lb *= gain;
    }

    const whitePoint = Math.max(1, 2 ** Math.max(0, exposure + sEv));
    let [sr, sg, sb] = !linear
      ? agxToneMapRGB(lr, lg, lb, effectiveStock.agxPunch ?? 0.32, whitePoint)
      : [linearToSrgbChannel(lr), linearToSrgbChannel(lg), linearToSrgbChannel(lb)];

    if (!linear) {
      const custom = recipe.customLutData ? decodeCustomLut(recipe.customLutData) : undefined;
      if (custom) {
        const outFloat = [sr, sg, sb];
        samplePrintLutFloat(custom.floatLut, custom.size, sr, sg, sb, outFloat);
        sr = outFloat[0];
        sg = outFloat[1];
        sb = outFloat[2];
      } else {
        const floatLut = getV3PrintLutFloat(recipe, effectiveStock, V3_LUT_SIZE);
        const outFloat = [sr, sg, sb];
        samplePrintLutFloat(floatLut, V3_LUT_SIZE, sr, sg, sb, outFloat);
        sr = outFloat[0];
        sg = outFloat[1];
        sb = outFloat[2];
      }
    }

    if (hasCustomColorGrade(recipe)) {
      const [gr, gg, gb] = applyColorGradeRgb(sr, sg, sb, recipe.hsl, recipe.splitTone, recipe.curve);
      sr = gr;
      sg = gg;
      sb = gb;
    }

    const userSat = ((recipe.color - 50) / 50) * 0.48;
    if (Math.abs(userSat) > 0.001) {
      const sL = 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;
      sr = clamp01(sL + (sr - sL) * (1 + userSat));
      sg = clamp01(sL + (sg - sL) * (1 + userSat));
      sb = clamp01(sL + (sb - sL) * (1 + userSat));
    }

    const vib = (at?.vibrance ?? 0) + clamp01((recipe.vibrance ?? 0) / 100) * 0.6;
    if (vib > 0.001) {
      const l = 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;
      const ch = Math.max(sr, sg, sb) - Math.min(sr, sg, sb);
      const st = clamp01(ch / 0.5);
      const smoothCh = st * st * (3 - 2 * st);
      const amt = vib * (1 - smoothCh) * (1 - 0.6 * skinHueWeightCPU(sr, sg, sb));
      sr = clamp01(l + (sr - l) * (1 + amt));
      sg = clamp01(l + (sg - l) * (1 + amt));
      sb = clamp01(l + (sb - l) * (1 + amt));
    }

    const autoCon = useSmartAuto && (recipe.contrast ?? 50) === 50 ? (at?.autoContrast ?? 0) : 0;
    const userContrast = ((recipe.contrast ?? 50) - 50) / 50 + autoCon;
    if (Math.abs(userContrast) > 0.001) {
      const a = userContrast * 0.9;
      sr = clamp01(sr + a * (sr - 0.5) * (1 - Math.abs(2 * sr - 1)));
      sg = clamp01(sg + a * (sg - 0.5) * (1 - Math.abs(2 * sg - 1)));
      sb = clamp01(sb + a * (sb - 0.5) * (1 - Math.abs(2 * sb - 1)));
    }

    const fade = clamp01(recipe.fade / 100) * 0.17;
    if (fade > 0.001) {
      sr = clamp01(sr + fade * (1 - sr) ** 2);
      sg = clamp01(sg + fade * (1 - sg) ** 2);
      sb = clamp01(sb + fade * (1 - sb) ** 2);
    }

    if (recipe.flashFired) {
      const chroma = getFlashHighlightChroma(Math.max(sr, sg, sb));
      const luma = 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;
      sr = luma + (sr - luma) * chroma;
      sg = luma + (sg - luma) * chroma;
      sb = luma + (sb - luma) * chroma;
    }

    const vigStrength = typeof recipe.vignette === "number" ? clamp01(recipe.vignette / 100) : linear ? 0 : (effectiveStock.vignette ?? 0.22);
    if (vigStrength > 0.001) {
      const dx = u - 0.5;
      const dy = v - 0.5;
      const r2 = dx * dx + dy * dy;
      const vt = clamp01((r2 - 0.10) / (0.80 - 0.10));
      const vig = 1 - vt * vt * (3 - 2 * vt) * vigStrength * 0.70;
      sr *= vig;
      sg *= vig;
      sb *= vig;
    }

    const rgbTuple: [number, number, number] = [sr * 255, sg * 255, sb * 255];
    const grainSizeScale = recipe.grainSize !== undefined ? 0.50 + (recipe.grainSize / 100) * 1.35 : effectiveStock.grainSize;
    applyOrganicFilmGrainCPU(
      rgbTuple,
      u,
      v,
      720,
      960,
      clamp01(recipe.grain / 100),
      grainSizeScale,
      effectiveStock.monochrome ? 0 : (effectiveStock.colorGrain ?? 0.26),
      seed,
    );
    const lookMix = typeof recipe.lookIntensity === "number" ? clamp01(recipe.lookIntensity / 100) : 1;
    let outR = lookMix < 0.999 ? (r + (rgbTuple[0] - r) * lookMix) / 255 : rgbTuple[0] / 255;
    let outG = lookMix < 0.999 ? (g + (rgbTuple[1] - g) * lookMix) / 255 : rgbTuple[1] / 255;
    let outB = lookMix < 0.999 ? (b + (rgbTuple[2] - b) * lookMix) / 255 : rgbTuple[2] / 255;
    if (hasNonNeutralTonePad(recipe.tonePad)) {
      [outR, outG, outB] = applyTonePadRgb(outR, outG, outB, recipe.tonePad);
    }
    return [clamp255(outR * 255), clamp255(outG * 255), clamp255(outB * 255)];
  }

  let nr = r / 255;
  let ng = g / 255;
  let nb = b / 255;

  // 1. Light (exposure shift centered at 50)
  const exposureShift = (recipe.light - 50) * 0.011;
  const exposureGain = Math.pow(2, exposureShift);
  nr *= exposureGain;
  ng *= exposureGain;
  nb *= exposureGain;

  // 2. Color balance & saturation (centered at 50)
  const colorDelta = (recipe.color - 50) / 50;
  const lumaBefore = 0.2126 * nr + 0.7152 * ng + 0.0722 * nb;

  if (linear) {
    const saturation = 1 + colorDelta * 0.45;
    nr = lumaBefore + (nr - lumaBefore) * saturation;
    ng = lumaBefore + (ng - lumaBefore) * saturation;
    nb = lumaBefore + (nb - lumaBefore) * saturation;
  } else if (stockSpec.monochrome) {
    const silver = clamp01(0.28 * nr + 0.62 * ng + 0.1 * nb);
    const monoContrast = filmicCurve(silver, stockSpec.contrast);
    nr = monoContrast;
    ng = monoContrast;
    nb = monoContrast;
  } else {
    const sat = Math.max(0, stockSpec.saturation * (1 + colorDelta * 0.45));
    nr = lumaBefore + (nr - lumaBefore) * sat;
    ng = lumaBefore + (ng - lumaBefore) * sat;
    nb = lumaBefore + (nb - lumaBefore) * sat;

    const warmth = stockSpec.warmth + colorDelta * 0.08;
    nr += warmth * 0.65;
    ng += warmth * 0.18;
    nb -= warmth * 0.55;

    const lumaTone = clamp01(0.2126 * nr + 0.7152 * ng + 0.0722 * nb);
    const shadowWeight = Math.pow(1 - lumaTone, 1.8);
    const highlightWeight = Math.pow(lumaTone, 1.6);

    nr += stockSpec.shadowTint[0] * shadowWeight + stockSpec.highlightTint[0] * highlightWeight;
    ng += stockSpec.shadowTint[1] * shadowWeight + stockSpec.highlightTint[1] * highlightWeight;
    nb += stockSpec.shadowTint[2] * shadowWeight + stockSpec.highlightTint[2] * highlightWeight;

    nr = filmicCurve(nr, stockSpec.contrast);
    ng = filmicCurve(ng, stockSpec.contrast);
    nb = filmicCurve(nb, stockSpec.contrast);

    const effectiveHalation =
      typeof recipe.halation === "number" ? clamp01(recipe.halation / 100) * 0.65 : stockSpec.halation;
    if (lumaTone > 0.72 && effectiveHalation > 0) {
      const hAmt = ((lumaTone - 0.72) / 0.28) * effectiveHalation * 0.35;
      nr = clamp01(nr + hAmt);
      ng = clamp01(ng + hAmt * 0.35);
    }
  }

  const fadeAmt = clamp01(recipe.fade / 100) * 0.24;
  if (fadeAmt > 0) {
    nr = fadeAmt + nr * (1 - fadeAmt * 0.85);
    ng = fadeAmt * 0.98 + ng * (1 - fadeAmt * 0.85);
    nb = fadeAmt * 0.94 + nb * (1 - fadeAmt * 0.85);
  }

  if (!linear) {
    const dx = u - 0.5;
    const dy = v - 0.5;
    const distSq = dx * dx + dy * dy;
    const vignette = 1 - clamp01((distSq - 0.14) * 0.85);
    const vigFactor = 0.78 + 0.22 * vignette;
    nr *= vigFactor;
    ng *= vigFactor;
    nb *= vigFactor;
  }

  const grainStrength = clamp01(recipe.grain / 100) * 0.14;
  if (grainStrength > 0.001) {
    const luma = 0.2126 * nr + 0.7152 * ng + 0.0722 * nb;
    const midtoneWeight = 1 - Math.abs(luma - 0.5) * 0.75;
    const n = filmGrainHash(u, v, seed, stockSpec.grainSize);
    const delta = n * grainStrength * midtoneWeight;
    nr += delta;
    ng += delta;
    nb += delta;
  }

  const lookMix = typeof recipe.lookIntensity === "number" ? clamp01(recipe.lookIntensity / 100) : 1;
  let outR = lookMix < 0.999 ? r / 255 + (nr - r / 255) * lookMix : nr;
  let outG = lookMix < 0.999 ? g / 255 + (ng - g / 255) * lookMix : ng;
  let outB = lookMix < 0.999 ? b / 255 + (nb - b / 255) * lookMix : nb;
  if (hasNonNeutralTonePad(recipe.tonePad)) {
    [outR, outG, outB] = applyTonePadRgb(outR, outG, outB, recipe.tonePad);
  }
  return [clamp255(outR * 255), clamp255(outG * 255), clamp255(outB * 255)];
}

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

export const DATE_STAMP_COLORS: Record<DateStampColor, { label: string; ink: string; shadow: string }> = {
  amber: { label: "Amber", ink: "#ffb35c", shadow: "#592909" },
  red: { label: "Red", ink: "#ff665d", shadow: "#4e1413" },
  ivory: { label: "Ivory", ink: "#f1dfbe", shadow: "#473724" },
  white: { label: "White", ink: "#ffffff", shadow: "#202020" },
  ink: { label: "Ink", ink: "#211f1c", shadow: "#e5dac8" },
};
const filmCropRatios: Record<Exclude<CropAspect, "free" | "original">, number> = {
  "4:5": 4 / 5,
  "1:1": 1,
  "3:4": 3 / 4,
  "3:2": 3 / 2,
  "16:9": 16 / 9,
  "9:16": 9 / 16,
};

export function getFilmCropRatio(aspect: CropAspect | undefined) {
  return aspect && aspect !== "free" && aspect !== "original" ? filmCropRatios[aspect] : undefined;
}

export function normalizeCropRect(rect?: CropRect): CropRect {
  if (!rect) return { x: 0, y: 0, w: 1, h: 1 };
  const w = Math.max(0.08, Math.min(1, Number.isFinite(rect.w) ? rect.w : 1));
  const h = Math.max(0.08, Math.min(1, Number.isFinite(rect.h) ? rect.h : 1));
  const x = Math.max(0, Math.min(1 - w, Number.isFinite(rect.x) ? rect.x : 0));
  const y = Math.max(0, Math.min(1 - h, Number.isFinite(rect.y) ? rect.y : 0));
  return { x, y, w, h };
}

export function isFullCropRect(rect?: CropRect): boolean {
  if (!rect) return true;
  const nr = normalizeCropRect(rect);
  return nr.x <= 0.001 && nr.y <= 0.001 && nr.w >= 0.999 && nr.h >= 0.999;
}

export function getEffectiveCropDimensions(
  srcW: number,
  srcH: number,
  crop?: RecipeCrop,
): { width: number; height: number; ratio: number } {
  const rot90 = crop?.rotation === 90 || crop?.rotation === 270;
  const rotW = Math.max(1, rot90 ? srcH : srcW);
  const rotH = Math.max(1, rot90 ? srcW : srcH);
  if (crop?.rect && !isFullCropRect(crop.rect)) {
    const nr = normalizeCropRect(crop.rect);
    const width = Math.max(1, Math.round(rotW * nr.w));
    const height = Math.max(1, Math.round(rotH * nr.h));
    return { width, height, ratio: (rotW * nr.w) / (rotH * nr.h) };
  }
  const desiredRatio = getFilmCropRatio(crop?.aspect);
  if (desiredRatio) {
    const width = Math.max(1, Math.floor(Math.min(rotW, rotH * desiredRatio)));
    const height = Math.max(1, Math.round(width / desiredRatio));
    return { width, height, ratio: desiredRatio };
  }
  return { width: rotW, height: rotH, ratio: rotW / rotH };
}

export function formatFilmDateStamp(isoDate: string, style: DateStampStyle = "classic"): string {
  const parsed = new Date(isoDate);
  const d = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  const yyyy = String(d.getFullYear());
  const yy = yyyy.slice(-2);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  if (style === "editorial") return `${dd} ${MONTHS[d.getMonth()]} '${yy}`;
  if (style === "month-year") return `${MONTHS[d.getMonth()]} '${yy}`;
  if (style === "iso") return `${yyyy}·${mm}·${dd}`;
  if (style === "numeric") return `${dd}/${mm}/${yyyy}`;
  if (style === "short") return `${dd} ${MONTHS[d.getMonth()]}`;
  if (style === "time") return `${dd} ${MONTHS[d.getMonth()]} · ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  if (style === "kanji") return `${yyyy}年${mm}月${dd}日`;
  if (style === "dot") return `'${yy}.${mm}.${dd}`;
  return `'${yy} ${mm} ${dd}`;
}

const VERT_SRC = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  v_uv.y = 1.0 - v_uv.y;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAG_SRC = `
precision highp float;
uniform sampler2D u_tex;
uniform vec2 u_crop;
uniform float u_light;
uniform float u_color;
uniform float u_grain;
uniform float u_fade;
uniform float u_mono;
uniform float u_linear;
uniform float u_warmth;
uniform float u_contrast;
uniform float u_sat;
uniform float u_halation;
uniform float u_grainSize;
uniform vec3 u_shadowTint;
uniform vec3 u_highlightTint;
uniform float u_showOriginal;
uniform float u_seed;
varying vec2 v_uv;

${PRINT_SHADER}

float filmic(float x, float contrast) {
  float s = clamp((x - 0.5) * contrast + 0.5, 0.0, 1.0);
  return s * s * (3.0 - 2.0 * s) * 0.45 + s * 0.55;
}

float hashGrain(vec2 uv, float seed, float size) {
  vec2 g = mod(floor((uv * vec2(640.0, 800.0)) / max(0.6, size)), 256.0);
  return fract(sin(dot(g, vec2(12.9898, 78.233)) + seed * 37.719) * 43758.5453) * 2.0 - 1.0;
}

void main() {
  vec4 src = texture2D(u_tex, (v_uv - 0.5) * u_crop + 0.5);
  if (u_showOriginal > 0.5) {
    gl_FragColor = vec4(src.rgb, 1.0);
    return;
  }

  if (u_print > .5) {
    gl_FragColor = vec4(clamp(printPixel(src.rgb, v_uv), 0.0, 1.0), 1.0);
    return;
  }
  vec3 c = src.rgb;
  float exposureGain = pow(2.0, (u_light - 50.0) * 0.011);
  c *= exposureGain;

  float colorDelta = (u_color - 50.0) / 50.0;
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));

  if (u_linear > 0.5) {
    c = vec3(luma) + (c - vec3(luma)) * (1.0 + colorDelta * .45);
  } else if (u_mono > 0.5) {
    float silver = clamp(dot(c, vec3(0.28, 0.62, 0.10)), 0.0, 1.0);
    float m = filmic(silver, u_contrast);
    c = vec3(m);
  } else {
    float sat = max(0.0, u_sat * (1.0 + colorDelta * 0.45));
    c = vec3(luma) + (c - vec3(luma)) * sat;

    float w = u_warmth + colorDelta * 0.08;
    c += vec3(w * 0.65, w * 0.18, -w * 0.55);

    float lt = clamp(dot(c, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0);
    float sw = pow(1.0 - lt, 1.8);
    float hw = pow(lt, 1.6);
    c += u_shadowTint * sw + u_highlightTint * hw;

    c = vec3(
      filmic(c.r, u_contrast),
      filmic(c.g, u_contrast),
      filmic(c.b, u_contrast)
    );

    if (lt > 0.72 && u_halation > 0.0) {
      float hAmt = ((lt - 0.72) / 0.28) * u_halation * 0.35;
      c.r = clamp(c.r + hAmt, 0.0, 1.0);
      c.g = clamp(c.g + hAmt * 0.35, 0.0, 1.0);
    }
  }

  float fadeAmt = clamp(u_fade / 100.0, 0.0, 1.0) * 0.24;
  c = vec3(fadeAmt, fadeAmt * 0.98, fadeAmt * 0.94) + c * (1.0 - fadeAmt * 0.85);

  if (u_linear < 0.5) {
    vec2 d = v_uv - 0.5;
    float distSq = dot(d, d);
    float vig = 1.0 - clamp((distSq - 0.14) * 0.85, 0.0, 1.0);
    c *= (0.78 + 0.22 * vig);
  }

  float gStrength = clamp(u_grain / 100.0, 0.0, 1.0) * 0.14;
  if (gStrength > 0.001) {
    float gLuma = dot(c, vec3(0.2126, 0.7152, 0.0722));
    float mid = 1.0 - abs(gLuma - 0.5) * 0.75;
    c += hashGrain(v_uv, u_seed, u_grainSize) * gStrength * mid;
  }

  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`;

interface WebGLRendererState {
  gl: FilmGLContext;
  program: WebGLProgram;
  texture: WebGLTexture;
  cubeTexture: WebGLTexture;
  lightTexture: WebGLTexture;
  uploadedLut?: Uint8Array;
  maxTextureSize: number;
}

let filmScratch: HTMLCanvasElement | undefined;
let v3Scratch: HTMLCanvasElement | undefined;
let printInput: HTMLCanvasElement | undefined;
let maskInput: HTMLCanvasElement | undefined;
let cpuFallbackScratch: HTMLCanvasElement | undefined;
const glCache = new WeakMap<HTMLCanvasElement, WebGLRendererState>();

const HIGH_RES_SCRATCH_PIXEL_THRESHOLD = 2_500_000;

function shrinkCanvasIfOversized(c: HTMLCanvasElement | undefined, force = false): void {
  if (!c) return;
  if (force || c.width * c.height > HIGH_RES_SCRATCH_PIXEL_THRESHOLD) {
    c.width = 1;
    c.height = 1;
  }
}

export function releaseFilmEngineScratchBuffers(): void {
  shrinkV3Fbos(v3Scratch);
  shrinkCanvasIfOversized(filmScratch, true);
  shrinkCanvasIfOversized(v3Scratch, true);
  shrinkCanvasIfOversized(printInput, true);
  shrinkCanvasIfOversized(maskInput, true);
  shrinkCanvasIfOversized(cpuFallbackScratch, true);
}

const MASK_CACHE_MAX = 32;
const subjectMaskCache = new Map<string, HTMLImageElement>();

export async function loadSubjectMaskImage(url: string | undefined): Promise<HTMLImageElement | undefined> {
  if (!url) return undefined;
  const cached = subjectMaskCache.get(url);
  if (cached) {
    subjectMaskCache.delete(url);
    subjectMaskCache.set(url, cached);
    return cached;
  }
  try {
    const img = new Image();
    img.crossOrigin = "anonymous";
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("Mask decode failed"));
      img.src = url;
    });
    subjectMaskCache.set(url, img);
    if (subjectMaskCache.size > MASK_CACHE_MAX) {
      const oldest = subjectMaskCache.keys().next().value;
      if (oldest) {
        const evicted = subjectMaskCache.get(oldest);
        if (evicted) evicted.src = "";
        subjectMaskCache.delete(oldest);
      }
    }
    return img;
  } catch {
    return undefined;
  }
}

function initWebGL(canvas: HTMLCanvasElement): WebGLRendererState | null {
  const cached = glCache.get(canvas);
  if (cached) return cached;
  try {
    const gl = getFilmGL(canvas, {
      preserveDrawingBuffer: true,
      antialias: false,
      alpha: false,
    });
    if (!gl) return null;

    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) return null;

    const program = gl.createProgram();
    if (!program) return null;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW,
    );
    const posLoc = gl.getAttribLocation(program, "a_pos");
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    const texture = gl.createTexture();
    if (!texture) return null;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    const extraTexture = (unit: number) => {
      const extra = gl.createTexture()!;
      gl.activeTexture(unit);
      gl.bindTexture(gl.TEXTURE_2D, extra);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      return extra;
    };
    const cubeTexture = extraTexture(gl.TEXTURE1);
    const lightTexture = extraTexture(gl.TEXTURE2);
    gl.activeTexture(gl.TEXTURE0);
    const state = { gl, program, texture, cubeTexture, lightTexture, maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE) as number };
    glCache.set(canvas, state);
    canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      glCache.delete(canvas);
    }, { once: true });
    return state;
  } catch {
    return null;
  }
}

export interface RenderFilmOptions {
  showOriginal?: boolean;
  preserveCropOnOriginal?: boolean;
  dateText?: string;
  targetWidth?: number;
  targetHeight?: number;
  seed?: number;
  opticsFrame?: OpticsFrame;
  originalResolution?: boolean;
  maxEdge?: number;
  subjectMask?: TexImageSource;
}

function drawDiegeticDateStamp(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  dateText: string,
  settings: DateStampSettings,
): void {
  const style = settings.dateStyle ?? "classic";
  const fontSize = Math.max(11, Math.round(Math.min(width, height) * (style === "dot" ? 0.026 : 0.028)));
  const defaultColor = style === "dot" ? "amber" : "white";
  const palette = DATE_STAMP_COLORS[settings.dateColor ?? defaultColor] ?? DATE_STAMP_COLORS.white;
  const position = settings.datePosition ?? "bottom-right";
  ctx.save();
  ctx.font = `600 ${fontSize}px ui-monospace, "SF Mono", Menlo, monospace`;
  if (style === "dot") {
    ctx.shadowColor = "rgba(255, 118, 28, 0.72)";
    ctx.shadowBlur = Math.max(4, Math.round(fontSize * 0.42));
  } else {
    ctx.shadowColor = palette.shadow;
    ctx.shadowBlur = Math.max(2, Math.round(fontSize * 0.22));
  }
  ctx.fillStyle = palette.ink;
  if (position === "vertical-left") {
    ctx.translate(Math.round(width * 0.048), Math.round(height * 0.94));
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(dateText, 0, 0);
  } else {
    const left = position.endsWith("left");
    const top = position.startsWith("top");
    ctx.textAlign = left ? "left" : "right";
    ctx.textBaseline = top ? "top" : "bottom";
    ctx.fillText(
      dateText,
      Math.round(width * (left ? 0.055 : 0.945)),
      Math.round(height * (top ? 0.045 : 0.955)),
    );
  }
  ctx.restore();
}

export type FilmSourceImage =
  | HTMLImageElement
  | HTMLVideoElement
  | HTMLCanvasElement
  | ImageBitmap;

export function renderFilmFrameToCanvas(
  canvas: HTMLCanvasElement,
  source: FilmSourceImage,
  recipe: RecipeValues,
  options: RenderFilmOptions = {},
): void {
  const showOriginal = Boolean(options.showOriginal);
  const hasCustomLut = Boolean(recipe.customLutData);
  const linear = recipe.base === "original" && !recipe.tone && !recipe.mood && !hasCustomLut;
  const hasV3Sliders =
    (recipe.temp !== undefined && recipe.temp !== 50) ||
    (recipe.tint !== undefined && recipe.tint !== 50) ||
    (recipe.contrast !== undefined && recipe.contrast !== 50) ||
    (recipe.highlights !== undefined && recipe.highlights !== 50) ||
    (recipe.shadows !== undefined && recipe.shadows !== 50) ||
    (recipe.bloom !== undefined && recipe.bloom > 0) ||
    (recipe.chromaticAberration !== undefined && recipe.chromaticAberration > 0) ||
    (recipe.vignette !== undefined && recipe.vignette > 0) ||
    (recipe.vibrance !== undefined && recipe.vibrance > 0) ||
    (recipe.sharpen !== undefined && recipe.sharpen > 0) ||
    (recipe.clarity !== undefined && recipe.clarity > 0) ||
    (recipe.skinFinish !== undefined && recipe.skinFinish > 0);
  const autoToneActive = Boolean(recipe.autoTone) && recipe.autoToneEnabled !== false;
  const adjusted =
    recipe.light !== 50 ||
    recipe.color !== 50 ||
    recipe.grain !== 0 ||
    recipe.fade !== 0 ||
    typeof recipe.halation === "number" ||
    hasV3Sliders ||
    hasCustomLut ||
    Boolean(recipe.flashFired) ||
    hasCustomColorGrade(recipe) ||
    hasNonNeutralTonePad(recipe.tonePad) ||
    autoToneActive ||
    Boolean(options.subjectMask) ||
    Boolean(recipe.optics?.leak || recipe.optics?.flare || recipe.optics?.lens);
  const needsFilmProcessing = !showOriginal && (!linear || adjusted);
  const toneMix = recipe.dualMix !== undefined ? clamp01(recipe.dualMix / 100) : 1;
  const baseStock = recipe.base === "original" ? neutralStock : getFilmStock(recipe.stock);
  const stockSpec = applyFilmTone(
    applyFilmMood(baseStock, recipe.mood, toneMix),
    recipe.tone,
    toneMix,
  );
  const srcW =
    "videoWidth" in source && source.videoWidth
      ? source.videoWidth
      : "naturalWidth" in source && source.naturalWidth
        ? source.naturalWidth
        : "width" in source
          ? Number(source.width) || 720
          : 720;
  const srcH =
    "videoHeight" in source && source.videoHeight
      ? source.videoHeight
      : "naturalHeight" in source && source.naturalHeight
        ? source.naturalHeight
        : "height" in source
          ? Number(source.height) || 960
          : 960;

  const crop = !showOriginal || options.preserveCropOnOriginal ? recipe.crop : undefined;
  const cropAspect = crop?.aspect;
  const cropAngle = crop?.angle ?? 0;
  const cropRotation = crop?.rotation ?? 0;
  const cropFlipX = Boolean(crop?.flipX);
  const hasRectCrop = Boolean(crop?.rect && !isFullCropRect(crop.rect));
  const hasAspectCrop = Boolean(getFilmCropRatio(cropAspect));
  let effectiveSource: FilmSourceImage = source;
  let effectiveMask: TexImageSource | undefined = options.subjectMask;
  let effSrcW = srcW;
  let effSrcH = srcH;
  let renderPixelArea = 0;
  const ownedPrepCanvases: HTMLCanvasElement[] = [];

  try {
  if (hasRectCrop || hasAspectCrop || Math.abs(cropAngle) > 0.05 || cropRotation !== 0 || cropFlipX) {
    const rot90 = cropRotation === 90 || cropRotation === 270;
    const rotW = rot90 ? srcH : srcW;
    const rotH = rot90 ? srcW : srcH;

    let nr: CropRect;
    if (hasRectCrop && crop?.rect) {
      nr = normalizeCropRect(crop.rect);
    } else if (hasAspectCrop) {
      const desiredRatio = getFilmCropRatio(cropAspect)!;
      const curRatio = rotW / rotH;
      if (desiredRatio < curRatio) {
        const wNorm = desiredRatio / curRatio;
        nr = { x: (1 - wNorm) / 2, y: 0, w: wNorm, h: 1 };
      } else {
        const hNorm = curRatio / desiredRatio;
        nr = { x: 0, y: (1 - hNorm) / 2, w: 1, h: hNorm };
      }
    } else {
      nr = { x: 0, y: 0, w: 1, h: 1 };
    }

    const rawOutW = Math.max(1, Math.round(rotW * nr.w));
    const rawOutH = Math.max(1, Math.round(rotH * nr.h));
    const capEdge = options.originalResolution ? (options.maxEdge ?? Infinity) : 1440;
    const prepScale = Math.min(1, capEdge / Math.max(rawOutW, rawOutH));
    const baseW = Math.max(1, Math.round(rawOutW * prepScale));
    const baseH = Math.max(1, Math.round(rawOutH * prepScale));
    const prep = canvas.ownerDocument.createElement("canvas");
    ownedPrepCanvases.push(prep);
    prep.width = baseW;
    prep.height = baseH;
    const pctx = prep.getContext("2d");
    if (pctx) {
      const fullW = baseW / nr.w;
      const fullH = baseH / nr.h;
      const angleRad = (cropAngle * Math.PI) / 180;
      const rot90Rad = (cropRotation * Math.PI) / 180;
      const cosA = Math.abs(Math.cos(angleRad));
      const sinA = Math.abs(Math.sin(angleRad));
      const fillScale = Math.max(fullW / rotW, fullH / rotH);
      const rotScale = Math.max(
        (fullW * cosA + fullH * sinA) / fullW,
        (fullH * cosA + fullW * sinA) / fullH,
      );
      const drawW = srcW * fillScale * rotScale;
      const drawH = srcH * fillScale * rotScale;
      pctx.save();
      pctx.translate(-nr.x * fullW + fullW / 2, -nr.y * fullH + fullH / 2);
      pctx.rotate(angleRad);
      if (cropFlipX) pctx.scale(-1, 1);
      if (cropRotation) pctx.rotate(rot90Rad);
      pctx.drawImage(source, -drawW / 2, -drawH / 2, drawW, drawH);
      pctx.restore();
      effectiveSource = prep;
      effSrcW = baseW;
      effSrcH = baseH;
      if (effectiveMask && effectiveMask instanceof HTMLImageElement) {
        const mPrep = canvas.ownerDocument.createElement("canvas");
        ownedPrepCanvases.push(mPrep);
        const mW = Math.max(32, Math.round(baseW * 0.25));
        const mH = Math.max(32, Math.round(baseH * 0.25));
        mPrep.width = mW;
        mPrep.height = mH;
        const mctx = mPrep.getContext("2d");
        if (mctx) {
          const sx = mW / baseW;
          const sy = mH / baseH;
          mctx.save();
          mctx.translate((-nr.x * fullW + fullW / 2) * sx, (-nr.y * fullH + fullH / 2) * sy);
          mctx.rotate(angleRad);
          if (cropFlipX) mctx.scale(-1, 1);
          if (cropRotation) mctx.rotate(rot90Rad);
          mctx.drawImage(effectiveMask, (-drawW * sx) / 2, (-drawH * sy) / 2, drawW * sx, drawH * sy);
          mctx.restore();
          effectiveMask = mPrep;
        }
      }
    }
  }

  const outputScale = Math.min(1, (options.maxEdge ?? Infinity) / Math.max(effSrcW, effSrcH));
  const w = options.targetWidth ?? Math.max(1, Math.round(effSrcW * outputScale));
  const h = options.targetHeight ?? Math.max(1, Math.round(effSrcH * outputScale));
  renderPixelArea = w * h;
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;

  // Keep primary output canvas GPU-backed in Display P3 (NEVER set willReadFrequently unconditionally!)
  const ctx = getCanvas2DContext(canvas, { preferP3: true });
  if (!ctx) return;

  const srcRatio = effSrcW / effSrcH;
  const dstRatio = w / h;
  const cropX = Math.min(1, dstRatio / srcRatio);
  const cropY = Math.min(1, srcRatio / dstRatio);
  const cropWidth = effSrcW * cropX;
  const cropHeight = effSrcH * cropY;
  const dateText = !showOriginal && recipe.dateStamp ? options.dateText : undefined;

  const lookIntensity = typeof recipe.lookIntensity === "number" ? clamp01(recipe.lookIntensity / 100) : 1;

  const blendLookIntensity = () => {
    if (showOriginal || !needsFilmProcessing || lookIntensity >= 0.999) return;
    ctx.save();
    ctx.globalAlpha = 1 - lookIntensity;
    ctx.drawImage(
      effectiveSource,
      (effSrcW - cropWidth) / 2,
      (effSrcH - cropHeight) / 2,
      cropWidth,
      cropHeight,
      0,
      0,
      w,
      h,
    );
    ctx.restore();
  };

  const finishFrame = (activeOptics?: FilmOptics, skipLookBlend = false, skipDateStamp = false) => {
    if (!skipLookBlend) blendLookIntensity();
    if (activeOptics && Object.keys(activeOptics).length > 0) {
      const frame = options.opticsFrame ?? { x: 0, y: 0, width: w, height: h };
      drawFilmOptics(ctx, frame, activeOptics, recipe.opticsIntensity, {
        image: effectiveSource,
        x: (effSrcW - cropWidth) / 2 + cropWidth * (frame.x / w),
        y: (effSrcH - cropHeight) / 2 + cropHeight * (frame.y / h),
        width: cropWidth * (frame.width / w),
        height: cropHeight * (frame.height / h),
      }, recipe.opticsSeed);
    }
    if (dateText && !skipDateStamp) drawDiegeticDateStamp(ctx, w, h, dateText, recipe);
  };

  ctx.clearRect(0, 0, w, h);

  // --- ENGINE V3/V4: Display P3 Half-Float Multi-Pass WebGL2/WebGL1 Pipeline ---
  if (recipe.engineVersion === 3 && needsFilmProcessing) {
    v3Scratch ??= canvas.ownerDocument.createElement("canvas");
    let textureSource: FilmSourceImage = effectiveSource;
    let maskSource: TexImageSource | undefined = effectiveMask;
    const isVideoSource = typeof HTMLVideoElement !== "undefined" && effectiveSource instanceof HTMLVideoElement;
    const downsample = isVideoSource || cropWidth > w * 1.01;
    if (downsample) {
      printInput ??= canvas.ownerDocument.createElement("canvas");
      if (printInput.width !== w) printInput.width = w;
      if (printInput.height !== h) printInput.height = h;
      const inputCtx = getCanvas2DContext(printInput, { preferP3: true })!;
      inputCtx.imageSmoothingEnabled = true;
      inputCtx.imageSmoothingQuality = "high";
      inputCtx.clearRect(0, 0, w, h);
      inputCtx.drawImage(effectiveSource, (effSrcW - cropWidth) / 2, (effSrcH - cropHeight) / 2, cropWidth, cropHeight, 0, 0, w, h);
      textureSource = printInput;
      if (effectiveMask && (effectiveMask instanceof HTMLImageElement || effectiveMask instanceof HTMLCanvasElement)) {
        const mw = effectiveMask instanceof HTMLImageElement ? effectiveMask.naturalWidth : effectiveMask.width;
        const mh = effectiveMask instanceof HTMLImageElement ? effectiveMask.naturalHeight : effectiveMask.height;
        if (mw > 0 && mh > 0) {
          maskInput ??= canvas.ownerDocument.createElement("canvas");
          const outMW = Math.max(32, Math.round(w * 0.25));
          const outMH = Math.max(32, Math.round(h * 0.25));
          if (maskInput.width !== outMW) maskInput.width = outMW;
          if (maskInput.height !== outMH) maskInput.height = outMH;
          const mctx = maskInput.getContext("2d");
          if (mctx) {
            const msx = ((effSrcW - cropWidth) / 2 / effSrcW) * mw;
            const msy = ((effSrcH - cropHeight) / 2 / effSrcH) * mh;
            const msw = (cropWidth / effSrcW) * mw;
            const msh = (cropHeight / effSrcH) * mh;
            mctx.clearRect(0, 0, outMW, outMH);
            mctx.drawImage(effectiveMask, msx, msy, msw, msh, 0, 0, outMW, outMH);
            maskSource = maskInput;
          }
        }
      }
    }

    const custom = recipe.customLutData ? decodeCustomLut(recipe.customLutData) : undefined;
    const desiredLutSize = options.originalResolution && !custom ? V3_EXPORT_LUT_SIZE : V3_LUT_SIZE;
    const gradedLut = getGradedFloatLut(recipe, stockSpec, linear, custom);
    const lut33 = custom?.lut33 ?? (!linear ? getV3PrintLut(recipe, stockSpec) : undefined);
    const lutFloat = gradedLut ?? custom?.floatLut;
    const lutHalf = !gradedLut && !custom && !linear ? getV3PrintLutHalfFloat(recipe, stockSpec, desiredLutSize) : undefined;
    const lutSize = gradedLut ? V3_LUT_SIZE : (custom ? custom.size : desiredLutSize);
    const at = autoToneActive ? recipe.autoTone : undefined;
    const finish = computeV3FinishParams(recipe, {
      width: w,
      height: h,
      seed: options.seed,
      opticsFrame: options.opticsFrame,
      stockSpec,
      linear,
      lookIntensity,
      autoToneDetail: at?.detail ?? 0,
    });
    const flareMode = finish.flareMode;
    const frameRect: [number, number, number, number] | undefined = options.opticsFrame ? finish.frameRect : undefined;

    const canBurnQuartzStamp = Boolean(dateText && encodeQuartzDateStamp(dateText));
    const useSmartAuto = Boolean(at && at.version === 2 && !recipe.flashFired);
    const smartScale = getSmartLightScale(stockSpec);
    const rawSmartEv = useSmartAuto ? (at?.smartEv ?? 0) : 0;
    const smartEv = rawSmartEv > 0 ? Math.min(rawSmartEv, getSmartEvCap(stockSpec)) : rawSmartEv;
    const smartShadow = useSmartAuto ? (at?.smartShadow ?? 0) * smartScale : 0;
    const smartHighlight = useSmartAuto ? (at?.smartHighlight ?? 0) : 0;
    const smartLocalContrast = finish.smartLocalContrast;
    const autoWbTemp = useSmartAuto && (recipe.temp ?? 50) === 50 ? (at?.wbTemp ?? 0) : 0;
    const autoWbTint = useSmartAuto && (recipe.tint ?? 50) === 50 ? (at?.wbTint ?? 0) : 0;
    const autoCon = useSmartAuto && (recipe.contrast ?? 50) === 50 ? (at?.autoContrast ?? 0) : 0;
    const legacyAtEv = !useSmartAuto ? (at?.ev ?? 0) : 0;
    const legacyAtHighlights = !useSmartAuto ? (at?.highlights ?? 0) : 0;
    const legacyAtShadows = !useSmartAuto ? (at?.shadows ?? 0) : 0;
    const exposureEV = (recipe.light - 50) / 46 + legacyAtEv;
    const whitePoint = Math.max(1, 2 ** Math.max(0, exposureEV + smartEv));
    const ok = renderV3WebGL(v3Scratch, {
      source: textureSource as TexImageSource,
      width: w,
      height: h,
      cropX: downsample ? 1 : cropX,
      cropY: downsample ? 1 : cropY,
      frameRect,
      lut: lut33,
      lutFloat,
      lutHalf,
      lutSize,
      useLut: !linear || Boolean(gradedLut),
      agxPunch: linear ? 0 : (stockSpec.agxPunch ?? 0.30),
      whitePoint,
      exposure: exposureEV,
      smartEv,
      smartShadow,
      smartHighlight,
      smartLocalContrast,
      clarity: finish.clarity,
      wideColor: finish.wideColor,
      temp: ((recipe.temp ?? 50) - 50) / 50 + autoWbTemp,
      tint: ((recipe.tint ?? 50) - 50) / 50 + autoWbTint,
      contrast: ((recipe.contrast ?? 50) - 50) / 50 + autoCon,
      highlights: ((recipe.highlights ?? 50) - 50) / 50 + legacyAtHighlights,
      shadows: ((recipe.shadows ?? 50) - 50) / 50 + legacyAtShadows,
      fade: clamp01(recipe.fade / 100),
      halation: finish.halation,
      bloom: finish.bloom,
      ca: finish.ca,
      grain: finish.grain,
      grainSize: finish.grainSize,
      colorGrain: finish.colorGrain,
      vignette: finish.vignette,
      mono: finish.mono,
      seed: finish.seed,
      leakMode: finish.leakMode,
      leakStrength: finish.leakStrength,
      flareMode: finish.flareMode,
      flareStrength: finish.flareStrength,
      lensMode: finish.lensMode,
      lensStrength: finish.lensStrength,
      flashFired: finish.flashFired,
      subjectMask: maskSource,
      flashFalloffEV: finish.flashFalloffEV,
      skinFinish: finish.skinFinish,
      saturation: ((recipe.color - 50) / 50) * 0.48,
      vibrance: (at?.vibrance ?? 0) + clamp01((recipe.vibrance ?? 0) / 100) * 0.6,
      detail: finish.detail,
      lookIntensity,
      preGrainSoften: finish.preGrainSoften,
      cornerSoftness: finish.cornerSoftness,
      ccdMode: finish.ccdMode,
      dateStampText: canBurnQuartzStamp ? dateText : undefined,
      dateStampColor: recipe.dateColor,
      dateStampPosition: recipe.datePosition,
      dateStampStyle: recipe.dateStyle,
    });

    if (ok) {
      ctx.drawImage(v3Scratch, 0, 0);
      const patina = recipe.optics?.patina;
      const flare = flareMode === 0 ? recipe.optics?.flare : undefined;
      finishFrame(patina || flare ? { patina, flare } : undefined, true, canBurnQuartzStamp);
      return;
    }
  }

  // --- ENGINE V1 & V2 (Backward Compatible Path) ---
  const scratch = needsFilmProcessing ? (filmScratch ??= canvas.ownerDocument.createElement("canvas")) : undefined;
  const glState = scratch ? initWebGL(scratch) : null;
  const useWebGL = Boolean(scratch && glState && !glState.gl.isContextLost() && Math.max(effSrcW, effSrcH) <= glState.maxTextureSize);

  const print = recipe.engineVersion === 2 && needsFilmProcessing;
  const lut = print ? getPrintLut(recipe, stockSpec) : undefined;
  const halation = typeof recipe.halation === "number" ? clamp01(recipe.halation / 100) : stockSpec.halation;
  const lightField = print && halation > 0
    ? makePrintLightField(effectiveSource, (effSrcW - cropWidth) / 2, (effSrcH - cropHeight) / 2, cropWidth, cropHeight)
    : undefined;
  const printSeed = Math.floor(Math.abs(options.seed ?? recipe.opticsSeed ?? 73)) % 251;
  const grainScale = Math.min(0.88, 900 / Math.max(w, h)) / Math.max(0.65, stockSpec.grainSize);

  if (useWebGL && scratch && glState && recipe.engineVersion !== 3) {
    if (scratch.width !== w) scratch.width = w;
    if (scratch.height !== h) scratch.height = h;
    const { gl, program, texture } = glState;
    gl.viewport(0, 0, w, h);
    gl.useProgram(program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    let textureSource = effectiveSource;
    const isVideoSource = typeof HTMLVideoElement !== "undefined" && effectiveSource instanceof HTMLVideoElement;
    const downsample = isVideoSource || (print && cropWidth > w * 1.01);
    if (downsample) {
      printInput ??= canvas.ownerDocument.createElement("canvas");
      if (printInput.width !== w) printInput.width = w;
      if (printInput.height !== h) printInput.height = h;
      const inputCtx = getCanvas2DContext(printInput, { preferP3: true })!;
      inputCtx.imageSmoothingEnabled = true;
      inputCtx.imageSmoothingQuality = "high";
      inputCtx.clearRect(0, 0, w, h);
      inputCtx.drawImage(effectiveSource, (effSrcW - cropWidth) / 2, (effSrcH - cropHeight) / 2, cropWidth, cropHeight, 0, 0, w, h);
      textureSource = printInput;
    }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, textureSource);

    const setU = (name: string, val: number) => gl.uniform1f(gl.getUniformLocation(program, name), val);

    setU("u_print", print ? 1 : 0);
    gl.uniform1i(gl.getUniformLocation(program, "u_cube"), 1);
    gl.uniform1i(gl.getUniformLocation(program, "u_glow"), 2);
    if (lut) {
      if (glState.uploadedLut !== lut) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, glState.cubeTexture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, CUBE_SIZE ** 2, CUBE_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, lut);
        glState.uploadedLut = lut;
      }
      if (lightField) {
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, glState.lightTexture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, lightField.width, lightField.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, lightField.data);
      }
      setU("u_printGlow", lightField ? halation : 0);
      gl.uniform2f(gl.getUniformLocation(program, "u_printGrid"), w * grainScale, h * grainScale);
    }
    setU("u_light", recipe.light);
    setU("u_color", recipe.color);
    setU("u_grain", recipe.grain);
    setU("u_fade", recipe.fade);
    setU("u_mono", stockSpec.monochrome ? 1 : 0);
    setU("u_linear", linear ? 1 : 0);
    setU("u_warmth", stockSpec.warmth);
    setU("u_contrast", stockSpec.contrast);
    setU("u_sat", stockSpec.saturation);
    setU("u_halation", typeof recipe.halation === "number" ? clamp01(recipe.halation / 100) * 0.65 : stockSpec.halation);
    setU("u_grainSize", stockSpec.grainSize);
    setU("u_showOriginal", showOriginal ? 1 : 0);
    setU("u_seed", print ? printSeed : options.seed ?? 1.37);
    gl.uniform2f(gl.getUniformLocation(program, "u_crop"), downsample ? 1 : cropX, downsample ? 1 : cropY);
    gl.uniform3fv(gl.getUniformLocation(program, "u_shadowTint"), stockSpec.shadowTint);
    gl.uniform3fv(gl.getUniformLocation(program, "u_highlightTint"), stockSpec.highlightTint);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    ctx.drawImage(scratch, 0, 0);
    finishFrame(recipe.optics);
    return;
  }

  // --- CPU Fallback (v1, v2, and v3 when WebGL unavailable) ---
  // Allocate a dedicated software-readback canvas ONLY when WebGL fails so GPU-backed canvases never stall.
  if (needsFilmProcessing) {
    cpuFallbackScratch ??= canvas.ownerDocument.createElement("canvas");
    if (cpuFallbackScratch.width !== w) cpuFallbackScratch.width = w;
    if (cpuFallbackScratch.height !== h) cpuFallbackScratch.height = h;
    const cpuCtx = getCanvas2DContext(cpuFallbackScratch, { willReadFrequently: true, preferP3: true });
    if (cpuCtx) {
      cpuCtx.clearRect(0, 0, w, h);
      cpuCtx.drawImage(effectiveSource, (effSrcW - cropWidth) / 2, (effSrcH - cropHeight) / 2, cropWidth, cropHeight, 0, 0, w, h);
      const imgData = cpuCtx.getImageData(0, 0, w, h);
      const data = imgData.data;
      const seed = options.seed ?? 1.37;
      const rgb = [0, 0, 0];
      for (let y = 0; y < h; y++) {
        const v = y / h;
        for (let x = 0; x < w; x++) {
          const idx = (y * w + x) * 4;
          if (lut) {
            samplePrintLut(lut, data[idx], data[idx + 1], data[idx + 2], rgb);
            finishPrintPixel(rgb, (x + 0.5) / w, (y + 0.5) / h, w * grainScale, h * grainScale, printSeed, recipe.grain / 100, halation, stockSpec.monochrome, !linear, lightField);
            data[idx] = rgb[0];
            data[idx + 1] = rgb[1];
            data[idx + 2] = rgb[2];
            continue;
          }
          const fullStrengthRecipe = lookIntensity < 0.999 ? { ...recipe, lookIntensity: 100 } : recipe;
          const [nr, ng, nb] = computeFilmPixelTransform(data[idx], data[idx + 1], data[idx + 2], x / w, v, fullStrengthRecipe, stockSpec, seed, false);
          data[idx] = nr;
          data[idx + 1] = ng;
          data[idx + 2] = nb;
        }
      }
      cpuCtx.putImageData(imgData, 0, 0);
      ctx.drawImage(cpuFallbackScratch, 0, 0);
    } else {
      ctx.drawImage(effectiveSource, (effSrcW - cropWidth) / 2, (effSrcH - cropHeight) / 2, cropWidth, cropHeight, 0, 0, w, h);
    }
  } else {
    ctx.drawImage(effectiveSource, (effSrcW - cropWidth) / 2, (effSrcH - cropHeight) / 2, cropWidth, cropHeight, 0, 0, w, h);
  }
  if (!showOriginal) finishFrame(recipe.optics);
  } finally {
    for (const c of ownedPrepCanvases) {
      c.width = 0;
      c.height = 0;
    }
    if (renderPixelArea > HIGH_RES_SCRATCH_PIXEL_THRESHOLD) {
      shrinkV3Fbos(v3Scratch);
      shrinkCanvasIfOversized(filmScratch);
      shrinkCanvasIfOversized(v3Scratch);
      shrinkCanvasIfOversized(printInput);
      shrinkCanvasIfOversized(maskInput);
      shrinkCanvasIfOversized(cpuFallbackScratch);
    }
  }
}

export async function renderRecipePreviewToDataUrl(
  sourceDataUrl: string,
  recipe: RecipeValues,
  options: RenderFilmOptions = {},
): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const canvas = document.createElement("canvas");
      const maxW = options.targetWidth ?? Math.min(960, img.naturalWidth || 720);
      const ratio = (img.naturalHeight || 960) / (img.naturalWidth || 720);
      const maxH = options.targetHeight ?? Math.round(maxW * ratio);
      renderFilmFrameToCanvas(canvas, img, recipe, {
        ...options,
        targetWidth: maxW,
        targetHeight: maxH,
      });
      resolve(canvas.toDataURL("image/jpeg", 0.92));
    };
    img.onerror = () => resolve(sourceDataUrl);
    img.src = sourceDataUrl;
  });
}

export const STANDARD_PHOTO_EXPORT_EDGE = 4032;
export const FALLBACK_EXPORT_MAX_PIXELS = 12_600_000;

export function computeFallbackExportMaxEdge(
  w: number,
  h: number,
  quality: "standard" | "high",
): number | undefined {
  if (quality === "standard") return STANDARD_PHOTO_EXPORT_EDGE;
  const pixels = w * h;
  if (w <= 0 || h <= 0 || pixels <= FALLBACK_EXPORT_MAX_PIXELS) return undefined;
  return Math.floor(Math.max(w, h) * Math.sqrt(FALLBACK_EXPORT_MAX_PIXELS / pixels));
}

export async function resolveRawFallbackExportUrl(
  photo: {
    id?: string;
    rawFileUri?: string;
    rawCaptureGeometry?: {
      crop?: { x: number; y: number; width: number; height: number };
      rotation: number;
      mirror: boolean;
    };
    recipe: RecipeValues;
  },
  maxEdge: number,
): Promise<string | undefined> {
  if (!photo.rawFileUri || !hasNonNeutralRawDevelop(photo.recipe.raw) || !isNativeIosCameraSupported()) {
    return undefined;
  }
  try {
    const res = await renderRawDevelop({
      rawFileUri: photo.rawFileUri,
      exposure: photo.recipe.raw?.exposure ?? 0,
      highlights: photo.recipe.raw?.highlights ?? 0,
      shadows: photo.recipe.raw?.shadows ?? 0,
      noise: photo.recipe.raw?.noise ?? 0,
      captureCrop: photo.rawCaptureGeometry?.crop,
      captureRotation: photo.rawCaptureGeometry?.rotation ?? 0,
      captureMirror: photo.rawCaptureGeometry?.mirror ?? false,
      maxEdge,
      outputName: `${photo.id || "fallback"}-export`,
    });
    return res.webPath || undefined;
  } catch {
    return undefined;
  }
}

export async function loadExportSourceImage(
  photo: {
    originalDataUrl: string;
    masterFileUri?: string;
    photoFileUri?: string;
  },
  sourceOverrideUrl?: string,
): Promise<HTMLImageElement> {
  if (sourceOverrideUrl) {
    try {
      const overrideImg = new Image();
      overrideImg.crossOrigin = "anonymous";
      overrideImg.src = sourceOverrideUrl;
      await overrideImg.decode();
      return overrideImg;
    } catch {
      // Fall through to master/preview source if the RAW developed sidecar fails to decode.
    }
  }
  if (isNativeIosCameraSupported()) {
    const masterUri = photo.masterFileUri || photo.photoFileUri;
    if (masterUri) {
      const resolved = resolveNativeFileSrc(masterUri);
      if (resolved) {
        try {
          const masterImg = new Image();
          masterImg.crossOrigin = "anonymous";
          masterImg.src = resolved;
          await masterImg.decode();
          return masterImg;
        } catch {
          // Fall back to preview sidecar if master codec (e.g. HEIC on older WKWebView) cannot decode.
        }
      }
    }
  }
  const image = new Image();
  image.src = photo.originalDataUrl;
  await image.decode();
  return image;
}

export async function renderPhotoForExport(
  photo: {
    id?: string;
    originalDataUrl: string;
    masterFileUri?: string;
    photoFileUri?: string;
    rawFileUri?: string;
    rawCaptureGeometry?: {
      crop?: { x: number; y: number; width: number; height: number };
      rotation: number;
      mirror: boolean;
    };
    subjectMaskDataUrl?: string;
    recipe: RecipeValues;
    createdAt: string;
  },
  quality: "standard" | "high",
  format: "heic" | "jpeg" | "png" = "jpeg",
) {
  const rawOverrideUrl = await resolveRawFallbackExportUrl(
    photo,
    quality === "standard" ? STANDARD_PHOTO_EXPORT_EDGE : 8192,
  );
  const [image, subjectMask] = await Promise.all([
    loadExportSourceImage(photo, rawOverrideUrl),
    loadSubjectMaskImage(photo.subjectMaskDataUrl),
  ]);
  const maxEdge = isNativeIosCameraSupported()
    ? computeFallbackExportMaxEdge(image.naturalWidth, image.naturalHeight, quality)
    : quality === "standard"
      ? STANDARD_PHOTO_EXPORT_EDGE
      : undefined;
  const canvas = document.createElement("canvas");
  renderFilmFrameToCanvas(canvas, image, photo.recipe, {
    originalResolution: true,
    maxEdge,
    dateText: formatFilmDateStamp(photo.createdAt, photo.recipe.dateStyle),
    subjectMask,
  });
  if (format === "png") {
    const png = canvas.toDataURL("image/png");
    if (!png.startsWith("data:image/png;base64,")) {
      throw new Error("This image is too large to export on this device.");
    }
    return png;
  }
  const jpeg = canvas.toDataURL("image/jpeg", quality === "high" ? 0.97 : 0.95);
  if (!jpeg.startsWith("data:image/jpeg;base64,")) throw new Error("This image is too large to export on this device.");
  return jpeg;
}

const nativePreviewLookCache = new Map<string, { key: string; cubeBase64: string; vignette: number }>();

export function bakeNativePreviewLook(
  recipe: RecipeValues,
  options?: { includeTonePad?: boolean },
): {
  key: string;
  cubeBase64: string;
  vignette: number;
} {
  const includeTonePad = options?.includeTonePad !== false;
  const tpKey = includeTonePad ? tonePadCacheKey(recipe.tonePad) : "";
  const hasCustomLut = Boolean(recipe.customLutData);
  const linear = recipe.base === "original" && !recipe.tone && !recipe.mood && !hasCustomLut;
  const toneMix = recipe.dualMix !== undefined ? clamp01(recipe.dualMix / 100) : 1;
  const baseStock = recipe.base === "original" ? neutralStock : getFilmStock(recipe.stock);
  const stockSpec = applyFilmTone(
    applyFilmMood(baseStock, recipe.mood, toneMix),
    recipe.tone,
    toneMix,
  );
  const vignette =
    typeof recipe.vignette === "number"
      ? clamp01(recipe.vignette / 100)
      : linear
        ? 0
        : (stockSpec.vignette ?? 0.22);

  const customLutTag = recipe.customLutData
    ? `${recipe.customLutData.length}:${recipe.customLutData.slice(0, 32)}`
    : "";
  const key = [
    recipe.stock,
    recipe.base ?? "stock",
    recipe.mood ?? "",
    recipe.tone ?? "",
    recipe.color,
    recipe.dualMix ?? 100,
    recipe.lookIntensity ?? 100,
    recipe.light,
    recipe.temp ?? 50,
    recipe.tint ?? 50,
    recipe.contrast ?? 50,
    recipe.highlights ?? 50,
    recipe.shadows ?? 50,
    recipe.vibrance ?? 0,
    recipe.fade,
    tpKey,
    customLutTag,
    vignette.toFixed(4),
  ].join("|");

  const cached = nativePreviewLookCache.get(key);
  if (cached) return cached;

  const custom = recipe.customLutData ? decodeCustomLut(recipe.customLutData) : undefined;
  const floatLut = custom?.floatLut ?? (!linear ? getV3PrintLutFloat(recipe, stockSpec, V3_LUT_SIZE) : undefined);
  const floatLutSize = custom ? custom.size : V3_LUT_SIZE;

  const exposure = (recipe.light - 50) / 46;
  const whitePoint = Math.max(1, 2 ** Math.max(0, exposure));
  const temp = ((recipe.temp ?? 50) - 50) / 50;
  const tint = ((recipe.tint ?? 50) - 50) / 50;
  const expGain = 2 ** exposure;
  const rGain = expGain * 2 ** (temp * 0.36 + tint * 0.12);
  const gGain = expGain * 2 ** (-tint * 0.20);
  const bGain = expGain * 2 ** (-temp * 0.38 + tint * 0.12);
  const shadows = ((recipe.shadows ?? 50) - 50) / 50;
  const highlights = ((recipe.highlights ?? 50) - 50) / 50;
  const hasHS = Math.abs(shadows) > 0.001 || Math.abs(highlights) > 0.001;
  const punch = stockSpec.agxPunch ?? 0.34;
  const userSat = ((recipe.color - 50) / 50) * 0.48;
  const hasSat = Math.abs(userSat) > 0.001;
  const vib = clamp01((recipe.vibrance ?? 0) / 100) * 0.6;
  const hasVib = vib > 0.001;
  const userContrast = ((recipe.contrast ?? 50) - 50) / 50;
  const hasContrast = Math.abs(userContrast) > 0.001;
  const contrastAmt = userContrast * 0.9;
  const fade = clamp01(recipe.fade / 100) * 0.17;
  const hasFade = fade > 0.001;
  const hasCustomGrade = hasCustomColorGrade(recipe);
  const lookMix = typeof recipe.lookIntensity === "number" ? clamp01(recipe.lookIntensity / 100) : 1;

  const size = 33;
  const last = size - 1;
  const cube = new Uint8Array(size ** 3 * 4);
  const sampled = [0, 0, 0];

  for (let b = 0; b <= last; b++) {
    const lb0 = srgbToLinearChannel(b / last) * bGain;
    for (let g = 0; g <= last; g++) {
      const lg0 = srgbToLinearChannel(g / last) * gGain;
      for (let r = 0; r <= last; r++) {
        let lr = srgbToLinearChannel(r / last) * rGain;
        let lg = lg0;
        let lb = lb0;
        if (hasHS) {
          const lum = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
          const shadowMask = (1 - clamp01(lum)) ** 3.0;
          const hiT = clamp01((lum - 0.32) / 0.68);
          const highMask = hiT * hiT * (3 - 2 * hiT);
          const hsGain = 2 ** (shadows * 0.55 * shadowMask + highlights * 0.9 * highMask);
          lr *= hsGain;
          lg *= hsGain;
          lb *= hsGain;
        }
        let [sr, sg, sb] = !linear
          ? agxToneMapRGB(lr, lg, lb, punch, whitePoint)
          : [linearToSrgbChannel(lr), linearToSrgbChannel(lg), linearToSrgbChannel(lb)];

        if (!linear && floatLut) {
          samplePrintLutFloat(floatLut, floatLutSize, sr, sg, sb, sampled);
          sr = sampled[0];
          sg = sampled[1];
          sb = sampled[2];
        }

        if (hasCustomGrade) {
          const [gr, gg, gb] = applyColorGradeRgb(sr, sg, sb, recipe.hsl, recipe.splitTone, recipe.curve);
          sr = gr;
          sg = gg;
          sb = gb;
        }

        if (hasSat) {
          const sL = 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;
          sr = clamp01(sL + (sr - sL) * (1 + userSat));
          sg = clamp01(sL + (sg - sL) * (1 + userSat));
          sb = clamp01(sL + (sb - sL) * (1 + userSat));
        }

        if (hasVib) {
          const l = 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;
          const ch = Math.max(sr, sg, sb) - Math.min(sr, sg, sb);
          const st = clamp01(ch / 0.5);
          const smoothCh = st * st * (3 - 2 * st);
          const amt = vib * (1 - smoothCh) * (1 - 0.6 * skinHueWeightCPU(sr, sg, sb));
          sr = clamp01(l + (sr - l) * (1 + amt));
          sg = clamp01(l + (sg - l) * (1 + amt));
          sb = clamp01(l + (sb - l) * (1 + amt));
        }

        if (hasContrast) {
          sr = clamp01(sr + contrastAmt * (sr - 0.5) * (1 - Math.abs(2 * sr - 1)));
          sg = clamp01(sg + contrastAmt * (sg - 0.5) * (1 - Math.abs(2 * sg - 1)));
          sb = clamp01(sb + contrastAmt * (sb - 0.5) * (1 - Math.abs(2 * sb - 1)));
        }

        if (hasFade) {
          sr = clamp01(sr + fade * (1 - sr) ** 2);
          sg = clamp01(sg + fade * (1 - sg) ** 2);
          sb = clamp01(sb + fade * (1 - sb) ** 2);
        }

        if (lookMix < 0.999) {
          const or = r / last;
          const og = g / last;
          const ob = b / last;
          sr = or + (sr - or) * lookMix;
          sg = og + (sg - og) * lookMix;
          sb = ob + (sb - ob) * lookMix;
        }

        if (tpKey && hasNonNeutralTonePad(recipe.tonePad)) {
          const [tr, tg, tb] = applyTonePadRgb(sr, sg, sb, recipe.tonePad);
          sr = tr;
          sg = tg;
          sb = tb;
        }

        const at = ((g * size + b) * size + r) * 4;
        cube[at] = clamp255(sr * 255);
        cube[at + 1] = clamp255(sg * 255);
        cube[at + 2] = clamp255(sb * 255);
        cube[at + 3] = 255;
      }
    }
  }

  let bin = "";
  for (let i = 0; i < cube.length; i += 4096) {
    bin += String.fromCharCode(...cube.subarray(i, Math.min(cube.length, i + 4096)));
  }
  const result = { key, cubeBase64: btoa(bin), vignette };
  if (nativePreviewLookCache.size >= 8) {
    const oldest = nativePreviewLookCache.keys().next().value;
    if (oldest !== undefined) nativePreviewLookCache.delete(oldest);
  }
  nativePreviewLookCache.set(key, result);
  return result;
}

export interface PureOriginalCheckOptions {
  crop?: { x: number; y: number; width: number; height: number } | null;
  straighten?: number;
  rotation?: number;
  mirror?: boolean;
}

export interface V3FinishParams {
  frameRect: [number, number, number, number];
  vignette: number;
  ca: number;
  cornerSoftness: number;
  preGrainSoften: number;
  detail: number;
  skinFinish: number;
  halation: number;
  bloom: number;
  grain: number;
  grainSize: number;
  colorGrain: number;
  mono: boolean;
  ccdMode: boolean;
  flashFired: boolean;
  flashFalloffEV: number;
  leakMode: number;
  leakStrength: number;
  flareMode: number;
  flareStrength: number;
  lensMode: number;
  lensStrength: number;
  smartLocalContrast: number;
  clarity: number;
  opticalToe?: number;
  proToneStrength?: number;
  wideColor: boolean;
  seed: number;
}

export interface ComputeV3FinishOptions {
  width: number;
  height: number;
  seed?: number;
  opticsFrame?: OpticsFrame;
  stockSpec?: FilmStockSpec;
  linear?: boolean;
  lookIntensity?: number;
  autoToneDetail?: number;
  wideColor?: boolean;
}

/**
 * Single source of truth for Engine v3/v4/v5 composite finish parameters shared between
 * WebGL2 `renderFilmFrameToCanvas` and native iOS Still V3 Metal export (`bakeNativeExportPayload`).
 */
export function computeV3FinishParams(
  recipe: RecipeValues,
  opts: ComputeV3FinishOptions,
): V3FinishParams {
  const hasCustomLut = Boolean(recipe.customLutData);
  const linear =
    opts.linear ?? (recipe.base === "original" && !recipe.tone && !recipe.mood && !hasCustomLut);
  const toneMix = recipe.dualMix !== undefined ? clamp01(recipe.dualMix / 100) : 1;
  const stockSpec =
    opts.stockSpec ??
    applyFilmTone(
      applyFilmMood(recipe.base === "original" ? neutralStock : getFilmStock(recipe.stock), recipe.mood, toneMix),
      recipe.tone,
      toneMix,
    );
  const rawLookStrength =
    typeof recipe.lookIntensity === "number"
      ? recipe.lookIntensity
      : typeof (recipe as { lookStrength?: number }).lookStrength === "number"
        ? (recipe as { lookStrength?: number }).lookStrength!
        : 100;
  const lookIntensity = opts.lookIntensity ?? clamp01(rawLookStrength / 100);
  const autoToneActive = Boolean(recipe.autoTone) && recipe.autoToneEnabled !== false;
  const autoToneDetail = opts.autoToneDetail ?? (autoToneActive ? (recipe.autoTone?.detail ?? 0) : 0);

  const w = Math.max(1, opts.width);
  const h = Math.max(1, opts.height);
  const frameRect: [number, number, number, number] = opts.opticsFrame
    ? [
        opts.opticsFrame.x / w,
        opts.opticsFrame.y / h,
        opts.opticsFrame.width / w,
        opts.opticsFrame.height / h,
      ]
    : [0, 0, 1, 1];

  const opticsAlpha = clamp01((recipe.opticsIntensity ?? DEFAULT_OPTICS_INTENSITY) / 100);
  const leakMode = mapLeakIdToGpuMode(recipe.optics?.leak);
  const flareMode = mapFlareIdToGpuMode(recipe.optics?.flare);
  const lensMode = mapLensIdToGpuMode(recipe.optics?.lens);

  const halation = resolveV3EffectiveHalation(
    (typeof recipe.halation === "number" ? clamp01(recipe.halation / 100) : linear ? 0 : stockSpec.halation) *
      lookIntensity,
  );
  const bloom =
    (typeof recipe.bloom === "number" ? clamp01(recipe.bloom / 100) : linear ? 0 : (stockSpec.bloom ?? 0.14)) *
    lookIntensity;
  const ca =
    (typeof recipe.chromaticAberration === "number"
      ? clamp01(recipe.chromaticAberration / 100)
      : linear
        ? 0
        : (stockSpec.chromaticAberration ?? 0.10)) * lookIntensity;
  const vignette =
    (typeof recipe.vignette === "number" ? clamp01(recipe.vignette / 100) : linear ? 0 : (stockSpec.vignette ?? 0.22)) *
    lookIntensity;
  const grain = clamp01((recipe.grain ?? 0) / 100) * lookIntensity;
  const grainSize =
    recipe.grainSize !== undefined ? 0.50 + (recipe.grainSize / 100) * 1.35 : stockSpec.grainSize;

  const isCcdStock = !linear && stockSpec.id === "ccd-200";
  const cornerSoftness = linear
    ? 0
    : stockSpec.id === "inst-c"
      ? 0.36 * lookIntensity
      : stockSpec.id === "flash-35"
        ? 0.32 * lookIntensity
        : stockSpec.id === "tokyo-neg"
          ? 0.22 * lookIntensity
          : 0;
  const userSharpen = clamp01((recipe.sharpen ?? 0) / 100);
  const preGrainSoften =
    !linear && !isCcdStock && grain > 0.04
      ? clamp01((0.78 - userSharpen * 0.7) * lookIntensity)
      : 0;
  const at = autoToneActive ? recipe.autoTone : undefined;
  const useSmartAuto = Boolean(at && at.version === 2 && !recipe.flashFired);
  const smartScale = getSmartLightScale(stockSpec);
  const rawSmartEv = useSmartAuto ? (at?.smartEv ?? 0) : 0;
  const smartEvVal = rawSmartEv > 0 ? Math.min(rawSmartEv, getSmartEvCap(stockSpec)) : rawSmartEv;
  const smartShadowVal = useSmartAuto ? (at?.smartShadow ?? 0) * smartScale : 0;
  const smartHighlightVal = useSmartAuto ? (at?.smartHighlight ?? 0) : 0;
  const hasSmartTone =
    useSmartAuto &&
    (Math.abs(smartEvVal) > 0.0005 || smartShadowVal > 0.0005 || Math.abs(smartHighlightVal) > 0.0005);
  const smartLocalContrast = hasSmartTone ? (at?.localContrast ?? 0) * smartScale : 0;
  const clarity = clamp01((recipe.clarity ?? 0) / 100) * 0.6;
  const opticalToe = linear ? (hasSmartTone ? 0.65 : 0.35) : 0.25;
  const proToneStrength = linear ? 0.45 : 0.0;

  return {
    frameRect,
    vignette,
    ca,
    cornerSoftness,
    preGrainSoften,
    detail: autoToneDetail + (linear ? 0 : (stockSpec.detail ?? 0)) + userSharpen * 0.5,
    skinFinish: clamp01((recipe.skinFinish ?? 0) / 100),
    halation,
    bloom,
    grain,
    grainSize,
    colorGrain: stockSpec.monochrome ? 0 : (stockSpec.colorGrain ?? 0.14),
    mono: Boolean(stockSpec.monochrome),
    ccdMode: isCcdStock,
    flashFired: Boolean(recipe.flashFired),
    flashFalloffEV: stockSpec.id === "flash-35" ? XENON_COMPACT_FALLOFF_EV : XENON_DEFAULT_FALLOFF_EV,
    leakMode,
    leakStrength: leakMode > 0 ? opticsAlpha : 0,
    flareMode,
    flareStrength: flareMode > 0 ? opticsAlpha : 0,
    lensMode,
    lensStrength: lensMode > 0 ? opticsAlpha : 0,
    smartLocalContrast,
    clarity,
    opticalToe,
    proToneStrength,
    wideColor: opts.wideColor ?? wideColorGamutEnabled,
    seed: opts.seed ?? recipe.opticsSeed ?? 73,
  };
}

export interface NativeExportPayloadOptions {
  stampDate?: Date | string;
  crop?: { x: number; y: number; width: number; height: number } | null;
  rotation?: number;
  mirror?: boolean;
  seed?: number;
  hdrFilm?: boolean;
  wideColor?: boolean;
}

export interface NativeExportPayload {
  isOriginalPassThrough: boolean;
  stockName?: string;
  crop?: { x: number; y: number; width: number; height: number };
  rotation?: number;
  mirror?: boolean;
  lutDimension?: number;
  lutFloat32Base64?: string;
  halation: number;
  bloom: number;
  grain: number;
  vignette: number;
  preGrainSoften: number;
  organicClarity?: number;
  sharpenDetail?: number;
  grainSizeRatio?: number;
  smartLight?: boolean;
  smartLightScale?: number;
  flashFired?: boolean;
  gainMapScale: number;
  dateStampText?: string;
  dateStampColor?: string;
  dateStampPosition?: string;
  dateStampStyle?: string;
  finish?: V3FinishParams;
  raw?: {
    exposure: number;
    highlights: number;
    shadows: number;
    noise: number;
  };
  depth?: {
    aperture: number;
    focusX: number;
    focusY: number;
  };
}

function encodeBytesToBase64(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const step = 8192;
  for (let i = 0; i < bytes.length; i += step) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + step))));
  }
  return btoa(chunks.join(""));
}

function hasAnyOpticsOverlay(optics?: FilmOptics): boolean {
  return Boolean(optics && (optics.leak || optics.flare || optics.lens || optics.patina));
}

function isRecipeAutoToneActive(recipe: RecipeValues): boolean {
  return recipe.autoToneEnabled === true || (Boolean(recipe.autoTone) && recipe.autoToneEnabled !== false);
}

function isNonFullNormalizedCrop(crop?: { x: number; y: number; width: number; height: number } | null): boolean {
  if (!crop) return false;
  return crop.x > 0.001 || crop.y > 0.001 || crop.width < 0.999 || crop.height < 0.999;
}

export function hasNonNeutralRawDevelop(raw?: RecipeValues["raw"]): boolean {
  if (!raw) return false;
  return (
    Math.abs(raw.exposure ?? 0) > 0.001 ||
    (raw.highlights ?? 0) > 0.5 ||
    (raw.shadows ?? 0) > 0.5 ||
    (raw.noise ?? 0) > 0.5
  );
}

export function hasNonNeutralDepthBokeh(depth?: RecipeValues["depth"]): boolean {
  if (!depth) return false;
  return typeof depth.aperture === "number" && depth.aperture < 15.8;
}

function hasNonNeutralColorOrEffects(recipe: RecipeValues): boolean {
  if (hasNonNeutralRawDevelop(recipe.raw)) return true;
  if (hasNonNeutralDepthBokeh(recipe.depth)) return true;
  if (hasNonNeutralTonePad(recipe.tonePad)) return true;
  if (recipe.base !== "original") return true;
  if (recipe.mood || recipe.tone || recipe.customLutData) return true;
  if (hasAnyOpticsOverlay(recipe.optics)) return true;
  if (isRecipeAutoToneActive(recipe)) return true;
  if (Math.abs((recipe.light ?? 50) - 50) > 0.001) return true;
  if (Math.abs((recipe.color ?? 50) - 50) > 0.001) return true;
  if ((recipe.grain ?? 0) > 0.001) return true;
  if ((recipe.fade ?? 0) > 0.001) return true;
  if (recipe.temp !== undefined && Math.abs(recipe.temp - 50) > 0.001) return true;
  if (recipe.tint !== undefined && Math.abs(recipe.tint - 50) > 0.001) return true;
  if (recipe.contrast !== undefined && Math.abs(recipe.contrast - 50) > 0.001) return true;
  if (recipe.highlights !== undefined && Math.abs(recipe.highlights - 50) > 0.001) return true;
  if (recipe.shadows !== undefined && Math.abs(recipe.shadows - 50) > 0.001) return true;
  if (recipe.halation !== undefined && recipe.halation > 0.001) return true;
  if (recipe.bloom !== undefined && recipe.bloom > 0.001) return true;
  if (recipe.chromaticAberration !== undefined && recipe.chromaticAberration > 0.001) return true;
  if (recipe.vignette !== undefined && recipe.vignette > 0.001) return true;
  if (recipe.vibrance !== undefined && recipe.vibrance > 0.001) return true;
  if (recipe.sharpen !== undefined && recipe.sharpen > 0.001) return true;
  if (recipe.clarity !== undefined && recipe.clarity > 0.5) return true;
  if (recipe.skinFinish !== undefined && recipe.skinFinish > 0.001) return true;
  if (hasCustomColorGrade(recipe)) return true;
  return false;
}

const gradedFloatLutCache = new Map<string, Float32Array>();

function getGradedFloatLut(
  recipe: RecipeValues,
  stockSpec: FilmStockSpec,
  linear: boolean,
  custom?: { floatLut: Float32Array; size: number },
): Float32Array | undefined {
  const gradeKey = colorGradeCacheKey(recipe.hsl, recipe.splitTone, recipe.curve);
  const tpKey = tonePadCacheKey(recipe.tonePad);
  const combinedGradeKey = [gradeKey, tpKey].filter(Boolean).join("|");
  if (!combinedGradeKey) return undefined;
  const key = [
    linear ? "orig" : stockSpec.id,
    recipe.mood ?? "",
    recipe.tone ?? "",
    recipe.dualMix ?? 100,
    custom ? `c:${recipe.customLutName ?? "lut"}:${custom.size}` : "std",
    combinedGradeKey,
  ].join("|");
  const cached = gradedFloatLutCache.get(key);
  if (cached) return cached;

  const size = V3_LUT_SIZE;
  const baseFloat = custom?.floatLut ?? (!linear ? getV3PrintLutFloat(recipe, stockSpec, size) : undefined);
  const baseSize = custom ? custom.size : size;
  const out = new Float32Array(size * size * size * 4);
  const last = size - 1;
  const tmp = [0, 0, 0];

  for (let b = 0; b <= last; b++) {
    const bn = b / last;
    for (let g = 0; g <= last; g++) {
      const gn = g / last;
      for (let r = 0; r <= last; r++) {
        const rn = r / last;
        let sr = rn;
        let sg = gn;
        let sb = bn;
        if (baseFloat) {
          if (baseSize === size) {
            const idx = ((b * size + g) * size + r) * 4;
            sr = baseFloat[idx];
            sg = baseFloat[idx + 1];
            sb = baseFloat[idx + 2];
          } else {
            samplePrintLutFloat(baseFloat, baseSize, rn, gn, bn, tmp);
            sr = tmp[0];
            sg = tmp[1];
            sb = tmp[2];
          }
        }
        const [gr, gg, gb] = gradeKey
          ? applyColorGradeRgb(sr, sg, sb, recipe.hsl, recipe.splitTone, recipe.curve)
          : [sr, sg, sb];
        const [tr, tg, tb] = tpKey ? applyTonePadRgb(gr, gg, gb, recipe.tonePad) : [gr, gg, gb];
        const at = ((b * size + g) * size + r) * 4;
        out[at] = tr;
        out[at + 1] = tg;
        out[at + 2] = tb;
        out[at + 3] = 1.0;
      }
    }
  }
  if (gradedFloatLutCache.size >= 16) {
    gradedFloatLutCache.delete(gradedFloatLutCache.keys().next().value!);
  }
  gradedFloatLutCache.set(key, out);
  return out;
}

function hasNonIdentityGeometry(recipe: RecipeValues, options?: PureOriginalCheckOptions): boolean {
  if (getFilmCropRatio(recipe.crop?.aspect)) return true;
  if (recipe.crop?.rect && !isFullCropRect(recipe.crop.rect)) return true;
  if (Math.abs(recipe.crop?.angle ?? 0) > 0.05) return true;
  if (recipe.crop?.rotation && (((recipe.crop.rotation % 360) + 360) % 360) !== 0) return true;
  if (recipe.crop?.flipX) return true;
  if (isNonFullNormalizedCrop(options?.crop)) return true;
  if (Math.abs(options?.straighten ?? 0) > 0.05) return true;
  if (options?.rotation !== undefined && Math.abs((((options.rotation % 360) + 360) % 360)) > 0.05) return true;
  if (options?.mirror) return true;
  return false;
}

/**
 * Returns `true` ONLY when the recipe is a 100% unmodified `"original"` photo with
 * no stock/mood/tone/LUT, no optics, no date stamp, neutral sliders, no Smart Light AutoTone,
 * and no crop/straighten/rotation/mirror — eligible for zero-reencode bit-for-bit pass-through.
 */
export function isPureOriginalRecipe(
  recipe: RecipeValues,
  options?: PureOriginalCheckOptions,
): boolean {
  if (recipe.dateStamp) return false;
  if (hasNonNeutralColorOrEffects(recipe)) return false;
  if (hasNonIdentityGeometry(recipe, options)) return false;
  return true;
}

/**
 * Returns `true` when the recipe can be rendered natively by iOS 16-bit Metal `exportPhotoNative`
 * (preserving 12/24/48MP resolution, Display P3, EXIF/MakerApple, and Apple HDR Gain Map).
 * Web-only light leak / optical flare / lens / patina overlays fall back cleanly to WebGL2 export.
 */
export function canUseNativePhotoExport(
  recipe: RecipeValues,
  _options?: { hasSubjectMask?: boolean; quality?: "standard" | "high" },
): boolean {
  const optics = recipe.optics;
  if (!optics) return true;
  // Patina overlays remain Canvas2D-only; GPU leaks/flares/lenses run natively in Still V3 Metal.
  if (optics.patina) return false;
  if (optics.leak && mapLeakIdToGpuMode(optics.leak) === 0) return false;
  if (optics.flare && mapFlareIdToGpuMode(optics.flare) === 0) return false;
  if (optics.lens && mapLensIdToGpuMode(optics.lens) === 0) return false;
  return true;
}

/**
 * Builds the 16-bit/Float32 native iOS Metal export payload for `TrouvailleCamera.exportPhotoNative`.
 * - Pure Original (or Original with only geometry/date stamp): omits LUT, zeroes film effects, preserves 1.0 HDR Gain Map.
 * - Graded / Film Stocks: evaluates the full color grade (stock Film Lab + mood + tone + custom .cube LUT + sliders + AutoTone + lookStrength)
 *   across a 33^3 Float32 RGBA cube in r-fastest `((b * 33 + g) * 33 + r) * 4` layout with zero 8-bit quantization.
 */
export function bakeNativeExportPayload(
  recipe: RecipeValues,
  options?: NativeExportPayloadOptions,
): NativeExportPayload {
  let effectiveCrop: { x: number; y: number; width: number; height: number } | undefined;
  if (options?.crop !== undefined) {
    if (options.crop && isNonFullNormalizedCrop(options.crop)) {
      effectiveCrop = options.crop;
    }
  } else if (recipe.crop?.rect && !isFullCropRect(recipe.crop.rect)) {
    const nr = normalizeCropRect(recipe.crop.rect);
    effectiveCrop = { x: nr.x, y: nr.y, width: nr.w, height: nr.h };
  }

  const rawRotation =
    typeof options?.rotation === "number"
      ? options.rotation
      : (recipe.crop?.rotation ?? 0) + (recipe.crop?.angle ?? 0);
  const normMod = ((rawRotation % 360) + 360) % 360;
  const hasRotation = Math.abs(normMod) > 0.05 && Math.abs(normMod - 360) > 0.05;
  const effectiveMirror = typeof options?.mirror === "boolean" ? options.mirror : Boolean(recipe.crop?.flipX);

  const isOriginalPassThrough = isPureOriginalRecipe(recipe, {
    crop: effectiveCrop ?? null,
    rotation: hasRotation ? rawRotation : 0,
    mirror: effectiveMirror,
  });

  const stockName = recipe.base === "original" ? undefined : getFilmStock(recipe.stock).name;

  let dateStampText: string | undefined;
  let dateStampColor: string | undefined;
  let dateStampPosition: string | undefined;
  let dateStampStyle: string | undefined;
  if (recipe.dateStamp) {
    const stampIso =
      options?.stampDate instanceof Date
        ? options.stampDate.toISOString()
        : typeof options?.stampDate === "string"
          ? options.stampDate
          : new Date().toISOString();
    dateStampText = formatFilmDateStamp(stampIso, recipe.dateStyle);
    dateStampColor = recipe.dateColor ?? (recipe.dateStyle === "dot" ? "amber" : "white");
    dateStampPosition = recipe.datePosition ?? "bottom-right";
    dateStampStyle = recipe.dateStyle ?? "classic";
  }

  if (isOriginalPassThrough || !hasNonNeutralColorOrEffects(recipe)) {
    return {
      isOriginalPassThrough,
      stockName: undefined,
      ...(effectiveCrop ? { crop: effectiveCrop } : {}),
      ...(hasRotation ? { rotation: rawRotation } : {}),
      ...(effectiveMirror ? { mirror: true } : {}),
      lutFloat32Base64: undefined,
      halation: 0,
      bloom: 0,
      grain: 0,
      vignette: 0,
      preGrainSoften: 0,
      organicClarity: 0,
      sharpenDetail: 0,
      grainSizeRatio: 1,
      smartLight: false,
      gainMapScale: 1.0,
      ...(dateStampText
        ? { dateStampText, dateStampColor, dateStampPosition, dateStampStyle }
        : {}),
    };
  }

  const hasCustomLut = Boolean(recipe.customLutData);
  const linear = recipe.base === "original" && !recipe.tone && !recipe.mood && !hasCustomLut;
  const toneMix = recipe.dualMix !== undefined ? clamp01(recipe.dualMix / 100) : 1;
  const baseStock = recipe.base === "original" ? neutralStock : getFilmStock(recipe.stock);
  const stockSpec = applyFilmTone(
    applyFilmMood(baseStock, recipe.mood, toneMix),
    recipe.tone,
    toneMix,
  );

  const rawLookStrength =
    typeof recipe.lookIntensity === "number"
      ? recipe.lookIntensity
      : typeof (recipe as { lookStrength?: number }).lookStrength === "number"
        ? (recipe as { lookStrength?: number }).lookStrength!
        : 100;
  const lookMix = clamp01(rawLookStrength / 100);

  const halation =
    (typeof recipe.halation === "number" ? clamp01(recipe.halation / 100) : linear ? 0 : stockSpec.halation) * lookMix;
  const bloom =
    (typeof recipe.bloom === "number" ? clamp01(recipe.bloom / 100) : linear ? 0 : (stockSpec.bloom ?? 0.14)) * lookMix;
  const grain = clamp01((recipe.grain ?? 0) / 100) * lookMix;
  const vignette =
    (typeof recipe.vignette === "number" ? clamp01(recipe.vignette / 100) : linear ? 0 : (stockSpec.vignette ?? 0.22)) * lookMix;

  const isCcdStock = !linear && stockSpec.id === "ccd-200";
  const userSharpen = clamp01((recipe.sharpen ?? 0) / 100);
  const preGrainSoften =
    !linear && !isCcdStock && grain > 0.005
      ? clamp01((0.78 - userSharpen * 0.7) * lookMix)
      : 0;

  const custom = recipe.customLutData ? decodeCustomLut(recipe.customLutData) : undefined;
  const floatLut = custom?.floatLut ?? (!linear ? getV3PrintLutFloat(recipe, stockSpec, V3_LUT_SIZE) : undefined);
  const floatLutSize = custom ? custom.size : V3_LUT_SIZE;

  const autoToneActive = Boolean(recipe.autoTone) && recipe.autoToneEnabled !== false;
  const at = autoToneActive ? recipe.autoTone : undefined;
  const useSmartAuto = Boolean(at && at.version === 2 && !recipe.flashFired);
  const smartScale = getSmartLightScale(stockSpec);
  const rawSEv = useSmartAuto ? (at?.smartEv ?? 0) : 0;
  const sEv = rawSEv > 0 ? Math.min(rawSEv, getSmartEvCap(stockSpec)) : rawSEv;
  const sSh = useSmartAuto ? (at?.smartShadow ?? 0) * smartScale : 0;
  const sHi = useSmartAuto ? (at?.smartHighlight ?? 0) : 0;
  const hasSmartAuto = useSmartAuto && (Math.abs(sEv) > 0.0005 || sSh > 0.0005 || Math.abs(sHi) > 0.0005);
  const hasManualToneOrColorEdit =
    Math.abs((recipe.light ?? 50) - 50) > 0.001 ||
    Math.abs((recipe.color ?? 50) - 50) > 0.001 ||
    (recipe.temp !== undefined && Math.abs(recipe.temp - 50) > 0.001) ||
    (recipe.tint !== undefined && Math.abs(recipe.tint - 50) > 0.001) ||
    (recipe.contrast !== undefined && Math.abs(recipe.contrast - 50) > 0.001) ||
    (recipe.highlights !== undefined && Math.abs(recipe.highlights - 50) > 0.001) ||
    (recipe.shadows !== undefined && Math.abs(recipe.shadows - 50) > 0.001) ||
    (recipe.fade ?? 0) > 0.001 ||
    hasCustomColorGrade(recipe);
  // Preserve Apple/ISO HDR Gain Map on Original + SmartLight (0.85) or neutral Original (1.0);
  // graded stocks & manual exposure edits stay SDR Display P3 (0) unless opt-in HDR Film (0.6).
  const hasTonePad = hasNonNeutralTonePad(recipe.tonePad);
  const gainMapScale =
    linear && !hasManualToneOrColorEdit
      ? (hasSmartAuto || hasTonePad ? 0.85 : 1.0)
      : (options?.hdrFilm ? 0.6 : 0);
  const autoWbTemp = useSmartAuto && (recipe.temp ?? 50) === 50 ? (at?.wbTemp ?? 0) : 0;
  const autoWbTint = useSmartAuto && (recipe.tint ?? 50) === 50 ? (at?.wbTint ?? 0) : 0;
  const autoCon = useSmartAuto && (recipe.contrast ?? 50) === 50 ? (at?.autoContrast ?? 0) : 0;

  const legacyAtEv = !useSmartAuto ? (at?.ev ?? 0) : 0;
  const legacyAtShadows = !useSmartAuto ? (at?.shadows ?? 0) : 0;
  const legacyAtHighlights = !useSmartAuto ? (at?.highlights ?? 0) : 0;

  const exposure = ((recipe.light ?? 50) - 50) / 46 + legacyAtEv;
  const whitePoint = Math.max(1, 2 ** Math.max(0, exposure + sEv));
  const temp = ((recipe.temp ?? 50) - 50) / 50 + autoWbTemp;
  const tint = ((recipe.tint ?? 50) - 50) / 50 + autoWbTint;
  const expGain = 2 ** exposure;
  const rGain = expGain * 2 ** (temp * 0.36 + tint * 0.12);
  const gGain = expGain * 2 ** (-tint * 0.20);
  const bGain = expGain * 2 ** (-temp * 0.38 + tint * 0.12);
  const shadows = ((recipe.shadows ?? 50) - 50) / 50 + legacyAtShadows;
  const highlights = ((recipe.highlights ?? 50) - 50) / 50 + legacyAtHighlights;
  const hasHS = Math.abs(shadows) > 0.001 || Math.abs(highlights) > 0.001;
  const punch = stockSpec.agxPunch ?? 0.32;
  const userSat = (((recipe.color ?? 50) - 50) / 50) * 0.48;
  const hasSat = Math.abs(userSat) > 0.001;
  const vib = (at?.vibrance ?? 0) + clamp01((recipe.vibrance ?? 0) / 100) * 0.6;
  const hasVib = vib > 0.001;
  const userContrast = ((recipe.contrast ?? 50) - 50) / 50 + autoCon;
  const hasContrast = Math.abs(userContrast) > 0.001;
  const contrastAmt = userContrast * 0.9;
  const fade = clamp01((recipe.fade ?? 0) / 100) * 0.17;
  const hasFade = fade > 0.001;
  const applyFlashGrade = !linear && Boolean(recipe.flashFired);
  const hasCustomGrade = hasCustomColorGrade(recipe);

  const ss = (e0: number, e1: number, x: number) => {
    const t = clamp01((x - e0) / (e1 - e0));
    return t * t * (3 - 2 * t);
  };
  const roll = (ch: number) => (ch <= 0.90 ? ch : 0.90 + (ch - 0.90) / (1 + (ch - 0.90) * 2.2));

  const size = 33;
  const last = size - 1;
  const cube = new Float32Array(size * size * size * 4);
  const sampled = [0, 0, 0];

  for (let b = 0; b <= last; b++) {
    const bNorm = b / last;
    const lbBase = srgbToLinearChannel(bNorm);
    for (let g = 0; g <= last; g++) {
      const gNorm = g / last;
      const lgBase = srgbToLinearChannel(gNorm);
      for (let r = 0; r <= last; r++) {
        const rNorm = r / last;
        let lr = srgbToLinearChannel(rNorm);
        let lg = lgBase;
        let lb = lbBase;

        if (hasSmartAuto) {
          const sLum = Math.max(0.2126 * lr + 0.7152 * lg + 0.0722 * lb, 1e-5);
          const logL = Math.log2(sLum);
          const shW = 1 - ss(-6.4, -1.5, logL);
          const toeGuard = ss(-10.2, -7.2, logL);
          const hiW = ss(-1.4, 0.0, logL);
          const gainEV = sEv + sSh * shW * toeGuard + sHi * hiW;
          const gMul = 2 ** gainEV;
          lr = Math.max(0, lr * gMul);
          lg = Math.max(0, lg * gMul);
          lb = Math.max(0, lb * gMul);

          const liftAmt = clamp01((gainEV - sEv) / 1.6) * shW;
          if (liftAmt > 0.01) {
            const nl = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
            const satKeep = 1 - 0.14 * liftAmt;
            lr = Math.max(0, nl + (lr - nl) * satKeep);
            lg = Math.max(0, nl + (lg - nl) * satKeep);
            lb = Math.max(0, nl + (lb - nl) * satKeep);
          }
          lr = roll(lr);
          lg = roll(lg);
          lb = roll(lb);
        }

        lr *= rGain;
        lg *= gGain;
        lb *= bGain;

        let lum = 0;
        let hsGain = 1;
        if (hasHS || applyFlashGrade) {
          lum = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
        }
        if (hasHS) {
          const shadowMask = (1 - clamp01(lum)) ** 3.0;
          const hiT = clamp01((lum - 0.32) / 0.68);
          const highMask = hiT * hiT * (3 - 2 * hiT);
          hsGain = 2 ** (shadows * 0.55 * shadowMask + highlights * 0.9 * highMask);
          lr *= hsGain;
          lg *= hsGain;
          lb *= hsGain;
        }

        if (applyFlashGrade) {
          const gain = getFlashExposureGain(Math.max(lr, lg, lb), lum * hsGain);
          lr *= gain;
          lg *= gain;
          lb *= gain;
        }

        let [sr, sg, sb] = !linear
          ? agxToneMapRGB(lr, lg, lb, punch, whitePoint)
          : [linearToSrgbChannel(lr), linearToSrgbChannel(lg), linearToSrgbChannel(lb)];

        if (!linear && floatLut) {
          samplePrintLutFloat(floatLut, floatLutSize, sr, sg, sb, sampled);
          sr = sampled[0];
          sg = sampled[1];
          sb = sampled[2];
        }

        if (hasCustomGrade) {
          const [gr, gg, gb] = applyColorGradeRgb(sr, sg, sb, recipe.hsl, recipe.splitTone, recipe.curve);
          sr = gr;
          sg = gg;
          sb = gb;
        }

        if (hasSat) {
          const sL = 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;
          sr = clamp01(sL + (sr - sL) * (1 + userSat));
          sg = clamp01(sL + (sg - sL) * (1 + userSat));
          sb = clamp01(sL + (sb - sL) * (1 + userSat));
        }

        if (hasVib) {
          const l = 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;
          const ch = Math.max(sr, sg, sb) - Math.min(sr, sg, sb);
          const st = clamp01(ch / 0.5);
          const smoothCh = st * st * (3 - 2 * st);
          const amt = vib * (1 - smoothCh) * (1 - 0.6 * skinHueWeightCPU(sr, sg, sb));
          sr = clamp01(l + (sr - l) * (1 + amt));
          sg = clamp01(l + (sg - l) * (1 + amt));
          sb = clamp01(l + (sb - l) * (1 + amt));
        }

        if (hasContrast) {
          sr = clamp01(sr + contrastAmt * (sr - 0.5) * (1 - Math.abs(2 * sr - 1)));
          sg = clamp01(sg + contrastAmt * (sg - 0.5) * (1 - Math.abs(2 * sg - 1)));
          sb = clamp01(sb + contrastAmt * (sb - 0.5) * (1 - Math.abs(2 * sb - 1)));
        }

        if (hasFade) {
          sr = clamp01(sr + fade * (1 - sr) ** 2);
          sg = clamp01(sg + fade * (1 - sg) ** 2);
          sb = clamp01(sb + fade * (1 - sb) ** 2);
        }

        if (applyFlashGrade) {
          const chroma = getFlashHighlightChroma(Math.max(sr, sg, sb));
          const luma = 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;
          sr = clamp01(luma + (sr - luma) * chroma);
          sg = clamp01(luma + (sg - luma) * chroma);
          sb = clamp01(luma + (sb - luma) * chroma);
        }

        if (lookMix < 0.999) {
          sr = rNorm + (sr - rNorm) * lookMix;
          sg = gNorm + (sg - gNorm) * lookMix;
          sb = bNorm + (sb - bNorm) * lookMix;
        }

        if (hasTonePad) {
          const [tr, tg, tb] = applyTonePadRgb(sr, sg, sb, recipe.tonePad);
          sr = tr;
          sg = tg;
          sb = tb;
        }

        // Standard 3D LUT r-fastest layout: ((b * 33 + g) * 33 + r) * 4 in Float32 RGBA
        const atIdx = ((b * size + g) * size + r) * 4;
        cube[atIdx] = clamp01(sr);
        cube[atIdx + 1] = clamp01(sg);
        cube[atIdx + 2] = clamp01(sb);
        cube[atIdx + 3] = 1.0;
      }
    }
  }

  const lutFloat32Base64 = encodeBytesToBase64(new Uint8Array(cube.buffer, cube.byteOffset, cube.byteLength));

  const round3 = (v: number) => Math.round(v * 1000) / 1000;
  const sharpenDetail = round3(userSharpen * 0.5);
  const grainSizeRatio = round3(
    recipe.grainSize !== undefined
      ? (0.50 + (recipe.grainSize / 100) * 1.35) / Math.max(0.4, stockSpec.grainSize)
      : 1,
  );
  const finish = computeV3FinishParams(recipe, {
    width: 1,
    height: 1,
    seed: options?.seed ?? recipe.opticsSeed ?? 73,
    stockSpec,
    linear,
    lookIntensity: lookMix,
    autoToneDetail: at?.detail ?? 0,
    wideColor: options?.wideColor,
  });

  return {
    isOriginalPassThrough: false,
    stockName,
    ...(effectiveCrop ? { crop: effectiveCrop } : {}),
    ...(hasRotation ? { rotation: rawRotation } : {}),
    ...(effectiveMirror ? { mirror: true } : {}),
    lutDimension: size,
    lutFloat32Base64,
    halation,
    bloom,
    grain,
    vignette,
    preGrainSoften,
    organicClarity: linear ? 0 : Math.round((stockSpec.detail ?? 0) * lookMix * 1000) / 1000,
    sharpenDetail,
    grainSizeRatio,
    smartLight: false,
    smartLightScale: smartScale,
    ...(recipe.flashFired ? { flashFired: true } : {}),
    gainMapScale,
    ...(dateStampText
      ? { dateStampText, dateStampColor, dateStampPosition, dateStampStyle }
      : {}),
    ...(hasNonNeutralRawDevelop(recipe.raw)
      ? {
          raw: {
            exposure: recipe.raw!.exposure,
            highlights: recipe.raw!.highlights,
            shadows: recipe.raw!.shadows,
            noise: recipe.raw!.noise,
          },
        }
      : {}),
    ...(hasNonNeutralDepthBokeh(recipe.depth)
      ? {
          depth: {
            aperture: recipe.depth!.aperture,
            focusX: recipe.depth!.focusX ?? 0.5,
            focusY: recipe.depth!.focusY ?? 0.5,
          },
        }
      : {}),
    finish,
  };
}
