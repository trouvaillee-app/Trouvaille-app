import type {
  ComposeLayout,
  PhotoCropOffset,
  PosterAspect,
  PosterTitleFont,
  RollPhotoItem,
  TemplatePaperTone,
} from "@/types";
import { formatFilmDateStamp, loadSubjectMaskImage, renderFilmFrameToCanvas } from "./filmEngine";
import { getCanvas2DContext } from "./shaders/glContext";
import { computeAnalogMotionFrame } from "./videoExposure";
import { getFilmStock } from "./filmStocks";
import { getRecipeLookName } from "./cameraLooks";
import {
  CALENDAR_RECAP_CURATED_CELLS,
  getArchive365Slots,
  getCalendarRecapGrid,
  getCameraFramePreset,
  getCircleDumpGrid,
  getComposedSlotRects,
  getContactSheetLayout,
  getFilmDiaryCardRect,
  getInstantCardRect,
  getPaperHex,
  getPinboardCardRects,
  getMagazineSpreadRects,
  getPolaroidStackFrontCard,
  getPosterRatio,
  getPresetPhotoBounds,
  getScrapbookCards,
  getSonderCardRect,
  getSpecimenCardRect,
  getSwatchCardRect,
  getTapedPolaroidCard,
  getTwinInstantCards,
  getVinylSleeveCard,
  isDarkPaper,
  parseCalendarRecapMonth,
} from "./framePresets";
import { extractPhotoPalette, extractPhotoSwatches, type PhotoPalette } from "./colorExtract";
import { renderViralTemplate, type ViralTemplateHelpers } from "./posterComposerViral";

function loadImage(src: string, cache?: Map<string, HTMLImageElement>): Promise<HTMLImageElement> {
  const cached = cache?.get(src);
  if (cached && cached.complete && cached.naturalWidth > 0) {
    return Promise.resolve(cached);
  }
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (/^(?:https?:|trouvaille-cam:)/i.test(src)) {
      img.crossOrigin = "anonymous";
    }
    img.onload = async () => {
      if (typeof img.decode === "function") {
        await img.decode().catch(() => undefined);
      }
      if (img.naturalWidth === 0) {
        reject(new Error("Decoded image has zero width"));
        return;
      }
      cache?.set(src, img);
      resolve(img);
    };
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

let logoMarkDarkPromise: Promise<HTMLImageElement | null> | undefined;

function getLogoMarkDark(): Promise<HTMLImageElement | null> {
  if (!logoMarkDarkPromise) {
    logoMarkDarkPromise = loadImage("/logo-mark-dark.png").catch(() => {
      logoMarkDarkPromise = undefined;
      return null;
    });
  }
  return logoMarkDarkPromise;
}

export interface RenderEnv {
  scale: number;
  photoOffsets?: Record<string, PhotoCropOffset>;
  /** Single-pass pre-graded unique video canvases keyed by photo.id */
  gradedVideoFrames?: Map<string, HTMLCanvasElement>;
  /** Optional live video elements keyed by photo.id (lazily graded once per frame) */
  videoElements?: Map<string, HTMLVideoElement>;
  /** Pooled per-slot cropped video canvases keyed by `${photo.id}|${targetW}x${targetH}` */
  slotCanvasPool?: Map<string, HTMLCanvasElement>;
  /** Cached extracted palettes keyed by `${photo.id}|${recipeKey}` */
  paletteCache?: Map<string, PhotoPalette>;
  /** Cached extracted swatches keyed by `${photo.id}|${recipeKey}|${count}` */
  swatchesCache?: Map<string, string[]>;
  /** Pooled small blur canvas for drawSoftBackdrop */
  softBackdropCanvas?: HTMLCanvasElement;
  /** Cached feathered aperture mask for viewfinder */
  viewfinderMaskCache?: { key: string; canvas: HTMLCanvasElement };
  /** Pooled photo layer canvas for viewfinder */
  viewfinderPhotoLayer?: HTMLCanvasElement;
  /** Cached static mat canvas for knockout-poster */
  knockoutMatCache?: { key: string; canvas: HTMLCanvasElement };
  /** Monotonic frame index for animated film grain & Super-8 weave/flicker */
  frameIndex?: number;
  /** Optional decoded HTMLImageElement cache for zero-await repeat frames */
  imageCache?: Map<string, HTMLImageElement>;
  /** Losslessly pre-rotated landscape photo canvases (avoids double-JPEG re-compression) */
  preRotatedSources?: Map<string, HTMLCanvasElement>;
  /** Losslessly pre-rotated landscape subject mask canvases */
  preRotatedMasks?: Map<string, HTMLCanvasElement>;
}

export function alignEvenDimension(value: number): number {
  return Math.max(2, 2 * Math.round(value / 2));
}

export function computeComposedDimensions(
  layout: ComposeLayout,
  aspect: PosterAspect,
  targetWidth = 1080,
): { width: number; height: number; effectiveAspect: PosterAspect } {
  const framePreset = getCameraFramePreset(layout);
  const effectiveAspect = framePreset?.fixedAspect ? framePreset.aspect : aspect;
  const width = alignEvenDimension(targetWidth);
  const height = alignEvenDimension(width / getPosterRatio(effectiveAspect));
  return { width, height, effectiveAspect };
}

const TILE_CACHE_MAX = 36;
const SLOT_POOL_MAX = 48;
const PALETTE_CACHE_MAX = 32;
const tileCache = new Map<string, HTMLCanvasElement>();
const sharedSlotCanvasPool = new Map<string, HTMLCanvasElement>();
const modulePaletteCache = new Map<string, PhotoPalette>();
const moduleSwatchesCache = new Map<string, string[]>();
let sharedSoftBackdropCanvas: HTMLCanvasElement | undefined;
let sharedViewfinderMaskCache: { key: string; canvas: HTMLCanvasElement } | undefined;
let sharedViewfinderPhotoLayer: HTMLCanvasElement | undefined;
let sharedKnockoutMatCache: { key: string; canvas: HTMLCanvasElement } | undefined;
let lightPaperPatternCanvas: HTMLCanvasElement | undefined;
let darkPaperPatternCanvas: HTMLCanvasElement | undefined;

function getRecipePaletteKey(photo: RollPhotoItem): string {
  const r = photo.recipe;
  return [
    r.stock,
    r.base ?? "",
    r.mood ?? "",
    r.tone ?? "",
    r.light,
    r.color,
    r.fade,
    r.temp ?? 50,
    r.tint ?? 50,
    r.contrast ?? 50,
    r.highlights ?? 50,
    r.shadows ?? 50,
    r.vibrance ?? 0,
    r.lookIntensity ?? 100,
    r.customLutName ?? "",
  ].join(":");
}

function getCachedPhotoPalette(
  photo: RollPhotoItem,
  tile: HTMLCanvasElement,
  env: RenderEnv,
): PhotoPalette {
  const cache = env.paletteCache ?? modulePaletteCache;
  const key = `${photo.id}|${getRecipePaletteKey(photo)}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const palette = extractPhotoPalette(tile);
  cache.set(key, palette);
  if (!env.paletteCache && cache.size > PALETTE_CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  return palette;
}

function getCachedPhotoSwatches(
  photo: RollPhotoItem,
  tile: HTMLCanvasElement,
  count: number,
  env: RenderEnv,
): string[] {
  const cache = env.swatchesCache ?? moduleSwatchesCache;
  const key = `${photo.id}|${getRecipePaletteKey(photo)}|${count}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const swatches = extractPhotoSwatches(tile, count);
  cache.set(key, swatches);
  if (!env.swatchesCache && cache.size > PALETTE_CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  return swatches;
}

export function gradeVideoSourceToCanvas(
  dest: HTMLCanvasElement,
  source: HTMLVideoElement | HTMLCanvasElement,
  photo: RollPhotoItem,
  maxEdge: number,
  frameIndex = 0,
): HTMLCanvasElement {
  const srcW = "videoWidth" in source && source.videoWidth > 0 ? source.videoWidth : (source.width || 720);
  const srcH = "videoHeight" in source && source.videoHeight > 0 ? source.videoHeight : (source.height || 960);
  const scale = Math.min(1, maxEdge / Math.max(srcW, srcH));
  const outW = alignEvenDimension(srcW * scale);
  const outH = alignEvenDimension(srcH * scale);
  const motion = computeAnalogMotionFrame(
    frameIndex,
    false,
    Boolean(photo.videoMeta?.shutterFlicker),
  );
  // Map shared videoExposure flickerDelta (~+-0.024) smoothly onto recipe light for 1:1 parity
  const flickerLightDelta = motion.flickerDelta * 55;
  const effectiveRecipe = Math.abs(flickerLightDelta) > 0.001
    ? { ...photo.recipe, light: Math.max(0, Math.min(100, photo.recipe.light + flickerLightDelta)) }
    : photo.recipe;
  renderFilmFrameToCanvas(dest, source, effectiveRecipe, {
    targetWidth: outW,
    targetHeight: outH,
    originalResolution: true,
    seed: (photo.recipe.opticsSeed ?? 73) + frameIndex * 17,
    dateText: formatFilmDateStamp(photo.createdAt, photo.recipe.dateStyle),
  });
  luminanceRegionCache.delete(dest);
  return dest;
}

function getPaperGrainCanvas(dark: boolean): HTMLCanvasElement {
  const existing = dark ? darkPaperPatternCanvas : lightPaperPatternCanvas;
  if (existing) return existing;
  const tile = document.createElement("canvas");
  tile.width = 256;
  tile.height = 256;
  const tctx = tile.getContext("2d");
  if (tctx) {
    let seed = dark ? 9187 : 4242;
    const rng = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < 640; i++) {
      const x = rng() * 256;
      const y = rng() * 256;
      const w = 0.8 + rng() * 1.4;
      tctx.fillStyle = dark
        ? `rgba(255,255,255,${0.012 + rng() * 0.018})`
        : `rgba(34,28,20,${0.014 + rng() * 0.022})`;
      tctx.fillRect(x, y, w, w);
    }
  }
  if (dark) darkPaperPatternCanvas = tile;
  else lightPaperPatternCanvas = tile;
  return tile;
}

function canvasSize(ctx: CanvasRenderingContext2D, scale: number) {
  const s = scale || 1;
  return { width: Math.round(ctx.canvas.width / s), height: Math.round(ctx.canvas.height / s) };
}

function drawSoftBackdrop(
  ctx: CanvasRenderingContext2D,
  tile: HTMLCanvasElement,
  W: number,
  H: number,
  darkenAlpha = 0.36,
  env?: RenderEnv,
) {
  const blurCanvas = env?.softBackdropCanvas ?? (sharedSoftBackdropCanvas ??= document.createElement("canvas"));
  if (env && !env.softBackdropCanvas) env.softBackdropCanvas = blurCanvas;
  const bw = 48;
  const bh = Math.max(32, Math.round((48 * H) / Math.max(1, W)));
  if (blurCanvas.width !== bw) blurCanvas.width = bw;
  if (blurCanvas.height !== bh) blurCanvas.height = bh;
  const bctx = blurCanvas.getContext("2d");
  if (bctx) {
    bctx.imageSmoothingEnabled = true;
    bctx.imageSmoothingQuality = "high";
    bctx.clearRect(0, 0, bw, bh);
    bctx.drawImage(tile, 0, 0, bw, bh);
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(blurCanvas, -24, -24, W + 48, H + 48);
    ctx.restore();
  } else {
    ctx.drawImage(tile, 0, 0, W, H);
  }
  if (darkenAlpha > 0) {
    ctx.fillStyle = `rgba(10, 10, 12, ${darkenAlpha})`;
    ctx.fillRect(0, 0, W, H);
  }
}

async function renderDevelopedTile(
  photo: RollPhotoItem,
  width: number,
  height: number,
  env: RenderEnv,
): Promise<HTMLCanvasElement> {
  const s = env.scale || 1;
  const targetW = Math.max(1, Math.round(width * s));
  const targetH = Math.max(1, Math.round(height * s));
  const offset = env.photoOffsets?.[photo.id];

  // Single-pass unique video path: reuse pre-graded video canvas & pool slot crops (zero GC per tick)
  let gradedVideo = env.gradedVideoFrames?.get(photo.id);
  if (!gradedVideo && env.videoElements?.has(photo.id)) {
    const videoEl = env.videoElements.get(photo.id)!;
    if (videoEl.readyState >= 2 && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
      env.gradedVideoFrames ??= new Map();
      const poolKey = `__graded__|${photo.id}`;
      const pool = env.slotCanvasPool ?? sharedSlotCanvasPool;
      let dest = pool.get(poolKey);
      if (!dest) {
        dest = document.createElement("canvas");
        pool.set(poolKey, dest);
      }
      const maxEdge = Math.max(720, Math.round(1080 * s));
      gradedVideo = gradeVideoSourceToCanvas(dest, videoEl, photo, maxEdge, env.frameIndex ?? 0);
      env.gradedVideoFrames.set(photo.id, gradedVideo);
    }
  }

  if (gradedVideo) {
    const srcW = gradedVideo.width || width;
    const srcH = gradedVideo.height || height;
    const weave = Boolean(photo.videoMeta?.gateWeave);
    const hasOffset = Boolean(offset && (offset.x !== 0 || offset.y !== 0 || offset.zoom > 1.01));
    if (!hasOffset && !weave && srcW === targetW && srcH === targetH) {
      return gradedVideo;
    }

    const pool = env.slotCanvasPool ?? sharedSlotCanvasPool;
    const poolKey = `${photo.id}|${targetW}x${targetH}`;
    let slotCanvas = pool.get(poolKey);
    if (!slotCanvas) {
      slotCanvas = document.createElement("canvas");
      pool.set(poolKey, slotCanvas);
      if (pool.size > SLOT_POOL_MAX) {
        const oldest = pool.keys().next().value;
        if (oldest) {
          const evicted = pool.get(oldest);
          if (evicted) {
            evicted.width = 0;
            evicted.height = 0;
          }
          pool.delete(oldest);
        }
      }
    }
    if (slotCanvas.width !== targetW) slotCanvas.width = targetW;
    if (slotCanvas.height !== targetH) slotCanvas.height = targetH;
    luminanceRegionCache.delete(slotCanvas);
    const sctx = getCanvas2DContext(slotCanvas, { preferP3: true });
    if (sctx) {
      const dstRatio = targetW / targetH;
      const srcRatio = srcW / srcH;
      const baseCropW = srcRatio > dstRatio ? srcH * dstRatio : srcW;
      const baseCropH = srcRatio > dstRatio ? srcH : srcW / dstRatio;
      const baseZoom = Math.max(1, Math.min(2.5, offset?.zoom || 1));
      const zoom = weave ? Math.max(1.016, baseZoom) : baseZoom;
      const cropW = baseCropW / zoom;
      const cropH = baseCropH / zoom;
      const maxShiftX = Math.max(0, (srcW - cropW) / 2);
      const maxShiftY = Math.max(0, (srcH - cropH) / 2);
      const fi = env.frameIndex ?? 0;
      const motion = computeAnalogMotionFrame(fi, weave, false);
      const weaveX = weave ? Math.max(-maxShiftX, Math.min(maxShiftX, motion.dxNorm * srcW)) : 0;
      const weaveY = weave ? Math.max(-maxShiftY, Math.min(maxShiftY, motion.dyNorm * srcH)) : 0;
      const sx = Math.max(0, Math.min(srcW - cropW, (srcW - cropW) / 2 + Math.max(-1, Math.min(1, offset?.x ?? 0)) * maxShiftX + weaveX));
      const sy = Math.max(0, Math.min(srcH - cropH, (srcH - cropH) / 2 + Math.max(-1, Math.min(1, offset?.y ?? 0)) * maxShiftY + weaveY));
      sctx.save();
      sctx.imageSmoothingEnabled = true;
      sctx.imageSmoothingQuality = "high";
      sctx.clearRect(0, 0, targetW, targetH);
      if (motion.rotRad) {
        sctx.translate(targetW * 0.5, targetH * 0.5);
        sctx.rotate(motion.rotRad);
        sctx.scale(1.016, 1.016);
        sctx.drawImage(gradedVideo, sx, sy, cropW, cropH, -targetW * 0.5, -targetH * 0.5, targetW, targetH);
      } else {
        sctx.drawImage(gradedVideo, sx, sy, cropW, cropH, 0, 0, targetW, targetH);
      }
      sctx.restore();
    }
    return slotCanvas;
  }

  const preRotated = env.preRotatedSources?.get(photo.id);
  const preRotatedMask = env.preRotatedMasks?.get(photo.id);
  const rotTag = preRotated ? `rot:${preRotated.width}x${preRotated.height}` : "rot0";
  const srcRaw = photo.originalDataUrl ?? "";
  const srcSig = `${srcRaw.length}:${srcRaw.slice(0, 24)}:${srcRaw.slice(-24)}`;
  const cacheKey = `${photo.id}|${srcSig}|${rotTag}|${photo.subjectMaskDataUrl ? "m1" : "m0"}|${targetW}x${targetH}|${JSON.stringify(offset ?? null)}|${JSON.stringify(photo.recipe)}`;
  const hit = tileCache.get(cacheKey);
  if (hit && hit.width === targetW && hit.height === targetH) {
    tileCache.delete(cacheKey);
    tileCache.set(cacheKey, hit);
    return hit;
  }

  const canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = targetH;
  const [img, loadedMask] = await Promise.all([
    preRotated ? Promise.resolve(preRotated) : loadImage(photo.originalDataUrl, env.imageCache),
    preRotatedMask ? Promise.resolve(preRotatedMask) : loadSubjectMaskImage(photo.subjectMaskDataUrl),
  ]);
  let source: HTMLImageElement | HTMLCanvasElement = img;
  let maskSource: HTMLImageElement | HTMLCanvasElement | undefined = loadedMask;
  if (offset && (offset.x !== 0 || offset.y !== 0 || offset.zoom > 1.01)) {
    const srcW = img instanceof HTMLImageElement ? (img.naturalWidth || width) : (img.width || width);
    const srcH = img instanceof HTMLImageElement ? (img.naturalHeight || height) : (img.height || height);
    const dstRatio = width / height;
    const srcRatio = srcW / srcH;
    const baseCropW = srcRatio > dstRatio ? srcH * dstRatio : srcW;
    const baseCropH = srcRatio > dstRatio ? srcH : srcW / dstRatio;
    const zoom = Math.max(1, Math.min(2.5, offset.zoom || 1));
    const cropW = baseCropW / zoom;
    const cropH = baseCropH / zoom;
    const maxShiftX = Math.max(0, (srcW - cropW) / 2);
    const maxShiftY = Math.max(0, (srcH - cropH) / 2);
    const sx = (srcW - cropW) / 2 + Math.max(-1, Math.min(1, offset.x)) * maxShiftX;
    const sy = (srcH - cropH) / 2 + Math.max(-1, Math.min(1, offset.y)) * maxShiftY;
    const cropped = document.createElement("canvas");
    cropped.width = canvas.width;
    cropped.height = canvas.height;
    const cctx = getCanvas2DContext(cropped, { preferP3: true });
    if (cctx) {
      cctx.drawImage(img, sx, sy, cropW, cropH, 0, 0, cropped.width, cropped.height);
      source = cropped;
    }
    const maskW = loadedMask instanceof HTMLImageElement ? loadedMask.naturalWidth : (loadedMask?.width ?? 0);
    const maskH = loadedMask instanceof HTMLImageElement ? loadedMask.naturalHeight : (loadedMask?.height ?? 0);
    if (loadedMask && maskW > 0 && maskH > 0) {
      const mCropped = document.createElement("canvas");
      mCropped.width = Math.max(32, Math.round(canvas.width * 0.25));
      mCropped.height = Math.max(32, Math.round(canvas.height * 0.25));
      const mctx = mCropped.getContext("2d");
      if (mctx) {
        mctx.drawImage(
          loadedMask,
          (sx / srcW) * maskW,
          (sy / srcH) * maskH,
          (cropW / srcW) * maskW,
          (cropH / srcH) * maskH,
          0,
          0,
          mCropped.width,
          mCropped.height,
        );
        maskSource = mCropped;
      }
    }
  }
  renderFilmFrameToCanvas(canvas, source, photo.recipe, {
    targetWidth: canvas.width,
    targetHeight: canvas.height,
    originalResolution: true,
    dateText: formatFilmDateStamp(photo.createdAt, photo.recipe.dateStyle),
    subjectMask: maskSource,
  });
  const sourceReady = !(img instanceof HTMLImageElement && img.naturalWidth === 0);
  if (sourceReady && canvas.width > 0 && canvas.height > 0) {
    tileCache.set(cacheKey, canvas);
    if (tileCache.size > TILE_CACHE_MAX) {
      const oldest = tileCache.keys().next().value;
      if (oldest) {
        const evicted = tileCache.get(oldest);
        if (evicted) {
          evicted.width = 0;
          evicted.height = 0;
        }
        tileCache.delete(oldest);
      }
    }
  }
  return canvas;
}

function drawCreditMark(
  ctx: CanvasRenderingContext2D,
  centerX: number,
  baselineY: number,
  text: string,
  color: string,
  logoImg?: HTMLImageElement | null,
): void {
  if (!text.trim()) return;
  ctx.save();
  ctx.font = '600 20px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  const tracked = text.split("").join("\u200A");
  ctx.fillText(tracked, centerX, baselineY, centerX * 1.8);

  if (logoImg && logoImg.naturalWidth > 0) {
    const size = 24;
    ctx.globalAlpha = 0.72;
    ctx.drawImage(logoImg, centerX - size / 2, baselineY - 46, size, size);
  }
  ctx.restore();
}

export interface ComposeRenderOptions {
  layout: ComposeLayout;
  aspect: PosterAspect;
  title: string;
  subtitle?: string;
  textFields?: Record<string, string>;
  showTitle?: boolean;
  authorHandle?: string;
  titleFont: PosterTitleFont;
  paperTone?: TemplatePaperTone;
  showCredits?: boolean;
  photoOffsets?: Record<string, PhotoCropOffset>;
  highRes?: boolean;
  photos: RollPhotoItem[];
  logoDark?: HTMLImageElement | null;
  logoLight?: HTMLImageElement | null;
  logoMarkDark?: HTMLImageElement | null;
}

function getTitleFontCss(titleFont: PosterTitleFont, size: number): string {
  if (titleFont === "handwritten") return `400 ${Math.round(size * 1.12)}px "Caveat", "Bradley Hand", "Noteworthy", cursive`;
  if (titleFont === "condensed") return `400 ${Math.round(size * 1.16)}px "Bebas Neue", "Avenir Next Condensed", "Arial Narrow", sans-serif`;
  if (titleFont === "mono") return `500 ${Math.round(size * 0.56)}px ui-monospace, "SF Mono", Menlo, monospace`;
  if (titleFont === "instrument-italic") return `italic 400 ${size}px "Instrument Serif", "New York", Georgia, serif`;
  return `400 ${Math.round(size * 0.91)}px "New York", Georgia, serif`;
}

function getFieldText(options: ComposeRenderOptions, id: string): string {
  if (options.showTitle === false) return "";
  if (id === "title") return options.title.trim();
  if (id === "subtitle") return (options.subtitle ?? "").trim();
  return (options.textFields?.[id] ?? "").trim();
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 6,
): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const out: string[] = [];
  for (const para of trimmed.split(/\r?\n/)) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (!words.length) {
      if (out.length < maxLines) out.push("");
      continue;
    }
    let current = words[0];
    for (let i = 1; i < words.length; i++) {
      const test = `${current} ${words[i]}`;
      if (ctx.measureText(test).width <= maxWidth) {
        current = test;
      } else {
        out.push(current);
        current = words[i];
        if (out.length >= maxLines) break;
      }
    }
    if (out.length < maxLines) out.push(current);
    if (out.length >= maxLines) break;
  }
  return out.slice(0, maxLines);
}

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines = 4,
  align: CanvasTextAlign = "left",
): number {
  const visible = wrapTextLines(ctx, text, maxWidth, maxLines);
  if (!visible.length) return 0;
  ctx.textAlign = align;
  for (let i = 0; i < visible.length; i++) {
    ctx.fillText(visible[i], x, y + i * lineHeight, maxWidth);
  }
  return visible.length;
}

function drawTrackedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  trackPx: number,
  align: "left" | "center" | "right" = "left",
  maxWidth?: number,
) {
  const chars = Array.from(text);
  if (!chars.length) return;
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const rawW = widths.reduce((a, b) => a + b, 0);
  let gap = trackPx;
  if (maxWidth && chars.length > 1 && rawW + gap * (chars.length - 1) > maxWidth) {
    gap = Math.max(0, (maxWidth - rawW) / (chars.length - 1));
  }
  const totalW = rawW + gap * Math.max(0, chars.length - 1);
  let cursor = align === "center" ? x - totalW / 2 : align === "right" ? x - totalW : x;
  ctx.textAlign = "left";
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], cursor, y);
    cursor += widths[i] + gap;
  }
}

function drawJustifiedLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  width: number,
) {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length <= 1) {
    ctx.textAlign = "left";
    ctx.fillText(text.trim(), x, y, width);
    return;
  }
  const widths = words.map((w) => ctx.measureText(w).width);
  const totalWordsW = widths.reduce((a, b) => a + b, 0);
  if (totalWordsW >= width) {
    ctx.textAlign = "left";
    ctx.fillText(words.join(" "), x, y, width);
    return;
  }
  const gap = (width - totalWordsW) / (words.length - 1);
  let cursor = x;
  ctx.textAlign = "left";
  for (let i = 0; i < words.length; i++) {
    ctx.fillText(words[i], cursor, y);
    cursor += widths[i] + gap;
  }
}

function drawCompactBarcode(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
) {
  const pattern = [
    2, 1, 1, 2, 3, 1, 1, 2, 1, 1, 2, 2, 1, 3, 1, 1, 2, 1,
    1, 1, 2, 1, 3, 1, 2, 1, 1, 2, 2, 1, 1, 3, 1, 1, 2,
  ];
  const unitW = w / pattern.reduce((a, b) => a + b, 0);
  ctx.fillStyle = color;
  let bx = x;
  for (let i = 0; i < pattern.length; i++) {
    const bw = pattern[i] * unitW;
    if (i % 2 === 0) ctx.fillRect(bx, y, Math.max(1, bw), h);
    bx += bw;
  }
}

/**
 * Vintage folded-lithograph paper texture & multi-axis fold creases with scuffed ridge wear
 * and pinched fold intersections.
 */
function drawPaperFoldCreases(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  vFracs: readonly number[],
  hFracs: readonly number[],
  linenAlpha = 0.08,
) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();

  // Subtle vertical linen weave fibers across the lithograph print
  let seed = 41923;
  const rng = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  ctx.lineWidth = 1;
  for (let i = 0; i < 160; i++) {
    const lx = x + rng() * w;
    ctx.strokeStyle = i % 2 === 0
      ? `rgba(255, 252, 245, ${linenAlpha * (0.45 + rng() * 0.7)})`
      : `rgba(20, 22, 26, ${linenAlpha * 0.45 * rng()})`;
    ctx.beginPath();
    ctx.moveTo(lx, y);
    ctx.lineTo(lx + (rng() - 0.5) * 4, y + h);
    ctx.stroke();
  }

  // Subtle directional panel shading across folded quadrants
  const xs = [x, ...vFracs.map((f) => x + w * f), x + w];
  const ys = [y, ...hFracs.map((f) => y + h * f), y + h];
  for (let r = 0; r < ys.length - 1; r++) {
    for (let c = 0; c < xs.length - 1; c++) {
      const px0 = xs[c];
      const py0 = ys[r];
      const pw = xs[c + 1] - px0;
      const ph = ys[r + 1] - py0;
      const g = ctx.createLinearGradient(px0, py0, px0 + pw, py0 + ph);
      if ((r + c) % 2 === 0) {
        g.addColorStop(0, "rgba(255, 252, 246, 0.055)");
        g.addColorStop(1, "rgba(12, 16, 22, 0.045)");
      } else {
        g.addColorStop(0, "rgba(12, 16, 22, 0.04)");
        g.addColorStop(1, "rgba(255, 252, 246, 0.045)");
      }
      ctx.fillStyle = g;
      ctx.fillRect(px0, py0, pw + 1, ph + 1);
    }
  }

  // Vertical creases (soft valley shadow + scuffed pale paper ridge)
  for (const vf of vFracs) {
    const vx = Math.round(x + w * vf);
    const sh = ctx.createLinearGradient(vx - 18, 0, vx + 18, 0);
    sh.addColorStop(0, "rgba(10, 14, 20, 0)");
    sh.addColorStop(0.38, "rgba(10, 14, 20, 0.16)");
    sh.addColorStop(0.5, "rgba(248, 245, 238, 0.58)");
    sh.addColorStop(0.57, "rgba(248, 245, 238, 0.24)");
    sh.addColorStop(1, "rgba(248, 245, 238, 0)");
    ctx.fillStyle = sh;
    ctx.fillRect(vx - 18, y, 36, h);

    // Organic worn ink-break scuff ticks along the fold ridge
    ctx.strokeStyle = "rgba(250, 247, 240, 0.52)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(vx, y);
    for (let sy = y; sy <= y + h; sy += 24) {
      ctx.lineTo(vx + (rng() - 0.5) * 2.2, sy);
    }
    ctx.stroke();
  }

  // Horizontal creases
  for (const hf of hFracs) {
    const hy = Math.round(y + h * hf);
    const sh = ctx.createLinearGradient(0, hy - 14, 0, hy + 16);
    sh.addColorStop(0, "rgba(10, 14, 20, 0)");
    sh.addColorStop(0.4, "rgba(10, 14, 20, 0.16)");
    sh.addColorStop(0.52, "rgba(248, 245, 238, 0.54)");
    sh.addColorStop(0.62, "rgba(248, 245, 238, 0.2)");
    sh.addColorStop(1, "rgba(248, 245, 238, 0)");
    ctx.fillStyle = sh;
    ctx.fillRect(x, hy - 14, w, 30);

    ctx.strokeStyle = "rgba(250, 247, 240, 0.46)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x, hy);
    for (let sx = x; sx <= x + w; sx += 24) {
      ctx.lineTo(sx, hy + (rng() - 0.5) * 2.0);
    }
    ctx.stroke();
  }

  // Scuffed star-pinched fold intersections
  for (const vf of vFracs) {
    for (const hf of hFracs) {
      const ix = Math.round(x + w * vf);
      const iy = Math.round(y + h * hf);
      const pinch = ctx.createRadialGradient(ix, iy, 1, ix, iy, 22);
      pinch.addColorStop(0, "rgba(255, 253, 248, 0.68)");
      pinch.addColorStop(0.35, "rgba(245, 241, 234, 0.24)");
      pinch.addColorStop(1, "rgba(245, 241, 234, 0)");
      ctx.fillStyle = pinch;
      ctx.beginPath();
      ctx.arc(ix, iy, 22, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  paintPaperMicroTexture(ctx, x + w, y + h, false, false);
  ctx.restore();
}

/**
 * Translucent rice-paper washi masking tape with seeded torn deckled ends and subtle fibers.
 */
function drawWashiTape(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  w: number,
  h: number,
  angleRad: number,
  seedInit = 7331,
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angleRad);

  let seed = seedInit;
  const rng = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const traceTornTape = () => {
    const hw = w / 2;
    const hh = h / 2;
    const steps = 9;
    ctx.beginPath();
    ctx.moveTo(-hw + (rng() - 0.5) * 6, -hh);
    ctx.lineTo(hw + (rng() - 0.5) * 6, -hh);
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      ctx.lineTo(hw + (rng() - 0.5) * 9, -hh + t * h);
    }
    ctx.lineTo(hw + (rng() - 0.5) * 6, hh);
    ctx.lineTo(-hw + (rng() - 0.5) * 6, hh);
    for (let i = steps - 1; i >= 1; i--) {
      const t = i / steps;
      ctx.lineTo(-hw + (rng() - 0.5) * 9, -hh + t * h);
    }
    ctx.closePath();
  };

  // Subtle shadow beneath translucent tape
  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.26)";
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 3;
  ctx.fillStyle = "rgba(244, 240, 232, 0.56)";
  traceTornTape();
  ctx.fill();
  ctx.restore();

  // Clip fibrous rice-paper micro-texture inside the tape silhouette
  ctx.save();
  traceTornTape();
  ctx.clip();
  const grad = ctx.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2);
  grad.addColorStop(0, "rgba(255, 253, 249, 0.34)");
  grad.addColorStop(0.5, "rgba(238, 233, 222, 0.14)");
  grad.addColorStop(1, "rgba(255, 252, 246, 0.28)");
  ctx.fillStyle = grad;
  ctx.fillRect(-w / 2 - 10, -h / 2 - 4, w + 20, h + 8);

  ctx.lineWidth = 1;
  for (let i = 0; i < 36; i++) {
    const fx = (rng() - 0.5) * w;
    const fy = (rng() - 0.5) * h;
    const flen = 8 + rng() * 18;
    const fa = (rng() - 0.5) * 0.6;
    ctx.strokeStyle = i % 2 === 0 ? "rgba(255, 255, 255, 0.28)" : "rgba(180, 172, 158, 0.18)";
    ctx.beginPath();
    ctx.moveTo(fx, fy);
    ctx.lineTo(fx + Math.cos(fa) * flen, fy + Math.sin(fa) * flen);
    ctx.stroke();
  }
  ctx.restore();

  // Faint edge catchlight
  ctx.strokeStyle = "rgba(255, 255, 255, 0.24)";
  ctx.lineWidth = 1;
  traceTornTape();
  ctx.stroke();
  ctx.restore();
}

/**
 * Miniature matte-black foldback binder clip with wire handles (scrapbook-dump accent).
 */
function drawMiniBulldogClip(
  ctx: CanvasRenderingContext2D,
  cx: number,
  topY: number,
  width: number,
) {
  const bodyH = Math.round(width * 0.54);
  const wireH = Math.round(width * 0.62);
  ctx.save();
  ctx.translate(cx, topY);

  // Back & front brushed silver wire handles
  ctx.save();
  ctx.strokeStyle = "#cfd4dc";
  ctx.lineWidth = Math.max(2.6, width * 0.055);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.shadowColor = "rgba(0,0,0,0.34)";
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 3;
  ctx.beginPath();
  ctx.moveTo(-width * 0.24, 2);
  ctx.lineTo(-width * 0.34, -wireH * 0.72);
  ctx.arc(0, -wireH * 0.72, width * 0.34, Math.PI, 0, false);
  ctx.lineTo(width * 0.24, 2);
  ctx.stroke();
  ctx.restore();

  // Matte-black triangular foldback body with metallic specular lip
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.42)";
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 5;
  const bodyGrad = ctx.createLinearGradient(-width / 2, 0, width / 2, bodyH);
  bodyGrad.addColorStop(0, "#2f3136");
  bodyGrad.addColorStop(0.5, "#191a1d");
  bodyGrad.addColorStop(1, "#0d0e10");
  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.roundRect(-width / 2, -2, width, bodyH, 4);
  ctx.fill();
  ctx.restore();

  // Subtle metallic highlight across bottom clamp lip
  ctx.fillStyle = "rgba(255, 255, 255, 0.22)";
  ctx.fillRect(-width / 2 + 4, bodyH - 6, width - 8, 2);
  ctx.restore();
}

/**
 * Circular clipped photo token with soft ambient shadow and crisp hairline ring.
 */
function drawCirclePhotoToken(
  ctx: CanvasRenderingContext2D,
  tile: HTMLCanvasElement,
  cx: number,
  cy: number,
  radius: number,
  ringColor = "rgba(255, 252, 246, 0.88)",
  ringWidth = 1.6,
) {
  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.42)";
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 4;
  ctx.fillStyle = "#141312";
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.clip();
  ctx.drawImage(tile, cx - radius, cy - radius, radius * 2, radius * 2);
  ctx.restore();

  if (ringWidth > 0) {
    ctx.save();
    ctx.strokeStyle = ringColor;
    ctx.lineWidth = ringWidth;
    ctx.beginPath();
    ctx.arc(cx, cy, radius - ringWidth * 0.4, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
}

/**
 * Original perforated vintage postage stamp accent (zero third-party trademarks).
 */
function drawVintagePostageStamp(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  w: number,
  h: number,
  angle: number,
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);

  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.34)";
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 4;
  ctx.fillStyle = "#f4f1e8";
  ctx.fillRect(-w / 2, -h / 2, w, h);
  ctx.restore();

  // Inner indigo-slate mountain illustration
  const pad = Math.round(w * 0.1);
  const iw = w - pad * 2;
  const ih = h - pad * 2;
  const skyGrad = ctx.createLinearGradient(0, -ih / 2, 0, ih / 2);
  skyGrad.addColorStop(0, "#cfd7e6");
  skyGrad.addColorStop(0.55, "#7e8fb5");
  skyGrad.addColorStop(1, "#35446b");
  ctx.fillStyle = skyGrad;
  ctx.fillRect(-iw / 2, -ih / 2, iw, ih);

  // Stylized mountain silhouette
  ctx.fillStyle = "#263356";
  ctx.beginPath();
  ctx.moveTo(-iw / 2, ih / 2);
  ctx.lineTo(-iw * 0.14, -ih * 0.08);
  ctx.lineTo(iw * 0.16, ih * 0.14);
  ctx.lineTo(iw * 0.36, -ih * 0.02);
  ctx.lineTo(iw / 2, ih / 2);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = "rgba(255, 252, 246, 0.92)";
  ctx.font = `700 ${Math.max(12, Math.round(w * 0.18))}px ui-monospace, Menlo, monospace`;
  ctx.textAlign = "right";
  ctx.fillText("20", iw / 2 - 4, ih / 2 - 6);
  ctx.textAlign = "left";
  ctx.font = `600 ${Math.max(8, Math.round(w * 0.095))}px ui-monospace, Menlo, monospace`;
  ctx.fillText("POST", -iw / 2 + 4, -ih / 2 + Math.round(w * 0.14));

  // Subtle dashed perforation dots along the 4 edges
  ctx.strokeStyle = "rgba(30, 28, 24, 0.24)";
  ctx.lineWidth = 1.5;
  ctx.setLineDash([2, 4]);
  ctx.strokeRect(-w / 2 + 1, -h / 2 + 1, w - 2, h - 2);
  ctx.setLineDash([]);
  ctx.restore();
}

/**
 * Original minimalist studio darkroom receipt slip (zero third-party trademarks).
 */
function drawMiniStudioReceipt(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  angle: number,
) {
  ctx.save();
  ctx.translate(x + w / 2, y + h / 2);
  ctx.rotate(angle);
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.32)";
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 5;
  ctx.fillStyle = "#f7f5f0";
  ctx.fillRect(-w / 2, -h / 2, w, h);
  ctx.restore();

  const pad = Math.round(w * 0.11);
  ctx.fillStyle = "#1c1b19";
  ctx.textAlign = "center";
  ctx.font = `700 ${Math.max(11, Math.round(w * 0.12))}px ui-monospace, Menlo, monospace`;
  ctx.fillText("ATELIER LAB", 0, -h / 2 + pad + 12, w - pad * 2);

  ctx.fillStyle = "rgba(28, 27, 25, 0.22)";
  ctx.fillRect(-w / 2 + pad, -h / 2 + pad + 20, w - pad * 2, 1);

  ctx.fillStyle = "rgba(28, 27, 25, 0.72)";
  ctx.textAlign = "left";
  ctx.font = `500 ${Math.max(8, Math.round(w * 0.082))}px ui-monospace, Menlo, monospace`;
  const lines = ["35MM DEV     01", "SCAN 16B     OK", "ROLL NO.     24"];
  lines.forEach((line, idx) => {
    ctx.fillText(line, -w / 2 + pad, -h / 2 + pad + 38 + idx * 16, w - pad * 2);
  });

  drawCompactBarcode(ctx, -w / 2 + pad, h / 2 - pad - 24, w - pad * 2, 22, "#1c1b19");
  ctx.restore();
}

/**
 * Crisp white-backed album sleeve barcode with monospaced catalog digits.
 */
function drawVinylBarcodeBox(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  digits = "049047 026018",
) {
  ctx.save();
  ctx.fillStyle = "#f6f5f1";
  ctx.fillRect(x, y, w, h);
  const padX = Math.round(w * 0.08);
  const padTop = Math.round(h * 0.1);
  const barH = Math.round(h * 0.68);
  drawCompactBarcode(ctx, x + padX, y + padTop, w - padX * 2, barH, "#121213");
  ctx.fillStyle = "#121213";
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.font = `500 ${Math.max(10, Math.round(h * 0.17))}px ui-monospace, "SF Mono", Menlo, monospace`;
  ctx.fillText(digits, x + w / 2, y + h - Math.max(3, Math.round(h * 0.05)), w - padX);
  ctx.restore();
}

let luminanceProbeCanvas: HTMLCanvasElement | undefined;
const luminanceRegionCache = new WeakMap<HTMLCanvasElement, Map<string, number>>();

/**
 * Estimates normalized [0..1] luminance in a sub-rectangle of a tile (safe fallback in jsdom).
 */
function sampleRegionLuminance(
  tile: HTMLCanvasElement,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
): number {
  const key = `${tile.width}x${tile.height}|${Math.round(rx * 100)},${Math.round(ry * 100)},${Math.round(rw * 100)},${Math.round(rh * 100)}`;
  let tileMap = luminanceRegionCache.get(tile);
  const cached = tileMap?.get(key);
  if (cached !== undefined) return cached;
  try {
    if (!luminanceProbeCanvas) {
      luminanceProbeCanvas = document.createElement("canvas");
      luminanceProbeCanvas.width = 12;
      luminanceProbeCanvas.height = 12;
    }
    const pctx = luminanceProbeCanvas.getContext("2d", { willReadFrequently: true });
    if (!pctx) return 0.5;
    pctx.clearRect(0, 0, 12, 12);
    pctx.drawImage(
      tile,
      Math.max(0, Math.floor(tile.width * rx)),
      Math.max(0, Math.floor(tile.height * ry)),
      Math.max(1, Math.floor(tile.width * rw)),
      Math.max(1, Math.floor(tile.height * rh)),
      0,
      0,
      12,
      12,
    );
    const data = pctx.getImageData(0, 0, 12, 12).data;
    let sum = 0;
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0) continue;
      sum += (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
      count += 1;
    }
    const lum = count > 0 ? sum / count : 0.5;
    if (!tileMap) {
      tileMap = new Map();
      luminanceRegionCache.set(tile, tileMap);
    }
    if (tileMap.size > 16) tileMap.clear();
    tileMap.set(key, lum);
    return lum;
  } catch {
    return 0.5;
  }
}

function getPaperColor(tone: TemplatePaperTone): string {
  return getPaperHex(tone);
}

function getInstantCardColor(tone: TemplatePaperTone): string {
  switch (tone) {
    case "ivory": return "#f3ede2";
    case "royal-blue": return "#16357d";
    case "sage": return "#e4ebe1";
    case "burgundy": return "#4a151b";
    case "black":
    case "obsidian": return "#141416";
    default: return "#fbfaf7";
  }
}

/**
 * Subtle archival cotton-rag micro-texture so light gallery paper frames
 * feel tactile rather than flat digital fills. Pure jet-black (#000000) stays crisp.
 */
function paintPaperMicroTexture(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  dark: boolean,
  pureBlack = false,
) {
  if (pureBlack) return;
  ctx.save();
  const pattern = ctx.createPattern(getPaperGrainCanvas(dark), "repeat");
  if (pattern) {
    ctx.fillStyle = pattern;
    ctx.fillRect(0, 0, W, H);
  }
  ctx.restore();
}

/**
 * Draws a physically realistic instant film card (Instax Mini / Polaroid 600) with
 * two-layer contact+ambient shadow, satin sheen, clipped paper grain, and recessed emulsion window.
 */
function drawInstantCardSurface(
  ctx: CanvasRenderingContext2D,
  cardX: number,
  cardY: number,
  cardW: number,
  cardH: number,
  radius: number,
  tone: TemplatePaperTone,
  canvasW: number,
  canvasH: number,
) {
  const darkCard = isDarkPaper(tone);
  const fill = getInstantCardColor(tone);

  // Layer 1: soft ambient lift shadow
  ctx.save();
  ctx.shadowColor = darkCard ? "rgba(0,0,0,0.34)" : "rgba(0,0,0,0.44)";
  ctx.shadowBlur = 46;
  ctx.shadowOffsetY = 18;
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.roundRect(cardX, cardY, cardW, cardH, radius);
  ctx.fill();
  ctx.restore();

  // Layer 2: tight contact shadow
  ctx.save();
  ctx.shadowColor = darkCard ? "rgba(0,0,0,0.28)" : "rgba(0,0,0,0.26)";
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 4;
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.roundRect(cardX, cardY, cardW, cardH, radius);
  ctx.fill();
  ctx.restore();

  // Satin sheen gradient + clipped tactile paper micro-grain + edge catchlight
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(cardX, cardY, cardW, cardH, radius);
  ctx.clip();

  const sheen = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + cardH);
  if (darkCard) {
    sheen.addColorStop(0, "rgba(255,255,255,0.065)");
    sheen.addColorStop(0.48, "rgba(255,255,255,0.015)");
    sheen.addColorStop(1, "rgba(0,0,0,0.16)");
  } else {
    sheen.addColorStop(0, "rgba(255,255,255,0.38)");
    sheen.addColorStop(0.5, "rgba(255,255,255,0.04)");
    sheen.addColorStop(1, "rgba(38,30,20,0.06)");
  }
  ctx.fillStyle = sheen;
  ctx.fillRect(cardX, cardY, cardW, cardH);

  paintPaperMicroTexture(ctx, canvasW, canvasH, darkCard, false);

  // Crisp hairline perimeter lip
  ctx.strokeStyle = darkCard ? "rgba(255,255,255,0.12)" : "rgba(26,22,16,0.09)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(cardX + 1, cardY + 1, cardW - 2, cardH - 2, Math.max(1, radius - 1));
  ctx.stroke();

  // Subtle top bevel catchlight
  ctx.strokeStyle = darkCard ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.65)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cardX + radius, cardY + 1.5);
  ctx.lineTo(cardX + cardW - radius, cardY + 1.5);
  ctx.stroke();
  ctx.restore();
}

function drawInstantEmulsionWindow(
  ctx: CanvasRenderingContext2D,
  tile: HTMLCanvasElement,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  darkCard: boolean,
) {
  // Subtle recessed dark emulsion border
  ctx.save();
  ctx.fillStyle = "#080809";
  ctx.beginPath();
  ctx.roundRect(x - 1.5, y - 1.5, w + 3, h + 3, radius + 1);
  ctx.fill();
  ctx.restore();

  // Clipped photograph + subtle top/left debossed shadow inside the laminated aperture
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.clip();
  ctx.drawImage(tile, x, y, w, h);

  const topShadow = ctx.createLinearGradient(0, y, 0, y + 11);
  topShadow.addColorStop(0, "rgba(0,0,0,0.34)");
  topShadow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = topShadow;
  ctx.fillRect(x, y, w, 11);

  const leftShadow = ctx.createLinearGradient(x, 0, x + 9, 0);
  leftShadow.addColorStop(0, "rgba(0,0,0,0.24)");
  leftShadow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = leftShadow;
  ctx.fillRect(x, y, 9, h);
  ctx.restore();

  // Delicate bottom-right catchlight along the recessed card cut
  ctx.save();
  ctx.strokeStyle = darkCard ? "rgba(255,255,255,0.12)" : "rgba(255,255,255,0.55)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x + w + 1, y + radius);
  ctx.lineTo(x + w + 1, y + h + 1);
  ctx.lineTo(x + radius, y + h + 1);
  ctx.stroke();
  ctx.restore();
}

function drawRecessedPhoto(
  ctx: CanvasRenderingContext2D,
  tile: HTMLCanvasElement,
  x: number,
  y: number,
  w: number,
  h: number,
  radius = 0,
  darkBg = false,
) {
  ctx.save();
  ctx.shadowColor = darkBg ? "rgba(0,0,0,0.48)" : "rgba(24,20,14,0.14)";
  ctx.shadowBlur = darkBg ? 18 : 10;
  ctx.shadowOffsetY = darkBg ? 6 : 3;
  ctx.fillStyle = darkBg ? "#0a0a0b" : "#dcd6ca";
  if (radius > 0) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fill();
  } else {
    ctx.fillRect(x, y, w, h);
  }
  ctx.restore();

  ctx.save();
  if (radius > 0) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.clip();
  }
  ctx.drawImage(tile, x, y, w, h);
  // Hairline recessed print edge
  ctx.strokeStyle = darkBg ? "rgba(255,255,255,0.08)" : "rgba(24,20,14,0.08)";
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  ctx.restore();
}

function drawFrameTitle(
  ctx: CanvasRenderingContext2D, { title, titleFont }: ComposeRenderOptions,
  baseline: number, width: number, color: string, scale: number,
) {
  if (!title.trim()) return;
  ctx.fillStyle = color;
  ctx.font = getTitleFontCss(titleFont, 64);
  ctx.textAlign = "center";
  const text = titleFont === "mono" ? title.trim().toUpperCase() : title.trim();
  ctx.fillText(text, canvasSize(ctx, scale).width / 2, baseline, width * .91);
}

async function drawFolio(
  ctx: CanvasRenderingContext2D, options: ComposeRenderOptions, creditsText: string, env: RenderEnv,
) {
  const { width: W, height: H } = canvasSize(ctx, env.scale);
  const margin = 84;
  const gap = 15;
  const width = Math.floor((W - margin * 2 - gap * 2) / 3);
  const height = Math.round(width / .75);
  const top = Math.round((H - height) / 2) - 30;
  const offsets = [36, 0, 72];
  for (const [index, photo] of options.photos.slice(0, 3).entries()) {
    const x = margin + index * (width + gap);
    const y = top + offsets[index];
    const tile = await renderDevelopedTile(photo, width, height, env);
    ctx.drawImage(tile, x, y, width, height);
    ctx.textAlign = "left";
    ctx.fillStyle = "#736756";
    ctx.font = "500 15px ui-monospace, Menlo, monospace";
    ctx.fillText(String(index + 1).padStart(2, "0"), x, y + height + 30);
  }
  drawFrameTitle(ctx, options, top - 66, W - margin * 2, "#27231e", env.scale);
  drawCreditMark(ctx, W / 2, H - 120, creditsText, "#4c463e");
}

async function drawInterlude(
  ctx: CanvasRenderingContext2D, options: ComposeRenderOptions, creditsText: string, env: RenderEnv,
) {
  // 9:16 editorial story canvas with 1 wide 3:2 photo, generous negative space, and a fine register line
  const { width: W, height: H } = canvasSize(ctx, env.scale);
  const photo = options.photos[0];
  const margin = 96;
  const imgW = W - margin * 2;
  const imgH = Math.round(imgW / 1.5);
  const top = Math.round(H * 0.31);
  const tile = await renderDevelopedTile(photo, imgW, imgH, env);
  ctx.drawImage(tile, margin, top, imgW, imgH);

  // Subtle archival corner register marks & hairline rule
  const ruleY = top + imgH + 64;
  ctx.fillStyle = "rgba(44, 38, 30, 0.22)";
  ctx.fillRect(margin, ruleY, imgW, 1.5);
  ctx.fillStyle = "rgba(130, 134, 142, 0.72)";
  ctx.fillRect(margin, ruleY - 1, 34, 3.5);

  ctx.fillStyle = "#6c6254";
  ctx.font = "500 16px ui-monospace, Menlo, monospace";
  ctx.textAlign = "right";
  ctx.fillText(`NO. ${String(photo.frameNumber ?? 1).padStart(2, "0")}`, margin + imgW, ruleY + 34);

  if (options.title.trim()) {
    ctx.fillStyle = "#241f19";
    ctx.textAlign = "left";
    ctx.font = options.titleFont === "instrument-italic"
      ? 'italic 400 60px "Instrument Serif", Georgia, serif'
      : "400 54px Georgia, serif";
    ctx.fillText(options.title.trim(), margin, ruleY + 96, imgW * 0.92);
  }

  drawCreditMark(ctx, W / 2, H - 118, creditsText, "#5a5247");
}

async function drawMonograph(
  ctx: CanvasRenderingContext2D, options: ComposeRenderOptions, creditsText: string, dark: boolean, env: RenderEnv,
) {
  // Asymmetric pure-white gallery monograph: wide clean left column with 2-line rotated -90deg italic serif poetry,
  // right ~65% column with 3 full-bleed photos flush top/right/bottom in short-tall-short rhythm (zero divider / zero numbers)
  const { width: W, height: H } = canvasSize(ctx, env.scale);
  const slots = getComposedSlotRects("monograph", options.aspect);
  const leftColW = Math.round(W * slots[0].x);
  const fg = dark ? "#f4efe6" : "#1c1a17";
  const creditColor = dark ? "rgba(244, 239, 230, 0.56)" : "#5e5850";

  // Ensure crisp clean left gallery surface when pure white paper is active
  if (!dark && (options.paperTone === undefined || options.paperTone === "white")) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, W, H);
  }

  for (const [index, slot] of slots.entries()) {
    const photo = options.photos[index] ?? options.photos[options.photos.length - 1];
    const x = Math.round(W * slot.x);
    const y = index === 0 ? 0 : Math.round(H * slot.y);
    const w = W - x;
    const h = index === slots.length - 1 ? H - y : Math.round(H * slot.h);
    const tile = await renderDevelopedTile(photo, w, h, env);
    ctx.drawImage(tile, x, y, w, h);
  }

  const poetry = getFieldText(options, "title");
  if (poetry) {
    ctx.save();
    const useItalicSerif = options.titleFont === "instrument-italic";
    const maxSpan = Math.round(H * 0.66);
    let fontSize = Math.max(30, Math.min(48, Math.round(H * 0.0255)));
    const buildFont = (sz: number) =>
      useItalicSerif
        ? `italic 400 ${sz}px "Instrument Serif", "New York", Georgia, serif`
        : getTitleFontCss(options.titleFont, sz);

    const wrapPoetry = (sz: number): string[] => {
      ctx.font = buildFont(sz);
      const paragraphs = poetry.split(/\r?\n/);
      const out: string[] = [];
      for (const para of paragraphs) {
        const words = para.trim().split(/\s+/).filter(Boolean);
        if (words.length === 0) continue;
        let current = words[0];
        for (let i = 1; i < words.length; i++) {
          const test = `${current} ${words[i]}`;
          if (ctx.measureText(test).width <= maxSpan) {
            current = test;
          } else {
            out.push(current);
            current = words[i];
            if (out.length >= 3) break;
          }
        }
        if (out.length < 3) out.push(current);
        if (out.length >= 3) break;
      }
      return out.slice(0, 3);
    };

    let lines = wrapPoetry(fontSize);
    // Keep 2-line poetic rhythm balanced if user text wrapped gently onto a 3rd line at default size
    if (lines.length > 2 && !poetry.includes("\n\n")) {
      const compactSize = Math.max(28, Math.round(fontSize * 0.86));
      const compactLines = wrapPoetry(compactSize);
      if (compactLines.length <= 2) {
        fontSize = compactSize;
        lines = compactLines;
      } else {
        ctx.font = buildFont(fontSize);
      }
    }

    ctx.font = buildFont(fontSize);
    let widest = 0;
    for (const line of lines) {
      widest = Math.max(widest, ctx.measureText(line).width);
    }
    if (widest > maxSpan) {
      fontSize = Math.max(24, Math.floor((fontSize * maxSpan) / widest));
      ctx.font = buildFont(fontSize);
      widest = 0;
      for (const line of lines) {
        widest = Math.max(widest, ctx.measureText(line).width);
      }
    }

    const lineGap = Math.round(fontSize * 1.42);
    const centerX = Math.round(leftColW * 0.61);
    const centerY = Math.round(H * 0.5);
    const startX = -Math.round(widest / 2);
    const firstLineY = -((lines.length - 1) * lineGap) / 2;

    ctx.translate(centerX, centerY);
    ctx.rotate(-Math.PI / 2);
    ctx.fillStyle = fg;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], startX, firstLineY + i * lineGap, maxSpan);
    }
    ctx.restore();
  }

  drawCreditMark(ctx, Math.round(leftColW * 0.5), H - 30, creditsText, creditColor);
}

async function drawProof(
  ctx: CanvasRenderingContext2D, options: ComposeRenderOptions, creditsText: string, env: RenderEnv,
) {
  // Archival 2x2 gallery proof sheet on warm museum paper
  const { width: W, height: H } = canvasSize(ctx, env.scale);
  const marginX = 96;
  const headerY = 128;
  const gapX = 34;
  const gapY = 58;
  const footerSpace = 150;
  const gridTop = 198;
  const cellW = Math.floor((W - marginX * 2 - gapX) / 2);
  const maxCellH = Math.floor((H - gridTop - footerSpace - gapY) / 2);
  const cellH = Math.min(maxCellH, Math.round(cellW / 0.75));
  const actualGridW = cellW * 2 + gapX;
  const startX = Math.round((W - actualGridW) / 2);

  // Minimal archival header
  ctx.fillStyle = "#26211b";
  ctx.textAlign = "left";
  ctx.font = options.titleFont === "instrument-italic"
    ? 'italic 400 50px "Instrument Serif", Georgia, serif'
    : "400 44px Georgia, serif";
  ctx.fillText(options.title.trim(), startX, headerY, actualGridW * 0.72);

  ctx.fillStyle = "#7a6f5e";
  ctx.textAlign = "right";
  ctx.font = "500 16px ui-monospace, Menlo, monospace";
  ctx.fillText("PROOF · 04", startX + actualGridW, headerY - 8);

  ctx.fillStyle = "rgba(38, 33, 27, 0.16)";
  ctx.fillRect(startX, headerY + 24, actualGridW, 1);

  for (const [index, photo] of options.photos.slice(0, 4).entries()) {
    const col = index % 2;
    const row = Math.floor(index / 2);
    const x = startX + col * (cellW + gapX);
    const y = gridTop + row * (cellH + gapY);

    ctx.fillStyle = "#7a6f5e";
    ctx.textAlign = "left";
    ctx.font = "500 15px ui-monospace, Menlo, monospace";
    ctx.fillText(String(index + 1).padStart(2, "0"), x, y - 10);

    const tile = await renderDevelopedTile(photo, cellW, cellH, env);
    ctx.drawImage(tile, x, y, cellW, cellH);
  }

  drawCreditMark(ctx, W / 2, H - 72, creditsText, "#4c463e");
}

async function drawTriptychPress(
  ctx: CanvasRenderingContext2D, options: ComposeRenderOptions, creditsText: string, dark: boolean, paperBg: string, env: RenderEnv,
) {
  // A24 theatrical split poster: 2 wide stills separated by an airy editorial credit band
  const { width: W, height: H } = canvasSize(ctx, env.scale);
  const bandH = 216;
  const imgH = Math.floor((H - bandH) / 2);
  const topTile = await renderDevelopedTile(options.photos[0], W, imgH, env);
  const botTile = await renderDevelopedTile(options.photos[1], W, imgH, env);
  ctx.drawImage(topTile, 0, 0, W, imgH);
  ctx.drawImage(botTile, 0, imgH + bandH, W, H - (imgH + bandH));

  const bandY = imgH;
  ctx.fillStyle = dark ? "#141311" : paperBg;
  ctx.fillRect(0, bandY, W, bandH);

  // Subtle A24 crimson-amber editorial subtitle row
  const sub = (options.subtitle?.trim() ?? "").toUpperCase();
  ctx.fillStyle = dark ? "#e9b677" : "#b84b36";
  ctx.font = '600 20px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
  ctx.textAlign = "center";
  ctx.fillText(sub.split("").join(" "), W / 2, bandY + 56, W * 0.88);

  if (options.title.trim()) {
    ctx.fillStyle = dark ? "#fff7e9" : "#221e19";
    ctx.font = options.titleFont === "instrument-italic"
      ? 'italic 400 72px "Instrument Serif", Georgia, serif'
      : "400 64px Georgia, serif";
    ctx.fillText(options.title.trim(), W / 2, bandY + 134, W * 0.88);
  }

  drawCreditMark(ctx, W / 2, bandY + 186, creditsText, dark ? "rgba(246,238,224,0.62)" : "#5c544a");
}

async function drawExhibition(
  ctx: CanvasRenderingContext2D, options: ComposeRenderOptions, creditsText: string, dark: boolean, env: RenderEnv,
) {
  // Museum catalog 3-portrait spread on archival paper with corner issue indices
  const { width: W, height: H } = canvasSize(ctx, env.scale);
  const margin = 64;
  const gap = 20;
  const cellW = Math.floor((W - margin * 2 - gap * 2) / 3);
  const cellH = Math.round(cellW / 0.66);
  const top = Math.round((H - cellH) / 2) - 10;

  const fg = dark ? "#f5efe2" : "#241f1a";
  const muted = dark ? "rgba(245,239,226,0.62)" : "#6e6559";

  // Optional archive caption
  ctx.fillStyle = muted;
  ctx.font = "500 20px ui-monospace, Menlo, monospace";
  ctx.textAlign = "center";
  ctx.fillText((options.subtitle?.trim() ?? "").toUpperCase(), W / 2, 96, W * 0.6);

  for (const [index, photo] of options.photos.slice(0, 3).entries()) {
    const x = margin + index * (cellW + gap);
    const tile = await renderDevelopedTile(photo, cellW, cellH, env);
    ctx.drawImage(tile, x, top, cellW, cellH);
  }

  if (options.title.trim()) {
    ctx.fillStyle = fg;
    ctx.textAlign = "center";
    ctx.font = options.titleFont === "instrument-italic"
      ? 'italic 400 62px "Instrument Serif", Georgia, serif'
      : "400 54px Georgia, serif";
    ctx.fillText(options.title.trim(), W / 2, top + cellH + 92, W * 0.84);
  }

  drawCreditMark(ctx, W / 2, H - 72, creditsText, muted);
}

async function drawPoetryStrip(
  ctx: CanvasRenderingContext2D, options: ComposeRenderOptions, creditsText: string, dark: boolean, env: RenderEnv,
) {
  // 9:16 4-frame vertical cinema strip with rounded frames & poetic caption
  const { width: W, height: H } = canvasSize(ctx, env.scale);
  const marginX = 96;
  const gap = 22;
  const headerSpace = 178;
  const footerSpace = 160;
  const imgW = W - marginX * 2;
  const imgH = Math.floor((H - headerSpace - footerSpace - gap * 3) / 4);
  const fg = dark ? "#f7f1e3" : "#231e18";
  const muted = dark ? "rgba(247,241,227,0.6)" : "#6c6358";

  if (options.title.trim()) {
    ctx.fillStyle = fg;
    ctx.textAlign = "center";
    ctx.font = options.titleFont === "instrument-italic"
      ? 'italic 400 58px "Instrument Serif", Georgia, serif'
      : "400 52px Georgia, serif";
    ctx.fillText(options.title.trim(), W / 2, 102, W * 0.84);
  }
  if (options.subtitle?.trim()) {
    ctx.fillStyle = dark ? "#e9b677" : "#8f6232";
    ctx.textAlign = "center";
    ctx.font = 'italic 400 26px "Instrument Serif", Georgia, serif';
    ctx.fillText(options.subtitle.trim(), W / 2, 144, W * 0.84);
  }

  for (const [index, photo] of options.photos.slice(0, 4).entries()) {
    const y = headerSpace + index * (imgH + gap);
    const tile = await renderDevelopedTile(photo, imgW, imgH, env);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(marginX, y, imgW, imgH, 22);
    ctx.clip();
    ctx.drawImage(tile, marginX, y, imgW, imgH);
    ctx.restore();
  }

  drawCreditMark(ctx, W / 2, H - 76, creditsText, muted);
}

const VIRAL_TEMPLATE_HELPERS: ViralTemplateHelpers = {
  canvasSize,
  renderDevelopedTile,
  drawSoftBackdrop,
  paintPaperMicroTexture,
  drawPaperFoldCreases,
  drawInstantCardSurface,
  drawInstantEmulsionWindow,
  drawWashiTape,
  drawRecessedPhoto,
  drawVintagePostageStamp,
  drawCompactBarcode,
  drawCreditMark,
  drawWrappedText,
  drawTrackedText,
  getFieldText,
  getTitleFontCss,
  getPaperColor,
  getInstantCardColor,
  isDarkPaper,
  getCachedPhotoPalette,
  getCachedPhotoSwatches,
  sampleRegionLuminance,
  getComposedSlotRects,
  parseCalendarRecapMonth,
};

async function drawFramePreset(
  ctx: CanvasRenderingContext2D,
  preset: NonNullable<ReturnType<typeof getCameraFramePreset>>,
  options: ComposeRenderOptions,
  creditsText: string,
  env: RenderEnv,
) {
  const { width: W, height: H } = canvasSize(ctx, env.scale);
  const { photos, logoDark, logoLight } = options;
  const resolvedTone: TemplatePaperTone = options.paperTone ?? preset.defaultTone;
  const darkPaper = isDarkPaper(resolvedTone);
  const pureBlack = resolvedTone === "black";
  const neutralBlack = resolvedTone === "black" || resolvedTone === "obsidian";
  const paper = !darkPaper;
  const cinema = preset.id === "cinema";
  const gate = preset.id === "gate";
  const activeSlots = getComposedSlotRects(preset.id, options.aspect, photos.length);

  ctx.fillStyle = getPaperColor(resolvedTone);
  ctx.fillRect(0, 0, W, H);
  if (resolvedTone === "ivory") {
    const shade = ctx.createLinearGradient(0, 0, W, H);
    shade.addColorStop(0, "#fffdf6a8");
    shade.addColorStop(.55, "#fffdf62b");
    shade.addColorStop(1, "#baae943d");
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, W, H);
  } else if (resolvedTone === "burgundy") {
    const shade = ctx.createRadialGradient(W * 0.5, H * 0.44, W * 0.12, W * 0.5, H * 0.5, Math.max(W, H) * 0.72);
    shade.addColorStop(0, "rgba(128, 32, 44, 0.24)");
    shade.addColorStop(1, "rgba(22, 4, 7, 0.34)");
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, W, H);
  } else if (resolvedTone === "royal-blue") {
    const shade = ctx.createRadialGradient(W * 0.5, H * 0.44, W * 0.12, W * 0.5, H * 0.5, Math.max(W, H) * 0.72);
    shade.addColorStop(0, "rgba(42, 92, 206, 0.26)");
    shade.addColorStop(1, "rgba(8, 18, 52, 0.34)");
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, W, H);
  }
  paintPaperMicroTexture(ctx, W, H, darkPaper, pureBlack);

  if (await renderViralTemplate(ctx, preset, options, creditsText, env, VIRAL_TEMPLATE_HELPERS)) {
    return;
  }

  if (preset.id === "sprocket-135") {
    // Authentic 35mm continuous film strip: translucent metallic acetate rebate, high-contrast KS-1870 sprockets,
    // subtle peeking slivers of adjacent frames, and crisp silver-white edge markings
    const slot = activeSlots[0];
    const sx = Math.round(W * slot.x);
    const sy = Math.round(H * slot.y);
    const sw = Math.round(W * slot.w);
    const sh = Math.round(H * slot.h);
    const compact = H < 860;
    const holeW = compact ? 32 : Math.round(W * 0.05);
    const holeH = compact ? 42 : Math.round(W * 0.066);
    const holeGap = compact ? 14 : 20;
    const outerTrack = compact ? 38 : 54;
    const topHoleY = Math.max(outerTrack, sy - holeGap - holeH);
    const botHoleY = Math.min(H - outerTrack - holeH, sy + sh + holeGap);
    const stripTop = Math.max(0, topHoleY - outerTrack);
    const stripBot = Math.min(H, botHoleY + holeH + outerTrack);
    const stripH = stripBot - stripTop;
    const titleColor = !neutralBlack && paper ? "#201e19" : "#f4efe6";
    const creditColor = !neutralBlack && paper ? "#5e574d" : "rgba(244,240,232,0.58)";

    if (neutralBlack) {
      ctx.fillStyle = pureBlack ? "#000000" : "#08080a";
      ctx.fillRect(0, 0, W, H);
    }

    // Translucent dark graphite-acetate film strip body (clearly legible even on pure #000000 black)
    ctx.save();
    if (!neutralBlack) {
      ctx.shadowColor = darkPaper ? "rgba(0,0,0,0.46)" : "rgba(24,20,14,0.24)";
      ctx.shadowBlur = 28;
      ctx.shadowOffsetY = 10;
    }
    const acetateGrad = ctx.createLinearGradient(0, stripTop, 0, stripBot);
    acetateGrad.addColorStop(0, "#17181c");
    acetateGrad.addColorStop(0.08, "#101114");
    acetateGrad.addColorStop(0.22, "#14161a");
    acetateGrad.addColorStop(0.5, "#0d0e11");
    acetateGrad.addColorStop(0.78, "#14161a");
    acetateGrad.addColorStop(0.92, "#101114");
    acetateGrad.addColorStop(1, "#181a1e");
    ctx.fillStyle = acetateGrad;
    ctx.fillRect(0, stripTop, W, stripH);
    ctx.restore();

    // Subtle horizontal specular gloss sheen across the acetate strip
    ctx.save();
    const sheenGrad = ctx.createLinearGradient(0, stripTop, W, stripBot);
    sheenGrad.addColorStop(0, "rgba(255,255,255,0.035)");
    sheenGrad.addColorStop(0.42, "rgba(255,255,255,0.01)");
    sheenGrad.addColorStop(0.68, "rgba(255,255,255,0.045)");
    sheenGrad.addColorStop(1, "rgba(255,255,255,0.015)");
    ctx.fillStyle = sheenGrad;
    ctx.fillRect(0, stripTop, W, stripH);

    // Crisp metallic/translucent acetate outer borders & sprocket guide tracks
    ctx.strokeStyle = "rgba(226, 230, 238, 0.42)";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(0, stripTop + 0.8);
    ctx.lineTo(W, stripTop + 0.8);
    ctx.moveTo(0, stripBot - 0.8);
    ctx.lineTo(W, stripBot - 0.8);
    ctx.stroke();

    ctx.strokeStyle = "rgba(218, 224, 234, 0.22)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, topHoleY - 5);
    ctx.lineTo(W, topHoleY - 5);
    ctx.moveTo(0, topHoleY + holeH + 5);
    ctx.lineTo(W, topHoleY + holeH + 5);
    ctx.moveTo(0, botHoleY - 5);
    ctx.lineTo(W, botHoleY - 5);
    ctx.moveTo(0, botHoleY + holeH + 5);
    ctx.lineTo(W, botHoleY + holeH + 5);
    ctx.stroke();
    ctx.restore();

    const tile = await renderDevelopedTile(photos[0], sw, sh, env);

    // Subtle peeking slivers of adjacent left & right film frames for a true continuous roll feel
    const frameBarW = Math.round(W * 0.038);
    const leftSliverW = sx - frameBarW;
    const rightSliverX = sx + sw + frameBarW;
    const rightSliverW = W - rightSliverX;
    if (leftSliverW > 4) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(-6, sy, leftSliverW + 6, sh, 3);
      ctx.clip();
      const srcSliceW = Math.max(8, Math.round((leftSliverW / sw) * tile.width));
      ctx.drawImage(tile, tile.width - srcSliceW, 0, srcSliceW, tile.height, 0, sy, leftSliverW, sh);
      ctx.fillStyle = "rgba(8, 9, 12, 0.26)";
      ctx.fillRect(0, sy, leftSliverW, sh);
      const fadeL = ctx.createLinearGradient(0, 0, leftSliverW, 0);
      fadeL.addColorStop(0, "rgba(0,0,0,0.06)");
      fadeL.addColorStop(1, "rgba(0,0,0,0.28)");
      ctx.fillStyle = fadeL;
      ctx.fillRect(0, sy, leftSliverW, sh);
      ctx.restore();
      ctx.save();
      ctx.strokeStyle = "rgba(255,255,255,0.16)";
      ctx.lineWidth = 1;
      ctx.strokeRect(0.5, sy + 0.5, leftSliverW - 1, sh - 1);
      ctx.restore();
    }
    if (rightSliverW > 4) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(rightSliverX, sy, rightSliverW + 6, sh, 3);
      ctx.clip();
      const srcSliceW = Math.max(8, Math.round((rightSliverW / sw) * tile.width));
      ctx.drawImage(tile, 0, 0, srcSliceW, tile.height, rightSliverX, sy, rightSliverW, sh);
      ctx.fillStyle = "rgba(8, 9, 12, 0.26)";
      ctx.fillRect(rightSliverX, sy, rightSliverW, sh);
      const fadeR = ctx.createLinearGradient(rightSliverX, 0, W, 0);
      fadeR.addColorStop(0, "rgba(0,0,0,0.28)");
      fadeR.addColorStop(1, "rgba(0,0,0,0.06)");
      ctx.fillStyle = fadeR;
      ctx.fillRect(rightSliverX, sy, rightSliverW, sh);
      ctx.restore();
      ctx.save();
      ctx.strokeStyle = "rgba(255,255,255,0.16)";
      ctx.lineWidth = 1;
      ctx.strokeRect(rightSliverX + 0.5, sy + 0.5, rightSliverW - 1, sh - 1);
      ctx.restore();
    }

    // Center hero 3:2 negative exposure window
    drawRecessedPhoto(ctx, tile, sx, sy, sw, sh, 4, true);
    ctx.save();
    ctx.strokeStyle = "rgba(235, 238, 244, 0.2)";
    ctx.lineWidth = 1;
    ctx.strokeRect(sx + 0.5, sy + 0.5, sw - 1, sh - 1);
    ctx.restore();

    // High-contrast 35mm KS-1870 sprocket perforations (with partial cutoffs at left/right roll edges)
    const pitch = W / 9.2;
    const startX = -Math.round(holeW * 0.26);
    const holeFill = !neutralBlack ? getPaperColor(resolvedTone) : "#000000";
    const holeRadius = compact ? 7 : 10;
    for (let x = startX; x < W + holeW * 0.5; x += pitch) {
      const hx = Math.round(x);
      for (const hy of [topHoleY, botHoleY]) {
        ctx.save();
        ctx.fillStyle = holeFill;
        ctx.beginPath();
        ctx.roundRect(hx, hy, holeW, holeH, holeRadius);
        ctx.fill();
        // Crisp high-contrast inner sprocket edge (legible even on pure black paper)
        ctx.strokeStyle = !neutralBlack && paper ? "rgba(28,24,18,0.34)" : "rgba(222, 228, 238, 0.48)";
        ctx.lineWidth = 1.6;
        ctx.stroke();
        // Delicate top-left acetate rim catchlight
        ctx.strokeStyle = !neutralBlack && paper ? "rgba(255,255,255,0.28)" : "rgba(255, 255, 255, 0.36)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(hx + 1.4, hy + 1.4, holeW - 2.8, holeH - 2.8, Math.max(2, holeRadius - 1.4));
        ctx.stroke();
        ctx.restore();
      }
    }

    // Sharp exposed silver-white edge codes along top & bottom rebates (trademark-free)
    const frameNum = photos[0].frameNumber ?? 1;
    const codeFontSize = compact ? 17 : 22;
    const topCodeY = stripTop + Math.round(outerTrack * 0.68);
    const botCodeY = botHoleY + holeH + Math.round(outerTrack * 0.68);
    ctx.save();
    ctx.fillStyle = "rgba(244, 246, 250, 0.94)";
    ctx.shadowColor = "rgba(255, 255, 255, 0.34)";
    ctx.shadowBlur = 4;
    ctx.font = `700 ${codeFontSize}px -apple-system, BlinkMacSystemFont, "SF Pro Display", "Helvetica Neue", sans-serif`;
    ctx.textAlign = "left";
    ctx.fillText("TROUVAILLE", Math.round(W * 0.19), topCodeY);
    ctx.fillText("FILM SERIES", Math.round(W * 0.45), topCodeY);

    ctx.font = `700 ${codeFontSize}px ui-monospace, "SF Mono", Menlo, monospace`;
    ctx.textAlign = "left";
    ctx.fillText("A", 10, botCodeY);
    ctx.textAlign = "center";
    ctx.fillText(String(frameNum).padStart(2, "0"), Math.round(W * 0.55), botCodeY);
    ctx.fillText(`${frameNum}A`, Math.round(W * 0.86), botCodeY);
    ctx.restore();

    if (options.title.trim()) {
      const titleY = Math.min(H - 64, stripBot + 76);
      drawFrameTitle(ctx, options, titleY, W * 0.8, titleColor, env.scale);
    }
    drawCreditMark(ctx, W / 2, H - 30, creditsText, creditColor, !neutralBlack && paper ? logoLight : logoDark);
    return;
  }

  if (preset.id === "over-sprocket" || preset.id === "half-sprocket") {
    const stockSpec = getFilmStock(photos[0].recipe.stock);
    const holeW = Math.round(W * 0.044);
    const holeH = Math.round(W * 0.062);
    let topHoleY: number;
    let botHoleY: number;
    let dxY: number;
    let barcodeY: number;
    let titleY: number;
    let titleColor = "#f4efe6";
    let creditColor = "rgba(244,240,232,0.58)";

    if (preset.id === "over-sprocket") {
      ctx.fillStyle = "#080809";
      ctx.fillRect(0, 0, W, H);
      const slot = activeSlots[0];
      const padX = Math.round(W * slot.x);
      const padTop = Math.round(H * slot.y);
      const imgW = Math.round(W * slot.w);
      const imgH = Math.round(H * slot.h);
      const tile = await renderDevelopedTile(photos[0], imgW, imgH, env);
      ctx.drawImage(tile, padX, padTop, imgW, imgH);
      topHoleY = padTop + 18;
      botHoleY = padTop + imgH - holeH - 18;
      dxY = Math.max(36, padTop - 20);
      barcodeY = Math.max(16, dxY - 16);
      titleY = Math.min(H - 42, padTop + imgH + 54);
    } else {
      ctx.fillStyle = "#0a0a0b";
      ctx.fillRect(0, 0, W, H);
      paintPaperMicroTexture(ctx, W, H, true);
      const padX = 76;
      const gap = 28;
      const imgW = Math.floor((W - padX * 2 - gap) / 2);
      const imgH = Math.round(imgW / 0.75);
      const topY = Math.round((H - imgH) / 2) - 24;
      const tileA = await renderDevelopedTile(photos[0], imgW, imgH, env);
      const tileB = await renderDevelopedTile(photos[1] ?? photos[0], imgW, imgH, env);
      drawRecessedPhoto(ctx, tileA, padX, topY, imgW, imgH, 6, true);
      drawRecessedPhoto(ctx, tileB, padX + imgW + gap, topY, imgW, imgH, 6, true);
      topHoleY = topY - holeH - 26;
      botHoleY = topY + imgH + 26;
      dxY = botHoleY + holeH + 40;
      barcodeY = topHoleY - 34;
      titleY = H - 104;
    }

    // Physical 35mm KS-1870 sprocket perforations along top & bottom film tracks
    const cols = 8;
    const step = (W - W * 0.14) / cols;
    const holeFill = "#050506";
    for (let i = 0; i < cols; i++) {
      const hx = Math.round(W * 0.07 + i * step + (step - holeW) / 2);
      for (const hy of [topHoleY, botHoleY]) {
        ctx.save();
        ctx.fillStyle = holeFill;
        ctx.beginPath();
        ctx.roundRect(hx, hy, holeW, holeH, 8);
        ctx.fill();
        ctx.strokeStyle = "rgba(255,255,255,0.16)";
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.restore();
      }
    }

    // Authentic amber KS-1870 DX rebate text & subtle barcode ticks
    ctx.save();
    ctx.fillStyle = "rgba(236, 168, 86, 0.86)";
    ctx.font = '600 20px ui-monospace, "SF Mono", Menlo, monospace';
    ctx.textAlign = "left";
    ctx.fillText(`KS 1870 · ${stockSpec.name.toUpperCase()} ${stockSpec.iso}`, 76, dxY);
    ctx.textAlign = "right";
    ctx.fillText(String(photos[0].frameNumber ?? 1).padStart(2, "0") + "A", W - 76, dxY);
    for (let b = 0; b < 14; b++) {
      ctx.fillRect(W / 2 - 42 + b * 6, barcodeY, b % 3 === 0 ? 3 : 1.5, 11);
    }
    ctx.restore();

    if (options.title.trim()) {
      if (preset.id === "over-sprocket") {
        ctx.save();
        ctx.fillStyle = "#f4efe6";
        ctx.font = getTitleFontCss(options.titleFont, 34);
        ctx.textAlign = "center";
        ctx.fillText(options.title.trim(), W / 2, titleY, W * 0.78);
        ctx.restore();
      } else {
        drawFrameTitle(ctx, options, titleY, W * 0.8, titleColor, env.scale);
      }
    }
    drawCreditMark(ctx, W / 2, preset.id === "over-sprocket" ? H - 18 : H - 30, creditsText, creditColor, logoDark);
    return;
  }

  if (preset.id === "square-120") {
    const stockSpec = getFilmStock(photos[0].recipe.stock);
    const slot = activeSlots[0];
    const sx = Math.round(W * slot.x);
    const sy = Math.round(H * slot.y);
    const sw = Math.round(W * slot.w);
    const sh = Math.round(H * slot.h);

    const rebPadX = Math.round(sw * 0.085);
    const rebTop = Math.round(sw * 0.11);
    const rebBot = Math.round(sw * 0.085);
    const rebX = Math.max(0, sx - rebPadX);
    const rebY = Math.max(0, sy - rebTop);
    const rebW = Math.min(W - rebX, sw + rebPadX * 2);
    const rebH = Math.min(H - rebY, sh + rebTop + rebBot);

    if (!neutralBlack) {
      ctx.save();
      ctx.shadowColor = darkPaper ? "rgba(0,0,0,0.44)" : "rgba(24,20,14,0.22)";
      ctx.shadowBlur = 28;
      ctx.shadowOffsetY = 10;
      ctx.fillStyle = "#09090a";
      ctx.beginPath();
      ctx.roundRect(rebX, rebY, rebW, rebH, 6);
      ctx.fill();
      ctx.restore();
    } else {
      ctx.fillStyle = pureBlack ? "#000000" : "#09090a";
      ctx.fillRect(0, 0, W, H);
    }

    const tile = await renderDevelopedTile(photos[0], sw, sh, env);
    drawRecessedPhoto(ctx, tile, sx, sy, sw, sh, 8, true);

    ctx.save();
    ctx.fillStyle = "rgba(232, 166, 98, 0.86)";
    ctx.font = '600 19px ui-monospace, "SF Mono", Menlo, monospace';
    ctx.textAlign = "left";
    ctx.fillText(`▷ ${stockSpec.name.toUpperCase()} ${stockSpec.iso}`, sx + 6, sy - 24);
    ctx.textAlign = "right";
    ctx.fillText(`6×6 · ${String(photos[0].frameNumber ?? 6).padStart(2, "0")}`, sx + sw - 6, sy - 24);
    if (options.title.trim()) {
      const titleY = Math.min(H - 54, rebY + rebH + 62);
      drawFrameTitle(ctx, options, titleY, sw, paper ? "#221f19" : "#f4efe6", env.scale);
    }
    ctx.restore();
    drawCreditMark(ctx, W / 2, H - 24, creditsText, paper ? "#5c544a" : "rgba(244,240,232,0.54)", paper ? logoLight : logoDark);
    return;
  }

  if (preset.id === "slide-mount") {
    const slot = activeSlots[0];
    const frameX = Math.round(W * slot.x);
    const frameY = Math.round(H * slot.y);
    const frameW = Math.round(W * slot.w);
    const frameH = Math.round(H * slot.h);
    const tile = await renderDevelopedTile(photos[0], frameW, frameH, env);

    // Embossed outer cardboard/plastic 50x50 mount bevel hugging aperture proportionally
    const bevelX = Math.max(24, frameX - 36);
    const bevelY = Math.max(28, frameY - 44);
    const bevelW = Math.min(W - bevelX * 2, frameW + 72);
    const bevelH = Math.min(H - bevelY - 36, frameH + 88);
    ctx.save();
    ctx.strokeStyle = darkPaper ? "rgba(255,255,255,0.18)" : "rgba(38,32,24,0.16)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(bevelX, bevelY, bevelW, bevelH, 18);
    ctx.stroke();
    ctx.restore();

    drawRecessedPhoto(ctx, tile, frameX, frameY, frameW, frameH, 14, darkPaper);

    const ink = darkPaper ? "#f2efe9" : "#2e2820";
    const mu = darkPaper ? "rgba(242,239,233,0.62)" : "#6e6558";
    ctx.save();
    ctx.fillStyle = darkPaper ? "#e6735a" : "#b84b36";
    ctx.font = '600 20px ui-monospace, "SF Mono", Menlo, monospace';
    ctx.textAlign = "left";
    ctx.fillText("REVERSAL 50×50", frameX, frameY - 18);
    ctx.fillStyle = mu;
    ctx.textAlign = "right";
    ctx.fillText(String(photos[0].frameNumber ?? 1).padStart(2, "0"), frameX + frameW, frameY - 18);
    if (options.title.trim()) {
      ctx.fillStyle = ink;
      ctx.textAlign = "center";
      ctx.font = getTitleFontCss(options.titleFont, 44);
      const titleY = Math.min(H - 64, bevelY + bevelH + 54);
      ctx.fillText(options.title.trim(), W / 2, titleY, frameW);
    }
    ctx.restore();
    drawCreditMark(ctx, W / 2, H - 30, creditsText, mu, darkPaper ? logoDark : logoLight);
    return;
  }

  if (preset.id === "darkroom-carrier") {
    ctx.fillStyle = "#101012";
    ctx.fillRect(0, 0, W, H);
    paintPaperMicroTexture(ctx, W, H, true);
    const slot = preset.slots[0];
    const x = Math.round(W * slot.x);
    const y = Math.round(H * slot.y);
    const w = Math.round(W * slot.w);
    const h = Math.round(H * slot.h);
    const tile = await renderDevelopedTile(photos[0], w, h, env);

    ctx.save();
    ctx.fillStyle = "#040405";
    ctx.fillRect(x - 10, y - 10, w + 20, h + 20);
    ctx.beginPath();
    ctx.moveTo(x - 2, y + 4);
    ctx.lineTo(x + w * 0.45, y - 3);
    ctx.lineTo(x + w + 3, y + 2);
    ctx.lineTo(x + w + 1, y + h - 3);
    ctx.lineTo(x + w * 0.6, y + h + 2);
    ctx.lineTo(x - 3, y + h - 2);
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(tile, x, y, w, h);
    ctx.restore();

    if (options.title.trim()) {
      drawFrameTitle(ctx, options, H - 90, w, "#f4efe6", env.scale);
    }
    if (options.subtitle?.trim()) {
      ctx.save();
      ctx.fillStyle = "rgba(244,240,232,0.58)";
      ctx.font = '500 15px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.textAlign = "center";
      ctx.fillText(options.subtitle.trim().toUpperCase(), W / 2, H - 56, w);
      ctx.restore();
    }
    drawCreditMark(ctx, W / 2, H - 26, creditsText, "rgba(244,240,232,0.5)", logoDark);
    return;
  }

  if (preset.id === "instax-mini") {
    // Swatch Paper changes the Instax card stock itself (White / Ivory / Sage / Black Frame Edition)
    // over a harmonizing contrasting gallery backdrop so the card always reads with physical depth.
    const darkCard = isDarkPaper(resolvedTone);
    if (darkCard) {
      ctx.fillStyle = "#eae6de";
      ctx.fillRect(0, 0, W, H);
      paintPaperMicroTexture(ctx, W, H, false);
    } else {
      const bgGrad = ctx.createRadialGradient(W * 0.5, H * 0.42, W * 0.08, W * 0.5, H * 0.5, Math.max(W, H) * 0.72);
      bgGrad.addColorStop(0, "#1f1f22");
      bgGrad.addColorStop(1, "#0f0f11");
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, W, H);
      paintPaperMicroTexture(ctx, W, H, true);
    }

    const cardRect = getInstantCardRect("instax-mini", options.aspect);
    const cardX = Math.round(W * cardRect.x);
    const cardY = Math.round(H * cardRect.y);
    const cardW = Math.round(W * cardRect.w);
    const cardH = Math.round(H * cardRect.h);
    drawInstantCardSurface(ctx, cardX, cardY, cardW, cardH, 16, resolvedTone, W, H);

    const slot = activeSlots[0];
    const px = Math.round(W * slot.x);
    const py = Math.round(H * slot.y);
    const pw = Math.round(W * slot.w);
    const ph = Math.round(H * slot.h);
    const tile = await renderDevelopedTile(photos[0], pw, ph, env);
    drawInstantEmulsionWindow(ctx, tile, px, py, pw, ph, 6, darkCard);

    const chinTop = py + ph;
    const chinH = cardY + cardH - chinTop;
    const ink = darkCard ? "#f3efe6" : "#22201b";
    const subInk = darkCard ? "rgba(243,239,230,0.62)" : "#6e695f";
    if (options.title.trim()) {
      ctx.fillStyle = ink;
      ctx.textAlign = "center";
      ctx.font = getTitleFontCss(options.titleFont, Math.round(Math.min(46, chinH * 0.24)));
      ctx.fillText(options.title.trim(), W / 2, chinTop + Math.round(chinH * (options.subtitle?.trim() ? 0.44 : 0.58)), pw);
    }
    if (options.subtitle?.trim()) {
      ctx.fillStyle = subInk;
      ctx.textAlign = "center";
      ctx.font = '500 19px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.fillText(options.subtitle.trim().toUpperCase(), W / 2, chinTop + Math.round(chinH * (options.title.trim() ? 0.72 : 0.56)), pw);
    }
    drawCreditMark(ctx, W / 2, H - 30, creditsText, darkCard ? "#5c544a" : "rgba(244,240,232,0.58)", darkCard ? logoLight : logoDark);
    return;
  }

  if (preset.id === "photobooth-4") {
    // Classic 4-frame vertical photobooth strip adapting cleanly to 9:16, 4:5, and 3:4 without stretching
    const fg = darkPaper ? "#f4efe6" : "#1d1b18";
    const mu = darkPaper ? "rgba(244,239,230,0.62)" : "#686157";

    for (let i = 0; i < 4; i++) {
      const slot = activeSlots[i];
      const p = photos[i % photos.length];
      const sx = Math.round(W * slot.x);
      const sy = Math.round(H * slot.y);
      const sw = Math.round(W * slot.w);
      const sh = Math.round(H * slot.h);
      const tile = await renderDevelopedTile(p, sw, sh, env);
      drawRecessedPhoto(ctx, tile, sx, sy, sw, sh, 6, darkPaper);
    }

    const lastSlot = activeSlots[3];
    const footerTop = Math.round(H * (lastSlot.y + lastSlot.h));
    const stripW = Math.round(W * lastSlot.w);
    const stampDate = formatFilmDateStamp(photos[0].createdAt, "dot");

    ctx.save();
    ctx.textAlign = "center";
    if (options.title.trim()) {
      ctx.fillStyle = fg;
      ctx.font = getTitleFontCss(options.titleFont, 38);
      ctx.fillText(options.title.trim(), W / 2, footerTop + 50, stripW);
      if (options.subtitle?.trim()) {
        ctx.fillStyle = mu;
        ctx.font = '500 19px ui-monospace, "SF Mono", Menlo, monospace';
        ctx.fillText(options.subtitle.trim().toUpperCase(), W / 2, footerTop + 86, stripW);
      }
    } else if (options.subtitle?.trim()) {
      ctx.fillStyle = mu;
      ctx.font = '500 20px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.fillText(options.subtitle.trim().toUpperCase(), W / 2, footerTop + 56, stripW);
    } else if (options.showTitle !== false) {
      ctx.fillStyle = mu;
      ctx.font = '500 20px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.fillText(stampDate, W / 2, footerTop + 54, stripW);
    }
    ctx.restore();
    drawCreditMark(ctx, W / 2, H - 24, creditsText, mu, darkPaper ? logoDark : logoLight);
    return;
  }

  if (preset.id === "contact-sheet") {
    // Darkroom 35mm contact sheet supporting dynamic 1..24 photos across 4:5, 3:4, 1:1, 9:16, and 3:2
    const stockSpec = getFilmStock(photos[0].recipe.stock);
    ctx.fillStyle = "#080809";
    ctx.fillRect(0, 0, W, H);

    const sheet = getContactSheetLayout(options.aspect, photos.length);
    const { cols, rows, slotCount, slots } = sheet;
    const startX = Math.round(W * sheet.startX);
    const gridW = Math.round(W * sheet.gridW);
    const cellW = Math.round(W * sheet.cellW);
    const cellH = Math.round(H * sheet.cellH);
    const rowGapPx = Math.round(H * sheet.rowGap);

    ctx.save();
    if (options.title.trim()) {
      ctx.fillStyle = "rgba(244,240,232,0.9)";
      ctx.font = getTitleFontCss(options.titleFont, 38);
      ctx.textAlign = "left";
      ctx.fillText(options.title.trim(), startX, Math.round(H * 0.062), gridW * 0.58);
    }
    if (options.subtitle?.trim()) {
      ctx.fillStyle = "rgba(236,168,86,0.86)";
      ctx.font = '600 19px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.textAlign = "right";
      ctx.fillText(options.subtitle.trim().toUpperCase(), startX + gridW, Math.round(H * 0.06), gridW * 0.42);
    }
    ctx.restore();

    const sprocketCols = cols * 6;
    const holeW = Math.max(9, Math.round((gridW / sprocketCols) * 0.36));
    const holeH = Math.max(6, Math.min(Math.round(rowGapPx * 0.27), Math.round(holeW * 0.56)));
    const holeOffsetTop = rows >= 5 ? Math.max(3, Math.round(rowGapPx * 0.12)) : rows === 4 ? 7 : 10;
    const codeFontPx = rows >= 5 ? Math.max(11, Math.round(rowGapPx * 0.34)) : rows === 4 ? 14 : 18;
    const codeOffsetBot = rows >= 5 ? Math.max(11, Math.round(rowGapPx * 0.44)) : rows === 4 ? 18 : 24;
    const penScale = cols <= 2 ? 1 : cols === 3 ? 0.84 : 0.7;

    const drawMicroSprocketRow = (y: number) => {
      const step = gridW / sprocketCols;
      ctx.save();
      ctx.fillStyle = "#1a1a1d";
      for (let i = 0; i < sprocketCols; i++) {
        const hx = Math.round(startX + i * step + (step - holeW) / 2);
        ctx.beginPath();
        ctx.roundRect(hx, y, holeW, holeH, Math.max(2, Math.round(holeH * 0.26)));
        ctx.fill();
      }
      ctx.restore();
    };

    for (let row = 0; row < rows; row++) {
      const rowFirstIdx = row * cols;
      if (rowFirstIdx >= slotCount) break;
      const sy = Math.round(H * slots[rowFirstIdx].y);
      drawMicroSprocketRow(sy - holeH - holeOffsetTop);
      const rowCols = Math.min(cols, slotCount - rowFirstIdx);
      for (let col = 0; col < rowCols; col++) {
        const idx = rowFirstIdx + col;
        const slot = slots[idx];
        const sx = Math.round(W * slot.x);
        const p = photos[idx % photos.length];
        const tile = await renderDevelopedTile(p, cellW, cellH, env);
        drawRecessedPhoto(ctx, tile, sx, sy, cellW, cellH, 3, true);

        ctx.save();
        ctx.fillStyle = "rgba(236,168,86,0.84)";
        ctx.font = `600 ${codeFontPx}px ui-monospace, "SF Mono", Menlo, monospace`;
        ctx.textAlign = "left";
        const numVal = slotCount <= 6 && idx < photos.length ? (p.frameNumber ?? idx + 1) : idx + 1;
        const frameNum = `${String(numVal).padStart(2, "0")}A`;
        ctx.fillText(frameNum, sx + 4, sy + cellH + codeOffsetBot);
        if (col === rowCols - 1 && (cols <= 3 || rowCols > 1)) {
          ctx.textAlign = "right";
          ctx.fillStyle = "rgba(236,168,86,0.68)";
          ctx.fillText(
            `${stockSpec.name.toUpperCase()} ${stockSpec.iso}`,
            sx + cellW - 4,
            sy + cellH + codeOffsetBot,
            Math.max(48, cellW * 0.68),
          );
        }
        ctx.restore();

        if (idx === 0) {
          ctx.save();
          ctx.translate(sx + cellW / 2, sy + cellH / 2);
          ctx.rotate(-0.035);
          ctx.strokeStyle = "rgba(226, 68, 52, 0.90)";
          ctx.lineWidth = 5 * penScale;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.ellipse(0, 0, cellW * 0.535, cellH * 0.56, 0, -0.25, Math.PI * 1.94);
          ctx.stroke();
          ctx.strokeStyle = "rgba(226, 68, 52, 0.45)";
          ctx.lineWidth = 2.8 * penScale;
          ctx.beginPath();
          ctx.ellipse(3, -2, cellW * 0.525, cellH * 0.545, 0.02, 0.1, Math.PI * 2.15);
          ctx.stroke();
          ctx.restore();
        }
      }
    }
    const lastPopulatedRow = Math.floor((slotCount - 1) / cols);
    const lastRowY = Math.round(H * slots[lastPopulatedRow * cols].y);
    const botSprocketY = Math.min(
      H - 38 - holeH,
      lastRowY + cellH + (rows >= 5 ? Math.max(16, Math.round(rowGapPx * 0.58)) : rows === 4 ? 24 : 34),
    );
    drawMicroSprocketRow(botSprocketY);
    drawCreditMark(ctx, W / 2, H - 22, creditsText, "rgba(244,240,232,0.58)", logoDark);
    return;
  }

  if (preset.id === "contact-register") {
    ctx.fillStyle = "#0b0b0c";
    ctx.fillRect(0, 0, W, H);
    paintPaperMicroTexture(ctx, W, H, true);
    ctx.save();
    if (options.title.trim()) {
      ctx.fillStyle = "rgba(244,240,232,0.86)";
      ctx.font = getTitleFontCss(options.titleFont, 42);
      ctx.textAlign = "left";
      ctx.fillText(options.title.trim(), Math.round(W * 0.09), 96, W * 0.56);
    }
    if (options.subtitle?.trim()) {
      ctx.fillStyle = "rgba(232,166,98,0.82)";
      ctx.font = '500 16px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.textAlign = "right";
      ctx.fillText(options.subtitle.trim().toUpperCase(), Math.round(W * 0.91), 94);
    }
    ctx.restore();

    for (const [idx, slot] of preset.slots.entries()) {
      const sx = Math.round(W * slot.x);
      const sy = Math.round(H * slot.y);
      const sw = Math.round(W * slot.w);
      const sh = Math.round(H * slot.h);
      const p = photos[idx] ?? photos[photos.length - 1];
      const tile = await renderDevelopedTile(p, sw, sh, env);
      drawRecessedPhoto(ctx, tile, sx, sy, sw, sh, 2, true);
      ctx.save();
      ctx.fillStyle = "rgba(232,166,98,0.78)";
      ctx.font = '600 13px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.textAlign = "left";
      ctx.fillText(`${String(p.frameNumber ?? idx + 1).padStart(2, "0")}A`, sx, sy - 8);
      if (idx === 0) {
        ctx.strokeStyle = "#e06246";
        ctx.lineWidth = 3;
        ctx.strokeRect(sx - 6, sy - 6, sw + 12, sh + 12);
      }
      ctx.restore();
    }
    drawCreditMark(ctx, W / 2, H - 36, creditsText, "rgba(244,240,232,0.58)", logoDark);
    return;
  }

  if (preset.id === "chroniques") {
    const slot = activeSlots[0];
    const x = Math.round(W * slot.x);
    const y = Math.round(H * slot.y);
    const w = Math.round(W * slot.w);
    const h = Math.round(H * slot.h);
    const tile = await renderDevelopedTile(photos[0], w, h, env);
    drawRecessedPhoto(ctx, tile, x, y, w, h, 2, darkPaper);
    const fg = darkPaper ? "#f4efe6" : "#221f19";
    const mu = darkPaper ? "rgba(244,239,230,0.62)" : "#6a6255";
    const hasText = Boolean(options.title.trim() || options.subtitle?.trim());
    if (hasText) {
      const ruleY = y + h + Math.round((H - (y + h)) * 0.14);
      ctx.save();
      ctx.strokeStyle = darkPaper ? "rgba(244,239,230,0.18)" : "rgba(34,31,25,0.16)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, ruleY);
      ctx.lineTo(x + w, ruleY);
      ctx.stroke();
      ctx.textAlign = "center";
      if (options.title.trim()) {
        ctx.fillStyle = fg;
        ctx.font = getTitleFontCss(options.titleFont, 54);
        ctx.fillText(options.title.trim(), W / 2, ruleY + 64, w);
      }
      if (options.subtitle?.trim()) {
        ctx.fillStyle = mu;
        ctx.font = '500 20px ui-monospace, "SF Mono", Menlo, monospace';
        ctx.fillText(
          options.subtitle.trim().toUpperCase(),
          W / 2,
          ruleY + (options.title.trim() ? 112 : 52),
          w,
        );
      }
      ctx.restore();
    }
    drawCreditMark(ctx, W / 2, H - 30, creditsText, mu, darkPaper ? logoDark : logoLight);
    return;
  }

  if (preset.id === "cinema-5") {
    ctx.fillStyle = "#080809";
    ctx.fillRect(0, 0, W, H);
    paintPaperMicroTexture(ctx, W, H, true);
    const stockSpec = getFilmStock(photos[0].recipe.stock);
    for (let y = 32; y < H - 40; y += 64) {
      ctx.fillStyle = "#18181a";
      ctx.beginPath();
      ctx.roundRect(26, y, 34, 42, 6);
      ctx.roundRect(W - 60, y, 34, 42, 6);
      ctx.fill();
    }
    for (const [idx, slot] of preset.slots.entries()) {
      const sx = Math.round(W * slot.x);
      const sy = Math.round(H * slot.y);
      const sw = Math.round(W * slot.w);
      const sh = Math.round(H * slot.h);
      const p = photos[idx] ?? photos[photos.length - 1];
      const tile = await renderDevelopedTile(p, sw, sh, env);
      drawRecessedPhoto(ctx, tile, sx, sy, sw, sh, 4, true);
    }
    ctx.save();
    ctx.fillStyle = "rgba(232,166,98,0.8)";
    ctx.font = '600 14px ui-monospace, "SF Mono", Menlo, monospace';
    ctx.textAlign = "center";
    ctx.fillText(`CINEMA ${stockSpec.name.toUpperCase()} ${stockSpec.iso}`, W / 2, 42);
    ctx.restore();
    drawCreditMark(ctx, W / 2, H - 26, creditsText, "rgba(244,240,232,0.58)", logoDark);
    return;
  }

  if (preset.id === "letterbox") {
    ctx.fillStyle = paper ? getPaperColor(resolvedTone) : getPaperColor(resolvedTone);
    ctx.fillRect(0, 0, W, H);
    paintPaperMicroTexture(ctx, W, H, darkPaper, pureBlack);
    const slot = preset.slots[0];
    const x = Math.round(W * slot.x);
    const y = Math.round(H * slot.y);
    const w = Math.round(W * slot.w);
    const h = Math.round(H * slot.h);
    const tile = await renderDevelopedTile(photos[0], w, h, env);
    drawRecessedPhoto(ctx, tile, x, y, w, h, 3, darkPaper);
    const fg = paper ? "#26211b" : "rgba(244,240,232,0.88)";
    const mu = paper ? "#6a6255" : "rgba(244,240,232,0.56)";
    if (options.title.trim()) {
      ctx.fillStyle = fg;
      ctx.font = getTitleFontCss(options.titleFont, 26);
      ctx.textAlign = "left";
      ctx.fillText(options.title.trim(), x, y + h + 22, w * 0.68);
    }
    if (options.subtitle?.trim()) {
      ctx.fillStyle = mu;
      ctx.font = '600 13px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.textAlign = "right";
      ctx.fillText(options.subtitle.trim().toUpperCase(), x + w, y + h + 20);
    }
    drawCreditMark(ctx, W / 2, H - 14, creditsText, mu, paper ? logoLight : logoDark);
    return;
  }

  if (preset.id === "contact-6") {
    const bg = getPaperColor(resolvedTone);
    const isDark = darkPaper;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    paintPaperMicroTexture(ctx, W, H, isDark, pureBlack);
    const fg = isDark ? "#f4efe6" : "#221f19";
    const mu = isDark ? "rgba(244,239,230,0.56)" : "#786e60";

    ctx.save();
    if (options.title.trim()) {
      ctx.fillStyle = fg;
      ctx.font = getTitleFontCss(options.titleFont, 46);
      ctx.textAlign = "left";
      ctx.fillText(options.title.trim(), Math.round(W * 0.0675), 118, W * 0.58);
    }
    if (options.subtitle?.trim()) {
      ctx.fillStyle = mu;
      ctx.font = '500 15px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.textAlign = "right";
      ctx.fillText(options.subtitle.trim().toUpperCase(), Math.round(W * 0.9325), 114);
    }
    if (options.title.trim() || options.subtitle?.trim()) {
      ctx.fillStyle = isDark ? "rgba(244,239,230,0.16)" : "rgba(34,31,25,0.16)";
      ctx.fillRect(Math.round(W * 0.0675), 146, Math.round(W * 0.865), 1);
    }
    ctx.restore();

    for (const [idx, slot] of preset.slots.entries()) {
      const sx = Math.round(W * slot.x);
      const sy = Math.round(H * slot.y);
      const sw = Math.round(W * slot.w);
      const sh = Math.round(H * slot.h);
      const p = photos[idx] ?? photos[photos.length - 1];
      const tile = await renderDevelopedTile(p, sw, sh, env);
      drawRecessedPhoto(ctx, tile, sx, sy, sw, sh, 2, isDark);
      ctx.save();
      ctx.fillStyle = mu;
      ctx.font = '500 13px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.textAlign = "left";
      ctx.fillText(`${String(p.frameNumber ?? idx + 1).padStart(2, "0")}A`, sx, sy - 8);
      ctx.restore();
    }
    drawCreditMark(ctx, W / 2, H - 56, creditsText, mu, isDark ? logoDark : logoLight);
    return;
  }
  if (preset.captionAt !== undefined) {
    for (const [index, slot] of preset.slots.entries()) {
      const width = Math.round(W * slot.w);
      const height = Math.round(H * slot.h);
      const tile = await renderDevelopedTile(photos[index], width, height, env);
      ctx.drawImage(tile, W * slot.x, H * slot.y, width, height);
    }
    const left = W * .08;
    const top = H * preset.captionAt;
    const line = W * .84;
    ctx.fillStyle = paper ? "#39362e50" : "#f4efe652";
    ctx.fillRect(left, top, line, 1);
    ctx.fillStyle = paper ? "#26231d" : "#f4efe6";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = getTitleFontCss(options.titleFont, W * .045);
    ctx.fillText(options.title.trim(), left, top + W * .015, line);
    ctx.font = `500 ${W * .021}px -apple-system, BlinkMacSystemFont, sans-serif`;
    ctx.fillText(options.subtitle?.trim() ?? "", left, top + W * .066, line);
    ctx.textBaseline = "alphabetic";
    drawCreditMark(ctx, W / 2, H * .974, creditsText, ctx.fillStyle);
    return;
  }
  if (preset.id === "half-frame" || preset.id === "square-print" || preset.id === "instant-paper") {
    const pair = preset.id === "half-frame";
    const margin = Math.round(W * (pair ? .023 : .05));
    const gap = pair ? Math.round(W * .009) : 0;
    const caption = [options.title.trim(), options.subtitle?.trim()].filter(Boolean).join("  /  ");
    const footer = (caption ? 46 : 0) + (creditsText ? 36 : 0);
    const ratio = preset.photoRatio;
    const width = Math.floor(Math.min((W - margin * 2 - gap) / preset.count, (H - margin * 2 - footer) * ratio));
    const height = Math.round(width / ratio);
    const left = Math.round((W - width * preset.count - gap) / 2);
    const top = preset.id === "instant-paper" ? margin : Math.round((H - height - footer) / 2);
    for (let i = 0; i < preset.count; i++) {
      const tile = await renderDevelopedTile(photos[i], width, height, env);
      ctx.drawImage(tile, left + i * (width + gap), top, width, height);
    }
    const ink = paper ? "#353532" : "#e9e9e5";
    if (caption) {
      ctx.font = getTitleFontCss(options.titleFont, 30);
      ctx.textAlign = "left";
      ctx.fillStyle = ink;
      ctx.fillText(caption, left, top + height + 36, W - left * 2);
    }
    if (creditsText) drawCreditMark(ctx, W / 2, H - margin, creditsText, ink);
    return;
  }
  if (preset.id === "folio") {
    await drawFolio(ctx, options, creditsText, env);
    return;
  }
  if (preset.id === "interlude") {
    await drawInterlude(ctx, options, creditsText, env);
    return;
  }
  if (preset.id === "monograph") {
    await drawMonograph(ctx, options, creditsText, !paper, env);
    return;
  }
  if (preset.id === "proof") {
    await drawProof(ctx, options, creditsText, env);
    return;
  }
  if (preset.id === "triptych-press") {
    await drawTriptychPress(ctx, options, creditsText, !paper, getPaperColor(resolvedTone), env);
    return;
  }
  if (preset.id === "exhibition") {
    await drawExhibition(ctx, options, creditsText, !paper, env);
    return;
  }
  if (preset.id === "twin-35") {
    const padX = Math.round(W * 0.059);
    const imgW = W - padX * 2;
    const imgH = Math.round(H * 0.384);
    const radius = Math.round(W * 0.018);
    const ys = [Math.round(H * 0.104), Math.round(H * 0.503)];
    const fg = paper ? "#1b1a17" : "#f4f1ea";
    const muted = paper ? "rgba(27,26,23,0.56)" : "rgba(244,241,234,0.56)";

    for (let i = 0; i < 2; i++) {
      const tile = await renderDevelopedTile(photos[i], imgW, imgH, env);
      drawRecessedPhoto(ctx, tile, padX, ys[i], imgW, imgH, radius, !paper);
      ctx.fillStyle = muted;
      ctx.font = '500 14px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.textAlign = "left";
      ctx.fillText(String(i + 1).padStart(2, "0"), padX, ys[i] - 12);
    }

    drawFrameTitle(ctx, options, 118, imgW, fg, env.scale);
    drawCreditMark(ctx, W / 2, H - 82, creditsText, muted);
    return;
  }
  if (preset.id === "poetry-strip") {
    await drawPoetryStrip(ctx, options, creditsText, !paper, env);
    return;
  }
  if (preset.id === "stanza") {
    // Clean gallery-white editorial page with 2 indented letterbox frames & (1)/(2) indices
    ctx.fillStyle = paper ? "#ffffff" : "#111112";
    ctx.fillRect(0, 0, W, H);
    paintPaperMicroTexture(ctx, W, H, !paper);
    const fg = paper ? "#171717" : "#f4efe6";
    const muted = paper ? "#6b6a67" : "rgba(244,239,230,0.58)";
    const leftX = 166;
    const rightMargin = 86;
    const imgW = W - leftX - rightMargin;
    const imgH = Math.round(imgW / 1.84);
    const gap = 36;
    const topY = Math.max(186, Math.round((H - (imgH * 2 + gap)) / 2));
    ctx.fillStyle = fg;
    ctx.textAlign = "left";
    ctx.font = '500 22px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
    ctx.fillText(options.title.trim(), leftX, topY - 30, imgW);
    for (let i = 0; i < 2; i++) {
      const y = topY + i * (imgH + gap);
      ctx.fillStyle = muted;
      ctx.font = "500 18px ui-monospace, Menlo, monospace";
      ctx.textAlign = "right";
      ctx.fillText(`(${i + 1})`, leftX - 28, y + imgH / 2 + 6);
      const tile = await renderDevelopedTile(photos[i], imgW, imgH, env);
      ctx.drawImage(tile, leftX, y, imgW, imgH);
    }
    if (options.subtitle?.trim()) {
      ctx.fillStyle = muted;
      ctx.textAlign = "left";
      ctx.font = '400 20px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
      ctx.fillText(options.subtitle.trim(), leftX, topY + imgH * 2 + gap + 40, imgW);
    }
    drawCreditMark(ctx, W / 2, H - 46, creditsText, muted);
    return;
  }
  if (preset.id === "triptych-grid") {
    // 2 upper landscape frames + wide full-bleed bottom hero with (1) Title (2) / (3) caption
    ctx.fillStyle = paper ? "#ffffff" : "#111112";
    ctx.fillRect(0, 0, W, H);
    const fg = paper ? "#171717" : "#f4efe6";
    const muted = paper ? "#6b6a67" : "rgba(244,239,230,0.58)";
    const padX = 56;
    const gap = 24;
    const topW = Math.floor((W - padX * 2 - gap) / 2);
    const topH = Math.round(topW * 0.68);
    const topY = 196;
    ctx.fillStyle = muted;
    ctx.font = "500 18px ui-monospace, Menlo, monospace";
    ctx.textAlign = "left"; ctx.fillText("(1)", padX + topW * 0.35, topY - 34);
    ctx.textAlign = "right"; ctx.fillText("(2)", W - padX - topW * 0.35, topY - 34);
    ctx.fillStyle = fg;
    ctx.textAlign = "center";
    ctx.font = '500 24px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
    ctx.fillText(options.title.trim(), W / 2, topY - 34, W * 0.48);
    ctx.drawImage(await renderDevelopedTile(photos[0], topW, topH, env), padX, topY, topW, topH);
    ctx.drawImage(await renderDevelopedTile(photos[1], topW, topH, env), padX + topW + gap, topY, topW, topH);
    const midY = topY + topH + 88;
    ctx.fillStyle = muted;
    ctx.font = '500 19px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
    ctx.textAlign = "left"; ctx.fillText(options.subtitle?.trim() ?? "", padX + 18, midY, W * 0.34);
    ctx.textAlign = "center"; ctx.fillText("(3)", W / 2, midY);
    ctx.textAlign = "right"; if (creditsText) ctx.fillText("TROUVAILLE", W - padX - 18, midY);
    const heroY = midY + 46;
    const heroH = H - heroY;
    ctx.drawImage(await renderDevelopedTile(photos[2], W, heroH, env), 0, heroY, W, heroH);
    return;
  }
  if (preset.id === "polaroid-float") {
    // True Polaroid 600 / SX-70 proportions (88x107mm card, true 1:1 square window, ~21% chin)
    // Paper swatch changes card stock (White / Ivory / Sage / Black Frame Edition) over harmonizing ambient backdrop
    const darkCard = isDarkPaper(resolvedTone);
    const bgTile = await renderDevelopedTile(photos[0], W, H, env);
    if (darkCard) {
      ctx.fillStyle = "#eae5dc";
      ctx.fillRect(0, 0, W, H);
      ctx.save();
      ctx.globalAlpha = 0.14;
      drawSoftBackdrop(ctx, bgTile, W, H, 0, env);
      ctx.restore();
      paintPaperMicroTexture(ctx, W, H, false);
    } else {
      drawSoftBackdrop(ctx, bgTile, W, H, 0.56, env);
    }

    const cardRect = getInstantCardRect("polaroid-float", options.aspect);
    const cx = Math.round(W * cardRect.x);
    const cy = Math.round(H * cardRect.y);
    const cardW = Math.round(W * cardRect.w);
    const cardH = Math.round(H * cardRect.h);
    drawInstantCardSurface(ctx, cx, cy, cardW, cardH, 6, resolvedTone, W, H);

    const slot = activeSlots[0];
    const px = Math.round(W * slot.x);
    const py = Math.round(H * slot.y);
    const pw = Math.round(W * slot.w);
    const ph = Math.round(H * slot.h);
    const tile = await renderDevelopedTile(photos[0], pw, ph, env);
    drawInstantEmulsionWindow(ctx, tile, px, py, pw, ph, 3, darkCard);

    const chinTop = py + ph;
    const chinH = cy + cardH - chinTop;
    const ink = darkCard ? "#f3efe6" : "#1d1c1a";
    const subInk = darkCard ? "rgba(243,239,230,0.62)" : "#6e6c67";
    if (options.title.trim()) {
      ctx.fillStyle = ink;
      ctx.textAlign = "center";
      ctx.font = getTitleFontCss(options.titleFont, Math.round(Math.min(46, chinH * 0.25)));
      ctx.fillText(options.title.trim(), W / 2, chinTop + Math.round(chinH * (options.subtitle?.trim() ? 0.44 : 0.58)), pw);
    }
    if (options.subtitle?.trim()) {
      ctx.fillStyle = subInk;
      ctx.textAlign = "center";
      ctx.font = "500 19px ui-monospace, Menlo, monospace";
      ctx.fillText(options.subtitle.trim().toUpperCase(), W / 2, chinTop + Math.round(chinH * (options.title.trim() ? 0.74 : 0.56)), pw);
    }
    drawCreditMark(ctx, W / 2, H - Math.min(82, Math.round(H * 0.045)), creditsText, darkCard ? "#5c544a" : "rgba(255,255,255,0.72)", darkCard ? logoLight : logoDark);
    return;
  }
  if (preset.id === "contact-strip") {
    // Centered black 35mm sprocket film strip floating on selected gallery paper
    ctx.fillStyle = paper ? getPaperColor(resolvedTone) : "#0e0e10";
    ctx.fillRect(0, 0, W, H);
    paintPaperMicroTexture(ctx, W, H, !paper);
    const stripW = 540;
    const sx = Math.round((W - stripW) / 2);
    ctx.fillStyle = "#0e0e0f";
    ctx.fillRect(sx, 0, stripW, H);
    ctx.fillStyle = paper ? getPaperColor(resolvedTone) : "#222224";
    for (let y = 28; y < H - 32; y += 56) {
      ctx.beginPath();
      ctx.roundRect(sx + 18, y, 22, 32, 5);
      ctx.roundRect(sx + stripW - 40, y, 22, 32, 5);
      ctx.fill();
    }
    const slotW = stripW - 116;
    const gap = 30;
    const slotH = Math.floor((H - 190 - gap * 3) / 4);
    for (let i = 0; i < 4; i++) {
      const y = 84 + i * (slotH + gap);
      ctx.drawImage(await renderDevelopedTile(photos[i], slotW, slotH, env), sx + 58, y, slotW, slotH);
      ctx.fillStyle = "#e0a35a";
      ctx.font = "600 20px ui-monospace, Menlo, monospace";
      ctx.textAlign = "left";
      ctx.fillText(`${photos[i].frameNumber ?? i + 1}A`, sx + 58, y - 6);
    }
    if (options.title.trim()) {
      ctx.save();
      ctx.translate(sx - 56, H / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.fillStyle = paper ? "#1b1b1b" : "#f4efe6";
      ctx.font = 'italic 400 44px "Instrument Serif", Georgia, serif';
      ctx.textAlign = "center";
      ctx.fillText(options.title.trim(), 0, 0, H * 0.6);
      ctx.restore();
    }
    return;
  }

  if (preset.id === "viewfinder") {
    // Authentic optical ground-glass rangefinder with smoothly feathered aperture, glowing AF brightlines & analog grain
    ctx.fillStyle = "#0d110f";
    ctx.fillRect(0, 0, W, H);
    const slot = activeSlots[0];
    const px = Math.round(W * slot.x);
    const py = Math.round(H * slot.y);
    const pw = Math.round(W * slot.w);
    const ph = Math.round(H * slot.h);

    const feather = Math.max(24, Math.round(Math.min(pw, ph) * 0.088));
    const overscan = Math.round(feather * 0.65);
    const innerTile = await renderDevelopedTile(photos[0], pw + overscan * 2, ph + overscan * 2, env);

    // Very subtle ambient prism tone on dark ground-glass surround
    ctx.save();
    ctx.globalAlpha = 0.035;
    drawSoftBackdrop(ctx, innerTile, W, H, 0, env);
    ctx.restore();

    // Smooth Gaussian-feathered optical aperture mask (cached by W|H|slot so zero per-frame blur!)
    const maskKey = `${W}|${H}|${px}|${py}|${pw}|${ph}|${feather}`;
    let maskEntry = env.viewfinderMaskCache ?? sharedViewfinderMaskCache;
    if (!maskEntry || maskEntry.key !== maskKey) {
      const maskCanvas = document.createElement("canvas");
      maskCanvas.width = W;
      maskCanvas.height = H;
      const mctx = maskCanvas.getContext("2d");
      if (mctx) {
        const inset = Math.round(feather * 0.44);
        const rad = Math.max(16, Math.round(Math.min(pw, ph) * 0.072));
        mctx.save();
        mctx.filter = `blur(${Math.max(10, Math.round(feather * 0.44))}px)`;
        mctx.fillStyle = "#000000";
        mctx.shadowColor = "#000000";
        mctx.shadowBlur = Math.round(feather * 0.55);
        mctx.beginPath();
        mctx.roundRect(px + inset, py + inset, Math.max(1, pw - inset * 2), Math.max(1, ph - inset * 2), rad);
        mctx.fill();
        mctx.restore();
      }
      maskEntry = { key: maskKey, canvas: maskCanvas };
      env.viewfinderMaskCache = maskEntry;
      sharedViewfinderMaskCache = maskEntry;
    }

    const photoLayer = env.viewfinderPhotoLayer ?? (sharedViewfinderPhotoLayer ??= document.createElement("canvas"));
    if (!env.viewfinderPhotoLayer) env.viewfinderPhotoLayer = photoLayer;
    if (photoLayer.width !== W) photoLayer.width = W;
    if (photoLayer.height !== H) photoLayer.height = H;
    const pctx = photoLayer.getContext("2d");

    if (pctx) {
      pctx.globalCompositeOperation = "source-over";
      pctx.clearRect(0, 0, W, H);
      pctx.drawImage(innerTile, px - overscan, py - overscan, pw + overscan * 2, ph + overscan * 2);
      pctx.globalCompositeOperation = "destination-in";
      pctx.drawImage(maskEntry.canvas, 0, 0);
      pctx.globalCompositeOperation = "source-over";
      ctx.drawImage(photoLayer, 0, 0, W, H);
    } else {
      ctx.drawImage(innerTile, px, py, pw, ph);
    }

    // Subtle optical ground-glass corner vignette inside the bright window
    const cxCenter = px + pw / 2;
    const cyCenter = py + ph / 2;
    const optVig = ctx.createRadialGradient(
      cxCenter,
      cyCenter,
      Math.min(pw, ph) * 0.28,
      cxCenter,
      cyCenter,
      Math.hypot(pw, ph) * 0.56,
    );
    optVig.addColorStop(0, "rgba(10, 14, 12, 0)");
    optVig.addColorStop(0.75, "rgba(10, 14, 12, 0.12)");
    optVig.addColorStop(1, "rgba(8, 11, 10, 0.38)");
    ctx.fillStyle = optVig;
    ctx.fillRect(0, 0, W, H);

    // 4 thickened, smoothly rounded amber-yellow optical AF corner brackets with soft halation glow
    const bw = Math.round(pw * 0.56);
    const bh = Math.round(ph * 0.58);
    const bx = Math.round(px + (pw - bw) / 2);
    const by = Math.round(py + (ph - bh) / 2);
    const armX = Math.round(bw * 0.26);
    const armY = Math.round(bh * 0.235);
    const elbowR = Math.round(Math.min(armX, armY) * 0.35);
    const strokeW = Math.max(7, Math.round(Math.min(pw, ph) * 0.02));
    const corners: [number, number, number, number][] = [
      [bx, by, 1, 1],
      [bx + bw, by, -1, 1],
      [bx, by + bh, 1, -1],
      [bx + bw, by + bh, -1, -1],
    ];

    const traceBrackets = () => {
      for (const [cx, cy, sx, sy] of corners) {
        ctx.beginPath();
        ctx.moveTo(cx + sx * armX, cy);
        ctx.arcTo(cx, cy, cx, cy + sy * armY, elbowR);
        ctx.lineTo(cx, cy + sy * armY);
        ctx.stroke();
      }
    };

    ctx.save();
    ctx.lineCap = "butt";
    ctx.lineJoin = "round";
    // Wide optical halation pass
    ctx.shadowColor = "rgba(235, 198, 66, 0.62)";
    ctx.shadowBlur = 22;
    ctx.strokeStyle = "rgba(232, 194, 62, 0.36)";
    ctx.lineWidth = strokeW + 3;
    traceBrackets();
    // Luminous brightline core pass
    ctx.shadowColor = "rgba(244, 214, 96, 0.72)";
    ctx.shadowBlur = 9;
    ctx.strokeStyle = "rgba(238, 206, 82, 0.9)";
    ctx.lineWidth = strokeW;
    traceBrackets();

    // Luminous translucent glowing center rangefinder focus patch
    const retW = Math.max(46, Math.round(pw * 0.118));
    const retH = Math.max(30, Math.round(retW * 0.68));
    const retX = cxCenter - retW / 2;
    const retY = cyCenter - retH / 2;
    // Soft outer optical bloom
    ctx.shadowColor = "rgba(238, 202, 72, 0.72)";
    ctx.shadowBlur = 26;
    ctx.fillStyle = "rgba(228, 192, 66, 0.28)";
    ctx.beginPath();
    ctx.roundRect(retX, retY, retW, retH, 5);
    ctx.fill();
    // Translucent radial glowing core
    const retGrad = ctx.createRadialGradient(cxCenter, cyCenter, 2, cxCenter, cyCenter, Math.max(retW, retH) * 0.68);
    retGrad.addColorStop(0, "rgba(246, 222, 112, 0.64)");
    retGrad.addColorStop(0.7, "rgba(234, 198, 76, 0.48)");
    retGrad.addColorStop(1, "rgba(218, 180, 56, 0.22)");
    ctx.shadowColor = "rgba(244, 212, 92, 0.68)";
    ctx.shadowBlur = 14;
    ctx.fillStyle = retGrad;
    ctx.beginPath();
    ctx.roundRect(retX, retY, retW, retH, 5);
    ctx.fill();
    ctx.globalCompositeOperation = "screen";
    ctx.globalAlpha = 0.55;
    ctx.fill();
    ctx.restore();

    // Rich subtle analog film grain tiled over the ground-glass matte & viewfinder
    const cacheHost = drawFramePreset as unknown as { _vfGrain?: HTMLCanvasElement };
    if (!cacheHost._vfGrain) {
      const gTile = document.createElement("canvas");
      gTile.width = 512;
      gTile.height = 512;
      const gctx = gTile.getContext("2d");
      if (gctx) {
        const imgData = gctx.createImageData(512, 512);
        const d = imgData.data;
        let s = 0x9e3779b9;
        const nextByte = () => {
          s ^= s << 13;
          s ^= s >>> 17;
          s ^= s << 5;
          return (s >>> 24) & 255;
        };
        for (let i = 0; i < d.length; i += 4) {
          const n = (nextByte() + nextByte() + nextByte()) / 3;
          if (n > 132) {
            d[i] = 204;
            d[i + 1] = 216;
            d[i + 2] = 207;
            d[i + 3] = Math.min(42, Math.round((n - 132) * 0.52));
          } else if (n < 122) {
            d[i] = 6;
            d[i + 1] = 9;
            d[i + 2] = 8;
            d[i + 3] = Math.min(46, Math.round((122 - n) * 0.52));
          } else {
            d[i + 3] = 0;
          }
        }
        gctx.putImageData(imgData, 0, 0);
      }
      cacheHost._vfGrain = gTile;
    }
    ctx.save();
    const grainPat = ctx.createPattern(cacheHost._vfGrain, "repeat");
    if (grainPat) {
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = grainPat;
      ctx.fillRect(0, 0, W, H);
    }
    ctx.restore();

    if (options.title.trim()) {
      drawFrameTitle(ctx, options, Math.min(H - 54, py + ph + 62), pw, "rgba(244,240,232,0.9)", env.scale);
    }
    drawCreditMark(ctx, W / 2, H - 24, creditsText, "rgba(244,240,232,0.52)", logoDark);
    return;
  }

  if (preset.id === "medium-67") {
    // 120 Medium Format 6x7 Negative Rebate: hand-filed organic darkroom carrier edge,
    // glowing amber-orange rebate codes & bottom triangle arrows, crisp winged center reticle
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, W, H);
    const slot = activeSlots[0];
    const px = Math.round(W * slot.x);
    const py = Math.round(H * slot.y);
    const pw = Math.round(W * slot.w);
    const ph = Math.round(H * slot.h);
    const tile = await renderDevelopedTile(photos[0], pw, ph, env);

    // Deterministic hand-filed darkroom negative-carrier ragged perimeter path
    let seed = 67120;
    const rng = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const cornerR = Math.round(Math.min(pw, ph) * 0.024);
    const traceOrganicCarrier = () => {
      const pts: { x: number; y: number }[] = [];
      const hSteps = 34;
      const vSteps = 26;
      // Top edge (left to right)
      for (let i = 0; i <= hSteps; i++) {
        const t = i / hSteps;
        const x = px + cornerR + (pw - cornerR * 2) * t;
        const burr = Math.sin(t * Math.PI * 5.2) * 1.4 + (rng() - 0.5) * 3.4;
        pts.push({ x, y: py + burr });
      }
      // Top-right organic filed corner
      pts.push({ x: px + pw - cornerR * 0.25 + (rng() - 0.5) * 2.5, y: py + cornerR * 0.28 + (rng() - 0.5) * 2.5 });
      // Right edge (top to bottom) with subtle carrier file irregularity
      for (let i = 0; i <= vSteps; i++) {
        const t = i / vSteps;
        const y = py + cornerR + (ph - cornerR * 2) * t;
        const notch = Math.abs(t - 0.72) < 0.022 ? -3.8 : 0;
        const burr = Math.sin(t * Math.PI * 4.4) * 1.5 + (rng() - 0.5) * 3.2 + notch;
        pts.push({ x: px + pw + burr, y });
      }
      // Bottom-right organic corner
      pts.push({ x: px + pw - cornerR * 0.3 + (rng() - 0.5) * 2.5, y: py + ph - cornerR * 0.28 + (rng() - 0.5) * 2.5 });
      // Bottom edge (right to left)
      for (let i = 0; i <= hSteps; i++) {
        const t = i / hSteps;
        const x = px + pw - cornerR - (pw - cornerR * 2) * t;
        const burr = Math.sin(t * Math.PI * 4.8) * 1.4 + (rng() - 0.5) * 3.4;
        pts.push({ x, y: py + ph + burr });
      }
      // Bottom-left organic corner
      pts.push({ x: px + cornerR * 0.28 + (rng() - 0.5) * 2.5, y: py + ph - cornerR * 0.28 + (rng() - 0.5) * 2.5 });
      // Left edge (bottom to top) with subtle carrier file irregularity
      for (let i = 0; i <= vSteps; i++) {
        const t = i / vSteps;
        const y = py + ph - cornerR - (ph - cornerR * 2) * t;
        const notch = Math.abs(t - 0.7) < 0.022 ? 3.8 : 0;
        const burr = Math.sin(t * Math.PI * 4.1) * 1.5 + (rng() - 0.5) * 3.2 + notch;
        pts.push({ x: px + burr, y });
      }
      // Top-left organic corner
      pts.push({ x: px + cornerR * 0.26 + (rng() - 0.5) * 2.5, y: py + cornerR * 0.26 + (rng() - 0.5) * 2.5 });

      ctx.beginPath();
      const first = pts[0];
      const last = pts[pts.length - 1];
      ctx.moveTo((last.x + first.x) / 2, (last.y + first.y) / 2);
      for (let i = 0; i < pts.length; i++) {
        const cur = pts[i];
        const next = pts[(i + 1) % pts.length];
        ctx.quadraticCurveTo(cur.x, cur.y, (cur.x + next.x) / 2, (cur.y + next.y) / 2);
      }
      ctx.closePath();
    };

    // Clip photograph to hand-filed carrier opening + feather soft darkroom mask falloff
    ctx.save();
    traceOrganicCarrier();
    ctx.clip();
    ctx.drawImage(tile, px, py, pw, ph);

    const edgeFeather = Math.round(Math.min(pw, ph) * 0.038);
    const topV = ctx.createLinearGradient(0, py, 0, py + edgeFeather);
    topV.addColorStop(0, "rgba(0,0,0,0.68)");
    topV.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = topV;
    ctx.fillRect(px, py, pw, edgeFeather);

    const botV = ctx.createLinearGradient(0, py + ph, 0, py + ph - edgeFeather * 1.6);
    botV.addColorStop(0, "rgba(0,0,0,0.78)");
    botV.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = botV;
    ctx.fillRect(px, py + ph - edgeFeather * 1.6, pw, edgeFeather * 1.6);

    const leftV = ctx.createLinearGradient(px, 0, px + edgeFeather * 0.9, 0);
    leftV.addColorStop(0, "rgba(0,0,0,0.56)");
    leftV.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = leftV;
    ctx.fillRect(px, py, edgeFeather * 0.9, ph);

    const rightV = ctx.createLinearGradient(px + pw, 0, px + pw - edgeFeather * 0.9, 0);
    rightV.addColorStop(0, "rgba(0,0,0,0.56)");
    rightV.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = rightV;
    ctx.fillRect(px + pw - edgeFeather * 0.9, py, edgeFeather * 0.9, ph);

    // Subtle feathered dark perimeter stroke mimicking darkroom carrier light falloff
    ctx.strokeStyle = "rgba(0, 0, 0, 0.85)";
    ctx.lineWidth = 8;
    ctx.shadowColor = "#000000";
    ctx.shadowBlur = 12;
    ctx.stroke();

    // Subtle dark optical HUD readout tucked into the lower center edge of the frame
    if (ph >= 340) {
      const hudY = py + ph - 22;
      const hudGrad = ctx.createRadialGradient(px + pw / 2, hudY, 18, px + pw / 2, hudY, pw * 0.28);
      hudGrad.addColorStop(0, "rgba(0,0,0,0.76)");
      hudGrad.addColorStop(1, "rgba(0,0,0,0)");
      ctx.shadowBlur = 0;
      ctx.fillStyle = hudGrad;
      ctx.fillRect(px + pw * 0.22, py + ph - 58, pw * 0.56, 58);

      // Minimal white optical exposure meter bars + focal badge (or user subtitle)
      const iconX = px + pw / 2 - 44;
      ctx.fillStyle = "rgba(244, 242, 236, 0.88)";
      for (let b = -2; b <= 2; b++) {
        const bw = b === 0 ? 14 : Math.abs(b) === 1 ? 10 : 6;
        ctx.fillRect(iconX - bw / 2, hudY - 6 + b * 4.5, bw, 1.8);
      }
      ctx.font = '500 15px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      const hudLabel = options.subtitle?.trim() ? options.subtitle.trim().toUpperCase() : "6×7   ·   120MM";
      ctx.fillText(hudLabel, iconX + 16, hudY - 4, pw * 0.36);
    }
    ctx.restore();

    // Crisp white optical center reticle with side wings (— □ —)
    const rcx = px + pw / 2;
    const rcy = py + ph / 2;
    const boxS = Math.max(20, Math.round(Math.min(pw, ph) * 0.052));
    const halfS = boxS / 2;
    const wingGap = Math.round(boxS * 0.42);
    const wingLen = Math.round(boxS * 0.78);
    const traceReticle = () => {
      ctx.beginPath();
      ctx.rect(rcx - halfS, rcy - halfS, boxS, boxS);
      ctx.moveTo(rcx - halfS - wingGap - wingLen, rcy);
      ctx.lineTo(rcx - halfS - wingGap, rcy);
      ctx.moveTo(rcx + halfS + wingGap, rcy);
      ctx.lineTo(rcx + halfS + wingGap + wingLen, rcy);
    };
    ctx.save();
    ctx.strokeStyle = "rgba(0, 0, 0, 0.42)";
    ctx.lineWidth = 3.2;
    traceReticle();
    ctx.stroke();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.92)";
    ctx.lineWidth = 1.6;
    traceReticle();
    ctx.stroke();
    ctx.restore();

    // Vivid glowing amber-orange 120 rebate codes & bottom triangle arrows with warm orange halation glow
    const stockSpec = getFilmStock(photos[0].recipe.stock);
    const frameNum = photos[0].frameNumber ?? 43;
    const prevFrame = Math.max(1, frameNum - 1);
    const drawGlowingAmber = (drawFn: () => void) => {
      ctx.save();
      ctx.fillStyle = "rgba(255, 128, 32, 0.56)";
      ctx.shadowColor = "rgba(255, 108, 18, 0.92)";
      ctx.shadowBlur = 14;
      drawFn();
      ctx.fillStyle = "#f7ae52";
      ctx.shadowColor = "rgba(255, 146, 44, 0.76)";
      ctx.shadowBlur = 4;
      drawFn();
      ctx.restore();
    };

    const topOffset = Math.min(36, Math.max(24, Math.round(py * 0.42)));
    const topRebFont = Math.round(Math.max(17, Math.min(22, topOffset * 0.64)));
    const topRebY = Math.max(22, py - topOffset);
    const stockCode = `TROUVAILLE FILM ${stockSpec.iso}`;
    const rightStockCode = pw < 680 ? `120 · ${stockSpec.iso}` : stockCode;

    drawGlowingAmber(() => {
      ctx.font = `700 ${topRebFont}px "SF Pro Display", -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif`;
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";
      ctx.fillText(String(prevFrame).padStart(2, "0"), 4, topRebY);
      ctx.fillText(stockCode, Math.round(px + pw * 0.055), topRebY);
      ctx.textAlign = "center";
      ctx.fillText(String(frameNum).padStart(2, "0"), Math.round(px + pw * 0.6), topRebY);
      ctx.textAlign = "right";
      ctx.fillText(rightStockCode, Math.min(W - 18, Math.round(px + pw + 26)), topRebY);
    });

    // Bottom glowing orange triangle arrows (► 2  ►  ►)
    const botSpace = H - (py + ph);
    const tightBotRebate = botSpace < 105;
    const botOffset = tightBotRebate
      ? Math.max(18, Math.round(botSpace * 0.34))
      : Math.min(38, Math.max(26, Math.round(botSpace * 0.44)));
    const botRebY = Math.min(H - (tightBotRebate && creditsText ? 34 : 22), py + ph + botOffset);
    const triW = Math.round(Math.max(20, Math.min(26, botOffset * 0.72)));
    const triH = Math.round(triW * 0.54);
    const drawArrow = (ax: number, ay: number) => {
      ctx.beginPath();
      ctx.moveTo(ax, ay - triH / 2);
      ctx.lineTo(ax + triW, ay);
      ctx.lineTo(ax, ay + triH / 2);
      ctx.closePath();
      ctx.fill();
    };
    const botDigit = String((frameNum % 9) + 1);
    const arrow1X = Math.round(px + pw * 0.24);
    const arrow2X = Math.round(px + pw * 0.65);
    const arrow3X = Math.min(W - triW - 10, Math.round(px + pw + 48));

    drawGlowingAmber(() => {
      drawArrow(arrow1X, botRebY);
      ctx.font = `700 ${Math.round(topRebFont * 0.96)}px "SF Pro Display", -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif`;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(botDigit, arrow1X + triW + 10, botRebY + 1);
      drawArrow(arrow2X, botRebY);
      drawArrow(arrow3X, botRebY);
    });

    if (options.title.trim()) {
      ctx.save();
      ctx.fillStyle = "rgba(244, 240, 232, 0.9)";
      ctx.font = getTitleFontCss(options.titleFont, 30);
      ctx.textAlign = "center";
      ctx.fillText(options.title.trim(), W / 2, Math.min(H - 28, botRebY + Math.max(26, Math.round(botSpace * 0.34))), pw);
      ctx.restore();
    }
    if (tightBotRebate && creditsText.trim()) {
      ctx.save();
      ctx.font = '600 13px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
      ctx.fillStyle = "rgba(244,240,232,0.4)";
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      ctx.fillText(creditsText.split("").join("\u200A"), W / 2, H - 9, W * 0.88);
      ctx.restore();
    } else {
      drawCreditMark(ctx, W / 2, H - 12, creditsText, "rgba(244,240,232,0.46)", logoDark);
    }
    return;
  }

  if (preset.id === "super-8") {
    // Authentic Super 8 Motion-Picture Gate: 4:3 landscape gate with organic projector matte corners
    // and enlarged ~26% left registration sprocket biting organically into photo with golden halation bloom
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, W, H);
    const slot = activeSlots[0];
    const px = Math.round(W * slot.x);
    const py = Math.round(H * slot.y);
    const pw = Math.round(W * slot.w);
    const ph = Math.round(H * slot.h);
    const tile = await renderDevelopedTile(photos[0], pw, ph, env);

    // Organic Super 8 projector aperture matte path (soft asymmetrical corners + subtle hand-cut edge curve)
    let seed = 8808;
    const rng = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const r = Math.round(Math.min(pw, ph) * 0.044);
    const traceSuper8Gate = () => {
      ctx.beginPath();
      // Start top-left after organic corner curve
      ctx.moveTo(px + r * 1.06, py + 0.8);
      // Top edge with subtle organic projector curvature
      ctx.bezierCurveTo(
        px + pw * 0.34, py - 1.2 + (rng() - 0.5) * 1.4,
        px + pw * 0.68, py + 1.4 + (rng() - 0.5) * 1.4,
        px + pw - r * 1.02, py + 0.6,
      );
      // Top-right organic matte curve
      ctx.bezierCurveTo(
        px + pw - r * 0.28, py + 0.4,
        px + pw - 0.4, py + r * 0.32,
        px + pw - 0.6, py + r * 1.08,
      );
      // Right edge
      ctx.bezierCurveTo(
        px + pw + 1.1, py + ph * 0.35,
        px + pw - 1.2, py + ph * 0.68,
        px + pw - 0.8, py + ph - r * 1.05,
      );
      // Bottom-right organic matte curve
      ctx.bezierCurveTo(
        px + pw - 0.4, py + ph - r * 0.3,
        px + pw - r * 0.3, py + ph - 0.5,
        px + pw - r * 1.06, py + ph - 0.6,
      );
      // Bottom edge
      ctx.bezierCurveTo(
        px + pw * 0.66, py + ph + 1.2,
        px + pw * 0.32, py + ph - 1.1,
        px + r * 1.04, py + ph - 0.5,
      );
      // Bottom-left organic matte curve
      ctx.bezierCurveTo(
        px + r * 0.28, py + ph - 0.4,
        px + 0.4, py + ph - r * 0.32,
        px + 0.6, py + ph - r * 1.06,
      );
      // Left edge
      ctx.bezierCurveTo(
        px - 1.0, py + ph * 0.66,
        px + 1.1, py + ph * 0.34,
        px + 0.6, py + r * 1.04,
      );
      // Top-left organic matte curve
      ctx.bezierCurveTo(
        px + 0.4, py + r * 0.3,
        px + r * 0.28, py + 0.4,
        px + r * 1.06, py + 0.8,
      );
      ctx.closePath();
    };

    ctx.save();
    traceSuper8Gate();
    ctx.clip();
    ctx.drawImage(tile, px, py, pw, ph);

    // Subtle soft optical projector gate edge feathering
    const feather = Math.round(Math.min(pw, ph) * 0.028);
    const tGrad = ctx.createLinearGradient(0, py, 0, py + feather);
    tGrad.addColorStop(0, "rgba(0,0,0,0.48)");
    tGrad.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = tGrad;
    ctx.fillRect(px, py, pw, feather);

    const bGrad = ctx.createLinearGradient(0, py + ph, 0, py + ph - feather);
    bGrad.addColorStop(0, "rgba(0,0,0,0.52)");
    bGrad.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = bGrad;
    ctx.fillRect(px, py + ph - feather, pw, feather);

    const lGrad = ctx.createLinearGradient(px, 0, px + feather, 0);
    lGrad.addColorStop(0, "rgba(0,0,0,0.42)");
    lGrad.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = lGrad;
    ctx.fillRect(px, py, feather, ph);

    const rGrad = ctx.createLinearGradient(px + pw, 0, px + pw - feather, 0);
    rGrad.addColorStop(0, "rgba(0,0,0,0.44)");
    rGrad.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = rGrad;
    ctx.fillRect(px + pw - feather, py, feather, ph);

    ctx.strokeStyle = "rgba(0, 0, 0, 0.82)";
    ctx.lineWidth = 7;
    ctx.shadowColor = "#000000";
    ctx.shadowBlur = 11;
    ctx.stroke();

    // Enlarged left Super 8 registration sprocket (~26% of gate height) with warm golden translucent halation bloom
    const spH = Math.round(ph * 0.262);
    const spW = Math.round(Math.min(W * 0.088, spH * 0.52));
    const spR = Math.round(spW * 0.26);
    const spX = Math.max(10, px - Math.round(spW * 0.54));
    const spY = py + Math.round((ph - spH) / 2);

    // Warm golden optical halation bloom spilling organically into the left edge of the photo
    const bloomX = spX + spW * 0.88;
    const bloomY = spY + spH * 0.52;
    const bloomR = Math.round(spH * 0.78);
    const halation = ctx.createRadialGradient(bloomX, bloomY, spW * 0.08, bloomX, bloomY, bloomR);
    halation.addColorStop(0, "rgba(255, 224, 146, 0.42)");
    halation.addColorStop(0.32, "rgba(244, 194, 96, 0.22)");
    halation.addColorStop(0.68, "rgba(218, 152, 54, 0.07)");
    halation.addColorStop(1, "rgba(218, 152, 54, 0)");
    ctx.shadowBlur = 0;
    ctx.fillStyle = halation;
    ctx.fillRect(px, spY - spH * 0.5, bloomR * 1.4, spH * 2);
    ctx.restore();

    // Translucent right-half overlap tint inside the sprocket + pitch-black left half outside gate
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(spX, spY, spW, spH, spR);
    ctx.clip();
    // Solid pure black on the rebate side outside the photo
    ctx.fillStyle = "#000000";
    ctx.fillRect(spX, spY, Math.max(0, px - spX + 1), spH);
    // Soft translucent warm shadow inside the photo-overlap side (keeping photo organically visible like real scan)
    const overlapGrad = ctx.createLinearGradient(px, spY, spX + spW, spY);
    overlapGrad.addColorStop(0, "rgba(12, 9, 5, 0.34)");
    overlapGrad.addColorStop(0.65, "rgba(28, 22, 12, 0.14)");
    overlapGrad.addColorStop(1, "rgba(255, 224, 148, 0.18)");
    ctx.fillStyle = overlapGrad;
    ctx.fillRect(px, spY, Math.max(0, spX + spW - px), spH);
    ctx.restore();

    // Luminous multi-pass warm golden-metallic sprocket rim
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(spX, spY, spW, spH, spR);
    ctx.shadowColor = "rgba(246, 196, 94, 0.85)";
    ctx.shadowBlur = 16;
    ctx.strokeStyle = "rgba(242, 198, 108, 0.52)";
    ctx.lineWidth = 4.2;
    ctx.stroke();

    const rimGrad = ctx.createLinearGradient(spX, spY, spX + spW, spY + spH * 0.32);
    rimGrad.addColorStop(0, "rgba(198, 182, 152, 0.66)");
    rimGrad.addColorStop(0.52, "rgba(248, 224, 158, 0.92)");
    rimGrad.addColorStop(1, "rgba(255, 242, 198, 0.96)");
    ctx.shadowColor = "rgba(248, 208, 122, 0.7)";
    ctx.shadowBlur = 6;
    ctx.strokeStyle = rimGrad;
    ctx.lineWidth = 2.3;
    ctx.stroke();

    // Concentrated warm-white optical specular hotspot along the gate-intersection shoulder & right edge
    ctx.strokeStyle = "rgba(255, 250, 232, 0.78)";
    ctx.shadowColor = "rgba(255, 230, 160, 0.9)";
    ctx.shadowBlur = 8;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(px - 4, spY + 0.5);
    ctx.lineTo(spX + spW - spR * 0.7, spY + 0.5);
    ctx.moveTo(spX + spW - 0.5, spY + spH * 0.28);
    ctx.lineTo(spX + spW - 0.5, spY + spH * 0.76);
    ctx.stroke();
    ctx.restore();

    if (options.title.trim()) {
      drawFrameTitle(ctx, options, Math.min(H - 42, py + ph + 52), pw, "rgba(244,240,232,0.9)", env.scale);
    }
    const super8BotSpace = H - (py + ph);
    drawCreditMark(ctx, W / 2, H - 18, creditsText, "rgba(244,240,232,0.48)", super8BotSpace >= 96 ? logoDark : null);
    return;
  }

  if (preset.id === "polaroid-script") {
    // Vintage tactile Polaroid 600 with darkroom emulsion edge numerals & handwritten cursive chin note
    const darkCard = isDarkPaper(resolvedTone);
    if (darkCard) {
      ctx.fillStyle = "#eae6de";
      ctx.fillRect(0, 0, W, H);
      paintPaperMicroTexture(ctx, W, H, false);
    } else {
      const bgGrad = ctx.createRadialGradient(W * 0.5, H * 0.42, W * 0.08, W * 0.5, H * 0.5, Math.max(W, H) * 0.72);
      bgGrad.addColorStop(0, "#1e1e21");
      bgGrad.addColorStop(1, "#0e0e10");
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, W, H);
      paintPaperMicroTexture(ctx, W, H, true);
    }

    const cardRect = getInstantCardRect("polaroid-script", options.aspect);
    const cx = Math.round(W * cardRect.x);
    const cy = Math.round(H * cardRect.y);
    const cardW = Math.round(W * cardRect.w);
    const cardH = Math.round(H * cardRect.h);
    drawInstantCardSurface(ctx, cx, cy, cardW, cardH, 6, resolvedTone, W, H);

    const slot = activeSlots[0];
    const px = Math.round(W * slot.x);
    const py = Math.round(H * slot.y);
    const pw = Math.round(W * slot.w);
    const ph = Math.round(H * slot.h);
    const tile = await renderDevelopedTile(photos[0], pw, ph, env);
    drawInstantEmulsionWindow(ctx, tile, px, py, pw, ph, 3, darkCard);

    // Subtle vintage debossed emulsion edge numerals below photo window (zero brand trademarks)
    const chinTop = py + ph;
    const chinH = cy + cardH - chinTop;
    const stampInk = darkCard ? "rgba(243,239,230,0.34)" : "rgba(38,34,28,0.32)";
    ctx.save();
    ctx.fillStyle = stampInk;
    ctx.font = '600 13px ui-monospace, "SF Mono", Menlo, monospace';
    ctx.textAlign = "left";
    ctx.fillText(formatFilmDateStamp(photos[0].createdAt, "numeric").replace(/\s+/g, ""), px + 4, chinTop + 18);
    ctx.textAlign = "right";
    const stockSpec = getFilmStock(photos[0].recipe.stock);
    ctx.fillText(`${stockSpec.name.toUpperCase()} · ${stockSpec.iso}`, px + pw - 4, chinTop + 18);

    const note = getFieldText(options, "title");
    if (note) {
      ctx.fillStyle = darkCard ? "#f5f1e8" : "#1d2128";
      ctx.textAlign = "center";
      const noteFont = options.titleFont === "instrument-italic"
        ? `400 ${Math.round(Math.min(58, chinH * 0.34))}px "Caveat", "Bradley Hand", "Noteworthy", cursive`
        : getTitleFontCss(options.titleFont, Math.round(Math.min(52, chinH * 0.3)));
      ctx.font = noteFont;
      ctx.fillText(note, W / 2, chinTop + Math.round(chinH * 0.66), pw * 0.96);
    }
    ctx.restore();
    drawCreditMark(ctx, W / 2, H - 26, creditsText, darkCard ? "#5c544a" : "rgba(244,240,232,0.56)", darkCard ? logoLight : logoDark);
    return;
  }

  if (preset.id === "polaroid-aura") {
    // Dual-Mode Matte Instant Card:
    // - Dark/default tones (black, obsidian, royal-blue, burgundy): dark auto-sampled atmospheric gradient + 1:1 matte warm-taupe card
    // - Light/paper tones (ivory, white, sage): clean solid off-white gallery canvas + flat matte warm-taupe portrait ~3:4 card
    const darkMode = isDarkPaper(resolvedTone);
    const logoMarkDark = options.logoMarkDark !== undefined
      ? options.logoMarkDark
      : await getLogoMarkDark();
    const drawWideTrackedRight = (
      raw: string,
      rightX: number,
      baselineY: number,
      fontSize: number,
      color: string,
      maxWidth: number,
    ) => {
      const chars = raw.toUpperCase().split("");
      if (!chars.length) return;
      ctx.save();
      ctx.fillStyle = color;
      ctx.font = `500 ${fontSize}px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif`;
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      let tracking = Math.round(fontSize * 0.52);
      const measureTracked = (gap: number) =>
        chars.reduce((acc, ch, idx) => acc + ctx.measureText(ch).width + (idx < chars.length - 1 ? gap : 0), 0);
      let totalW = measureTracked(tracking);
      if (totalW > maxWidth && chars.length > 1) {
        const glyphsW = measureTracked(0);
        tracking = Math.max(2, Math.floor((maxWidth - glyphsW) / (chars.length - 1)));
        totalW = measureTracked(tracking);
      }
      const scaleX = totalW > maxWidth ? maxWidth / totalW : 1;
      let cursorX = rightX - totalW * scaleX;
      for (const ch of chars) {
        ctx.fillText(ch, cursorX, baselineY);
        cursorX += (ctx.measureText(ch).width + tracking) * scaleX;
      }
      ctx.restore();
    };

    let cx: number;
    let cy: number;
    let cardW: number;
    let cardH: number;
    let px: number;
    let py: number;
    let pw: number;
    let ph: number;
    let tile: HTMLCanvasElement;

    if (darkMode) {
      const slot = activeSlots[0];
      px = Math.round(W * slot.x);
      py = Math.round(H * slot.y);
      pw = Math.round(W * slot.w);
      ph = Math.round(H * slot.h);
      tile = await renderDevelopedTile(photos[0], pw, ph, env);
      const palette = getCachedPhotoPalette(photos[0], tile, env);

      const auraGrad = ctx.createLinearGradient(0, 0, 0, H);
      if (resolvedTone === "royal-blue") {
        auraGrad.addColorStop(0, palette.topCss);
        auraGrad.addColorStop(0.42, "#1f325c");
        auraGrad.addColorStop(1, "#0d1630");
      } else if (resolvedTone === "burgundy") {
        auraGrad.addColorStop(0, palette.topCss);
        auraGrad.addColorStop(0.42, "#461920");
        auraGrad.addColorStop(1, "#19070a");
      } else {
        auraGrad.addColorStop(0, palette.topCss);
        auraGrad.addColorStop(0.48, palette.midCss);
        auraGrad.addColorStop(1, palette.bottomCss);
      }
      ctx.fillStyle = auraGrad;
      ctx.fillRect(0, 0, W, H);
      paintPaperMicroTexture(ctx, W, H, true);

      const cardRect = getInstantCardRect("polaroid-aura", options.aspect);
      cx = Math.round(W * cardRect.x);
      cy = Math.round(H * cardRect.y);
      cardW = Math.round(W * cardRect.w);
      cardH = Math.round(H * cardRect.h);

      // Flat matte warm-taupe instant card with soft atmospheric shadow
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.34)";
      ctx.shadowBlur = 34;
      ctx.shadowOffsetY = 12;
      ctx.fillStyle = "#c4bdb5";
      ctx.fillRect(cx, cy, cardW, cardH);
      ctx.restore();
    } else {
      // Light/paper gallery variant: clean solid off-white/white canvas + tall matte warm-taupe portrait ~3:4 card
      ctx.fillStyle = resolvedTone === "white" ? "#ffffff" : resolvedTone === "sage" ? "#f4f6f2" : "#fcfbfa";
      ctx.fillRect(0, 0, W, H);
      if (resolvedTone === "ivory") {
        const blush = ctx.createLinearGradient(0, 0, 0, H * 0.22);
        blush.addColorStop(0, "rgba(248, 238, 236, 0.42)");
        blush.addColorStop(1, "rgba(248, 238, 236, 0)");
        ctx.fillStyle = blush;
        ctx.fillRect(0, 0, W, H * 0.22);
      }

      const ratio = getPosterRatio(options.aspect);
      const targetCardRatio = 0.646;
      let cw = 0.7;
      let ch = (cw * ratio) / targetCardRatio;
      if (ch > 0.855) {
        ch = 0.855;
        cw = (ch * targetCardRatio) / ratio;
      }
      cardW = Math.round(W * cw);
      cardH = Math.round(H * ch);
      cx = Math.round((W - cardW) / 2);
      cy = Math.round((H - cardH) / 2);

      const border = Math.round(cardW * 0.026);
      px = cx + border;
      py = cy + border;
      pw = cardW - border * 2;
      ph = Math.min(Math.round(pw / 0.75), Math.round(cardH - border - cardH * 0.148));
      tile = await renderDevelopedTile(photos[0], pw, ph, env);

      // Flat matte warm-taupe gallery card (clean razor-sharp flat print aesthetic)
      ctx.save();
      ctx.fillStyle = "#c4beb6";
      ctx.fillRect(cx, cy, cardW, cardH);
      ctx.strokeStyle = "rgba(38, 34, 30, 0.06)";
      ctx.lineWidth = 1;
      ctx.strokeRect(cx + 0.5, cy + 0.5, cardW - 1, cardH - 1);
      ctx.restore();
    }

    // Subtle clipped matte cotton texture on the warm-taupe card
    ctx.save();
    ctx.beginPath();
    ctx.rect(cx, cy, cardW, cardH);
    ctx.clip();
    paintPaperMicroTexture(ctx, W, H, false, false);
    ctx.restore();

    // Flush laminated photograph inside the matte warm-taupe card
    ctx.drawImage(tile, px, py, pw, ph);
    ctx.save();
    ctx.strokeStyle = "rgba(28, 24, 20, 0.08)";
    ctx.lineWidth = 1;
    ctx.strokeRect(px + 0.5, py + 0.5, pw - 1, ph - 1);
    ctx.restore();

    // Chin layout: left-aligned series text, bottom-left transparent Trouvaille flower-hand mark, bottom-right wide-tracked title
    const chinTop = py + ph;
    const chinH = cy + cardH - chinTop;
    const ink = "#171614";
    const series = getFieldText(options, "subtitle");
    const printTitle = getFieldText(options, "title");
    const seriesFont = Math.round(Math.max(15, Math.min(20, chinH * 0.132)));
    const titleFont = Math.round(Math.max(17, Math.min(22, chinH * 0.145)));
    const bottomRowY = cy + cardH - Math.round(chinH * 0.14);

    ctx.save();
    if (series) {
      ctx.fillStyle = ink;
      ctx.font = `500 ${seriesFont}px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif`;
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      ctx.fillText(series.toUpperCase(), px, chinTop + Math.round(chinH * 0.28), pw * 0.94);
    }
    if (logoMarkDark && logoMarkDark.naturalWidth > 0 && logoMarkDark.naturalHeight > 0) {
      const markH = Math.round(Math.max(28, Math.min(34, chinH * 0.175)));
      const markW = Math.round(markH * (logoMarkDark.naturalWidth / logoMarkDark.naturalHeight));
      ctx.save();
      ctx.globalAlpha = 0.82;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(logoMarkDark, px, bottomRowY - markH + 2, markW, markH);
      ctx.restore();
    }
    if (printTitle) {
      drawWideTrackedRight(printTitle, px + pw, bottomRowY, titleFont, ink, pw * 0.56);
    }
    ctx.restore();

    drawCreditMark(
      ctx,
      W / 2,
      H - 22,
      creditsText,
      darkMode ? "rgba(255,253,248,0.58)" : "rgba(62,58,52,0.52)",
      darkMode ? logoDark : logoLight,
    );
    return;
  }

  if (preset.id === "polaroid-stack") {
    // Layered 2-photo Polaroid composition:
    // 1) Creased left matted portrait print -> 2) 3D 2x4 folded archival paper sheet -> 3) Foreground Polaroid + metallic silver bulldog clip
    const slot0 = activeSlots[0];
    const slot1 = activeSlots[1];
    const bX = Math.round(W * slot0.x);
    const bY = Math.round(H * slot0.y);
    const bW = Math.round(W * slot0.w);
    const bH = Math.round(H * slot0.h);

    const fCard = getPolaroidStackFrontCard(options.aspect);
    const fcx = Math.round(W * fCard.x);
    const fcy = Math.round(H * fCard.y);
    const fcw = Math.round(W * fCard.w);
    const fch = Math.round(H * fCard.h);

    // Layer 1: Left matted portrait photograph with subtle vintage paper fold creases
    const matPad = Math.round(Math.min(bW, bH) * 0.036);
    const matX = bX - matPad;
    const matY = bY - matPad;
    const matW = bW + matPad * 2;
    const matH = bH + matPad * 2;

    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.42)";
    ctx.shadowBlur = 28;
    ctx.shadowOffsetY = 10;
    ctx.fillStyle = "#e9e7e3";
    ctx.fillRect(matX, matY, matW, matH);
    ctx.restore();

    const backTile = await renderDevelopedTile(photos[0], bW, bH, env);
    ctx.drawImage(backTile, bX, bY, bW, bH);

    // Subtle horizontal fold crease shadows across the left portrait print & matte edge
    ctx.save();
    ctx.beginPath();
    ctx.rect(matX, matY, matW, matH);
    ctx.clip();
    for (const [frac, alpha] of [[0.3, 1.0], [0.68, 0.58]] as const) {
      const cyLine = bY + Math.round(bH * frac);
      const ridgeG = ctx.createLinearGradient(0, cyLine - 9, 0, cyLine);
      ridgeG.addColorStop(0, "rgba(255,255,255,0)");
      ridgeG.addColorStop(1, `rgba(255,255,255,${0.2 * alpha})`);
      ctx.fillStyle = ridgeG;
      ctx.fillRect(matX, cyLine - 9, matW, 9);

      ctx.fillStyle = `rgba(255,255,255,${0.26 * alpha})`;
      ctx.fillRect(matX, cyLine - 1, matW, 1.5);
      ctx.fillStyle = `rgba(14,12,10,${0.26 * alpha})`;
      ctx.fillRect(matX, cyLine + 0.5, matW, 1.5);

      const valleyG = ctx.createLinearGradient(0, cyLine + 2, 0, cyLine + 16);
      valleyG.addColorStop(0, `rgba(12,10,8,${0.24 * alpha})`);
      valleyG.addColorStop(1, "rgba(12,10,8,0)");
      ctx.fillStyle = valleyG;
      ctx.fillRect(matX, cyLine + 2, matW, 14);
    }
    paintPaperMicroTexture(ctx, W, H, false, false);
    ctx.restore();

    // Layer 2: Right white 2x4 folded archival paper sheet (staggered higher top & higher bottom than left photo)
    const sheetX = Math.round(W * 0.412);
    const sheetW = Math.round(W * 0.475);
    const sheetY = Math.max(Math.round(H * 0.08), Math.round(bY - bH * 0.21));
    const sheetBot = Math.round(fcy + fch - fch * 0.105);
    const sheetH = Math.max(Math.round(H * 0.36), sheetBot - sheetY);

    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.46)";
    ctx.shadowBlur = 32;
    ctx.shadowOffsetX = -6;
    ctx.shadowOffsetY = 12;
    ctx.fillStyle = "#f9f9f7";
    ctx.fillRect(sheetX, sheetY, sheetW, sheetH);
    ctx.restore();

    // Deepened 3D 2x4 folded paper panel shading, creases, and pinched fold intersections
    ctx.save();
    ctx.beginPath();
    ctx.rect(sheetX, sheetY, sheetW, sheetH);
    ctx.clip();

    const colW = sheetW / 2;
    const rowH = sheetH / 4;
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 2; c++) {
        const px0 = sheetX + c * colW;
        const py0 = sheetY + r * rowH;
        const facet = ctx.createLinearGradient(px0, py0, px0 + colW, py0 + rowH);
        const odd = (r + c) % 2 === 0;
        if (odd) {
          facet.addColorStop(0, "rgba(255,255,255,0.22)");
          facet.addColorStop(0.55, "rgba(22,22,26,0.008)");
          facet.addColorStop(1, "rgba(20,22,28,0.042)");
        } else {
          facet.addColorStop(0, "rgba(20,22,28,0.036)");
          facet.addColorStop(0.5, "rgba(255,255,255,0.04)");
          facet.addColorStop(1, "rgba(20,22,28,0.018)");
        }
        ctx.fillStyle = facet;
        ctx.fillRect(px0, py0, colW + 1, rowH + 1);
      }
    }

    // 3 horizontal creases (25%, 50%, 75%) with directional shadow + bright ridge catchlight
    const foldYs = [0.25, 0.5, 0.75].map((f) => sheetY + Math.round(sheetH * f));
    for (let idx = 0; idx < foldYs.length; idx++) {
      const fy = foldYs[idx];
      const depth = idx === 0 ? 1.15 : 0.92;
      const topSh = ctx.createLinearGradient(0, fy - 16, 0, fy);
      topSh.addColorStop(0, "rgba(20,20,24,0)");
      topSh.addColorStop(1, `rgba(20,20,24,${0.1 * depth})`);
      ctx.fillStyle = topSh;
      ctx.fillRect(sheetX, fy - 16, sheetW, 16);

      ctx.fillStyle = `rgba(26,26,30,${0.15 * depth})`;
      ctx.fillRect(sheetX, fy - 0.8, sheetW, 1.8);

      const botHi = ctx.createLinearGradient(0, fy + 1, 0, fy + 10);
      botHi.addColorStop(0, "rgba(255,255,255,0.92)");
      botHi.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = botHi;
      ctx.fillRect(sheetX, fy + 1, sheetW, 9);
    }

    // 1 center vertical crease (50%)
    const vx = sheetX + Math.round(sheetW * 0.5);
    const leftSh = ctx.createLinearGradient(vx - 14, 0, vx, 0);
    leftSh.addColorStop(0, "rgba(20,20,24,0)");
    leftSh.addColorStop(1, "rgba(20,20,24,0.08)");
    ctx.fillStyle = leftSh;
    ctx.fillRect(vx - 14, sheetY, 14, sheetH);

    ctx.fillStyle = "rgba(26,26,30,0.12)";
    ctx.fillRect(vx - 0.8, sheetY, 1.6, sheetH);

    const rightHi = ctx.createLinearGradient(vx + 1, 0, vx + 11, 0);
    rightHi.addColorStop(0, "rgba(255,255,255,0.88)");
    rightHi.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = rightHi;
    ctx.fillRect(vx + 1, sheetY, 10, sheetH);

    // Subtle pinched fold dimples at the 3 horizontal-vertical intersections
    for (const fy of foldYs) {
      const pinch = ctx.createRadialGradient(vx, fy, 1, vx, fy, 14);
      pinch.addColorStop(0, "rgba(18,18,22,0.12)");
      pinch.addColorStop(0.45, "rgba(255,255,255,0.34)");
      pinch.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = pinch;
      ctx.beginPath();
      ctx.arc(vx, fy, 14, 0, Math.PI * 2);
      ctx.fill();
    }

    paintPaperMicroTexture(ctx, W, H, false, false);
    ctx.restore();

    // Editable archival sheet typography: top-left collection title, mid-right "Made by", bottom-right trademark-free brand
    const colLabel = getFieldText(options, "title");
    const madeByLabel = getFieldText(options, "madeBy");
    const archiveNote = getFieldText(options, "subtitle");
    ctx.save();
    ctx.fillStyle = "#1f1e1c";
    if (colLabel) {
      ctx.font = '500 18px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif';
      ctx.textAlign = "left";
      ctx.fillText(colLabel, sheetX + 24, sheetY + 44, sheetW - 48);
    }
    if (madeByLabel) {
      ctx.fillStyle = "#22211e";
      ctx.font = '500 17px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif';
      ctx.textAlign = "left";
      const madeByY = Math.min(fcy - 22, sheetY + Math.round(sheetH * 0.37));
      ctx.fillText(madeByLabel, sheetX + Math.round(sheetW * 0.57), madeByY, sheetW * 0.38);
    }
    if (archiveNote) {
      ctx.fillStyle = "#1f1e1c";
      ctx.font = '600 16px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif';
      ctx.textAlign = "right";
      ctx.fillText(archiveNote.toUpperCase(), sheetX + sheetW - 22, sheetY + sheetH - 22, sheetW - 44);
    }
    ctx.restore();

    // Layer 3: Foreground dimensional white Polaroid card holding Photo 2
    drawInstantCardSurface(ctx, fcx, fcy, fcw, fch, 2, "white", W, H);
    const fpx = Math.round(W * slot1.x);
    const fpy = Math.round(H * slot1.y);
    const fpw = Math.round(W * slot1.w);
    const fph = Math.round(H * slot1.h);
    const frontTile = await renderDevelopedTile(photos[1] ?? photos[0], fpw, fph, env);
    drawInstantEmulsionWindow(ctx, frontTile, fpx, fpy, fpw, fph, 1, false);

    // Layer 4: Realistic metallic silver bulldog/binder clip gripping top-center edge of the front Polaroid
    const clipCX = Math.round(fcx + fcw * 0.5);
    const jawW = Math.round(fcw * 0.215);
    const jawH = Math.max(12, Math.round(fcw * 0.044));
    const jawX = clipCX - Math.round(jawW / 2);
    const jawY = fcy - Math.round(jawH * 0.28);
    const archW = Math.round(jawW * 0.54);
    const archH = Math.round(jawW * 0.48);

    const traceClipHandle = () => {
      const topR = Math.round(archW * 0.34);
      const topY = fcy - archH;
      const baseHalf = Math.round(archW * 0.52);
      const topHalf = Math.round(archW * 0.34);
      ctx.beginPath();
      ctx.moveTo(clipCX - baseHalf, jawY + 2);
      ctx.quadraticCurveTo(clipCX - baseHalf * 0.9, topY + archH * 0.45, clipCX - topHalf, topY + topR);
      ctx.arc(clipCX, topY + topR, topHalf, Math.PI, 0, false);
      ctx.quadraticCurveTo(clipCX + baseHalf * 0.9, topY + archH * 0.45, clipCX + baseHalf, jawY + 2);
      ctx.closePath();
    };

    // Clip cast drop shadow onto the white folded sheet & top edge of Polaroid
    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.36)";
    ctx.shadowBlur = 12;
    ctx.shadowOffsetX = -2;
    ctx.shadowOffsetY = 6;
    ctx.fillStyle = "#b8bcc2";
    traceClipHandle();
    ctx.fill();
    ctx.beginPath();
    ctx.roundRect(jawX, jawY, jawW, jawH, 4);
    ctx.fill();
    ctx.restore();

    // Brushed metallic chrome arch handle
    ctx.save();
    const archGrad = ctx.createLinearGradient(clipCX - archW / 2, fcy - archH, clipCX + archW / 2, jawY);
    archGrad.addColorStop(0, "#6c7077");
    archGrad.addColorStop(0.22, "#dfe3e8");
    archGrad.addColorStop(0.42, "#ffffff");
    archGrad.addColorStop(0.62, "#8a8f98");
    archGrad.addColorStop(0.84, "#e6e9ee");
    archGrad.addColorStop(1, "#5c6068");
    ctx.fillStyle = archGrad;
    traceClipHandle();
    ctx.fill();
    ctx.strokeStyle = "rgba(56, 60, 66, 0.55)";
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Central punched hole inside the chrome handle arch (showing paper behind + metallic inner rim)
    const holeW = Math.round(archW * 0.34);
    const holeH = Math.round(archH * 0.42);
    const holeX = clipCX - Math.round(holeW / 2);
    const holeY = fcy - Math.round(archH * 0.68);
    ctx.fillStyle = "#f2f2f0";
    ctx.beginPath();
    ctx.roundRect(holeX, holeY, holeW, holeH, Math.round(holeW * 0.48));
    ctx.fill();
    ctx.strokeStyle = "rgba(52, 56, 62, 0.55)";
    ctx.lineWidth = 1.3;
    ctx.stroke();
    // Specular rim catchlight along top dome of chrome arch
    ctx.strokeStyle = "rgba(255, 255, 255, 0.88)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(clipCX, fcy - archH + Math.round(archW * 0.34), Math.round(archW * 0.31), Math.PI * 1.12, Math.PI * 1.88);
    ctx.stroke();
    ctx.restore();

    // Tight dark contact shadow directly below the clamping jaw on the Polaroid white top border
    ctx.save();
    const jawShadow = ctx.createLinearGradient(0, jawY + jawH - 1, 0, jawY + jawH + 8);
    jawShadow.addColorStop(0, "rgba(0, 0, 0, 0.38)");
    jawShadow.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = jawShadow;
    ctx.fillRect(jawX + 2, jawY + jawH - 1, jawW - 4, 9);

    // Metallic horizontal clamping jaw bar with cylindrical specular chrome shading
    const jawGrad = ctx.createLinearGradient(0, jawY, 0, jawY + jawH);
    jawGrad.addColorStop(0, "#d4d8de");
    jawGrad.addColorStop(0.24, "#ffffff");
    jawGrad.addColorStop(0.52, "#9ca1a9");
    jawGrad.addColorStop(0.8, "#52565e");
    jawGrad.addColorStop(1, "#bfc4cc");
    ctx.fillStyle = jawGrad;
    ctx.beginPath();
    ctx.roundRect(jawX, jawY, jawW, jawH, 3.5);
    ctx.fill();
    ctx.strokeStyle = "rgba(44, 48, 54, 0.58)";
    ctx.lineWidth = 1.1;
    ctx.stroke();

    // Fine embossed metallic grip groove + crisp specular top highlight on the jaw
    ctx.fillStyle = "rgba(255, 255, 255, 0.82)";
    ctx.fillRect(jawX + 5, jawY + 2, jawW - 10, 1.5);
    ctx.fillStyle = "rgba(38, 42, 48, 0.42)";
    ctx.fillRect(jawX + 6, jawY + Math.round(jawH * 0.62), jawW - 12, 1.4);
    ctx.fillStyle = "rgba(255, 255, 255, 0.56)";
    ctx.fillRect(jawX + 6, jawY + Math.round(jawH * 0.62) + 1.4, jawW - 12, 1);

    // Tiny chrome hinge rivets on jaw shoulders
    for (const side of [-1, 1]) {
      ctx.fillStyle = "rgba(62, 66, 74, 0.52)";
      ctx.beginPath();
      ctx.arc(clipCX + side * Math.round(archW * 0.44), jawY + Math.round(jawH * 0.42), 2.1, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    drawCreditMark(ctx, W / 2, H - 24, creditsText, darkPaper ? "rgba(244,240,232,0.54)" : "#5c544a", darkPaper ? logoDark : logoLight);
    return;
  }

  if (preset.id === "film-trio") {
    // Three-Variant 3-Frame Film Strip (trademark-free):
    // 1) Horizontal (1:1 or 3:2): pure black canvas + solid white 3-frame strip, 3 square 1:1 windows, black edge codes, NO sprockets
    // 2) Vertical Light (9:16/4:5/3:4 + ivory/white/sage): full-bleed white Unfold strip (zero black margin), wide ~88% frames, thin white dividers, left ▲23/24/25 + TX 1920, right top/bottom codes, analog dust & scan edge
    // 3) Vertical Dark (9:16/4:5/3:4 + black/obsidian/royal-blue/burgundy): full-bleed dark negative strip, crisp white left-edge vertical codes + authentic analog film dust & scratches
    const ratio = getPosterRatio(options.aspect);
    const stockSpec = getFilmStock(photos[0].recipe.stock);
    const horizontal = ratio >= 0.95;
    const darkStrip = isDarkPaper(resolvedTone);

    if (horizontal) {
      // Pure black outer canvas with centered SOLID WHITE horizontal 3-frame strip (NO sprockets)
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, W, H);

      const first = activeSlots[0];
      const last = activeSlots[2];
      const sy = Math.round(H * first.y);
      const sh = Math.round(H * first.h);
      const rebateH = Math.round(Math.max(30, sh * 0.132));
      const padX = Math.round(W * 0.014);
      const stripX = Math.max(12, Math.round(W * first.x) - padX);
      const stripW = Math.min(W - stripX * 2, Math.round(W * (last.x + last.w - first.x)) + padX * 2);
      const stripY = Math.max(12, sy - rebateH);
      const stripH = Math.min(H - stripY - 12, sh + rebateH * 2);

      ctx.fillStyle = "#ffffff";
      ctx.fillRect(stripX, stripY, stripW, stripH);

      const slotRects: { x: number; y: number; w: number; h: number }[] = [];
      for (let i = 0; i < 3; i++) {
        const slot = activeSlots[i];
        const px = Math.round(W * slot.x);
        const py = Math.round(H * slot.y);
        const pw = Math.round(W * slot.w);
        const ph = Math.round(H * slot.h);
        slotRects.push({ x: px, y: py, w: pw, h: ph });
        const p = photos[i] ?? photos[photos.length - 1];
        const tile = await renderDevelopedTile(p, pw, ph, env);
        ctx.drawImage(tile, px, py, pw, ph);
      }

      // Crisp black edge codes + right-pointing triangles on the top & bottom white rebates
      const drawTriRight = (tx: number, ty: number, tw: number, th: number) => {
        ctx.beginPath();
        ctx.moveTo(tx, ty - th / 2);
        ctx.lineTo(tx + tw, ty);
        ctx.lineTo(tx, ty + th / 2);
        ctx.closePath();
        ctx.fill();
      };
      const topTextY = stripY + Math.round(rebateH * 0.54);
      const botTextY = sy + sh + Math.round(rebateH * 0.5);
      const [s0, s1, s2] = slotRects;
      const topCode = `TROUVAILLE ${stockSpec.iso}`;

      ctx.save();
      ctx.fillStyle = "#111111";
      ctx.font = '700 13px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif';
      ctx.textBaseline = "middle";
      ctx.textAlign = "right";
      ctx.fillText(topCode, s0.x + s0.w - 4, topTextY);
      ctx.fillText(topCode, s1.x + s1.w - 4, topTextY);

      ctx.textAlign = "left";
      const t43X = s1.x + Math.round(s1.w * 0.34);
      drawTriRight(t43X, topTextY, 13, 6);
      ctx.fillText("43", t43X + 18, topTextY + 0.5);

      const t42X = s2.x + Math.round(s2.w * 0.78);
      drawTriRight(t42X, topTextY, 13, 6);
      ctx.fillText("42", t42X + 18, topTextY + 0.5);

      const t12X = s0.x + Math.round(s0.w * 0.22);
      drawTriRight(t12X, botTextY, 13, 6);
      ctx.fillText("12", t12X + 18, botTextY + 0.5);

      ctx.textAlign = "center";
      ctx.fillText("TROUVAILLE  FF1  2010TX", s1.x + Math.round(s1.w * 0.22), botTextY + 0.5);

      ctx.textAlign = "left";
      const t11X = s1.x + Math.round(s1.w * 0.86);
      drawTriRight(t11X, botTextY, 13, 6);
      ctx.fillText("11", t11X + 18, botTextY + 0.5);
      ctx.restore();

      if (options.title.trim()) {
        drawFrameTitle(ctx, options, H - 56, W * 0.8, "#f4efe6", env.scale);
      }
      drawCreditMark(ctx, W / 2, H - 22, creditsText, "rgba(244,240,232,0.56)", logoDark);
      return;
    }

    if (!darkStrip) {
      // Variant A: Vertical full-bleed white/off-white Unfold strip (ZERO black outer margin!)
      ctx.fillStyle = resolvedTone === "white" ? "#ffffff" : resolvedTone === "sage" ? "#f4f6f2" : "#fcfbf8";
      ctx.fillRect(0, 0, W, H);
      paintPaperMicroTexture(ctx, W, H, false, false);

      const slotRects: { x: number; y: number; w: number; h: number }[] = [];
      for (let i = 0; i < 3; i++) {
        const slot = activeSlots[i];
        const px = Math.round(W * slot.x);
        const py = Math.round(H * slot.y);
        const pw = Math.round(W * slot.w);
        const ph = Math.round(H * slot.h);
        slotRects.push({ x: px, y: py, w: pw, h: ph });
        const p = photos[i] ?? photos[photos.length - 1];
        const tile = await renderDevelopedTile(p, pw, ph, env);
        ctx.drawImage(tile, px, py, pw, ph);

        // Subtle warm analog scan edge & delicate light-leak kiss on outer frames
        ctx.save();
        ctx.beginPath();
        ctx.rect(px, py, pw, ph);
        ctx.clip();
        if (i === 0) {
          const scanTop = ctx.createLinearGradient(0, py, 0, py + 7);
          scanTop.addColorStop(0, "rgba(42, 118, 122, 0.24)");
          scanTop.addColorStop(1, "rgba(42, 118, 122, 0)");
          ctx.fillStyle = scanTop;
          ctx.fillRect(px, py, pw, 7);

          const leakTop = ctx.createRadialGradient(px + 6, py + ph * 0.16, 4, px + 6, py + ph * 0.16, pw * 0.14);
          leakTop.addColorStop(0, "rgba(246, 168, 102, 0.34)");
          leakTop.addColorStop(0.55, "rgba(242, 146, 84, 0.14)");
          leakTop.addColorStop(1, "rgba(242, 146, 84, 0)");
          ctx.fillStyle = leakTop;
          ctx.fillRect(px, py, pw * 0.2, ph * 0.42);
        } else if (i === 2) {
          const scanBot = ctx.createLinearGradient(0, py + ph, 0, py + ph - 7);
          scanBot.addColorStop(0, "rgba(46, 124, 122, 0.26)");
          scanBot.addColorStop(1, "rgba(46, 124, 122, 0)");
          ctx.fillStyle = scanBot;
          ctx.fillRect(px, py + ph - 7, pw, 7);

          const leakBot = ctx.createRadialGradient(px + pw * 0.1, py + ph * 0.56, 8, px + pw * 0.14, py + ph * 0.58, pw * 0.28);
          leakBot.addColorStop(0, "rgba(246, 174, 110, 0.24)");
          leakBot.addColorStop(0.55, "rgba(240, 152, 92, 0.09)");
          leakBot.addColorStop(1, "rgba(240, 152, 92, 0)");
          ctx.fillStyle = leakBot;
          ctx.fillRect(px, py, pw * 0.45, ph);
        }
        ctx.restore();
      }

      // Subtle deterministic analog film dust specks across the 3 frames
      let dustSeed = 192023;
      const rng = () => {
        dustSeed = (Math.imul(dustSeed, 1664525) + 1013904223) >>> 0;
        return dustSeed / 4294967296;
      };
      ctx.save();
      for (const s of slotRects) {
        for (let d = 0; d < 28; d++) {
          const dx = s.x + rng() * s.w;
          const dy = s.y + rng() * s.h;
          const dr = 0.6 + rng() * 1.3;
          ctx.fillStyle = `rgba(255, 253, 248, ${0.14 + rng() * 0.26})`;
          ctx.beginPath();
          ctx.arc(dx, dy, dr, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();

      // Left white rebate: vertical rotated triangles + frame numbers (23 / 24 / 25) + bottom TX 1920
      const [s0, , s2] = slotRects;
      const leftMarginCenter = Math.round(s0.x * 0.5);
      const rightMarginCenter = Math.round(s0.x + s0.w + (W - (s0.x + s0.w)) * 0.52);

      for (let i = 0; i < 3; i++) {
        const s = slotRects[i];
        const frameNo = String(23 + i);
        const tint = i < 2 ? "#b6835c" : "#6d6862";
        const triY = s.y + 18;
        ctx.save();
        ctx.fillStyle = tint;
        // Downward-pointing elongated edge arrow along the left rebate
        ctx.beginPath();
        ctx.moveTo(leftMarginCenter - 5, triY);
        ctx.lineTo(leftMarginCenter + 5, triY);
        ctx.lineTo(leftMarginCenter, triY + 18);
        ctx.closePath();
        ctx.fill();

        ctx.translate(leftMarginCenter, triY + 28);
        ctx.rotate(Math.PI / 2);
        ctx.font = '600 18px ui-monospace, "SF Mono", Menlo, monospace';
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(frameNo, 0, 0);
        ctx.restore();
      }

      // Bottom-left vertical TX 1920
      ctx.save();
      ctx.translate(leftMarginCenter, s2.y + s2.h - 4);
      ctx.rotate(Math.PI / 2);
      ctx.fillStyle = "#5a5651";
      ctx.font = '700 18px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillText("TX 1920", 0, 0);
      ctx.restore();

      // Right white rebate: crisp dark vertical edge codes anchored at TOP & BOTTOM (trademark-free)
      ctx.save();
      ctx.fillStyle = "#3c3a36";
      ctx.font = '700 20px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif';
      ctx.textBaseline = "middle";

      ctx.save();
      ctx.translate(rightMarginCenter, s0.y + 16);
      ctx.rotate(Math.PI / 2);
      ctx.textAlign = "left";
      ctx.fillText("TROUVAILLE FILM 34", 0, 0);
      ctx.restore();

      ctx.save();
      ctx.translate(rightMarginCenter, s2.y + s2.h - 6);
      ctx.rotate(Math.PI / 2);
      ctx.textAlign = "right";
      ctx.fillText("FILM SERIES TX 03", 0, 0);
      ctx.restore();
      ctx.restore();

      if (options.title.trim()) {
        drawFrameTitle(ctx, options, H - 14, W * 0.78, "#26231e", env.scale);
      } else {
        const lightBotSpace = H - (s2.y + s2.h);
        drawCreditMark(ctx, W / 2, H - 14, creditsText, "rgba(76,72,66,0.52)", lightBotSpace >= 76 ? logoLight : null);
      }
      return;
    }

    // Variant B: Vertical dark negative strip (black / obsidian / royal-blue / burgundy)
    // Pure black negative strip with crisp white vertical codes on the LEFT edge + authentic analog dust/scratches
    if (neutralBlack) {
      ctx.fillStyle = pureBlack ? "#000000" : "#070709";
      ctx.fillRect(0, 0, W, H);
    }

    const darkSlotRects: { x: number; y: number; w: number; h: number }[] = [];
    for (let i = 0; i < 3; i++) {
      const slot = activeSlots[i];
      const px = Math.round(W * slot.x);
      const py = Math.round(H * slot.y);
      const pw = Math.round(W * slot.w);
      const ph = Math.round(H * slot.h);
      darkSlotRects.push({ x: px, y: py, w: pw, h: ph });
      const p = photos[i] ?? photos[photos.length - 1];
      const tile = await renderDevelopedTile(p, pw, ph, env);
      ctx.drawImage(tile, px, py, pw, ph);
    }

    // Crisp white vertical codes on the LEFT black rebate (rotated -90deg CCW reading bottom-to-top)
    const [d0, d1, d2] = darkSlotRects;
    const leftRebX = Math.round(d0.x * 0.52);
    const darkStockCode = `TROUVAILLE ${stockSpec.iso}`;

    const drawLeftCodeTriangleUp = (cx0: number, cy0: number, label: string) => {
      ctx.save();
      ctx.fillStyle = "rgba(246, 246, 246, 0.94)";
      // Crisp white upward-pointing triangle
      ctx.beginPath();
      ctx.moveTo(cx0, cy0);
      ctx.lineTo(cx0 - 6, cy0 + 17);
      ctx.lineTo(cx0 + 6, cy0 + 17);
      ctx.closePath();
      ctx.fill();

      ctx.translate(cx0, cy0 - 12);
      ctx.rotate(-Math.PI / 2);
      ctx.font = '700 18px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif';
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(label, 0, 0);
      ctx.restore();
    };

    const drawLeftVerticalCode = (cx0: number, bottomY: number, label: string) => {
      ctx.save();
      ctx.translate(cx0, bottomY);
      ctx.rotate(-Math.PI / 2);
      ctx.fillStyle = "rgba(244, 244, 244, 0.92)";
      ctx.font = '700 17px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif';
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(label, 0, 0);
      ctx.restore();
    };

    drawLeftCodeTriangleUp(leftRebX, d0.y + 40, "42");
    drawLeftVerticalCode(leftRebX, d0.y + d0.h - 14, darkStockCode);
    drawLeftCodeTriangleUp(leftRebX, d1.y + Math.round(d1.h * 0.44), "43");
    drawLeftVerticalCode(leftRebX, d1.y + d1.h - 14, darkStockCode);

    // Subtle darkroom edge leader smudge beside lower Frame 3 (matching real 35mm strip scan texture)
    ctx.save();
    const smudgeG = ctx.createLinearGradient(0, d2.y + d2.h * 0.22, d0.x, d2.y + d2.h * 0.62);
    smudgeG.addColorStop(0, "rgba(218, 220, 224, 0.14)");
    smudgeG.addColorStop(0.5, "rgba(180, 184, 190, 0.08)");
    smudgeG.addColorStop(1, "rgba(180, 184, 190, 0)");
    ctx.fillStyle = smudgeG;
    ctx.fillRect(6, d2.y + d2.h * 0.24, Math.max(12, d0.x - 14), d2.h * 0.36);
    ctx.restore();

    // Authentic analog film dust specks & micro-scratches across rebates and frames
    let seed = 735353;
    const rng = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    ctx.save();
    // Rebate dust (concentrated along left & right black borders)
    for (let i = 0; i < 190; i++) {
      const onRight = rng() > 0.42;
      const dx = onRight ? d0.x + d0.w + rng() * (W - (d0.x + d0.w)) : rng() * d0.x;
      const dy = rng() * H;
      const r = 0.5 + rng() * 1.5;
      ctx.fillStyle = `rgba(236, 238, 240, ${0.12 + rng() * 0.28})`;
      ctx.fillRect(dx, dy, r, r * (0.8 + rng() * 1.2));
    }
    // Subtle analog dust specks & delicate micro-hairs drifting over the 3 frames
    for (let i = 0; i < 110; i++) {
      const dx = d0.x + rng() * d0.w;
      const dy = d0.y + rng() * (d2.y + d2.h - d0.y);
      const r = 0.5 + rng() * 1.2;
      ctx.fillStyle = `rgba(244, 242, 238, ${0.1 + rng() * 0.22})`;
      ctx.beginPath();
      ctx.arc(dx, dy, r, 0, Math.PI * 2);
      ctx.fill();
    }
    for (let s = 0; s < 14; s++) {
      const sx0 = rng() * W;
      const sy0 = rng() * H;
      const len = 14 + rng() * 38;
      const angle = rng() * Math.PI * 2;
      ctx.strokeStyle = `rgba(238, 238, 242, ${0.1 + rng() * 0.18})`;
      ctx.lineWidth = 0.7 + rng() * 0.6;
      ctx.beginPath();
      ctx.moveTo(sx0, sy0);
      ctx.quadraticCurveTo(
        sx0 + Math.cos(angle) * len * 0.5 + (rng() - 0.5) * 8,
        sy0 + Math.sin(angle) * len * 0.5 + (rng() - 0.5) * 8,
        sx0 + Math.cos(angle) * len,
        sy0 + Math.sin(angle) * len,
      );
      ctx.stroke();
    }
    ctx.restore();

    if (options.title.trim()) {
      drawFrameTitle(ctx, options, H - 14, W * 0.78, "#f4efe6", env.scale);
    } else {
      const darkBotSpace = H - (d2.y + d2.h);
      drawCreditMark(ctx, W / 2, H - 14, creditsText, "rgba(244,240,232,0.46)", darkBotSpace >= 76 ? logoDark : null);
    }
    return;
  }

  if (preset.id === "cinephile") {
    // Full-bleed dramatic cinema title card with feathered dark scrim, optical full-width condensed title & justified synopsis (zero SWIPE button)
    const tile = await renderDevelopedTile(photos[0], W, H, env);
    ctx.drawImage(tile, 0, 0, W, H);

    const headline = getFieldText(options, "title");
    const body = getFieldText(options, "body");
    if (headline || body || creditsText) {
      const scrimTop = Math.round(H * 0.38);
      const scrim = ctx.createLinearGradient(0, scrimTop, 0, H);
      scrim.addColorStop(0, "rgba(5, 5, 7, 0)");
      scrim.addColorStop(0.28, "rgba(5, 5, 7, 0.16)");
      scrim.addColorStop(0.52, "rgba(5, 5, 7, 0.56)");
      scrim.addColorStop(0.74, "rgba(4, 4, 6, 0.85)");
      scrim.addColorStop(1, "rgba(3, 3, 5, 0.96)");
      ctx.fillStyle = scrim;
      ctx.fillRect(0, scrimTop, W, H - scrimTop);
    }

    const padX = Math.round(W * 0.05);
    const blockW = W - padX * 2;
    const titleBaselineY = Math.round(H * 0.728);
    ctx.save();
    if (headline) {
      const upperHeadline = headline.toUpperCase();
      const useCleanBold = options.titleFont === "instrument-italic" || options.titleFont === "condensed";
      const maxTitleSize = useCleanBold ? Math.min(116, Math.round(H * 0.092)) : Math.min(136, Math.round(H * 0.108));
      const refSize = 100;
      const boldFontFor = (size: number) =>
        `700 ${size}px -apple-system, BlinkMacSystemFont, "SF Pro Display", "Helvetica Neue", "Inter", sans-serif`;
      ctx.font = useCleanBold ? boldFontFor(refSize) : getTitleFontCss(options.titleFont, refSize);
      const refW = Math.max(1, ctx.measureText(upperHeadline).width);
      const targetW = blockW * 0.96;
      const titleSize = Math.max(48, Math.min(maxTitleSize, Math.round((targetW / refW) * refSize)));

      ctx.font = useCleanBold ? boldFontFor(titleSize) : getTitleFontCss(options.titleFont, titleSize);
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = "#ffffff";
      ctx.shadowColor = "rgba(0, 0, 0, 0.38)";
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 3;
      ctx.fillText(upperHeadline, W / 2, titleBaselineY, blockW);
    }

    if (body) {
      const bodySize = Math.max(22, Math.round(W * 0.0252));
      const lineHeight = Math.round(bodySize * 1.4);
      const bodyStartY = titleBaselineY + Math.round(bodySize * 1.62);
      ctx.shadowColor = "rgba(0, 0, 0, 0.42)";
      ctx.shadowBlur = 6;
      ctx.shadowOffsetY = 2;
      ctx.fillStyle = "rgba(248, 246, 240, 0.92)";
      ctx.font = `500 ${bodySize}px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif`;
      ctx.textBaseline = "alphabetic";

      // Wrap into up to 3 lines across exact blockW and justify non-final wrapped lines
      const paragraphs = body.toUpperCase().trim().split(/\r?\n/);
      const wrapped: { words: string[]; justify: boolean }[] = [];
      for (const para of paragraphs) {
        const words = para.trim().split(/\s+/).filter(Boolean);
        if (words.length === 0) continue;
        let lineWords: string[] = [words[0]];
        for (let i = 1; i < words.length; i++) {
          const candidate = [...lineWords, words[i]].join(" ");
          if (ctx.measureText(candidate).width <= blockW) {
            lineWords.push(words[i]);
          } else {
            wrapped.push({ words: lineWords, justify: true });
            lineWords = [words[i]];
            if (wrapped.length >= 3) break;
          }
        }
        if (wrapped.length < 3) {
          wrapped.push({ words: lineWords, justify: false });
        }
        if (wrapped.length >= 3) break;
      }

      const visible = wrapped.slice(0, 3);
      ctx.textAlign = "left";
      for (let idx = 0; idx < visible.length; idx++) {
        const { words, justify } = visible[idx];
        const y = bodyStartY + idx * lineHeight;
        const joined = words.join(" ");
        const naturalW = ctx.measureText(joined).width;
        if (justify && words.length > 1 && naturalW >= blockW * 0.56 && naturalW < blockW) {
          let totalWordsW = 0;
          for (const w of words) totalWordsW += ctx.measureText(w).width;
          const gapW = (blockW - totalWordsW) / (words.length - 1);
          let cursorX = padX;
          for (let wIdx = 0; wIdx < words.length; wIdx++) {
            ctx.fillText(words[wIdx], cursorX, y);
            cursorX += ctx.measureText(words[wIdx]).width + gapW;
          }
        } else {
          ctx.fillText(joined, padX, y, blockW);
        }
      }
    }
    ctx.restore();
    drawCreditMark(ctx, W / 2, H - 24, creditsText, "rgba(255,253,248,0.52)", logoDark);
    return;
  }

  if (preset.id === "cinema-rail") {
    // Full-bleed film poster flanked by translucent vertical 35mm sprocket rails (zero Polaroid logo!)
    const tile = await renderDevelopedTile(photos[0], W, H, env);
    ctx.drawImage(tile, 0, 0, W, H);

    // Subtle dark edge rails to give translucent sprocket depth
    ctx.save();
    const leftRail = ctx.createLinearGradient(0, 0, 118, 0);
    leftRail.addColorStop(0, "rgba(10, 10, 12, 0.58)");
    leftRail.addColorStop(1, "rgba(10, 10, 12, 0)");
    ctx.fillStyle = leftRail;
    ctx.fillRect(0, 0, 118, H);

    const rightRail = ctx.createLinearGradient(W - 118, 0, W, 0);
    rightRail.addColorStop(0, "rgba(10, 10, 12, 0)");
    rightRail.addColorStop(1, "rgba(10, 10, 12, 0.58)");
    ctx.fillStyle = rightRail;
    ctx.fillRect(W - 118, 0, 118, H);

    // Vertical translucent 35mm sprocket perforations on both edges
    const holeW = 36;
    const holeH = 50;
    const step = 88;
    for (let y = 36; y < H - 40; y += step) {
      for (const hx of [26, W - 26 - holeW]) {
        ctx.fillStyle = "rgba(255, 250, 240, 0.24)";
        ctx.beginPath();
        ctx.roundRect(hx, y, holeW, holeH, 8);
        ctx.fill();
        ctx.strokeStyle = "rgba(255, 255, 255, 0.28)";
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
    }

    const headline = getFieldText(options, "title");
    const sub = getFieldText(options, "subtitle");
    if (headline || sub) {
      ctx.shadowColor = "rgba(0,0,0,0.6)";
      ctx.shadowBlur = 16;
      if (headline) {
        ctx.fillStyle = "#fffdf8";
        ctx.font = options.titleFont === "instrument-italic"
          ? '500 44px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif'
          : getTitleFontCss(options.titleFont, 48);
        drawWrappedText(ctx, headline, 140, Math.round(H * 0.67), W * 0.54, 54, 3, "left");
      }
      if (sub) {
        ctx.fillStyle = "rgba(255, 250, 240, 0.82)";
        ctx.font = '500 20px ui-monospace, "SF Mono", Menlo, monospace';
        ctx.textAlign = "left";
        ctx.fillText(sub.toUpperCase(), 140, Math.round(H * 0.91), W * 0.72);
      }
    }
    ctx.restore();
    drawCreditMark(ctx, W / 2, H - 24, creditsText, "rgba(255,253,248,0.58)", logoDark);
    return;
  }

  if (preset.id === "magazine-cover") {
    // Independent European photography magazine cover: Swiss editorial header grid + 100% full-bleed cover print
    const slot = activeSlots[0];
    const headerH = Math.round(H * slot.y);
    const ph = H - headerH;
    const headerBg = darkPaper
      ? getPaperColor(resolvedTone)
      : resolvedTone === "white"
        ? "#f3f3f1"
        : "#eaeae6";
    const fg = darkPaper ? "#f5f1e8" : "#1c1b19";
    const mu = darkPaper ? "rgba(245, 241, 232, 0.72)" : "#4c4a45";
    const ruleColor = darkPaper ? "rgba(245, 241, 232, 0.28)" : "rgba(28, 27, 25, 0.28)";

    // Crisp editorial header surface
    ctx.fillStyle = headerBg;
    ctx.fillRect(0, 0, W, headerH);
    paintPaperMicroTexture(ctx, W, headerH, darkPaper, pureBlack);

    // Full-bleed edge-to-edge cover photograph (ZERO left/right/bottom margins)
    const tile = await renderDevelopedTile(photos[0], W, ph, env);
    ctx.drawImage(tile, 0, headerH, W, ph);

    const issue = getFieldText(options, "issue");
    const masthead = getFieldText(options, "masthead");
    const credits = getFieldText(options, "credits");
    const featureTitle = getFieldText(options, "title");

    // Swiss header grid rules: sharp vertical split + right-column horizontal hairline
    const splitX = Math.round(W * 0.305);
    const horizY = Math.round(headerH * 0.665);
    const leftPad = Math.round(W * 0.048);
    const leftColW = splitX - Math.round(leftPad * 1.85);
    const rightPad = Math.round(W * 0.068);
    const mastX = splitX + rightPad;
    const mastMaxW = W - mastX - Math.round(W * 0.055);

    ctx.save();
    ctx.fillStyle = ruleColor;
    ctx.fillRect(splitX, 0, 1.5, headerH);
    ctx.fillRect(splitX, horizY, W - splitX, 1.5);
    ctx.fillRect(0, headerH - 1, W, 1);

    // Left column: classic serif issue number, stacked issue info lines, and crisp vertical barcode
    if (issue) {
      const issueSize = Math.round(Math.min(82, headerH * 0.235));
      const issueY = Math.round(headerH * 0.345);
      ctx.fillStyle = fg;
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      ctx.font = `400 ${issueSize}px "New York", Georgia, "Times New Roman", serif`;
      ctx.fillText(issue, leftPad, issueY, leftColW);

      // Stacked editorial subtitle & publication colophon
      const tagSize = Math.max(14, Math.round(headerH * 0.05));
      ctx.font = `400 ${tagSize}px "New York", Georgia, serif`;
      ctx.fillStyle = fg;
      ctx.fillText("Seeing photography.", leftPad, issueY + Math.round(headerH * 0.098), leftColW);

      const metaSize = Math.max(11, Math.round(headerH * 0.034));
      const metaLH = Math.round(metaSize * 1.32);
      const metaY = issueY + Math.round(headerH * 0.172);
      ctx.font = `400 ${metaSize}px "New York", Georgia, serif`;
      ctx.fillStyle = mu;
      ctx.fillText("Volume XII · 2026", leftPad, metaY, leftColW);
      ctx.fillText("Edition 04 / EUR 9.50", leftPad, metaY + metaLH, leftColW);
      ctx.fillText("trouvaille.press", leftPad, metaY + metaLH * 2, leftColW);

      // Crisp vertical EAN/ISSN editorial barcode underneath
      const barTop = Math.round(headerH * 0.72);
      const barH = Math.round(headerH * 0.175);
      const mainBarPattern = [
        2, 1, 2, 2, 2, 1, 1, 3, 1, 1, 2, 1, 2, 2, 1, 3, 1, 2, 1, 1, 2, 3,
        1, 1, 2, 1, 2, 1, 1, 1, 1, 1,
        2, 1, 3, 1, 1, 2, 2, 1, 3, 1, 1, 2, 1, 3, 2, 1, 1, 2, 1, 2, 2, 1, 2,
      ];
      const totalUnits = mainBarPattern.reduce((a, b) => a + b, 0);
      const mainBarW = Math.round(leftColW * 0.74);
      const unitW = mainBarW / totalUnits;
      ctx.fillStyle = fg;
      let bx = leftPad + 12;
      for (let i = 0; i < mainBarPattern.length; i++) {
        const w = mainBarPattern[i] * unitW;
        if (i % 2 === 0) {
          const isGuard = i < 3 || (i >= 27 && i <= 31) || i >= mainBarPattern.length - 3;
          ctx.fillRect(bx, barTop, Math.max(1, w), isGuard ? barH + 5 : barH);
        }
        bx += w;
      }

      // 2-digit issue add-on bars to the right of main barcode
      const addOnX = bx + Math.round(unitW * 6);
      const addOnTop = barTop + Math.round(barH * 0.16);
      const addOnH = Math.round(barH * 0.84);
      const addOnPattern = [1, 1, 2, 2, 1, 2, 1, 1, 3, 1, 2];
      let ax = addOnX;
      for (let i = 0; i < addOnPattern.length; i++) {
        const w = addOnPattern[i] * unitW;
        if (i % 2 === 0) {
          ctx.fillRect(ax, addOnTop, Math.max(1, w), addOnH);
        }
        ax += w;
      }

      const codeFont = Math.max(9, Math.round(headerH * 0.029));
      ctx.font = `500 ${codeFont}px ui-monospace, "SF Mono", Menlo, monospace`;
      ctx.textAlign = "left";
      ctx.fillText("9 772026 027004", leftPad + 2, barTop + barH + Math.round(codeFont * 1.25), mainBarW + 14);
      ctx.textAlign = "center";
      ctx.fillText(issue.slice(0, 3), (addOnX + ax) / 2, addOnTop - 4, Math.max(24, ax - addOnX + 10));
    }

    // Right column upper cell: bold wide geometric sans masthead
    if (masthead) {
      const upperMast = masthead.toUpperCase();
      const useGeoSans = options.titleFont === "instrument-italic";
      const maxMastSize = Math.round(horizY * 0.56);
      const refSize = 100;
      ctx.font = useGeoSans
        ? `700 ${refSize}px "SF Pro Display", "Helvetica Neue", "Avenir Next", Arial, sans-serif`
        : getTitleFontCss(options.titleFont, refSize);
      const trackRatio = useGeoSans ? 0.075 : 0.02;
      const chars = Array.from(upperMast);
      let refW = 0;
      for (let i = 0; i < chars.length; i++) {
        refW += ctx.measureText(chars[i]).width + (i < chars.length - 1 ? refSize * trackRatio : 0);
      }
      const targetMastW = mastMaxW * 0.94;
      const mastSize = Math.max(48, Math.min(maxMastSize, Math.round((targetMastW / Math.max(1, refW)) * refSize)));

      ctx.fillStyle = fg;
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      ctx.font = useGeoSans
        ? `700 ${mastSize}px "SF Pro Display", "Helvetica Neue", "Avenir Next", Arial, sans-serif`
        : getTitleFontCss(options.titleFont, mastSize);
      const mastY = Math.round(horizY * 0.52 + mastSize * 0.34);
      let cursorX = mastX;
      const trackPx = mastSize * trackRatio;
      for (let i = 0; i < chars.length; i++) {
        ctx.fillText(chars[i], cursorX, mastY);
        cursorX += ctx.measureText(chars[i]).width + trackPx;
      }
    }

    // Right column lower cell: neat 3-row contributor & feature list
    if (credits) {
      const lowerCellH = headerH - horizY;
      const listSize = Math.max(15, Math.round(lowerCellH * 0.165));
      const listLH = Math.round(listSize * 1.46);
      const listY = horizY + Math.round(lowerCellH * 0.29);
      ctx.fillStyle = fg;
      ctx.font = `400 ${listSize}px "New York", Georgia, serif`;
      drawWrappedText(ctx, credits, mastX, listY, mastMaxW, listLH, 3, "left");
    }
    ctx.restore();

    // Lower cover feature title in crisp thin wide-tracked sans-serif over gentle bottom legibility gradient
    if (featureTitle) {
      ctx.save();
      const gradTop = Math.round(H - ph * 0.24);
      const scrim = ctx.createLinearGradient(0, gradTop, 0, H);
      scrim.addColorStop(0, "rgba(10, 10, 12, 0)");
      scrim.addColorStop(0.55, "rgba(10, 10, 12, 0.28)");
      scrim.addColorStop(1, "rgba(8, 8, 10, 0.58)");
      ctx.fillStyle = scrim;
      ctx.fillRect(0, gradTop, W, H - gradTop);

      const upperFeat = featureTitle.toUpperCase();
      let featSize = Math.max(24, Math.round(W * 0.031));
      const trackRatio = 0.22;
      const featChars = Array.from(upperFeat);
      const measureTracked = (sz: number) => {
        ctx.font = `300 ${sz}px "SF Pro Display", "Segoe UI Light", "Helvetica Neue", "Avenir Next", -apple-system, sans-serif`;
        let total = 0;
        for (let i = 0; i < featChars.length; i++) {
          total += ctx.measureText(featChars[i]).width + (i < featChars.length - 1 ? sz * trackRatio : 0);
        }
        return total;
      };
      let totalW = measureTracked(featSize);
      const maxFeatW = W * 0.88;
      if (totalW > maxFeatW) {
        featSize = Math.max(18, Math.floor((featSize * maxFeatW) / totalW));
        totalW = measureTracked(featSize);
      }

      ctx.fillStyle = "rgba(255, 253, 248, 0.94)";
      ctx.shadowColor = "rgba(0, 0, 0, 0.36)";
      ctx.shadowBlur = 8;
      ctx.shadowOffsetY = 2;
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      let fx = (W - totalW) / 2;
      const fy = H - Math.round(H * 0.056);
      const trackPx = featSize * trackRatio;
      for (let i = 0; i < featChars.length; i++) {
        ctx.fillText(featChars[i], fx, fy);
        fx += ctx.measureText(featChars[i]).width + trackPx;
      }
      ctx.restore();
    }
    drawCreditMark(ctx, W / 2, H - 18, creditsText, "rgba(255,253,248,0.56)", logoDark);
    return;
  }

  if (preset.id === "swatch-card") {
    // Original Auto-Palette Innovation: Museum color specimen card with auto-extracted HEX swatch (zero PANTONE logo!)
    const slot = activeSlots[0];
    const px = Math.round(W * slot.x);
    const py = Math.round(H * slot.y);
    const pw = Math.round(W * slot.w);
    const ph = Math.round(H * slot.h);
    const tile = await renderDevelopedTile(photos[0], pw, ph, env);
    const palette = getCachedPhotoPalette(photos[0], tile, env);

    const cardRect = getSwatchCardRect(options.aspect);
    const cx = Math.round(W * cardRect.x);
    const cy = Math.round(H * cardRect.y);
    const cw = Math.round(W * cardRect.w);
    const ch = Math.round(H * cardRect.h);

    ctx.save();
    ctx.shadowColor = darkPaper ? "rgba(0,0,0,0.45)" : "rgba(24,20,14,0.16)";
    ctx.shadowBlur = 32;
    ctx.shadowOffsetY = 12;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(cx, cy, cw, ch);
    ctx.restore();

    if (!darkPaper) {
      ctx.strokeStyle = "rgba(24,20,14,0.12)";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(cx + 0.75, cy + 0.75, cw - 1.5, ch - 1.5);
    }

    ctx.drawImage(tile, px, py, pw, ph);

    // Lower specimen band with extracted dominant color swatch chip + bold editable title & HEX
    const bandTop = py + ph;
    const bandH = cy + ch - bandTop;
    const swatchTitle = getFieldText(options, "title");
    const customSub = getFieldText(options, "subtitle");
    const swatchSub = options.showTitle === false ? "" : (customSub || palette.accentHex);

    ctx.save();
    // Auto-extracted dominant color swatch chip on right edge of card band
    const chipSize = Math.round(Math.min(44, bandH * 0.24));
    ctx.fillStyle = palette.accentHex;
    ctx.beginPath();
    ctx.roundRect(px + pw - chipSize, bandTop + Math.round(bandH * 0.3), chipSize, chipSize, 6);
    ctx.fill();
    ctx.strokeStyle = "rgba(0,0,0,0.12)";
    ctx.lineWidth = 1;
    ctx.stroke();

    if (swatchTitle) {
      ctx.fillStyle = "#141416";
      ctx.textAlign = "left";
      ctx.font = '700 42px -apple-system, BlinkMacSystemFont, "SF Pro Display", "Helvetica Neue", sans-serif';
      ctx.fillText(swatchTitle, px, bandTop + Math.round(bandH * 0.44), pw - chipSize - 16);
    }
    if (swatchSub) {
      ctx.fillStyle = "#5c5a56";
      ctx.textAlign = "left";
      ctx.font = '500 23px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.fillText(swatchSub, px, bandTop + Math.round(bandH * 0.72), pw - chipSize - 16);
    }

    // Bottom canvas left & right archival credit lines
    const fg = darkPaper ? "rgba(246,244,238,0.82)" : "#3a3630";
    const leftCredit = getFieldText(options, "leftCredit");
    const rightCredit = getFieldText(options, "rightCredit");
    const footerY = Math.round(H * 0.89);
    ctx.fillStyle = fg;
    ctx.font = '500 18px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
    if (leftCredit) {
      ctx.textAlign = "left";
      ctx.fillText(leftCredit, Math.round(W * 0.08), footerY, W * 0.4);
    }
    if (rightCredit) {
      ctx.textAlign = "right";
      ctx.fillText(rightCredit, Math.round(W * 0.92), footerY, W * 0.4);
    }
    ctx.restore();
    drawCreditMark(ctx, W / 2, H - 28, creditsText, darkPaper ? "rgba(246,244,238,0.52)" : "#686258", darkPaper ? logoDark : logoLight);
    return;
  }

  if (preset.id === "specimen-card") {
    // Minimal archival plate floating on selectable paper with 3-column tap-to-edit Swiss metadata
    const cardRect = getSpecimenCardRect(options.aspect);
    const cx = Math.round(W * cardRect.x);
    const cy = Math.round(H * cardRect.y);
    const cw = Math.round(W * cardRect.w);
    const ch = Math.round(H * cardRect.h);
    const invertCard = !darkPaper;
    const cardBg = invertCard ? "#141416" : "#eceae4";
    const ink = invertCard ? "#f4f1ea" : "#181715";
    const mu = invertCard ? "rgba(244,241,234,0.68)" : "#4c4943";

    ctx.save();
    ctx.shadowColor = darkPaper ? "rgba(0,0,0,0.48)" : "rgba(24,20,14,0.22)";
    ctx.shadowBlur = 32;
    ctx.shadowOffsetY = 12;
    ctx.fillStyle = cardBg;
    ctx.fillRect(cx, cy, cw, ch);
    ctx.restore();

    const slot = activeSlots[0];
    const px = Math.round(W * slot.x);
    const py = Math.round(H * slot.y);
    const pw = Math.round(W * slot.w);
    const ph = Math.round(H * slot.h);
    const tile = await renderDevelopedTile(photos[0], pw, ph, env);
    ctx.drawImage(tile, px, py, pw, ph);

    const bandY = py + ph + Math.round((cy + ch - (py + ph)) * 0.44);
    const leftMeta = getFieldText(options, "leftMeta");
    const centerTitle = getFieldText(options, "title");
    const rightMeta = getFieldText(options, "rightMeta");

    ctx.save();
    ctx.fillStyle = mu;
    ctx.font = '600 15px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
    if (leftMeta) {
      drawWrappedText(ctx, leftMeta.toUpperCase(), px, bandY - 4, pw * 0.3, 19, 3, "left");
    }
    if (centerTitle) {
      ctx.fillStyle = ink;
      ctx.textAlign = "center";
      ctx.font = options.titleFont === "instrument-italic"
        ? '700 28px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif'
        : getTitleFontCss(options.titleFont, 30);
      ctx.fillText(centerTitle.toUpperCase(), W / 2, bandY + 12, pw * 0.36);
    }
    if (rightMeta) {
      ctx.fillStyle = mu;
      ctx.font = '600 15px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
      drawWrappedText(ctx, rightMeta.toUpperCase(), px + pw, bandY - 4, pw * 0.3, 19, 3, "right");
    }
    ctx.restore();
    drawCreditMark(ctx, W / 2, H - 28, creditsText, darkPaper ? "rgba(244,240,232,0.52)" : "#5c544a", darkPaper ? logoDark : logoLight);
    return;
  }

  if (preset.id === "spiral-journal") {
    // Full-bleed open 4-ring archive portfolio binder: glossy clear photo sleeve, reinforced punch strips, 4 steel rings & refined archival notes
    const sheetBg = resolvedTone === "burgundy"
      ? "#521820"
      : resolvedTone === "royal-blue"
        ? "#183982"
        : darkPaper
          ? "#18181a"
          : resolvedTone === "white"
            ? "#ffffff"
            : "#f5f4f0";
    const stripBg = darkPaper ? "#26262a" : "#f7f7f5";
    const sleeveLipBg = darkPaper ? "#101012" : "#e3e2de";
    const ink = darkPaper ? "#f3efe8" : "#1c1b19";
    const mu = darkPaper ? "rgba(243, 239, 232, 0.78)" : "#282724";

    const slot = activeSlots[0];
    const px = Math.round(W * slot.x);
    const pw = Math.round(W * slot.w);
    const photoH = Math.round(H * slot.h);
    const topStripY = photoH;
    const topStripH = Math.round(H * 0.05);
    const spineY = topStripY + topStripH;
    const spineH = Math.round(H * 0.032);
    const botStripY = spineY + spineH;
    const botStripH = Math.round(H * 0.048);
    const lowerPageY = botStripY + botStripH;
    const lowerPageH = H - lowerPageY;

    // Outer translucent plastic binder edge backdrop
    ctx.fillStyle = sleeveLipBg;
    ctx.fillRect(0, 0, W, H);

    // Top half: full-bleed edge-to-edge photograph inside clear glossy plastic binder sleeve
    const tile = await renderDevelopedTile(photos[0], pw, photoH, env);
    ctx.drawImage(tile, px, 0, pw, photoH);

    // Glossy clear polypropylene binder sleeve specular sheen & heat-seal seams on top half
    ctx.save();
    ctx.beginPath();
    ctx.rect(px, 0, pw, photoH);
    ctx.clip();
    // Broad diagonal ambient window sheen across plastic sleeve
    const diagSheen1 = ctx.createLinearGradient(px, 0, px + pw * 0.78, photoH * 0.92);
    diagSheen1.addColorStop(0, "rgba(255, 255, 255, 0.13)");
    diagSheen1.addColorStop(0.24, "rgba(255, 255, 255, 0.02)");
    diagSheen1.addColorStop(0.46, "rgba(255, 255, 255, 0.09)");
    diagSheen1.addColorStop(0.54, "rgba(255, 255, 255, 0.01)");
    diagSheen1.addColorStop(0.76, "rgba(255, 255, 255, 0.06)");
    diagSheen1.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = diagSheen1;
    ctx.fillRect(px, 0, pw, photoH);

    // Crisp organic specular highlight glare patches on the glossy sleeve
    const glare1 = ctx.createRadialGradient(px + pw * 0.48, photoH * 0.34, 8, px + pw * 0.48, photoH * 0.34, pw * 0.22);
    glare1.addColorStop(0, "rgba(255, 255, 255, 0.16)");
    glare1.addColorStop(0.55, "rgba(255, 255, 255, 0.04)");
    glare1.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = glare1;
    ctx.fillRect(px, 0, pw, photoH);

    const glare2 = ctx.createLinearGradient(px, photoH * 0.56, px + pw * 0.52, photoH);
    glare2.addColorStop(0, "rgba(255, 255, 255, 0)");
    glare2.addColorStop(0.46, "rgba(255, 255, 255, 0.09)");
    glare2.addColorStop(0.68, "rgba(255, 255, 255, 0.02)");
    glare2.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = glare2;
    ctx.fillRect(px, 0, pw, photoH);

    // Subtle sleeve inner crease shadow right above punch strip
    const topLipShadow = ctx.createLinearGradient(0, photoH - 18, 0, photoH);
    topLipShadow.addColorStop(0, "rgba(0, 0, 0, 0)");
    topLipShadow.addColorStop(1, "rgba(0, 0, 0, 0.18)");
    ctx.fillStyle = topLipShadow;
    ctx.fillRect(px, photoH - 18, pw, 18);
    ctx.restore();

    // Left & right plastic sleeve heat-seal border lines on top half
    ctx.save();
    ctx.fillStyle = darkPaper ? "rgba(255,255,255,0.12)" : "rgba(255,255,255,0.72)";
    ctx.fillRect(px - 2, 0, 2, photoH);
    ctx.fillRect(px + pw, 0, 2, photoH);
    ctx.fillStyle = "rgba(0, 0, 0, 0.16)";
    ctx.fillRect(px - 4, 0, 1.5, photoH);
    ctx.fillRect(px + pw + 2.5, 0, 1.5, photoH);
    ctx.restore();

    // Top white reinforced punch strip
    const topStripGrad = ctx.createLinearGradient(0, topStripY, 0, spineY);
    topStripGrad.addColorStop(0, stripBg);
    topStripGrad.addColorStop(0.84, stripBg);
    topStripGrad.addColorStop(1, darkPaper ? "#1b1b1e" : "#e3e2de");
    ctx.fillStyle = topStripGrad;
    ctx.fillRect(0, topStripY, W, topStripH);
    // Sleeve-to-strip weld line
    ctx.fillStyle = darkPaper ? "rgba(255,255,255,0.1)" : "rgba(0,0,0,0.13)";
    ctx.fillRect(0, topStripY, W, 1.5);
    ctx.fillStyle = darkPaper ? "rgba(255,255,255,0.06)" : "rgba(255,255,255,0.85)";
    ctx.fillRect(0, topStripY + 2, W, 1.5);

    // Center binder spine valley with stacked archival page-edge striations & deep spine crease
    const spineGrad = ctx.createLinearGradient(0, spineY, 0, botStripY);
    spineGrad.addColorStop(0, darkPaper ? "#2c2d31" : "#dcdbd7");
    spineGrad.addColorStop(0.42, darkPaper ? "#191a1d" : "#8e8e8a");
    spineGrad.addColorStop(0.68, "#17181b");
    spineGrad.addColorStop(0.88, "#25262a");
    spineGrad.addColorStop(1, darkPaper ? "#101114" : "#3a3b3e");
    ctx.fillStyle = spineGrad;
    ctx.fillRect(0, spineY, W, spineH);
    // Fine stacked sleeve-page edges along upper half of spine
    for (let s = 1; s <= 5; s++) {
      const sy = spineY + Math.round((spineH * 0.44 * s) / 5);
      ctx.fillStyle = darkPaper ? "rgba(255,255,255,0.08)" : "rgba(255,255,255,0.42)";
      ctx.fillRect(0, sy, W, 1);
      ctx.fillStyle = "rgba(0, 0, 0, 0.24)";
      ctx.fillRect(0, sy + 1.5, W, 1);
    }

    // Bottom white reinforced punch strip
    const botStripGrad = ctx.createLinearGradient(0, botStripY, 0, lowerPageY);
    botStripGrad.addColorStop(0, darkPaper ? "#1d1d20" : "#e9e8e4");
    botStripGrad.addColorStop(0.18, stripBg);
    botStripGrad.addColorStop(1, stripBg);
    ctx.fillStyle = botStripGrad;
    ctx.fillRect(0, botStripY, W, botStripH);
    // Cast shadow from spine onto top of lower strip
    const stripShadow = ctx.createLinearGradient(0, botStripY, 0, botStripY + 14);
    stripShadow.addColorStop(0, "rgba(0, 0, 0, 0.28)");
    stripShadow.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = stripShadow;
    ctx.fillRect(0, botStripY, W, 14);

    // Bottom half: full-bleed archival paper sheet inside clear glossy sleeve
    ctx.fillStyle = sheetBg;
    ctx.fillRect(px, lowerPageY, pw, lowerPageH);
    ctx.save();
    ctx.beginPath();
    ctx.rect(px, lowerPageY, pw, lowerPageH);
    ctx.clip();
    ctx.translate(0, lowerPageY);
    paintPaperMicroTexture(ctx, W, lowerPageH, darkPaper, pureBlack);
    ctx.restore();

    // Lower pocket double weld seam + subtle top inset shadow
    ctx.fillStyle = darkPaper ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.14)";
    ctx.fillRect(0, lowerPageY - 3, W, 1.2);
    ctx.fillRect(0, lowerPageY + 1, W, 1.2);
    ctx.fillStyle = darkPaper ? "rgba(255,255,255,0.06)" : "rgba(255,255,255,0.8)";
    ctx.fillRect(0, lowerPageY - 1.5, W, 1.5);
    const botSeamShadow = ctx.createLinearGradient(0, lowerPageY + 2, 0, lowerPageY + 22);
    botSeamShadow.addColorStop(0, "rgba(0, 0, 0, 0.08)");
    botSeamShadow.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = botSeamShadow;
    ctx.fillRect(px, lowerPageY + 2, pw, 20);

    // Left & right plastic sleeve heat-seal edges on lower sheet
    ctx.fillStyle = darkPaper ? "rgba(255,255,255,0.1)" : "rgba(255,255,255,0.72)";
    ctx.fillRect(px - 2, lowerPageY, 2, lowerPageH);
    ctx.fillRect(px + pw, lowerPageY, 2, lowerPageH);
    ctx.fillStyle = "rgba(0, 0, 0, 0.14)";
    ctx.fillRect(px - 4, lowerPageY, 1.5, lowerPageH);
    ctx.fillRect(px + pw + 2.5, lowerPageY, 1.5, lowerPageH);

    // Subtle glossy clear-sleeve reflection across bottom archival page
    ctx.save();
    const botSheen = ctx.createLinearGradient(px + pw * 0.1, lowerPageY, px + pw * 0.9, H);
    botSheen.addColorStop(0, "rgba(255, 255, 255, 0.08)");
    botSheen.addColorStop(0.35, "rgba(255, 255, 255, 0)");
    botSheen.addColorStop(0.58, "rgba(255, 255, 255, 0.11)");
    botSheen.addColorStop(0.76, "rgba(255, 255, 255, 0)");
    botSheen.addColorStop(1, "rgba(255, 255, 255, 0.05)");
    ctx.fillStyle = botSheen;
    ctx.fillRect(px, lowerPageY, pw, lowerPageH);
    ctx.restore();

    // Extra multi-punched archival sleeve holes (unoccupied holes along reinforced strips)
    const topHoleY = Math.round(topStripY + topStripH * 0.44);
    const botHoleY = Math.round(botStripY + botStripH * 0.56);
    const punchR = Math.max(9, Math.round(W * 0.0112));
    const drawExtraHole = (hx: number, hy: number) => {
      ctx.save();
      const holeGrad = ctx.createLinearGradient(hx, hy - punchR, hx, hy + punchR);
      if (darkPaper) {
        holeGrad.addColorStop(0, "#09090b");
        holeGrad.addColorStop(1, "#1e1f23");
      } else {
        holeGrad.addColorStop(0, "#757679");
        holeGrad.addColorStop(0.45, "#9c9d9f");
        holeGrad.addColorStop(1, "#bcbdb9");
      }
      ctx.fillStyle = holeGrad;
      ctx.beginPath();
      ctx.arc(hx, hy, punchR, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = darkPaper ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.28)";
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.restore();
    };
    for (const frac of [0.304, 0.573, 0.813]) {
      drawExtraHole(Math.round(W * frac), topHoleY);
    }
    for (const frac of [0.072, 0.304, 0.573, 0.813]) {
      drawExtraHole(Math.round(W * frac), botHoleY);
    }

    // 4 Realistic metallic silver/dark binder rings + active punched holes
    const ringFracs = [0.134, 0.357, 0.646, 0.873];
    const ringHoleR = Math.max(10, Math.round(W * 0.0124));
    const ringThick = Math.max(11, Math.round(W * 0.0135));
    for (const frac of ringFracs) {
      const rx = Math.round(W * frac);
      // Dark punched holes on top & bottom strips
      ctx.save();
      for (const hy of [topHoleY, botHoleY]) {
        ctx.fillStyle = "#121316";
        ctx.beginPath();
        ctx.arc(rx, hy, ringHoleR, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = darkPaper ? "rgba(255,255,255,0.16)" : "rgba(0,0,0,0.42)";
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
      ctx.restore();

      // Soft directional cast shadow beside each metallic ring
      ctx.save();
      ctx.strokeStyle = "rgba(0, 0, 0, 0.28)";
      ctx.lineWidth = ringThick * 0.92;
      ctx.lineCap = "round";
      ctx.shadowColor = "rgba(0, 0, 0, 0.34)";
      ctx.shadowBlur = 9;
      ctx.beginPath();
      ctx.moveTo(rx - 4, topHoleY + 3);
      ctx.quadraticCurveTo(rx - 6, (topHoleY + botHoleY) / 2 + 2, rx - 4, botHoleY + 2);
      ctx.stroke();
      ctx.restore();

      // 3D Chrome/Steel cylindrical binder ring arching from topHoleY to botHoleY
      ctx.save();
      const ringGrad = ctx.createLinearGradient(rx - ringThick / 2, 0, rx + ringThick / 2, 0);
      ringGrad.addColorStop(0, "#1c1e21");
      ringGrad.addColorStop(0.22, "#767a82");
      ringGrad.addColorStop(0.42, "#f6f7f9");
      ringGrad.addColorStop(0.6, "#adb1b8");
      ringGrad.addColorStop(0.82, "#24262b");
      ringGrad.addColorStop(1, "#7c8088");
      ctx.strokeStyle = ringGrad;
      ctx.lineWidth = ringThick;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(rx, topHoleY - 1);
      ctx.quadraticCurveTo(rx + 2, (topHoleY + botHoleY) / 2, rx, botHoleY + 1);
      ctx.stroke();

      // Subtle vertical curvature shading (darker inside holes, bright specular crest across spine)
      const crestGrad = ctx.createLinearGradient(0, topHoleY, 0, botHoleY);
      crestGrad.addColorStop(0, "rgba(0, 0, 0, 0.38)");
      crestGrad.addColorStop(0.22, "rgba(255, 255, 255, 0.22)");
      crestGrad.addColorStop(0.5, "rgba(255, 255, 255, 0.34)");
      crestGrad.addColorStop(0.78, "rgba(255, 255, 255, 0.16)");
      crestGrad.addColorStop(1, "rgba(0, 0, 0, 0.42)");
      ctx.strokeStyle = crestGrad;
      ctx.lineWidth = ringThick * 0.72;
      ctx.beginPath();
      ctx.moveTo(rx, topHoleY);
      ctx.quadraticCurveTo(rx + 2, (topHoleY + botHoleY) / 2, rx, botHoleY);
      ctx.stroke();

      // Fine crisp ring-closure seam across mid-arch
      const midRingY = Math.round((topHoleY + botHoleY) / 2);
      ctx.strokeStyle = "rgba(18, 19, 22, 0.55)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(rx - ringThick * 0.44, midRingY);
      ctx.lineTo(rx + ringThick * 0.48, midRingY + 1.5);
      ctx.stroke();
      ctx.restore();
    }

    // Refined larger archival typography on bottom page
    const padInner = Math.round(W * 0.075);
    const issue = getFieldText(options, "issue");
    const header = getFieldText(options, "title");
    const noteLeft = getFieldText(options, "noteLeft");
    const noteRight = getFieldText(options, "noteRight");

    const topFontSize = Math.max(22, Math.round(W * 0.025));
    const headerY = lowerPageY + Math.round(lowerPageH * 0.145);
    const listSize = Math.max(20, Math.round(W * 0.0225));
    const listLH = Math.round(listSize * 1.52);
    const notesStartY = lowerPageY + Math.round(lowerPageH * 0.625);

    ctx.save();
    ctx.textBaseline = "alphabetic";
    if (issue) {
      ctx.fillStyle = ink;
      ctx.font = `400 ${topFontSize}px "SF Pro Text", "Helvetica Neue", -apple-system, sans-serif`;
      ctx.textAlign = "left";
      ctx.fillText(issue, padInner, headerY, W * 0.34);
    }
    if (header) {
      ctx.fillStyle = ink;
      ctx.font = `400 ${topFontSize}px "SF Pro Text", "Helvetica Neue", -apple-system, sans-serif`;
      drawWrappedText(ctx, header.toUpperCase(), W - padInner, headerY, W * 0.46, Math.round(topFontSize * 1.44), 2, "right");
    }

    if (noteLeft) {
      ctx.fillStyle = mu;
      ctx.font = `400 ${listSize}px "SF Pro Text", "Helvetica Neue", -apple-system, sans-serif`;
      drawWrappedText(ctx, noteLeft.toUpperCase(), padInner, notesStartY, W * 0.43, listLH, 4, "left");
    }

    if (noteRight) {
      // Right column supports optional inline *italic* emphasis tokens (e.g. *HOLDS* -> italic HOLDS)
      ctx.fillStyle = mu;
      const rightMaxW = W * 0.47;
      const rightEdge = W - padInner;
      const regularFont = `400 ${listSize}px "SF Pro Text", "Helvetica Neue", -apple-system, sans-serif`;
      const italicFont = `italic 400 ${listSize}px "SF Pro Text", "Helvetica Neue", -apple-system, sans-serif`;
      const rawLines = noteRight.toUpperCase().trim().split(/\r?\n/).slice(0, 4);
      ctx.textAlign = "left";
      for (let li = 0; li < rawLines.length; li++) {
        const line = rawLines[li].trim();
        if (!line) continue;
        const segments = line.split(/(\*[^*]+\*)/g).filter(Boolean).map((part) => {
          const isItalic = part.startsWith("*") && part.endsWith("*") && part.length > 2;
          return { text: isItalic ? part.slice(1, -1) : part, italic: isItalic };
        });
        let totalW = 0;
        for (const seg of segments) {
          ctx.font = seg.italic ? italicFont : regularFont;
          totalW += ctx.measureText(seg.text).width;
        }
        const scaleX = totalW > rightMaxW ? rightMaxW / totalW : 1;
        ctx.save();
        ctx.translate(rightEdge - totalW * scaleX, notesStartY + li * listLH);
        if (scaleX < 1) ctx.scale(scaleX, 1);
        let cxPos = 0;
        for (const seg of segments) {
          ctx.font = seg.italic ? italicFont : regularFont;
          ctx.fillText(seg.text, cxPos, 0);
          cxPos += ctx.measureText(seg.text).width;
        }
        ctx.restore();
      }
    }
    ctx.restore();
    drawCreditMark(ctx, W / 2, H - 14, creditsText, mu, darkPaper ? logoDark : logoLight);
    return;
  }

  if (preset.id === "photo-dump") {
    // 4 stacked centered landscape frames (~42% width) with crisp 2px white borders on rich pebbled burgundy leather + clean modern sans side labels
    const fg = darkPaper ? "#ffffff" : "#1d1b18";
    const mu = darkPaper ? "rgba(255, 255, 255, 0.62)" : "#5c544a";

    // Rich deep oxblood-burgundy leather base (or selected swatch base) with directional overhead lighting
    if (resolvedTone === "burgundy") {
      ctx.fillStyle = "#4b1218";
      ctx.fillRect(0, 0, W, H);
      const leatherGlow = ctx.createRadialGradient(
        W * 0.48,
        H * 0.36,
        W * 0.06,
        W * 0.5,
        H * 0.5,
        Math.max(W, H) * 0.78,
      );
      leatherGlow.addColorStop(0, "rgba(118, 28, 38, 0.42)");
      leatherGlow.addColorStop(0.55, "rgba(68, 15, 21, 0.14)");
      leatherGlow.addColorStop(1, "rgba(20, 3, 6, 0.54)");
      ctx.fillStyle = leatherGlow;
      ctx.fillRect(0, 0, W, H);
    }

    // Cached seamless 256x256 procedural Voronoi leather-grain pebble bump map
    const cacheHost = drawFramePreset as unknown as { _leatherTile?: HTMLCanvasElement };
    if (!cacheHost._leatherTile) {
      const size = 256;
      const tile = document.createElement("canvas");
      tile.width = size;
      tile.height = size;
      const lctx = tile.getContext("2d");
      if (lctx) {
        let seed = 31337;
        const rng = () => {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          return seed / 4294967296;
        };
        const makeGrid = (n: number) => {
          const pts = new Float32Array(n * n * 2);
          for (let gy = 0; gy < n; gy++) {
            for (let gx = 0; gx < n; gx++) {
              const idx = (gy * n + gx) * 2;
              pts[idx] = gx + 0.16 + rng() * 0.68;
              pts[idx + 1] = gy + 0.16 + rng() * 0.68;
            }
          }
          return pts;
        };
        const n1 = 30;
        const n2 = 62;
        const g1 = makeGrid(n1);
        const g2 = makeGrid(n2);
        const worleyDome = (px: number, py: number, n: number, pts: Float32Array) => {
          const fx = (px / size) * n;
          const fy = (py / size) * n;
          const ix = Math.floor(fx);
          const iy = Math.floor(fy);
          let d1 = 99;
          let d2 = 99;
          for (let oy = -1; oy <= 1; oy++) {
            const cy = ((iy + oy) % n + n) % n;
            const wrapY = iy + oy - cy;
            for (let ox = -1; ox <= 1; ox++) {
              const cx = ((ix + ox) % n + n) % n;
              const wrapX = ix + ox - cx;
              const idx = (cy * n + cx) * 2;
              const dx = pts[idx] + wrapX - fx;
              const dy = pts[idx + 1] + wrapY - fy;
              const dist = dx * dx + dy * dy;
              if (dist < d1) {
                d2 = d1;
                d1 = dist;
              } else if (dist < d2) {
                d2 = dist;
              }
            }
          }
          const edge = Math.sqrt(d2) - Math.sqrt(d1);
          const t = Math.min(1, edge * 2.55);
          return t * t * (3 - 2 * t);
        };

        const heightMap = new Float32Array(size * size);
        const twoPi = Math.PI * 2;
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            const p1 = worleyDome(x, y, n1, g1);
            const p2 = worleyDome(x, y, n2, g2);
            const wave = 0.5 + 0.5 * Math.sin(
              (x / size) * twoPi * 2 + (y / size) * twoPi + Math.sin((y / size) * twoPi * 2) * 1.15,
            );
            heightMap[y * size + x] = p1 * 0.62 + p2 * 0.28 + wave * 0.1;
          }
        }

        const imgData = lctx.createImageData(size, size);
        const data = imgData.data;
        for (let y = 0; y < size; y++) {
          const ym = ((y - 1) + size) & 255;
          const yp = (y + 1) & 255;
          for (let x = 0; x < size; x++) {
            const xm = ((x - 1) + size) & 255;
            const xp = (x + 1) & 255;
            const hC = heightMap[y * size + x];
            const dx = heightMap[y * size + xp] - heightMap[y * size + xm];
            const dy = heightMap[yp * size + x] - heightMap[ym * size + x];
            const lit = dx * -0.72 + dy * -0.68;
            const micro = (rng() - 0.5) * 16;
            const v = Math.max(0, Math.min(255, Math.round(128 + lit * 145 + (hC - 0.54) * 58 + micro)));
            const o = (y * size + x) * 4;
            data[o] = v;
            data[o + 1] = v;
            data[o + 2] = v;
            data[o + 3] = 255;
          }
        }
        lctx.putImageData(imgData, 0, 0);
      }
      cacheHost._leatherTile = tile;
    }

    // Emboss pebbled leather texture across canvas + organic non-repeating hide creases
    ctx.save();
    const leatherPat = ctx.createPattern(cacheHost._leatherTile, "repeat");
    if (leatherPat) {
      ctx.globalCompositeOperation = "overlay";
      ctx.globalAlpha = resolvedTone === "burgundy" ? 0.44 : darkPaper ? 0.36 : 0.18;
      ctx.fillStyle = leatherPat;
      ctx.fillRect(0, 0, W, H);
    }
    ctx.restore();

    // Subtle full-canvas natural hide wrinkle lines to break up any tiling periodicity
    if (darkPaper) {
      ctx.save();
      let cSeed = 8821;
      const cRng = () => {
        cSeed = (Math.imul(cSeed, 1664525) + 1013904223) >>> 0;
        return cSeed / 4294967296;
      };
      ctx.lineCap = "round";
      for (let i = 0; i < 22; i++) {
        const x0 = cRng() * W;
        const y0 = cRng() * H;
        const len = 140 + cRng() * 280;
        const ang = (cRng() - 0.5) * 1.4 - 0.55;
        const x1 = x0 + Math.cos(ang) * len;
        const y1 = y0 + Math.sin(ang) * len;
        const cx = (x0 + x1) * 0.5 + (cRng() - 0.5) * 48;
        const cy = (y0 + y1) * 0.5 + (cRng() - 0.5) * 48;
        ctx.strokeStyle = "rgba(14, 2, 4, 0.14)";
        ctx.lineWidth = 1.6 + cRng() * 1.8;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.quadraticCurveTo(cx, cy, x1, y1);
        ctx.stroke();

        ctx.strokeStyle = "rgba(255, 224, 228, 0.055)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x0 + 1.5, y0 + 1.5);
        ctx.quadraticCurveTo(cx + 1.5, cy + 1.5, x1 + 1.5, y1 + 1.5);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 4 widened centered landscape frames (~42% width) with crisp 2px pure white frame border
    const borderColor = resolvedTone === "white" ? "rgba(24, 22, 20, 0.24)" : "#ffffff";
    for (let i = 0; i < 4; i++) {
      const slot = activeSlots[i];
      const sx = Math.round(W * slot.x);
      const sy = Math.round(H * slot.y);
      const sw = Math.round(W * slot.w);
      const sh = Math.round(H * slot.h);
      const p = photos[i % photos.length];
      const tile = await renderDevelopedTile(p, sw, sh, env);

      // Soft contact shadow onto pebbled leather
      ctx.save();
      ctx.shadowColor = darkPaper ? "rgba(12, 2, 4, 0.44)" : "rgba(24, 20, 14, 0.16)";
      ctx.shadowBlur = 16;
      ctx.shadowOffsetY = 6;
      ctx.fillStyle = borderColor;
      ctx.fillRect(sx - 2, sy - 2, sw + 4, sh + 4);
      ctx.restore();

      // Crisp developed photo inset cleanly inside the 2px pure white border
      ctx.drawImage(tile, sx, sy, sw, sh);
      ctx.save();
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = 2;
      ctx.strokeRect(sx - 1, sy - 1, sw + 2, sh + 2);
      ctx.restore();
    }

    // Symmetrical side labels "(photo dump)" and "(from Dec.)" in clean modern white sans-serif
    const first = activeSlots[0];
    const midY = Math.round(H * ((activeSlots[1].y + activeSlots[1].h + activeSlots[2].y) / 2));
    const tagLeft = getFieldText(options, "tagLeft");
    const tagRight = getFieldText(options, "tagRight");
    const useModernSans = options.titleFont === "instrument-italic";
    const labelSize = Math.max(24, Math.round(W * 0.0275));

    ctx.save();
    ctx.fillStyle = fg;
    ctx.font = useModernSans
      ? `400 ${labelSize}px "SF Pro Display", "Helvetica Neue", -apple-system, BlinkMacSystemFont, sans-serif`
      : getTitleFontCss(options.titleFont, labelSize);
    ctx.textBaseline = "middle";
    if (darkPaper) {
      ctx.shadowColor = "rgba(14, 2, 4, 0.36)";
      ctx.shadowBlur = 5;
      ctx.shadowOffsetY = 1;
    }
    if (tagLeft) {
      ctx.textAlign = "center";
      ctx.fillText(tagLeft, Math.round((W * first.x) / 2), midY, Math.round(W * first.x) - 28);
    }
    if (tagRight) {
      ctx.textAlign = "center";
      const rightStart = W * (first.x + first.w);
      ctx.fillText(tagRight, Math.round(rightStart + (W - rightStart) / 2), midY, Math.round(W - rightStart) - 28);
    }
    ctx.restore();
    drawCreditMark(ctx, W / 2, H - 30, creditsText, mu, darkPaper ? logoDark : logoLight);
    return;
  }

  if (preset.id === "staircase-4") {
    // 4 cascading diagonal portraits on dark/gallery paper with sparse date & stacked title
    const fg = darkPaper ? "#f5f2eb" : "#171717";
    const mu = darkPaper ? "rgba(245,242,235,0.68)" : "#686258";
    for (let i = 0; i < 4; i++) {
      const slot = activeSlots[i];
      const sx = Math.round(W * slot.x);
      const sy = Math.round(H * slot.y);
      const sw = Math.round(W * slot.w);
      const sh = Math.round(H * slot.h);
      const p = photos[i % photos.length];
      const tile = await renderDevelopedTile(p, sw, sh, env);
      drawRecessedPhoto(ctx, tile, sx, sy, sw, sh, 0, darkPaper);
      ctx.save();
      ctx.strokeStyle = darkPaper ? "rgba(255,255,255,0.34)" : "rgba(20,20,20,0.22)";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(sx + 0.75, sy + 0.75, sw - 1.5, sh - 1.5);
      ctx.restore();
    }

    const dateText = getFieldText(options, "subtitle");
    const stackTitle = getFieldText(options, "title");
    ctx.save();
    if (dateText) {
      ctx.fillStyle = mu;
      ctx.font = '500 20px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.textAlign = "right";
      ctx.fillText(dateText, Math.round(W * 0.9), Math.round(H * 0.175), W * 0.34);
    }
    if (stackTitle) {
      ctx.fillStyle = fg;
      ctx.font = '600 22px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
      drawWrappedText(ctx, stackTitle.toUpperCase(), Math.round(W * 0.08), Math.round(H * 0.59), W * 0.25, 28, 3, "left");
    }
    ctx.restore();
    drawCreditMark(ctx, W / 2, H - 24, creditsText, mu, darkPaper ? logoDark : logoLight);
    return;
  }

  if (preset.id === "poetry-frames") {
    // 3 rounded vertical cinema frames with italic (01)/(02)/(03) indices & rotated vertical side notes
    const fg = darkPaper ? "#f4efe6" : "#1d1b18";
    const mu = darkPaper ? "rgba(244,239,230,0.68)" : "#686258";
    for (let i = 0; i < 3; i++) {
      const slot = activeSlots[i];
      const sx = Math.round(W * slot.x);
      const sy = Math.round(H * slot.y);
      const sw = Math.round(W * slot.w);
      const sh = Math.round(H * slot.h);
      const p = photos[i] ?? photos[photos.length - 1];
      const tile = await renderDevelopedTile(p, sw, sh, env);
      drawRecessedPhoto(ctx, tile, sx, sy, sw, sh, 28, darkPaper);

      // Italic sequence index tucked beside each rounded corner
      ctx.save();
      ctx.fillStyle = mu;
      ctx.font = 'italic 400 28px "Instrument Serif", Georgia, serif';
      if (i === 1) {
        ctx.textAlign = "left";
        ctx.fillText(`(0${i + 1})`, sx + sw + 22, sy + sh - 8);
      } else {
        ctx.textAlign = "right";
        ctx.fillText(`(0${i + 1})`, sx - 22, sy + sh - 8);
      }
      ctx.restore();
    }

    const tagLeft = getFieldText(options, "tagLeft");
    const tagRight = getFieldText(options, "tagRight");
    ctx.save();
    ctx.fillStyle = fg;
    ctx.font = '500 18px ui-monospace, "SF Mono", Menlo, monospace';
    ctx.textAlign = "center";
    if (tagLeft) {
      ctx.save();
      ctx.translate(Math.round(W * 0.1), Math.round(H * 0.49));
      ctx.rotate(Math.PI / 2);
      ctx.fillText(tagLeft.toUpperCase().split("").join("\u200A"), 0, 0, H * 0.34);
      ctx.restore();
    }
    if (tagRight) {
      ctx.save();
      ctx.translate(Math.round(W * 0.9), Math.round(H * 0.49));
      ctx.rotate(-Math.PI / 2);
      ctx.fillText(tagRight.toUpperCase().split("").join("\u200A"), 0, 0, H * 0.34);
      ctx.restore();
    }
    ctx.restore();
    drawCreditMark(ctx, W / 2, H - 20, creditsText, mu, darkPaper ? logoDark : logoLight);
    return;
  }

  if (preset.id === "mosaic-6") {
    // Tight edge-to-edge 3x2 gallery mosaic block framed in generous museum paper margins
    const first = activeSlots[0];
    const last = activeSlots[5];
    const gx = Math.round(W * first.x);
    const gy = Math.round(H * first.y);
    const gw = Math.round(W * (last.x + last.w - first.x));
    const gh = Math.round(H * (last.y + last.h - first.y));

    ctx.save();
    ctx.shadowColor = darkPaper ? "rgba(0,0,0,0.48)" : "rgba(24,20,14,0.18)";
    ctx.shadowBlur = 30;
    ctx.shadowOffsetY = 12;
    ctx.fillStyle = darkPaper ? "#0b0b0c" : "#dcd8cf";
    ctx.fillRect(gx, gy, gw, gh);
    ctx.restore();

    for (let i = 0; i < 6; i++) {
      const slot = activeSlots[i];
      const sx = Math.round(W * slot.x);
      const sy = Math.round(H * slot.y);
      const sw = Math.ceil(W * slot.w);
      const sh = Math.ceil(H * slot.h);
      const p = photos[i % photos.length];
      const tile = await renderDevelopedTile(p, sw, sh, env);
      ctx.drawImage(tile, sx, sy, sw, sh);
    }

    const colophon = getFieldText(options, "title");
    const mu = darkPaper ? "rgba(244,239,230,0.68)" : "#686258";
    if (colophon) {
      ctx.save();
      ctx.fillStyle = mu;
      ctx.textAlign = "center";
      ctx.font = '500 20px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.fillText(colophon, W / 2, Math.min(H - 54, gy + gh + Math.round((H - (gy + gh)) * 0.56)), gw);
      ctx.restore();
    }
    drawCreditMark(ctx, W / 2, H - 24, creditsText, mu, darkPaper ? logoDark : logoLight);
    return;
  }

  if (preset.id === "binder-9") {
    // 9-frame archival 3x3 binder specimen sheet with punch holes, vertical fold crease,
    // 3 top-ruled header columns, 01-09 indices with dashes & complete 3-column archival footer
    const fg = darkPaper ? "#f4efe6" : "#1c1a17";
    const mu = darkPaper ? "rgba(244,239,230,0.62)" : "rgba(28,26,23,0.62)";
    const ruleColor = darkPaper ? "rgba(244,239,230,0.34)" : "rgba(28,26,23,0.34)";

    // Realistic vertical binder fold / crease shadow line down the left margin
    const creaseX = Math.round(W * 0.068);
    ctx.save();
    const creaseGrad = ctx.createLinearGradient(creaseX - 8, 0, creaseX + 10, 0);
    if (darkPaper) {
      creaseGrad.addColorStop(0, "rgba(0,0,0,0)");
      creaseGrad.addColorStop(0.45, "rgba(0,0,0,0.36)");
      creaseGrad.addColorStop(0.55, "rgba(255,255,255,0.07)");
      creaseGrad.addColorStop(1, "rgba(0,0,0,0)");
    } else {
      creaseGrad.addColorStop(0, "rgba(28,24,18,0)");
      creaseGrad.addColorStop(0.42, "rgba(28,24,18,0.085)");
      creaseGrad.addColorStop(0.5, "rgba(28,24,18,0.12)");
      creaseGrad.addColorStop(0.58, "rgba(255,253,248,0.52)");
      creaseGrad.addColorStop(1, "rgba(28,24,18,0)");
    }
    ctx.fillStyle = creaseGrad;
    ctx.fillRect(creaseX - 8, 0, 18, H);
    ctx.fillStyle = darkPaper ? "rgba(0,0,0,0.45)" : "rgba(28,24,18,0.10)";
    ctx.fillRect(creaseX, 0, 1, H);
    ctx.restore();

    // 3 crisp dark solid binder punch holes with subtle paper bevel along left edge
    const holeX = Math.round(W * 0.034);
    const holeR = Math.round(W * 0.0115);
    ctx.save();
    for (const py of [H * 0.142, H * 0.5, H * 0.868]) {
      // Subtle lower-right paper rim catchlight
      ctx.fillStyle = darkPaper ? "rgba(255,255,255,0.16)" : "rgba(255,253,248,0.72)";
      ctx.beginPath();
      ctx.arc(holeX + 1, py + 1, holeR + 0.8, 0, Math.PI * 2);
      ctx.fill();

      // Solid dark punched-through hole with subtle depth gradient
      const holeGrad = ctx.createRadialGradient(holeX - 2, py - 2, 1, holeX, py, holeR);
      if (darkPaper) {
        holeGrad.addColorStop(0, "#101012");
        holeGrad.addColorStop(1, "#020203");
      } else {
        holeGrad.addColorStop(0, "#1a1917");
        holeGrad.addColorStop(1, "#090807");
      }
      ctx.fillStyle = holeGrad;
      ctx.beginPath();
      ctx.arc(holeX, py, holeR, 0, Math.PI * 2);
      ctx.fill();

      // Delicate inner paper thickness bevel rim
      ctx.strokeStyle = darkPaper ? "rgba(255,255,255,0.14)" : "rgba(0,0,0,0.32)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(holeX, py, holeR, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();

    // 3 column anchors aligned directly with the 3 photo columns
    const cols = [0, 1, 2].map((c) => ({
      x: Math.round(W * activeSlots[c].x),
      w: Math.round(W * activeSlots[c].w),
    }));

    const ruleTopY = Math.round(H * 0.05);
    const headerTextY = ruleTopY + 22;
    const leftMeta = getFieldText(options, "leftMeta");
    const centerTitle = getFieldText(options, "title");
    const rightMeta = getFieldText(options, "rightMeta");

    // 3 distinct top hairline rules above the 3 header columns
    ctx.save();
    ctx.fillStyle = ruleColor;
    for (const col of cols) {
      ctx.fillRect(col.x, ruleTopY, col.w, 1.2);
    }

    ctx.font = '500 13.5px ui-monospace, "SF Mono", Menlo, monospace';
    if (leftMeta) {
      ctx.fillStyle = fg;
      drawWrappedText(ctx, leftMeta.toUpperCase(), cols[0].x, headerTextY, cols[0].w, 19, 3, "left");
    }
    if (centerTitle) {
      ctx.fillStyle = mu;
      drawWrappedText(ctx, centerTitle.toUpperCase(), cols[1].x, headerTextY, cols[1].w, 19, 3, "left");
    }
    if (rightMeta) {
      ctx.fillStyle = mu;
      drawWrappedText(ctx, rightMeta.toUpperCase(), cols[2].x, headerTextY, cols[2].w, 19, 3, "left");
    }
    ctx.restore();

    // 3x3 balanced near-square specimen frames with 01-09 top labels & crisp horizontal dashes underneath
    for (let i = 0; i < 9; i++) {
      const slot = activeSlots[i];
      const sx = Math.round(W * slot.x);
      const sy = Math.round(H * slot.y);
      const sw = Math.round(W * slot.w);
      const sh = Math.round(H * slot.h);
      const p = photos[i % photos.length];
      const tile = await renderDevelopedTile(p, sw, sh, env);
      drawRecessedPhoto(ctx, tile, sx, sy, sw, sh, 0, darkPaper);

      ctx.save();
      ctx.fillStyle = darkPaper ? "rgba(244,239,230,0.82)" : "rgba(28,26,23,0.82)";
      ctx.font = '500 13.5px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.textAlign = "left";
      ctx.fillText(String(i + 1).padStart(2, "0"), sx, sy - 10);

      // Crisp archival dash mark beneath each specimen frame
      ctx.fillStyle = mu;
      ctx.fillRect(sx, sy + sh + 15, 11, 1.3);
      ctx.restore();
    }

    // COMPLETE 3-column bottom archival footer (NOTES | REFERENCE INDEX 3x3 | RESEARCHER & DATE)
    const row2Bot = Math.round(H * (activeSlots[8].y + activeSlots[8].h));
    const footerRuleY = Math.min(H - 144, Math.max(row2Bot + 36, Math.round(H * 0.868)));
    const hasCustomNotes = options.textFields !== undefined && "notes" in options.textFields;
    const hasCustomFooterMeta = options.textFields !== undefined && "footerMeta" in options.textFields;
    const notesText = options.showTitle === false
      ? ""
      : hasCustomNotes
        ? getFieldText(options, "notes")
        : "Selected frames from the studio roll. Natural window light, uncropped.";
    const footerMetaText = options.showTitle === false
      ? ""
      : hasCustomFooterMeta
        ? getFieldText(options, "footerMeta")
        : "T. A.\n18 / 11 / 26";

    ctx.save();
    ctx.fillStyle = ruleColor;
    for (const col of cols) {
      ctx.fillRect(col.x, footerRuleY, col.w, 1.2);
    }

    if (options.showTitle !== false) {
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";

      // Column 0: NOTES + dash + archival paragraph
      ctx.fillStyle = fg;
      ctx.font = '500 12px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.fillText("NOTES", cols[0].x, footerRuleY + 21, cols[0].w);
      ctx.fillStyle = mu;
      ctx.fillRect(cols[0].x, footerRuleY + 32, 9, 1.2);
      if (notesText) {
        ctx.font = '400 11.5px ui-monospace, "SF Mono", Menlo, monospace';
        drawWrappedText(ctx, notesText, cols[0].x, footerRuleY + 50, cols[0].w, 16, 4, "left");
      }

      // Column 1: REFERENCE INDEX + dash + compact 3x3 01-09 matrix
      ctx.fillStyle = fg;
      ctx.font = '500 12px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.fillText("REFERENCE INDEX", cols[1].x, footerRuleY + 21, cols[1].w);
      ctx.fillStyle = mu;
      ctx.fillRect(cols[1].x, footerRuleY + 32, 9, 1.2);
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 3; c++) {
          const num = String(r * 3 + c + 1).padStart(2, "0");
          ctx.fillText(num, cols[1].x + c * 34, footerRuleY + 52 + r * 20);
        }
      }

      // Column 2: RESEARCHER & DATE
      const metaLines = footerMetaText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const researcher = metaLines[0] ?? "";
      const dateStr = metaLines[1] ?? "";
      ctx.fillStyle = fg;
      ctx.font = '500 12px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.fillText("RESEARCHER", cols[2].x, footerRuleY + 21, cols[2].w);
      if (researcher) {
        ctx.fillStyle = mu;
        ctx.fillText(researcher.toUpperCase(), cols[2].x, footerRuleY + 39, cols[2].w);
      }
      ctx.fillStyle = fg;
      ctx.fillText("DATE", cols[2].x, footerRuleY + 72, cols[2].w);
      if (dateStr) {
        ctx.fillStyle = mu;
        ctx.fillText(dateStr.toUpperCase(), cols[2].x, footerRuleY + 90, cols[2].w);
      }
    }
    ctx.restore();

    drawCreditMark(ctx, W / 2, H - 16, creditsText, mu, darkPaper ? logoDark : logoLight);
    return;
  }

  if (preset.id === "film-diary") {
    // Tactile dark notebook cover on selectable gallery stock + floating horizontal instant card + cursive notes
    const fg = darkPaper ? "#f4efe6" : "#1c1a17";
    const mu = darkPaper ? "rgba(244,239,230,0.62)" : "rgba(28,26,23,0.62)";
    const nbW = Math.round(W * 0.56);
    const nbH = Math.round(H * 0.57);
    const nbX = Math.round((W - nbW) / 2);
    const nbY = Math.round((H - nbH) / 2);

    ctx.save();
    ctx.shadowColor = darkPaper ? "rgba(0,0,0,0.65)" : "rgba(20,18,15,0.28)";
    ctx.shadowBlur = 34;
    ctx.shadowOffsetY = 14;
    ctx.fillStyle = "#161618";
    ctx.beginPath();
    ctx.roundRect(nbX, nbY, nbW, nbH, 16);
    ctx.fill();
    ctx.restore();

    // Subtle tactile stitched spine & hairline paper edge on the dark notebook
    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,0.12)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(nbX + 1, nbY + 1, nbW - 2, nbH - 2, 16);
    ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,0.06)";
    ctx.fillRect(nbX + 26, nbY + 10, 2, nbH - 20);
    ctx.restore();

    // Top centered micro header
    const headerMeta = getFieldText(options, "headerMeta");
    if (headerMeta) {
      ctx.save();
      ctx.fillStyle = mu;
      ctx.font = '500 14px ui-monospace, "SF Mono", Menlo, monospace';
      drawWrappedText(ctx, headerMeta.toUpperCase(), W / 2, Math.round(H * 0.088), W * 0.72, 20, 2, "center");
      ctx.restore();
    }

    // Floating landscape instant print card overlapping the notebook
    const card = getFilmDiaryCardRect(options.aspect);
    const cx = Math.round(W * card.x);
    const cy = Math.round(H * card.y);
    const cw = Math.round(W * card.w);
    const ch = Math.round(H * card.h);
    drawInstantCardSurface(ctx, cx, cy, cw, ch, 5, "white", W, H);

    const slot = activeSlots[0];
    const px = Math.round(W * slot.x);
    const py = Math.round(H * slot.y);
    const pw = Math.round(W * slot.w);
    const ph = Math.round(H * slot.h);
    const tile = await renderDevelopedTile(photos[0], pw, ph, env);
    drawInstantEmulsionWindow(ctx, tile, px, py, pw, ph, 2, false);

    // Handwritten Caveat diary title above card & cursive note below card
    const diaryTitle = getFieldText(options, "title");
    const sideTag = getFieldText(options, "subtitle");
    const footerNote = getFieldText(options, "footer");

    ctx.save();
    if (diaryTitle) {
      ctx.fillStyle = "#f4efe6";
      ctx.textAlign = "center";
      ctx.font = options.titleFont === "instrument-italic"
        ? '500 38px "Caveat", "Snell Roundhand", Georgia, cursive'
        : getTitleFontCss(options.titleFont, 34);
      ctx.fillText(diaryTitle, W / 2, Math.max(nbY + 52, cy - 26), nbW - 36);
    }
    if (sideTag) {
      ctx.font = '500 20px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
      const pillTextW = Math.min(W * 0.36, ctx.measureText(sideTag).width + 38);
      const pillH = 40;
      const pillX = Math.max(24, cx - Math.round(pillTextW * 0.24));
      const pillY = py + Math.round(ph * 0.54);
      ctx.fillStyle = "rgba(18, 18, 20, 0.88)";
      ctx.beginPath();
      ctx.roundRect(pillX, pillY, pillTextW, pillH, 20);
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.3)";
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.fillStyle = "#f7f4ee";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(sideTag, pillX + pillTextW / 2, pillY + pillH / 2 + 1, pillTextW - 20);
      ctx.textBaseline = "alphabetic";
    }
    if (footerNote) {
      ctx.fillStyle = "#e8e3da";
      ctx.textAlign = "center";
      ctx.font = '500 32px "Caveat", "Snell Roundhand", Georgia, cursive';
      ctx.fillText(footerNote, W / 2, Math.min(nbY + nbH - 26, cy + ch + 52), nbW - 32);
    }
    ctx.restore();
    drawCreditMark(ctx, W / 2, H - 24, creditsText, fg === "#f4efe6" ? "rgba(244,239,230,0.48)" : mu, darkPaper ? logoDark : logoLight);
    return;
  }

  if (preset.id === "polaroid-pinboard") {
    // 4 organically tilted Polaroid prints pinned & taped over soft atmospheric backdrop
    const backdropPhoto = photos.length >= 5 ? photos[4] : photos[0];
    const backdropTile = await renderDevelopedTile(backdropPhoto, Math.round(W * 0.5), Math.round(H * 0.5), env);
    drawSoftBackdrop(ctx, backdropTile, W, H, 0.32, env);

    const cards = getPinboardCardRects(options.aspect);
    const noteCard2 = getFieldText(options, "title");
    const dateCard3 = getFieldText(options, "subtitle");

    for (let i = 0; i < 4; i++) {
      const card = cards[i];
      const cx = W * card.x;
      const cy = H * card.y;
      const cw = W * card.w;
      const ch = H * card.h;
      const pw = Math.round(cw * 0.87);
      const ph = Math.round(ch * 0.71);
      const p = photos[i % photos.length];
      const tile = await renderDevelopedTile(p, pw, ph, env);

      ctx.save();
      ctx.translate(cx + cw / 2, cy + ch / 2);
      ctx.rotate(card.angle);

      // Dimensional cream Polaroid card surface
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.44)";
      ctx.shadowBlur = 26;
      ctx.shadowOffsetY = 12;
      ctx.fillStyle = "#f4f1ea";
      ctx.beginPath();
      ctx.roundRect(-cw / 2, -ch / 2, cw, ch, 4);
      ctx.fill();
      ctx.restore();

      const imgX = -cw / 2 + cw * 0.065;
      const imgY = -ch / 2 + ch * 0.06;
      drawInstantEmulsionWindow(ctx, tile, Math.round(imgX), Math.round(imgY), pw, ph, 2, false);

      // Push-pin head on cards 0, 1, 3; translucent masking tape strip on card 2
      if (i === 2) {
        ctx.save();
        ctx.translate(0, -ch / 2 + 4);
        ctx.rotate(-0.08);
        ctx.fillStyle = "rgba(244, 238, 224, 0.54)";
        ctx.fillRect(-cw * 0.24, -14, cw * 0.48, 28);
        ctx.strokeStyle = "rgba(255,255,255,0.24)";
        ctx.lineWidth = 1;
        ctx.strokeRect(-cw * 0.24, -14, cw * 0.48, 28);
        ctx.restore();
      } else {
        ctx.save();
        const pinY = -ch / 2 + 12;
        ctx.shadowColor = "rgba(0,0,0,0.45)";
        ctx.shadowBlur = 8;
        ctx.shadowOffsetY = 4;
        const pinGrad = ctx.createRadialGradient(-3, pinY - 3, 2, 0, pinY, 11);
        pinGrad.addColorStop(0, "#ffffff");
        pinGrad.addColorStop(0.55, "#dcd8d0");
        pinGrad.addColorStop(1, "#8e8a82");
        ctx.fillStyle = pinGrad;
        ctx.beginPath();
        ctx.arc(0, pinY, 10, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Handwritten notes on Card 2 & Card 3 chins
      const chinY = imgY + ph + (ch / 2 - (imgY + ph)) * 0.62;
      if (i === 2 && noteCard2) {
        ctx.fillStyle = "#26231e";
        ctx.textAlign = "right";
        ctx.font = '600 28px "Caveat", "Snell Roundhand", Georgia, cursive';
        ctx.fillText(noteCard2, imgX + pw - 4, chinY, pw);
      }
      if (i === 3 && dateCard3) {
        ctx.fillStyle = "#26231e";
        ctx.textAlign = "center";
        ctx.font = '600 26px "Caveat", "Snell Roundhand", Georgia, cursive';
        ctx.fillText(dateCard3, 0, chinY, pw);
      }

      ctx.restore();
    }

    drawCreditMark(ctx, W / 2, H - 22, creditsText, "rgba(255,252,246,0.58)", logoDark);
    return;
  }

  if (preset.id === "film-top-sprocket") {
    // Tall 35mm full-frame print crowned by luminous top sprocket track & amber/white edge codes (zero KODAK)
    ctx.fillStyle = "#060607";
    ctx.fillRect(0, 0, W, H);

    const slot = activeSlots[0];
    const px = Math.round(W * slot.x);
    const py = Math.round(H * slot.y);
    const pw = Math.round(W * slot.w);
    const ph = Math.round(H * slot.h);
    const trackH = Math.max(96, py - 12);

    // 6 luminous glowing 35mm sprocket perforations across the top rail
    const holeCount = 6;
    const holeW = Math.round(W * 0.088);
    const holeH = Math.round(trackH * 0.34);
    const stepX = (W - holeW * holeCount) / (holeCount + 1);
    const holeY = Math.round(trackH * 0.22);

    ctx.save();
    for (let i = 0; i < holeCount; i++) {
      const hx = Math.round(stepX + i * (holeW + stepX));
      ctx.shadowColor = "rgba(255, 250, 236, 0.72)";
      ctx.shadowBlur = 22;
      ctx.fillStyle = "#f9f7f2";
      ctx.beginPath();
      ctx.roundRect(hx, holeY, holeW, holeH, 10);
      ctx.fill();
    }
    ctx.restore();

    // Film stock & editable edge code line tucked right under sprockets
    const stockSpec = getFilmStock(photos[0].recipe.stock);
    const edgeCode = getFieldText(options, "title");
    const codeY = Math.round(holeY + holeH + (py - (holeY + holeH)) * 0.58);
    ctx.save();
    ctx.fillStyle = "rgba(235, 224, 202, 0.82)";
    ctx.font = '600 17px ui-monospace, "SF Mono", Menlo, monospace';
    if (edgeCode) {
      ctx.textAlign = "left";
      ctx.fillText(edgeCode.toUpperCase(), px + 8, codeY, pw * 0.44);
      ctx.textAlign = "center";
      ctx.fillText("▸", W / 2, codeY);
      ctx.textAlign = "right";
      ctx.fillText(`${stockSpec.name.toUpperCase()} ${stockSpec.iso}`, px + pw - 8, codeY, pw * 0.42);
    }
    ctx.restore();

    const tile = await renderDevelopedTile(photos[0], pw, ph, env);
    drawRecessedPhoto(ctx, tile, px, py, pw, ph, 4, true);
    drawCreditMark(ctx, W / 2, H - 18, creditsText, "rgba(255,252,246,0.48)", logoDark);
    return;
  }

  if (preset.id === "cinema-poster") {
    // Indie cinema poster with bold top headline, italic tagline, billing credits & wide-tracked release date
    const tile = await renderDevelopedTile(photos[0], W, H, env);
    ctx.drawImage(tile, 0, 0, W, H);

    const topScrim = ctx.createLinearGradient(0, 0, 0, H * 0.48);
    topScrim.addColorStop(0, "rgba(8, 8, 10, 0.82)");
    topScrim.addColorStop(0.65, "rgba(8, 8, 10, 0.36)");
    topScrim.addColorStop(1, "rgba(8, 8, 10, 0)");
    ctx.fillStyle = topScrim;
    ctx.fillRect(0, 0, W, H * 0.48);

    const botScrim = ctx.createLinearGradient(0, H * 0.72, 0, H);
    botScrim.addColorStop(0, "rgba(8, 8, 10, 0)");
    botScrim.addColorStop(1, "rgba(8, 8, 10, 0.78)");
    ctx.fillStyle = botScrim;
    ctx.fillRect(0, H * 0.72, W, H * 0.28);

    const kicker = getFieldText(options, "kicker");
    const headline = getFieldText(options, "title");
    const tagline = getFieldText(options, "subtitle");
    const credits = getFieldText(options, "credits");
    const releaseDate = getFieldText(options, "releaseDate");

    ctx.save();
    if (kicker) {
      ctx.fillStyle = "rgba(246, 243, 236, 0.86)";
      ctx.font = '500 17px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.textAlign = "center";
      ctx.fillText(kicker.toUpperCase().split("").join("\u200A"), W / 2, Math.round(H * 0.102), W * 0.84);
    }
    if (headline) {
      ctx.fillStyle = "#ffffff";
      ctx.textAlign = "center";
      ctx.shadowColor = "rgba(0,0,0,0.45)";
      ctx.shadowBlur = 18;
      ctx.font = options.titleFont === "instrument-italic"
        ? '400 124px "Bebas Neue", "Avenir Next Condensed", "Arial Narrow", sans-serif'
        : getTitleFontCss(options.titleFont, 106);
      ctx.fillText(headline.toUpperCase(), W / 2, Math.round(H * 0.215), W * 0.86);
      ctx.shadowBlur = 0;
    }
    if (tagline) {
      ctx.fillStyle = "rgba(255, 252, 245, 0.9)";
      ctx.textAlign = "center";
      ctx.font = 'italic 400 28px "Instrument Serif", Georgia, serif';
      ctx.fillText(tagline, W / 2, Math.round(H * 0.268), W * 0.8);
    }
    if (credits) {
      ctx.fillStyle = "rgba(236, 233, 226, 0.8)";
      ctx.font = '500 15px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
      drawWrappedText(ctx, credits.toUpperCase(), W / 2, Math.round(H * 0.32), W * 0.74, 22, 3, "center");
    }
    if (releaseDate) {
      ctx.fillStyle = "#d94b43";
      ctx.textAlign = "center";
      ctx.font = '700 44px "Bebas Neue", -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.fillText(releaseDate.toUpperCase(), W / 2, Math.round(H * 0.9), W * 0.72);
    }
    ctx.restore();
    drawCreditMark(ctx, W / 2, H - 22, creditsText, "rgba(255,252,246,0.52)", logoDark);
    return;
  }

  if (preset.id === "cinema-review") {
    // Editorial cinema study: full-bleed hero + dark left scrim + auto 5-swatch palette bar + review + 3 inset stills
    const heroTile = await renderDevelopedTile(photos[0], W, H, env);
    ctx.drawImage(heroTile, 0, 0, W, H);
    const swatches = getCachedPhotoSwatches(photos[0], heroTile, 5, env);

    const sideScrim = ctx.createLinearGradient(0, 0, W * 0.78, 0);
    sideScrim.addColorStop(0, "rgba(8, 6, 7, 0.86)");
    sideScrim.addColorStop(0.58, "rgba(8, 6, 7, 0.56)");
    sideScrim.addColorStop(1, "rgba(8, 6, 7, 0.08)");
    ctx.fillStyle = sideScrim;
    ctx.fillRect(0, 0, W, H);

    const botScrim = ctx.createLinearGradient(0, H * 0.84, 0, H);
    botScrim.addColorStop(0, "rgba(8, 6, 7, 0)");
    botScrim.addColorStop(1, "rgba(8, 6, 7, 0.74)");
    ctx.fillStyle = botScrim;
    ctx.fillRect(0, H * 0.84, W, H * 0.16);

    const padX = Math.round(W * 0.06);
    const colW = Math.round(W * 0.5);
    const eyebrow = getFieldText(options, "eyebrow");
    const filmTitle = getFieldText(options, "title");
    const sub = getFieldText(options, "subtitle");
    const body = getFieldText(options, "body");
    const footer = getFieldText(options, "footer");

    ctx.save();
    if (eyebrow) {
      ctx.fillStyle = "rgba(248, 244, 236, 0.82)";
      ctx.textAlign = "center";
      ctx.font = '500 14px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.fillText(`· ${eyebrow.toUpperCase()} ·`, W / 2, Math.round(H * 0.056), W * 0.72);
    }
    if (filmTitle) {
      ctx.fillStyle = "#ffffff";
      ctx.textAlign = "left";
      ctx.font = options.titleFont === "instrument-italic"
        ? '700 44px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif'
        : getTitleFontCss(options.titleFont, 44);
      ctx.fillText(filmTitle.toUpperCase(), padX, Math.round(H * 0.168), colW);
    }
    if (sub) {
      ctx.fillStyle = "rgba(244, 239, 230, 0.78)";
      ctx.textAlign = "left";
      ctx.font = '500 17px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.fillText(sub.toUpperCase(), padX, Math.round(H * 0.208), colW);
    }

    // Auto-extracted 5-swatch palette chips
    const swSize = 30;
    const swGap = 8;
    const swY = Math.round(H * 0.228);
    swatches.forEach((hex, idx) => {
      const sx = padX + idx * (swSize + swGap);
      ctx.fillStyle = hex;
      ctx.fillRect(sx, swY, swSize, swSize);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.65)";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(sx + 0.75, swY + 0.75, swSize - 1.5, swSize - 1.5);
    });

    if (body) {
      ctx.fillStyle = "rgba(248, 245, 238, 0.9)";
      ctx.font = '400 20px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
      drawWrappedText(ctx, body, padX, Math.round(H * 0.305), colW, 27, 5, "left");
    }
    ctx.restore();

    // 3 stacked widescreen inset scene stills along lower-left
    for (let i = 1; i <= 3; i++) {
      const slot = activeSlots[i];
      if (!slot) continue;
      const sx = Math.round(W * slot.x);
      const sy = Math.round(H * slot.y);
      const sw = Math.round(W * slot.w);
      const sh = Math.round(H * slot.h);
      const p = photos[i % photos.length];
      const tile = await renderDevelopedTile(p, sw, sh, env);
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.45)";
      ctx.shadowBlur = 16;
      ctx.drawImage(tile, sx, sy, sw, sh);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.88)";
      ctx.lineWidth = 2.5;
      ctx.strokeRect(sx, sy, sw, sh);
      ctx.restore();
    }

    if (footer) {
      ctx.save();
      ctx.fillStyle = "rgba(248, 244, 236, 0.72)";
      ctx.textAlign = "center";
      ctx.font = '500 15px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.fillText(footer.toUpperCase(), W / 2, Math.round(H * 0.948), W * 0.76);
      ctx.restore();
    }
    drawCreditMark(ctx, W / 2, H - 18, creditsText, "rgba(255,252,246,0.45)", logoDark);
    return;
  }

  if (preset.id === "cinema-cutout") {
    // Split top/bottom dual-photo canvas with two centered square mirror-echo cutout windows
    const halfH = Math.round(H / 2);
    const p0 = photos[0];
    const p1 = photos[1] ?? photos[0];
    const topTile = await renderDevelopedTile(p0, W, halfH, env);
    const botTile = await renderDevelopedTile(p1, W, H - halfH, env);
    ctx.drawImage(topTile, 0, 0, W, halfH);
    ctx.drawImage(botTile, 0, halfH, W, H - halfH);

    const sq = Math.round(Math.min(W * 0.32, H * 0.25));
    const sqX = Math.round((W - sq) / 2);
    const insetTop = await renderDevelopedTile(p1, sq, sq, env);
    const insetBot = await renderDevelopedTile(p0, sq, sq, env);

    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.28)";
    ctx.shadowBlur = 18;
    ctx.drawImage(insetTop, sqX, halfH - sq, sq, sq);
    ctx.drawImage(insetBot, sqX, halfH, sq, sq);
    ctx.restore();

    // Subtle hairline horizon join
    ctx.fillStyle = "rgba(255,255,255,0.18)";
    ctx.fillRect(0, halfH - 0.5, W, 1);

    const topCap = getFieldText(options, "title");
    const botCap = getFieldText(options, "subtitle");
    if (topCap || botCap) {
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.6)";
      ctx.shadowBlur = 12;
      ctx.fillStyle = "#fffdf8";
      ctx.textAlign = "center";
      if (topCap) {
        ctx.font = getTitleFontCss(options.titleFont, 34);
        ctx.fillText(topCap, W / 2, Math.round(H * 0.088), W * 0.78);
      }
      if (botCap) {
        ctx.font = '500 20px ui-monospace, "SF Mono", Menlo, monospace';
        ctx.fillText(botCap.toUpperCase(), W / 2, Math.round(H * 0.935), W * 0.78);
      }
      ctx.restore();
    }
    drawCreditMark(ctx, W / 2, H - 18, creditsText, "rgba(255,252,246,0.52)", logoDark);
    return;
  }

  if (preset.id === "editorial-letter") {
    // Clean gallery paper where large editorial typography weaves through 5 numbered square frames
    const fg = darkPaper ? "#f4efe6" : "#181715";
    const mu = darkPaper ? "rgba(244,239,230,0.62)" : "#5c5851";

    for (let i = 0; i < 5; i++) {
      const slot = activeSlots[i];
      const sx = Math.round(W * slot.x);
      const sy = Math.round(H * slot.y);
      const sw = Math.round(W * slot.w);
      const sh = Math.round(H * slot.h);
      const p = photos[i % photos.length];
      const tile = await renderDevelopedTile(p, sw, sh, env);
      drawRecessedPhoto(ctx, tile, sx, sy, sw, sh, 2, darkPaper);

      ctx.save();
      ctx.fillStyle = mu;
      ctx.font = '500 16px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.textAlign = "center";
      ctx.fillText(`(0${i + 1})`, sx + sw / 2, sy + sh + 24);
      ctx.restore();
    }

    const eyebrow = getFieldText(options, "subtitle");
    const line1 = getFieldText(options, "line1");
    const line2 = getFieldText(options, "line2");
    const bottomPhrase = getFieldText(options, "title");

    ctx.save();
    if (eyebrow) {
      ctx.fillStyle = mu;
      ctx.textAlign = "center";
      ctx.font = 'italic 400 24px "Instrument Serif", Georgia, serif';
      ctx.fillText(eyebrow, W / 2, Math.round(H * 0.185), W * 0.7);
    }

    const displayFont = options.titleFont === "instrument-italic"
      ? '400 72px -apple-system, BlinkMacSystemFont, "SF Pro Display", "Helvetica Neue", sans-serif'
      : getTitleFontCss(options.titleFont, 72);
    ctx.fillStyle = fg;
    ctx.font = displayFont;
    ctx.textBaseline = "middle";

    // Row 1 woven around Slot 0 & Slot 1
    if (line1) {
      const s0 = activeSlots[0];
      const s1 = activeSlots[1];
      const y1 = Math.round(H * (s0.y + s0.h * 0.52));
      const splitAt = Math.max(1, Math.ceil(line1.length * 0.65));
      const partA = line1.slice(0, splitAt);
      const partB = line1.slice(splitAt);
      ctx.textAlign = "right";
      ctx.fillText(partA, Math.round(W * s0.x) - 16, y1, Math.round(W * s0.x) - 26);
      if (partB) {
        ctx.textAlign = "center";
        const midX = Math.round(W * ((s0.x + s0.w + s1.x) / 2));
        ctx.fillText(partB, midX, y1, Math.round(W * (s1.x - (s0.x + s0.w))) - 10);
      }
    }

    // Row 2 woven around Slot 2 & Slot 3
    if (line2) {
      const s2 = activeSlots[2];
      const s3 = activeSlots[3];
      const y2 = Math.round(H * (s2.y + s2.h * 0.52));
      const p1 = line2.slice(0, Math.max(1, Math.floor(line2.length / 2)));
      const rest = line2.slice(p1.length);
      const p2 = rest.length > 1 ? rest.slice(0, Math.ceil(rest.length / 2)) : rest;
      const p3 = rest.length > 1 ? rest.slice(p2.length) : "";
      ctx.textAlign = "right";
      ctx.fillText(p1, Math.round(W * s2.x) - 16, y2, Math.round(W * s2.x) - 26);
      if (p2) {
        ctx.textAlign = "center";
        const midX = Math.round(W * ((s2.x + s2.w + s3.x) / 2));
        ctx.fillText(p2, midX, y2, Math.round(W * (s3.x - (s2.x + s2.w))) - 10);
      }
      if (p3) {
        ctx.textAlign = "left";
        const rightStart = Math.round(W * (s3.x + s3.w)) + 16;
        ctx.fillText(p3, rightStart, y2, W - rightStart - 20);
      }
    }

    // Row 3 woven around Slot 4
    if (bottomPhrase) {
      const s4 = activeSlots[4];
      const y3 = Math.round(H * (s4.y + s4.h * 0.52));
      const parts = bottomPhrase.trim().split(/\s+/);
      if (parts.length > 1) {
        ctx.textAlign = "right";
        ctx.fillText(parts[0], Math.round(W * s4.x) - 18, y3, Math.round(W * s4.x) - 26);
        ctx.textAlign = "left";
        const rightStart = Math.round(W * (s4.x + s4.w)) + 28;
        ctx.fillText(parts.slice(1).join(" "), rightStart, y3, W - rightStart - 32);
      } else {
        ctx.textAlign = "left";
        const rightStart = Math.round(W * (s4.x + s4.w)) + 28;
        ctx.fillText(bottomPhrase, rightStart, y3, W - rightStart - 32);
      }
    }
    ctx.textBaseline = "alphabetic";
    ctx.restore();
    drawCreditMark(ctx, W / 2, H - 28, creditsText, mu, darkPaper ? logoDark : logoLight);
    return;
  }

  if (preset.id === "editorial-poster") {
    // Full-bleed atmospheric photo framed by architectural stepped/notched color border & bold editorial band
    const tile = await renderDevelopedTile(photos[0], W, H, env);
    ctx.drawImage(tile, 0, 0, W, H);

    const frameColor = resolvedTone === "burgundy"
      ? "#6d080b"
      : resolvedTone === "royal-blue"
        ? "#16357d"
        : resolvedTone === "white"
          ? "#ffffff"
          : resolvedTone === "ivory"
            ? "#efeae0"
            : "#0e0e10";
    const frameDark = resolvedTone !== "white" && resolvedTone !== "ivory";
    const fg = frameDark ? "#fffdf8" : "#161514";
    const mu = frameDark ? "rgba(255,253,248,0.84)" : "rgba(22,21,20,0.74)";

    // Generous ~17.6% top bleed & crisp outer side/bottom margins over full-bleed photo
    const mX = Math.round(W * 0.056);
    const mTop = Math.round(H * 0.176);
    const mBot = Math.round(H * 0.048);
    const boxW = W - mX * 2;
    const boxH = H - mTop - mBot;

    // Architectural stepped / notched cutout window (evenodd: outer card minus stepped aperture)
    const holePts: readonly [number, number][] = [
      [0.068, 0.155],
      [0.21, 0.155],
      [0.21, 0.118],
      [0.525, 0.118],
      [0.525, 0.148],
      [0.932, 0.148],
      [0.932, 0.268],
      [0.97, 0.268],
      [0.97, 0.475],
      [0.934, 0.475],
      [0.934, 0.588],
      [0.795, 0.588],
      [0.795, 0.625],
      [0.48, 0.625],
      [0.48, 0.592],
      [0.068, 0.592],
      [0.068, 0.475],
      [0.032, 0.475],
      [0.032, 0.265],
      [0.068, 0.265],
    ];

    ctx.save();
    ctx.fillStyle = frameColor;
    ctx.beginPath();
    ctx.rect(mX, mTop, boxW, boxH);
    holePts.forEach(([u, v], idx) => {
      const px = Math.round(mX + boxW * u);
      const py = Math.round(mTop + boxH * v);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.fill("evenodd");

    const innerPad = Math.round(boxW * 0.072);
    const leftX = mX + innerPad;
    const rightX = mX + boxW - innerPad;

    // Top 3 crisp spaced editorial keywords across top band
    const topTags = getFieldText(options, "topTags");
    if (topTags) {
      const tags = topTags.split("|").map((t) => t.trim()).filter(Boolean);
      ctx.fillStyle = fg;
      ctx.font = '400 22px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif';
      const tagY = Math.round(mTop + boxH * 0.078);
      if (tags.length >= 3) {
        ctx.textAlign = "left";
        ctx.fillText(tags[0], leftX, tagY, boxW * 0.28);
        ctx.textAlign = "center";
        ctx.fillText(tags[1], W / 2, tagY, boxW * 0.28);
        ctx.textAlign = "right";
        ctx.fillText(tags[2], rightX, tagY, boxW * 0.28);
      } else {
        ctx.textAlign = "center";
        ctx.fillText(topTags, W / 2, tagY, boxW * 0.84);
      }
    }

    // Solid lower poster band typography
    const bandY = Math.round(mTop + boxH * 0.625);
    const bandH = mTop + boxH - bandY;
    const statement = getFieldText(options, "title");
    const sub = getFieldText(options, "subtitle");
    const colophon = getFieldText(options, "colophon");
    const bottomBaseline = mTop + boxH - Math.round(boxH * 0.048);

    if (statement) {
      const headSize = Math.round(Math.min(76, Math.max(58, bandH * 0.205)));
      ctx.fillStyle = fg;
      ctx.font = options.titleFont === "instrument-italic"
        ? `800 ${headSize}px -apple-system, BlinkMacSystemFont, "SF Pro Display", "Helvetica Neue", sans-serif`
        : getTitleFontCss(options.titleFont, headSize);
      drawWrappedText(
        ctx,
        statement,
        leftX,
        bandY + Math.round(bandH * 0.28),
        boxW * 0.62,
        Math.round(headSize * 1.08),
        3,
        "left",
      );
    }
    if (sub) {
      ctx.fillStyle = fg;
      ctx.textAlign = "left";
      ctx.font = '700 20px -apple-system, BlinkMacSystemFont, "SF Pro Display", "Helvetica Neue", sans-serif';
      ctx.fillText(sub.toUpperCase(), leftX, bottomBaseline, boxW * 0.46);
    }
    if (colophon) {
      const lines = colophon.split("\n").map((l) => l.trim()).filter(Boolean);
      const colHead = lines[0] ?? "";
      const colBody = lines.slice(1).join(" ");
      const colHeadY = colBody ? bottomBaseline - 84 : bottomBaseline;
      ctx.fillStyle = fg;
      ctx.textAlign = "right";
      ctx.font = '500 27px -apple-system, BlinkMacSystemFont, "SF Pro Display", "Helvetica Neue", sans-serif';
      ctx.fillText(colHead.toUpperCase().split("").join("\u200A"), rightX, colHeadY, boxW * 0.38);
      if (colBody) {
        ctx.fillStyle = mu;
        ctx.font = '400 18px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif';
        drawWrappedText(ctx, colBody, rightX, colHeadY + 30, boxW * 0.34, 24, 3, "right");
      }
    }
    ctx.restore();
    drawCreditMark(ctx, W / 2, H - 18, creditsText, "rgba(255,252,246,0.68)", logoDark);
    return;
  }

  if (preset.id === "editorial-scribble") {
    // Museum paper framing a soft rounded photo + tilted handwritten Caveat margin notes
    const fg = darkPaper ? "#f4efe6" : "#1c1a17";
    const mu = darkPaper ? "rgba(244,239,230,0.6)" : "rgba(28,26,23,0.56)";
    const slot = activeSlots[0];
    const px = Math.round(W * slot.x);
    const py = Math.round(H * slot.y);
    const pw = Math.round(W * slot.w);
    const ph = Math.round(H * slot.h);
    const tile = await renderDevelopedTile(photos[0], pw, ph, env);
    drawRecessedPhoto(ctx, tile, px, py, pw, ph, 20, darkPaper);

    const noteTop = getFieldText(options, "noteTop");
    const noteBottom = getFieldText(options, "noteBottom");
    const credit = getFieldText(options, "subtitle");

    ctx.save();
    if (noteTop) {
      ctx.save();
      ctx.translate(Math.round(px - 18), Math.round(py - 84));
      ctx.rotate(-0.06);
      ctx.font = '500 42px "Caveat", "Snell Roundhand", Georgia, cursive';
      ctx.lineWidth = 4;
      ctx.strokeStyle = darkPaper ? "rgba(12,12,14,0.65)" : "rgba(255,255,255,0.82)";
      ctx.lineJoin = "round";
      ctx.fillStyle = fg;
      const lines = noteTop.split("\n").slice(0, 4);
      lines.forEach((line, idx) => {
        ctx.strokeText(line, 0, idx * 42, W * 0.58);
        ctx.fillText(line, 0, idx * 42, W * 0.58);
      });
      ctx.restore();
    }
    if (noteBottom) {
      ctx.save();
      ctx.translate(Math.round(px + pw + 14), Math.round(py + ph + 14));
      ctx.rotate(0.045);
      ctx.font = '500 40px "Caveat", "Snell Roundhand", Georgia, cursive';
      ctx.textAlign = "right";
      ctx.lineWidth = 4;
      ctx.strokeStyle = darkPaper ? "rgba(12,12,14,0.65)" : "rgba(255,255,255,0.82)";
      ctx.lineJoin = "round";
      ctx.fillStyle = fg;
      const lines = noteBottom.split("\n").slice(0, 3);
      lines.forEach((line, idx) => {
        ctx.strokeText(line, 0, idx * 40, W * 0.56);
        ctx.fillText(line, 0, idx * 40, W * 0.56);
      });
      // Delicate hand-drawn ink underline under last line
      ctx.strokeStyle = fg;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-Math.min(180, pw * 0.34), lines.length * 40 - 22);
      ctx.quadraticCurveTo(-80, lines.length * 40 - 16, -8, lines.length * 40 - 24);
      ctx.stroke();
      ctx.restore();
    }
    if (credit) {
      ctx.fillStyle = mu;
      ctx.textAlign = "center";
      ctx.font = '500 15px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.fillText(credit.toLowerCase(), W / 2, Math.round(H * 0.945), W * 0.5);
    }
    ctx.restore();
    drawCreditMark(ctx, W / 2, H - 18, creditsText, mu, darkPaper ? logoDark : logoLight);
    return;
  }

  if (preset.id === "editorial-scale") {
    // Pure-black 4:5 light-meter frame with thin perimeter outline, bold L-brackets, 4 mid-edge ticks,
    // subtle 3x3 viewfinder grid, centered in-photo overlay caption & sharp high-contrast exposure ruler
    const fg = darkPaper ? "#ffffff" : "#121212";
    const mu = darkPaper ? "rgba(255,255,255,0.78)" : "rgba(18,18,18,0.72)";
    const slot = activeSlots[0];
    const px = Math.round(W * slot.x);
    const py = Math.round(H * slot.y);
    const pw = Math.round(W * slot.w);
    const ph = Math.round(H * slot.h);
    const tile = await renderDevelopedTile(photos[0], pw, ph, env);
    ctx.drawImage(tile, px, py, pw, ph);

    ctx.save();
    // Subtle 3x3 viewfinder grid inside photo (delicate dark halo + crisp white hairline)
    for (const frac of [1 / 3, 2 / 3]) {
      const gx = Math.round(px + pw * frac) + 0.5;
      const gy = Math.round(py + ph * frac) + 0.5;
      ctx.strokeStyle = "rgba(0,0,0,0.28)";
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(gx, py);
      ctx.lineTo(gx, py + ph);
      ctx.moveTo(px, gy);
      ctx.lineTo(px + pw, gy);
      ctx.stroke();

      ctx.strokeStyle = "rgba(255,255,255,0.56)";
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(gx, py);
      ctx.lineTo(gx, py + ph);
      ctx.moveTo(px, gy);
      ctx.lineTo(px + pw, gy);
      ctx.stroke();
    }

    // Crisp thin white perimeter outline around the photo
    ctx.strokeStyle = darkPaper ? "rgba(255,255,255,0.90)" : "rgba(18,18,18,0.88)";
    ctx.lineWidth = 1.6;
    ctx.strokeRect(px + 0.5, py + 0.5, pw - 1, ph - 1);

    // Heavy bold L-corner brackets (6px) hugging outer corners
    const br = Math.round(Math.min(pw, ph) * 0.056);
    ctx.strokeStyle = fg;
    ctx.lineWidth = 6;
    ctx.lineCap = "butt";
    ctx.lineJoin = "miter";
    const corners: [number, number, number, number][] = [
      [px - 1, py - 1, 1, 1],
      [px + pw + 1, py - 1, -1, 1],
      [px - 1, py + ph + 1, 1, -1],
      [px + pw + 1, py + ph + 1, -1, -1],
    ];
    for (const [cx, cy, dx, dy] of corners) {
      ctx.beginPath();
      ctx.moveTo(cx + dx * br, cy);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx, cy + dy * br);
      ctx.stroke();
    }

    // 4 bold short mid-edge ticks centered on top, bottom, left, and right perimeter edges
    const midHalf = Math.round(Math.min(pw, ph) * 0.042);
    const midX = Math.round(px + pw / 2);
    const midY = Math.round(py + ph / 2);
    ctx.beginPath();
    ctx.moveTo(midX - midHalf, py - 1);
    ctx.lineTo(midX + midHalf, py - 1);
    ctx.moveTo(midX - midHalf, py + ph + 1);
    ctx.lineTo(midX + midHalf, py + ph + 1);
    ctx.moveTo(px - 1, midY - midHalf);
    ctx.lineTo(px - 1, midY + midHalf);
    ctx.moveTo(px + pw + 1, midY - midHalf);
    ctx.lineTo(px + pw + 1, midY + midHalf);
    ctx.stroke();

    // Top centered header
    const header = getFieldText(options, "title");
    if (header) {
      ctx.fillStyle = fg;
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      ctx.font = options.titleFont === "instrument-italic"
        ? '600 18px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif'
        : getTitleFontCss(options.titleFont, 22);
      ctx.fillText(header.toUpperCase(), W / 2, Math.max(46, Math.round(py * 0.56)), pw);
    }

    // Center Overlay Note rendered cleanly centered INSIDE the photo
    const sub = getFieldText(options, "subtitle");
    if (sub) {
      ctx.save();
      ctx.fillStyle = "#ffffff";
      ctx.shadowColor = "rgba(0,0,0,0.52)";
      ctx.shadowBlur = 10;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = options.titleFont === "instrument-italic"
        ? '600 18px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif'
        : getTitleFontCss(options.titleFont, 22);
      ctx.fillText(sub.toUpperCase(), px + pw / 2, py + ph / 2, pw * 0.72);
      ctx.restore();
    }

    // Sharp, high-contrast analog exposure meter scale (-20, -10, ■ + center needle, 10, 20)
    const bottomZoneTop = py + ph;
    const bottomZoneH = H - bottomZoneTop;
    const rulerY = Math.min(H - 74, Math.round(bottomZoneTop + bottomZoneH * 0.51));
    const rulerW = Math.min(W - 68, Math.round(pw * 1.07));
    const rulerStart = Math.round((W - rulerW) / 2);
    const halfTicks = 26;
    const totalSteps = halfTicks * 2;

    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.font = '500 17px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';

    for (let idx = -halfTicks; idx <= halfTicks; idx++) {
      const tx = Math.round(rulerStart + ((idx + halfTicks) / totalSteps) * rulerW) + 0.5;
      if (idx === 0) {
        // Extended thicker center needle + crisp floating solid white square above
        ctx.save();
        ctx.strokeStyle = fg;
        ctx.lineWidth = 5.5;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(tx, rulerY - 22);
        ctx.lineTo(tx, rulerY + 42);
        ctx.stroke();
        const sq = 8;
        ctx.fillStyle = fg;
        ctx.fillRect(Math.round(tx - sq / 2), Math.round(rulerY - 46), sq, sq);
        ctx.restore();
        continue;
      }

      const major = idx === -20 || idx === -10 || idx === 10 || idx === 20;
      const tickH = major ? 42 : 28;
      ctx.strokeStyle = major ? fg : mu;
      ctx.lineWidth = major ? 2.2 : 1.7;
      ctx.lineCap = "butt";
      ctx.beginPath();
      ctx.moveTo(tx, rulerY - tickH / 2);
      ctx.lineTo(tx, rulerY + tickH / 2);
      ctx.stroke();

      if (major) {
        ctx.fillStyle = fg;
        ctx.fillText(String(idx), tx, rulerY - 38);
      }
    }
    ctx.restore();
    drawCreditMark(ctx, W / 2, H - 18, creditsText, mu, darkPaper ? logoDark : logoLight);
    return;
  }

  if (preset.id === "diptych-notes") {
    // 2 stacked editorial frames on selectable paper with left (1)/(2) indices & top/bottom captions
    const fg = darkPaper ? "#f4efe6" : "#1c1a17";
    const mu = darkPaper ? "rgba(244,239,230,0.68)" : "#4c4943";

    for (let i = 0; i < 2; i++) {
      const slot = activeSlots[i];
      const sx = Math.round(W * slot.x);
      const sy = Math.round(H * slot.y);
      const sw = Math.round(W * slot.w);
      const sh = Math.round(H * slot.h);
      const p = photos[i] ?? photos[photos.length - 1];
      const tile = await renderDevelopedTile(p, sw, sh, env);
      drawRecessedPhoto(ctx, tile, sx, sy, sw, sh, 0, darkPaper);
    }

    const s0 = activeSlots[0];
    const s1 = activeSlots[1];
    const xLeft = Math.round(W * s0.x);
    const topCap = getFieldText(options, "title");
    const tag1 = getFieldText(options, "tag1");
    const tag2 = getFieldText(options, "tag2");
    const botCap = getFieldText(options, "subtitle");

    ctx.save();
    ctx.fillStyle = fg;
    if (topCap) {
      ctx.textAlign = "left";
      ctx.font = options.titleFont === "instrument-italic"
        ? '500 24px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif'
        : getTitleFontCss(options.titleFont, 28);
      ctx.fillText(topCap, xLeft, Math.round(H * s0.y) - 22, W * s0.w);
    }
    ctx.fillStyle = mu;
    ctx.font = '500 22px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
    ctx.textAlign = "right";
    if (tag1) ctx.fillText(tag1, xLeft - 24, Math.round(H * (s0.y + s0.h * 0.42)), xLeft - 36);
    if (tag2) ctx.fillText(tag2, xLeft - 24, Math.round(H * (s1.y + s1.h * 0.42)), xLeft - 36);
    if (botCap) {
      ctx.fillStyle = fg;
      ctx.textAlign = "left";
      ctx.font = options.titleFont === "instrument-italic"
        ? '500 24px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif'
        : getTitleFontCss(options.titleFont, 28);
      ctx.fillText(botCap, xLeft, Math.round(H * (s1.y + s1.h)) + 40, W * s1.w);
    }
    ctx.restore();
    drawCreditMark(ctx, W / 2, H - 22, creditsText, mu, darkPaper ? logoDark : logoLight);
    return;
  }

  if (preset.id === "quad-strip") {
    // Wide museum paper holding 4 side-by-side vertical frames + delicate italic note beneath frame 1
    const fg = darkPaper ? "#f4efe6" : "#1c1a17";
    const mu = darkPaper ? "rgba(244,239,230,0.62)" : "#5c544a";

    for (let i = 0; i < 4; i++) {
      const slot = activeSlots[i];
      const sx = Math.round(W * slot.x);
      const sy = Math.round(H * slot.y);
      const sw = Math.round(W * slot.w);
      const sh = Math.round(H * slot.h);
      const p = photos[i % photos.length];
      const tile = await renderDevelopedTile(p, sw, sh, env);
      drawRecessedPhoto(ctx, tile, sx, sy, sw, sh, 0, darkPaper);
    }

    const note = getFieldText(options, "title");
    if (note) {
      const first = activeSlots[0];
      ctx.save();
      ctx.fillStyle = fg;
      ctx.textAlign = "left";
      ctx.font = options.titleFont === "instrument-italic"
        ? 'italic 400 32px "Instrument Serif", Georgia, serif'
        : getTitleFontCss(options.titleFont, 30);
      ctx.fillText(note, Math.round(W * first.x), Math.round(H * (first.y + first.h)) + 44, W * 0.65);
      ctx.restore();
    }
    drawCreditMark(ctx, W / 2, H - 22, creditsText, mu, darkPaper ? logoDark : logoLight);
    return;
  }

  if (preset.id === "calendar-recap") {
    // Crisp sharp natural full-bleed background photo (light darkening veil only, NO heavy blur)
    // overlaid with a TRUE 7-column x 5-row (35-cell) monthly calendar grid aligned under Mon-Sun
    const bgTile = await renderDevelopedTile(photos[0], W, H, env);
    ctx.drawImage(bgTile, 0, 0, W, H);

    const minimalOutlineMode = !darkPaper;

    // Subtle darkening veil + gentle top/bottom scrims for crisp white typography legibility
    ctx.save();
    ctx.fillStyle = minimalOutlineMode ? "rgba(8, 8, 10, 0.16)" : "rgba(8, 8, 10, 0.22)";
    ctx.fillRect(0, 0, W, H);

    const topScrim = ctx.createLinearGradient(0, 0, 0, H * 0.36);
    topScrim.addColorStop(0, "rgba(8, 8, 10, 0.18)");
    topScrim.addColorStop(1, "rgba(8, 8, 10, 0)");
    ctx.fillStyle = topScrim;
    ctx.fillRect(0, 0, W, H * 0.36);

    const botScrim = ctx.createLinearGradient(0, H * 0.76, 0, H);
    botScrim.addColorStop(0, "rgba(8, 8, 10, 0)");
    botScrim.addColorStop(1, "rgba(8, 8, 10, 0.40)");
    ctx.fillStyle = botScrim;
    ctx.fillRect(0, H * 0.76, W, H * 0.24);
    ctx.restore();

    // True 7x5 full monthly calendar grid derived from shared getCalendarRecapGrid so hitboxes stay 1:1
    const cols = 7;
    const rows = 5;
    const calGrid = getCalendarRecapGrid(options.aspect);
    const gridX = Math.round(W * calGrid.startX);
    const gridY = Math.round(H * calGrid.startY);
    const stepX = W * calGrid.stepX;
    const stepY = H * calGrid.stepY;
    const gridW = Math.round(stepX * cols);
    const gridH = Math.round(stepY * rows);
    const gridBottom = gridY + gridH;

    const monthTitle = getFieldText(options, "title");
    const reflection = getFieldText(options, "subtitle");
    const cal = parseCalendarRecapMonth(monthTitle, photos.length);

    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.44)";
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 1;
    if (monthTitle) {
      ctx.fillStyle = "#ffffff";
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      ctx.font = options.titleFont === "instrument-italic"
        ? '400 32px -apple-system, BlinkMacSystemFont, "SF Pro Display", "Helvetica Neue", sans-serif'
        : getTitleFontCss(options.titleFont, 32);
      ctx.fillText(monthTitle, W / 2, Math.max(66, Math.round(gridY - stepY * 0.96)), gridW);
    }

    // 7 day-of-week headers aligned directly above each column of the 7x5 grid
    const weekdays = minimalOutlineMode
      ? ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
      : ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
    ctx.fillStyle = "rgba(255, 255, 255, 0.94)";
    ctx.font = '400 20px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    const weekdayY = Math.round(gridY - Math.max(22, stepY * 0.24));
    for (let c = 0; c < cols; c++) {
      ctx.fillText(weekdays[c], Math.round(gridX + (c + 0.5) * stepX), weekdayY, stepX * 0.92);
    }
    ctx.restore();

    // <= 6 photos: iconic 6 curated cells (cycling photos[i % photos.length]);
    // > 6 photos: sequential days 1..min(photos.length, daysInMonth) matching Monday-first calendar
    const photoCellMap = new Map<string, number>();
    if (photos.length <= 6) {
      CALENDAR_RECAP_CURATED_CELLS.forEach(([r, c], idx) => {
        photoCellMap.set(`${r},${c}`, idx);
      });
    } else {
      const populatedDays = Math.min(photos.length, cal.daysInMonth);
      for (let dayIdx = 0; dayIdx < populatedDays; dayIdx++) {
        const cellIdx = (cal.startCol + dayIdx) % 35;
        photoCellMap.set(`${Math.floor(cellIdx / 7)},${cellIdx % 7}`, dayIdx);
      }
    }

    const dayNumMap = new Map<string, number>();
    for (let d = 1; d <= cal.daysInMonth; d++) {
      const cellIdx = (cal.startCol + d - 1) % 35;
      dayNumMap.set(`${Math.floor(cellIdx / 7)},${cellIdx % 7}`, d);
    }

    const inset = minimalOutlineMode ? Math.max(4, Math.round(stepX * 0.042)) : 0;

    // 1. Render photo cells & (in light/ivory minimal outline mode) clean thin-white-outlined empty squares
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const x0 = Math.round(gridX + col * stepX);
        const y0 = Math.round(gridY + row * stepY);
        const x1 = Math.round(gridX + (col + 1) * stepX);
        const y1 = Math.round(gridY + (row + 1) * stepY);
        const cx = x0 + inset;
        const cy = y0 + inset;
        const cw = x1 - inset - cx;
        const ch = y1 - inset - cy;
        const photoIdx = photoCellMap.get(`${row},${col}`);

        if (photoIdx !== undefined) {
          const p = photos[photoIdx % photos.length];
          const tile = await renderDevelopedTile(p, cw, ch, env);
          ctx.drawImage(tile, cx, cy, cw, ch);
        } else if (minimalOutlineMode) {
          ctx.save();
          ctx.strokeStyle = "rgba(255, 255, 255, 0.92)";
          ctx.lineWidth = 2.6;
          ctx.strokeRect(cx + 1.3, cy + 1.3, cw - 2.6, ch - 2.6);
          ctx.restore();
        }
      }
    }

    // 2. In default/dark mode, draw crisp shared thin-white grid outlines + subtle 1..daysInMonth numerals
    if (!minimalOutlineMode) {
      ctx.save();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.74)";
      ctx.lineWidth = 1.4;
      for (let c = 0; c <= cols; c++) {
        const lx = Math.round(gridX + c * stepX) + 0.5;
        ctx.beginPath();
        ctx.moveTo(lx, gridY);
        ctx.lineTo(lx, gridBottom);
        ctx.stroke();
      }
      for (let r = 0; r <= rows; r++) {
        const ly = Math.round(gridY + r * stepY) + 0.5;
        ctx.beginPath();
        ctx.moveTo(gridX, ly);
        ctx.lineTo(gridX + gridW, ly);
        ctx.stroke();
      }

      ctx.fillStyle = "rgba(255, 255, 255, 0.94)";
      ctx.shadowColor = "rgba(0, 0, 0, 0.52)";
      ctx.shadowBlur = 5;
      ctx.font = '400 18px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif';
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
          const dayNum = dayNumMap.get(`${row},${col}`);
          if (dayNum === undefined) continue;
          const x0 = Math.round(gridX + col * stepX);
          const y0 = Math.round(gridY + row * stepY);
          ctx.fillText(String(dayNum), x0 + 10, y0 + 25);
        }
      }
      ctx.restore();
    }

    // Crisp 2-line minimalist sans-serif reflection footer at the bottom
    if (reflection) {
      ctx.save();
      ctx.fillStyle = "rgba(255, 255, 255, 0.95)";
      ctx.shadowColor = "rgba(0, 0, 0, 0.52)";
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 1;
      ctx.font = '400 21px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif';
      const footerY = Math.min(H - 96, Math.max(gridBottom + 64, Math.round(H * 0.89)));
      drawWrappedText(ctx, reflection, W / 2, footerY, W * 0.78, 29, 2, "center");
      ctx.restore();
    }
    drawCreditMark(ctx, W / 2, H - 24, creditsText, "rgba(255,252,246,0.52)", logoDark);
    return;
  }

  const drawTightCredit = (c: CanvasRenderingContext2D, cx: number, by: number, color: string, maxW = W * 0.88) => {
    if (!creditsText.trim()) return;
    c.save();
    c.font = '600 13px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
    c.fillStyle = color;
    c.textAlign = "center";
    c.textBaseline = "alphabetic";
    c.fillText(creditsText.split("").join("\u200A"), cx, by, maxW);
    c.restore();
  };

  const drawTriRight = (tx: number, cy: number, tw: number, th: number, hollow = false) => {
    ctx.beginPath();
    ctx.moveTo(tx, cy - th / 2);
    ctx.lineTo(tx + tw, cy);
    ctx.lineTo(tx, cy + th / 2);
    ctx.closePath();
    if (hollow) ctx.stroke();
    else ctx.fill();
  };

  if (preset.id === "cinema-reel") {
    // 16mm/Super-8 vertical continuous cinema reel: 3 rounded widescreen frames + peeking top/bottom slivers,
    // one large pitch-black left registration sprocket with warm halation rim, vertical left credit & golden Frame 3 title
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, W, H);

    const rects = activeSlots.map((s) => ({
      x: Math.round(W * s.x),
      y: Math.round(H * s.y),
      w: Math.round(W * s.w),
      h: Math.round(H * s.h),
    }));
    const tiles: HTMLCanvasElement[] = [];
    for (let i = 0; i < 3; i++) {
      const p = photos[i] ?? photos[photos.length - 1];
      tiles.push(await renderDevelopedTile(p, rects[i].w, rects[i].h, env));
    }

    const [r0, r1, r2] = rects;
    const gapPx = Math.max(8, r1.y - (r0.y + r0.h));
    const cornerR = Math.round(W * 0.044);

    // Subtle top peeking neighbor sliver (bottom of Frame 3 looping continuously)
    const topSliverH = r0.y - gapPx;
    if (topSliverH > 6) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(r0.x, -4, r0.w, topSliverH + 4, [0, 0, cornerR, cornerR]);
      ctx.clip();
      const srcH = Math.max(8, Math.round((topSliverH / r2.h) * tiles[2].height));
      ctx.drawImage(tiles[2], 0, tiles[2].height - srcH, tiles[2].width, srcH, r0.x, 0, r0.w, topSliverH);
      ctx.fillStyle = "rgba(0, 0, 0, 0.24)";
      ctx.fillRect(r0.x, 0, r0.w, topSliverH);
      ctx.restore();
    }

    // Subtle bottom peeking neighbor sliver (top of Frame 1 looping continuously)
    const botSliverY = r2.y + r2.h + gapPx;
    const botSliverH = H - botSliverY;
    if (botSliverH > 6) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(r0.x, botSliverY, r0.w, botSliverH + 4, [cornerR, cornerR, 0, 0]);
      ctx.clip();
      const srcH = Math.max(8, Math.round((botSliverH / r0.h) * tiles[0].height));
      ctx.drawImage(tiles[0], 0, 0, tiles[0].width, srcH, r0.x, botSliverY, r0.w, botSliverH);
      ctx.fillStyle = "rgba(0, 0, 0, 0.24)";
      ctx.fillRect(r0.x, botSliverY, r0.w, botSliverH);
      if (creditsText.trim()) {
        const botFade = ctx.createLinearGradient(0, H - 40, 0, H);
        botFade.addColorStop(0, "rgba(0,0,0,0)");
        botFade.addColorStop(1, "rgba(0,0,0,0.72)");
        ctx.fillStyle = botFade;
        ctx.fillRect(r0.x, H - 40, r0.w, 40);
      }
      ctx.restore();
    }

    // Large left registration sprocket geometry (centered vertically on Frame 2)
    const spW = Math.round(W * 0.172);
    const spH = Math.round(r1.h * 0.72);
    const spR = Math.round(spW * 0.14);
    const spX = Math.round(W * 0.014);
    const spY = r1.y + Math.round((r1.h - spH) / 2);

    // 3 main stacked wide rounded 16mm film frames
    for (let i = 0; i < 3; i++) {
      const r = rects[i];
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(r.x, r.y, r.w, r.h, cornerR);
      ctx.clip();
      ctx.drawImage(tiles[i], r.x, r.y, r.w, r.h);

      // Warm halation glow bleeding from the registration sprocket into Frame 2's left rim
      if (i === 1) {
        const bloomX = spX + spW * 0.94;
        const bloomY = spY + spH * 0.5;
        const bloomR = Math.round(spH * 0.68);
        const halo = ctx.createRadialGradient(bloomX, bloomY, spW * 0.06, bloomX, bloomY, bloomR);
        halo.addColorStop(0, "rgba(255, 224, 152, 0.44)");
        halo.addColorStop(0.35, "rgba(242, 174, 84, 0.2)");
        halo.addColorStop(0.7, "rgba(210, 128, 46, 0.06)");
        halo.addColorStop(1, "rgba(210, 128, 46, 0)");
        ctx.fillStyle = halo;
        ctx.fillRect(r.x, r.y, Math.min(r.w, bloomR * 1.3), r.h);
      }

      // Soft optical gate edge feathering
      ctx.strokeStyle = "rgba(0, 0, 0, 0.78)";
      ctx.lineWidth = 6;
      ctx.shadowColor = "#000000";
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.roundRect(r.x, r.y, r.w, r.h, cornerR);
      ctx.stroke();

      // Subtle chromatic film-gate rim catchlight
      ctx.shadowBlur = 0;
      ctx.strokeStyle = "rgba(218, 232, 250, 0.14)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2, cornerR - 1);
      ctx.stroke();
      ctx.restore();
    }

    // Pitch-black rounded registration sprocket notch + warm multi-pass halation rim
    ctx.save();
    ctx.fillStyle = "#000000";
    ctx.beginPath();
    ctx.roundRect(spX, spY, spW, spH, spR);
    ctx.fill();

    ctx.shadowColor = "rgba(248, 176, 82, 0.88)";
    ctx.shadowBlur = 18;
    ctx.strokeStyle = "rgba(244, 188, 102, 0.54)";
    ctx.lineWidth = 4;
    ctx.stroke();

    const rimGrad = ctx.createLinearGradient(spX, spY, spX + spW, spY + spH * 0.25);
    rimGrad.addColorStop(0, "rgba(186, 152, 114, 0.56)");
    rimGrad.addColorStop(0.55, "rgba(244, 214, 154, 0.86)");
    rimGrad.addColorStop(1, "rgba(255, 244, 212, 0.96)");
    ctx.shadowColor = "rgba(255, 214, 134, 0.76)";
    ctx.shadowBlur = 6;
    ctx.strokeStyle = rimGrad;
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.restore();

    // Crisp rotated vertical white edge credit along the lower-left margin (below sprocket)
    const edgeCredit = getFieldText(options, "subtitle");
    if (edgeCredit) {
      ctx.save();
      const creditX = r0.x - Math.round(W * 0.028);
      const creditBottomY = Math.min(H - 26, r2.y + r2.h + Math.round(H * 0.045));
      const maxSpan = Math.max(120, creditBottomY - (spY + spH + 28));
      ctx.translate(creditX, creditBottomY);
      ctx.rotate(-Math.PI / 2);
      ctx.fillStyle = "rgba(244, 242, 236, 0.92)";
      ctx.font = '600 17px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif';
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(edgeCredit.toUpperCase().split("").join("\u200A"), 0, 0, maxSpan);
      ctx.restore();
    }

    // Delicate spaced golden film title overlaid softly inside Frame 3
    const filmTitle = getFieldText(options, "title");
    if (filmTitle) {
      const tx = r2.x + Math.round(r2.w * 0.045);
      const ty = r2.y + Math.round(r2.h * 0.44);
      const spaced = filmTitle.split("").join("\u2005");
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(r2.x, r2.y, r2.w, r2.h, cornerR);
      ctx.clip();
      const legGrad = ctx.createRadialGradient(tx + r2.w * 0.22, ty, 12, tx + r2.w * 0.22, ty, r2.w * 0.36);
      legGrad.addColorStop(0, "rgba(0, 0, 0, 0.34)");
      legGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = legGrad;
      ctx.fillRect(r2.x, r2.y, r2.w, r2.h);

      ctx.fillStyle = "#e6ca5c";
      ctx.shadowColor = "rgba(0, 0, 0, 0.56)";
      ctx.shadowBlur = 12;
      ctx.font = options.titleFont === "instrument-italic"
        ? '600 36px -apple-system, BlinkMacSystemFont, "SF Pro Display", "Helvetica Neue", sans-serif'
        : getTitleFontCss(options.titleFont, 38);
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(spaced, tx, ty, r2.w * 0.88);
      ctx.restore();
    }

    drawTightCredit(ctx, r0.x + r0.w / 2, H - 12, "rgba(244,240,232,0.48)", r0.w * 0.92);
    return;
  }

  if (preset.id === "darkroom-strip") {
    // Full-bleed darkroom contact scan of vertical 35mm film strip: left & right sprockets,
    // crisp vertical white edge codes, 3 stacked exposures, plus a second peeking 35mm strip on the far right
    ctx.fillStyle = "#161513";
    ctx.fillRect(0, 0, W, H);

    const strip1Right = Math.round(W * 0.706);
    const strip2Left = strip1Right + 4;
    // Slight warm darkroom tonal separation between Strip 1 and adjacent Strip 2
    const strip1Grad = ctx.createLinearGradient(0, 0, strip1Right, 0);
    strip1Grad.addColorStop(0, "#191816");
    strip1Grad.addColorStop(0.5, "#151412");
    strip1Grad.addColorStop(1, "#181715");
    ctx.fillStyle = strip1Grad;
    ctx.fillRect(0, 0, strip1Right, H);

    ctx.fillStyle = "#060605";
    ctx.fillRect(strip1Right, 0, 4, H);

    ctx.fillStyle = "#141311";
    ctx.fillRect(strip2Left, 0, W - strip2Left, H);

    const rects = activeSlots.map((s) => ({
      x: Math.round(W * s.x),
      y: Math.round(H * s.y),
      w: Math.round(W * s.w),
      h: Math.round(H * s.h),
    }));
    const tiles: HTMLCanvasElement[] = [];
    for (let i = 0; i < 3; i++) {
      const p = photos[i] ?? photos[photos.length - 1];
      const tile = await renderDevelopedTile(p, rects[i].w, rects[i].h, env);
      tiles.push(tile);
      ctx.drawImage(tile, rects[i].x, rects[i].y, rects[i].w, rects[i].h);
      ctx.save();
      ctx.strokeStyle = "rgba(0, 0, 0, 0.58)";
      ctx.lineWidth = 2;
      ctx.strokeRect(rects[i].x + 1, rects[i].y + 1, rects[i].w - 2, rects[i].h - 2);
      ctx.restore();
    }

    // Second 35mm film strip peeking vertically along the far right edge (staggered vertically like hand-cut contact sheet)
    const peekX = Math.round(W * 0.824);
    const peekW = W - peekX;
    const peekGap = Math.max(18, rects[1].y - (rects[0].y + rects[0].h));
    const peekH = rects[0].h;
    const peekOrder = [1, 2, 0];
    const peekOffsetY = -Math.round(peekH * 0.08);
    for (let i = 0; i < 3; i++) {
      const py = peekOffsetY + i * (peekH + peekGap);
      if (py >= H || py + peekH <= 0) continue;
      const srcTile = tiles[peekOrder[i]];
      const srcSliceW = Math.max(8, Math.min(srcTile.width, Math.round((peekW / rects[0].w) * srcTile.width)));
      ctx.save();
      ctx.beginPath();
      ctx.rect(peekX, Math.max(0, py), peekW, Math.min(H - Math.max(0, py), py + peekH - Math.max(0, py)));
      ctx.clip();
      ctx.drawImage(srcTile, 0, 0, srcSliceW, srcTile.height, peekX, py, peekW, peekH);
      ctx.fillStyle = "rgba(18, 17, 14, 0.24)";
      ctx.fillRect(peekX, py, peekW, peekH);
      ctx.restore();
    }

    // Authentic 35mm sprocket perforation rails (Strip 1 left, Strip 1 right, Strip 2 left)
    const spW = Math.round(W * 0.048);
    const spH = Math.round(spW * 0.68);
    const spPitch = Math.round(spH * 2.18);
    const spR = 8;
    const railDefs = [
      { x: Math.round(W * 0.072), yOff: -Math.round(spH * 0.25) },
      { x: Math.round(W * 0.637), yOff: -Math.round(spH * 0.25) },
      { x: Math.round(W * 0.763), yOff: -Math.round(spH * 0.25) + 14 },
    ];
    for (const rail of railDefs) {
      for (let y = rail.yOff; y < H + spH; y += spPitch) {
        ctx.save();
        ctx.fillStyle = "#040403";
        ctx.beginPath();
        ctx.roundRect(rail.x, y, spW, spH, spR);
        ctx.fill();
        ctx.strokeStyle = "rgba(224, 218, 206, 0.12)";
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.restore();
      }
    }

    // Crisp vertical white edge codes (rotated +90deg CW reading top-to-bottom)
    const stockCode = getFieldText(options, "title").toUpperCase();
    const startRaw = getFieldText(options, "subtitle");
    const parsedNum = Number.parseInt(startRaw, 10);
    const baseNum = Number.isFinite(parsedNum) ? parsedNum : 28;
    const drawVertCode = (cx: number, cy: number, text: string, size: number, arrow = false) => {
      if (!text) return;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(Math.PI / 2);
      ctx.fillStyle = "rgba(244, 240, 232, 0.88)";
      ctx.shadowColor = "rgba(255, 250, 240, 0.24)";
      ctx.shadowBlur = 3;
      ctx.font = `700 ${size}px ui-monospace, "SF Mono", Menlo, monospace`;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      if (arrow) {
        ctx.fillRect(-16, -0.7, 11, 1.4);
        ctx.beginPath();
        ctx.moveTo(-5, -3.2);
        ctx.lineTo(0, 0);
        ctx.lineTo(-5, 3.2);
        ctx.closePath();
        ctx.fill();
      }
      ctx.fillText(text, arrow ? 4 : 0, 0);
      ctx.restore();
    };

    const leftOuterX = Math.round(W * 0.022);
    const leftInnerX = Math.round(W * 0.05);
    const seamOuterX = Math.round(W * 0.724);
    const seamInnerX = Math.round(W * 0.746);
    const s1RightX = Math.round(W * 0.696);
    const codeSteps = [0.03, 0.41, 0.79];
    for (let i = 0; i < codeSteps.length; i++) {
      const yBase = Math.round(H * codeSteps[i]);
      if (stockCode) {
        drawVertCode(leftOuterX, yBase, stockCode, 17);
        drawVertCode(seamOuterX, Math.max(12, yBase - Math.round(H * 0.03)), stockCode, 15);
      }
      if (startRaw) {
        drawVertCode(leftInnerX, yBase + Math.round(H * 0.05), `${baseNum - 1 + i}A`, 15, true);
        drawVertCode(seamInnerX, yBase + Math.round(H * 0.02), `${Math.max(1, baseNum - 7 + i)}A`, 14, true);
        if (i < 2) {
          drawVertCode(leftInnerX, yBase + Math.round(H * 0.24), String(baseNum + i), 20);
          drawVertCode(leftOuterX, yBase + Math.round(H * 0.28), String(baseNum + 7 + i), 15);
          drawVertCode(s1RightX, yBase + Math.round(H * 0.25), String(baseNum + i), 15);
          drawVertCode(seamInnerX, yBase + Math.round(H * 0.22), String(Math.max(1, baseNum - 6 + i)), 17);
        }
      }
    }

    // Subtle deterministic darkroom dust specks on film rails
    let dSeed = 409123;
    const dRng = () => {
      dSeed = (Math.imul(dSeed, 1664525) + 1013904223) >>> 0;
      return dSeed / 4294967296;
    };
    ctx.save();
    for (let i = 0; i < 64; i++) {
      const dx = dRng() * W;
      const dy = dRng() * H;
      const dr = 0.6 + dRng() * 1.1;
      ctx.fillStyle = `rgba(244, 240, 232, ${0.08 + dRng() * 0.18})`;
      ctx.fillRect(dx, dy, dr, dr);
    }
    ctx.restore();

    drawTightCredit(ctx, rects[0].x + rects[0].w / 2, H - 11, "rgba(244,240,232,0.46)", rects[0].w * 0.96);
    return;
  }

  if (preset.id === "negative-roll") {
    // Horizontal sprocketless 35mm darkroom strip on pitch black: 2 center landscape frames + 2 peeking half-frame slivers
    // and crisp glowing white rebate codes (TROUVAILLE 5063 TX, 27, ▷ 27A, 28, 29)
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, W, H);

    const r0 = {
      x: Math.round(W * activeSlots[0].x),
      y: Math.round(H * activeSlots[0].y),
      w: Math.round(W * activeSlots[0].w),
      h: Math.round(H * activeSlots[0].h),
    };
    const r1 = {
      x: Math.round(W * activeSlots[1].x),
      y: Math.round(H * activeSlots[1].y),
      w: Math.round(W * activeSlots[1].w),
      h: Math.round(H * activeSlots[1].h),
    };
    const gapPx = Math.max(8, r1.x - (r0.x + r0.w));
    const frameR = 4;

    const tile0 = await renderDevelopedTile(photos[0], r0.w, r0.h, env);
    const tile1 = await renderDevelopedTile(photos[1] ?? photos[0], r1.w, r1.h, env);

    // Left peeking half-frame sliver (reusing right slice of photo 2)
    const leftSliverW = r0.x - gapPx;
    if (leftSliverW > 8) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(-4, r0.y, leftSliverW + 4, r0.h, [0, frameR, frameR, 0]);
      ctx.clip();
      const srcW = Math.max(8, Math.min(tile1.width, Math.round((leftSliverW / r1.w) * tile1.width)));
      ctx.drawImage(tile1, tile1.width - srcW, 0, srcW, tile1.height, 0, r0.y, leftSliverW, r0.h);
      ctx.fillStyle = "rgba(0, 0, 0, 0.16)";
      ctx.fillRect(0, r0.y, leftSliverW, r0.h);
      ctx.restore();
    }

    // Right peeking half-frame sliver (reusing left slice of photo 1)
    const rightSliverX = r1.x + r1.w + gapPx;
    const rightSliverW = W - rightSliverX;
    if (rightSliverW > 8) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(rightSliverX, r1.y, rightSliverW + 4, r1.h, [frameR, 0, 0, frameR]);
      ctx.clip();
      const srcW = Math.max(8, Math.min(tile0.width, Math.round((rightSliverW / r0.w) * tile0.width)));
      ctx.drawImage(tile0, 0, 0, srcW, tile0.height, rightSliverX, r1.y, rightSliverW, r1.h);
      ctx.fillStyle = "rgba(0, 0, 0, 0.16)";
      ctx.fillRect(rightSliverX, r1.y, rightSliverW, r1.h);
      ctx.restore();
    }

    // 2 center hero 35mm frames
    for (const [r, tile] of [[r0, tile0], [r1, tile1]] as const) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(r.x, r.y, r.w, r.h, frameR);
      ctx.clip();
      ctx.drawImage(tile, r.x, r.y, r.w, r.h);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.1)";
      ctx.lineWidth = 1;
      ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
      ctx.restore();
    }

    // Crisp glowing white rebate codes along top & bottom bands (NO sprockets)
    const stockCode = getFieldText(options, "title").toUpperCase();
    const topCodeY = r0.y - Math.max(26, Math.round(r0.h * 0.145));
    const botCodeY = r0.y + r0.h + Math.max(30, Math.round(r0.h * 0.16));
    const codeFontSize = Math.max(15, Math.min(19, Math.round(W * 0.0165)));

    ctx.save();
    ctx.fillStyle = "#f7f7f5";
    ctx.strokeStyle = "#f7f7f5";
    ctx.shadowColor = "rgba(255, 255, 255, 0.62)";
    ctx.shadowBlur = 7;
    ctx.font = `700 ${codeFontSize}px -apple-system, BlinkMacSystemFont, "SF Pro Display", "Helvetica Neue", sans-serif`;
    ctx.textBaseline = "middle";

    // Top row
    if (stockCode) {
      ctx.textAlign = "left";
      const tailHint = stockCode.slice(-4).trim();
      ctx.fillText(tailHint, 4, topCodeY);
      ctx.textAlign = "center";
      ctx.fillText(stockCode, r0.x + r0.w / 2, topCodeY, r0.w * 0.72);
      ctx.fillText(stockCode, r1.x + r1.w / 2, topCodeY, r1.w * 0.72);
      ctx.textAlign = "left";
      ctx.fillText(stockCode, rightSliverX + 18, topCodeY);
    }
    ctx.textAlign = "right";
    if (leftSliverW > 20) ctx.fillText("27", leftSliverW - 2, topCodeY);
    ctx.fillText("28", r0.x + r0.w - 2, topCodeY);
    ctx.fillText("29", r1.x + r1.w - 2, topCodeY);

    // Bottom row: frame numbers + hollow elongated right-pointing triangles (▷ 27A / ▷ 28A / ▷ 29A)
    const drawBottomMarker = (cx: number, label: string) => {
      const triW = 24;
      const triH = 7;
      ctx.lineWidth = 1.6;
      drawTriRight(cx - 32, botCodeY, triW, triH, true);
      ctx.font = `700 ${Math.round(codeFontSize * 0.84)}px ui-monospace, "SF Mono", Menlo, monospace`;
      ctx.textAlign = "left";
      ctx.fillText(label, cx - 2, botCodeY + 0.5);
    };
    ctx.font = `700 ${codeFontSize}px -apple-system, BlinkMacSystemFont, "SF Pro Display", "Helvetica Neue", sans-serif`;
    ctx.textAlign = "right";
    if (leftSliverW > 20) ctx.fillText("27", leftSliverW - 2, botCodeY);
    ctx.fillText("28", r0.x + r0.w - 2, botCodeY);
    ctx.fillText("29", r1.x + r1.w - 2, botCodeY);
    drawBottomMarker(r0.x + r0.w / 2, "27A");
    drawBottomMarker(r1.x + r1.w / 2, "28A");
    if (rightSliverW > 70) drawBottomMarker(rightSliverX + Math.min(rightSliverW * 0.55, 110), "29A");
    ctx.restore();

    const botCaption = getFieldText(options, "subtitle");
    if (botCaption) {
      ctx.save();
      ctx.fillStyle = "rgba(244, 240, 232, 0.86)";
      ctx.font = getTitleFontCss(options.titleFont, 28);
      ctx.textAlign = "center";
      ctx.fillText(botCaption, W / 2, Math.min(H - 64, botCodeY + 62), W * 0.78);
      ctx.restore();
    }

    const negBotSpace = H - botCodeY;
    drawCreditMark(ctx, W / 2, H - 22, creditsText, "rgba(244,240,232,0.48)", negBotSpace >= 100 ? logoDark : null);
    return;
  }

  if (preset.id === "amber-120") {
    // Pure-black sprocketless vertical 120 film strip: 3 stacked landscape frames separated by dark horizontal
    // rebate bands with glowing amber-orange film codes (► 52 400, ► STILL 4527) & faint emulsion track hairlines
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, W, H);

    const rects = activeSlots.map((s) => ({
      x: Math.round(W * s.x),
      y: Math.round(H * s.y),
      w: Math.round(W * s.w),
      h: Math.round(H * s.h),
    }));
    for (let i = 0; i < 3; i++) {
      const r = rects[i];
      const p = photos[i] ?? photos[photos.length - 1];
      const tile = await renderDevelopedTile(p, r.w, r.h, env);
      ctx.drawImage(tile, r.x, r.y, r.w, r.h);
      ctx.save();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.05)";
      ctx.lineWidth = 1;
      ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
      ctx.restore();
    }

    const [r0, r1, r2] = rects;
    const band0Y = Math.round(r0.y * 0.54);
    const band1Y = Math.round((r0.y + r0.h + r1.y) / 2);
    const band2Y = Math.round((r1.y + r1.h + r2.y) / 2);
    const botSpace = H - (r2.y + r2.h);
    const band3Y = Math.round(r2.y + r2.h + Math.min(34, botSpace * 0.36));

    // Faint horizontal amber-brown emulsion track hairlines on Bands 0 & 2
    ctx.save();
    ctx.strokeStyle = "rgba(168, 86, 38, 0.16)";
    ctx.lineWidth = 1.2;
    for (const by of [band0Y, band2Y]) {
      ctx.beginPath();
      ctx.moveTo(0, by - 13);
      ctx.lineTo(W, by - 13);
      ctx.moveTo(0, by + 13);
      ctx.lineTo(W, by + 13);
      ctx.stroke();
    }
    ctx.restore();

    const drawAmberGlow = (fn: () => void) => {
      ctx.save();
      ctx.fillStyle = "rgba(255, 108, 28, 0.56)";
      ctx.shadowColor = "rgba(255, 96, 18, 0.92)";
      ctx.shadowBlur = 14;
      fn();
      ctx.fillStyle = "#f5bd88";
      ctx.shadowColor = "rgba(255, 140, 48, 0.72)";
      ctx.shadowBlur = 4;
      fn();
      ctx.restore();
    };

    const rebateCode = getFieldText(options, "title").toUpperCase();
    const speedCode = getFieldText(options, "subtitle").toUpperCase();
    const formattedRebate = rebateCode ? rebateCode.replace(/\s+/g, "   ") : "";
    const codePx = Math.max(18, Math.min(23, Math.round(W * 0.02)));

    drawAmberGlow(() => {
      ctx.font = `700 ${codePx}px -apple-system, BlinkMacSystemFont, "SF Pro Display", "Helvetica Neue", sans-serif`;
      ctx.textBaseline = "middle";

      // Band 0 (► 52   400) & Band 2 (► 53   400)
      const numX = r0.x + Math.round(r0.w * 0.05);
      const isoX = r0.x + Math.round(r0.w * 0.76);
      for (const [by, num] of [[band0Y, "52"], [band2Y, "53"]] as const) {
        drawTriRight(numX, by, 26, 10);
        ctx.textAlign = "left";
        ctx.fillText(num, numX + 42, by + 0.5);
        if (speedCode) ctx.fillText(speedCode, isoX, by + 0.5);
      }

      // Band 1 & Band 3 (►    STILL 4527)
      const leftTriX = Math.round(r0.x * 0.36);
      for (const by of [band1Y, band3Y]) {
        drawTriRight(leftTriX, by, 32, 12);
        if (formattedRebate) {
          ctx.textAlign = "center";
          ctx.fillText(formattedRebate, W / 2, by + 0.5, r0.w * 0.9);
        }
      }
    });

    drawTightCredit(ctx, W / 2, H - 12, "rgba(244,232,218,0.42)", W * 0.88);
    return;
  }

  if (preset.id === "film-roll-4") {
    // 4-row staggered sprocketless continuous film roll (8 slots + peeking edge slivers),
    // crisp white edge codes & triangles, plus a realistic diagonal translucent masking tape strip across Row 3
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, W, H);

    const rects = activeSlots.map((s) => ({
      x: Math.round(W * s.x),
      y: Math.round(H * s.y),
      w: Math.round(W * s.w),
      h: Math.round(H * s.h),
    }));
    const tiles: HTMLCanvasElement[] = [];
    for (let i = 0; i < 8; i++) {
      const r = rects[i];
      const p = photos[i] ?? photos[i % photos.length];
      const tile = await renderDevelopedTile(p, r.w, r.h, env);
      tiles.push(tile);
      ctx.drawImage(tile, r.x, r.y, r.w, r.h);
    }

    // Organic peeking edge slivers reusing slot tiles with exact aspect preservation
    const drawEdgeSliver = (
      tile: HTMLCanvasElement,
      refW: number,
      dx: number,
      dy: number,
      dw: number,
      dh: number,
      fromRight: boolean,
    ) => {
      if (dw <= 4) return;
      const srcW = Math.max(8, Math.min(tile.width, Math.round((dw / Math.max(1, refW)) * tile.width)));
      const sx = fromRight ? tile.width - srcW : 0;
      ctx.save();
      ctx.drawImage(tile, sx, 0, srcW, tile.height, dx, dy, dw, dh);
      ctx.fillStyle = "rgba(0, 0, 0, 0.16)";
      ctx.fillRect(dx, dy, dw, dh);
      ctx.restore();
    };
    const gapX = Math.max(12, Math.round(W * 0.026));
    drawEdgeSliver(tiles[7], rects[7].w, 0, rects[0].y, Math.max(0, rects[0].x - gapX), rects[0].h, true);
    const r2RightX = rects[5].x + rects[5].w + gapX;
    drawEdgeSliver(tiles[0], rects[0].w, r2RightX, rects[5].y, Math.max(0, W - r2RightX), rects[5].h, false);
    drawEdgeSliver(tiles[3], rects[3].w, 0, rects[6].y, Math.max(0, rects[6].x - gapX), rects[6].h, true);

    // Crisp white horizontal rebate edge codes & elongated tiny wedge arrows
    const rollCode = getFieldText(options, "title").toUpperCase();
    const rollParts = rollCode ? rollCode.split(/\s+/).filter(Boolean) : [];
    const partA = rollParts[0] ?? "";
    const partB = rollParts.slice(1).join(" ");
    const startRaw = getFieldText(options, "subtitle");
    const parsedStart = Number.parseInt(startRaw, 10);
    const fStart = Number.isFinite(parsedStart) ? parsedStart : 22;

    const drawTopRebate = (cy: number, leftN: number, rightN: number, xShiftFrac: number, leftHint = "") => {
      ctx.save();
      ctx.fillStyle = "rgba(246, 246, 244, 0.92)";
      ctx.font = '700 15px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif';
      ctx.textBaseline = "middle";
      const shift = Math.round(W * xShiftFrac);
      if (leftHint) {
        ctx.textAlign = "left";
        ctx.fillText(leftHint, 2, cy);
      }
      ctx.textAlign = "center";
      if (startRaw) {
        ctx.fillText(String(leftN), Math.round(W * 0.21) + shift, cy);
        ctx.fillText(String(rightN), Math.round(W * 0.76) + shift, cy);
      }
      if (partA) {
        ctx.fillText(partA, Math.round(W * 0.39) + shift, cy);
        ctx.fillText(partA, Math.round(W * 0.96), cy);
      }
      if (partB) {
        ctx.fillText(partB, Math.round(W * 0.51) + shift, cy);
      }
      ctx.restore();
    };

    const drawSubWedge = (cx: number, cy: number, label: string) => {
      if (!startRaw) return;
      ctx.save();
      ctx.fillStyle = "rgba(246, 246, 244, 0.88)";
      ctx.font = '700 10px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.fillText(label, cx, cy - 2);
      ctx.fillRect(cx - 18, cy, 24, 1.4);
      drawTriRight(cx + 6, cy + 0.7, 14, 4.4);
      ctx.restore();
    };

    const r0Y = rects[0].y;
    const r0Bot = r0Y + rects[0].h;
    const r1Y = rects[2].y;
    const r1Bot = r1Y + rects[2].h;
    const r2Y = rects[4].y;
    const r2Bot = r2Y + rects[4].h;
    const r3Y = rects[6].y;

    drawTopRebate(Math.round(r0Y * 0.52), fStart, fStart + 1, 0.03, partB ? partB.slice(-2) : "");
    drawSubWedge(Math.round(W * 0.26), r0Bot + 16, `${fStart}A`);
    drawSubWedge(Math.round(W * 0.87), r0Bot + 16, `${fStart + 1}A`);
    drawTopRebate(r1Y - Math.max(12, Math.round((r1Y - r0Bot) * 0.28)), fStart, fStart + 1, -0.02);
    drawTopRebate(Math.round((r1Bot + r2Y) / 2), Math.max(1, fStart - 4), Math.max(2, fStart - 3), -0.02);
    drawSubWedge(Math.round(W * 0.46), r2Bot + 16, `${Math.max(2, fStart - 3)}A`);
    drawTopRebate(r3Y - Math.max(12, Math.round((r3Y - r2Bot) * 0.28)), Math.max(1, fStart - 4), Math.max(2, fStart - 3), -0.05);

    // Realistic diagonal translucent masking / cellophane tape strip crossing lower-left seam of Row 3
    ctx.save();
    const tapeCx = Math.round(W * 0.305);
    const tapeCy = Math.round(r2Bot + (r3Y - r2Bot) * 0.06);
    const tapeW = Math.round(W * 0.205);
    const tapeH = Math.round(W * 0.046);
    ctx.translate(tapeCx, tapeCy);
    ctx.rotate(-0.66);

    const traceTornTape = () => {
      const hw = tapeW / 2;
      const hh = tapeH / 2;
      ctx.beginPath();
      ctx.moveTo(-hw, -hh);
      ctx.lineTo(hw, -hh);
      // Serrated right cut edge
      const teeth = 5;
      for (let t = 0; t < teeth; t++) {
        const ty0 = -hh + (tapeH * (t + 0.5)) / teeth;
        const ty1 = -hh + (tapeH * (t + 1)) / teeth;
        ctx.lineTo(hw - 4, ty0);
        ctx.lineTo(hw, ty1);
      }
      ctx.lineTo(-hw, hh);
      // Serrated left cut edge
      for (let t = teeth - 1; t >= 0; t--) {
        const ty0 = -hh + (tapeH * (t + 0.5)) / teeth;
        const ty1 = -hh + (tapeH * t) / teeth;
        ctx.lineTo(-hw + 4, ty0);
        ctx.lineTo(-hw, ty1);
      }
      ctx.closePath();
    };

    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.42)";
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 4;
    traceTornTape();
    const tapeBody = ctx.createLinearGradient(-tapeW / 2, -tapeH / 2, tapeW / 2, tapeH / 2);
    tapeBody.addColorStop(0, "rgba(232, 234, 236, 0.28)");
    tapeBody.addColorStop(0.32, "rgba(255, 255, 255, 0.14)");
    tapeBody.addColorStop(0.65, "rgba(220, 224, 228, 0.24)");
    tapeBody.addColorStop(1, "rgba(246, 248, 250, 0.3)");
    ctx.fillStyle = tapeBody;
    ctx.fill();
    ctx.restore();

    // Clipped specular wrinkle sheen highlights inside the tape
    ctx.save();
    traceTornTape();
    ctx.clip();
    for (const [wx, alpha, lw] of [[-0.24, 0.24, 5], [0.06, 0.18, 8], [0.28, 0.22, 4]] as const) {
      ctx.strokeStyle = `rgba(255, 255, 255, ${alpha})`;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(tapeW * wx - 16, -tapeH);
      ctx.lineTo(tapeW * wx + 22, tapeH);
      ctx.stroke();
    }
    ctx.restore();

    // Subtle specular tape edge rim
    traceTornTape();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.36)";
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();

    drawTightCredit(ctx, W / 2, H - 10, "rgba(244,240,232,0.44)", W * 0.88);
    return;
  }

  if (preset.id === "cinema-triptych") {
    // Gapless full-bleed 3-panel stacked dark cinema widescreen triptych (ZERO borders, ZERO gaps)
    // with atmospheric dark legibility scrims & editorial 3-act typography
    const p0H = Math.round(H / 3);
    const p1H = Math.round(H / 3);
    const p2H = H - p0H - p1H;
    const panels = [
      { y: 0, h: p0H },
      { y: p0H, h: p1H },
      { y: p0H + p1H, h: p2H },
    ];
    for (let i = 0; i < 3; i++) {
      const p = photos[i] ?? photos[photos.length - 1];
      const tile = await renderDevelopedTile(p, W, panels[i].h, env);
      ctx.drawImage(tile, 0, panels[i].y, W, panels[i].h);
    }

    const ts = Math.max(0.72, p0H / 640);

    // Subtle atmospheric dark text-legibility scrims tailored to each panel's typography zone
    const s0Grad = ctx.createRadialGradient(W * 0.18, p0H * 0.78, W * 0.04, W * 0.24, p0H * 0.72, W * 0.62);
    s0Grad.addColorStop(0, "rgba(4, 4, 5, 0.72)");
    s0Grad.addColorStop(0.6, "rgba(4, 4, 5, 0.34)");
    s0Grad.addColorStop(1, "rgba(4, 4, 5, 0)");
    ctx.fillStyle = s0Grad;
    ctx.fillRect(0, 0, W, p0H);

    const p1Y = panels[1].y;
    const s1Grad = ctx.createRadialGradient(W * 0.78, p1Y + p1H * 0.8, W * 0.05, W * 0.74, p1Y + p1H * 0.76, W * 0.62);
    s1Grad.addColorStop(0, "rgba(4, 4, 5, 0.74)");
    s1Grad.addColorStop(0.6, "rgba(4, 4, 5, 0.34)");
    s1Grad.addColorStop(1, "rgba(4, 4, 5, 0)");
    ctx.fillStyle = s1Grad;
    ctx.fillRect(0, p1Y, W, p1H);

    const p2Y = panels[2].y;
    const s2Grad = ctx.createLinearGradient(0, p2Y, W * 0.68, p2Y);
    s2Grad.addColorStop(0, "rgba(4, 4, 5, 0.82)");
    s2Grad.addColorStop(0.65, "rgba(4, 4, 5, 0.44)");
    s2Grad.addColorStop(1, "rgba(4, 4, 5, 0)");
    ctx.fillStyle = s2Grad;
    ctx.fillRect(0, p2Y, W * 0.68, p2H);

    // Panel 1: Stepped uppercase editorial title + tiny billing credit block
    const p1Title = getFieldText(options, "title");
    const p1Credits = getFieldText(options, "credits");
    const stepBaseX = Math.round(W * 0.052);
    const stepDx = Math.round(W * 0.024);
    const titleSize = Math.round(60 * ts);
    const titleLead = Math.round(54 * ts);
    let billingX = Math.round(W * 0.215);
    let billingY = Math.round(p0H * 0.73);

    if (p1Title) {
      const rawLines = p1Title.includes("\n")
        ? p1Title.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
        : p1Title.split(/\s+/).filter(Boolean);
      const lines = rawLines.slice(0, 4);
      const bottomY = Math.round(p0H * 0.91);
      const startY = bottomY - (lines.length - 1) * titleLead;

      ctx.save();
      ctx.fillStyle = "#ffffff";
      ctx.shadowColor = "rgba(0, 0, 0, 0.48)";
      ctx.shadowBlur = 12;
      ctx.font = options.titleFont === "instrument-italic"
        ? `700 ${titleSize}px "Helvetica Neue", -apple-system, BlinkMacSystemFont, sans-serif`
        : getTitleFontCss(options.titleFont, titleSize);
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      let maxMidRight = Math.round(W * 0.215);
      for (let i = 0; i < lines.length; i++) {
        const lx = stepBaseX + i * stepDx;
        const ly = startY + i * titleLead;
        const upper = lines[i].toUpperCase();
        ctx.fillText(upper, lx, ly, W * 0.82 - lx);
        if (i === 1 || i === 2) {
          maxMidRight = Math.max(maxMidRight, lx + Math.min(Math.round(ctx.measureText(upper).width), Math.round(W * 0.34)) + 18);
        }
        if (i === Math.min(2, lines.length - 1)) {
          billingX = maxMidRight;
          billingY = ly - Math.round(titleSize * 0.72);
        }
      }
      ctx.restore();
    }

    if (p1Credits) {
      ctx.save();
      const crSize = Math.max(9, Math.round(10 * ts));
      ctx.font = `600 ${crSize}px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif`;
      ctx.fillStyle = "rgba(244, 242, 236, 0.84)";
      ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
      ctx.shadowBlur = 6;
      const crMaxW = Math.max(160, Math.round(W * 0.64) - billingX);
      drawWrappedText(ctx, p1Credits.toUpperCase(), billingX, billingY, crMaxW, Math.round(12.5 * ts), 4, "left");
      ctx.restore();
    }

    // Panel 2: Indented poetic quote + bold timecode
    const quoteText = getFieldText(options, "quote");
    const timecodeText = getFieldText(options, "timecode");
    const tcY = p1Y + Math.round(p1H * 0.9);
    if (quoteText) {
      const qLines = quoteText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 5);
      const qSize = Math.max(11, Math.round(14.5 * ts));
      const qLead = Math.round(19.5 * ts);
      const qStartY = tcY - Math.round(42 * ts) - (qLines.length - 1) * qLead;
      const indents = [0, 0.14, 0.08, 0.04, 0.06];
      const baseQ = Math.round(W * 0.48);
      ctx.save();
      ctx.fillStyle = "rgba(255, 253, 248, 0.94)";
      ctx.shadowColor = "rgba(0, 0, 0, 0.58)";
      ctx.shadowBlur = 8;
      ctx.font = `700 ${qSize}px Georgia, "New York", serif`;
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      for (let i = 0; i < qLines.length; i++) {
        const lx = baseQ + Math.round(W * (indents[i] ?? 0.04));
        const maxW = Math.max(140, Math.round(W * 0.95) - lx);
        ctx.fillText(qLines[i].toUpperCase(), lx, qStartY + i * qLead, maxW);
      }
      ctx.restore();
    }
    if (timecodeText) {
      ctx.save();
      ctx.fillStyle = "#ffffff";
      ctx.shadowColor = "rgba(0, 0, 0, 0.58)";
      ctx.shadowBlur = 10;
      ctx.font = `700 ${Math.round(30 * ts)}px Georgia, "New York", serif`;
      ctx.textAlign = "right";
      ctx.textBaseline = "alphabetic";
      ctx.fillText(timecodeText.toUpperCase(), Math.round(W * 0.945), tcY, W * 0.6);
      ctx.restore();
    }

    // Panel 3: Bold stacked uppercase title + 2 delicate italic editorial lines/paragraphs
    const p3Title = getFieldText(options, "subtitle");
    const p3Body = getFieldText(options, "body");
    const p3X = Math.round(W * 0.085);
    let cursorY = p2Y + Math.round(p2H * 0.25);

    if (p3Title) {
      const subSize = Math.round(44 * ts);
      const subLead = Math.round(42 * ts);
      ctx.save();
      ctx.fillStyle = "#ffffff";
      ctx.shadowColor = "rgba(0, 0, 0, 0.52)";
      ctx.shadowBlur = 10;
      ctx.font = `800 ${subSize}px "Helvetica Neue", -apple-system, BlinkMacSystemFont, sans-serif`;
      const drawn = drawWrappedText(ctx, p3Title.toUpperCase(), p3X, cursorY, W * 0.44, subLead, 3, "left");
      cursorY += drawn * subLead + Math.round(22 * ts);
      ctx.restore();
    }

    if (p3Body) {
      const bodySize = Math.max(13, Math.round(16.5 * ts));
      const bodyLead = Math.round(22 * ts);
      const paras = p3Body.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).slice(0, 2);
      ctx.save();
      ctx.fillStyle = "rgba(246, 244, 238, 0.9)";
      ctx.shadowColor = "rgba(0, 0, 0, 0.5)";
      ctx.shadowBlur = 8;
      ctx.font = `italic 400 ${bodySize}px "Helvetica Neue", Georgia, sans-serif`;
      for (const para of paras) {
        if (cursorY > H - 56) break;
        const maxLines = Math.max(1, Math.min(4, Math.floor((H - 42 - cursorY) / bodyLead)));
        const linesDrawn = drawWrappedText(ctx, para, p3X, cursorY, W * 0.39, bodyLead, maxLines, "left");
        cursorY += linesDrawn * bodyLead + Math.round(16 * ts);
      }
      ctx.restore();
    }

    drawTightCredit(ctx, W / 2, H - 14, "rgba(255,252,246,0.42)", W * 0.88);
    return;
  }

  if (preset.id === "editorial-essay") {
    // 3-tier documentary photo essay: top full-bleed + centered white serif quote,
    // middle crisp paper band with left poetic paragraph + right inset print, bottom full-bleed + right white serif quote
    const topSlot = activeSlots[0];
    const insetSlot = activeSlots[1];
    const botSlot = activeSlots[2];
    const topH = Math.round(H * topSlot.h);
    const botY = Math.round(H * botSlot.y);
    const botH = H - botY;

    const topTile = await renderDevelopedTile(photos[0], W, topH, env);
    ctx.drawImage(topTile, 0, 0, W, topH);

    // Soft dark scrim across top tier for centered serif quote legibility
    const topScrim = ctx.createRadialGradient(W / 2, topH * 0.5, topH * 0.08, W / 2, topH * 0.5, W * 0.72);
    topScrim.addColorStop(0, "rgba(10, 10, 12, 0.42)");
    topScrim.addColorStop(1, "rgba(10, 10, 12, 0.16)");
    ctx.fillStyle = topScrim;
    ctx.fillRect(0, 0, W, topH);

    const botTile = await renderDevelopedTile(photos[2] ?? photos[0], W, botH, env);
    ctx.drawImage(botTile, 0, botY, W, botH);

    // Soft directional right scrim across bottom tier for right-aligned serif quote
    const botScrim = ctx.createLinearGradient(W * 0.25, 0, W, 0);
    botScrim.addColorStop(0, "rgba(10, 10, 12, 0.06)");
    botScrim.addColorStop(0.55, "rgba(10, 10, 12, 0.36)");
    botScrim.addColorStop(1, "rgba(10, 10, 12, 0.62)");
    ctx.fillStyle = botScrim;
    ctx.fillRect(0, botY, W, botH);

    // Middle right inset landscape photograph on paper band
    const ix = Math.round(W * insetSlot.x);
    const iy = Math.round(H * insetSlot.y);
    const iw = Math.round(W * insetSlot.w);
    const ih = Math.round(H * insetSlot.h);
    const midTile = await renderDevelopedTile(photos[1] ?? photos[0], iw, ih, env);
    drawRecessedPhoto(ctx, midTile, ix, iy, iw, ih, 0, darkPaper);

    const fg = darkPaper ? "#f4efe6" : "#22201d";
    const mu = darkPaper ? "rgba(244,239,230,0.74)" : "#56524b";
    const topQuote = getFieldText(options, "title");
    const midQuote = getFieldText(options, "middleQuote");
    const botQuote = getFieldText(options, "subtitle");
    const serifOrFont = (sz: number) =>
      options.titleFont === "instrument-italic"
        ? `400 ${sz}px "New York", "Instrument Serif", Georgia, serif`
        : getTitleFontCss(options.titleFont, sz);

    ctx.save();
    if (topQuote) {
      const sz = Math.round(Math.min(30, Math.max(22, topH * 0.052)));
      const lh = Math.round(sz * 1.42);
      ctx.font = serifOrFont(sz);
      const lines = wrapTextLines(ctx, topQuote, W * 0.68, 6);
      const blockH = (lines.length - 1) * lh;
      const startY = Math.round(topH * 0.52 - blockH / 2);
      ctx.fillStyle = "#fffdf9";
      ctx.shadowColor = "rgba(0,0,0,0.52)";
      ctx.shadowBlur = 12;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      lines.forEach((line, idx) => ctx.fillText(line, W / 2, startY + idx * lh, W * 0.72));
      ctx.shadowBlur = 0;
    }

    if (midQuote) {
      const sz = Math.round(Math.min(22, Math.max(17, ih * 0.082)));
      const lh = Math.round(sz * 1.44);
      const textX = Math.round(W * 0.105);
      const colW = Math.max(140, ix - textX - 38);
      const rawParas = midQuote.split(/\r?\n/).map((l) => l.trim());
      let attrLine = "";
      let bodyText = midQuote;
      for (let i = rawParas.length - 1; i >= 0; i--) {
        if (rawParas[i]) {
          if (/^[—–-]/.test(rawParas[i]) && i > 0) {
            attrLine = rawParas[i];
            bodyText = rawParas.slice(0, i).join("\n").trim();
          }
          break;
        }
      }
      ctx.font = serifOrFont(sz);
      const bodyLines = wrapTextLines(ctx, bodyText, colW, 10);
      const totalRows = bodyLines.length + (attrLine ? 1.5 : 0);
      const blockH = Math.max(0, (totalRows - 1) * lh);
      const midBandTop = topH + 28;
      const midBandBot = botY - 26;
      const startY = Math.max(midBandTop + sz, Math.min(midBandBot - blockH, Math.round(iy + ih / 2 - blockH / 2)));
      ctx.fillStyle = fg;
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      bodyLines.forEach((line, idx) => ctx.fillText(line, textX, startY + idx * lh, colW));
      if (attrLine) {
        ctx.fillStyle = mu;
        ctx.textAlign = "right";
        ctx.fillText(attrLine, textX + colW, startY + Math.round((bodyLines.length + 0.5) * lh), colW);
      }
    }

    if (botQuote) {
      const sz = Math.round(Math.min(26, Math.max(20, botH * 0.045)));
      const lh = Math.round(sz * 1.42);
      ctx.font = serifOrFont(sz);
      const maxW = Math.round(W * 0.48);
      const lines = wrapTextLines(ctx, botQuote, maxW, 8);
      const blockH = (lines.length - 1) * lh;
      const startY = Math.round(botY + botH * 0.47 - blockH / 2);
      ctx.fillStyle = "#fffdf9";
      ctx.shadowColor = "rgba(0,0,0,0.55)";
      ctx.shadowBlur = 12;
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      lines.forEach((line, idx) => ctx.fillText(line, Math.round(W * 0.915), startY + idx * lh, maxW));
      ctx.shadowBlur = 0;
    }
    ctx.restore();

    drawCreditMark(ctx, W / 2, H - 20, creditsText, "rgba(255,252,246,0.5)", logoDark);
    return;
  }

  if (preset.id === "layered-note") {
    // Full-bleed moody background photo layered with large unframed vertical portrait left-of-center,
    // delicate italic serif index (05) beside top-right corner & 3-line italic quote anchored bottom-right
    const bgTile = await renderDevelopedTile(photos[0], W, H, env);
    ctx.drawImage(bgTile, 0, 0, W, H);

    // Subtle atmospheric darkening veil + lower-right legibility gradient
    ctx.fillStyle = "rgba(8, 7, 6, 0.18)";
    ctx.fillRect(0, 0, W, H);
    const cornerScrim = ctx.createRadialGradient(W * 0.84, H * 0.86, W * 0.05, W * 0.84, H * 0.86, W * 0.58);
    cornerScrim.addColorStop(0, "rgba(6, 5, 4, 0.54)");
    cornerScrim.addColorStop(1, "rgba(6, 5, 4, 0)");
    ctx.fillStyle = cornerScrim;
    ctx.fillRect(0, 0, W, H);

    const inset = activeSlots[1];
    const ix = Math.round(W * inset.x);
    const iy = Math.round(H * inset.y);
    const iw = Math.round(W * inset.w);
    const ih = Math.round(H * inset.h);
    const insetTile = await renderDevelopedTile(photos[1] ?? photos[0], iw, ih, env);

    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.42)";
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 8;
    ctx.drawImage(insetTile, ix, iy, iw, ih);
    ctx.restore();

    const indexTag = getFieldText(options, "subtitle");
    const quote = getFieldText(options, "title");
    const rightX = ix + iw + 12;
    const rightMaxW = Math.max(120, W - rightX - 32);

    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.62)";
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 1;
    ctx.fillStyle = "#f7f4ee";
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";

    if (indexTag) {
      ctx.font = 'italic 400 28px "Instrument Serif", Georgia, serif';
      ctx.fillText(indexTag, rightX, iy + 24, rightMaxW);
    }

    if (quote) {
      const qSize = Math.round(Math.min(31, Math.max(25, W * 0.0275)));
      const lh = Math.round(qSize * 1.28);
      ctx.font = options.titleFont === "instrument-italic"
        ? `italic 400 ${qSize}px "Instrument Serif", Georgia, serif`
        : getTitleFontCss(options.titleFont, qSize);
      const lines = wrapTextLines(ctx, quote, rightMaxW, 4);
      const firstY = iy + ih - 6 - (lines.length - 1) * lh;
      lines.forEach((line, idx) => ctx.fillText(line, rightX, firstY + idx * lh, rightMaxW));
    }
    ctx.restore();

    drawCreditMark(ctx, W / 2, H - 18, creditsText, "rgba(255,252,246,0.48)", logoDark);
    return;
  }

  if (preset.id === "lookbook-3") {
    // Clean editorial lookbook: wide-tracked lowercase title at top, 3 stacked wide cinematic photos,
    // crisp (01)-(03) & /keyword metadata lines directly beneath each photo, and 3-column minimal footer
    const fg = darkPaper ? "#f4efe6" : "#181715";
    const mu = darkPaper ? "rgba(244,239,230,0.74)" : "#383632";
    const titleText = getFieldText(options, "title");
    const footerText = getFieldText(options, "subtitle");
    const tagKeys = ["tag1", "tag2", "tag3"] as const;

    ctx.save();
    if (titleText) {
      const titleY = Math.max(46, Math.round(H * activeSlots[0].y * 0.56));
      ctx.fillStyle = fg;
      const isDefault = options.titleFont === "instrument-italic";
      ctx.font = isDefault
        ? '400 25px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif'
        : getTitleFontCss(options.titleFont, 28);
      drawTrackedText(ctx, titleText.toLowerCase(), W / 2, titleY, isDefault ? 14 : 6, "center", W * 0.72);
    }
    ctx.restore();

    for (let i = 0; i < 3; i++) {
      const slot = activeSlots[i];
      const sx = Math.round(W * slot.x);
      const sy = Math.round(H * slot.y);
      const sw = Math.round(W * slot.w);
      const sh = Math.round(H * slot.h);
      const tile = await renderDevelopedTile(photos[i] ?? photos[photos.length - 1], sw, sh, env);
      drawRecessedPhoto(ctx, tile, sx, sy, sw, sh, 0, darkPaper);

      const tag = getFieldText(options, tagKeys[i]);
      if (tag) {
        const metaY = sy + sh + 28;
        ctx.save();
        ctx.fillStyle = fg;
        ctx.font = '600 18px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif';
        ctx.textAlign = "left";
        ctx.fillText(`(0${i + 1})`, sx, metaY);
        drawTrackedText(ctx, tag, sx + sw, metaY, 3, "right", sw * 0.65);
        ctx.restore();
      }
    }

    if (footerText) {
      const footerY = creditsText ? H - 58 : Math.round(H * 0.948);
      const parts = footerText.split("|").map((p) => p.trim()).filter(Boolean);
      const padX = Math.round(W * 0.115);
      ctx.save();
      ctx.fillStyle = fg;
      ctx.font = '400 18px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif';
      if (parts.length >= 3) {
        drawTrackedText(ctx, parts[0], padX, footerY, 3.5, "left", W * 0.28);
        drawTrackedText(ctx, parts[1], W / 2, footerY, 3.5, "center", W * 0.26);
        drawTrackedText(ctx, parts[2], W - padX, footerY, 3.5, "right", W * 0.28);
      } else if (parts.length === 2) {
        drawTrackedText(ctx, parts[0], padX, footerY, 3.5, "left", W * 0.36);
        drawTrackedText(ctx, parts[1], W - padX, footerY, 3.5, "right", W * 0.36);
      } else {
        drawTrackedText(ctx, footerText, W / 2, footerY, 3.5, "center", W * 0.72);
      }
      ctx.restore();
    }

    drawCreditMark(ctx, W / 2, H - 18, creditsText, mu);
    return;
  }

  if (preset.id === "carousel-3") {
    // Warm ivory gallery carousel triptych: tiny 3-column top header, 1 hero vertical portrait centered
    // flanked by 2 side vertical portraits bleeding cleanly off left & right canvas edges,
    // and justified Swiss uppercase caption aligned directly beneath the center print
    const fg = darkPaper ? "#f4efe6" : "#1c1b18";
    const mu = darkPaper ? "rgba(244,239,230,0.68)" : "#56524b";
    const leftSlot = activeSlots[0];
    const centerSlot = activeSlots[1];
    const rightSlot = activeSlots[2];

    const headerText = getFieldText(options, "header");
    if (headerText) {
      const headerY = Math.round(H * 0.054);
      const padX = Math.round(W * 0.054);
      const cols = headerText.split("|").map((c) => c.trim()).filter(Boolean);
      ctx.save();
      ctx.fillStyle = fg;
      ctx.font = '600 15px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif';
      if (cols.length >= 3) {
        ctx.textAlign = "left";
        ctx.fillText(cols[0].toUpperCase(), padX, headerY, W * 0.28);
        ctx.textAlign = "center";
        ctx.fillText(cols[1].toUpperCase(), W / 2, headerY, W * 0.4);
        ctx.textAlign = "right";
        ctx.fillText(cols[2].toUpperCase(), W - padX, headerY, W * 0.28);
      } else {
        ctx.textAlign = "center";
        ctx.fillText(headerText.toUpperCase(), W / 2, headerY, W * 0.84);
      }
      ctx.restore();
    }

    // Draw all 3 portraits at identical hero portrait width so side frames bleed smoothly off left & right edges
    const fullW = Math.round(W * centerSlot.w);
    const cy = Math.round(H * centerSlot.y);
    const ch = Math.round(H * centerSlot.h);
    const centerX = Math.round(W * centerSlot.x);
    const leftDrawX = Math.round(W * (leftSlot.x + leftSlot.w)) - fullW;
    const rightDrawX = Math.round(W * rightSlot.x);
    const drawPositions = [leftDrawX, centerX, rightDrawX];

    for (let i = 0; i < 3; i++) {
      const tile = await renderDevelopedTile(photos[i] ?? photos[photos.length - 1], fullW, ch, env);
      const dx = drawPositions[i];
      ctx.drawImage(tile, dx, cy, fullW, ch);
      ctx.strokeStyle = darkPaper ? "rgba(255,255,255,0.08)" : "rgba(24,20,14,0.06)";
      ctx.lineWidth = 1;
      ctx.strokeRect(dx + 0.5, cy + 0.5, fullW - 1, ch - 1);
    }

    const lead = getFieldText(options, "title");
    const caption = getFieldText(options, "subtitle");
    if (lead || caption) {
      const capY1 = cy + ch + 30;
      const capY2 = capY1 + 25;
      ctx.save();
      ctx.fillStyle = fg;
      ctx.font = options.titleFont === "instrument-italic"
        ? '600 16.5px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif'
        : getTitleFontCss(options.titleFont, 18);
      if (lead) {
        ctx.textAlign = "left";
        ctx.fillText(lead.toUpperCase(), centerX, capY1, fullW);
      }
      if (caption) {
        drawJustifiedLine(ctx, caption.toUpperCase(), centerX, lead ? capY2 : capY1, fullW);
      }
      ctx.restore();
    }

    drawCreditMark(ctx, W / 2, H - 20, creditsText, mu, darkPaper ? logoDark : logoLight);
    return;
  }

  if (preset.id === "magazine-spread") {
    // Pure-black backdrop holding 2 stacked open white magazine spreads with subtle spine crease shadows,
    // bold sans timestamps, short middle editorial paragraphs, and angled vertical bottom-right credits
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, W, H);

    const spreads = getMagazineSpreadRects(options.aspect);
    const timestamps = [getFieldText(options, "title"), getFieldText(options, "subtitle")];
    const bodies = [getFieldText(options, "body1"), getFieldText(options, "body2")];
    const creditParts = getFieldText(options, "credit").split("|").map((s) => s.trim()).filter(Boolean);

    for (let i = 0; i < 2; i++) {
      const sp = spreads[i];
      const slot = activeSlots[i];
      const sx = Math.round(W * sp.x);
      const sy = Math.round(H * sp.y);
      const sw = Math.round(W * sp.w);
      const sh = Math.round(H * sp.h);
      const px = Math.round(W * slot.x);
      const py = Math.round(H * slot.y);
      const pw = Math.round(W * slot.w);
      const ph = Math.round(H * slot.h);

      // Crisp open white magazine sheet with clipped archival micro-texture
      ctx.save();
      ctx.fillStyle = "#f9f9f7";
      ctx.fillRect(sx, sy, sw, sh);
      ctx.beginPath();
      ctx.rect(sx, sy, sw, sh);
      ctx.clip();
      paintPaperMicroTexture(ctx, W, H, false, false);
      ctx.restore();

      // Wide photograph spanning across the central binding fold (~82% of spread width)
      const tile = await renderDevelopedTile(photos[i] ?? photos[0], pw, ph, env);
      ctx.drawImage(tile, px, py, pw, ph);

      // Realistic soft central spine crease shadow & page-curve highlight
      const spineX = Math.round(sx + sw / 2);
      const spineW = 32;
      const crease = ctx.createLinearGradient(spineX - spineW, 0, spineX + spineW, 0);
      crease.addColorStop(0, "rgba(0,0,0,0)");
      crease.addColorStop(0.36, "rgba(0,0,0,0.07)");
      crease.addColorStop(0.48, "rgba(0,0,0,0.22)");
      crease.addColorStop(0.5, "rgba(0,0,0,0.30)");
      crease.addColorStop(0.54, "rgba(255,255,255,0.16)");
      crease.addColorStop(0.7, "rgba(0,0,0,0.05)");
      crease.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = crease;
      ctx.fillRect(spineX - spineW, sy, spineW * 2, sh);
      ctx.fillStyle = "rgba(0,0,0,0.14)";
      ctx.fillRect(spineX, sy, 1, sh);

      // Right white editorial margin column
      const colX = px + pw + Math.round(sw * 0.012);
      const colW = Math.max(88, sx + sw - colX - Math.round(sw * 0.015));

      ctx.save();
      const ts = timestamps[i];
      if (ts) {
        const tsSize = Math.round(Math.min(35, Math.max(24, colW * 0.265)));
        const match = ts.match(/^(.+?)\s+(AM|PM)$/i);
        ctx.fillStyle = "#141413";
        ctx.textAlign = "left";
        ctx.textBaseline = "alphabetic";
        if (match) {
          ctx.font = `500 ${tsSize}px -apple-system, BlinkMacSystemFont, "SF Pro Display", "Helvetica Neue", sans-serif`;
          const mainW = Math.min(colW * 0.72, ctx.measureText(match[1]).width);
          ctx.fillText(match[1], colX, py + tsSize - 2, colW * 0.72);
          const supSize = Math.round(tsSize * 0.44);
          ctx.font = `600 ${supSize}px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif`;
          ctx.fillText(match[2].toUpperCase(), colX + mainW + 5, py + Math.round(tsSize * 0.48), colW * 0.26);
        } else {
          ctx.font = `500 ${tsSize}px -apple-system, BlinkMacSystemFont, "SF Pro Display", "Helvetica Neue", sans-serif`;
          ctx.fillText(ts, colX, py + tsSize - 2, colW);
        }
      }

      const body = bodies[i];
      if (body) {
        const bSize = Math.round(Math.min(13.5, Math.max(10.5, sh * 0.0235)));
        const lh = Math.round(bSize * 1.24);
        const indentPx = body.includes("\n") ? 0 : Math.round(bSize * 2.1);
        ctx.fillStyle = "#1c1c1a";
        ctx.font = `400 ${bSize}px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif`;
        const lines: string[] = [];
        for (const para of body.trim().split(/\r?\n/)) {
          const words = para.trim().split(/\s+/).filter(Boolean);
          if (!words.length) continue;
          let current = words[0];
          for (let wi = 1; wi < words.length; wi++) {
            const limit = lines.length === 0 ? colW - indentPx : colW;
            const test = `${current} ${words[wi]}`;
            if (ctx.measureText(test).width <= limit) current = test;
            else {
              lines.push(current);
              current = words[wi];
              if (lines.length >= 9) break;
            }
          }
          if (lines.length < 9) lines.push(current);
          if (lines.length >= 9) break;
        }
        const startY = Math.round(sy + sh * 0.48 - ((lines.length - 1) * lh) / 2);
        ctx.textAlign = "left";
        lines.forEach((line, li) => {
          const xOff = li === 0 ? indentPx : 0;
          ctx.fillText(line, colX + xOff, startY + li * lh, colW - xOff);
        });
      }

      // Subtle rotated vertical bottom-right margin credits
      if (creditParts.length) {
        const crSize = Math.max(8.5, Math.round(sh * 0.0155));
        ctx.fillStyle = "#2b2a27";
        ctx.font = `500 ${crSize}px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif`;
        ctx.textAlign = "left";
        ctx.textBaseline = "alphabetic";
        const drawVertCredit = (text: string, xPos: number) => {
          ctx.save();
          ctx.translate(xPos, py + ph);
          ctx.rotate(-Math.PI / 2);
          ctx.fillText(text, 0, 0, Math.round(sh * 0.22));
          ctx.restore();
        };
        drawVertCredit(creditParts[0], colX + crSize);
        if (creditParts[1]) {
          drawVertCredit(creditParts[1], colX + colW - 2);
        }
      }
      ctx.restore();
    }

    drawTightCredit(ctx, W / 2, H - 18, "rgba(255,252,246,0.48)", W * 0.88);
    return;
  }

  if (preset.id === "knockout-poster") {
    // Full-bleed background photo behind a floating textured off-white poster mat with REAL
    // offscreen destination-out typographic serif knockout merging seamlessly into the lower photo aperture
    const bgTile = await renderDevelopedTile(photos[0], W, H, env);
    ctx.drawImage(bgTile, 0, 0, W, H);

    const ratio = getPosterRatio(options.aspect);
    const mX = Math.round(W * (ratio <= 0.62 ? 0.088 : 0.102));
    const mY = Math.round(H * (ratio <= 0.62 ? 0.085 : 0.074));
    const matW = W - mX * 2;
    const matH = H - mY * 2;
    const padSide = Math.round(matW * 0.032);
    const innerX = mX + padSide;
    const innerW = matW - padSide * 2;
    const bottomBarH = Math.round(matH * 0.056);
    const apertureTop = mY + Math.round(matH * 0.295);
    const apertureH = mY + matH - bottomBarH - apertureTop;

    const matFill = resolvedTone === "ivory" ? "#efede8" : getPaperColor(resolvedTone);
    const fg = darkPaper ? "#f4efe6" : "#181715";
    const mu = darkPaper ? "rgba(244,239,230,0.84)" : "#262522";

    const s = env.scale || 1;
    const matPxW = Math.max(1, Math.round(W * s));
    const matPxH = Math.max(1, Math.round(H * s));
    const headline = getFieldText(options, "title");
    const studio = getFieldText(options, "studio");
    const tagline = getFieldText(options, "tagline");
    const footer = getFieldText(options, "subtitle");
    const matKey = [
      W, H, matPxW, matPxH,
      options.aspect,
      resolvedTone,
      options.titleFont,
      options.showTitle === false ? "0" : "1",
      headline,
      studio,
      tagline,
      footer,
    ].join("|");

    let matEntry = env.knockoutMatCache ?? sharedKnockoutMatCache;
    if (!matEntry || matEntry.key !== matKey) {
      const matCanvas = document.createElement("canvas");
      matCanvas.width = matPxW;
      matCanvas.height = matPxH;
      const mctx = matCanvas.getContext("2d");

      if (mctx) {
        if (s !== 1) mctx.scale(s, s);

        // 1. Floating textured cardstock mat surface
        mctx.save();
        mctx.fillStyle = matFill;
        mctx.fillRect(mX, mY, matW, matH);
        mctx.beginPath();
        mctx.rect(mX, mY, matW, matH);
        mctx.clip();
        paintPaperMicroTexture(mctx, W, H, darkPaper, pureBlack);
        if (!darkPaper) {
          mctx.translate(17, 13);
          paintPaperMicroTexture(mctx, W, H, false, false);
        }
        mctx.restore();

        // 2. Real destination-out knockout: lower photo aperture + high-contrast serif display headline
        mctx.save();
        mctx.globalCompositeOperation = "destination-out";
        mctx.fillStyle = "#000000";
        mctx.fillRect(innerX, apertureTop, innerW, apertureH);

        if (headline) {
          const makeHeadFont = (sz: number) =>
            options.titleFont === "instrument-italic"
              ? `700 ${sz}px "Didot", "Bodoni 72", "New York", Georgia, "Instrument Serif", serif`
              : getTitleFontCss(options.titleFont, sz);
          mctx.font = makeHeadFont(100);
          const refW = Math.max(1, mctx.measureText(headline).width);
          const maxHeadSize = Math.min(196, Math.round(matH * 0.155));
          const headSize = Math.max(64, Math.min(maxHeadSize, Math.round(((innerW * 0.99) / refW) * 100)));
          mctx.font = makeHeadFont(headSize);
          mctx.textAlign = "center";
          mctx.textBaseline = "alphabetic";
          const baselineY = apertureTop + Math.max(2, Math.round(headSize * 0.018));
          mctx.fillText(headline, W / 2, baselineY, innerW * 1.01);
        }
        mctx.restore();

        // 3. Crisp mat surface typography & EAN barcode
        mctx.save();
        mctx.globalCompositeOperation = "source-over";
        const studioSize = Math.round(Math.min(36, Math.max(28, matW * 0.041)));
        const studioLH = Math.round(studioSize * 1.06);
        const studioTopY = mY + Math.round(matH * 0.056);
        let studioLines = 0;
        if (studio) {
          mctx.fillStyle = fg;
          mctx.font = `500 ${studioSize}px -apple-system, BlinkMacSystemFont, "SF Pro Display", "Helvetica Neue", sans-serif`;
          studioLines = drawWrappedText(mctx, studio, innerX, studioTopY, matW * 0.36, studioLH, 2, "left");
        }
        if (options.showTitle !== false && (studio || headline)) {
          const barY = studioTopY + Math.max(1, studioLines) * studioLH - Math.round(studioSize * 0.25) + 18;
          drawCompactBarcode(mctx, innerX, barY, Math.round(matW * 0.145), Math.round(matH * 0.032), fg);
        }
        if (tagline) {
          const tagSize = Math.round(Math.min(26, Math.max(20, matW * 0.029)));
          mctx.fillStyle = mu;
          mctx.font = `400 ${tagSize}px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif`;
          drawWrappedText(mctx, tagline, innerX + innerW, mY + Math.round(matH * 0.068), matW * 0.54, Math.round(tagSize * 1.28), 3, "right");
        }
        if (footer) {
          const footSize = Math.round(Math.min(23, Math.max(18, bottomBarH * 0.42)));
          mctx.fillStyle = fg;
          mctx.textAlign = "right";
          mctx.textBaseline = "middle";
          mctx.font = `400 ${footSize}px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif`;
          mctx.fillText(footer, innerX + innerW, mY + matH - bottomBarH / 2, innerW * 0.85);
        }
        mctx.restore();
      }
      matEntry = { key: matKey, canvas: matCanvas };
      env.knockoutMatCache = matEntry;
      sharedKnockoutMatCache = matEntry;
    }

    // Composite cached floating knockout mat cleanly over full-bleed background photo/video
    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.22)";
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 5;
    ctx.drawImage(matEntry.canvas, 0, 0, W, H);
    ctx.restore();

    drawCreditMark(ctx, W / 2, H - 18, creditsText, "rgba(255,252,246,0.62)", logoDark);
    return;
  }

  if (preset.id === "moodboard-4") {
    // Gapless full-bleed asymmetric 3-row editorial moodboard:
    // 4 seamless photo panels + top-right serif quote panel + mid-left paper note slip + bottom-right warm sand block
    const x1 = Math.round(W * 0.33);
    const x2 = Math.round(W * 0.613);
    const y1 = Math.round(H * 0.331);
    const y2 = Math.round(H * 0.643);
    const panelFill = resolvedTone === "white" ? "#ffffff" : getPaperColor(resolvedTone);
    const ink = darkPaper ? "#f4efe6" : "#2e2c2a";
    const noteInk = darkPaper ? "#e8e4dc" : "#3a3936";
    const sandFill = resolvedTone === "ivory"
      ? "#cabaa1"
      : resolvedTone === "burgundy"
        ? "#754146"
        : resolvedTone === "royal-blue"
          ? "#3a558c"
          : resolvedTone === "sage"
            ? "#c3cbb8"
            : darkPaper
              ? "#2a2621"
              : "#d4c6b1";

    // Crisp editorial paper background for quote & note panels
    ctx.fillStyle = panelFill;
    ctx.fillRect(0, 0, W, H);

    // 4 gapless full-bleed photographs using exact shared seam pixels (zero subpixel cracks)
    const photoRects: readonly [number, number, number, number][] = [
      [0, 0, x1, y1],
      [x1, y1, x2 - x1, y2 - y1],
      [x2, y1, W - x2, y2 - y1],
      [0, y2, x2, H - y2],
    ];
    for (let i = 0; i < photoRects.length; i++) {
      const [rx, ry, rw, rh] = photoRects[i];
      const tile = await renderDevelopedTile(photos[i % photos.length], rw, rh, env);
      ctx.drawImage(tile, rx, ry, rw, rh);
    }

    // Bottom-right solid warm sand / aesthetic color block with subtle tactile grain
    const sandW = W - x2;
    const sandH = H - y2;
    ctx.save();
    ctx.fillStyle = sandFill;
    ctx.fillRect(x2, y2, sandW, sandH);
    ctx.beginPath();
    ctx.rect(x2, y2, sandW, sandH);
    ctx.clip();
    paintPaperMicroTexture(ctx, W, H, darkPaper, false);
    ctx.restore();

    // Top-right editorial serif quote panel (left-aligned block centered optically inside wide white panel)
    const quote = getFieldText(options, "title");
    if (quote) {
      const panelW = W - x1;
      const fontSize = Math.round(Math.min(25, Math.max(19, y1 * 0.04)));
      const lineH = Math.round(fontSize * 1.42);
      const quoteMaxW = Math.round(panelW * 0.58);
      ctx.save();
      ctx.fillStyle = ink;
      ctx.font = options.titleFont === "instrument-italic"
        ? `400 ${fontSize}px "New York", Georgia, serif`
        : getTitleFontCss(options.titleFont, fontSize);
      const lines = wrapTextLines(ctx, quote, quoteMaxW, 5);
      if (lines.length) {
        const widest = Math.min(quoteMaxW, Math.max(...lines.map((l) => ctx.measureText(l).width)));
        const qx = x1 + Math.round((panelW - widest) / 2);
        const totalH = (lines.length - 1) * lineH;
        const qy = Math.round(y1 / 2 - totalH / 2 + fontSize * 0.34);
        ctx.textAlign = "left";
        ctx.textBaseline = "alphabetic";
        lines.forEach((line, idx) => {
          ctx.fillText(line, qx, qy + idx * lineH, quoteMaxW);
        });
      }
      ctx.restore();
    }

    // Mid-left tactile paper handwritten note slip centered cleanly inside the crisp left panel
    const note = getFieldText(options, "note");
    if (note) {
      const cellH = y2 - y1;
      const noteSize = Math.round(Math.min(25, Math.max(20, x1 * 0.068)));
      const noteLH = Math.round(noteSize * 1.14);
      const slipW = Math.round(x1 * 0.8);
      const slipPadX = 16;
      const slipPadY = 16;
      ctx.save();
      ctx.font = `400 ${noteSize}px "Caveat", "Bradley Hand", "Noteworthy", cursive`;
      const lines = wrapTextLines(ctx, note, slipW - slipPadX * 2, 6);
      if (lines.length) {
        const slipH = Math.min(Math.round(cellH * 0.66), lines.length * noteLH + slipPadY * 2);
        const slipX = Math.round((x1 - slipW) / 2);
        const slipY = y1 + Math.round((cellH - slipH) / 2);

        ctx.save();
        ctx.shadowColor = darkPaper ? "rgba(0,0,0,0.34)" : "rgba(28,24,18,0.08)";
        ctx.shadowBlur = 7;
        ctx.shadowOffsetY = 2;
        ctx.fillStyle = darkPaper ? "#232327" : "#f5f4f0";
        ctx.fillRect(slipX, slipY, slipW, slipH);
        ctx.restore();

        ctx.strokeStyle = darkPaper ? "rgba(255,255,255,0.08)" : "rgba(32,28,22,0.07)";
        ctx.lineWidth = 1;
        ctx.strokeRect(slipX + 0.5, slipY + 0.5, slipW - 1, slipH - 1);

        ctx.fillStyle = noteInk;
        ctx.textAlign = "left";
        ctx.textBaseline = "alphabetic";
        const firstY = slipY + slipPadY + Math.round(noteSize * 0.82);
        lines.forEach((line, idx) => {
          ctx.fillText(line, slipX + slipPadX, firstY + idx * noteLH, slipW - slipPadX * 2);
        });
      }
      ctx.restore();
    }

    if (creditsText) {
      ctx.save();
      ctx.fillStyle = darkPaper ? "rgba(244,239,230,0.44)" : "rgba(56,48,38,0.46)";
      ctx.font = '600 13px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
      ctx.textAlign = "center";
      ctx.fillText(creditsText.split("").join("\u200A"), x2 + sandW / 2, H - 18, sandW * 0.88);
      ctx.restore();
    }
    return;
  }

  if (preset.id === "masonry-9") {
    // Pure-black 3-column staggered masonry contact grid with 9 rounded cards & uniform crisp gutters
    const radius = Math.round(W * 0.02);
    for (let i = 0; i < activeSlots.length; i++) {
      const slot = activeSlots[i];
      const sx = Math.round(W * slot.x);
      const sy = Math.round(H * slot.y);
      const sw = Math.round(W * slot.w);
      const sh = Math.round(H * slot.h);
      const tile = await renderDevelopedTile(photos[i % photos.length], sw, sh, env);
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(sx, sy, sw, sh, radius);
      ctx.clip();
      ctx.drawImage(tile, sx, sy, sw, sh);
      ctx.restore();

      ctx.save();
      ctx.strokeStyle = darkPaper ? "rgba(255,255,255,0.07)" : "rgba(20,18,15,0.08)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(sx + 0.5, sy + 0.5, sw - 1, sh - 1, Math.max(1, radius - 0.5));
      ctx.stroke();
      ctx.restore();
    }

    const caption = getFieldText(options, "title");
    if (caption) {
      ctx.save();
      ctx.fillStyle = "#ffffff";
      ctx.shadowColor = "rgba(0,0,0,0.68)";
      ctx.shadowBlur = 14;
      ctx.shadowOffsetY = 2;
      ctx.textAlign = "center";
      ctx.font = getTitleFontCss(options.titleFont, 40);
      ctx.fillText(caption, W / 2, H - 46, W * 0.78);
      ctx.restore();
    }
    if (creditsText) {
      ctx.save();
      ctx.fillStyle = darkPaper ? "rgba(255,255,255,0.44)" : "rgba(24,22,20,0.46)";
      ctx.shadowColor = darkPaper ? "rgba(0,0,0,0.65)" : "transparent";
      ctx.shadowBlur = 6;
      ctx.font = '600 13px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
      ctx.textAlign = "center";
      ctx.fillText(creditsText.split("").join("\u200A"), W / 2, H - 12, W * 0.88);
      ctx.restore();
    }
    return;
  }

  if (preset.id === "grid-15") {
    // Seamless full-bleed 3-column x 5-row (15 cells) edge-to-edge moodboard grid with zero gaps & zero margins
    const cols = 3;
    const rows = 5;
    for (let row = 0; row < rows; row++) {
      const y0 = Math.round((row * H) / rows);
      const y1 = Math.round(((row + 1) * H) / rows);
      const sh = y1 - y0;
      for (let col = 0; col < cols; col++) {
        const x0 = Math.round((col * W) / cols);
        const x1 = Math.round(((col + 1) * W) / cols);
        const sw = x1 - x0;
        const idx = row * cols + col;
        const tile = await renderDevelopedTile(photos[idx % photos.length], sw, sh, env);
        ctx.drawImage(tile, x0, y0, sw, sh);
      }
    }

    const caption = getFieldText(options, "title");
    if (caption) {
      ctx.save();
      ctx.fillStyle = "#ffffff";
      ctx.shadowColor = "rgba(0,0,0,0.68)";
      ctx.shadowBlur = 14;
      ctx.shadowOffsetY = 2;
      ctx.textAlign = "center";
      ctx.font = getTitleFontCss(options.titleFont, 40);
      ctx.fillText(caption, W / 2, H - 46, W * 0.78);
      ctx.restore();
    }
    if (creditsText) {
      ctx.save();
      ctx.fillStyle = "rgba(255,255,255,0.42)";
      ctx.shadowColor = "rgba(0,0,0,0.62)";
      ctx.shadowBlur = 6;
      ctx.font = '600 12px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
      ctx.textAlign = "center";
      ctx.fillText(creditsText.split("").join("\u200A"), W / 2, H - 12, W * 0.86);
      ctx.restore();
    }
    return;
  }

  if (preset.id === "trip-overlay") {
    // Landscape full-bleed hero backdrop overlaid across the vertical center with 3 crisp white-bordered 4:3 inset snapshots
    const bgTile = await renderDevelopedTile(photos[0], W, H, env);
    ctx.drawImage(bgTile, 0, 0, W, H);

    const border = 4;
    for (let i = 1; i <= 3; i++) {
      const slot = activeSlots[i];
      const sx = Math.round(W * slot.x);
      const sy = Math.round(H * slot.y);
      const sw = Math.round(W * slot.w);
      const sh = Math.round(H * slot.h);
      const tile = await renderDevelopedTile(photos[i % photos.length], sw, sh, env);

      ctx.save();
      ctx.shadowColor = "rgba(0, 0, 0, 0.38)";
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 6;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(sx - border, sy - border, sw + border * 2, sh + border * 2);
      ctx.restore();

      ctx.drawImage(tile, sx, sy, sw, sh);
    }

    const caption = getFieldText(options, "title");
    if (caption) {
      ctx.save();
      ctx.fillStyle = "#ffffff";
      ctx.shadowColor = "rgba(0, 0, 0, 0.62)";
      ctx.shadowBlur = 12;
      ctx.shadowOffsetY = 2;
      ctx.textAlign = "center";
      ctx.font = getTitleFontCss(options.titleFont, 34);
      ctx.fillText(caption, W / 2, H - 36, W * 0.78);
      ctx.restore();
    }
    if (creditsText) {
      ctx.save();
      ctx.fillStyle = "rgba(255, 252, 246, 0.56)";
      ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
      ctx.shadowBlur = 6;
      ctx.font = '600 13px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
      ctx.textAlign = "center";
      ctx.fillText(creditsText.split("").join("\u200A"), W / 2, H - 14, W * 0.86);
      ctx.restore();
    }
    return;
  }

  if (preset.id === "sonder-collage") {
    // Rich 8-photo overlapping full-bleed street collage anchoring a crisp floating centered dictionary definition card
    const drawOrder = [0, 1, 3, 7, 6, 2, 5, 4];
    const elevatedSet = new Set([2, 5, 4]);
    for (const idx of drawOrder) {
      const slot = activeSlots[idx];
      if (!slot) continue;
      const sx = Math.round(W * slot.x);
      const sy = Math.round(H * slot.y);
      const sw = Math.min(W - sx, Math.round(W * slot.w) + 1);
      const sh = Math.min(H - sy, Math.round(H * slot.h) + 1);
      const tile = await renderDevelopedTile(photos[idx % photos.length], sw, sh, env);
      if (elevatedSet.has(idx)) {
        ctx.save();
        ctx.shadowColor = "rgba(0, 0, 0, 0.28)";
        ctx.shadowBlur = 14;
        ctx.shadowOffsetY = 4;
        ctx.fillStyle = "#0e0e10";
        ctx.fillRect(sx, sy, sw, sh);
        ctx.restore();
      }
      ctx.drawImage(tile, sx, sy, sw, sh);
    }

    // Crisp floating centered dictionary card
    const card = getSonderCardRect(options.aspect);
    const cx = Math.round(W * card.x);
    const cy = Math.round(H * card.y);
    const cw = Math.round(W * card.w);
    const ch = Math.round(H * card.h);
    const cardFill = resolvedTone === "white" ? "#ffffff" : getPaperColor(resolvedTone);
    const fg = darkPaper ? "#f5f1e8" : "#181715";
    const muted = darkPaper ? "rgba(245, 241, 232, 0.72)" : "rgba(24, 23, 21, 0.72)";
    const ruleColor = darkPaper ? "rgba(245, 241, 232, 0.24)" : "rgba(24, 23, 21, 0.22)";

    // Layered ambient + tight contact lift shadow
    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.36)";
    ctx.shadowBlur = 34;
    ctx.shadowOffsetY = 12;
    ctx.fillStyle = cardFill;
    ctx.fillRect(cx, cy, cw, ch);
    ctx.restore();

    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.18)";
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 3;
    ctx.fillStyle = cardFill;
    ctx.fillRect(cx, cy, cw, ch);
    ctx.restore();

    ctx.save();
    ctx.strokeStyle = darkPaper ? "rgba(255, 255, 255, 0.12)" : "rgba(20, 18, 16, 0.06)";
    ctx.lineWidth = 1;
    ctx.strokeRect(cx + 0.5, cy + 0.5, cw - 1, ch - 1);

    const padX = Math.round(cw * 0.115);
    const textX = cx + padX;
    const textW = cw - padX * 2;
    const headword = getFieldText(options, "title");
    const phonetic = getFieldText(options, "phonetic");
    const definition = getFieldText(options, "body");
    const seeAlso = getFieldText(options, "subtitle");

    const headSize = Math.round(cw * 0.148);
    const headY = cy + Math.round(ch * 0.435);
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";

    if (headword) {
      ctx.fillStyle = fg;
      ctx.font = options.titleFont === "instrument-italic"
        ? `400 ${headSize}px "Instrument Serif", "New York", Georgia, serif`
        : getTitleFontCss(options.titleFont, headSize);
      ctx.fillText(headword, textX, headY, textW);
    }

    const phonSize = Math.round(cw * 0.044);
    const phonY = headY + Math.round(ch * 0.052);
    if (phonetic) {
      ctx.fillStyle = fg;
      const match = phonetic.match(/^(\[[^\]]+\])\s+(.+)$/);
      if (match) {
        ctx.font = `400 ${phonSize}px "New York", Georgia, serif`;
        const brText = `${match[1]}  `;
        ctx.fillText(brText, textX, phonY, textW * 0.65);
        const brW = Math.min(textW * 0.65, ctx.measureText(brText).width);
        ctx.font = `italic 400 ${phonSize}px "New York", Georgia, serif`;
        ctx.fillText(match[2], textX + brW, phonY, Math.max(20, textW - brW));
      } else {
        ctx.font = `400 ${phonSize}px "New York", Georgia, serif`;
        ctx.fillText(phonetic, textX, phonY, textW);
      }
    }

    const ruleY = phonY + Math.round(ch * 0.028);
    if (headword || phonetic || definition) {
      ctx.fillStyle = ruleColor;
      ctx.fillRect(textX, ruleY, textW, 1);
    }

    const bodySize = Math.round(cw * 0.043);
    const bodyLH = Math.round(bodySize * 1.42);
    const bodyY = ruleY + Math.round(ch * 0.054);
    let bodyLines = 0;
    if (definition) {
      ctx.fillStyle = fg;
      ctx.font = `400 ${bodySize}px "New York", Georgia, serif`;
      bodyLines = drawWrappedText(ctx, definition, textX, bodyY, textW, bodyLH, 6, "left");
    }

    if (seeAlso) {
      const seeSize = Math.round(cw * 0.036);
      const minSeeY = bodyY + Math.max(1, bodyLines) * bodyLH + Math.round(ch * 0.045);
      const seeY = Math.min(cy + ch - Math.round(ch * 0.075), Math.max(cy + Math.round(ch * 0.875), minSeeY));
      ctx.fillStyle = muted;
      ctx.font = `italic 400 ${seeSize}px "New York", Georgia, serif`;
      ctx.fillText(seeAlso, textX, seeY, textW);
    }
    ctx.restore();

    if (creditsText) {
      ctx.save();
      ctx.fillStyle = "rgba(255, 252, 246, 0.52)";
      ctx.shadowColor = "rgba(0, 0, 0, 0.65)";
      ctx.shadowBlur = 6;
      ctx.font = '600 12px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
      ctx.textAlign = "center";
      ctx.fillText(creditsText.split("").join("\u200A"), W / 2, H - 14, W * 0.86);
      ctx.restore();
    }
    return;
  }

  if (preset.id === "folded-litho") {
    // Full-bleed lithograph exhibition poster with worn multi-axis paper fold creases,
    // centered handwritten signature, crimson gallery kicker, and crisp exhibition colophon.
    const bgTile = await renderDevelopedTile(photos[0], W, H, env);
    ctx.drawImage(bgTile, 0, 0, W, H);
    drawPaperFoldCreases(ctx, 0, 0, W, H, [0.525], [0.448, 0.852], 0.042);

    // Subtle bottom legibility gradient so crimson & white typography stay sharp on bright scenes
    const botScrim = ctx.createLinearGradient(0, H * 0.62, 0, H);
    botScrim.addColorStop(0, "rgba(10, 14, 20, 0)");
    botScrim.addColorStop(0.55, "rgba(10, 14, 20, 0.24)");
    botScrim.addColorStop(1, "rgba(10, 14, 20, 0.56)");
    ctx.fillStyle = botScrim;
    ctx.fillRect(0, H * 0.62, W, H * 0.38);

    const sigTitle = getFieldText(options, "title");
    if (sigTitle) {
      const sigLines = sigTitle.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 2);
      if (sigLines.length) {
        const sigSize = Math.round(W * 0.138);
        ctx.save();
        ctx.translate(W * 0.5, H * 0.525);
        ctx.rotate(-0.045);
        ctx.fillStyle = "#faf8f3";
        ctx.shadowColor = "rgba(8, 12, 18, 0.52)";
        ctx.shadowBlur = 16;
        ctx.shadowOffsetY = 3;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.font = options.titleFont === "handwritten" || options.titleFont === "instrument-italic"
          ? `400 ${sigSize}px "Caveat", "Bradley Hand", "Noteworthy", cursive`
          : getTitleFontCss(options.titleFont, Math.round(sigSize * 0.82));
        if (sigLines.length === 1) {
          ctx.fillText(sigLines[0], 0, 0, W * 0.78);
        } else {
          ctx.fillText(sigLines[0], -W * 0.03, -sigSize * 0.36, W * 0.74);
          ctx.fillText(sigLines[1], W * 0.045, sigSize * 0.42, W * 0.74);
        }
        ctx.restore();
      }
    }

    const kicker = getFieldText(options, "kicker");
    const subhead = getFieldText(options, "subhead");
    const leftDesc = getFieldText(options, "subtitle");
    const rightCredits = getFieldText(options, "credits");
    const leftX = Math.round(W * 0.042);

    if (kicker) {
      const kSize = Math.round(W * 0.036);
      ctx.save();
      ctx.fillStyle = "#c92b30";
      ctx.shadowColor = "rgba(0, 0, 0, 0.38)";
      ctx.shadowBlur = 8;
      ctx.font = `700 ${kSize}px "New York", Georgia, serif`;
      ctx.textBaseline = "alphabetic";
      drawWrappedText(ctx, kicker.toUpperCase(), leftX, Math.round(H * 0.785), W * 0.46, Math.round(kSize * 1.2), 2, "left");
      ctx.restore();
    }

    if (subhead) {
      const sSize = Math.round(W * 0.031);
      ctx.save();
      ctx.fillStyle = "#f9f7f2";
      ctx.shadowColor = "rgba(0, 0, 0, 0.45)";
      ctx.shadowBlur = 8;
      ctx.font = `600 ${sSize}px "New York", Georgia, serif`;
      ctx.textBaseline = "alphabetic";
      drawTrackedText(ctx, subhead.toUpperCase(), leftX, Math.round(H * 0.892), Math.max(1, sSize * 0.06), "left", W * 0.48);
      ctx.restore();
    }

    if (leftDesc) {
      const dSize = Math.round(W * 0.022);
      ctx.save();
      ctx.fillStyle = "rgba(250, 248, 243, 0.9)";
      ctx.shadowColor = "rgba(0, 0, 0, 0.42)";
      ctx.shadowBlur = 6;
      ctx.font = `500 ${dSize}px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif`;
      ctx.textBaseline = "alphabetic";
      drawWrappedText(ctx, leftDesc.toUpperCase(), leftX, Math.round(H * 0.928), W * 0.46, Math.round(dSize * 1.32), 2, "left");
      ctx.restore();
    }

    if (rightCredits) {
      const cSize = Math.round(W * 0.021);
      ctx.save();
      ctx.fillStyle = "rgba(250, 248, 243, 0.9)";
      ctx.shadowColor = "rgba(0, 0, 0, 0.45)";
      ctx.shadowBlur = 6;
      ctx.font = `600 ${cSize}px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif`;
      ctx.textBaseline = "alphabetic";
      drawWrappedText(ctx, rightCredits.toUpperCase(), Math.round(W * 0.958), Math.round(H * 0.908), W * 0.4, Math.round(cSize * 1.32), 3, "right");
      ctx.restore();
    }
    return;
  }

  if (preset.id === "weekly-reel") {
    // Editorial 6-day vertical rotated index header with square thumbs above 2 stacked widescreen hero frames.
    const hero0 = activeSlots[6];
    const headerH = Math.round(H * (hero0 ? hero0.y : 0.322));
    const headerBg = darkPaper ? (pureBlack ? "#09090a" : "#121213") : getPaperColor(resolvedTone);
    const primaryInk = darkPaper ? "#f2f1ed" : "#181715";
    const secondaryInk = darkPaper ? "rgba(242, 241, 237, 0.56)" : "rgba(24, 23, 21, 0.54)";

    ctx.fillStyle = headerBg;
    ctx.fillRect(0, 0, W, H);
    paintPaperMicroTexture(ctx, W, headerH, darkPaper, pureBlack);

    const rawDays = getFieldText(options, "days");
    const dayLabels = rawDays ? rawDays.split("|").map((s) => s.trim()) : [];
    const authorLabel = getFieldText(options, "subtitle");

    // 6 header square thumbnails + rotated -90° day & author index labels
    const labelSize = Math.max(16, Math.round(W * 0.0285));
    for (let i = 0; i < 6; i++) {
      const slot = activeSlots[i];
      if (!slot) continue;
      const sx = Math.round(W * slot.x);
      const sy = Math.round(H * slot.y);
      const sw = Math.round(W * slot.w);
      const sh = Math.round(H * slot.h);
      const tile = await renderDevelopedTile(photos[i % photos.length], sw, sh, env);
      ctx.drawImage(tile, sx, sy, sw, sh);

      const dayText = dayLabels[i] ?? "";
      const maxLabelLen = Math.max(40, sy - Math.round(H * 0.028));
      const baseY = sy - Math.round(H * 0.012);

      if (dayText) {
        ctx.save();
        ctx.translate(sx + Math.round(sw * 0.44), baseY);
        ctx.rotate(-Math.PI / 2);
        ctx.fillStyle = primaryInk;
        ctx.font = `500 ${labelSize}px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif`;
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(dayText, 0, 0, maxLabelLen);
        ctx.restore();
      }
      if (authorLabel) {
        ctx.save();
        ctx.translate(sx + Math.round(sw * 0.72), baseY);
        ctx.rotate(-Math.PI / 2);
        ctx.fillStyle = secondaryInk;
        ctx.font = `400 ${Math.round(labelSize * 0.92)}px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif`;
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(authorLabel, 0, 0, maxLabelLen);
        ctx.restore();
      }
    }

    // 2 full-width stacked hero frames below the header bar
    for (let idx = 6; idx < 8; idx++) {
      const slot = activeSlots[idx];
      if (!slot) continue;
      const sx = Math.round(W * slot.x);
      const sy = Math.round(H * slot.y);
      const sw = Math.min(W - sx, Math.round(W * slot.w));
      const sh = Math.min(H - sy, Math.round(H * slot.h) + (idx === 7 ? 2 : 0));
      const tile = await renderDevelopedTile(photos[idx % photos.length], sw, sh, env);
      ctx.drawImage(tile, sx, sy, sw, sh);
    }

    const botNote = getFieldText(options, "title");
    if (botNote) {
      ctx.save();
      ctx.fillStyle = "#ffffff";
      ctx.shadowColor = "rgba(0, 0, 0, 0.58)";
      ctx.shadowBlur = 10;
      ctx.textAlign = "center";
      ctx.font = getTitleFontCss(options.titleFont, Math.round(W * 0.032));
      ctx.fillText(botNote, W / 2, H - Math.round(H * 0.026), W * 0.84);
      ctx.restore();
    }
    return;
  }

  if (preset.id === "horizon-triptych") {
    // Full-bleed atmospheric backdrop with luxury book-cover serif masthead and 3 centered horizontal strips.
    const bgTile = await renderDevelopedTile(photos[0], W, H, env);
    ctx.drawImage(bgTile, 0, 0, W, H);

    // Delicate top sky scrim for effortless white book-cover typography contrast
    const topScrim = ctx.createLinearGradient(0, 0, 0, H * 0.44);
    topScrim.addColorStop(0, "rgba(12, 16, 22, 0.34)");
    topScrim.addColorStop(0.7, "rgba(12, 16, 22, 0.14)");
    topScrim.addColorStop(1, "rgba(12, 16, 22, 0)");
    ctx.fillStyle = topScrim;
    ctx.fillRect(0, 0, W, H * 0.44);

    const kicker = getFieldText(options, "kicker");
    const titleText = getFieldText(options, "title");
    const subText = getFieldText(options, "subtitle");

    if (kicker) {
      const kSize = Math.round(W * 0.023);
      ctx.save();
      ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
      ctx.shadowColor = "rgba(0, 0, 0, 0.34)";
      ctx.shadowBlur = 8;
      ctx.font = `500 ${kSize}px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif`;
      drawTrackedText(ctx, kicker.toUpperCase(), W / 2, Math.round(H * 0.112), Math.round(kSize * 0.42), "center", W * 0.8);
      ctx.restore();
    }

    if (titleText) {
      const tSize = Math.round(W * 0.072);
      const titleY = Math.round(H * 0.242);
      const serifFont = (sz: number) =>
        options.titleFont === "condensed" || options.titleFont === "handwritten" || options.titleFont === "mono"
          ? getTitleFontCss(options.titleFont, sz)
          : `400 ${sz}px "New York", "Instrument Serif", Georgia, serif`;
      ctx.save();
      ctx.fillStyle = "#ffffff";
      ctx.shadowColor = "rgba(0, 0, 0, 0.36)";
      ctx.shadowBlur = 14;
      ctx.shadowOffsetY = 2;
      const upper = titleText.toUpperCase();
      const pairMatch = upper.match(/^(.+?)\s+(AND|&)\s+(.+)$/);
      if (pairMatch) {
        const [, leftWord, conj, rightWord] = pairMatch;
        const smallSize = Math.round(tSize * 0.42);
        const trackMain = Math.round(tSize * 0.08);
        const trackConj = Math.round(smallSize * 0.12);
        const measureTracked = (txt: string, font: string, trk: number) => {
          ctx.font = font;
          const chs = Array.from(txt);
          return chs.reduce((acc, c) => acc + ctx.measureText(c).width, 0) + trk * Math.max(0, chs.length - 1);
        };
        const mainFont = serifFont(tSize);
        const conjFont = serifFont(smallSize);
        const wLeft = measureTracked(leftWord, mainFont, trackMain);
        const wConj = measureTracked(conj, conjFont, trackConj);
        const wRight = measureTracked(rightWord, mainFont, trackMain);
        const gap = Math.round(tSize * 0.36);
        const total = wLeft + gap + wConj + gap + wRight;
        const fitScale = total > W * 0.86 ? (W * 0.86) / total : 1;
        ctx.translate(W / 2, titleY);
        ctx.scale(fitScale, fitScale);
        const startX = -total / 2;
        ctx.font = mainFont;
        drawTrackedText(ctx, leftWord, startX, 0, trackMain, "left");
        ctx.font = conjFont;
        drawTrackedText(ctx, conj, startX + wLeft + gap, -Math.round(tSize * 0.2), trackConj, "left");
        ctx.font = mainFont;
        drawTrackedText(ctx, rightWord, startX + wLeft + gap + wConj + gap, 0, trackMain, "left");
      } else {
        ctx.font = serifFont(tSize);
        drawTrackedText(ctx, upper, W / 2, titleY, Math.round(tSize * 0.09), "center", W * 0.86);
      }
      ctx.restore();
    }

    if (subText) {
      const sSize = Math.round(W * 0.02);
      ctx.save();
      ctx.fillStyle = "rgba(255, 255, 255, 0.88)";
      ctx.shadowColor = "rgba(0, 0, 0, 0.34)";
      ctx.shadowBlur = 8;
      ctx.font = `500 ${sSize}px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif`;
      drawTrackedText(ctx, subText.toUpperCase(), W / 2, Math.round(H * 0.346), Math.round(sSize * 0.34), "center", W * 0.78);
      ctx.restore();
    }

    // 3 stacked horizontal walking/horizon inset strips with serene floating lift shadows
    for (let i = 1; i <= 3; i++) {
      const slot = activeSlots[i];
      if (!slot) continue;
      const sx = Math.round(W * slot.x);
      const sy = Math.round(H * slot.y);
      const sw = Math.round(W * slot.w);
      const sh = Math.round(H * slot.h);
      const tile = await renderDevelopedTile(photos[i % photos.length], sw, sh, env);
      ctx.save();
      ctx.shadowColor = "rgba(0, 0, 0, 0.34)";
      ctx.shadowBlur = 22;
      ctx.shadowOffsetY = 8;
      ctx.fillStyle = "#161618";
      ctx.fillRect(sx, sy, sw, sh);
      ctx.restore();
      ctx.drawImage(tile, sx, sy, sw, sh);
      ctx.save();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
      ctx.lineWidth = 1;
      ctx.strokeRect(sx + 0.5, sy + 0.5, sw - 1, sh - 1);
      ctx.restore();
    }
    return;
  }

  if (preset.id === "twin-instant") {
    // Minimalist gallery twin overlapping square instant prints centered on clean archival paper.
    ctx.fillStyle = resolvedTone === "white" ? "#ffffff" : getPaperColor(resolvedTone);
    ctx.fillRect(0, 0, W, H);
    if (resolvedTone !== "white") {
      paintPaperMicroTexture(ctx, W, H, darkPaper, pureBlack);
    }

    const cards = getTwinInstantCards(options.aspect);
    const cardFill = resolvedTone === "white" ? "#f9f8f5" : "#fbfaf7";
    const drawGalleryInstant = async (
      item: (typeof cards)[number],
      photo: RollPhotoItem,
      isLower: boolean,
    ) => {
      const cx = Math.round(W * item.card.x);
      const cy = Math.round(H * item.card.y);
      const cw = Math.round(W * item.card.w);
      const ch = Math.round(H * item.card.h);
      const px = Math.round(W * item.photo.x);
      const py = Math.round(H * item.photo.y);
      const pw = Math.round(W * item.photo.w);
      const ph = Math.round(H * item.photo.h);
      const r = Math.max(2, Math.round(W * 0.0025));

      // Delicate gallery shadow (tighter on bright white paper, richer on dark paper)
      ctx.save();
      ctx.shadowColor = darkPaper ? "rgba(0,0,0,0.48)" : "rgba(24,22,18,0.16)";
      ctx.shadowBlur = darkPaper ? 36 : isLower ? 24 : 20;
      ctx.shadowOffsetY = darkPaper ? 14 : isLower ? 10 : 6;
      ctx.fillStyle = cardFill;
      ctx.beginPath();
      ctx.roundRect(cx, cy, cw, ch, r);
      ctx.fill();
      ctx.restore();

      ctx.save();
      ctx.beginPath();
      ctx.roundRect(cx, cy, cw, ch, r);
      ctx.clip();
      const grad = ctx.createLinearGradient(cx, cy, cx + cw, cy + ch);
      grad.addColorStop(0, "rgba(255,255,255,0.45)");
      grad.addColorStop(1, "rgba(32,28,22,0.04)");
      ctx.fillStyle = grad;
      ctx.fillRect(cx, cy, cw, ch);
      paintPaperMicroTexture(ctx, W, H, false, false);
      ctx.restore();

      ctx.save();
      ctx.strokeStyle = darkPaper ? "rgba(255,255,255,0.14)" : "rgba(26,24,20,0.08)";
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.roundRect(cx + 0.5, cy + 0.5, cw - 1, ch - 1, r);
      ctx.stroke();
      ctx.restore();

      const tile = await renderDevelopedTile(photo, pw, ph, env);
      drawInstantEmulsionWindow(ctx, tile, px, py, pw, ph, 2, false);
    };

    await drawGalleryInstant(cards[0], photos[0], false);
    await drawGalleryInstant(cards[1], photos[1] ?? photos[0], true);

    const chinNote = getFieldText(options, "title");
    if (chinNote) {
      const bot = cards[1];
      const chinTop = H * (bot.photo.y + bot.photo.h);
      const chinBot = H * (bot.card.y + bot.card.h);
      const chinMidY = chinTop + (chinBot - chinTop) * 0.56;
      ctx.save();
      ctx.fillStyle = "#2b2824";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = getTitleFontCss(options.titleFont, Math.round(W * 0.036));
      ctx.fillText(chinNote, W * (bot.card.x + bot.card.w / 2), chinMidY, W * bot.card.w * 0.84);
      ctx.restore();
    }
    return;
  }

  if (preset.id === "scrapbook-dump") {
    // Tactile 6-Polaroid editorial scrapbook dump over moody full-bleed backdrop with clip, stamp, receipt & cutouts.
    const bgTile = await renderDevelopedTile(photos[0], W, H, env);
    ctx.drawImage(bgTile, 0, 0, W, H);
    const scrim = ctx.createLinearGradient(0, 0, 0, H);
    scrim.addColorStop(0, "rgba(14, 14, 15, 0.36)");
    scrim.addColorStop(0.5, "rgba(14, 14, 15, 0.24)");
    scrim.addColorStop(1, "rgba(12, 12, 14, 0.44)");
    ctx.fillStyle = scrim;
    ctx.fillRect(0, 0, W, H);

    const kicker = getFieldText(options, "kicker");
    const titleText = getFieldText(options, "title");
    const badgeText = getFieldText(options, "badge");
    const sigText = getFieldText(options, "signature");
    const noteText = getFieldText(options, "note");
    const botText = getFieldText(options, "subtitle");

    const cards = getScrapbookCards(options.aspect);
    const drawOrder = [0, 1, 2, 3, 5, 4];

    for (const idx of drawOrder) {
      const c = cards[idx];
      if (!c) continue;
      const cw = Math.round(W * c.w);
      const ch = Math.round(H * c.h);
      const cx = Math.round(W * (c.x + c.w / 2));
      const cy = Math.round(H * (c.y + c.h / 2));
      const padX = Math.round(cw * 0.068);
      const padTop = Math.round(ch * 0.06);
      const pw = cw - padX * 2;
      const ph = Math.round(ch * 0.71);
      const tile = await renderDevelopedTile(photos[(idx + 1) % photos.length], pw, ph, env);

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(c.angle);

      // Card body shadow + paper stock
      ctx.save();
      ctx.shadowColor = idx === 4 ? "rgba(0,0,0,0.48)" : "rgba(0,0,0,0.38)";
      ctx.shadowBlur = idx === 4 ? 32 : 22;
      ctx.shadowOffsetY = idx === 4 ? 12 : 8;
      ctx.fillStyle = "#f9f8f4";
      ctx.beginPath();
      ctx.roundRect(-cw / 2, -ch / 2, cw, ch, 4);
      ctx.fill();
      ctx.restore();

      ctx.strokeStyle = "rgba(24, 22, 18, 0.1)";
      ctx.lineWidth = 1;
      ctx.strokeRect(-cw / 2 + 0.5, -ch / 2 + 0.5, cw - 1, ch - 1);

      drawInstantEmulsionWindow(ctx, tile, -cw / 2 + padX, -ch / 2 + padTop, pw, ph, 2, false);

      // Analog frame code in Polaroid chin
      const chinY = -ch / 2 + padTop + ph + Math.round((ch - padTop - ph) * 0.58);
      ctx.fillStyle = "rgba(32, 30, 26, 0.52)";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.font = `600 ${Math.max(10, Math.round(cw * 0.04))}px ui-monospace, "SF Mono", Menlo, monospace`;
      ctx.fillText(`NO. ${c.frameNum}`, -cw / 2 + padX, chinY, pw * 0.45);

      if (sigText && (idx === 4 || idx === 5)) {
        ctx.fillStyle = "#282522";
        ctx.textAlign = "right";
        ctx.font = `500 ${Math.max(14, Math.round(cw * 0.088))}px "Caveat", "Bradley Hand", cursive`;
        ctx.fillText(sigText, cw / 2 - padX, chinY, pw * 0.62);
      }

      // Matte-black binder clip gripping top edge of Card 0
      if (idx === 0) {
        drawMiniBulldogClip(ctx, 0, -ch / 2 - 4, Math.round(cw * 0.22));
      }
      ctx.restore();

      // Perforated vintage stamp tucked cleanly at lower-right corner of Card 0
      if (idx === 0) {
        drawVintagePostageStamp(
          ctx,
          Math.round(W * (c.x + c.w * 0.92)),
          Math.round(H * (c.y + c.h * 0.82)),
          Math.round(W * 0.125),
          Math.round(W * 0.15),
          0.14,
        );
      }
    }

    // Minimalist darkroom receipt slip tucked at lower-left
    drawMiniStudioReceipt(
      ctx,
      Math.round(W * 0.045),
      Math.round(H * 0.635),
      Math.round(W * 0.23),
      Math.round(H * 0.115),
      -0.08,
    );

    // Top-left header drawn cleanly above cards so text is never clipped by Card 0's corner
    if (kicker) {
      ctx.save();
      ctx.fillStyle = "rgba(255, 253, 248, 0.92)";
      ctx.shadowColor = "rgba(0,0,0,0.52)";
      ctx.shadowBlur = 8;
      ctx.textAlign = "left";
      ctx.font = `500 ${Math.round(W * 0.027)}px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif`;
      ctx.fillText(kicker, Math.round(W * 0.088), Math.round(H * 0.068), W * 0.4);
      ctx.restore();
    }

    if (titleText) {
      ctx.save();
      ctx.fillStyle = "#ffffff";
      ctx.shadowColor = "rgba(0,0,0,0.56)";
      ctx.shadowBlur = 14;
      ctx.textAlign = "left";
      ctx.font = `700 ${Math.round(W * 0.062)}px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif`;
      ctx.fillText(titleText, Math.round(W * 0.084), Math.round(H * 0.114), W * 0.42);
      ctx.restore();
    }

    // Die-cut cream-white sticker pill badge
    if (badgeText) {
      const bLines = badgeText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 2);
      if (bLines.length) {
        const bx = Math.round(W * 0.455);
        const by = Math.round(H * 0.175);
        const bw = Math.round(W * 0.25);
        const bh = Math.round(H * (bLines.length > 1 ? 0.068 : 0.046));
        ctx.save();
        ctx.translate(bx, by);
        ctx.rotate(-0.085);
        ctx.save();
        ctx.shadowColor = "rgba(0,0,0,0.38)";
        ctx.shadowBlur = 14;
        ctx.shadowOffsetY = 5;
        ctx.fillStyle = "#fbf9f2";
        ctx.beginPath();
        ctx.roundRect(-bw / 2, -bh / 2, bw, bh, Math.round(bh * 0.48));
        ctx.fill();
        ctx.restore();

        ctx.strokeStyle = "rgba(24, 22, 18, 0.16)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(-bw / 2 + 2, -bh / 2 + 2, bw - 4, bh - 4, Math.round(bh * 0.44));
        ctx.stroke();

        const bSize = Math.round(W * 0.036);
        ctx.fillStyle = "#1d1b19";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.font = `700 ${bSize}px "New York", Georgia, serif`;
        if (bLines.length === 1) {
          ctx.fillText(bLines[0], 0, 1, bw * 0.84);
        } else {
          ctx.fillText(bLines[0], 0, -bSize * 0.52, bw * 0.84);
          ctx.fillText(bLines[1], 0, bSize * 0.54, bw * 0.84);
        }
        ctx.restore();
      }
    }

    // White cutout paper quote strips tucked lower-left
    if (noteText) {
      const nSize = Math.max(14, Math.round(W * 0.023));
      ctx.save();
      ctx.font = `500 ${nSize}px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif`;
      const nLines = wrapTextLines(ctx, noteText, W * 0.36, 3);
      const startX = Math.round(W * 0.055);
      const startY = Math.round(H * 0.745);
      const stripH = Math.round(nSize * 1.55);
      nLines.forEach((line, idx) => {
        const tw = Math.min(W * 0.38, ctx.measureText(line).width + 20);
        const sy = startY + idx * (stripH + 5);
        ctx.save();
        ctx.translate(startX + tw / 2, sy + stripH / 2);
        ctx.rotate(idx % 2 === 0 ? -0.028 : 0.018);
        ctx.save();
        ctx.shadowColor = "rgba(0,0,0,0.32)";
        ctx.shadowBlur = 10;
        ctx.shadowOffsetY = 3;
        ctx.fillStyle = "#f9f7f1";
        ctx.fillRect(-tw / 2, -stripH / 2, tw, stripH);
        ctx.restore();
        ctx.fillStyle = "#1c1b19";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(line, 0, 1, tw - 14);
        ctx.restore();
      });
      ctx.restore();
    }

    // Luminous airy closing line at bottom
    if (botText) {
      const bSize = Math.round(W * 0.036);
      ctx.save();
      ctx.fillStyle = "#faf8f3";
      ctx.shadowColor = "rgba(0,0,0,0.58)";
      ctx.shadowBlur = 12;
      ctx.font = `italic 400 ${bSize}px "Instrument Serif", "New York", Georgia, serif`;
      drawWrappedText(ctx, botText, Math.round(W * 0.56), Math.round(H * 0.905), W * 0.74, Math.round(bSize * 1.24), 2, "center");
      ctx.restore();
    }
    return;
  }

  if (preset.id === "circle-dump") {
    // Full-bleed atmospheric backdrop with floating centered italic month title, Sun..Sat headers, and circular tokens.
    const bgTile = await renderDevelopedTile(photos[0], W, H, env);
    ctx.drawImage(bgTile, 0, 0, W, H);

    // Soft readability veil centered behind the calendar grid
    const veil = ctx.createRadialGradient(W * 0.5, H * 0.54, W * 0.06, W * 0.5, H * 0.54, Math.max(W, H) * 0.68);
    veil.addColorStop(0, "rgba(12, 12, 14, 0.24)");
    veil.addColorStop(1, "rgba(12, 12, 14, 0.08)");
    ctx.fillStyle = veil;
    ctx.fillRect(0, 0, W, H);

    const grid = getCircleDumpGrid(options.aspect);
    const titleText = getFieldText(options, "title");
    if (titleText) {
      const tSize = Math.round(W * 0.066);
      ctx.save();
      ctx.fillStyle = "#ffffff";
      ctx.shadowColor = "rgba(0, 0, 0, 0.45)";
      ctx.shadowBlur = 14;
      ctx.shadowOffsetY = 2;
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      ctx.font = options.titleFont === "instrument-italic"
        ? `italic 400 ${tSize}px "Instrument Serif", "New York", Georgia, serif`
        : getTitleFontCss(options.titleFont, tSize);
      ctx.fillText(titleText, W / 2, Math.round(H * Math.max(0.16, grid.startY - grid.stepY * 0.88)), W * 0.78);
      ctx.restore();
    }

    // 7 lowercase weekday headers aligned above each calendar column
    const weekdays = ["sun", "mon", "tues", "wed", "thurs", "fri", "sat"];
    const wdSize = Math.max(14, Math.round(W * 0.025));
    const wdY = Math.round(H * (grid.startY - grid.stepY * 0.24));
    ctx.save();
    ctx.fillStyle = "rgba(255, 255, 255, 0.94)";
    ctx.shadowColor = "rgba(0, 0, 0, 0.48)";
    ctx.shadowBlur = 8;
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.font = `500 ${wdSize}px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif`;
    weekdays.forEach((day, col) => {
      const colX = Math.round(W * (grid.startX + (col + 0.5) * grid.stepX));
      ctx.fillText(day, colX, wdY, W * grid.stepX * 0.92);
    });
    ctx.restore();

    // Circular clipped photo tokens (activeSlots[1..N])
    const ringW = Math.max(1.6, W * 0.002);
    for (let i = 1; i < activeSlots.length; i++) {
      const slot = activeSlots[i];
      const cx = Math.round(W * (slot.x + slot.w / 2));
      const cy = Math.round(H * (slot.y + slot.h / 2));
      const radius = Math.max(8, Math.round(Math.min(W * slot.w, H * slot.h) / 2));
      const diam = radius * 2;
      const tile = await renderDevelopedTile(photos[i % photos.length], diam, diam, env);
      drawCirclePhotoToken(ctx, tile, cx, cy, radius, "rgba(255, 252, 246, 0.9)", ringW);
    }

    const subText = getFieldText(options, "subtitle");
    if (subText) {
      ctx.save();
      ctx.fillStyle = "rgba(255, 252, 246, 0.88)";
      ctx.shadowColor = "rgba(0, 0, 0, 0.45)";
      ctx.shadowBlur = 8;
      ctx.textAlign = "center";
      ctx.font = `400 ${Math.round(W * 0.026)}px "New York", Georgia, serif`;
      ctx.fillText(subText, W / 2, Math.round(H * 0.922), W * 0.78);
      ctx.restore();
    }
    return;
  }

  if (preset.id === "archive-365") {
    // 11-photo asymmetric year-in-review archival mosaic on harmonized stone-charcoal radial gradient.
    const slots = getArchive365Slots(options.aspect);
    const heroSlot = slots[4] ?? slots[0];
    const heroTile = await renderDevelopedTile(
      photos[4 % photos.length],
      Math.round(W * heroSlot.w),
      Math.round(H * heroSlot.h),
      env,
    );
    const palette = getCachedPhotoPalette(photos[4 % photos.length], heroTile, env);
    const blend = (a: number, b: number, t: number) => Math.round(a * (1 - t) + b * t);
    const glowR = blend(164, palette.topRgb[0], 0.28);
    const glowG = blend(156, palette.topRgb[1], 0.28);
    const glowB = blend(142, palette.topRgb[2], 0.28);

    const baseGrad = ctx.createLinearGradient(0, H, W, 0);
    baseGrad.addColorStop(0, "#171916");
    baseGrad.addColorStop(0.55, "#2f312c");
    baseGrad.addColorStop(1, `rgb(${glowR}, ${glowG}, ${glowB})`);
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, 0, W, H);

    const topGlow = ctx.createRadialGradient(W * 0.84, H * 0.12, W * 0.04, W * 0.84, H * 0.12, W * 0.72);
    topGlow.addColorStop(0, `rgba(${Math.min(230, glowR + 40)}, ${Math.min(225, glowG + 38)}, ${Math.min(214, glowB + 32)}, 0.42)`);
    topGlow.addColorStop(1, "rgba(24, 26, 22, 0)");
    ctx.fillStyle = topGlow;
    ctx.fillRect(0, 0, W, H);
    paintPaperMicroTexture(ctx, W, H, true, false);

    // Subtle dotted halftone corner highlight in upper-right
    ctx.save();
    const dotStep = Math.max(10, Math.round(W * 0.015));
    for (let dy = Math.round(H * 0.02); dy < Math.round(H * 0.24); dy += dotStep) {
      for (let dx = Math.round(W * 0.66); dx < W - 12; dx += dotStep) {
        const dist = Math.hypot((dx - W * 0.92) / (W * 0.34), (dy - H * 0.06) / (H * 0.22));
        if (dist > 1) continue;
        ctx.fillStyle = `rgba(255, 252, 245, ${(1 - dist) * 0.14})`;
        ctx.beginPath();
        ctx.arc(dx, dy, Math.max(1.2, (1 - dist) * 2.4), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();

    const marginX = Math.round(W * 0.08);
    const rightX = Math.round(W * 0.92);
    const kicker = getFieldText(options, "kicker");
    const pillsRaw = getFieldText(options, "pills");
    const countNum = getFieldText(options, "countNum");
    const countLabel = getFieldText(options, "countLabel");

    // Top-left header kicker + hairline + 3 pill tags
    if (kicker) {
      ctx.save();
      ctx.fillStyle = "#f4f2ec";
      ctx.textAlign = "left";
      ctx.font = `500 ${Math.round(W * 0.027)}px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif`;
      ctx.fillText(kicker, marginX, Math.round(H * 0.106), W * 0.52);
      ctx.restore();
    }
    ctx.fillStyle = "rgba(255, 255, 255, 0.38)";
    ctx.fillRect(marginX, Math.round(H * 0.115), Math.round(W * 0.56), 1.5);

    if (pillsRaw) {
      const pills = pillsRaw.split("|").map((s) => s.trim()).filter(Boolean).slice(0, 3);
      const pillFont = Math.max(13, Math.round(W * 0.021));
      const pillH = Math.round(H * 0.025);
      const pillY = Math.round(H * 0.128);
      let px = marginX;
      ctx.save();
      ctx.font = `500 ${pillFont}px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif`;
      ctx.textBaseline = "middle";
      ctx.textAlign = "center";
      for (const pill of pills) {
        const pw = Math.min(W * 0.22, Math.round(ctx.measureText(pill).width + W * 0.044));
        ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
        ctx.strokeStyle = "rgba(255, 255, 255, 0.44)";
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.roundRect(px, pillY, pw, pillH, pillH / 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#f4f2ec";
        ctx.fillText(pill, px + pw / 2, pillY + pillH / 2 + 1, pw - 12);
        px += pw + Math.round(W * 0.016);
      }
      ctx.restore();
    }

    // Top-right numeric item counter + golden yellow unit
    if (countNum) {
      ctx.save();
      ctx.fillStyle = "#ffffff";
      ctx.textAlign = "right";
      ctx.font = `700 ${Math.round(W * 0.052)}px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif`;
      ctx.fillText(countNum, rightX, Math.round(H * 0.128), W * 0.26);
      ctx.restore();
    }
    if (countLabel) {
      ctx.save();
      ctx.fillStyle = "#f2cf43";
      ctx.textAlign = "right";
      ctx.font = `600 ${Math.round(W * 0.022)}px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif`;
      ctx.fillText(countLabel, rightX, Math.round(H * 0.152), W * 0.24);
      ctx.restore();
    }

    // 11-slot archival mosaic (draw slot 4 central hero last with deeper lift)
    const mosaicOrder = [0, 1, 2, 3, 5, 6, 7, 8, 9, 10, 4];
    for (const idx of mosaicOrder) {
      const slot = slots[idx];
      if (!slot) continue;
      const sx = Math.round(W * slot.x);
      const sy = Math.round(H * slot.y);
      const sw = Math.round(W * slot.w);
      const sh = Math.round(H * slot.h);
      const tile = idx === 4 ? heroTile : await renderDevelopedTile(photos[idx % photos.length], sw, sh, env);
      ctx.save();
      ctx.shadowColor = idx === 4 ? "rgba(0,0,0,0.46)" : "rgba(0,0,0,0.3)";
      ctx.shadowBlur = idx === 4 ? 24 : 12;
      ctx.shadowOffsetY = idx === 4 ? 8 : 4;
      ctx.fillStyle = "#101110";
      ctx.fillRect(sx, sy, sw, sh);
      ctx.restore();
      ctx.drawImage(tile, sx, sy, sw, sh);
      ctx.save();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
      ctx.lineWidth = 1;
      ctx.strokeRect(sx + 0.5, sy + 0.5, sw - 1, sh - 1);
      ctx.restore();
    }

    // Editorial footer: Archives badge + bold italic Memory. + dateRange (left), 01/365 + quote (right), story credit (center)
    const badge = getFieldText(options, "badge");
    const headline = getFieldText(options, "title");
    const dateRange = getFieldText(options, "dateRange");
    const dayCount = getFieldText(options, "dayCount");
    const quote = getFieldText(options, "quote");
    const credit = getFieldText(options, "subtitle");

    if (badge) {
      const bFont = Math.round(W * 0.024);
      ctx.save();
      ctx.font = `700 ${bFont}px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif`;
      const bw = Math.min(W * 0.28, Math.round(ctx.measureText(badge).width + W * 0.04));
      const bh = Math.round(H * 0.025);
      const by = Math.round(H * 0.772);
      ctx.fillStyle = "#f7f5f0";
      ctx.fillRect(marginX, by, bw, bh);
      ctx.fillStyle = "#1a1b19";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(badge, marginX + bw / 2, by + bh / 2 + 1, bw - 10);
      ctx.fillStyle = "rgba(255, 255, 255, 0.42)";
      ctx.fillRect(marginX + bw + 12, by + Math.round(bh / 2), Math.max(24, Math.round(W * 0.16)), 1.5);
      ctx.restore();
    }

    if (headline) {
      const hSize = Math.round(W * 0.088);
      const hy = Math.round(H * 0.858);
      ctx.save();
      ctx.fillStyle = "#ffffff";
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      ctx.font = options.titleFont === "instrument-italic"
        ? `italic 700 ${hSize}px -apple-system, BlinkMacSystemFont, "SF Pro Display", Georgia, serif`
        : getTitleFontCss(options.titleFont, hSize);
      const cleanHead = headline.replace(/\.+$/, "");
      ctx.fillText(cleanHead, marginX, hy, W * 0.44);
      const hw = Math.min(W * 0.44, ctx.measureText(cleanHead).width);
      ctx.fillStyle = "#f2cf43";
      ctx.beginPath();
      ctx.arc(marginX + hw + Math.round(hSize * 0.14), hy - Math.round(hSize * 0.09), Math.max(4, Math.round(hSize * 0.085)), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    if (dateRange) {
      ctx.save();
      ctx.fillStyle = "rgba(244, 242, 236, 0.82)";
      ctx.textAlign = "left";
      ctx.font = `500 ${Math.round(W * 0.022)}px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif`;
      ctx.fillText(dateRange, marginX, Math.round(H * 0.888), W * 0.42);
      ctx.restore();
    }

    if (dayCount) {
      const dSize = Math.round(W * 0.032);
      const dy = Math.round(H * 0.796);
      ctx.save();
      ctx.textBaseline = "alphabetic";
      const slashIdx = dayCount.indexOf("/");
      if (slashIdx > 0) {
        const leftPart = dayCount.slice(0, slashIdx);
        const rightPart = dayCount.slice(slashIdx);
        ctx.font = `400 ${dSize}px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif`;
        const rightW = ctx.measureText(rightPart).width;
        ctx.fillStyle = "rgba(244, 242, 236, 0.62)";
        ctx.textAlign = "right";
        ctx.fillText(rightPart, rightX, dy);
        ctx.font = `700 ${dSize}px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif`;
        ctx.fillStyle = "#ffffff";
        ctx.fillText(leftPart, rightX - rightW, dy);
      } else {
        ctx.fillStyle = "#ffffff";
        ctx.textAlign = "right";
        ctx.font = `700 ${dSize}px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif`;
        ctx.fillText(dayCount, rightX, dy, W * 0.28);
      }
      ctx.restore();
    }

    if (quote) {
      const qSize = Math.max(14, Math.round(W * 0.02));
      ctx.save();
      ctx.fillStyle = "rgba(244, 242, 236, 0.78)";
      ctx.font = `italic 400 ${qSize}px "New York", Georgia, serif`;
      drawWrappedText(ctx, quote, rightX, Math.round(H * 0.828), W * 0.4, Math.round(qSize * 1.4), 4, "right");
      ctx.restore();
    }

    if (credit) {
      const cSize = Math.max(12, Math.round(W * 0.019));
      ctx.save();
      ctx.fillStyle = "rgba(244, 242, 236, 0.72)";
      ctx.font = `600 ${cSize}px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif`;
      drawTrackedText(ctx, credit.toUpperCase(), W / 2, Math.round(H * 0.952), Math.round(cSize * 0.28), "center", W * 0.82);
      ctx.restore();
    }
    return;
  }

  if (preset.id === "taped-polaroid") {
    // Full-bleed floral/editorial backdrop framed by hairline bars with tilted Polaroid note taped at opposite corners.
    const bgTile = await renderDevelopedTile(photos[0], W, H, env);
    ctx.drawImage(bgTile, 0, 0, W, H);

    // Subtle top & bottom gradient vignettes for crisp white hairline editorial framing
    const topV = ctx.createLinearGradient(0, 0, 0, H * 0.16);
    topV.addColorStop(0, "rgba(0, 0, 0, 0.36)");
    topV.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = topV;
    ctx.fillRect(0, 0, W, H * 0.16);

    const botV = ctx.createLinearGradient(0, H * 0.84, 0, H);
    botV.addColorStop(0, "rgba(0, 0, 0, 0)");
    botV.addColorStop(1, "rgba(0, 0, 0, 0.38)");
    ctx.fillStyle = botV;
    ctx.fillRect(0, H * 0.84, W, H * 0.16);

    const drawHairlineBar = (leftStr: string, rightStr: string, y: number) => {
      if (!leftStr && !rightStr) return;
      const barPad = Math.round(W * 0.068);
      const fontSize = Math.max(14, Math.round(W * 0.02));
      ctx.save();
      ctx.fillStyle = "rgba(255, 255, 255, 0.94)";
      ctx.shadowColor = "rgba(0, 0, 0, 0.42)";
      ctx.shadowBlur = 8;
      ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif`;
      ctx.textBaseline = "middle";
      const leftUp = leftStr.toUpperCase();
      const rightUp = rightStr.toUpperCase();
      const leftW = leftUp ? Math.min(W * 0.42, ctx.measureText(leftUp).width + leftUp.length * 1.6) : 0;
      const rightW = rightUp ? Math.min(W * 0.44, ctx.measureText(rightUp).width + rightUp.length * 1.6) : 0;
      if (leftUp) drawTrackedText(ctx, leftUp, barPad, y, 1.5, "left", W * 0.42);
      if (rightUp) drawTrackedText(ctx, rightUp, W - barPad, y, 1.5, "right", W * 0.44);
      const lineStart = barPad + leftW + (leftUp ? 18 : 0);
      const lineEnd = W - barPad - rightW - (rightUp ? 18 : 0);
      if (lineEnd - lineStart > 24) {
        ctx.fillStyle = "rgba(255, 255, 255, 0.78)";
        ctx.fillRect(lineStart, y - 0.75, lineEnd - lineStart, 1.5);
      }
      ctx.restore();
    };

    drawHairlineBar(getFieldText(options, "topLeft"), getFieldText(options, "topRight"), Math.round(H * 0.076));
    drawHairlineBar(getFieldText(options, "botLeft"), getFieldText(options, "botRight"), Math.round(H * 0.924));

    // Tilted rounded Polaroid quote card + deckled rice-paper washi tape on opposite corners
    const card = getTapedPolaroidCard(options.aspect);
    const cw = Math.round(W * card.w);
    const ch = Math.round(H * card.h);
    const cx = Math.round(W * (card.x + card.w / 2));
    const cy = Math.round(H * (card.y + card.h / 2));
    const cardR = Math.max(10, Math.round(W * (card.radius ?? 0.024)));
    const photoX = Math.round((card.photo.x - card.x) * W) - cw / 2;
    const photoY = Math.round((card.photo.y - card.y) * H) - ch / 2;
    const photoW = Math.round(W * card.photo.w);
    const photoH = Math.round(H * card.photo.h);
    const photoR = Math.max(6, Math.round(W * (card.photo.radius ?? 0.012)));

    const insetTile = await renderDevelopedTile(photos[1] ?? photos[0], photoW, photoH, env);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(card.angle);

    drawInstantCardSurface(ctx, -cw / 2, -ch / 2, cw, ch, cardR, resolvedTone, W, H);
    drawInstantEmulsionWindow(ctx, insetTile, photoX, photoY, photoW, photoH, photoR, darkPaper);

    // Handwritten quote & signature inside the warm Polaroid chin
    const noteQuote = getFieldText(options, "title");
    const sigLine = getFieldText(options, "subtitle");
    const inkColor = darkPaper ? "#f4efe6" : "#2e2b27";
    const chinTop = photoY + photoH;
    const chinH = ch / 2 - chinTop;

    if (noteQuote) {
      const qSize = Math.round(cw * 0.076);
      ctx.save();
      ctx.fillStyle = inkColor;
      ctx.font = options.titleFont === "handwritten" || options.titleFont === "instrument-italic"
        ? `400 ${qSize}px "Caveat", "Bradley Hand", "Noteworthy", cursive`
        : getTitleFontCss(options.titleFont, Math.round(qSize * 0.72));
      ctx.textBaseline = "alphabetic";
      drawWrappedText(
        ctx,
        noteQuote,
        0,
        chinTop + Math.round(chinH * 0.28),
        cw * 0.84,
        Math.round(qSize * 1.06),
        4,
        "center",
      );
      ctx.restore();
    }

    if (sigLine) {
      const sSize = Math.round(cw * 0.068);
      ctx.save();
      ctx.fillStyle = darkPaper ? "rgba(244, 239, 230, 0.82)" : "rgba(46, 43, 39, 0.82)";
      ctx.textAlign = "right";
      ctx.textBaseline = "alphabetic";
      ctx.font = `400 ${sSize}px "Caveat", "Bradley Hand", "Noteworthy", cursive`;
      ctx.fillText(sigLine, cw / 2 - Math.round(cw * 0.175), ch / 2 - Math.round(chinH * 0.16), cw * 0.56);
      ctx.restore();
    }

    // Two translucent rice-paper washi tape strips holding opposite corners
    const tapeW = Math.round(cw * 0.34);
    const tapeH = Math.round(cw * 0.092);
    drawWashiTape(ctx, -cw * 0.43, -ch * 0.455, tapeW, tapeH, -0.68, 7331);
    drawWashiTape(ctx, cw * 0.43, ch * 0.455, tapeW, tapeH, -0.62, 9157);
    ctx.restore();
    return;
  }

  if (preset.id === "vinyl-sleeve") {
    // 12-inch matte studio vinyl album sleeve centered on soft charcoal backdrop with split diptych & barcode colophon.
    if (neutralBlack) {
      const bgGrad = ctx.createRadialGradient(W * 0.5, H * 0.42, W * 0.08, W * 0.5, H * 0.5, Math.max(W, H) * 0.78);
      bgGrad.addColorStop(0, "#3b3c3f");
      bgGrad.addColorStop(0.55, "#2d2e30");
      bgGrad.addColorStop(1, "#222325");
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, W, H);
      paintPaperMicroTexture(ctx, W, H, true, false);
    }

    const sleeve = getVinylSleeveCard(options.aspect);
    const sx = Math.round(W * sleeve.x);
    const sy = Math.round(H * sleeve.y);
    const sw = Math.round(W * sleeve.w);
    const sh = Math.round(H * sleeve.h);
    const topH = Math.round(sh * sleeve.splitFrac);
    const botH = sh - topH;

    // Two-layer gallery shadow beneath the square album sleeve
    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.48)";
    ctx.shadowBlur = 42;
    ctx.shadowOffsetY = 18;
    ctx.fillStyle = "#18181a";
    ctx.fillRect(sx, sy, sw, sh);
    ctx.restore();

    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.28)";
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 4;
    ctx.fillStyle = "#18181a";
    ctx.fillRect(sx, sy, sw, sh);
    ctx.restore();

    const topTile = await renderDevelopedTile(photos[0], sw, topH, env);
    const botTile = await renderDevelopedTile(photos[1] ?? photos[0], sw, botH, env);

    ctx.save();
    ctx.beginPath();
    ctx.rect(sx, sy, sw, sh);
    ctx.clip();

    ctx.drawImage(topTile, sx, sy, sw, topH);
    ctx.drawImage(botTile, sx, sy + topH, sw, botH);

    // Subtle crisp split seam between upper & lower sleeve plates
    ctx.fillStyle = "rgba(0, 0, 0, 0.34)";
    ctx.fillRect(sx, sy + topH - 1, sw, 2);
    ctx.fillStyle = "rgba(255, 252, 246, 0.16)";
    ctx.fillRect(sx, sy + topH + 1, sw, 1);

    // Subtle sleeve paper sheen along left spine edge
    const spineSheen = ctx.createLinearGradient(sx, 0, sx + Math.round(sw * 0.04), 0);
    spineSheen.addColorStop(0, "rgba(255, 255, 255, 0.12)");
    spineSheen.addColorStop(0.5, "rgba(0, 0, 0, 0.08)");
    spineSheen.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = spineSheen;
    ctx.fillRect(sx, sy, Math.round(sw * 0.04), sh);

    // Adaptive legibility ink sampled from bottom sleeve regions
    const titleLuma = sampleRegionLuminance(botTile, 0.04, 0.04, 0.56, 0.18);
    const colophonLuma = sampleRegionLuminance(botTile, 0.24, 0.72, 0.46, 0.24);
    const titleInk = titleLuma > 0.55 ? "#1c1b19" : "#f5f2eb";
    const titleShadow = titleLuma > 0.55 ? "rgba(255,255,255,0.22)" : "rgba(0,0,0,0.45)";
    const metaInk = colophonLuma > 0.55 ? "rgba(24, 23, 21, 0.88)" : "rgba(248, 245, 238, 0.94)";
    const metaShadow = colophonLuma > 0.55 ? "rgba(255,255,255,0.22)" : "rgba(0,0,0,0.78)";

    const albumTitle = getFieldText(options, "title");
    if (albumTitle) {
      const tSize = Math.round(sw * 0.036);
      ctx.save();
      ctx.fillStyle = titleInk;
      ctx.shadowColor = titleShadow;
      ctx.shadowBlur = 6;
      ctx.textBaseline = "alphabetic";
      ctx.font = `400 ${tSize}px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif`;
      drawTrackedText(
        ctx,
        albumTitle.toUpperCase(),
        sx + Math.round(sw * 0.034),
        sy + topH + Math.round(sh * 0.056),
        Math.round(tSize * 0.22),
        "left",
        sw * 0.66,
      );
      ctx.restore();
    }

    // Crisp white-backed retail sleeve barcode bottom-right
    const barW = Math.round(sw * 0.235);
    const barH = Math.round(sh * 0.145);
    const barX = sx + sw - barW - Math.round(sw * 0.032);
    const barY = sy + sh - barH - Math.round(sh * 0.032);
    drawVinylBarcodeBox(ctx, barX, barY, barW, barH, "049047 026018");

    // Minimalist colophon micro-text & edition catalog left of the barcode (zero third-party label trademarks)
    const colophon = getFieldText(options, "subtitle");
    const catalog = getFieldText(options, "catalog");
    const metaRight = barX - Math.round(sw * 0.024);
    const metaW = Math.round(sw * 0.44);
    if (colophon) {
      const cSize = Math.max(9, Math.round(sw * 0.0135));
      ctx.save();
      ctx.fillStyle = metaInk;
      ctx.shadowColor = metaShadow;
      ctx.shadowBlur = 4;
      ctx.font = `500 ${cSize}px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif`;
      drawWrappedText(ctx, colophon.toUpperCase(), metaRight, barY + Math.round(barH * 0.34), metaW, Math.round(cSize * 1.38), 3, "right");
      ctx.restore();
    }
    if (catalog) {
      const catSize = Math.max(10, Math.round(sw * 0.0155));
      ctx.save();
      ctx.fillStyle = metaInk;
      ctx.shadowColor = metaShadow;
      ctx.shadowBlur = 4;
      ctx.textAlign = "right";
      ctx.font = `600 ${catSize}px ui-monospace, "SF Mono", Menlo, monospace`;
      ctx.fillText(catalog.toUpperCase(), metaRight, barY + barH - Math.round(barH * 0.06), metaW);
      ctx.restore();
    }

    // Crisp matte hairline edge around album sleeve
    ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
    ctx.lineWidth = 1;
    ctx.strokeRect(sx + 0.5, sy + 0.5, sw - 1, sh - 1);
    ctx.restore();
    return;
  }

  if (preset.id === "specimen") {
    const bg = getPaperColor(options.paperTone ?? "ivory");
    const isDark = isDarkPaper(options.paperTone ?? "ivory");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    paintPaperMicroTexture(ctx, W, H, isDark, options.paperTone === "black");

    const fg = isDark ? "#f2efe9" : "#1c1a17";
    const mu = isDark ? "rgba(242,239,233,0.52)" : "rgba(28,26,23,0.52)";

    ctx.save();
    ctx.fillStyle = isDark ? "rgba(255,255,255,0.12)" : "rgba(20,18,15,0.12)";
    for (const py of [H * 0.22, H * 0.5, H * 0.78]) {
      ctx.beginPath();
      ctx.arc(34, py, 10, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    ctx.save();
    ctx.fillStyle = mu;
    ctx.font = '500 13px ui-monospace, "SF Mono", Menlo, monospace';
    if (options.title.trim()) {
      ctx.textAlign = "left";
      ctx.fillText(options.title.trim().toUpperCase(), 84, 72);
    }
    if (options.subtitle?.trim()) {
      ctx.textAlign = "right";
      ctx.fillText(options.subtitle.trim().toUpperCase(), W - 72, 72);
    }
    ctx.restore();

    // 2x2 or 4-plate numbered grid with crisp gallery margins
    const padL = 84;
    const padR = 72;
    const topY = 128;
    const gapX = 28;
    const gapY = 44;
    const cols = 2;
    const rows = 2;
    const cellW = Math.floor((W - padL - padR - gapX) / cols);
    const cellH = Math.floor((H - topY - 136 - gapY) / rows);

    for (let i = 0; i < 4; i++) {
      const photo = photos[i % photos.length];
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = padL + col * (cellW + gapX);
      const y = topY + row * (cellH + gapY);
      const tile = await renderDevelopedTile(photo, cellW, cellH, env);
      drawRecessedPhoto(ctx, tile, x, y, cellW, cellH, 0, isDark);
      ctx.fillStyle = mu;
      ctx.font = '500 13px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.textAlign = "left";
      ctx.fillText(String(i + 1).padStart(2, "0"), x, y - 10);
    }

    drawCreditMark(ctx, W / 2, H - 56, creditsText, mu);
    void fg;
    return;
  }

  if (preset.id === "lookbook") {
    const resolved = options.paperTone ?? preset.defaultTone;
    const isLightPaper = !isDarkPaper(resolved);
    ctx.fillStyle = getPaperColor(resolved);
    ctx.fillRect(0, 0, W, H);
    paintPaperMicroTexture(ctx, W, H, !isLightPaper, resolved === "black");
    const topH = Math.round(H * 0.34);
    const botH = Math.round(H * 0.34);
    const midY = topH;
    const midH = H - topH - botH;

    // Top & bottom full-bleed plates
    const topTile = await renderDevelopedTile(photos[0], W, topH, env);
    const botTile = await renderDevelopedTile(photos[2] ?? photos[0], W, botH, env);
    ctx.drawImage(topTile, 0, 0, W, topH);
    ctx.drawImage(botTile, 0, H - botH, W, botH);

    // Crisp middle editorial band with right-aligned inset photo + left caption column
    const insetW = Math.round(W * 0.48);
    const insetH = Math.round(midH * 0.62);
    const insetX = W - insetW - 64;
    const insetY = midY + Math.round((midH - insetH) / 2);
    const midTile = await renderDevelopedTile(photos[1] ?? photos[0], insetW, insetH, env);
    drawRecessedPhoto(ctx, midTile, insetX, insetY, insetW, insetH, 0, !isLightPaper);

    ctx.save();
    ctx.fillStyle = isLightPaper ? "#191816" : "#f4efe6";
    ctx.textAlign = "left";
    ctx.font = getTitleFontCss(options.titleFont, 42);
    if (options.title.trim()) {
      ctx.fillText(options.title.trim(), 64, insetY + 46, insetX - 96);
    }
    ctx.fillStyle = isLightPaper ? "#6b665d" : "rgba(244,239,230,0.62)";
    ctx.font = '500 20px ui-monospace, "SF Mono", Menlo, monospace';
    const stockSpec = getFilmStock(photos[0].recipe.stock);
    ctx.fillText(`${stockSpec.name.toUpperCase()} · ${stockSpec.iso}`, 64, insetY + insetH - 36, insetX - 88);
    if (options.subtitle?.trim()) {
      ctx.fillText(options.subtitle.trim().toUpperCase(), 64, insetY + insetH - 8, insetX - 88);
    }
    ctx.restore();
    return;
  }

  if (preset.id === "cinema") {
    // True 2.39:1 anamorphic cinema still mounted on selectable gallery paper across any format
    const slot = activeSlots[0];
    const sx = Math.round(W * slot.x);
    const sy = Math.round(H * slot.y);
    const sw = Math.round(W * slot.w);
    const sh = Math.round(H * slot.h);
    const nativeWide = options.aspect === "2.39:1";
    const radius = nativeWide ? 18 : 6;
    const tile = await renderDevelopedTile(photos[0], sw, sh, env);

    if (nativeWide) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(sx, sy, sw, sh, radius);
      ctx.clip();
      ctx.drawImage(tile, sx, sy, sw, sh);
      if (options.title.trim() || creditsText) {
        const scrim = ctx.createLinearGradient(0, sy + sh * 0.52, 0, sy + sh);
        scrim.addColorStop(0, "rgba(12,10,8,0)");
        scrim.addColorStop(1, "rgba(12,10,8,0.68)");
        ctx.fillStyle = scrim;
        ctx.fillRect(sx, sy, sw, sh);
      }
      ctx.restore();
      if (options.title.trim()) {
        drawFrameTitle(ctx, options, H - 64, sw * 0.88, "#fff8e9", env.scale);
      }
      drawCreditMark(ctx, W / 2, H - 24, creditsText, "rgba(243,235,219,0.82)", logoDark);
    } else {
      drawRecessedPhoto(ctx, tile, sx, sy, sw, sh, radius, darkPaper);
      const fg = darkPaper ? "#f4efe6" : "#1d1b18";
      const mu = darkPaper ? "rgba(244,239,230,0.60)" : "#686157";
      const belowY = sy + sh;
      if (options.title.trim()) {
        ctx.save();
        ctx.fillStyle = fg;
        ctx.textAlign = "center";
        ctx.font = getTitleFontCss(options.titleFont, 48);
        ctx.fillText(options.title.trim(), W / 2, belowY + 72, sw);
        ctx.restore();
      }
      if (options.subtitle?.trim()) {
        ctx.save();
        ctx.fillStyle = mu;
        ctx.textAlign = "center";
        ctx.font = '500 19px ui-monospace, "SF Mono", Menlo, monospace';
        ctx.fillText(
          options.subtitle.trim().toUpperCase(),
          W / 2,
          belowY + (options.title.trim() ? 116 : 62),
          sw,
        );
        ctx.restore();
      }
      drawCreditMark(ctx, W / 2, H - 36, creditsText, mu, darkPaper ? logoDark : logoLight);
    }
    return;
  }

  if (preset.id === "glass-mount") {
    // Archival Liquid Glass Mount adapting proportionally across 4:5, 9:16, 3:4, and 1:1
    const bgTile = await renderDevelopedTile(photos[0], W, H, env);
    drawSoftBackdrop(ctx, bgTile, W, H, 0.44, env);

    const slot = activeSlots[0];
    const px = Math.round(W * slot.x);
    const py = Math.round(H * slot.y);
    const pw = Math.round(W * slot.w);
    const ph = Math.round(H * slot.h);
    const imgPadX = Math.round(W * 0.041);
    const imgPadTop = Math.round(H * 0.033);
    const slabPadX = Math.max(24, px - imgPadX);
    const slabPadY = Math.max(28, py - imgPadTop);
    const slabW = Math.min(W - slabPadX * 2, pw + imgPadX * 2);
    const slabH = Math.min(H - slabPadY - 48, ph + imgPadTop * 2 + 58);

    ctx.save();
    ctx.fillStyle = "rgba(255, 255, 255, 0.12)";
    ctx.beginPath();
    ctx.roundRect(slabPadX, slabPadY, slabW, slabH, 34);
    ctx.fill();
    const grad = ctx.createLinearGradient(slabPadX, slabPadY, slabPadX + slabW, slabPadY + slabH);
    grad.addColorStop(0, "rgba(255,255,255,0.62)");
    grad.addColorStop(0.5, "rgba(255,255,255,0.14)");
    grad.addColorStop(1, "rgba(255,255,255,0.48)");
    ctx.strokeStyle = grad;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();

    const tile = await renderDevelopedTile(photos[0], pw, ph, env);
    drawRecessedPhoto(ctx, tile, px, py, pw, ph, 18, true);

    drawFrameTitle(ctx, options, slabPadY + slabH - 36, pw, "rgba(255,253,248,0.92)", env.scale);
    drawCreditMark(ctx, W / 2, H - 28, creditsText, "rgba(255,253,248,0.58)");
    return;
  }

  if (preset.id === "monolith") {
    // Museum recital poster with full 4-sided perimeter typography around centered photo + 3-column footer colophon
    const fg = darkPaper ? "#f2f0eb" : "#121212";
    const muted = darkPaper ? "rgba(242,240,235,0.78)" : "rgba(18,18,18,0.74)";
    const dim = darkPaper ? "rgba(242,240,235,0.58)" : "rgba(18,18,18,0.56)";
    const slot = activeSlots[0];
    const ix = Math.round(W * slot.x);
    const iy = Math.round(H * slot.y);
    const imgW = Math.round(W * slot.w);
    const imgH = Math.round(H * slot.h);
    ctx.drawImage(await renderDevelopedTile(photos[0], imgW, imgH, env), ix, iy, imgW, imgH);

    const hasFields = options.textFields !== undefined && Object.keys(options.textFields).length > 0;
    const topRowText = options.showTitle === false
      ? ""
      : hasFields && "topRow" in (options.textFields ?? {})
        ? getFieldText(options, "topRow")
        : "Nocturne | Prelude | Etude | Reverie";
    const titleText = getFieldText(options, "title");
    const subtitleText = getFieldText(options, "subtitle");
    const leftNoteText = options.showTitle === false
      ? ""
      : hasFields && "leftNote" in (options.textFields ?? {})
        ? getFieldText(options, "leftNote")
        : "Curated  Trouvaille Atelier";
    const rightNoteText = options.showTitle === false
      ? ""
      : hasFields && "rightNote" in (options.textFields ?? {})
        ? getFieldText(options, "rightNote")
        : "Atelier Gallery Hall";
    const colophonText = options.showTitle === false
      ? ""
      : hasFields && "colophon" in (options.textFields ?? {})
        ? getFieldText(options, "colophon")
        : "2026. 11. 18\nWednesday\n8:00 PM\nAtelier Gallery Hall | ADMISSION\nGeneral   20\nPreview   15\nArchive   10 | INQUIRIES\nstudio.archive\nEdition No. 04";

    const scaleH = Math.min(1, H / 1280);
    const gutterW = ix;
    const leftBaselineX = Math.round(gutterW * 0.34);
    const rightBaselineX = ix + imgW + Math.round((W - (ix + imgW)) * 0.34);

    ctx.save();
    // 1. Evenly spaced 4-item header row across the top edge
    if (topRowText) {
      const items = topRowText.split("|").map((s) => s.trim()).filter(Boolean);
      const topFontSize = Math.round(Math.max(13, 18 * scaleH));
      ctx.fillStyle = muted;
      ctx.font = `400 ${topFontSize}px "New York", Georgia, serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      const topY = Math.max(24, Math.round(iy * 0.64));
      if (items.length > 1) {
        const colStep = imgW / items.length;
        items.forEach((item, idx) => {
          ctx.fillText(item, Math.round(ix + colStep * (idx + 0.5)), topY, colStep * 0.9);
        });
      } else {
        ctx.fillText(topRowText, W / 2, topY, imgW);
      }
    }

    // 2. Top-left rotated vertical exhibition title WITH crisp underline accent
    if (titleText) {
      const sideTitleSize = Math.round(Math.max(24, 40 * scaleH));
      const maxVertW = Math.round(imgH * 0.48);
      ctx.save();
      ctx.translate(leftBaselineX, iy + 2);
      ctx.rotate(Math.PI / 2);
      ctx.fillStyle = fg;
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      ctx.font = options.titleFont === "instrument-italic"
        ? `400 ${sideTitleSize}px "New York", Georgia, serif`
        : getTitleFontCss(options.titleFont, sideTitleSize);
      ctx.fillText(titleText, 0, 0, maxVertW);
      const uW = Math.min(maxVertW, ctx.measureText(titleText).width);
      ctx.fillStyle = muted;
      ctx.fillRect(0, 8, Math.round(uW), 1.5);
      ctx.restore();
    }

    // 3. Bottom-left rotated vertical credit anchor flush with photo bottom
    if (leftNoteText) {
      const noteSize = Math.round(Math.max(15, 22 * scaleH));
      ctx.save();
      ctx.translate(leftBaselineX + 6, iy + imgH - 2);
      ctx.rotate(Math.PI / 2);
      ctx.fillStyle = fg;
      ctx.textAlign = "right";
      ctx.textBaseline = "alphabetic";
      ctx.font = `400 ${noteSize}px "New York", Georgia, serif`;
      ctx.fillText(leftNoteText, 0, 0, Math.round(imgH * 0.44));
      ctx.restore();
    }

    // 4. Top-right rotated vertical date & time anchor
    if (subtitleText) {
      const dateSize = Math.round(Math.max(18, 30 * scaleH));
      ctx.save();
      ctx.translate(rightBaselineX, iy + 2);
      ctx.rotate(Math.PI / 2);
      ctx.fillStyle = fg;
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      ctx.font = `400 ${dateSize}px "New York", Georgia, serif`;
      ctx.fillText(subtitleText, 0, 0, Math.round(imgH * 0.48));
      ctx.restore();
    }

    // 5. Bottom-right rotated vertical venue/location anchor flush with photo bottom
    if (rightNoteText) {
      const venueSize = Math.round(Math.max(16, 25 * scaleH));
      ctx.save();
      ctx.translate(rightBaselineX, iy + imgH - 2);
      ctx.rotate(Math.PI / 2);
      ctx.fillStyle = fg;
      ctx.textAlign = "right";
      ctx.textBaseline = "alphabetic";
      ctx.font = `400 ${venueSize}px "New York", Georgia, serif`;
      ctx.fillText(rightNoteText, 0, 0, Math.round(imgH * 0.44));
      ctx.restore();
    }

    // 6. Bottom footer: underlined exhibition title left + structured 3-column metadata colophon right
    const footerTop = iy + imgH;
    const footerH = H - footerTop;
    const footerBaseY = footerTop + Math.round(footerH * 0.25);

    if (titleText) {
      const botTitleSize = Math.round(Math.min(30, Math.max(19, footerH * 0.115)));
      const maxBotTitleW = Math.round(imgW * 0.44);
      ctx.fillStyle = fg;
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      ctx.font = options.titleFont === "instrument-italic"
        ? `400 ${botTitleSize}px "New York", Georgia, serif`
        : getTitleFontCss(options.titleFont, botTitleSize);
      ctx.fillText(titleText, ix, footerBaseY, maxBotTitleW);
      const uW = Math.min(maxBotTitleW, ctx.measureText(titleText).width);
      ctx.fillStyle = muted;
      ctx.fillRect(ix, footerBaseY + 7, Math.round(uW), 1.3);
    }

    if (colophonText) {
      const colBlocks = colophonText.split("|").map((b) => b.trim()).filter(Boolean);
      const colSpecs = [
        { x: Math.round(ix + imgW * 0.49), w: Math.round(imgW * 0.205), underlineHead: false },
        { x: Math.round(ix + imgW * 0.71), w: Math.round(imgW * 0.155), underlineHead: true },
        { x: Math.round(ix + imgW * 0.88), w: Math.round(imgW * 0.125), underlineHead: true },
      ];
      const metaSize = Math.round(Math.min(13.5, Math.max(10, footerH * 0.05)));
      const metaLH = Math.round(metaSize * 1.48);
      const colTopY = footerBaseY - 4;
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";

      colBlocks.slice(0, 3).forEach((block, idx) => {
        const spec = colSpecs[idx];
        const lines = block.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 6);
        if (!lines.length) return;
        if (spec.underlineHead) {
          ctx.fillStyle = fg;
          ctx.font = `500 ${metaSize}px "New York", Georgia, serif`;
          ctx.fillText(lines[0], spec.x, colTopY, spec.w);
          const headW = Math.min(spec.w, ctx.measureText(lines[0]).width + 4);
          ctx.fillStyle = dim;
          ctx.fillRect(spec.x, colTopY + 5, Math.round(headW), 1);
          ctx.fillStyle = dim;
          ctx.font = `400 ${Math.max(9.5, metaSize - 0.5)}px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif`;
          lines.slice(1).forEach((line, li) => {
            ctx.fillText(line, spec.x, colTopY + Math.round(metaLH * 1.4) + li * metaLH, spec.w);
          });
        } else {
          ctx.fillStyle = muted;
          ctx.font = `400 ${metaSize}px "New York", Georgia, serif`;
          lines.forEach((line, li) => {
            const extraGap = li >= 3 ? Math.round(metaLH * 0.45) : 0;
            ctx.fillText(line, spec.x, colTopY + li * metaLH + extraGap, spec.w);
          });
        }
      });
    }
    ctx.restore();

    drawCreditMark(ctx, W / 2, H - 20, creditsText, dim, darkPaper ? logoDark : logoLight);
    return;
  }

  const gap = paper ? 18 : 26;
  const availableHeight = H - (paper ? 385 : 245) - gap * (preset.count - 1);
  const maxWidth = gate ? W - 164 : paper ? 728 : 794;
  const width = cinema ? W - 48 : Math.floor(Math.min(maxWidth, availableHeight * preset.photoRatio / preset.count));
  const height = Math.round(width / preset.photoRatio);
  const left = (W - width) / 2;
  const top = (H - (preset.count * height + (preset.count - 1) * gap)) / 2;

  for (const [index, photo] of photos.slice(0, preset.count).entries()) {
    const y = top + index * (height + gap);
    const tile = await renderDevelopedTile(photo, width, height, env);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(left, y, width, height, paper ? 0 : gate ? 12 : cinema ? 24 : 43);
    ctx.clip();
    ctx.drawImage(tile, left, y, width, height);
    if (cinema) {
      const shadow = ctx.createLinearGradient(0, H * .46, 0, y + height);
      shadow.addColorStop(0, "#100d0900");
      shadow.addColorStop(1, "#100d09ad");
      ctx.fillStyle = shadow;
      ctx.fillRect(left, y, width, height);
    }
    ctx.restore();

    if (preset.id === "sequence") {
      ctx.fillStyle = "#ede2cb";
      ctx.font = "italic 28px Georgia, serif";
      ctx.textAlign = index % 2 ? "left" : "right";
      ctx.fillText(String(index + 1).padStart(2, "0"), index % 2 ? W - left + 26 : left - 26, y + height - 10);
    }
  }

  if (gate) {
    ctx.beginPath();
    ctx.roundRect(left - 11, top - 11, width + 22, height + 22, 17);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = "#c1a47872";
    ctx.stroke();
    ctx.fillStyle = "#e9b677";
    ctx.fillRect(left, top - 28, 42, 2);
    ctx.fillRect(left + width - 42, top + height + 26, 42, 2);
    ctx.textAlign = "right";
    ctx.font = "500 19px ui-monospace, Menlo, monospace";
    ctx.fillText(String(photos[0].frameNumber ?? 1).padStart(2, "0"), left + width, top - 23);
  }

  drawFrameTitle(ctx, options, cinema ? H - 82 : top * .62, width, cinema ? "#fff8e9" : paper ? "#26211b" : "#fff8e9", env.scale);
  drawCreditMark(ctx, W / 2, cinema ? H - 46 : H - top * .44, creditsText, cinema ? "#f3ebdb" : paper ? "#4c463e" : "#f3ebdb");
}

function rotateSourceToCanvasCCW(
  source: HTMLImageElement | HTMLCanvasElement,
  degreesCCW: 90 | 270,
): HTMLCanvasElement {
  const w = source instanceof HTMLImageElement ? (source.naturalWidth || source.width) : source.width;
  const h = source instanceof HTMLImageElement ? (source.naturalHeight || source.height) : source.height;
  const out = document.createElement("canvas");
  out.width = Math.max(1, h);
  out.height = Math.max(1, w);
  const ctx = getCanvas2DContext(out, { preferP3: true });
  if (!ctx) return out;
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((-degreesCCW * Math.PI) / 180);
  ctx.drawImage(source, -w / 2, -h / 2, w, h);
  return out;
}

function rotateCanvasCCW(source: HTMLCanvasElement, degreesCCW: 90 | 270): HTMLCanvasElement {
  return rotateSourceToCanvasCCW(source, degreesCCW);
}

export async function renderComposedPieceToCanvas(
  canvas: HTMLCanvasElement,
  options: ComposeRenderOptions,
  env?: Partial<RenderEnv>,
): Promise<{ width: number; height: number }> {
  // 1440px Standard (scale = 4/3) / 3240px 3K Pro highResExport (scale = 3) over 1080 logical canvas
  const scale = env?.scale ?? (options.highRes ? 3 : 4 / 3);
  const renderEnv: RenderEnv = {
    ...env,
    scale,
    photoOffsets: env?.photoOffsets ?? options.photoOffsets,
  };
  const { layout, aspect, title, titleFont, logoDark, logoLight } = options;
  const framePreset = getCameraFramePreset(layout);
  let photos = options.photos;
  const primary = photos[0];
  if (!primary) return { width: 0, height: 0 };
  const bounds = getPresetPhotoBounds(layout);
  if (photos.length < bounds.min) {
    return { width: 0, height: 0 };
  }

  // Lossless canvas rotation for single-slot landscape captures (eliminates double-JPEG re-compression!)
  const landscapeRot: 90 | 270 | 0 =
    framePreset?.count === 1
    && primary.mediaType !== "video"
    && (primary.captureRotation === 90 || primary.captureRotation === 270)
      ? primary.captureRotation
      : 0;
  const ownedTempCanvases: HTMLCanvasElement[] = [];
  if (landscapeRot !== 0) {
    const inverseRot: 90 | 270 = landscapeRot === 90 ? 270 : 90;
    const [img, maskImg] = await Promise.all([
      loadImage(primary.originalDataUrl, renderEnv.imageCache).catch(() => undefined),
      loadSubjectMaskImage(primary.subjectMaskDataUrl),
    ]);
    if (img) {
      const rotImg = rotateSourceToCanvasCCW(img, inverseRot);
      ownedTempCanvases.push(rotImg);
      renderEnv.preRotatedSources = new Map(renderEnv.preRotatedSources);
      renderEnv.preRotatedSources.set(primary.id, rotImg);
    }
    if (maskImg) {
      const rotMask = rotateSourceToCanvasCCW(maskImg, inverseRot);
      ownedTempCanvases.push(rotMask);
      renderEnv.preRotatedMasks = new Map(renderEnv.preRotatedMasks);
      renderEnv.preRotatedMasks.set(primary.id, rotMask);
    }
  }
  const effectiveTitle = options.showTitle === false ? "" : title.trim();
  const effectiveSubtitle = options.showTitle === false ? "" : (options.subtitle?.trim() ?? "");
  const effectiveTextFields = options.showTitle === false ? {} : (options.textFields ?? {});
  const effectiveAspect = framePreset?.fixedAspect ? framePreset.aspect : aspect;
  const activeOptions: ComposeRenderOptions = {
    ...options,
    photos,
    aspect: effectiveAspect,
    title: effectiveTitle,
    subtitle: effectiveSubtitle,
    textFields: effectiveTextFields,
  };

  // Even-pixel H.264 alignment so VideoToolbox YUV420p never rejects odd dimensions
  const logicalW = 1080;
  const logicalH = alignEvenDimension(logicalW / getPosterRatio(effectiveAspect));
  const outW = alignEvenDimension(logicalW * scale);
  const outH = alignEvenDimension(logicalH * scale);

  const drawTarget = landscapeRot !== 0 ? document.createElement("canvas") : canvas;
  if (drawTarget !== canvas) ownedTempCanvases.push(drawTarget);
  const releaseTempCanvases = () => {
    for (const c of ownedTempCanvases) {
      c.width = 0;
      c.height = 0;
    }
    ownedTempCanvases.length = 0;
  };
  if (drawTarget.width !== outW) drawTarget.width = outW;
  if (drawTarget.height !== outH) drawTarget.height = outH;
  const ctx = getCanvas2DContext(drawTarget, { preferP3: true });
  if (!ctx) {
    releaseTempCanvases();
    return { width: 0, height: 0 };
  }
  try {

  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.filter = "none";
  ctx.shadowBlur = 0;
  ctx.shadowColor = "transparent";
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;

  const { width: W, height: H } = canvasSize(ctx, scale);
  ctx.clearRect(0, 0, W, H);

  const presetName = getRecipeLookName(primary.recipe).toUpperCase();
  const presetCredit = primary.recipe.base === "original" ? presetName : `SHOT ON ${presetName}`;
  const cleanHandle = options.authorHandle?.trim().replace(/^@/, "");
  const creditsText = options.showCredits === false
    ? ""
    : [
        presetCredit,
        primary.parentRecipe && `REMIX OF ${primary.parentRecipe.title} BY @${primary.parentRecipe.authorHandle}`,
        cleanHandle ? `@${cleanHandle.toUpperCase()}` : undefined,
        "TROUVAILLE",
      ].filter(Boolean).join("  ·  ");
  const titleFontCss = getTitleFontCss(titleFont, layout === "diptych" ? 64 : 84);
  const legacyTone: TemplatePaperTone = options.paperTone ?? "ivory";
  const legacyDark = isDarkPaper(legacyTone);

  if (framePreset) {
    await drawFramePreset(ctx, framePreset, activeOptions, creditsText, renderEnv);
  } else if (layout === "poster") {
    ctx.fillStyle = getPaperColor(legacyTone);
    ctx.fillRect(0, 0, W, H);
    paintPaperMicroTexture(ctx, W, H, legacyDark, legacyTone === "black");
    const margin = 38;
    const frameWidth = W - margin * 2;
    const frameHeight = H - 265;
    const tile = await renderDevelopedTile(primary, frameWidth, frameHeight, renderEnv);
    ctx.drawImage(tile, margin, margin, frameWidth, frameHeight);

    if (effectiveTitle) {
      ctx.fillStyle = legacyDark ? "#f4efe6" : "#22201b";
      ctx.textAlign = "center";
      ctx.font = titleFontCss;
      ctx.fillText(effectiveTitle, W / 2, H - 154, W * .86);
    }

    drawCreditMark(
      ctx,
      W / 2,
      H - 72,
      creditsText,
      legacyDark ? "rgba(244, 239, 230, 0.62)" : "rgba(31, 29, 24, 0.68)",
      legacyDark ? logoDark : logoLight,
    );
  } else if (layout === "strip") {
    ctx.fillStyle = "#0e0e0f";
    ctx.fillRect(0, 0, W, H);

    // 35mm sprocket holes left & right
    ctx.fillStyle = "rgba(246, 245, 242, 0.78)";
    for (let y = 32; y < H - 40; y += 54) {
      ctx.beginPath();
      ctx.roundRect(30, y, 22, 30, 5);
      ctx.roundRect(W - 52, y, 22, 30, 5);
      ctx.fill();
    }

    const frames = photos.slice(0, 3);
    const slotW = W - 180;
    const footerH = 120;
    const slotH = Math.floor((H - footerH - 96 - 32) / 3);

    for (let i = 0; i < 3; i++) {
      const y = 48 + i * (slotH + 16);
      const tile = await renderDevelopedTile(frames[i], slotW, slotH, renderEnv);
      ctx.drawImage(tile, 90, y, slotW, slotH);

      ctx.fillStyle = "rgba(246, 245, 242, 0.45)";
      ctx.font = '600 16px ui-monospace, Menlo, monospace';
      ctx.textAlign = "left";
      ctx.fillText(String(i + 1).padStart(2, "0"), 64, y + 22);
    }

    drawCreditMark(
      ctx,
      W / 2,
      H - 52,
      creditsText,
      "rgba(246, 245, 242, 0.65)",
      logoDark,
    );
  } else if (layout === "diptych") {
    ctx.fillStyle = getPaperColor(legacyTone);
    ctx.fillRect(0, 0, W, H);
    paintPaperMicroTexture(ctx, W, H, legacyDark, legacyTone === "black");

    const frameA = photos[0];
    const frameB = photos[1];
    const padX = 54;
    const gap = 22;
    const imgW = Math.floor((W - padX * 2 - gap) / 2);
    const imgH = H - 320;

    const tileA = await renderDevelopedTile(frameA, imgW, imgH, renderEnv);
    const tileB = await renderDevelopedTile(frameB, imgW, imgH, renderEnv);
    ctx.drawImage(tileA, padX, 74, imgW, imgH);
    ctx.drawImage(tileB, padX + imgW + gap, 74, imgW, imgH);

    if (effectiveTitle) {
      ctx.fillStyle = legacyDark ? "#f4efe6" : "#0b0b0c";
      ctx.textAlign = "center";
      ctx.font = titleFontCss;
      ctx.fillText(effectiveTitle, W / 2, H - 142, W * .86);
    }

    drawCreditMark(
      ctx,
      W / 2,
      H - 68,
      creditsText,
      legacyDark ? "rgba(244, 239, 230, 0.62)" : "rgba(11, 11, 12, 0.62)",
      legacyDark ? logoDark : logoLight,
    );
  } else {
    // Contact Sheet
    ctx.fillStyle = "#0b0b0c";
    ctx.fillRect(0, 0, W, H);

    if (effectiveTitle) {
      ctx.fillStyle = "rgba(246, 245, 242, 0.86)";
      ctx.textAlign = "left";
      ctx.font = titleFontCss;
      ctx.fillText(effectiveTitle, 60, 118, W * .75);
    }

    ctx.fillStyle = "rgba(246, 245, 242, 0.5)";
    ctx.font = '600 18px ui-monospace, Menlo, monospace';
    ctx.textAlign = "right";
    ctx.fillText(`${photos.length} / 24`, W - 60, 116);

    const cols = 4;
    const rows = Math.min(6, Math.ceil(Math.max(1, photos.length) / cols));
    const gridTop = 166;
    const gridBottom = H - 130;
    const padX = 56;
    const gapX = 18;
    const gapY = 26;
    const cellW = Math.floor((W - padX * 2 - gapX * (cols - 1)) / cols);
    const cellH = Math.min(
      Math.floor(cellW * 1.28),
      Math.floor((gridBottom - gridTop - gapY * (rows - 1)) / Math.max(1, rows)),
    );

    const items = photos.slice(0, 24);
    for (let idx = 0; idx < items.length; idx++) {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const x = padX + col * (cellW + gapX);
      const y = gridTop + row * (cellH + gapY);

      ctx.fillStyle = "rgba(246, 245, 242, 0.45)";
      ctx.font = '600 14px ui-monospace, Menlo, monospace';
      ctx.textAlign = "left";
      ctx.fillText(String(idx + 1).padStart(2, "0"), x, y - 6);

      const tile = await renderDevelopedTile(items[idx], cellW, cellH, renderEnv);
      ctx.drawImage(tile, x, y, cellW, cellH);
    }

    drawCreditMark(
      ctx,
      W / 2,
      H - 52,
      creditsText,
      "rgba(246, 245, 242, 0.68)",
      logoDark,
    );
  }

  // Persist lazily initialized caches back onto caller's env object for subsequent ticks
  if (env) {
    if (renderEnv.softBackdropCanvas) env.softBackdropCanvas = renderEnv.softBackdropCanvas;
    if (renderEnv.viewfinderMaskCache) env.viewfinderMaskCache = renderEnv.viewfinderMaskCache;
    if (renderEnv.viewfinderPhotoLayer) env.viewfinderPhotoLayer = renderEnv.viewfinderPhotoLayer;
    if (renderEnv.knockoutMatCache) env.knockoutMatCache = renderEnv.knockoutMatCache;
    if (renderEnv.gradedVideoFrames) env.gradedVideoFrames = renderEnv.gradedVideoFrames;
  }

  if (landscapeRot !== 0) {
    const rotated = rotateCanvasCCW(drawTarget, landscapeRot);
    ownedTempCanvases.push(rotated);
    const rotW = alignEvenDimension(rotated.width);
    const rotH = alignEvenDimension(rotated.height);
    if (canvas.width !== rotW) canvas.width = rotW;
    if (canvas.height !== rotH) canvas.height = rotH;
    const outCtx = getCanvas2DContext(canvas, { preferP3: true });
    if (outCtx) {
      outCtx.setTransform(1, 0, 0, 1, 0, 0);
      outCtx.clearRect(0, 0, rotW, rotH);
      outCtx.drawImage(rotated, 0, 0, rotW, rotH);
    }
    return { width: rotW, height: rotH };
  }

  return { width: outW, height: outH };
  } finally {
    releaseTempCanvases();
  }
}

export async function renderComposedPieceToDataUrl(
  options: ComposeRenderOptions,
): Promise<string> {
  const canvas = document.createElement("canvas");
  try {
    const { width, height } = await renderComposedPieceToCanvas(canvas, options);
    if (!width || !height) return "";
    return canvas.toDataURL("image/jpeg", options.highRes ? 0.97 : 0.94);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}
