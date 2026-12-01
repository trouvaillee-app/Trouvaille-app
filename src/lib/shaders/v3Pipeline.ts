/**
 * Trouvaille Engine v3 — Multi-Pass WebGL1 FBO Film Pipeline
 *
 * Deterministic physical pass order:
 *   Pass 1 (Base Grade FBO):
 *     sRGB -> Linearize -> White Balance (Temp/Tint) -> Exposure -> Highlights/Shadows
 *     -> AgX Filmic Tone Mapping -> 33³ 3D LUT -> Matte Fade
 *   Pass 2 (Highlight Extract FBO, 1/4 res):
 *     Extract specular bloom energy (RGB) & extreme halation energy (A)
 *   Pass 3 (Halation Blur Ping-Pong, 1/4 res):
 *     Separable Gaussian H + V (tight-medium radius for anti-halation red-orange scatter)
 *   Pass 4 (Bloom Blur Ping-Pong, 1/8 res):
 *     Separable Gaussian H + V (wide radius for Pro-Mist lens diffusion & GPU optical flares)
 *   Pass 5 (Final Composite -> Canvas):
 *     Lateral Chromatic Aberration -> Red-Orange Halation -> Soft Lens Bloom
 *     -> GPU Scene-Reactive Optical Flare -> Organic 3D Animated Film Grain + Color Grain
 *     -> Optical Vignette -> GPU Organic FBM Light Leak -> Output sRGB
 */

import type { FilmOpticId } from "../filmOptics";
import { AGX_GLSL } from "./agxToneMap";
import { GRAIN_GLSL } from "./filmGrain";
import { getFilmGL, isWebGL2Context, type FilmGLContext } from "./glContext";
import {
  BLUR_PASS_FRAG,
  FULLSCREEN_VERT,
  GPU_OPTICS_GLSL,
  HIGHLIGHT_EXTRACT_FRAG,
  VIDEO_VERT,
} from "./opticalEffects";

import { FLASH_GRADE_GLSL } from "../flashGrade";

export const V3_CUBE_SIZE = 33;

const SKIN_HUE_GLSL = `
float skinHueWeight(vec3 rgb) {
  float lum = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
  float midWindow = smoothstep(0.14, 0.30, lum) * (1.0 - smoothstep(0.72, 0.90, lum));
  float orderMask = step(rgb.g, rgb.r) * step(rgb.b, rgb.g);
  float rbSpread = clamp((rgb.r - rgb.b) * 3.2, 0.0, 1.0);
  float gbSpread = clamp((rgb.g - rgb.b) * 4.2, 0.0, 1.0);
  float rgWindow = clamp(1.0 - abs((rgb.r - rgb.g) - 0.11) * 4.0, 0.0, 1.0);
  return orderMask * rbSpread * gbSpread * rgWindow * midWindow;
}
`;

const BASE_GRADE_FRAG = `
precision highp float;
uniform sampler2D u_tex;
uniform sampler2D u_cube;
uniform sampler2D u_mask;
uniform vec2 u_crop;
uniform float u_useLut;
uniform float u_agxPunch;
uniform float u_whitePoint;
uniform float u_exposure;
uniform float u_temp;
uniform float u_tint;
uniform float u_contrast;
uniform float u_highlights;
uniform float u_shadows;
uniform float u_fade;
uniform float u_flashFired;
uniform float u_hasMask;
uniform float u_flashFalloffEV;
uniform float u_saturation;
uniform float u_vibrance;
varying vec2 v_uv;

${AGX_GLSL}
${FLASH_GRADE_GLSL}
${SKIN_HUE_GLSL}

vec3 fetchLut33(float r, float g, float b) {
  vec2 uv = (vec2(r + 33.0 * b, g) + 0.5) / vec2(1089.0, 33.0);
  return texture2D(u_cube, uv).rgb;
}

vec3 sampleLut33(vec3 rgb) {
  vec3 pos = clamp(rgb, 0.0, 1.0) * 32.0;
  vec3 i0 = min(floor(pos), vec3(31.0));
  vec3 f = pos - i0;
  vec3 c000 = fetchLut33(i0.r, i0.g, i0.b);
  vec3 c111 = fetchLut33(i0.r + 1.0, i0.g + 1.0, i0.b + 1.0);
  if (f.r >= f.g) {
    if (f.g >= f.b) {
      vec3 c100 = fetchLut33(i0.r + 1.0, i0.g, i0.b);
      vec3 c110 = fetchLut33(i0.r + 1.0, i0.g + 1.0, i0.b);
      return (1.0 - f.r) * c000 + (f.r - f.g) * c100 + (f.g - f.b) * c110 + f.b * c111;
    } else if (f.r >= f.b) {
      vec3 c100 = fetchLut33(i0.r + 1.0, i0.g, i0.b);
      vec3 c101 = fetchLut33(i0.r + 1.0, i0.g, i0.b + 1.0);
      return (1.0 - f.r) * c000 + (f.r - f.b) * c100 + (f.b - f.g) * c101 + f.g * c111;
    } else {
      vec3 c001 = fetchLut33(i0.r, i0.g, i0.b + 1.0);
      vec3 c101 = fetchLut33(i0.r + 1.0, i0.g, i0.b + 1.0);
      return (1.0 - f.b) * c000 + (f.b - f.r) * c001 + (f.r - f.g) * c101 + f.g * c111;
    }
  } else if (f.b > f.g) {
    vec3 c001 = fetchLut33(i0.r, i0.g, i0.b + 1.0);
    vec3 c011 = fetchLut33(i0.r, i0.g + 1.0, i0.b + 1.0);
    return (1.0 - f.b) * c000 + (f.b - f.g) * c001 + (f.g - f.r) * c011 + f.r * c111;
  } else if (f.b > f.r) {
    vec3 c010 = fetchLut33(i0.r, i0.g + 1.0, i0.b);
    vec3 c011 = fetchLut33(i0.r, i0.g + 1.0, i0.b + 1.0);
    return (1.0 - f.g) * c000 + (f.g - f.b) * c010 + (f.b - f.r) * c011 + f.r * c111;
  } else {
    vec3 c010 = fetchLut33(i0.r, i0.g + 1.0, i0.b);
    vec3 c110 = fetchLut33(i0.r + 1.0, i0.g + 1.0, i0.b);
    return (1.0 - f.g) * c000 + (f.g - f.r) * c010 + (f.r - f.b) * c110 + f.b * c111;
  }
}

void main() {
  vec2 uv = (v_uv - 0.5) * u_crop + 0.5;
  vec3 srgb = texture2D(u_tex, uv).rgb;
  float mask = u_hasMask > 0.5 ? texture2D(u_mask, uv).r : 0.0;

  // 1. Linearize sRGB -> linear light
  vec3 lin = srgbToLinear(srgb);

  // 2. White Balance (Temp/Tint) & Exposure in linear space
  float expGain = pow(2.0, u_exposure);
  vec3 wb = vec3(
    pow(2.0, u_temp * 0.36 + u_tint * 0.12),
    pow(2.0, -u_tint * 0.20),
    pow(2.0, -u_temp * 0.38 + u_tint * 0.12)
  );
  lin = max(lin * expGain * wb, vec3(0.0));

  // 3. Soft Highlights & Shadows recovery in linear domain
  float lum = dot(lin, vec3(0.2126, 0.7152, 0.0722));
  float shadowMask = pow(1.0 - clamp(lum, 0.0, 1.0), 3.0);
  float highMask = smoothstep(0.32, 1.0, lum);
  lin *= pow(2.0, u_shadows * 0.55 * shadowMask + u_highlights * 0.9 * highMask);
  if (u_flashFired > 0.5) {
    if (u_hasMask > 0.5) {
      lin *= mix(1.0, exp2(-u_flashFalloffEV), 1.0 - mask);
    }
    lin = shapeRecordedFlash(lin);
  }

  // 4. AgX Filmic Tone Mapping (natural highlight desaturation & roll-off)
  vec3 mapped = u_useLut > 0.5 ? agxToneMap(lin, u_agxPunch, u_whitePoint) : linearToSrgb(lin);

  // 5. 33^3 Film Stock + Tone 3D LUT
  vec3 graded = u_useLut > 0.5 ? sampleLut33(mapped) : mapped;

  // 5b. Subject-aware skin protection (mask x skin hue)
  float skinW = 0.0;
  if (u_hasMask > 0.5) {
    skinW = mask * skinHueWeight(mapped);
    if (skinW > 0.001) {
      float gLum = dot(graded, vec3(0.2126, 0.7152, 0.0722));
      float mLum = max(dot(mapped, vec3(0.2126, 0.7152, 0.0722)), 0.001);
      vec3 preserved = clamp(mapped * (gLum / mLum), 0.0, 1.0);
      graded = mix(graded, preserved, 0.35 * skinW);
    }
  }

  // 5b2. Post-LUT user saturation (works identically on Original, Film Lab, and custom .cube LUTs)
  if (abs(u_saturation) > 0.001) {
    float sL = dot(graded, vec3(0.2126, 0.7152, 0.0722));
    graded = clamp(vec3(sL) + (graded - vec3(sL)) * (1.0 + u_saturation), 0.0, 1.0);
  }

  // 5c. Per-photo adaptive vibrance (lifts muted colors while protecting already-saturated hues & skin)
  if (u_vibrance > 0.001) {
    float l = dot(graded, vec3(0.2126, 0.7152, 0.0722));
    float ch = max(graded.r, max(graded.g, graded.b)) - min(graded.r, min(graded.g, graded.b));
    float amt = u_vibrance * (1.0 - smoothstep(0.0, 0.5, ch)) * (1.0 - 0.6 * skinHueWeight(graded));
    graded = clamp(vec3(l) + (graded - vec3(l)) * (1.0 + amt), 0.0, 1.0);
  }

  // 6. Smooth black/white-preserving S-curve contrast
  if (abs(u_contrast) > 0.001) {
    float a = u_contrast * 0.9;
    graded = clamp(graded + a * (graded - 0.5) * (1.0 - abs(2.0 * graded - 1.0)), 0.0, 1.0);
  }

  // 7. Matte film toe / fade lift
  if (u_fade > 0.001) {
    float f = u_fade * 0.17;
    graded = graded + f * pow(1.0 - graded, vec3(2.0));
  }

  if (u_flashFired > 0.5) graded = softenFlashHighlightChroma(graded);
  gl_FragColor = vec4(clamp(graded, 0.0, 1.0), clamp(skinW, 0.0, 1.0));
}
`;

const COMPOSITE_FRAG = `
precision highp float;
uniform sampler2D u_baseTex;
uniform sampler2D u_halTex;
uniform sampler2D u_bloomTex;
uniform sampler2D u_skinBlurTex;
uniform vec2 u_resolution;
uniform vec4 u_frameRect;
uniform float u_halation;
uniform float u_bloom;
uniform float u_ca;
uniform float u_grain;
uniform float u_grainSize;
uniform float u_colorGrain;
uniform float u_vignette;
uniform float u_mono;
uniform float u_seed;
uniform int u_leakMode;
uniform float u_leakStrength;
uniform int u_flareMode;
uniform float u_flareStrength;
uniform int u_lensMode;
uniform float u_lensStrength;
uniform float u_flashFired;
uniform float u_skinFinish;
uniform float u_detail;
varying vec2 v_uv;

${GRAIN_GLSL}
${GPU_OPTICS_GLSL}
${SKIN_HUE_GLSL}

float ditherHash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec2 frameUv = (v_uv - u_frameRect.xy) / max(u_frameRect.zw, vec2(0.001));
  vec2 centered = frameUv - 0.5;
  float r2 = dot(centered, centered);
  // Fade frame-relative optics into the surrounding live scene without sampling a repeated edge.
  vec2 outside = max(abs(centered) - 0.5, 0.0);
  float frameWeight = 1.0 - smoothstep(0.0, 0.04, max(outside.x, outside.y));

  // 1. Base Sample + Optical Lens Attachment (Holga/Prism/Fisheye) + Lateral CA
  vec4 baseSample = texture2D(u_baseTex, v_uv);
  vec3 c = baseSample.rgb;
  float skinW = baseSample.a;
  if (frameWeight > 0.0 && (u_ca > 0.001 || (u_lensMode >= 1 && u_lensMode <= 3 && u_lensStrength > 0.001))) {
    vec3 lens = sampleLensBase(u_baseTex, v_uv, frameUv, u_frameRect, u_lensMode, u_lensStrength, u_ca);
    c = mix(c, lens, frameWeight);
  }

  // 1a. Edge-aware micro-detail / crispness (attenuated on skin)
  if (u_detail > 0.001) {
    vec2 px = 1.0 / max(u_resolution, vec2(1.0));
    vec3 blur4 = (
      texture2D(u_baseTex, clamp(v_uv + vec2(px.x, 0.0), 0.0, 1.0)).rgb +
      texture2D(u_baseTex, clamp(v_uv - vec2(px.x, 0.0), 0.0, 1.0)).rgb +
      texture2D(u_baseTex, clamp(v_uv + vec2(0.0, px.y), 0.0, 1.0)).rgb +
      texture2D(u_baseTex, clamp(v_uv - vec2(0.0, px.y), 0.0, 1.0)).rgb
    ) * 0.25;
    vec3 d = c - blur4;
    d = sign(d) * max(abs(d) - 0.012, 0.0);
    vec3 delta = clamp(d, -0.08, 0.08);
    float skinA = max(skinW, skinHueWeight(c));
    c = clamp(c + delta * u_detail * 1.6 * (1.0 - 0.7 * skinA), 0.0, 1.0);
  }

  // 1b. Edge-preserving subject skin finish
  if (u_skinFinish > 0.001 && skinW > 0.001) {
    vec3 blurred = texture2D(u_skinBlurTex, v_uv).rgb;
    float edgePreserve = 1.0 - clamp(length(c - blurred) * 6.0, 0.0, 1.0);
    c = mix(c, blurred, 0.5 * u_skinFinish * skinW * edgePreserve);
  }

  // 2. GPU Halation Pass (physical ruby-orange anti-halation edge scatter around extreme highlights)
  if (u_halation > 0.001) {
    vec4 halSample = texture2D(u_halTex, v_uv);
    float baseLum = dot(c, vec3(0.2126, 0.7152, 0.0722));
    float spill = max(0.0, halSample.a - smoothstep(0.78, 0.95, baseLum) * 0.85);
    vec3 halTint = u_mono > 0.5 ? vec3(0.75) : vec3(1.0, 0.22, 0.06);
    c = 1.0 - (1.0 - c) * (1.0 - clamp(halTint * spill * u_halation * 1.10, 0.0, 0.82));
  }

  // 3. GPU Bloom / Pro-Mist Lens Diffusion Pass
  if (u_bloom > 0.001) {
    vec3 bloomCol = texture2D(u_bloomTex, v_uv).rgb;
    vec3 veil = bloomCol * (u_mono > 0.5 ? vec3(1.0) : vec3(1.03, 0.99, 0.94)) * u_bloom * 0.68;
    c = 1.0 - (1.0 - c) * (1.0 - clamp(veil, 0.0, 0.72));
  }

  // 4. Scene-Reactive GPU Optical Flare
  if (u_flareMode > 0 && u_flareStrength > 0.001) {
    vec3 flare = computeGpuOpticalFlare(u_bloomTex, v_uv, u_flareMode, u_flareStrength, u_seed, u_resolution);
    c = 1.0 - (1.0 - c) * (1.0 - clamp(flare, 0.0, 0.92));
  }

  // 5. Creative flash gels + negative dust specks
  if (frameWeight > 0.0) {
    vec3 gelAndDust = applyGpuGelAndDust(c, clamp(frameUv, 0.0, 1.0), u_lensMode, u_lensStrength, u_seed);
    c = mix(c, gelAndDust, frameWeight);
  }

  // 5b. Radial direct-flash falloff before film grain
  if (u_flashFired > 0.5) {
    float flashFalloff = 1.0 - 0.06 * smoothstep(0.18, 0.95, r2);
    c *= mix(1.0, flashFalloff, frameWeight);
  }

  // 6. Animated Organic 3D Film Grain + Color Dye-Cloud Grain
  c = applyOrganicFilmGrain(c, v_uv, u_resolution, u_grain, u_grainSize, u_colorGrain, u_seed);

  // 7. Optical Vignette locked to frameRect
  if (u_vignette > 0.001) {
    float vig = 1.0 - smoothstep(0.10, 0.80, r2) * u_vignette * 0.70;
    c *= mix(1.0, vig, frameWeight);
  }

  // 8. GPU Organic FBM Emulsion Light Leak locked to frameRect
  if (u_leakMode > 0 && u_leakStrength > 0.001 && frameWeight > 0.0) {
    vec3 leaked = applyGpuLightLeak(c, clamp(frameUv, 0.0, 1.0), u_leakMode, u_leakStrength, u_seed);
    c = mix(c, leaked, frameWeight);
  }

  // 9. Triangular-PDF dithering to eliminate 8-bit banding in skies & gradients
  float dither = (ditherHash12(gl_FragCoord.xy + u_seed) - ditherHash12(gl_FragCoord.xy + vec2(17.3, 41.1) + u_seed)) / 255.0;
  c += dither;

  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`;

function ditherHash12CPU(x: number, y: number): number {
  const fract = (v: number) => v - Math.floor(v);
  let px = fract(x * 0.1031);
  let py = fract(y * 0.1031);
  let pz = fract(x * 0.1031);
  const d = px * (py + 33.33) + py * (pz + 33.33) + pz * (px + 33.33);
  px += d;
  py += d;
  pz += d;
  return fract((px + py) * pz);
}

/**
 * Pure TypeScript twin of GLSL skinHueWeight(vec3 rgb).
 */
export function skinHueWeightCPU(r: number, g: number, b: number): number {
  const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const ss = (e0: number, e1: number, x: number) => {
    const t = clamp01((x - e0) / (e1 - e0));
    return t * t * (3 - 2 * t);
  };
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const midWindow = ss(0.14, 0.30, lum) * (1 - ss(0.72, 0.90, lum));
  const orderMask = (r >= g ? 1 : 0) * (g >= b ? 1 : 0);
  const rbSpread = clamp01((r - b) * 3.2);
  const gbSpread = clamp01((g - b) * 4.2);
  const rgWindow = clamp01(1 - Math.abs((r - g) - 0.11) * 4.0);
  return orderMask * rbSpread * gbSpread * rgWindow * midWindow;
}

/**
 * Pure TypeScript twin of the GPU triangular-PDF dither in [-1/255, +1/255].
 */
export function triangularDither(x: number, y: number, seed: number): number {
  return (ditherHash12CPU(x + seed, y + seed) - ditherHash12CPU(x + 17.3 + seed, y + 41.1 + seed)) / 255;
}

export function mapLeakIdToGpuMode(id?: FilmOpticId): number {
  switch (id) {
    case "edge-leak":
    case "apricot":
      return 1;
    case "rose-leak":
      return 2;
    case "cool-edge":
    case "sea-glass":
      return 3;
    case "gate-fog":
      return 4;
    case "window-veil":
    case "sunbeam":
      return 5;
    case "split-gate":
    case "teal-burn":
      return 6;
    case "frame-seam":
    case "crimson-band":
      return 7;
    case "leader-flash":
      return 8;
    case "film-burn":
    case "red-edge":
      return 9;
    case "perforation":
    case "sprocket-burn":
      return 10;
    case "rainbow-leak":
      return 11;
    case "green-fog":
      return 12;
    case "violet-burn":
      return 13;
    case "double-strip":
      return 14;
    default:
      return 0;
  }
}

export function mapFlareIdToGpuMode(id?: FilmOpticId): number {
  switch (id) {
    case "diffusion":
    case "soft-bloom":
      return 1;
    case "highlight-halo":
    case "halo":
      return 2;
    case "soft-mist":
      return 3;
    case "sun-glare":
      return 4;
    case "lens-ghost":
      return 5;
    case "prism-glass":
    case "prism":
      return 6;
    case "blue-streak":
    case "anamorphic":
      return 7;
    case "gold-streak":
      return 8;
    case "star-filter":
    case "starfall":
      return 9;
    case "tungsten-trail":
    case "night-streak":
      return 10;
    case "rainbow-ring":
      return 11;
    case "bokeh-orbs":
      return 12;
    default:
      return 0;
  }
}

export function mapLensIdToGpuMode(id?: FilmOpticId): number {
  switch (id) {
    case "holga":
      return 1;
    case "prism-lens":
      return 2;
    case "fisheye":
      return 3;
    case "dust-specks":
      return 4;
    case "flash-gel-warm":
      return 5;
    case "flash-gel-party":
      return 6;
    case "flash-gel-cyber":
      return 7;
    default:
      return 0;
  }
}

interface FboTarget {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  w: number;
  h: number;
  halfFloat: boolean;
}

interface V3PipelineState {
  gl: FilmGLContext;
  useHalfFloat: boolean;
  quadBuf: WebGLBuffer;
  srcTex: WebGLTexture;
  lutTex: WebGLTexture;
  maskTex: WebGLTexture;
  uploadedLut?: Uint8Array;
  uploadedMask?: TexImageSource | null;
  baseProg: WebGLProgram;
  extractProg: WebGLProgram;
  blurProg: WebGLProgram;
  compProg: WebGLProgram;
  baseFbo: FboTarget;
  halA: FboTarget;
  halB: FboTarget;
  bloomA: FboTarget;
  bloomB: FboTarget;
  skinA: FboTarget;
  skinB: FboTarget;
  maxTexSize: number;
}

const v3Cache = new WeakMap<HTMLCanvasElement, V3PipelineState>();

function compileProgram(gl: FilmGLContext, vSrc: string, fSrc: string): WebGLProgram | null {
  const compile = (type: number, src: string) => {
    const sh = gl.createShader(type);
    if (!sh) return null;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      console.error("[v3Pipeline] Shader compile error:", gl.getShaderInfoLog(sh));
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  };
  const vs = compile(gl.VERTEX_SHADER, vSrc);
  const fs = compile(gl.FRAGMENT_SHADER, fSrc);
  if (!vs || !fs) return null;
  const prog = gl.createProgram();
  if (!prog) return null;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    console.error("[v3Pipeline] Program link error:", gl.getProgramInfoLog(prog));
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

function createLinearTex(gl: FilmGLContext): WebGLTexture | null {
  const tex = gl.createTexture();
  if (!tex) return null;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
}

function allocateFboTexture(gl: FilmGLContext, tex: WebGLTexture, w: number, h: number, halfFloat: boolean): void {
  gl.bindTexture(gl.TEXTURE_2D, tex);
  if (halfFloat && isWebGL2Context(gl)) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
  } else {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  }
}

function createFbo(gl: FilmGLContext, w: number, h: number, halfFloat: boolean): FboTarget | null {
  const tex = createLinearTex(gl);
  const fbo = gl.createFramebuffer();
  if (!tex || !fbo) return null;
  allocateFboTexture(gl, tex, w, h, halfFloat);
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  let actualHalfFloat = halfFloat;
  if (halfFloat && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
    actualHalfFloat = false;
    allocateFboTexture(gl, tex, w, h, false);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  }
  const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  if (!ok) return null;
  return { fbo, tex, w, h, halfFloat: actualHalfFloat };
}

function resizeFbo(state: V3PipelineState, target: FboTarget, w: number, h: number): void {
  if (target.w === w && target.h === h && target.halfFloat === state.useHalfFloat) return;
  const { gl } = state;
  target.w = w;
  target.h = h;
  allocateFboTexture(gl, target.tex, w, h, state.useHalfFloat);
  if (state.useHalfFloat && !target.halfFloat) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!ok) {
      state.useHalfFloat = false;
      allocateFboTexture(gl, target.tex, w, h, false);
    }
  }
  target.halfFloat = state.useHalfFloat;
}

function initV3(canvas: HTMLCanvasElement): V3PipelineState | null {
  const cached = v3Cache.get(canvas);
  if (cached) return cached;
  try {
    const gl = getFilmGL(canvas, {
      preserveDrawingBuffer: true,
      antialias: false,
      alpha: false,
    });
    if (!gl) return null;

    const baseProg = compileProgram(gl, VIDEO_VERT, BASE_GRADE_FRAG);
    const extractProg = compileProgram(gl, FULLSCREEN_VERT, HIGHLIGHT_EXTRACT_FRAG);
    const blurProg = compileProgram(gl, FULLSCREEN_VERT, BLUR_PASS_FRAG);
    const compProg = compileProgram(gl, FULLSCREEN_VERT, COMPOSITE_FRAG);
    if (!baseProg || !extractProg || !blurProg || !compProg) return null;

    const quadBuf = gl.createBuffer();
    if (!quadBuf) return null;
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    const wantsHalfFloat = isWebGL2Context(gl) && Boolean(gl.getExtension("EXT_color_buffer_float"));

    const srcTex = createLinearTex(gl);
    const lutTex = createLinearTex(gl);
    const maskTex = createLinearTex(gl);
    const baseFbo = createFbo(gl, 2, 2, wantsHalfFloat);
    const useHalfFloat = Boolean(baseFbo?.halfFloat);
    const halA = createFbo(gl, 2, 2, useHalfFloat);
    const halB = createFbo(gl, 2, 2, useHalfFloat);
    const bloomA = createFbo(gl, 2, 2, useHalfFloat);
    const bloomB = createFbo(gl, 2, 2, useHalfFloat);
    const skinA = createFbo(gl, 2, 2, useHalfFloat);
    const skinB = createFbo(gl, 2, 2, useHalfFloat);
    if (!srcTex || !lutTex || !maskTex || !baseFbo || !halA || !halB || !bloomA || !bloomB || !skinA || !skinB) return null;
    const allHalfFloat =
      baseFbo.halfFloat && halA.halfFloat && halB.halfFloat && bloomA.halfFloat && bloomB.halfFloat && skinA.halfFloat && skinB.halfFloat;
    // A neutral Original capture still binds the LUT & mask samplers, even when the shader skips them.
    gl.bindTexture(gl.TEXTURE_2D, lutTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    gl.bindTexture(gl.TEXTURE_2D, maskTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));

    const state: V3PipelineState = {
      gl,
      useHalfFloat: allHalfFloat,
      quadBuf,
      srcTex,
      lutTex,
      maskTex,
      uploadedMask: null,
      baseProg,
      extractProg,
      blurProg,
      compProg,
      baseFbo,
      halA,
      halB,
      bloomA,
      bloomB,
      skinA,
      skinB,
      maxTexSize: gl.getParameter(gl.MAX_TEXTURE_SIZE) as number,
    };
    v3Cache.set(canvas, state);
    canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      v3Cache.delete(canvas);
    }, { once: true });
    return state;
  } catch {
    return null;
  }
}

export interface V3RenderParams {
  source: TexImageSource;
  width: number;
  height: number;
  cropX: number;
  cropY: number;
  frameRect?: [x: number, top: number, width: number, height: number];
  lut?: Uint8Array;
  useLut: boolean;
  agxPunch: number;
  whitePoint?: number;
  exposure: number; // EV shift (-1.1..1.1)
  temp: number; // -1..1
  tint: number; // -1..1
  contrast: number; // -1..1
  highlights: number; // -1..1
  shadows: number; // -1..1
  fade: number; // 0..1
  halation: number; // 0..1
  bloom: number; // 0..1
  ca: number; // 0..1
  grain: number; // 0..1
  grainSize: number; // ~0.6..2.0
  colorGrain: number; // 0..0.45
  vignette: number; // 0..1
  mono: boolean;
  seed: number;
  leakMode: number;
  leakStrength: number;
  flareMode: number;
  flareStrength: number;
  lensMode?: number;
  lensStrength?: number;
  flashFired?: boolean;
  subjectMask?: TexImageSource;
  flashFalloffEV?: number;
  skinFinish?: number; // 0..1
  saturation?: number; // -0.48..0.48 post-LUT chroma scale
  vibrance?: number; // 0..0.95
  detail?: number; // 0..0.6
}

function bindQuad(gl: FilmGLContext, prog: WebGLProgram, buf: WebGLBuffer) {
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  const loc = gl.getAttribLocation(prog, "a_pos");
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
}

/**
 * Executes the 5-stage multi-pass WebGL v3 pipeline on `scratchCanvas`.
 * Returns true on success; caller falls back to CPU renderer if false.
 */
export function renderV3WebGL(scratchCanvas: HTMLCanvasElement, params: V3RenderParams): boolean {
  const state = initV3(scratchCanvas);
  if (!state || state.gl.isContextLost()) return false;

  const { gl } = state;
  const { width: w, height: h } = params;
  if (Math.max(w, h) > state.maxTexSize) return false;
  if (scratchCanvas.width !== w) scratchCanvas.width = w;
  if (scratchCanvas.height !== h) scratchCanvas.height = h;

  const halW = Math.max(16, Math.round(w * 0.25));
  const halH = Math.max(16, Math.round(h * 0.25));
  const bloomW = Math.max(16, Math.round(w * 0.125));
  const bloomH = Math.max(16, Math.round(h * 0.125));

  resizeFbo(state, state.baseFbo, w, h);
  resizeFbo(state, state.halA, halW, halH);
  resizeFbo(state, state.halB, halW, halH);
  resizeFbo(state, state.bloomA, bloomW, bloomH);
  resizeFbo(state, state.bloomB, bloomW, bloomH);

  // Upload source image
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, state.srcTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, params.source);

  // Upload 33³ LUT atlas (1089 x 33) when changed
  if (params.lut && state.uploadedLut !== params.lut) {
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, state.lutTex);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      V3_CUBE_SIZE * V3_CUBE_SIZE,
      V3_CUBE_SIZE,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      params.lut,
    );
    state.uploadedLut = params.lut;
  }

  // Upload Vision subject mask (or bind 1x1 black fallback when absent)
  const hasMask = Boolean(params.subjectMask);
  if (params.subjectMask && state.uploadedMask !== params.subjectMask) {
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, state.maskTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, params.subjectMask);
    state.uploadedMask = params.subjectMask;
  } else if (!params.subjectMask && state.uploadedMask !== null) {
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, state.maskTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    state.uploadedMask = null;
  }

  // --- PASS 1: Base Color Pipeline (Linear -> WB/Exp -> Subject Flash -> AgX -> 33³ LUT -> Skin Protect -> Fade) ---
  gl.bindFramebuffer(gl.FRAMEBUFFER, state.baseFbo.fbo);
  gl.viewport(0, 0, w, h);
  gl.useProgram(state.baseProg);
  bindQuad(gl, state.baseProg, state.quadBuf);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, state.srcTex);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, state.lutTex);
  gl.activeTexture(gl.TEXTURE2);
  gl.bindTexture(gl.TEXTURE_2D, state.maskTex);
  gl.uniform1i(gl.getUniformLocation(state.baseProg, "u_tex"), 0);
  gl.uniform1i(gl.getUniformLocation(state.baseProg, "u_cube"), 1);
  gl.uniform1i(gl.getUniformLocation(state.baseProg, "u_mask"), 2);
  gl.uniform2f(gl.getUniformLocation(state.baseProg, "u_crop"), params.cropX, params.cropY);
  gl.uniform1f(gl.getUniformLocation(state.baseProg, "u_useLut"), params.useLut && params.lut ? 1 : 0);
  gl.uniform1f(gl.getUniformLocation(state.baseProg, "u_agxPunch"), params.agxPunch);
  gl.uniform1f(gl.getUniformLocation(state.baseProg, "u_whitePoint"), params.whitePoint ?? 1);
  gl.uniform1f(gl.getUniformLocation(state.baseProg, "u_exposure"), params.exposure);
  gl.uniform1f(gl.getUniformLocation(state.baseProg, "u_temp"), params.temp);
  gl.uniform1f(gl.getUniformLocation(state.baseProg, "u_tint"), params.tint);
  gl.uniform1f(gl.getUniformLocation(state.baseProg, "u_contrast"), params.contrast);
  gl.uniform1f(gl.getUniformLocation(state.baseProg, "u_highlights"), params.highlights);
  gl.uniform1f(gl.getUniformLocation(state.baseProg, "u_shadows"), params.shadows);
  gl.uniform1f(gl.getUniformLocation(state.baseProg, "u_fade"), params.fade);
  gl.uniform1f(gl.getUniformLocation(state.baseProg, "u_flashFired"), params.flashFired ? 1 : 0);
  gl.uniform1f(gl.getUniformLocation(state.baseProg, "u_hasMask"), hasMask ? 1 : 0);
  gl.uniform1f(gl.getUniformLocation(state.baseProg, "u_flashFalloffEV"), params.flashFalloffEV ?? 0.25);
  gl.uniform1f(gl.getUniformLocation(state.baseProg, "u_saturation"), params.saturation ?? 0);
  gl.uniform1f(gl.getUniformLocation(state.baseProg, "u_vibrance"), params.vibrance ?? 0);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

  const needsGlow = params.halation > 0.001 || params.bloom > 0.001 || (params.flareMode > 0 && params.flareStrength > 0.001);

  if (needsGlow) {
    // --- PASS 2: Highlight Extraction into halA (1/4 res) ---
    gl.bindFramebuffer(gl.FRAMEBUFFER, state.halA.fbo);
    gl.viewport(0, 0, halW, halH);
    gl.useProgram(state.extractProg);
    bindQuad(gl, state.extractProg, state.quadBuf);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, state.baseFbo.tex);
    gl.uniform1i(gl.getUniformLocation(state.extractProg, "u_baseTex"), 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // --- PASS 3: Halation Separable Blur (halA -> halB -> halA) ---
    gl.useProgram(state.blurProg);
    bindQuad(gl, state.blurProg, state.quadBuf);
    gl.uniform1i(gl.getUniformLocation(state.blurProg, "u_tex"), 0);
    const dirLoc = gl.getUniformLocation(state.blurProg, "u_dir");
    const halStep = Math.max(1.0, Math.max(halW, halH) / 260);
    const bloomStep = Math.max(1.8, Math.max(bloomW, bloomH) / 80);

    gl.bindFramebuffer(gl.FRAMEBUFFER, state.halB.fbo);
    gl.viewport(0, 0, halW, halH);
    gl.bindTexture(gl.TEXTURE_2D, state.halA.tex);
    gl.uniform2f(dirLoc, halStep / halW, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    gl.bindFramebuffer(gl.FRAMEBUFFER, state.halA.fbo);
    gl.bindTexture(gl.TEXTURE_2D, state.halB.tex);
    gl.uniform2f(dirLoc, 0, halStep / halH);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // --- PASS 4: Wide Bloom / Pro-Mist Separable Blur (halA -> bloomA -> bloomB -> bloomA) ---
    gl.bindFramebuffer(gl.FRAMEBUFFER, state.bloomA.fbo);
    gl.viewport(0, 0, bloomW, bloomH);
    gl.bindTexture(gl.TEXTURE_2D, state.halA.tex);
    gl.uniform2f(dirLoc, bloomStep / bloomW, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    gl.bindFramebuffer(gl.FRAMEBUFFER, state.bloomB.fbo);
    gl.bindTexture(gl.TEXTURE_2D, state.bloomA.tex);
    gl.uniform2f(dirLoc, 0, bloomStep / bloomH);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    gl.bindFramebuffer(gl.FRAMEBUFFER, state.bloomA.fbo);
    gl.bindTexture(gl.TEXTURE_2D, state.bloomB.tex);
    gl.uniform2f(dirLoc, (bloomStep * 0.8) / bloomW, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  // --- PASS 4b: Half-res edge-preserving skin finish blur (only when mask + skinFinish active) ---
  const skinFinish = hasMask ? Math.max(0, Math.min(1, params.skinFinish ?? 0)) : 0;
  if (skinFinish > 0.001) {
    const skinW = Math.max(16, Math.round(w * 0.5));
    const skinH = Math.max(16, Math.round(h * 0.5));
    resizeFbo(state, state.skinA, skinW, skinH);
    resizeFbo(state, state.skinB, skinW, skinH);

    gl.useProgram(state.blurProg);
    bindQuad(gl, state.blurProg, state.quadBuf);
    gl.uniform1i(gl.getUniformLocation(state.blurProg, "u_tex"), 0);
    const dirLoc = gl.getUniformLocation(state.blurProg, "u_dir");
    const skinStep = Math.max(1.0, Math.min(2.6, Math.max(skinW, skinH) / 520));

    gl.activeTexture(gl.TEXTURE0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, state.skinB.fbo);
    gl.viewport(0, 0, skinW, skinH);
    gl.bindTexture(gl.TEXTURE_2D, state.baseFbo.tex);
    gl.uniform2f(dirLoc, skinStep / skinW, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    gl.bindFramebuffer(gl.FRAMEBUFFER, state.skinA.fbo);
    gl.bindTexture(gl.TEXTURE_2D, state.skinB.tex);
    gl.uniform2f(dirLoc, 0, skinStep / skinH);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  // --- PASS 5: Final Composite -> Screen ---
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, w, h);
  gl.useProgram(state.compProg);
  bindQuad(gl, state.compProg, state.quadBuf);

  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, state.baseFbo.tex);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, state.halA.tex);
  gl.activeTexture(gl.TEXTURE2);
  gl.bindTexture(gl.TEXTURE_2D, state.bloomA.tex);
  gl.activeTexture(gl.TEXTURE3);
  gl.bindTexture(gl.TEXTURE_2D, skinFinish > 0.001 ? state.skinA.tex : state.baseFbo.tex);

  const [fx, fy, fw, fh] = params.frameRect ?? [0, 0, 1, 1];
  gl.uniform1i(gl.getUniformLocation(state.compProg, "u_baseTex"), 0);
  gl.uniform1i(gl.getUniformLocation(state.compProg, "u_halTex"), 1);
  gl.uniform1i(gl.getUniformLocation(state.compProg, "u_bloomTex"), 2);
  gl.uniform1i(gl.getUniformLocation(state.compProg, "u_skinBlurTex"), 3);
  gl.uniform2f(gl.getUniformLocation(state.compProg, "u_resolution"), w, h);
  // The caller measures from the canvas top. The framebuffer origin is at the bottom.
  gl.uniform4f(gl.getUniformLocation(state.compProg, "u_frameRect"), fx, 1 - fy - fh, fw, fh);
  gl.uniform1f(gl.getUniformLocation(state.compProg, "u_halation"), params.halation);
  gl.uniform1f(gl.getUniformLocation(state.compProg, "u_bloom"), params.bloom);
  gl.uniform1f(gl.getUniformLocation(state.compProg, "u_ca"), params.ca);
  gl.uniform1f(gl.getUniformLocation(state.compProg, "u_grain"), params.grain);
  gl.uniform1f(gl.getUniformLocation(state.compProg, "u_grainSize"), params.grainSize);
  gl.uniform1f(gl.getUniformLocation(state.compProg, "u_colorGrain"), params.colorGrain);
  gl.uniform1f(gl.getUniformLocation(state.compProg, "u_vignette"), params.vignette);
  gl.uniform1f(gl.getUniformLocation(state.compProg, "u_mono"), params.mono ? 1 : 0);
  gl.uniform1f(gl.getUniformLocation(state.compProg, "u_seed"), params.seed);
  gl.uniform1i(gl.getUniformLocation(state.compProg, "u_leakMode"), params.leakMode);
  gl.uniform1f(gl.getUniformLocation(state.compProg, "u_leakStrength"), params.leakStrength);
  gl.uniform1i(gl.getUniformLocation(state.compProg, "u_flareMode"), params.flareMode);
  gl.uniform1f(gl.getUniformLocation(state.compProg, "u_flareStrength"), params.flareStrength);
  gl.uniform1i(gl.getUniformLocation(state.compProg, "u_lensMode"), params.lensMode ?? 0);
  gl.uniform1f(gl.getUniformLocation(state.compProg, "u_lensStrength"), params.lensStrength ?? 0);
  gl.uniform1f(gl.getUniformLocation(state.compProg, "u_flashFired"), params.flashFired ? 1 : 0);
  gl.uniform1f(gl.getUniformLocation(state.compProg, "u_skinFinish"), skinFinish);
  gl.uniform1f(gl.getUniformLocation(state.compProg, "u_detail"), params.detail ?? 0);

  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  return true;
}
