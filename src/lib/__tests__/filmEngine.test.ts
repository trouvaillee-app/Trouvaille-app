import { describe, expect, it } from "vitest";
import { computeFilmPixelTransform, formatFilmDateStamp } from "@/lib/filmEngine";
import { createDefaultRecipe, getFilmStock } from "@/lib/filmStocks";
import { createLookRecipe } from "@/lib/cameraLooks";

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
});
