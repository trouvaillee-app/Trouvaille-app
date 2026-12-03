import { describe, expect, it } from "vitest";
import {
  getFrameCrop,
  getFrameFocusPoint,
  normalizeFrameCrop,
} from "./captureFraming";

describe("full-sensor capture framing (zero 1.76x digital crop)", () => {
  const sensor12MP = { width: 3024, height: 4032 };
  const sensor24MP = { width: 4284, height: 5712 };

  it("uses 100% of the sensor for 3:4 at 1x on 12MP and 24MP sensors", () => {
    const crop12 = getFrameCrop(sensor12MP, 3 / 4, 1);
    expect(crop12).toEqual({ x: 0, y: 0, width: 3024, height: 4032 });
    expect(normalizeFrameCrop(crop12, sensor12MP)).toEqual({
      x: 0,
      y: 0,
      width: 1,
      height: 1,
    });

    const crop24 = getFrameCrop(sensor24MP, 3 / 4, 1);
    expect(crop24).toEqual({ x: 0, y: 0, width: 4284, height: 5712 });
    expect(normalizeFrameCrop(crop24, sensor24MP)).toEqual({
      x: 0,
      y: 0,
      width: 1,
      height: 1,
    });
  });

  it("crops 1:1 to full sensor width (3024x3024 on 12MP, 4284x4284 on 24MP)", () => {
    const crop12 = getFrameCrop(sensor12MP, 1, 1);
    expect(crop12).toEqual({ x: 0, y: 504, width: 3024, height: 3024 });
    expect(normalizeFrameCrop(crop12, sensor12MP)).toEqual({
      x: 0,
      y: 0.125,
      width: 1,
      height: 0.75,
    });

    const crop24 = getFrameCrop(sensor24MP, 1, 1);
    expect(crop24).toEqual({ x: 0, y: 714, width: 4284, height: 4284 });
    expect(normalizeFrameCrop(crop24, sensor24MP)).toEqual({
      x: 0,
      y: 0.125,
      width: 1,
      height: 0.75,
    });
  });

  it("crops 4:5 to full sensor width (3024x3780 on 12MP, 4284x5355 on 24MP)", () => {
    const crop12 = getFrameCrop(sensor12MP, 4 / 5, 1);
    expect(crop12).toEqual({ x: 0, y: 126, width: 3024, height: 3780 });
    expect(normalizeFrameCrop(crop12, sensor12MP)).toEqual({
      x: 0,
      y: 0.03125,
      width: 1,
      height: 0.9375,
    });

    const crop24 = getFrameCrop(sensor24MP, 4 / 5, 1);
    expect(crop24).toEqual({ x: 0, y: 178, width: 4284, height: 5355 });
    const norm24 = normalizeFrameCrop(crop24, sensor24MP);
    expect(norm24.x).toBe(0);
    expect(norm24.width).toBe(1);
    expect(norm24.height).toBeCloseTo(0.9375, 6);
    expect(norm24.y).toBeCloseTo(178 / 5712, 6);
  });

  it("applies 2x residual zoom symmetrically around sensor center", () => {
    const crop12 = getFrameCrop(sensor12MP, 3 / 4, 2);
    expect(crop12).toEqual({ x: 756, y: 1008, width: 1512, height: 2016 });
    expect(normalizeFrameCrop(crop12, sensor12MP)).toEqual({
      x: 0.25,
      y: 0.25,
      width: 0.5,
      height: 0.5,
    });

    const crop24 = getFrameCrop(sensor24MP, 3 / 4, 2);
    expect(crop24).toEqual({ x: 1071, y: 1428, width: 2142, height: 2856 });
    expect(normalizeFrameCrop(crop24, sensor24MP)).toEqual({
      x: 0.25,
      y: 0.25,
      width: 0.5,
      height: 0.5,
    });

    const square2x = getFrameCrop(sensor12MP, 1, 2);
    expect(square2x).toEqual({ x: 756, y: 1260, width: 1512, height: 1512 });
    expect(normalizeFrameCrop(square2x, sensor12MP)).toEqual({
      x: 0.25,
      y: 0.3125,
      width: 0.5,
      height: 0.375,
    });
  });

  it("maps tap-to-focus points accurately inside full-sensor framed crops", () => {
    const fullCrop = normalizeFrameCrop(getFrameCrop(sensor12MP, 3 / 4, 1), sensor12MP);
    expect(getFrameFocusPoint(fullCrop, { x: 0.25, y: 0.75 }, false)).toEqual({ x: 0.25, y: 0.75 });
    expect(getFrameFocusPoint(fullCrop, { x: 0.25, y: 0.75 }, true)).toEqual({ x: 0.75, y: 0.75 });

    const squareCrop = normalizeFrameCrop(getFrameCrop(sensor12MP, 1, 1), sensor12MP);
    expect(getFrameFocusPoint(squareCrop, { x: 0, y: 0 }, false)).toEqual({ x: 0, y: 0.125 });
    expect(getFrameFocusPoint(squareCrop, { x: 0.5, y: 0.5 }, false)).toEqual({ x: 0.5, y: 0.5 });
    expect(getFrameFocusPoint(squareCrop, { x: 1, y: 1 }, false)).toEqual({ x: 1, y: 0.875 });
    const mirroredTap = getFrameFocusPoint(squareCrop, { x: 0.2, y: 0.4 }, true)!;
    expect(mirroredTap.x).toBeCloseTo(0.8, 10);
    expect(mirroredTap.y).toBeCloseTo(0.425, 10);

    const zoomedCrop = normalizeFrameCrop(getFrameCrop(sensor24MP, 3 / 4, 2), sensor24MP);
    expect(getFrameFocusPoint(zoomedCrop, { x: 0, y: 0 }, false)).toEqual({ x: 0.25, y: 0.25 });
    expect(getFrameFocusPoint(zoomedCrop, { x: 0, y: 0 }, true)).toEqual({ x: 0.75, y: 0.25 });
    expect(getFrameFocusPoint(zoomedCrop, { x: 1, y: 1 }, false)).toEqual({ x: 0.75, y: 0.75 });

    expect(getFrameFocusPoint(squareCrop, { x: -0.05, y: 0.5 }, false)).toBeUndefined();
    expect(getFrameFocusPoint(squareCrop, { x: 0.5, y: 1.05 }, false)).toBeUndefined();
  });
});
