// @vitest-environment node
import fs from "node:fs";
import path from "node:path";
import sharp, { type OverlayOptions } from "sharp";
import { describe, it } from "vitest";
import { computeFilmPixelTransform } from "@/lib/filmEngine";
import { createDefaultRecipe, FILM_STOCKS } from "@/lib/filmStocks";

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
  "lit-window.jpg",
  "last-train.jpg",
];

describe.skipIf(!process.env.FILM_LAB_SHEETS)("Film Lab contact sheets", () => {
  it("renders per-stock sheets and a combined all-stocks comparison sheet", async () => {
    const root = path.resolve(import.meta.dirname, "../../..");
    const sampleDir = path.join(root, "public", "studio-roll");
    const outDir = path.join(root, "film-lab-out");
    fs.mkdirSync(outDir, { recursive: true });

    const files = fs
      .readdirSync(sampleDir)
      .filter((f) => /\.jpe?g$/i.test(f))
      .sort();

    const tileW = 320;
    const tileH = 220;
    const decodedSamples: { name: string; raw: Buffer; width: number; height: number }[] = [];
    for (const file of files) {
      const { data, info } = await sharp(path.join(sampleDir, file))
        .resize(tileW, tileH, { fit: "cover" })
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      decodedSamples.push({ name: file, raw: data, width: info.width, height: info.height });
    }

    // Overview grid: 16 rows x (label + 4 hero tiles + ColorChecker strip)
    const overviewSamples = decodedSamples.filter((s) => HERO_SAMPLE_FILES.slice(0, 4).includes(s.name));
    const ovW = 240;
    const ovH = 160;
    const ovStripH = 24;
    const ovRowH = ovH + ovStripH + 28;
    const ovCanvasW = ovW * overviewSamples.length + 180;
    const ovCanvasH = ovRowH * FILM_STOCKS.length + 24;
    const overviewComposites: OverlayOptions[] = [];

    for (let sIdx = 0; sIdx < FILM_STOCKS.length; sIdx++) {
      const stock = FILM_STOCKS[sIdx];
      const recipe = { ...createDefaultRecipe(stock.id, false), engineVersion: 3 as const, grain: 0 };

      // 1. Individual 4x3 stock sheet + ColorChecker strip at bottom
      const cols = 4;
      const rows = Math.ceil(decodedSamples.length / cols);
      const stripH = 52;
      const headerH = 44;
      const sheetW = cols * tileW;
      const sheetH = headerH + rows * tileH + stripH;
      const composites: OverlayOptions[] = [];

      const labelSvg = Buffer.from(
        `<svg width="${sheetW}" height="${headerH}">
          <rect width="100%" height="100%" fill="#111112"/>
          <text x="16" y="28" fill="#f5f5f3" font-family="Arial,sans-serif" font-size="20" font-weight="700">${stock.name} (${stock.id}) — ${stock.subtitle.replace(/&/g, "&amp;")}</text>
        </svg>`,
      );
      composites.push({ input: labelSvg, top: 0, left: 0 });

      for (let i = 0; i < decodedSamples.length; i++) {
        const sample = decodedSamples[i];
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
              recipe,
              stock,
              1,
              false,
            );
            outBuf[idx] = r;
            outBuf[idx + 1] = g;
            outBuf[idx + 2] = b;
          }
        }
        const tilePng = await sharp(outBuf, {
          raw: { width: sample.width, height: sample.height, channels: 3 },
        }).jpeg({ quality: 90 }).toBuffer();

        const col = i % cols;
        const row = Math.floor(i / cols);
        composites.push({ input: tilePng, left: col * tileW, top: headerH + row * tileH });

        const ovIdx = overviewSamples.findIndex((o) => o.name === sample.name);
        if (ovIdx >= 0) {
          const resizedOv = await sharp(tilePng).resize(ovW, ovH).toBuffer();
          overviewComposites.push({
            input: resizedOv,
            left: 170 + ovIdx * ovW,
            top: 12 + sIdx * ovRowH,
          });
        }
      }

      // ColorChecker strip for stock sheet
      const stripBuf = Buffer.allocUnsafe(sheetW * stripH * 3);
      for (let x = 0; x < sheetW; x++) {
        const pIdx = Math.min(23, Math.floor((x / sheetW) * 24));
        const [pr, pg, pb] = COLORCHECKER_PATCHES[pIdx];
        const [r, g, b] = computeFilmPixelTransform(pr, pg, pb, 0.5, 0.5, recipe, stock, 1, false);
        for (let y = 0; y < stripH; y++) {
          const idx = (y * sheetW + x) * 3;
          stripBuf[idx] = r;
          stripBuf[idx + 1] = g;
          stripBuf[idx + 2] = b;
        }
      }
      const stripPng = await sharp(stripBuf, {
        raw: { width: sheetW, height: stripH, channels: 3 },
      }).jpeg({ quality: 92 }).toBuffer();
      composites.push({ input: stripPng, left: 0, top: headerH + rows * tileH });

      await sharp({
        create: { width: sheetW, height: sheetH, channels: 3, background: { r: 17, g: 17, b: 18 } },
      })
        .composite(composites)
        .jpeg({ quality: 90 })
        .toFile(path.join(outDir, `${stock.id}.jpg`));

      // Row label + mini ColorChecker strip in combined sheet
      const rowLabelSvg = Buffer.from(
        `<svg width="166" height="${ovH + ovStripH}">
          <rect width="100%" height="100%" fill="#111112"/>
          <text x="12" y="42" fill="#ffffff" font-family="Arial,sans-serif" font-size="18" font-weight="700">${stock.name}</text>
          <text x="12" y="64" fill="#9a9aa2" font-family="Arial,sans-serif" font-size="12">${stock.id} · ISO ${stock.iso}</text>
        </svg>`,
      );
      overviewComposites.push({ input: rowLabelSvg, left: 0, top: 12 + sIdx * ovRowH });

      const ovStrip = await sharp(stripPng).resize(ovW * overviewSamples.length, ovStripH).toBuffer();
      overviewComposites.push({
        input: ovStrip,
        left: 170,
        top: 12 + sIdx * ovRowH + ovH,
      });
    }

    await sharp({
      create: { width: ovCanvasW, height: ovCanvasH, channels: 3, background: { r: 17, g: 17, b: 18 } },
    })
      .composite(overviewComposites)
      .jpeg({ quality: 90 })
      .toFile(path.join(outDir, "all-stocks.jpg"));
  }, 180_000);
});
