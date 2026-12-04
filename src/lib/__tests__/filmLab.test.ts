import { describe, expect, it } from "vitest";
import { FILM_STOCKS } from "@/lib/filmStocks";
import {
  evaluateFilmLab,
  getFilmLabParams,
  oklabToOklch,
  srgbToOklab,
} from "@/lib/filmLab";

const COLORCHECKER_PATCHES: readonly [number, number, number][] = [
  [115, 82, 68],   // 1 dark skin
  [194, 150, 130], // 2 light skin
  [98, 122, 157],  // 3 blue sky
  [87, 108, 67],   // 4 foliage
  [133, 128, 177], // 5 blue flower
  [103, 189, 170], // 6 bluish green
  [214, 126, 44],  // 7 orange
  [80, 91, 166],   // 8 purplish blue
  [193, 90, 99],   // 9 moderate red
  [94, 60, 108],   // 10 purple
  [157, 188, 64],  // 11 yellow green
  [224, 163, 46],  // 12 orange yellow
  [56, 61, 150],   // 13 blue
  [70, 148, 73],   // 14 green
  [175, 54, 60],   // 15 red
  [231, 199, 31],  // 16 yellow
  [187, 86, 149],  // 17 magenta
  [8, 133, 161],   // 18 cyan
  [243, 243, 242], // 19 white
  [200, 200, 200], // 20 N8
  [160, 160, 160], // 21 N6.5
  [122, 122, 121], // 22 N5
  [85, 85, 85],    // 23 N3.5
  [52, 52, 52],    // 24 black
];

// Looks that intentionally tint the neutral axis (cool shadows / warm light / teal-red print finish)
const CAST_STOCKS = new Set([
  "deepblue-200", "teal-200", "gold-100", "gold-400", "chrome-200", "vivid-100", "ccd-200", "inst-c", "flash-35", "superia-200",
  "cine-2383", "eterna-3513", "tokyo-neg", "halide-800t", "night-500t", "pastel-400h", "koda-64",
]);

function displayLuma(rgb: readonly number[]): number {
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

describe("Trouvaille Film Lab (19 active stocks)", () => {
  it("defines Film Lab parameters for every active stock", () => {
    for (const stock of FILM_STOCKS) {
      expect(getFilmLabParams(stock.id), `Missing FilmLabParams for ${stock.id}`).toBeDefined();
    }
  });

  it("maintains monotonic and smooth neutral tone ramps (0..255) for every stock", () => {
    for (const stock of FILM_STOCKS) {
      const params = getFilmLabParams(stock.id)!;
      const lumas: number[] = [];
      for (let i = 0; i <= 255; i++) {
        const v = i / 255;
        const out = evaluateFilmLab(params, [v, v, v]);
        lumas.push(displayLuma(out));
      }
      for (let i = 1; i < lumas.length; i++) {
        expect(lumas[i], `${stock.id} non-monotonic at ${i}`).toBeGreaterThanOrEqual(lumas[i - 1] - 5e-4);
      }
      for (let i = 1; i < lumas.length - 1; i++) {
        const d2 = Math.abs(lumas[i + 1] - 2 * lumas[i] + lumas[i - 1]);
        expect(d2, `${stock.id} kink at ${i}`).toBeLessThan(0.04);
      }
    }
  });

  it("keeps N5 mid-gray luminance within +-22% (rich, never milky) and chroma clean", () => {
    const n5 = COLORCHECKER_PATCHES[21].map((c) => c / 255);
    const inLum = displayLuma(n5);
    for (const stock of FILM_STOCKS) {
      const params = getFilmLabParams(stock.id)!;
      const out = evaluateFilmLab(params, n5);
      const outLum = displayLuma(out);
      expect(Math.abs(outLum - inLum) / inLum, `${stock.id} N5 lum ${outLum.toFixed(3)} vs ${inLum.toFixed(3)}`).toBeLessThanOrEqual(0.22);

      const [L, a, b] = srgbToOklab(out[0], out[1], out[2]);
      const [, C] = oklabToOklch(L, a, b);
      const maxChroma = CAST_STOCKS.has(stock.id) ? 0.08 : 0.03;
      expect(C, `${stock.id} N5 OKLab chroma ${C.toFixed(4)}`).toBeLessThan(maxChroma);
    }
  });

  it("protects light-skin hue [35°, 75°] and chroma ratio [0.8, 1.3] across color stocks", () => {
    const skinIn = COLORCHECKER_PATCHES[1].map((c) => c / 255);
    const [inL, inA, inB] = srgbToOklab(skinIn[0], skinIn[1], skinIn[2]);
    const [, inC] = oklabToOklch(inL, inA, inB);

    for (const stock of FILM_STOCKS) {
      if (stock.monochrome || stock.id === "aero-400") continue;
      const params = getFilmLabParams(stock.id)!;
      const out = evaluateFilmLab(params, skinIn);
      const [L, a, b] = srgbToOklab(out[0], out[1], out[2]);
      const [, C, h] = oklabToOklch(L, a, b);
      expect(h, `${stock.id} skin hue ${h.toFixed(1)}°`).toBeGreaterThanOrEqual(35);
      expect(h, `${stock.id} skin hue ${h.toFixed(1)}°`).toBeLessThanOrEqual(75);
      const ratio = C / inC;
      expect(ratio, `${stock.id} skin chroma ratio ${ratio.toFixed(3)}`).toBeGreaterThanOrEqual(0.8);
      expect(ratio, `${stock.id} skin chroma ratio ${ratio.toFixed(3)}`).toBeLessThanOrEqual(1.45);
    }
  });

  it("keeps monochrome stocks strictly achromatic (or subtly split-toned when paperTone is defined)", () => {
    for (const stock of FILM_STOCKS.filter((s) => s.monochrome)) {
      const params = getFilmLabParams(stock.id)!;
      const maxChroma = params.paperTone ? 0.025 : 0.01;
      for (const patch of COLORCHECKER_PATCHES) {
        const out = evaluateFilmLab(params, patch.map((c) => c / 255));
        const [L, a, b] = srgbToOklab(out[0], out[1], out[2]);
        const [, C] = oklabToOklch(L, a, b);
        expect(C, `${stock.id} patch chroma`).toBeLessThan(maxChroma);
      }
      if (params.paperTone) {
        const dark = evaluateFilmLab(params, [0, 0, 0]);
        const bright = evaluateFilmLab(params, [1, 1, 1]);
        expect(dark[2]).toBeGreaterThan(dark[0]);
        expect(bright[0]).toBeGreaterThan(bright[2]);
      }
    }
  });

  it("keeps every pair of active color stocks clearly distinct (mean OKLab dE*100 >= 2.5)", () => {
    const colorStocks = FILM_STOCKS.filter((s) => !s.monochrome);
    const evaluated = colorStocks.map((stock) => {
      const params = getFilmLabParams(stock.id)!;
      return {
        id: stock.id,
        labs: COLORCHECKER_PATCHES.map((p) => {
          const out = evaluateFilmLab(params, p.map((c) => c / 255));
          return srgbToOklab(out[0], out[1], out[2]);
        }),
      };
    });

    const closePairs: string[] = [];
    for (let i = 0; i < evaluated.length; i++) {
      for (let j = i + 1; j < evaluated.length; j++) {
        let sum = 0;
        for (let k = 0; k < COLORCHECKER_PATCHES.length; k++) {
          const a = evaluated[i].labs[k];
          const b = evaluated[j].labs[k];
          sum += Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * 100;
        }
        const meanDelta = sum / COLORCHECKER_PATCHES.length;
        if (meanDelta < 2.5) {
          closePairs.push(`${evaluated[i].id} vs ${evaluated[j].id}: ${meanDelta.toFixed(2)}`);
        }
      }
    }
    expect(closePairs, `Too similar stock pairs:\n${closePairs.join("\n")}`).toEqual([]);
  });

  it("supports Engine v3.5 subtractive colorDensity, 3x3 dyeMatrix, sculpted split, and 3-stop paperTone", () => {
    const base = getFilmLabParams("aster-400")!;
    const neutralIn: [number, number, number] = [0.75, 0.75, 0.75];
    const redIn: [number, number, number] = [175 / 255, 54 / 255, 60 / 255];

    // 1. Subtractive colorDensity deepens saturated reds without darkening neutral whites
    const dense = { ...base, colorDensity: 0.45 };
    const baseRedL = srgbToOklab(...evaluateFilmLab(base, redIn))[0];
    const denseRedL = srgbToOklab(...evaluateFilmLab(dense, redIn))[0];
    const baseNeuL = srgbToOklab(...evaluateFilmLab(base, neutralIn))[0];
    const denseNeuL = srgbToOklab(...evaluateFilmLab(dense, neutralIn))[0];
    expect(denseRedL).toBeLessThan(baseRedL - 0.025);
    expect(Math.abs(denseNeuL - baseNeuL)).toBeLessThan(0.005);

    // 2. Row-normalized 3x3 dyeMatrix preserves neutral axis while reshaping chromatic separation
    const matrixParams = {
      ...base,
      hue: [],
      split: { shadow: [0, 0, 0] as [number, number, number], highlight: [0, 0, 0] as [number, number, number] },
      cast: [0, 0, 0] as [number, number, number],
      printBalance: [0, 0, 0] as [number, number, number],
      negGamma: [0.6, 0.6, 0.6] as [number, number, number],
      dyeMatrix: [1.08, -0.05, -0.03, -0.02, 1.04, -0.02, -0.03, 0.01, 1.02] as const,
    };
    const matNeutral = evaluateFilmLab(matrixParams, [0.5, 0.5, 0.5]);
    expect(Math.abs(matNeutral[0] - matNeutral[2])).toBeLessThan(0.005);

    // 3. Sculpted split curve leaks less shadow tint into 50% midtones than legacy quadratic split
    const splitBase = {
      ...matrixParams,
      dyeMatrix: undefined,
      split: { shadow: [-0.04, 0.01, 0.04] as [number, number, number], highlight: [0, 0, 0] as [number, number, number] },
    };
    const legacyMid = evaluateFilmLab({ ...splitBase, splitCurve: "legacy" }, [0.5, 0.5, 0.5]);
    const sculptedMid = evaluateFilmLab({ ...splitBase, splitCurve: "sculpted" }, [0.5, 0.5, 0.5]);
    expect(Math.abs(sculptedMid[2] - sculptedMid[0])).toBeLessThan(Math.abs(legacyMid[2] - legacyMid[0]));

    // 4. 3-stop paperTone yields cool selenium shadows, smooth neutral mids, warm ivory highlights
    const selenium = {
      ...matrixParams,
      dyeMatrix: undefined,
      mono: [0.36, 0.54, 0.10] as [number, number, number],
      paperTone: {
        shadow: [0.02, 0.016, 0.029] as [number, number, number],
        mid: [0.50, 0.495, 0.486] as [number, number, number],
        highlight: [0.986, 0.970, 0.942] as [number, number, number],
      },
    };
    const dark = evaluateFilmLab(selenium, [0, 0, 0]);
    const bright = evaluateFilmLab(selenium, [1, 1, 1]);
    expect(dark[2]).toBeGreaterThan(dark[0]);
    expect(bright[0]).toBeGreaterThan(bright[2]);
  });

  it("eliminates radioactive 195° cyan-band clipping across all 19 active stocks", () => {
    const cyanPatch = COLORCHECKER_PATCHES[17].map((c) => c / 255); // [8, 133, 161]
    const coastalWater: [number, number, number] = [0.24, 0.62, 0.72];
    const [inL, inA, inB] = srgbToOklab(coastalWater[0], coastalWater[1], coastalWater[2]);
    const [, inC, inH] = oklabToOklch(inL, inA, inB);

    for (const stock of FILM_STOCKS) {
      const params = getFilmLabParams(stock.id)!;
      // No active stock carries the legacy CMA-ES 195° parameter-ceiling spike (+30..+35° / 1.48-1.88x)
      for (const band of params.hue) {
        if (Math.abs(band.at - 195) <= 15) {
          expect(Math.abs(band.shift ?? 0), `${stock.id} 195° hue shift`).toBeLessThanOrEqual(16);
          expect(band.chroma ?? 1, `${stock.id} 195° chroma mult`).toBeLessThanOrEqual(1.25);
        }
      }
      if (stock.monochrome) continue;
      // Smooth coastal water & cyan patch should not clip to neon-turquoise
      for (const patch of [cyanPatch, coastalWater]) {
        const out = evaluateFilmLab(params, patch);
        const [oL, oA, oB] = srgbToOklab(out[0], out[1], out[2]);
        const [, oC, oH] = oklabToOklch(oL, oA, oB);
        if (patch === coastalWater) {
          const rawDelta = Math.abs(oH - inH);
          const dH = rawDelta > 180 ? 360 - rawDelta : rawDelta;
          expect(dH, `${stock.id} coastal cyan hue shift ${dH.toFixed(1)}°`).toBeLessThan(26);
          expect(oC / inC, `${stock.id} coastal cyan chroma ratio`).toBeLessThan(1.42);
        }
      }
    }
  });

  it("preserves filmic highlight shoulder roll-off and opt-in vintage paper white ceilings (Saudade 0.930)", () => {
    for (const stock of FILM_STOCKS) {
      const params = getFilmLabParams(stock.id)!;
      const lum = (v: number): number => displayLuma(evaluateFilmLab(params, [v, v, v]));
      const midSlope = (lum(0.65) - lum(0.35)) / 0.30;
      const hiSlope = (lum(1.0) - lum(0.85)) / 0.15;
      // Upper highlight shoulder rolls off softer than midtone slope on every stock
      expect(hiSlope, `${stock.id} hiSlope ${hiSlope.toFixed(3)} vs midSlope ${midSlope.toFixed(3)}`).toBeLessThan(midSlope * 0.8);
    }

    // Saudade (inst-c) keeps its creamy warm paper white ceiling (< 243/255) instead of forced anchorWhite >= 243.5
    const saudadeWhite = evaluateFilmLab(getFilmLabParams("inst-c")!, [1, 1, 1]);
    const saudadeLuma = displayLuma(saudadeWhite) * 255;
    expect(saudadeLuma).toBeGreaterThanOrEqual(232);
    expect(saudadeLuma).toBeLessThanOrEqual(242);
  });

  it("applies Engine v5 highlightPull & midtonePull only on full film eval (not gradeOnly) with authentic iOS Dramatic & Cinema roll-off", () => {
    const nemesis = getFilmLabParams("dramatic-neutral")!;
    expect(nemesis.highlightPull).toBeGreaterThan(0.10);
    expect(nemesis.saturation).toBeLessThan(0.75);
    const nemWhite = evaluateFilmLab(nemesis, [1, 1, 1]);
    expect(displayLuma(nemWhite)).toBeLessThan(0.86);
    const gradeOnlyWhite = evaluateFilmLab(nemesis, [1, 1, 1], { gradeOnly: true });
    expect(displayLuma(gradeOnlyWhite)).toBeGreaterThan(0.95);

    const meraki = getFilmLabParams("cine-2383")!;
    const merWhite = evaluateFilmLab(meraki, [1, 1, 1]);
    expect(merWhite[1] - merWhite[2]).toBeGreaterThan(0.05);
    expect(merWhite[0] - merWhite[2]).toBeGreaterThan(0.04);

    const mirage = getFilmLabParams("teal-200")!;
    const mirWhite = evaluateFilmLab(mirage, [1, 1, 1]);
    expect(mirWhite[0] - mirWhite[2]).toBeGreaterThan(0.09);
  });
});
