/**
 * Mid-Gray-Pinned Filmic Highlight Desaturation & Tone Map (Engine v4).
 *
 * Pins 0.18 linear mid-gray, true black (0), and true white (1) accurately on SDR inputs
 * while applying:
 *  - True AgX-inspired highlight chroma desaturation above 0.65 linear so saturated bright
 *    skies, sunsets, and speculars roll off into luminous ivory instead of neon clipping;
 *  - Hue-preserving rational highlight shoulder compression for exposure/flash values > 1.0;
 *  - Asymmetric shadow-protective midtone shaping (attenuated in shadows so backlit faces
 *    never crush muddy when paired with high-contrast print stocks `printContrast > 1.15`).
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
  float minC = min(v.r, min(v.g, v.b));

  // 1. Filmic inset highlight desaturation in linear space (leaves achromatic neutrals 100% invariant)
  if (m > 0.65 && (m - minC) > 0.001) {
    float lHi = dot(v, vec3(0.2126, 0.7152, 0.0722));
    float hiT = smoothstep(0.65, 1.35, m);
    float insetDesat = hiT * hiT * (0.18 + 0.14 * clamp(punch, 0.0, 1.0));
    v = mix(v, vec3(lHi), insetDesat);
    m = max(v.r, max(v.g, v.b));
  }

  // 2. Smooth rational highlight shoulder when exposure/flash pushes whitePoint > 1.0
  if (whitePoint > 1.0001 && m > 0.8) {
    float t = 0.8;
    float s = (m - t) / (1.0 - t);
    float w = (whitePoint - t) / (1.0 - t);
    float y = t + (1.0 - t) * s * (1.0 + s / (w * w)) / (1.0 + s);
    v *= y / m;
    m = y;
  }

  // 3. Hue-preserving highlight roll-off + AgX chroma convergence for residual >1.0 energy
  if (m > 1.0) {
    v /= m;
    float l0 = dot(v, vec3(0.2126, 0.7152, 0.0722));
    float desat = min(0.55, (m - 1.0) * 0.26);
    v = vec3(l0) + (v - vec3(l0)) * (1.0 - desat);
  }

  // 4. Mid-gray-pinned (0.18 linear ~= 0.461 sRGB) asymmetric curve: protects backlit shadows from crushing
  vec3 x = linearToSrgb(v);
  vec3 pivot = x - vec3(0.461);
  vec3 shadowGuard = mix(vec3(0.56), vec3(1.0), smoothstep(vec3(0.06), vec3(0.46), x));
  x = x + (0.42 * punch) * x * (1.0 - x) * (2.0 * pivot) * shadowGuard;

  // 5. Midtone chroma richness that gracefully releases toward highlights (no neon highlight clipping)
  float l = dot(x, vec3(0.2126, 0.7152, 0.0722));
  float midChromaMask = 1.0 - smoothstep(0.72, 0.98, l);
  x = vec3(l) + (x - vec3(l)) * (1.0 + 0.14 * punch * midChromaMask);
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

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/**
 * CPU parity implementation of the mid-gray-pinned filmic tone map for LUT baking and Canvas 2D fallback.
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
  const minC = Math.min(r, g, b);
  const clampedPunch = Math.max(0, Math.min(1, punch));

  if (m > 0.65 && m - minC > 0.001) {
    const lHi = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const hiT = smoothstep(0.65, 1.35, m);
    const insetDesat = hiT * hiT * (0.18 + 0.14 * clampedPunch);
    r += (lHi - r) * insetDesat;
    g += (lHi - g) * insetDesat;
    b += (lHi - b) * insetDesat;
    m = Math.max(r, g, b);
  }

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
    const desat = Math.min(0.55, (m - 1) * 0.26);
    r = l0 + (r - l0) * (1 - desat);
    g = l0 + (g - l0) * (1 - desat);
    b = l0 + (b - l0) * (1 - desat);
  }

  const shapeCh = (x: number) => {
    const guard = 0.56 + 0.44 * smoothstep(0.06, 0.46, x);
    return x + (0.42 * punch) * x * (1 - x) * (2 * (x - 0.461)) * guard;
  };
  const xr = shapeCh(linearToSrgbChannel(r));
  const xg = shapeCh(linearToSrgbChannel(g));
  const xb = shapeCh(linearToSrgbChannel(b));

  const l = 0.2126 * xr + 0.7152 * xg + 0.0722 * xb;
  const midChromaMask = 1 - smoothstep(0.72, 0.98, l);
  const gain = 1 + 0.14 * punch * midChromaMask;
  return [
    Math.min(1, Math.max(0, l + (xr - l) * gain)),
    Math.min(1, Math.max(0, l + (xg - l) * gain)),
    Math.min(1, Math.max(0, l + (xb - l) * gain)),
  ];
}
