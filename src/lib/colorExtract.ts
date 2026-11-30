export interface PhotoPalette {
  topRgb: [number, number, number];
  bottomRgb: [number, number, number];
  accentRgb: [number, number, number];
  topCss: string;
  midCss: string;
  bottomCss: string;
  accentHex: string;
}

function clampByte(n: number) {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function rgbToHex(r: number, g: number, b: number): string {
  return (
    "#"
    + [r, g, b]
      .map((v) => clampByte(v).toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase()
  );
}

function rgbCss(rgb: [number, number, number]): string {
  return `rgb(${clampByte(rgb[0])}, ${clampByte(rgb[1])}, ${clampByte(rgb[2])})`;
}

/**
 * Samples a developed photo canvas down to 24x24 and extracts harmonious top/bottom
 * atmospheric backdrop tones (for Aura Polaroid) plus an expressive signature HEX color
 * (for Color Swatch), with zero external dependencies.
 */
export function extractPhotoPalette(source: HTMLCanvasElement): PhotoPalette {
  const size = 24;
  const probe = document.createElement("canvas");
  probe.width = size;
  probe.height = size;
  const pctx = probe.getContext("2d", { willReadFrequently: true });
  if (!pctx) {
    return {
      topRgb: [148, 134, 124],
      bottomRgb: [28, 30, 42],
      accentRgb: [78, 92, 108],
      topCss: "rgb(148, 134, 124)",
      midCss: "rgb(72, 74, 84)",
      bottomCss: "rgb(28, 30, 42)",
      accentHex: "#4E5C6C",
    };
  }

  pctx.drawImage(source, 0, 0, size, size);
  const { data } = pctx.getImageData(0, 0, size, size);

  let topR = 0; let topG = 0; let topB = 0; let topN = 0;
  let botR = 0; let botG = 0; let botB = 0; let botN = 0;
  let allR = 0; let allG = 0; let allB = 0;
  let bestScore = -1;
  let bestRgb: [number, number, number] = [78, 92, 108];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      allR += r; allG += g; allB += b;

      if (y < 8) {
        topR += r; topG += g; topB += b; topN++;
      } else if (y >= 16) {
        botR += r; botG += g; botB += b; botN++;
      }

      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const chroma = (maxC - minC) / 255;
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      // Favor rich editorial mid-tones over blown highlights or near-black shadows
      const lumWeight = 1 - Math.abs(lum - 0.44) * 1.6;
      const score = chroma * 1.35 + Math.max(0, lumWeight) * 0.42;
      if (score > bestScore) {
        bestScore = score;
        bestRgb = [r, g, b];
      }
    }
  }

  const total = size * size;
  const avgRgb: [number, number, number] = [allR / total, allG / total, allB / total];
  // Gently soften top wash and deepen bottom fade for an atmospheric gallery aura
  const rawTop: [number, number, number] = [topR / Math.max(1, topN), topG / Math.max(1, topN), topB / Math.max(1, topN)];
  const rawBot: [number, number, number] = [botR / Math.max(1, botN), botG / Math.max(1, botN), botB / Math.max(1, botN)];
  const topRgb: [number, number, number] = [
    rawTop[0] * 0.72 + 52,
    rawTop[1] * 0.72 + 48,
    rawTop[2] * 0.72 + 46,
  ];
  const bottomRgb: [number, number, number] = [
    rawBot[0] * 0.46 + 10,
    rawBot[1] * 0.46 + 12,
    rawBot[2] * 0.46 + 18,
  ];
  const midRgb: [number, number, number] = [
    topRgb[0] * 0.42 + bottomRgb[0] * 0.58,
    topRgb[1] * 0.42 + bottomRgb[1] * 0.58,
    topRgb[2] * 0.42 + bottomRgb[2] * 0.58,
  ];
  const accentRgb: [number, number, number] = bestScore < 0.22 ? avgRgb : bestRgb;

  return {
    topRgb,
    bottomRgb,
    accentRgb,
    topCss: rgbCss(topRgb),
    midCss: rgbCss(midRgb),
    bottomCss: rgbCss(bottomRgb),
    accentHex: rgbToHex(accentRgb[0], accentRgb[1], accentRgb[2]),
  };
}
