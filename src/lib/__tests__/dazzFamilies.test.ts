import { describe, expect, it } from "vitest";
import { computeFilmPixelTransform } from "@/lib/filmEngine";
import { oklabToOklch, srgbToOklab } from "@/lib/filmLab";
import { createDefaultRecipe, FILM_STOCKS, getFilmStock } from "@/lib/filmStocks";
import type { FilmStockId } from "@/types";

const PATCH_LIGHT_SKIN: readonly [number, number, number] = [194, 150, 130]; // ColorChecker #2
const PATCH_BLUE_SKY: readonly [number, number, number] = [98, 122, 157]; // ColorChecker #3
const PATCH_FOLIAGE: readonly [number, number, number] = [87, 108, 67]; // ColorChecker #4
const PATCH_RED: readonly [number, number, number] = [175, 54, 60]; // ColorChecker #15
const PATCH_ORANGE: readonly [number, number, number] = [214, 126, 44]; // ColorChecker #7

function evalStock(stockId: FilmStockId, rgb: readonly [number, number, number]): [number, number, number] {
  const stock = getFilmStock(stockId);
  const recipe = { ...createDefaultRecipe(stockId, false), engineVersion: 3 as const, grain: 0, vignette: 0 };
  return computeFilmPixelTransform(rgb[0], rgb[1], rgb[2], 0.5, 0.5, recipe, stock, 1, false);
}

function luma(rgb: readonly [number, number, number]): number {
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

function meanRgb(rgb: readonly [number, number, number]): number {
  return (rgb[0] + rgb[1] + rgb[2]) / 3;
}

function toLch(rgb: readonly [number, number, number]): [number, number, number] {
  const [L, a, b] = srgbToOklab(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255);
  return oklabToOklch(L, a, b);
}

/** Signed shortest angle from a to b in (-180, 180]. */
function hueDelta(fromDeg: number, toDeg: number): number {
  let d = ((toDeg - fromDeg + 540) % 360) - 180;
  if (d <= -180) d += 360;
  return d;
}

describe("Dazz-grade 13 active stock families", () => {
  const [, foliageInC, foliageInH] = toLch(PATCH_FOLIAGE);
  const [, skyInC] = toLch(PATCH_BLUE_SKY);
  const [, redInC] = toLch(PATCH_RED);
  const [, orangeInC] = toLch(PATCH_ORANGE);
  const [, skinInC] = toLch(PATCH_LIGHT_SKIN);

  it("exposes all 26 curated active stocks (12 Film, 8 Cinema, 6 B&W) with monochrome-dominant colorGrain", () => {
    expect(FILM_STOCKS.map((s) => s.id)).toEqual([
      "portra-atelier",
      "gold-400",
      "classic-neg-200",
      "reala-100",
      "aster-400",
      "tokyo-neg",
      "koda-64",
      "pastel-400h",
      "flash-35",
      "gold-100",
      "ccd-200",
      "aero-400",
      "dramatic-neutral",
      "dramatic-warm",
      "dramatic-cool",
      "eterna-3513",
      "cine-2383",
      "night-500t",
      "halide-800t",
      "teal-200",
      "mono-dramatic",
      "silvertone-100",
      "silver-50",
      "selenium-400",
      "tri-400",
      "noir-800",
    ]);
    for (const s of FILM_STOCKS) {
      if (s.monochrome) {
        expect(s.colorGrain ?? 0).toBe(0);
      } else {
        expect(s.colorGrain ?? 0, `${s.id} colorGrain`).toBeGreaterThanOrEqual(0.08);
        expect(s.colorGrain ?? 0, `${s.id} colorGrain`).toBeLessThanOrEqual(0.14);
      }
    }
  });

  it("aster-400 (Daybreak): clean neutral-cool blacks, bright whites, slightly teal-shifted foliage, rich reds", () => {
    const k0 = evalStock("aster-400", [0, 0, 0]);
    const k118 = evalStock("aster-400", [118, 118, 118]);
    const k255 = evalStock("aster-400", [255, 255, 255]);
    expect(luma(k0)).toBeGreaterThanOrEqual(6);
    expect(luma(k0)).toBeLessThanOrEqual(16);
    expect(k0[2]).toBeGreaterThanOrEqual(k0[0]);
    expect(luma(k255)).toBeGreaterThanOrEqual(238);
    expect(luma(k255)).toBeLessThanOrEqual(250);
    expect(Math.abs(k255[0] - k255[2])).toBeLessThanOrEqual(8);
    expect(luma(k118)).toBeGreaterThanOrEqual(112);
    expect(luma(k118)).toBeLessThanOrEqual(140);

    const [, , folH] = toLch(evalStock("aster-400", PATCH_FOLIAGE));
    const dh = hueDelta(foliageInH, folH);
    expect(dh).toBeGreaterThanOrEqual(0);
    expect(dh).toBeLessThanOrEqual(15);

    const [, redC] = toLch(evalStock("aster-400", PATCH_RED));
    expect(redC / redInC).toBeGreaterThanOrEqual(1.05);
  });

  it("portrait-400 (Portrait): gentle warm shadows/whites, calmer foliage, flattering warm skin", () => {
    const k0 = evalStock("portrait-400", [0, 0, 0]);
    const k255 = evalStock("portrait-400", [255, 255, 255]);
    expect(luma(k0)).toBeGreaterThanOrEqual(10);
    expect(luma(k0)).toBeLessThanOrEqual(20);
    expect(k0[0]).toBeGreaterThanOrEqual(k0[2]);
    expect(luma(k255)).toBeGreaterThanOrEqual(236);
    expect(luma(k255)).toBeLessThanOrEqual(248);
    expect(k255[0] - k255[2]).toBeGreaterThanOrEqual(0);
    expect(k255[0] - k255[2]).toBeLessThanOrEqual(14);

    const [, folC] = toLch(evalStock("portrait-400", PATCH_FOLIAGE));
    expect(folC / foliageInC).toBeGreaterThanOrEqual(0.8);
    expect(folC / foliageInC).toBeLessThanOrEqual(1.0);

    const [, skinC, skinH] = toLch(evalStock("portrait-400", PATCH_LIGHT_SKIN));
    expect(skinH).toBeGreaterThanOrEqual(45);
    expect(skinH).toBeLessThanOrEqual(70);
    expect(skinC / skinInC).toBeGreaterThanOrEqual(1.0);
    expect(skinC / skinInC).toBeLessThanOrEqual(1.2);
  });

  it("gold-100 (Golden): warm golden shadows and highlights, rich red/orange", () => {
    const k0 = evalStock("gold-100", [0, 0, 0]);
    const k200 = evalStock("gold-100", [200, 200, 200]);
    const k255 = evalStock("gold-100", [255, 255, 255]);
    expect(luma(k0)).toBeGreaterThanOrEqual(6);
    expect(luma(k0)).toBeLessThanOrEqual(16);
    expect(k0[0]).toBeGreaterThanOrEqual(k0[2] + 4);
    expect(luma(k255)).toBeGreaterThanOrEqual(236);
    expect(luma(k255)).toBeLessThanOrEqual(248);
    expect(k255[0] - k255[2]).toBeGreaterThanOrEqual(10);
    expect(k255[0] - k255[2]).toBeLessThanOrEqual(28);
    expect(k200[0]).toBeGreaterThan(k200[1]);
    expect(k200[1]).toBeGreaterThan(k200[2]);

    const [, redC] = toLch(evalStock("gold-100", PATCH_RED));
    const [, orgC] = toLch(evalStock("gold-100", PATCH_ORANGE));
    expect(redC / redInC).toBeGreaterThanOrEqual(1.1);
    expect(orgC / orangeInC).toBeGreaterThanOrEqual(1.1);
  });

  it("chrome-200 (Chrome): crisp deep cool blacks, bright whites, vibrant sky, strong vignette", () => {
    const k0 = evalStock("chrome-200", [0, 0, 0]);
    const k255 = evalStock("chrome-200", [255, 255, 255]);
    expect(luma(k0)).toBeGreaterThanOrEqual(0);
    expect(luma(k0)).toBeLessThanOrEqual(8);
    expect(k0[2]).toBeGreaterThanOrEqual(k0[0]);
    expect(luma(k255)).toBeGreaterThanOrEqual(240);
    expect(luma(k255)).toBeLessThanOrEqual(252);

    const [, skyC] = toLch(evalStock("chrome-200", PATCH_BLUE_SKY));
    expect(skyC / skyInC).toBeGreaterThanOrEqual(1.2);
    // Tamed from heavy 0.44 vignette down to natural optical slide falloff (24)
    expect(createDefaultRecipe("chrome-200").vignette).toBeGreaterThanOrEqual(20);
    expect(createDefaultRecipe("chrome-200").vignette).toBeLessThanOrEqual(32);
  });

  it("superia-200 (Verde 200): emerald-cyan shadows, warm-neutral whites, teal-shifted foliage, rich reds", () => {
    const k0 = evalStock("superia-200", [0, 0, 0]);
    const k255 = evalStock("superia-200", [255, 255, 255]);
    expect(luma(k0)).toBeGreaterThanOrEqual(8);
    expect(luma(k0)).toBeLessThanOrEqual(20);
    expect(k0[1]).toBeGreaterThanOrEqual(k0[0] + 3);
    expect(k0[2]).toBeGreaterThanOrEqual(k0[0]);
    expect(k255[0]).toBeGreaterThanOrEqual(k255[2]);

    const [, , folH] = toLch(evalStock("superia-200", PATCH_FOLIAGE));
    expect(hueDelta(foliageInH, folH)).toBeGreaterThan(0);

    const [, redC] = toLch(evalStock("superia-200", PATCH_RED));
    expect(redC / redInC).toBeGreaterThanOrEqual(1.0);
  });

  it("teal-200 (Teal Reel): deep blacks, teal-blue shadows, warm highlights", () => {
    const k0 = evalStock("teal-200", [0, 0, 0]);
    const k50 = evalStock("teal-200", [50, 50, 50]);
    const k200 = evalStock("teal-200", [200, 200, 200]);
    expect(luma(k0)).toBeGreaterThanOrEqual(0);
    expect(luma(k0)).toBeLessThanOrEqual(10);
    expect(k50[2]).toBeGreaterThanOrEqual(k50[0] + 4);
    expect(k50[1]).toBeGreaterThanOrEqual(k50[0]);
    expect(k200[0]).toBeGreaterThanOrEqual(k200[2] + 4);
  });

  it("deepblue-200 (Deep Blue): sapphire shadows, cool-clean whites, rich sky chroma", () => {
    const k0 = evalStock("deepblue-200", [0, 0, 0]);
    const k255 = evalStock("deepblue-200", [255, 255, 255]);
    expect(luma(k0)).toBeGreaterThanOrEqual(0);
    expect(luma(k0)).toBeLessThanOrEqual(12);
    expect(k0[2]).toBeGreaterThanOrEqual(k0[0] + 5);
    expect(luma(k255)).toBeGreaterThanOrEqual(236);
    expect(luma(k255)).toBeLessThanOrEqual(250);
    expect(k255[2]).toBeGreaterThanOrEqual(k255[0] - 4);

    const [, skyC] = toLch(evalStock("deepblue-200", PATCH_BLUE_SKY));
    expect(skyC / skyInC).toBeGreaterThanOrEqual(1.3);
  });

  it("inst-c (Instant): violet-lifted blacks (20-34), creamy warm whites, gentle contrast & chroma", () => {
    const k0 = evalStock("inst-c", [0, 0, 0]);
    const k50 = evalStock("inst-c", [50, 50, 50]);
    const k200 = evalStock("inst-c", [200, 200, 200]);
    const k255 = evalStock("inst-c", [255, 255, 255]);
    expect(luma(k0)).toBeGreaterThanOrEqual(20);
    expect(luma(k0)).toBeLessThanOrEqual(34);
    expect(k0[2]).toBeGreaterThan(k0[1] + 3);
    expect(k0[0]).toBeGreaterThan(k0[1]);
    expect(luma(k255)).toBeGreaterThanOrEqual(232);
    expect(luma(k255)).toBeLessThanOrEqual(246);
    expect(k255[0]).toBeGreaterThanOrEqual(k255[2]);

    const spread = (luma(k200) - luma(k50)) / (200 - 50);
    expect(spread).toBeGreaterThanOrEqual(0.8);
    // Synthetic ramp spread sits at ~0.955 while real RAW eval spread stays ~0.86 (<= 0.95 in lookQuality)
    expect(spread).toBeLessThanOrEqual(0.96);
  });

  it("flash-35 (Compact 35): cyan-green shadow floor, bright punchy mids, olive-yellow foliage, date stamp on", () => {
    const k0 = evalStock("flash-35", [0, 0, 0]);
    const k118 = evalStock("flash-35", [118, 118, 118]);
    const k255 = evalStock("flash-35", [255, 255, 255]);
    expect(meanRgb(k0)).toBeGreaterThanOrEqual(14);
    expect(meanRgb(k0)).toBeLessThanOrEqual(26);
    expect(k0[2]).toBeGreaterThanOrEqual(k0[0] + 3);
    expect(k0[1]).toBeGreaterThanOrEqual(k0[0] + 2);
    expect(luma(k255)).toBeGreaterThanOrEqual(238);
    expect(luma(k255)).toBeLessThanOrEqual(252);
    expect(luma(k118)).toBeGreaterThanOrEqual(130);
    expect(luma(k118)).toBeLessThanOrEqual(150);

    const [, , folH] = toLch(evalStock("flash-35", PATCH_FOLIAGE));
    expect(hueDelta(foliageInH, folH)).toBeLessThan(0);
    expect(createDefaultRecipe("flash-35").dateStamp).toBe(true);
  });

  it("ccd-200 (CCD R): crisp deep blacks, sparkling cool whites, punchy chroma", () => {
    const k0 = evalStock("ccd-200", [0, 0, 0]);
    const k255 = evalStock("ccd-200", [255, 255, 255]);
    expect(luma(k0)).toBeGreaterThanOrEqual(0);
    expect(luma(k0)).toBeLessThanOrEqual(10);
    expect(luma(k255)).toBeGreaterThanOrEqual(244);
    expect(luma(k255)).toBeLessThanOrEqual(255);
    expect(k255[2]).toBeGreaterThanOrEqual(k255[0]);

    const patches = [PATCH_FOLIAGE, PATCH_BLUE_SKY, PATCH_RED, PATCH_ORANGE];
    let cIn = 0;
    let cOut = 0;
    for (const p of patches) {
      cIn += toLch(p)[1];
      cOut += toLch(evalStock("ccd-200", p))[1];
    }
    const ratio = cOut / cIn;
    expect(ratio).toBeGreaterThanOrEqual(1.2);
    expect(ratio).toBeLessThanOrEqual(1.6);
  });

  it("aero-400 (Aero IR): deep blacks, crimson infrared foliage, cerulean sky", () => {
    const k0 = evalStock("aero-400", [0, 0, 0]);
    expect(luma(k0)).toBeGreaterThanOrEqual(4);
    expect(luma(k0)).toBeLessThanOrEqual(14);

    const fol = evalStock("aero-400", PATCH_FOLIAGE);
    expect(fol[0]).toBeGreaterThan(fol[1]);

    const sky = evalStock("aero-400", PATCH_BLUE_SKY);
    expect(sky[2]).toBeGreaterThan(sky[0]);

    // Chlorophyll-selective R/G/B transfer keeps human skin natural ivory-peach while foliage goes crimson
    const [, , skinH] = toLch(evalStock("aero-400", PATCH_LIGHT_SKIN));
    expect(skinH).toBeGreaterThanOrEqual(35);
    expect(skinH).toBeLessThanOrEqual(75);
  });

  it("silver-50 (Atelier) & noir-800 (Nightfall): clearly separated fine vs high-contrast B&W", () => {
    const s0 = evalStock("silver-50", [0, 0, 0]);
    const s118 = evalStock("silver-50", [118, 118, 118]);
    const s255 = evalStock("silver-50", [255, 255, 255]);
    expect(luma(s0)).toBeGreaterThanOrEqual(4);
    expect(luma(s0)).toBeLessThanOrEqual(14);
    expect(luma(s255)).toBeGreaterThanOrEqual(240);
    expect(luma(s255)).toBeLessThanOrEqual(252);
    expect(luma(s118)).toBeGreaterThanOrEqual(115);
    expect(luma(s118)).toBeLessThanOrEqual(140);

    const n0 = evalStock("noir-800", [0, 0, 0]);
    const n50 = evalStock("noir-800", [50, 50, 50]);
    const n200 = evalStock("noir-800", [200, 200, 200]);
    expect(luma(n0)).toBeGreaterThanOrEqual(0);
    expect(luma(n0)).toBeLessThanOrEqual(8);
    expect((luma(n200) - luma(n50)) / (200 - 50)).toBeGreaterThanOrEqual(1.2);
    const noir = getFilmStock("noir-800");
    expect(noir.defaultGrain).toBeGreaterThanOrEqual(50);
    expect(noir.defaultGrain).toBeLessThanOrEqual(60);
  });

  it("keeps light skin patch #2 natural (hue 35..75°, chroma ratio 0.85..1.35) across all color stocks except aero-400", () => {
    for (const s of FILM_STOCKS) {
      if (s.monochrome || s.id === "aero-400") continue;
      const [, c, h] = toLch(evalStock(s.id, PATCH_LIGHT_SKIN));
      expect(h, `${s.id} skin hue ${h.toFixed(1)}`).toBeGreaterThanOrEqual(35);
      expect(h, `${s.id} skin hue ${h.toFixed(1)}`).toBeLessThanOrEqual(75);
      expect(c / skinInC, `${s.id} skin chroma ${(c / skinInC).toFixed(3)}`).toBeGreaterThanOrEqual(0.85);
      expect(c / skinInC, `${s.id} skin chroma ${(c / skinInC).toFixed(3)}`).toBeLessThanOrEqual(1.35);
    }
  }, 20_000);

  it("delivers distinct Engine v3.5 flagship signatures across all 10 new emulsions", () => {
    // 01 Cine 2383: cool teal shadow toe + warm ivory highlights
    const c0 = evalStock("cine-2383", [0, 0, 0]);
    const c255 = evalStock("cine-2383", [255, 255, 255]);
    expect(c0[2]).toBeGreaterThan(c0[0]);
    expect(c255[0]).toBeGreaterThan(c255[2]);

    // 02 Eterna 3513: emerald-cyan shadow crossover
    const e50 = evalStock("eterna-3513", [50, 50, 50]);
    expect(e50[1]).toBeGreaterThan(e50[0] + 4);
    expect(e50[2]).toBeGreaterThan(e50[0] + 4);

    // 03 Portra Atelier: clean neutral-warm architectural whites + radiant skin
    const p255 = evalStock("portra-atelier", [255, 255, 255]);
    expect(luma(p255)).toBeGreaterThanOrEqual(246);
    expect(Math.abs(p255[0] - p255[2])).toBeLessThanOrEqual(10);

    // 04 Classic Chrome: cyan-shifted documentary sky + built-in micro-detail
    const [, , skyInH] = toLch(PATCH_BLUE_SKY);
    const [, , ccSkyH] = toLch(evalStock("classic-chrome", PATCH_BLUE_SKY));
    expect(hueDelta(skyInH, ccSkyH)).toBeLessThan(-10);
    expect(getFilmStock("classic-chrome").detail).toBeGreaterThanOrEqual(0.3);

    // 05 Tokyo Neg: copper-brick red shift + emerald-teal shadows
    const [, , redInH] = toLch(PATCH_RED);
    const [, , tnRedH] = toLch(evalStock("tokyo-neg", PATCH_RED));
    expect(hueDelta(redInH, tnRedH)).toBeGreaterThan(8);
    const tn40 = evalStock("tokyo-neg", [40, 40, 40]);
    expect(tn40[1]).toBeGreaterThan(tn40[0] + 4);

    // 06 Halide 800T: cool tungsten midtones + strong halation default
    const h128 = evalStock("halide-800t", [128, 128, 128]);
    expect(h128[2]).toBeGreaterThan(h128[0] + 20);
    expect(getFilmStock("halide-800t").halation).toBeGreaterThanOrEqual(0.65);

    // 07 Pastel 400H: lifted airy coastal midtones & shadows
    const ps64 = evalStock("pastel-400h", [64, 64, 64]);
    expect(luma(ps64)).toBeGreaterThanOrEqual(54);
    expect(ps64[2]).toBeGreaterThan(ps64[0]);

    // 08 Koda 64: warm heritage amber cast + deepened earthy olive foliage
    const k128 = evalStock("koda-64", [128, 128, 128]);
    expect(k128[0]).toBeGreaterThan(k128[2] + 14);
    const [folInL] = toLch(PATCH_FOLIAGE);
    const [kFolL, , kFolH] = toLch(evalStock("koda-64", PATCH_FOLIAGE));
    expect(hueDelta(foliageInH, kFolH)).toBeLessThan(-6);
    expect(kFolL).toBeLessThan(folInL - 0.03);

    // 09 Silver Bleach: high contrast + restrained midtone chroma
    const sb50 = evalStock("silver-bleach", [50, 50, 50]);
    const sb200 = evalStock("silver-bleach", [200, 200, 200]);
    expect((luma(sb200) - luma(sb50)) / 150).toBeGreaterThanOrEqual(1.15);
    expect(getFilmStock("silver-bleach").detail).toBeGreaterThanOrEqual(0.3);

    // 10 Selenium 400: 3-stop split-toned B&W (cool selenium shadows, warm ivory highlights)
    const sel0 = evalStock("selenium-400", [0, 0, 0]);
    const sel255 = evalStock("selenium-400", [255, 255, 255]);
    expect(sel0[2]).toBeGreaterThan(sel0[0]);
    expect(sel255[0]).toBeGreaterThan(sel255[2] + 6);
  });

  it("delivers authentic distinct signatures for the 4 v1.8 additions (Solis, Kyoto, Alabaster, Nocturne)", () => {
    // Solis 400: warm honey sunlit midtones & clean ivory whites
    const sol128 = evalStock("gold-400", [128, 128, 128]);
    const sol255 = evalStock("gold-400", [255, 255, 255]);
    expect(sol128[0]).toBeGreaterThan(sol128[2] + 8);
    expect(luma(sol255)).toBeGreaterThanOrEqual(242);

    // Kyoto 200: Classic Negative cool slate shadows, copper-shifted red, muted dark forest green
    const ky40 = evalStock("classic-neg-200", [40, 40, 40]);
    expect(ky40[2]).toBeGreaterThan(ky40[0] + 4);
    const [, , redInH] = toLch(PATCH_RED);
    const [, , kyRedH] = toLch(evalStock("classic-neg-200", PATCH_RED));
    expect(hueDelta(redInH, kyRedH)).toBeGreaterThan(8);
    const [, kyFolC] = toLch(evalStock("classic-neg-200", PATCH_FOLIAGE));
    expect(kyFolC).toBeLessThan(foliageInC);

    // Alabaster 100: medium-format razor-neutral architectural whites (|R - B| <= 3)
    const al255 = evalStock("reala-100", [255, 255, 255]);
    const al128 = evalStock("reala-100", [128, 128, 128]);
    expect(Math.abs(al255[0] - al255[2])).toBeLessThanOrEqual(3);
    expect(Math.abs(al128[0] - al128[2])).toBeLessThanOrEqual(4);
    expect(luma(al255)).toBeGreaterThanOrEqual(248);

    // Nocturne 500T: open indigo-cyan shadow beds + warm amber highlights + high halation default
    const noc30 = evalStock("night-500t", [30, 30, 30]);
    const noc220 = evalStock("night-500t", [220, 220, 220]);
    expect(noc30[2]).toBeGreaterThan(noc30[0] + 8);
    expect(noc220[0]).toBeGreaterThan(noc220[2] + 4);
    expect(getFilmStock("night-500t").halation).toBeGreaterThanOrEqual(0.5);
  });
});
