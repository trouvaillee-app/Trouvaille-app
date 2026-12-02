const shoulderStart = 0.55;
const shoulderStrength = 0.65;
const midtoneLift = 0;
const highlightChromaReduction = 0.04;

export const XENON_DEFAULT_FALLOFF_EV = 0.85;
export const XENON_COMPACT_FALLOFF_EV = 0.95;

function smoothstep(low: number, high: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - low) / (high - low)));
  return t * t * (3 - 2 * t);
}

// Work from the recorded light. Scale RGB together to keep skin and neutral whites in balance.
export function getFlashExposureGain(peak: number, luminance: number): number {
  const midtones = smoothstep(0.02, 0.20, luminance) * (1 - smoothstep(0.30, 0.66, luminance));
  const shoulder = Math.max(0, peak - shoulderStart);
  const compression = shoulderStrength * shoulder * shoulder / (1 + shoulder);
  return (1 + midtoneLift * midtones) / (1 + compression);
}

export function getFlashHighlightChroma(peak: number): number {
  return 1 - highlightChromaReduction * smoothstep(0.68, 1, peak);
}

/**
 * Pure TypeScript twin of Subject-Aware Xenon Flash physics (`applySubjectXenonFlash` GLSL):
 * - Background (`1 - mask`): `-0.85 EV` ambient falloff + cool cyan-slate ambient WB drop
 * - Foreground subject (`mask`): crisp inverse-square punch + warm peach sub-surface skin bounce
 */
export function applySubjectXenonFlashCPU(
  lin: readonly [number, number, number],
  mask: number,
  falloffEV = XENON_DEFAULT_FALLOFF_EV,
): [number, number, number] {
  const m = Math.max(0, Math.min(1, mask));
  const bg = 1 - m;
  const bgGain = 2 ** (-falloffEV * bg);
  // Cool cyan-slate ambient room falloff behind the xenon-lit foreground subject
  const bgTintR = 1 + (0.85 - 1) * bg * 0.70;
  const bgTintG = 1 + (0.97 - 1) * bg * 0.70;
  const bgTintB = 1 + (1.09 - 1) * bg * 0.70;

  let r = lin[0] * bgGain * bgTintR;
  let g = lin[1] * bgGain * bgTintG;
  let b = lin[2] * bgGain * bgTintB;

  // Warm peach sub-surface skin bounce strictly on chromatic warm skin tones on the subject
  const isWarmSkin = r > g && g > b && (r - b) > 0.03;
  if (m > 0.01 && isWarmSkin) {
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const midSkin = smoothstep(0.06, 0.18, lum) * (1 - smoothstep(0.58, 0.90, lum));
    const bounce = m * midSkin * Math.min(1, (r - b) * 4.5);
    r *= 1 + 0.065 * bounce;
    g *= 1 + 0.014 * bounce;
    b *= 1 - 0.045 * bounce;
  }

  return [r, g, b];
}

export const FLASH_GRADE_GLSL = `
vec3 shapeRecordedFlash(vec3 linearColor) {
  float luma = dot(linearColor, vec3(0.2126, 0.7152, 0.0722));
  float midtones = smoothstep(0.02, 0.20, luma) * (1.0 - smoothstep(0.30, 0.66, luma));
  float peak = max(linearColor.r, max(linearColor.g, linearColor.b));
  float shoulder = max(0.0, peak - ${shoulderStart.toFixed(4)});
  float compression = ${shoulderStrength.toFixed(4)} * shoulder * shoulder / (1.0 + shoulder);
  return linearColor * (1.0 + ${midtoneLift.toFixed(4)} * midtones) / (1.0 + compression);
}

vec3 applySubjectXenonFlash(vec3 linearColor, float mask, float falloffEV) {
  float m = clamp(mask, 0.0, 1.0);
  float bg = 1.0 - m;
  // Inverse-square -0.85 EV ambient falloff + cool cyan-slate ambient room separation
  float bgGain = exp2(-falloffEV * bg);
  vec3 bgTint = mix(vec3(1.0), vec3(0.85, 0.97, 1.09), bg * 0.70);
  vec3 outLin = linearColor * bgGain * bgTint;

  // Warm peach sub-surface skin bounce on the flash-lit subject (neutrals stay untouched)
  float lum = dot(outLin, vec3(0.2126, 0.7152, 0.0722));
  float order = step(outLin.g, outLin.r) * step(outLin.b, outLin.g);
  float chromaGate = clamp((outLin.r - outLin.b) * 4.5, 0.0, 1.0);
  float midSkin = smoothstep(0.06, 0.18, lum) * (1.0 - smoothstep(0.58, 0.90, lum));
  float bounce = m * order * chromaGate * midSkin;
  outLin *= vec3(1.0 + 0.065 * bounce, 1.0 + 0.014 * bounce, 1.0 - 0.045 * bounce);
  return outLin;
}

vec3 softenFlashHighlightChroma(vec3 color) {
  float peak = max(color.r, max(color.g, color.b));
  float minC = min(color.r, min(color.g, color.b));
  float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
  float satMask = smoothstep(0.01, 0.08, peak - minC);
  // Pearlescent warm-ivory highlight sheen on chromatic flash peaks (neutrals stay strictly neutral)
  vec3 pearl = mix(vec3(luma), vec3(luma * 1.018, luma * 1.004, luma * 0.986), satMask * 0.75);
  return mix(color, pearl, ${highlightChromaReduction.toFixed(4)} * smoothstep(0.68, 1.0, peak));
}
`;
