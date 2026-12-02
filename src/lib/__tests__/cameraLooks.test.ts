import { describe, expect, it } from "vitest";
import {
  createLayeredLookRecipe,
  extractLookLayersFromRecipe,
  getRecipeLookName,
  selectOpticLayer,
  trimLookLayersToSingle,
  updateLookLayers,
  type CameraLookLayer,
} from "@/lib/cameraLooks";
import { parseFilmOptics } from "@/lib/filmOptics";
import { getFilmStock } from "@/lib/filmStocks";
import { getFilmTone } from "@/lib/filmTones";
import { CAMERA_FRAME_PRESETS, getCameraFramePreset } from "@/lib/framePresets";
import { formatFilmDateStamp } from "@/lib/filmEngine";

describe("cameraLooks & dual presets", () => {
  it("turns off the chosen optics category without removing other active looks", () => {
    const filmAndFlare: CameraLookLayer[] = [{ kind: "stock" }, { kind: "optic", category: "flare", id: "diffusion" }];
    expect(selectOpticLayer(filmAndFlare, "leak", undefined, true)).toEqual(filmAndFlare);
    expect(selectOpticLayer(filmAndFlare, "flare", "diffusion", true)).toEqual(filmAndFlare);
    expect(selectOpticLayer(filmAndFlare, "flare", undefined, true)).toEqual([{ kind: "stock" }]);
  });
  it("preserves active film stock when free users pick a wash or optic (1 Stock + 1 Wash + 1 Optic)", () => {
    const start: CameraLookLayer[] = [{ kind: "stock" }];
    // Selecting an optic NEVER wipes the active film stock for Free users
    const withLeak = selectOpticLayer(start, "leak", "edge-leak", false);
    expect(withLeak).toEqual([
      { kind: "stock" },
      { kind: "optic", category: "leak", id: "edge-leak" },
    ]);

    // Switching optic category replaces the single free optic while keeping stock intact
    const withFlare = selectOpticLayer(withLeak, "flare", "diffusion", false);
    expect(withFlare).toEqual([
      { kind: "stock" },
      { kind: "optic", category: "flare", id: "diffusion" },
    ]);

    // Adding a wash keeps both stock and optic intact
    const withWash = updateLookLayers(withFlare, { kind: "tone", id: "rose-dusk" }, false);
    expect(withWash).toEqual([
      { kind: "stock" },
      { kind: "optic", category: "flare", id: "diffusion" },
      { kind: "tone", id: "rose-dusk" },
    ]);

    // Turning off the optic leaves stock + wash intact
    const withoutOptic = selectOpticLayer(withWash, "flare", undefined, false);
    expect(withoutOptic).toEqual([
      { kind: "stock" },
      { kind: "tone", id: "rose-dusk" },
    ]);
  });

  it("layers multi-optics (Leaks + Flare + Lens) simultaneously alongside stock when dualPreset Pro is on", () => {
    let layers: CameraLookLayer[] = [{ kind: "stock" }];
    layers = selectOpticLayer(layers, "leak", "sunbeam", true);
    expect(layers).toHaveLength(2);

    const recipe = createLayeredLookRecipe("velvet-500", layers, true, 80);
    expect(recipe.base).toBeUndefined();
    expect(recipe.stock).toBe("velvet-500");
    expect(recipe.optics).toEqual({ leak: "sunbeam" });
    expect(recipe.opticsIntensity).toBe(80);
    expect(getRecipeLookName(recipe)).toBe("Velvet 500 + Window Light");
    expect(getRecipeLookName(recipe, false)).toBe("Velvet + Window Light");

    // Pro stacks Leak + Flare + Lens together without evicting stock
    layers = selectOpticLayer(layers, "flare", "diffusion", true);
    layers = selectOpticLayer(layers, "lens", "holga", true);
    expect(layers).toEqual([
      { kind: "stock" },
      { kind: "optic", category: "leak", id: "sunbeam" },
      { kind: "optic", category: "flare", id: "diffusion" },
      { kind: "optic", category: "lens", id: "holga" },
    ]);
    const stackedRecipe = createLayeredLookRecipe("velvet-500", layers, true, 70);
    expect(stackedRecipe.base).toBeUndefined();
    expect(stackedRecipe.optics).toEqual({ leak: "sunbeam", flare: "diffusion", lens: "holga" });
  });

  it("replaces same-category optic in-place and preserves stock across multi-category Pro stacking", () => {
    let layers: CameraLookLayer[] = [
      { kind: "stock" },
      { kind: "optic", category: "flare", id: "halo" },
    ];
    // Same category replaces in-place
    layers = updateLookLayers(layers, { kind: "optic", category: "flare", id: "anamorphic" }, true);
    expect(layers).toEqual([
      { kind: "stock" },
      { kind: "optic", category: "flare", id: "anamorphic" },
    ]);

    // Adding a tone keeps stock + flare in Pro mode
    layers = updateLookLayers(layers, { kind: "tone", id: "neon-mist" }, true);
    expect(layers).toEqual([
      { kind: "stock" },
      { kind: "optic", category: "flare", id: "anamorphic" },
      { kind: "tone", id: "neon-mist" },
    ]);

    const recipe = createLayeredLookRecipe("aster-400", layers, true, 70);
    expect(recipe.base).toBeUndefined();
    expect(recipe.tone).toBe("neon-mist");
    expect(recipe.optics).toEqual({ flare: "anamorphic" });
  });

  it("toggles active layer off on second tap and resets cleanly on Original", () => {
    let layers: CameraLookLayer[] = [
      { kind: "tone", id: "amber-veil" },
      { kind: "optic", category: "patina", id: "soft-bloom" },
    ];
    layers = updateLookLayers(layers, { kind: "tone", id: "amber-veil" }, true);
    expect(layers).toEqual([{ kind: "optic", category: "patina", id: "soft-bloom" }]);

    layers = updateLookLayers(layers, { kind: "original" }, true);
    expect(layers).toEqual([]);
    const recipe = createLayeredLookRecipe("aster-400", layers, true);
    expect(getRecipeLookName(recipe)).toBe("Original");
    expect(recipe.dateStamp).toBe(false);
  });

  it("trims multi-optic Pro stacks to 1 Stock + 1 Wash + 1 Optic when disabling dualPreset", () => {
    const proStack: CameraLookLayer[] = [
      { kind: "stock" },
      { kind: "optic", category: "leak", id: "crimson-band" },
      { kind: "optic", category: "flare", id: "diffusion" },
      { kind: "tone", id: "rose-dusk" },
    ];
    expect(trimLookLayersToSingle(proStack)).toEqual([
      { kind: "stock" },
      { kind: "tone", id: "rose-dusk" },
      { kind: "optic", category: "flare", id: "diffusion" },
    ]);

    const dual: CameraLookLayer[] = [
      { kind: "stock" },
      { kind: "optic", category: "leak", id: "crimson-band" },
    ];
    const recipe = createLayeredLookRecipe("linen-160", dual, true, 65);
    expect(extractLookLayersFromRecipe(recipe)).toEqual(dual);
  });

  it("handles Mood presets with single exclusivity and dual layering", () => {
    const seaGlow = createLayeredLookRecipe("aster-400", [{ kind: "mood", id: "sea-glow" }], true);
    expect(seaGlow.base).toBe("original");
    expect(seaGlow.mood).toBe("sea-glow");
    expect(seaGlow.optics).toBeUndefined();
    expect(getRecipeLookName(seaGlow)).toBe("Coastal Air");
    expect(extractLookLayersFromRecipe(seaGlow)).toEqual([{ kind: "mood", id: "sea-glow" }]);

    const layered = createLayeredLookRecipe("aster-400", [
      { kind: "mood", id: "amber-room" },
      { kind: "optic", category: "flare", id: "halo" },
    ], true, 72);
    expect(layered.mood).toBe("amber-room");
    expect(layered.optics).toEqual({ flare: "halo" });
    expect(getRecipeLookName(layered)).toBe("Tungsten Café + Halo");
    expect(extractLookLayersFromRecipe(layered)).toEqual([
      { kind: "mood", id: "amber-room" },
      { kind: "optic", category: "flare", id: "halo" },
    ]);
  });

  it("recognizes all new stocks, tones, optics, and editorial frames", () => {
    expect(getFilmStock("velvet-500").name).toBe("Velvet");
    expect(getFilmStock("linen-160").name).toBe("Linen");
    expect(getFilmTone("neon-mist")?.name).toBe("Jade");
    expect(getFilmTone("amber-veil")?.name).toBe("Citrus");
    expect(parseFilmOptics({ leak: "sunbeam", flare: "anamorphic", patina: "soft-bloom" })).toEqual({
      leak: "sunbeam",
      flare: "anamorphic",
      patina: "soft-bloom",
    });
    expect(CAMERA_FRAME_PRESETS.map((p) => p.id)).toContain("monograph");
    expect(CAMERA_FRAME_PRESETS.map((p) => p.id)).toContain("photobooth-4");
    expect(CAMERA_FRAME_PRESETS.map((p) => p.id)).toContain("contact-sheet");
    expect(getCameraFramePreset("interlude")?.count).toBe(1);
    expect(getCameraFramePreset("monograph")?.count).toBe(3);
    expect(getCameraFramePreset("proof")?.count).toBe(4);
    expect(getFilmStock("koda-200").name).toBe("Solstice");
    expect(getFilmStock("chrome-400").name).toBe("Solitude");
    expect(getFilmStock("halide-1600").name).toBe("Nocturne 1600");
    expect(getFilmStock("night-500t").name).toBe("Nocturne");
    expect(getFilmStock("gold-400").name).toBe("Solis");
    expect(getFilmStock("classic-neg-200").name).toBe("Kyoto");
    expect(getFilmStock("reala-100").name).toBe("Alabaster");
    expect(getFilmTone("velvet-plum")?.name).toBe("Plum");
    expect(getFilmTone("warm-ochre")?.name).toBe("Terracotta");
    expect(parseFilmOptics({ flare: "chroma-shift", patina: "vignette-burn" })).toEqual({
      flare: "chroma-shift",
      patina: "vignette-burn",
    });
    expect(getCameraFramePreset("triptych-press")?.count).toBe(2);
    expect(getCameraFramePreset("exhibition")?.count).toBe(3);
    expect(getCameraFramePreset("poetry-strip")?.count).toBe(4);
    expect(formatFilmDateStamp("2026-11-20T10:00:00Z", "editorial")).toBe("20 NOV '26");
    expect(formatFilmDateStamp("2026-11-20T10:00:00Z", "iso")).toBe("2026·11·20");
    expect(parseFilmOptics({ leak: "teal-burn", flare: "night-streak" })).toEqual({
      leak: "teal-burn",
      flare: "night-streak",
    });
    expect(getCameraFramePreset("stanza")?.count).toBe(2);
    expect(getCameraFramePreset("triptych-grid")?.count).toBe(3);
    expect(getCameraFramePreset("polaroid-float")?.count).toBe(1);
    expect(getCameraFramePreset("contact-strip")?.count).toBe(4);
    expect(getCameraFramePreset("monolith")?.count).toBe(1);
  });
});
