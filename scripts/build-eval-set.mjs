#!/usr/bin/env node
/**
 * Builds the neutral RAW evaluation photo set in test-assets/eval/*.jpg.
 * Downloads missing Bayer RAW files into .cache/eval-raw/ (gitignored),
 * decodes them with dcraw (camera white balance, sRGB, no creative grading),
 * and writes max-1600px JPEG q92 outputs.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dcraw from "dcraw";
import sharp from "sharp";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CACHE_DIR = path.join(ROOT, ".cache", "eval-raw");
const OUT_DIR = path.join(ROOT, "test-assets", "eval");

export const SOURCES = [
  {
    name: "01-iphone-xs-dusk",
    rawFile: "IMG_1105.dng",
    url: "https://raw.pixls.us/data/Apple/iPhone%20XS/IMG_1105.dng",
    author: "raw.pixls.us contributor",
    license: "CC0 1.0 Public Domain",
    scene: "Dusk architecture and ivy foliage (Apple iPhone XS DNG)",
  },
  {
    name: "02-pixel7pro",
    rawFile: "PXL_20221204_063131635.dng",
    url: "https://raw.pixls.us/data/Google/Pixel%207%20Pro/PXL_20221204_063131635.dng",
    author: "raw.pixls.us contributor",
    license: "CC0 1.0 Public Domain",
    scene: "Daylight succulents and slate wall (Google Pixel 7 Pro DNG)",
  },
  {
    name: "04-s23ultra",
    rawFile: "20230817_120455.dng",
    url: "https://raw.pixls.us/data/Samsung/Galaxy%20S23%20Ultra/20230817_120455.dng",
    author: "raw.pixls.us contributor",
    license: "CC0 1.0 Public Domain",
    scene: "Sunlit woodland foliage canopy (Samsung Galaxy S23 Ultra DNG)",
  },
  {
    name: "05-canon-5d3",
    rawFile: "5G4A9394.CR2",
    url: "https://raw.pixls.us/data/Canon/EOS%205D%20Mark%20III/5G4A9394.CR2",
    author: "raw.pixls.us contributor",
    license: "CC0 1.0 Public Domain",
    scene: "Warm tungsten interior with chrome reflections (Canon EOS 5D Mark III CR2)",
  },
  {
    name: "07-nikon-d750",
    rawFile: "compressed_12_bit.NEF",
    url: "https://raw.pixls.us/data/Nikon/D750/compressed_12_bit.NEF",
    author: "raw.pixls.us contributor",
    license: "CC0 1.0 Public Domain",
    scene: "Deep red fabric and metallic brass still life (Nikon D750 NEF)",
  },
  {
    name: "08-sony-a7m2-daylight",
    rawFile: "SONY_ILCE-7M2_daylight.arw",
    url: "https://raw.pixls.us/data/Sony/ILCE-7M2/SONY%20ILCE-7M2%20daylight.arw",
    author: "raw.pixls.us contributor",
    license: "CC0 1.0 Public Domain",
    scene: "Daylight ColorChecker Passport on textured black bag and snow (Sony ILCE-7M2 ARW)",
  },
  {
    name: "10-portrait-summer",
    rawFile: "playraw_14077_DSC5565.ARW",
    url: "https://discuss.pixls.us/uploads/short-url/d3JuA2OONxBY9ssM104GkbfZzmJ.ARW",
    originPage: "https://discuss.pixls.us/t/summer-portrait/14077",
    author: "fwolny (discuss.pixls.us)",
    license: "CC BY-SA 4.0",
    scene: "Backlit outdoor summer portrait in hat shade (Sony ARW)",
  },
  {
    name: "11-portrait-street",
    rawFile: "playraw_12020_MG_4335.CR2",
    url: "https://d2x313g9lpht1q.cloudfront.net/original/3X/b/7/b77c1f67d767f0a288a4e8f9e06fb4f72de26e29.CR2",
    originPage: "https://discuss.pixls.us/t/play-raw-street-scene-challenge/12020",
    author: "Gustavo Adolfo / gadolf (discuss.pixls.us)",
    license: "CC BY-SA 4.0",
    scene: "Candid daylight street portrait with trees and stone stairs (Canon CR2)",
  },
  {
    name: "13-night-reflections",
    rawFile: "playraw_27416_5D3_0004.CR2",
    url: "https://discuss.pixls.us/uploads/short-url/gsSNsNkVpFw31QuEUWQ2gggUIFP.CR2",
    originPage: "https://discuss.pixls.us/t/colourful-night-shot-with-reflections/27416",
    author: "ilia3101 (discuss.pixls.us)",
    license: "CC BY-SA 4.0",
    scene: "Colorful wet-street night scene with neon reflections (Canon 5D III CR2)",
  },
];

function downloadFile(url, dest) {
  return new Promise((resolve, reject) => {
    const tmp = `${dest}.part`;
    const curlBin = process.platform === "win32" ? "curl.exe" : "curl";
    const child = spawn(curlBin, ["-sSL", "--fail", "--retry", "3", "--retry-delay", "2", "-o", tmp, url], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (d) => { stderr += d.toString(); });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        try { fs.unlinkSync(tmp); } catch {}
        reject(new Error(`curl exit ${code} for ${url}: ${stderr.trim()}`));
        return;
      }
      fs.renameSync(tmp, dest);
      resolve();
    });
  });
}

async function runPool(items, concurrency, fn) {
  const results = [];
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const i = idx++;
      try {
        results[i] = { ok: true, value: await fn(items[i]) };
      } catch (err) {
        results[i] = { ok: false, error: err, item: items[i] };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

async function main() {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  console.log(`Downloading missing RAWs to ${CACHE_DIR}...`);
  const dlResults = await runPool(SOURCES, 4, async (src) => {
    const rawPath = path.join(CACHE_DIR, src.rawFile);
    if (fs.existsSync(rawPath) && fs.statSync(rawPath).size > 100_000) {
      console.log(`  [cached] ${src.rawFile} (${(fs.statSync(rawPath).size / 1e6).toFixed(1)} MB)`);
      return rawPath;
    }
    const t0 = Date.now();
    await downloadFile(src.url, rawPath);
    const mb = (fs.statSync(rawPath).size / 1e6).toFixed(1);
    console.log(`  [downloaded] ${src.rawFile} (${mb} MB in ${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    return rawPath;
  });

  for (let i = 0; i < SOURCES.length; i++) {
    const src = SOURCES[i];
    const dl = dlResults[i];
    if (!dl.ok) {
      console.error(`  [DOWNLOAD FAILED] ${src.name}: ${dl.error.message}`);
      continue;
    }
    const outPath = path.join(OUT_DIR, `${src.name}.jpg`);
    if (fs.existsSync(outPath) && fs.statSync(outPath).size > 20_000) {
      console.log(`  [exists] ${src.name}.jpg`);
      continue;
    }
    const t0 = Date.now();
    try {
      const rawBuf = fs.readFileSync(dl.value);
      const tiff = dcraw(rawBuf, {
        useCameraWhiteBalance: true,
        setOutputColorSpace: 1,
        exportAsTiff: true,
      });
      if (!tiff || tiff.length < 1000) {
        throw new Error(`dcraw produced empty output (${tiff ? tiff.length : 0} bytes)`);
      }
      const meta = await sharp(Buffer.from(tiff))
        .rotate()
        .resize(1600, 1600, { fit: "inside" })
        .jpeg({ quality: 92 })
        .toFile(outPath);
      console.log(
        `  [decoded] ${src.name}.jpg (${meta.width}x${meta.height}, ${(meta.size / 1024).toFixed(0)} KB in ${((Date.now() - t0) / 1000).toFixed(1)}s)`,
      );
    } catch (err) {
      console.error(`  [DECODE FAILED] ${src.name}: ${err.message}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
