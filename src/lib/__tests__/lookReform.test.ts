import { describe, expect, it } from "vitest";
import { createLookRecipe } from "@/lib/cameraLooks";
import { computeFilmPixelTransform } from "@/lib/filmEngine";
import {
  evaluateFilmLab,
  getMoodLabParams,
  getToneLabParams,
  srgbToOklab,
} from "@/lib/filmLab";
import { FILM_MOODS } from "@/lib/filmMoods";
import { createDefaultRecipe, FILM_STOCKS, getFilmStock } from "@/lib/filmStocks";
import { FILM_TONES } from "@/lib/filmTones";
import { getV3PrintLut, samplePrintLut } from "@/lib/printLut";

const COLORCHECKER_PATCHES: readonly [number, number, number][] = [
  [115, 82, 68], [194, 150, 130], [98, 122, 157], [87, 108, 67],
  [133, 128, 177], [103, 189, 170], [214, 126, 44], [80, 91, 166],
  [193, 90, 99], [94, 60, 108], [157, 188, 64], [224, 163, 46],
  [56, 61, 150], [70, 148, 73], [175, 54, 60], [231, 199, 31],
  [187, 86, 149], [8, 133, 161], [243, 243, 242], [200, 200, 200],
  [160, 160, 160], [122, 122, 121], [85, 85, 85], [52, 52, 52],
];

describe("v1.2.1 Look Reform", () => {
  it("keeps active color stocks free of orange bias by default (intentional warm heritage/print stocks excepted)", () => {
    const warmAllowed = new Set(["gold-100", "gold-400", "sunset-400", "jade-800", "koda-64", "dramatic-warm", "teal-200"]);
    const warmIvoryPrint = new Set(["cine-2383", "tokyo-neg"]);
    const failures: string[] = [];
    for (const stock of FILM_STOCKS) {
      if (stock.monochrome || warmAllowed.has(stock.id)) continue;
      const maxSpread = warmIvoryPrint.has(stock.id) ? 16 : 12;
      const recipe = { ...createDefaultRecipe(stock.id, false), grain: 0, vignette: 0 };
      for (const grey of [150, 200]) {
        const [r, , b] = computeFilmPixelTransform(grey, grey, grey, 0.5, 0.5, recipe, stock, 1, false);
        if (r - b > maxSpread) failures.push(`${stock.id} at grey ${grey}: r=${r}, b=${b}`);
      }
    }
    expect(failures).toEqual([]);
  }, 20_000);

  it("delivers rich deep blue on indigo-800 and cool tungsten cast on tung-800", () => {
    const indigo = getFilmStock("indigo-800");
    const indigoRecipe = { ...createDefaultRecipe("indigo-800", false), grain: 0, vignette: 0 };
    const [rInd, , bInd] = computeFilmPixelTransform(120, 120, 120, 0.5, 0.5, indigoRecipe, indigo, 1, false);
    expect(bInd).toBeGreaterThan(rInd + 15);

    const tung = getFilmStock("tung-800");
    const tungRecipe = { ...createDefaultRecipe("tung-800", false), grain: 0, vignette: 0 };
    const [rTung, , bTung] = computeFilmPixelTransform(120, 120, 120, 0.5, 0.5, tungRecipe, tung, 1, false);
    expect(bTung).toBeGreaterThan(rTung + 6);
  });

  it("keeps every pair of active Moods and every pair of active Tones clearly distinct (mean OKLab dE*100 >= 3.0)", () => {
    const baseStock = getFilmStock("aster-400");

    const moodLabs = FILM_MOODS.map((mood) => {
      const recipe = {
        ...createLookRecipe("aster-400", { kind: "mood", id: mood.id }, false),
        grain: 0,
        vignette: 0,
      };
      return {
        id: mood.id,
        labs: COLORCHECKER_PATCHES.map(([pr, pg, pb]) => {
          const [r, g, b] = computeFilmPixelTransform(pr, pg, pb, 0.5, 0.5, recipe, baseStock, 1, false);
          return srgbToOklab(r / 255, g / 255, b / 255);
        }),
      };
    });

    const closeMoods: string[] = [];
    for (let i = 0; i < moodLabs.length; i++) {
      for (let j = i + 1; j < moodLabs.length; j++) {
        let sum = 0;
        for (let k = 0; k < COLORCHECKER_PATCHES.length; k++) {
          const a = moodLabs[i].labs[k];
          const b = moodLabs[j].labs[k];
          sum += Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * 100;
        }
        const mean = sum / COLORCHECKER_PATCHES.length;
        if (mean < 3.0) closeMoods.push(`${moodLabs[i].id} vs ${moodLabs[j].id}: ${mean.toFixed(2)}`);
      }
    }
    expect(closeMoods, `Too similar mood pairs:\n${closeMoods.join("\n")}`).toEqual([]);

    const toneLabs = FILM_TONES.map((tone) => {
      const recipe = {
        ...createLookRecipe("aster-400", { kind: "tone", id: tone.id }, false),
        grain: 0,
        vignette: 0,
      };
      return {
        id: tone.id,
        labs: COLORCHECKER_PATCHES.map(([pr, pg, pb]) => {
          const [r, g, b] = computeFilmPixelTransform(pr, pg, pb, 0.5, 0.5, recipe, baseStock, 1, false);
          return srgbToOklab(r / 255, g / 255, b / 255);
        }),
      };
    });

    const closeTones: string[] = [];
    for (let i = 0; i < toneLabs.length; i++) {
      for (let j = i + 1; j < toneLabs.length; j++) {
        let sum = 0;
        for (let k = 0; k < COLORCHECKER_PATCHES.length; k++) {
          const a = toneLabs[i].labs[k];
          const b = toneLabs[j].labs[k];
          sum += Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * 100;
        }
        const mean = sum / COLORCHECKER_PATCHES.length;
        if (mean < 3.0) closeTones.push(`${toneLabs[i].id} vs ${toneLabs[j].id}: ${mean.toFixed(2)}`);
      }
    }
    expect(closeTones, `Too similar tone pairs:\n${closeTones.join("\n")}`).toEqual([]);
  }, 20_000);

  it("routes single-mood and single-tone V3 LUTs directly through Film Lab", () => {
    const baseStock = getFilmStock("aster-400");
    const samples: [number, number, number][] = [
      [0.25, 0.25, 0.25],
      [0.5, 0.5, 0.5],
      [0.75, 0.5, 0.25],
      [0.25, 0.5, 0.75],
    ];

    for (const mood of FILM_MOODS) {
      const params = getMoodLabParams(mood.id)!;
      expect(params, `Missing mood lab params for ${mood.id}`).toBeDefined();
      const recipe = { ...createLookRecipe("aster-400", { kind: "mood", id: mood.id }, false), color: 50 };
      const lut = getV3PrintLut(recipe, baseStock);
      const out = [0, 0, 0];
      for (const [r, g, b] of samples) {
        samplePrintLut(lut, r * 255, g * 255, b * 255, out);
        const expected = evaluateFilmLab(params, [r, g, b]);
        for (let c = 0; c < 3; c++) {
          expect(Math.abs(out[c] / 255 - expected[c]), `${mood.id} ch ${c}`).toBeLessThanOrEqual(2 / 255 + 1e-4);
        }
      }
    }

    for (const tone of FILM_TONES) {
      const params = getToneLabParams(tone.id)!;
      expect(params, `Missing tone lab params for ${tone.id}`).toBeDefined();
      const recipe = { ...createLookRecipe("aster-400", { kind: "tone", id: tone.id }, false), color: 50 };
      const lut = getV3PrintLut(recipe, baseStock);
      const out = [0, 0, 0];
      for (const [r, g, b] of samples) {
        samplePrintLut(lut, r * 255, g * 255, b * 255, out);
        const expected = evaluateFilmLab(params, [r, g, b]);
        for (let c = 0; c < 3; c++) {
          expect(Math.abs(out[c] / 255 - expected[c]), `${tone.id} ch ${c}`).toBeLessThanOrEqual(2 / 255 + 1e-4);
        }
      }
    }
  }, 20_000);

  it("renders Cyanotype as a monotonic Prussian-blue duotone", () => {
    const params = getToneLabParams("cyanotype")!;
    expect(params).toBeDefined();
    let prevLum = -1;
    for (let i = 0; i <= 255; i += 5) {
      const v = i / 255;
      const [r, g, b] = evaluateFilmLab(params, [v, v, v]);
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      expect(lum).toBeGreaterThanOrEqual(prevLum - 1e-6);
      prevLum = lum;
    }
    const [mr, , mb] = evaluateFilmLab(params, [0.5, 0.5, 0.5]);
    expect(mb).toBeGreaterThan(mr);
  });
});
