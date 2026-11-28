// @vitest-environment node
import fs from "node:fs";
import path from "node:path";
import sharp, { type OverlayOptions } from "sharp";
import { describe, it } from "vitest";
import { createLookRecipe } from "@/lib/cameraLooks";
import { computeFilmPixelTransform } from "@/lib/filmEngine";
import { FILM_MOODS } from "@/lib/filmMoods";
import { createDefaultRecipe, FILM_STOCKS, getFilmStock } from "@/lib/filmStocks";
import { FILM_TONES } from "@/lib/filmTones";
import type { FilmStockSpec, RecipeValues } from "@/types";

const COLORCHECKER_PATCHES: readonly [number, number, number][] = [
  [115, 82, 68], [194, 150, 130], [98, 122, 157], [87, 108, 67],
  [133, 128, 177], [103, 189, 170], [214, 126, 44], [80, 91, 166],
  [193, 90, 99], [94, 60, 108], [157, 188, 64], [224, 163, 46],
  [56, 61, 150], [70, 148, 73], [175, 54, 60], [231, 199, 31],
  [187, 86, 149], [8, 133, 161], [243, 243, 242], [200, 200, 200],
  [160, 160, 160], [122, 122, 121], [85, 85, 85], [52, 52, 52],
];

const HERO_SAMPLE_FILES = [
  "hill-village.jpg",
  "tideline.jpg",
  "blood-orange.jpg",
  "blue-passage.jpg",
];

function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

async function renderOverviewSheet(
  rows: { title: string; subtitle: string; recipe: RecipeValues; stock: FilmStockSpec }[],
  overviewSamples: { name: string; raw: Buffer; width: number; height: number }[],
  outFile: string,
) {
  const ovW = 240;
  const ovH = 160;
  const ovStripH = 24;
  const ovRowH = ovH + ovStripH + 28;
  const ovCanvasW = ovW * overviewSamples.length + 180;
  const ovCanvasH = ovRowH * rows.length + 24;
  const composites: OverlayOptions[] = [];

  for (let rIdx = 0; rIdx < rows.length; rIdx++) {
    const row = rows[rIdx];
    for (let sIdx = 0; sIdx < overviewSamples.length; sIdx++) {
      const sample = overviewSamples[sIdx];
      const outBuf = Buffer.allocUnsafe(sample.raw.length);
      for (let y = 0; y < sample.height; y++) {
        const v = (y + 0.5) / sample.height;
        for (let x = 0; x < sample.width; x++) {
          const idx = (y * sample.width + x) * 3;
          const [r, g, b] = computeFilmPixelTransform(
            sample.raw[idx],
            sample.raw[idx + 1],
            sample.raw[idx + 2],
            (x + 0.5) / sample.width,
            v,
            row.recipe,
            row.stock,
            1,
            false,
          );
          outBuf[idx] = r;
          outBuf[idx + 1] = g;
          outBuf[idx + 2] = b;
        }
      }
      const tileBuf = await sharp(outBuf, {
        raw: { width: sample.width, height: sample.height, channels: 3 },
      })
        .resize(ovW, ovH)
        .jpeg({ quality: 90 })
        .toBuffer();
      composites.push({
        input: tileBuf,
        left: 170 + sIdx * ovW,
        top: 12 + rIdx * ovRowH,
      });
    }

    const stripW = ovW * overviewSamples.length;
    const stripBuf = Buffer.allocUnsafe(stripW * ovStripH * 3);
    for (let x = 0; x < stripW; x++) {
      const pIdx = Math.min(23, Math.floor((x / stripW) * 24));
      const [pr, pg, pb] = COLORCHECKER_PATCHES[pIdx];
      const [r, g, b] = computeFilmPixelTransform(pr, pg, pb, 0.5, 0.5, row.recipe, row.stock, 1, false);
      for (let y = 0; y < ovStripH; y++) {
        const idx = (y * stripW + x) * 3;
        stripBuf[idx] = r;
        stripBuf[idx + 1] = g;
        stripBuf[idx + 2] = b;
      }
    }
    const stripPng = await sharp(stripBuf, {
      raw: { width: stripW, height: ovStripH, channels: 3 },
    }).jpeg({ quality: 92 }).toBuffer();
    composites.push({
      input: stripPng,
      left: 170,
      top: 12 + rIdx * ovRowH + ovH,
    });

    const rowLabelSvg = Buffer.from(
      `<svg width="166" height="${ovH + ovStripH}">
        <rect width="100%" height="100%" fill="#111112"/>
        <text x="12" y="42" fill="#ffffff" font-family="Arial,sans-serif" font-size="18" font-weight="700">${escapeXml(row.title)}</text>
        <text x="12" y="64" fill="#9a9aa2" font-family="Arial,sans-serif" font-size="12">${escapeXml(row.subtitle)}</text>
      </svg>`,
    );
    composites.push({ input: rowLabelSvg, left: 0, top: 12 + rIdx * ovRowH });
  }

  await sharp({
    create: { width: ovCanvasW, height: ovCanvasH, channels: 3, background: { r: 17, g: 17, b: 18 } },
  })
    .composite(composites)
    .jpeg({ quality: 90 })
    .toFile(outFile);
}

describe.skipIf(!process.env.FILM_LAB_SHEETS)("Film Lab contact sheets", () => {
  it("renders all-stocks.jpg, all-moods.jpg, and all-tones.jpg comparison sheets", async () => {
    const root = path.resolve(import.meta.dirname, "../../..");
    const sampleDir = path.join(root, "public", "studio-roll");
    const outDir = path.join(root, "film-lab-out");
    fs.mkdirSync(outDir, { recursive: true });

    const overviewSamples: { name: string; raw: Buffer; width: number; height: number }[] = [];
    for (const file of HERO_SAMPLE_FILES) {
      const { data, info } = await sharp(path.join(sampleDir, file))
        .resize(240, 160, { fit: "cover" })
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      overviewSamples.push({ name: file, raw: data, width: info.width, height: info.height });
    }

    const baseStock = getFilmStock("aster-400");

    await renderOverviewSheet(
      FILM_STOCKS.map((stock) => ({
        title: stock.name,
        subtitle: `${stock.id} · ISO ${stock.iso}`,
        recipe: { ...createDefaultRecipe(stock.id, false), engineVersion: 3 as const, grain: 0 },
        stock,
      })),
      overviewSamples,
      path.join(outDir, "all-stocks.jpg"),
    );

    await renderOverviewSheet(
      FILM_MOODS.map((mood) => ({
        title: mood.name,
        subtitle: mood.id,
        recipe: { ...createLookRecipe("aster-400", { kind: "mood", id: mood.id }, false), grain: 0 },
        stock: baseStock,
      })),
      overviewSamples,
      path.join(outDir, "all-moods.jpg"),
    );

    await renderOverviewSheet(
      FILM_TONES.map((tone) => ({
        title: tone.name,
        subtitle: tone.id,
        recipe: { ...createLookRecipe("aster-400", { kind: "tone", id: tone.id }, false), grain: 0 },
        stock: baseStock,
      })),
      overviewSamples,
      path.join(outDir, "all-tones.jpg"),
    );
  }, 180_000);
});
