import { describe, expect, it } from "vitest";
import { CAMERA_FRAME_PRESETS, getCameraFramePreset } from "../framePresets";

describe("framePresets and analog film gates", () => {
  it("exposes 32 curated frame presets including all 10 analog film gates", () => {
    expect(CAMERA_FRAME_PRESETS).toHaveLength(32);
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

  it("resolves both legacy and film-category presets via getCameraFramePreset", () => {
    expect(getCameraFramePreset("sprocket-135")?.aspect).toBe("4:5");
    expect(getCameraFramePreset("cinema-5")?.count).toBe(5);
    expect(getCameraFramePreset("contact-register")?.count).toBe(6);
    expect(getCameraFramePreset("instant-paper")?.id).toBe("instant-paper");
  });
});
