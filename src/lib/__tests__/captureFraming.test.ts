import { describe, expect, it } from "vitest";
import {
  clampCameraZoom,
  formatZoomFactor,
  getActiveZoomStop,
  getCaptureCrop,
  getFrameCaptureCrop,
} from "../captureFraming";

describe("camera framing", () => {
  const source = { width: 1440, height: 1080 };
  const viewfinder = { width: 360, height: 720 };

  it("maps the visible 3:4 frame into a landscape camera source", () => {
    expect(getCaptureCrop(source, viewfinder, { x: 0, y: 90, width: 360, height: 480 }, 1))
      .toEqual({ x: 450, y: 135, width: 540, height: 720 });
  });

  it("keeps an off-center 9:16 frame aligned with the viewfinder at 2×", () => {
    expect(getCaptureCrop(source, viewfinder, { x: 27, y: 72, width: 306, height: 544 }, 2))
      .toEqual({ x: 605.25, y: 324, width: 229.5, height: 408 });
  });

  it("frames 1x close to full sensor and 0.5x at full limiting sensor edge without negative offsets", () => {
    const portraitSource = { width: 1080, height: 1440 };
    const frame = { width: 360, height: 480 };

    const crop05 = getFrameCaptureCrop(portraitSource, frame, 0.5, false);
    expect(crop05.x).toBeGreaterThanOrEqual(0);
    expect(crop05.y).toBeGreaterThanOrEqual(0);
    expect(crop05.width).toBeCloseTo(1080, 1);
    expect(crop05.height).toBeCloseTo(1440, 1);

    const crop10 = getFrameCaptureCrop(portraitSource, frame, 1, false);
    expect(crop10.x).toBeGreaterThan(0);
    expect(crop10.y).toBeGreaterThan(0);
    expect(crop10.width / portraitSource.width).toBeCloseTo(1 / 1.15, 2);

    const crop20 = getFrameCaptureCrop(portraitSource, frame, 2, false);
    const crop30 = getFrameCaptureCrop(portraitSource, frame, 3, false);
    expect(crop20.width).toBeCloseTo(crop10.width / 2, 1);
    expect(crop30.width).toBeCloseTo(crop10.width / 3, 1);

    const hwCrop05 = getFrameCaptureCrop(portraitSource, frame, 0.5, true);
    expect(hwCrop05.width).toBeCloseTo(1080, 1);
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

  it("preserves the full source at 1× in either orientation until the user zooms in", () => {
    for (const sensor of [source, { width: 1080, height: 1440 }]) {
      for (const zoom of [0.5, 1]) {
        expect(getFrameCaptureCrop(sensor, "full", zoom)).toEqual({ x: 0, y: 0, ...sensor });
      }
      expect(getFrameCaptureCrop(sensor, "full", 2)).toEqual({
        x: sensor.width / 4, y: sensor.height / 4,
        width: sensor.width / 2, height: sensor.height / 2,
      });
    }
  });
});
