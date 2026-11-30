import { describe, expect, it } from "vitest";
import {
  CAMERA_FRAME_PRESETS,
  LEGACY_CAMERA_FRAME_PRESETS,
  PAPER_SWATCHES,
  getAllowedAspects,
  getCameraFramePreset,
  getComposedSlotRects,
  getInstantCardRect,
  getPaperHex,
  getPosterRatio,
  isDarkPaper,
} from "../framePresets";
import { VIDEO_CADENCES, VIDEO_PRESETS, createVideoPresetRecipe } from "../videoPresets";

describe("framePresets v1.4 unified catalog & multi-format geometry", () => {
  it("exposes 13 unified frame presets across Film, Cinema, Editorial, Strip, and Archive", () => {
    expect(CAMERA_FRAME_PRESETS).toHaveLength(13);
    expect(CAMERA_FRAME_PRESETS.filter((p) => p.category === "film").map((p) => p.id)).toEqual([
      "sprocket-135",
      "over-sprocket",
      "square-120",
      "slide-mount",
      "instax-mini",
      "polaroid-float",
    ]);
    expect(CAMERA_FRAME_PRESETS.filter((p) => p.category === "cinema").map((p) => p.id)).toEqual(["cinema"]);
    expect(CAMERA_FRAME_PRESETS.filter((p) => p.category === "editorial").map((p) => p.id)).toEqual([
      "chroniques",
      "glass-mount",
      "monograph",
    ]);
    expect(CAMERA_FRAME_PRESETS.filter((p) => p.category === "strip").map((p) => p.id)).toEqual(["photobooth-4"]);
    expect(CAMERA_FRAME_PRESETS.filter((p) => p.category === "archive").map((p) => p.id)).toEqual([
      "monolith",
      "contact-sheet",
    ]);

    // Zero pre-filled placeholder titles on active catalog
    for (const preset of CAMERA_FRAME_PRESETS) {
      expect(preset.title).toBe("");
      expect(preset.subtitle).toBe("");
    }
  });

  it("replaces Obsidian swatch with pure Black (#000000) while preserving legacy dark tone detection", () => {
    expect(PAPER_SWATCHES.map((s) => s.id)).toEqual(["white", "ivory", "sage", "black"]);
    expect(PAPER_SWATCHES.find((s) => s.id === "black")?.hex).toBe("#000000");
    expect(getPaperHex("black")).toBe("#000000");
    expect(getPaperHex("obsidian")).toBe("#121213");
    expect(isDarkPaper("black")).toBe(true);
    expect(isDarkPaper("obsidian")).toBe(true);
    expect(isDarkPaper("white")).toBe(false);
  });

  it("produces in-bounds non-stretched slot geometry across every allowed aspect ratio", () => {
    expect(getPosterRatio("3:4")).toBeCloseTo(0.75, 4);

    for (const preset of CAMERA_FRAME_PRESETS) {
      const aspects = getAllowedAspects(preset.id);
      expect(aspects.length).toBeGreaterThanOrEqual(3);
      for (const aspect of aspects) {
        const slots = getComposedSlotRects(preset.id, aspect);
        expect(slots).toHaveLength(preset.count);
        for (const slot of slots) {
          expect(slot.x).toBeGreaterThanOrEqual(0);
          expect(slot.y).toBeGreaterThanOrEqual(0);
          expect(slot.w).toBeGreaterThan(0);
          expect(slot.h).toBeGreaterThan(0);
          expect(slot.x + slot.w).toBeLessThanOrEqual(1.001);
          expect(slot.y + slot.h).toBeLessThanOrEqual(1.001);
        }
      }
    }

    // Cinema preserves true 2.39:1 pixel aspect when mounted on 9:16, 4:5, 3:4, 1:1, and 3:2 paper
    for (const aspect of ["9:16", "4:5", "3:4", "1:1", "3:2"] as const) {
      const [slot] = getComposedSlotRects("cinema", aspect);
      const pixelRatio = (slot.w / slot.h) * getPosterRatio(aspect);
      expect(pixelRatio).toBeCloseTo(2.39, 2);
    }

    // Instax Mini preserves ~0.742 window & Polaroid preserves true 1:1 window inside card across formats
    for (const aspect of ["4:5", "9:16", "3:4", "1:1"] as const) {
      const instaxCard = getInstantCardRect("instax-mini", aspect);
      const [instaxSlot] = getComposedSlotRects("instax-mini", aspect);
      expect(instaxSlot.x).toBeGreaterThan(instaxCard.x);
      expect((instaxSlot.w / instaxSlot.h) * getPosterRatio(aspect)).toBeCloseTo(0.742, 2);

      const polaroidCard = getInstantCardRect("polaroid-float", aspect);
      const [polaroidSlot] = getComposedSlotRects("polaroid-float", aspect);
      expect(polaroidSlot.x).toBeGreaterThan(polaroidCard.x);
      expect((polaroidSlot.w / polaroidSlot.h) * getPosterRatio(aspect)).toBeCloseTo(1.0, 2);
    }
  });

  it("resolves all 30 retired legacy presets via getCameraFramePreset without breaking saved pieces", () => {
    expect(LEGACY_CAMERA_FRAME_PRESETS).toHaveLength(30);
    for (const legacy of LEGACY_CAMERA_FRAME_PRESETS) {
      expect(CAMERA_FRAME_PRESETS.some((p) => p.id === legacy.id)).toBe(false);
      expect(getCameraFramePreset(legacy.id)?.id).toBe(legacy.id);
    }
    for (const retiredId of [
      "half-sprocket",
      "quiet-pair",
      "light-studies",
      "lookbook",
      "exhibition",
      "triptych-press",
      "contact-strip",
    ] as const) {
      expect(CAMERA_FRAME_PRESETS.some((p) => p.id === retiredId)).toBe(false);
      expect(getCameraFramePreset(retiredId)?.id).toBe(retiredId);
    }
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
