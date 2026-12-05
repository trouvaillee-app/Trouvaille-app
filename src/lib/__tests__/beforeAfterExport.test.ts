import { describe, expect, it } from "vitest";
import {
  computeBeforeAfterFrameState,
  computeEvenWipeDimensions,
} from "@/lib/beforeAfterExport";

describe("beforeAfterExport", () => {
  it("computes smooth hold -> ease-in-out wipe -> hold frame timing", () => {
    const start = computeBeforeAfterFrameState(0, 90);
    expect(start.wipeX).toBe(0);
    expect(start.beforeBadgeAlpha).toBe(1);
    expect(start.afterBadgeAlpha).toBe(0);
    expect(start.dividerAlpha).toBe(0);

    const mid = computeBeforeAfterFrameState(40, 90);
    expect(mid.wipeX).toBeGreaterThan(0.25);
    expect(mid.wipeX).toBeLessThan(0.75);
    expect(mid.dividerAlpha).toBeGreaterThan(0.9);

    const end = computeBeforeAfterFrameState(89, 90);
    expect(end.wipeX).toBe(1);
    expect(end.beforeBadgeAlpha).toBe(0);
    expect(end.afterBadgeAlpha).toBe(1);
    expect(end.dividerAlpha).toBe(0);
  });

  it("produces even H.264/HEVC-safe dimensions capped by short edge", () => {
    const portrait = computeEvenWipeDimensions(3024, 4032, 1080);
    expect(portrait.width).toBe(1080);
    expect(portrait.height).toBe(1440);
    expect(portrait.width % 2).toBe(0);
    expect(portrait.height % 2).toBe(0);

    const oddLandscape = computeEvenWipeDimensions(1999, 1333, 1080);
    expect(oddLandscape.height).toBeLessThanOrEqual(1080);
    expect(oddLandscape.width % 2).toBe(0);
    expect(oddLandscape.height % 2).toBe(0);
  });
});
