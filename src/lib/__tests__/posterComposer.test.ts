import { describe, expect, it } from "vitest";
import { CAMERA_FRAME_PRESETS, LEGACY_CAMERA_FRAME_PRESETS, getCameraFramePreset } from "../framePresets";
import { VIDEO_CADENCES, VIDEO_PRESETS, createVideoPresetRecipe } from "../videoPresets";

describe("framePresets and analog film gates", () => {
  it("exposes 20 curated frame presets including analog film gates, photobooth-4, and contact-sheet", () => {
    expect(CAMERA_FRAME_PRESETS).toHaveLength(20);
    const filmPresets = CAMERA_FRAME_PRESETS.filter((preset) => preset.category === "film");
    expect(filmPresets.map((p) => p.id)).toEqual([
      "sprocket-135",
      "over-sprocket",
      "half-sprocket",
      "square-120",
      "slide-mount",
      "instax-mini",
      "chroniques",
    ]);
    expect(getCameraFramePreset("photobooth-4")).toMatchObject({
      category: "strip",
      count: 4,
      aspect: "9:16",
      supportsPaper: true,
      fixedAspect: true,
    });
    expect(getCameraFramePreset("contact-sheet")).toMatchObject({
      category: "archive",
      count: 6,
      aspect: "4:5",
      supportsPaper: false,
      fixedAspect: true,
    });
  });

  it("matches slot geometry count to required photo count across all templates", () => {
    for (const preset of CAMERA_FRAME_PRESETS) {
      expect(preset.slots).toHaveLength(preset.count);
      for (const slot of preset.slots) {
        expect(slot.x).toBeGreaterThanOrEqual(0);
        expect(slot.y).toBeGreaterThanOrEqual(0);
        expect(slot.x + slot.w).toBeLessThanOrEqual(1.001);
        expect(slot.y + slot.h).toBeLessThanOrEqual(1.001);
      }
    }
  });

  it("resolves all 23 legacy presets and curated active presets via getCameraFramePreset", () => {
    expect(LEGACY_CAMERA_FRAME_PRESETS).toHaveLength(23);
    for (const legacy of LEGACY_CAMERA_FRAME_PRESETS) {
      expect(getCameraFramePreset(legacy.id)?.id).toBe(legacy.id);
    }
    expect(getCameraFramePreset("sprocket-135")?.aspect).toBe("4:5");
    expect(getCameraFramePreset("sprocket-135")?.fixedAspect).toBe(true);
    expect(getCameraFramePreset("instax-mini")?.photoRatio).toBeCloseTo(0.74, 2);
    expect(getCameraFramePreset("cinema-5")?.count).toBe(5);
    expect(getCameraFramePreset("contact-register")?.count).toBe(6);
    expect(getCameraFramePreset("letterbox")?.aspect).toBe("2.39:1");
    expect(getCameraFramePreset("contact-6")?.count).toBe(6);
    expect(getCameraFramePreset("instant-paper")?.id).toBe("instant-paper");
  });

  it("provides motion presets and cadence options on active v3.5 stocks", () => {
    expect(VIDEO_PRESETS.length).toBeGreaterThanOrEqual(5);
    expect(VIDEO_CADENCES.map((c) => c.fps)).toEqual([18, 24, 30]);
    for (const preset of VIDEO_PRESETS) {
      const recipe = createVideoPresetRecipe(preset);
      expect(recipe.stock).toBe(preset.stock);
      expect(recipe.engineVersion).toBe(3);
    }
  });
});
