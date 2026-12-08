import { describe, expect, it, vi } from "vitest";
import {
  CAMERA_FRAME_PRESETS,
  EDITORIAL_PICK_PRESET_IDS,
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
import { renderComposedPieceToCanvas } from "../posterComposer";
import { createDefaultRecipe } from "../filmStocks";
import { VIDEO_CADENCES, VIDEO_PRESETS, createVideoPresetRecipe } from "../videoPresets";

describe("framePresets v1.6 unified catalog, multi-format geometry & tap-on-text zones", () => {
  it("exposes 86 unified frame presets across Film, Cinema, Editorial, Strip, and Archive", () => {
    expect(CAMERA_FRAME_PRESETS).toHaveLength(86);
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
      "gallery-exif",
      "film-proof-split",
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
      "edition-grid",
      "now-playing",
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
      "atelier-spine",
      "bracket-study",
      "lookbook-inset",
      "studio-plate",
      "atelier-broadsheet",
      "airmail-postcard",
      "story-chapter",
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
      "boarding-pass",
      "receipt-diary",
      "weekend-zine",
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
      "monthly-calendar",
      "year-in-film",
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

  it("registers all 16 tactile viral templates and renders every one cleanly via renderComposedPieceToCanvas", async () => {
    const viralSpecs = [
      ["atelier-spine", "4:5", 1, "editorial", "ivory"],
      ["bracket-study", "4:5", 2, "editorial", "ivory"],
      ["lookbook-inset", "9:16", 2, "editorial", "ivory"],
      ["studio-plate", "1:1", 1, "editorial", "ivory"],
      ["edition-grid", "4:5", 1, "cinema", "black"],
      ["atelier-broadsheet", "4:5", 1, "editorial", "ivory"],
      ["monthly-calendar", "4:5", 7, "archive", "ivory"],
      ["year-in-film", "4:5", 12, "archive", "ivory"],
      ["boarding-pass", "9:16", 2, "strip", "ivory"],
      ["receipt-diary", "9:16", 3, "strip", "ivory"],
      ["now-playing", "9:16", 1, "cinema", "black"],
      ["weekend-zine", "4:5", 5, "strip", "ivory"],
      ["gallery-exif", "4:5", 1, "film", "white"],
      ["film-proof-split", "4:5", 1, "film", "black"],
      ["airmail-postcard", "4:5", 1, "editorial", "ivory"],
      ["story-chapter", "9:16", 3, "editorial", "black"],
    ] as const;

    for (const pick of ["edition-grid", "monthly-calendar", "boarding-pass", "story-chapter"] as const) {
      expect(EDITORIAL_PICK_PRESET_IDS).toContain(pick);
    }
    expect(getPresetPhotoBounds("film-proof-split")).toEqual({ min: 1, max: 2, defaultCount: 1 });
    const splitTwoSlots = getComposedSlotRects("film-proof-split", "4:5", 2);
    expect(splitTwoSlots).toHaveLength(2);
    expect(splitTwoSlots[0].w).toBeCloseTo(splitTwoSlots[1].w, 4);
    expect(splitTwoSlots[1].x).toBeCloseTo(splitTwoSlots[0].x + splitTwoSlots[0].w, 4);

    // Minimal jsdom Canvas 2D mock to exercise full renderComposedPieceToCanvas -> renderViralTemplate execution
    const makeMockCtx = (canvas: HTMLCanvasElement) => {
      const grad = { addColorStop: vi.fn() };
      return {
        canvas,
        save: vi.fn(),
        restore: vi.fn(),
        beginPath: vi.fn(),
        closePath: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        quadraticCurveTo: vi.fn(),
        arc: vi.fn(),
        rect: vi.fn(),
        roundRect: vi.fn(),
        clip: vi.fn(),
        fill: vi.fn(),
        stroke: vi.fn(),
        fillRect: vi.fn(),
        strokeRect: vi.fn(),
        clearRect: vi.fn(),
        drawImage: vi.fn(),
        fillText: vi.fn(),
        translate: vi.fn(),
        rotate: vi.fn(),
        scale: vi.fn(),
        setTransform: vi.fn(),
        setLineDash: vi.fn(),
        measureText: (txt: string) => ({ width: txt.length * 10 }),
        createLinearGradient: () => grad,
        createRadialGradient: () => grad,
        createPattern: () => ({}),
        getImageData: (_x: number, _y: number, w: number, h: number) => ({
          data: new Uint8ClampedArray(Math.max(1, w * h) * 4).fill(128),
        }),
        putImageData: vi.fn(),
        globalAlpha: 1,
        globalCompositeOperation: "source-over",
        filter: "none",
        fillStyle: "#000000",
        strokeStyle: "#000000",
        lineWidth: 1,
        lineCap: "butt",
        lineJoin: "miter",
        font: "",
        textAlign: "left",
        textBaseline: "alphabetic",
        shadowColor: "transparent",
        shadowBlur: 0,
        shadowOffsetX: 0,
        shadowOffsetY: 0,
        imageSmoothingEnabled: true,
        imageSmoothingQuality: "high",
      } as unknown as CanvasRenderingContext2D;
    };

    const origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function mockGetContext(
      this: HTMLCanvasElement,
      type: string,
    ) {
      if (type === "2d") return makeMockCtx(this);
      return null;
    } as typeof origGetContext;

    try {
      const sourceCanvas = document.createElement("canvas");
      sourceCanvas.width = 64;
      sourceCanvas.height = 64;
      const baseRecipe = createDefaultRecipe("aster-400", false);
      const photo = {
        id: "viral-test-photo",
        originalDataUrl: "data:image/png;base64,AA==",
        createdAt: "2026-10-12T10:00:00.000Z",
        source: "import" as const,
        recipe: { ...baseRecipe, depth: { aperture: 2.0 } },
      };
      const preRotatedSources = new Map<string, HTMLCanvasElement>([
        [photo.id, sourceCanvas],
      ]);

      for (const [id, aspect, count, category, defaultTone] of viralSpecs) {
        const spec = getCameraFramePreset(id);
        expect(spec).toBeDefined();
        expect(spec!.aspect).toBe(aspect);
        expect(spec!.count).toBe(count);
        expect(spec!.category).toBe(category);
        expect(spec!.defaultTone).toBe(defaultTone);

        const slots = getComposedSlotRects(id, aspect);
        expect(slots).toHaveLength(count);
        const defaults = getDefaultTextFields(id);
        expect(
          defaults.title.length + defaults.subtitle.length + Object.keys(defaults.textFields).length,
        ).toBeGreaterThan(0);

        const canvas = document.createElement("canvas");
        const { width, height } = await renderComposedPieceToCanvas(
          canvas,
          {
            layout: id,
            aspect,
            title: defaults.title,
            subtitle: defaults.subtitle,
            textFields: defaults.textFields,
            showTitle: true,
            titleFont: "instrument-italic",
            paperTone: defaultTone,
            showCredits: true,
            photos: [photo],
          },
          { scale: 0.25, preRotatedSources },
        );
        expect(width).toBeGreaterThan(0);
        expect(height).toBeGreaterThan(0);
      }
    } finally {
      HTMLCanvasElement.prototype.getContext = origGetContext;
    }
  }, 15000);

  it("provides explicit tap-to-edit text zones for all 86 active presets including medium-67 and photobooth-4", () => {
    for (const preset of CAMERA_FRAME_PRESETS) {
      const zones = getComposedTextZones(preset.id, preset.aspect);
      expect(zones.length).toBeGreaterThan(0);
    }
    expect(getComposedTextZones("medium-67", "4:5").map((z) => z.id)).toEqual(["subtitle", "title"]);
    expect(getComposedTextZones("photobooth-4", "9:16").map((z) => z.id)).toEqual(["title", "subtitle"]);
  });
});
