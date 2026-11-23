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
