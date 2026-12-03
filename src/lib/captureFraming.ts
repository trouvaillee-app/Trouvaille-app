interface Size {
  width: number;
  height: number;
}

interface Rect extends Size {
  x: number;
  y: number;
}

export const CAMERA_ZOOM_STOPS = [0.5, 1, 2, 3] as const;
export const MIN_CAMERA_ZOOM = 0.5;
export const MAX_CAMERA_ZOOM = 5;

export function clampCameraZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.round(Math.min(MAX_CAMERA_ZOOM, Math.max(MIN_CAMERA_ZOOM, zoom)) * 10) / 10;
}

export function formatZoomFactor(zoom: number, isActive = false): string {
  const rounded = clampCameraZoom(zoom);
  const text = Number.isInteger(rounded) || rounded === 0.5 ? String(rounded) : rounded.toFixed(1);
  return isActive ? `${text}×` : text;
}

export function getActiveZoomStop(zoom: number): (typeof CAMERA_ZOOM_STOPS)[number] {
  const z = clampCameraZoom(zoom);
  if (z < 0.85) return 0.5;
  if (z < 1.75) return 1;
  if (z < 2.65) return 2;
  return 3;
}

// Map a rectangle in the full-bleed viewfinder back to the original camera pixels.
export function getCaptureCrop(source: Size, viewfinder: Size, frame: Rect, zoom: number, mirrored = false): Rect {
  const safeZoom = Math.max(1, clampCameraZoom(zoom));
  const pixelsPerPoint = Math.min(source.width / Math.max(1, viewfinder.width), source.height / Math.max(1, viewfinder.height)) / safeZoom;
  const frameLeft = mirrored ? viewfinder.width - frame.x - frame.width : frame.x;
  return {
    x: Math.max(0, source.width / 2 + (frameLeft - viewfinder.width / 2) * pixelsPerPoint),
    y: Math.max(0, source.height / 2 + (frame.y - viewfinder.height / 2) * pixelsPerPoint),
    width: Math.min(source.width, Math.max(1, frame.width * pixelsPerPoint)),
    height: Math.min(source.height, Math.max(1, frame.height * pixelsPerPoint)),
  };
}

/** Largest centered sensor rectangle for the selected format and software zoom. */
export function getFrameCrop(source: Size, aspect: number, zoom: number): Rect {
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : source.width / Math.max(1, source.height);
  const scale = Math.max(1, clampCameraZoom(zoom));
  const maxHeight = Math.min(source.height, source.width / safeAspect) / scale;
  let height = Math.max(1, Math.min(source.height, Math.round(maxHeight)));
  let width = Math.max(1, Math.min(source.width, Math.round(maxHeight * safeAspect)));
  // Fit whole units of a standard format (e.g. 9 x 16) even on odd-sized sensors.
  for (let denominator = 1; denominator <= 16; denominator++) {
    const numerator = Math.round(safeAspect * denominator);
    if (Math.abs(numerator / denominator - safeAspect) > 1e-8) continue;
    const units = Math.floor(maxHeight / denominator + 1e-8);
    if (units > 0) {
      width = units * numerator;
      height = units * denominator;
    }
    break;
  }
  return {
    x: Math.max(0, Math.floor((source.width - width) / 2)),
    y: Math.max(0, Math.floor((source.height - height) / 2)),
    width,
    height,
  };
}

export function normalizeFrameCrop(crop: Rect, source: Size): Rect {
  return {
    x: crop.x / source.width,
    y: crop.y / source.height,
    width: crop.width / source.width,
    height: crop.height / source.height,
  };
}

export function drawFrameCrop(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  crop: Rect,
  frame: Size,
  mirrored: boolean,
): void {
  ctx.save();
  if (mirrored) {
    ctx.translate(frame.width, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(source, crop.x, crop.y, crop.width, crop.height, 0, 0, frame.width, frame.height);
  ctx.restore();
}

export function getFrameFocusPoint(
  crop: Rect,
  point: { x: number; y: number },
  mirrored: boolean,
): { x: number; y: number } | undefined {
  if (point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1) return undefined;
  return {
    x: crop.x + (mirrored ? 1 - point.x : point.x) * crop.width,
    y: crop.y + point.y * crop.height,
  };
}
