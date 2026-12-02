import { describe, expect, it } from "vitest";
import { FILM_OPTIC_GROUPS, parseFilmOptics } from "@/lib/filmOptics";
import { analyzeOpticLight, blurLightMask } from "@/lib/opticsScene";

const width = 48;
const height = 32;

function scene(background: number, lampX?: number) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const value = lampX !== undefined && Math.hypot(x - lampX, y - 10) <= 2 ? 255 : background;
      pixels.set([value, value, value, 255], (y * width + x) * 4);
    }
  }
  return analyzeOpticLight(pixels, width, height);
}

describe("adaptive optics", () => {
  it("does not emit flare from either a dark or a flat bright image", () => {
    for (const level of [26, 225, 255]) {
      const { mask, lights } = scene(level);
      expect(lights).toEqual([]);
      expect(mask.every((value) => value === 0)).toBe(true);
    }
  });

  it("anchors a light to the actual highlight and follows it across the frame", () => {
    const left = scene(24, 8);
    const right = scene(24, 38);
    expect(left.lights).toHaveLength(1);
    expect(right.lights).toHaveLength(1);
    expect(left.lights[0].x).toBeCloseTo(8.5 / width, 2);
    expect(right.lights[0].x).toBeCloseTo(38.5 / width, 2);
    expect(left.lights[0].y).toBeCloseTo(10.5 / height, 2);
  });

  it("spreads a light further in the horizontal direction for streak effects", () => {
    const mask = new Float32Array(15 * 15);
    mask[7 * 15 + 7] = 1;
    const blurred = blurLightMask(mask, 15, 15, 4, 1);
    expect(blurred[7 * 15 + 11]).toBeGreaterThan(0);
    expect(blurred[11 * 15 + 7]).toBe(0);
    expect(blurred.reduce((sum, value) => sum + value, 0)).toBeCloseTo(1);
  });

  it("curates active optics groups and keeps existing saved legacy recipe IDs readable", () => {
    expect(FILM_OPTIC_GROUPS.map(({ options }) => options.length)).toEqual([8, 8, 3]);
    expect(parseFilmOptics({ lens: "holga" })).toEqual({ lens: "holga" });
    expect(parseFilmOptics({ patina: "fiber-paper" })).toEqual({ patina: "fiber-paper" });
    expect(parseFilmOptics({ leak: "sunbeam", flare: "anamorphic", patina: "soft-bloom" }))
      .toEqual({ leak: "sunbeam", flare: "anamorphic", patina: "soft-bloom" });
    expect(parseFilmOptics({ leak: "edge-leak", flare: "diffusion", patina: "scan-dust" }))
      .toEqual({ leak: "edge-leak", flare: "diffusion", patina: "scan-dust" });
    expect(parseFilmOptics({ leak: "leader-flash", flare: "soft-mist" }))
      .toEqual({ leak: "leader-flash", flare: "soft-mist" });
    expect(parseFilmOptics({ leak: "gate-fog", flare: "tungsten-trail" }))
      .toEqual({ leak: "gate-fog", flare: "tungsten-trail" });
  });
});
