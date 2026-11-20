interface Size {
  width: number;
  height: number;
}

interface Rect extends Size {
  x: number;
  y: number;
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
