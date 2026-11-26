import { describe, expect, it } from "vitest";
import { agxToneMapRGB } from "@/lib/shaders/agxToneMap";
import { applyOrganicFilmGrainCPU } from "@/lib/shaders/filmGrain";
import { mapFlareIdToGpuMode, mapLeakIdToGpuMode } from "@/lib/shaders/v3Pipeline";
import { getV3PrintLut, samplePrintLut, V3_LUT_SIZE } from "@/lib/printLut";
import { createDefaultRecipe, FILM_STOCKS, getFilmStock, LEGACY_FILM_STOCKS } from "@/lib/filmStocks";
import { FILM_TONES, getFilmTone, LEGACY_FILM_TONES } from "@/lib/filmTones";
import { computeFilmPixelTransform } from "@/lib/filmEngine";
import { CAMERA_FRAME_PRESETS, getCameraFramePreset } from "@/lib/framePresets";

describe("Trouvaille Engine v3", () => {
  it("applies AgX filmic roll-off without clipping highlights harshly", () => {
    const [r, g, b] = agxToneMapRGB(1.8, 0.9, 0.2, 0.35);
    expect(r).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(b);
    expect(r).toBeLessThanOrEqual(1);
    expect(r).toBeGreaterThan(0.75);
  });

  it("builds cached 33^3 LUTs for Engine v3 stocks", () => {
    const stock = getFilmStock("jade-800");
    const recipe = createDefaultRecipe("jade-800", false);
    const lut = getV3PrintLut(recipe, stock);
    expect(lut.length).toBe(V3_LUT_SIZE ** 3 * 4);
    expect(getV3PrintLut(recipe, stock)).toBe(lut);

    const out = [0, 0, 0];
    samplePrintLut(lut, 128, 128, 128, out);
    expect(out[0]).toBeGreaterThanOrEqual(0);
    expect(out[0]).toBeLessThanOrEqual(255);
  });

  it("includes curated 16 active stocks including all 6 Dazz Cam elevated v3 LUT profiles", () => {
    expect(FILM_STOCKS).toHaveLength(16);
    const dazzIds = ["natsu-400", "dia-100", "ccd-200", "gr-400", "aero-400", "sirocco-200"] as const;
    for (const id of dazzIds) {
      const stock = FILM_STOCKS.find((s) => s.id === id);
      expect(stock).toBeDefined();
      expect(stock?.bloom).toBeGreaterThan(0);
      expect(stock?.agxPunch).toBeGreaterThan(0);
      const recipe = createDefaultRecipe(id, false);
      const lut = getV3PrintLut(recipe, stock!);
      expect(lut.length).toBe(V3_LUT_SIZE ** 3 * 4);
      expect(getV3PrintLut(recipe, stock!)).toBe(lut);
    }
  });

  it("shifts foliage green to crimson while preserving cerulean sky on aero-400 infrared", () => {
    const stock = getFilmStock("aero-400");
    const recipe = { ...createDefaultRecipe("aero-400", false), grain: 0 };
    const [rLeaf, gLeaf] = computeFilmPixelTransform(40, 170, 50, 0.5, 0.5, recipe, stock, 1, false);
    expect(rLeaf).toBeGreaterThan(gLeaf);

    const [rSky, , bSky] = computeFilmPixelTransform(60, 145, 225, 0.5, 0.5, recipe, stock, 1, false);
    expect(bSky).toBeGreaterThan(rSky);
  });

  it("attenuates blue relative to molten amber on sirocco-200 redscale", () => {
    const stock = getFilmStock("sirocco-200");
    const recipe = { ...createDefaultRecipe("sirocco-200", false), grain: 0 };
    const [r, g, b] = computeFilmPixelTransform(140, 140, 140, 0.5, 0.5, recipe, stock, 1, false);
    expect(r).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(b);
  });

  it("resolves every retired legacy stock and tone without breaking stored recipes", () => {
    expect(LEGACY_FILM_STOCKS).toHaveLength(8);
    for (const legacy of LEGACY_FILM_STOCKS) {
      expect(FILM_STOCKS.some((s) => s.id === legacy.id)).toBe(false);
      expect(getFilmStock(legacy.id).id).toBe(legacy.id);
    }
    expect(FILM_TONES).toHaveLength(9);
    expect(LEGACY_FILM_TONES).toHaveLength(3);
    for (const legacyTone of LEGACY_FILM_TONES) {
      expect(FILM_TONES.some((t) => t.id === legacyTone.id)).toBe(false);
      expect(getFilmTone(legacyTone.id)?.id).toBe(legacyTone.id);
    }
  });

  it("applies organic 3D grain with optional chromatic dye-cloud grain", () => {
    const colorPx: [number, number, number] = [120, 120, 120];
    applyOrganicFilmGrainCPU(colorPx, 0.35, 0.42, 800, 1000, 0.6, 1.0, 0.3, 42);
    // Color grain should subtly separate channels
    expect(colorPx[0] !== colorPx[1] || colorPx[1] !== colorPx[2]).toBe(true);

    const monoPx: [number, number, number] = [120, 120, 120];
    applyOrganicFilmGrainCPU(monoPx, 0.35, 0.42, 800, 1000, 0.6, 1.0, 0.0, 42);
    expect(monoPx[0]).toBeCloseTo(monoPx[1], 5);
    expect(monoPx[1]).toBeCloseTo(monoPx[2], 5);
  });

  it("maps light leaks and optical flares to GPU shader modes", () => {
    expect(mapLeakIdToGpuMode("edge-leak")).toBe(1);
    expect(mapLeakIdToGpuMode("frame-seam")).toBe(7);
    expect(mapFlareIdToGpuMode("blue-streak")).toBe(7);
    expect(mapFlareIdToGpuMode("star-filter")).toBe(9);
  });

  it("responds to v3 white balance temperature in CPU parity transform", () => {
    const stock = getFilmStock("amber-400");
    const cool = { ...createDefaultRecipe("amber-400", false), temp: 20, grain: 0 };
    const warm = { ...createDefaultRecipe("amber-400", false), temp: 80, grain: 0 };
    const [rCool, , bCool] = computeFilmPixelTransform(130, 130, 130, 0.5, 0.5, cool, stock, 1, false);
    const [rWarm, , bWarm] = computeFilmPixelTransform(130, 130, 130, 0.5, 0.5, warm, stock, 1, false);
    expect(rWarm - bWarm).toBeGreaterThan(rCool - bCool);
  });

  it("registers all 6 new editorial and film frames inspired by references", () => {
    const newFrames = ["viewfinder", "medium-67", "super-8", "specimen", "lookbook", "glass-mount"] as const;
    for (const id of newFrames) {
      expect(getCameraFramePreset(id)).toBeDefined();
    }
    expect(CAMERA_FRAME_PRESETS.length).toBeGreaterThanOrEqual(25);
  });
});
