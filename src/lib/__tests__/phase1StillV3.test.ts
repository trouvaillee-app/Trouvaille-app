import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { bakeNativeExportPayload, computeV3FinishParams } from "../filmEngine";
import { createLookRecipe } from "../cameraLooks";
import { createDefaultRecipe, getFilmStock } from "../filmStocks";

describe("Phase 1 Still V3 Finish Params (P1-A)", () => {
  it("computes expected finish parameters for a default film stock", () => {
    const stockSpec = getFilmStock("portra-atelier");
    const recipe = createDefaultRecipe("portra-atelier", false);
    const finish = computeV3FinishParams(recipe, { width: 1000, height: 1500 });

    expect(finish.frameRect).toEqual([0, 0, 1, 1]);
    expect(finish.vignette).toBeCloseTo(Math.round((stockSpec.vignette ?? 0.22) * 100) / 100, 5);
    expect(finish.grainSize).toBe(stockSpec.grainSize);
    expect(finish.halation).toBeCloseTo(Math.round(stockSpec.halation * 100) / 100, 5);
    expect(finish.leakMode).toBe(0);
    expect(finish.flareMode).toBe(0);
    expect(finish.lensMode).toBe(0);
    expect(finish.seed).toBe(73);
  });

  it("maps active GPU optics (edge-leak) and honors lookIntensity & opticsFrame", () => {
    const stockSpec = getFilmStock("cine-2383");
    const recipe = {
      ...createDefaultRecipe("cine-2383", false),
      lookIntensity: 50,
      optics: { leak: "edge-leak" as const },
      opticsIntensity: 80,
      opticsSeed: 123,
    };
    const finish = computeV3FinishParams(recipe, {
      width: 2000,
      height: 1000,
      opticsFrame: { x: 200, y: 100, width: 1600, height: 800 },
    });

    expect(finish.frameRect).toEqual([0.1, 0.1, 0.8, 0.8]);
    expect(finish.vignette).toBeCloseTo((Math.round((stockSpec.vignette ?? 0.22) * 100) / 100) * 0.5, 5);
    expect(finish.leakMode).toBeGreaterThan(0);
    expect(finish.leakStrength).toBeCloseTo(0.8, 5);
    expect(finish.seed).toBe(123);
  });

  it("attaches finish to graded native export payload and omits it on pure Original", () => {
    const cleanOriginal = createLookRecipe("portra-atelier", { kind: "original" }, false);
    const origPayload = bakeNativeExportPayload(cleanOriginal);
    expect(origPayload.isOriginalPassThrough).toBe(true);
    expect(origPayload.finish).toBeUndefined();

    const graded = { ...createDefaultRecipe("cine-2383", false), sharpen: 50 };
    const gradedPayload = bakeNativeExportPayload(graded);
    expect(gradedPayload.isOriginalPassThrough).toBe(false);
    expect(gradedPayload.finish).toBeDefined();
    expect(gradedPayload.finish!.frameRect).toEqual([0, 0, 1, 1]);
    expect(gradedPayload.finish!.detail).toBeGreaterThanOrEqual(0.25);
  });

  describe("Still V3 Metal & Swift source guards (P1-B)", () => {
    const metalSrc = readFileSync(resolve(process.cwd(), "ios/App/App/TrouvailleStillV3.metal"), "utf8");
    const pipelineSrc = readFileSync(resolve(process.cwd(), "ios/App/App/TrouvailleStillV3Pipeline.swift"), "utf8");
    const pluginSrc = readFileSync(resolve(process.cwd(), "ios/App/App/TrouvailleCameraPlugin.swift"), "utf8");
    const pbxSrc = readFileSync(resolve(process.cwd(), "ios/App/App.xcodeproj/project.pbxproj"), "utf8");

    it("contains all required Still V3 kernels and ported WebGL finish functions without fmod", () => {
      for (const sym of [
        "stillv3_base",
        "stillv3_extract",
        "stillv3_blur",
        "stillv3_composite",
        "applyOrganicFilmGrain",
        "applyCcdSensorNoise",
        "applyGpuLightLeak",
        "computeGpuOpticalFlare",
        "applyGpuGelAndDust",
        "sampleLensBase",
        "applySubjectXenonFlash",
        "skinHueWeight",
        "glmod",
        "sampleGL",
      ]) {
        expect(metalSrc).toContain(sym);
      }
      expect(metalSrc).not.toContain("fmod(");
    });

    it("keeps TrouvailleStillUniforms field-name order identical between Swift and MSL", () => {
      const swiftBlock = pipelineSrc.match(/struct TrouvailleStillUniforms \{[\s\S]*?\}/)?.[0] ?? "";
      const metalBlock = metalSrc.match(/struct TrouvailleStillUniforms \{[\s\S]*?\}/)?.[0] ?? "";
      const swiftFields = [...swiftBlock.matchAll(/var\s+(u\d+)\s*:/g)].map((m) => m[1]);
      const metalFields = [...metalBlock.matchAll(/float4\s+(u\d+)\s*;/g)].map((m) => m[1]);
      expect(swiftFields.slice(0, 8)).toEqual(["u0", "u1", "u2", "u3", "u4", "u5", "u6", "u7"]);
      expect(metalFields).toEqual(swiftFields);
    });

    it("registers both Still V3 files in project.pbxproj and wires finish + maskFileUri in exportPhotoNative", () => {
      expect((pbxSrc.match(/TrouvailleStillV3\.metal/g) ?? []).length).toBeGreaterThanOrEqual(4);
      expect((pbxSrc.match(/TrouvailleStillV3Pipeline\.swift/g) ?? []).length).toBeGreaterThanOrEqual(4);
      expect(pluginSrc).toContain('getObject("finish")');
      expect(pluginSrc).toContain("maskFileUri");
    });
  });
});
