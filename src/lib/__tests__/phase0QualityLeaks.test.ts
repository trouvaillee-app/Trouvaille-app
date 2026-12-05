import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  bakeNativeExportPayload,
  canUseNativePhotoExport,
  computeFallbackExportMaxEdge,
  FALLBACK_EXPORT_MAX_PIXELS,
  STANDARD_PHOTO_EXPORT_EDGE,
} from "../filmEngine";
import { createLookRecipe } from "../cameraLooks";
import { createDefaultRecipe } from "../filmStocks";
import { recipeForBakedNativeClip, recommendedVideoBitrate } from "../cameraRecording";

describe("Phase 0 Quality-Leak Hotfix", () => {
  describe("L1: computeFallbackExportMaxEdge", () => {
    it("caps standard exports at STANDARD_PHOTO_EXPORT_EDGE (4032)", () => {
      expect(computeFallbackExportMaxEdge(4032, 3024, "standard")).toBe(STANDARD_PHOTO_EXPORT_EDGE);
      expect(computeFallbackExportMaxEdge(8064, 6048, "standard")).toBe(STANDARD_PHOTO_EXPORT_EDGE);
    });

    it("does not cap 12MP high exports", () => {
      expect(computeFallbackExportMaxEdge(4032, 3024, "high")).toBeUndefined();
    });

    it("caps 48MP high fallback exports to <= 12.6MP (<= 4100 long edge)", () => {
      const maxEdge = computeFallbackExportMaxEdge(8064, 6048, "high");
      expect(maxEdge).toBeDefined();
      expect(maxEdge!).toBeLessThanOrEqual(4100);
      const scale = maxEdge! / 8064;
      const outW = Math.round(8064 * scale);
      const outH = Math.round(6048 * scale);
      expect(outW * outH).toBeLessThanOrEqual(FALLBACK_EXPORT_MAX_PIXELS);
    });

    it("caps 24MP (5712x4284) high fallback exports to <= 12.6MP", () => {
      const maxEdge = computeFallbackExportMaxEdge(5712, 4284, "high");
      expect(maxEdge).toBeDefined();
      expect(maxEdge!).toBeLessThan(5712);
      const scale = maxEdge! / 5712;
      expect(Math.round(5712 * scale) * Math.round(4284 * scale)).toBeLessThanOrEqual(
        FALLBACK_EXPORT_MAX_PIXELS,
      );
    });
  });

  describe("L2: Native Metal sharpenDetail, grainSizeRatio & export routing", () => {
    it("emits sharpenDetail === 0.3 for sharpen: 60", () => {
      const recipe = { ...createDefaultRecipe("portra-atelier", false), sharpen: 60 };
      const payload = bakeNativeExportPayload(recipe);
      expect(payload.isOriginalPassThrough).toBe(false);
      expect(payload.sharpenDetail).toBe(0.3);
    });

    it("keeps default stock recipe at grainSizeRatio === 1 and sharpenDetail === 0", () => {
      const recipe = createDefaultRecipe("portra-atelier", false);
      const payload = bakeNativeExportPayload(recipe);
      expect(payload.grainSizeRatio).toBe(1);
      expect(payload.sharpenDetail).toBe(0);
    });

    it("emits grainSizeRatio > 1 when grainSize is 100", () => {
      const recipe = { ...createDefaultRecipe("portra-atelier", false), grainSize: 100 };
      const payload = bakeNativeExportPayload(recipe);
      expect(payload.grainSizeRatio).toBeDefined();
      expect(payload.grainSizeRatio!).toBeGreaterThan(1);
    });

    it("routes Original + sharpen to the graded Metal branch with sharpenDetail > 0", () => {
      const recipe = {
        ...createLookRecipe("portra-atelier", { kind: "original" }, false),
        sharpen: 40,
      };
      const payload = bakeNativeExportPayload(recipe);
      expect(payload.isOriginalPassThrough).toBe(false);
      expect(payload.sharpenDetail).toBeGreaterThan(0);
      expect(payload.sharpenDetail).toBe(0.2);
    });

    it("routes optics, flash+mask, skinFinish+mask, CA, and plain stock cleanly", () => {
      const plainStock = createDefaultRecipe("portra-atelier", false);
      expect(canUseNativePhotoExport(createDefaultRecipe("aster-400", true))).toBe(true);
      expect(canUseNativePhotoExport(plainStock, { quality: "standard" })).toBe(true);
      expect(canUseNativePhotoExport(plainStock, { quality: "high" })).toBe(true);

      const withOptics = { ...plainStock, optics: { leak: "red-edge" as const } };
      expect(canUseNativePhotoExport(withOptics, { quality: "high" })).toBe(true);
      expect(canUseNativePhotoExport(withOptics, { quality: "standard" })).toBe(true);

      const withPatina = { ...plainStock, optics: { patina: "fine-dust" as const } };
      expect(canUseNativePhotoExport(withPatina, { quality: "high" })).toBe(false);
      expect(canUseNativePhotoExport(withPatina, { quality: "standard" })).toBe(false);

      const withCanvasOnlyFlare = { ...plainStock, optics: { flare: "chroma-shift" as const } };
      expect(canUseNativePhotoExport(withCanvasOnlyFlare, { quality: "high" })).toBe(false);

      const flashPortrait = { ...plainStock, flashFired: true };
      expect(canUseNativePhotoExport(flashPortrait, { hasSubjectMask: true, quality: "high" })).toBe(true);
      expect(canUseNativePhotoExport(flashPortrait, { hasSubjectMask: true, quality: "standard" })).toBe(true);

      const skinPortrait = { ...plainStock, skinFinish: 45 };
      expect(canUseNativePhotoExport(skinPortrait, { hasSubjectMask: true, quality: "standard" })).toBe(true);
      expect(canUseNativePhotoExport(skinPortrait, { hasSubjectMask: true, quality: "high" })).toBe(true);

      const withCa = { ...plainStock, chromaticAberration: 35 };
      expect(canUseNativePhotoExport(withCa, { quality: "standard" })).toBe(true);
      expect(canUseNativePhotoExport(withCa, { quality: "high" })).toBe(true);
    });
  });

  describe("L4: recipeForBakedNativeClip prevents double-grading", () => {
    it("strips baked stock/mood/grain/halation while keeping unbaked dateStamp & optics", () => {
      const graded = {
        ...createDefaultRecipe("cine-2383", true),
        mood: "magic-hour" as const,
        tone: "warm-ivory" as const,
        grain: 65,
        halation: 55,
        bloom: 40,
        vignette: 30,
        light: 62,
        contrast: 68,
        customLutData: "AAAA",
        dateStamp: true,
        dateStyle: "dot" as const,
        dateColor: "amber" as const,
        datePosition: "bottom-right" as const,
        optics: { leak: "red-edge" as const },
        opticsIntensity: 80,
      };

      const neutral = recipeForBakedNativeClip(graded);
      expect(neutral.base).toBe("original");
      expect(neutral.mood).toBeUndefined();
      expect(neutral.tone).toBeUndefined();
      expect(neutral.customLutData).toBeUndefined();
      expect(neutral.grain ?? 0).toBe(0);
      expect(neutral.halation).toBeUndefined();
      expect(neutral.bloom).toBeUndefined();
      expect(neutral.vignette).toBeUndefined();
      expect(neutral.light).toBe(50);
      expect(neutral.dateStamp).toBe(true);
      expect(neutral.dateStyle).toBe("dot");
      expect(neutral.dateColor).toBe("amber");
      expect(neutral.datePosition).toBe("bottom-right");
      expect(neutral.optics).toEqual({ leak: "red-edge" });
      expect(neutral.opticsIntensity).toBe(80);
    });
  });

  describe("L7: recommendedVideoBitrate", () => {
    it("matches native Swift bitrate tiers for 1080p24, 1080p60, and 4K24", () => {
      expect(recommendedVideoBitrate(1920, 1080, 24)).toBe(24_000_000);
      expect(recommendedVideoBitrate(1920, 1080, 60)).toBe(35_000_000);
      expect(recommendedVideoBitrate(3840, 2160, 24)).toBe(50_000_000);
    });
  });

  describe("Swift / Metal / CaptureScreen source guards", () => {
    const swiftPath = resolve(process.cwd(), "ios/App/App/TrouvailleCameraPlugin.swift");
    const metalPath = resolve(process.cwd(), "ios/App/App/TrouvailleFilmShaders.metal");
    const capturePath = resolve(process.cwd(), "src/components/CaptureScreen.tsx");

    const swiftSrc = readFileSync(swiftPath, "utf8");
    const metalSrc = readFileSync(metalPath, "utf8");
    const captureSrc = readFileSync(capturePath, "utf8");

    it("keeps TrouvailleFilmUniforms finishB layout in sync across Swift and Metal", () => {
      const swiftStruct = swiftSrc.match(/struct TrouvailleFilmUniforms \{[\s\S]*?\}/)?.[0] ?? "";
      const metalStruct = metalSrc.match(/struct TrouvailleFilmUniforms \{[\s\S]*?\}/)?.[0] ?? "";
      expect(swiftStruct).toContain("finishB");
      expect(metalStruct).toContain("finishB");

      const finishBArgs = swiftSrc.match(/finishB: SIMD4<Float>\(/g) ?? [];
      expect(finishBArgs.length).toBe(4);
      expect(metalSrc).toContain("u.finishB.y");
      expect(swiftSrc).toContain('call.getDouble("sharpenDetail")');
    });

    it("attempts 10-bit HEIC with gain map before falling back to 8-bit in encodeImageWithGainMap", () => {
      const gainMapFn =
        swiftSrc.match(/private func encodeImageWithGainMap\([\s\S]*?private static func buildPreservedMetadata/)?.[0] ??
        "";
      const attachedBranch = gainMapFn.match(/if attachedGainMap \{[\s\S]*?\} else \{/)?.[0] ?? "";
      expect(attachedBranch).toContain("heif10Representation");
    });

    it("uses recipeForBakedNativeClip when persisting native recorded video", () => {
      expect(captureSrc).toContain("recipeForBakedNativeClip(");
    });
  });
});
