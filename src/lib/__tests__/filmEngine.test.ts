import { describe, expect, it } from "vitest";
import { computeFilmPixelTransform, formatFilmDateStamp } from "@/lib/filmEngine";
import { createDefaultRecipe, getFilmStock } from "@/lib/filmStocks";
import { createLookRecipe } from "@/lib/cameraLooks";
import { encodeLut33ToBase64 } from "@/lib/cubeLutParser";

describe("filmEngine", () => {
  it("renders the Original look without the current stock or a date stamp", () => {
    const stock = getFilmStock("noir-800");
    const recipe = createLookRecipe(stock.id, { kind: "original" });
    expect(computeFilmPixelTransform(140, 95, 40, .08, .91, recipe, stock)).toEqual([140, 95, 40]);
    expect(recipe.dateStamp).toBe(false);
  });

  it("builds new hue and optics recipes on a neutral base with a single preset", () => {
    const hue = createLookRecipe("noir-800", { kind: "tone", id: "rose-dusk" });
    const optic = createLookRecipe("noir-800", { kind: "optic", category: "flare", id: "prism" });
    expect(hue).toMatchObject({ base: "original", tone: "rose-dusk", light: 50, grain: 30, fade: 0 });
    expect(hue.optics).toBeUndefined();
    expect(optic).toMatchObject({ base: "original", optics: { flare: "prism" } });
    expect(optic.tone).toBeUndefined();
  });

  it("returns unmodified RGB when showOriginal is true", () => {
    const recipe = createDefaultRecipe("aster-400", true);
    const stock = getFilmStock("aster-400");
    const out = computeFilmPixelTransform(120, 145, 190, 0.5, 0.5, recipe, stock, 1, true);
    expect(out).toEqual([120, 145, 190]);
  });

  it("produces pure monochrome pixels for Noir 800", () => {
    const recipe = createDefaultRecipe("noir-800", false);
    recipe.grain = 0;
    const stock = getFilmStock("noir-800");
    const [r, g, b] = computeFilmPixelTransform(200, 90, 40, 0.5, 0.5, recipe, stock, 1, false);
    expect(r).toBe(g);
    expect(g).toBe(b);
  });

  it("lifts shadow black point when fade is positive", () => {
    const recipe = createDefaultRecipe("dune-200", false);
    recipe.fade = 80;
    recipe.grain = 0;
    const stock = getFilmStock("dune-200");
    const [r, g, b] = computeFilmPixelTransform(0, 0, 0, 0.5, 0.5, recipe, stock, 1, false);
    expect(r).toBeGreaterThan(20);
    expect(g).toBeGreaterThan(20);
    expect(b).toBeGreaterThan(20);
  });

  it("scales luminance higher when light increases", () => {
    const low = { ...createDefaultRecipe("aster-400", false), light: 20, grain: 0, fade: 0 };
    const high = { ...createDefaultRecipe("aster-400", false), light: 80, grain: 0, fade: 0 };
    const stock = getFilmStock("aster-400");
    const [rLow, gLow, bLow] = computeFilmPixelTransform(110, 110, 110, 0.5, 0.5, low, stock, 1, false);
    const [rHigh, gHigh, bHigh] = computeFilmPixelTransform(110, 110, 110, 0.5, 0.5, high, stock, 1, false);
    expect(rHigh + gHigh + bHigh).toBeGreaterThan(rLow + gLow + bLow);
  });

  it("produces distinct color signatures across color stocks", () => {
    const base = { light: 50, color: 50, grain: 0, fade: 0, dateStamp: false, engineVersion: 1 as const };
    const ember = computeFilmPixelTransform(140, 140, 140, 0.5, 0.5, { ...base, stock: "ember-100" }, getFilmStock("ember-100"), 1, false);
    const ash = computeFilmPixelTransform(140, 140, 140, 0.5, 0.5, { ...base, stock: "ash-50" }, getFilmStock("ash-50"), 1, false);
    // Ember leans warm (R > B), Ash leans cool slate (B >= R)
    expect(ember[0]).toBeGreaterThan(ember[2]);
    expect(ash[2]).toBeGreaterThanOrEqual(ash[0]);
  });

  it("formats film date stamp as 'YY MM DD", () => {
    expect(formatFilmDateStamp("2026-11-19T10:00:00Z")).toBe("'26 11 19");
  });

  it("applies post-LUT saturation (color 20/50/80) on both Original look and custom .cube LUT recipes", () => {
    const stock = getFilmStock("aster-400");
    const chroma = ([r, g, b]: [number, number, number]) => Math.max(r, g, b) - Math.min(r, g, b);

    // 1. Original look
    const origBase = { ...createLookRecipe("aster-400", { kind: "original" }), engineVersion: 3 as const, grain: 0 };
    const orig20 = computeFilmPixelTransform(190, 120, 80, 0.5, 0.5, { ...origBase, color: 20 }, stock);
    const orig50 = computeFilmPixelTransform(190, 120, 80, 0.5, 0.5, { ...origBase, color: 50 }, stock);
    const orig80 = computeFilmPixelTransform(190, 120, 80, 0.5, 0.5, { ...origBase, color: 80 }, stock);
    expect(chroma(orig80)).toBeGreaterThan(chroma(orig50) + 12);
    expect(chroma(orig20)).toBeLessThan(chroma(orig50) - 12);

    // 2. Identity 33^3 custom LUT recipe
    const lut33 = new Uint8Array(33 ** 3 * 4);
    for (let g = 0; g < 33; g++) {
      for (let b = 0; b < 33; b++) {
        for (let r = 0; r < 33; r++) {
          const at = ((g * 33 + b) * 33 + r) * 4;
          lut33[at] = Math.round((r / 32) * 255);
          lut33[at + 1] = Math.round((g / 32) * 255);
          lut33[at + 2] = Math.round((b / 32) * 255);
          lut33[at + 3] = 255;
        }
      }
    }
    const customBase = {
      ...origBase,
      customLutData: encodeLut33ToBase64(lut33),
      customLutName: "Identity",
      vignette: 0,
    };
    const lut20 = computeFilmPixelTransform(190, 120, 80, 0.5, 0.5, { ...customBase, color: 20 }, stock);
    const lut50 = computeFilmPixelTransform(190, 120, 80, 0.5, 0.5, { ...customBase, color: 50 }, stock);
    const lut80 = computeFilmPixelTransform(190, 120, 80, 0.5, 0.5, { ...customBase, color: 80 }, stock);
    expect(chroma(lut80)).toBeGreaterThan(chroma(lut50) + 12);
    expect(chroma(lut20)).toBeLessThan(chroma(lut50) - 12);
  });

  it("applies Vibrance and black/white-preserving S-curve contrast in Engine v3", () => {
    const stock = getFilmStock("aster-400");
    const orig = { ...createLookRecipe("aster-400", { kind: "original" }), engineVersion: 3 as const, grain: 0 };
    const chroma = ([r, g, b]: [number, number, number]) => Math.max(r, g, b) - Math.min(r, g, b);

    const mutedBase = computeFilmPixelTransform(110, 130, 145, 0.5, 0.5, orig, stock);
    const mutedVib = computeFilmPixelTransform(110, 130, 145, 0.5, 0.5, { ...orig, vibrance: 80 }, stock);
    expect(chroma(mutedVib)).toBeGreaterThan(chroma(mutedBase) + 6);

    const highContrast = { ...orig, contrast: 90 };
    expect(computeFilmPixelTransform(0, 0, 0, 0.5, 0.5, highContrast, stock)).toEqual([0, 0, 0]);
    expect(computeFilmPixelTransform(255, 255, 255, 0.5, 0.5, highContrast, stock)).toEqual([255, 255, 255]);
    const darkOut = computeFilmPixelTransform(64, 64, 64, 0.5, 0.5, highContrast, stock);
    const brightOut = computeFilmPixelTransform(192, 192, 192, 0.5, 0.5, highContrast, stock);
    expect(darkOut[0]).toBeLessThan(54);
    expect(brightOut[0]).toBeGreaterThan(202);
  });
});
