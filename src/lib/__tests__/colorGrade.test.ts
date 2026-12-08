import { describe, expect, it } from "vitest";
import { applyColorGradeRgb, cloneColorGrade, hasCustomColorGrade } from "../colorGrade";
import { bakeNativeExportPayload, computeFilmPixelTransform, isPureOriginalRecipe } from "../filmEngine";
import { createLookRecipe } from "../cameraLooks";
import { createDefaultRecipe, getFilmStock } from "../filmStocks";
import { EDITORIAL_PICK_PRESET_IDS, getEditorialPickPresets, getTemplatesForCategory } from "../framePresets";
import { applyRecipeToPhotos, createInitialAppState } from "../rollStorage";

function decodeBase64Bytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

describe("Editorial Picks Gallery curation", () => {
  it("exposes all 17 curated Editorial Picks in exact order via picks category", () => {
    const picks = getEditorialPickPresets();
    expect(picks.map((p) => p.id)).toEqual([
      "sprocket-135",
      "cinema-review",
      "swatch-card",
      "spiral-journal",
      "editorial-letter",
      "polaroid-stack",
      "magazine-spread",
      "knockout-poster",
      "photobooth-4",
      "film-roll-4",
      "cinema-triptych",
      "grid-15",
      "calendar-recap",
      "edition-grid",
      "monthly-calendar",
      "boarding-pass",
      "story-chapter",
    ]);
    expect(EDITORIAL_PICK_PRESET_IDS).toHaveLength(17);
    expect(getTemplatesForCategory("picks").map((p) => p.id)).toEqual(picks.map((p) => p.id));
  });
});

describe("Color Grading (Split-Tone + 6-Band OKLCh HSL) & Roll Copy/Paste", () => {
  it("keeps neutral gray clean under HSL and anchors pure black under Split-Tone", () => {
    const hsl = { blue: { hue: -60, sat: 50, lum: -20 }, green: { sat: -80 } };
    const [gr, gg, gb] = applyColorGradeRgb(0.5, 0.5, 0.5, hsl, undefined);
    expect(Math.max(gr, gg, gb) - Math.min(gr, gg, gb)).toBeLessThan(0.003);

    // Saturated blue shifts clearly toward teal/cyan (green channel rises relative to red)
    const [br, bg, bb] = applyColorGradeRgb(0.18, 0.42, 0.85, hsl, undefined);
    expect(bg).toBeGreaterThan(0.42);
    expect(bb).toBeGreaterThan(br);

    // Split-Tone tints dark shadows without lifting pure black [0,0,0]
    const split = { shadowHue: 210, shadowAmount: 75, highlightHue: 42, highlightAmount: 60 };
    const [k0, k1, k2] = applyColorGradeRgb(0, 0, 0, undefined, split);
    expect(Math.max(k0, k1, k2)).toBeLessThan(0.01);
    const [sr, , sb] = applyColorGradeRgb(0.18, 0.18, 0.18, undefined, split);
    expect(sb).toBeGreaterThan(sr + 0.015);
    const [hr, , hb] = applyColorGradeRgb(0.82, 0.82, 0.82, undefined, split);
    expect(hr).toBeGreaterThan(hb + 0.015);
  });

  it("bakes Split-Tone + HSL accurately into 33^3 Float32 LUT and disables Original pass-through", () => {
    const cleanOrig = { ...createLookRecipe("aster-400", { kind: "original" }, false), grain: 0 };
    expect(isPureOriginalRecipe(cleanOrig)).toBe(true);

    const gradedOrig = {
      ...cleanOrig,
      splitTone: { shadowHue: 205, shadowAmount: 50, highlightHue: 40, highlightAmount: 40 },
      hsl: { green: { hue: 40, sat: -40 } },
    };
    expect(hasCustomColorGrade(gradedOrig)).toBe(true);
    expect(isPureOriginalRecipe(gradedOrig)).toBe(false);

    const stock = getFilmStock("dramatic-neutral");
    const stockGraded = {
      ...createDefaultRecipe("dramatic-neutral", false),
      grain: 0,
      vignette: 0,
      splitTone: { shadowHue: 215, shadowAmount: 45, highlightHue: 45, highlightAmount: 35 },
      hsl: { blue: { hue: -40, sat: 35 }, red: { sat: 25 } },
    };
    const payload = bakeNativeExportPayload(stockGraded);
    expect(payload.isOriginalPassThrough).toBe(false);
    expect(payload.lutFloat32Base64).toBeTruthy();

    const bytes = decodeBase64Bytes(payload.lutFloat32Base64!);
    const floats = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
    for (const [r, g, b] of [[4, 10, 24], [24, 16, 12], [16, 16, 16], [8, 22, 10]]) {
      const at = ((b * 33 + g) * 33 + r) * 4;
      const [cr, cg, cb] = computeFilmPixelTransform(
        (r * 255) / 32,
        (g * 255) / 32,
        (b * 255) / 32,
        0.5,
        0.5,
        stockGraded,
        stock,
        1,
        false,
      );
      expect(Math.abs(floats[at] * 255 - cr)).toBeLessThanOrEqual(4);
      expect(Math.abs(floats[at + 1] * 255 - cg)).toBeLessThanOrEqual(4);
      expect(Math.abs(floats[at + 2] * 255 - cb)).toBeLessThanOrEqual(4);
    }
  });

  it("deep-clones splitTone and hsl during Roll paste while preserving target crop and flashFired", () => {
    const baseState = createInitialAppState();
    const baseA = { ...createDefaultRecipe("aster-400", false), crop: { aspect: "1:1" as const }, flashFired: true };
    const photoId = "photo-paste-target";
    const state = {
      ...baseState,
      photos: [
        {
          id: photoId,
          originalDataUrl: "data:image/jpeg;base64,AA==",
          recipe: baseA,
          flashFired: true,
          createdAt: "2026-12-04T00:00:00.000Z",
          source: "capture" as const,
          rollId: baseState.activeRollId,
        },
        ...baseState.photos,
      ],
    };

    const source = {
      ...createDefaultRecipe("dramatic-warm", false),
      splitTone: { shadowHue: 196, shadowAmount: 40 },
      hsl: { blue: { sat: 30 } },
    };
    const next = applyRecipeToPhotos(state, [photoId], source);
    const updated = next.photos.find((p) => p.id === photoId)!;
    expect(updated.recipe.stock).toBe("dramatic-warm");
    expect(updated.recipe.splitTone).toEqual({ shadowHue: 196, shadowAmount: 40 });
    expect(updated.recipe.hsl).toEqual({ blue: { sat: 30 } });
    expect(updated.recipe.splitTone).not.toBe(source.splitTone);
    expect(updated.recipe.crop).toEqual({ aspect: "1:1" });
    expect(updated.recipe.flashFired).toBe(true);
    expect(cloneColorGrade({ hsl: { red: { hue: 0, sat: 0, lum: 0 } } })).toEqual({ splitTone: undefined, hsl: undefined });
  });
});
