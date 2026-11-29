/**
 * Organic 3D Film Grain + Chromatic Dye-Cloud Grain (MIT-style Martins Upitis / glsl-film-grain approach).
 * - Multi-scale value noise (fine halide + coarse clump) eliminates modulo tiling artifacts.
 * - Luminance-weighted response: stronger in shadows & lower-midtones, gently tapering in highlights.
 * - Color stocks receive ~25–30% subtle RGB dye-cloud chromatic grain; monochrome receives pure luma grain.
 * - Animated via time/frame seed in live viewfinder; deterministic via photo seed on export.
 */

/**
 * Peak grain amplitude at intensity 1.0 (display-referred 0..1). The previous 0.145 produced
 * sigma < 1/255 at stock defaults, i.e. effectively no visible grain. 0.50 yields a clearly visible,
 * Dazz/35mm-style texture at the per-stock default (~sigma 5-8/255 in mid-tones).
 */
export const GRAIN_AMPLITUDE = 0.5;

export const GRAIN_GLSL = `
vec3 hash33(vec3 p3) {
  p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yxz + 33.33);
  return fract((p3.xxy + p3.yxx) * p3.zyx);
}

float valueNoise3D(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);

  float n000 = hash33(i + vec3(0.0, 0.0, 0.0)).x;
  float n100 = hash33(i + vec3(1.0, 0.0, 0.0)).x;
  float n010 = hash33(i + vec3(0.0, 1.0, 0.0)).x;
  float n110 = hash33(i + vec3(1.0, 1.0, 0.0)).x;
  float n001 = hash33(i + vec3(0.0, 0.0, 1.0)).x;
  float n101 = hash33(i + vec3(1.0, 0.0, 1.0)).x;
  float n011 = hash33(i + vec3(0.0, 1.0, 1.0)).x;
  float n111 = hash33(i + vec3(1.0, 1.0, 1.0)).x;

  float nx00 = mix(n000, n100, f.x);
  float nx10 = mix(n010, n110, f.x);
  float nx01 = mix(n001, n101, f.x);
  float nx11 = mix(n011, n111, f.x);

  float nxy0 = mix(nx00, nx10, f.y);
  float nxy1 = mix(nx01, nx11, f.y);
  return mix(nxy0, nxy1, f.z) * 2.0 - 1.0;
}

vec3 applyOrganicFilmGrain(
  vec3 color,
  vec2 uv,
  vec2 resolution,
  float intensity,
  float grainSize,
  float colorGrainRatio,
  float seed
) {
  if (intensity <= 0.001) return color;
  float scale = max(0.55, grainSize);
  // Normalize grain density to the short edge so preview and full-res export match identically
  float shortEdge = max(1.0, min(resolution.x, resolution.y));
  vec2 p = (uv * resolution / shortEdge) * (900.0 / scale);

  float z = mod(seed, 997.0) * 0.37;
  float halide = valueNoise3D(vec3(p * 1.9, z + 5.0));
  float fine = valueNoise3D(vec3(p, z));
  float coarse = valueNoise3D(vec3(p * 0.48 + vec2(17.3, 9.1), z + 11.7));
  float lumaGrain = halide * 0.46 + fine * 0.34 + coarse * 0.20;

  vec3 grain = vec3(lumaGrain);
  if (colorGrainRatio > 0.001) {
    float rChroma = valueNoise3D(vec3(p * 0.78 + vec2(31.7, 5.4), z + 3.1));
    float gChroma = valueNoise3D(vec3(p * 0.78 + vec2(12.2, 41.9), z + 7.3));
    float bChroma = valueNoise3D(vec3(p * 0.78 + vec2(53.1, 22.8), z + 13.9));
    vec3 dyeCloud = vec3(rChroma, gChroma, bChroma);
    grain = mix(vec3(lumaGrain), dyeCloud, clamp(colorGrainRatio, 0.0, 0.45));
  }

  // Real film grain is denser in shadows/midtones and drops smoothly in highlights
  float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
  float shadowMidWeight = mix(1.05, 0.22, smoothstep(0.18, 0.94, luma));
  float toeProtect = smoothstep(0.0, 0.06, luma) * 0.55 + 0.45;
  float amp = intensity * ${GRAIN_AMPLITUDE.toFixed(3)} * shadowMidWeight * toeProtect;

  return clamp(color + grain * amp, 0.0, 1.0);
}
`;

function hash1(x: number, y: number, z: number): number {
  let n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453123;
  n -= Math.floor(n);
  return n;
}

function valueNoise3DCPU(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  let fx = x - ix;
  let fy = y - iy;
  let fz = z - iz;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  fz = fz * fz * (3 - 2 * fz);

  const n000 = hash1(ix, iy, iz);
  const n100 = hash1(ix + 1, iy, iz);
  const n010 = hash1(ix, iy + 1, iz);
  const n110 = hash1(ix + 1, iy + 1, iz);
  const n001 = hash1(ix, iy, iz + 1);
  const n101 = hash1(ix + 1, iy, iz + 1);
  const n011 = hash1(ix, iy + 1, iz + 1);
  const n111 = hash1(ix + 1, iy + 1, iz + 1);

  const nx00 = n000 + (n100 - n000) * fx;
  const nx10 = n010 + (n110 - n010) * fx;
  const nx01 = n001 + (n101 - n001) * fx;
  const nx11 = n011 + (n111 - n011) * fx;

  const nxy0 = nx00 + (nx10 - nx00) * fy;
  const nxy1 = nx01 + (nx11 - nx01) * fy;
  return (nxy0 + (nxy1 - nxy0) * fz) * 2 - 1;
}

export function grainCellsAcrossShortEdge(grainSize: number): number {
  return 900 / Math.max(0.55, grainSize);
}

/**
 * CPU parity organic film grain (fine + coarse + optional dye-cloud chroma).
 */
export function applyOrganicFilmGrainCPU(
  rgb: [number, number, number],
  u: number,
  v: number,
  width: number,
  height: number,
  intensity: number,
  grainSize: number,
  colorGrainRatio: number,
  seed: number,
): void {
  if (intensity <= 0.001) return;
  const shortEdge = Math.max(1, Math.min(width, height));
  const cells = grainCellsAcrossShortEdge(grainSize);
  const px = (u * width / shortEdge) * cells;
  const py = (v * height / shortEdge) * cells;
  const z = (seed % 997) * 0.37;

  const halide = valueNoise3DCPU(px * 1.9, py * 1.9, z + 5.0);
  const fine = valueNoise3DCPU(px, py, z);
  const coarse = valueNoise3DCPU(px * 0.48 + 17.3, py * 0.48 + 9.1, z + 11.7);
  const lumaGrain = halide * 0.46 + fine * 0.34 + coarse * 0.20;

  const luma = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
  const t = Math.min(1, Math.max(0, (luma - 0.18) / (0.94 - 0.18)));
  const smooth = t * t * (3 - 2 * t);
  const shadowMidWeight = 1.05 + (0.22 - 1.05) * smooth;
  const toeT = Math.min(1, Math.max(0, luma / 0.06));
  const toeProtect = toeT * toeT * (3 - 2 * toeT) * 0.55 + 0.45;
  const amp = intensity * GRAIN_AMPLITUDE * shadowMidWeight * toeProtect * 255;

  if (colorGrainRatio > 0.001) {
    const ratio = Math.min(0.45, colorGrainRatio);
    const cr = valueNoise3DCPU(px * 0.78 + 31.7, py * 0.78 + 5.4, z + 3.1);
    const cg = valueNoise3DCPU(px * 0.78 + 12.2, py * 0.78 + 41.9, z + 7.3);
    const cb = valueNoise3DCPU(px * 0.78 + 53.1, py * 0.78 + 22.8, z + 13.9);
    rgb[0] = Math.min(255, Math.max(0, rgb[0] + (lumaGrain * (1 - ratio) + cr * ratio) * amp));
    rgb[1] = Math.min(255, Math.max(0, rgb[1] + (lumaGrain * (1 - ratio) + cg * ratio) * amp));
    rgb[2] = Math.min(255, Math.max(0, rgb[2] + (lumaGrain * (1 - ratio) + cb * ratio) * amp));
  } else {
    const delta = lumaGrain * amp;
    rgb[0] = Math.min(255, Math.max(0, rgb[0] + delta));
    rgb[1] = Math.min(255, Math.max(0, rgb[1] + delta));
    rgb[2] = Math.min(255, Math.max(0, rgb[2] + delta));
  }
}
