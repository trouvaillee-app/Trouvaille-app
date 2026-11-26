import { describe, expect, it } from "vitest";
import { getFilmStock, createDefaultRecipe } from "@/lib/filmStocks";
import { getPrintLut, samplePrintLut } from "@/lib/printLut";
import { finishPrintPixel } from "@/lib/printFinish";
import { captureFrameToActiveRoll, createInitialAppState, importPhotoToRoll, updatePhotoRecipe } from "@/lib/rollStorage";

describe("editorial print rendering", () => {
  it("interpolates all eight cell corners in red, green, blue order", () => {
    const lut = new Uint8Array(17 ** 3 * 4);
    for (let g = 0; g < 17; g++) for (let b = 0; b < 17; b++) for (let r = 0; r < 17; r++) {
      lut.set([r * 15, g * 15, b * 15, 255], ((g * 17 + b) * 17 + r) * 4);
    }
    const rgb = [0, 0, 0];
    samplePrintLut(lut, 51, 119, 255, rgb);
    [48, 112, 240].forEach((expected, i) => expect(rgb[i]).toBeCloseTo(expected));
  });

  it("retains ordered skin channels at different exposures on the portrait stock", () => {
    const stock = getFilmStock("linen-160");
    const lut = getPrintLut(createDefaultRecipe(stock.id), stock);
    for (const input of [[80, 54, 42], [144, 96, 74], [205, 160, 135]]) {
      const rgb = [0, 0, 0];
      samplePrintLut(lut, input[0], input[1], input[2], rgb);
      expect(rgb[0]).toBeGreaterThan(rgb[1]);
      expect(rgb[1]).toBeGreaterThan(rgb[2]);
      expect(rgb[0] - rgb[2]).toBeLessThan(input[0] - input[2] + 14);
    }
  });

  it("keeps a neutral monochrome print through grain and both diffusion radii", () => {
    const stock = getFilmStock("noir-800");
    const lut = getPrintLut(createDefaultRecipe(stock.id), stock);
    const rgb = [0, 0, 0];
    samplePrintLut(lut, 192, 93, 42, rgb);
    const field = { data: Uint8ClampedArray.from([125, 80, 0, 255]), width: 1, height: 1 };
    finishPrintPixel(rgb, .7, .3, 400, 600, 17, .65, .8, true, true, field);
    expect(rgb[0]).toEqual(rgb[1]);
    expect(rgb[1]).toEqual(rgb[2]);
  });

  it("keeps the recipe engine version through capture, import and Develop", () => {
    const state = createInitialAppState();
    const modern = createDefaultRecipe("aster-400");
    expect(modern.engineVersion).toBe(3);
    const shot = captureFrameToActiveRoll(state, "/shot.jpg", modern);
    const oldRecipe = { ...modern, engineVersion: 1 as const };
    const imported = importPhotoToRoll(shot.nextState, "/archive.jpg", modern.stock, oldRecipe);
    expect(shot.photo.recipe.engineVersion).toBe(3);
    expect(imported.photo.recipe.engineVersion).toBe(1);
    const updated = updatePhotoRecipe(imported.nextState, imported.photo.id, { ...oldRecipe, grain: 31 });
    expect(updated.photos.find(({ id }) => id === imported.photo.id)?.recipe.engineVersion).toBe(1);
  });
});
