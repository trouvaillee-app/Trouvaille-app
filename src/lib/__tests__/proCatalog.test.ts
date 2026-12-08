import { describe, expect, it } from "vitest";
import { createDefaultRecipe, FILM_STOCKS, getFilmStock } from "../filmStocks";
import { CAMERA_FRAME_PRESETS } from "../framePresets";
import {
  computeAnnualSavingsPercent,
  FREE_FRAME_IDS,
  FREE_PHOTO_MAX_EDGE,
  FREE_STOCK_IDS,
  getComposeProBlock,
  getRecipeProBlock,
  isFramePro,
  isStockPro,
  type ProPaywallContext,
  type ProPaywallSource,
} from "../proCatalog";

describe("Trouvaille Pro try-before-you-buy catalog", () => {
  it("keeps FREE_PHOTO_MAX_EDGE = 4032 and supports all paywall sources", () => {
    expect(FREE_PHOTO_MAX_EDGE).toBe(4032);
    const sources: ProPaywallSource[] = [
      "guest-daily-quota",
      "export-quota",
      "highres",
      "stock",
      "frame",
      "custom-lut",
      "pro-capture",
      "onboarding",
      "profile",
    ];
    const contexts: ProPaywallContext[] = sources.map((source) => ({ source }));
    expect(contexts.map((c) => c.source)).toEqual(sources);
  });

  it("maps exactly 8 free stocks in active FILM_STOCKS and marks the remaining 18 as Pro", () => {
    const activeIds = new Set(FILM_STOCKS.map((stock) => stock.id));
    expect(FREE_STOCK_IDS.size).toBe(8);
    for (const id of FREE_STOCK_IDS) {
      expect(activeIds.has(id)).toBe(true);
      expect(isStockPro(id)).toBe(false);
    }
    const proStocks = FILM_STOCKS.filter((stock) => isStockPro(stock.id));
    expect(proStocks).toHaveLength(18);
  });

  it("maps all 15 FREE_FRAME_IDS to active CAMERA_FRAME_PRESETS", () => {
    const activeFrameIds = new Set(CAMERA_FRAME_PRESETS.map((frame) => frame.id));
    expect(FREE_FRAME_IDS.size).toBe(15);
    for (const id of FREE_FRAME_IDS) {
      expect(activeFrameIds.has(id)).toBe(true);
      expect(isFramePro(id)).toBe(false);
    }
    const proFrames = CAMERA_FRAME_PRESETS.filter((frame) => isFramePro(frame.id));
    expect(proFrames.length).toBe(CAMERA_FRAME_PRESETS.length - FREE_FRAME_IDS.size);
  });

  it("evaluates getRecipeProBlock for free, pro, stock, and custom LUT recipes", () => {
    const freeRecipe = createDefaultRecipe("portra-atelier", false);
    expect(getRecipeProBlock(freeRecipe, false)).toBeNull();

    const proStockRecipe = createDefaultRecipe("tokyo-neg", false);
    expect(getRecipeProBlock(proStockRecipe, true)).toBeNull();
    expect(getRecipeProBlock(proStockRecipe, false)).toEqual({
      source: "stock",
      itemName: getFilmStock("tokyo-neg").name,
    });
    expect(getRecipeProBlock({ ...proStockRecipe, base: "original" }, false)).toBeNull();
    expect(
      getRecipeProBlock({ ...proStockRecipe, base: "original" }, false, { isBakedVideo: true }),
    ).toEqual({
      source: "stock",
      itemName: getFilmStock("tokyo-neg").name,
    });
    expect(
      getRecipeProBlock({ ...proStockRecipe, base: "original" }, true, { isBakedVideo: true }),
    ).toBeNull();
    expect(
      getRecipeProBlock({ ...freeRecipe, base: "original" }, false, { isBakedVideo: true }),
    ).toBeNull();

    const lutRecipe = {
      ...freeRecipe,
      customLutData: "AAAA",
      customLutName: "Kodak2383",
    };
    expect(getRecipeProBlock(lutRecipe, false)).toEqual({
      source: "custom-lut",
      itemName: "Kodak2383",
    });
    expect(getRecipeProBlock({ ...freeRecipe, customLutData: "AAAA" }, false)).toEqual({
      source: "custom-lut",
      itemName: "Custom .cube LUT",
    });
    expect(getRecipeProBlock(lutRecipe, true)).toBeNull();
  });

  it("evaluates getComposeProBlock for frame presets, stock overrides, and slot recipes", () => {
    expect(getComposeProBlock({ layout: "sprocket-135" }, false)).toBeNull();
    expect(getComposeProBlock({ layout: "sprocket-135", stockOverride: "gold-400" }, false)).toBeNull();

    expect(getComposeProBlock({ layout: "monograph" }, false)).toEqual({
      source: "frame",
      itemName: "monograph",
    });
    expect(getComposeProBlock({ layout: "monograph" }, false, "Monograph")).toEqual({
      source: "frame",
      itemName: "Monograph",
    });
    expect(getComposeProBlock({ layout: "monograph" }, true)).toBeNull();

    expect(getComposeProBlock({ layout: "sprocket-135", stockOverride: "night-500t" }, false)).toEqual({
      source: "stock",
      itemName: getFilmStock("night-500t").name,
    });
    expect(getComposeProBlock({ layout: "sprocket-135", stockOverride: "night-500t" }, true)).toBeNull();

    const freeSlot = createDefaultRecipe("portra-atelier", false);
    const proStockSlot = createDefaultRecipe("tokyo-neg", false);
    const customLutSlot = { ...freeSlot, customLutData: "AAAA", customLutName: "CinePrint" };

    expect(getComposeProBlock({ layout: "sprocket-135" }, false, "Sprocket 135", [freeSlot, proStockSlot])).toEqual({
      source: "stock",
      itemName: getFilmStock("tokyo-neg").name,
    });
    expect(getComposeProBlock({ layout: "sprocket-135" }, false, "Sprocket 135", [freeSlot, customLutSlot])).toEqual({
      source: "custom-lut",
      itemName: "CinePrint",
    });
    expect(getComposeProBlock({ layout: "sprocket-135" }, true, "Sprocket 135", [proStockSlot, customLutSlot])).toBeNull();
    expect(
      getComposeProBlock(
        { layout: "sprocket-135", stockOverride: "gold-400" },
        false,
        "Sprocket 135",
        [proStockSlot, customLutSlot],
      ),
    ).toBeNull();
  });

  it("computes annual savings percent for valid inputs and returns null for edge cases", () => {
    expect(computeAnnualSavingsPercent(3.99, 19.99)).toBe(58);
    expect(computeAnnualSavingsPercent(4.99, 29.99)).toBe(50);
    expect(computeAnnualSavingsPercent(undefined, 19.99)).toBeNull();
    expect(computeAnnualSavingsPercent(3.99, undefined)).toBeNull();
    expect(computeAnnualSavingsPercent(0, 19.99)).toBeNull();
    expect(computeAnnualSavingsPercent(3.99, -5)).toBeNull();
    expect(computeAnnualSavingsPercent(Number.NaN, 19.99)).toBeNull();
    expect(computeAnnualSavingsPercent(Number.POSITIVE_INFINITY, 19.99)).toBeNull();
    expect(computeAnnualSavingsPercent(2, 24)).toBeNull(); // 0% savings
    expect(computeAnnualSavingsPercent(10, 1)).toBeNull(); // 99% >= 95
  });
});
