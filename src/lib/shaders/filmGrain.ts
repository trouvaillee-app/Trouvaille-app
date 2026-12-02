/**
 * Organic Multi-Scale Log-Density Silver-Halide Film Grain + CCD Sensor Noise.
 * - Rotated multi-octave clumping (fine halide crystal + mid dye cloud + coarse organic cluster)
 *   eliminates axis-aligned digital grid artifacts and modulo tiling.
 * - Optical log-density modulation: grain constitutes emulsion texture across midtones and
 *   shadows while tapering softly at pure D-min highlights and D-max blacks.
 * - Resolution-invariant across preview & full-res export (normalized to shortEdge).
 * - Dedicated CCD sensor readout mode for early-2000s compact digicams (fine electronic chroma noise).
 */

export const GRAIN_AMPLITUDE = 0.38;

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
  float scale = max(0.50, grainSize);
  // Normalize grain density to the short edge so preview and full-res export match identically
  float shortEdge = max(1.0, min(resolution.x, resolution.y));
  vec2 p = (uv * resolution / shortEdge) * (900.0 / scale);

  // Non-axis-aligned irrational rotations break up grid lines into natural silver-halide clumps
  mat2 rotA = mat2(0.80, 0.60, -0.60, 0.80);
  mat2 rotB = mat2(0.54, -0.84, 0.84, 0.54);
  float z = mod(seed, 997.0) * 0.37;

  float halide = valueNoise3D(vec3(rotA * p * 2.15, z + 5.0));
  float fine = valueNoise3D(vec3(p, z));
  float coarse = valueNoise3D(vec3(rotB * p * 0.46 + vec2(17.3, 9.1), z + 11.7));
  // Subtle nonlinear clumping modulation mimics overlapping developed silver grains
  float clumpMod = 0.82 + 0.36 * abs(coarse);
  float lumaGrain = (halide * 0.44 + fine * 0.34 + coarse * 0.22) * clumpMod;

  vec3 grain = vec3(lumaGrain);
  if (colorGrainRatio > 0.001) {
    vec2 pc = rotA * p * 0.74;
    float rChroma = valueNoise3D(vec3(pc + vec2(31.7, 5.4), z + 3.1));
    float gChroma = valueNoise3D(vec3(pc + vec2(12.2, 41.9), z + 7.3));
    float bChroma = valueNoise3D(vec3(pc + vec2(53.1, 22.8), z + 13.9));
    vec3 dyeCloud = vec3(rChroma, gChroma, bChroma);
    grain = mix(vec3(lumaGrain), dyeCloud, clamp(colorGrainRatio, 0.0, 0.45));
  }

  // Optical log-density response: stronger constituent texture in midtones & upper shadows,
  // smooth photographic taper in deep D-max toe and clean D-min highlights.
  float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
  float mid = clamp(4.0 * luma * (1.0 - luma), 0.0, 1.0);
  float shadowBias = 1.0 + 0.16 * (1.0 - smoothstep(0.10, 0.55, luma));
  float w = (0.14 + 0.86 * pow(mid, 0.78)) * shadowBias;
  float amp = intensity * ${GRAIN_AMPLITUDE.toFixed(4)} * w;

  // Blend log-density multiplicative response with gentle additive grain near shadow toe
  vec3 densityMod = color * (1.0 + grain * amp * 1.45);
  vec3 additive = color + grain * amp;
  vec3 outCol = mix(additive, densityMod, smoothstep(0.06, 0.40, luma) * 0.52);
  return clamp(outCol, 0.0, 1.0);
}

/**
 * Early-2000s compact CCD electronic readout noise: fine high-frequency chroma/luma grain
 * peaking in darker shadow regions (distinct from clumped analog silver-halide emulsion).
 */
vec3 applyCcdSensorNoise(
  vec3 color,
  vec2 uv,
  vec2 resolution,
  float intensity,
  float seed
) {
  if (intensity <= 0.001) return color;
  float shortEdge = max(1.0, min(resolution.x, resolution.y));
  vec2 cell = floor((uv * resolution / shortEdge) * 1120.0);
  float z = mod(seed, 997.0) * 0.41;
  vec3 rnd = hash33(vec3(cell, z)) * 2.0 - 1.0;
  float lumaN = dot(rnd, vec3(0.30, 0.55, 0.15));
  // CCD read noise carries noticeable blue/red shadow chroma speckle
  vec3 ccdNoise = mix(vec3(lumaN), rnd * vec3(1.08, 0.82, 1.24), 0.48);
  float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
  float shadowWeight = 0.42 + 0.58 * (1.0 - smoothstep(0.08, 0.78, luma));
  float amp = intensity * 0.14 * shadowWeight;
  return clamp(color + ccdNoise * amp, 0.0, 1.0);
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
  return 900 / Math.max(0.50, grainSize);
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/**
 * CPU parity multi-scale log-density organic film grain (fine halide + mid + clumped coarse + dye-cloud chroma).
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

  // Match GLSL non-axis-aligned rotation matrices
  const rxA = 0.80 * px - 0.60 * py;
  const ryA = 0.60 * px + 0.80 * py;
  const rxB = 0.54 * px + 0.84 * py;
  const ryB = -0.84 * px + 0.54 * py;

  const halide = valueNoise3DCPU(rxA * 2.15, ryA * 2.15, z + 5.0);
  const fine = valueNoise3DCPU(px, py, z);
  const coarse = valueNoise3DCPU(rxB * 0.46 + 17.3, ryB * 0.46 + 9.1, z + 11.7);
  const clumpMod = 0.82 + 0.36 * Math.abs(coarse);
  const lumaGrain = (halide * 0.44 + fine * 0.34 + coarse * 0.22) * clumpMod;

  const r01 = rgb[0] / 255;
  const g01 = rgb[1] / 255;
  const b01 = rgb[2] / 255;
  const luma = 0.2126 * r01 + 0.7152 * g01 + 0.0722 * b01;
  const mid = Math.min(1, Math.max(0, 4 * luma * (1 - luma)));
  const shadowBias = 1 + 0.16 * (1 - smoothstep(0.10, 0.55, luma));
  const w = (0.14 + 0.86 * mid ** 0.78) * shadowBias;
  const amp = intensity * GRAIN_AMPLITUDE * w;
  const densityMix = smoothstep(0.06, 0.40, luma) * 0.52;

  let gr = lumaGrain;
  let gg = lumaGrain;
  let gb = lumaGrain;
  if (colorGrainRatio > 0.001) {
    const ratio = Math.min(0.45, colorGrainRatio);
    const cr = valueNoise3DCPU(rxA * 0.74 + 31.7, ryA * 0.74 + 5.4, z + 3.1);
    const cg = valueNoise3DCPU(rxA * 0.74 + 12.2, ryA * 0.74 + 41.9, z + 7.3);
    const cb = valueNoise3DCPU(rxA * 0.74 + 53.1, ryA * 0.74 + 22.8, z + 13.9);
    gr = lumaGrain * (1 - ratio) + cr * ratio;
    gg = lumaGrain * (1 - ratio) + cg * ratio;
    gb = lumaGrain * (1 - ratio) + cb * ratio;
  }

  const applyCh = (ch: number, gVal: number) => {
    const addVal = ch + gVal * amp;
    const mulVal = ch * (1 + gVal * amp * 1.45);
    const out = addVal + (mulVal - addVal) * densityMix;
    return Math.min(255, Math.max(0, out * 255));
  };

  rgb[0] = applyCh(r01, gr);
  rgb[1] = applyCh(g01, gg);
  rgb[2] = applyCh(b01, gb);
}
