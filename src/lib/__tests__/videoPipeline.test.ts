import { Capacitor } from "@capacitor/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RollPhotoItem } from "@/types";
import { createDefaultRecipe } from "../filmStocks";
import { CAMERA_FRAME_PRESETS, getAllowedAspects } from "../framePresets";
import {
  buildAudioPlan,
  collectUniqueVideos,
  ComposeVideoSession,
  computeComposedDuration,
  getClipTrimBounds,
  loopTimeForClip,
  MAX_COMPOSED_VIDEO_DURATION_SEC,
  MAX_UNIQUE_VIDEOS_PER_PIECE,
} from "../composeVideoEngine";
import {
  extractNativeMediaRelativePath,
  resolveVideoPlaybackUrl,
  toNativeIosMediaUrl,
} from "../videoStorage";
import {
  alignEvenDimension,
  computeComposedDimensions,
  renderComposedPieceToCanvas,
  type RenderEnv,
} from "../posterComposer";
import {
  PHOTO_ASPECT_CHOICES,
  VIDEO_ASPECT_CHOICES,
  VIDEO_ASPECT_RATIOS,
  computeAnalogMotionFrame,
  formatVideoDuration,
  videoSizeForAspect,
} from "../videoExposure";
import {
  VIDEO_CADENCES,
  VIDEO_PRESETS,
  createVideoPresetRecipe,
  getVideoPreset,
} from "../videoPresets";
import {
  PREFERRED_VIDEO_MIME_TYPES,
  VIDEO_RECORDING_BITRATE_BPS,
  getSupportedVideoMimeTypes,
  pickPreferredVideoMimeType,
  recordCameraClip,
} from "../cameraRecording";

function makePhoto(id: string): RollPhotoItem {
  return {
    id,
    originalDataUrl: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
    createdAt: "2026-06-01T12:00:00.000Z",
    source: "capture",
    recipe: createDefaultRecipe("aster-400", false),
  };
}

function makeVideo(
  id: string,
  meta: Partial<NonNullable<RollPhotoItem["videoMeta"]>> = {},
  extras: Partial<RollPhotoItem> = {},
): RollPhotoItem {
  return {
    id,
    mediaType: "video",
    originalDataUrl: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
    videoUri: `__idb_video__:${id}`,
    videoFilePath: `/var/mobile/Documents/videos/${id}.mp4`,
    createdAt: "2026-06-01T12:00:00.000Z",
    source: "capture",
    recipe: createDefaultRecipe("cobalt-200", false),
    videoMeta: {
      durationSec: 4,
      width: 1080,
      height: 1920,
      fps: 24,
      hasAudio: true,
      ...meta,
    },
    ...extras,
  };
}

function createMock2DContext(
  canvas: HTMLCanvasElement,
  onDrawImage?: (source: CanvasImageSource) => void,
  getPixelFill?: () => [number, number, number],
) {
  const gradientStub = { addColorStop: vi.fn() };
  return {
    canvas,
    fillStyle: "#000",
    strokeStyle: "#000",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    font: "16px sans-serif",
    textAlign: "left",
    textBaseline: "alphabetic",
    globalAlpha: 1,
    globalCompositeOperation: "source-over",
    filter: "none",
    shadowBlur: 0,
    shadowColor: "transparent",
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    imageSmoothingEnabled: true,
    imageSmoothingQuality: "high",
    save: vi.fn(),
    restore: vi.fn(),
    setTransform: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    scale: vi.fn(),
    clip: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    bezierCurveTo: vi.fn(),
    arc: vi.fn(),
    arcTo: vi.fn(),
    ellipse: vi.fn(),
    rect: vi.fn(),
    roundRect: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    clearRect: vi.fn(),
    fillText: vi.fn(),
    strokeText: vi.fn(),
    setLineDash: vi.fn(),
    measureText: vi.fn((text: string) => ({ width: text.length * 10 })),
    createLinearGradient: vi.fn(() => gradientStub),
    createRadialGradient: vi.fn(() => gradientStub),
    createPattern: vi.fn(() => ({})),
    drawImage: vi.fn((source: CanvasImageSource) => {
      onDrawImage?.(source);
    }),
    getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => {
      const data = new Uint8ClampedArray(w * h * 4);
      const [r, g, b] = getPixelFill ? getPixelFill() : [180, 110, 82];
      for (let i = 0; i < data.length; i += 4) {
        data[i] = r;
        data[i + 1] = g;
        data[i + 2] = b;
        data[i + 3] = 255;
      }
      return { data, width: w, height: h };
    }),
    putImageData: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("composeVideoEngine pure pipeline rules", () => {
  it("deduplicates videos by id, skips photos, and enforces MAX_UNIQUE_VIDEOS_PER_PIECE = 4", () => {
    expect(MAX_UNIQUE_VIDEOS_PER_PIECE).toBe(4);
    expect(MAX_COMPOSED_VIDEO_DURATION_SEC).toBe(15);

    const p1 = makePhoto("p1");
    const v1 = makeVideo("v1");
    const v2 = makeVideo("v2");
    const v3 = makeVideo("v3");
    const v4 = makeVideo("v4");
    const v5 = makeVideo("v5");

    // 15-cell cyclic grid with 2 unique videos -> only 2 unique decoders
    const cyclicGrid = Array.from({ length: 15 }, (_, idx) => (idx % 2 === 0 ? v1 : v2));
    expect(collectUniqueVideos(cyclicGrid).map((v) => v.id)).toEqual(["v1", "v2"]);

    // Mixed duplicates + 5 unique videos -> capped at 4 in first-seen order
    const mixed = [p1, v1, v2, v1, p1, v3, v2, v4, v5];
    expect(collectUniqueVideos(mixed).map((v) => v.id)).toEqual(["v1", "v2", "v3", "v4"]);
  });

  it("computes composed duration for longest/shortest with trim bounds and 15s cap", () => {
    const shortClip = makeVideo("short", { durationSec: 6, trimStart: 1.5, trimEnd: 3.5 }); // 2.0s trimmed
    const midClip = makeVideo("mid", { durationSec: 8, trimStart: 0, trimEnd: 5.5 }); // 5.5s trimmed
    const longClip = makeVideo("long", { durationSec: 28 }); // 28s -> capped at 15s

    expect(getClipTrimBounds(shortClip)).toEqual({ trimStart: 1.5, trimEnd: 3.5, duration: 2 });
    expect(computeComposedDuration([makePhoto("p1")], "longest")).toBe(0);
    expect(computeComposedDuration([shortClip, midClip], "longest")).toBe(5.5);
    expect(computeComposedDuration([shortClip, midClip], "shortest")).toBe(2);
    expect(computeComposedDuration([shortClip, longClip], "longest")).toBe(15);
    expect(computeComposedDuration([shortClip, longClip], "longest", 10)).toBe(10);
    expect(computeComposedDuration([shortClip, longClip], "shortest")).toBe(2);
  });

  it("clamps loopTimeForClip safely inside [trimStart, trimEnd - 0.04] to avoid EOF stalls", () => {
    const start = 1.0;
    const end = 3.0;
    const safeMax = end - 0.04;

    for (const master of [0, 0.5, 1.97, 1.999, 2.0, 2.5, 5.99, 14.99, -0.5, Number.NaN]) {
      const t = loopTimeForClip(master, start, end);
      expect(t).toBeGreaterThanOrEqual(start);
      expect(t).toBeLessThanOrEqual(safeMax);
    }

    // Exact boundary wraps cleanly back to trimStart
    expect(loopTimeForClip(2.0, 1.0, 3.0)).toBeCloseTo(1.0, 5);
    expect(loopTimeForClip(1.995, 1.0, 3.0)).toBeCloseTo(2.96, 5);
    // Tiny span never exceeds start
    expect(loopTimeForClip(0.5, 2.0, 2.02)).toBe(2.0);
  });

  it("builds audio plans for 1 video, 2+ videos (default Slot #1), slot target, equal-power mix, and mute", () => {
    const p1 = makePhoto("p1");
    const v1 = makeVideo("v1", { durationSec: 5, trimStart: 0.5, trimEnd: 4.5, hasAudio: true });
    const v2 = makeVideo("v2", { durationSec: 3, hasAudio: true });
    const v3 = makeVideo("v3", { durationSec: 4, hasAudio: true });
    const vSilent = makeVideo("vSilent", { durationSec: 3, hasAudio: false });
    const vMuted = makeVideo("vMuted", { durationSec: 3, hasAudio: true, muted: true });

    // Single video: active unless muted
    const singlePlan = buildAudioPlan([v1], "primary");
    expect(singlePlan).toHaveLength(1);
    expect(singlePlan[0]).toMatchObject({
      photoId: "v1",
      slotIndex: 0,
      trimStart: 0.5,
      trimEnd: 4.5,
      volume: 1,
      loop: true,
    });
    expect(buildAudioPlan([v1], "mute")).toEqual([]);

    // 2+ videos default "primary": picks first audible slot (Slot #1 / index 1 after photo)
    const primaryTwo = buildAudioPlan([p1, v1, v2], "primary");
    expect(primaryTwo).toHaveLength(1);
    expect(primaryTwo[0]).toMatchObject({ photoId: "v1", slotIndex: 1, volume: 1 });

    // Explicit "slot" targeting
    const slotTwo = buildAudioPlan([p1, v1, v2], "slot", 2);
    expect(slotTwo).toHaveLength(1);
    expect(slotTwo[0]).toMatchObject({ photoId: "v2", slotIndex: 2, volume: 1 });
    // Targeting a muted video slot honors silence
    expect(buildAudioPlan([v1, vMuted], "slot", 1)).toEqual([]);

    // "mix": equal-power 1/sqrt(N), skips silent/muted & deduplicates repeated clips
    const mixPlan = buildAudioPlan([v1, vSilent, v2, v1, vMuted, v3], "mix");
    expect(mixPlan.map((t) => t.photoId)).toEqual(["v1", "v2", "v3"]);
    const expectedGain = 1 / Math.sqrt(3);
    for (const track of mixPlan) {
      expect(track.volume).toBeCloseTo(expectedGain, 6);
    }

    // "mute": empty plan
    expect(buildAudioPlan([v1, v2, v3], "mute")).toEqual([]);
  });
});

describe("posterComposer video alignment, paletteCache stability & mixed rendering", () => {
  it("enforces even-pixel H.264 dimensions across ALL 86 active presets and all allowed aspects", () => {
    expect(CAMERA_FRAME_PRESETS).toHaveLength(86);
    expect(alignEvenDimension(675)).toBe(676);
    expect(alignEvenDimension(540)).toBe(540);
    expect(alignEvenDimension(1)).toBe(2);

    for (const preset of CAMERA_FRAME_PRESETS) {
      const aspects = getAllowedAspects(preset.id);
      for (const aspect of aspects) {
        for (const targetWidth of [540, 1080]) {
          const { width, height } = computeComposedDimensions(preset.id, aspect, targetWidth);
          expect(width % 2, `${preset.id}@${aspect}@${targetWidth} width`).toBe(0);
          expect(height % 2, `${preset.id}@${aspect}@${targetWidth} height`).toBe(0);
          expect(width).toBeGreaterThanOrEqual(2);
          expect(height).toBeGreaterThanOrEqual(2);
        }
      }
    }
  });

  it("keeps paletteCache stable across frames and renders mixed Photo + Video canvas sources", async () => {
    let pixelFill: [number, number, number] = [210, 95, 70];
    const drawnSources: CanvasImageSource[] = [];

    const ctxMap = new WeakMap<HTMLCanvasElement, CanvasRenderingContext2D>();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
      this: HTMLCanvasElement,
      type: string,
    ) {
      if (type !== "2d") return null;
      let ctx = ctxMap.get(this);
      if (!ctx) {
        ctx = createMock2DContext(
          this,
          (src) => drawnSources.push(src),
          () => pixelFill,
        );
        ctxMap.set(this, ctx);
      }
      return ctx;
    } as typeof HTMLCanvasElement.prototype.getContext);

    class MockImage {
      crossOrigin = "";
      naturalWidth = 800;
      naturalHeight = 1000;
      complete = false;
      onload: (() => void) | null = null;
      onerror: ((err: unknown) => void) | null = null;
      private _src = "";
      get src() { return this._src; }
      set src(val: string) {
        this._src = val;
        this.complete = true;
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal("Image", MockImage);

    // 1. Verify paletteCache stability across video frames on polaroid-aura
    const videoItem = makeVideo("vid-aura", { durationSec: 4 }, { captureRotation: 90 });
    const gradedVideoCanvas = document.createElement("canvas");
    gradedVideoCanvas.width = 540;
    gradedVideoCanvas.height = 540;

    const auraEnv: Partial<RenderEnv> = {
      scale: 0.5,
      gradedVideoFrames: new Map([[videoItem.id, gradedVideoCanvas]]),
      paletteCache: new Map(),
      slotCanvasPool: new Map(),
      frameIndex: 0,
    };

    const outCanvas = document.createElement("canvas");
    const dim0 = await renderComposedPieceToCanvas(
      outCanvas,
      {
        layout: "polaroid-aura",
        aspect: "4:5",
        title: "Golden Hour",
        titleFont: "instrument-italic",
        paperTone: "black",
        photos: [videoItem],
      },
      auraEnv,
    );
    expect(dim0.width % 2).toBe(0);
    expect(dim0.height % 2).toBe(0);
    expect(auraEnv.paletteCache!.size).toBe(1);
    const firstPalette = [...auraEnv.paletteCache!.values()][0];

    // Mutate pixel sampling result on frame 1 -> cached palette must remain identical (zero jitter)
    pixelFill = [20, 40, 220];
    auraEnv.frameIndex = 1;
    await renderComposedPieceToCanvas(
      outCanvas,
      {
        layout: "polaroid-aura",
        aspect: "4:5",
        title: "Golden Hour",
        titleFont: "instrument-italic",
        paperTone: "black",
        photos: [videoItem],
      },
      auraEnv,
    );
    expect(auraEnv.paletteCache!.size).toBe(1);
    expect([...auraEnv.paletteCache!.values()][0]).toBe(firstPalette);

    // 2. Verify mixed Photo + Video canvas rendering on a multi-slot frame (polaroid-pinboard)
    drawnSources.length = 0;
    const photoItem = makePhoto("still-1");
    const mixedEnv: Partial<RenderEnv> = {
      scale: 0.5,
      gradedVideoFrames: new Map([[videoItem.id, gradedVideoCanvas]]),
      slotCanvasPool: new Map(),
      paletteCache: new Map(),
      frameIndex: 2,
    };

    const mixedDim = await renderComposedPieceToCanvas(
      outCanvas,
      {
        layout: "polaroid-pinboard",
        aspect: "4:5",
        title: "Weekend Mix",
        titleFont: "handwritten",
        paperTone: "ivory",
        photos: [videoItem, photoItem, videoItem, photoItem],
      },
      mixedEnv,
    );
    expect(mixedDim.width % 2).toBe(0);
    expect(mixedDim.height % 2).toBe(0);
    // Both pre-graded video canvas and photo tile were composited
    expect(drawnSources.includes(gradedVideoCanvas)).toBe(true);
    expect(drawnSources.length).toBeGreaterThanOrEqual(4);

    // 3. Standard Compose renders at 1440px, Pro highRes renders at 3240px (3K), and landscape rotation avoids JPEG re-encode
    const toDataUrlSpy = vi.spyOn(HTMLCanvasElement.prototype, "toDataURL");
    const stdDim = await renderComposedPieceToCanvas(
      outCanvas,
      {
        layout: "sprocket-135",
        aspect: "4:5",
        title: "",
        titleFont: "instrument-italic",
        paperTone: "black",
        photos: [videoItem],
        highRes: false,
      },
      { gradedVideoFrames: new Map([[videoItem.id, gradedVideoCanvas]]), slotCanvasPool: new Map(), paletteCache: new Map() },
    );
    expect(stdDim.width).toBe(1440);
    expect(stdDim.height).toBe(1800);

    const proDim = await renderComposedPieceToCanvas(
      outCanvas,
      {
        layout: "sprocket-135",
        aspect: "4:5",
        title: "",
        titleFont: "instrument-italic",
        paperTone: "black",
        photos: [videoItem],
        highRes: true,
      },
      { gradedVideoFrames: new Map([[videoItem.id, gradedVideoCanvas]]), slotCanvasPool: new Map(), paletteCache: new Map() },
    );
    expect(proDim.width).toBe(3240);
    expect(proDim.height).toBe(4050);

    // Single-slot landscape photo uses lossless canvas rotation (zero JPEG toDataURL re-encode)
    const landscapePhoto = { ...makePhoto("p-land"), captureRotation: 90 as const };
    await renderComposedPieceToCanvas(
      outCanvas,
      {
        layout: "sprocket-135",
        aspect: "4:5",
        title: "",
        titleFont: "instrument-italic",
        paperTone: "black",
        photos: [landscapePhoto],
      },
      { scale: 0.25, slotCanvasPool: new Map(), paletteCache: new Map() },
    );
    expect(toDataUrlSpy).not.toHaveBeenCalled();
  }, 15_000);
});

describe("videoPresets, videoExposure & cameraRecording cinema specs", () => {
  it("exposes cinema aspects (16:9, 2.39:1) for video only and computes even H.264 sizes", () => {
    expect(VIDEO_ASPECT_CHOICES).toContain("16:9");
    expect(VIDEO_ASPECT_CHOICES).toContain("2.39:1");
    expect(PHOTO_ASPECT_CHOICES).toContain("3:2");
    expect(PHOTO_ASPECT_CHOICES).toContain("65:24");
    expect(PHOTO_ASPECT_CHOICES).not.toContain("16:9");
    expect(PHOTO_ASPECT_CHOICES).not.toContain("2.39:1");
    expect(VIDEO_ASPECT_RATIOS["16:9"]).toBeCloseTo(16 / 9, 5);
    expect(VIDEO_ASPECT_RATIOS["2.39:1"]).toBeCloseTo(2.39, 5);
    expect(VIDEO_ASPECT_RATIOS["3:2"]).toBeCloseTo(1.5, 5);
    expect(VIDEO_ASPECT_RATIOS["65:24"]).toBeCloseTo(65 / 24, 5);

    const widescreen = videoSizeForAspect("16:9", 9 / 16, 1920);
    expect(widescreen.width).toBe(1920);
    expect(widescreen.height).toBe(1080);
    expect(widescreen.width % 2).toBe(0);
    expect(widescreen.height % 2).toBe(0);

    const scope = videoSizeForAspect("2.39:1", 9 / 16, 1920);
    expect(scope.width).toBe(1920);
    expect(scope.height % 2).toBe(0);
    expect(scope.width / scope.height).toBeCloseTo(2.39, 2);

    expect(formatVideoDuration(0)).toBe("0:00");
    expect(formatVideoDuration(14.6)).toBe("0:15");
    expect(formatVideoDuration(65)).toBe("1:05");

    const stillMotion = computeAnalogMotionFrame(3, false, false);
    expect(stillMotion).toEqual({ dxNorm: 0, dyNorm: 0, rotRad: 0, flickerDelta: 0 });
    const super8Motion = computeAnalogMotionFrame(3, true, true);
    expect(Math.abs(super8Motion.dxNorm) + Math.abs(super8Motion.dyNorm)).toBeGreaterThan(0);
    expect(Math.abs(super8Motion.flickerDelta)).toBeGreaterThan(0);
  });

  it("provides curated analog cinema video presets including Super-8 18fps, 16mm 24fps, and Hi8 Tape", () => {
    expect(VIDEO_CADENCES.map((c) => c.fps)).toEqual([18, 24, 30]);
    expect(VIDEO_PRESETS.map((p) => p.id)).toEqual([
      "daylight",
      "cinema",
      "super8",
      "compact",
      "noir",
      "16mm",
      "hi8",
    ]);
    const super8 = getVideoPreset("super8");
    expect(super8.defaultFps).toBe(18);
    expect(super8.gateWeave).toBe(true);
    expect(super8.shutterFlicker).toBe(true);
    expect(createVideoPresetRecipe(super8).stock).toBe(super8.stock);

    const reel16 = getVideoPreset("16mm");
    expect(reel16.defaultFps).toBe(24);
    expect(reel16.gateWeave).toBe(true);
    expect(reel16.shutterFlicker).toBe(true);
    expect(reel16.sprocketHalation).toBe(true);

    const hi8 = getVideoPreset("hi8");
    expect(hi8.defaultFps).toBe(30);
    expect(hi8.stock).toBe("ccd-200");
    expect(hi8.chromaBlur).toBe(true);
  });

  it("prefers H.264 High Profile codec and configures 12 Mbps recording bitrate", async () => {
    expect(VIDEO_RECORDING_BITRATE_BPS).toBe(12_000_000);
    expect(PREFERRED_VIDEO_MIME_TYPES[0]).toBe("video/mp4;codecs=avc1.640028,mp4a.40.2");

    vi.stubGlobal("MediaRecorder", class {
      static isTypeSupported(mime: string) {
        return mime === "video/mp4;codecs=avc1.640028,mp4a.40.2" || mime === "video/webm;codecs=vp9";
      }
    });
    expect(getSupportedVideoMimeTypes()).toEqual([
      "video/mp4;codecs=avc1.640028,mp4a.40.2",
      "video/webm;codecs=vp9",
    ]);
    expect(pickPreferredVideoMimeType()).toBe("video/mp4;codecs=avc1.640028,mp4a.40.2");

    // Verify recordCameraClip passes 12 Mbps + preferred H.264 High Profile
    let capturedOpts: { mimeType?: string; videoBitsPerSecond?: number } | undefined;
    const track = { stop: vi.fn(), readyState: "live" };
    const canvas = { captureStream: () => ({ getVideoTracks: () => [track] }) } as unknown as HTMLCanvasElement;
    vi.stubGlobal("MediaStream", class {});
    vi.stubGlobal("MediaRecorder", class {
      static isTypeSupported(mime: string) {
        return mime === "video/mp4;codecs=avc1.640028,mp4a.40.2";
      }
      state = "inactive";
      mimeType: string;
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      constructor(_stream: MediaStream, opts: { mimeType?: string; videoBitsPerSecond?: number }) {
        capturedOpts = opts;
        this.mimeType = opts.mimeType ?? "video/mp4";
      }
      start() { this.state = "recording"; }
      stop() {
        this.state = "inactive";
        this.ondataavailable?.({ data: new Blob(["ok"], { type: this.mimeType }) });
        this.onstop?.();
      }
    });

    const ac = new AbortController();
    const blob = await recordCameraClip(canvas, 24, false, ac.signal, () => ac.abort(), vi.fn());
    expect(blob.size).toBeGreaterThan(0);
    expect(capturedOpts).toEqual({
      mimeType: "video/mp4;codecs=avc1.640028,mp4a.40.2",
      videoBitsPerSecond: 12_000_000,
    });
  });

  it("rebases stale iOS sandbox container video paths to trouvaille-cam://media/ for 206 Range streaming", async () => {
    const staleAbs = "/var/mobile/Containers/Data/Application/OLD-BUILD-33-UUID/Documents/videos/clip-river.mp4";
    const staleCap = "capacitor://localhost/_capacitor_file_/var/mobile/Containers/Data/Application/OLD-UUID/Documents/pieces/export%201.mp4";

    expect(extractNativeMediaRelativePath(staleAbs)).toEqual({
      folder: "videos",
      filename: "clip-river.mp4",
    });
    expect(toNativeIosMediaUrl(staleCap)).toBe("trouvaille-cam://media/pieces/export%201.mp4");
    expect(extractNativeMediaRelativePath("/etc/passwd")).toBeNull();

    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
    vi.spyOn(Capacitor, "getPlatform").mockReturnValue("ios");

    const resolved = await resolveVideoPlaybackUrl(staleCap, staleAbs);
    expect(resolved.url).toBe("trouvaille-cam://media/videos/clip-river.mp4");
  });

  it("mounts ComposeVideoSession <video> decoders inside DOM with crossOrigin for trouvaille-cam:// and cleans up on dispose", async () => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
    vi.spyOn(Capacitor, "getPlatform").mockReturnValue("ios");

    const canvas = document.createElement("canvas");
    const vidPhoto = makeVideo("v_ios", { durationSec: 5 });
    vidPhoto.videoFilePath = "/var/mobile/Containers/Data/Application/OLD-UUID/Documents/videos/river.mp4";
    vidPhoto.videoUri = undefined;

    const loadSpy = vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
    const pauseSpy = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);

    const session = new ComposeVideoSession(
      canvas,
      {
        layout: "sprocket-135",
        aspect: "4:5",
        photos: [vidPhoto],
        title: "",
        subtitle: "",
        titleFont: "instrument-italic",
        paperTone: "black",
        showTitle: false,
        showCredits: false,
      },
      { autoPlay: false },
    );

    await Promise.resolve();
    await Promise.resolve();

    const host = document.querySelector("[data-compose-video-host]");
    const videoEl = host?.querySelector("video");
    expect(host).not.toBeNull();
    expect(videoEl).not.toBeNull();
    expect(videoEl?.crossOrigin).toBe("anonymous");
    expect(videoEl?.getAttribute("src")).toBe("trouvaille-cam://media/videos/river.mp4");
    expect(loadSpy).toHaveBeenCalled();

    session.dispose();
    expect(pauseSpy).toHaveBeenCalled();
    expect(document.querySelector("[data-compose-video-host]")).toBeNull();
  });
});
