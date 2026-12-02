import { describe, expect, it } from "vitest";
import { ACTIVE_FINISHING_WASHES, LEGACY_FILM_MOODS } from "../filmMoods";
import { FILM_OPTIC_GROUPS, LEGACY_FILM_OPTIC_GROUPS } from "../filmOptics";
import { FILM_STOCKS, LEGACY_FILM_STOCKS } from "../filmStocks";
import { LEGACY_FILM_TONES } from "../filmTones";
import { CAMERA_FRAME_PRESETS, LEGACY_CAMERA_FRAME_PRESETS } from "../framePresets";
import { VIDEO_PRESETS } from "../videoPresets";
import {
  FREE_FRAME_IDS,
  FREE_MAX_SAVED_LOOKS,
  FREE_OPTIC_IDS,
  FREE_PHOTO_MAX_EDGE,
  FREE_STOCK_IDS,
  FREE_VIDEO_PRESET_IDS,
  FREE_WASH_KEYS,
  findProGateInLookState,
  isProFrame,
  isProOptic,
  isProStock,
  isProVideoPreset,
  isProWash,
} from "../proCatalog";

describe("Trouvaille Pro 2.0 catalog manifest", () => {
  it("exports expected free limits", () => {
    expect(FREE_PHOTO_MAX_EDGE).toBe(2048);
    expect(FREE_MAX_SAVED_LOOKS).toBe(3);
  });

  it("partitions active stocks into 7 free + 12 Pro and grandfathers legacy stocks", () => {
    expect(FILM_STOCKS).toHaveLength(19);
    expect(FREE_STOCK_IDS.size).toBe(7);

    const activeIds = new Set(FILM_STOCKS.map((s) => s.id));
    for (const freeId of FREE_STOCK_IDS) {
      expect(activeIds.has(freeId as never)).toBe(true);
      expect(isProStock(freeId)).toBe(false);
    }

    const proStocks = FILM_STOCKS.filter((s) => isProStock(s.id));
    expect(proStocks).toHaveLength(12);
    expect(isProStock("original")).toBe(false);
    expect(isProStock(undefined)).toBe(false);

    for (const legacy of LEGACY_FILM_STOCKS) {
      expect(isProStock(legacy.id)).toBe(false);
    }
  });

  it("partitions active finishing washes into 2 free + 2 Pro and grandfathers legacy washes", () => {
    expect(ACTIVE_FINISHING_WASHES).toHaveLength(4);
    expect(FREE_WASH_KEYS.size).toBe(2);

    expect(isProWash("tone:warm-ivory")).toBe(false);
    expect(isProWash("mood:magic-hour")).toBe(false);
    expect(isProWash("tone:rose-dusk")).toBe(true);
    expect(isProWash("tone:cyanotype")).toBe(true);
    expect(isProWash(undefined)).toBe(false);
    expect(isProWash("")).toBe(false);
    expect(isProWash("none")).toBe(false);

    for (const legacyMood of LEGACY_FILM_MOODS) {
      expect(isProWash(`mood:${legacyMood.id}`)).toBe(false);
    }
    for (const legacyTone of LEGACY_FILM_TONES) {
      expect(isProWash(`tone:${legacyTone.id}`)).toBe(false);
    }
  });

  it("partitions active optics into 5 free + 9 Pro and grandfathers legacy optics", () => {
    const activeOptics: readonly { readonly id: string }[] = FILM_OPTIC_GROUPS.flatMap(
      (group): readonly { readonly id: string }[] => group.options,
    );
    expect(activeOptics).toHaveLength(14);
    expect(FREE_OPTIC_IDS.size).toBe(5);

    const activeIds = new Set<string>(activeOptics.map((o) => o.id));
    for (const freeId of FREE_OPTIC_IDS) {
      expect(activeIds.has(freeId)).toBe(true);
      expect(isProOptic(freeId)).toBe(false);
    }

    const proOptics = activeOptics.filter((o) => isProOptic(o.id)).map((o) => o.id);
    expect(proOptics).toHaveLength(9);
    expect(new Set(proOptics)).toEqual(new Set([
      "cool-edge",
      "rose-leak",
      "highlight-halo",
      "blue-streak",
      "star-filter",
      "lens-ghost",
      "bokeh-orbs",
      "swirl-soft",
      "prism-lens",
    ]));

    const legacyOptics: readonly { readonly id: string }[] = LEGACY_FILM_OPTIC_GROUPS.flatMap(
      (group): readonly { readonly id: string }[] => group.options,
    );
    for (const legacy of legacyOptics) {
      expect(isProOptic(legacy.id)).toBe(false);
    }
  });

  it("partitions active Compose frames into 18 free + 52 Pro and grandfathers legacy frames", () => {
    expect(CAMERA_FRAME_PRESETS).toHaveLength(70);
    expect(FREE_FRAME_IDS.size).toBe(18);

    const activeIds = new Set<string>(CAMERA_FRAME_PRESETS.map((p) => p.id));
    for (const freeId of FREE_FRAME_IDS) {
      expect(activeIds.has(freeId)).toBe(true);
      expect(isProFrame(freeId)).toBe(false);
    }

    const proFrames = CAMERA_FRAME_PRESETS.filter((p) => isProFrame(p.id));
    expect(proFrames).toHaveLength(52);

    for (const legacy of LEGACY_CAMERA_FRAME_PRESETS) {
      expect(isProFrame(legacy.id)).toBe(false);
    }
  });

  it("partitions active video presets into 3 free + 4 Pro", () => {
    expect(VIDEO_PRESETS).toHaveLength(7);
    expect(FREE_VIDEO_PRESET_IDS.size).toBe(3);

    expect(isProVideoPreset("daylight")).toBe(false);
    expect(isProVideoPreset("compact")).toBe(false);
    expect(isProVideoPreset("noir")).toBe(false);
    expect(isProVideoPreset("super8")).toBe(true);
    expect(isProVideoPreset("16mm")).toBe(true);
    expect(isProVideoPreset("hi8")).toBe(true);
    expect(isProVideoPreset("cinema")).toBe(true);
    expect(isProVideoPreset("unknown")).toBe(false);
  });

  it("evaluates findProGateInLookState in strict priority order and allows free orthogonal 1+1+1 looks", () => {
    // Free orthogonal 1 stock + 1 wash + 1 optic -> null
    expect(findProGateInLookState({
      stockId: "aster-400",
      finishingWashKey: "tone:warm-ivory",
      optics: { leak: "edge-leak" },
      layersCount: 1,
    })).toBeNull();

    // Legacy grandfathered photo look -> null
    const legacyStock = LEGACY_FILM_STOCKS[0]?.id;
    const legacyOptic = LEGACY_FILM_OPTIC_GROUPS[0].options[0].id;
    expect(findProGateInLookState({
      stockId: legacyStock,
      finishingWashKey: "mood:after-hours",
      optics: { leak: legacyOptic },
      layersCount: 1,
    })).toBeNull();

    // 1. Pro stock takes highest priority
    expect(findProGateInLookState({
      stockId: "halide-800t",
      finishingWashKey: "tone:cyanotype",
      optics: { flare: "blue-streak", leak: "cool-edge" },
      layersCount: 2,
    })).toEqual({ source: "stock", itemName: "Vesper" });

    // 2. Pro wash beats Pro optic & multi-layer
    expect(findProGateInLookState({
      stockId: "aster-400",
      finishingWashKey: "tone:cyanotype",
      optics: { flare: "blue-streak", leak: "edge-leak" },
      layersCount: 2,
    })).toEqual({ source: "wash", itemName: "Cyanotype" });

    // 3. Pro optic beats multi-layer
    expect(findProGateInLookState({
      stockId: "aster-400",
      finishingWashKey: "mood:magic-hour",
      optics: { leak: "edge-leak", flare: "blue-streak" },
      layersCount: 2,
    })).toEqual({ source: "optic", itemName: "Anamorphic" });

    // 4. Stacking multiple free optics triggers dual gate
    expect(findProGateInLookState({
      stockId: "aster-400",
      finishingWashKey: "tone:warm-ivory",
      optics: { leak: "edge-leak", flare: "diffusion" },
      layersCount: 1,
    })).toEqual({ source: "dual", itemName: "Multi-Layer Optics" });

    // 5. Dual look layer count triggers dual gate even with zero optics
    expect(findProGateInLookState({
      stockId: "aster-400",
      layersCount: 2,
    })).toEqual({ source: "dual", itemName: "Multi-Layer Optics" });
  });
});
