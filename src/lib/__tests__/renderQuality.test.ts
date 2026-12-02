import { describe, expect, it } from "vitest";
import { FILM_OPTIC_GROUPS, getOpticDefaultIntensity, LEGACY_FILM_OPTIC_GROUPS } from "@/lib/filmOptics";
import { createDefaultRecipe, getFilmStock } from "@/lib/filmStocks";
import { evaluateFilmLab, getFilmLabParams } from "@/lib/filmLab";
import {
  applySubjectXenonFlashCPU,
  getFlashExposureGain,
  getFlashHighlightChroma,
  XENON_DEFAULT_FALLOFF_EV,
} from "@/lib/flashGrade";
import {
  getV3PrintLutFloat,
  getV3PrintLutHalfFloat,
  samplePrintLut,
  samplePrintLutFloat,
  V3_EXPORT_LUT_SIZE,
  V3_LUT_SIZE,
} from "@/lib/printLut";
import { applyOrganicFilmGrainCPU, grainCellsAcrossShortEdge } from "@/lib/shaders/filmGrain";
import { computeHalationEnergyCPU } from "@/lib/shaders/opticalEffects";
import {
  computeNormalizedBlurSteps,
  encodeQuartzDateStamp,
  triangularDither,
} from "@/lib/shaders/v3Pipeline";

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

  it("extracts strong unclamped red-weighted halation on red/amber neon signs and HDR highlights while sparing skin & mid-gray", () => {
    const redNeon = computeHalationEnergyCPU(1.0, 0.0, 0.0);
    const amberNeon = computeHalationEnergyCPU(1.0, 0.35, 0.0);
    const hdrNeon = computeHalationEnergyCPU(1.65, 0.25, 0.05);
    const sunlitSkin = computeHalationEnergyCPU(0.55, 0.32, 0.22);
    const midGray = computeHalationEnergyCPU(0.18, 0.18, 0.18);
    const pureBlue = computeHalationEnergyCPU(0.0, 0.0, 1.0);

    expect(redNeon).toBeGreaterThan(0.5);
    expect(amberNeon).toBeGreaterThan(0.35);
    expect(hdrNeon).toBeGreaterThan(redNeon);
    expect(sunlitSkin).toBe(0);
    expect(midGray).toBe(0);
    expect(pureBlue).toBe(0);
  });

  it("keeps halation & bloom blur radii resolution-invariant across 126px thumbnail, 1440px preview, and 4032px export", () => {
    const thumb = computeNormalizedBlurSteps(126, 168);
    const preview = computeNormalizedBlurSteps(1080, 1440);
    const full = computeNormalizedBlurSteps(3024, 4032);

    // Normalized texel step (halStep / halW) stays proportional across preview & 4K export
    const relHalPreview = preview.halStep / Math.min(preview.halW, preview.halH);
    const relHalFull = full.halStep / Math.min(full.halW, full.halH);
    expect(Math.abs(relHalPreview - relHalFull)).toBeLessThan(0.0005);

    const relBloomPreview = preview.bloomStep / Math.min(preview.bloomW, preview.bloomH);
    const relBloomFull = full.bloomStep / Math.min(full.bloomW, full.bloomH);
    expect(Math.abs(relBloomPreview - relBloomFull)).toBeLessThan(0.001);

    // Thumbnail never blows up to inflated floor clamps (old halStep floor was 1.0 on 32px FBO)
    expect(thumb.halStep).toBeLessThan(0.5);
    expect(full.bloomStep).toBeGreaterThan(full.halStep * 1.5);
  });

  it("models subject-aware Xenon Flash with -0.85 EV cool cyan-slate ambient falloff and warm peach foreground bounce", () => {
    // Background pixel (mask = 0): drops ~0.85 EV and shifts cool cyan-slate (B > R)
    const bg = applySubjectXenonFlashCPU([0.36, 0.36, 0.36], 0, XENON_DEFAULT_FALLOFF_EV);
    const bgLum = 0.2126 * bg[0] + 0.7152 * bg[1] + 0.0722 * bg[2];
    expect(bgLum).toBeLessThan(0.36 * 0.65);
    expect(bg[2]).toBeGreaterThan(bg[0] + 0.01);

    // Foreground neutral (mask = 1): stays neutral without color cast
    const fgNeutral = applySubjectXenonFlashCPU([0.36, 0.36, 0.36], 1, XENON_DEFAULT_FALLOFF_EV);
    expect(Math.abs(fgNeutral[0] - fgNeutral[2])).toBeLessThan(1e-5);

    // Foreground warm skin (mask = 1): receives warm peach sub-surface bounce (R rises, B drops slightly)
    const fgSkin = applySubjectXenonFlashCPU([0.42, 0.25, 0.16], 1, XENON_DEFAULT_FALLOFF_EV);
    expect(fgSkin[0]).toBeGreaterThan(0.42);
    expect(fgSkin[2]).toBeLessThan(0.16);
  });

  it("builds 16-bit float / half-float 3D LUTs (33^3 and 64^3) matching Film Lab without 8-bit quantization steps", () => {
    const stock = getFilmStock("cine-2383");
    const recipe = createDefaultRecipe("cine-2383", false);
    const lut33F = getV3PrintLutFloat(recipe, stock, V3_LUT_SIZE);
    const lut33H = getV3PrintLutHalfFloat(recipe, stock, V3_LUT_SIZE);
    const lut64F = getV3PrintLutFloat(recipe, stock, V3_EXPORT_LUT_SIZE);

    expect(lut33F.length).toBe(V3_LUT_SIZE ** 3 * 4);
    expect(lut33H.length).toBe(V3_LUT_SIZE ** 3 * 4);
    expect(lut64F.length).toBe(V3_EXPORT_LUT_SIZE ** 3 * 4);

    const params = getFilmLabParams("cine-2383")!;
    const out = [0, 0, 0];
    for (const sample of [
      [0.18, 0.18, 0.18],
      [0.76, 0.59, 0.51],
      [0.38, 0.48, 0.62],
    ] as const) {
      samplePrintLutFloat(lut64F, V3_EXPORT_LUT_SIZE, sample[0], sample[1], sample[2], out);
      const expected = evaluateFilmLab(params, sample);
      for (let c = 0; c < 3; c++) {
        expect(Math.abs(out[c] - expected[c])).toBeLessThan(0.015);
      }
    }
  });

  it("encodes numeric Quartz 7-Segment LED date stamps for Pass 1 burn-in and falls back cleanly on editorial text", () => {
    const quartzDot = encodeQuartzDateStamp("'26.11.19");
    expect(quartzDot).not.toBeNull();
    expect(quartzDot!.count).toBe(9);
    expect(quartzDot!.glyphs[0]).toBe(128); // apostrophe
    expect(quartzDot!.glyphs[1]).toBe(91); // 7-seg digit '2'
    expect(quartzDot!.glyphs[3]).toBe(129); // period

    const quartzClassic = encodeQuartzDateStamp("'26 11 19");
    expect(quartzClassic).not.toBeNull();
    expect(quartzClassic!.count).toBe(9);

    const slashDate = encodeQuartzDateStamp("19/11/2026");
    expect(slashDate).not.toBeNull();
    expect(slashDate!.count).toBe(10);

    // Editorial / Kanji strings route to Canvas 2D typography fallback
    expect(encodeQuartzDateStamp("NOV '26")).toBeNull();
    expect(encodeQuartzDateStamp("2026年11月19日")).toBeNull();
  });

  it("exposes curated Helios 58, Holga, Prism Lens, and Dust Specks with per-optic defaultIntensity and retires tacky optics to legacy", () => {
    const activeIds = FILM_OPTIC_GROUPS.flatMap((g) => g.options.map((p) => p.id));
    const legacyIds = LEGACY_FILM_OPTIC_GROUPS.flatMap((g) => g.options.map((p) => p.id));
    expect(activeIds).toContain("swirl-soft");
    expect(activeIds).toContain("holga");
    expect(activeIds).toContain("prism-lens");
    expect(activeIds).toContain("dust-specks");
    expect(legacyIds).not.toContain("swirl-soft");
    expect(legacyIds).not.toContain("holga");
    expect(legacyIds).not.toContain("prism-lens");
    expect(legacyIds).not.toContain("dust-specks");

    // Retired tacky/gimmick optics live only in legacy for backward compatibility
    for (const retired of ["rainbow-leak", "rainbow-ring", "sun-glare", "green-fog", "violet-burn", "double-strip"] as const) {
      expect(activeIds).not.toContain(retired);
      expect(legacyIds).toContain(retired);
    }

    // Calibrated per-optic default intensities
    expect(getOpticDefaultIntensity("swirl-soft")).toBeGreaterThanOrEqual(60);
    expect(getOpticDefaultIntensity("diffusion")).toBeGreaterThanOrEqual(65);
    expect(getOpticDefaultIntensity("edge-leak")).toBeGreaterThanOrEqual(50);
  });
});
