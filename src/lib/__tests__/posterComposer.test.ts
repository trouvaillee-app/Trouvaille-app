import { describe, expect, it } from "vitest";
import { CAMERA_FRAME_PRESETS, getCameraFramePreset } from "../framePresets";
import { VIDEO_CADENCES, VIDEO_PRESETS, createVideoPresetRecipe } from "../videoPresets";

describe("framePresets and analog film gates", () => {
  it("exposes 34 curated frame presets including all 10 analog film gates plus letterbox and contact-6", () => {
    expect(CAMERA_FRAME_PRESETS).toHaveLength(34);
    const filmPresets = CAMERA_FRAME_PRESETS.filter((preset) => preset.category === "film");
    expect(filmPresets.map((p) => p.id)).toEqual([
      "sprocket-135",
      "over-sprocket",
      "half-sprocket",
      "square-120",
      "slide-mount",
      "darkroom-carrier",
      "instax-mini",
      "contact-register",
      "chroniques",
      "cinema-5",
    ]);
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

  it("resolves legacy, film-category, letterbox, and contact-6 presets via getCameraFramePreset", () => {
    expect(getCameraFramePreset("sprocket-135")?.aspect).toBe("4:5");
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
