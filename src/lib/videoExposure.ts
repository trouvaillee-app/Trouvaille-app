export interface VideoTakeSize {
  width: number;
  height: number;
  aspect: number;
}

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
