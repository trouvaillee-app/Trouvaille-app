import { describe, expect, it } from "vitest";
import {
  CAMERA_FRAME_PRESETS,
  LEGACY_CAMERA_FRAME_PRESETS,
  PAPER_SWATCHES,
  getAllowedAspects,
  getCameraFramePreset,
  getComposedSlotRects,
  getComposedTextZones,
  getDefaultTextFields,
  getInstantCardRect,
  getPaperHex,
  getPosterRatio,
  getPresetPhotoBounds,
  isDarkPaper,
} from "../framePresets";
import { VIDEO_CADENCES, VIDEO_PRESETS, createVideoPresetRecipe } from "../videoPresets";

describe("framePresets v1.6 unified catalog, multi-format geometry & tap-on-text zones", () => {
  it("exposes 70 unified frame presets across Film, Cinema, Editorial, Strip, and Archive", () => {
    expect(CAMERA_FRAME_PRESETS).toHaveLength(70);
    expect(CAMERA_FRAME_PRESETS.filter((p) => p.category === "film").map((p) => p.id)).toEqual([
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
      "darkroom-strip",
      "negative-roll",
      "amber-120",
      "twin-instant",
      "taped-polaroid",
    ]);
    expect(CAMERA_FRAME_PRESETS.filter((p) => p.category === "cinema").map((p) => p.id)).toEqual([
      "cinema",
      "cinephile",
      "cinema-rail",
      "viewfinder",
      "cinema-poster",
      "cinema-review",
      "cinema-cutout",
      "cinema-reel",
      "cinema-triptych",
      "vinyl-sleeve",
    ]);
    expect(CAMERA_FRAME_PRESETS.filter((p) => p.category === "editorial").map((p) => p.id)).toEqual([
      "chroniques",
      "magazine-cover",
      "swatch-card",
      "specimen-card",
      "spiral-journal",
      "glass-mount",
      "monograph",
      "editorial-letter",
      "editorial-poster",
      "editorial-scribble",
      "editorial-scale",
      "editorial-essay",
      "layered-note",
      "lookbook-3",
      "carousel-3",
      "magazine-spread",
      "knockout-poster",
      "folded-litho",
      "horizon-triptych",
    ]);
    expect(CAMERA_FRAME_PRESETS.filter((p) => p.category === "strip").map((p) => p.id)).toEqual([
      "photobooth-4",
      "photo-dump",
      "staircase-4",
      "poetry-frames",
      "diptych-notes",
      "quad-strip",
      "film-roll-4",
      "trip-overlay",
      "weekly-reel",
      "scrapbook-dump",
    ]);
    expect(CAMERA_FRAME_PRESETS.filter((p) => p.category === "archive").map((p) => p.id)).toEqual([
      "monolith",
      "contact-sheet",
      "mosaic-6",
      "binder-9",
      "calendar-recap",
      "moodboard-4",
      "masonry-9",
      "grid-15",
      "sonder-collage",
      "circle-dump",
      "archive-365",
    ]);

    // Zero hardcoded placeholder titles on preset metadata & zero banned third-party brands in starter copy
    const bannedBrands = /\b(pantone|kodak|polaroid|dot\s*studio|swipe|netflix|letterboxd|fujifilm|ilford|past\s*lives|celine\s*song|themanagegram|celia|massimo\s*dutti|ikea|interscope|nothing\s*records|naruto)\b/i;
    for (const preset of CAMERA_FRAME_PRESETS) {
      expect(preset.title).toBe("");
      expect(preset.subtitle).toBe("");
      const defaults = getDefaultTextFields(preset.id);
      expect(defaults.title).not.toMatch(bannedBrands);
      expect(defaults.subtitle).not.toMatch(bannedBrands);
      for (const value of Object.values(defaults.textFields)) {
        expect(value).not.toMatch(bannedBrands);
      }
    }
  });

  it("includes Royal Blue (#16357d), Burgundy (#4a151b) & pure Black (#000000) paper swatches (replacing Sage) with dark tone detection", () => {
    expect(PAPER_SWATCHES.map((s) => s.id)).toEqual(["white", "ivory", "royal-blue", "burgundy", "black"]);
    expect(PAPER_SWATCHES.find((s) => s.id === "royal-blue")?.hex).toBe("#16357d");
    expect(PAPER_SWATCHES.find((s) => s.id === "burgundy")?.hex).toBe("#4a151b");
    expect(PAPER_SWATCHES.find((s) => s.id === "black")?.hex).toBe("#000000");
    expect(getPaperHex("royal-blue")).toBe("#16357d");
    expect(getPaperHex("burgundy")).toBe("#4a151b");
    expect(getPaperHex("black")).toBe("#000000");
    expect(getPaperHex("sage")).toBe("#e5e9e2");
    expect(getPaperHex("obsidian")).toBe("#121213");
    expect(isDarkPaper("royal-blue")).toBe(true);
    expect(isDarkPaper("burgundy")).toBe(true);
    expect(isDarkPaper("black")).toBe(true);
    expect(isDarkPaper("obsidian")).toBe(true);
    expect(isDarkPaper("white")).toBe(false);
  });

  it("produces in-bounds slot geometry and interactive tap-on-text zones across every allowed aspect ratio", () => {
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

        const zones = getComposedTextZones(preset.id, aspect);
        expect(zones.length).toBeGreaterThanOrEqual(1);
        for (const zone of zones) {
          expect(zone.x).toBeGreaterThanOrEqual(0);
          expect(zone.y).toBeGreaterThanOrEqual(0);
          expect(zone.w).toBeGreaterThan(0);
          expect(zone.h).toBeGreaterThan(0);
          expect(zone.x + zone.w).toBeLessThanOrEqual(1.001);
          expect(zone.y + zone.h).toBeLessThanOrEqual(1.001);
        }
      }
    }

    // Cinema preserves true 2.39:1 pixel aspect when mounted on 9:16, 4:5, 3:4, 1:1, and 3:2 paper
    for (const aspect of ["9:16", "4:5", "3:4", "1:1", "3:2"] as const) {
      const [slot] = getComposedSlotRects("cinema", aspect);
      const pixelRatio = (slot.w / slot.h) * getPosterRatio(aspect);
      expect(pixelRatio).toBeCloseTo(2.39, 2);
    }

    // 35mm Trio adapts from vertical 3-strip on portrait formats to horizontal 3-strip on landscape/square
    for (const portrait of ["9:16", "4:5", "3:4"] as const) {
      const slots = getComposedSlotRects("film-trio", portrait);
      expect(slots[1].y).toBeGreaterThan(slots[0].y);
      expect(slots[2].y).toBeGreaterThan(slots[1].y);
    }
    for (const wide of ["3:2", "1:1"] as const) {
      const slots = getComposedSlotRects("film-trio", wide);
      expect(slots[1].x).toBeGreaterThan(slots[0].x);
      expect(slots[2].x).toBeGreaterThan(slots[1].x);
    }

    // Instax Mini preserves ~0.742 window & Polaroid variants preserve true 1:1 window inside card across formats
    for (const aspect of ["4:5", "9:16", "3:4", "1:1"] as const) {
      const instaxCard = getInstantCardRect("instax-mini", aspect);
      const [instaxSlot] = getComposedSlotRects("instax-mini", aspect);
      expect(instaxSlot.x).toBeGreaterThan(instaxCard.x);
      expect((instaxSlot.w / instaxSlot.h) * getPosterRatio(aspect)).toBeCloseTo(0.742, 2);

      for (const polaroidId of ["polaroid-float", "polaroid-script", "polaroid-aura"] as const) {
        const card = getInstantCardRect(polaroidId, aspect);
        const [slot] = getComposedSlotRects(polaroidId, aspect);
        expect(slot.x).toBeGreaterThan(card.x);
        expect((slot.w / slot.h) * getPosterRatio(aspect)).toBeCloseTo(1.0, 2);
      }
    }
  });

  it("keeps classic frames blank by default while giving typography-led templates editable starter copy", () => {
    expect(getDefaultTextFields("sprocket-135")).toEqual({ title: "", subtitle: "", textFields: {} });
    expect(getDefaultTextFields("cinema")).toEqual({ title: "", subtitle: "", textFields: {} });
    expect(getDefaultTextFields("instax-mini")).toEqual({ title: "", subtitle: "", textFields: {} });

    const mag = getDefaultTextFields("magazine-cover");
    expect(mag.title.length).toBeGreaterThan(0);
    expect(mag.textFields.masthead).toBe("ATELIER");

    const dump = getDefaultTextFields("photo-dump");
    expect(dump.textFields.tagLeft).toContain("photo dump");
    expect(dump.textFields.tagRight.length).toBeGreaterThan(0);

    const script = getDefaultTextFields("polaroid-script");
    expect(script.title.length).toBeGreaterThan(0);
  });

  it("resolves all 27 retired legacy presets via getCameraFramePreset without breaking saved pieces", () => {
    expect(LEGACY_CAMERA_FRAME_PRESETS).toHaveLength(27);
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

  it("supports dynamic circular photo tokens on circle-dump and rich editable zones across all 9 new templates", () => {
    const bounds = getPresetPhotoBounds("circle-dump");
    expect(bounds).toEqual({ min: 1, max: 32, defaultCount: 13 });

    for (const aspect of ["4:5", "3:4", "9:16", "1:1"] as const) {
      const ratio = getPosterRatio(aspect);
      // Default (undefined) renders backdrop + 12 curated circular tokens = 13 slots
      const defSlots = getComposedSlotRects("circle-dump", aspect);
      expect(defSlots).toHaveLength(13);
      expect(defSlots[0]).toEqual({ x: 0, y: 0, w: 1, h: 1 });
      for (const circle of defSlots.slice(1)) {
        expect(circle.shape).toBe("circle");
        expect(circle.radius).toBe(0.5);
        expect((circle.w / circle.h) * ratio).toBeCloseTo(1.0, 2);
      }

      // Dynamic counts up to 32 (backdrop + 31 unique calendar cells)
      const fullSlots = getComposedSlotRects("circle-dump", aspect, 32);
      expect(fullSlots).toHaveLength(32);
      const smallSlots = getComposedSlotRects("circle-dump", aspect, 5);
      expect(smallSlots).toHaveLength(5);
    }

    const newNine = [
      ["folded-litho", 1, 5],
      ["weekly-reel", 8, 3],
      ["horizon-triptych", 4, 3],
      ["twin-instant", 2, 1],
      ["scrapbook-dump", 7, 6],
      ["circle-dump", 13, 2],
      ["archive-365", 11, 10],
      ["taped-polaroid", 2, 6],
      ["vinyl-sleeve", 2, 3],
    ] as const;

    for (const [id, expectedSlots, expectedZones] of newNine) {
      const spec = getCameraFramePreset(id);
      expect(spec).toBeDefined();
      expect(spec!.count).toBe(expectedSlots);
      expect(getComposedSlotRects(id, spec!.aspect)).toHaveLength(expectedSlots);
      expect(getComposedTextZones(id, spec!.aspect)).toHaveLength(expectedZones);
    }
  });
});
