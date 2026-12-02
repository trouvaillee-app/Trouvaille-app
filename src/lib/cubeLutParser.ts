import { V3_CUBE_SIZE } from "./shaders/v3Pipeline";
import { floatToHalfBits, halfBitsToFloat } from "./shaders/glContext";

export interface ParsedCubeLut {
  title?: string;
  size: number;
  lut33: Uint8Array;
  /** Native-resolution RGBA float32 3D LUT in WebGL2 TEXTURE_3D layout ((b*N + g)*N + r)*4. */
  floatLut: Float32Array;
  floatSize: number;
}

export interface DecodedCustomLut {
  size: number;
  floatLut: Float32Array;
  lut33: Uint8Array;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clampHdr(v: number): number {
  if (!Number.isFinite(v) || v < 0) return 0;
  return v > 16 ? 16 : v;
}

function sampleCubeRGBFloat(
  src: Float32Array,
  size: number,
  uR: number,
  uG: number,
  uB: number,
  out: [number, number, number],
): void {
  const lastIn = size - 1;
  const r0 = Math.min(lastIn - 1, Math.floor(uR));
  const g0 = Math.min(lastIn - 1, Math.floor(uG));
  const b0 = Math.min(lastIn - 1, Math.floor(uB));
  const fr = uR - r0;
  const fg = uG - g0;
  const fb = uB - b0;
  const idx = (ri: number, gi: number, bi: number) => ((bi * size + gi) * size + ri) * 3;

  for (let c = 0; c < 3; c++) {
    const c000 = src[idx(r0, g0, b0) + c];
    const c100 = src[idx(r0 + 1, g0, b0) + c];
    const c010 = src[idx(r0, g0 + 1, b0) + c];
    const c110 = src[idx(r0 + 1, g0 + 1, b0) + c];
    const c001 = src[idx(r0, g0, b0 + 1) + c];
    const c101 = src[idx(r0 + 1, g0, b0 + 1) + c];
    const c011 = src[idx(r0, g0 + 1, b0 + 1) + c];
    const c111 = src[idx(r0 + 1, g0 + 1, b0 + 1) + c];

    const c00 = c000 + (c100 - c000) * fr;
    const c10 = c010 + (c110 - c010) * fr;
    const c01 = c001 + (c101 - c001) * fr;
    const c11 = c011 + (c111 - c011) * fr;

    const c0 = c00 + (c10 - c00) * fg;
    const c1 = c01 + (c11 - c01) * fg;
    out[c] = c0 + (c1 - c0) * fb;
  }
}

/**
 * Build a native-resolution Float32Array RGBA 3D LUT in WebGL2 TEXTURE_3D order
 * (`((b * size + g) * size + r) * 4`) so imported 64³ .cube LUTs are never downsampled.
 */
function buildNativeFloatCube(
  src: Float32Array,
  size: number,
  domainMin: [number, number, number],
  domainMax: [number, number, number],
): Float32Array {
  const out = new Float32Array(size ** 3 * 4);
  const unitDomain =
    Math.abs(domainMin[0]) < 1e-6 &&
    Math.abs(domainMin[1]) < 1e-6 &&
    Math.abs(domainMin[2]) < 1e-6 &&
    Math.abs(domainMax[0] - 1) < 1e-6 &&
    Math.abs(domainMax[1] - 1) < 1e-6 &&
    Math.abs(domainMax[2] - 1) < 1e-6;

  if (unitDomain) {
    const count = size ** 3;
    for (let i = 0, j = 0; i < count * 3; i += 3, j += 4) {
      out[j] = clampHdr(src[i]);
      out[j + 1] = clampHdr(src[i + 1]);
      out[j + 2] = clampHdr(src[i + 2]);
      out[j + 3] = 1;
    }
    return out;
  }

  const last = size - 1;
  const spanR = Math.max(1e-5, domainMax[0] - domainMin[0]);
  const spanG = Math.max(1e-5, domainMax[1] - domainMin[1]);
  const spanB = Math.max(1e-5, domainMax[2] - domainMin[2]);
  const rgb: [number, number, number] = [0, 0, 0];

  for (let b = 0; b <= last; b++) {
    const uB = clamp01((b / last - domainMin[2]) / spanB) * last;
    for (let g = 0; g <= last; g++) {
      const uG = clamp01((g / last - domainMin[1]) / spanG) * last;
      for (let r = 0; r <= last; r++) {
        const uR = clamp01((r / last - domainMin[0]) / spanR) * last;
        sampleCubeRGBFloat(src, size, uR, uG, uB, rgb);
        const at = ((b * size + g) * size + r) * 4;
        out[at] = clampHdr(rgb[0]);
        out[at + 1] = clampHdr(rgb[1]);
        out[at + 2] = clampHdr(rgb[2]);
        out[at + 3] = 1;
      }
    }
  }
  return out;
}

/**
 * Resample an N^3 RGB float table into Trouvaille's 33^3 RGBA atlas (1089 x 33, R-fastest, B-slice, G-row).
 */
function resampleCubeTo33(
  src: Float32Array,
  size: number,
  domainMin: [number, number, number],
  domainMax: [number, number, number],
): Uint8Array {
  const out = new Uint8Array(V3_CUBE_SIZE ** 3 * 4);
  const lastOut = V3_CUBE_SIZE - 1;
  const lastIn = size - 1;
  const spanR = Math.max(1e-5, domainMax[0] - domainMin[0]);
  const spanG = Math.max(1e-5, domainMax[1] - domainMin[1]);
  const spanB = Math.max(1e-5, domainMax[2] - domainMin[2]);
  const rgb: [number, number, number] = [0, 0, 0];

  for (let g = 0; g <= lastOut; g++) {
    const uG = clamp01((g / lastOut - domainMin[1]) / spanG) * lastIn;
    for (let b = 0; b <= lastOut; b++) {
      const uB = clamp01((b / lastOut - domainMin[2]) / spanB) * lastIn;
      for (let r = 0; r <= lastOut; r++) {
        const uR = clamp01((r / lastOut - domainMin[0]) / spanR) * lastIn;
        sampleCubeRGBFloat(src, size, uR, uG, uB, rgb);
        const at = ((g * V3_CUBE_SIZE + b) * V3_CUBE_SIZE + r) * 4;
        out[at] = Math.round(clamp01(rgb[0]) * 255);
        out[at + 1] = Math.round(clamp01(rgb[1]) * 255);
        out[at + 2] = Math.round(clamp01(rgb[2]) * 255);
        out[at + 3] = 255;
      }
    }
  }
  return out;
}

export function parseCubeLutFile(text: string): ParsedCubeLut {
  let title: string | undefined;
  let size = 0;
  let domainMin: [number, number, number] = [0, 0, 0];
  let domainMax: [number, number, number] = [1, 1, 1];
  const values: number[] = [];

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("TITLE")) {
      const m = line.match(/^TITLE\s+"?([^"]+)"?$/);
      if (m) title = m[1].trim();
      continue;
    }
    if (line.startsWith("LUT_3D_SIZE")) {
      size = Number(line.split(/\s+/)[1]);
      continue;
    }
    if (line.startsWith("DOMAIN_MIN")) {
      const parts = line.split(/\s+/).slice(1).map(Number);
      if (parts.length === 3 && parts.every(Number.isFinite)) domainMin = [parts[0], parts[1], parts[2]];
      continue;
    }
    if (line.startsWith("DOMAIN_MAX")) {
      const parts = line.split(/\s+/).slice(1).map(Number);
      if (parts.length === 3 && parts.every(Number.isFinite)) domainMax = [parts[0], parts[1], parts[2]];
      continue;
    }
    if (/^[A-Z_]+\b/.test(line)) continue;
    const parts = line.split(/\s+/);
    if (parts.length >= 3) {
      const r = Number(parts[0]);
      const g = Number(parts[1]);
      const b = Number(parts[2]);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        values.push(r, g, b);
      }
    }
  }

  if (!Number.isInteger(size) || size < 4 || size > 65) {
    throw new Error("Unsupported LUT_3D_SIZE in .cube file.");
  }
  const expected = size * size * size * 3;
  if (values.length < expected) {
    throw new Error(`Incomplete .cube table: expected ${size ** 3} RGB entries.`);
  }

  const rawFloat = new Float32Array(values.slice(0, expected));
  const floatLut = buildNativeFloatCube(rawFloat, size, domainMin, domainMax);
  const lut33 = resampleCubeTo33(rawFloat, size, domainMin, domainMax);
  return { title, size, lut33, floatLut, floatSize: size };
}

/**
 * Convert legacy 33³ 2D-strip RGBA Uint8Array (`((g*33+b)*33+r)*4`) to WebGL2 TEXTURE_3D
 * Float32Array (`((b*33+g)*33+r)*4`).
 */
export function convertLut33StripToFloat3D(lut33: Uint8Array): Float32Array {
  const size = V3_CUBE_SIZE;
  const out = new Float32Array(size ** 3 * 4);
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        const srcAt = ((g * size + b) * size + r) * 4;
        const dstAt = ((b * size + g) * size + r) * 4;
        out[dstAt] = lut33[srcAt] / 255;
        out[dstAt + 1] = lut33[srcAt + 1] / 255;
        out[dstAt + 2] = lut33[srcAt + 2] / 255;
        out[dstAt + 3] = 1;
      }
    }
  }
  return out;
}

const lutCache = new Map<string, Uint8Array>();
const customLutCache = new Map<string, DecodedCustomLut>();
const FLUT16_PREFIX = "FLUT16:";

export function encodeLut33ToBase64(lut33: Uint8Array): string {
  // Store compact RGB (3 bytes/texel -> ~104 KB instead of 143 KB)
  const rgb = new Uint8Array(V3_CUBE_SIZE ** 3 * 3);
  for (let i = 0, j = 0; i < lut33.length; i += 4, j += 3) {
    rgb[j] = lut33[i];
    rgb[j + 1] = lut33[i + 1];
    rgb[j + 2] = lut33[i + 2];
  }
  let bin = "";
  for (let i = 0; i < rgb.length; i += 4096) {
    bin += String.fromCharCode(...rgb.subarray(i, Math.min(rgb.length, i + 4096)));
  }
  return btoa(bin);
}

/**
 * Encode a native-resolution Float32Array 3D LUT (including 64³) compactly as 16-bit half-float RGB
 * prefixed with `FLUT16:<size>:`, preserving full half-float precision without downsampling.
 */
export function encodeFloatLutToBase64(floatLut: Float32Array, size: number): string {
  const count = size ** 3;
  const bytes = new Uint8Array(count * 3 * 2);
  let o = 0;
  for (let i = 0; i < count * 4; i += 4) {
    for (let c = 0; c < 3; c++) {
      const h = floatToHalfBits(floatLut[i + c]);
      bytes[o++] = h & 0xff;
      bytes[o++] = (h >>> 8) & 0xff;
    }
  }
  let bin = "";
  for (let i = 0; i < bytes.length; i += 4096) {
    bin += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + 4096)));
  }
  return `${FLUT16_PREFIX}${size}:${btoa(bin)}`;
}

export function decodeLut33FromBase64(b64: string): Uint8Array | undefined {
  if (b64.startsWith(FLUT16_PREFIX)) {
    return decodeCustomLut(b64)?.lut33;
  }
  const cached = lutCache.get(b64);
  if (cached) return cached;
  try {
    const raw = atob(b64);
    const expectedRgb = V3_CUBE_SIZE ** 3 * 3;
    const expectedRgba = V3_CUBE_SIZE ** 3 * 4;
    let rgba: Uint8Array;
    if (raw.length === expectedRgb) {
      rgba = new Uint8Array(expectedRgba);
      for (let i = 0, j = 0; i < expectedRgba; i += 4, j += 3) {
        rgba[i] = raw.charCodeAt(j);
        rgba[i + 1] = raw.charCodeAt(j + 1);
        rgba[i + 2] = raw.charCodeAt(j + 2);
        rgba[i + 3] = 255;
      }
    } else if (raw.length === expectedRgba) {
      rgba = new Uint8Array(expectedRgba);
      for (let i = 0; i < expectedRgba; i++) rgba[i] = raw.charCodeAt(i);
    } else {
      return undefined;
    }
    if (lutCache.size >= 8) lutCache.delete(lutCache.keys().next().value!);
    lutCache.set(b64, rgba);
    return rgba;
  } catch {
    return undefined;
  }
}

/**
 * Decode either a `FLUT16:<size>:` native-resolution float LUT or a legacy base64 33³ LUT
 * into both native WebGL2 float3D data and a 33³ WebGL1 fallback strip.
 */
export function decodeCustomLut(data: string): DecodedCustomLut | undefined {
  const cached = customLutCache.get(data);
  if (cached) return cached;
  try {
    if (data.startsWith(FLUT16_PREFIX)) {
      const rest = data.slice(FLUT16_PREFIX.length);
      const sep = rest.indexOf(":");
      if (sep <= 0) return undefined;
      const size = Number(rest.slice(0, sep));
      if (!Number.isInteger(size) || size < 4 || size > 65) return undefined;
      const raw = atob(rest.slice(sep + 1));
      const count = size ** 3;
      if (raw.length !== count * 6) return undefined;
      const rgbFloat = new Float32Array(count * 3);
      const floatLut = new Float32Array(count * 4);
      let k = 0;
      for (let i = 0; i < count; i++) {
        for (let c = 0; c < 3; c++) {
          const bits = raw.charCodeAt(k) | (raw.charCodeAt(k + 1) << 8);
          k += 2;
          const v = clampHdr(halfBitsToFloat(bits));
          rgbFloat[i * 3 + c] = v;
          floatLut[i * 4 + c] = v;
        }
        floatLut[i * 4 + 3] = 1;
      }
      const lut33 = resampleCubeTo33(rgbFloat, size, [0, 0, 0], [1, 1, 1]);
      const result: DecodedCustomLut = { size, floatLut, lut33 };
      if (customLutCache.size >= 8) customLutCache.delete(customLutCache.keys().next().value!);
      customLutCache.set(data, result);
      return result;
    }
    const lut33 = decodeLut33FromBase64(data);
    if (!lut33) return undefined;
    const floatLut = convertLut33StripToFloat3D(lut33);
    const result: DecodedCustomLut = { size: V3_CUBE_SIZE, floatLut, lut33 };
    if (customLutCache.size >= 8) customLutCache.delete(customLutCache.keys().next().value!);
    customLutCache.set(data, result);
    return result;
  } catch {
    return undefined;
  }
}
