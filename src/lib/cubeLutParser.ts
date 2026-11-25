import { V3_CUBE_SIZE } from "./shaders/v3Pipeline";

export interface ParsedCubeLut {
  title?: string;
  size: number;
  lut33: Uint8Array;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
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

  for (let g = 0; g <= lastOut; g++) {
    for (let b = 0; b <= lastOut; b++) {
      for (let r = 0; r <= lastOut; r++) {
        const uR = clamp01((r / lastOut - domainMin[0]) / spanR) * lastIn;
        const uG = clamp01((g / lastOut - domainMin[1]) / spanG) * lastIn;
        const uB = clamp01((b / lastOut - domainMin[2]) / spanB) * lastIn;

        const r0 = Math.min(lastIn - 1, Math.floor(uR));
        const g0 = Math.min(lastIn - 1, Math.floor(uG));
        const b0 = Math.min(lastIn - 1, Math.floor(uB));
        const fr = uR - r0;
        const fg = uG - g0;
        const fb = uB - b0;

        // Standard .cube order: R fastest, then G, then B slowest
        const idx = (ri: number, gi: number, bi: number) => ((bi * size + gi) * size + ri) * 3;
        const at = ((g * V3_CUBE_SIZE + b) * V3_CUBE_SIZE + r) * 4;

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
          out[at + c] = Math.round(clamp01(c0 + (c1 - c0) * fb) * 255);
        }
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

  const lut33 = resampleCubeTo33(new Float32Array(values.slice(0, expected)), size, domainMin, domainMax);
  return { title, size, lut33 };
}

const lutCache = new Map<string, Uint8Array>();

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

export function decodeLut33FromBase64(b64: string): Uint8Array | undefined {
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
