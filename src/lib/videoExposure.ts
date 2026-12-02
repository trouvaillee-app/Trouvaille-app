import type { CaptureAspect, DateStampSettings } from "@/types";
import { DATE_STAMP_COLORS } from "./filmEngine";

export interface VideoTakeSize {
  width: number;
  height: number;
  aspect: number;
}

export const VIDEO_ASPECT_RATIOS: Record<Exclude<CaptureAspect, "full">, number> = {
  "3:4": 3 / 4,
  "4:5": 4 / 5,
  "1:1": 1,
  "3:2": 3 / 2,
  "65:24": 65 / 24,
  "9:16": 9 / 16,
  "16:9": 16 / 9,
  "2.39:1": 2.39,
};

export const PHOTO_ASPECT_CHOICES: readonly Exclude<CaptureAspect, "16:9" | "2.39:1">[] = [
  "full",
  "3:4",
  "4:5",
  "1:1",
  "3:2",
  "65:24",
  "9:16",
];

export const VIDEO_ASPECT_CHOICES: readonly CaptureAspect[] = [
  "full",
  "3:4",
  "4:5",
  "1:1",
  "9:16",
  "16:9",
  "2.39:1",
];

/** Match the live renderer's pixel budget with even H.264-safe dimensions. */
export function videoRaster(
  crop: { width: number; height: number },
  limit: number,
): { width: number; height: number } {
  const safeWidth = Math.max(1, crop.width);
  const safeHeight = Math.max(1, crop.height);
  const scale = Math.min(1, limit / Math.max(safeWidth, safeHeight));
  const even = (pixels: number) => Math.max(2, 2 * Math.round((pixels * scale) / 2));
  return { width: even(safeWidth), height: even(safeHeight) };
}

/** Lock recording dimensions for one take so MediaRecorder never sees a mid-clip resize. */
export function lockVideoTakeSize(
  crop: { width: number; height: number },
  aspect: number,
  limit: number,
): VideoTakeSize {
  const { width, height } = videoRaster(crop, limit);
  return { width, height, aspect };
}

/** Resolve even H.264-safe dimensions for any capture aspect including 16:9 & 2.39:1 cinema. */
export function videoSizeForAspect(
  aspect: CaptureAspect,
  sourceRatio: number,
  limit = 1920,
): VideoTakeSize {
  const numericAspect =
    aspect === "full"
      ? Math.max(0.25, Math.min(4, Number.isFinite(sourceRatio) && sourceRatio > 0 ? sourceRatio : 9 / 16))
      : VIDEO_ASPECT_RATIOS[aspect];
  const baseCrop =
    numericAspect >= 1
      ? { width: limit, height: limit / numericAspect }
      : { width: limit * numericAspect, height: limit };
  return lockVideoTakeSize(baseCrop, numericAspect, limit);
}

/** Format seconds into crisp M:SS video duration badge text. */
export function formatVideoDuration(seconds?: number): string {
  const safe = Number.isFinite(seconds) && (seconds ?? 0) > 0 ? Math.round(seconds!) : 0;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

/** Subtle deterministic mechanical Super-8 gate weave and rotary-shutter flicker. */
export function computeAnalogMotionFrame(
  frameIndex: number,
  gateWeave: boolean,
  shutterFlicker: boolean,
): { dxNorm: number; dyNorm: number; rotRad: number; flickerDelta: number } {
  const t = frameIndex + 1;
  const dxNorm = gateWeave
    ? (Math.sin(t * 1.73) * 0.55 + Math.sin(t * 4.19) * 0.45) * 0.0022
    : 0;
  const dyNorm = gateWeave
    ? (Math.cos(t * 2.11) * 0.6 + Math.sin(t * 5.03) * 0.4) * 0.0028
    : 0;
  const rotRad = gateWeave ? Math.sin(t * 1.31) * 0.0018 : 0;
  const flickerDelta = shutterFlicker
    ? (Math.sin(t * 3.17) * 0.65 + Math.cos(t * 6.41) * 0.35) * 0.024
    : 0;
  return { dxNorm, dyNorm, rotRad, flickerDelta };
}

/** Composite a graded source frame with optional Super-8 gate weave, flicker, and horizontal mirror. */
export function compositeVideoFrame(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  dstW: number,
  dstH: number,
  opts: {
    frameIndex: number;
    gateWeave?: boolean;
    shutterFlicker?: boolean;
    flipX?: boolean;
  },
): void {
  const { gateWeave = false, shutterFlicker = false, flipX = false, frameIndex } = opts;
  const motion = computeAnalogMotionFrame(frameIndex, gateWeave, shutterFlicker);
  const overscan = gateWeave ? 1.016 : 1;

  ctx.save();
  ctx.translate(dstW * 0.5 + motion.dxNorm * dstW, dstH * 0.5 + motion.dyNorm * dstH);
  if (motion.rotRad) ctx.rotate(motion.rotRad);
  ctx.scale(flipX ? -overscan : overscan, overscan);
  ctx.drawImage(source, sx, sy, sw, sh, -dstW * 0.5, -dstH * 0.5, dstW, dstH);
  ctx.restore();

  if (Math.abs(motion.flickerDelta) > 0.001) {
    ctx.save();
    ctx.fillStyle = motion.flickerDelta > 0
      ? `rgba(255, 248, 236, ${motion.flickerDelta.toFixed(4)})`
      : `rgba(8, 6, 4, ${Math.abs(motion.flickerDelta).toFixed(4)})`;
    ctx.fillRect(0, 0, dstW, dstH);
    ctx.restore();
  }
}

/** Bake Quartz Date Stamp matching Engine v3.5 placement directly onto a video frame canvas. */
export function drawVideoDateStamp(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  dateText: string,
  settings: DateStampSettings,
): void {
  const style = settings.dateStyle ?? "classic";
  const fontSize = Math.max(11, Math.round(Math.min(width, height) * (style === "dot" ? 0.026 : 0.028)));
  const defaultColor = style === "dot" ? "amber" : "white";
  const palette = DATE_STAMP_COLORS[settings.dateColor ?? defaultColor] ?? DATE_STAMP_COLORS.white;
  const position = settings.datePosition ?? "bottom-right";

  ctx.save();
  ctx.font = `600 ${fontSize}px ui-monospace, "SF Mono", Menlo, monospace`;
  if (style === "dot") {
    ctx.shadowColor = "rgba(255, 118, 28, 0.72)";
    ctx.shadowBlur = Math.max(4, Math.round(fontSize * 0.42));
  } else {
    ctx.shadowColor = palette.shadow;
    ctx.shadowBlur = Math.max(2, Math.round(fontSize * 0.22));
  }
  ctx.fillStyle = palette.ink;
  if (position === "vertical-left") {
    ctx.translate(Math.round(width * 0.048), Math.round(height * 0.94));
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(dateText, 0, 0);
  } else {
    const left = position.endsWith("left");
    const top = position.startsWith("top");
    ctx.textAlign = left ? "left" : "right";
    ctx.textBaseline = top ? "top" : "bottom";
    ctx.fillText(
      dateText,
      Math.round(width * (left ? 0.055 : 0.945)),
      Math.round(height * (top ? 0.045 : 0.955)),
    );
  }
  ctx.restore();
}
