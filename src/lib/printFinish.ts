import { blurLightMask } from "./opticsScene";
import type { FilmSourceImage } from "./filmEngine";

// A compact two-channel light field. The inner radius warms the film edge,
// the outer radius adds a softer, neutral veil from the same highlight.
let scratch: HTMLCanvasElement | undefined;
export function makePrintLightField(source: FilmSourceImage, sx: number, sy: number, sw: number, sh: number) {
  scratch ??= document.createElement("canvas");
  const scale = Math.min(1, 192 / Math.max(sw, sh));
  const width = Math.max(1, Math.round(sw * scale)), height = Math.max(1, Math.round(sh * scale));
  if (scratch.width !== width) scratch.width = width;
  if (scratch.height !== height) scratch.height = height;
  const ctx = scratch.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, width, height);
  const { data } = ctx.getImageData(0, 0, width, height);
  const mask = new Float32Array(width * height);
  for (let i = 0; i < mask.length; i++) {
    const p = i * 4;
    const y = (.2126 * data[p] + .7152 * data[p + 1] + .0722 * data[p + 2]) / 255;
    const t = Math.max(0, Math.min(1, (y - .69) / .29));
    mask[i] = t * t;
  }
  const radius = Math.max(1, Math.round(Math.min(width, height) * .014));
  const near = blurLightMask(mask, width, height, radius, radius);
  // A second blur produces a soft shoulder rather than a rectangular kernel.
  const inner = blurLightMask(near, width, height, radius, radius);
  const outer = blurLightMask(inner, width, height, radius * 2, radius * 2);
  for (let i = 0; i < mask.length; i++) {
    data[i * 4] = Math.max(0, inner[i] - mask[i]) * 255;
    data[i * 4 + 1] = Math.max(0, outer[i] - mask[i]) * 255;
    data[i * 4 + 2] = 0;
    data[i * 4 + 3] = 255;
  }
  return { data, width, height };
}

export type PrintLightField = ReturnType<typeof makePrintLightField>;

function grainCell(x: number, y: number, seed: number) {
  // Keep integer products exactly representable in a highp WebGL1 float.
  x %= 251;
  y %= 241;
  const n = (x * 37 + y * 109 + x * y * 13 + seed * 19) % 251;
  return ((n * n * 17 + n * 29) % 251) / 125 - 1;
}

export function finishPrintPixel(rgb: number[], u: number, v: number, gridX: number, gridY: number,
  seed: number, grain: number, halation: number, mono: boolean, vignette: boolean, field?: PrintLightField) {
  if (field) {
    const px = Math.min(field.width - 1, Math.max(0, u * field.width - .5));
    const py = Math.min(field.height - 1, Math.max(0, v * field.height - .5));
    const ix = Math.floor(px), iy = Math.floor(py), fx = px - ix, fy = py - iy;
    const rx = Math.min(ix + 1, field.width - 1), by = Math.min(iy + 1, field.height - 1);
    const p00 = (iy * field.width + ix) * 4, p10 = (iy * field.width + rx) * 4;
    const p01 = (by * field.width + ix) * 4, p11 = (by * field.width + rx) * 4;
    const w00 = (1 - fx) * (1 - fy), w01 = (1 - fx) * fy, w10 = fx * (1 - fy), w11 = fx * fy;
    const data = field.data;
    const inner = data[p00] * w00 + data[p10] * w10 + data[p01] * w01 + data[p11] * w11;
    const outer = .40 * (data[p00 + 1] * w00 + data[p10 + 1] * w10 + data[p01 + 1] * w01 + data[p11 + 1] * w11);
    for (let c = 0; c < 3; c++) {
      const warm = mono ? .5 : c === 0 ? 1 : c === 1 ? .32 : .12;
      rgb[c] += (inner * warm + outer) * halation * (1 - rgb[c] / 255);
    }
  }
  const y = (rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722) / 255;
  const cellsX = u * gridX, cellsY = v * gridY;
  const fine = grainCell(Math.floor(cellsX), Math.floor(cellsY), seed);
  const coarse = grainCell(Math.floor(cellsX * .47), Math.floor(cellsY * .47), (seed + 73) % 251);
  const delta = (fine * .76 + coarse * .24) * grain * (1 - y * .78) * 38;
  const corner = vignette ? Math.max(0, (u - .5) ** 2 + (v - .5) ** 2 - .13) * .14 : 0;
  for (let c = 0; c < 3; c++) rgb[c] = rgb[c] * (1 - corner) + delta;
}

export const PRINT_SHADER = `
uniform sampler2D u_cube;
uniform sampler2D u_glow;
uniform vec2 u_printGrid;
uniform float u_print;
uniform float u_printGlow;
vec3 printSlice(vec2 rg, float z) {
  vec2 coord = vec2(rg.x + 17.0 * z, rg.y) + .5;
  return texture2D(u_cube, coord / vec2(289.0, 17.0)).rgb;
}
float grainCell(vec2 p, float seed) {
  p = mod(floor(p), vec2(251.0, 241.0));
  float n = mod(dot(p, vec2(37.0, 109.0)) + p.x * p.y * 13.0 + seed * 19.0, 251.0);
  return mod(n * n * 17.0 + n * 29.0, 251.0) / 125.0 - 1.0;
}
vec3 printPixel(vec3 src, vec2 uv) {
  vec3 pos = src * 16.0;
  float z = floor(pos.b);
  vec3 c = mix(printSlice(pos.rg, z), printSlice(pos.rg, min(16.0, z + 1.0)), fract(pos.b));
  vec2 glow = texture2D(u_glow, uv).rg;
  vec3 warm = u_mono > .5 ? vec3(.5) : vec3(1.0, .32, .12);
  c += (1.0 - c) * (warm * glow.r + .40 * glow.g) * u_printGlow;
  float lum = dot(c, vec3(.2126, .7152, .0722));
  vec2 p = uv * u_printGrid;
  float noise = .76 * grainCell(p, u_seed) + .24 * grainCell(p * .47, mod(u_seed + 73.0, 251.0));
  vec2 edge = uv - .5;
  if (u_linear < .5) c *= 1.0 - max(0.0, dot(edge, edge) - .13) * .14;
  return c + noise * (u_grain / 100.0) * (1.0 - .78 * lum) * (38.0 / 255.0);
}`;
