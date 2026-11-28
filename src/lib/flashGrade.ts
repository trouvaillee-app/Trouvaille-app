const shoulderStart = 0.55;
const shoulderStrength = 0.65;
const midtoneLift = 0;
const highlightChromaReduction = 0.04;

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

export const FLASH_GRADE_GLSL = `
vec3 shapeRecordedFlash(vec3 linearColor) {
  float luma = dot(linearColor, vec3(0.2126, 0.7152, 0.0722));
  float midtones = smoothstep(0.02, 0.20, luma) * (1.0 - smoothstep(0.30, 0.66, luma));
  float peak = max(linearColor.r, max(linearColor.g, linearColor.b));
  float shoulder = max(0.0, peak - ${shoulderStart.toFixed(4)});
  float compression = ${shoulderStrength.toFixed(4)} * shoulder * shoulder / (1.0 + shoulder);
  return linearColor * (1.0 + ${midtoneLift.toFixed(4)} * midtones) / (1.0 + compression);
}

vec3 softenFlashHighlightChroma(vec3 color) {
  float peak = max(color.r, max(color.g, color.b));
  float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
  return mix(color, vec3(luma), ${highlightChromaReduction.toFixed(4)} * smoothstep(0.68, 1.0, peak));
}
`;
