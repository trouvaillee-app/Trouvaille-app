import { describe, expect, it } from "vitest";
import { getFlashExposureGain, getFlashHighlightChroma } from "@/lib/flashGrade";
import { samplePrintLut, V3_LUT_SIZE } from "@/lib/printLut";
import { applyOrganicFilmGrainCPU, grainCellsAcrossShortEdge } from "@/lib/shaders/filmGrain";
import { triangularDither } from "@/lib/shaders/v3Pipeline";

function buildIdentityLut(size: number): Uint8Array {
  const lut = new Uint8Array(size ** 3 * 4);
  const last = size - 1;
  for (let g = 0; g < size; g++) {
    for (let b = 0; b < size; b++) {
      for (let r = 0; r < size; r++) {
        const at = ((g * size + b) * size + r) * 4;
        lut[at] = Math.round((r / last) * 255);
        lut[at + 1] = Math.round((g / last) * 255);
        lut[at + 2] = Math.round((b / last) * 255);
        lut[at + 3] = 255;
      }
    }
  }
  return lut;
}

function sampleTrilinearRef(lut: Uint8Array, size: number, r: number, g: number, b: number): [number, number, number] {
  const last = size - 1;
  const x = (r * last) / 255;
  const y = (g * last) / 255;
  const z = (b * last) / 255;
  const ix = Math.min(last - 1, Math.floor(x));
  const iy = Math.min(last - 1, Math.floor(y));
  const iz = Math.min(last - 1, Math.floor(z));
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const p = ((iy * size + iz) * size + ix) * 4;
  const row = size * size * 4;
  const slice = size * 4;
  const out: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const a = p + c;
    const near =
      (lut[a] * (1 - fx) + lut[a + 4] * fx) * (1 - fy) +
      (lut[a + row] * (1 - fx) + lut[a + row + 4] * fx) * fy;
    const far =
      (lut[a + slice] * (1 - fx) + lut[a + slice + 4] * fx) * (1 - fy) +
      (lut[a + slice + row] * (1 - fx) + lut[a + slice + row + 4] * fx) * fy;
    out[c] = near + (far - near) * fz;
  }
  return out;
}

describe("W2 rendering quality", () => {
  it("evaluates tetrahedral LUT interpolation as exact identity and closely tracks smooth LUTs", () => {
    const idLut = buildIdentityLut(V3_LUT_SIZE);
    const out = [0, 0, 0];
    const samples: [number, number, number][] = [
      [0, 0, 0],
      [255, 255, 255],
      [194, 150, 130],
      [37, 118, 211],
      [255, 128, 17],
      [12, 240, 99],
    ];
    for (const [r, g, b] of samples) {
      samplePrintLut(idLut, r, g, b, out);
      expect(out[0]).toBeCloseTo(r, 0);
      expect(out[1]).toBeCloseTo(g, 0);
      expect(out[2]).toBeCloseTo(b, 0);
    }

    // Smooth nonlinear 33³ curve: tetrahedral should stay within 1 LSB of trilinear
    const smoothLut = new Uint8Array(V3_LUT_SIZE ** 3 * 4);
    const last = V3_LUT_SIZE - 1;
    for (let g = 0; g < V3_LUT_SIZE; g++) {
      for (let b = 0; b < V3_LUT_SIZE; b++) {
        for (let r = 0; r < V3_LUT_SIZE; r++) {
          const at = ((g * V3_LUT_SIZE + b) * V3_LUT_SIZE + r) * 4;
          smoothLut[at] = Math.round(255 * Math.pow(r / last, 0.92));
          smoothLut[at + 1] = Math.round(255 * Math.pow(g / last, 1.04));
          smoothLut[at + 2] = Math.round(255 * Math.pow(b / last, 1.08));
          smoothLut[at + 3] = 255;
        }
      }
    }
    let maxDiff = 0;
    for (const [r, g, b] of samples) {
      samplePrintLut(smoothLut, r, g, b, out);
      const tri = sampleTrilinearRef(smoothLut, V3_LUT_SIZE, r, g, b);
      for (let c = 0; c < 3; c++) {
        maxDiff = Math.max(maxDiff, Math.abs(out[c] - tri[c]));
      }
    }
    expect(maxDiff).toBeLessThanOrEqual(1);
  });

  it("keeps physical grain density identical at 1200px preview and 4032px export", () => {
    expect(grainCellsAcrossShortEdge(0.88)).toBeCloseTo(900 / 0.88, 6);

    // Same normalized (u, v) and same aspect ratio (3:4) produces identical grain sample at 1200x1600 vs 3024x4032
    const previewPixel: [number, number, number] = [132, 126, 118];
    const exportPixel: [number, number, number] = [132, 126, 118];
    applyOrganicFilmGrainCPU(previewPixel, 0.37, 0.61, 1200, 1600, 0.35, 0.86, 0.22, 42);
    applyOrganicFilmGrainCPU(exportPixel, 0.37, 0.61, 3024, 4032, 0.35, 0.86, 0.22, 42);
    expect(previewPixel[0]).toBeCloseTo(exportPixel[0], 5);
    expect(previewPixel[1]).toBeCloseTo(exportPixel[1], 5);
    expect(previewPixel[2]).toBeCloseTo(exportPixel[2], 5);
  });

  it("produces zero-mean triangular-PDF dithering bounded within +-1/255", () => {
    let sum = 0;
    let count = 0;
    const limit = 1 / 255 + 1e-9;
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        const d = triangularDither(x + 0.5, y + 0.5, 17);
        expect(Math.abs(d)).toBeLessThanOrEqual(limit);
        sum += d;
        count += 1;
      }
    }
    expect(Math.abs(sum / count)).toBeLessThan(0.0005);
  });

  it("preserves flash midtone punch and highlight chroma without graying skin", () => {
    for (const lum of [0.18, 0.28, 0.42]) {
      const gain = getFlashExposureGain(lum * 1.15, lum);
      expect(gain).toBeGreaterThanOrEqual(0.97);
    }
    for (const peak of [0.55, 0.78, 0.95, 1.0]) {
      expect(getFlashHighlightChroma(peak)).toBeGreaterThanOrEqual(0.9);
    }
  });
});
