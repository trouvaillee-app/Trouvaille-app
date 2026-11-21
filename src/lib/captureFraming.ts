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
export function getCaptureCrop(source: Size, viewfinder: Size, frame: Rect, zoom: number): Rect {
  const pixelsPerPoint = Math.min(source.width / viewfinder.width, source.height / viewfinder.height) / zoom;
  return {
    x: source.width / 2 + (frame.x - viewfinder.width / 2) * pixelsPerPoint,
    y: source.height / 2 + (frame.y - viewfinder.height / 2) * pixelsPerPoint,
    width: frame.width * pixelsPerPoint,
    height: frame.height * pixelsPerPoint,
  };
}

// Map the visible composition frame directly onto the sensor so 1x stays naturally wide (~87-100%)
// rather than inheriting full-screen tall-stage cropping, while 0.5x reaches full sensor bounds.
export function getFrameCaptureCrop(
  source: Size,
  frame: Size | "full",
  zoom: number,
  hasHardwareUltraWide = false,
): Rect {
  const z = clampCameraZoom(zoom);
  if (frame === "full" && z <= 1) return { x: 0, y: 0, ...source };

  let softwareZoom: number;
  if (frame === "full" || hasHardwareUltraWide) {
    softwareZoom = Math.max(1, z);
  } else if (z <= 1) {
    const t = (z - MIN_CAMERA_ZOOM) / (1 - MIN_CAMERA_ZOOM);
    softwareZoom = 1 + t * 0.15;
  } else {
    softwareZoom = 1.15 * z;
  }

  const target = frame === "full" ? source : frame;
  const fw = Math.max(1, target.width);
  const fh = Math.max(1, target.height);
  const baseCoverScale = Math.min(source.width / fw, source.height / fh);
  const pixelsPerPoint = baseCoverScale / softwareZoom;
  const width = Math.min(source.width, Math.max(1, fw * pixelsPerPoint));
  const height = Math.min(source.height, Math.max(1, fh * pixelsPerPoint));
  return {
    x: Math.max(0, (source.width - width) / 2),
    y: Math.max(0, (source.height - height) / 2),
    width,
    height,
  };
}
