import type { FilmStockSpec, RecipeValues } from "@/types";

import tableBase64 from "../assets/print-tables.b64?raw";

// DAEDAL's display-referred color tables. See docs/camera-rendering-plan.md
// for the sources, transfer function and offline bake command.
const tables = Uint8Array.from(atob(tableBase64.trim()), (char) => char.charCodeAt(0));
const tableBytes = 17 ** 3 * 4;
const printProfiles: Partial<Record<FilmStockSpec["id"], [number, number]>> = {
  "aster-400": [0, .58], "linen-160": [1, .62], "velvet-500": [2, .72],
  "ember-100": [3, .62], "moss-250": [4, .58], "chrome-400": [5, .66],
  "dune-200": [6, .48], "ash-50": [7, .58], "koda-200": [0, .48],
};

// A 17³ sRGB cube packed into a 289 × 17 RGBA texture. Red changes fastest
// within each blue slice. Both renderers interpolate the same quantized data.
export const CUBE_SIZE = 17;
const last = CUBE_SIZE - 1;
const cache = new Map<string, Uint8Array>();
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const decode = (s: number) => s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
const encode = (v: number) => v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
const axis = Array.from({ length: CUBE_SIZE }, (_, i) => decode(i / last));

export function getPrintLut(recipe: RecipeValues, stock: FilmStockSpec) {
  const key = [recipe.base, stock.id, recipe.tone, recipe.light, recipe.color, recipe.fade].join("|");
  const cached = cache.get(key);
  if (cached) return cached;

  const original = recipe.base === "original" && !recipe.tone;
  const gain = 2 ** ((recipe.light - 50) / 46);
  const warmth = original ? 0 : stock.warmth;
  const gains = [gain * 2 ** (warmth * 1.5), gain, gain * 2 ** (-warmth * 1.7)];
  const fade = clamp(recipe.fade / 100) * 0.14;
  const color = (recipe.color - 50) / 50;
  const lut = new Uint8Array(CUBE_SIZE ** 3 * 4);

  const profile = recipe.base !== "original" && printProfiles[stock.id];
  const reference = profile ? tables.subarray(profile[0] * tableBytes, (profile[0] + 1) * tableBytes) : undefined;
  const stockColor = [0, 0, 0];
  for (let b = 0; b <= last; b++) {
    for (let g = 0; g <= last; g++) {
      for (let r = 0; r <= last; r++) {
        const red = axis[r] * gains[0], green = axis[g] * gains[1], blue = axis[b] * gains[2];
        let lum = red * .2126 + green * .7152 + blue * .0722;
        if (!original && stock.monochrome) {
          // Pushed silver favors reds, fine silver holds more blue-sky detail.
          const redResponse = .23 + (stock.contrast - 1) * .38;
          lum = red * redResponse + green * .65 + blue * (.35 - redResponse);
        }
        const density = encode(lum);
        const contrast = original ? 1 : stock.contrast;
        let print = density + (density - .47) * (contrast - 1) * (1 - Math.min(1, Math.abs(density - .5) * 1.65));
        if (!original && print > .74) {
          const excess = print - .74;
          print = .74 + excess / (1 + excess * .78);
        }
        print += fade * (1 - clamp(print)) ** 2;
        const encoded = [encode(red), encode(green), encode(blue)];
        if (reference) samplePrintLut(reference, clamp(encoded[0]) * 255, clamp(encoded[1]) * 255, clamp(encoded[2]) * 255, stockColor);
        const encodedLum = encoded[0] * .2126 + encoded[1] * .7152 + encoded[2] * .0722;
        const greenDominance = Math.max(0, encoded[1] - Math.max(encoded[0], encoded[2]));
        const blueDominance = Math.max(0, encoded[2] - encoded[0]);
        const skin = clamp((encoded[0] - encoded[2]) * 4) * clamp((encoded[1] - encoded[2]) * 7);
        const skinHold = stock.monochrome || original ? 0 : skin * (stock.id === "linen-160" ? .85 : .30);
        const input = [r / last, g / last, b / last];
        const inputLum = input[0] * .2126 + input[1] * .7152 + input[2] * .0722;
        const stockSat = original ? 1 : stock.saturation;
        const saturation = (1 + (stockSat - 1) * (1 - .48 * skin)) * (1 + color * .48)
          * (1 - (original ? 0 : .28 * greenDominance + .18 * blueDominance + .23 * clamp((print - .70) / .30)));
        const sw = (1 - clamp(density)) ** 2 * (.16 + .84 * clamp(density * 4));
        const hw = clamp(density) ** 1.6 * clamp((1 - density) * 3.5);
        const at = ((g * CUBE_SIZE + b) * CUBE_SIZE + r) * 4;
        for (let c = 0; c < 3; c++) {
          const tint = stock.shadowTint[c] * sw + stock.highlightTint[c] * hw;
          const chroma = (encoded[c] - encodedLum) * saturation;
          const value = stock.monochrome && !original ? print : print + chroma + (original ? 0 : tint);
          // Apply the reference as a color difference so exposure, fade and tone
          // adjustments keep their full range on top of the photographic stock.
          const correction = reference && profile ? (stockColor[c] / 255 - clamp(encoded[c])) * profile[1] : 0;
          const graded = value + correction;
          const skinChannel = print + (input[c] - inputLum) * (1 + color * .48);
          lut[at + c] = Math.round(255 * clamp(graded + (skinChannel - graded) * skinHold));
        }
        lut[at + 3] = 255;
      }
    }
  }
  if (cache.size >= 32) cache.delete(cache.keys().next().value!);
  cache.set(key, lut);
  return lut;
}

export function samplePrintLut(lut: Uint8Array, r: number, g: number, b: number, out: number[]) {
  const x = r * last / 255, y = g * last / 255, z = b * last / 255;
  const ix = Math.min(last - 1, Math.floor(x)), iy = Math.min(last - 1, Math.floor(y)), iz = Math.min(last - 1, Math.floor(z));
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const p = ((iy * CUBE_SIZE + iz) * CUBE_SIZE + ix) * 4;
  const row = CUBE_SIZE * CUBE_SIZE * 4, slice = CUBE_SIZE * 4;
  for (let c = 0; c < 3; c++) {
    const a = p + c;
    const near = (lut[a] * (1 - fx) + lut[a + 4] * fx) * (1 - fy)
      + (lut[a + row] * (1 - fx) + lut[a + row + 4] * fx) * fy;
    const far = (lut[a + slice] * (1 - fx) + lut[a + slice + 4] * fx) * (1 - fy)
      + (lut[a + slice + row] * (1 - fx) + lut[a + slice + row + 4] * fx) * fy;
    out[c] = near + (far - near) * fz;
  }
}
