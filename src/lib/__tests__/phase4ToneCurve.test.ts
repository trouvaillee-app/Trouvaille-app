import { describe, expect, it } from "vitest";
import { applyColorGradeRgb, hasActiveCurve } from "@/lib/colorGrade";
import { createLookRecipe } from "@/lib/cameraLooks";
import { bakeNativeExportPayload } from "@/lib/filmEngine";

describe("Phase 4-B: Parametric Tone Curve baked into shared graded LUT", () => {
  it("treats zeroed curve as exact identity", () => {
    const zero = { shadows: 0, darks: 0, lights: 0, highlights: 0 };
    expect(hasActiveCurve(zero)).toBe(false);
    for (const v of [0, 0.12, 0.35, 0.5, 0.65, 0.88, 1]) {
      const [r, g, b] = applyColorGradeRgb(v, v, v, undefined, undefined, zero);
      expect(r).toBeCloseTo(v, 6);
      expect(g).toBeCloseTo(v, 6);
      expect(b).toBeCloseTo(v, 6);
    }
  });

  it("lifts shadows around 0.12 while leaving 0.95 practically untouched and endpoints pinned", () => {
    const curve = { shadows: 100, darks: 0, lights: 0, highlights: 0 };
    expect(hasActiveCurve(curve)).toBe(true);
    const [r0] = applyColorGradeRgb(0, 0, 0, undefined, undefined, curve);
    const [r1] = applyColorGradeRgb(1, 1, 1, undefined, undefined, curve);
    expect(r0).toBe(0);
    expect(r1).toBe(1);

    const [rSh] = applyColorGradeRgb(0.12, 0.12, 0.12, undefined, undefined, curve);
    const [rHi] = applyColorGradeRgb(0.95, 0.95, 0.95, undefined, undefined, curve);
    expect(rSh).toBeGreaterThan(0.18);
    expect(Math.abs(rHi - 0.95)).toBeLessThan(0.01);
  });

  it("stays monotonic across 256 samples for all extreme +-100 combinations", () => {
    const extremes = [-100, 100];
    for (const shadows of extremes) {
      for (const darks of extremes) {
        for (const lights of extremes) {
          for (const highlights of extremes) {
            const curve = { shadows, darks, lights, highlights };
            let prev = -1;
            for (let i = 0; i <= 255; i++) {
              const x = i / 255;
              const [y] = applyColorGradeRgb(x, x, x, undefined, undefined, curve);
              expect(y).toBeGreaterThanOrEqual(prev - 1e-6);
              prev = y;
            }
          }
        }
      }
    }
  });

  it("disables Original pass-through and bakes distinct LUT bytes when curve is active", () => {
    const base = createLookRecipe("aster-400", { kind: "original" }, false);
    const curved = { ...base, curve: { shadows: 45, darks: 0, lights: 0, highlights: -35 } };
    const origPayload = bakeNativeExportPayload(base);
    const curvedPayload = bakeNativeExportPayload(curved);
    expect(origPayload.isOriginalPassThrough).toBe(true);
    expect(curvedPayload.isOriginalPassThrough).toBe(false);
    expect(curvedPayload.lutFloat32Base64).toBeTruthy();

    const lifted = { ...base, curve: { shadows: 80, darks: 20, lights: -20, highlights: -60 } };
    const liftedPayload = bakeNativeExportPayload(lifted);
    expect(liftedPayload.lutFloat32Base64).not.toBe(curvedPayload.lutFloat32Base64);
  });
});
