import { describe, expect, it } from "vitest";
import { computeAutoTone, getSmartLightScale } from "@/lib/autoTone";
import { computeFilmPixelTransform } from "@/lib/filmEngine";
import { createDefaultRecipe, getFilmStock } from "@/lib/filmStocks";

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
    expect(tone.vibrance).toBeLessThanOrEqual(0.22);
    expect(tone.shadows).toBe(0);
    expect(tone.detail).toBe(0);
  });

  it("keeps dark-room direct-flash shadows deep without grey-haze EV lifting", () => {
    const w = 64;
    const h = 64;
    // Pitch-dark room (12) with a small moderately lit foreground subject
    const rgba = makeSolidBuffer(w, h, 12, 12, 12);
    for (let y = 22; y < 38; y++) {
      for (let x = 24; x < 40; x++) {
        const idx = (y * w + x) * 4;
        rgba[idx] = 135;
        rgba[idx + 1] = 118;
        rgba[idx + 2] = 108;
      }
    }
    const tone = computeAutoTone(rgba, w, h, { flashFired: true, frontCamera: false });
    expect(tone.ev).toBeLessThanOrEqual(0.1);
    expect(tone.shadows).toBe(0);
    expect(tone.smartShadow).toBe(0);
    expect(tone.sceneProfile).toBe("flash");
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
    expect(manualOffset.smartEv).toBe(0);
    expect(manualOffset.smartShadow).toBe(0);
  });

  it("rescues dark backlit bimodal scenes with strong smartShadow & highlight guard without grey-haze black lift", () => {
    const w = 64;
    const h = 64;
    // Simulate RAW-1 backlit scene: bright overcast sky top 35% (225), dark foreground/subject bottom 65% (34)
    const rgba = makeSolidBuffer(w, h, 34, 34, 34);
    for (let y = 0; y < Math.floor(h * 0.35); y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        rgba[idx] = 225;
        rgba[idx + 1] = 228;
        rgba[idx + 2] = 232;
      }
    }
    const tone = computeAutoTone(rgba, w, h, { flashFired: false, frontCamera: false });
    expect(tone.version).toBe(2);
    expect(tone.sceneProfile).toBe("backlit");
    expect(tone.smartShadow).toBeGreaterThan(1.2);
    expect(tone.smartHighlight).toBeLessThan(-0.3);
    expect(tone.localContrast).toBeGreaterThan(0.15);

    // Pre-LUT Smart Adaptive lifts shadowed subject cleanly while toeGuard keeps pure black [0,0,0] anchored!
    const stock = getFilmStock("portra-atelier");
    const baseRecipe = { ...createDefaultRecipe("portra-atelier", false), grain: 0, vignette: 0 };
    const smartOn = { ...baseRecipe, autoTone: tone, autoToneEnabled: true };
    const smartOff = { ...baseRecipe, autoTone: tone, autoToneEnabled: false };

    const subjOff = computeFilmPixelTransform(42, 42, 42, 0.5, 0.5, smartOff, stock, 1, false);
    const subjOn = computeFilmPixelTransform(42, 42, 42, 0.5, 0.5, smartOn, stock, 1, false);
    expect(subjOn[0]).toBeGreaterThan(subjOff[0] + 18);

    // Pure black stays pinned (zero milky grey fog!)
    const blkOff = computeFilmPixelTransform(0, 0, 0, 0.5, 0.5, smartOff, stock, 1, false);
    const blkOn = computeFilmPixelTransform(0, 0, 0, 0.5, 0.5, smartOn, stock, 1, false);
    expect(Math.abs(blkOn[0] - blkOff[0])).toBeLessThanOrEqual(2);
  });

  it("distinguishes chiaroscuro portraits (lit subject in dark room) from backlit silhouettes and leaves well-exposed scenes alone", () => {
    const w = 64;
    const h = 64;
    // Chiaroscuro portrait: bright lit shirt/subject in center-bottom + bright window panes, dark timber surroundings
    const chiaroscuro = makeSolidBuffer(w, h, 24, 24, 24);
    for (let y = 0; y < 14; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        chiaroscuro[idx] = 220;
        chiaroscuro[idx + 1] = 220;
        chiaroscuro[idx + 2] = 220;
      }
    }
    for (let y = 26; y < 56; y++) {
      for (let x = 20; x < 44; x++) {
        const idx = (y * w + x) * 4;
        chiaroscuro[idx] = 195;
        chiaroscuro[idx + 1] = 190;
        chiaroscuro[idx + 2] = 185;
      }
    }
    const chTone = computeAutoTone(chiaroscuro, w, h, { flashFired: false, frontCamera: false });

    // Backlit silhouette (same bright top, dark center)
    const silhouette = makeSolidBuffer(w, h, 24, 24, 24);
    for (let y = 0; y < 14; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        silhouette[idx] = 220;
        silhouette[idx + 1] = 220;
        silhouette[idx + 2] = 220;
      }
    }
    const silTone = computeAutoTone(silhouette, w, h, { flashFired: false, frontCamera: false });
    expect(chTone.smartShadow!).toBeLessThan(silTone.smartShadow! - 0.35);

    // Well-exposed scene: zero false lift
    const well = makeSolidBuffer(w, h, 130, 130, 130);
    const wellTone = computeAutoTone(well, w, h, { flashFired: false, frontCamera: false });
    expect(wellTone.smartEv).toBe(0);
    expect(wellTone.smartShadow).toBe(0);
    expect(wellTone.sceneProfile).toBe("normal");

    // Stock scaling: monochrome & high-punch stocks attenuate smartShadow cleanly
    expect(getSmartLightScale(getFilmStock("noir-800"))).toBeLessThan(0.85);
    expect(getSmartLightScale(getFilmStock("portra-atelier"))).toBe(1);
  });
});
