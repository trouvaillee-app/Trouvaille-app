import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createLookRecipe } from "@/lib/cameraLooks";
import { createDefaultRecipe } from "@/lib/filmStocks";
import { bakeNativeExportPayload, computeV3FinishParams } from "@/lib/filmEngine";

const metalSrc = fs.readFileSync(path.resolve(process.cwd(), "ios/App/App/TrouvailleStillV3.metal"), "utf8");
const swiftPipelineSrc = fs.readFileSync(path.resolve(process.cwd(), "ios/App/App/TrouvailleStillV3Pipeline.swift"), "utf8");
const v3WebglSrc = fs.readFileSync(path.resolve(process.cwd(), "src/lib/shaders/v3Pipeline.ts"), "utf8");

describe("Phase 4-C: Clarity slider and native Still V3 Pass 0 Smart Local Contrast", () => {
  it("computes clarity and smartLocalContrast in computeV3FinishParams", () => {
    const base = createDefaultRecipe("aster-400", false);
    const withBoth = {
      ...base,
      clarity: 50,
      autoTone: {
        ev: 0,
        highlights: 0,
        shadows: 0,
        vibrance: 0,
        detail: 0,
        smartEv: 0.25,
        smartShadow: 0.4,
        smartHighlight: 0,
        localContrast: 0.3,
        version: 2 as const,
      },
      autoToneEnabled: true,
    };
    const finish = computeV3FinishParams(withBoth, { width: 1200, height: 1600 });
    expect(finish.clarity).toBeCloseTo(0.3, 4);
    expect(finish.smartLocalContrast).toBeGreaterThan(0);

    const neutral = computeV3FinishParams(base, { width: 1200, height: 1600 });
    expect(neutral.clarity).toBe(0);
    expect(neutral.smartLocalContrast).toBe(0);
  });

  it("disables Original pass-through when clarity > 0", () => {
    const orig = createLookRecipe("aster-400", { kind: "original" }, false);
    const payload = bakeNativeExportPayload({ ...orig, clarity: 40 });
    expect(payload.isOriginalPassThrough).toBe(false);
    expect(payload.finish?.clarity).toBeCloseTo(0.24, 4);
  });

  it("wires stillv3_luma_extract and u8 in Metal/Swift and u_clarity in WebGL", () => {
    expect(metalSrc).toContain("stillv3_luma_extract");
    expect(metalSrc).toContain("float4 u8;");
    expect(swiftPipelineSrc).toContain("stillv3_luma_extract");
    expect(swiftPipelineSrc).toContain("var u8: SIMD4<Float>");
    expect(v3WebglSrc).toContain("uniform float u_clarity;");
  });
});
