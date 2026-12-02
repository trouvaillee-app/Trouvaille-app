import { describe, expect, it } from "vitest";
import { computeAutoTone } from "@/lib/autoTone";

function makeSolidBuffer(w: number, h: number, r: number, g: number, b: number): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    buf[i * 4] = r;
    buf[i * 4 + 1] = g;
    buf[i * 4 + 2] = b;
    buf[i * 4 + 3] = 255;
  }
  return buf;
}

describe("computeAutoTone", () => {
  it("pulls down overexposed flash face and boosts vibrance", () => {
    const w = 64;
    const h = 64;
    const rgba = makeSolidBuffer(w, h, 40, 40, 40);
    for (let y = 16; y < 44; y++) {
      for (let x = 18; x < 46; x++) {
        const idx = (y * w + x) * 4;
        rgba[idx] = 245;
        rgba[idx + 1] = 215;
        rgba[idx + 2] = 200;
      }
    }
    const tone = computeAutoTone(rgba, w, h, { flashFired: true, frontCamera: false });
    expect(tone.ev).toBeGreaterThanOrEqual(-0.4);
    expect(tone.ev).toBeLessThan(-0.2);
    expect(tone.vibrance).toBeGreaterThanOrEqual(0.12);
    expect(tone.shadows).toBe(0);
    expect(tone.detail).toBe(0);
  });

  it("leaves well-exposed ambient mid-grey near neutral EV", () => {
    const rgba = makeSolidBuffer(64, 64, 118, 118, 118);
    const tone = computeAutoTone(rgba, 64, 64, { flashFired: false, frontCamera: false });
    expect(Math.abs(tone.ev)).toBeLessThan(0.15);
  });

  it("lifts dark ambient scenes gently within +0.6 EV", () => {
    const rgba = makeSolidBuffer(64, 64, 30, 30, 30);
    const tone = computeAutoTone(rgba, 64, 64, { flashFired: false, frontCamera: false });
    expect(tone.ev).toBeGreaterThan(0);
    expect(tone.ev).toBeLessThanOrEqual(0.6);
  });

  it("recovers highlights on a clipped bright sky", () => {
    const w = 64;
    const h = 64;
    const rgba = makeSolidBuffer(w, h, 100, 110, 120);
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        rgba[idx] = 254;
        rgba[idx + 1] = 254;
        rgba[idx + 2] = 252;
      }
    }
    const tone = computeAutoTone(rgba, w, h, { flashFired: false, frontCamera: false });
    expect(tone.highlights).toBeLessThan(0);
  });

  it("caps ambient positive EV by p99 so bright patches do not clip past 1.0", () => {
    const w = 64;
    const h = 64;
    // 90% dark pixels, 10% bright sky/window pixels (~0.87 linear)
    const rgba = makeSolidBuffer(w, h, 30, 30, 30);
    const brightRows = Math.ceil(h * 0.1);
    for (let y = 0; y < brightRows; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        rgba[idx] = 240;
        rgba[idx + 1] = 240;
        rgba[idx + 2] = 240;
      }
    }
    const tone = computeAutoTone(rgba, w, h, { flashFired: false, frontCamera: false });
    const p99Linear = ((240 / 255 + 0.055) / 1.055) ** 2.4;
    expect(p99Linear * 2 ** tone.ev).toBeLessThanOrEqual(1);
  });

  it("disables artificial digital sharpening so film grain constitutes analog edges naturally", () => {
    const rgba = makeSolidBuffer(64, 64, 128, 120, 112);
    const front = computeAutoTone(rgba, 64, 64, { flashFired: false, frontCamera: true });
    const rear = computeAutoTone(rgba, 64, 64, { flashFired: false, frontCamera: false });
    expect(front.detail).toBe(0);
    expect(rear.detail).toBe(0);
  });

  it("skips automatic EV and shadow lift when manual EV override or non-zero lightOffset is active", () => {
    const darkRgba = makeSolidBuffer(64, 64, 30, 30, 30);
    const auto = computeAutoTone(darkRgba, 64, 64, { flashFired: false, frontCamera: false });
    expect(auto.ev).toBeGreaterThan(0);

    const manualFlag = computeAutoTone(darkRgba, 64, 64, {
      flashFired: false,
      frontCamera: false,
      manualEvActive: true,
    });
    expect(manualFlag.ev).toBe(0);
    expect(manualFlag.shadows).toBe(0);
    expect(manualFlag.detail).toBe(0);

    const manualOffset = computeAutoTone(darkRgba, 64, 64, {
      flashFired: false,
      frontCamera: false,
      lightOffset: -0.7,
    });
    expect(manualOffset.ev).toBe(0);
    expect(manualOffset.shadows).toBe(0);
  });
});
