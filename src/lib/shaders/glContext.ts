export type FilmGLContext = WebGL2RenderingContext | WebGLRenderingContext;

export function isWebGL2Context(gl: FilmGLContext): gl is WebGL2RenderingContext {
  return (
    (typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext) ||
    "RGBA16F" in gl
  );
}

/**
 * Acquire a shared WebGL context on `canvas`, preferring WebGL2 (for RGBA16F FBOs)
 * and falling back cleanly to WebGL1 on older browsers/devices.
 */
export function getFilmGL(
  canvas: HTMLCanvasElement,
  attrs?: WebGLContextAttributes,
): FilmGLContext | null {
  const gl2 = canvas.getContext("webgl2", attrs) as WebGL2RenderingContext | null;
  if (gl2) return gl2;
  return canvas.getContext("webgl", attrs) as WebGLRenderingContext | null;
}
