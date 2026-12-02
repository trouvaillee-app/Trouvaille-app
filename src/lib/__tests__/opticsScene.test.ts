import { describe, expect, it, vi } from "vitest";
import { createLayeredLookRecipe, selectOpticLayer, type CameraLookLayer } from "@/lib/cameraLooks";
import { FILM_OPTIC_GROUPS, parseFilmOptics } from "@/lib/filmOptics";
import { drawFilmOptics, hasRenderableOptics } from "@/lib/filmOpticsRenderer";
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

  it("curates active optics groups (4 Leaks, 6 Flare, 4 Lens) and keeps retired legacy recipe IDs readable", () => {
    expect(FILM_OPTIC_GROUPS.map(({ options }) => options.length)).toEqual([4, 6, 4]);
    expect(parseFilmOptics({ lens: "swirl-soft" })).toEqual({ lens: "swirl-soft" });
    expect(parseFilmOptics({ lens: "holga" })).toEqual({ lens: "holga" });
    expect(parseFilmOptics({ leak: "rainbow-leak", flare: "sun-glare" }))
      .toEqual({ leak: "rainbow-leak", flare: "sun-glare" });
    expect(parseFilmOptics({ flare: "rainbow-ring" })).toEqual({ flare: "rainbow-ring" });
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

  it("renders non-zero visible overlay output for all 14 active Leaks, Flare, and Lens presets without a live source frame", () => {
    interface TrackedSurface {
      drawOps: number;
      nonZeroImagePixels: number;
      maxAlphaUsed: number;
      ctx: CanvasRenderingContext2D;
    }

    const surfaces = new WeakMap<HTMLCanvasElement, TrackedSurface>();
    const makeTracked = (canvas: HTMLCanvasElement): TrackedSurface => {
      const state: TrackedSurface = {
        drawOps: 0,
        nonZeroImagePixels: 0,
        maxAlphaUsed: 0,
        ctx: null as unknown as CanvasRenderingContext2D,
      };
      let globalAlpha = 1;
      const alphaStack: number[] = [];
      const mockGrad = { addColorStop: vi.fn() };
      const ctx = {
        canvas,
        get globalAlpha() { return globalAlpha; },
        set globalAlpha(v: number) { globalAlpha = v; },
        globalCompositeOperation: "source-over",
        fillStyle: "#000",
        strokeStyle: "#000",
        lineWidth: 1,
        lineCap: "butt",
        save() { alphaStack.push(globalAlpha); },
        restore() { globalAlpha = alphaStack.pop() ?? 1; },
        translate() {},
        rotate() {},
        scale() {},
        beginPath() {},
        rect() {},
        clip() {},
        ellipse() {},
        moveTo() {},
        lineTo() {},
        quadraticCurveTo() {},
        roundRect() {},
        clearRect() {},
        createRadialGradient: () => mockGrad,
        createLinearGradient: () => mockGrad,
        createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
        putImageData(img: ImageData) {
          for (let i = 3; i < img.data.length; i += 4) {
            if (img.data[i] > 2) state.nonZeroImagePixels++;
          }
          state.drawOps++;
          state.maxAlphaUsed = Math.max(state.maxAlphaUsed, globalAlpha);
        },
        fillRect() {
          state.drawOps++;
          state.maxAlphaUsed = Math.max(state.maxAlphaUsed, globalAlpha);
        },
        fill() {
          state.drawOps++;
          state.maxAlphaUsed = Math.max(state.maxAlphaUsed, globalAlpha);
        },
        stroke() {
          state.drawOps++;
          state.maxAlphaUsed = Math.max(state.maxAlphaUsed, globalAlpha);
        },
        drawImage(src: HTMLCanvasElement) {
          const srcState = surfaces.get(src);
          if (srcState) {
            state.nonZeroImagePixels += srcState.nonZeroImagePixels;
            state.drawOps += Math.max(1, srcState.drawOps);
          } else {
            state.drawOps++;
          }
          state.maxAlphaUsed = Math.max(state.maxAlphaUsed, globalAlpha);
        },
      } as unknown as CanvasRenderingContext2D;
      state.ctx = ctx;
      return state;
    };

    const getCtxSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
      this: HTMLCanvasElement,
      type: string,
    ) {
      if (type !== "2d") return null;
      let tracked = surfaces.get(this);
      if (!tracked) {
        tracked = makeTracked(this);
        surfaces.set(this, tracked);
      }
      return tracked.ctx;
    } as typeof HTMLCanvasElement.prototype.getContext);

    try {
      for (const group of FILM_OPTIC_GROUPS) {
        for (const opt of group.options) {
          // Verify selectable in both free (1 stock + 1 optic) and dual-preset modes and preserved in recipe
          const singleLayers = selectOpticLayer([{ kind: "stock" }], group.id, opt.id, false);
          expect(singleLayers).toEqual([{ kind: "stock" }, { kind: "optic", category: group.id, id: opt.id }]);
          const singleRecipe = createLayeredLookRecipe("aster-400", singleLayers, true, 80);
          expect(singleRecipe.optics).toEqual({ [group.id]: opt.id });
          expect(singleRecipe.opticsIntensity).toBe(80);
          expect(hasRenderableOptics(singleRecipe.optics)).toBe(true);

          const dualLayers: CameraLookLayer[] = selectOpticLayer([{ kind: "stock" }], group.id, opt.id, true);
          expect(dualLayers).toHaveLength(2);
          const dualRecipe = createLayeredLookRecipe("aster-400", dualLayers, true, 90);
          expect(dualRecipe.optics).toEqual({ [group.id]: opt.id });

          // Verify transparent live overlay (source = undefined) draws visible non-zero optics
          const canvas = document.createElement("canvas");
          canvas.width = 240;
          canvas.height = 320;
          const ctx = canvas.getContext("2d")!;
          const target = surfaces.get(canvas)!;

          drawFilmOptics(ctx, { x: 0, y: 0, width: 240, height: 320 }, singleRecipe.optics!, 85, undefined, 42);
          expect(target.drawOps, `${group.id}:${opt.id} should emit draw calls`).toBeGreaterThan(0);
          expect(target.maxAlphaUsed, `${group.id}:${opt.id} should draw with positive alpha`).toBeGreaterThan(0.5);
          if (group.id === "leak") {
            expect(target.nonZeroImagePixels, `${group.id}:${opt.id} should generate non-zero leak pixels`).toBeGreaterThan(500);
          }

          // Intensity 0 emits zero draw operations
          const zeroCanvas = document.createElement("canvas");
          zeroCanvas.width = 240;
          zeroCanvas.height = 320;
          const zeroCtx = zeroCanvas.getContext("2d")!;
          drawFilmOptics(zeroCtx, { x: 0, y: 0, width: 240, height: 320 }, singleRecipe.optics!, 0, undefined, 42);
          expect(surfaces.get(zeroCanvas)!.drawOps).toBe(0);
        }
      }
    } finally {
      getCtxSpy.mockRestore();
    }
  });
});
