import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const SOURCE_LOGO = path.join(ROOT, "public", "logo-dark.png");
const BG_OBSIDIAN = { r: 11, g: 11, b: 12 }; // #0B0B0C near-black
const BONE_RGB = [246, 245, 242]; // #F6F5F2 warm bone

async function extractCleanArtwork(sourcePath) {
  const { data, info } = await sharp(sourcePath)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const out = Buffer.alloc(info.width * info.height * 4);
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    // Smooth ramp cuts studio vignette noise (<85) cleanly while preserving anti-aliased edges
    const alpha = Math.max(0, Math.min(255, Math.round(((luma - 85) / 100) * 255)));
    out[i] = BONE_RGB[0];
    out[i + 1] = BONE_RGB[1];
    out[i + 2] = BONE_RGB[2];
    out[i + 3] = alpha;
  }

  return sharp(out, {
    raw: { width: info.width, height: info.height, channels: 4 },
  })
    .trim()
    .png()
    .toBuffer();
}

async function writeOpaqueObsidianComposite(artworkBuffer, canvasSize, scaleRatio, destPath) {
  const meta = await sharp(artworkBuffer).metadata();
  const aspect = (meta.width || 1) / (meta.height || 1);
  const targetH = Math.round(canvasSize * scaleRatio);
  const targetW = Math.round(targetH * aspect);

  const resizedArtwork = await sharp(artworkBuffer)
    .resize(targetW, targetH, { fit: "inside" })
    .toBuffer();

  fs.mkdirSync(path.dirname(destPath), { recursive: true });

  await sharp({
    create: {
      width: canvasSize,
      height: canvasSize,
      channels: 3,
      background: BG_OBSIDIAN,
    },
  })
    .composite([{ input: resizedArtwork, gravity: "center" }])
    .flatten({ background: BG_OBSIDIAN })
    .removeAlpha()
    .png({ compressionLevel: 9 })
    .toFile(destPath);
}

async function generateIcons() {
  if (!fs.existsSync(SOURCE_LOGO)) {
    throw new Error(`Master logo not found at ${SOURCE_LOGO}`);
  }

  console.log(`Extracting clean vector-like bone artwork from ${SOURCE_LOGO}...`);
  const artworkBuffer = await extractCleanArtwork(SOURCE_LOGO);
  const artMeta = await sharp(artworkBuffer).metadata();
  console.log(`Trimmed artwork bounds: ${artMeta.width}x${artMeta.height}`);

  // 1. iOS AppIcon (1024x1024 RGB 24bpp, zero alpha per Apple HIG)
  const appIconDir = path.join(ROOT, "ios", "App", "App", "Assets.xcassets", "AppIcon.appiconset");
  const appIconPath = path.join(appIconDir, "AppIcon-512@2x.png");
  await writeOpaqueObsidianComposite(artworkBuffer, 1024, 0.72, appIconPath);

  fs.writeFileSync(
    path.join(appIconDir, "Contents.json"),
    JSON.stringify(
      {
        images: [
          {
            filename: "AppIcon-512@2x.png",
            idiom: "universal",
            platform: "ios",
            size: "1024x1024",
          },
        ],
        info: {
          author: "xcode",
          version: 1,
        },
      },
      null,
      2,
    ) + "\n",
  );

  // Verify PNG header is strictly 1024x1024 colorType === 2 (RGB 24bpp without alpha)
  const pngBuf = fs.readFileSync(appIconPath);
  const w = pngBuf.readUInt32BE(16);
  const h = pngBuf.readUInt32BE(20);
  const colorType = pngBuf.readUInt8(25);
  console.log(`Verified AppIcon: ${w}x${h}, colorType=${colorType} (${(pngBuf.length / 1024).toFixed(1)} KB)`);
  if (w !== 1024 || h !== 1024 || colorType !== 2) {
    throw new Error(`Invalid AppIcon format: ${w}x${h} colorType=${colorType}`);
  }

  // 2. Minimalist iOS Splash screens (2732x2732 opaque #0B0B0C with centered mark)
  const splashDir = path.join(ROOT, "ios", "App", "App", "Assets.xcassets", "Splash.imageset");
  const splashFiles = ["splash-2732x2732.png", "splash-2732x2732-1.png", "splash-2732x2732-2.png"];
  const primarySplash = path.join(splashDir, splashFiles[0]);
  await writeOpaqueObsidianComposite(artworkBuffer, 2732, 0.17, primarySplash);
  for (const name of splashFiles.slice(1)) {
    fs.copyFileSync(primarySplash, path.join(splashDir, name));
  }
  fs.writeFileSync(
    path.join(splashDir, "Contents.json"),
    JSON.stringify(
      {
        images: [
          { idiom: "universal", filename: "splash-2732x2732-2.png", scale: "1x" },
          { idiom: "universal", filename: "splash-2732x2732-1.png", scale: "2x" },
          { idiom: "universal", filename: "splash-2732x2732.png", scale: "3x" },
        ],
        info: { author: "xcode", version: 1 },
      },
      null,
      2,
    ) + "\n",
  );
  console.log(`Generated iOS Splash screens (${splashFiles.length} files, 2732x2732)`);

  // 3. Lightweight Web / Apple Touch icons in public/
  const publicDir = path.join(ROOT, "public");
  await sharp(appIconPath).resize(180, 180).png({ compressionLevel: 9 }).toFile(path.join(publicDir, "apple-touch-icon.png"));
  await sharp(appIconPath).resize(192, 192).png({ compressionLevel: 9 }).toFile(path.join(publicDir, "icon-192.png"));
  await sharp(appIconPath).resize(512, 512).png({ compressionLevel: 9 }).toFile(path.join(publicDir, "icon-512.png"));
  console.log("Generated public/apple-touch-icon.png, icon-192.png, icon-512.png");
}

generateIcons().catch((err) => {
  console.error("Failed generating iOS icons:", err);
  process.exit(1);
});
