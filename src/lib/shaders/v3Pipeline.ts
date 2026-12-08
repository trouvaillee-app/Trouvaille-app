/**
 * Trouvaille Engine v4 — Display P3 Half-Float Multi-Pass WebGL2 / WebGL1 FBO Film Pipeline
 *
 * Deterministic physical pass order:
 *   Pass 1 (Base Grade RGBA16F FBO — unclamped >1.0 HDR headroom):
 *     Linearize -> White Balance (Temp/Tint) -> Exposure -> Highlights/Shadows
 *     -> Subject-Aware Xenon Flash (-0.85 EV cool ambient falloff + warm skin bounce)
 *     -> Mid-Gray-Pinned AgX Filmic Tone Mapping -> Hardware 3D Half-Float LUT (33³/64³)
 *     -> Skin Protection -> Saturation/Vibrance/Contrast/Fade -> In-Shader lookIntensity Blend
 *     -> Emulsion-Burned 7-Segment Quartz LED Date Stamp (emissive >1.0 light before halation & grain)
 *   Pass 2 (Highlight Extract FBO, 1/4 res):
 *     Extract unclamped red-weighted linear halation radiance (A) & HDR bloom energy (RGB)
 *   Pass 3 (Halation Core Blur Ping-Pong, 1/4 res, shortEdge-normalized):
 *     Separable Gaussian H + V (tight ruby-orange core)
 *   Pass 4 (Wide Tail & Pro-Mist Bloom Ping-Pong, 1/8 res, shortEdge-normalized):
 *     Separable Gaussian H + V x2 (wide exponential crimson scatter tail + Pro-Mist diffusion)
 *   Pass 5 (Final Composite -> Display P3 Canvas):
 *     Lens Attachment + Lateral CA + Radial Corner MTF Softness -> Pre-Grain 0.45px ISP Softening
 *     -> Normalized Micro-Detail -> Skin Finish -> Dual-Scale Red-Layer Halation -> Pro-Mist Bloom
 *     -> CCD Vertical Smear & Purple Fringe (on CCD stocks) -> Scene-Reactive Optical Flare
 *     -> Log-Density Multi-Scale Film Grain (or CCD Sensor Noise) -> Vignette -> FBM Light Leak -> Dither
 */

import type { DateStampColor, DateStampPosition, DateStampStyle } from "@/types";
import type { FilmOpticId } from "../filmOptics";
import { AGX_GLSL } from "./agxToneMap";
import { GRAIN_GLSL } from "./filmGrain";
import { float32ToHalfFloat, getFilmGL, isWebGL2Context, type FilmGLContext } from "./glContext";
import {
  BLUR_PASS_FRAG,
  FULLSCREEN_VERT,
  GPU_OPTICS_GLSL,
  HIGHLIGHT_EXTRACT_FRAG,
  VIDEO_VERT,
} from "./opticalEffects";

import { FLASH_GRADE_GLSL, XENON_DEFAULT_FALLOFF_EV } from "../flashGrade";

export const V3_CUBE_SIZE = 33;

const VIDEO_VERT_GL2 = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  v_uv.y = 1.0 - v_uv.y;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

// Pass 0A: Downsampled coarse log2-luminance extractor (rendered with FULLSCREEN_VERT so UV matches u_tex 1:1)
const LOG_LUMA_EXTRACT_FRAG = `
precision highp float;
uniform sampler2D u_tex;
uniform vec2 u_crop;
varying vec2 v_uv;

vec3 decLin(vec3 c) {
  vec3 v = clamp(c, 0.0, 1.0);
  return mix(v / 12.92, pow((v + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), v));
}

void main() {
  vec2 uv = (v_uv - 0.5) * u_crop + 0.5;
  vec3 lin = decLin(texture2D(u_tex, uv).rgb);
  float lum = max(dot(lin, vec3(0.2126, 0.7152, 0.0722)), 1e-4);
  float enc = clamp((log2(lum) + 13.5) / 14.0, 0.0, 1.0);
  gl_FragColor = vec4(enc, enc, enc, 1.0);
}
`;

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

const QUARTZ_LED_GLSL = `
float sdSegCapsule(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-5), 0.0, 1.0);
  return length(pa - ba * h);
}

float segBit(float mask, float bitVal) {
  return step(0.5, mod(floor(mask / bitVal + 0.001), 2.0));
}

float evalQuartzGlyph(vec2 p, float code, float dotStyle) {
  if (code < 0.5) return 0.0;
  float d = 10.0;
  float thick = dotStyle > 0.5 ? 0.095 : 0.088;
  if (code < 127.5) {
    // Standard 7-segment LED geometry in local cell x in [0,1], y in [0,1] (y=0 top, y=1 bottom)
    if (segBit(code, 1.0) > 0.5)  d = min(d, sdSegCapsule(p, vec2(0.22, 0.10), vec2(0.78, 0.10)));
    if (segBit(code, 2.0) > 0.5)  d = min(d, sdSegCapsule(p, vec2(0.84, 0.16), vec2(0.84, 0.45)));
    if (segBit(code, 4.0) > 0.5)  d = min(d, sdSegCapsule(p, vec2(0.84, 0.55), vec2(0.84, 0.84)));
    if (segBit(code, 8.0) > 0.5)  d = min(d, sdSegCapsule(p, vec2(0.22, 0.90), vec2(0.78, 0.90)));
    if (segBit(code, 16.0) > 0.5) d = min(d, sdSegCapsule(p, vec2(0.16, 0.55), vec2(0.16, 0.84)));
    if (segBit(code, 32.0) > 0.5) d = min(d, sdSegCapsule(p, vec2(0.16, 0.16), vec2(0.16, 0.45)));
    if (segBit(code, 64.0) > 0.5) d = min(d, sdSegCapsule(p, vec2(0.22, 0.50), vec2(0.78, 0.50)));
  } else if (code < 128.5) {
    // 128: apostrophe '
    d = sdSegCapsule(p, vec2(0.56, 0.08), vec2(0.46, 0.30));
  } else if (code < 129.5) {
    // 129: period .
    d = length(p - vec2(0.50, 0.86));
    thick = 0.105;
  } else if (code < 130.5) {
    // 130: middle dot
    d = length(p - vec2(0.50, 0.50));
    thick = 0.105;
  } else if (code < 131.5) {
    // 131: slash /
    d = sdSegCapsule(p, vec2(0.76, 0.12), vec2(0.24, 0.88));
  } else if (code < 132.5) {
    // 132: colon :
    d = min(length(p - vec2(0.50, 0.33)), length(p - vec2(0.50, 0.67)));
    thick = 0.095;
  }
  float core = 1.0 - smoothstep(thick * 0.55, thick * 1.25, d);
  // Subtle optical LED phosphor falloff around each diode bar
  float halo = exp(-d * d * (dotStyle > 0.5 ? 24.0 : 38.0)) * (dotStyle > 0.5 ? 0.52 : 0.34);
  return clamp(core + halo, 0.0, 1.35);
}

float sampleQuartzDateStamp(
  vec2 uv,
  vec2 res,
  int count,
  float glyphs[16],
  int posMode,
  float dotStyle
) {
  if (count <= 0) return 0.0;
  float shortEdge = max(1.0, min(res.x, res.y));
  float charH = shortEdge * (dotStyle > 0.5 ? 0.029 : 0.031);
  float charW = charH * 0.60;
  float advance = charW * 1.18;
  float totalW = float(count) * advance - (advance - charW);

  vec2 px = uv * res;
  vec2 localPx;
  if (posMode == 4) {
    // vertical-left: bottom-up along left margin
    vec2 origin = vec2(res.x * 0.048, res.y * 0.94);
    vec2 rel = px - origin;
    localPx = vec2(-rel.y, rel.x);
  } else {
    float left = (posMode == 1 || posMode == 3) ? 1.0 : 0.0;
    float top = (posMode == 2 || posMode == 3) ? 1.0 : 0.0;
    float ox = left > 0.5 ? res.x * 0.055 : res.x * 0.945 - totalW;
    float oy = top > 0.5 ? res.y * 0.045 : res.y * 0.955 - charH;
    localPx = px - vec2(ox, oy);
  }

  // Fast reject outside padded stamp bounding box
  float pad = charH * 0.45;
  if (localPx.x < -pad || localPx.x > totalW + pad || localPx.y < -pad || localPx.y > charH + pad) {
    return 0.0;
  }

  float idxF = floor(localPx.x / advance);
  float maxEmit = 0.0;
  // Evaluate active cell and immediate horizontal neighbor for continuous phosphor bleed
  for (int k = 0; k < 16; k++) {
    if (k >= count) break;
    float fk = float(k);
    if (abs(fk - idxF) > 1.1) continue;
    vec2 cellUv = vec2((localPx.x - fk * advance) / charW, localPx.y / charH);
    if (cellUv.x > -0.35 && cellUv.x < 1.35 && cellUv.y > -0.35 && cellUv.y < 1.35) {
      maxEmit = max(maxEmit, evalQuartzGlyph(cellUv, glyphs[k], dotStyle));
    }
  }
  return maxEmit;
}
`;

function buildBaseGradeFrag(useGL2: boolean): string {
  const header = useGL2
    ? `#version 300 es
precision highp float;
precision highp sampler3D;
uniform sampler2D u_tex;
uniform sampler3D u_cube3d;
uniform sampler2D u_mask;
uniform sampler2D u_lumaBlurTex;
uniform float u_lutSize;
in vec2 v_uv;
out vec4 fragColor;`
    : `precision highp float;
uniform sampler2D u_tex;
uniform sampler2D u_cube;
uniform sampler2D u_mask;
uniform sampler2D u_lumaBlurTex;
uniform float u_lutSize;
varying vec2 v_uv;`;

  const tex2D = useGL2 ? "texture" : "texture2D";
  const outVar = useGL2 ? "fragColor" : "gl_FragColor";

  const lutLookup = useGL2
    ? `
vec3 sampleFilmLut(vec3 rgb) {
  float n = max(2.0, u_lutSize);
  vec3 coord = (clamp(rgb, 0.0, 1.0) * (n - 1.0) + 0.5) / n;
  return texture(u_cube3d, coord).rgb;
}
`
    : `
vec3 fetchLut33(float r, float g, float b) {
  vec2 uv = (vec2(r + 33.0 * b, g) + 0.5) / vec2(1089.0, 33.0);
  return texture2D(u_cube, uv).rgb;
}

vec3 sampleFilmLut(vec3 rgb) {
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
`;

  return `${header}
uniform vec2 u_crop;
uniform float u_useLut;
uniform float u_agxPunch;
uniform float u_whitePoint;
uniform float u_exposure;
uniform float u_smartEv;
uniform float u_smartShadow;
uniform float u_smartHighlight;
uniform float u_smartLocalContrast;
uniform float u_clarity;
uniform float u_wideColor;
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
uniform float u_lookIntensity;
uniform float u_halfFloat;
uniform float u_stampEnabled;
uniform vec2 u_stampResolution;
uniform int u_stampCount;
uniform float u_stampGlyphs[16];
uniform vec3 u_stampColor;
uniform float u_stampInk;
uniform int u_stampPos;
uniform float u_stampDotStyle;

${AGX_GLSL}
${FLASH_GRADE_GLSL}
${SKIN_HUE_GLSL}
${QUARTZ_LED_GLSL}
${lutLookup}

vec3 p3LinearToSrgbGamutMapped(vec3 p3) {
  vec3 srgb = vec3(
    1.2249401 * p3.r - 0.2249401 * p3.g,
    -0.0420569 * p3.r + 1.0420569 * p3.g,
    -0.0196376 * p3.r - 0.0786361 * p3.g + 1.0982737 * p3.b
  );
  float peak = max(1.0, max(srgb.r, max(srgb.g, srgb.b)));
  vec3 scaled = srgb / peak;
  float y = clamp(dot(scaled, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0);
  float minC = min(scaled.r, min(scaled.g, scaled.b));
  float maxC = max(scaled.r, max(scaled.g, scaled.b));
  float sNeg = minC < 0.0 ? y / max(y - minC, 1e-5) : 1.0;
  float sPos = maxC > 1.0 ? (1.0 - y) / max(maxC - y, 1e-5) : 1.0;
  float s = clamp(min(sNeg, sPos), 0.0, 1.0);
  return max(vec3(y) + (scaled - vec3(y)) * s, vec3(0.0)) * peak;
}

vec3 srgbLinearToP3(vec3 srgb) {
  return vec3(
    0.8224621 * srgb.r + 0.1775379 * srgb.g,
    0.0331941 * srgb.r + 0.9668059 * srgb.g,
    0.0170827 * srgb.r + 0.0723974 * srgb.g + 0.9105199 * srgb.b
  );
}

void main() {
  vec2 uv = (v_uv - 0.5) * u_crop + 0.5;
  vec3 srgb = ${tex2D}(u_tex, uv).rgb;
  float mask = u_hasMask > 0.5 ? ${tex2D}(u_mask, uv).r : 0.0;

  // 1. Linearize sRGB/P3 -> linear light
  vec3 lin = srgbToLinear(srgb);

  // 1b. Smart Scene-Aware Pre-LUT Adaptive Light Engine (v4.1)
  // Runs in linear light before the 3D LUT so every film stock keeps authentic dye hues & black anchor.
  if (abs(u_smartEv) > 0.0005 || u_smartShadow > 0.0005 || abs(u_smartHighlight) > 0.0005) {
    float sLum = max(dot(lin, vec3(0.2126, 0.7152, 0.0722)), 1e-5);
    float logL = log2(sLum);
    float shW = 1.0 - smoothstep(-6.4, -1.5, logL);
    float toeGuard = smoothstep(-10.2, -7.2, logL);
    float hiW = smoothstep(-1.4, 0.0, logL);
    float detailLog = 0.0;
    if (u_smartLocalContrast > 0.001) {
      float encBlur = ${tex2D}(u_lumaBlurTex, v_uv).r;
      float blurLogL = encBlur * 14.0 - 13.5;
      detailLog = clamp(logL - blurLogL, -0.75, 0.75);
    }
    float gainEV =
      u_smartEv +
      u_smartShadow * shW * toeGuard +
      u_smartHighlight * hiW +
      detailLog * u_smartLocalContrast * shW;
    lin = max(lin * exp2(gainEV), vec3(0.0));

    // Gentle noise-chroma restraint in strongly lifted deep shadows
    float liftAmt = clamp((gainEV - u_smartEv) / 1.6, 0.0, 1.0) * shW;
    if (liftAmt > 0.01) {
      float nl = dot(lin, vec3(0.2126, 0.7152, 0.0722));
      float satKeep = 1.0 - 0.14 * liftAmt;
      lin = max(vec3(nl) + (lin - vec3(nl)) * satKeep, vec3(0.0));
    }

    // Soft linear highlight shoulder > 0.90 preserving silky cloud & white-fabric texture
    vec3 over = max(lin - vec3(0.90), vec3(0.0));
    lin = min(lin, vec3(0.90)) + over / (vec3(1.0) + over * 2.2);
  }

  if (u_clarity > 0.001) {
    float cLum = max(dot(lin, vec3(0.2126, 0.7152, 0.0722)), 1e-5);
    float cLogL = log2(cLum);
    float cEncBlur = ${tex2D}(u_lumaBlurTex, v_uv).r;
    float cBlurLogL = cEncBlur * 14.0 - 13.5;
    float cDetailLog = clamp(cLogL - cBlurLogL, -0.75, 0.75);
    float midW = smoothstep(-8.0, -4.0, cLogL) * (1.0 - smoothstep(-1.2, 0.0, cLogL));
    lin = max(lin * exp2(cDetailLog * u_clarity * midW), vec3(0.0));
  }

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

  // 3b. Subject-Aware Xenon Flash physics (-0.85 EV cool ambient falloff + warm skin bounce)
  if (u_flashFired > 0.5) {
    if (u_hasMask > 0.5) {
      lin = applySubjectXenonFlash(lin, mask, u_flashFalloffEV);
    }
    lin = shapeRecordedFlash(lin);
  }

  // Capture linear HDR specular headroom (>1.0) so RGBA16F baseFbo feeds physical halation/bloom
  vec3 hdrExcess = max(lin - vec3(1.0), vec3(0.0));

  // 4. Mid-Gray-Pinned AgX Filmic Tone Mapping (with optional Display P3 -> sRGB LUT gamut map)
  vec3 lutLin = (u_useLut > 0.5 && u_wideColor > 0.5) ? p3LinearToSrgbGamutMapped(lin) : lin;
  vec3 mapped = u_useLut > 0.5 ? agxToneMap(lutLin, u_agxPunch, u_whitePoint) : linearToSrgb(lin);

  // 5. Hardware 3D Half-Float LUT (WebGL2) / 33³ Tetrahedral Atlas (WebGL1)
  vec3 graded = u_useLut > 0.5 ? sampleFilmLut(mapped) : mapped;
  if (u_useLut > 0.5 && u_wideColor > 0.5) {
    graded = clamp(linearToSrgb(max(srgbLinearToP3(srgbToLinear(graded)), vec3(0.0))), vec3(0.0), vec3(1.0));
  }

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

  // 5b2. Post-LUT user saturation
  if (abs(u_saturation) > 0.001) {
    float sL = dot(graded, vec3(0.2126, 0.7152, 0.0722));
    graded = clamp(vec3(sL) + (graded - vec3(sL)) * (1.0 + u_saturation), 0.0, 1.0);
  }

  // 5c. Per-photo adaptive vibrance (lifts muted colors while protecting saturated hues & skin)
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

  // 8. In-shader lookIntensity blend BEFORE CA/lens/optics so partial intensity never causes double-image ghosting
  if (u_lookIntensity < 0.999) {
    graded = mix(srgb, graded, clamp(u_lookIntensity, 0.0, 1.0));
  }

  // 9. Preserve HDR specular energy (>1.0) into RGBA16F FBO for Pass 2 red-layer halation & bloom
  graded = max(graded, vec3(0.0));
  if (u_halfFloat > 0.5) {
    float hiPeak = max(graded.r, max(graded.g, graded.b));
    graded += hdrExcess * 0.45 * smoothstep(0.80, 0.98, hiPeak);
  }

  // 10. Emulsion-burned 7-Segment Quartz LED Date Stamp (emitted as HDR scene light BEFORE halation & grain)
  if (u_stampEnabled > 0.5) {
    float led = sampleQuartzDateStamp(v_uv, u_stampResolution, u_stampCount, u_stampGlyphs, u_stampPos, u_stampDotStyle);
    if (led > 0.001) {
      if (u_stampInk > 0.5) {
        graded = mix(graded, u_stampColor, clamp(led, 0.0, 0.92));
      } else {
        graded += u_stampColor * led;
      }
    }
  }

  ${outVar} = vec4(max(graded, vec3(0.0)), clamp(skinW, 0.0, 1.0));
}
`;
}

const BASE_GRADE_FRAG_GL1 = buildBaseGradeFrag(false);
const BASE_GRADE_FRAG_GL2 = buildBaseGradeFrag(true);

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
uniform float u_preGrainSoften;
uniform float u_cornerSoftness;
uniform float u_ccdMode;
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
  float shortEdge = max(1.0, min(u_resolution.x, u_resolution.y));
  vec2 normPx = vec2(max(1.0, shortEdge / 1200.0)) / max(u_resolution, vec2(1.0));

  // 1. Base Sample + Optical Lens Attachment (Holga/Prism/Fisheye) + Lateral CA
  vec4 baseSample = texture2D(u_baseTex, v_uv);
  vec3 c = clamp(baseSample.rgb, 0.0, 1.0);
  float skinW = baseSample.a;
  if (frameWeight > 0.0 && (u_ca > 0.001 || (((u_lensMode >= 1 && u_lensMode <= 3) || u_lensMode == 8) && u_lensStrength > 0.001))) {
    vec3 lens = clamp(sampleLensBase(u_baseTex, v_uv, frameUv, u_frameRect, u_lensMode, u_lensStrength, u_ca), 0.0, 1.0);
    c = mix(c, lens, frameWeight);
  }

  // 1a0. Subtle radial corner MTF softness for vintage compact lenses (Saudade, Candid, Flaneur)
  if (u_cornerSoftness > 0.001 && frameWeight > 0.0) {
    float cornerW = smoothstep(0.16, 0.68, r2) * u_cornerSoftness * frameWeight;
    if (cornerW > 0.002) {
      vec2 tang = vec2(-centered.y, centered.x);
      vec2 offA = (centered * 1.6 + tang * 0.9) * normPx * 3.2;
      vec2 offB = (centered * 1.6 - tang * 0.9) * normPx * 3.2;
      vec3 mtf = (
        clamp(texture2D(u_baseTex, clamp(v_uv + offA, 0.0, 1.0)).rgb, 0.0, 1.0) +
        clamp(texture2D(u_baseTex, clamp(v_uv - offA, 0.0, 1.0)).rgb, 0.0, 1.0) +
        clamp(texture2D(u_baseTex, clamp(v_uv + offB, 0.0, 1.0)).rgb, 0.0, 1.0) +
        clamp(texture2D(u_baseTex, clamp(v_uv - offB, 0.0, 1.0)).rgb, 0.0, 1.0)
      ) * 0.25;
      c = mix(c, mtf, clamp(cornerW * 0.65, 0.0, 0.65));
    }
  }

  // 1a1. Pre-grain ~0.45px digital ISP edge de-sharpening on analog film stocks
  if (u_preGrainSoften > 0.001) {
    vec2 sp = normPx * 0.48;
    vec3 soft4 = (
      clamp(texture2D(u_baseTex, clamp(v_uv + vec2(sp.x, sp.y), 0.0, 1.0)).rgb, 0.0, 1.0) +
      clamp(texture2D(u_baseTex, clamp(v_uv + vec2(-sp.x, sp.y), 0.0, 1.0)).rgb, 0.0, 1.0) +
      clamp(texture2D(u_baseTex, clamp(v_uv + vec2(sp.x, -sp.y), 0.0, 1.0)).rgb, 0.0, 1.0) +
      clamp(texture2D(u_baseTex, clamp(v_uv + vec2(-sp.x, -sp.y), 0.0, 1.0)).rgb, 0.0, 1.0)
    ) * 0.25;
    c = mix(c, soft4, clamp(u_preGrainSoften * 0.42, 0.0, 0.45));
  }

  // 1a. Resolution-normalized edge-aware micro-detail / crispness (attenuated on skin)
  if (u_detail > 0.001) {
    vec3 blur4 = (
      clamp(texture2D(u_baseTex, clamp(v_uv + vec2(normPx.x, 0.0), 0.0, 1.0)).rgb, 0.0, 1.0) +
      clamp(texture2D(u_baseTex, clamp(v_uv - vec2(normPx.x, 0.0), 0.0, 1.0)).rgb, 0.0, 1.0) +
      clamp(texture2D(u_baseTex, clamp(v_uv + vec2(0.0, normPx.y), 0.0, 1.0)).rgb, 0.0, 1.0) +
      clamp(texture2D(u_baseTex, clamp(v_uv - vec2(0.0, normPx.y), 0.0, 1.0)).rgb, 0.0, 1.0)
    ) * 0.25;
    vec3 d = c - blur4;
    d = sign(d) * max(abs(d) - 0.012, 0.0);
    vec3 delta = clamp(d, -0.08, 0.08);
    float skinA = max(skinW, skinHueWeight(c));
    c = clamp(c + delta * u_detail * 1.45 * (1.0 - 0.72 * skinA), 0.0, 1.0);
  }

  // 1b. Edge-preserving subject skin finish
  if (u_skinFinish > 0.001 && skinW > 0.001) {
    vec3 blurred = clamp(texture2D(u_skinBlurTex, v_uv).rgb, 0.0, 1.0);
    float edgePreserve = 1.0 - clamp(length(c - blurred) * 6.0, 0.0, 1.0);
    c = mix(c, blurred, 0.5 * u_skinFinish * skinW * edgePreserve);
  }

  // 2. Dual-Scale Red-Layer Halation Pass (tight scarlet core + wide crimson backing scatter)
  if (u_halation > 0.001) {
    float halCore = texture2D(u_halTex, v_uv).a;
    float halWide = texture2D(u_bloomTex, v_uv).a;
    float selfCore = smoothstep(0.84, 0.99, dot(c, vec3(0.2126, 0.7152, 0.0722))) * 0.55;
    float coreSpill = max(0.0, halCore - selfCore);
    float wideSpill = max(0.0, halWide - selfCore * 0.35);
    vec3 coreTint = u_mono > 0.5 ? vec3(0.75) : vec3(1.0, 0.28, 0.07);
    vec3 tailTint = u_mono > 0.5 ? vec3(0.55) : vec3(1.0, 0.12, 0.04);
    vec3 halGlow = (coreTint * coreSpill * 0.78 + tailTint * wideSpill * 0.68) * u_halation * 1.15;
    c = 1.0 - (1.0 - c) * (1.0 - clamp(halGlow, 0.0, 0.85));
  }

  // 3. GPU Bloom / Pro-Mist Lens Diffusion Pass (with extra pearlescent sheen on flash speculars)
  float effBloom = u_bloom + (u_flashFired > 0.5 ? 0.14 : 0.0);
  if (effBloom > 0.001) {
    vec3 bloomCol = texture2D(u_bloomTex, v_uv).rgb;
    vec3 bloomTint = u_mono > 0.5
      ? vec3(1.0)
      : u_flashFired > 0.5
        ? vec3(1.04, 1.01, 0.97)
        : vec3(1.03, 0.99, 0.94);
    vec3 veil = bloomCol * bloomTint * effBloom * 0.66;
    c = 1.0 - (1.0 - c) * (1.0 - clamp(veil, 0.0, 0.74));
  }

  // 3b. Authentic Early-2000s CCD Sensor Physics (vertical highlight smear + purple microlens fringe)
  if (u_ccdMode > 0.5) {
    float smear = 0.0;
    smear += texture2D(u_halTex, clamp(v_uv + vec2(0.0, 0.025), 0.0, 1.0)).a * 0.40;
    smear += texture2D(u_halTex, clamp(v_uv - vec2(0.0, 0.025), 0.0, 1.0)).a * 0.40;
    smear += texture2D(u_halTex, clamp(v_uv + vec2(0.0, 0.060), 0.0, 1.0)).a * 0.28;
    smear += texture2D(u_halTex, clamp(v_uv - vec2(0.0, 0.060), 0.0, 1.0)).a * 0.28;
    smear += texture2D(u_halTex, clamp(v_uv + vec2(0.0, 0.110), 0.0, 1.0)).a * 0.16;
    smear += texture2D(u_halTex, clamp(v_uv - vec2(0.0, 0.110), 0.0, 1.0)).a * 0.16;
    float smearEnergy = max(0.0, smear - 0.58) * 0.36;
    vec3 smearCol = vec3(0.92, 0.88, 1.0) * smearEnergy;

    float halEdge = texture2D(u_halTex, v_uv).a;
    float baseLumCcd = dot(c, vec3(0.2126, 0.7152, 0.0722));
    float purpleFringe = max(0.0, halEdge - smoothstep(0.75, 0.96, baseLumCcd) * 0.85) * 0.42;
    vec3 fringeCol = vec3(0.54, 0.14, 0.86) * purpleFringe;

    c = 1.0 - (1.0 - c) * (1.0 - clamp(smearCol + fringeCol, 0.0, 0.55));
  }

  // 4. Scene-Reactive GPU Optical Flare (receives both tight specular u_halTex & wide u_bloomTex)
  if (u_flareMode > 0 && u_flareStrength > 0.001) {
    vec3 flare = computeGpuOpticalFlare(u_halTex, u_bloomTex, v_uv, u_flareMode, u_flareStrength, u_seed, u_resolution);
    c = 1.0 - (1.0 - c) * (1.0 - clamp(flare, 0.0, 0.92));
  }

  // 5. Creative flash gels + negative dust specks
  if (frameWeight > 0.0) {
    vec3 gelAndDust = applyGpuGelAndDust(c, clamp(frameUv, 0.0, 1.0), u_lensMode, u_lensStrength, u_seed);
    c = mix(c, gelAndDust, frameWeight);
  }

  // 5b. Radial direct-flash falloff before film grain
  if (u_flashFired > 0.5) {
    float flashFalloff = 1.0 - 0.08 * smoothstep(0.18, 0.95, r2);
    c *= mix(1.0, flashFalloff, frameWeight);
  }

  // 6. Constituent Log-Density Film Grain (or CCD electronic read noise on CCD stocks)
  if (u_ccdMode > 0.5) {
    c = applyCcdSensorNoise(c, v_uv, u_resolution, u_grain, u_seed);
  } else {
    c = applyOrganicFilmGrain(c, v_uv, u_resolution, u_grain, u_grainSize, u_colorGrain, u_seed);
  }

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

const QUARTZ_DIGIT_MASKS: Record<string, number> = {
  "0": 63,
  "1": 6,
  "2": 91,
  "3": 79,
  "4": 102,
  "5": 109,
  "6": 125,
  "7": 7,
  "8": 127,
  "9": 111,
  "-": 64,
  "'": 128,
  ".": 129,
  "·": 130,
  "/": 131,
  ":": 132,
  " ": 0,
};

/**
 * Encode a quartz date stamp string into 7-segment LED glyph codes for Pass 1 emulsion burn-in.
 * Returns `null` if the string contains letters/Kanji that require typographic Canvas 2D rendering.
 */
export function encodeQuartzDateStamp(text: string): { glyphs: Float32Array; count: number } | null {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 16) return null;
  const glyphs = new Float32Array(16);
  for (let i = 0; i < trimmed.length; i++) {
    const code = QUARTZ_DIGIT_MASKS[trimmed[i]];
    if (code === undefined) return null;
    glyphs[i] = code;
  }
  return { glyphs, count: trimmed.length };
}

function mapDateStampPos(pos?: DateStampPosition): number {
  switch (pos) {
    case "bottom-left":
      return 1;
    case "top-right":
      return 2;
    case "top-left":
      return 3;
    case "vertical-left":
      return 4;
    default:
      return 0; // bottom-right
  }
}

function mapDateStampEmission(color?: DateStampColor, style?: DateStampStyle): { rgb: [number, number, number]; ink: boolean } {
  const effective = color ?? (style === "dot" ? "amber" : "white");
  switch (effective) {
    case "amber":
      return { rgb: [2.35, 0.58, 0.10], ink: false };
    case "red":
      return { rgb: [2.45, 0.24, 0.14], ink: false };
    case "ivory":
      return { rgb: [1.45, 1.32, 1.08], ink: false };
    case "ink":
      return { rgb: [0.11, 0.10, 0.09], ink: true };
    default:
      return { rgb: [1.55, 1.55, 1.55], ink: false };
  }
}

/**
 * Resolves the effective global halation intensity for Pass 2–5.
 * Never inflates global halation when an emissive Quartz date stamp is active —
 * the stamp's localized LED phosphor halo is rendered directly inside `evalQuartzGlyph`,
 * keeping bright photo highlights untinted when `halation === 0` (e.g., Original look).
 */
export function resolveV3EffectiveHalation(halation: number): number {
  return Number.isFinite(halation) && halation > 0 ? halation : 0;
}

/**
 * Compute shortEdge-normalized separable Gaussian blur steps for dual-scale halation & bloom
 * so 126px thumbnails, 1440px previews, and 4032px exports match spatially 1:1.
 */
export function computeNormalizedBlurSteps(width: number, height: number): {
  halW: number;
  halH: number;
  bloomW: number;
  bloomH: number;
  halStep: number;
  bloomStep: number;
} {
  const halW = Math.max(16, Math.round(width * 0.25));
  const halH = Math.max(16, Math.round(height * 0.25));
  const bloomW = Math.max(16, Math.round(width * 0.125));
  const bloomH = Math.max(16, Math.round(height * 0.125));
  const shortEdge = Math.max(1, Math.min(width, height));
  const halStep = Math.max(0.25, (shortEdge * 0.25) / 280);
  const bloomStep = Math.max(0.25, (shortEdge * 0.125) / 72);
  return { halW, halH, bloomW, bloomH, halStep, bloomStep };
}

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
    case "swirl-soft":
      return 8;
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

interface V3UniformLocations {
  luma_tex: WebGLUniformLocation | null;
  luma_crop: WebGLUniformLocation | null;
  blur_tex: WebGLUniformLocation | null;
  blur_dir: WebGLUniformLocation | null;
  extract_baseTex: WebGLUniformLocation | null;
  base_cube3d: WebGLUniformLocation | null;
  base_cube: WebGLUniformLocation | null;
  base_tex: WebGLUniformLocation | null;
  base_mask: WebGLUniformLocation | null;
  base_lumaBlurTex: WebGLUniformLocation | null;
  base_lutSize: WebGLUniformLocation | null;
  base_crop: WebGLUniformLocation | null;
  base_useLut: WebGLUniformLocation | null;
  base_agxPunch: WebGLUniformLocation | null;
  base_whitePoint: WebGLUniformLocation | null;
  base_exposure: WebGLUniformLocation | null;
  base_smartEv: WebGLUniformLocation | null;
  base_smartShadow: WebGLUniformLocation | null;
  base_smartHighlight: WebGLUniformLocation | null;
  base_smartLocalContrast: WebGLUniformLocation | null;
  base_clarity: WebGLUniformLocation | null;
  base_wideColor: WebGLUniformLocation | null;
  base_temp: WebGLUniformLocation | null;
  base_tint: WebGLUniformLocation | null;
  base_contrast: WebGLUniformLocation | null;
  base_highlights: WebGLUniformLocation | null;
  base_shadows: WebGLUniformLocation | null;
  base_fade: WebGLUniformLocation | null;
  base_flashFired: WebGLUniformLocation | null;
  base_hasMask: WebGLUniformLocation | null;
  base_flashFalloffEV: WebGLUniformLocation | null;
  base_saturation: WebGLUniformLocation | null;
  base_vibrance: WebGLUniformLocation | null;
  base_lookIntensity: WebGLUniformLocation | null;
  base_halfFloat: WebGLUniformLocation | null;
  base_stampEnabled: WebGLUniformLocation | null;
  base_stampResolution: WebGLUniformLocation | null;
  base_stampCount: WebGLUniformLocation | null;
  base_stampGlyphs: WebGLUniformLocation | null;
  base_stampColor: WebGLUniformLocation | null;
  base_stampInk: WebGLUniformLocation | null;
  base_stampPos: WebGLUniformLocation | null;
  base_stampDotStyle: WebGLUniformLocation | null;
  comp_baseTex: WebGLUniformLocation | null;
  comp_halTex: WebGLUniformLocation | null;
  comp_bloomTex: WebGLUniformLocation | null;
  comp_skinBlurTex: WebGLUniformLocation | null;
  comp_resolution: WebGLUniformLocation | null;
  comp_frameRect: WebGLUniformLocation | null;
  comp_halation: WebGLUniformLocation | null;
  comp_bloom: WebGLUniformLocation | null;
  comp_ca: WebGLUniformLocation | null;
  comp_grain: WebGLUniformLocation | null;
  comp_grainSize: WebGLUniformLocation | null;
  comp_colorGrain: WebGLUniformLocation | null;
  comp_vignette: WebGLUniformLocation | null;
  comp_mono: WebGLUniformLocation | null;
  comp_seed: WebGLUniformLocation | null;
  comp_leakMode: WebGLUniformLocation | null;
  comp_leakStrength: WebGLUniformLocation | null;
  comp_flareMode: WebGLUniformLocation | null;
  comp_flareStrength: WebGLUniformLocation | null;
  comp_lensMode: WebGLUniformLocation | null;
  comp_lensStrength: WebGLUniformLocation | null;
  comp_flashFired: WebGLUniformLocation | null;
  comp_skinFinish: WebGLUniformLocation | null;
  comp_detail: WebGLUniformLocation | null;
  comp_preGrainSoften: WebGLUniformLocation | null;
  comp_cornerSoftness: WebGLUniformLocation | null;
  comp_ccdMode: WebGLUniformLocation | null;
}

interface V3PipelineState {
  gl: FilmGLContext;
  useGL2Lut3D: boolean;
  useHalfFloat: boolean;
  quadBuf: WebGLBuffer;
  srcTex: WebGLTexture;
  lutTex: WebGLTexture;
  maskTex: WebGLTexture;
  uploadedLutKey?: Uint8Array | Float32Array | Uint16Array;
  uploadedLutSize: number;
  uploadedMask?: TexImageSource | null;
  baseProg: WebGLProgram;
  lumaProg: WebGLProgram;
  extractProg: WebGLProgram;
  blurProg: WebGLProgram;
  compProg: WebGLProgram;
  uniforms: V3UniformLocations;
  baseFbo: FboTarget;
  lumaA: FboTarget;
  lumaB: FboTarget;
  halA: FboTarget;
  halB: FboTarget;
  bloomA: FboTarget;
  bloomB: FboTarget;
  skinA: FboTarget;
  skinB: FboTarget;
  maxTexSize: number;
  max3DTexSize: number;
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

function createLinearTex3D(gl: WebGL2RenderingContext): WebGLTexture | null {
  const tex = gl.createTexture();
  if (!tex) return null;
  gl.bindTexture(gl.TEXTURE_3D, tex);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
  return tex;
}

function convertStrip33ToHalf3D(strip: Uint8Array): Uint16Array {
  const size = V3_CUBE_SIZE;
  const f32 = new Float32Array(size ** 3 * 4);
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        const srcAt = ((g * size + b) * size + r) * 4;
        const dstAt = ((b * size + g) * size + r) * 4;
        f32[dstAt] = strip[srcAt] / 255;
        f32[dstAt + 1] = strip[srcAt + 1] / 255;
        f32[dstAt + 2] = strip[srcAt + 2] / 255;
        f32[dstAt + 3] = 1;
      }
    }
  }
  return float32ToHalfFloat(f32);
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

    const gl2 = isWebGL2Context(gl) ? gl : null;
    let useGL2Lut3D = false;
    let baseProg: WebGLProgram | null = null;
    if (gl2) {
      baseProg = compileProgram(gl2, VIDEO_VERT_GL2, BASE_GRADE_FRAG_GL2);
      if (baseProg) useGL2Lut3D = true;
    }
    if (!baseProg) {
      baseProg = compileProgram(gl, VIDEO_VERT, BASE_GRADE_FRAG_GL1);
    }
    const lumaProg = compileProgram(gl, FULLSCREEN_VERT, LOG_LUMA_EXTRACT_FRAG);
    const extractProg = compileProgram(gl, FULLSCREEN_VERT, HIGHLIGHT_EXTRACT_FRAG);
    const blurProg = compileProgram(gl, FULLSCREEN_VERT, BLUR_PASS_FRAG);
    const compProg = compileProgram(gl, FULLSCREEN_VERT, COMPOSITE_FRAG);
    if (!baseProg || !lumaProg || !extractProg || !blurProg || !compProg) return null;

    const quadBuf = gl.createBuffer();
    if (!quadBuf) return null;
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    const wantsHalfFloat = Boolean(gl2 && (gl2.getExtension("EXT_color_buffer_float") || gl2.getExtension("EXT_color_buffer_half_float")));

    const srcTex = createLinearTex(gl);
    const lutTex = useGL2Lut3D && gl2 ? createLinearTex3D(gl2) : createLinearTex(gl);
    const maskTex = createLinearTex(gl);
    const baseFbo = createFbo(gl, 2, 2, wantsHalfFloat);
    const useHalfFloat = Boolean(baseFbo?.halfFloat);
    const lumaA = createFbo(gl, 2, 2, useHalfFloat);
    const lumaB = createFbo(gl, 2, 2, useHalfFloat);
    const halA = createFbo(gl, 2, 2, useHalfFloat);
    const halB = createFbo(gl, 2, 2, useHalfFloat);
    const bloomA = createFbo(gl, 2, 2, useHalfFloat);
    const bloomB = createFbo(gl, 2, 2, useHalfFloat);
    const skinA = createFbo(gl, 2, 2, useHalfFloat);
    const skinB = createFbo(gl, 2, 2, useHalfFloat);
    if (!srcTex || !lutTex || !maskTex || !baseFbo || !lumaA || !lumaB || !halA || !halB || !bloomA || !bloomB || !skinA || !skinB) return null;
    const allHalfFloat =
      baseFbo.halfFloat && lumaA.halfFloat && lumaB.halfFloat && halA.halfFloat && halB.halfFloat && bloomA.halfFloat && bloomB.halfFloat && skinA.halfFloat && skinB.halfFloat;
    // A neutral Original capture still binds the LUT & mask samplers, even when the shader skips them.
    if (useGL2Lut3D && gl2) {
      gl2.bindTexture(gl2.TEXTURE_3D, lutTex);
      const idHalf = float32ToHalfFloat(new Float32Array([0, 0, 0, 1]));
      gl2.texImage3D(gl2.TEXTURE_3D, 0, gl2.RGBA16F, 1, 1, 1, 0, gl2.RGBA, gl2.HALF_FLOAT, idHalf);
    } else {
      gl.bindTexture(gl.TEXTURE_2D, lutTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    }
    gl.bindTexture(gl.TEXTURE_2D, maskTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));

    const uniforms: V3UniformLocations = {
      luma_tex: gl.getUniformLocation(lumaProg, "u_tex"),
      luma_crop: gl.getUniformLocation(lumaProg, "u_crop"),
      blur_tex: gl.getUniformLocation(blurProg, "u_tex"),
      blur_dir: gl.getUniformLocation(blurProg, "u_dir"),
      extract_baseTex: gl.getUniformLocation(extractProg, "u_baseTex"),
      base_cube3d: useGL2Lut3D ? gl.getUniformLocation(baseProg, "u_cube3d") : null,
      base_cube: useGL2Lut3D ? null : gl.getUniformLocation(baseProg, "u_cube"),
      base_tex: gl.getUniformLocation(baseProg, "u_tex"),
      base_mask: gl.getUniformLocation(baseProg, "u_mask"),
      base_lumaBlurTex: gl.getUniformLocation(baseProg, "u_lumaBlurTex"),
      base_lutSize: gl.getUniformLocation(baseProg, "u_lutSize"),
      base_crop: gl.getUniformLocation(baseProg, "u_crop"),
      base_useLut: gl.getUniformLocation(baseProg, "u_useLut"),
      base_agxPunch: gl.getUniformLocation(baseProg, "u_agxPunch"),
      base_whitePoint: gl.getUniformLocation(baseProg, "u_whitePoint"),
      base_exposure: gl.getUniformLocation(baseProg, "u_exposure"),
      base_smartEv: gl.getUniformLocation(baseProg, "u_smartEv"),
      base_smartShadow: gl.getUniformLocation(baseProg, "u_smartShadow"),
      base_smartHighlight: gl.getUniformLocation(baseProg, "u_smartHighlight"),
      base_smartLocalContrast: gl.getUniformLocation(baseProg, "u_smartLocalContrast"),
      base_clarity: gl.getUniformLocation(baseProg, "u_clarity"),
      base_wideColor: gl.getUniformLocation(baseProg, "u_wideColor"),
      base_temp: gl.getUniformLocation(baseProg, "u_temp"),
      base_tint: gl.getUniformLocation(baseProg, "u_tint"),
      base_contrast: gl.getUniformLocation(baseProg, "u_contrast"),
      base_highlights: gl.getUniformLocation(baseProg, "u_highlights"),
      base_shadows: gl.getUniformLocation(baseProg, "u_shadows"),
      base_fade: gl.getUniformLocation(baseProg, "u_fade"),
      base_flashFired: gl.getUniformLocation(baseProg, "u_flashFired"),
      base_hasMask: gl.getUniformLocation(baseProg, "u_hasMask"),
      base_flashFalloffEV: gl.getUniformLocation(baseProg, "u_flashFalloffEV"),
      base_saturation: gl.getUniformLocation(baseProg, "u_saturation"),
      base_vibrance: gl.getUniformLocation(baseProg, "u_vibrance"),
      base_lookIntensity: gl.getUniformLocation(baseProg, "u_lookIntensity"),
      base_halfFloat: gl.getUniformLocation(baseProg, "u_halfFloat"),
      base_stampEnabled: gl.getUniformLocation(baseProg, "u_stampEnabled"),
      base_stampResolution: gl.getUniformLocation(baseProg, "u_stampResolution"),
      base_stampCount: gl.getUniformLocation(baseProg, "u_stampCount"),
      base_stampGlyphs: gl.getUniformLocation(baseProg, "u_stampGlyphs[0]"),
      base_stampColor: gl.getUniformLocation(baseProg, "u_stampColor"),
      base_stampInk: gl.getUniformLocation(baseProg, "u_stampInk"),
      base_stampPos: gl.getUniformLocation(baseProg, "u_stampPos"),
      base_stampDotStyle: gl.getUniformLocation(baseProg, "u_stampDotStyle"),
      comp_baseTex: gl.getUniformLocation(compProg, "u_baseTex"),
      comp_halTex: gl.getUniformLocation(compProg, "u_halTex"),
      comp_bloomTex: gl.getUniformLocation(compProg, "u_bloomTex"),
      comp_skinBlurTex: gl.getUniformLocation(compProg, "u_skinBlurTex"),
      comp_resolution: gl.getUniformLocation(compProg, "u_resolution"),
      comp_frameRect: gl.getUniformLocation(compProg, "u_frameRect"),
      comp_halation: gl.getUniformLocation(compProg, "u_halation"),
      comp_bloom: gl.getUniformLocation(compProg, "u_bloom"),
      comp_ca: gl.getUniformLocation(compProg, "u_ca"),
      comp_grain: gl.getUniformLocation(compProg, "u_grain"),
      comp_grainSize: gl.getUniformLocation(compProg, "u_grainSize"),
      comp_colorGrain: gl.getUniformLocation(compProg, "u_colorGrain"),
      comp_vignette: gl.getUniformLocation(compProg, "u_vignette"),
      comp_mono: gl.getUniformLocation(compProg, "u_mono"),
      comp_seed: gl.getUniformLocation(compProg, "u_seed"),
      comp_leakMode: gl.getUniformLocation(compProg, "u_leakMode"),
      comp_leakStrength: gl.getUniformLocation(compProg, "u_leakStrength"),
      comp_flareMode: gl.getUniformLocation(compProg, "u_flareMode"),
      comp_flareStrength: gl.getUniformLocation(compProg, "u_flareStrength"),
      comp_lensMode: gl.getUniformLocation(compProg, "u_lensMode"),
      comp_lensStrength: gl.getUniformLocation(compProg, "u_lensStrength"),
      comp_flashFired: gl.getUniformLocation(compProg, "u_flashFired"),
      comp_skinFinish: gl.getUniformLocation(compProg, "u_skinFinish"),
      comp_detail: gl.getUniformLocation(compProg, "u_detail"),
      comp_preGrainSoften: gl.getUniformLocation(compProg, "u_preGrainSoften"),
      comp_cornerSoftness: gl.getUniformLocation(compProg, "u_cornerSoftness"),
      comp_ccdMode: gl.getUniformLocation(compProg, "u_ccdMode"),
    };

    const state: V3PipelineState = {
      gl,
      useGL2Lut3D,
      useHalfFloat: allHalfFloat,
      quadBuf,
      srcTex,
      lutTex,
      maskTex,
      uploadedLutSize: 1,
      uploadedMask: null,
      baseProg,
      lumaProg,
      extractProg,
      blurProg,
      compProg,
      uniforms,
      baseFbo,
      lumaA,
      lumaB,
      halA,
      halB,
      bloomA,
      bloomB,
      skinA,
      skinB,
      maxTexSize: gl.getParameter(gl.MAX_TEXTURE_SIZE) as number,
      max3DTexSize: gl2 ? (gl2.getParameter(gl2.MAX_3D_TEXTURE_SIZE) as number) : 0,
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
  /** Optional native-resolution Float32Array 3D LUT in TEXTURE_3D layout ((b*N+g)*N+r)*4. */
  lutFloat?: Float32Array;
  /** Optional pre-packed IEEE-754 HALF_FLOAT Uint16Array 3D LUT for zero-conversion RGBA16F upload. */
  lutHalf?: Uint16Array;
  /** Cube edge length for `lutFloat`/`lutHalf` (e.g., 33 or 64). Defaults to 33. */
  lutSize?: number;
  useLut: boolean;
  agxPunch: number;
  whitePoint?: number;
  exposure: number; // EV shift (-1.1..1.1)
  /** Smart Scene-Aware Pre-LUT Adaptive Light Engine params (v4.1). */
  smartEv?: number;
  smartShadow?: number;
  smartHighlight?: number;
  smartLocalContrast?: number;
  clarity?: number;
  wideColor?: boolean;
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
  grainSize: number; // ~0.5..2.0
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
  /** In-shader look intensity blend (0..1) applied inside Pass 1 before CA/optics (eliminates ghosting). */
  lookIntensity?: number;
  /** Subtle ~0.45px pre-grain digital ISP edge softening (0..1) on analog film stocks. */
  preGrainSoften?: number;
  /** Subtle radial corner MTF softness (0..1) on vintage compact stocks. */
  cornerSoftness?: number;
  /** Enables authentic CCD vertical specular smear, purple microlens fringe & electronic read noise. */
  ccdMode?: boolean;
  /** Optional quartz date stamp text burned into Pass 1 emulsion before halation & grain. */
  dateStampText?: string;
  dateStampColor?: DateStampColor;
  dateStampPosition?: DateStampPosition;
  dateStampStyle?: DateStampStyle;
}

function bindQuad(gl: FilmGLContext, prog: WebGLProgram, buf: WebGLBuffer) {
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  const loc = gl.getAttribLocation(prog, "a_pos");
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
}

/**
 * Shrinks retained RGBA16F offscreen FBOs back to 2x2 after high-res exports so iOS WKWebView
 * does not hold multi-dozen-MB GPU backing stores between renders.
 */
export function shrinkV3Fbos(scratchCanvas: HTMLCanvasElement | undefined): void {
  if (!scratchCanvas) return;
  const state = v3Cache.get(scratchCanvas);
  if (!state || state.gl.isContextLost()) return;
  for (const target of [
    state.baseFbo,
    state.lumaA,
    state.lumaB,
    state.halA,
    state.halB,
    state.bloomA,
    state.bloomB,
    state.skinA,
    state.skinB,
  ]) {
    if (target.w > 2 || target.h > 2) {
      resizeFbo(state, target, 2, 2);
    }
  }
}

/**
 * Executes the 5-stage multi-pass WebGL2/WebGL1 Display P3 Half-Float pipeline on `scratchCanvas`.
 * Returns true on success; caller falls back to CPU renderer if false.
 */
export function renderV3WebGL(scratchCanvas: HTMLCanvasElement, params: V3RenderParams): boolean {
  const state = initV3(scratchCanvas);
  if (!state || state.gl.isContextLost()) return false;

  const { gl, uniforms: u } = state;
  const { width: w, height: h } = params;
  if (Math.max(w, h) > state.maxTexSize) return false;
  if (scratchCanvas.width !== w) scratchCanvas.width = w;
  if (scratchCanvas.height !== h) scratchCanvas.height = h;

  const { halW, halH, bloomW, bloomH, halStep, bloomStep } = computeNormalizedBlurSteps(w, h);

  resizeFbo(state, state.baseFbo, w, h);
  resizeFbo(state, state.halA, halW, halH);
  resizeFbo(state, state.halB, halW, halH);
  resizeFbo(state, state.bloomA, bloomW, bloomH);
  resizeFbo(state, state.bloomB, bloomW, bloomH);

  // Upload source image
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, state.srcTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, params.source);

  // Upload 3D LUT (WebGL2 hardware RGBA16F TEXTURE_3D, or WebGL1 2D 1089x33 strip fallback)
  let hasUploadedLut = false;
  let activeLutSize = V3_CUBE_SIZE;
  if (state.useGL2Lut3D && isWebGL2Context(gl)) {
    const requestedSize = params.lutSize ?? V3_CUBE_SIZE;
    const lutKey = params.lutHalf ?? params.lutFloat ?? params.lut;
    if (lutKey && requestedSize <= state.max3DTexSize) {
      hasUploadedLut = true;
      activeLutSize = params.lutHalf || params.lutFloat ? requestedSize : V3_CUBE_SIZE;
      if (state.uploadedLutKey !== lutKey) {
        const halfData =
          params.lutHalf ??
          (params.lutFloat ? float32ToHalfFloat(params.lutFloat) : convertStrip33ToHalf3D(params.lut!));
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_3D, state.lutTex);
        gl.texImage3D(
          gl.TEXTURE_3D,
          0,
          gl.RGBA16F,
          activeLutSize,
          activeLutSize,
          activeLutSize,
          0,
          gl.RGBA,
          gl.HALF_FLOAT,
          halfData,
        );
        state.uploadedLutKey = lutKey;
        state.uploadedLutSize = activeLutSize;
      } else {
        activeLutSize = state.uploadedLutSize;
      }
    }
  } else if (params.lut) {
    hasUploadedLut = true;
    activeLutSize = V3_CUBE_SIZE;
    if (state.uploadedLutKey !== params.lut) {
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
      state.uploadedLutKey = params.lut;
      state.uploadedLutSize = V3_CUBE_SIZE;
    }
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

  // Encode Quartz 7-Segment LED Date Stamp if requested & representable in 7-segment glyphs
  const quartzStamp = params.dateStampText ? encodeQuartzDateStamp(params.dateStampText) : null;
  const stampEmission = quartzStamp ? mapDateStampEmission(params.dateStampColor, params.dateStampStyle) : null;

  // --- PASS 0: Coarse 1/10-res Blurred Log-Luminance (only when Smart Local Shadow Contrast is active) ---
  const smartEv = params.smartEv ?? 0;
  const smartShadow = params.smartShadow ?? 0;
  const smartHighlight = params.smartHighlight ?? 0;
  const smartLocalContrast = params.smartLocalContrast ?? 0;
  const clarity = params.clarity ?? 0;
  const needsLumaPass = smartLocalContrast > 0.001 || clarity > 0.001;
  if (needsLumaPass) {
    const lumaW = Math.max(8, Math.round(w / 10));
    const lumaH = Math.max(8, Math.round(h / 10));
    resizeFbo(state, state.lumaA, lumaW, lumaH);
    resizeFbo(state, state.lumaB, lumaW, lumaH);

    gl.bindFramebuffer(gl.FRAMEBUFFER, state.lumaA.fbo);
    gl.viewport(0, 0, lumaW, lumaH);
    gl.useProgram(state.lumaProg);
    bindQuad(gl, state.lumaProg, state.quadBuf);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, state.srcTex);
    gl.uniform1i(u.luma_tex, 0);
    gl.uniform2f(u.luma_crop, params.cropX, params.cropY);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    gl.useProgram(state.blurProg);
    bindQuad(gl, state.blurProg, state.quadBuf);
    gl.uniform1i(u.blur_tex, 0);
    const lDirLoc = u.blur_dir;
    const lStep = 1.65;

    gl.bindFramebuffer(gl.FRAMEBUFFER, state.lumaB.fbo);
    gl.bindTexture(gl.TEXTURE_2D, state.lumaA.tex);
    gl.uniform2f(lDirLoc, lStep / lumaW, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    gl.bindFramebuffer(gl.FRAMEBUFFER, state.lumaA.fbo);
    gl.bindTexture(gl.TEXTURE_2D, state.lumaB.tex);
    gl.uniform2f(lDirLoc, 0, lStep / lumaH);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  } else if (state.lumaA.w > 2 || state.lumaA.h > 2) {
    resizeFbo(state, state.lumaA, 2, 2);
    resizeFbo(state, state.lumaB, 2, 2);
  }

  // --- PASS 1: Base Color Pipeline (RGBA16F unclamped -> Smart Adaptive -> 3D Float LUT -> Quartz LED Burn-in) ---
  gl.bindFramebuffer(gl.FRAMEBUFFER, state.baseFbo.fbo);
  gl.viewport(0, 0, w, h);
  gl.useProgram(state.baseProg);
  bindQuad(gl, state.baseProg, state.quadBuf);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, state.srcTex);
  gl.activeTexture(gl.TEXTURE1);
  if (state.useGL2Lut3D && isWebGL2Context(gl)) {
    gl.bindTexture(gl.TEXTURE_3D, state.lutTex);
    gl.uniform1i(u.base_cube3d, 1);
  } else {
    gl.bindTexture(gl.TEXTURE_2D, state.lutTex);
    gl.uniform1i(u.base_cube, 1);
  }
  gl.activeTexture(gl.TEXTURE2);
  gl.bindTexture(gl.TEXTURE_2D, state.maskTex);
  gl.activeTexture(gl.TEXTURE3);
  gl.bindTexture(gl.TEXTURE_2D, needsLumaPass ? state.lumaA.tex : state.maskTex);
  gl.uniform1i(u.base_tex, 0);
  gl.uniform1i(u.base_mask, 2);
  gl.uniform1i(u.base_lumaBlurTex, 3);
  gl.uniform1f(u.base_lutSize, activeLutSize);
  gl.uniform2f(u.base_crop, params.cropX, params.cropY);
  gl.uniform1f(u.base_useLut, params.useLut && hasUploadedLut ? 1 : 0);
  gl.uniform1f(u.base_agxPunch, params.agxPunch);
  gl.uniform1f(u.base_whitePoint, params.whitePoint ?? 1);
  gl.uniform1f(u.base_exposure, params.exposure);
  gl.uniform1f(u.base_smartEv, smartEv);
  gl.uniform1f(u.base_smartShadow, smartShadow);
  gl.uniform1f(u.base_smartHighlight, smartHighlight);
  gl.uniform1f(u.base_smartLocalContrast, smartLocalContrast);
  gl.uniform1f(u.base_clarity, clarity);
  gl.uniform1f(u.base_wideColor, params.wideColor ? 1 : 0);
  gl.uniform1f(u.base_temp, params.temp);
  gl.uniform1f(u.base_tint, params.tint);
  gl.uniform1f(u.base_contrast, params.contrast);
  gl.uniform1f(u.base_highlights, params.highlights);
  gl.uniform1f(u.base_shadows, params.shadows);
  gl.uniform1f(u.base_fade, params.fade);
  gl.uniform1f(u.base_flashFired, params.flashFired ? 1 : 0);
  gl.uniform1f(u.base_hasMask, hasMask ? 1 : 0);
  gl.uniform1f(u.base_flashFalloffEV, params.flashFalloffEV ?? XENON_DEFAULT_FALLOFF_EV);
  gl.uniform1f(u.base_saturation, params.saturation ?? 0);
  gl.uniform1f(u.base_vibrance, params.vibrance ?? 0);
  gl.uniform1f(u.base_lookIntensity, params.lookIntensity ?? 1);
  gl.uniform1f(u.base_halfFloat, state.useHalfFloat ? 1 : 0);

  if (quartzStamp && stampEmission) {
    gl.uniform1f(u.base_stampEnabled, 1);
    gl.uniform2f(u.base_stampResolution, w, h);
    gl.uniform1i(u.base_stampCount, quartzStamp.count);
    gl.uniform1fv(u.base_stampGlyphs, quartzStamp.glyphs);
    gl.uniform3f(
      u.base_stampColor,
      stampEmission.rgb[0],
      stampEmission.rgb[1],
      stampEmission.rgb[2],
    );
    gl.uniform1f(u.base_stampInk, stampEmission.ink ? 1 : 0);
    gl.uniform1i(u.base_stampPos, mapDateStampPos(params.dateStampPosition));
    gl.uniform1f(u.base_stampDotStyle, params.dateStampStyle === "dot" ? 1 : 0);
  } else {
    gl.uniform1f(u.base_stampEnabled, 0);
    gl.uniform1i(u.base_stampCount, 0);
  }
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

  const effHalation = resolveV3EffectiveHalation(params.halation);
  const needsGlow =
    effHalation > 0.001 ||
    params.bloom > 0.001 ||
    Boolean(params.flashFired) ||
    Boolean(params.ccdMode) ||
    (params.flareMode > 0 && params.flareStrength > 0.001);

  if (needsGlow) {
    // --- PASS 2: Unclamped Red-Weighted Highlight Extraction into halA (1/4 res) ---
    gl.bindFramebuffer(gl.FRAMEBUFFER, state.halA.fbo);
    gl.viewport(0, 0, halW, halH);
    gl.useProgram(state.extractProg);
    bindQuad(gl, state.extractProg, state.quadBuf);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, state.baseFbo.tex);
    gl.uniform1i(u.extract_baseTex, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // --- PASS 3: Halation Core Separable Blur (halA -> halB -> halA) ---
    gl.useProgram(state.blurProg);
    bindQuad(gl, state.blurProg, state.quadBuf);
    gl.uniform1i(u.blur_tex, 0);
    const dirLoc = u.blur_dir;

    gl.bindFramebuffer(gl.FRAMEBUFFER, state.halB.fbo);
    gl.viewport(0, 0, halW, halH);
    gl.bindTexture(gl.TEXTURE_2D, state.halA.tex);
    gl.uniform2f(dirLoc, halStep / halW, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    gl.bindFramebuffer(gl.FRAMEBUFFER, state.halA.fbo);
    gl.bindTexture(gl.TEXTURE_2D, state.halB.tex);
    gl.uniform2f(dirLoc, 0, halStep / halH);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // --- PASS 4: Wide Exponential Halation Tail & Pro-Mist Bloom (halA -> bloomA -> bloomB -> bloomA) ---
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
    gl.uniform2f(dirLoc, (bloomStep * 1.35) / bloomW, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    gl.bindFramebuffer(gl.FRAMEBUFFER, state.bloomB.fbo);
    gl.bindTexture(gl.TEXTURE_2D, state.bloomA.tex);
    gl.uniform2f(dirLoc, 0, (bloomStep * 1.35) / bloomH);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // Final vertical-to-bloomA copy with soft wide radius so bloomA holds symmetric 2D Gaussian tail
    gl.bindFramebuffer(gl.FRAMEBUFFER, state.bloomA.fbo);
    gl.bindTexture(gl.TEXTURE_2D, state.bloomB.tex);
    gl.uniform2f(dirLoc, (bloomStep * 0.75) / bloomW, 0);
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
    gl.uniform1i(u.blur_tex, 0);
    const dirLoc = u.blur_dir;
    const skinStep = Math.max(0.5, Math.min(2.6, Math.min(skinW, skinH) / 420));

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
  } else if (state.skinA.w > 2 || state.skinA.h > 2) {
    resizeFbo(state, state.skinA, 2, 2);
    resizeFbo(state, state.skinB, 2, 2);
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
  gl.uniform1i(u.comp_baseTex, 0);
  gl.uniform1i(u.comp_halTex, 1);
  gl.uniform1i(u.comp_bloomTex, 2);
  gl.uniform1i(u.comp_skinBlurTex, 3);
  gl.uniform2f(u.comp_resolution, w, h);
  // The caller measures from the canvas top. The framebuffer origin is at the bottom.
  gl.uniform4f(u.comp_frameRect, fx, 1 - fy - fh, fw, fh);
  gl.uniform1f(u.comp_halation, effHalation);
  gl.uniform1f(u.comp_bloom, params.bloom);
  gl.uniform1f(u.comp_ca, params.ca);
  gl.uniform1f(u.comp_grain, params.grain);
  gl.uniform1f(u.comp_grainSize, params.grainSize);
  gl.uniform1f(u.comp_colorGrain, params.colorGrain);
  gl.uniform1f(u.comp_vignette, params.vignette);
  gl.uniform1f(u.comp_mono, params.mono ? 1 : 0);
  gl.uniform1f(u.comp_seed, params.seed);
  gl.uniform1i(u.comp_leakMode, params.leakMode);
  gl.uniform1f(u.comp_leakStrength, params.leakStrength);
  gl.uniform1i(u.comp_flareMode, params.flareMode);
  gl.uniform1f(u.comp_flareStrength, params.flareStrength);
  gl.uniform1i(u.comp_lensMode, params.lensMode ?? 0);
  gl.uniform1f(u.comp_lensStrength, params.lensStrength ?? 0);
  gl.uniform1f(u.comp_flashFired, params.flashFired ? 1 : 0);
  gl.uniform1f(u.comp_skinFinish, skinFinish);
  gl.uniform1f(u.comp_detail, params.detail ?? 0);
  gl.uniform1f(u.comp_preGrainSoften, params.preGrainSoften ?? 0);
  gl.uniform1f(u.comp_cornerSoftness, params.cornerSoftness ?? 0);
  gl.uniform1f(u.comp_ccdMode, params.ccdMode ? 1 : 0);

  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  if (w * h > 2_500_000) {
    shrinkV3Fbos(scratchCanvas);
  }
  return true;
}
