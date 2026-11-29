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
  it("enforces single-preset exclusivity when dualPreset is off", () => {
    const start: CameraLookLayer[] = [{ kind: "stock" }];
    const afterTone = updateLookLayers(start, { kind: "tone", id: "rose-dusk" }, false);
    expect(afterTone).toEqual([{ kind: "tone", id: "rose-dusk" }]);

    const afterOptic = updateLookLayers(afterTone, { kind: "optic", category: "flare", id: "anamorphic" }, false);
    expect(afterOptic).toEqual([{ kind: "optic", category: "flare", id: "anamorphic" }]);
  });

  it("layers up to 2 presets across categories when dualPreset is on", () => {
    let layers: CameraLookLayer[] = [{ kind: "stock" }];
    layers = updateLookLayers(layers, { kind: "optic", category: "leak", id: "sunbeam" }, true);
    expect(layers).toHaveLength(2);

    const recipe = createLayeredLookRecipe("velvet-500", layers, true, 80);
    expect(recipe.base).toBeUndefined();
    expect(recipe.stock).toBe("velvet-500");
    expect(recipe.optics).toEqual({ leak: "sunbeam" });
    expect(recipe.opticsIntensity).toBe(80);
    expect(getRecipeLookName(recipe)).toBe("Velvet 500 + Window Light");
    expect(getRecipeLookName(recipe, false)).toBe("Velvet + Window Light");
  });

  it("replaces same-category preset and evicts oldest on 3rd category", () => {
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

    // 3rd category evicts oldest (stock) so max 2 remain
    layers = updateLookLayers(layers, { kind: "tone", id: "neon-mist" }, true);
    expect(layers).toEqual([
      { kind: "optic", category: "flare", id: "anamorphic" },
      { kind: "tone", id: "neon-mist" },
    ]);

    const recipe = createLayeredLookRecipe("aster-400", layers, true, 70);
    expect(recipe.base).toBe("original");
    expect(recipe.tone).toBe("neon-mist");
    expect(recipe.optics).toEqual({ flare: "anamorphic" });
    expect(getRecipeLookName(recipe)).toBe("Jade + Anamorphic");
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

  it("trims dual layers cleanly when disabling dualPreset and extracts layers from saved recipes", () => {
    const dual: CameraLookLayer[] = [
      { kind: "stock" },
      { kind: "optic", category: "leak", id: "crimson-band" },
    ];
    expect(trimLookLayersToSingle(dual)).toEqual([{ kind: "optic", category: "leak", id: "crimson-band" }]);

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
    expect(getFilmStock("halide-1600").name).toBe("Nocturne");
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
