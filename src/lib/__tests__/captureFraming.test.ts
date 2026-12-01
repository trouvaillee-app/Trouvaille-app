import { describe, expect, it } from "vitest";
import {
  clampCameraZoom,
  formatZoomFactor,
  getActiveZoomStop,
  getCaptureCrop,
  getFrameCrop,
  getFrameFocusPoint,
  normalizeFrameCrop,
} from "../captureFraming";

describe("camera framing", () => {
  const source = { width: 1440, height: 1080 };
  const viewfinder = { width: 360, height: 720 };

  it("maps an off-center slot onto the same subject in a mirrored preview", () => {
    const sensor = { width: 1080, height: 1440 };
    const slot = { x: 16, y: 142, width: 180, height: 240 };
    const front = getCaptureCrop(sensor, viewfinder, slot, 1, true);
    const rear = getCaptureCrop(sensor, viewfinder, slot, 1);
    expect(front.x).toBe(sensor.width - rear.x - rear.width);
    expect(front.y).toBe(rear.y);
    expect(front.width).toBe(rear.width);
  });

  it("maps the visible 3:4 frame into a landscape camera source", () => {
    expect(getCaptureCrop(source, viewfinder, { x: 0, y: 90, width: 360, height: 480 }, 1))
      .toEqual({ x: 450, y: 135, width: 540, height: 720 });
  });

  it("keeps an off-center 9:16 frame aligned with the viewfinder at 2×", () => {
    expect(getCaptureCrop(source, viewfinder, { x: 27, y: 72, width: 306, height: 544 }, 2))
      .toEqual({ x: 605.25, y: 324, width: 229.5, height: 408 });
  });

  it("adds a software crop only above the default 1×", () => {
    const portraitSource = { width: 1080, height: 1440 };
    const frame = { x: 0, y: 0, ...viewfinder };
    const normal = { x: 180, y: 0, width: 720, height: 1440 };
    expect(getCaptureCrop(portraitSource, viewfinder, frame, 0.5)).toEqual(normal);
    expect(getCaptureCrop(portraitSource, viewfinder, frame, 1)).toEqual(normal);
    expect(getCaptureCrop(portraitSource, viewfinder, frame, 2)).toEqual({
      x: 360, y: 360, width: 360, height: 720,
    });
  });

  it("clamps, resolves active stops, and formats zoom labels across [0.5, 5.0]", () => {
    expect(clampCameraZoom(0.1)).toBe(0.5);
    expect(clampCameraZoom(1.44)).toBe(1.4);
    expect(clampCameraZoom(9)).toBe(5);
    expect(clampCameraZoom(Number.NaN)).toBe(1);

    expect(getActiveZoomStop(0.5)).toBe(0.5);
    expect(getActiveZoomStop(0.8)).toBe(0.5);
    expect(getActiveZoomStop(1)).toBe(1);
    expect(getActiveZoomStop(1.6)).toBe(1);
    expect(getActiveZoomStop(2)).toBe(2);
    expect(getActiveZoomStop(2.9)).toBe(3);
    expect(getActiveZoomStop(4.5)).toBe(3);

    expect(formatZoomFactor(0.5, false)).toBe("0.5");
    expect(formatZoomFactor(0.5, true)).toBe("0.5×");
    expect(formatZoomFactor(1, true)).toBe("1×");
    expect(formatZoomFactor(1.4, true)).toBe("1.4×");
    expect(formatZoomFactor(2, false)).toBe("2");
  });

  it("uses one preview scale across formats and off-center template slots", () => {
    const portraitSource = { width: 1080, height: 1440 };
    const stage = { width: 390, height: 844 };
    const full = { x: 0, y: 0, ...stage };
    for (const zoom of [1, 2]) {
      const preview = getCaptureCrop(portraitSource, stage, full, zoom);
      const scale = preview.width / stage.width;
      for (const frame of [
        { x: 14, y: 182, width: 362, height: 482.667 }, // 3:4
        { x: 14, y: 241, width: 362, height: 362 },     // 1:1
        { x: 45, y: 120, width: 300, height: 533.333 }, // 9:16
        { x: 22, y: 346, width: 346, height: 145 },     // 2.39:1
      ]) {
        const crop = getCaptureCrop(portraitSource, stage, frame, zoom);
        expect(crop.x).toBeCloseTo(preview.x + frame.x * scale, 5);
        expect(crop.y).toBeCloseTo(preview.y + frame.y * scale, 5);
        expect(crop.width).toBeCloseTo(frame.width * scale, 5);
        expect(crop.height).toBeCloseTo(frame.height * scale, 5);
      }
    }
  });

  it("normalizes 12MP (3024x4032) crop rectangles cleanly for rear and mirrored front sensors", () => {
    const sensor12MP = { width: 3024, height: 4032 };
    const stage = { width: 390, height: 844 };
    const offCenterSlot = { x: 24, y: 160, width: 240, height: 320 };

    const rear = getCaptureCrop(sensor12MP, stage, offCenterSlot, 1, false);
    const front = getCaptureCrop(sensor12MP, stage, offCenterSlot, 1, true);

    const rearNorm = {
      x: rear.x / sensor12MP.width,
      y: rear.y / sensor12MP.height,
      width: rear.width / sensor12MP.width,
      height: rear.height / sensor12MP.height,
    };
    const frontNorm = {
      x: front.x / sensor12MP.width,
      y: front.y / sensor12MP.height,
      width: front.width / sensor12MP.width,
      height: front.height / sensor12MP.height,
    };

    expect(rearNorm.x).toBeGreaterThanOrEqual(0);
    expect(rearNorm.y).toBeGreaterThanOrEqual(0);
    expect(rearNorm.x + rearNorm.width).toBeLessThanOrEqual(1);
    expect(rearNorm.y + rearNorm.height).toBeLessThanOrEqual(1);
    expect(frontNorm.x).toBeCloseTo(1 - rearNorm.x - rearNorm.width, 6);
    expect(frontNorm.y).toBeCloseTo(rearNorm.y, 6);
    expect(frontNorm.width).toBeCloseTo(rearNorm.width, 6);
    expect(frontNorm.height).toBeCloseTo(rearNorm.height, 6);
  });
});

describe("selected camera format and tap-to-focus mapping", () => {
  it("uses the largest centered region of the requested shape, including odd sensor sizes", () => {
    for (const sensor of [{ width: 4031, height: 3023 }, { width: 1440, height: 2560 }]) {
      for (const [w, h] of [[3, 4], [4, 5], [1, 1], [9, 16]]) {
        for (const zoom of [1, 2, 3.4]) {
          const crop = getFrameCrop(sensor, w / h, zoom);
          expect(crop.width * h).toBe(crop.height * w);
          expect(Math.abs(crop.x * 2 + crop.width - sensor.width)).toBeLessThanOrEqual(1);
          expect(Math.abs(crop.y * 2 + crop.height - sensor.height)).toBeLessThanOrEqual(1);
          expect(crop.width + w > sensor.width / zoom || crop.height + h > sensor.height / zoom).toBe(true);
        }
      }
      expect(getFrameCrop(sensor, sensor.width / sensor.height, 1)).toEqual({ x: 0, y: 0, ...sensor });
    }
  });

  it("maps taps anywhere in the frame to visible sensor pixels after zoom and mirror", () => {
    const source = { width: 400, height: 300 };
    const crop = normalizeFrameCrop(getFrameCrop(source, 1, 2), source);
    expect(getFrameFocusPoint(crop, { x: 0, y: 0 }, false)).toEqual({ x: 0.3125, y: 0.25 });
    expect(getFrameFocusPoint(crop, { x: 0, y: 0 }, true)).toEqual({ x: 0.6875, y: 0.25 });
    expect(getFrameFocusPoint(crop, { x: 1.1, y: 0.5 }, false)).toBeUndefined();
  });

  it("keeps tap-to-focus accurate across aspect crops, off-center template slots, mirror, and zoom", () => {
    const sensor = { width: 3024, height: 4032 };
    const stage = { width: 390, height: 844 };
    const slotRect = { x: 24, y: 180, width: 220, height: 220 };

    const rearCrop = normalizeFrameCrop(getCaptureCrop(sensor, stage, slotRect, 2, false), sensor);
    const frontCrop = normalizeFrameCrop(getCaptureCrop(sensor, stage, slotRect, 2, true), sensor);

    const rearTap = getFrameFocusPoint(rearCrop, { x: 0.25, y: 0.75 }, false)!;
    const frontTap = getFrameFocusPoint(frontCrop, { x: 0.25, y: 0.75 }, true)!;

    expect(rearTap.x).toBeGreaterThan(0);
    expect(rearTap.x).toBeLessThan(1);
    expect(frontTap.x).toBeCloseTo(1 - rearTap.x, 6);
    expect(frontTap.y).toBeCloseTo(rearTap.y, 6);
  });
});
