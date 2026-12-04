import type { FilmMoodId, FilmStockId, FilmToneId } from "../types";

export interface FilmLabHueBand {
  at: number; // OKLCh hue center in degrees [0, 360)
  width?: number; // Gaussian sigma in degrees (default 30)
  shift?: number; // Hue shift in degrees (default 0)
  chroma?: number; // Chroma multiplier (default 1)
  light?: number; // Additive OKLCh L delta (default 0)
  density?: number; // Subtractive dye density delta for this hue band (default 0)
}

export interface FilmLabParams {
  mono?: [number, number, number];
  duotone?: {
    shadow: [number, number, number];
    highlight: [number, number, number];
  };
  /** 3-stop museum darkroom paper split-toning for monochrome stocks (Engine v3.5). */
  paperTone?: {
    shadow: [number, number, number];
    mid: [number, number, number];
    highlight: [number, number, number];
  };
  exposure: number;
  cast: [number, number, number];
  negGamma: [number, number, number];
  crosstalk: number;
  /** Optional 3x3 row-major log-exposure interlayer dye-coupler matrix (Engine v3.5). */
  dyeMatrix?: readonly [
    number, number, number,
    number, number, number,
    number, number, number,
  ];
  /** Physical Beer-Lambert subtractive CMY dye darkening on saturated hues (Engine v3.5). */
  colorDensity?: number;
  printContrast: number;
  printBalance: [number, number, number];
  toe: number;
  shoulder: number;
  black: number;
  white: number;
  /** Optional channel-selective physical spectral transfer (e.g., Aerochrome chlorophyll IR). */
  spectralTransfer?: "aerochrome";
  /** Opt-in white-point anchoring for stocks that require lifting neutral white >= 0.955. */
  anchorWhite?: boolean;
  /** Engine v5 smooth upper-highlight shoulder pull (0..0.35) for matte dramatic & cinema prints. */
  highlightPull?: number;
  /** Engine v5 smooth midtone bell sculpting (-0.15..0.15) preserving black/white anchors. */
  midtonePull?: number;
  saturation: number;
  skinProtect: number;
  hue: FilmLabHueBand[];
  splitCurve?: "legacy" | "sculpted";
  split: {
    shadow: [number, number, number];
    midtone?: [number, number, number];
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
  const dm = p.dyeMatrix;
  const out: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const e = dm
      ? dm[c * 3] * logE[0] + dm[c * 3 + 1] * logE[1] + dm[c * 3 + 2] * logE[2]
      : logE[c] + p.crosstalk * (logE[c] - m);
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

interface RangeFit {
  lo: number;
  hi: number;
  tm: number;
  gamma: number;
}

const rangeFitCache = new WeakMap<FilmLabParams, RangeFit>();

/**
 * Re-anchor the density model's black/white endpoints while preserving the analog `tanh` highlight
 * shoulder roll-off: mid-gray (0.18 linear) is pinned via lower-tone gamma, and upper highlights
 * smoothly transition to a concave shoulder exponent (<= 0.90) so highlights roll off softly
 * instead of accelerating linearly to a hard clip.
 */
function getRangeFit(p: FilmLabParams): RangeFit {
  const cached = rangeFitCache.get(p);
  if (cached) return cached;
  const k = getNeutralScalar(p);
  const enc = (v: number): number => {
    const raw = runDensityStage(p, [v, v, v]);
    return (srgbEncode(raw[0] * k) + srgbEncode(raw[1] * k) + srgbEncode(raw[2] * k)) / 3;
  };
  const lo = enc(0);
  const hi = enc(1);
  const mid = enc(0.18);
  const span = Math.max(1e-4, hi - lo);
  const tm = Math.min(0.98, Math.max(0.02, (mid - lo) / span));
  const gamma = Math.min(2.2, Math.max(0.55, Math.log(Math.max(1e-4, mid)) / Math.log(tm)));
  const fit: RangeFit = { lo, hi, tm, gamma };
  rangeFitCache.set(p, fit);
  return fit;
}

function evaluateDensityStage(p: FilmLabParams, rgb: readonly number[]): [number, number, number] {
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
  const { lo, hi, tm, gamma } = getRangeFit(p);
  const span = Math.max(1e-4, hi - lo);
  // Ease any convex range-fit exponent (gamma > 1) back to concave <= 0.94 in the upper highlight
  // shoulder (above L ~ 0.68) so the physical tanh highlight shoulder survives without altering midtones.
  const shoulderCap = Math.min(0.94, 0.84 + clamp01(p.shoulder) * 0.10);
  const hiStart = Math.max(tm + 0.14, 0.68);
  const raw = runDensityStage(p, lin);
  const shape = (c: number): number => {
    const t = clamp01((srgbEncode(raw[c] * k) - lo) / span);
    const hiBlend = smoothstep(hiStart, 1.0, t);
    const effGamma = gamma > shoulderCap ? gamma + (shoulderCap - gamma) * hiBlend : gamma;
    return p.black + (p.white - p.black) * t ** effGamma;
  };
  return [shape(0), shape(1), shape(2)];
}

function evaluateGradeStage(
  p: FilmLabParams,
  dInput: [number, number, number],
  origRgb: readonly number[],
): [number, number, number] {
  let d = dInput;

  // Chlorophyll-selective R/G/B Aerochrome infrared transfer: maps foliage greens -> vivid crimson
  // while keeping human skin tones natural ivory-peach and skies deep cerulean blue.
  if (p.spectralTransfer === "aerochrome") {
    const r0 = clamp01(origRgb[0]);
    const g0 = clamp01(origRgb[1]);
    const b0 = clamp01(origRgb[2]);
    const origLum = 0.2126 * r0 + 0.7152 * g0 + 0.0722 * b0;
    const [inL, inA, inB] = srgbToOklab(r0, g0, b0);
    const [, inC, inH] = oklabToOklch(inL, inA, inB);
    const skinHue = 1 - smoothstep(14, 30, circularDegDist(inH, 55));
    const skinL = smoothstep(0.36, 0.48, inL) * (1 - smoothstep(0.84, 0.94, inL));
    const skinC = smoothstep(0.018, 0.05, inC);
    const skinMask = skinHue * skinL * skinC;

    const gDom = clamp01((g0 - Math.max(r0, b0) - 0.012) / 0.20);
    const ygDom = clamp01((g0 - b0 - 0.045) / 0.30) * clamp01((g0 - r0 + 0.075) / 0.20);
    const irWeight = clamp01(Math.max(gDom, ygDom * 0.76) * (1 - skinMask * 0.88));
    const rCrimson = clamp01(origLum * 1.24 + 0.30 * gDom);
    const gCrimson = clamp01(origLum * 0.30);
    const bCrimson = clamp01(origLum * 0.40 + 0.05 * gDom);
    d = [
      d[0] + (rCrimson - d[0]) * irWeight,
      d[1] + (gCrimson - d[1]) * irWeight,
      d[2] + (bCrimson - d[2]) * irWeight,
    ];

    const blueDom = clamp01((b0 - Math.max(r0, g0)) / 0.24) * (1 - irWeight);
    d = [
      clamp01(d[0] - 0.03 * blueDom),
      clamp01(d[1] + 0.035 * blueDom),
      clamp01(d[2] + 0.065 * blueDom),
    ];
  }

  const hasDensity = Math.abs(p.colorDensity ?? 0) > 1e-4;
  if (!p.mono && (p.hue.length > 0 || Math.abs(p.saturation - 1) > 1e-4 || hasDensity)) {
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
      let bandDensity = 0;
      for (const band of p.hue) {
        const sigma = Math.max(5, band.width ?? 30);
        const dist = circularDegDist(hDeg, band.at);
        const w = Math.exp(-((dist / sigma) ** 2)) * chromaGate;
        hShift += (band.shift ?? 0) * w;
        cMult *= 1 + ((band.chroma ?? 1) - 1) * w;
        lAdd += (band.light ?? 0) * w;
        if (band.density) bandDensity += band.density * w;
      }

      const satFactor = 1 + (p.saturation - 1) * editScale;
      const bandChroma = 1 + (cMult - 1) * editScale;
      const newH = (((hDeg + hShift * editScale) % 360) + 360) % 360;
      const newC = Math.max(0, C * bandChroma * satFactor);

      // Subtractive CMY dye density: saturated pigments absorb light and deepen cleanly
      // while neutral whites/grays stay untouched and skin highlights remain luminous.
      const subDensity = (p.colorDensity ?? 0) + bandDensity;
      let densityDrop = 0;
      if (Math.abs(subDensity) > 1e-4 && newC > 0.008) {
        const hiRoll = 1 - smoothstep(0.76, 0.95, L);
        const skinAtten = 1 - clamp01(p.skinProtect) * 0.72 * skinMask;
        densityDrop = subDensity * Math.min(newC, 0.38) ** 1.35 * 2.1 * hiRoll * skinAtten;
      }

      const newL = clamp01(L + lAdd * editScale - densityDrop);
      const fittedLin = oklchToGamutLinearRgb(newL, newC, newH);
      d = [srgbEncode(fittedLin[0]), srgbEncode(fittedLin[1]), srgbEncode(fittedLin[2])];
    }
  }

  const dispL = 0.2126 * d[0] + 0.7152 * d[1] + 0.0722 * d[2];
  let rOut: number;
  let gOut: number;
  let bOut: number;
  if (p.splitCurve === "sculpted") {
    const shW = (1 - dispL) ** 3.0;
    const hiW = dispL ** 2.4;
    const mid = p.split.midtone;
    const midW = mid ? 4 * dispL * (1 - dispL) * (1 - smoothstep(0.76, 0.96, dispL)) : 0;
    rOut = clamp01(d[0] + p.split.shadow[0] * shW + (mid ? mid[0] * midW : 0) + p.split.highlight[0] * hiW);
    gOut = clamp01(d[1] + p.split.shadow[1] * shW + (mid ? mid[1] * midW : 0) + p.split.highlight[1] * hiW);
    bOut = clamp01(d[2] + p.split.shadow[2] * shW + (mid ? mid[2] * midW : 0) + p.split.highlight[2] * hiW);
  } else {
    const shW = (1 - dispL) * (1 - dispL);
    const hiW = dispL * dispL;
    rOut = clamp01(d[0] + p.split.shadow[0] * shW + p.split.highlight[0] * hiW);
    gOut = clamp01(d[1] + p.split.shadow[1] * shW + p.split.highlight[1] * hiW);
    bOut = clamp01(d[2] + p.split.shadow[2] * shW + p.split.highlight[2] * hiW);
  }

  if (p.mono) {
    const monoLum = clamp01(0.2126 * rOut + 0.7152 * gOut + 0.0722 * bOut);
    if (p.paperTone) {
      // Smooth 3-stop darkroom fiber-paper split-toning via quadratic Bezier over [shadow, mid, highlight]
      const t = monoLum;
      const omt = 1 - t;
      const w0 = omt * omt;
      const w1 = 2 * omt * t;
      const w2 = t * t;
      const { shadow: s, mid: m, highlight: h } = p.paperTone;
      return [
        clamp01(w0 * s[0] + w1 * m[0] + w2 * h[0]),
        clamp01(w0 * s[1] + w1 * m[1] + w2 * h[1]),
        clamp01(w0 * s[2] + w1 * m[2] + w2 * h[2]),
      ];
    }
    if (p.duotone) {
      return [
        clamp01(p.duotone.shadow[0] + (p.duotone.highlight[0] - p.duotone.shadow[0]) * monoLum),
        clamp01(p.duotone.shadow[1] + (p.duotone.highlight[1] - p.duotone.shadow[1]) * monoLum),
        clamp01(p.duotone.shadow[2] + (p.duotone.highlight[2] - p.duotone.shadow[2]) * monoLum),
      ];
    }
    return [monoLum, monoLum, monoLum];
  }

  // Perceptual skin chromaticity anchor (preserves stock luminance/contrast while preventing cool/warm cast overload on skin)
  if (p.skinProtect > 0.001) {
    const [inL, inA, inB] = srgbToOklab(origRgb[0], origRgb[1], origRgb[2]);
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

/**
 * Physically-inspired analog negative + print + perceptual OKLCh film lab model.
 * Operates in the post-AgX display-sRGB domain [0, 1] -> [0, 1].
 */
export function evaluateFilmLab(
  p: FilmLabParams,
  rgb: readonly number[],
  opts?: { gradeOnly?: boolean },
): [number, number, number] {
  const d: [number, number, number] = opts?.gradeOnly
    ? p.mono
      ? (() => {
          const y =
            srgbDecode(rgb[0]) * p.mono[0] +
            srgbDecode(rgb[1]) * p.mono[1] +
            srgbDecode(rgb[2]) * p.mono[2];
          const enc = srgbEncode(y);
          return [enc, enc, enc];
        })()
      : [clamp01(rgb[0]), clamp01(rgb[1]), clamp01(rgb[2])]
    : evaluateDensityStage(p, rgb);
  let out = evaluateGradeStage(p, d, rgb);
  const hiPull = p.highlightPull ?? 0;
  const midPull = p.midtonePull ?? 0;
  if (!opts?.gradeOnly && (Math.abs(hiPull) > 1e-4 || Math.abs(midPull) > 1e-4)) {
    const lum = 0.2126 * out[0] + 0.7152 * out[1] + 0.0722 * out[2];
    const hiW = smoothstep(0.46, 0.98, lum);
    const hiDrop = hiPull * hiW * (0.35 + 0.65 * lum);
    const midBell = 4 * lum * (1 - lum);
    const midShift = midPull * midBell;
    const targetLum = clamp01(lum - hiDrop + midShift);
    const scale = lum > 1e-4 ? targetLum / lum : 1;
    out = [clamp01(out[0] * scale), clamp01(out[1] * scale), clamp01(out[2] * scale)];
  }
  return out;
}

type FilmLabOverride = Omit<Partial<FilmLabParams>, "split"> & {
  split?: {
    shadow?: [number, number, number];
    midtone?: [number, number, number];
    highlight?: [number, number, number];
  };
};

function stockParams(overrides: FilmLabOverride): FilmLabParams {
  return {
    mono: overrides.mono,
    duotone: overrides.duotone,
    paperTone: overrides.paperTone,
    exposure: overrides.exposure ?? 0,
    cast: overrides.cast ?? [0, 0, 0],
    negGamma: overrides.negGamma ?? [0.60, 0.60, 0.60],
    crosstalk: overrides.crosstalk ?? 0.10,
    dyeMatrix: overrides.dyeMatrix,
    colorDensity: overrides.colorDensity,
    printContrast: overrides.printContrast ?? 1.12,
    printBalance: overrides.printBalance ?? [0, 0, 0],
    toe: overrides.toe ?? 1.0,
    shoulder: overrides.shoulder ?? 1.0,
    black: overrides.black ?? 0.012,
    white: overrides.white ?? 0.985,
    spectralTransfer: overrides.spectralTransfer,
    anchorWhite: overrides.anchorWhite,
    highlightPull: overrides.highlightPull,
    midtonePull: overrides.midtonePull,
    saturation: overrides.saturation ?? 1.0,
    skinProtect: overrides.skinProtect ?? 0.5,
    hue: overrides.hue ?? [],
    splitCurve: overrides.splitCurve,
    split: {
      shadow: overrides.split?.shadow ?? [0, 0, 0],
      midtone: overrides.split?.midtone,
      highlight: overrides.split?.highlight ?? [0, 0, 0],
    },
  };
}

/**
 * Scales a look's *color* intent (casts, split tints, saturation, hue-band moves) by k while leaving its tonal
 * curve alone. The range-anchored density model renders color offsets at full strength, so tone/mood recipes
 * authored against the old compressed range are tamed with one calibrated knob instead of re-typing every number.
 */
function scaleColorIntent(p: FilmLabParams, k: number): FilmLabParams {
  const s3 = (a: [number, number, number]): [number, number, number] => [a[0] * k, a[1] * k, a[2] * k];
  return {
    ...p,
    cast: s3(p.cast),
    printBalance: s3(p.printBalance),
    saturation: 1 + (p.saturation - 1) * k,
    split: { shadow: s3(p.split.shadow), highlight: s3(p.split.highlight) },
    hue: p.hue.map((b) => ({
      ...b,
      shift: (b.shift ?? 0) * k,
      chroma: 1 + ((b.chroma ?? 1) - 1) * k,
      light: (b.light ?? 0) * k,
    })),
  };
}

export const TONE_COLOR_STRENGTH = 0.6;

function toneParams(overrides: FilmLabOverride): FilmLabParams {
  const base = stockParams({
    printContrast: 1.0,
    toe: 1.0,
    shoulder: 0.9,
    negGamma: [0.60, 0.60, 0.60],
    crosstalk: 0.08,
    black: 0.006,
    white: 0.992,
    skinProtect: 0.78,
    ...overrides,
  });
  return base.mono ? base : scaleColorIntent(base, TONE_COLOR_STRENGTH);
}

export const FILM_LAB_STOCKS: Partial<Record<FilmStockId, FilmLabParams>> = {
  // Recalibrated empirical 35mm cinema daylight (eliminated CMA-ES 195° cyan spike)
  "aster-400": stockParams({
    exposure: 0.08,
    cast: [0.004, 0.002, -0.008],
    negGamma: [0.58, 0.59, 0.60],
    crosstalk: 0.08,
    colorDensity: 0.16,
    printContrast: 1.18,
    printBalance: [-0.008, -0.004, 0.004],
    toe: 0.96,
    shoulder: 0.84,
    black: 0.034,
    white: 0.974,
    saturation: 1.12,
    skinProtect: 0.84,
    splitCurve: "sculpted",
    split: { shadow: [-0.014, -0.004, 0.012], highlight: [0.006, 0.004, -0.006] },
    hue: [
      { at: 25, width: 28, shift: -4, chroma: 1.18, light: -0.010, density: 0.10 },
      { at: 55, width: 26, shift: 4, chroma: 0.98, light: 0.010 },
      { at: 92, width: 28, shift: -5, chroma: 1.10 },
      { at: 140, width: 30, shift: 6, chroma: 0.92, light: 0.006 },
      { at: 195, width: 28, shift: 4, chroma: 1.08, light: 0.004 },
      { at: 250, width: 30, shift: -4, chroma: 1.08, light: 0.004 },
      { at: 305, width: 28, shift: -8, chroma: 0.94 },
    ],
  }),
  // Recalibrated editorial portrait negative (calm olive-sage foliage, blush-ivory skin, slate-violet blues; zero cyan clip)
  "portrait-400": stockParams({
    exposure: -0.10,
    cast: [0.009, 0.000, -0.008],
    negGamma: [0.59, 0.60, 0.61],
    crosstalk: 0.08,
    colorDensity: 0.18,
    printContrast: 1.24,
    printBalance: [0.005, 0.001, -0.006],
    toe: 1.00,
    shoulder: 0.80,
    black: 0.040,
    white: 0.958,
    saturation: 1.14,
    skinProtect: 0.88,
    splitCurve: "sculpted",
    split: { shadow: [0.020, 0.000, -0.004], highlight: [0.012, 0.005, -0.008] },
    hue: [
      { at: 22, width: 28, shift: 10, chroma: 1.28, light: -0.010 },
      { at: 55, width: 26, shift: 2, chroma: 1.08, light: 0.012 },
      { at: 88, width: 26, shift: 4, chroma: 0.92, light: 0.006 },
      { at: 132, width: 38, shift: -10, chroma: 0.54, light: -0.016 },
      { at: 195, width: 28, shift: -4, chroma: 0.96, light: 0.004 },
      { at: 250, width: 34, shift: 16, chroma: 0.72, light: -0.022 },
      { at: 315, width: 32, shift: 10, chroma: 1.22, light: 0.006 },
    ],
  }),
  // Recalibrated crisp positive Ektachrome slide (lowered printContrast 1.59->1.30, eliminated 195° +35°/1.88x clip)
  "chrome-200": stockParams({
    exposure: 0.08,
    cast: [-0.014, 0.005, 0.020],
    negGamma: [0.58, 0.60, 0.62],
    crosstalk: 0.10,
    colorDensity: 0.12,
    printContrast: 1.30,
    printBalance: [-0.010, 0.002, 0.014],
    toe: 1.08,
    shoulder: 0.94,
    black: 0.006,
    white: 0.984,
    saturation: 1.24,
    skinProtect: 0.84,
    splitCurve: "sculpted",
    split: { shadow: [-0.024, 0.002, 0.022], highlight: [-0.010, 0.006, 0.014] },
    hue: [
      { at: 25, width: 28, shift: -6, chroma: 1.32, light: -0.004, density: 0.06 },
      { at: 55, width: 26, shift: 2, chroma: 1.02, light: 0.014 },
      { at: 92, width: 28, shift: 6, chroma: 1.20, light: 0.012 },
      { at: 140, width: 30, shift: -10, chroma: 1.28, light: 0.016 },
      { at: 195, width: 28, shift: -4, chroma: 1.04, light: 0.014 },
      { at: 245, width: 30, shift: -6, chroma: 1.32, light: -0.006, density: 0.08 },
      { at: 305, width: 28, shift: -8, chroma: 1.04, light: 0.010 },
    ],
  }),
  "vivid-100": stockParams({  // legacy fitted
    exposure: 0.0,
    cast: [-0.012, -0.044, -0.025],
    negGamma: [0.486, 0.543, 0.498],
    crosstalk: 0.071,
    printContrast: 1.55,
    printBalance: [-0.037, -0.013, -0.015],
    toe: 1.087,
    shoulder: 0.971,
    black: 0.0002,
    white: 0.9523,
    saturation: 1.62,
    skinProtect: 0.8,
    split: { shadow: [-0.025, 0.016, -0.001], highlight: [-0.014, -0.038, -0.012] },
    hue: [
      { at: 25, width: 28, shift: 6.1, chroma: 1.15, light: -0.008 },
      { at: 55, width: 28, shift: -14.9, chroma: 1.16, light: -0.05 },
      { at: 90, width: 28, shift: -7, chroma: 1.08, light: 0.052 },
      { at: 140, width: 28, shift: -8.7, chroma: 0.88, light: -0.042 },
      { at: 195, width: 28, shift: 8.0, chroma: 1.15, light: -0.01 },
      { at: 250, width: 28, shift: -17.5, chroma: 0.79 },
      { at: 305, width: 28, shift: -24.6, chroma: 0.61, light: -0.023 },
      { at: 350, width: 28, shift: -0.8, chroma: 0.88, light: -0.03 },
    ],
  }),
  // Recalibrated twilight sapphire landscape film (restored exposure -0.28->+0.02, contrast 1.57->1.22, zero cyan clip)
  "deepblue-200": stockParams({
    exposure: 0.02,
    cast: [-0.026, -0.004, 0.044],
    negGamma: [0.58, 0.60, 0.63],
    crosstalk: 0.12,
    colorDensity: 0.14,
    printContrast: 1.22,
    printBalance: [-0.016, -0.002, 0.028],
    toe: 1.04,
    shoulder: 0.88,
    black: 0.016,
    white: 0.976,
    saturation: 1.28,
    skinProtect: 0.88,
    splitCurve: "sculpted",
    split: { shadow: [-0.024, -0.012, 0.056], highlight: [-0.006, 0.002, 0.016] },
    hue: [
      { at: 25, width: 28, shift: 6, chroma: 1.32, light: -0.004 },
      { at: 55, width: 26, shift: 4, chroma: 1.10, light: -0.004 },
      { at: 90, width: 28, shift: -10, chroma: 1.28, light: -0.004 },
      { at: 140, width: 30, shift: -10, chroma: 1.08, light: -0.006 },
      { at: 222, width: 26, shift: 0, chroma: 0.68, light: 0.004 },
      { at: 264, width: 22, shift: 10, chroma: 1.46, light: -0.020, density: 0.10 },
      { at: 305, width: 28, shift: -12, chroma: 1.08, light: 0.012 },
    ],
  }),
  // Recalibrated golden-hour ISO 100 Ricoh Positive slide (crisp high-contrast blacks, punchy reds, royal-cobalt skies)
  "gold-100": stockParams({
    exposure: 0.04,
    cast: [0.014, 0.002, -0.016],
    negGamma: [0.62, 0.60, 0.57],
    crosstalk: 0.08,
    colorDensity: 0.16,
    printContrast: 1.32,
    printBalance: [0.008, 0.002, -0.010],
    toe: 1.04,
    shoulder: 0.88,
    black: 0.028,
    white: 0.962,
    saturation: 1.28,
    skinProtect: 0.88,
    splitCurve: "sculpted",
    split: { shadow: [0.016, -0.002, -0.016], midtone: [0.008, 0.003, -0.010], highlight: [0.018, 0.007, -0.018] },
    hue: [
      { at: 24, width: 28, shift: -4, chroma: 1.56, light: 0.008 },
      { at: 55, width: 26, shift: 0, chroma: 1.14, light: 0.018 },
      { at: 88, width: 28, shift: -10, chroma: 1.40, light: 0.018 },
      { at: 140, width: 30, shift: -10, chroma: 1.00, light: 0.006 },
      { at: 195, width: 28, shift: -4, chroma: 1.12, light: 0.006 },
      { at: 245, width: 30, shift: 4, chroma: 1.44, light: -0.028, density: 0.12 },
      { at: 305, width: 28, shift: -10, chroma: 0.94, light: 0.008 },
    ],
  }),
  // Engine v5 Mirage (Ref 2 Japanese Golden Dusk): velvety lifted slate-teal shadows, muted sage-cyan sky, luminous golden-apricot highlights
  "teal-200": stockParams({
    exposure: -0.06,
    cast: [-0.004, 0.005, 0.001],
    negGamma: [0.59, 0.59, 0.60],
    dyeMatrix: [
      1.05, -0.03, -0.02,
      -0.02, 1.04, -0.02,
      -0.03, 0.02, 1.01,
    ],
    colorDensity: 0.34,
    printContrast: 1.22,
    printBalance: [0.008, 0.004, -0.012],
    toe: 0.98,
    shoulder: 0.72,
    black: 0.022,
    white: 0.950,
    highlightPull: 0.12,
    midtonePull: -0.016,
    saturation: 0.88,
    skinProtect: 0.88,
    splitCurve: "sculpted",
    split: { shadow: [-0.024, 0.014, 0.026], midtone: [0.008, 0.006, -0.008], highlight: [0.072, 0.026, -0.078] },
    hue: [
      { at: 25, width: 28, shift: 6, chroma: 1.06, light: 0.006, density: 0.14 },
      { at: 58, width: 28, shift: -4, chroma: 1.14, light: 0.020 },
      { at: 90, width: 28, shift: -12, chroma: 1.02, light: 0.008 },
      { at: 138, width: 30, shift: -8, chroma: 0.76, light: -0.018, density: 0.24 },
      { at: 198, width: 26, shift: -4, chroma: 0.86, light: -0.010 },
      { at: 248, width: 30, shift: -18, chroma: 0.82, light: -0.022, density: 0.22 },
    ],
  }),
  "indigo-400": stockParams({  // fitted
    exposure: 0.019,
    cast: [-0.048, 0.034, -0.035],
    negGamma: [0.547, 0.512, 0.558],
    crosstalk: 0.204,
    printContrast: 1.02,
    printBalance: [-0.036, -0.023, -0.013],
    toe: 0.87,
    shoulder: 0.731,
    black: 0.0066,
    white: 0.9504,
    saturation: 0.748,
    skinProtect: 0.8,
    split: { shadow: [0.029, 0.006, 0.03], highlight: [-0.033, -0.054, -0.04] },
    hue: [
      { at: 25, width: 28, shift: -6.4, chroma: 1.3, light: -0.044 },
      { at: 55, width: 28, shift: 4.5, chroma: 1.18, light: -0.019 },
      { at: 90, width: 28, shift: -19.4, chroma: 1.62, light: -0.031 },
      { at: 140, width: 28, shift: -10.1, chroma: 0.94, light: -0.056 },
      { at: 195, width: 28, shift: 31.9, chroma: 1.09, light: -0.071 },
      { at: 250, width: 28, shift: 5.5, chroma: 1.55, light: -0.067 },
      { at: 305, width: 28, shift: -25, chroma: 0.74, light: -0.062 },
      { at: 350, width: 28, shift: 1.7, chroma: 1.31, light: -0.03 },
    ],
  }),
  "astia-100": stockParams({  // fitted
    exposure: 0.233,
    cast: [-0.037, 0.053, -0.054],
    negGamma: [0.519, 0.529, 0.568],
    crosstalk: 0.022,
    printContrast: 0.819,
    printBalance: [-0.023, -0.021, 0.026],
    toe: 0.893,
    shoulder: 0.743,
    black: 0.0285,
    white: 0.9992,
    saturation: 0.921,
    skinProtect: 0.8,
    split: { shadow: [-0.025, -0.033, -0.026], highlight: [0.042, 0.001, -0.022] },
    hue: [
      { at: 25, width: 28, shift: -4.6, chroma: 1.06, light: -0.019 },
      { at: 55, width: 28, shift: 13.6, chroma: 1.12, light: 0.046 },
      { at: 90, width: 28, shift: -10.3, chroma: 1.07, light: 0.033 },
      { at: 140, width: 28, shift: -4.9, chroma: 0.63, light: 0.036 },
      { at: 195, width: 28, shift: 34.5, chroma: 1.09, light: 0.045 },
      { at: 250, width: 28, shift: 11, chroma: 1.14, light: 0.029 },
      { at: 305, width: 28, shift: -22.9, chroma: 0.67, light: 0.051 },
      { at: 350, width: 28, shift: -3.2, chroma: 0.74, light: 0.046 },
    ],
  }),
  "classic-neg": stockParams({
    exposure: -0.04,
    cast: [-0.010, 0.004, 0.010],
    negGamma: [0.58, 0.62, 0.64],
    crosstalk: 0.12,
    printContrast: 1.30,
    toe: 1.45,
    shoulder: 0.80,
    black: 0.012,
    saturation: 0.86,
    skinProtect: 0.80,
    split: { shadow: [-0.030, 0.010, 0.030], highlight: [0.012, 0.012, -0.004] },
    hue: [
      { at: 140, shift: -22, chroma: 0.80 },
      { at: 25, shift: 10, chroma: 0.88 },
      { at: 245, shift: -14, chroma: 1.06, light: -0.02 },
      { at: 85, chroma: 0.90 },
    ],
  }),
  "pro-400h": stockParams({
    exposure: 0.24,
    cast: [-0.020, 0.020, 0.022],
    printBalance: [0.024, 0.046, 0.046],
    negGamma: [0.60, 0.60, 0.60],
    printContrast: 0.88,
    toe: 0.76,
    shoulder: 0.70,
    black: 0.030,
    white: 0.995,
    saturation: 1.00,
    skinProtect: 0.96,
    split: { shadow: [-0.030, 0.036, 0.032], highlight: [-0.010, 0.022, 0.022] },
    hue: [
      { at: 140, shift: 28, chroma: 1.14, light: 0.06 },
      { at: 240, shift: -18, chroma: 1.26, light: 0.06 },
      { at: 60, chroma: 0.98 },
    ],
  }),
  "velvia-50": stockParams({
    exposure: -0.05,
    cast: [-0.006, 0, 0.014],
    negGamma: [0.60, 0.62, 0.64],
    crosstalk: 0.24,
    printContrast: 1.40,
    toe: 1.46,
    black: 0,
    white: 0.992,
    saturation: 1.44,
    skinProtect: 0.86,
    split: { shadow: [-0.012, -0.006, 0.032], highlight: [0, 0.004, 0.006] },
    hue: [
      { at: 255, shift: -8, chroma: 1.38, light: -0.06 },
      { at: 140, shift: -14, chroma: 1.38, light: -0.04 },
      { at: 25, shift: -6, chroma: 1.34 },
      { at: 330, chroma: 1.32 },
    ],
  }),
  "superia-200": stockParams({
    exposure: 0.02,
    cast: [-0.018, 0.024, -0.008],
    negGamma: [0.58, 0.66, 0.58],
    crosstalk: 0.14,
    printContrast: 1.06,
    toe: 0.94,
    shoulder: 0.82,
    black: 0.012,
    saturation: 1.04,
    skinProtect: 0.80,
    split: { shadow: [-0.028, 0.044, -0.004], highlight: [0.006, 0.016, -0.006] },
    hue: [
      { at: 140, shift: 14, chroma: 1.24, light: 0.02 },
      { at: 25, shift: -10, chroma: 1.24 },
      { at: 245, shift: -14, chroma: 1.06 },
    ],
  }),
  "fxn-400": stockParams({
    exposure: 0.07,
    cast: [0, 0.006, 0.002],
    negGamma: [0.58, 0.64, 0.61],
    crosstalk: 0.16,
    printContrast: 1.30,
    toe: 1.32,
    black: 0.004,
    saturation: 1.24,
    skinProtect: 0.74,
    split: { shadow: [-0.026, 0.026, 0.022], highlight: [0.008, 0.014, 0.004] },
    hue: [
      { at: 140, shift: 20, chroma: 1.22, light: -0.02 },
      { at: 25, shift: -6, chroma: 1.38, light: -0.02 },
      { at: 250, shift: -12, chroma: 1.14 },
    ],
  }),
  "indigo-800": stockParams({
    exposure: -0.10,
    cast: [-0.052, 0.004, 0.072],
    printBalance: [0.0, 0.020, 0.032],
    negGamma: [0.54, 0.58, 0.66],
    crosstalk: 0.12,
    printContrast: 1.30,
    toe: 1.38,
    shoulder: 0.86,
    black: 0.022,
    white: 0.995,
    saturation: 0.88,
    skinProtect: 0.94,
    split: { shadow: [-0.036, 0.004, 0.092], highlight: [-0.014, 0.022, 0.046] },
    hue: [
      { at: 255, shift: 12, chroma: 1.42, light: -0.06 },
      { at: 200, shift: 24, chroma: 1.12 },
      { at: 60, chroma: 0.78 },
      { at: 140, shift: 44, chroma: 0.72 },
    ],
  }),
  "cobalt-200": stockParams({
    exposure: 0.06,
    cast: [-0.032, 0.008, 0.044],
    negGamma: [0.56, 0.60, 0.66],
    printContrast: 1.20,
    toe: 1.10,
    saturation: 1.14,
    skinProtect: 0.90,
    split: { shadow: [-0.022, 0.008, 0.042], highlight: [-0.006, 0.014, 0.028] },
    hue: [
      { at: 255, shift: 4, chroma: 1.26, light: -0.02 },
      { at: 140, shift: 18, chroma: 0.96 },
      { at: 60, shift: -4, chroma: 0.92 },
    ],
  }),
  "tung-800": stockParams({
    exposure: 0.02,
    cast: [-0.036, 0.004, 0.044],
    negGamma: [0.58, 0.60, 0.64],
    crosstalk: 0.16,
    printContrast: 1.16,
    toe: 1.10,
    shoulder: 0.78,
    black: 0.014,
    saturation: 1.06,
    skinProtect: 0.88,
    split: { shadow: [-0.034, 0.016, 0.040], highlight: [0.020, 0.006, -0.004] },
    hue: [
      { at: 25, shift: -6, chroma: 1.25 },
      { at: 200, shift: 6, chroma: 1.15 },
      { at: 140, shift: 30, chroma: 0.85 },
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
  "ccd-200": stockParams({
    exposure: 0.26,
    negGamma: [0.60, 0.60, 0.61],
    crosstalk: 0.04,
    printContrast: 1.24,
    printBalance: [-0.004, 0.002, 0.008],
    shoulder: 0.86,
    toe: 0.80,
    black: 0.004,
    white: 0.992,
    cast: [-0.012, 0.004, 0.018],
    saturation: 1.18,
    skinProtect: 0.92,
    splitCurve: "sculpted",
    split: { shadow: [-0.024, 0.008, 0.038], highlight: [-0.004, 0.004, 0.010] },
    hue: [
      { at: 24, width: 28, shift: -4, chroma: 1.16, light: 0.008 },
      { at: 55, width: 26, shift: 4, chroma: 1.02, light: 0.014 },
      { at: 140, width: 32, shift: 12, chroma: 1.22, light: 0.018 },
      { at: 235, width: 34, shift: -8, chroma: 1.26, light: 0.018 },
      { at: 340, width: 28, shift: 2, chroma: 1.08 },
    ],
  }),
  "inst-c": stockParams({
    exposure: 0.04,
    negGamma: [0.46, 0.46, 0.46],
    printContrast: 0.56,
    toe: 0.56,
    shoulder: 0.62,
    black: 0.116,
    white: 0.930,
    cast: [0.008, -0.004, 0.016],
    saturation: 0.94,
    skinProtect: 0.88,
    split: { shadow: [0.016, -0.012, 0.044], highlight: [0.014, 0.008, -0.006] },
    hue: [
      { at: 140, shift: 14, chroma: 0.88, light: 0.02 },
      { at: 250, shift: 14, chroma: 0.98, light: 0.03 },
    ],
  }),
  "classic-400": stockParams({
    exposure: 0.08,
    cast: [0.006, 0.006, -0.004],
    negGamma: [0.61, 0.61, 0.59],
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
  "flash-35": stockParams({
    exposure: 0.34,
    negGamma: [0.61, 0.61, 0.59],
    crosstalk: 0.15,
    printContrast: 1.22,
    toe: 1.18,
    shoulder: 0.96,
    cast: [0.004, 0.004, -0.002],
    black: 0.048,
    white: 0.968,
    saturation: 1.04,
    skinProtect: 0.86,
    split: { shadow: [-0.014, 0.008, 0.036], highlight: [0.006, 0.008, 0.002] },
    hue: [
      { at: 245, shift: -24, chroma: 0.92, light: -0.02 },
      { at: 140, shift: -16, chroma: 0.96, light: 0.01 },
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
    split: { shadow: [-0.020, -0.002, 0.018], highlight: [0.010, 0.008, 0.002] },
    hue: [
      { at: 25, shift: 12, chroma: 0.70, light: -0.02 },
      { at: 245, shift: -14, chroma: 0.72, light: -0.03 },
      { at: 140, shift: -8, chroma: 0.70 },
    ],
  }),
  "mist-200": stockParams({
    exposure: -0.08,
    printContrast: 0.92,
    toe: 0.84,
    shoulder: 0.82,
    black: 0.052,
    white: 0.935,
    saturation: 0.56,
    cast: [-0.018, 0.006, 0.018],
    skinProtect: 0.98,
    split: { shadow: [-0.028, 0.016, 0.028], highlight: [-0.010, 0.006, 0.016] },
    hue: [
      { at: 140, shift: 18, chroma: 0.62, light: 0.02 },
      { at: 250, shift: -12, chroma: 0.72 },
    ],
  }),
  "jade-800": stockParams({
    exposure: -0.18,
    cast: [-0.058, 0.020, 0.052],
    negGamma: [0.56, 0.68, 0.62],
    crosstalk: 0.16,
    printContrast: 1.24,
    toe: 1.14,
    shoulder: 0.88,
    black: 0.012,
    skinProtect: 0.86,
    split: { shadow: [-0.072, 0.074, 0.026], highlight: [0.080, 0.026, -0.062] },
    hue: [
      { at: 25, shift: -8, chroma: 1.38 },
      { at: 140, shift: 28, chroma: 1.26 },
    ],
  }),
  // Chlorophyll-selective R/G/B Aerochrome infrared + terracotta-crimson / cerulean editorial palette (distinct even in urban scenes, clean whites)
  "aero-400": stockParams({
    exposure: 0.06,
    cast: [0.006, -0.003, -0.006],
    negGamma: [0.61, 0.59, 0.60],
    crosstalk: 0.10,
    colorDensity: 0.24,
    printContrast: 1.20,
    printBalance: [0.004, -0.002, -0.004],
    toe: 0.92,
    shoulder: 0.86,
    black: 0.028,
    white: 0.980,
    saturation: 1.22,
    skinProtect: 0.86,
    spectralTransfer: "aerochrome",
    splitCurve: "sculpted",
    split: {
      shadow: [-0.024, -0.012, 0.044],
      midtone: [0.010, -0.004, -0.008],
      highlight: [0.008, 0.002, -0.006],
    },
    hue: [
      { at: 26, width: 32, shift: -6, chroma: 1.48, light: -0.008, density: 0.12 },
      { at: 86, width: 32, shift: -22, chroma: 1.34, light: -0.004 },
      { at: 138, width: 36, shift: -42, chroma: 1.24, light: -0.008 },
      { at: 248, width: 42, shift: -4, chroma: 1.38, light: -0.014, density: 0.10 },
    ],
  }),
  "silver-50": stockParams({
    mono: [0.30, 0.59, 0.11],
    exposure: 0.28,
    printContrast: 0.94,
    toe: 0.84,
    shoulder: 0.8,
    black: 0.022,
    white: 0.974,
  }),
  "noir-800": stockParams({
    mono: [0.46, 0.46, 0.08],
    exposure: 0.16,
    printContrast: 1.22,
    toe: 0.86,
    shoulder: 0.86,
    black: 0.014,
    white: 0.984,
  }),
  // --- Engine v3.5 Flagship Emulsions (MIT-informed spectral curves + subtractive color density) ---
  // Engine v5 Meraki (Ref 1 Japanese Commuter Train 2383 Print): velvety lifted emerald-teal shadows, restrained emerald mids, creamy olive-ivory highlights
  "cine-2383": stockParams({
    exposure: -0.10,
    cast: [-0.018, 0.011, 0.008],
    negGamma: [0.60, 0.59, 0.61],
    dyeMatrix: [
      1.05, -0.03, -0.02,
      -0.02, 1.05, -0.03,
      -0.03, 0.01, 1.02,
    ],
    colorDensity: 0.40,
    printContrast: 1.24,
    printBalance: [-0.002, 0.008, -0.010],
    toe: 1.00,
    shoulder: 0.72,
    black: 0.022,
    white: 0.946,
    highlightPull: 0.14,
    midtonePull: -0.024,
    saturation: 0.84,
    skinProtect: 0.88,
    splitCurve: "sculpted",
    split: {
      shadow: [-0.020, 0.016, 0.022],
      midtone: [-0.022, 0.014, 0.010],
      highlight: [0.026, 0.034, -0.056],
    },
    hue: [
      { at: 26, width: 26, shift: 4, chroma: 1.02, light: -0.004, density: 0.16 },
      { at: 54, width: 26, shift: 2, chroma: 0.96, light: 0.012 },
      { at: 90, width: 28, shift: -8, chroma: 0.86, light: -0.002 },
      { at: 142, width: 30, shift: 22, chroma: 0.84, light: -0.014, density: 0.22 },
      { at: 200, width: 28, shift: -8, chroma: 0.88, light: -0.014 },
      { at: 245, width: 32, shift: -20, chroma: 0.84, light: -0.024, density: 0.24 },
    ],
  }),
  // Engine v5 Solace (Soft Cinema Latitude): airy open-shadow latitude, silky dynamic-range highlight compression, muted foliage/sky, luminous skin
  "eterna-3513": stockParams({
    exposure: 0.08,
    cast: [-0.006, 0.005, 0.002],
    negGamma: [0.56, 0.57, 0.58],
    dyeMatrix: [
      1.03, -0.02, -0.01,
      -0.02, 1.06, -0.04,
      -0.03, 0.02, 1.01,
    ],
    colorDensity: 0.28,
    printContrast: 1.12,
    printBalance: [-0.002, 0.004, 0.0],
    toe: 0.78,
    shoulder: 0.68,
    black: 0.024,
    white: 0.964,
    highlightPull: 0.12,
    midtonePull: 0.018,
    saturation: 0.84,
    skinProtect: 0.88,
    splitCurve: "sculpted",
    split: {
      shadow: [-0.024, 0.020, 0.022],
      midtone: [-0.004, 0.006, 0.002],
      highlight: [0.010, 0.008, -0.006],
    },
    hue: [
      { at: 26, width: 26, shift: 6, chroma: 0.96, light: 0.006, density: 0.12 },
      { at: 54, width: 26, shift: 3, chroma: 1.04, light: 0.024 },
      { at: 90, width: 28, shift: -6, chroma: 0.88, light: 0.008 },
      { at: 142, width: 30, shift: 12, chroma: 0.74, light: -0.010, density: 0.18 },
      { at: 200, width: 28, shift: -8, chroma: 0.78, light: -0.012 },
      { at: 245, width: 34, shift: -14, chroma: 0.78, light: -0.022, density: 0.20 },
    ],
  }),
  "portra-atelier": stockParams({
    exposure: 0.20,
    cast: [0.007, 0.002, -0.005],
    negGamma: [0.56, 0.56, 0.57],
    dyeMatrix: [
      1.04, -0.02, -0.02,
      -0.01, 1.02, -0.01,
      -0.01, -0.02, 1.03,
    ],
    colorDensity: 0.20,
    printContrast: 1.06,
    printBalance: [0.006, 0.002, -0.005],
    toe: 0.72,
    shoulder: 0.78,
    black: 0.024,
    white: 0.992,
    highlightPull: 0.015,
    midtonePull: 0.022,
    saturation: 1.05,
    skinProtect: 0.82,
    splitCurve: "sculpted",
    split: {
      shadow: [-0.006, 0.004, 0.008],
      midtone: [0.009, 0.004, -0.005],
      highlight: [0.010, 0.006, -0.004],
    },
    hue: [
      { at: 25, width: 26, shift: 3, chroma: 1.18, density: 0.12 },
      { at: 55, width: 24, shift: 2, chroma: 1.02, light: 0.024 },
      { at: 86, width: 24, shift: -4, chroma: 1.12, light: 0.010 },
      { at: 142, width: 30, shift: 12, chroma: 0.88, density: 0.10 },
      { at: 200, width: 28, shift: -5, chroma: 1.04, light: 0.010 },
      { at: 246, width: 30, shift: -10, chroma: 0.96, light: 0.016 },
    ],
  }),
  "classic-chrome": stockParams({
    exposure: 0.02,
    cast: [0.0, 0.002, -0.002],
    negGamma: [0.60, 0.61, 0.62],
    dyeMatrix: [
      1.03, -0.02, -0.01,
      -0.01, 1.03, -0.02,
      -0.02, 0.01, 1.01,
    ],
    colorDensity: 0.46,
    printContrast: 1.18,
    printBalance: [0.0, 0.002, -0.002],
    toe: 1.02,
    shoulder: 0.88,
    black: 0.014,
    white: 0.986,
    saturation: 0.80,
    skinProtect: 0.78,
    splitCurve: "sculpted",
    split: {
      shadow: [-0.016, 0.007, 0.014],
      midtone: [-0.002, 0.001, 0.002],
      highlight: [0.004, 0.004, -0.002],
    },
    hue: [
      { at: 25, width: 26, shift: 3, chroma: 0.96, density: 0.24 },
      { at: 52, width: 24, shift: 2, chroma: 0.86, density: 0.14 },
      { at: 90, width: 26, shift: -5, chroma: 0.78, density: 0.14 },
      { at: 140, width: 30, shift: 8, chroma: 0.72, density: 0.24 },
      { at: 198, width: 28, shift: -10, chroma: 0.92, density: 0.14 },
      { at: 246, width: 32, shift: -24, chroma: 0.68, density: 0.18 },
    ],
  }),
  "tokyo-neg": stockParams({
    exposure: 0.16,
    cast: [0.010, 0.002, -0.012],
    negGamma: [0.60, 0.59, 0.62],
    dyeMatrix: [
      1.07, -0.04, -0.03,
      -0.02, 1.05, -0.03,
      -0.03, 0.02, 1.01,
    ],
    colorDensity: 0.28,
    printContrast: 1.16,
    printBalance: [0.006, 0.002, -0.008],
    toe: 0.84,
    shoulder: 0.84,
    black: 0.020,
    white: 0.980,
    saturation: 1.02,
    skinProtect: 0.88,
    splitCurve: "sculpted",
    split: {
      shadow: [-0.036, 0.034, 0.014],
      midtone: [0.008, -0.001, -0.006],
      highlight: [0.020, 0.008, -0.010],
    },
    hue: [
      { at: 26, width: 26, shift: 12, chroma: 1.06, density: 0.18 },
      { at: 54, width: 24, shift: -2, chroma: 0.98, light: 0.012 },
      { at: 92, width: 26, shift: -10, chroma: 0.88, density: 0.12 },
      { at: 142, width: 30, shift: -18, chroma: 0.86, density: 0.22 },
      { at: 198, width: 28, shift: 10, chroma: 1.18, density: 0.12 },
      { at: 245, width: 30, shift: -20, chroma: 0.96, density: 0.14 },
    ],
  }),
  "halide-800t": stockParams({
    exposure: 0.06,
    cast: [-0.034, 0.004, 0.040],
    negGamma: [0.60, 0.60, 0.59],
    dyeMatrix: [
      1.05, -0.03, -0.02,
      -0.02, 1.04, -0.02,
      -0.03, 0.01, 1.02,
    ],
    colorDensity: 0.24,
    printContrast: 1.16,
    printBalance: [-0.016, 0.003, 0.020],
    toe: 0.78,
    shoulder: 0.84,
    black: 0.016,
    white: 0.980,
    saturation: 1.06,
    skinProtect: 0.96,
    splitCurve: "sculpted",
    split: {
      shadow: [-0.036, 0.010, 0.048],
      midtone: [-0.010, 0.003, 0.014],
      highlight: [0.020, 0.010, -0.008],
    },
    hue: [
      { at: 25, width: 26, shift: 6, chroma: 1.26, density: 0.12 },
      { at: 48, width: 24, shift: 8, chroma: 1.06, light: 0.016 },
      { at: 142, width: 30, shift: 16, chroma: 0.86, density: 0.14 },
      { at: 198, width: 28, shift: 6, chroma: 1.24, density: 0.14 },
      { at: 250, width: 30, shift: -6, chroma: 1.26, density: 0.10 },
    ],
  }),
  "pastel-400h": stockParams({
    exposure: 0.24,
    cast: [-0.007, 0.005, 0.009],
    negGamma: [0.54, 0.55, 0.55],
    dyeMatrix: [
      1.01, -0.01, 0.0,
      -0.01, 1.03, -0.02,
      -0.02, 0.01, 1.01,
    ],
    colorDensity: 0.05,
    printContrast: 0.96,
    printBalance: [-0.003, 0.003, 0.005],
    toe: 0.72,
    shoulder: 0.70,
    black: 0.032,
    white: 0.978,
    saturation: 0.94,
    skinProtect: 0.84,
    splitCurve: "sculpted",
    split: {
      shadow: [-0.014, 0.018, 0.026],
      midtone: [-0.001, 0.006, 0.008],
      highlight: [0.014, 0.008, 0.005],
    },
    hue: [
      { at: 25, width: 26, shift: 5, chroma: 0.96, light: 0.020 },
      { at: 55, width: 24, shift: 1, chroma: 0.88, light: 0.024 },
      { at: 144, width: 32, shift: 16, chroma: 0.90, light: 0.020 },
      { at: 198, width: 28, shift: -5, chroma: 1.14, light: 0.020 },
      { at: 245, width: 30, shift: -16, chroma: 0.90, light: 0.026 },
    ],
  }),
  "koda-64": stockParams({
    exposure: -0.06,
    cast: [0.018, 0.004, -0.020],
    negGamma: [0.60, 0.60, 0.62],
    dyeMatrix: [
      1.08, -0.04, -0.04,
      -0.02, 1.03, -0.01,
      -0.02, -0.03, 1.05,
    ],
    colorDensity: 0.44,
    printContrast: 1.24,
    printBalance: [0.011, 0.004, -0.014],
    toe: 0.80,
    shoulder: 0.92,
    black: 0.014,
    white: 0.982,
    saturation: 1.04,
    skinProtect: 0.88,
    splitCurve: "sculpted",
    split: {
      shadow: [0.018, -0.003, -0.022],
      midtone: [0.012, 0.005, -0.012],
      highlight: [0.010, 0.005, -0.010],
    },
    hue: [
      { at: 24, width: 26, shift: 2, chroma: 1.32, density: 0.22 },
      { at: 64, width: 26, shift: -6, chroma: 1.20, density: 0.14 },
      { at: 140, width: 32, shift: -26, chroma: 0.52, light: -0.036, density: 0.30 },
      { at: 196, width: 28, shift: 8, chroma: 1.02, density: 0.18 },
      { at: 248, width: 30, shift: 8, chroma: 1.16, density: 0.18 },
    ],
  }),
  "silver-bleach": stockParams({
    exposure: -0.04,
    cast: [-0.014, -0.002, 0.016],
    negGamma: [0.64, 0.64, 0.65],
    dyeMatrix: [
      1.03, -0.02, -0.01,
      -0.01, 1.02, -0.01,
      -0.02, 0.0, 1.02,
    ],
    colorDensity: 0.46,
    printContrast: 1.34,
    printBalance: [-0.008, 0.0, 0.008],
    toe: 1.14,
    shoulder: 0.90,
    black: 0.008,
    white: 0.990,
    saturation: 0.48,
    skinProtect: 0.62,
    splitCurve: "sculpted",
    split: {
      shadow: [-0.026, -0.006, 0.028],
      midtone: [-0.006, 0.0, 0.006],
      highlight: [0.010, 0.008, -0.002],
    },
    hue: [
      { at: 25, width: 26, shift: 0, chroma: 1.30, density: 0.24 },
      { at: 55, width: 24, shift: 2, chroma: 1.10, light: 0.014 },
      { at: 118, width: 42, shift: -6, chroma: 0.62, density: 0.22 },
      { at: 225, width: 45, shift: -8, chroma: 1.18, density: 0.20 },
    ],
  }),
  "selenium-400": stockParams({
    mono: [0.36, 0.54, 0.10],
    paperTone: {
      shadow: [0.022, 0.018, 0.032],
      mid: [0.502, 0.496, 0.486],
      highlight: [0.986, 0.970, 0.942],
    },
    exposure: -0.04,
    negGamma: [0.61, 0.61, 0.61],
    printContrast: 1.30,
    toe: 1.10,
    shoulder: 0.92,
    black: 0.010,
    white: 0.986,
    saturation: 0,
    skinProtect: 0,
    splitCurve: "sculpted",
  }),
  // --- v1.8 Curated Signature Emulsions (4 [BARU]) ---
  // Solis 400: Sunlit Mediterranean golden-hour negative (airy honey midtones, aqua-turquoise skies, ivory whites, open toe)
  "gold-400": stockParams({
    exposure: 0.16,
    cast: [0.011, 0.003, -0.013],
    negGamma: [0.57, 0.57, 0.55],
    dyeMatrix: [
      1.05, -0.03, -0.02,
      -0.01, 1.03, -0.02,
      -0.02, -0.02, 1.04,
    ],
    colorDensity: 0.18,
    printContrast: 1.06,
    printBalance: [0.007, 0.003, -0.009],
    toe: 0.76,
    shoulder: 0.74,
    black: 0.018,
    white: 0.988,
    highlightPull: 0.028,
    saturation: 1.18,
    skinProtect: 0.86,
    splitCurve: "sculpted",
    split: {
      shadow: [0.022, 0.008, -0.020],
      midtone: [0.022, 0.009, -0.018],
      highlight: [0.009, 0.005, -0.009],
    },
    hue: [
      { at: 26, width: 28, shift: 4, chroma: 1.32, light: 0.008, density: 0.06 },
      { at: 55, width: 26, shift: 2, chroma: 1.16, light: 0.026 },
      { at: 84, width: 28, shift: -10, chroma: 1.42, light: 0.018 },
      { at: 142, width: 30, shift: -18, chroma: 0.88, light: 0.014, density: 0.08 },
      { at: 202, width: 28, shift: -8, chroma: 1.20, light: 0.016 },
      { at: 246, width: 30, shift: -22, chroma: 1.24, light: 0.028 },
    ],
  }),
  // Kyoto 200: Authentic Fujifilm Classic Negative documentary (strong S-curve, copper reds, muted pine-olive greens, cool slate shadows, crisp whites)
  "classic-neg-200": stockParams({
    exposure: -0.04,
    cast: [-0.006, 0.001, 0.007],
    negGamma: [0.60, 0.62, 0.63],
    dyeMatrix: [
      1.08, -0.04, -0.04,
      -0.02, 1.06, -0.04,
      -0.03, 0.02, 1.01,
    ],
    colorDensity: 0.44,
    printContrast: 1.28,
    printBalance: [-0.003, 0.001, 0.004],
    toe: 0.94,
    shoulder: 0.76,
    black: 0.012,
    white: 0.986,
    highlightPull: 0.03,
    saturation: 0.84,
    skinProtect: 0.88,
    splitCurve: "sculpted",
    split: {
      shadow: [-0.042, 0.014, 0.044],
      midtone: [-0.004, 0.002, 0.004],
      highlight: [0.004, 0.002, -0.004],
    },
    hue: [
      { at: 24, width: 26, shift: 20, chroma: 1.22, density: 0.28 },
      { at: 55, width: 24, shift: -4, chroma: 0.90, light: 0.008 },
      { at: 92, width: 26, shift: -14, chroma: 0.80, density: 0.16 },
      { at: 140, width: 34, shift: -18, chroma: 0.62, light: -0.024, density: 0.30 },
      { at: 198, width: 28, shift: -10, chroma: 0.96, density: 0.18 },
      { at: 248, width: 32, shift: -12, chroma: 0.72, light: -0.020, density: 0.22 },
    ],
  }),
  // Alabaster 100: Medium-format architectural daylight negative (bright crisp neutral whites wC<=0.003, calm restrained editorial color)
  "reala-100": stockParams({
    exposure: 0.26,
    cast: [0.0, 0.0, 0.0],
    negGamma: [0.58, 0.58, 0.58],
    dyeMatrix: [
      1.02, -0.01, -0.01,
      -0.01, 1.02, -0.01,
      -0.01, -0.01, 1.02,
    ],
    colorDensity: 0.24,
    printContrast: 1.24,
    printBalance: [0.0, 0.0, 0.0],
    toe: 0.94,
    shoulder: 0.94,
    black: 0.004,
    white: 0.996,
    saturation: 0.88,
    skinProtect: 0.92,
    splitCurve: "sculpted",
    split: {
      shadow: [-0.004, 0.0, 0.004],
      midtone: [0.0, 0.0, 0.0],
      highlight: [0.0, 0.0, 0.0],
    },
    hue: [
      { at: 24, width: 26, shift: 0, chroma: 1.06, density: 0.14 },
      { at: 55, width: 24, shift: 0, chroma: 0.94, light: 0.018 },
      { at: 142, width: 30, shift: -4, chroma: 0.88, density: 0.14 },
      { at: 246, width: 30, shift: 0, chroma: 1.08, density: 0.14 },
    ],
  }),
  // Nocturne 500T: High-latitude twilight & neon cinema stock (open indigo-emerald shadow beds + warm sodium-amber highlights)
  "night-500t": stockParams({
    exposure: 0.08,
    cast: [-0.016, 0.004, 0.018],
    negGamma: [0.58, 0.59, 0.58],
    dyeMatrix: [
      1.06, -0.03, -0.03,
      -0.02, 1.05, -0.03,
      -0.03, 0.02, 1.01,
    ],
    colorDensity: 0.24,
    printContrast: 1.12,
    printBalance: [-0.006, 0.003, 0.008],
    toe: 0.70,
    shoulder: 0.80,
    black: 0.026,
    white: 0.976,
    saturation: 1.16,
    skinProtect: 0.90,
    splitCurve: "sculpted",
    split: {
      shadow: [-0.054, 0.026, 0.076],
      midtone: [0.018, 0.006, -0.016],
      highlight: [0.044, 0.022, -0.032],
    },
    hue: [
      { at: 22, width: 28, shift: -6, chroma: 1.44, light: 0.008, density: 0.10 },
      { at: 54, width: 26, shift: 4, chroma: 1.10, light: 0.020 },
      { at: 86, width: 26, shift: -12, chroma: 1.28, light: 0.014 },
      { at: 142, width: 30, shift: 26, chroma: 0.92, density: 0.14 },
      { at: 200, width: 28, shift: 6, chroma: 1.22, density: 0.12 },
      { at: 250, width: 30, shift: -14, chroma: 1.24, density: 0.12 },
    ],
  }),
  // --- Engine v5 Authentic iOS Dramatic Trio & Noir B&W ---
  // Nemesis (Dramatic): Muted editorial chroma, matte pulled highlights, deep sculpted shadows, darkened dramatic skies
  "dramatic-neutral": stockParams({
    exposure: -0.24,
    cast: [-0.006, -0.002, 0.008],
    negGamma: [0.64, 0.64, 0.64],
    colorDensity: 0.38,
    printContrast: 1.44,
    printBalance: [-0.003, 0.0, 0.005],
    toe: 1.30,
    shoulder: 0.72,
    black: 0.003,
    white: 0.952,
    highlightPull: 0.14,
    midtonePull: -0.055,
    anchorWhite: false,
    saturation: 0.68,
    skinProtect: 0.86,
    splitCurve: "sculpted",
    split: {
      shadow: [-0.014, -0.002, 0.018],
      midtone: [-0.006, -0.001, 0.009],
      highlight: [0.002, 0.002, 0.002],
    },
    hue: [
      { at: 25, width: 26, shift: -2, chroma: 1.12, density: 0.24 },
      { at: 54, width: 24, shift: 1, chroma: 0.94, light: 0.008 },
      { at: 90, width: 26, shift: -8, chroma: 0.80, light: -0.010 },
      { at: 142, width: 30, shift: -6, chroma: 0.72, light: -0.016, density: 0.26 },
      { at: 245, width: 34, shift: -6, chroma: 0.82, light: -0.032, density: 0.30 },
    ],
  }),
  // Metanoia (Dramatic Warm): Muted matte dramatic curve + restrained golden-amber midtones & espresso shadows
  "dramatic-warm": stockParams({
    exposure: -0.20,
    cast: [0.012, 0.003, -0.013],
    negGamma: [0.63, 0.63, 0.62],
    colorDensity: 0.30,
    printContrast: 1.38,
    printBalance: [0.006, 0.002, -0.009],
    toe: 1.24,
    shoulder: 0.74,
    black: 0.004,
    white: 0.955,
    highlightPull: 0.12,
    midtonePull: -0.045,
    anchorWhite: false,
    saturation: 0.74,
    skinProtect: 0.90,
    splitCurve: "sculpted",
    split: {
      shadow: [0.012, 0.002, -0.014],
      midtone: [0.010, 0.004, -0.010],
      highlight: [0.026, 0.014, -0.022],
    },
    hue: [
      { at: 26, width: 24, shift: 2, chroma: 1.10, density: 0.18 },
      { at: 54, width: 24, shift: 2, chroma: 0.96, light: 0.010 },
      { at: 86, width: 28, shift: -6, chroma: 0.88 },
      { at: 142, width: 30, shift: -10, chroma: 0.72, light: -0.014, density: 0.22 },
      { at: 242, width: 32, shift: -4, chroma: 0.78, light: -0.026, density: 0.26 },
    ],
  }),
  // Boreal (Dramatic Cool): Muted matte dramatic curve + clear slate-steel architectural coolness
  "dramatic-cool": stockParams({
    exposure: -0.18,
    cast: [-0.018, 0.003, 0.024],
    negGamma: [0.61, 0.62, 0.65],
    colorDensity: 0.26,
    printContrast: 1.38,
    printBalance: [-0.011, 0.003, 0.018],
    toe: 1.24,
    shoulder: 0.72,
    black: 0.003,
    white: 0.954,
    highlightPull: 0.13,
    midtonePull: -0.042,
    anchorWhite: false,
    saturation: 0.76,
    skinProtect: 0.88,
    splitCurve: "sculpted",
    split: {
      shadow: [-0.042, 0.012, 0.058],
      midtone: [-0.018, 0.004, 0.026],
      highlight: [-0.018, 0.008, 0.032],
    },
    hue: [
      { at: 24, width: 26, shift: -2, chroma: 1.08, density: 0.18 },
      { at: 54, width: 24, shift: -1, chroma: 0.94, light: 0.008 },
      { at: 142, width: 30, shift: 16, chroma: 0.78, light: -0.012, density: 0.20 },
      { at: 242, width: 34, shift: -4, chroma: 0.98, light: -0.022, density: 0.22 },
    ],
  }),
  // Void (Noir Dramatic B&W): Deep ink blacks, red-weighted panchromatic sky darkening, matte silver highlights
  "mono-dramatic": stockParams({
    mono: [0.58, 0.34, 0.08],
    exposure: -0.14,
    negGamma: [0.64, 0.64, 0.64],
    printContrast: 1.44,
    toe: 1.28,
    shoulder: 0.78,
    black: 0.002,
    white: 0.968,
    highlightPull: 0.10,
    midtonePull: -0.035,
    saturation: 0,
    skinProtect: 0,
    splitCurve: "sculpted",
  }),
  // Lumen (Silvertone B&W): High-key luminous platinum-silver midtones with cool silver shadows & pearlescent whites
  "silvertone-100": stockParams({
    mono: [0.20, 0.70, 0.10],
    paperTone: {
      shadow: [0.016, 0.018, 0.028],
      mid: [0.516, 0.516, 0.520],
      highlight: [0.994, 0.991, 0.984],
    },
    exposure: 0.42,
    negGamma: [0.56, 0.56, 0.56],
    printContrast: 1.24,
    toe: 0.70,
    shoulder: 0.94,
    black: 0.018,
    white: 0.995,
    saturation: 0,
    skinProtect: 0,
    splitCurve: "sculpted",
  }),
  // Verite (Tri-X 400 Documentary B&W): Classic silver reportage curve with bold blacks & tactile highlight bite
  "tri-400": stockParams({
    mono: [0.40, 0.48, 0.12],
    exposure: 0.02,
    negGamma: [0.62, 0.62, 0.62],
    printContrast: 1.34,
    toe: 1.06,
    shoulder: 0.88,
    black: 0.008,
    white: 0.986,
    saturation: 0,
    skinProtect: 0,
    splitCurve: "sculpted",
  }),
};

export const FILM_LAB_MOODS: Partial<Record<FilmMoodId, FilmLabParams>> = {
  // Recalibrated sunset apricot-gold × violet-twilight dusk wash (open shadow toe, 0% crush, distinct sunset drama)
  "magic-hour": stockParams({
    exposure: -0.08,
    cast: [0.026, -0.006, -0.018],
    negGamma: [0.58, 0.58, 0.57],
    crosstalk: 0.10,
    printContrast: 1.20,
    printBalance: [0.014, -0.004, -0.010],
    toe: 0.78,
    shoulder: 0.78,
    black: 0.012,
    white: 0.984,
    saturation: 1.26,
    skinProtect: 0.74,
    splitCurve: "sculpted",
    split: { shadow: [0.036, -0.032, 0.068], highlight: [0.064, 0.018, -0.048] },
    hue: [
      { at: 25, width: 28, shift: -4, chroma: 1.28, light: -0.004 },
      { at: 62, width: 28, shift: 4, chroma: 1.30, light: 0.012 },
      { at: 90, width: 28, shift: -10, chroma: 1.24 },
      { at: 140, width: 28, shift: 8, chroma: 0.84 },
      { at: 195, width: 28, shift: -4, chroma: 1.06 },
      { at: 250, width: 28, shift: 24, chroma: 1.24, light: -0.014 },
      { at: 320, width: 32, shift: 10, chroma: 1.38, light: 0.006 },
    ],
  }),
  "steel-blue": stockParams({
    exposure: -0.06,
    cast: [-0.028, -0.008, 0.024],
    negGamma: [0.56, 0.58, 0.59],
    crosstalk: 0.06,
    printContrast: 1.08,
    printBalance: [-0.016, -0.004, 0.028],
    toe: 0.86,
    shoulder: 0.84,
    black: 0.008,
    white: 0.986,
    saturation: 0.94,
    skinProtect: 0.64,
    splitCurve: "sculpted",
    split: { shadow: [-0.024, -0.012, 0.024], highlight: [-0.006, -0.004, 0.014] },
    hue: [
      { at: 25, width: 28, shift: -2, chroma: 1.08 },
      { at: 55, width: 28, shift: 4, chroma: 0.92, light: 0.008 },
      { at: 90, width: 28, shift: -8, chroma: 1.02 },
      { at: 140, width: 28, shift: 4, chroma: 0.94 },
      { at: 195, width: 28, shift: -2, chroma: 1.06 },
      { at: 250, width: 28, shift: 3, chroma: 1.20 },
      { at: 305, width: 28, shift: -10, chroma: 1.00 },
    ],
  }),
  "after-hours": stockParams({
    exposure: 0.10,
    printContrast: 1.22,
    toe: 1.05,
    black: 0.004,
    saturation: 0.92,
    cast: [-0.010, 0, 0.016],
    skinProtect: 0.82,
    split: { shadow: [-0.020, -0.004, 0.036], highlight: [0.004, 0.006, 0.008] },
    hue: [{ at: 250, chroma: 1.15, light: -0.04 }],
  }),
  "pocket-400": stockParams({
    exposure: 0.12,
    cast: [0.004, 0.018, -0.004],
    printContrast: 1.18,
    black: 0.02,
    saturation: 1.08,
    skinProtect: 0.78,
    split: { shadow: [-0.010, 0.026, 0.004], highlight: [0.012, 0.016, -0.006] },
    hue: [{ at: 140, shift: -8, chroma: 1.12 }],
  }),
  "amber-room": stockParams({
    exposure: -0.18,
    cast: [0.068, 0.012, -0.088],
    negGamma: [0.66, 0.60, 0.50],
    printContrast: 1.26,
    shoulder: 0.84,
    black: 0.008,
    white: 0.974,
    saturation: 1.12,
    skinProtect: 0.84,
    splitCurve: "sculpted",
    split: {
      shadow: [0.042, 0.008, -0.054],
      midtone: [0.052, 0.016, -0.064],
      highlight: [0.090, 0.030, -0.090],
    },
    hue: [
      { at: 55, shift: -8, chroma: 1.32 },
      { at: 90, shift: -18, chroma: 1.34 },
      { at: 140, shift: -26, chroma: 0.72 },
      { at: 250, shift: -10, chroma: 0.50, light: -0.06 },
    ],
  }),
  "sunset-flash": stockParams({
    exposure: 0.14,
    cast: [0.018, 0.004, -0.018],
    saturation: 1.42,
    printContrast: 1.24,
    toe: 1.25,
    skinProtect: 0.76,
    split: { shadow: [0.008, -0.004, -0.012], highlight: [0.024, 0.008, -0.016] },
    hue: [
      { at: 25, chroma: 1.32 },
      { at: 245, shift: -16, chroma: 1.25, light: 0.02 },
      { at: 140, shift: -6, chroma: 1.15 },
    ],
  }),
  "hong-kong": stockParams({
    exposure: -0.14,
    cast: [-0.044, 0.032, 0.016],
    negGamma: [0.54, 0.68, 0.62],
    crosstalk: 0.16,
    printContrast: 1.26,
    toe: 1.18,
    black: 0.002,
    saturation: 1.12,
    skinProtect: 0.84,
    split: { shadow: [-0.070, 0.068, 0.032], highlight: [0.064, 0.024, -0.044] },
    hue: [
      { at: 25, shift: -8, chroma: 1.42 },
      { at: 140, shift: 32, chroma: 1.26 },
    ],
  }),
  "emerald-dusk": stockParams({
    exposure: -0.10,
    saturation: 0.82,
    skinProtect: 0.86,
    split: { shadow: [-0.040, 0.040, 0.020], highlight: [-0.004, 0.010, 0.004] },
    hue: [
      { at: 140, shift: 30, chroma: 1.10, light: -0.04 },
      { at: 60, chroma: 0.80 },
      { at: 25, chroma: 0.85 },
    ],
  }),
  "matte-35": stockParams({
    exposure: -0.04,
    printContrast: 0.86,
    black: 0.075,
    white: 0.935,
    saturation: 0.64,
    skinProtect: 0.82,
    split: { shadow: [0.004, 0.010, 0.006], highlight: [0.008, 0.006, 0] },
    hue: [
      { at: 140, shift: -16, chroma: 0.68 },
      { at: 245, chroma: 0.68 },
    ],
  }),
  "sea-glow": stockParams({
    exposure: 0.36,
    printContrast: 0.94,
    toe: 0.80,
    black: 0.024,
    saturation: 1.02,
    cast: [-0.024, 0.010, 0.028],
    skinProtect: 0.88,
    split: { shadow: [-0.028, 0.028, 0.042], highlight: [-0.010, 0.012, 0.018] },
    hue: [
      { at: 245, shift: -14, chroma: 1.20, light: 0.05 },
      { at: 140, shift: 22, chroma: 0.96 },
    ],
  }),
  "sunlit-halo": stockParams({
    exposure: 0.20,
    printContrast: 0.84,
    shoulder: 0.68,
    black: 0.035,
    saturation: 0.86,
    skinProtect: 0.84,
    split: { shadow: [0.020, -0.004, 0.030], highlight: [0.016, 0.006, 0.010] },
    hue: [{ at: 350, chroma: 1.10 }],
  }),
  rainlight: stockParams({
    exposure: -0.25,
    cast: [-0.056, 0.006, 0.074],
    negGamma: [0.54, 0.58, 0.68],
    printContrast: 1.28,
    toe: 1.28,
    saturation: 1.36,
    skinProtect: 0.90,
    split: { shadow: [-0.062, 0.008, 0.098], highlight: [-0.012, 0.024, 0.038] },
    hue: [
      { at: 25, chroma: 1.46 },
      { at: 140, shift: 32, chroma: 0.88 },
      { at: 250, chroma: 1.50, light: -0.04 },
      { at: 60, chroma: 1.02 },
    ],
  }),
  "bleach-bypass": stockParams({
    printContrast: 1.50,
    toe: 1.60,
    shoulder: 1.10,
    saturation: 0.45,
    black: 0,
    skinProtect: 0.40,
    split: { shadow: [-0.010, -0.006, 0.004], highlight: [0.004, 0.004, 0.008] },
  }),
  "y2k-digicam": stockParams({
    exposure: 0.08,
    crosstalk: 0.04,
    printContrast: 1.22,
    shoulder: 1.20,
    toe: 0.80,
    black: 0,
    white: 0.995,
    cast: [-0.012, 0, 0.018],
    saturation: 1.18,
    skinProtect: 0.72,
    split: { shadow: [-0.006, 0.004, 0.016], highlight: [0, 0.006, 0.016] },
    hue: [
      { at: 330, chroma: 1.20 },
      { at: 200, chroma: 1.20 },
    ],
  }),
};

export const FILM_LAB_TONES: Partial<Record<FilmToneId, FilmLabParams>> = {
  "blue-hour": toneParams({
    cast: [-0.065, -0.008, 0.080],
    printContrast: 1.16,
    toe: 1.20,
    saturation: 0.96,
    split: { shadow: [-0.060, -0.014, 0.100], highlight: [-0.024, 0.008, 0.042] },
    hue: [
      { at: 250, chroma: 1.38, light: -0.05 },
      { at: 60, chroma: 0.82 },
    ],
  }),
  "amber-veil": toneParams({
    cast: [0.026, 0.036, -0.068],
    printBalance: [0.024, 0.028, -0.030],
    printContrast: 1.08,
    saturation: 1.28,
    split: { shadow: [-0.014, 0.026, -0.024], highlight: [0.050, 0.056, -0.056] },
    hue: [
      { at: 100, shift: 6, chroma: 1.44, light: 0.03 },
      { at: 140, shift: -18, chroma: 1.28 },
    ],
  }),
  "white-light": toneParams({
    saturation: 0.56,
    cast: [-0.010, 0.0, 0.012],
    printBalance: [0.038, 0.042, 0.048],
    printContrast: 0.92,
    black: 0.040,
    white: 0.996,
    split: { shadow: [0.004, 0.006, 0.016], highlight: [0.012, 0.014, 0.024] },
  }),
  "soft-rain": toneParams({
    exposure: 0.10,
    cast: [-0.044, 0.050, 0.028],
    printBalance: [0.002, 0.040, 0.026],
    printContrast: 1.00,
    black: 0.020,
    saturation: 1.28,
    split: { shadow: [-0.046, 0.072, 0.046], highlight: [-0.020, 0.050, 0.030] },
    hue: [{ at: 140, shift: 28, chroma: 1.38, light: 0.05 }],
  }),
  // Recalibrated 55% softer highlight tint (porcelain blush whites, cool rose-blossom petal shadows)
  "rose-dusk": toneParams({
    exposure: 0.34,
    cast: [0.036, -0.042, 0.056],
    printBalance: [0.016, -0.014, 0.024],
    printContrast: 0.96,
    toe: 0.82,
    black: 0.032,
    saturation: 1.20,
    split: { shadow: [0.052, -0.042, 0.072], highlight: [0.024, -0.012, 0.024] },
    hue: [
      { at: 350, chroma: 1.64, light: 0.028 },
      { at: 25, shift: -16, chroma: 1.20 },
      { at: 140, chroma: 0.60 },
      { at: 235, shift: 10, chroma: 1.12 },
    ],
  }),
  // [BARU] Warm Ivory: bright matte-parchment warm cream print wash with muted cool tones & airy paper highlights
  "warm-ivory": toneParams({
    exposure: 0.40,
    cast: [0.074, 0.050, -0.104],
    printBalance: [0.040, 0.028, -0.058],
    printContrast: 0.92,
    toe: 0.74,
    shoulder: 0.78,
    black: 0.042,
    white: 0.992,
    saturation: 1.18,
    split: { shadow: [0.038, 0.026, -0.054], highlight: [0.068, 0.046, -0.082] },
    hue: [
      { at: 25, shift: 10, chroma: 0.88 },
      { at: 55, chroma: 1.18, light: 0.024 },
      { at: 90, shift: -4, chroma: 1.44, light: 0.018 },
      { at: 140, shift: -22, chroma: 0.66 },
      { at: 245, shift: -14, chroma: 0.48 },
    ],
  }),
  smoke: toneParams({
    printBalance: [-0.032, -0.032, -0.028],
    saturation: 0.30,
    printContrast: 1.28,
    toe: 1.38,
    black: 0.004,
    split: { shadow: [-0.016, -0.012, -0.004], highlight: [0.006, 0.004, 0.002] },
  }),
  "neon-mist": toneParams({
    cast: [-0.062, 0.048, 0.010],
    printBalance: [-0.028, 0.008, -0.012],
    printContrast: 1.18,
    toe: 1.24,
    saturation: 1.04,
    split: { shadow: [-0.072, 0.072, 0.026], highlight: [0.014, 0.026, -0.014] },
    hue: [
      { at: 140, shift: 28, chroma: 1.32, light: -0.03 },
      { at: 25, chroma: 1.22 },
    ],
  }),
  "velvet-plum": scaleColorIntent(toneParams({
    cast: [0.036, -0.046, 0.068],
    printBalance: [-0.006, -0.032, 0.022],
    printContrast: 1.20,
    toe: 1.26,
    saturation: 0.98,
    split: { shadow: [0.056, -0.052, 0.092], highlight: [0.024, -0.008, 0.034] },
    hue: [
      { at: 300, chroma: 1.42, light: -0.03 },
      { at: 250, shift: 18, chroma: 1.20 },
    ],
  }), 0.82),
  "warm-ochre": toneParams({
    cast: [0.062, 0.008, -0.072],
    printBalance: [0.024, -0.004, -0.044],
    printContrast: 1.12,
    saturation: 1.06,
    split: { shadow: [0.024, 0.004, -0.034], highlight: [0.068, 0.022, -0.058] },
    hue: [
      { at: 45, shift: -6, chroma: 1.28 },
      { at: 245, chroma: 0.74 },
    ],
  }),
  azure: toneParams({
    exposure: 0.26,
    cast: [-0.064, 0.022, 0.088],
    printBalance: [-0.022, 0.030, 0.074],
    printContrast: 0.96,
    saturation: 1.84,
    split: { shadow: [-0.048, 0.032, 0.102], highlight: [-0.028, 0.036, 0.088] },
    hue: [
      { at: 245, shift: -16, chroma: 1.74, light: 0.08 },
      { at: 200, chroma: 1.58, light: 0.05 },
    ],
  }),
  cyanotype: toneParams({
    mono: [0.30, 0.59, 0.11],
    printContrast: 1.30,
    duotone: { shadow: [0.01, 0.04, 0.13], highlight: [0.94, 0.975, 1.0] },
  }),
};

/**
 * Opt-in white point anchor: only lifts white when a stock explicitly sets `anchorWhite: true`,
 * preserving intentional warm/creamy paper white ceilings (e.g., Saudade 0.930, Solace 0.974).
 */
function anchorWhite(p: FilmLabParams, minWhite = 0.955): FilmLabParams {
  if (p.mono || !p.anchorWhite) return p;
  let out = p;
  for (let i = 0; i < 5; i++) {
    const w = evaluateFilmLab(out, [1, 1, 1]);
    const luma = 0.2126 * w[0] + 0.7152 * w[1] + 0.0722 * w[2];
    if (luma >= minWhite) break;
    out = { ...out, white: Math.min(1.06, out.white + (minWhite - luma) * 1.15) };
  }
  return out;
}

const anchoredCache = new Map<FilmLabParams, FilmLabParams>();
function anchored(p: FilmLabParams | undefined): FilmLabParams | undefined {
  if (!p) return undefined;
  let a = anchoredCache.get(p);
  if (!a) {
    a = anchorWhite(p);
    anchoredCache.set(p, a);
  }
  return a;
}

export function getFilmLabParams(id: FilmStockId): FilmLabParams | undefined {
  return anchored(FILM_LAB_STOCKS[id]);
}

export function getMoodLabParams(id: FilmMoodId): FilmLabParams | undefined {
  return anchored(FILM_LAB_MOODS[id]);
}

export function getToneLabParams(id: FilmToneId): FilmLabParams | undefined {
  return anchored(FILM_LAB_TONES[id]);
}
