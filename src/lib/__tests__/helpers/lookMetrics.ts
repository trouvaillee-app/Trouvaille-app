import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { srgbToOklab } from "@/lib/filmLab";

export type RgbFn = (r: number, g: number, b: number, u: number, v: number) => [number, number, number];

export interface SampleSet {
  /** Interleaved sRGB 0..255 triplets. */
  rgb: Uint8Array;
  uv: Float32Array;
  count: number;
}

export const ROLL_FILES = [
  "blood-orange.jpg", "blue-passage.jpg", "concrete-passage.jpg", "hill-village.jpg",
  "last-train.jpg", "lit-window.jpg", "rain-bus.jpg", "red-stem.jpg",
  "red-steps.jpg", "tideline.jpg", "underwater-amber.jpg", "volcanic-shore.jpg",
];

export const COLORCHECKER: readonly [number, number, number][] = [
  [115, 82, 68], [194, 150, 130], [98, 122, 157], [87, 108, 67],
  [133, 128, 177], [103, 189, 170], [214, 126, 44], [80, 91, 166],
  [193, 90, 99], [94, 60, 108], [157, 188, 64], [224, 163, 46],
  [56, 61, 150], [70, 148, 73], [175, 54, 60], [231, 199, 31],
  [187, 86, 149], [8, 133, 161], [243, 243, 242], [200, 200, 200],
  [160, 160, 160], [122, 122, 121], [85, 85, 85], [52, 52, 52],
];

export async function loadRollSamples(root: string, w = 160, h = 112): Promise<SampleSet> {
  const dir = path.join(root, "test-assets", "eval");
  const evalFiles = fs
    .readdirSync(dir)
    .filter((name) => name.toLowerCase().endsWith(".jpg"))
    .sort();
  const parts: Buffer[] = [];
  for (const f of evalFiles) {
    const { data } = await sharp(path.join(dir, f)).resize(w, h, { fit: "cover" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    parts.push(data);
  }
  const per = w * h;
  const count = per * parts.length + COLORCHECKER.length;
  const rgb = new Uint8Array(count * 3);
  const uv = new Float32Array(count * 2);
  let o = 0;
  for (const buf of parts) {
    for (let i = 0; i < per; i++) {
      rgb[o * 3] = buf[i * 3];
      rgb[o * 3 + 1] = buf[i * 3 + 1];
      rgb[o * 3 + 2] = buf[i * 3 + 2];
      uv[o * 2] = ((i % w) + 0.5) / w;
      uv[o * 2 + 1] = (Math.floor(i / w) + 0.5) / h;
      o++;
    }
  }
  for (const p of COLORCHECKER) {
    rgb[o * 3] = p[0]; rgb[o * 3 + 1] = p[1]; rgb[o * 3 + 2] = p[2];
    uv[o * 2] = 0.5; uv[o * 2 + 1] = 0.5;
    o++;
  }
  return { rgb, uv, count };
}

export interface LookMetrics {
  chromaRatio: number; // mean OKLab chroma out / in (colored pixels only)
  chromaP90Ratio: number; // p90 chroma out / in -> how punchy the strongest colors stay
  lSpread: number; // (L95-L5) out / in -> contrast retention
  meanLShift: number; // mean OKLab L shift (out - in)
  lift0: number; // gray ramp 0 -> output 0..255 (black lift)
  lift16: number;
  mid128: number;
  white255: number;
  darkShare: number; // share of pixels with output L < 0.18 (deep blacks)
}

function quantile(hist: Float64Array, total: number, q: number): number {
  let acc = 0;
  const target = total * q;
  for (let i = 0; i < hist.length; i++) {
    acc += hist[i];
    if (acc >= target) return i / (hist.length - 1);
  }
  return 1;
}

export function computeMetrics(fn: RgbFn, s: SampleSet): LookMetrics {
  const BINS = 512;
  const hC_in = new Float64Array(BINS);
  const hC_out = new Float64Array(BINS);
  const hL_in = new Float64Array(BINS);
  const hL_out = new Float64Array(BINS);
  let sumCin = 0, sumCout = 0, nC = 0, sumDL = 0, dark = 0;
  for (let i = 0; i < s.count; i++) {
    const r = s.rgb[i * 3], g = s.rgb[i * 3 + 1], b = s.rgb[i * 3 + 2];
    const o = fn(r, g, b, s.uv[i * 2], s.uv[i * 2 + 1]);
    const [Li, ai, bi] = srgbToOklab(r / 255, g / 255, b / 255);
    const [Lo, ao, bo] = srgbToOklab(Math.min(1, Math.max(0, o[0] / 255)), Math.min(1, Math.max(0, o[1] / 255)), Math.min(1, Math.max(0, o[2] / 255)));
    const Ci = Math.hypot(ai, bi);
    const Co = Math.hypot(ao, bo);
    hL_in[Math.min(BINS - 1, Math.round(Li * (BINS - 1)))]++;
    hL_out[Math.min(BINS - 1, Math.round(Lo * (BINS - 1)))]++;
    sumDL += Lo - Li;
    if (Lo < 0.18) dark++;
    if (Ci > 0.02) {
      sumCin += Ci; sumCout += Co; nC++;
      hC_in[Math.min(BINS - 1, Math.round(Math.min(0.4, Ci) / 0.4 * (BINS - 1)))]++;
      hC_out[Math.min(BINS - 1, Math.round(Math.min(0.4, Co) / 0.4 * (BINS - 1)))]++;
    }
  }
  const ramp = (v: number) => {
    const o = fn(v, v, v, 0.5, 0.5);
    return 0.2126 * o[0] + 0.7152 * o[1] + 0.0722 * o[2];
  };
  const inSpread = quantile(hL_in, s.count, 0.95) - quantile(hL_in, s.count, 0.05);
  const outSpread = quantile(hL_out, s.count, 0.95) - quantile(hL_out, s.count, 0.05);
  const p90i = quantile(hC_in, nC, 0.9) * 0.4;
  const p90o = quantile(hC_out, nC, 0.9) * 0.4;
  return {
    chromaRatio: sumCout / Math.max(1e-9, sumCin),
    chromaP90Ratio: p90o / Math.max(1e-9, p90i),
    lSpread: outSpread / Math.max(1e-9, inSpread),
    meanLShift: sumDL / s.count,
    lift0: ramp(0),
    lift16: ramp(16),
    mid128: ramp(128),
    white255: ramp(255),
    darkShare: dark / s.count,
  };
}

/** Subsampled OKLab signature for pairwise look distance. */
export function signature(fn: RgbFn, s: SampleSet, stride = 24): Float32Array {
  const n = Math.floor(s.count / stride);
  const sig = new Float32Array(n * 3);
  for (let k = 0; k < n; k++) {
    const i = k * stride;
    const o = fn(s.rgb[i * 3], s.rgb[i * 3 + 1], s.rgb[i * 3 + 2], s.uv[i * 2], s.uv[i * 2 + 1]);
    const lab = srgbToOklab(Math.min(1, Math.max(0, o[0] / 255)), Math.min(1, Math.max(0, o[1] / 255)), Math.min(1, Math.max(0, o[2] / 255)));
    sig[k * 3] = lab[0]; sig[k * 3 + 1] = lab[1]; sig[k * 3 + 2] = lab[2];
  }
  return sig;
}

export function sigDistance(a: Float32Array, b: Float32Array): number {
  const n = a.length / 3;
  let sum = 0;
  for (let k = 0; k < n; k++) {
    sum += Math.hypot(a[k * 3] - b[k * 3], a[k * 3 + 1] - b[k * 3 + 1], a[k * 3 + 2] - b[k * 3 + 2]);
  }
  return (sum / n) * 100;
}

export function writeJson(file: string, data: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}
