/**
 * Display-referred filmic tone map (Engine v3.6).
 *
 * Camera/phone JPEGs are already tone mapped. The previous AgX scene-referred transform lifted
 * neutral mid-gray by ~+27/255 and desaturated everything, which read as milky, flat color. This map is
 * neutral on in-gamut values (0..1 -> sRGB) so every look keeps its true black point, white point and
 * mid-gray, and it only acts where it is needed:
 *  - exposure/flash boosted values above 1.0 are scaled by their max channel (hue preserving) and gently
 *    desaturated instead of clipping to neon;
 *  - a mild luminance S-curve + chroma gain ("punch") adds the base contrast every stock builds on.
 *
 * Function names are kept (agxToneMap / agxToneMapRGB) so the WebGL shader and the CPU parity paths
 * (LUT bake, native preview cube, Canvas fallback) stay in lockstep.
 *
 * Shared between WebGL fragment shaders (GLSL) and CPU LUT/fallback renderer (TS) for deterministic parity.
 */

export const AGX_GLSL = `
vec3 srgbToLinear(vec3 c) {
  vec3 low = c / 12.92;
  vec3 high = pow(max((c + 0.055) / 1.055, vec3(0.0)), vec3(2.4));
  return mix(low, high, step(vec3(0.04045), c));
}

vec3 linearToSrgb(vec3 c) {
  vec3 clamped = max(c, vec3(0.0));
  vec3 low = clamped * 12.92;
  vec3 high = 1.055 * pow(clamped, vec3(1.0 / 2.4)) - 0.055;
  return clamp(mix(low, high, step(vec3(0.0031308), clamped)), 0.0, 1.0);
}

vec3 agxToneMap(vec3 lin, float punch, float whitePoint) {
  vec3 v = max(lin, vec3(0.0));
  float m = max(v.r, max(v.g, v.b));
  if (whitePoint > 1.0001 && m > 0.8) {
    float t = 0.8;
    float s = (m - t) / (1.0 - t);
    float w = (whitePoint - t) / (1.0 - t);
    float y = t + (1.0 - t) * s * (1.0 + s / (w * w)) / (1.0 + s);
    v *= y / m;
    m = y;
  }
  if (m > 1.0) {
    v /= m;
    float l0 = dot(v, vec3(0.2126, 0.7152, 0.0722));
    float desat = min(0.5, (m - 1.0) * 0.22);
    v = vec3(l0) + (v - vec3(l0)) * (1.0 - desat);
  }
  vec3 x = linearToSrgb(v);
  x = x + (0.55 * punch) * x * (1.0 - x) * (2.0 * x - 1.0);
  float l = dot(x, vec3(0.2126, 0.7152, 0.0722));
  x = vec3(l) + (x - vec3(l)) * (1.0 + 0.16 * punch);
  return clamp(x, 0.0, 1.0);
}
`;

export function srgbToLinearChannel(s: number): number {
  const c = s < 0 ? 0 : s > 1 ? 1 : s;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function linearToSrgbChannel(v: number): number {
  const c = v < 0 ? 0 : v;
  const out = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
  return out < 0 ? 0 : out > 1 ? 1 : out;
}

/**
 * CPU parity implementation of the tone map for LUT baking and Canvas 2D fallback.
 * Inputs are linear RGB [r, g, b], returns display-referred sRGB [r, g, b] in [0, 1].
 */
export function agxToneMapRGB(
  lr: number,
  lg: number,
  lb: number,
  punch = 0.35,
  whitePoint = 1,
): [number, number, number] {
  let r = Math.max(0, lr);
  let g = Math.max(0, lg);
  let b = Math.max(0, lb);

  let m = Math.max(r, g, b);
  if (whitePoint > 1.0001 && m > 0.8) {
    const t = 0.8;
    const s = (m - t) / (1 - t);
    const w = (whitePoint - t) / (1 - t);
    const y = t + (1 - t) * s * (1 + s / (w * w)) / (1 + s);
    const scale = y / m;
    r *= scale;
    g *= scale;
    b *= scale;
    m = y;
  }
  if (m > 1) {
    const inv = 1 / m;
    r *= inv;
    g *= inv;
    b *= inv;
    const l0 = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const desat = Math.min(0.5, (m - 1) * 0.22);
    r = l0 + (r - l0) * (1 - desat);
    g = l0 + (g - l0) * (1 - desat);
    b = l0 + (b - l0) * (1 - desat);
  }

  let xr = linearToSrgbChannel(r);
  let xg = linearToSrgbChannel(g);
  let xb = linearToSrgbChannel(b);

  const a = 0.55 * punch;
  xr += a * xr * (1 - xr) * (2 * xr - 1);
  xg += a * xg * (1 - xg) * (2 * xg - 1);
  xb += a * xb * (1 - xb) * (2 * xb - 1);

  const l = 0.2126 * xr + 0.7152 * xg + 0.0722 * xb;
  const gain = 1 + 0.16 * punch;
  return [
    Math.min(1, Math.max(0, l + (xr - l) * gain)),
    Math.min(1, Math.max(0, l + (xg - l) * gain)),
    Math.min(1, Math.max(0, l + (xb - l) * gain)),
  ];
}
