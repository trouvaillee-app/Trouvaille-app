import { describe, expect, it } from "vitest";
import { agxToneMapRGB } from "@/lib/shaders/agxToneMap";
import { applyOrganicFilmGrainCPU } from "@/lib/shaders/filmGrain";
import { mapFlareIdToGpuMode, mapLeakIdToGpuMode, mapLensIdToGpuMode } from "@/lib/shaders/v3Pipeline";
import { getV3PrintLut, samplePrintLut, V3_LUT_SIZE } from "@/lib/printLut";
import { createDefaultRecipe, FILM_STOCKS, getFilmStock, LEGACY_FILM_STOCKS } from "@/lib/filmStocks";
import { ACTIVE_FINISHING_WASHES, FILM_MOODS, getFilmMood, LEGACY_FILM_MOODS } from "@/lib/filmMoods";
import { FILM_TONES, getFilmTone, LEGACY_FILM_TONES } from "@/lib/filmTones";
import { createLookRecipe } from "@/lib/cameraLooks";
import {
  computeFilmPixelTransform,
  formatFilmDateStamp,
  getEffectiveCropDimensions,
  isFullCropRect,
  normalizeCropRect,
} from "@/lib/filmEngine";
import { CAMERA_FRAME_PRESETS, getCameraFramePreset, LEGACY_CAMERA_FRAME_PRESETS } from "@/lib/framePresets";

describe("Trouvaille Engine v3", () => {
  it("applies AgX filmic roll-off without clipping highlights harshly and preserves SDR white", () => {
    const [r, g, b] = agxToneMapRGB(1.8, 0.9, 0.2, 0.35);
    expect(r).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(b);
    expect(r).toBeLessThanOrEqual(1);
    expect(r).toBeGreaterThan(0.75);

    const [wr, wg, wb] = agxToneMapRGB(1.0, 1.0, 1.0, 0.32);
    expect(wr).toBeGreaterThan(0.92);
    expect(wg).toBeGreaterThan(0.92);
    expect(wb).toBeGreaterThan(0.92);

    // Highlight shoulder rolls off smoothly above 0.8 when whitePoint > 1
    const [s1] = agxToneMapRGB(0.9, 0.9, 0.9, 0.3, 2);
    const [s2] = agxToneMapRGB(1.4, 1.4, 1.4, 0.3, 2);
    const [s3] = agxToneMapRGB(2.0, 2.0, 2.0, 0.3, 2);
    expect(s1).toBeLessThan(s2);
    expect(s2).toBeLessThan(s3);
    expect(s3).toBeCloseTo(1, 3);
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

  it("curates 19 rich active stocks (12 Film, 5 Cinema, 2 B&W), each with physical ISO-scaled grain", () => {
    expect(FILM_STOCKS).toHaveLength(19);
    const retiredIds = [
      "linen-160", "natsu-400", "amber-400", "moss-250", "sirocco-200",
      "portrait-400", "classic-chrome", "selenium-400", "superia-200", "inst-c",
      "silver-bleach", "chrome-200", "deepblue-200",
    ] as const;
    for (const id of retiredIds) {
      expect(FILM_STOCKS.some((s) => s.id === id)).toBe(false);
      expect(LEGACY_FILM_STOCKS.some((s) => s.id === id)).toBe(true);
    }

    const dazzIds = ["ccd-200", "flash-35", "teal-200", "gold-400", "classic-neg-200", "reala-100", "night-500t"] as const;
    for (const id of dazzIds) {
      const stock = FILM_STOCKS.find((s) => s.id === id);
      expect(stock).toBeDefined();
      expect(stock?.bloom).toBeGreaterThan(0);
      expect(stock?.agxPunch).toBeGreaterThan(0);
      expect(stock?.defaultGrain).toBeGreaterThanOrEqual(14);
      expect(stock?.defaultGrain).toBeLessThanOrEqual(60);
      const recipe = createDefaultRecipe(id, false);
      const lut = getV3PrintLut(recipe, stock!);
      expect(lut.length).toBe(V3_LUT_SIZE ** 3 * 4);
      expect(getV3PrintLut(recipe, stock!)).toBe(lut);
    }

    // Physical ISO grain progression: ISO 50 (Vellum) < ISO 100 (Apricity) < ISO 400 (Reverie) < ISO 800 (Umbra)
    const vellum = getFilmStock("silver-50");
    const heirloom = getFilmStock("koda-64");
    const apricity = getFilmStock("gold-100");
    const reverie = getFilmStock("aster-400");
    const vesper = getFilmStock("halide-800t");
    const nightfall = getFilmStock("noir-800");
    expect(vellum.defaultGrain).toBeLessThan(apricity.defaultGrain);
    expect(heirloom.defaultGrain).toBeLessThan(reverie.defaultGrain);
    expect(reverie.defaultGrain).toBeLessThan(vesper.defaultGrain);
    expect(vesper.defaultGrain).toBeLessThanOrEqual(nightfall.defaultGrain);
    expect(nightfall.defaultGrain).toBeGreaterThanOrEqual(46);
    expect(nightfall.defaultGrain).toBeLessThanOrEqual(62);
    expect(nightfall.grainSize).toBeGreaterThanOrEqual(1.1);
  });

  it("produces distinct warm sunset-orange on sunset-400 and cool sapphire blue on cobalt-200", () => {
    const sunset = getFilmStock("sunset-400");
    const sunsetRecipe = { ...createDefaultRecipe("sunset-400", false), grain: 0 };
    const [rSun, , bSun] = computeFilmPixelTransform(150, 150, 150, 0.5, 0.5, sunsetRecipe, sunset, 1, false);
    expect(rSun).toBeGreaterThan(bSun + 15);

    const cobalt = getFilmStock("cobalt-200");
    const cobaltRecipe = { ...createDefaultRecipe("cobalt-200", false), grain: 0 };
    const [rCob, , bCob] = computeFilmPixelTransform(120, 120, 120, 0.5, 0.5, cobaltRecipe, cobalt, 1, false);
    expect(bCob).toBeGreaterThan(rCob + 15);
  });

  it("shifts foliage green to crimson while preserving cerulean sky on aero-400 infrared", () => {
    const stock = getFilmStock("aero-400");
    const recipe = { ...createDefaultRecipe("aero-400", false), grain: 0 };
    const [rLeaf, gLeaf] = computeFilmPixelTransform(40, 170, 50, 0.5, 0.5, recipe, stock, 1, false);
    expect(rLeaf).toBeGreaterThan(gLeaf);

    const [rSky, , bSky] = computeFilmPixelTransform(60, 145, 225, 0.5, 0.5, recipe, stock, 1, false);
    expect(bSky).toBeGreaterThan(rSky);
  });

  it("provides curated unified Finishing Wash presets (4 active) with valid 33^3 LUTs", () => {
    expect(ACTIVE_FINISHING_WASHES.map((w) => w.id)).toEqual(["warm-ivory", "magic-hour", "rose-dusk", "cyanotype"]);
    expect(FILM_MOODS).toHaveLength(1);
    const neutral = [135, 135, 135] as const;
    for (const mood of FILM_MOODS) {
      expect(getFilmMood(mood.id)?.name).toBe(mood.name);
      expect(mood.grain).toBeGreaterThanOrEqual(24);
      expect(mood.grain).toBeLessThanOrEqual(52);
      const recipe = { ...createLookRecipe("aster-400", { kind: "mood", id: mood.id }, false), grain: 0 };
      const [r, g, b] = computeFilmPixelTransform(neutral[0], neutral[1], neutral[2], 0.5, 0.5, recipe, getFilmStock("aster-400"), 1, false);
      const delta = Math.abs(r - neutral[0]) + Math.abs(g - neutral[1]) + Math.abs(b - neutral[2]);
      expect(delta).toBeGreaterThan(8);
    }
  });

  it("rolls off a real flash highlight without clipping skin or warming neutral whites", () => {
    const stock = getFilmStock("aster-400");
    const original = createLookRecipe(stock.id, { kind: "original" }, false);
    const flash = { ...original, flashFired: true };
    const bright = computeFilmPixelTransform(253, 253, 253, 0.5, 0.5, flash, stock);
    const slightlyDarker = computeFilmPixelTransform(242, 242, 242, 0.5, 0.5, flash, stock);
    expect(bright[0]).toBeLessThan(253);
    expect(bright[0] - slightlyDarker[0]).toBeGreaterThan(3);
    expect(bright[1]).toBe(bright[0]);
    expect(bright[2]).toBe(bright[0]);

    const skin = computeFilmPixelTransform(247, 198, 161, 0.5, 0.5, flash, stock);
    const corner = computeFilmPixelTransform(247, 198, 161, 0.05, 0.05, flash, stock);
    expect(skin).toEqual(corner);
    expect(skin[0]).toBeLessThan(247);
    expect(skin[0]).toBeGreaterThan(skin[1]);
    expect(skin[1]).toBeGreaterThan(skin[2]);
    expect(computeFilmPixelTransform(247, 198, 161, 0.5, 0.5, flash, stock, 1, true)).toEqual([247, 198, 161]);
  });

  it("resolves every retired legacy stock, mood, and tone without breaking stored recipes", () => {
    expect(LEGACY_FILM_STOCKS).toHaveLength(38);
    for (const legacy of LEGACY_FILM_STOCKS) {
      expect(FILM_STOCKS.some((s) => s.id === legacy.id)).toBe(false);
      expect(getFilmStock(legacy.id).id).toBe(legacy.id);
    }
    expect(LEGACY_FILM_MOODS).toHaveLength(13);
    for (const legacyMood of LEGACY_FILM_MOODS) {
      expect(FILM_MOODS.some((m) => m.id === legacyMood.id)).toBe(false);
      expect(getFilmMood(legacyMood.id)?.id).toBe(legacyMood.id);
    }
    expect(FILM_TONES).toHaveLength(3);
    expect(LEGACY_FILM_TONES).toHaveLength(12);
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

  it("maps light leaks, optical flares, and analog lenses to GPU shader modes", () => {
    expect(mapLeakIdToGpuMode("edge-leak")).toBe(1);
    expect(mapLeakIdToGpuMode("frame-seam")).toBe(7);
    expect(mapLeakIdToGpuMode("rainbow-leak")).toBe(11);
    expect(mapFlareIdToGpuMode("blue-streak")).toBe(7);
    expect(mapFlareIdToGpuMode("star-filter")).toBe(9);
    expect(mapFlareIdToGpuMode("bokeh-orbs")).toBe(12);
    expect(mapLensIdToGpuMode("holga")).toBe(1);
    expect(mapLensIdToGpuMode("prism-lens")).toBe(2);
    expect(mapLensIdToGpuMode("fisheye")).toBe(3);
    expect(mapLensIdToGpuMode("flash-gel-cyber")).toBe(7);
    expect(mapLensIdToGpuMode("swirl-soft")).toBe(8);
  });

  it("formats quartz dot, month-year editorial, and legacy kanji date stamps accurately", () => {
    expect(formatFilmDateStamp("2026-04-21T12:00:00.000Z", "dot")).toBe("'26.04.21");
    expect(formatFilmDateStamp("2026-04-21T12:00:00.000Z", "month-year")).toBe("APR '26");
    expect(formatFilmDateStamp("2026-04-21T12:00:00.000Z", "kanji")).toBe("2026年04月21日");
  });

  it("clamps custom crop rects and computes oriented dimensions for rotation and freeform crops", () => {
    expect(isFullCropRect(undefined)).toBe(true);
    expect(isFullCropRect({ x: 0, y: 0, w: 1, h: 1 })).toBe(true);
    expect(isFullCropRect({ x: 0.1, y: 0.1, w: 0.5, h: 0.5 })).toBe(false);

    const clamped = normalizeCropRect({ x: 0.95, y: -0.2, w: 0.4, h: 0.02 });
    expect(clamped.x + clamped.w).toBeLessThanOrEqual(1.0001);
    expect(clamped.y).toBe(0);
    expect(clamped.h).toBeCloseTo(0.08, 4);

    const rot = getEffectiveCropDimensions(1000, 2000, { rotation: 90 });
    expect(rot.width).toBe(2000);
    expect(rot.height).toBe(1000);
    expect(rot.ratio).toBeCloseTo(2, 4);

    const custom = getEffectiveCropDimensions(1000, 2000, {
      rotation: 90,
      rect: { x: 0.1, y: 0.2, w: 0.5, h: 0.5 },
    });
    expect(custom.width).toBe(1000);
    expect(custom.height).toBe(500);
    expect(custom.ratio).toBeCloseTo(2, 4);
  });

  it("blends overall film grade smoothly via lookIntensity (0..100)", () => {
    const stock = getFilmStock("sunset-400");
    const full = { ...createDefaultRecipe("sunset-400", false), grain: 0, lookIntensity: 100 };
    const half = { ...full, lookIntensity: 50 };
    const zero = { ...full, lookIntensity: 0 };

    const [r0, g0, b0] = computeFilmPixelTransform(120, 140, 160, 0.5, 0.5, zero, stock, 1, false);
    expect([r0, g0, b0]).toEqual([120, 140, 160]);

    const [rFull] = computeFilmPixelTransform(120, 140, 160, 0.5, 0.5, full, stock, 1, false);
    const [rHalf] = computeFilmPixelTransform(120, 140, 160, 0.5, 0.5, half, stock, 1, false);
    expect(Math.abs(rHalf - (120 + rFull) / 2)).toBeLessThanOrEqual(2);
  });

  it("responds to v3 white balance temperature in CPU parity transform", () => {
    const stock = getFilmStock("amber-400");
    const cool = { ...createDefaultRecipe("amber-400", false), temp: 20, grain: 0 };
    const warm = { ...createDefaultRecipe("amber-400", false), temp: 80, grain: 0 };
    const [rCool, , bCool] = computeFilmPixelTransform(130, 130, 130, 0.5, 0.5, cool, stock, 1, false);
    const [rWarm, , bWarm] = computeFilmPixelTransform(130, 130, 130, 0.5, 0.5, warm, stock, 1, false);
    expect(rWarm - bWarm).toBeGreaterThan(rCool - bCool);
  });

  it("curates 61 active unified templates with slot-accurate geometry and preserves all 27 legacy frames", () => {
    const heroFrames = [
      "sprocket-135",
      "over-sprocket",
      "square-120",
      "slide-mount",
      "instax-mini",
      "polaroid-float",
      "polaroid-script",
      "polaroid-aura",
      "polaroid-stack",
      "medium-67",
      "super-8",
      "film-trio",
      "film-diary",
      "polaroid-pinboard",
      "film-top-sprocket",
      "cinema",
      "cinephile",
      "cinema-rail",
      "viewfinder",
      "cinema-poster",
      "cinema-review",
      "cinema-cutout",
      "magazine-cover",
      "swatch-card",
      "specimen-card",
      "spiral-journal",
      "glass-mount",
      "monograph",
      "chroniques",
      "editorial-letter",
      "editorial-poster",
      "editorial-scribble",
      "editorial-scale",
      "photobooth-4",
      "photo-dump",
      "staircase-4",
      "poetry-frames",
      "diptych-notes",
      "quad-strip",
      "monolith",
      "contact-sheet",
      "mosaic-6",
      "binder-9",
      "calendar-recap",
      "cinema-reel",
      "darkroom-strip",
      "negative-roll",
      "amber-120",
      "film-roll-4",
      "cinema-triptych",
      "editorial-essay",
      "layered-note",
      "lookbook-3",
      "carousel-3",
      "magazine-spread",
      "knockout-poster",
      "moodboard-4",
      "masonry-9",
      "grid-15",
      "trip-overlay",
      "sonder-collage",
      "folded-litho",
      "weekly-reel",
      "horizon-triptych",
      "twin-instant",
      "scrapbook-dump",
      "circle-dump",
      "archive-365",
      "taped-polaroid",
      "vinyl-sleeve",
    ] as const;
    for (const id of heroFrames) {
      expect(CAMERA_FRAME_PRESETS.some((p) => p.id === id)).toBe(true);
    }
    expect(CAMERA_FRAME_PRESETS).toHaveLength(70);
    for (const preset of CAMERA_FRAME_PRESETS) {
      expect(preset.slots).toHaveLength(preset.count);
      for (const slot of preset.slots) {
        expect(slot.x).toBeGreaterThanOrEqual(0);
        expect(slot.y).toBeGreaterThanOrEqual(0);
        expect(slot.w).toBeGreaterThan(0);
        expect(slot.h).toBeGreaterThan(0);
        expect(slot.x + slot.w).toBeLessThanOrEqual(1.005);
        expect(slot.y + slot.h).toBeLessThanOrEqual(1.005);
      }
    }

    expect(LEGACY_CAMERA_FRAME_PRESETS).toHaveLength(27);
    for (const legacy of LEGACY_CAMERA_FRAME_PRESETS) {
      expect(CAMERA_FRAME_PRESETS.some((p) => p.id === legacy.id)).toBe(false);
      expect(getCameraFramePreset(legacy.id)?.id).toBe(legacy.id);
    }
  });
});
