import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultRecipe } from "@/lib/filmStocks";
import {
  applyCameraDeepLinkStock,
  confirmSwitchRollStock,
  createInitialAppState,
  getActiveRoll,
  parseCameraDeepLinkStock,
} from "@/lib/rollStorage";
import type { RollPhotoItem } from "@/types";

const beginExportMock = vi.fn();
const appendFrameMock = vi.fn();
const finishExportMock = vi.fn();
const cancelExportMock = vi.fn();
const isNativeVideoExportAvailableMock = vi.fn();
const resolveVideoPlaybackUrlMock = vi.fn();

vi.mock("@/lib/nativeVideoExport", () => ({
  isNativeVideoExportAvailable: () => isNativeVideoExportAvailableMock(),
  beginExport: (...args: unknown[]) => beginExportMock(...args),
  appendFrame: (...args: unknown[]) => appendFrameMock(...args),
  finishExport: (...args: unknown[]) => finishExportMock(...args),
  cancelExport: (...args: unknown[]) => cancelExportMock(...args),
}));

vi.mock("@/lib/videoStorage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/videoStorage")>();
  return {
    ...actual,
    resolveVideoPlaybackUrl: (...args: unknown[]) => resolveVideoPlaybackUrlMock(...args),
  };
});

import { renderRecipeCardToDataUrl } from "@/lib/recipeCard";
import { renderComposedPieceToCanvas } from "@/lib/posterComposer";
import { exportComposedVideo } from "@/lib/composeVideoEngine";

const originalImage = globalThis.Image;
const originalGetContext = HTMLCanvasElement.prototype.getContext;
const originalToDataURL = HTMLCanvasElement.prototype.toDataURL;

function makeMockCanvasContext(canvas?: HTMLCanvasElement) {
  const fillTexts: Array<{ text: string; font: string }> = [];
  const strokeTexts: string[] = [];
  const filtersSet: string[] = [];
  let currentFont = "";
  let currentFilter = "none";

  const gradient = { addColorStop: vi.fn() };
  const ctx = {
    canvas: canvas ?? ({ width: 1080, height: 1350 } as HTMLCanvasElement),
    get font() { return currentFont; },
    set font(v: string) { currentFont = v; },
    get filter() { return currentFilter; },
    set filter(v: string) {
      currentFilter = v;
      filtersSet.push(v);
    },
    fillStyle: "",
    strokeStyle: "",
    globalAlpha: 1,
    globalCompositeOperation: "source-over",
    lineWidth: 1,
    lineJoin: "miter",
    lineCap: "butt",
    miterLimit: 10,
    shadowColor: "",
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    textAlign: "left",
    textBaseline: "alphabetic",
    imageSmoothingEnabled: true,
    imageSmoothingQuality: "high",
    save: vi.fn(),
    restore: vi.fn(),
    scale: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    setTransform: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arc: vi.fn(),
    arcTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    bezierCurveTo: vi.fn(),
    rect: vi.fn(),
    roundRect: vi.fn(),
    clip: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    clearRect: vi.fn(),
    setLineDash: vi.fn(),
    drawImage: vi.fn(),
    createLinearGradient: vi.fn(() => gradient),
    createRadialGradient: vi.fn(() => gradient),
    measureText: vi.fn((text: string) => ({ width: Math.max(10, text.length * 14) })),
    fillText: vi.fn((text: string) => {
      fillTexts.push({ text, font: currentFont });
    }),
    strokeText: vi.fn((text: string) => {
      strokeTexts.push(text);
    }),
    getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => ({
      width: w,
      height: h,
      data: new Uint8ClampedArray(Math.max(4, w * h * 4)),
    })),
    putImageData: vi.fn(),
  };

  return { ctx, fillTexts, strokeTexts, filtersSet };
}

beforeEach(() => {
  beginExportMock.mockReset();
  appendFrameMock.mockReset();
  finishExportMock.mockReset();
  cancelExportMock.mockReset().mockResolvedValue(undefined);
  isNativeVideoExportAvailableMock.mockReset();
  resolveVideoPlaybackUrlMock.mockReset();
});

afterEach(() => {
  globalThis.Image = originalImage;
  HTMLCanvasElement.prototype.getContext = originalGetContext;
  HTMLCanvasElement.prototype.toDataURL = originalToDataURL;
  document.querySelectorAll("[data-compose-video-host]").forEach((el) => el.remove());
});

describe("Widget deep-link preset sync helpers", () => {
  it("parses valid camera stock deep links and switches hydrated state from Nemesis to Meraki", () => {
    expect(parseCameraDeepLinkStock("trouvaille://camera?stock=cine-2383")).toBe("cine-2383");
    expect(parseCameraDeepLinkStock("trouvaille://camera?stock=unknown-stock")).toBeNull();
    expect(parseCameraDeepLinkStock("trouvaille://recipe?code=abc")).toBeNull();

    const hydratedNemesis = confirmSwitchRollStock(createInitialAppState(), "dramatic-neutral");
    expect(getActiveRoll(hydratedNemesis).stock).toBe("dramatic-neutral");

    const applied = applyCameraDeepLinkStock(hydratedNemesis, "trouvaille://camera?stock=cine-2383");
    expect(applied).not.toBeNull();
    expect(applied!.stock).toBe("cine-2383");
    expect(getActiveRoll(applied!.nextState).stock).toBe("cine-2383");
  });
});

describe("Recipe Card dark theme white WebP logo", () => {
  it("loads /logo-mark-light.webp in dark theme without ctx.filter invert, and /logo-mark-dark.png in light theme", async () => {
    const loadedSrcs: string[] = [];
    class MockImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      naturalWidth = 430;
      naturalHeight = 640;
      complete = true;
      private _src = "";
      get src() { return this._src; }
      set src(value: string) {
        this._src = value;
        loadedSrcs.push(value);
        queueMicrotask(() => this.onload?.());
      }
    }
    globalThis.Image = MockImage as unknown as typeof Image;

    const mock = makeMockCanvasContext();
    HTMLCanvasElement.prototype.getContext = vi.fn(function (this: HTMLCanvasElement) {
      mock.ctx.canvas = this;
      return mock.ctx;
    }) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.toDataURL = vi.fn(() => "data:image/jpeg;base64,CARD");

    const recipe = createDefaultRecipe("cine-2383", false);
    await renderRecipeCardToDataUrl({ photoUrl: "data:image/jpeg;base64,PHOTO", name: "Meraki Cine", recipe, theme: "dark" });
    expect(loadedSrcs).toContain("/logo-mark-light.webp");
    expect(mock.filtersSet.some((f) => f.includes("invert"))).toBe(false);

    loadedSrcs.length = 0;
    await renderRecipeCardToDataUrl({ photoUrl: "data:image/jpeg;base64,PHOTO", name: "Meraki Cine", recipe, theme: "light" });
    expect(loadedSrcs).toContain("/logo-mark-dark.png");
  });
});

describe("Cinephile clean bold headline", () => {
  it("renders THE QUIET HOURS in standard 700 bold sans-serif with zero strokeText bloat", async () => {
    class MockImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      naturalWidth = 16;
      naturalHeight = 20;
      complete = true;
      private _src = "";
      get src() { return this._src; }
      set src(value: string) {
        this._src = value;
        queueMicrotask(() => this.onload?.());
      }
    }
    globalThis.Image = MockImage as unknown as typeof Image;

    const mock = makeMockCanvasContext();
    HTMLCanvasElement.prototype.getContext = vi.fn(function (this: HTMLCanvasElement) {
      mock.ctx.canvas = this;
      return mock.ctx;
    }) as unknown as typeof HTMLCanvasElement.prototype.getContext;

    const photo: RollPhotoItem = {
      id: "ph_1",
      originalDataUrl: "data:image/jpeg;base64,TEST",
      caption: "Still",
      createdAt: "2026-12-06T00:00:00.000Z",
      source: "capture",
      recipe: { ...createDefaultRecipe("cine-2383", false), base: "original" },
    };

    const canvas = document.createElement("canvas");
    await renderComposedPieceToCanvas(canvas, {
      layout: "cinephile",
      aspect: "4:5",
      title: "The Quiet Hours",
      subtitle: "",
      textFields: { title: "The Quiet Hours", body: "Late afternoon light." },
      showTitle: true,
      titleFont: "condensed",
      showCredits: false,
      photos: [photo],
    }, { scale: 0.5 });

    const headlineDraw = mock.fillTexts.find((entry) => entry.text === "THE QUIET HOURS");
    expect(headlineDraw).toBeDefined();
    expect(headlineDraw!.font).toMatch(/^700 /);
    expect(headlineDraw!.font).not.toContain("Bebas Neue");
    expect(mock.strokeTexts).not.toContain("THE QUIET HOURS");
  });
});

describe("Compose video export reliability & pipelining", () => {
  it("mounts export decoder in DOM, caps resolution, uses unique outputName, pipelines frames in order, and cleans up", async () => {
    isNativeVideoExportAvailableMock.mockReturnValue(true);
    resolveVideoPlaybackUrlMock.mockResolvedValue({ url: "blob:mock-video" });
    beginExportMock.mockResolvedValue({ jobId: "job-1" });

    const appendedIndices: number[] = [];
    let sawMountedVideoDuringExport = false;
    appendFrameMock.mockImplementation(async ({ frameIndex }: { frameIndex: number }) => {
      if (document.querySelector("[data-compose-video-host] video")) {
        sawMountedVideoDuringExport = true;
      }
      appendedIndices.push(frameIndex);
    });
    finishExportMock.mockResolvedValue({
      filePath: "/Documents/pieces/quiet-cinephile-abc.mp4",
      webPath: "trouvaille-cam://media/pieces/quiet-cinephile-abc.mp4",
      durationSec: 0.25,
      savedToPhotos: true,
    });

    const mock = makeMockCanvasContext();
    HTMLCanvasElement.prototype.getContext = vi.fn(function (this: HTMLCanvasElement) {
      mock.ctx.canvas = this;
      return mock.ctx;
    }) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.toDataURL = vi.fn(() => "data:image/jpeg;base64,FRAME");

    // Simulate <video> load & seek completion in jsdom
    const origCreateElement = document.createElement.bind(document);
    const createSpy = vi.spyOn(document, "createElement").mockImplementation(((tagName: string) => {
      const el = origCreateElement(tagName);
      if (tagName.toLowerCase() === "video") {
        const v = el as HTMLVideoElement;
        Object.defineProperty(v, "readyState", { value: 4, configurable: true });
        Object.defineProperty(v, "videoWidth", { value: 16, configurable: true });
        Object.defineProperty(v, "videoHeight", { value: 28, configurable: true });
        Object.defineProperty(v, "duration", { value: 1.0, configurable: true });
        let curT = 0;
        Object.defineProperty(v, "currentTime", {
          get: () => curT,
          set: (next: number) => {
            curT = next;
            queueMicrotask(() => v.dispatchEvent(new Event("seeked")));
          },
          configurable: true,
        });
        v.load = vi.fn(() => {
          queueMicrotask(() => v.dispatchEvent(new Event("loadeddata")));
        });
        v.play = vi.fn().mockResolvedValue(undefined);
        v.pause = vi.fn();
      }
      return el;
    }) as typeof document.createElement);

    try {
      const videoPhoto: RollPhotoItem = {
        id: "vid_1",
        originalDataUrl: "data:image/jpeg;base64,POSTER",
        caption: "Clip",
        createdAt: "2026-12-06T00:00:00.000Z",
        source: "capture",
        mediaType: "video",
        videoUri: "trouvaille-cam://media/videos/clip.mp4",
        videoFilePath: "/Documents/videos/clip.mp4",
        videoMeta: { durationSec: 0.25, width: 1080, height: 1920, fps: 24, hasAudio: false },
        recipe: { ...createDefaultRecipe("cine-2383", false), base: "original" },
      };

      const res = await exportComposedVideo({
        renderOptions: {
          layout: "cinephile",
          aspect: "9:16",
          title: "The Quiet Hours",
          subtitle: "",
          showTitle: true,
          titleFont: "instrument-italic",
          showCredits: false,
          photos: [videoPhoto],
        },
        highResExport: true,
        fps: 24,
        outputName: "quiet-cinephile",
      });

      expect(sawMountedVideoDuringExport).toBe(true);
      expect(document.querySelector("[data-compose-video-host]")).toBeNull();
      expect(beginExportMock).toHaveBeenCalledTimes(1);
      const beginArgs = beginExportMock.mock.calls[0][0];
      expect(beginArgs.outputName).toMatch(/^quiet-cinephile-[a-z0-9]+$/);
      expect(beginArgs.width * beginArgs.height).toBeLessThanOrEqual(1440 * 1920);
      expect(appendedIndices).toEqual([0, 1, 2, 3, 4, 5]);
      expect(res.filePath).toBe("/Documents/pieces/quiet-cinephile-abc.mp4");
    } finally {
      createSpy.mockRestore();
    }
  }, 15000);
});
