import { describe, expect, it } from "vitest";
import { getCaptureCrop } from "../captureFraming";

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
});
