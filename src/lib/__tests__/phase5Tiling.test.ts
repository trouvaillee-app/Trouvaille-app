import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("Phase 5 48MP Strip Tiling (P5-A)", () => {
  const metalSrc = readFileSync(resolve(process.cwd(), "ios/App/App/TrouvailleStillV3.metal"), "utf8");
  const pipelineSrc = readFileSync(resolve(process.cwd(), "ios/App/App/TrouvailleStillV3Pipeline.swift"), "utf8");
  const pluginSrc = readFileSync(resolve(process.cwd(), "ios/App/App/TrouvailleCameraPlugin.swift"), "utf8");

  it("checks os_proc_available_memory before full-frame Still V3 and falls back to strip tiling", () => {
    expect(pipelineSrc).toContain("import os");
    expect(pipelineSrc).toContain("os_proc_available_memory()");
    expect(pipelineSrc).toContain("encodeStripTiled");
    expect(pipelineSrc).toContain("waitUntilCompleted()");
    expect(pipelineSrc).toContain("var u9: SIMD4<Float>");
    expect(pluginSrc).toContain("stillV3.render(");
  });

  it("maps global strip coordinates in Metal kernels with half-res fallback for wide lens warps", () => {
    expect(metalSrc).toContain("float4 u9;");
    expect(metalSrc).toContain("stripY0");
    expect(metalSrc).toContain("sampleBaseGL");
    expect(metalSrc).toContain("u_baseFallbackTex [[texture(5)]]");
  });
});
