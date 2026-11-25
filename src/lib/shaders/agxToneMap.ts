/**
 * AgX Filmic Tone Mapping (calibrated for SDR camera/image inputs in Engine v3.5).
 * Preserves luminous whites (~0.985 at SDR 1.0) while rolling off saturated
 * highlights organically without harsh digital clipping or plastic hue shifts.
 *
 * Shared between WebGL fragment shaders (GLSL) and CPU LUT/fallback renderer (TS)
 * for deterministic parity.
 */

const AGX_WHITE_REF = 0.787075; // agxDefaultContrastApprox((0.0 - (-12.47393)) / 16.5)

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

vec3 agxDefaultContrastApprox(vec3 x) {
  vec3 x2 = x * x;
  vec3 x4 = x2 * x2;
  return + 15.5     * x4 * x2
         - 40.14    * x4 * x
         + 31.96    * x4
         - 6.868    * x2 * x
         + 0.4298   * x2
         + 0.1191   * x
         - 0.00232;
}

vec3 agxToneMap(vec3 lin, float punch) {
  const mat3 agxMat = mat3(
    0.842479062253094,  0.0423282422610123, 0.0423756549057051,
    0.0784335999999992, 0.878468636469772,  0.0784336,
    0.0792237451477643, 0.0791661274605434, 0.879142973793104
  );
  const mat3 agxMatInv = mat3(
    1.19687900512017,   -0.0528968517574562, -0.0529716355144438,
   -0.0980208811401368,  1.15190312990417,   -0.0980434501171241,
   -0.0990297440797205, -0.0989611768448433,  1.15107367264116
  );
  const float minEv = -12.47393;
  const float maxEv = 4.026069;

  vec3 val = max(lin, vec3(1e-6));
  val = agxMat * val;
  val = clamp(log2(max(val, vec3(1e-6))), minEv, maxEv);
  val = (val - minEv) / (maxEv - minEv);
  val = agxDefaultContrastApprox(val);
  val = agxMatInv * val;

  // Normalize SDR 1.0 white point (~0.787 -> ~0.985) with gentle soft shoulder knee
  val = val / ${AGX_WHITE_REF.toFixed(6)};
  vec3 over = max(val - 0.84, vec3(0.0));
  val = min(val, 0.84) + over / (1.0 + over * 0.55);

  float luma = dot(val, vec3(0.2126, 0.7152, 0.0722));
  vec3 slope = vec3(1.0 + 0.06 * punch);
  vec3 power = vec3(1.0 + 0.14 * punch);
  vec3 punched = pow(max(val * slope, vec3(0.0)), power);
  punched = vec3(luma) + (punched - vec3(luma)) * (1.0 + 0.16 * punch);

  vec3 sdr = linearToSrgb(lin);
  return mix(sdr, clamp(punched, 0.0, 1.0), clamp(0.46 + 0.44 * punch, 0.0, 0.92));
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

function agxContrastPoly(x: number): number {
  const x2 = x * x;
  const x4 = x2 * x2;
  return (
    15.5 * x4 * x2 -
    40.14 * x4 * x +
    31.96 * x4 -
    6.868 * x2 * x +
    0.4298 * x2 +
    0.1191 * x -
    0.00232
  );
}

/**
 * CPU parity implementation of AgX Tone Mapping for LUT baking and Canvas 2D fallback.
 * Inputs are linear RGB [r, g, b], returns display-referred sRGB [r, g, b] in [0, 1].
 */
export function agxToneMapRGB(
  lr: number,
  lg: number,
  lb: number,
  punch = 0.35,
): [number, number, number] {
  const r0 = Math.max(1e-6, lr);
  const g0 = Math.max(1e-6, lg);
  const b0 = Math.max(1e-6, lb);

  let xr = 0.842479062253094 * r0 + 0.0784335999999992 * g0 + 0.0792237451477643 * b0;
  let xg = 0.0423282422610123 * r0 + 0.878468636469772 * g0 + 0.0791661274605434 * b0;
  let xb = 0.0423756549057051 * r0 + 0.0784336 * g0 + 0.879142973793104 * b0;

  const minEv = -12.47393;
  const maxEv = 4.026069;
  const invSpan = 1 / (maxEv - minEv);

  xr = Math.min(maxEv, Math.max(minEv, Math.log2(Math.max(1e-6, xr))));
  xg = Math.min(maxEv, Math.max(minEv, Math.log2(Math.max(1e-6, xg))));
  xb = Math.min(maxEv, Math.max(minEv, Math.log2(Math.max(1e-6, xb))));

  xr = agxContrastPoly((xr - minEv) * invSpan);
  xg = agxContrastPoly((xg - minEv) * invSpan);
  xb = agxContrastPoly((xb - minEv) * invSpan);

  let vr = (1.19687900512017 * xr - 0.0980208811401368 * xg - 0.0990297440797205 * xb) / AGX_WHITE_REF;
  let vg = (-0.0528968517574562 * xr + 1.15190312990417 * xg - 0.0989611768448433 * xb) / AGX_WHITE_REF;
  let vb = (-0.0529716355144438 * xr - 0.0980434501171241 * xg + 1.15107367264116 * xb) / AGX_WHITE_REF;

  const shoulder = (v: number) => {
    const over = Math.max(0, v - 0.84);
    return Math.min(v, 0.84) + over / (1 + over * 0.55);
  };
  vr = shoulder(vr);
  vg = shoulder(vg);
  vb = shoulder(vb);

  const luma = 0.2126 * vr + 0.7152 * vg + 0.0722 * vb;
  const slope = 1 + 0.06 * punch;
  const power = 1 + 0.14 * punch;
  const satBoost = 1 + 0.16 * punch;

  let pr = Math.pow(Math.max(0, vr * slope), power);
  let pg = Math.pow(Math.max(0, vg * slope), power);
  let pb = Math.pow(Math.max(0, vb * slope), power);

  pr = Math.min(1, Math.max(0, luma + (pr - luma) * satBoost));
  pg = Math.min(1, Math.max(0, luma + (pg - luma) * satBoost));
  pb = Math.min(1, Math.max(0, luma + (pb - luma) * satBoost));

  const mixAmt = Math.min(0.92, Math.max(0, 0.46 + 0.44 * punch));
  const sr = linearToSrgbChannel(lr);
  const sg = linearToSrgbChannel(lg);
  const sb = linearToSrgbChannel(lb);

  return [
    sr + (pr - sr) * mixAmt,
    sg + (pg - sg) * mixAmt,
    sb + (pb - sb) * mixAmt,
  ];
}
