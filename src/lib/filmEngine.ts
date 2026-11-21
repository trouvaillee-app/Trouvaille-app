import type { CropAspect, DateStampColor, DateStampSettings, DateStampStyle, FilmStockSpec, RecipeValues } from "@/types";
import { getFilmStock } from "./filmStocks";
import { applyFilmTone } from "./filmTones";
import { drawFilmOptics, type OpticsFrame } from "./filmOpticsRenderer";

import { CUBE_SIZE, getPrintLut, samplePrintLut } from "./printLut";
import { makePrintLightField, finishPrintPixel, PRINT_SHADER } from "./printFinish";

const neutralStock: FilmStockSpec = {
  ...getFilmStock("aster-400"),
  monochrome: false, warmth: 0, contrast: 1, saturation: 1, halation: 0,
  grainSize: 1, shadowTint: [0, 0, 0], highlightTint: [0, 0, 0],
};

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

/**
 * Deterministic spatial hash in [-1, 1] for reproducible film grain.
 */
function filmGrainHash(u: number, v: number, seed: number, grainSize: number): number {
  const gx = Math.floor((u * 640) / Math.max(0.6, grainSize));
  const gy = Math.floor((v * 800) / Math.max(0.6, grainSize));
  const dot = gx * 12.9898 + gy * 78.233 + seed * 37.719;
  const s = Math.sin(dot) * 43758.5453123;
  const frac = s - Math.floor(s);
  return frac * 2 - 1;
}

/**
 * Filmic toe-and-shoulder S-curve applied per channel.
 */
function filmicCurve(x: number, contrast: number): number {
  const c = clamp01(x);
  const centered = (c - 0.5) * contrast + 0.5;
  // Soft shoulder roll-off for highlights and toe compression for shadows
  const s = clamp01(centered);
  return s * s * (3 - 2 * s) * 0.45 + s * 0.55;
}

/**
 * Pure pixel-level film transform shared conceptually with the WebGL fragment shader.
 * When showOriginal is true, returns unmodified [r, g, b].
 */
export function computeFilmPixelTransform(
  r: number,
  g: number,
  b: number,
  u: number,
  v: number,
  recipe: RecipeValues,
  stockSpec: FilmStockSpec,
  seed = 1,
  showOriginal = false,
): [number, number, number] {
  if (showOriginal) {
    return [clamp255(r), clamp255(g), clamp255(b)];
  }

  let nr = r / 255;
  let ng = g / 255;
  let nb = b / 255;

  // 1. Light (exposure shift centered at 50)
  const exposureShift = (recipe.light - 50) * 0.011;
  const exposureGain = Math.pow(2, exposureShift);
  nr *= exposureGain;
  ng *= exposureGain;
  nb *= exposureGain;

  // 2. Color balance & saturation (centered at 50)
  const colorDelta = (recipe.color - 50) / 50; // -1..1
  const lumaBefore = 0.2126 * nr + 0.7152 * ng + 0.0722 * nb;
  const linear = recipe.base === "original" && !recipe.tone;

  if (linear) {
    const saturation = 1 + colorDelta * .45;
    nr = lumaBefore + (nr - lumaBefore) * saturation;
    ng = lumaBefore + (ng - lumaBefore) * saturation;
    nb = lumaBefore + (nb - lumaBefore) * saturation;
  } else if (stockSpec.monochrome) {
    // Silver gelatin spectral sensitivity (subtle red/green boost for moody skies)
    const silver = clamp01(0.28 * nr + 0.62 * ng + 0.1 * nb);
    const monoContrast = filmicCurve(silver, stockSpec.contrast);
    nr = monoContrast;
    ng = monoContrast;
    nb = monoContrast;
  } else {
    const sat = Math.max(0, stockSpec.saturation * (1 + colorDelta * 0.45));
    nr = lumaBefore + (nr - lumaBefore) * sat;
    ng = lumaBefore + (ng - lumaBefore) * sat;
    nb = lumaBefore + (nb - lumaBefore) * sat;

    // Warmth + stock split-tone curves
    const warmth = stockSpec.warmth + colorDelta * 0.08;
    nr += warmth * 0.65;
    ng += warmth * 0.18;
    nb -= warmth * 0.55;

    const lumaTone = clamp01(0.2126 * nr + 0.7152 * ng + 0.0722 * nb);
    const shadowWeight = Math.pow(1 - lumaTone, 1.8);
    const highlightWeight = Math.pow(lumaTone, 1.6);

    nr +=
      stockSpec.shadowTint[0] * shadowWeight +
      stockSpec.highlightTint[0] * highlightWeight;
    ng +=
      stockSpec.shadowTint[1] * shadowWeight +
      stockSpec.highlightTint[1] * highlightWeight;
    nb +=
      stockSpec.shadowTint[2] * shadowWeight +
      stockSpec.highlightTint[2] * highlightWeight;

    // Filmic contrast curve
    nr = filmicCurve(nr, stockSpec.contrast);
    ng = filmicCurve(ng, stockSpec.contrast);
    nb = filmicCurve(nb, stockSpec.contrast);

    // Subtle highlight halation (warm red-orange bloom in bright specular zones)
    const effectiveHalation = typeof recipe.halation === "number" ? clamp01(recipe.halation / 100) * 0.65 : stockSpec.halation;
    if (lumaTone > 0.72 && effectiveHalation > 0) {
      const hAmt = ((lumaTone - 0.72) / 0.28) * effectiveHalation * 0.35;
      nr = clamp01(nr + hAmt);
      ng = clamp01(ng + hAmt * 0.35);
    }
  }

  // 3. Fade (matte shadow black-point lift)
  const fadeAmt = clamp01(recipe.fade / 100) * 0.24;
  if (fadeAmt > 0) {
    nr = fadeAmt + nr * (1 - fadeAmt * 0.85);
    ng = fadeAmt * 0.98 + ng * (1 - fadeAmt * 0.85);
    nb = fadeAmt * 0.94 + nb * (1 - fadeAmt * 0.85);
  }

  // 4. Optical vignette (gentle corner falloff)
  if (!linear) {
    const dx = u - 0.5;
    const dy = v - 0.5;
    const distSq = dx * dx + dy * dy;
    const vignette = 1 - clamp01((distSq - 0.14) * 0.85);
    const vigFactor = 0.78 + 0.22 * vignette;
    nr *= vigFactor;
    ng *= vigFactor;
    nb *= vigFactor;
  }

  // 5. Luminance-weighted film grain
  const grainStrength = clamp01(recipe.grain / 100) * 0.14;
  if (grainStrength > 0.001) {
    const luma = 0.2126 * nr + 0.7152 * ng + 0.0722 * nb;
    const midtoneWeight = 1 - Math.abs(luma - 0.5) * 0.75;
    const n = filmGrainHash(u, v, seed, stockSpec.grainSize);
    const delta = n * grainStrength * midtoneWeight;
    nr += delta;
    ng += delta;
    nb += delta;
  }

  return [clamp255(nr * 255), clamp255(ng * 255), clamp255(nb * 255)];
}

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

export const DATE_STAMP_COLORS: Record<DateStampColor, { label: string; ink: string; shadow: string }> = {
  amber: { label: "Amber", ink: "#ffb35c", shadow: "#592909" },
  red: { label: "Red", ink: "#ff665d", shadow: "#4e1413" },
  ivory: { label: "Ivory", ink: "#f1dfbe", shadow: "#473724" },
  white: { label: "White", ink: "#ffffff", shadow: "#202020" },
  ink: { label: "Ink", ink: "#211f1c", shadow: "#e5dac8" },
};
const filmCropRatios: Record<Exclude<CropAspect, "free">, number> = { "4:5": 4 / 5, "1:1": 1, "3:4": 3 / 4, "16:9": 16 / 9 };

export function getFilmCropRatio(aspect: CropAspect | undefined) {
  return aspect && aspect !== "free" ? filmCropRatios[aspect] : undefined;
}

export function formatFilmDateStamp(isoDate: string, style: DateStampStyle = "classic"): string {
  const parsed = new Date(isoDate);
  const d = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  const yyyy = String(d.getFullYear());
  const yy = yyyy.slice(-2);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  if (style === "editorial") return `${dd} ${MONTHS[d.getMonth()]} '${yy}`;
  if (style === "iso") return `${yyyy}·${mm}·${dd}`;
  if (style === "numeric") return `${dd}/${mm}/${yyyy}`;
  if (style === "short") return `${dd} ${MONTHS[d.getMonth()]}`;
  if (style === "time") return `${dd} ${MONTHS[d.getMonth()]} · ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return `'${yy} ${mm} ${dd}`;
}

const VERT_SRC = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  v_uv.y = 1.0 - v_uv.y;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAG_SRC = `
precision highp float;
uniform sampler2D u_tex;
uniform vec2 u_crop;
uniform float u_light;
uniform float u_color;
uniform float u_grain;
uniform float u_fade;
uniform float u_mono;
uniform float u_linear;
uniform float u_warmth;
uniform float u_contrast;
uniform float u_sat;
uniform float u_halation;
uniform float u_grainSize;
uniform vec3 u_shadowTint;
uniform vec3 u_highlightTint;
uniform float u_showOriginal;
uniform float u_seed;
varying vec2 v_uv;

${PRINT_SHADER}

float filmic(float x, float contrast) {
  float s = clamp((x - 0.5) * contrast + 0.5, 0.0, 1.0);
  return s * s * (3.0 - 2.0 * s) * 0.45 + s * 0.55;
}

float hashGrain(vec2 uv, float seed, float size) {
  vec2 g = mod(floor((uv * vec2(640.0, 800.0)) / max(0.6, size)), 256.0);
  return fract(sin(dot(g, vec2(12.9898, 78.233)) + seed * 37.719) * 43758.5453) * 2.0 - 1.0;
}

void main() {
  vec4 src = texture2D(u_tex, (v_uv - 0.5) * u_crop + 0.5);
  if (u_showOriginal > 0.5) {
    gl_FragColor = vec4(src.rgb, 1.0);
    return;
  }

  if (u_print > .5) {
    gl_FragColor = vec4(clamp(printPixel(src.rgb, v_uv), 0.0, 1.0), 1.0);
    return;
  }
  vec3 c = src.rgb;
  float exposureGain = pow(2.0, (u_light - 50.0) * 0.011);
  c *= exposureGain;

  float colorDelta = (u_color - 50.0) / 50.0;
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));

  if (u_linear > 0.5) {
    c = vec3(luma) + (c - vec3(luma)) * (1.0 + colorDelta * .45);
  } else if (u_mono > 0.5) {
    float silver = clamp(dot(c, vec3(0.28, 0.62, 0.10)), 0.0, 1.0);
    float m = filmic(silver, u_contrast);
    c = vec3(m);
  } else {
    float sat = max(0.0, u_sat * (1.0 + colorDelta * 0.45));
    c = vec3(luma) + (c - vec3(luma)) * sat;

    float w = u_warmth + colorDelta * 0.08;
    c += vec3(w * 0.65, w * 0.18, -w * 0.55);

    float lt = clamp(dot(c, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0);
    float sw = pow(1.0 - lt, 1.8);
    float hw = pow(lt, 1.6);
    c += u_shadowTint * sw + u_highlightTint * hw;

    c = vec3(
      filmic(c.r, u_contrast),
      filmic(c.g, u_contrast),
      filmic(c.b, u_contrast)
    );

    if (lt > 0.72 && u_halation > 0.0) {
      float hAmt = ((lt - 0.72) / 0.28) * u_halation * 0.35;
      c.r = clamp(c.r + hAmt, 0.0, 1.0);
      c.g = clamp(c.g + hAmt * 0.35, 0.0, 1.0);
    }
  }

  float fadeAmt = clamp(u_fade / 100.0, 0.0, 1.0) * 0.24;
  c = vec3(fadeAmt, fadeAmt * 0.98, fadeAmt * 0.94) + c * (1.0 - fadeAmt * 0.85);

  if (u_linear < 0.5) {
    vec2 d = v_uv - 0.5;
    float distSq = dot(d, d);
    float vig = 1.0 - clamp((distSq - 0.14) * 0.85, 0.0, 1.0);
    c *= (0.78 + 0.22 * vig);
  }

  float gStrength = clamp(u_grain / 100.0, 0.0, 1.0) * 0.14;
  if (gStrength > 0.001) {
    float gLuma = dot(c, vec3(0.2126, 0.7152, 0.0722));
    float mid = 1.0 - abs(gLuma - 0.5) * 0.75;
    c += hashGrain(v_uv, u_seed, u_grainSize) * gStrength * mid;
  }

  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`;

interface WebGLRendererState {
  gl: WebGLRenderingContext;
  program: WebGLProgram;
  texture: WebGLTexture;
  cubeTexture: WebGLTexture;
  lightTexture: WebGLTexture;
  uploadedLut?: Uint8Array;
  maxTextureSize: number;
}

let filmScratch: HTMLCanvasElement | undefined;
let printInput: HTMLCanvasElement | undefined;
const glCache = new WeakMap<HTMLCanvasElement, WebGLRendererState>();

function initWebGL(canvas: HTMLCanvasElement): WebGLRendererState | null {
  const cached = glCache.get(canvas);
  if (cached) return cached;
  try {
    const gl = canvas.getContext("webgl", {
      preserveDrawingBuffer: true,
      antialias: false,
      alpha: false,
    });
    if (!gl) return null;

    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) return null;

    const program = gl.createProgram();
    if (!program) return null;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW,
    );
    const posLoc = gl.getAttribLocation(program, "a_pos");
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    const texture = gl.createTexture();
    if (!texture) return null;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    const extraTexture = (unit: number) => {
      const extra = gl.createTexture()!;
      gl.activeTexture(unit);
      gl.bindTexture(gl.TEXTURE_2D, extra);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      return extra;
    };
    const cubeTexture = extraTexture(gl.TEXTURE1);
    const lightTexture = extraTexture(gl.TEXTURE2);
    gl.activeTexture(gl.TEXTURE0);
    const state = { gl, program, texture, cubeTexture, lightTexture, maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE) as number };
    glCache.set(canvas, state);
    return state;
  } catch {
    return null;
  }
}

export interface RenderFilmOptions {
  showOriginal?: boolean;
  dateText?: string;
  targetWidth?: number;
  targetHeight?: number;
  seed?: number;
  opticsFrame?: OpticsFrame;
  originalResolution?: boolean;
  maxEdge?: number;
}

/**
 * Draws the diegetic LED film date stamp into the corner of the canvas.
 * Only invoked when recipe.dateStamp is true and showOriginal is false.
 */
function drawDiegeticDateStamp(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  dateText: string,
  settings: DateStampSettings,
): void {
  const fontSize = Math.max(11, Math.round(Math.min(width, height) * 0.028));
  const palette = DATE_STAMP_COLORS[settings.dateColor ?? "white"] ?? DATE_STAMP_COLORS.white;
  const position = settings.datePosition ?? "bottom-right";
  const left = position.endsWith("left");
  const top = position.startsWith("top");
  ctx.save();
  ctx.font = `600 ${fontSize}px ui-monospace, "SF Mono", Menlo, monospace`;
  ctx.textAlign = left ? "left" : "right";
  ctx.textBaseline = top ? "top" : "bottom";
  ctx.shadowColor = palette.shadow;
  ctx.shadowBlur = Math.max(2, Math.round(fontSize * 0.22));
  ctx.fillStyle = palette.ink;
  ctx.fillText(
    dateText,
    Math.round(width * (left ? 0.055 : 0.945)),
    Math.round(height * (top ? 0.045 : 0.955)),
  );
  ctx.restore();
}

export type FilmSourceImage =
  | HTMLImageElement
  | HTMLVideoElement
  | HTMLCanvasElement
  | ImageBitmap;

export function renderFilmFrameToCanvas(
  canvas: HTMLCanvasElement,
  source: FilmSourceImage,
  recipe: RecipeValues,
  options: RenderFilmOptions = {},
): void {
  const showOriginal = Boolean(options.showOriginal);
  const linear = recipe.base === "original" && !recipe.tone;
  const adjusted = recipe.light !== 50 || recipe.color !== 50 || recipe.grain !== 0 || recipe.fade !== 0 || typeof recipe.halation === "number";
  const needsFilmProcessing = !showOriginal && (!linear || adjusted);
  const stockSpec = applyFilmTone(recipe.base === "original" ? neutralStock : getFilmStock(recipe.stock), recipe.tone);
  const srcW =
    "videoWidth" in source && source.videoWidth
      ? source.videoWidth
      : "naturalWidth" in source && source.naturalWidth
        ? source.naturalWidth
        : "width" in source
          ? Number(source.width) || 720
          : 720;
  const srcH =
    "videoHeight" in source && source.videoHeight
      ? source.videoHeight
      : "naturalHeight" in source && source.naturalHeight
        ? source.naturalHeight
        : "height" in source
          ? Number(source.height) || 960
          : 960;

  const cropAspect = !showOriginal ? recipe.crop?.aspect : undefined;
  const cropAngle = !showOriginal ? (recipe.crop?.angle ?? 0) : 0;
  let effectiveSource: FilmSourceImage = source;
  let effSrcW = srcW;
  let effSrcH = srcH;

  if ((cropAspect && cropAspect !== "free") || Math.abs(cropAngle) > 0.05) {
    const desiredRatio = getFilmCropRatio(cropAspect) ?? (srcW / srcH);
    const prep = canvas.ownerDocument.createElement("canvas");
    const maxEdge = options.maxEdge ?? Infinity;
    const baseW = options.originalResolution
      ? Math.max(1, Math.floor(Math.min(srcW, srcH * desiredRatio, maxEdge, maxEdge * desiredRatio)))
      : Math.min(1440, srcW);
    const baseH = Math.max(1, Math.round(baseW / desiredRatio));
    prep.width = baseW;
    prep.height = baseH;
    const pctx = prep.getContext("2d");
    if (pctx) {
      const rad = (cropAngle * Math.PI) / 180;
      const cosA = Math.abs(Math.cos(rad));
      const sinA = Math.abs(Math.sin(rad));
      const srcRatioNow = srcW / srcH;
      const fillScale = Math.max(baseW / srcW, baseH / srcH);
      const rotScale = Math.max(
        (baseW * cosA + baseH * sinA) / baseW,
        (baseH * cosA + baseW * sinA) / baseH,
      );
      const drawW = srcW * fillScale * rotScale;
      const drawH = srcH * fillScale * rotScale;
      pctx.save();
      pctx.translate(baseW / 2, baseH / 2);
      pctx.rotate(rad);
      pctx.drawImage(source, -drawW / 2, -drawH / 2, drawW, drawH);
      pctx.restore();
      effectiveSource = prep;
      effSrcW = baseW;
      effSrcH = baseH;
      void srcRatioNow;
    }
  }

  const outputScale = Math.min(1, (options.maxEdge ?? Infinity) / Math.max(effSrcW, effSrcH));
  const w = options.targetWidth ?? Math.max(1, Math.round(effSrcW * outputScale));
  const h = options.targetHeight ?? Math.max(1, Math.round(effSrcH * outputScale));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;

  const scratch = needsFilmProcessing ? (filmScratch ??= canvas.ownerDocument.createElement("canvas")) : undefined;
  const glState = scratch ? initWebGL(scratch) : null;
  const useWebGL = Boolean(scratch && glState && !glState.gl.isContextLost() && Math.max(effSrcW, effSrcH) <= glState.maxTextureSize);

  const ctx = canvas.getContext("2d", needsFilmProcessing && !useWebGL ? { willReadFrequently: true } : undefined);
  if (!ctx) return;
  const srcRatio = effSrcW / effSrcH;
  const dstRatio = w / h;
  const cropX = Math.min(1, dstRatio / srcRatio);
  const cropY = Math.min(1, srcRatio / dstRatio);
  const cropWidth = effSrcW * cropX;
  const cropHeight = effSrcH * cropY;
  const print = recipe.engineVersion === 2 && needsFilmProcessing;
  const lut = print ? getPrintLut(recipe, stockSpec) : undefined;
  const halation = typeof recipe.halation === "number" ? clamp01(recipe.halation / 100) : stockSpec.halation;
  const lightField = print && halation > 0
    ? makePrintLightField(effectiveSource, (effSrcW - cropWidth) / 2, (effSrcH - cropHeight) / 2, cropWidth, cropHeight)
    : undefined;
  const printSeed = Math.floor(Math.abs(options.seed ?? recipe.opticsSeed ?? 73)) % 251;
  const grainScale = Math.min(.88, 900 / Math.max(w, h)) / Math.max(.65, stockSpec.grainSize);
  const dateText = !showOriginal && recipe.dateStamp ? options.dateText : undefined;
  const finishFrame = () => {
    if (recipe.optics) {
      const frame = options.opticsFrame ?? { x: 0, y: 0, width: w, height: h };
      drawFilmOptics(ctx, frame, recipe.optics, recipe.opticsIntensity, {
        image: effectiveSource,
        x: (effSrcW - cropWidth) / 2 + cropWidth * (frame.x / w),
        y: (effSrcH - cropHeight) / 2 + cropHeight * (frame.y / h),
        width: cropWidth * (frame.width / w),
        height: cropHeight * (frame.height / h),
      }, recipe.opticsSeed);
    }
    if (dateText) drawDiegeticDateStamp(ctx, w, h, dateText, recipe);
  };
  ctx.clearRect(0, 0, w, h);

  if (useWebGL && scratch && glState) {
    if (scratch.width !== w) scratch.width = w;
    if (scratch.height !== h) scratch.height = h;
    const { gl, program, texture } = glState;
    gl.viewport(0, 0, w, h);
    gl.useProgram(program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    // Match Canvas2D's area sampling on reduced-size viewfinders and thumbs.
    // A single linear GPU tap otherwise aliases fine edges in large originals.
    let textureSource = effectiveSource;
    const downsample = print && cropWidth > w * 1.01;
    if (downsample) {
      printInput ??= canvas.ownerDocument.createElement("canvas");
      if (printInput.width !== w) printInput.width = w;
      if (printInput.height !== h) printInput.height = h;
      const inputCtx = printInput.getContext("2d", { willReadFrequently: true })!;
      inputCtx.clearRect(0, 0, w, h);
      inputCtx.drawImage(effectiveSource, (effSrcW - cropWidth) / 2, (effSrcH - cropHeight) / 2,
        cropWidth, cropHeight, 0, 0, w, h);
      textureSource = printInput;
    }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, textureSource);

    const setU = (name: string, val: number) =>
      gl.uniform1f(gl.getUniformLocation(program, name), val);

    setU("u_print", print ? 1 : 0);
    gl.uniform1i(gl.getUniformLocation(program, "u_cube"), 1);
    gl.uniform1i(gl.getUniformLocation(program, "u_glow"), 2);
    if (lut) {
      if (glState.uploadedLut !== lut) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, glState.cubeTexture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, CUBE_SIZE ** 2, CUBE_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, lut);
        glState.uploadedLut = lut;
      }
      if (lightField) {
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, glState.lightTexture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, lightField.width, lightField.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, lightField.data);
      }
      setU("u_printGlow", lightField ? halation : 0);
      gl.uniform2f(gl.getUniformLocation(program, "u_printGrid"), w * grainScale, h * grainScale);
    }
    setU("u_light", recipe.light);
    setU("u_color", recipe.color);
    setU("u_grain", recipe.grain);
    setU("u_fade", recipe.fade);
    setU("u_mono", stockSpec.monochrome ? 1 : 0);
    setU("u_linear", linear ? 1 : 0);
    setU("u_warmth", stockSpec.warmth);
    setU("u_contrast", stockSpec.contrast);
    setU("u_sat", stockSpec.saturation);
    setU("u_halation", typeof recipe.halation === "number" ? clamp01(recipe.halation / 100) * 0.65 : stockSpec.halation);
    setU("u_grainSize", stockSpec.grainSize);
    setU("u_showOriginal", showOriginal ? 1 : 0);
    setU("u_seed", print ? printSeed : options.seed ?? 1.37);
    gl.uniform2f(gl.getUniformLocation(program, "u_crop"), downsample ? 1 : cropX, downsample ? 1 : cropY);
    gl.uniform3fv(
      gl.getUniformLocation(program, "u_shadowTint"),
      stockSpec.shadowTint,
    );
    gl.uniform3fv(
      gl.getUniformLocation(program, "u_highlightTint"),
      stockSpec.highlightTint,
    );

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    ctx.drawImage(scratch, 0, 0);
    finishFrame();
    return;
  }

  ctx.drawImage(effectiveSource, (effSrcW - cropWidth) / 2, (effSrcH - cropHeight) / 2, cropWidth, cropHeight, 0, 0, w, h);
  if (needsFilmProcessing) {
    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;
    const seed = options.seed ?? 1.37;
    const rgb = [0, 0, 0];
    for (let y = 0; y < h; y++) {
      const v = y / h;
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        if (lut) {
          samplePrintLut(lut, data[idx], data[idx + 1], data[idx + 2], rgb);
          finishPrintPixel(rgb, (x + .5) / w, (y + .5) / h, w * grainScale, h * grainScale,
            printSeed, recipe.grain / 100, halation, stockSpec.monochrome, !linear, lightField);
          data[idx] = rgb[0];
          data[idx + 1] = rgb[1];
          data[idx + 2] = rgb[2];
          continue;
        }
        const [nr, ng, nb] = computeFilmPixelTransform(
          data[idx],
          data[idx + 1],
          data[idx + 2],
          x / w,
          v,
          recipe,
          stockSpec,
          seed,
          false,
        );
        data[idx] = nr;
        data[idx + 1] = ng;
        data[idx + 2] = nb;
      }
    }
    ctx.putImageData(imgData, 0, 0);

  }
  if (!showOriginal) finishFrame();
}

export async function renderRecipePreviewToDataUrl(
  sourceDataUrl: string,
  recipe: RecipeValues,
  options: RenderFilmOptions = {},
): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const canvas = document.createElement("canvas");
      const maxW = options.targetWidth ?? Math.min(960, img.naturalWidth || 720);
      const ratio = (img.naturalHeight || 960) / (img.naturalWidth || 720);
      const maxH = options.targetHeight ?? Math.round(maxW * ratio);
      renderFilmFrameToCanvas(canvas, img, recipe, {
        ...options,
        targetWidth: maxW,
        targetHeight: maxH,
      });
      resolve(canvas.toDataURL("image/jpeg", 0.92));
    };
    img.onerror = () => resolve(sourceDataUrl);
    img.src = sourceDataUrl;
  });
}

export const STANDARD_PHOTO_EXPORT_EDGE = 1920;

export async function renderPhotoForExport(
  photo: { originalDataUrl: string; recipe: RecipeValues; createdAt: string },
  quality: "standard" | "high",
) {
  const image = new Image();
  image.src = photo.originalDataUrl;
  await image.decode();
  const canvas = document.createElement("canvas");
  renderFilmFrameToCanvas(canvas, image, photo.recipe, {
    originalResolution: true,
    maxEdge: quality === "standard" ? STANDARD_PHOTO_EXPORT_EDGE : undefined,
    dateText: formatFilmDateStamp(photo.createdAt, photo.recipe.dateStyle),
  });
  const jpeg = canvas.toDataURL("image/jpeg", 0.95);
  if (!jpeg.startsWith("data:image/jpeg;base64,")) throw new Error("This image is too large to export on this device.");
  return jpeg;
}
