import type { FilmStockId } from "../types";

export interface FilmLabHueBand {
  at: number; // OKLCh hue center in degrees [0, 360)
  width?: number; // Gaussian sigma in degrees (default 30)
  shift?: number; // Hue shift in degrees (default 0)
  chroma?: number; // Chroma multiplier (default 1)
  light?: number; // Additive OKLCh L delta (default 0)
}

export interface FilmLabParams {
  mono?: [number, number, number];
  exposure: number;
  cast: [number, number, number];
  negGamma: [number, number, number];
  crosstalk: number;
  printContrast: number;
  printBalance: [number, number, number];
  toe: number;
  shoulder: number;
  black: number;
  white: number;
  saturation: number;
  skinProtect: number;
  hue: FilmLabHueBand[];
  split: {
    shadow: [number, number, number];
    highlight: [number, number, number];
  };
}

const clamp01 = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v);

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export function srgbDecode(s: number): number {
  const c = clamp01(s);
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function srgbEncode(v: number): number {
  const c = clamp01(v);
  return c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
}

export function linearRgbToOklab(r: number, g: number, b: number): [number, number, number] {
  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;

  const l_ = Math.cbrt(Math.max(0, l));
  const m_ = Math.cbrt(Math.max(0, m));
  const s_ = Math.cbrt(Math.max(0, s));

  return [
    0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
    1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
    0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_,
  ];
}

export function oklabToLinearRgb(L: number, a: number, b: number): [number, number, number] {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  return [
    +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ];
}

export function srgbToOklab(r01: number, g01: number, b01: number): [number, number, number] {
  return linearRgbToOklab(srgbDecode(r01), srgbDecode(g01), srgbDecode(b01));
}

export function oklabToOklch(L: number, a: number, b: number): [number, number, number] {
  const C = Math.hypot(a, b);
  const h = ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
  return [L, C, h];
}

function circularDegDist(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

function inUnitCube(rgb: readonly [number, number, number]): boolean {
  return (
    rgb[0] >= -1e-5 &&
    rgb[0] <= 1 + 1e-5 &&
    rgb[1] >= -1e-5 &&
    rgb[1] <= 1 + 1e-5 &&
    rgb[2] >= -1e-5 &&
    rgb[2] <= 1 + 1e-5
  );
}

function oklchToGamutLinearRgb(L: number, C: number, hDeg: number): [number, number, number] {
  const rad = (hDeg * Math.PI) / 180;
  const cosH = Math.cos(rad);
  const sinH = Math.sin(rad);
  const direct = oklabToLinearRgb(L, C * cosH, C * sinH);
  if (inUnitCube(direct)) {
    return [clamp01(direct[0]), clamp01(direct[1]), clamp01(direct[2])];
  }
  let lo = 0;
  let hi = C;
  let best = oklabToLinearRgb(L, 0, 0);
  for (let i = 0; i < 12; i++) {
    const mid = (lo + hi) * 0.5;
    const trial = oklabToLinearRgb(L, mid * cosH, mid * sinH);
    if (inUnitCube(trial)) {
      best = trial;
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return [clamp01(best[0]), clamp01(best[1]), clamp01(best[2])];
}

const neutralScalarCache = new WeakMap<FilmLabParams, number>();

function runDensityStage(p: FilmLabParams, lin: readonly [number, number, number]): [number, number, number] {
  const logE: [number, number, number] = [
    Math.log10(Math.max(lin[0], 1e-5) / 0.18) + p.exposure * 0.30103 + p.cast[0],
    Math.log10(Math.max(lin[1], 1e-5) / 0.18) + p.exposure * 0.30103 + p.cast[1],
    Math.log10(Math.max(lin[2], 1e-5) / 0.18) + p.exposure * 0.30103 + p.cast[2],
  ];
  const m = (logE[0] + logE[1] + logE[2]) / 3;
  const out: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const e = logE[c] + p.crosstalk * (logE[c] - m);
    const n = (1.5 * Math.tanh((p.negGamma[c] * e) / 1.5)) / 0.6;
    const z = p.printContrast * n;
    const O =
      z < 0
        ? -1.9 * Math.tanh((-z * p.toe) / 1.9)
        : 0.745 * Math.tanh((z * p.shoulder) / 0.745);
    out[c] = 0.18 * 10 ** (O + p.printBalance[c]);
  }
  return out;
}

function getNeutralScalar(p: FilmLabParams): number {
  const cached = neutralScalarCache.get(p);
  if (cached !== undefined) return cached;
  const raw = runDensityStage(p, [0.18, 0.18, 0.18]);
  const lum = 0.2126 * raw[0] + 0.7152 * raw[1] + 0.0722 * raw[2];
  const k = lum > 1e-6 ? 0.18 / lum : 1;
  neutralScalarCache.set(p, k);
  return k;
}

/**
 * Physically-inspired analog negative + print + perceptual OKLCh film lab model.
 * Operates in the post-AgX display-sRGB domain [0, 1] -> [0, 1].
 */
export function evaluateFilmLab(
  p: FilmLabParams,
  rgb: readonly number[],
): [number, number, number] {
  let lin: [number, number, number] = [
    srgbDecode(rgb[0]),
    srgbDecode(rgb[1]),
    srgbDecode(rgb[2]),
  ];
  if (p.mono) {
    const y = lin[0] * p.mono[0] + lin[1] * p.mono[1] + lin[2] * p.mono[2];
    lin = [y, y, y];
  }

  const k = getNeutralScalar(p);
  const raw = runDensityStage(p, lin);
  let d: [number, number, number] = [
    p.black + (p.white - p.black) * srgbEncode(raw[0] * k),
    p.black + (p.white - p.black) * srgbEncode(raw[1] * k),
    p.black + (p.white - p.black) * srgbEncode(raw[2] * k),
  ];

  if (!p.mono && (p.hue.length > 0 || Math.abs(p.saturation - 1) > 1e-4)) {
    const [L, a, b] = srgbToOklab(d[0], d[1], d[2]);
    const [, C, hDeg] = oklabToOklch(L, a, b);
    if (C > 1e-5) {
      const hSkinDist = circularDegDist(hDeg, 55);
      const skinHue = 1 - smoothstep(14, 30, hSkinDist);
      const skinL = smoothstep(0.38, 0.48, L) * (1 - smoothstep(0.80, 0.90, L));
      const skinC = smoothstep(0.015, 0.045, C);
      const skinMask = skinHue * skinL * skinC;
      const editScale = 1 - clamp01(p.skinProtect) * skinMask;

      const chromaGate = smoothstep(0.006, 0.035, C);
      let hShift = 0;
      let cMult = 1;
      let lAdd = 0;
      for (const band of p.hue) {
        const sigma = Math.max(5, band.width ?? 30);
        const dist = circularDegDist(hDeg, band.at);
        const w = Math.exp(-((dist / sigma) ** 2)) * chromaGate;
        hShift += (band.shift ?? 0) * w;
        cMult *= 1 + ((band.chroma ?? 1) - 1) * w;
        lAdd += (band.light ?? 0) * w;
      }

      const satFactor = 1 + (p.saturation - 1) * editScale;
      const bandChroma = 1 + (cMult - 1) * editScale;
      const newH = (((hDeg + hShift * editScale) % 360) + 360) % 360;
      const newC = Math.max(0, C * bandChroma * satFactor);
      const newL = clamp01(L + lAdd * editScale);
      const fittedLin = oklchToGamutLinearRgb(newL, newC, newH);
      d = [srgbEncode(fittedLin[0]), srgbEncode(fittedLin[1]), srgbEncode(fittedLin[2])];
    }
  }

  const dispL = 0.2126 * d[0] + 0.7152 * d[1] + 0.0722 * d[2];
  const shW = (1 - dispL) * (1 - dispL);
  const hiW = dispL * dispL;
  let rOut = clamp01(d[0] + p.split.shadow[0] * shW + p.split.highlight[0] * hiW);
  let gOut = clamp01(d[1] + p.split.shadow[1] * shW + p.split.highlight[1] * hiW);
  let bOut = clamp01(d[2] + p.split.shadow[2] * shW + p.split.highlight[2] * hiW);

  if (p.mono) {
    const monoLum = clamp01(0.2126 * rOut + 0.7152 * gOut + 0.0722 * bOut);
    return [monoLum, monoLum, monoLum];
  }

  // Perceptual skin chromaticity anchor (preserves stock luminance/contrast while preventing cool/warm cast overload on skin)
  if (p.skinProtect > 0.001) {
    const [inL, inA, inB] = srgbToOklab(rgb[0], rgb[1], rgb[2]);
    const [, inC, inH] = oklabToOklch(inL, inA, inB);
    if (inC > 0.02) {
      const hDist = circularDegDist(inH, 55);
      const skinHue = 1 - smoothstep(14, 28, hDist);
      const skinL = smoothstep(0.38, 0.48, inL) * (1 - smoothstep(0.82, 0.92, inL));
      const skinC = smoothstep(0.02, 0.055, inC);
      const hold = clamp01(p.skinProtect) * 0.78 * skinHue * skinL * skinC;
      if (hold > 0.001) {
        const [outL, outA, outB] = srgbToOklab(rOut, gOut, bOut);
        const mixA = outA + (inA - outA) * hold;
        const mixB = outB + (inB - outB) * hold;
        const mixC = Math.hypot(mixA, mixB);
        const mixH = ((Math.atan2(mixB, mixA) * 180) / Math.PI + 360) % 360;
        const fitted = oklchToGamutLinearRgb(outL, mixC, mixH);
        rOut = srgbEncode(fitted[0]);
        gOut = srgbEncode(fitted[1]);
        bOut = srgbEncode(fitted[2]);
      }
    }
  }

  return [rOut, gOut, bOut];
}

function stockParams(
  overrides: Omit<Partial<FilmLabParams>, "split"> & {
    split?: { shadow?: [number, number, number]; highlight?: [number, number, number] };
  },
): FilmLabParams {
  return {
    mono: overrides.mono,
    exposure: overrides.exposure ?? 0,
    cast: overrides.cast ?? [0, 0, 0],
    negGamma: overrides.negGamma ?? [0.62, 0.60, 0.58],
    crosstalk: overrides.crosstalk ?? 0.10,
    printContrast: overrides.printContrast ?? 1.12,
    printBalance: overrides.printBalance ?? [0, 0, 0],
    toe: overrides.toe ?? 1.0,
    shoulder: overrides.shoulder ?? 1.0,
    black: overrides.black ?? 0.012,
    white: overrides.white ?? 0.985,
    saturation: overrides.saturation ?? 1.0,
    skinProtect: overrides.skinProtect ?? 0.5,
    hue: overrides.hue ?? [],
    split: {
      shadow: overrides.split?.shadow ?? [0, 0, 0],
      highlight: overrides.split?.highlight ?? [0, 0, 0],
    },
  };
}

export const FILM_LAB_STOCKS: Partial<Record<FilmStockId, FilmLabParams>> = {
  "aster-400": stockParams({
    exposure: 0,
    cast: [0.008, 0.002, -0.008],
    negGamma: [0.62, 0.60, 0.58],
    printContrast: 1.10,
    shoulder: 0.82,
    saturation: 1.00,
    skinProtect: 0.65,
    split: { shadow: [-0.010, -0.002, 0.018], highlight: [0.022, 0.010, -0.016] },
    hue: [
      { at: 55, shift: 3, chroma: 1.04 },
      { at: 140, shift: -10, chroma: 0.90 },
      { at: 250, shift: -10, chroma: 0.96 },
    ],
  }),
  "fxn-400": stockParams({
    exposure: 0.07,
    cast: [0.014, 0.006, -0.014],
    negGamma: [0.56, 0.65, 0.59],
    crosstalk: 0.16,
    printContrast: 1.24,
    toe: 1.22,
    saturation: 1.18,
    skinProtect: 0.72,
    split: { shadow: [-0.020, 0.024, 0.010], highlight: [0.036, 0.024, -0.014] },
    hue: [
      { at: 140, shift: 18, chroma: 1.20, light: -0.02 },
      { at: 25, shift: -6, chroma: 1.34, light: -0.02 },
      { at: 250, shift: -12, chroma: 1.12 },
    ],
  }),
  "sunset-400": stockParams({
    cast: [0.044, 0.008, -0.056],
    negGamma: [0.66, 0.60, 0.52],
    crosstalk: 0.12,
    printContrast: 1.18,
    toe: 1.24,
    shoulder: 0.84,
    skinProtect: 0.88,
    split: { shadow: [-0.006, -0.014, -0.028], highlight: [0.054, 0.020, -0.054] },
    hue: [
      { at: 80, shift: -12, chroma: 1.24 },
      { at: 140, shift: -18, chroma: 0.84 },
      { at: 250, shift: -16, chroma: 0.70, light: -0.02 },
    ],
  }),
  "cobalt-200": stockParams({
    cast: [-0.042, 0.004, 0.052],
    negGamma: [0.54, 0.60, 0.68],
    printContrast: 1.24,
    toe: 1.15,
    skinProtect: 0.90,
    split: { shadow: [-0.028, 0.004, 0.048], highlight: [-0.010, 0.010, 0.028] },
    hue: [
      { at: 255, shift: 6, chroma: 1.28, light: -0.03 },
      { at: 140, shift: 22, chroma: 0.92 },
      { at: 60, shift: -4, chroma: 0.90 },
    ],
  }),
  "classic-400": stockParams({
    exposure: 0.08,
    cast: [0.022, 0.008, -0.022],
    negGamma: [0.64, 0.62, 0.56],
    crosstalk: 0.14,
    printContrast: 1.12,
    black: 0.018,
    saturation: 1.15,
    skinProtect: 0.70,
    hue: [
      { at: 95, shift: -14, chroma: 1.30, light: 0.02 },
      { at: 140, shift: -16, chroma: 0.88 },
      { at: 245, shift: -22, chroma: 1.18, light: 0.02 },
      { at: 25, shift: 10, chroma: 1.10 },
    ],
  }),
  "ccd-200": stockParams({
    exposure: -0.03,
    negGamma: [0.60, 0.60, 0.61],
    crosstalk: 0.05,
    printContrast: 1.24,
    shoulder: 1.12,
    toe: 0.78,
    black: 0,
    white: 0.99,
    cast: [-0.012, 0.004, 0.018],
    saturation: 1.14,
    skinProtect: 0.68,
    split: { shadow: [-0.010, 0.006, 0.022], highlight: [0.002, 0.006, 0.012] },
    hue: [
      { at: 140, shift: 8, chroma: 1.22, light: 0.01 },
      { at: 230, shift: -4, chroma: 1.16, light: 0.01 },
      { at: 340, shift: 6, chroma: 1.14 },
    ],
  }),
  "inst-c": stockParams({
    exposure: 0.14,
    printContrast: 0.88,
    toe: 0.78,
    shoulder: 0.70,
    black: 0.042,
    white: 0.970,
    cast: [0.022, 0.014, 0.028],
    saturation: 1.04,
    skinProtect: 0.88,
    split: { shadow: [0.026, -0.012, 0.062], highlight: [0.042, 0.028, 0.002] },
    hue: [
      { at: 140, shift: 16, chroma: 0.92, light: 0.03 },
      { at: 250, shift: 12, chroma: 1.04, light: 0.04 },
    ],
  }),
  "dia-100": stockParams({
    crosstalk: 0.16,
    printContrast: 1.34,
    toe: 1.32,
    shoulder: 1.05,
    black: 0,
    white: 0.992,
    cast: [-0.004, 0.002, 0.010],
    saturation: 1.14,
    skinProtect: 0.84,
    hue: [
      { at: 255, shift: 2, chroma: 1.12, light: -0.04 },
      { at: 140, shift: 6, chroma: 1.18, light: -0.02 },
      { at: 25, shift: -5, chroma: 1.18 },
    ],
  }),
  "flash-35": stockParams({
    negGamma: [0.64, 0.62, 0.56],
    crosstalk: 0.15,
    printContrast: 1.32,
    toe: 1.32,
    shoulder: 1.05,
    cast: [0.014, 0.008, -0.010],
    black: 0.004,
    saturation: 1.00,
    skinProtect: 0.72,
    split: { shadow: [-0.024, 0.012, 0.024], highlight: [0.018, 0.012, -0.006] },
    hue: [
      { at: 245, shift: -24, chroma: 0.82, light: -0.03 },
      { at: 140, shift: 14, chroma: 0.76, light: -0.03 },
      { at: 25, shift: 8, chroma: 1.24 },
    ],
  }),
  "gr-400": stockParams({
    exposure: -0.08,
    printContrast: 1.46,
    toe: 1.55,
    shoulder: 1.15,
    black: 0,
    saturation: 0.72,
    skinProtect: 0.75,
    split: { shadow: [-0.014, -0.012, -0.004] },
    hue: [
      { at: 25, width: 32, shift: 4, chroma: 1.65, light: 0.01 },
      { at: 250, shift: 4, chroma: 0.82, light: -0.05 },
      { at: 140, shift: -10, chroma: 0.68, light: -0.04 },
    ],
  }),
  "chrome-400": stockParams({
    exposure: -0.04,
    printContrast: 1.18,
    toe: 1.18,
    shoulder: 0.82,
    black: 0.016,
    saturation: 0.70,
    cast: [-0.008, 0.004, 0.010],
    skinProtect: 0.74,
    split: { shadow: [-0.020, -0.002, 0.018], highlight: [0.022, 0.014, -0.008] },
    hue: [
      { at: 25, shift: 12, chroma: 0.70, light: -0.02 },
      { at: 245, shift: -14, chroma: 0.72, light: -0.03 },
      { at: 140, shift: -8, chroma: 0.70 },
    ],
  }),
  "mist-200": stockParams({
    exposure: -0.03,
    printContrast: 0.92,
    toe: 0.82,
    shoulder: 0.82,
    black: 0.046,
    white: 0.952,
    saturation: 0.62,
    cast: [-0.018, 0.006, 0.018],
    skinProtect: 0.98,
    split: { shadow: [-0.028, 0.016, 0.028], highlight: [-0.010, 0.006, 0.016] },
    hue: [
      { at: 140, shift: 18, chroma: 0.62, light: 0.02 },
      { at: 250, shift: -12, chroma: 0.72 },
    ],
  }),
  "jade-800": stockParams({
    exposure: -0.14,
    cast: [-0.056, 0.018, 0.052],
    negGamma: [0.56, 0.68, 0.62],
    crosstalk: 0.16,
    printContrast: 1.22,
    toe: 1.12,
    shoulder: 0.88,
    black: 0.012,
    skinProtect: 0.86,
    split: { shadow: [-0.064, 0.068, 0.030], highlight: [0.068, 0.024, -0.052] },
    hue: [
      { at: 25, shift: -8, chroma: 1.35 },
      { at: 140, shift: 26, chroma: 1.22 },
    ],
  }),
  "aero-400": stockParams({
    printContrast: 1.24,
    toe: 1.25,
    black: 0.008,
    skinProtect: 0.40,
    hue: [
      { at: 138, width: 34, shift: -115, chroma: 1.32, light: -0.02 },
      { at: 248, width: 40, shift: -6, chroma: 1.16, light: 0.02 },
    ],
  }),
  "silver-50": stockParams({
    mono: [0.30, 0.59, 0.11],
    printContrast: 1.16,
    toe: 1.05,
    shoulder: 0.88,
    black: 0.014,
  }),
  "noir-800": stockParams({
    mono: [0.46, 0.46, 0.08],
    printContrast: 1.44,
    toe: 1.50,
    black: 0,
  }),
};

export function getFilmLabParams(id: FilmStockId): FilmLabParams | undefined {
  return FILM_LAB_STOCKS[id];
}
