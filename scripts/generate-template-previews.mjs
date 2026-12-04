#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createServer } from "vite";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, "..");
const outputDir = path.join(appRoot, "public", "template-previews");

async function loadPlaywright() {
  const candidates = [
    "playwright",
    process.env.APPDATA && path.join(process.env.APPDATA, "npm", "node_modules", "playwright", "index.js"),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "npm", "node_modules", "playwright", "index.js"),
  ].filter(Boolean);

  for (const spec of candidates) {
    try {
      const target = path.isAbsolute(spec) ? pathToFileURL(spec).href : spec;
      const mod = await import(target);
      if (mod?.chromium) return mod;
      if (mod?.default?.chromium) return mod.default;
    } catch {
      // Try next location
    }
  }
  throw new Error("Could not resolve `playwright`. Ensure Playwright is installed locally or globally.");
}

async function main() {
  await fs.mkdir(outputDir, { recursive: true });
  const { chromium } = await loadPlaywright();

  const viteServer = await createServer({
    root: appRoot,
    logLevel: "error",
    server: {
      host: "127.0.0.1",
      port: 0,
      strictPort: false,
    },
  });

  let browser;
  try {
    await viteServer.listen();
    const addr = viteServer.httpServer?.address();
    const port = typeof addr === "object" && addr ? addr.port : 5173;
    const baseUrl = `http://127.0.0.1:${port}`;
    console.log(`[generate-template-previews] Vite listening on ${baseUrl}`);

    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    const page = await context.newPage();
    page.on("pageerror", (err) => {
      console.error("[pageerror]", err);
    });

    await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 30000 });

    const presetIds = await page.evaluate(async () => {
      const [framePresetsMod, posterComposerMod, filmStocksMod] = await Promise.all([
        import("/src/lib/framePresets.ts"),
        import("/src/lib/posterComposer.ts"),
        import("/src/lib/filmStocks.ts"),
      ]);

      await Promise.allSettled([
        document.fonts.load('400 24px "Instrument Serif"'),
        document.fonts.load('italic 24px "Instrument Serif"'),
        document.fonts.load('500 24px "Caveat"'),
        document.fonts.load('400 24px "Bebas Neue"'),
      ]);
      await document.fonts.ready;

      const loadImage = (src) =>
        new Promise((resolve) => {
          const img = new Image();
          img.crossOrigin = "anonymous";
          img.onload = () => resolve(img);
          img.onerror = () => resolve(null);
          img.src = src;
        });

      const [logoDark, logoLight, logoMarkDark] = await Promise.all([
        loadImage("/logo-dark.png"),
        loadImage("/logo-light.png"),
        loadImage("/logo-mark-dark.png"),
      ]);

      const sharedCanvas = document.createElement("canvas");
      const imageCache = new Map();

      window.__renderTemplatePreview = async (presetId) => {
        const preset = framePresetsMod.getCameraFramePreset(presetId);
        if (!preset) throw new Error(`Unknown preset: ${presetId}`);

        const baseRecipe = filmStocksMod.createDefaultRecipe("aster-400", false);
        const noirRecipe = filmStocksMod.createDefaultRecipe("noir-800", false);
        const rawPhotos = framePresetsMod.createFramePreviewPhotos(preset.id, baseRecipe);
        const photos = rawPhotos.map((p) =>
          p.originalDataUrl.includes("concrete-passage")
            ? { ...p, recipe: { ...noirRecipe, dateStamp: false } }
            : p,
        );

        const defaults = framePresetsMod.getDefaultTextFields(preset.id);
        const titleFont =
          preset.id === "polaroid-script"
            ? "handwritten"
            : preset.id === "cinephile"
              ? "condensed"
              : "instrument-italic";

        const { width, height } = await posterComposerMod.renderComposedPieceToCanvas(
          sharedCanvas,
          {
            layout: preset.id,
            aspect: preset.aspect,
            title: defaults.title,
            subtitle: defaults.subtitle,
            textFields: Object.keys(defaults.textFields).length ? defaults.textFields : undefined,
            showTitle: true,
            titleFont,
            paperTone: preset.defaultTone,
            showCredits: true,
            highRes: false,
            photos,
            logoDark,
            logoLight,
            logoMarkDark,
          },
          { scale: 0.34, imageCache },
        );

        if (!width || !height) {
          throw new Error(`Zero-dimension render for ${preset.id}`);
        }
        const dataUrl = sharedCanvas.toDataURL("image/jpeg", 0.82);
        return { width, height, dataUrl };
      };

      return framePresetsMod.CAMERA_FRAME_PRESETS.map((p) => p.id);
    });

    const filterIds = process.argv.slice(2);
    const targetIds = filterIds.length ? presetIds.filter((id) => filterIds.includes(id)) : presetIds;
    console.log(`[generate-template-previews] Rendering ${targetIds.length} templates at scale 0.34...`);
    let totalBytes = 0;

    for (let i = 0; i < targetIds.length; i++) {
      const id = targetIds[i];
      const { width, height, dataUrl } = await page.evaluate(
        (presetId) => window.__renderTemplatePreview(presetId),
        id,
      );
      const base64 = dataUrl.replace(/^data:image\/jpeg;base64,/, "");
      const buf = Buffer.from(base64, "base64");
      const outPath = path.join(outputDir, `${id}.jpg`);
      await fs.writeFile(outPath, buf);
      totalBytes += buf.byteLength;
      console.log(
        `  [${String(i + 1).padStart(2, "0")}/${targetIds.length}] ${id}.jpg (${width}x${height}, ${(buf.byteLength / 1024).toFixed(1)} KB)`,
      );
    }

    console.log(
      `[generate-template-previews] Done! Wrote ${presetIds.length} JPEGs (${(totalBytes / 1024).toFixed(1)} KB / ${(totalBytes / (1024 * 1024)).toFixed(2)} MB total) to public/template-previews/.`,
    );
  } finally {
    if (browser) await browser.close().catch(() => {});
    await viteServer.close().catch(() => {});
  }
}

main().catch((err) => {
  console.error("[generate-template-previews] FAILED:", err);
  process.exitCode = 1;
});
