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
  getInstantCardRect,
  getPaperHex,
  getPosterRatio,
  isDarkPaper,
} from "./framePresets";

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
  if (titleFont === "mono") return `500 ${Math.round(size * 0.56)}px ui-monospace, "SF Mono", Menlo, monospace`;
  if (titleFont === "instrument-italic") return `italic 400 ${size}px "Instrument Serif", "New York", Georgia, serif`;
  return `400 ${Math.round(size * 0.91)}px "New York", Georgia, serif`;
}

function getPaperColor(tone: TemplatePaperTone): string {
  return getPaperHex(tone);
}

function getInstantCardColor(tone: TemplatePaperTone): string {
  switch (tone) {
    case "ivory": return "#f3ede2";
    case "sage": return "#e4ebe1";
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

      if (paper) {
        ctx.save();
        ctx.shadowColor = "rgba(24,20,14,0.22)";
        ctx.shadowBlur = 26;
        ctx.shadowOffsetY = 10;
        ctx.fillStyle = "#0a0a0b";
        ctx.fillRect(0, stripTop, W, stripBot - stripTop);
        ctx.restore();
        titleColor = "#201e19";
        creditColor = "#5e574d";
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
    const holeFill = preset.id === "sprocket-135" && paper ? getPaperColor(resolvedTone) : "#050506";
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

    if (paper) {
      ctx.save();
      ctx.shadowColor = "rgba(24,20,14,0.22)";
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
    // Ground-glass optical viewfinder frame (inspired by ins.zip ground-glass reference)
    ctx.fillStyle = "#101312";
    ctx.fillRect(0, 0, W, H);
    const padX = Math.round(W * 0.13);
    const padY = Math.round(H * 0.14);
    const imgW = W - padX * 2;
    const imgH = H - padY * 2;
    const fullTile = await renderDevelopedTile(photos[0], W, H, env);
    // Frosted dimmed outer surround
    ctx.save();
    ctx.filter = "blur(10px) brightness(0.42)";
    ctx.drawImage(fullTile, -12, -12, W + 24, H + 24);
    ctx.restore();
    // Crisp inner ground-glass viewfinder rectangle
    const innerTile = await renderDevelopedTile(photos[0], imgW, imgH, env);
    drawRecessedPhoto(ctx, innerTile, padX, padY, imgW, imgH, 8, true);
    // Subtle translucent ground-glass corner AF brackets + center matte reticle
    const bx = padX + Math.round(imgW * 0.24);
    const by = padY + Math.round(imgH * 0.22);
    const bw = Math.round(imgW * 0.52);
    const bh = Math.round(imgH * 0.56);
    const arm = Math.round(Math.min(bw, bh) * 0.19);
    ctx.save();
    ctx.strokeStyle = "rgba(232, 186, 86, 0.72)";
    ctx.lineWidth = 2;
    ctx.lineCap = "square";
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
    ctx.strokeStyle = "rgba(232, 186, 86, 0.85)";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(W / 2 - 14, H / 2 - 9, 28, 18);
    ctx.fillStyle = "rgba(232, 186, 86, 0.85)";
    ctx.fillRect(W / 2 - 2, H / 2 - 2, 4, 4);
    ctx.restore();
    if (options.title.trim()) {
      drawFrameTitle(ctx, options, H - 72, imgW, "rgba(244,240,232,0.88)", env.scale);
    }
    drawCreditMark(ctx, W / 2, H - 32, creditsText, "rgba(244,240,232,0.52)");
    return;
  }

  if (preset.id === "medium-67") {
    // 120 Medium Format 6x7 Negative Rebate (inspired by ins.zip 120 film rebate reference)
    ctx.fillStyle = "#080809";
    ctx.fillRect(0, 0, W, H);
    paintPaperMicroTexture(ctx, W, H, true);
    const padX = 78;
    const topY = 96;
    const botY = 128;
    const imgW = W - padX * 2;
    const imgH = H - topY - botY;
    const tile = await renderDevelopedTile(photos[0], imgW, imgH, env);
    drawRecessedPhoto(ctx, tile, padX, topY, imgW, imgH, 10, true);

    // Authentic subtle 120 film edge rebate markings
    const stockSpec = getFilmStock(photos[0].recipe.stock);
    const rebateColor = "rgba(232, 166, 98, 0.82)";
    ctx.save();
    ctx.fillStyle = rebateColor;
    ctx.font = '600 16px ui-monospace, "SF Mono", Menlo, monospace';
    ctx.textAlign = "left";
    ctx.fillText(`TROUVAILLE ${stockSpec.name.toUpperCase()} ${stockSpec.iso}`, padX + 18, topY - 34);
    ctx.textAlign = "center";
    ctx.fillText(String(photos[0].frameNumber ?? 12).padStart(2, "0"), W / 2, topY - 34);
    ctx.textAlign = "right";
    ctx.fillText(`120 · 6×7`, W - padX - 18, topY - 34);

    // Minimalist bottom exposure-meter ticks
    const meterY = topY + imgH + 46;
    ctx.strokeStyle = "rgba(244, 240, 232, 0.42)";
    ctx.lineWidth = 1.5;
    for (let i = -6; i <= 6; i++) {
      const tx = W / 2 + i * 24;
      const th = i % 3 === 0 ? 12 : 6;
      ctx.beginPath();
      ctx.moveTo(tx, meterY - th / 2);
      ctx.lineTo(tx, meterY + th / 2);
      ctx.stroke();
    }
    ctx.fillStyle = "rgba(244, 240, 232, 0.62)";
    ctx.font = '500 14px ui-monospace, "SF Mono", Menlo, monospace';
    ctx.textAlign = "center";
    ctx.fillText(options.subtitle?.trim().toUpperCase() || `ISO ${stockSpec.iso}   ·   6×7 FORMAT`, W / 2, meterY + 34);
    if (options.title.trim()) {
      ctx.fillStyle = "rgba(244, 240, 232, 0.88)";
      ctx.font = getTitleFontCss(options.titleFont, 32);
      ctx.fillText(options.title.trim(), W / 2, topY - 62, imgW);
    }
    ctx.restore();
    return;
  }

  if (preset.id === "super-8") {
    // Super 8 / 16mm Organic Rounded Gate with Left Registration Sprocket
    ctx.fillStyle = "#09090a";
    ctx.fillRect(0, 0, W, H);
    paintPaperMicroTexture(ctx, W, H, true);
    const padL = 104;
    const padR = 72;
    const padY = 128;
    const imgW = W - padL - padR;
    const imgH = H - padY * 2;
    const tile = await renderDevelopedTile(photos[0], imgW, imgH, env);
    drawRecessedPhoto(ctx, tile, padL, padY, imgW, imgH, 28, true);

    // Clipped Super-8 gate sprocket cutout tucked inside left mask edge
    ctx.save();
    ctx.fillStyle = "#050506";
    ctx.beginPath();
    ctx.roundRect(padL - 54, H / 2 - 54, 48, 108, 12);
    ctx.fill();
    ctx.strokeStyle = "rgba(224, 188, 128, 0.62)";
    ctx.lineWidth = 1.75;
    ctx.stroke();
    ctx.restore();

    drawFrameTitle(ctx, options, H - 64, imgW, "rgba(244,240,232,0.88)", env.scale);
    drawCreditMark(ctx, W / 2, H - 30, creditsText, "rgba(244,240,232,0.48)");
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
  const effectiveAspect = framePreset?.fixedAspect ? framePreset.aspect : aspect;
  const activeOptions: ComposeRenderOptions = {
    ...options,
    photos,
    aspect: effectiveAspect,
    title: effectiveTitle,
    subtitle: effectiveSubtitle,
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
