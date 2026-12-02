export type FilmGLContext = WebGL2RenderingContext | WebGLRenderingContext;

type ColorSpaceGL = FilmGLContext & {
  drawingBufferColorSpace?: string;
  unpackColorSpace?: string;
};

export function isWebGL2Context(gl: FilmGLContext): gl is WebGL2RenderingContext {
  return (
    (typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext) ||
    "RGBA16F" in gl
  );
}

/**
 * Safely enable Display P3 wide color gamut on WebGL/WebGL2 drawing buffers when supported
 * (iOS 16.4+ WKWebView/Safari, modern Chrome). Falls back silently to sRGB elsewhere.
 */
export function enableDisplayP3(gl: FilmGLContext): boolean {
  const target = gl as ColorSpaceGL;
  if (typeof target.drawingBufferColorSpace !== "string") return false;
  try {
    target.drawingBufferColorSpace = "display-p3";
    if (typeof target.unpackColorSpace === "string") {
      target.unpackColorSpace = "display-p3";
    }
    return target.drawingBufferColorSpace === "display-p3";
  } catch {
    return false;
  }
}

/**
 * Acquire a 2D canvas context preferring Display P3 when supported, without forcing
 * `willReadFrequently` unless explicitly requested for a CPU readback path.
 */
export function getCanvas2DContext(
  canvas: HTMLCanvasElement,
  options?: { willReadFrequently?: boolean; preferP3?: boolean },
): CanvasRenderingContext2D | null {
  const willRead = Boolean(options?.willReadFrequently);
  const preferP3 = options?.preferP3 !== false;
  if (preferP3) {
    try {
      const attrs: CanvasRenderingContext2DSettings = willRead
        ? { colorSpace: "display-p3", willReadFrequently: true }
        : { colorSpace: "display-p3" };
      const ctx = canvas.getContext("2d", attrs);
      if (ctx) return ctx;
    } catch {
      // Environment does not support Display P3 Canvas 2D; fall back below.
    }
  }
  return willRead
    ? canvas.getContext("2d", { willReadFrequently: true })
    : canvas.getContext("2d");
}

/**
 * Acquire a shared WebGL context on `canvas`, preferring WebGL2 (for RGBA16F FBOs + TEXTURE_3D)
 * with Display P3 color space when available, falling back cleanly to WebGL1.
 */
export function getFilmGL(
  canvas: HTMLCanvasElement,
  attrs?: WebGLContextAttributes,
): FilmGLContext | null {
  const gl2 = canvas.getContext("webgl2", attrs) as WebGL2RenderingContext | null;
  if (gl2) {
    enableDisplayP3(gl2);
    return gl2;
  }
  const gl1 = canvas.getContext("webgl", attrs) as WebGLRenderingContext | null;
  if (gl1) enableDisplayP3(gl1);
  return gl1;
}

const f32View = new Float32Array(1);
const u32View = new Uint32Array(f32View.buffer);

/** Convert a single IEEE-754 float32 to IEEE-754 binary16 (HALF_FLOAT) bits. */
export function floatToHalfBits(val: number): number {
  f32View[0] = val;
  const bits = u32View[0];
  const sign = (bits >>> 16) & 0x8000;
  const exp = (bits >>> 23) & 0xff;
  const mant = bits & 0x7fffff;

  if (exp === 0xff) {
    return sign | (mant ? 0x7e00 : 0x7c00);
  }
  if (exp === 0) {
    return sign;
  }
  const halfExp = exp - 127 + 15;
  if (halfExp >= 31) {
    return sign | 0x7bff; // clamp finite overflow to max half-float (65504)
  }
  if (halfExp <= 0) {
    if (halfExp < -10) return sign;
    const m = (mant | 0x800000) >>> (1 - halfExp);
    return sign | ((m + 0x1000) >>> 13);
  }
  const rounded = mant + 0x1000;
  if (rounded & 0x800000) {
    return sign | ((halfExp + 1) << 10);
  }
  return sign | (halfExp << 10) | (rounded >>> 13);
}

/** Convert a Float32Array into packed IEEE-754 half-float Uint16Array for WebGL2 RGBA16F upload. */
export function float32ToHalfFloat(src: Float32Array): Uint16Array {
  const out = new Uint16Array(src.length);
  for (let i = 0; i < src.length; i++) {
    out[i] = floatToHalfBits(src[i]);
  }
  return out;
}

/** Decode packed IEEE-754 binary16 bits back into a float32 number. */
export function halfBitsToFloat(h: number): number {
  const sign = (h & 0x8000) ? -1 : 1;
  const exp = (h >>> 10) & 0x1f;
  const mant = h & 0x3ff;
  if (exp === 0) {
    return sign * (mant / 1024) * 2 ** -14;
  }
  if (exp === 31) {
    return mant ? Number.NaN : sign * Infinity;
  }
  return sign * (1 + mant / 1024) * 2 ** (exp - 15);
}
