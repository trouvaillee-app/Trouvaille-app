import { describe, expect, it } from "vitest";
import { bakeNativePreviewLook, computeFilmPixelTransform } from "../filmEngine";
import { createLookRecipe } from "../cameraLooks";
import { createDefaultRecipe, getFilmStock } from "../filmStocks";

function decodeBase64Bytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

describe("bakeNativePreviewLook", () => {
  it("produces a 33x33x33x4 RGBA byte cube", () => {
    const recipe = { ...createDefaultRecipe("aster-400", false), engineVersion: 3 as const };
    const baked = bakeNativePreviewLook(recipe);
    const bytes = decodeBase64Bytes(baked.cubeBase64);
    expect(bytes.length).toBe(33 ** 3 * 4);
    expect(baked.vignette).toBeGreaterThanOrEqual(0);
    expect(baked.vignette).toBeLessThanOrEqual(1);
    expect(baked.key.length).toBeGreaterThan(0);
  });

  it("produces a near-identity neutral ramp for Original look", () => {
    const original = {
      ...createLookRecipe("aster-400", { kind: "original" }),
      engineVersion: 3 as const,
      light: 50,
    };
    const baked = bakeNativePreviewLook(original);
    const bytes = decodeBase64Bytes(baked.cubeBase64);
    expect(baked.vignette).toBe(0);
    for (let i = 0; i < 33; i++) {
      const expected = Math.round((i / 32) * 255);
      const at = ((i * 33 + i) * 33 + i) * 4;
      expect(Math.abs(bytes[at] - expected)).toBeLessThanOrEqual(3);
      expect(Math.abs(bytes[at + 1] - expected)).toBeLessThanOrEqual(3);
      expect(Math.abs(bytes[at + 2] - expected)).toBeLessThanOrEqual(3);
      expect(bytes[at + 3]).toBe(255);
    }
  });

  it("matches computeFilmPixelTransform pre-vignette/grain within +-4 across sampled RGB lattice points", () => {
    for (const stockId of ["aster-400", "fxn-400", "sunset-400", "ash-50"] as const) {
      const stock = getFilmStock(stockId);
      const recipe = {
        ...createDefaultRecipe(stockId, false),
        engineVersion: 3 as const,
        grain: 0,
        vignette: 0,
        light: 54,
        temp: 56,
        tint: 48,
        contrast: 55,
        fade: 12,
      };
      const baked = bakeNativePreviewLook(recipe);
      const bytes = decodeBase64Bytes(baked.cubeBase64);
      expect(baked.vignette).toBe(0);

      for (const b of [0, 8, 16, 24, 32]) {
        for (const g of [0, 8, 16, 24, 32]) {
          for (const r of [0, 8, 16, 24, 32]) {
            const at = ((g * 33 + b) * 33 + r) * 4;
            const [cr, cg, cb] = computeFilmPixelTransform(
              (r * 255) / 32,
              (g * 255) / 32,
              (b * 255) / 32,
              0.5,
              0.5,
              recipe,
              stock,
              1,
              false,
            );
            expect(Math.abs(bytes[at] - cr)).toBeLessThanOrEqual(4);
            expect(Math.abs(bytes[at + 1] - cg)).toBeLessThanOrEqual(4);
            expect(Math.abs(bytes[at + 2] - cb)).toBeLessThanOrEqual(4);
          }
        }
      }
    }
  });

  it("applies highlights/shadows in the preview cube and matches CPU within +-4", () => {
    const stock = getFilmStock("aster-400");
    const base = {
      ...createDefaultRecipe("aster-400", false),
      engineVersion: 3 as const,
      grain: 0,
      vignette: 0,
    };
    const neutral = bakeNativePreviewLook({ ...base, highlights: 50 });
    const pulled = bakeNativePreviewLook({ ...base, highlights: 20, shadows: 65 });
    expect(pulled.key).not.toBe(neutral.key);

    const bNeutral = decodeBase64Bytes(neutral.cubeBase64);
    const bPulled = decodeBase64Bytes(pulled.cubeBase64);
    let diffCount = 0;
    for (let i = 0; i < bPulled.length; i += 4) {
      if (Math.abs(bPulled[i] - bNeutral[i]) >= 2) diffCount++;
    }
    expect(diffCount).toBeGreaterThan(200);

    const pulledRecipe = { ...base, highlights: 20, shadows: 65 };
    for (const b of [0, 8, 16, 24, 32]) {
      for (const g of [0, 8, 16, 24, 32]) {
        for (const r of [0, 8, 16, 24, 32]) {
          const at = ((g * 33 + b) * 33 + r) * 4;
          const [cr, cg, cb] = computeFilmPixelTransform(
            (r * 255) / 32,
            (g * 255) / 32,
            (b * 255) / 32,
            0.5,
            0.5,
            pulledRecipe,
            stock,
            1,
            false,
          );
          expect(Math.abs(bPulled[at] - cr)).toBeLessThanOrEqual(4);
          expect(Math.abs(bPulled[at + 1] - cg)).toBeLessThanOrEqual(4);
          expect(Math.abs(bPulled[at + 2] - cb)).toBeLessThanOrEqual(4);
        }
      }
    }
  });
});
