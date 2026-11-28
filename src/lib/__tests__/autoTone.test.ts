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
    expect(tone.ev).toBeLessThan(-0.3);
    expect(tone.vibrance).toBeGreaterThanOrEqual(0.12);
    expect(tone.shadows).toBe(0);
    expect(tone.detail).toBe(0.18);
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

  it("applies stronger micro-detail sharpening for front camera shots", () => {
    const rgba = makeSolidBuffer(64, 64, 128, 120, 112);
    const front = computeAutoTone(rgba, 64, 64, { flashFired: false, frontCamera: true });
    const rear = computeAutoTone(rgba, 64, 64, { flashFired: false, frontCamera: false });
    expect(front.detail).toBe(0.32);
    expect(rear.detail).toBe(0.18);
  });
});
