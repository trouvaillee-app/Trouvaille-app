import type { RecipeValues } from "@/types";
import {
  formatFilmDateStamp,
  getEffectiveCropDimensions,
  loadSubjectMaskImage,
  renderFilmFrameToCanvas,
} from "./filmEngine";
import { getCanvas2DContext } from "./shaders/glContext";
import {
  appendFrame,
  beginExport,
  cancelExport,
  finishExport,
  isNativeVideoExportAvailable,
} from "./nativeVideoExport";

export interface BeforeAfterFrameState {
  t: number;
  wipeX: number;
  dividerAlpha: number;
  beforeBadgeAlpha: number;
  afterBadgeAlpha: number;
}

export interface BeforeAfterExportOptions {
  sourceUrl: string;
  subjectMaskUrl?: string;
  recipe: RecipeValues;
  stockLabel: string;
  createdAt?: string;
  durationSec?: number;
  fps?: number;
  maxShortEdge?: number;
  showBadges?: boolean;
  saveToPhotos?: boolean;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}

export interface BeforeAfterExportResult {
  nativeFilePath?: string;
  savedToPhotos?: boolean;
  blob?: Blob;
  ext: "mp4" | "webm";
  filename: string;
  width: number;
  height: number;
  durationSec: number;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function easeInOutCubic(x: number): number {
  const t = clamp01(x);
  return t < 0.5 ? 4 * t * t * t : 1 - ((-2 * t + 2) ** 3) / 2;
}

/**
 * Computes normalized wipe position and badge opacity for frame i of N.
 * 0.00..0.20: Original holds ("straight out of camera.")
 * 0.20..0.70: Smooth cubic horizontal hairline wipe reveals Engine v5 grade
 * 0.70..1.00: Graded hero holds cleanly for seamless social loops
 */
export function computeBeforeAfterFrameState(
  frameIndex: number,
  totalFrames: number,
): BeforeAfterFrameState {
  const safeTotal = Math.max(2, totalFrames);
  const t = clamp01(frameIndex / (safeTotal - 1));
  const wipeStart = 0.20;
  const wipeEnd = 0.70;

  let wipeX = 0;
  if (t <= wipeStart) {
    wipeX = 0;
  } else if (t >= wipeEnd) {
    wipeX = 1;
  } else {
    wipeX = easeInOutCubic((t - wipeStart) / (wipeEnd - wipeStart));
  }

  const dividerIn = clamp01((t - (wipeStart - 0.03)) / 0.05);
  const dividerOut = 1 - clamp01((t - (wipeEnd - 0.02)) / 0.05);
  const dividerAlpha = Math.min(dividerIn, dividerOut);

  const beforeBadgeAlpha = 1 - clamp01((t - 0.36) / 0.12);
  const afterBadgeAlpha = clamp01((t - 0.46) / 0.14);

  return { t, wipeX, dividerAlpha, beforeBadgeAlpha, afterBadgeAlpha };
}

/** Rounds pixel dimensions to even H.264/HEVC-compatible sizes while capping short edge. */
export function computeEvenWipeDimensions(
  srcW: number,
  srcH: number,
  maxShortEdge = 1080,
): { width: number; height: number } {
  const safeW = Math.max(2, srcW);
  const safeH = Math.max(2, srcH);
  const shortEdge = Math.min(safeW, safeH);
  const scale = shortEdge > maxShortEdge ? maxShortEdge / shortEdge : 1;
  const width = Math.max(2, Math.floor((safeW * scale) / 2) * 2);
  const height = Math.max(2, Math.floor((safeH * scale) / 2) * 2);
  return { width, height };
}

function drawMonoBadge(
  ctx: CanvasRenderingContext2D,
  text: string,
  width: number,
  height: number,
  alpha: number,
): void {
  if (alpha <= 0.01 || !text.trim()) return;
  const shortEdge = Math.min(width, height);
  const fontSize = Math.max(14, Math.round(shortEdge * 0.024));
  const padX = Math.round(fontSize * 0.68);
  const padY = Math.round(fontSize * 0.36);
  const marginX = Math.round(width * 0.045);
  const marginY = Math.round(height * 0.045);

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = `500 ${fontSize}px ui-monospace, "SF Mono", Menlo, Consolas, monospace`;
  const textW = Math.ceil(ctx.measureText(text).width);
  const boxW = textW + padX * 2;
  const boxH = fontSize + padY * 2;
  const x = marginX;
  const y = height - marginY - boxH;
  const radius = Math.round(boxH * 0.24);

  ctx.fillStyle = "rgba(10, 11, 13, 0.72)";
  ctx.beginPath();
  ctx.roundRect(x, y, boxW, boxH, radius);
  ctx.fill();

  ctx.fillStyle = "rgba(246, 245, 241, 0.96)";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x + padX, y + boxH / 2 + 0.5);
  ctx.restore();
}

export function drawBeforeAfterCompositeFrame(
  ctx: CanvasRenderingContext2D,
  originalCanvas: HTMLCanvasElement,
  gradedCanvas: HTMLCanvasElement,
  state: BeforeAfterFrameState,
  options: { showBadges: boolean; afterLabel: string },
): void {
  const { width, height } = ctx.canvas;
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(originalCanvas, 0, 0, width, height);

  const splitPx = Math.round(width * state.wipeX);
  if (splitPx > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, splitPx, height);
    ctx.clip();
    ctx.drawImage(gradedCanvas, 0, 0, width, height);
    ctx.restore();
  }

  if (state.dividerAlpha > 0.01 && splitPx > 0 && splitPx < width) {
    ctx.save();
    ctx.globalAlpha = state.dividerAlpha * 0.92;
    ctx.fillStyle = "rgba(255, 255, 255, 0.95)";
    const lineW = Math.max(2, Math.round(Math.min(width, height) * 0.0022));
    ctx.fillRect(splitPx - Math.floor(lineW / 2), 0, lineW, height);
    ctx.restore();
  }

  if (options.showBadges) {
    drawMonoBadge(ctx, "straight out of camera.", width, height, state.beforeBadgeAlpha);
    drawMonoBadge(ctx, options.afterLabel, width, height, state.afterBadgeAlpha);
  }
}

async function loadImageElement(src: string): Promise<HTMLImageElement> {
  const img = new Image();
  if (/^(?:https?:|trouvaille-cam:)/i.test(src)) {
    img.crossOrigin = "anonymous";
  }
  img.src = src;
  await img.decode();
  return img;
}

export async function exportBeforeAfterWipeVideo(
  options: BeforeAfterExportOptions,
): Promise<BeforeAfterExportResult> {
  const durationSec = options.durationSec ?? 3.0;
  const fps = options.fps ?? 30;
  const totalFrames = Math.max(12, Math.round(durationSec * fps));
  const showBadges = options.showBadges ?? true;
  const afterLabel = `${options.stockLabel} · Trouvaille`;

  const [sourceImg, maskImg] = await Promise.all([
    loadImageElement(options.sourceUrl),
    options.subjectMaskUrl ? loadSubjectMaskImage(options.subjectMaskUrl).catch(() => undefined) : Promise.resolve(undefined),
  ]);

  const eff = getEffectiveCropDimensions(
    sourceImg.naturalWidth,
    sourceImg.naturalHeight,
    options.recipe.crop,
  );
  const { width, height } = computeEvenWipeDimensions(
    eff.width,
    eff.height,
    options.maxShortEdge ?? 1080,
  );

  const originalCanvas = document.createElement("canvas");
  originalCanvas.width = width;
  originalCanvas.height = height;
  const gradedCanvas = document.createElement("canvas");
  gradedCanvas.width = width;
  gradedCanvas.height = height;
  const compositeCanvas = document.createElement("canvas");
  compositeCanvas.width = width;
  compositeCanvas.height = height;

  const dateText = options.createdAt
    ? formatFilmDateStamp(options.createdAt, options.recipe.dateStyle)
    : undefined;

  // Render original with exact same crop/rotation geometry so the wipe aligns pixel-for-pixel
  renderFilmFrameToCanvas(originalCanvas, sourceImg, options.recipe, {
    showOriginal: true,
    preserveCropOnOriginal: true,
    targetWidth: width,
    targetHeight: height,
  });
  renderFilmFrameToCanvas(gradedCanvas, sourceImg, options.recipe, {
    showOriginal: false,
    targetWidth: width,
    targetHeight: height,
    subjectMask: maskImg,
    dateText,
  });

  const ctx = getCanvas2DContext(compositeCanvas, { preferP3: true })!;
  const safeSlug = options.stockLabel.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "grade";
  const outputBase = `trouvaille-wipe-${safeSlug}-${Date.now()}`;

  if (isNativeVideoExportAvailable()) {
    const { jobId } = await beginExport({
      width,
      height,
      fps,
      bitrate: 10_000_000,
      outputName: `${outputBase}.mp4`,
      codec: "h264",
    });
    try {
      for (let i = 0; i < totalFrames; i++) {
        if (options.signal?.aborted) {
          throw new DOMException("Aborted", "AbortError");
        }
        const frameState = computeBeforeAfterFrameState(i, totalFrames);
        drawBeforeAfterCompositeFrame(ctx, originalCanvas, gradedCanvas, frameState, {
          showBadges,
          afterLabel,
        });
        const dataUrl = compositeCanvas.toDataURL("image/jpeg", 0.92);
        const comma = dataUrl.indexOf(",");
        const jpegBase64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
        await appendFrame({ jobId, frameIndex: i, jpegBase64 });
        options.onProgress?.((i + 1) / totalFrames);
      }
      const finished = await finishExport({
        jobId,
        totalDurationSec: durationSec,
        saveToPhotos: options.saveToPhotos ?? false,
      });
      return {
        nativeFilePath: finished.filePath,
        savedToPhotos: finished.savedToPhotos,
        ext: "mp4",
        filename: `${outputBase}.mp4`,
        width,
        height,
        durationSec,
      };
    } catch (err) {
      await cancelExport({ jobId }).catch(() => undefined);
      throw err;
    }
  }

  // Web fallback: MediaRecorder at 30fps
  if (typeof MediaRecorder === "undefined" || typeof compositeCanvas.captureStream !== "function") {
    throw new Error("Video recording is not supported in this browser.");
  }
  const preferredMime = MediaRecorder.isTypeSupported("video/mp4;codecs=avc1.42E01E")
    ? "video/mp4;codecs=avc1.42E01E"
    : MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
      ? "video/webm;codecs=vp9"
      : "video/webm";
  const ext: "mp4" | "webm" = preferredMime.startsWith("video/mp4") ? "mp4" : "webm";

  const stream = compositeCanvas.captureStream(fps);
  const recorder = new MediaRecorder(stream, {
    mimeType: preferredMime,
    videoBitsPerSecond: 8_000_000,
  });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data.size > 0) chunks.push(ev.data);
  };

  const stopped = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: preferredMime }));
    recorder.onerror = () => reject(new Error("MediaRecorder failed"));
  });

  recorder.start();
  const frameMs = 1000 / fps;
  for (let i = 0; i < totalFrames; i++) {
    if (options.signal?.aborted) {
      recorder.stop();
      throw new DOMException("Aborted", "AbortError");
    }
    const frameState = computeBeforeAfterFrameState(i, totalFrames);
    drawBeforeAfterCompositeFrame(ctx, originalCanvas, gradedCanvas, frameState, {
      showBadges,
      afterLabel,
    });
    options.onProgress?.((i + 1) / totalFrames);
    await new Promise((r) => window.setTimeout(r, frameMs));
  }
  recorder.stop();
  const blob = await stopped;
  stream.getTracks().forEach((track) => track.stop());

  return {
    blob,
    ext,
    filename: `${outputBase}.${ext}`,
    width,
    height,
    durationSec,
  };
}
