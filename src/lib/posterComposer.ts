import type {
  ComposeLayout,
  PhotoCropOffset,
  PosterAspect,
  PosterTitleFont,
  RollPhotoItem,
  TemplatePaperTone,
} from "@/types";
import { formatFilmDateStamp, loadSubjectMaskImage, renderFilmFrameToCanvas } from "./filmEngine";
import { getFilmStock } from "./filmStocks";
import { getRecipeLookName } from "./cameraLooks";
import {
  getCameraFramePreset,
  getComposedSlotRects,
  getFilmDiaryCardRect,
  getInstantCardRect,
  getPaperHex,
  getPinboardCardRects,
  getPolaroidStackFrontCard,
  getPosterRatio,
  getSpecimenCardRect,
  getSwatchCardRect,
  isDarkPaper,
} from "./framePresets";
import { extractPhotoPalette, extractPhotoSwatches } from "./colorExtract";

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

interface RenderEnv {
  scale: number;
  photoOffsets?: Record<string, PhotoCropOffset>;
}

const TILE_CACHE_MAX = 36;
const tileCache = new Map<string, HTMLCanvasElement>();
let lightPaperPatternCanvas: HTMLCanvasElement | undefined;
let darkPaperPatternCanvas: HTMLCanvasElement | undefined;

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
) {
  const blurCanvas = document.createElement("canvas");
  blurCanvas.width = 48;
  blurCanvas.height = Math.max(32, Math.round((48 * H) / Math.max(1, W)));
  const bctx = blurCanvas.getContext("2d");
  if (bctx) {
    bctx.imageSmoothingEnabled = true;
    bctx.imageSmoothingQuality = "high";
    bctx.drawImage(tile, 0, 0, blurCanvas.width, blurCanvas.height);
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
  const cacheKey = `${photo.id}|${photo.subjectMaskDataUrl ? "m1" : "m0"}|${targetW}x${targetH}|${JSON.stringify(offset ?? null)}|${JSON.stringify(photo.recipe)}`;
  const hit = tileCache.get(cacheKey);
  if (hit) {
    tileCache.delete(cacheKey);
    tileCache.set(cacheKey, hit);
    return hit;
  }

  const canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = targetH;
  const [img, loadedMask] = await Promise.all([
    loadImage(photo.originalDataUrl),
    loadSubjectMaskImage(photo.subjectMaskDataUrl),
  ]);
  let source: HTMLImageElement | HTMLCanvasElement = img;
  let maskSource: HTMLImageElement | HTMLCanvasElement | undefined = loadedMask;
  if (offset && (offset.x !== 0 || offset.y !== 0 || offset.zoom > 1.01)) {
    const srcW = img.naturalWidth || width;
    const srcH = img.naturalHeight || height;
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
    const cctx = cropped.getContext("2d");
    if (cctx) {
      cctx.drawImage(img, sx, sy, cropW, cropH, 0, 0, cropped.width, cropped.height);
      source = cropped;
    }
    if (loadedMask && loadedMask.naturalWidth > 0 && loadedMask.naturalHeight > 0) {
      const mCropped = document.createElement("canvas");
      mCropped.width = Math.max(32, Math.round(canvas.width * 0.25));
      mCropped.height = Math.max(32, Math.round(canvas.height * 0.25));
      const mctx = mCropped.getContext("2d");
      if (mctx) {
        mctx.drawImage(
          loadedMask,
          (sx / srcW) * loadedMask.naturalWidth,
          (sy / srcH) * loadedMask.naturalHeight,
          (cropW / srcW) * loadedMask.naturalWidth,
          (cropH / srcH) * loadedMask.naturalHeight,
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
    dateText: formatFilmDateStamp(photo.createdAt, photo.recipe.dateStyle),
    subjectMask: maskSource,
  });
  tileCache.set(cacheKey, canvas);
  if (tileCache.size > TILE_CACHE_MAX) {
    const oldest = tileCache.keys().next().value;
    if (oldest) tileCache.delete(oldest);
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
  const trimmed = text.trim();
  if (!trimmed) return 0;
  ctx.textAlign = align;
  const paragraphs = trimmed.split(/\r?\n/);
  const lines: string[] = [];
  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push("");
      continue;
    }
    let current = words[0];
    for (let i = 1; i < words.length; i++) {
      const test = `${current} ${words[i]}`;
      if (ctx.measureText(test).width <= maxWidth) {
        current = test;
      } else {
        lines.push(current);
        current = words[i];
        if (lines.length >= maxLines) break;
      }
    }
    if (lines.length < maxLines) lines.push(current);
    if (lines.length >= maxLines) break;
  }
  const visible = lines.slice(0, maxLines);
  for (let i = 0; i < visible.length; i++) {
    ctx.fillText(visible[i], x, y + i * lineHeight, maxWidth);
  }
  return visible.length;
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
  // Asymmetric editorial story column: vertical rotated serif margin on the left, 3 stacked frames on the right
  const { width: W, height: H } = canvasSize(ctx, env.scale);
  const slots = getComposedSlotRects("monograph", options.aspect);
  const firstSlot = slots[0];
  const lastSlot = slots[slots.length - 1];
  const leftMargin = Math.round(W * firstSlot.x);
  const startY = Math.round(H * firstSlot.y);
  const totalH = Math.round(H * (lastSlot.y + lastSlot.h - firstSlot.y));

  const fg = dark ? "#f4efe6" : "#26211b";
  const muted = dark ? "rgba(244,239,230,0.64)" : "#6e6454";
  const rule = dark ? "rgba(244,239,230,0.22)" : "rgba(38, 33, 27, 0.18)";
  const accent = dark ? "rgba(244,239,230,0.68)" : "rgba(130, 134, 142, 0.72)";
  const creditColor = dark ? "rgba(244,239,230,0.60)" : "#4c463e";

  for (const [index, slot] of slots.entries()) {
    const photo = options.photos[index] ?? options.photos[options.photos.length - 1];
    const x = Math.round(W * slot.x);
    const y = Math.round(H * slot.y);
    const w = Math.round(W * slot.w);
    const h = Math.round(H * slot.h);
    const tile = await renderDevelopedTile(photo, w, h, env);
    ctx.drawImage(tile, x, y, w, h);
    ctx.fillStyle = muted;
    ctx.font = "500 20px ui-monospace, Menlo, monospace";
    ctx.textAlign = "right";
    ctx.fillText(String(index + 1).padStart(2, "0"), x - 16, y + 24);
  }

  // Fine vertical register rule in left editorial gutter
  ctx.fillStyle = rule;
  ctx.fillRect(leftMargin - 52, startY, 1.5, totalH);
  ctx.fillStyle = accent;
  ctx.fillRect(leftMargin - 53, startY, 3.5, 44);

  if (options.title.trim()) {
    ctx.save();
    ctx.translate(98, startY + totalH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillStyle = fg;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = getTitleFontCss(options.titleFont, 58);
    ctx.fillText(options.title.trim(), 0, 0, totalH * 0.85);
    ctx.restore();
  }

  drawCreditMark(ctx, W / 2, H - Math.min(82, Math.round(H * 0.045)), creditsText, creditColor);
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
  const activeSlots = getComposedSlotRects(preset.id, options.aspect);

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

  if (preset.id === "sprocket-135" || preset.id === "over-sprocket" || preset.id === "half-sprocket") {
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
    } else if (preset.id === "half-sprocket") {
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
    } else {
      // Authentic 36x24mm (3:2) 35mm film strip mounted across user-selected paper (seamless black on Black)
      const slot = activeSlots[0];
      const sx = Math.round(W * slot.x);
      const sy = Math.round(H * slot.y);
      const sw = Math.round(W * slot.w);
      const sh = Math.round(H * slot.h);
      topHoleY = Math.max(38, sy - holeH - 24);
      botHoleY = Math.min(H - holeH - 38, sy + sh + 24);
      const stripTop = Math.max(0, topHoleY - 46);
      const stripBot = Math.min(H, botHoleY + holeH + 54);

      if (!neutralBlack) {
        ctx.save();
        ctx.shadowColor = darkPaper ? "rgba(0,0,0,0.42)" : "rgba(24,20,14,0.22)";
        ctx.shadowBlur = 26;
        ctx.shadowOffsetY = 10;
        ctx.fillStyle = "#0a0a0b";
        ctx.fillRect(0, stripTop, W, stripBot - stripTop);
        ctx.restore();
        titleColor = darkPaper ? "#f4efe6" : "#201e19";
        creditColor = darkPaper ? "rgba(244,240,232,0.62)" : "#5e574d";
      } else {
        ctx.fillStyle = pureBlack ? "#000000" : "#0a0a0b";
        ctx.fillRect(0, 0, W, H);
      }

      const tile = await renderDevelopedTile(photos[0], sw, sh, env);
      drawRecessedPhoto(ctx, tile, sx, sy, sw, sh, 8, true);
      dxY = Math.min(stripBot - 16, botHoleY + holeH + 36);
      barcodeY = Math.max(stripTop + 14, topHoleY - 28);
      titleY = Math.min(H - 64, stripBot + 76);
    }

    // Physical 35mm KS-1870 sprocket perforations along top & bottom film tracks
    const cols = 8;
    const step = (W - W * 0.14) / cols;
    const holeFill = preset.id === "sprocket-135" && !neutralBlack ? getPaperColor(resolvedTone) : "#050506";
    for (let i = 0; i < cols; i++) {
      const hx = Math.round(W * 0.07 + i * step + (step - holeW) / 2);
      for (const hy of [topHoleY, botHoleY]) {
        ctx.save();
        ctx.fillStyle = holeFill;
        ctx.beginPath();
        ctx.roundRect(hx, hy, holeW, holeH, 8);
        ctx.fill();
        ctx.strokeStyle = preset.id === "sprocket-135" && paper ? "rgba(0,0,0,0.16)" : "rgba(255,255,255,0.16)";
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
    drawCreditMark(ctx, W / 2, preset.id === "over-sprocket" ? H - 18 : H - 30, creditsText, creditColor, paper && preset.id === "sprocket-135" ? logoLight : logoDark);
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
      const p = photos[i] ?? photos[photos.length - 1];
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
    // Darkroom 3x2 35mm contact sheet adapting cleanly across 4:5, 3:4, 1:1, and 9:16
    const stockSpec = getFilmStock(photos[0].recipe.stock);
    ctx.fillStyle = "#080809";
    ctx.fillRect(0, 0, W, H);

    const firstSlot = activeSlots[0];
    const startX = Math.round(W * firstSlot.x);
    const cellW = Math.round(W * firstSlot.w);
    const cellH = Math.round(H * firstSlot.h);
    const gapX = Math.round(W * (activeSlots[1].x - (firstSlot.x + firstSlot.w)));
    const gridW = cellW * 2 + gapX;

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

    const holeW = Math.max(18, Math.round(gridW * 0.03));
    const holeH = Math.max(10, Math.round(holeW * 0.56));
    const drawMicroSprocketRow = (y: number) => {
      const cols = 12;
      const step = gridW / cols;
      ctx.save();
      ctx.fillStyle = "#1a1a1d";
      for (let i = 0; i < cols; i++) {
        const hx = Math.round(startX + i * step + (step - holeW) / 2);
        ctx.beginPath();
        ctx.roundRect(hx, y, holeW, holeH, 4);
        ctx.fill();
      }
      ctx.restore();
    };

    for (let row = 0; row < 3; row++) {
      const rowSlot0 = activeSlots[row * 2];
      const sy = Math.round(H * rowSlot0.y);
      drawMicroSprocketRow(sy - holeH - 10);
      for (let col = 0; col < 2; col++) {
        const idx = row * 2 + col;
        const slot = activeSlots[idx];
        const sx = Math.round(W * slot.x);
        const p = photos[idx] ?? photos[photos.length - 1];
        const tile = await renderDevelopedTile(p, cellW, cellH, env);
        drawRecessedPhoto(ctx, tile, sx, sy, cellW, cellH, 3, true);

        ctx.save();
        ctx.fillStyle = "rgba(236,168,86,0.84)";
        ctx.font = '600 18px ui-monospace, "SF Mono", Menlo, monospace';
        ctx.textAlign = "left";
        const frameNum = `${String(p.frameNumber ?? idx + 1).padStart(2, "0")}A`;
        ctx.fillText(frameNum, sx + 4, sy + cellH + 24);
        if (col === 1) {
          ctx.textAlign = "right";
          ctx.fillStyle = "rgba(236,168,86,0.68)";
          ctx.fillText(`${stockSpec.name.toUpperCase()} ${stockSpec.iso}`, sx + cellW - 4, sy + cellH + 24);
        }
        ctx.restore();

        if (idx === 0) {
          ctx.save();
          ctx.translate(sx + cellW / 2, sy + cellH / 2);
          ctx.rotate(-0.035);
          ctx.strokeStyle = "rgba(226, 68, 52, 0.90)";
          ctx.lineWidth = 5;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.ellipse(0, 0, cellW * 0.535, cellH * 0.56, 0, -0.25, Math.PI * 1.94);
          ctx.stroke();
          ctx.strokeStyle = "rgba(226, 68, 52, 0.45)";
          ctx.lineWidth = 2.8;
          ctx.beginPath();
          ctx.ellipse(3, -2, cellW * 0.525, cellH * 0.545, 0.02, 0.1, Math.PI * 2.15);
          ctx.stroke();
          ctx.restore();
        }
      }
    }
    const lastRowY = Math.round(H * activeSlots[4].y);
    drawMicroSprocketRow(lastRowY + cellH + 34);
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
    ctx.fillText(`EASTMAN ${stockSpec.name.toUpperCase()} ${stockSpec.iso}`, W / 2, 42);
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
      ctx.filter = "blur(48px) saturate(0.85)";
      ctx.drawImage(bgTile, -48, -48, W + 96, H + 96);
      ctx.restore();
      paintPaperMicroTexture(ctx, W, H, false);
    } else {
      ctx.save();
      ctx.filter = "blur(40px) brightness(0.42) saturate(1.12)";
      ctx.drawImage(bgTile, -48, -48, W + 96, H + 96);
      ctx.restore();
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
    // Ground-glass optical rangefinder frame adapting cleanly across 3:2, 4:5, 1:1, and 9:16
    ctx.fillStyle = "#101312";
    ctx.fillRect(0, 0, W, H);
    const slot = activeSlots[0];
    const px = Math.round(W * slot.x);
    const py = Math.round(H * slot.y);
    const pw = Math.round(W * slot.w);
    const ph = Math.round(H * slot.h);
    const fullTile = await renderDevelopedTile(photos[0], W, H, env);
    ctx.save();
    ctx.filter = "blur(14px) brightness(0.36) saturate(0.9)";
    ctx.drawImage(fullTile, -16, -16, W + 32, H + 32);
    ctx.restore();

    const innerTile = await renderDevelopedTile(photos[0], pw, ph, env);
    drawRecessedPhoto(ctx, innerTile, px, py, pw, ph, 22, true);

    // Warm amber optical AF corner brackets + center split-image matte patch
    const bx = px + Math.round(pw * 0.24);
    const by = py + Math.round(ph * 0.22);
    const bw = Math.round(pw * 0.52);
    const bh = Math.round(ph * 0.56);
    const arm = Math.round(Math.min(bw, bh) * 0.2);
    ctx.save();
    ctx.shadowColor = "rgba(232, 186, 86, 0.55)";
    ctx.shadowBlur = 10;
    ctx.strokeStyle = "rgba(238, 198, 96, 0.88)";
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    const corners: [number, number, number, number][] = [
      [bx, by, 1, 1],
      [bx + bw, by, -1, 1],
      [bx, by + bh, 1, -1],
      [bx + bw, by + bh, -1, -1],
    ];
    for (const [cx, cy, sx, sy] of corners) {
      ctx.beginPath();
      ctx.moveTo(cx + sx * arm, cy);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx, cy + sy * arm);
      ctx.stroke();
    }
    const midX = px + pw / 2;
    const midY = py + ph / 2;
    ctx.fillStyle = "rgba(238, 198, 96, 0.68)";
    ctx.beginPath();
    ctx.roundRect(midX - 20, midY - 12, 40, 24, 3);
    ctx.fill();
    ctx.restore();

    if (options.title.trim()) {
      drawFrameTitle(ctx, options, Math.min(H - 54, py + ph + 62), pw, "rgba(244,240,232,0.9)", env.scale);
    }
    drawCreditMark(ctx, W / 2, H - 24, creditsText, "rgba(244,240,232,0.52)", logoDark);
    return;
  }

  if (preset.id === "medium-67") {
    // 120 Medium Format 6x7 Negative Rebate (notched darkroom edge, dynamic Trouvaille stock, zero third-party logos)
    ctx.fillStyle = "#060607";
    ctx.fillRect(0, 0, W, H);
    const slot = activeSlots[0];
    const px = Math.round(W * slot.x);
    const py = Math.round(H * slot.y);
    const pw = Math.round(W * slot.w);
    const ph = Math.round(H * slot.h);
    const tile = await renderDevelopedTile(photos[0], pw, ph, env);
    drawRecessedPhoto(ctx, tile, px, py, pw, ph, 10, true);

    // Subtle organic hand-filed negative carrier side notches
    ctx.save();
    ctx.fillStyle = "#060607";
    ctx.beginPath();
    ctx.arc(px, py + ph * 0.28, 5, 0, Math.PI * 2);
    ctx.arc(px + pw, py + ph * 0.72, 5, 0, Math.PI * 2);
    ctx.fill();

    // Subtle optical center micro-reticle
    ctx.strokeStyle = "rgba(255,255,255,0.45)";
    ctx.lineWidth = 1.4;
    ctx.strokeRect(px + pw / 2 - 9, py + ph / 2 - 9, 18, 18);

    const stockSpec = getFilmStock(photos[0].recipe.stock);
    const rebateColor = "rgba(232, 166, 98, 0.88)";
    ctx.fillStyle = rebateColor;
    ctx.font = '600 18px ui-monospace, "SF Mono", Menlo, monospace';
    ctx.textAlign = "left";
    ctx.fillText(`${stockSpec.name.toUpperCase()} ${stockSpec.iso}`, px + 14, py - 24);
    ctx.textAlign = "center";
    ctx.fillText(String(photos[0].frameNumber ?? 12).padStart(2, "0"), W / 2, py - 24);
    ctx.textAlign = "right";
    ctx.fillText("120 · 6×7", px + pw - 14, py - 24);

    // Bottom exposure meter scale ticks
    const meterY = py + ph + 32;
    ctx.strokeStyle = "rgba(244, 240, 232, 0.44)";
    ctx.lineWidth = 1.5;
    for (let i = -6; i <= 6; i++) {
      const tx = W / 2 + i * 24;
      const th = i % 3 === 0 ? 12 : 6;
      ctx.beginPath();
      ctx.moveTo(tx, meterY - th / 2);
      ctx.lineTo(tx, meterY + th / 2);
      ctx.stroke();
    }
    if (options.subtitle?.trim()) {
      ctx.fillStyle = "rgba(244, 240, 232, 0.72)";
      ctx.font = '500 15px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.textAlign = "center";
      ctx.fillText(options.subtitle.trim().toUpperCase(), W / 2, meterY + 34, pw);
    }
    if (options.title.trim()) {
      ctx.fillStyle = "rgba(244, 240, 232, 0.9)";
      ctx.font = getTitleFontCss(options.titleFont, 34);
      ctx.textAlign = "center";
      ctx.fillText(options.title.trim(), W / 2, Math.min(H - 36, meterY + 62), pw);
    }
    ctx.restore();
    drawCreditMark(ctx, W / 2, H - 18, creditsText, "rgba(244,240,232,0.5)", logoDark);
    return;
  }

  if (preset.id === "super-8") {
    // Super 8 / 16mm Organic Rounded Gate with Glowing Metallic Left Registration Sprocket
    ctx.fillStyle = "#080809";
    ctx.fillRect(0, 0, W, H);
    const slot = activeSlots[0];
    const px = Math.round(W * slot.x);
    const py = Math.round(H * slot.y);
    const pw = Math.round(W * slot.w);
    const ph = Math.round(H * slot.h);
    const tile = await renderDevelopedTile(photos[0], pw, ph, env);
    drawRecessedPhoto(ctx, tile, px, py, pw, ph, 30, true);

    // Clipped Super-8 gate sprocket cutout tucked inside left mask edge with warm halation glow
    const spW = Math.round(W * 0.056);
    const spH = Math.round(ph * 0.13);
    const spX = Math.max(16, px - Math.round(spW * 0.62));
    const spY = py + Math.round((ph - spH) / 2);
    ctx.save();
    ctx.fillStyle = "#040405";
    ctx.beginPath();
    ctx.roundRect(spX, spY, spW, spH, 12);
    ctx.fill();
    ctx.shadowColor = "rgba(224, 184, 118, 0.45)";
    ctx.shadowBlur = 12;
    ctx.strokeStyle = "rgba(232, 196, 134, 0.78)";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();

    if (options.title.trim()) {
      drawFrameTitle(ctx, options, Math.min(H - 52, py + ph + 62), pw, "rgba(244,240,232,0.9)", env.scale);
    }
    drawCreditMark(ctx, W / 2, H - 24, creditsText, "rgba(244,240,232,0.5)", logoDark);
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
    // Original Innovation: Square matte instant frame floating over an atmospheric gradient auto-sampled from the photo
    const slot = activeSlots[0];
    const px = Math.round(W * slot.x);
    const py = Math.round(H * slot.y);
    const pw = Math.round(W * slot.w);
    const ph = Math.round(H * slot.h);
    const tile = await renderDevelopedTile(photos[0], pw, ph, env);
    const palette = extractPhotoPalette(tile);

    const auraGrad = ctx.createLinearGradient(0, 0, 0, H);
    auraGrad.addColorStop(0, palette.topCss);
    auraGrad.addColorStop(0.52, palette.midCss);
    auraGrad.addColorStop(1, palette.bottomCss);
    ctx.fillStyle = auraGrad;
    ctx.fillRect(0, 0, W, H);
    paintPaperMicroTexture(ctx, W, H, true);

    const cardRect = getInstantCardRect("polaroid-aura", options.aspect);
    const cx = Math.round(W * cardRect.x);
    const cy = Math.round(H * cardRect.y);
    const cardW = Math.round(W * cardRect.w);
    const cardH = Math.round(H * cardRect.h);
    const darkCard = isDarkPaper(resolvedTone);
    drawInstantCardSurface(ctx, cx, cy, cardW, cardH, 4, resolvedTone, W, H);
    drawInstantEmulsionWindow(ctx, tile, px, py, pw, ph, 2, darkCard);

    // Clean dual-edge micro chin typography (zero logos!)
    const chinTop = py + ph;
    const chinH = cy + cardH - chinTop;
    const ink = darkCard ? "#f3efe6" : "#24221e";
    const subInk = darkCard ? "rgba(243,239,230,0.68)" : "rgba(36,34,30,0.68)";
    const series = getFieldText(options, "subtitle");
    const printTitle = getFieldText(options, "title");
    ctx.save();
    if (series) {
      ctx.fillStyle = subInk;
      ctx.font = '500 18px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
      ctx.textAlign = "left";
      ctx.fillText(series.toUpperCase(), px, chinTop + Math.round(chinH * 0.44), pw * 0.62);
    }
    if (printTitle) {
      ctx.fillStyle = ink;
      ctx.font = '600 22px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
      ctx.textAlign = "right";
      const tracked = printTitle.toUpperCase().split("").join("\u200A");
      ctx.fillText(tracked, px + pw, chinTop + Math.round(chinH * 0.72), pw * 0.48);
    }
    ctx.restore();
    drawCreditMark(ctx, W / 2, H - 28, creditsText, "rgba(255,253,248,0.64)", logoDark);
    return;
  }

  if (preset.id === "polaroid-stack") {
    // Original 2-photo Polaroid Innovation: background matted print + folded archival paper + floating foreground Polaroid
    const slot0 = activeSlots[0];
    const slot1 = activeSlots[1];
    const bX = Math.round(W * slot0.x);
    const bY = Math.round(H * slot0.y);
    const bW = Math.round(W * slot0.w);
    const bH = Math.round(H * slot0.h);

    // Background left matted photo
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.34)";
    ctx.shadowBlur = 26;
    ctx.shadowOffsetY = 10;
    ctx.fillStyle = "#f2eee6";
    ctx.fillRect(bX - 14, bY - 14, bW + 28, bH + 28);
    ctx.restore();
    const backTile = await renderDevelopedTile(photos[0], bW, bH, env);
    ctx.drawImage(backTile, bX, bY, bW, bH);

    // Crisp folded archival paper sheet layered behind the front Polaroid
    const sheetX = Math.round(W * 0.41);
    const sheetY = Math.round(H * 0.085);
    const sheetW = Math.round(W * 0.5);
    const sheetH = Math.round(H * 0.79);
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.38)";
    ctx.shadowBlur = 32;
    ctx.shadowOffsetY = 12;
    ctx.fillStyle = "#f6f5f2";
    ctx.fillRect(sheetX, sheetY, sheetW, sheetH);
    ctx.restore();

    // Subtle paper-fold cross creases (vertical & horizontal)
    ctx.save();
    ctx.fillStyle = "rgba(24,22,18,0.045)";
    ctx.fillRect(sheetX + Math.round(sheetW * 0.5), sheetY, 2, sheetH);
    ctx.fillRect(sheetX, sheetY + Math.round(sheetH * 0.44), sheetW, 2);
    ctx.fillStyle = "rgba(255,255,255,0.65)";
    ctx.fillRect(sheetX + Math.round(sheetW * 0.5) + 2, sheetY, 1.5, sheetH);
    ctx.fillRect(sheetX, sheetY + Math.round(sheetH * 0.44) + 2, sheetW, 1.5);
    ctx.restore();

    // Editable labels on folded archival paper sheet
    const colLabel = getFieldText(options, "title");
    const archiveNote = getFieldText(options, "subtitle");
    ctx.save();
    ctx.fillStyle = "#2b2926";
    if (colLabel) {
      ctx.font = '500 20px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
      ctx.textAlign = "left";
      ctx.fillText(colLabel, sheetX + 26, sheetY + 46, sheetW - 52);
    }
    if (archiveNote) {
      ctx.fillStyle = "#6e6a62";
      ctx.font = '500 17px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.textAlign = "right";
      ctx.fillText(archiveNote.toUpperCase(), sheetX + sheetW - 24, sheetY + sheetH - 26, sheetW - 48);
    }
    ctx.restore();

    // Foreground dimensional Polaroid card holding Photo 2
    const fCard = getPolaroidStackFrontCard(options.aspect);
    const fcx = Math.round(W * fCard.x);
    const fcy = Math.round(H * fCard.y);
    const fcw = Math.round(W * fCard.w);
    const fch = Math.round(H * fCard.h);
    drawInstantCardSurface(ctx, fcx, fcy, fcw, fch, 4, "white", W, H);
    const fpx = Math.round(W * slot1.x);
    const fpy = Math.round(H * slot1.y);
    const fpw = Math.round(W * slot1.w);
    const fph = Math.round(H * slot1.h);
    const frontTile = await renderDevelopedTile(photos[1] ?? photos[0], fpw, fph, env);
    drawInstantEmulsionWindow(ctx, frontTile, fpx, fpy, fpw, fph, 2, false);

    drawCreditMark(ctx, W / 2, H - 24, creditsText, darkPaper ? "rgba(244,240,232,0.54)" : "#5c544a", darkPaper ? logoDark : logoLight);
    return;
  }

  if (preset.id === "film-trio") {
    // Original Dual-Orientation 3-Frame Film Strip:
    // Portrait (9:16, 4:5, 3:4) -> Vertical 35mm Unfold-style strip; Landscape/Square (3:2, 1:1) -> Horizontal 120 rail strip
    const ratio = getPosterRatio(options.aspect);
    const stockSpec = getFilmStock(photos[0].recipe.stock);
    const horizontal = ratio >= 0.95;

    if (horizontal) {
      const first = activeSlots[0];
      const last = activeSlots[2];
      const sy = Math.round(H * first.y);
      const sh = Math.round(H * first.h);
      const stripPadY = Math.round(sh * 0.14);
      const stripTop = Math.max(16, sy - stripPadY);
      const stripH = Math.min(H - stripTop - 16, sh + stripPadY * 2);
      const stripX = Math.max(16, Math.round(W * first.x) - 24);
      const stripW = Math.min(W - stripX * 2, Math.round(W * (last.x + last.w - first.x)) + 48);

      ctx.save();
      ctx.fillStyle = "#080809";
      ctx.fillRect(stripX, stripTop, stripW, stripH);
      // Iconic white 120 top & bottom film guide rails
      ctx.fillStyle = "#f2f0ea";
      ctx.fillRect(stripX, stripTop, stripW, 10);
      ctx.fillRect(stripX, stripTop + stripH - 10, stripW, 10);
      ctx.restore();

      for (let i = 0; i < 3; i++) {
        const slot = activeSlots[i];
        const px = Math.round(W * slot.x);
        const py = Math.round(H * slot.y);
        const pw = Math.round(W * slot.w);
        const ph = Math.round(H * slot.h);
        const p = photos[i] ?? photos[photos.length - 1];
        const tile = await renderDevelopedTile(p, pw, ph, env);
        ctx.drawImage(tile, px, py, pw, ph);

        ctx.save();
        ctx.fillStyle = "rgba(236, 174, 96, 0.88)";
        ctx.font = '600 15px ui-monospace, "SF Mono", Menlo, monospace';
        ctx.textAlign = "left";
        ctx.fillText(`▸ ${String(p.frameNumber ?? 12 + i).padStart(2, "0")}`, px + 6, stripTop + 30);
        if (i === 1) {
          ctx.textAlign = "right";
          ctx.fillText(`${stockSpec.name.toUpperCase()} ${stockSpec.iso}`, px + pw - 6, stripTop + stripH - 18);
        }
        ctx.restore();
      }
    } else {
      // Vertical 35mm film strip column (Unfold aesthetic, zero Kodak brand trademarks)
      const first = activeSlots[0];
      const last = activeSlots[2];
      const stripX = Math.max(24, Math.round(W * first.x) - 44);
      const stripW = Math.min(W - stripX * 2, Math.round(W * first.w) + 88);
      const stripY = Math.max(16, Math.round(H * first.y) - 34);
      const stripH = Math.min(H - stripY - 40, Math.round(H * (last.y + last.h - first.y)) + 68);

      ctx.save();
      ctx.shadowColor = darkPaper ? "rgba(0,0,0,0.45)" : "rgba(24,20,14,0.22)";
      ctx.shadowBlur = 28;
      ctx.shadowOffsetY = 10;
      ctx.fillStyle = "#f2f0eb";
      ctx.fillRect(stripX, stripY, stripW, stripH);
      ctx.restore();

      for (let i = 0; i < 3; i++) {
        const slot = activeSlots[i];
        const px = Math.round(W * slot.x);
        const py = Math.round(H * slot.y);
        const pw = Math.round(W * slot.w);
        const ph = Math.round(H * slot.h);
        const p = photos[i] ?? photos[photos.length - 1];
        const tile = await renderDevelopedTile(p, pw, ph, env);
        drawRecessedPhoto(ctx, tile, px, py, pw, ph, 4, false);

        // Delicate rotated film edge markings along right edge of strip
        ctx.save();
        ctx.translate(stripX + stripW - 14, py + ph / 2);
        ctx.rotate(Math.PI / 2);
        ctx.fillStyle = "rgba(44, 40, 34, 0.56)";
        ctx.font = '600 13px ui-monospace, "SF Mono", Menlo, monospace';
        ctx.textAlign = "center";
        ctx.fillText(
          i === 0 ? `${stockSpec.name.toUpperCase()} ${stockSpec.iso}` : `${String(p.frameNumber ?? 34 + i).padStart(2, "0")}A  ·  35MM`,
          0,
          0,
        );
        ctx.restore();
      }
    }

    if (options.title.trim()) {
      drawFrameTitle(ctx, options, H - 56, W * 0.8, darkPaper ? "#f4efe6" : "#1d1b18", env.scale);
    }
    drawCreditMark(ctx, W / 2, H - 22, creditsText, darkPaper ? "rgba(244,240,232,0.56)" : "#5c544a", darkPaper ? logoDark : logoLight);
    return;
  }

  if (preset.id === "cinephile") {
    // Full-bleed movie title card with bottom vignette, bold condensed headline & editable synopsis (zero SWIPE badge)
    const tile = await renderDevelopedTile(photos[0], W, H, env);
    ctx.drawImage(tile, 0, 0, W, H);

    const headline = getFieldText(options, "title");
    const body = getFieldText(options, "body");
    if (headline || body || creditsText) {
      const scrim = ctx.createLinearGradient(0, H * 0.48, 0, H);
      scrim.addColorStop(0, "rgba(8, 8, 10, 0)");
      scrim.addColorStop(0.55, "rgba(8, 8, 10, 0.62)");
      scrim.addColorStop(1, "rgba(6, 6, 8, 0.92)");
      ctx.fillStyle = scrim;
      ctx.fillRect(0, H * 0.48, W, H * 0.52);
    }

    const padX = 56;
    const maxW = W - padX * 2;
    ctx.save();
    if (headline) {
      ctx.fillStyle = "#ffffff";
      ctx.textAlign = "center";
      const size = options.titleFont === "instrument-italic" ? 112 : 96;
      ctx.font = options.titleFont === "instrument-italic"
        ? `400 ${size}px "Bebas Neue", "Avenir Next Condensed", "Arial Narrow", sans-serif`
        : getTitleFontCss(options.titleFont, size);
      ctx.fillText(headline.toUpperCase(), W / 2, Math.round(H * 0.815), maxW);
    }
    if (body) {
      ctx.fillStyle = "rgba(246, 244, 238, 0.88)";
      ctx.font = '500 22px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
      drawWrappedText(ctx, body.toUpperCase(), W / 2, Math.round(H * 0.86), maxW * 0.94, 30, 3, "center");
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
    // Independent photography magazine cover (zero barcodes / zero publisher logos)
    const fg = darkPaper ? "#f5f1e8" : "#181715";
    const mu = darkPaper ? "rgba(245, 241, 232, 0.68)" : "#5c5851";
    const slot = activeSlots[0];
    const px = Math.round(W * slot.x);
    const py = Math.round(H * slot.y);
    const pw = Math.round(W * slot.w);
    const ph = Math.round(H * slot.h);

    const issue = getFieldText(options, "issue");
    const masthead = getFieldText(options, "masthead");
    const credits = getFieldText(options, "credits");
    const featureTitle = getFieldText(options, "title");

    ctx.save();
    if (issue) {
      ctx.fillStyle = fg;
      ctx.textAlign = "left";
      ctx.font = '300 84px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
      ctx.fillText(issue, px, Math.round(H * 0.125), W * 0.22);
    }
    if (masthead) {
      ctx.fillStyle = fg;
      ctx.textAlign = "left";
      ctx.font = options.titleFont === "instrument-italic"
        ? '600 108px -apple-system, BlinkMacSystemFont, "SF Pro Display", "Helvetica Neue", sans-serif'
        : getTitleFontCss(options.titleFont, 108);
      ctx.fillText(masthead.toUpperCase(), Math.round(W * 0.31), Math.round(H * 0.132), W * 0.62);
    }
    if (credits) {
      ctx.fillStyle = mu;
      ctx.font = '400 21px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
      drawWrappedText(ctx, credits, Math.round(W * 0.31), Math.round(H * 0.18), W * 0.61, 28, 3, "left");
    }
    // Delicate editorial hairline above cover image
    ctx.fillStyle = darkPaper ? "rgba(245,241,232,0.18)" : "rgba(24,23,21,0.16)";
    ctx.fillRect(px, py - 14, pw, 1);
    ctx.restore();

    const tile = await renderDevelopedTile(photos[0], pw, ph, env);
    drawRecessedPhoto(ctx, tile, px, py, pw, ph, 0, darkPaper);

    if (featureTitle) {
      ctx.save();
      const scrim = ctx.createLinearGradient(0, py + ph * 0.72, 0, py + ph);
      scrim.addColorStop(0, "rgba(10,10,12,0)");
      scrim.addColorStop(1, "rgba(10,10,12,0.68)");
      ctx.fillStyle = scrim;
      ctx.fillRect(px, py + ph * 0.72, pw, ph * 0.28);

      ctx.fillStyle = "#fffdf8";
      ctx.textAlign = "center";
      ctx.font = '400 40px "New York", Georgia, serif';
      const tracked = featureTitle.toUpperCase().split("").join("\u200A");
      ctx.fillText(tracked, W / 2, py + ph - 48, pw * 0.88);
      ctx.restore();
    }
    drawCreditMark(ctx, W / 2, H - 22, creditsText, mu, darkPaper ? logoDark : logoLight);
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
    const palette = extractPhotoPalette(tile);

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
    // Open spiral-bound photo field notebook with realistic metallic twin-wire rings & 2-column editable notes
    const pageBg = resolvedTone === "burgundy"
      ? "#571a22"
      : resolvedTone === "royal-blue"
        ? "#1b3e8c"
        : darkPaper
          ? "#19191b"
          : resolvedTone === "white"
            ? "#ffffff"
            : "#f7f5f0";
    const ink = darkPaper ? "#f2eee6" : "#1f1d1a";
    const mu = darkPaper ? "rgba(242,238,230,0.68)" : "#4c4943";
    const slot = activeSlots[0];
    const px = Math.round(W * slot.x);
    const py = Math.round(H * slot.y);
    const pw = Math.round(W * slot.w);
    const ph = Math.round(H * slot.h);

    // Upper photo page sheet
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.22)";
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 6;
    ctx.fillStyle = pageBg;
    ctx.beginPath();
    ctx.roundRect(px, py, pw, ph + 28, 10);
    ctx.fill();
    ctx.restore();

    const tile = await renderDevelopedTile(photos[0], pw, ph, env);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(px, py, pw, ph, [10, 10, 0, 0]);
    ctx.clip();
    ctx.drawImage(tile, px, py, pw, ph);
    // Subtle lower page shadow right above spine
    const topFold = ctx.createLinearGradient(0, py + ph - 36, 0, py + ph);
    topFold.addColorStop(0, "rgba(0,0,0,0)");
    topFold.addColorStop(1, "rgba(0,0,0,0.26)");
    ctx.fillStyle = topFold;
    ctx.fillRect(px, py + ph - 36, pw, 36);
    ctx.restore();

    // Lower journal page sheet
    const lowerY = Math.round(H * 0.495);
    const lowerH = Math.round(H * 0.48);
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.2)";
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 8;
    ctx.fillStyle = pageBg;
    ctx.beginPath();
    ctx.roundRect(px, lowerY, pw, lowerH, 10);
    ctx.fill();
    ctx.restore();

    // Subtle upper spine cast shadow on bottom page
    const botFold = ctx.createLinearGradient(0, lowerY, 0, lowerY + 34);
    botFold.addColorStop(0, "rgba(0,0,0,0.16)");
    botFold.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = botFold;
    ctx.fillRect(px, lowerY, pw, 34);

    // 7 Realistic metallic twin-wire spiral binder rings + punched holes
    const ringCount = 7;
    const ringSpan = pw - 140;
    const ringStep = ringSpan / (ringCount - 1);
    const topHoleY = py + ph + 10;
    const botHoleY = lowerY + 26;
    for (let i = 0; i < ringCount; i++) {
      const rx = Math.round(px + 70 + i * ringStep);
      // Punched holes on top & bottom pages
      ctx.save();
      ctx.fillStyle = darkPaper ? "#060607" : "#2b2926";
      for (const hy of [topHoleY, botHoleY]) {
        ctx.beginPath();
        ctx.arc(rx, hy, 9, 0, Math.PI * 2);
        ctx.fill();
      }
      // Twin metallic wire loops with specular highlight
      for (const offset of [-4, 4]) {
        const wireGrad = ctx.createLinearGradient(rx + offset - 3, topHoleY, rx + offset + 3, botHoleY);
        wireGrad.addColorStop(0, "#767980");
        wireGrad.addColorStop(0.35, "#f4f5f7");
        wireGrad.addColorStop(0.65, "#9ea2aa");
        wireGrad.addColorStop(1, "#45474d");
        ctx.strokeStyle = wireGrad;
        ctx.lineWidth = 4.2;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(rx + offset, topHoleY);
        ctx.lineTo(rx + offset, botHoleY);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Editable journal typography on bottom page
    const padInner = 46;
    const issue = getFieldText(options, "issue");
    const header = getFieldText(options, "title");
    const noteLeft = getFieldText(options, "noteLeft");
    const noteRight = getFieldText(options, "noteRight");
    ctx.save();
    ctx.fillStyle = mu;
    ctx.font = '500 20px ui-monospace, "SF Mono", Menlo, monospace';
    if (issue) {
      ctx.textAlign = "left";
      ctx.fillText(issue, px + padInner, lowerY + 96, pw * 0.34);
    }
    if (header) {
      ctx.fillStyle = ink;
      ctx.font = '600 22px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
      drawWrappedText(ctx, header.toUpperCase(), px + pw - padInner, lowerY + 96, pw * 0.48, 28, 2, "right");
    }

    const notesY = lowerY + lowerH - 148;
    ctx.fillStyle = mu;
    ctx.font = '500 19px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
    if (noteLeft) {
      drawWrappedText(ctx, noteLeft.toUpperCase(), px + padInner, notesY, pw * 0.42, 28, 4, "left");
    }
    if (noteRight) {
      drawWrappedText(ctx, noteRight.toUpperCase(), px + pw - padInner, notesY, pw * 0.42, 28, 4, "right");
    }
    ctx.restore();
    drawCreditMark(ctx, W / 2, H - 14, creditsText, mu, darkPaper ? logoDark : logoLight);
    return;
  }

  if (preset.id === "photo-dump") {
    // 4 stacked centered landscape frames on rich textured paper (Burgundy default!) + left/right parenthetical tags
    const fg = darkPaper ? "#f4efe6" : "#1d1b18";
    const mu = darkPaper ? "rgba(244,239,230,0.62)" : "#5c544a";
    for (let i = 0; i < 4; i++) {
      const slot = activeSlots[i];
      const sx = Math.round(W * slot.x);
      const sy = Math.round(H * slot.y);
      const sw = Math.round(W * slot.w);
      const sh = Math.round(H * slot.h);
      const p = photos[i] ?? photos[photos.length - 1];
      const tile = await renderDevelopedTile(p, sw, sh, env);
      drawRecessedPhoto(ctx, tile, sx, sy, sw, sh, 2, darkPaper);
    }

    const first = activeSlots[0];
    const midY = Math.round(H * 0.505);
    const tagLeft = getFieldText(options, "tagLeft");
    const tagRight = getFieldText(options, "tagRight");
    ctx.save();
    ctx.fillStyle = fg;
    ctx.font = getTitleFontCss(options.titleFont, 32);
    if (tagLeft) {
      ctx.textAlign = "center";
      ctx.fillText(tagLeft, Math.round((W * first.x) / 2), midY, Math.round(W * first.x) - 24);
    }
    if (tagRight) {
      ctx.textAlign = "center";
      const rightStart = W * (first.x + first.w);
      ctx.fillText(tagRight, Math.round(rightStart + (W - rightStart) / 2), midY, Math.round(W - rightStart) - 24);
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
      const p = photos[i] ?? photos[photos.length - 1];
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
      const p = photos[i] ?? photos[photos.length - 1];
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
    // 9-frame archival 3x3 binder specimen sheet with 3 left punch holes & 3-column Swiss header
    const fg = darkPaper ? "#f4efe6" : "#1c1a17";
    const mu = darkPaper ? "rgba(244,239,230,0.58)" : "rgba(28,26,23,0.58)";

    // 3 realistic archival binder punch holes along left margin
    ctx.save();
    ctx.fillStyle = darkPaper ? "rgba(255,255,255,0.14)" : "rgba(20,18,15,0.16)";
    for (const py of [H * 0.14, H * 0.5, H * 0.86]) {
      ctx.beginPath();
      ctx.arc(42, py, 11, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    const first = activeSlots[0];
    const startX = Math.round(W * first.x);
    const rightX = Math.round(W * (activeSlots[2].x + activeSlots[2].w));
    const headerY = Math.round(H * 0.068);
    const leftMeta = getFieldText(options, "leftMeta");
    const centerTitle = getFieldText(options, "title");
    const rightMeta = getFieldText(options, "rightMeta");

    ctx.save();
    ctx.fillStyle = mu;
    ctx.font = '500 15px ui-monospace, "SF Mono", Menlo, monospace';
    if (leftMeta) drawWrappedText(ctx, leftMeta.toUpperCase(), startX, headerY, W * 0.28, 20, 2, "left");
    if (centerTitle) {
      ctx.fillStyle = fg;
      ctx.textAlign = "center";
      ctx.fillText(centerTitle.toUpperCase(), (startX + rightX) / 2, headerY, W * 0.28);
    }
    if (rightMeta) {
      ctx.fillStyle = mu;
      ctx.textAlign = "right";
      ctx.fillText(rightMeta.toUpperCase(), rightX, headerY, W * 0.28);
    }
    ctx.fillStyle = darkPaper ? "rgba(244,239,230,0.14)" : "rgba(28,26,23,0.14)";
    ctx.fillRect(startX, Math.round(H * 0.135), rightX - startX, 1);
    ctx.restore();

    for (let i = 0; i < 9; i++) {
      const slot = activeSlots[i];
      const sx = Math.round(W * slot.x);
      const sy = Math.round(H * slot.y);
      const sw = Math.round(W * slot.w);
      const sh = Math.round(H * slot.h);
      const p = photos[i] ?? photos[photos.length - 1];
      const tile = await renderDevelopedTile(p, sw, sh, env);
      drawRecessedPhoto(ctx, tile, sx, sy, sw, sh, 0, darkPaper);

      ctx.save();
      ctx.fillStyle = mu;
      ctx.font = '500 14px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.textAlign = "left";
      ctx.fillText(String(i + 1).padStart(2, "0"), sx, sy - 8);
      ctx.restore();
    }
    drawCreditMark(ctx, W / 2, H - 24, creditsText, mu, darkPaper ? logoDark : logoLight);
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
    const backdropTile = await renderDevelopedTile(photos[0], Math.round(W * 0.5), Math.round(H * 0.5), env);
    drawSoftBackdrop(ctx, backdropTile, W, H, 0.32);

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
      const p = photos[i] ?? photos[photos.length - 1];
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
    const swatches = extractPhotoSwatches(heroTile, 5);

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
      const p = photos[i] ?? photos[photos.length - 1];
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
      const p = photos[i] ?? photos[photos.length - 1];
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
    // Full-bleed atmospheric photo framed by bold architectural colored border & solid lower editorial band
    const tile = await renderDevelopedTile(photos[0], W, H, env);
    ctx.drawImage(tile, 0, 0, W, H);

    const frameColor = resolvedTone === "burgundy"
      ? "#720d14"
      : resolvedTone === "royal-blue"
        ? "#16357d"
        : resolvedTone === "white"
          ? "#ffffff"
          : resolvedTone === "ivory"
            ? "#efeae0"
            : "#0f0f11";
    const frameDark = resolvedTone !== "white" && resolvedTone !== "ivory";
    const fg = frameDark ? "#fffdf8" : "#161514";
    const mu = frameDark ? "rgba(255,253,248,0.78)" : "rgba(22,21,20,0.72)";

    const mX = Math.round(W * 0.055);
    const mTop = Math.round(H * 0.068);
    const mBot = Math.round(H * 0.048);
    const boxW = W - mX * 2;
    const boxH = H - mTop - mBot;
    const sideBar = Math.round(W * 0.048);
    const topBar = Math.round(H * 0.072);
    const winX = mX + sideBar;
    const winY = mTop + topBar;
    const winW = boxW - sideBar * 2;
    const winH = Math.round(H * 0.39);
    const bandY = winY + winH;
    const bandH = mTop + boxH - bandY;

    // Architectural colored frame surround (top bar, left rail, right rail, solid lower title block)
    ctx.save();
    ctx.fillStyle = frameColor;
    ctx.fillRect(mX, mTop, boxW, topBar);
    ctx.fillRect(mX, winY, sideBar, winH);
    ctx.fillRect(winX + winW, winY, sideBar, winH);
    ctx.fillRect(mX, bandY, boxW, bandH);

    // Top 3 editorial keywords
    const topTags = getFieldText(options, "topTags");
    if (topTags) {
      const tags = topTags.split("|").map((t) => t.trim()).filter(Boolean);
      ctx.fillStyle = fg;
      ctx.font = '500 20px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
      const tagY = mTop + Math.round(topBar * 0.62);
      if (tags.length >= 3) {
        ctx.textAlign = "left";
        ctx.fillText(tags[0], winX, tagY, winW * 0.32);
        ctx.textAlign = "center";
        ctx.fillText(tags[1], W / 2, tagY, winW * 0.32);
        ctx.textAlign = "right";
        ctx.fillText(tags[2], winX + winW, tagY, winW * 0.32);
      } else {
        ctx.textAlign = "center";
        ctx.fillText(topTags, W / 2, tagY, winW);
      }
    }

    // Lower solid band typography
    const statement = getFieldText(options, "title");
    const sub = getFieldText(options, "subtitle");
    const colophon = getFieldText(options, "colophon");
    const innerPad = Math.round(boxW * 0.068);
    const leftX = mX + innerPad;
    const rightX = mX + boxW - innerPad;

    if (statement) {
      ctx.fillStyle = fg;
      ctx.font = options.titleFont === "instrument-italic"
        ? '700 66px -apple-system, BlinkMacSystemFont, "SF Pro Display", "Helvetica Neue", sans-serif'
        : getTitleFontCss(options.titleFont, 64);
      drawWrappedText(ctx, statement, leftX, bandY + Math.round(bandH * 0.27), boxW * 0.56, 72, 3, "left");
    }
    if (sub) {
      ctx.fillStyle = fg;
      ctx.textAlign = "left";
      ctx.font = '600 18px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.fillText(sub.toUpperCase(), leftX, mTop + boxH - 42, boxW * 0.46);
    }
    if (colophon) {
      const lines = colophon.split("\n").map((l) => l.trim()).filter(Boolean);
      const colHead = lines[0] ?? "";
      const colBody = lines.slice(1).join(" ");
      const colBaseY = mTop + boxH - (colBody ? 114 : 42);
      ctx.fillStyle = fg;
      ctx.textAlign = "right";
      ctx.font = '600 24px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
      ctx.fillText(colHead.toUpperCase(), rightX, colBaseY, boxW * 0.38);
      if (colBody) {
        ctx.fillStyle = mu;
        ctx.font = '400 18px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
        drawWrappedText(ctx, colBody, rightX, colBaseY + 32, boxW * 0.38, 24, 3, "right");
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
    // Minimal exhibition frame with hairline 3x3 viewfinder grid, corner L-brackets & analog exposure scale ruler
    const fg = darkPaper ? "#f4efe6" : "#181715";
    const mu = darkPaper ? "rgba(244,239,230,0.64)" : "rgba(24,23,21,0.64)";
    const slot = activeSlots[0];
    const px = Math.round(W * slot.x);
    const py = Math.round(H * slot.y);
    const pw = Math.round(W * slot.w);
    const ph = Math.round(H * slot.h);
    const tile = await renderDevelopedTile(photos[0], pw, ph, env);
    ctx.drawImage(tile, px, py, pw, ph);

    // Subtle 3x3 hairline viewfinder grid + crisp 4 corner L-brackets
    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,0.24)";
    ctx.lineWidth = 1.2;
    for (const frac of [1 / 3, 2 / 3]) {
      ctx.beginPath();
      ctx.moveTo(px + pw * frac, py);
      ctx.lineTo(px + pw * frac, py + ph);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(px, py + ph * frac);
      ctx.lineTo(px + pw, py + ph * frac);
      ctx.stroke();
    }
    const br = 24;
    ctx.strokeStyle = fg;
    ctx.lineWidth = 2.5;
    const corners: [number, number, number, number][] = [
      [px, py, 1, 1],
      [px + pw, py, -1, 1],
      [px, py + ph, 1, -1],
      [px + pw, py + ph, -1, -1],
    ];
    for (const [cx, cy, dx, dy] of corners) {
      ctx.beginPath();
      ctx.moveTo(cx + dx * br, cy);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx, cy + dy * br);
      ctx.stroke();
    }

    // Top centered header
    const header = getFieldText(options, "title");
    if (header) {
      ctx.fillStyle = fg;
      ctx.textAlign = "center";
      ctx.font = '500 18px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.fillText(header.toUpperCase(), W / 2, Math.max(44, py - 34), pw);
    }

    // Precision analog exposure meter scale (-20 .. 0 .. +20)
    const rulerY = Math.min(H - 86, py + ph + 78);
    const rulerW = Math.round(pw * 1.02);
    const rulerStart = Math.round((W - rulerW) / 2);
    const ticks = 40;
    ctx.strokeStyle = mu;
    ctx.fillStyle = mu;
    ctx.font = '500 14px ui-monospace, "SF Mono", Menlo, monospace';
    ctx.textAlign = "center";
    for (let i = 0; i <= ticks; i++) {
      const tx = rulerStart + (i / ticks) * rulerW;
      const major = i % 10 === 0;
      const mid = i % 5 === 0;
      const tickH = major ? 28 : mid ? 18 : 11;
      ctx.lineWidth = i === 20 ? 2.2 : major ? 1.8 : 1.1;
      ctx.strokeStyle = i === 20 ? fg : mu;
      ctx.beginPath();
      ctx.moveTo(tx, rulerY - tickH / 2);
      ctx.lineTo(tx, rulerY + tickH / 2);
      ctx.stroke();
      if (major) {
        const val = (i - 20);
        const label = val === 0 ? "0" : String(val);
        ctx.fillStyle = val === 0 ? fg : mu;
        ctx.fillText(label, tx, rulerY - 24);
      }
    }

    const sub = getFieldText(options, "subtitle");
    if (sub) {
      ctx.fillStyle = mu;
      ctx.textAlign = "center";
      ctx.font = '500 16px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
      ctx.fillText(sub, W / 2, Math.min(H - 36, rulerY + 46), pw);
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
      const p = photos[i] ?? photos[photos.length - 1];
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
    // Atmospheric soft backdrop + minimalist translucent monthly calendar overlay with 6 dated memory tiles
    const backdropTile = await renderDevelopedTile(photos[0], Math.round(W * 0.5), Math.round(H * 0.5), env);
    drawSoftBackdrop(ctx, backdropTile, W, H, 0.42);

    const first = activeSlots[0];
    const last = activeSlots[5];
    const gridX = Math.round(W * first.x);
    const gridY = Math.round(H * first.y);
    const gridW = Math.round(W * (last.x + last.w - first.x));

    const monthTitle = getFieldText(options, "title");
    const reflection = getFieldText(options, "subtitle");

    ctx.save();
    if (monthTitle) {
      ctx.fillStyle = "#fffdf8";
      ctx.textAlign = "center";
      ctx.shadowColor = "rgba(0,0,0,0.36)";
      ctx.shadowBlur = 12;
      ctx.font = options.titleFont === "instrument-italic"
        ? '400 34px "New York", Georgia, serif'
        : getTitleFontCss(options.titleFont, 34);
      ctx.fillText(monthTitle, W / 2, Math.max(76, gridY - 76), gridW);
      ctx.shadowBlur = 0;
    }

    // Minimalist weekday bar M T W T F S S + hairline divider
    const days = ["M", "T", "W", "T", "F", "S", "S"];
    ctx.fillStyle = "rgba(255, 253, 248, 0.78)";
    ctx.font = '500 17px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
    ctx.textAlign = "center";
    const dayStep = gridW / days.length;
    days.forEach((d, idx) => {
      ctx.fillText(d, gridX + dayStep * (idx + 0.5), gridY - 26);
    });
    ctx.fillStyle = "rgba(255, 255, 255, 0.34)";
    ctx.fillRect(gridX, gridY - 12, gridW, 1);
    ctx.restore();

    // 6 dated memory cells inside translucent calendar grid
    const sampleDays = ["04", "09", "14", "19", "24", "29"];
    for (let i = 0; i < 6; i++) {
      const slot = activeSlots[i];
      const sx = Math.round(W * slot.x);
      const sy = Math.round(H * slot.y);
      const sw = Math.round(W * slot.w);
      const sh = Math.round(H * slot.h);
      const p = photos[i] ?? photos[photos.length - 1];
      const tile = await renderDevelopedTile(p, sw, sh, env);
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.34)";
      ctx.shadowBlur = 16;
      ctx.drawImage(tile, sx, sy, sw, sh);
      ctx.shadowBlur = 0;
      ctx.strokeStyle = "rgba(255, 255, 255, 0.48)";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(sx + 0.75, sy + 0.75, sw - 1.5, sh - 1.5);

      // Subtle corner calendar date numeral
      ctx.fillStyle = "rgba(0, 0, 0, 0.34)";
      ctx.fillRect(sx + 6, sy + 6, 30, 22);
      ctx.fillStyle = "#fffdf8";
      ctx.font = '600 14px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.textAlign = "center";
      ctx.fillText(sampleDays[i], sx + 21, sy + 22);
      ctx.restore();
    }

    if (reflection) {
      ctx.save();
      ctx.fillStyle = "rgba(255, 253, 248, 0.86)";
      ctx.shadowColor = "rgba(0,0,0,0.4)";
      ctx.shadowBlur = 10;
      ctx.font = '400 22px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
      drawWrappedText(
        ctx,
        reflection,
        W / 2,
        Math.min(H - 80, Math.round(H * (last.y + last.h)) + 78),
        gridW * 0.94,
        30,
        3,
        "center",
      );
      ctx.restore();
    }
    drawCreditMark(ctx, W / 2, H - 24, creditsText, "rgba(255,252,246,0.52)", logoDark);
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
    ctx.save();
    ctx.filter = "blur(42px) saturate(1.15) brightness(0.55)";
    ctx.drawImage(bgTile, -48, -48, W + 96, H + 96);
    ctx.restore();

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
    // Museum exhibition poster with vertical perimeter typography adapting cleanly across all allowed formats
    const fg = darkPaper ? "#f4f2ed" : "#121212";
    const muted = darkPaper ? "rgba(244,242,237,0.60)" : "#6f6e6a";
    const slot = activeSlots[0];
    const ix = Math.round(W * slot.x);
    const iy = Math.round(H * slot.y);
    const imgW = Math.round(W * slot.w);
    const imgH = Math.round(H * slot.h);
    ctx.drawImage(await renderDevelopedTile(photos[0], imgW, imgH, env), ix, iy, imgW, imgH);
    ctx.fillStyle = muted;
    ctx.font = "500 20px ui-monospace, Menlo, monospace";
    ctx.textAlign = "left";
    if (creditsText) ctx.fillText("TROUVAILLE", ix, Math.max(46, iy - 36));
    if (options.title.trim()) {
      ctx.save();
      ctx.translate(ix - 42, iy + 24);
      ctx.rotate(Math.PI / 2);
      ctx.fillStyle = fg;
      ctx.textAlign = "left";
      ctx.font = getTitleFontCss(options.titleFont, 34);
      ctx.fillText(options.title.trim(), 0, 0, Math.min(420, imgH - 48));
      ctx.restore();

      ctx.fillStyle = fg;
      ctx.textAlign = "left";
      ctx.font = getTitleFontCss(options.titleFont, 30);
      ctx.fillText(options.title.trim(), ix, Math.min(H - 64, iy + imgH + 60), imgW * 0.65);
    }
    if (options.subtitle?.trim()) {
      ctx.save();
      ctx.translate(ix + imgW + 42, iy + 24);
      ctx.rotate(Math.PI / 2);
      ctx.fillStyle = muted;
      ctx.textAlign = "left";
      ctx.font = "500 20px ui-monospace, Menlo, monospace";
      ctx.fillText(options.subtitle.trim(), 0, 0, Math.min(420, imgH - 48));
      ctx.restore();
    }
    drawCreditMark(ctx, W / 2, H - 36, creditsText, muted, darkPaper ? logoDark : logoLight);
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

async function rotateDataUrlCCW(dataUrl: string, degreesCCW: 90 | 270, quality = 0.95): Promise<string> {
  const img = new Image();
  img.crossOrigin = "anonymous";
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("Image rotation failed"));
    img.src = dataUrl;
  });
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const out = document.createElement("canvas");
  out.width = h;
  out.height = w;
  const ctx = out.getContext("2d");
  if (!ctx) return dataUrl;
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((-degreesCCW * Math.PI) / 180);
  ctx.drawImage(img, -w / 2, -h / 2, w, h);
  return out.toDataURL("image/jpeg", quality);
}

function rotateCanvasCCW(source: HTMLCanvasElement, degreesCCW: 90 | 270): HTMLCanvasElement {
  const out = document.createElement("canvas");
  out.width = source.height;
  out.height = source.width;
  const ctx = out.getContext("2d");
  if (!ctx) return source;
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((-degreesCCW * Math.PI) / 180);
  ctx.drawImage(source, -source.width / 2, -source.height / 2);
  return out;
}

export async function renderComposedPieceToDataUrl(
  options: ComposeRenderOptions,
): Promise<string> {
  const scale = options.highRes ? 2 : 1;
  const env: RenderEnv = { scale, photoOffsets: options.photoOffsets };
  const { layout, aspect, title, titleFont, logoDark, logoLight } = options;
  const framePreset = getCameraFramePreset(layout);
  let photos = options.photos;
  let primary = photos[0];
  if (!primary) return "";
  if ((layout === "diptych" && photos.length < 2) || (layout === "strip" && photos.length < 3)) return "";
  if (framePreset && photos.length < framePreset.count) return "";

  const landscapeRot: 90 | 270 | 0 =
    framePreset?.count === 1 && (primary.captureRotation === 90 || primary.captureRotation === 270)
      ? primary.captureRotation
      : 0;
  if (landscapeRot !== 0) {
    const inverseRot: 90 | 270 = landscapeRot === 90 ? 270 : 90;
    const rotatedOriginal = await rotateDataUrlCCW(primary.originalDataUrl, inverseRot, 0.95).catch(
      () => primary.originalDataUrl,
    );
    const rotatedMask = primary.subjectMaskDataUrl
      ? await rotateDataUrlCCW(primary.subjectMaskDataUrl, inverseRot, 0.9).catch(() => primary.subjectMaskDataUrl)
      : undefined;
    primary = {
      ...primary,
      originalDataUrl: rotatedOriginal,
      ...(rotatedMask ? { subjectMaskDataUrl: rotatedMask } : {}),
    };
    photos = [primary, ...photos.slice(1)];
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

  const W = 1080;
  const H = Math.round(W / getPosterRatio(effectiveAspect));

  const canvas = document.createElement("canvas");
  canvas.width = W * scale;
  canvas.height = H * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";
  if (scale !== 1) ctx.scale(scale, scale);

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
    await drawFramePreset(ctx, framePreset, activeOptions, creditsText, env);
  } else if (layout === "poster") {
    ctx.fillStyle = getPaperColor(legacyTone);
    ctx.fillRect(0, 0, W, H);
    paintPaperMicroTexture(ctx, W, H, legacyDark, legacyTone === "black");
    const margin = 38;
    const frameWidth = W - margin * 2;
    const frameHeight = H - 265;
    const tile = await renderDevelopedTile(primary, frameWidth, frameHeight, env);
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
      const tile = await renderDevelopedTile(frames[i], slotW, slotH, env);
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

    const tileA = await renderDevelopedTile(frameA, imgW, imgH, env);
    const tileB = await renderDevelopedTile(frameB, imgW, imgH, env);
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

      const tile = await renderDevelopedTile(items[idx], cellW, cellH, env);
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

  const finalCanvas = landscapeRot !== 0 ? rotateCanvasCCW(canvas, landscapeRot) : canvas;
  return finalCanvas.toDataURL("image/jpeg", options.highRes ? 0.95 : 0.92);
}
