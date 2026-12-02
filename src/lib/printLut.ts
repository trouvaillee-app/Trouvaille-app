import type { FilmMoodId, FilmStockSpec, FilmToneId, RecipeValues } from "@/types";
import tableBase64 from "../assets/print-tables.b64?raw";
import { evaluateFilmLab, getFilmLabParams, getMoodLabParams, getToneLabParams } from "./filmLab";
import { float32ToHalfFloat } from "./shaders/glContext";

// DAEDAL's display-referred 17³ CC0 color tables (resampled smoothly to 33³ for Engine v3).
// See docs/camera-rendering-plan.md for sources and license.
const tables = Uint8Array.from(atob(tableBase64.trim()), (char) => char.charCodeAt(0));
const SOURCE_CUBE = 17;
const sourceTableBytes = SOURCE_CUBE ** 3 * 4;

// Map each stock to its base photographic reference table [index, mixWeight]
const printProfiles: Partial<Record<FilmStockSpec["id"], [number, number]>> = {
  "aster-400": [0, 0.58],
  "linen-160": [1, 0.62],
  "velvet-500": [2, 0.72],
  "ember-100": [3, 0.62],
  "moss-250": [4, 0.58],
  "chrome-400": [5, 0.66],
  "dune-200": [6, 0.48],
  "ash-50": [7, 0.58],
  "koda-200": [0, 0.48],
  // Signature v3 stocks
  "jade-800": [2, 0.76], // Wong Kar-wai emerald night tungsten
  "amber-400": [1, 0.54], // Legacy warm portrait
  "flash-35": [0, 0.64], // Punchy direct-flash 35mm compact
  "mist-200": [7, 0.68], // Rainy Japanese street slate-teal
  // Authentic Dazz Cam signature stocks
  "fxn-400": [5, 0.52], // Fuji XN 4th-layer emerald shadow + scarlet pop
  "inst-c": [1, 0.44], // Instax C luminous pastel instant film
  "sunset-400": [3, 0.48], // Dazz CPM35 / Film Pro 400 golden-orange sunset
  "cobalt-200": [7, 0.54], // Dazz FQS / Slide twilight sapphire blue
  "classic-400": [0, 0.50], // Dazz Classic U / D Classic everyday 35mm
  "natsu-400": [1, 0.36],
  "dia-100": [3, 0.56],
  "ccd-200": [6, 0.36],
  "gr-400": [5, 0.46],
};

// Engine v2 stays 17³ (289x17) for exact backward compatibility;
// Engine v3 upgrades to 33³ (1089x33) for smooth sky & skin gradients without banding.
export const CUBE_SIZE = 17;
export const V3_LUT_SIZE = 33;
export const V3_EXPORT_LUT_SIZE = 64;

const cacheV2 = new Map<string, Uint8Array>();
const cacheV3 = new Map<string, Uint8Array>();
const cacheV3Float = new Map<string, Float32Array>();
const cacheV3Half = new Map<string, Uint16Array>();

const clamp = (x: number) => Math.max(0, Math.min(1, x));
const decode = (s: number) => (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4);
const encode = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const axis17 = Array.from({ length: CUBE_SIZE }, (_, i) => decode(i / (CUBE_SIZE - 1)));
const axis33 = Array.from({ length: V3_LUT_SIZE }, (_, i) => decode(i / (V3_LUT_SIZE - 1)));

const mixVal = (a: number, b: number, t: number) => a + (b - a) * t;

function applyStockSpectralCurve(
  stockId: FilmStockSpec["id"],
  graded: number[],
  input: readonly number[],
  lum: number,
  skin: number,
) {
  if (stockId === "aero-400") {
    // Aerochrome Infrared: smooth chlorophyll green remap -> crimson/burgundy while keeping cerulean skies
    const gDom = clamp((input[1] - Math.max(input[0], input[2]) - 0.015) / 0.22);
    const ygDom = clamp((input[1] - input[2] - 0.05) / 0.32) * clamp((input[1] - input[0] + 0.08) / 0.22);
    const irWeight = clamp(Math.max(gDom, ygDom * 0.72) * (1 - skin * 0.72));
    const rOut = mixVal(graded[0], clamp(lum * 1.18 + 0.28 * gDom), irWeight);
    const gOut = mixVal(graded[1], clamp(lum * 0.34), irWeight);
    const bOut = mixVal(graded[2], clamp(lum * 0.42 + 0.06 * gDom), irWeight);

    const blueDom = clamp((input[2] - Math.max(input[0], input[1])) / 0.25);
    const hiNeutral = clamp((lum - 0.55) / 0.45) * (1 - irWeight) * (1 - blueDom);

    graded[0] = rOut - 0.025 * blueDom + 0.028 * hiNeutral;
    graded[1] = gOut + 0.045 * blueDom;
    graded[2] = bOut + 0.055 * blueDom + 0.018 * hiNeutral;
  } else if (stockId === "sirocco-200") {
    // Reverse-emulsion redscale: blue layer attenuated, molten gold highlights, burnt copper midtones
    const l = clamp(0.26 * input[0] + 0.58 * input[1] + 0.16 * input[2]);
    const rsR = clamp(l ** 0.82 * 1.14 + 0.03);
    const rsG = clamp(l ** 1.38 * 0.90);
    const rsB = clamp(l ** 2.35 * 0.36);
    graded[0] = mixVal(graded[0], rsR, 0.82);
    graded[1] = mixVal(graded[1], rsG, 0.82);
    graded[2] = mixVal(graded[2], rsB, 0.82);
  } else if (stockId === "natsu-400") {
    // Japanese coastal daylight: aqua-cyan sea/sky airiness & creamy sunlit lift
    const sky = clamp((input[2] - input[0]) / 0.28);
    const hi = clamp((lum - 0.62) / 0.38);
    graded[0] += 0.02 * hi;
    graded[1] += 0.026 * sky + 0.02 * hi;
    graded[2] += 0.042 * sky + 0.02 * hi;
  } else if (stockId === "dia-100") {
    // Slide transparency: cobalt sky depth & crisp sunlit emerald separation
    const sky = clamp((input[2] - Math.max(input[0], input[1])) / 0.25);
    const gDom = clamp((input[1] - Math.max(input[0], input[2])) / 0.25);
    graded[0] += -0.035 * sky + 0.015 * gDom;
    graded[1] += -0.012 * sky + 0.04 * gDom;
    graded[2] += 0.052 * sky - 0.025 * gDom;
  } else if (stockId === "ccd-200") {
    // Early-2000s compact digicam: fresh botanical greens & clean cool silver-cyan shadows
    const gDom = clamp((input[1] - Math.max(input[0], input[2])) / 0.25);
    const sh = (1 - clamp(lum)) ** 2;
    graded[0] += 0.01 * gDom - 0.014 * sh;
    graded[1] += 0.045 * gDom + 0.008 * sh;
    graded[2] += 0.024 * sh;
  } else if (stockId === "sunset-400") {
    // Dazz Cam golden-orange sunset: warm amber upper midtones & highlights, grounded dark espresso toe
    const hi = clamp((lum - 0.34) / 0.66);
    const sh = (1 - clamp(lum)) ** 2.4;
    const sky = clamp((input[2] - input[0]) / 0.32);
    graded[0] += 0.064 * hi + 0.024 * sky - 0.012 * sh;
    graded[1] += 0.026 * hi - 0.016 * sh;
    graded[2] += -0.062 * hi - 0.032 * sky - 0.024 * sh;
  } else if (stockId === "cobalt-200") {
    // Dazz Cam cool twilight blue: rich sapphire shadows & cerulean skies with crisp highlight clarity
    const sh = (1 - clamp(lum)) ** 1.8;
    const sky = clamp((input[2] - input[0] + 0.06) / 0.34);
    const hi = clamp((lum - 0.58) / 0.42);
    graded[0] += -0.042 * sh - 0.028 * sky - 0.008 * hi;
    graded[1] += 0.010 * sh + 0.010 * sky + 0.010 * hi;
    graded[2] += 0.074 * sh + 0.056 * sky + 0.032 * hi;
  } else if (stockId === "classic-400") {
    // Dazz Cam everyday 35mm: cyan-blue skies, vintage olive-emerald foliage & warm golden highlights
    const sky = clamp((input[2] - input[0]) / 0.28);
    const gDom = clamp((input[1] - Math.max(input[0], input[2])) / 0.24);
    const hi = clamp((lum - 0.52) / 0.48);
    graded[0] += -0.028 * sky - 0.014 * gDom + 0.038 * hi;
    graded[1] += 0.018 * sky + 0.028 * gDom + 0.020 * hi;
    graded[2] += 0.046 * sky - 0.018 * gDom - 0.028 * hi;
  } else if (stockId === "fxn-400") {
    // Fuji XN (FXN R): 4th-layer emerald-cyan shadows, creamy ivory highlights, crisp scarlet pop
    const sh = (1 - clamp(lum)) ** 2.2;
    const hi = clamp((lum - 0.50) / 0.50);
    const redDom = clamp((input[0] - Math.max(input[1], input[2])) / 0.25) * (1 - skin * 0.45);
    const gDom = clamp((input[1] - Math.max(input[0], input[2])) / 0.25);
    const sky = clamp((input[2] - input[0]) / 0.28);
    graded[0] += -0.036 * sh + 0.042 * hi + 0.068 * redDom - 0.022 * gDom - 0.018 * sky;
    graded[1] += 0.032 * sh + 0.026 * hi - 0.014 * redDom + 0.034 * gDom + 0.018 * sky;
    graded[2] += 0.028 * sh - 0.018 * hi - 0.018 * redDom - 0.012 * gDom + 0.042 * sky;
  } else if (stockId === "inst-c") {
    // Instax C: airy pastel highlights, cobalt-plum shadow depth, soft botanical mint
    const sh = (1 - clamp(lum)) ** 1.9;
    const hi = clamp((lum - 0.52) / 0.48);
    const sky = clamp((input[2] - input[0]) / 0.28);
    graded[0] += -0.018 * sh + 0.046 * hi - 0.016 * sky;
    graded[1] += 0.010 * sh + 0.036 * hi + 0.024 * sky;
    graded[2] += 0.048 * sh - 0.012 * hi + 0.048 * sky;
  } else if (stockId === "gr-400") {
    // Positive-film street documentary: vermilion-red pop, cobalt sky & deep crisp shadow toe
    const redDom = clamp((input[0] - Math.max(input[1], input[2])) / 0.25) * (1 - skin * 0.5);
    const sky = clamp((input[2] - input[0]) / 0.28);
    const sh = (1 - clamp(lum)) ** 2.6;
    graded[0] += 0.065 * redDom - 0.022 * sky - 0.032 * sh;
    graded[1] += -0.015 * redDom - 0.032 * sh;
    graded[2] += -0.02 * redDom + 0.038 * sky - 0.032 * sh;
  }
}

function applyToneSpectralCurve(
  toneId: FilmToneId,
  graded: number[],
  input: readonly number[],
  lum: number,
) {
  const hi = clamp((lum - 0.44) / 0.56);
  const sh = (1 - clamp(lum)) ** 2.0;
  const sky = clamp((input[2] - input[0]) / 0.28);
  const gDom = clamp((input[1] - Math.max(input[0], input[2])) / 0.24);
  const redDom = clamp((input[0] - Math.max(input[1], input[2])) / 0.24);

  if (toneId === "blue-hour") {
    graded[0] += -0.046 * sh - 0.026 * sky;
    graded[1] += 0.014 * sh + 0.012 * sky;
    graded[2] += 0.064 * sh + 0.052 * sky;
  } else if (toneId === "amber-veil") {
    graded[0] += 0.066 * hi + 0.028 * redDom;
    graded[1] += 0.034 * hi + 0.012 * gDom;
    graded[2] += -0.054 * hi - 0.022 * sh;
  } else if (toneId === "white-light") {
    graded[0] += -0.024 * sh + 0.018 * hi;
    graded[1] += -0.012 * sh + 0.022 * hi;
    graded[2] += 0.018 * sh + 0.034 * hi;
  } else if (toneId === "soft-rain") {
    graded[0] += -0.028 * sh - 0.018 * gDom;
    graded[1] += 0.028 * sh + 0.024 * gDom;
    graded[2] += 0.048 * sh + 0.032 * sky;
  } else if (toneId === "rose-dusk") {
    graded[0] += 0.052 * hi + 0.026 * sh;
    graded[1] += -0.016 * hi - 0.022 * sh;
    graded[2] += 0.024 * hi + 0.028 * sh;
  } else if (toneId === "neon-mist") {
    graded[0] += -0.056 * sh + 0.058 * hi;
    graded[1] += 0.044 * sh + 0.024 * hi;
    graded[2] += 0.036 * sh - 0.038 * hi;
  } else if (toneId === "velvet-plum") {
    graded[0] += 0.034 * sh + 0.048 * hi;
    graded[1] += -0.028 * sh + 0.016 * hi;
    graded[2] += 0.052 * sh - 0.018 * hi;
  } else if (toneId === "warm-ochre") {
    graded[0] += 0.058 * hi + 0.024 * sh;
    graded[1] += 0.018 * hi + 0.014 * sh;
    graded[2] += -0.046 * hi - 0.026 * sh;
  }
}

function applyMoodSpectralCurve(
  moodId: FilmMoodId,
  graded: number[],
  input: readonly number[],
  lum: number,
  skin: number,
) {
  const hi = clamp((lum - 0.42) / 0.58);
  const sh = (1 - clamp(lum)) ** 2.0;
  const sky = clamp((input[2] - input[0]) / 0.30);
  const redDom = clamp((input[0] - Math.max(input[1], input[2])) / 0.25);

  if (moodId === "after-hours") {
    graded[0] -= 0.024 * sh;
    graded[1] += 0.006 * sh;
    graded[2] += 0.034 * sh;
  } else if (moodId === "pocket-400") {
    graded[0] += 0.018 * redDom * (1 - skin) + 0.026 * hi;
    graded[1] += 0.010 * hi + 0.010 * sh;
    graded[2] -= 0.028 * hi;
  } else if (moodId === "amber-room") {
    // Warm 7900K cafe terracotta + moody olive-brown shadow floor
    graded[0] += 0.048 * hi + 0.030 * redDom - 0.012 * sh;
    graded[1] += 0.020 * hi + 0.010 * sh;
    graded[2] += -0.048 * hi - 0.024 * redDom - 0.026 * sh;
  } else if (moodId === "sunset-flash") {
    // Blazing sunset orange highlights + punchy cyan-teal shadow separation
    graded[0] += 0.072 * hi + 0.026 * redDom - 0.038 * sh;
    graded[1] += 0.022 * hi + 0.018 * sh;
    graded[2] += -0.068 * hi + 0.028 * sh;
  } else if (moodId === "hong-kong") {
    // Coastal Hong Kong teal-indigo sea/shadows + vintage crimson-gold pop
    graded[0] += -0.042 * sh - 0.024 * sky + 0.056 * redDom * (1 - skin * 0.4) + 0.026 * hi;
    graded[1] += 0.024 * sh + 0.016 * sky - 0.012 * redDom + 0.012 * hi;
    graded[2] += 0.050 * sh + 0.044 * sky - 0.018 * redDom - 0.020 * hi;
  } else if (moodId === "emerald-dusk") {
    // Moody bottle-green emerald shadows + glowing warm amber highlights
    graded[0] += -0.046 * sh + 0.064 * hi;
    graded[1] += 0.044 * sh + 0.030 * hi;
    graded[2] += -0.004 * sh - 0.046 * hi;
  } else if (moodId === "matte-35") {
    // Retro indie flash: lifted sage-olive matte shadows + warm coral-skin fidelity
    graded[0] += -0.014 * sh + 0.022 * redDom + 0.014 * hi;
    graded[1] += 0.018 * sh + 0.010 * hi;
    graded[2] += -0.006 * sh - 0.012 * hi;
  } else if (moodId === "sea-glow") {
    // Misty seaside teal horizon + radiant golden-orange sunset glow
    graded[0] += -0.040 * sh - 0.024 * sky + 0.070 * hi;
    graded[1] += 0.024 * sh + 0.016 * sky + 0.032 * hi;
    graded[2] += 0.048 * sh + 0.040 * sky - 0.050 * hi;
  } else if (moodId === "sunlit-halo") {
    // Backlit golden hour nostalgia: luminous honey highlights over deep warm-olive darks
    graded[0] += 0.066 * hi - 0.016 * sh;
    graded[1] += 0.044 * hi - 0.006 * sh;
    graded[2] += -0.048 * hi - 0.028 * sh;
  } else if (moodId === "rainlight") {
    // Rainy/snowy steel-blue twilight + warm tungsten/crimson highlight glint
    graded[0] += -0.036 * sh - 0.022 * sky + 0.044 * redDom + 0.024 * hi;
    graded[1] += 0.010 * sh + 0.006 * sky + 0.010 * hi;
    graded[2] += 0.054 * sh + 0.042 * sky - 0.018 * redDom - 0.012 * hi;
  }
}

function sampleCubeAtSize(lut: Uint8Array, size: number, r: number, g: number, b: number, out: number[]) {
  const last = size - 1;
  const x = (Math.max(0, Math.min(255, r)) * last) / 255;
  const y = (Math.max(0, Math.min(255, g)) * last) / 255;
  const z = (Math.max(0, Math.min(255, b)) * last) / 255;
  const ix = Math.min(last - 1, Math.floor(x));
  const iy = Math.min(last - 1, Math.floor(y));
  const iz = Math.min(last - 1, Math.floor(z));
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;

  const p000 = ((iy * size + iz) * size + ix) * 4;
  const sX = 4;
  const sY = size * size * 4;
  const sZ = size * 4;

  for (let c = 0; c < 3; c++) {
    const a = p000 + c;
    const c000 = lut[a];
    const c111 = lut[a + sX + sY + sZ];
    if (fx >= fy) {
      if (fy >= fz) {
        const c100 = lut[a + sX];
        const c110 = lut[a + sX + sY];
        out[c] = (1 - fx) * c000 + (fx - fy) * c100 + (fy - fz) * c110 + fz * c111;
      } else if (fx >= fz) {
        const c100 = lut[a + sX];
        const c101 = lut[a + sX + sZ];
        out[c] = (1 - fx) * c000 + (fx - fz) * c100 + (fz - fy) * c101 + fy * c111;
      } else {
        const c001 = lut[a + sZ];
        const c101 = lut[a + sX + sZ];
        out[c] = (1 - fz) * c000 + (fz - fx) * c001 + (fx - fy) * c101 + fy * c111;
      }
    } else if (fz > fy) {
      const c001 = lut[a + sZ];
      const c011 = lut[a + sY + sZ];
      out[c] = (1 - fz) * c000 + (fz - fy) * c001 + (fy - fx) * c011 + fx * c111;
    } else if (fz > fx) {
      const c010 = lut[a + sY];
      const c011 = lut[a + sY + sZ];
      out[c] = (1 - fy) * c000 + (fy - fz) * c010 + (fz - fx) * c011 + fx * c111;
    } else {
      const c010 = lut[a + sY];
      const c110 = lut[a + sX + sY];
      out[c] = (1 - fy) * c000 + (fy - fx) * c010 + (fx - fz) * c110 + fz * c111;
    }
  }
}

function buildLut(recipe: RecipeValues, stock: FilmStockSpec, size: number, includeExposureFade: boolean): Uint8Array {
  const last = size - 1;
  const axis = size === V3_LUT_SIZE ? axis33 : axis17;
  const original = recipe.base === "original" && !recipe.tone && !recipe.mood;
  const gain = includeExposureFade ? 2 ** ((recipe.light - 50) / 46) : 1;
  const warmth = original ? 0 : stock.warmth;
  const gains = [gain * 2 ** (warmth * 1.5), gain, gain * 2 ** (-warmth * 1.7)];
  const fade = includeExposureFade ? clamp(recipe.fade / 100) * 0.14 : 0;
  // Engine v3 runs user saturation live post-LUT so it works identically on Original, stocks, moods, tones & .cube LUTs
  const color = size === V3_LUT_SIZE ? 0 : (recipe.color - 50) / 50;
  const lut = new Uint8Array(size ** 3 * 4);
  const moodSkinHold = recipe.mood === "after-hours" || recipe.mood === "pocket-400" ? 0.43 : 0.18;

  const stockLab =
    size === V3_LUT_SIZE && recipe.base !== "original"
      ? getFilmLabParams(stock.id)
      : undefined;
  const moodLab =
    size === V3_LUT_SIZE && recipe.mood
      ? getMoodLabParams(recipe.mood)
      : undefined;
  const toneLab =
    size === V3_LUT_SIZE && recipe.tone
      ? getToneLabParams(recipe.tone)
      : undefined;
  const useLab =
    size === V3_LUT_SIZE &&
    (Boolean(stockLab) || recipe.base === "original") &&
    (!recipe.mood || Boolean(moodLab)) &&
    (!recipe.tone || Boolean(toneLab)) &&
    Boolean(stockLab || moodLab || toneLab);
  const dualMix = recipe.dualMix !== undefined ? clamp(recipe.dualMix / 100) : 1;

  const profile = !useLab && recipe.base !== "original" && printProfiles[stock.id];
  const reference = profile
    ? tables.subarray(profile[0] * sourceTableBytes, (profile[0] + 1) * sourceTableBytes)
    : undefined;
  const stockColor = [0, 0, 0];

  for (let b = 0; b <= last; b++) {
    for (let g = 0; g <= last; g++) {
      for (let r = 0; r <= last; r++) {
        const input = [r / last, g / last, b / last];
        const inputLum = input[0] * 0.2126 + input[1] * 0.7152 + input[2] * 0.0722;
        const at = ((g * size + b) * size + r) * 4;

        if (useLab) {
          let lab: [number, number, number] = [input[0], input[1], input[2]];
          if (stockLab) {
            lab = evaluateFilmLab(stockLab, lab);
          }
          if (moodLab) {
            if (stockLab) {
              const moodOut = evaluateFilmLab(moodLab, lab, { gradeOnly: true });
              lab = [
                mixVal(lab[0], moodOut[0], dualMix),
                mixVal(lab[1], moodOut[1], dualMix),
                mixVal(lab[2], moodOut[2], dualMix),
              ];
            } else {
              lab = evaluateFilmLab(moodLab, lab);
            }
          }
          if (toneLab) {
            if (stockLab || moodLab) {
              const toneOut = evaluateFilmLab(toneLab, lab, { gradeOnly: true });
              lab = [
                mixVal(lab[0], toneOut[0], dualMix),
                mixVal(lab[1], toneOut[1], dualMix),
                mixVal(lab[2], toneOut[2], dualMix),
              ];
            } else {
              lab = evaluateFilmLab(toneLab, lab);
            }
          }
          for (let c = 0; c < 3; c++) {
            lut[at + c] = Math.round(255 * clamp(lab[c]));
          }
          lut[at + 3] = 255;
          continue;
        }

        const red = axis[r] * gains[0];
        const green = axis[g] * gains[1];
        const blue = axis[b] * gains[2];
        let lum = red * 0.2126 + green * 0.7152 + blue * 0.0722;
        if (!original && stock.monochrome) {
          const redResponse = 0.23 + (stock.contrast - 1) * 0.38;
          lum = red * redResponse + green * 0.65 + blue * (0.35 - redResponse);
        }
        const density = encode(lum);
        const contrast = original ? 1 : stock.contrast;
        // Photographic S-curve: preserves crisp shadow toe while shaping midtone punch & soft highlight roll-off
        let print = density;
        if (!original) {
          const midDelta = density - 0.48;
          const midCurve = midDelta * (contrast - 1) * (1 - Math.min(0.65, Math.abs(midDelta) * 0.95));
          const toeAnchor = density < 0.22 ? -(0.22 - density) * (contrast - 1) * 0.32 : 0;
          print = clamp(density + midCurve + toeAnchor);
          if (print > 0.84) {
            const excess = print - 0.84;
            print = 0.84 + (excess / (1 + excess * 0.38)) * 0.96;
          }
        }
        print += fade * (1 - clamp(print)) ** 2;

        const encoded = [encode(red), encode(green), encode(blue)];
        if (reference) {
          sampleCubeAtSize(
            reference,
            SOURCE_CUBE,
            clamp(encoded[0]) * 255,
            clamp(encoded[1]) * 255,
            clamp(encoded[2]) * 255,
            stockColor,
          );
        }
        const encodedLum = encoded[0] * 0.2126 + encoded[1] * 0.7152 + encoded[2] * 0.0722;
        // Narrow true human skin chromaticity window in midtones so sunsets, wood & sand keep full film grade
        const isSkinHue = encoded[0] > encoded[1] && encoded[1] > encoded[2];
        const midWindow = clamp((encodedLum - 0.14) / 0.16) * clamp((0.88 - encodedLum) / 0.16);
        const skinRatio = isSkinHue
          ? clamp((encoded[0] - encoded[2]) * 3.2) * clamp((encoded[1] - encoded[2]) * 4.5) * clamp(1 - Math.abs(encoded[0] - encoded[1] - 0.11) * 4.2)
          : 0;
        const skin = skinRatio * midWindow;
        const skinHold =
          stock.monochrome || original
            ? 0
            : skin *
              (recipe.mood
                ? moodSkinHold
                : stock.id === "linen-160" || stock.id === "amber-400"
                  ? 0.42
                  : stock.id === "flash-35" || stock.id === "fxn-400"
                    ? 0.26
                    : stock.id === "aero-400" || stock.id === "sirocco-200"
                      ? 0.12
                      : 0.22);
        const stockSat = original ? 1 : stock.saturation;
        const saturation =
          (1 + (stockSat - 1) * (1 - 0.35 * skin)) *
          (1 + color * 0.48) *
          (1 - (original ? 0 : 0.16 * clamp((print - 0.80) / 0.20)));
        const sw = (1 - clamp(density)) ** 2 * (0.16 + 0.84 * clamp(density * 4));
        const hw = clamp(density) ** 1.6 * clamp((1 - density) * 3.5);

        const gradedRgb = [0, 0, 0];
        for (let c = 0; c < 3; c++) {
          const tint = stock.shadowTint[c] * sw + stock.highlightTint[c] * hw;
          const chroma = (encoded[c] - encodedLum) * saturation;
          const value = stock.monochrome && !original ? print : print + chroma + (original ? 0 : tint);
          const correction = reference && profile ? (stockColor[c] / 255 - clamp(encoded[c])) * profile[1] : 0;
          gradedRgb[c] = value + correction;
        }
        if (!original && recipe.base !== "original") {
          applyStockSpectralCurve(stock.id, gradedRgb, input, inputLum, skin);
        }
        if (recipe.mood) {
          applyMoodSpectralCurve(recipe.mood, gradedRgb, input, inputLum, skin);
        }
        if (recipe.tone) {
          applyToneSpectralCurve(recipe.tone, gradedRgb, input, inputLum);
        }
        for (let c = 0; c < 3; c++) {
          const graded = gradedRgb[c];
          const skinChannel = print + (input[c] - inputLum) * (1 + color * 0.48);
          lut[at + c] = Math.round(255 * clamp(graded + (skinChannel - graded) * skinHold));
        }
        lut[at + 3] = 255;
      }
    }
  }
  return lut;
}

/**
 * Engine v2 17³ LUT (kept intact for v2 compatibility & existing tests).
 */
export function getPrintLut(recipe: RecipeValues, stock: FilmStockSpec) {
  const key = [recipe.base, stock.id, recipe.mood, recipe.tone, recipe.light, recipe.color, recipe.fade].join("|");
  const cached = cacheV2.get(key);
  if (cached) return cached;
  const lut = buildLut(recipe, stock, CUBE_SIZE, true);
  if (cacheV2.size >= 32) cacheV2.delete(cacheV2.keys().next().value!);
  cacheV2.set(key, lut);
  return lut;
}

/**
 * Engine v3 33³ LUT (exposure, temp/tint, highlights/shadows, AgX, and fade run live in linear GPU shaders,
 * so the 33³ LUT stays cached across slider drags for zero-stutter 60fps interaction!).
 */
export function getV3PrintLut(recipe: RecipeValues, stock: FilmStockSpec) {
  const key = [recipe.base, stock.id, recipe.mood, recipe.tone, recipe.dualMix ?? 100].join("|");
  const cached = cacheV3.get(key);
  if (cached) return cached;
  const lut = buildLut(recipe, stock, V3_LUT_SIZE, false);
  if (cacheV3.size >= 24) cacheV3.delete(cacheV3.keys().next().value!);
  cacheV3.set(key, lut);
  return lut;
}

function buildLutFloat3D(recipe: RecipeValues, stock: FilmStockSpec, size: number): Float32Array {
  const last = size - 1;
  const lut = new Float32Array(size ** 3 * 4);
  const stockLab = recipe.base !== "original" ? getFilmLabParams(stock.id) : undefined;
  const moodLab = recipe.mood ? getMoodLabParams(recipe.mood) : undefined;
  const toneLab = recipe.tone ? getToneLabParams(recipe.tone) : undefined;
  const useLab =
    (Boolean(stockLab) || recipe.base === "original") &&
    (!recipe.mood || Boolean(moodLab)) &&
    (!recipe.tone || Boolean(toneLab)) &&
    Boolean(stockLab || moodLab || toneLab);
  const dualMix = recipe.dualMix !== undefined ? clamp(recipe.dualMix / 100) : 1;

  if (useLab) {
    for (let b = 0; b <= last; b++) {
      const vb = b / last;
      for (let g = 0; g <= last; g++) {
        const vg = g / last;
        for (let r = 0; r <= last; r++) {
          let lab: [number, number, number] = [r / last, vg, vb];
          if (stockLab) {
            lab = evaluateFilmLab(stockLab, lab);
          }
          if (moodLab) {
            if (stockLab) {
              const moodOut = evaluateFilmLab(moodLab, lab, { gradeOnly: true });
              lab = [
                mixVal(lab[0], moodOut[0], dualMix),
                mixVal(lab[1], moodOut[1], dualMix),
                mixVal(lab[2], moodOut[2], dualMix),
              ];
            } else {
              lab = evaluateFilmLab(moodLab, lab);
            }
          }
          if (toneLab) {
            if (stockLab || moodLab) {
              const toneOut = evaluateFilmLab(toneLab, lab, { gradeOnly: true });
              lab = [
                mixVal(lab[0], toneOut[0], dualMix),
                mixVal(lab[1], toneOut[1], dualMix),
                mixVal(lab[2], toneOut[2], dualMix),
              ];
            } else {
              lab = evaluateFilmLab(toneLab, lab);
            }
          }
          const at = ((b * size + g) * size + r) * 4;
          lut[at] = lab[0];
          lut[at + 1] = lab[1];
          lut[at + 2] = lab[2];
          lut[at + 3] = 1;
        }
      }
    }
    return lut;
  }

  // Fallback for legacy stocks without FilmLab params: promote 33³ byte LUT cleanly into float32 3D layout
  const u8 = getV3PrintLut(recipe, stock);
  const tmp = [0, 0, 0];
  for (let b = 0; b <= last; b++) {
    const bb = (b / last) * 255;
    for (let g = 0; g <= last; g++) {
      const gg = (g / last) * 255;
      for (let r = 0; r <= last; r++) {
        sampleCubeAtSize(u8, V3_LUT_SIZE, (r / last) * 255, gg, bb, tmp);
        const at = ((b * size + g) * size + r) * 4;
        lut[at] = tmp[0] / 255;
        lut[at + 1] = tmp[1] / 255;
        lut[at + 2] = tmp[2] / 255;
        lut[at + 3] = 1;
      }
    }
  }
  return lut;
}

/**
 * High-precision Float32Array 3D LUT in WebGL2 TEXTURE_3D layout `((b * size + g) * size + r) * 4`.
 * Preserves full floating-point film lab output without 8-bit quantization (supports 33³ live & 64³ export).
 */
export function getV3PrintLutFloat(
  recipe: RecipeValues,
  stock: FilmStockSpec,
  size = V3_LUT_SIZE,
): Float32Array {
  const key = [recipe.base, stock.id, recipe.mood, recipe.tone, recipe.dualMix ?? 100, size].join("|");
  const cached = cacheV3Float.get(key);
  if (cached) return cached;
  const lut = buildLutFloat3D(recipe, stock, size);
  if (cacheV3Float.size >= 24) cacheV3Float.delete(cacheV3Float.keys().next().value!);
  cacheV3Float.set(key, lut);
  return lut;
}

/**
 * Packed IEEE-754 HALF_FLOAT (`Uint16Array`) 3D LUT ready for WebGL2 `RGBA16F` `texImage3D` upload.
 */
export function getV3PrintLutHalfFloat(
  recipe: RecipeValues,
  stock: FilmStockSpec,
  size = V3_LUT_SIZE,
): Uint16Array {
  const key = [recipe.base, stock.id, recipe.mood, recipe.tone, recipe.dualMix ?? 100, size].join("|");
  const cached = cacheV3Half.get(key);
  if (cached) return cached;
  const half = float32ToHalfFloat(getV3PrintLutFloat(recipe, stock, size));
  if (cacheV3Half.size >= 24) cacheV3Half.delete(cacheV3Half.keys().next().value!);
  cacheV3Half.set(key, half);
  return half;
}

/**
 * Tetrahedral interpolation on a Float32Array 3D LUT in `((b * size + g) * size + r) * 4` layout.
 * Inputs and outputs are normalized `[0, 1]` RGB floats.
 */
export function samplePrintLutFloat(
  lut3D: Float32Array,
  size: number,
  r01: number,
  g01: number,
  b01: number,
  out: number[],
): void {
  const last = size - 1;
  const x = clamp(r01) * last;
  const y = clamp(g01) * last;
  const z = clamp(b01) * last;
  const ix = Math.min(last - 1, Math.floor(x));
  const iy = Math.min(last - 1, Math.floor(y));
  const iz = Math.min(last - 1, Math.floor(z));
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;

  const p000 = ((iz * size + iy) * size + ix) * 4;
  const sX = 4;
  const sY = size * 4;
  const sZ = size * size * 4;

  for (let c = 0; c < 3; c++) {
    const a = p000 + c;
    const c000 = lut3D[a];
    const c111 = lut3D[a + sX + sY + sZ];
    if (fx >= fy) {
      if (fy >= fz) {
        const c100 = lut3D[a + sX];
        const c110 = lut3D[a + sX + sY];
        out[c] = (1 - fx) * c000 + (fx - fy) * c100 + (fy - fz) * c110 + fz * c111;
      } else if (fx >= fz) {
        const c100 = lut3D[a + sX];
        const c101 = lut3D[a + sX + sZ];
        out[c] = (1 - fx) * c000 + (fx - fz) * c100 + (fz - fy) * c101 + fy * c111;
      } else {
        const c001 = lut3D[a + sZ];
        const c101 = lut3D[a + sX + sZ];
        out[c] = (1 - fz) * c000 + (fz - fx) * c001 + (fx - fy) * c101 + fy * c111;
      }
    } else if (fz > fy) {
      const c001 = lut3D[a + sZ];
      const c011 = lut3D[a + sY + sZ];
      out[c] = (1 - fz) * c000 + (fz - fy) * c001 + (fy - fx) * c011 + fx * c111;
    } else if (fz > fx) {
      const c010 = lut3D[a + sY];
      const c011 = lut3D[a + sY + sZ];
      out[c] = (1 - fy) * c000 + (fy - fz) * c010 + (fz - fx) * c011 + fx * c111;
    } else {
      const c010 = lut3D[a + sY];
      const c110 = lut3D[a + sX + sY];
      out[c] = (1 - fy) * c000 + (fy - fx) * c010 + (fx - fz) * c110 + fz * c111;
    }
  }
}

export function samplePrintLut(lut: Uint8Array, r: number, g: number, b: number, out: number[]) {
  const size = lut.length === V3_LUT_SIZE ** 3 * 4 ? V3_LUT_SIZE : CUBE_SIZE;
  sampleCubeAtSize(lut, size, r, g, b, out);
}
