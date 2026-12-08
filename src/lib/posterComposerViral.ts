import type {
  ComposeLayout,
  PosterAspect,
  PosterTitleFont,
  RollPhotoItem,
  TemplatePaperTone,
} from "@/types";
import type { PhotoPalette } from "./colorExtract";
import type { ComposeRenderOptions, RenderEnv } from "./posterComposer";
import { getFilmStock } from "./filmStocks";
import { getRecipeLookName } from "./cameraLooks";
import {
  MONTHLY_CALENDAR_CURATED_DAYS,
  getAirmailPostcardRects,
  getAtelierBroadsheetRects,
  getAtelierSpineRects,
  getBoardingPassRects,
  getCameraFramePreset,
  getLookbookInsetRects,
  getMonthlyCalendarGrid,
  getNowPlayingRects,
  getReceiptDiaryRects,
  getStoryChapterCards,
  getStudioPlateRects,
  type TemplateSlotRect,
} from "./framePresets";

export interface ViralTemplateHelpers {
  canvasSize: (ctx: CanvasRenderingContext2D, scale: number) => { width: number; height: number };
  renderDevelopedTile: (
    photo: RollPhotoItem,
    width: number,
    height: number,
    env: RenderEnv,
  ) => Promise<HTMLCanvasElement>;
  drawSoftBackdrop: (
    ctx: CanvasRenderingContext2D,
    tile: HTMLCanvasElement,
    W: number,
    H: number,
    darkenAlpha?: number,
    env?: RenderEnv,
  ) => void;
  paintPaperMicroTexture: (
    ctx: CanvasRenderingContext2D,
    W: number,
    H: number,
    dark: boolean,
    pureBlack?: boolean,
  ) => void;
  drawPaperFoldCreases: (
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    vFracs: readonly number[],
    hFracs: readonly number[],
    linenAlpha?: number,
  ) => void;
  drawInstantCardSurface: (
    ctx: CanvasRenderingContext2D,
    cardX: number,
    cardY: number,
    cardW: number,
    cardH: number,
    radius: number,
    tone: TemplatePaperTone,
    canvasW: number,
    canvasH: number,
  ) => void;
  drawInstantEmulsionWindow: (
    ctx: CanvasRenderingContext2D,
    tile: HTMLCanvasElement,
    x: number,
    y: number,
    w: number,
    h: number,
    radius: number,
    darkCard: boolean,
  ) => void;
  drawWashiTape: (
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    w: number,
    h: number,
    angleRad: number,
    seedInit?: number,
  ) => void;
  drawRecessedPhoto: (
    ctx: CanvasRenderingContext2D,
    tile: HTMLCanvasElement,
    x: number,
    y: number,
    w: number,
    h: number,
    radius?: number,
    darkBg?: boolean,
  ) => void;
  drawVintagePostageStamp: (
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    w: number,
    h: number,
    angle: number,
  ) => void;
  drawCompactBarcode: (
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    color: string,
  ) => void;
  drawCreditMark: (
    ctx: CanvasRenderingContext2D,
    centerX: number,
    baselineY: number,
    text: string,
    color: string,
    logoImg?: HTMLImageElement | null,
  ) => void;
  drawWrappedText: (
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    maxWidth: number,
    lineHeight: number,
    maxLines?: number,
    align?: CanvasTextAlign,
  ) => number;
  drawTrackedText: (
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    trackPx: number,
    align?: "left" | "center" | "right",
    maxWidth?: number,
  ) => void;
  getFieldText: (options: ComposeRenderOptions, id: string) => string;
  getTitleFontCss: (titleFont: PosterTitleFont, size: number) => string;
  getPaperColor: (tone: TemplatePaperTone) => string;
  getInstantCardColor: (tone: TemplatePaperTone) => string;
  isDarkPaper: (tone?: TemplatePaperTone) => boolean;
  getCachedPhotoPalette: (photo: RollPhotoItem, tile: HTMLCanvasElement, env: RenderEnv) => PhotoPalette;
  getCachedPhotoSwatches: (
    photo: RollPhotoItem,
    tile: HTMLCanvasElement,
    count: number,
    env: RenderEnv,
  ) => string[];
  sampleRegionLuminance: (
    tile: HTMLCanvasElement,
    rx: number,
    ry: number,
    rw: number,
    rh: number,
  ) => number;
  getComposedSlotRects: (
    layout: ComposeLayout,
    aspect: PosterAspect,
    photoCount?: number,
    title?: string,
  ) => TemplateSlotRect[];
  parseCalendarRecapMonth: (
    title?: string,
    minDays?: number,
    now?: Date,
  ) => { year: number; monthIndex: number; daysInMonth: number; startCol: number; explicitMonth: boolean };
}

type FramePreset = NonNullable<ReturnType<typeof getCameraFramePreset>>;

const SANS_STACK = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif';
const MONO_STACK = 'ui-monospace, "SF Mono", Menlo, monospace';
const SERIF_STACK = '"Instrument Serif", "New York", Georgia, serif';
const SCRIPT_STACK = '"Caveat", "Bradley Hand", "Noteworthy", cursive';
const CONDENSED_STACK = '"Bebas Neue", "Avenir Next Condensed", "Arial Narrow", sans-serif';

function pickPhoto(photos: RollPhotoItem[], index: number): RollPhotoItem {
  return photos[index % photos.length];
}

function deriveDeepStudioSurround(palette: PhotoPalette): { bg: string; ink: string; accent: string } {
  const [ar, ag, ab] = palette.accentRgb;
  const [br, bg, bb] = palette.bottomRgb;
  const r = Math.max(24, Math.min(92, Math.round(ar * 0.42 + br * 0.34 + 14)));
  const g = Math.max(16, Math.min(72, Math.round(ag * 0.36 + bg * 0.32 + 10)));
  const b = Math.max(14, Math.min(70, Math.round(ab * 0.34 + bb * 0.34 + 10)));
  return {
    bg: `rgb(${r}, ${g}, ${b})`,
    ink: `rgb(${Math.max(28, Math.round(r * 0.92))}, ${Math.max(16, Math.round(g * 0.85))}, ${Math.max(14, Math.round(b * 0.85))})`,
    accent: `rgb(${Math.min(185, Math.round(ar * 0.78 + 26))}, ${Math.min(155, Math.round(ag * 0.68 + 18))}, ${Math.min(145, Math.round(ab * 0.64 + 14))})`,
  };
}

// ---------------------------------------------------------------------------
// A1 · atelier-spine (Inspired by tactile editorial spine folio)
// ---------------------------------------------------------------------------
async function drawAtelierSpine(
  ctx: CanvasRenderingContext2D,
  options: ComposeRenderOptions,
  creditsText: string,
  env: RenderEnv,
  h: ViralTemplateHelpers,
) {
  const { width: W, height: H } = h.canvasSize(ctx, env.scale);
  const resolvedTone: TemplatePaperTone = options.paperTone ?? "ivory";
  const userDarkTone = h.isDarkPaper(resolvedTone);
  const photo = pickPhoto(options.photos, 0);
  const rects = getAtelierSpineRects(options.aspect);
  const cx = Math.round(W * rects.card.x);
  const cy = Math.round(H * rects.card.y);
  const cw = Math.round(W * rects.card.w);
  const ch = Math.round(H * rects.card.h);
  const px = Math.round(W * rects.photo.x);
  const py = Math.round(H * rects.photo.y);
  const pw = Math.round(W * rects.photo.w);
  const ph = Math.round(H * rects.photo.h);
  const sx = Math.round(W * rects.spine.x);
  const sw = Math.round(W * rects.spine.w);

  const tile = await h.renderDevelopedTile(photo, pw, ph, env);
  const palette = h.getCachedPhotoPalette(photo, tile, env);
  const studio = deriveDeepStudioSurround(palette);

  // Adaptive matte studio surround (honors explicit dark paper swatches when selected)
  ctx.fillStyle = userDarkTone ? h.getPaperColor(resolvedTone) : studio.bg;
  ctx.fillRect(0, 0, W, H);
  const surroundVignette = ctx.createRadialGradient(W * 0.5, H * 0.45, W * 0.14, W * 0.5, H * 0.5, Math.max(W, H) * 0.75);
  surroundVignette.addColorStop(0, "rgba(255,248,236,0.06)");
  surroundVignette.addColorStop(1, "rgba(0,0,0,0.28)");
  ctx.fillStyle = surroundVignette;
  ctx.fillRect(0, 0, W, H);
  h.paintPaperMicroTexture(ctx, W, H, true, resolvedTone === "black");

  // Centered warm cotton folio card surface
  const cardTone: TemplatePaperTone = resolvedTone === "white" ? "white" : "ivory";
  h.drawInstantCardSurface(ctx, cx, cy, cw, ch, 4, cardTone, W, H);

  // Recessed tall photograph
  h.drawRecessedPhoto(ctx, tile, px, py, pw, ph, 0, false);

  // Cast edge shadow separating photograph and vertical spine
  const spineShadow = ctx.createLinearGradient(sx, 0, sx + 18, 0);
  spineShadow.addColorStop(0, "rgba(26, 18, 12, 0.16)");
  spineShadow.addColorStop(1, "rgba(26, 18, 12, 0)");
  ctx.fillStyle = spineShadow;
  ctx.fillRect(sx, py, 18, ph);

  // Adaptive ink tone for card typography
  const ink = userDarkTone
    ? (resolvedTone === "black" || resolvedTone === "obsidian" ? "#1d1a17" : h.getPaperColor(resolvedTone))
    : studio.ink;

  // Top-left editorial series label over photograph with adaptive contrast
  const subtitle = h.getFieldText(options, "subtitle");
  const topLum = h.sampleRegionLuminance(tile, 0.04, 0.04, 0.7, 0.15);
  const overInk = topLum > 0.46 ? ink : "rgba(248, 243, 234, 0.92)";
  if (subtitle) {
    ctx.save();
    ctx.fillStyle = overInk;
    ctx.font = `400 ${Math.max(24, Math.round(pw * 0.062))}px ${SERIF_STACK}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(subtitle, px + Math.round(pw * 0.055), py + Math.round(ph * 0.036), pw * 0.88);
    ctx.restore();
  }

  // Tactile registration marks along left margin of the plate (+, +, solid dot) with per-mark local contrast
  ctx.save();
  ctx.font = `400 ${Math.max(22, Math.round(pw * 0.055))}px ${MONO_STACK}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const markX = px + Math.round(pw * 0.085);
  const markColorAt = (ry: number) =>
    h.sampleRegionLuminance(tile, 0.03, Math.max(0, ry - 0.04), 0.14, 0.08) > 0.48
      ? ink
      : "rgba(248, 243, 234, 0.92)";
  ctx.fillStyle = markColorAt(0.28);
  ctx.fillText("+", markX, py + Math.round(ph * 0.28));
  ctx.fillStyle = markColorAt(0.59);
  ctx.fillText("+", markX, py + Math.round(ph * 0.59));
  ctx.fillStyle = markColorAt(0.91);
  ctx.beginPath();
  ctx.arc(markX, py + Math.round(ph * 0.91), Math.max(7, Math.round(pw * 0.017)), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Oversized rotated masthead on the right spine (reads downward)
  const title = h.getFieldText(options, "title");
  if (title) {
    ctx.save();
    const maxSpan = Math.round(ch * 0.56);
    let fontSize = Math.round(sw * 0.74);
    const buildFont = (sz: number) =>
      options.titleFont === "instrument-italic"
        ? `400 ${sz}px ${SERIF_STACK}`
        : h.getTitleFontCss(options.titleFont, sz);
    ctx.font = buildFont(fontSize);
    const measured = ctx.measureText(title).width;
    if (measured > maxSpan) {
      fontSize = Math.max(36, Math.floor((fontSize * maxSpan) / measured));
      ctx.font = buildFont(fontSize);
    }
    ctx.translate(sx + Math.round(sw * 0.5), cy + Math.round(ch * 0.055));
    ctx.rotate(Math.PI / 2);
    ctx.fillStyle = ink;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(title, 0, 0, maxSpan);
    ctx.restore();
  }

  // Rotated vertical colophon block at lower right spine
  const colophon = h.getFieldText(options, "colophon");
  if (colophon) {
    ctx.save();
    const lines = colophon.split(/\r?\n/).filter(Boolean).slice(0, 4);
    const colSize = Math.max(15, Math.round(sw * 0.095));
    const lineGap = Math.round(colSize * 1.45);
    const startY = cy + Math.round(ch * 0.67);
    const maxColSpan = Math.round(ch * 0.28);
    ctx.translate(sx + Math.round(sw * 0.52), startY);
    ctx.rotate(Math.PI / 2);
    ctx.fillStyle = ink;
    ctx.globalAlpha = 0.82;
    ctx.font = `500 ${colSize}px ${SANS_STACK}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const totalStack = (lines.length - 1) * lineGap;
    lines.forEach((line, idx) => {
      ctx.fillText(line, 0, -totalStack / 2 + idx * lineGap, maxColSpan);
    });
    ctx.restore();
  }

  h.drawCreditMark(ctx, W / 2, Math.min(H - 26, cy + ch + Math.round((H - (cy + ch)) * 0.56)), creditsText, "rgba(246,240,230,0.62)", options.logoDark);
}

// ---------------------------------------------------------------------------
// A2 · bracket-study (Cotton art paper + monumental parenthetical inset)
// ---------------------------------------------------------------------------
async function drawBracketStudy(
  ctx: CanvasRenderingContext2D,
  options: ComposeRenderOptions,
  creditsText: string,
  env: RenderEnv,
  h: ViralTemplateHelpers,
) {
  const { width: W, height: H } = h.canvasSize(ctx, env.scale);
  const resolvedTone: TemplatePaperTone = options.paperTone ?? "ivory";
  const dark = h.isDarkPaper(resolvedTone);
  const slots = h.getComposedSlotRects("bracket-study", options.aspect);
  const topSlot = slots[0];
  const midSlot = slots[1];
  const fg = dark ? "#f4efe6" : "#181715";
  const muted = dark ? "rgba(244,239,230,0.58)" : "rgba(24,23,21,0.52)";

  // Top wide architectural plate
  const topH = Math.round(H * topSlot.h);
  const topTile = await h.renderDevelopedTile(pickPhoto(options.photos, 0), W, topH, env);
  ctx.drawImage(topTile, 0, 0, W, topH);
  // Crisp hairline paper seam below top plate
  ctx.fillStyle = dark ? "rgba(255,255,255,0.12)" : "rgba(20,18,16,0.14)";
  ctx.fillRect(0, topH, W, 1.5);

  // Header metadata row left & right
  const padX = Math.round(W * 0.045);
  const metaY = topH + Math.round(H * 0.032);
  ctx.save();
  ctx.fillStyle = fg;
  ctx.font = `500 ${Math.max(22, Math.round(W * 0.024))}px ${SANS_STACK}`;
  ctx.textBaseline = "top";
  const topLeft = h.getFieldText(options, "topLeft");
  const topRight = h.getFieldText(options, "topRight");
  if (topLeft) {
    ctx.textAlign = "left";
    ctx.fillText(topLeft, padX, metaY, W * 0.44);
  }
  if (topRight) {
    ctx.textAlign = "right";
    ctx.fillText(topRight, W - padX, metaY, W * 0.44);
  }
  ctx.restore();

  // Central monumental parenthetical study: LeftWord( [Recessed Plate 2] )RightWord
  const mx = Math.round(W * midSlot.x);
  const my = Math.round(H * midSlot.y);
  const mw = Math.round(W * midSlot.w);
  const mh = Math.round(H * midSlot.h);
  const midTile = await h.renderDevelopedTile(pickPhoto(options.photos, 1), mw, mh, env);
  h.drawRecessedPhoto(ctx, midTile, mx, my, mw, mh, 0, dark);

  const leftWord = h.getFieldText(options, "leftWord");
  const rightWord = h.getFieldText(options, "rightWord");
  const midCenterY = my + mh / 2;
  const wordSize = Math.max(54, Math.round(W * 0.072));
  ctx.save();
  ctx.fillStyle = fg;
  ctx.textBaseline = "middle";
  ctx.font = options.titleFont === "instrument-italic"
    ? `400 ${wordSize}px ${SANS_STACK}`
    : h.getTitleFontCss(options.titleFont, wordSize);
  const bracketGap = Math.round(W * 0.016);
  if (leftWord || rightWord) {
    ctx.textAlign = "right";
    ctx.fillText(`${leftWord}(`, mx - bracketGap, midCenterY, mx - padX - bracketGap);
    ctx.textAlign = "left";
    ctx.fillText(`)${rightWord}`, mx + mw + bracketGap, midCenterY, W - padX - (mx + mw + bracketGap));
  }
  ctx.restore();

  // Centered layered-opacity editorial statement below
  const statement = h.getFieldText(options, "title");
  if (statement) {
    const lines = statement.split(/\r?\n/).filter(Boolean).slice(0, 6);
    const stmtSize = Math.max(26, Math.round(W * 0.032));
    const lineH = Math.round(stmtSize * 1.32);
    const startY = my + mh + Math.round(H * 0.068);
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.font = `400 ${stmtSize}px ${SANS_STACK}`;
    lines.forEach((line, idx) => {
      const fadeLine = idx === 2 || idx === 3;
      ctx.fillStyle = fadeLine ? muted : fg;
      ctx.fillText(line.toUpperCase(), W / 2, startY + idx * lineH, W * 0.82);
    });
    ctx.restore();
  }

  // Symmetric micro footer blocks left & right
  const footerText = h.getFieldText(options, "subtitle");
  if (footerText) {
    const fSize = Math.max(15, Math.round(W * 0.0155));
    const fLineH = Math.round(fSize * 1.35);
    const footerY = H - Math.round(H * 0.105);
    ctx.save();
    ctx.fillStyle = fg;
    ctx.globalAlpha = 0.85;
    ctx.font = `500 ${fSize}px ${SANS_STACK}`;
    ctx.textBaseline = "top";
    h.drawWrappedText(ctx, footerText.toUpperCase(), padX, footerY, W * 0.4, fLineH, 4, "left");
    h.drawWrappedText(ctx, footerText.toUpperCase(), W - padX, footerY, W * 0.4, fLineH, 4, "right");
    ctx.restore();
  }

  h.drawCreditMark(ctx, W / 2, H - 24, creditsText, muted, dark ? options.logoDark : options.logoLight);
}

// ---------------------------------------------------------------------------
// A3 · lookbook-inset (9:16 full-bleed hero + floating museum lookbook card)
// ---------------------------------------------------------------------------
async function drawLookbookInset(
  ctx: CanvasRenderingContext2D,
  options: ComposeRenderOptions,
  creditsText: string,
  env: RenderEnv,
  h: ViralTemplateHelpers,
) {
  const { width: W, height: H } = h.canvasSize(ctx, env.scale);
  const resolvedTone: TemplatePaperTone = options.paperTone ?? "ivory";
  const cardDark = h.isDarkPaper(resolvedTone);
  const { card, insetPhoto } = getLookbookInsetRects(options.aspect);

  // Full-bleed atmospheric primary hero
  const heroTile = await h.renderDevelopedTile(pickPhoto(options.photos, 0), W, H, env);
  ctx.drawImage(heroTile, 0, 0, W, H);

  // Soft bottom editorial vignette for colophon readability
  const vig = ctx.createLinearGradient(0, H * 0.65, 0, H);
  vig.addColorStop(0, "rgba(10, 10, 12, 0)");
  vig.addColorStop(1, "rgba(10, 10, 12, 0.48)");
  ctx.fillStyle = vig;
  ctx.fillRect(0, H * 0.65, W, H * 0.35);

  const cx = Math.round(W * card.x);
  const cy = Math.round(H * card.y);
  const cw = Math.round(W * card.w);
  const ch = Math.round(H * card.h);
  const ih = Math.round(H * insetPhoto.h);

  // Floating tactile museum card
  h.drawInstantCardSurface(ctx, cx, cy, cw, ch, 4, resolvedTone, W, H);

  // Inset detail photograph flush to top of card
  const detailTile = await h.renderDevelopedTile(pickPhoto(options.photos, 1), cw, ih, env);
  ctx.save();
  ctx.beginPath();
  ctx.rect(cx, cy, cw, ih);
  ctx.clip();
  ctx.drawImage(detailTile, cx, cy, cw, ih);
  ctx.restore();

  // Card lower typography zone
  const bodyTop = cy + ih;
  const bodyH = ch - ih;
  const padX = Math.round(cw * 0.056);
  const fg = cardDark ? "#f4efe6" : "#1c1916";
  const muted = cardDark ? "rgba(244,239,230,0.68)" : "rgba(28,25,22,0.66)";

  // Top metadata row inside card
  const metaSize = Math.max(15, Math.round(cw * 0.023));
  ctx.save();
  ctx.fillStyle = fg;
  ctx.font = `600 ${metaSize}px ${MONO_STACK}`;
  ctx.textBaseline = "top";
  const topLeft = h.getFieldText(options, "topLeft");
  const topRight = h.getFieldText(options, "topRight");
  if (topLeft) {
    ctx.textAlign = "left";
    ctx.fillText(topLeft, cx + padX, bodyTop + Math.round(bodyH * 0.085), cw * 0.46);
  }
  if (topRight) {
    ctx.font = `500 ${Math.max(13, Math.round(metaSize * 0.88))}px ${MONO_STACK}`;
    h.drawWrappedText(ctx, topRight.toUpperCase(), cx + cw - padX, bodyTop + Math.round(bodyH * 0.08), cw * 0.44, Math.round(metaSize * 1.18), 2, "right");
  }
  ctx.restore();

  // Bold stacked headline
  const title = h.getFieldText(options, "title");
  if (title) {
    const headSize = Math.max(32, Math.round(cw * 0.068));
    ctx.save();
    ctx.fillStyle = fg;
    ctx.font = options.titleFont === "instrument-italic"
      ? `600 ${headSize}px ${SANS_STACK}`
      : h.getTitleFontCss(options.titleFont, headSize);
    ctx.textBaseline = "top";
    h.drawWrappedText(ctx, title.toUpperCase(), cx + padX, bodyTop + Math.round(bodyH * 0.255), cw * 0.84, Math.round(headSize * 1.1), 3, "left");
    ctx.restore();
  }

  // Accent terracotta square + crisp hairline rule
  const ruleY = bodyTop + Math.round(bodyH * 0.68);
  const sqSize = Math.max(14, Math.round(cw * 0.028));
  ctx.fillStyle = "#9e342d";
  ctx.fillRect(cx + cw - padX - sqSize, ruleY - sqSize - 10, sqSize, sqSize);
  ctx.fillStyle = cardDark ? "rgba(244,239,230,0.28)" : "rgba(28,25,22,0.34)";
  ctx.fillRect(cx + padX, ruleY, cw - padX * 2, 1.5);

  // Editorial paragraph below rule
  const body = h.getFieldText(options, "body");
  if (body) {
    const bSize = Math.max(15, Math.round(cw * 0.022));
    ctx.save();
    ctx.fillStyle = muted;
    ctx.font = `400 ${bSize}px ${SANS_STACK}`;
    ctx.textBaseline = "top";
    h.drawWrappedText(ctx, body, cx + padX, ruleY + Math.round(bodyH * 0.055), cw - padX * 2, Math.round(bSize * 1.38), 3, "left");
    ctx.restore();
  }

  // Bottom colophon over hero with adaptive luminance contrast
  const botLum = h.sampleRegionLuminance(heroTile, 0.25, 0.86, 0.5, 0.12);
  const botColor = botLum > 0.62 ? "rgba(24,20,16,0.82)" : "rgba(248,243,234,0.84)";
  const subtitle = h.getFieldText(options, "subtitle");
  if (subtitle) {
    ctx.save();
    ctx.fillStyle = botColor;
    ctx.font = `400 ${Math.max(18, Math.round(W * 0.021))}px ${SANS_STACK}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(subtitle, W / 2, Math.min(H - 64, cy + ch + Math.round((H - (cy + ch)) * 0.44)), W * 0.72);
    ctx.restore();
  }

  h.drawCreditMark(ctx, W / 2, H - 28, creditsText, botLum > 0.62 ? "rgba(24,20,16,0.56)" : "rgba(248,243,234,0.56)", botLum > 0.62 ? options.logoLight : options.logoDark);
}

// ---------------------------------------------------------------------------
// A4 · studio-plate (1:1 museum exhibition plate with rotated studio mark)
// ---------------------------------------------------------------------------
async function drawStudioPlate(
  ctx: CanvasRenderingContext2D,
  options: ComposeRenderOptions,
  creditsText: string,
  env: RenderEnv,
  h: ViralTemplateHelpers,
) {
  const { width: W, height: H } = h.canvasSize(ctx, env.scale);
  const resolvedTone: TemplatePaperTone = options.paperTone ?? "ivory";
  const userDarkTone = h.isDarkPaper(resolvedTone);
  const photo = pickPhoto(options.photos, 0);
  const rects = getStudioPlateRects(options.aspect);
  const cx = Math.round(W * rects.card.x);
  const cy = Math.round(H * rects.card.y);
  const cw = Math.round(W * rects.card.w);
  const ch = Math.round(H * rects.card.h);
  const px = Math.round(W * rects.photo.x);
  const py = Math.round(H * rects.photo.y);
  const pw = Math.round(W * rects.photo.w);
  const ph = Math.round(H * rects.photo.h);
  const sx = Math.round(W * rects.spine.x);
  const sw = Math.round(W * rects.spine.w);

  const tile = await h.renderDevelopedTile(photo, pw, ph, env);
  const palette = h.getCachedPhotoPalette(photo, tile, env);
  const studio = deriveDeepStudioSurround(palette);

  // Rich adaptive matte surround + micro grain
  ctx.fillStyle = userDarkTone ? h.getPaperColor(resolvedTone) : studio.bg;
  ctx.fillRect(0, 0, W, H);
  h.paintPaperMicroTexture(ctx, W, H, true, resolvedTone === "black");

  // Centered exhibition plate card
  const cardTone: TemplatePaperTone = resolvedTone === "white" ? "white" : "ivory";
  h.drawInstantCardSurface(ctx, cx, cy, cw, ch, 3, cardTone, W, H);

  // Beveled recessed print
  h.drawRecessedPhoto(ctx, tile, px, py, pw, ph, 0, false);

  // Subtle corner registration glyph top-left of print
  const tlLum = h.sampleRegionLuminance(tile, 0.04, 0.04, 0.2, 0.2);
  const glyphCol = tlLum > 0.55 ? "rgba(28, 22, 16, 0.62)" : "rgba(255, 252, 246, 0.85)";
  ctx.save();
  ctx.strokeStyle = glyphCol;
  ctx.lineWidth = 2.5;
  const gx = px + Math.round(pw * 0.06);
  const gy = py + Math.round(ph * 0.055);
  ctx.beginPath();
  ctx.arc(gx, gy, 10, -Math.PI * 0.2, Math.PI * 0.8);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(gx - 12, gy + 8);
  ctx.lineTo(gx + 12, gy - 8);
  ctx.stroke();
  ctx.restore();

  // Bottom-left handle dot stamp inside photo
  const handle = h.getFieldText(options, "handle");
  if (handle) {
    const blLum = h.sampleRegionLuminance(tile, 0.04, 0.86, 0.5, 0.12);
    const stampCol = blLum > 0.6 ? "rgba(24,20,16,0.85)" : "rgba(255,252,246,0.9)";
    const hy = py + ph - Math.round(ph * 0.045);
    const hx = px + Math.round(pw * 0.055);
    ctx.save();
    ctx.fillStyle = stampCol;
    ctx.beginPath();
    ctx.arc(hx, hy, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = `500 ${Math.max(15, Math.round(pw * 0.042))}px ${SANS_STACK}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(handle, hx + 14, hy, pw * 0.72);
    ctx.restore();
  }

  const ink = userDarkTone
    ? (resolvedTone === "black" || resolvedTone === "obsidian" ? "#1e1a16" : h.getPaperColor(resolvedTone))
    : studio.ink;

  // Right vertical column: rotated bold Studio® mark + italic subtitle + vertical paragraph
  const title = h.getFieldText(options, "title");
  if (title) {
    ctx.save();
    const maxSpan = Math.round(ch * 0.34);
    let sz = Math.round(sw * 0.52);
    ctx.font = `600 ${sz}px ${SANS_STACK}`;
    const label = title.endsWith("®") ? title : `${title}®`;
    const mw = ctx.measureText(label).width;
    if (mw > maxSpan) {
      sz = Math.max(26, Math.floor((sz * maxSpan) / mw));
      ctx.font = `600 ${sz}px ${SANS_STACK}`;
    }
    ctx.translate(sx + Math.round(sw * 0.52), cy + Math.round(ch * 0.055));
    ctx.rotate(Math.PI / 2);
    ctx.fillStyle = ink;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(label, 0, 0, maxSpan);
    ctx.restore();
  }

  const subtitle = h.getFieldText(options, "subtitle");
  if (subtitle) {
    ctx.save();
    ctx.translate(sx + Math.round(sw * 0.52), cy + Math.round(ch * 0.42));
    ctx.rotate(Math.PI / 2);
    ctx.fillStyle = ink;
    ctx.globalAlpha = 0.82;
    ctx.font = `italic 400 ${Math.max(22, Math.round(sw * 0.19))}px ${SERIF_STACK}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(subtitle, 0, 0, Math.round(ch * 0.19));
    ctx.restore();
  }

  const body = h.getFieldText(options, "body");
  if (body) {
    ctx.save();
    const bSize = Math.max(13, Math.round(sw * 0.105));
    const lineH = Math.round(bSize * 1.32);
    const maxSpan = Math.round(ch * 0.34);
    ctx.translate(sx + Math.round(sw * 0.52), cy + Math.round(ch * 0.61));
    ctx.rotate(Math.PI / 2);
    ctx.fillStyle = ink;
    ctx.globalAlpha = 0.8;
    ctx.font = `400 ${bSize}px ${SANS_STACK}`;
    ctx.textBaseline = "top";
    ctx.translate(0, -lineH * 1.6);
    h.drawWrappedText(ctx, body, 0, 0, maxSpan, lineH, 4, "left");
    ctx.restore();
  }

  h.drawCreditMark(ctx, W / 2, Math.min(H - 22, cy + ch + Math.round((H - (cy + ch)) * 0.56)), creditsText, "rgba(246,240,230,0.58)", options.logoDark);
}

// ---------------------------------------------------------------------------
// A5 · edition-grid (Tactile reeded/fluted glass refraction + specimen aperture)
// ---------------------------------------------------------------------------
async function drawEditionGrid(
  ctx: CanvasRenderingContext2D,
  options: ComposeRenderOptions,
  creditsText: string,
  env: RenderEnv,
  h: ViralTemplateHelpers,
) {
  const { width: W, height: H } = h.canvasSize(ctx, env.scale);
  const photo = pickPhoto(options.photos, 0);
  const [slot] = h.getComposedSlotRects("edition-grid", options.aspect);

  // Atmospheric full-bleed base photo
  const bgTile = await h.renderDevelopedTile(photo, W, H, env);
  h.drawSoftBackdrop(ctx, bgTile, W, H, 0.24, env);
  ctx.save();
  ctx.globalAlpha = 0.42;
  ctx.drawImage(bgTile, 0, 0, W, H);
  ctx.restore();

  // Tactile reeded/fluted glass vertical & micro-ribbed diffraction overlay
  ctx.save();
  const fluteCount = 36;
  const fluteW = W / fluteCount;
  for (let i = 0; i < fluteCount; i++) {
    const fx = i * fluteW;
    const fg = ctx.createLinearGradient(fx, 0, fx + fluteW, 0);
    fg.addColorStop(0, "rgba(255, 250, 238, 0.06)");
    fg.addColorStop(0.28, "rgba(18, 20, 16, 0.12)");
    fg.addColorStop(0.62, "rgba(255, 252, 244, 0.08)");
    fg.addColorStop(1, "rgba(12, 14, 12, 0.1)");
    ctx.fillStyle = fg;
    ctx.fillRect(fx, 0, fluteW, H);
  }
  // Fine horizontal optical scanlines (subtle textured glass finish like reference)
  ctx.fillStyle = "rgba(248, 242, 224, 0.045)";
  for (let y = 0; y < H; y += 4) {
    ctx.fillRect(0, y, W, 1);
  }
  ctx.restore();

  // Gentle vignette + tactile grain
  const vig = ctx.createLinearGradient(0, 0, 0, H);
  vig.addColorStop(0, "rgba(18, 20, 16, 0.34)");
  vig.addColorStop(0.45, "rgba(18, 20, 16, 0.1)");
  vig.addColorStop(1, "rgba(14, 16, 12, 0.44)");
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, W, H);
  h.paintPaperMicroTexture(ctx, W, H, true, false);

  // Fine architectural hairline grid (4 vertical rails + 5 horizontal rails)
  ctx.save();
  ctx.strokeStyle = "rgba(246, 236, 208, 0.24)";
  ctx.lineWidth = 1.25;
  const vRails = [0.138, 0.45, 0.875];
  const hRails = [0.195, 0.455, 0.74, 0.965];
  for (const vr of vRails) {
    const x = Math.round(W * vr) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, H);
    ctx.stroke();
  }
  for (const hr of hRails) {
    const y = Math.round(H * hr) + 0.5;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }
  ctx.restore();

  const cream = "#f3e8ca";
  const creamSoft = "rgba(243, 232, 202, 0.88)";

  // Bold oversized masthead with crisp top breathing room
  const title = h.getFieldText(options, "title");
  if (title) {
    ctx.save();
    const headSize = Math.round(W * 0.132);
    ctx.fillStyle = cream;
    ctx.font = options.titleFont === "instrument-italic"
      ? `500 ${headSize}px ${SANS_STACK}`
      : h.getTitleFontCss(options.titleFont, headSize);
    ctx.textBaseline = "top";
    h.drawTrackedText(ctx, title.toUpperCase(), W * 0.02, Math.round(H * 0.024), Math.round(W * 0.012), "left", W * 0.96);
    ctx.restore();
  }

  // Editorial notes aligned to architectural rails
  const noteSize = Math.max(17, Math.round(W * 0.018));
  const noteLH = Math.round(noteSize * 1.38);
  ctx.save();
  ctx.fillStyle = creamSoft;
  ctx.font = `500 ${noteSize}px ${SANS_STACK}`;
  ctx.textBaseline = "top";

  const lead = h.getFieldText(options, "lead");
  if (lead) {
    h.drawWrappedText(ctx, lead.toUpperCase(), Math.round(W * 0.025), Math.round(H * 0.152), W * 0.84, noteLH, 2, "left");
  }
  const midNote = h.getFieldText(options, "midNote");
  if (midNote) {
    h.drawWrappedText(ctx, midNote.toUpperCase(), Math.round(W * 0.145), Math.round(H * 0.295), W * 0.52, noteLH, 3, "left");
  }
  const subtitle = h.getFieldText(options, "subtitle");
  if (subtitle) {
    ctx.textAlign = "center";
    ctx.fillText(subtitle.toUpperCase(), Math.round(W * 0.54), Math.round(H * 0.415), W * 0.72);
  }
  ctx.restore();

  // Crisp recessed central specimen aperture with razor-thin cream border
  const ax = Math.round(W * slot.x);
  const ay = Math.round(H * slot.y);
  const aw = Math.round(W * slot.w);
  const ah = Math.round(H * slot.h);
  const sharpTile = await h.renderDevelopedTile(photo, aw, ah, env);
  h.drawRecessedPhoto(ctx, sharpTile, ax, ay, aw, ah, 0, true);
  ctx.save();
  ctx.strokeStyle = "rgba(248, 242, 224, 0.82)";
  ctx.lineWidth = 2;
  ctx.strokeRect(ax, ay, aw, ah);
  ctx.restore();

  // Lower editorial callout & bold bottom-right maker signature
  const footerNote = h.getFieldText(options, "footerNote");
  if (footerNote) {
    ctx.save();
    ctx.fillStyle = creamSoft;
    ctx.font = `500 ${noteSize}px ${SANS_STACK}`;
    ctx.textBaseline = "top";
    h.drawWrappedText(ctx, footerNote.toUpperCase(), Math.round(W * 0.52), ay + ah + Math.round(H * 0.035), W * 0.4, noteLH, 2, "left");
    ctx.restore();
  }

  const credit = h.getFieldText(options, "credit");
  if (credit) {
    ctx.save();
    ctx.fillStyle = cream;
    ctx.font = `600 ${Math.round(W * 0.052)}px ${SANS_STACK}`;
    ctx.textAlign = "right";
    ctx.textBaseline = "bottom";
    ctx.fillText(credit.toUpperCase(), Math.round(W * 0.96), H - Math.round(H * 0.032), W * 0.45);
    ctx.restore();
  }

  h.drawCreditMark(ctx, Math.round(W * 0.28), H - 24, creditsText, "rgba(243,232,202,0.52)", options.logoDark);
}

// ---------------------------------------------------------------------------
// A6 · atelier-broadsheet (Vintage folded newsprint + crisp editorial plate)
// ---------------------------------------------------------------------------
async function drawAtelierBroadsheet(
  ctx: CanvasRenderingContext2D,
  options: ComposeRenderOptions,
  creditsText: string,
  env: RenderEnv,
  h: ViralTemplateHelpers,
) {
  const { width: W, height: H } = h.canvasSize(ctx, env.scale);
  const resolvedTone: TemplatePaperTone = options.paperTone ?? "ivory";
  const dark = h.isDarkPaper(resolvedTone);
  const { card, photo: photoRect } = getAtelierBroadsheetRects(options.aspect);

  // Subtle ghosted newsprint multi-column broadsheet wash behind the card
  ctx.save();
  const cols = 4;
  const padX = Math.round(W * 0.045);
  const colGap = Math.round(W * 0.025);
  const colW = (W - padX * 2 - colGap * (cols - 1)) / cols;
  ctx.fillStyle = dark ? "rgba(244, 239, 230, 0.045)" : "rgba(38, 34, 28, 0.052)";
  ctx.font = `400 13px Georgia, serif`;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  const ghostLines = [
    "THE SUNDAY ARCHIVE · EDITION OF QUIET LIGHT",
    "In an age of hurried captures and fleeting feeds,",
    "a deliberate print holds stillness across seasons.",
    "Meter for the shadows, wait for the room to settle,",
    "and let silver grain keep the quiet truth intact.",
    "NOTES FROM THE DARKROOM · ANALOG STUDY NO. 09",
    "Cotton rag paper carries warmth and subtle texture",
    "that flat backlit screens rarely remember today.",
  ];
  for (let c = 0; c < cols; c++) {
    const gx = padX + c * (colW + colGap);
    let gy = Math.round(H * 0.035);
    let lineIdx = c * 2;
    while (gy < H - 30) {
      const txt = ghostLines[lineIdx % ghostLines.length];
      ctx.fillText(txt, gx, gy, colW);
      gy += lineIdx % 7 === 0 ? 28 : 19;
      lineIdx++;
    }
  }
  ctx.restore();

  // Tactile newsprint fold creases & linen fibers
  h.drawPaperFoldCreases(ctx, 0, 0, W, H, [0.5], [0.5], dark ? 0.04 : 0.07);

  // Centered crisp editorial card inset
  const cx = Math.round(W * card.x);
  const cy = Math.round(H * card.y);
  const cw = Math.round(W * card.w);
  const ch = Math.round(H * card.h);
  const cardTone: TemplatePaperTone = dark ? resolvedTone : "white";
  h.drawInstantCardSurface(ctx, cx, cy, cw, ch, 3, cardTone, W, H);

  const px = Math.round(W * photoRect.x);
  const py = Math.round(H * photoRect.y);
  const pw = Math.round(W * photoRect.w);
  const ph = Math.round(H * photoRect.h);
  const fg = dark ? "#f5efe6" : "#181715";
  const muted = dark ? "rgba(245,239,230,0.72)" : "rgba(24,23,21,0.74)";

  // Classic double-rule masthead inside card above photo
  const mastTop = cy + Math.round(ch * 0.034);
  const kicker = h.getFieldText(options, "kicker");
  const title = h.getFieldText(options, "title");
  if (kicker) {
    ctx.save();
    ctx.fillStyle = fg;
    ctx.font = `500 ${Math.max(15, Math.round(cw * 0.032))}px ${SANS_STACK}`;
    ctx.textBaseline = "top";
    h.drawWrappedText(ctx, kicker.toUpperCase(), px, mastTop, pw * 0.34, Math.round(cw * 0.038), 2, "left");
    ctx.restore();
  }
  if (title) {
    ctx.save();
    ctx.fillStyle = fg;
    const tSize = Math.max(20, Math.round(cw * 0.044));
    ctx.font = options.titleFont === "instrument-italic"
      ? `700 ${tSize}px ${SANS_STACK}`
      : h.getTitleFontCss(options.titleFont, tSize);
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.fillText(title.toUpperCase(), px + pw, mastTop + Math.round(ch * 0.036), pw * 0.66);
    ctx.restore();
  }

  // Fine double hairline rule directly above photo
  ctx.fillStyle = dark ? "rgba(245,239,230,0.22)" : "rgba(24,23,21,0.22)";
  ctx.fillRect(px, py - 10, pw, 1.5);
  ctx.fillRect(px, py - 6, pw, 0.8);

  // Recessed vertical editorial plate
  const tile = await h.renderDevelopedTile(pickPhoto(options.photos, 0), pw, ph, env);
  h.drawRecessedPhoto(ctx, tile, px, py, pw, ph, 0, dark);

  // Two-column editorial footer below plate
  const footTop = py + ph + Math.round(ch * 0.028);
  const subtitle = h.getFieldText(options, "subtitle");
  const body = h.getFieldText(options, "body");
  if (subtitle) {
    const kSize = Math.max(15, Math.round(cw * 0.029));
    ctx.save();
    ctx.fillStyle = fg;
    ctx.font = `700 ${kSize}px ${SANS_STACK}`;
    ctx.textBaseline = "top";
    h.drawWrappedText(ctx, subtitle.toUpperCase(), px, footTop, pw * 0.4, Math.round(kSize * 1.2), 4, "left");
    ctx.restore();
  }
  if (body) {
    const bSize = Math.max(14, Math.round(cw * 0.0255));
    ctx.save();
    ctx.fillStyle = muted;
    ctx.font = `400 ${bSize}px Georgia, serif`;
    ctx.textBaseline = "top";
    h.drawWrappedText(ctx, body, px + pw, footTop, pw * 0.56, Math.round(bSize * 1.32), 5, "right");
    ctx.restore();
  }

  h.drawCreditMark(ctx, W / 2, H - 24, creditsText, muted, dark ? options.logoDark : options.logoLight);
}

// ---------------------------------------------------------------------------
// B1 · monthly-calendar (Cotton archival wall calendar with 7 photo days)
// ---------------------------------------------------------------------------
async function drawMonthlyCalendar(
  ctx: CanvasRenderingContext2D,
  options: ComposeRenderOptions,
  creditsText: string,
  env: RenderEnv,
  h: ViralTemplateHelpers,
) {
  const { width: W, height: H } = h.canvasSize(ctx, env.scale);
  const resolvedTone: TemplatePaperTone = options.paperTone ?? "ivory";
  const dark = h.isDarkPaper(resolvedTone);
  const fg = dark ? "#f5efe6" : "#1c1915";
  const muted = dark ? "rgba(245,239,230,0.56)" : "rgba(28,25,21,0.52)";
  const ruleColor = dark ? "rgba(245,239,230,0.16)" : "rgba(28,25,21,0.14)";
  const sundayRed = dark ? "#e26a5a" : "#b33b2e";

  // Tactile wall-calendar punched binding holes & brass eyelet rings at top
  const holeY = Math.round(H * 0.042);
  for (const fx of [0.22, 0.5, 0.78]) {
    const hx = Math.round(W * fx);
    ctx.save();
    ctx.fillStyle = dark ? "#070708" : "#c8c0b2";
    ctx.beginPath();
    ctx.arc(hx, holeY, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = dark ? "rgba(218,186,128,0.45)" : "rgba(138,108,68,0.42)";
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(hx, holeY, 12.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  const grid = getMonthlyCalendarGrid(options.aspect);
  const leftX = Math.round(W * grid.marginX);
  const gridW = Math.round(W * grid.gridW);
  const title = h.getFieldText(options, "title");
  const subtitle = h.getFieldText(options, "subtitle");
  const parsed = h.parseCalendarRecapMonth(title || "October 2026");

  // Editorial Instrument Serif month + year header
  if (title) {
    ctx.save();
    const headSize = Math.max(64, Math.round(W * 0.082));
    ctx.fillStyle = fg;
    ctx.font = options.titleFont === "instrument-italic"
      ? `italic 400 ${headSize}px ${SERIF_STACK}`
      : h.getTitleFontCss(options.titleFont, headSize);
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(title, leftX, Math.round(H * 0.092), gridW * 0.76);
    ctx.restore();
  }

  // Right-aligned archival edition tag (year / days count)
  ctx.save();
  ctx.fillStyle = muted;
  ctx.font = `500 18px ${MONO_STACK}`;
  ctx.textAlign = "right";
  ctx.textBaseline = "top";
  ctx.fillText(`NO. ${String(parsed.monthIndex + 1).padStart(2, "0")} / 12`, leftX + gridW, Math.round(H * 0.112));
  ctx.fillText(`${parsed.daysInMonth} DAYS`, leftX + gridW, Math.round(H * 0.138));
  ctx.restore();

  if (subtitle) {
    ctx.save();
    ctx.fillStyle = muted;
    ctx.font = `500 18px ${MONO_STACK}`;
    ctx.textBaseline = "top";
    h.drawTrackedText(ctx, subtitle.toUpperCase(), leftX, Math.round(H * 0.192), 2.2, "left", gridW);
    ctx.restore();
  }

  // Weekday header row (M T W T F S S)
  const weekdayY = Math.round(H * (grid.startY - 0.042));
  ctx.fillStyle = ruleColor;
  ctx.fillRect(leftX, weekdayY - 12, gridW, 1.5);
  const daysHeader = ["M", "T", "W", "T", "F", "S", "S"];
  const cellW = Math.round(W * grid.cellW);
  const cellH = Math.round(H * grid.cellH);
  const gapX = Math.round(W * grid.gapX);
  const gapY = Math.round(H * grid.gapY);
  const startY = Math.round(H * grid.startY);

  ctx.save();
  ctx.font = `600 17px ${MONO_STACK}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  daysHeader.forEach((lbl, col) => {
    const cx = leftX + col * (cellW + gapX) + cellW / 2;
    ctx.fillStyle = col === 6 ? sundayRed : muted;
    ctx.fillText(lbl, cx, weekdayY + 12);
  });
  ctx.restore();
  ctx.fillStyle = ruleColor;
  ctx.fillRect(leftX, startY - 10, gridW, 1);

  // Map 7 curated photo days onto real calendar cells
  const photoByDay = new Map<number, number>();
  MONTHLY_CALENDAR_CURATED_DAYS.forEach((d, idx) => {
    const clamped = Math.min(d, parsed.daysInMonth);
    photoByDay.set(clamped, idx);
  });

  // Render every day cell (1..daysInMonth)
  for (let day = 1; day <= parsed.daysInMonth; day++) {
    const offset = parsed.startCol + (day - 1);
    const col = offset % 7;
    const row = Math.floor(offset / 7);
    if (row > 5) break;
    const x = leftX + col * (cellW + gapX);
    const y = startY + row * (cellH + gapY);
    const photoIdx = photoByDay.get(day);

    if (photoIdx !== undefined) {
      const tile = await h.renderDevelopedTile(pickPhoto(options.photos, photoIdx), cellW, cellH, env);
      h.drawRecessedPhoto(ctx, tile, x, y, cellW, cellH, 4, dark);
      // Crisp translucent archival date badge top-left inside photo cell
      ctx.save();
      ctx.fillStyle = "rgba(18, 16, 14, 0.62)";
      ctx.beginPath();
      ctx.roundRect(x + 6, y + 6, 30, 22, 4);
      ctx.fill();
      ctx.fillStyle = "#f7f3eb";
      ctx.font = `600 13px ${MONO_STACK}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(day).padStart(2, "0"), x + 21, y + 17);
      ctx.restore();
    } else {
      // Refined tabular calendar cell with crisp hairline corner accent
      ctx.save();
      ctx.strokeStyle = ruleColor;
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, cellW - 1, cellH - 1);
      ctx.fillStyle = col === 6 ? sundayRed : fg;
      ctx.globalAlpha = col === 6 ? 0.85 : 0.72;
      ctx.font = `500 ${Math.max(19, Math.round(cellW * 0.21))}px ${MONO_STACK}`;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText(String(day).padStart(2, "0"), x + 10, y + 10);
      ctx.restore();
    }
  }

  // Quiet bottom reflection & credit mark
  const footer = h.getFieldText(options, "footer");
  if (footer) {
    ctx.save();
    ctx.fillStyle = fg;
    ctx.globalAlpha = 0.82;
    ctx.font = `italic 400 ${Math.max(24, Math.round(W * 0.028))}px ${SERIF_STACK}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(footer, W / 2, H - 108, gridW);
    ctx.restore();
  }

  h.drawCreditMark(ctx, W / 2, H - 28, creditsText, muted, dark ? options.logoDark : options.logoLight);
}

// ---------------------------------------------------------------------------
// B2 · year-in-film (12-month cream archival index sheet with barcode)
// ---------------------------------------------------------------------------
async function drawYearInFilm(
  ctx: CanvasRenderingContext2D,
  options: ComposeRenderOptions,
  creditsText: string,
  env: RenderEnv,
  h: ViralTemplateHelpers,
) {
  const { width: W, height: H } = h.canvasSize(ctx, env.scale);
  const resolvedTone: TemplatePaperTone = options.paperTone ?? "ivory";
  const dark = h.isDarkPaper(resolvedTone);
  const fg = dark ? "#f5efe6" : "#1d1a16";
  const muted = dark ? "rgba(245,239,230,0.56)" : "rgba(29,26,22,0.54)";
  const ruleCol = dark ? "rgba(245,239,230,0.18)" : "rgba(29,26,22,0.16)";

  // Subtle vertical archival center fold crease
  h.drawPaperFoldCreases(ctx, 0, 0, W, H, [], [0.51], dark ? 0.03 : 0.055);

  const slots = h.getComposedSlotRects("year-in-film", options.aspect);
  const leftX = Math.round(W * slots[0].x);
  const rightX = Math.round(W * (slots[2].x + slots[2].w));
  const spanW = rightX - leftX;

  // Masthead + double archival rule
  const title = h.getFieldText(options, "title");
  if (title) {
    ctx.save();
    const tSize = Math.max(46, Math.round(W * 0.056));
    ctx.fillStyle = fg;
    ctx.font = options.titleFont === "instrument-italic"
      ? `italic 400 ${tSize}px ${SERIF_STACK}`
      : h.getTitleFontCss(options.titleFont, tSize);
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(title, leftX, Math.round(H * 0.044), spanW * 0.74);
    ctx.restore();
  }

  const subtitle = h.getFieldText(options, "subtitle");
  if (subtitle) {
    ctx.save();
    ctx.fillStyle = muted;
    ctx.font = `500 16px ${MONO_STACK}`;
    ctx.textBaseline = "top";
    h.drawTrackedText(ctx, subtitle.toUpperCase(), leftX, Math.round(H * 0.108), 2, "left", spanW * 0.65);
    ctx.restore();
  }

  // Right-side archival sheet stamp
  ctx.save();
  ctx.fillStyle = muted;
  ctx.font = `600 15px ${MONO_STACK}`;
  ctx.textAlign = "right";
  ctx.textBaseline = "top";
  ctx.fillText("SHEET 01 / XII", rightX, Math.round(H * 0.056));
  ctx.fillText("ARCHIVAL PROOF", rightX, Math.round(H * 0.08));
  ctx.restore();

  const headerRuleY = Math.round(H * slots[0].y) - 18;
  ctx.fillStyle = ruleCol;
  ctx.fillRect(leftX, headerRuleY - 4, spanW, 1.5);
  ctx.fillRect(leftX, headerRuleY, spanW, 0.8);

  const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  for (let i = 0; i < 12; i++) {
    const slot = slots[i];
    const x = Math.round(W * slot.x);
    const y = Math.round(H * slot.y);
    const w = Math.round(W * slot.w);
    const ht = Math.round(H * slot.h);
    const tile = await h.renderDevelopedTile(pickPhoto(options.photos, i), w, ht, env);
    h.drawRecessedPhoto(ctx, tile, x, y, w, ht, 2, dark);

    // Crisp monospace month label + frame index below each plate
    ctx.save();
    ctx.fillStyle = fg;
    ctx.font = `600 16px ${MONO_STACK}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(MONTHS[i], x, y + ht + 7);
    ctx.fillStyle = muted;
    ctx.font = `500 14px ${MONO_STACK}`;
    ctx.textAlign = "right";
    ctx.fillText(String(i + 1).padStart(2, "0"), x + w, y + ht + 8);
    ctx.restore();
  }

  // Footer rule + note + compact archive barcode
  const footRuleY = Math.round(H * 0.885);
  ctx.fillStyle = ruleCol;
  ctx.fillRect(leftX, footRuleY, spanW, 1);

  const footer = h.getFieldText(options, "footer");
  if (footer) {
    ctx.save();
    ctx.fillStyle = muted;
    ctx.font = `500 16px ${MONO_STACK}`;
    ctx.textBaseline = "middle";
    h.drawTrackedText(ctx, footer.toUpperCase(), leftX, footRuleY + 28, 1.8, "left", spanW * 0.65);
    ctx.restore();
  }

  const barW = Math.round(spanW * 0.24);
  h.drawCompactBarcode(ctx, rightX - barW, footRuleY + 12, barW, 30, dark ? "rgba(245,239,230,0.72)" : "rgba(29,26,22,0.78)");
  h.drawCreditMark(ctx, W / 2, H - 24, creditsText, muted, dark ? options.logoDark : options.logoLight);
}

// ---------------------------------------------------------------------------
// B3 · boarding-pass (9:16 tactile airline cardstock stub over soft backdrop)
// ---------------------------------------------------------------------------
async function drawBoardingPass(
  ctx: CanvasRenderingContext2D,
  options: ComposeRenderOptions,
  creditsText: string,
  env: RenderEnv,
  h: ViralTemplateHelpers,
) {
  const { width: W, height: H } = h.canvasSize(ctx, env.scale);
  const resolvedTone: TemplatePaperTone = options.paperTone ?? "ivory";
  const cardDark = h.isDarkPaper(resolvedTone);
  const { card, tearY: tearNorm, padX: padNorm, heroPhoto, stubPhoto } = getBoardingPassRects(options.aspect);
  const photo0 = pickPhoto(options.photos, 0);
  const photo1 = pickPhoto(options.photos, 1);

  // Atmospheric blurred dark backdrop from primary photo
  const bgTile = await h.renderDevelopedTile(photo0, 320, Math.round((320 * H) / W), env);
  h.drawSoftBackdrop(ctx, bgTile, W, H, 0.42, env);
  h.paintPaperMicroTexture(ctx, W, H, true, false);

  const cx = Math.round(W * card.x);
  const cy = Math.round(H * card.y);
  const cw = Math.round(W * card.w);
  const ch = Math.round(H * card.h);
  const tearY = Math.round(H * tearNorm);
  const padX = Math.round(W * padNorm);
  const rad = Math.round(cw * 0.028);
  const notchR = Math.round(cw * 0.036);

  // Helper tracing boarding pass silhouette with semicircular die-cut side tear notches
  const traceTicketPath = () => {
    ctx.beginPath();
    ctx.moveTo(cx + rad, cy);
    ctx.lineTo(cx + cw - rad, cy);
    ctx.quadraticCurveTo(cx + cw, cy, cx + cw, cy + rad);
    ctx.lineTo(cx + cw, tearY - notchR);
    ctx.arc(cx + cw, tearY, notchR, -Math.PI / 2, Math.PI / 2, true);
    ctx.lineTo(cx + cw, cy + ch - rad);
    ctx.quadraticCurveTo(cx + cw, cy + ch, cx + cw - rad, cy + ch);
    ctx.lineTo(cx + rad, cy + ch);
    ctx.quadraticCurveTo(cx, cy + ch, cx, cy + ch - rad);
    ctx.lineTo(cx, tearY + notchR);
    ctx.arc(cx, tearY, notchR, Math.PI / 2, -Math.PI / 2, true);
    ctx.lineTo(cx, cy + rad);
    ctx.quadraticCurveTo(cx, cy, cx + rad, cy);
    ctx.closePath();
  };

  // Ambient + contact shadows under physical ticket
  const cardFill = h.getInstantCardColor(resolvedTone);
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.52)";
  ctx.shadowBlur = 44;
  ctx.shadowOffsetY = 18;
  ctx.fillStyle = cardFill;
  traceTicketPath();
  ctx.fill();
  ctx.restore();

  // Clipped cotton cardstock texture + subtle sheen
  ctx.save();
  traceTicketPath();
  ctx.clip();
  const sheen = ctx.createLinearGradient(cx, cy, cx + cw, cy + ch);
  sheen.addColorStop(0, cardDark ? "rgba(255,255,255,0.06)" : "rgba(255,255,255,0.42)");
  sheen.addColorStop(1, cardDark ? "rgba(0,0,0,0.22)" : "rgba(42,32,20,0.06)");
  ctx.fillStyle = sheen;
  ctx.fillRect(cx, cy, cw, ch);
  h.paintPaperMicroTexture(ctx, W, H, cardDark, false);
  ctx.restore();

  // Crisp perimeter hairline
  ctx.save();
  ctx.strokeStyle = cardDark ? "rgba(255,255,255,0.14)" : "rgba(30,24,18,0.14)";
  ctx.lineWidth = 1.5;
  traceTicketPath();
  ctx.stroke();
  ctx.restore();

  const fg = cardDark ? "#f4efe6" : "#1a1815";
  const muted = cardDark ? "rgba(244,239,230,0.58)" : "rgba(26,24,21,0.56)";
  const accent = cardDark ? "#e3a664" : "#b8402e";

  // Top carrier header band
  const airline = h.getFieldText(options, "airline");
  if (airline) {
    ctx.save();
    ctx.fillStyle = accent;
    ctx.font = `700 ${Math.max(15, Math.round(cw * 0.022))}px ${MONO_STACK}`;
    ctx.textBaseline = "middle";
    h.drawTrackedText(ctx, airline.toUpperCase(), cx + padX, cy + Math.round(ch * 0.055), 1.8, "left", cw - padX * 2);
    ctx.restore();
  }
  ctx.fillStyle = cardDark ? "rgba(244,239,230,0.14)" : "rgba(26,24,21,0.14)";
  ctx.fillRect(cx + padX, cy + Math.round(ch * 0.082), cw - padX * 2, 1.2);

  // Airport route codes: TYO  ✈  PAR
  const origin = h.getFieldText(options, "origin");
  const destination = h.getFieldText(options, "destination");
  const codeY = cy + Math.round(ch * 0.145);
  const codeSize = Math.max(66, Math.round(cw * 0.125));
  ctx.save();
  ctx.fillStyle = fg;
  ctx.font = `400 ${codeSize}px ${CONDENSED_STACK}`;
  ctx.textBaseline = "middle";
  if (origin) {
    ctx.textAlign = "left";
    ctx.fillText(origin.toUpperCase(), cx + padX, codeY, cw * 0.34);
  }
  if (destination) {
    ctx.textAlign = "right";
    ctx.fillText(destination.toUpperCase(), cx + cw - padX, codeY, cw * 0.34);
  }
  // Minimal dotted flight arc + aircraft vector chevron in center
  if (origin || destination) {
    const midX = cx + cw / 2;
    ctx.strokeStyle = muted;
    ctx.lineWidth = 1.6;
    ctx.setLineDash([4, 6]);
    ctx.beginPath();
    ctx.moveTo(cx + cw * 0.36, codeY);
    ctx.lineTo(cx + cw * 0.64, codeY);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.moveTo(midX + 14, codeY);
    ctx.lineTo(midX - 10, codeY - 10);
    ctx.lineTo(midX - 4, codeY);
    ctx.lineTo(midX - 10, codeY + 10);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Journey title below route codes
  const title = h.getFieldText(options, "title");
  if (title) {
    ctx.save();
    ctx.fillStyle = muted;
    ctx.font = `600 ${Math.max(17, Math.round(cw * 0.025))}px ${MONO_STACK}`;
    ctx.textBaseline = "middle";
    h.drawTrackedText(ctx, title.toUpperCase(), cx + cw / 2, cy + Math.round(ch * 0.235), 2.4, "center", cw - padX * 2);
    ctx.restore();
  }

  // Primary recessed travel photograph
  const hx = Math.round(W * heroPhoto.x);
  const hy = Math.round(H * heroPhoto.y);
  const hw = Math.round(W * heroPhoto.w);
  const hh = Math.round(H * heroPhoto.h);
  const heroTile = await h.renderDevelopedTile(photo0, hw, hh, env);
  h.drawRecessedPhoto(ctx, heroTile, hx, hy, hw, hh, 8, cardDark);

  // Flight metadata row above tear line
  const subtitle = h.getFieldText(options, "subtitle");
  if (subtitle) {
    ctx.save();
    ctx.fillStyle = fg;
    ctx.font = `600 ${Math.max(16, Math.round(cw * 0.023))}px ${MONO_STACK}`;
    ctx.textBaseline = "middle";
    h.drawTrackedText(ctx, subtitle.toUpperCase(), cx + cw / 2, cy + Math.round(ch * 0.608), 1.8, "center", cw - padX * 2);
    ctx.restore();
  }

  // Perforated dashed tear line connecting the semicircular side notches
  ctx.save();
  ctx.strokeStyle = cardDark ? "rgba(244,239,230,0.32)" : "rgba(26,24,21,0.28)";
  ctx.lineWidth = 2;
  ctx.setLineDash([8, 8]);
  ctx.beginPath();
  ctx.moveTo(cx + notchR + 6, tearY);
  ctx.lineTo(cx + cw - notchR - 6, tearY);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  // Detachable lower stub: secondary recessed photo left + metadata right + barcode bottom
  const sx = Math.round(W * stubPhoto.x);
  const sy = Math.round(H * stubPhoto.y);
  const sw = Math.round(W * stubPhoto.w);
  const sh = Math.round(H * stubPhoto.h);
  const stubTile = await h.renderDevelopedTile(photo1, sw, sh, env);
  h.drawRecessedPhoto(ctx, stubTile, sx, sy, sw, sh, 6, cardDark);

  const note = h.getFieldText(options, "note");
  const stockName = getRecipeLookName(photo0.recipe).toUpperCase();
  ctx.save();
  const noteX = sx + sw + Math.round(cw * 0.055);
  const noteW = cx + cw - padX - noteX;
  if (note) {
    ctx.fillStyle = fg;
    ctx.font = `600 ${Math.max(16, Math.round(cw * 0.023))}px ${MONO_STACK}`;
    ctx.textBaseline = "top";
    h.drawWrappedText(ctx, note.toUpperCase(), noteX, sy + 6, noteW, Math.round(cw * 0.036), 4, "left");
  }
  ctx.fillStyle = muted;
  ctx.font = `500 ${Math.max(13, Math.round(cw * 0.018))}px ${MONO_STACK}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "bottom";
  ctx.fillText(`STOCK · ${stockName}`, noteX, sy + sh - 4, noteW);
  ctx.restore();

  // Genuine boarding barcode along lower stub
  const barY = sy + sh + Math.round(ch * 0.026);
  const barH = Math.max(36, cy + ch - barY - Math.round(ch * 0.038));
  h.drawCompactBarcode(ctx, cx + padX, barY, cw - padX * 2, barH, cardDark ? "rgba(244,239,230,0.84)" : "#191816");

  h.drawCreditMark(ctx, W / 2, H - 24, creditsText, "rgba(246,240,230,0.62)", options.logoDark);
}

// ---------------------------------------------------------------------------
// B4 · receipt-diary (9:16 serrated thermal receipt strip over soft backdrop)
// ---------------------------------------------------------------------------
async function drawReceiptDiary(
  ctx: CanvasRenderingContext2D,
  options: ComposeRenderOptions,
  creditsText: string,
  env: RenderEnv,
  h: ViralTemplateHelpers,
) {
  const { width: W, height: H } = h.canvasSize(ctx, env.scale);
  const resolvedTone: TemplatePaperTone = options.paperTone ?? "ivory";
  const cardDark = h.isDarkPaper(resolvedTone);
  const { card, padX: padNorm, photos: slotRects } = getReceiptDiaryRects(options.aspect);
  const photo0 = pickPhoto(options.photos, 0);

  // Warm atmospheric darkroom backdrop behind the thermal strip
  const bgTile = await h.renderDevelopedTile(photo0, 320, Math.round((320 * H) / W), env);
  h.drawSoftBackdrop(ctx, bgTile, W, H, 0.45, env);
  h.paintPaperMicroTexture(ctx, W, H, true, false);

  const rx = Math.round(W * card.x);
  const ry = Math.round(H * card.y);
  const rw = Math.round(W * card.w);
  const rh = Math.round(H * card.h);
  const padX = Math.round(W * padNorm);
  const toothCount = 24;
  const toothW = rw / toothCount;
  const toothH = Math.max(10, Math.round(toothW * 0.52));

  const traceSerratedReceipt = () => {
    ctx.beginPath();
    ctx.moveTo(rx, ry + toothH);
    for (let i = 0; i < toothCount; i++) {
      ctx.lineTo(rx + (i + 0.5) * toothW, ry);
      ctx.lineTo(rx + (i + 1) * toothW, ry + toothH);
    }
    ctx.lineTo(rx + rw, ry + rh - toothH);
    for (let i = toothCount - 1; i >= 0; i--) {
      ctx.lineTo(rx + (i + 0.5) * toothW, ry + rh);
      ctx.lineTo(rx + i * toothW, ry + rh - toothH);
    }
    ctx.closePath();
  };

  // Realistic cast lift shadow under receipt
  const paperFill = cardDark ? h.getInstantCardColor(resolvedTone) : "#f6f3ec";
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.48)";
  ctx.shadowBlur = 40;
  ctx.shadowOffsetY = 16;
  ctx.fillStyle = paperFill;
  traceSerratedReceipt();
  ctx.fill();
  ctx.restore();

  // Clip pocket fold creases & thermal micro-grain inside serrated silhouette
  ctx.save();
  traceSerratedReceipt();
  ctx.clip();
  h.drawPaperFoldCreases(ctx, rx, ry, rw, rh, [], [0.38, 0.72], cardDark ? 0.025 : 0.045);
  h.paintPaperMicroTexture(ctx, W, H, cardDark, false);
  ctx.restore();

  const ink = cardDark ? "#f2ede4" : "#1c1b18";
  const muted = cardDark ? "rgba(242,237,228,0.62)" : "rgba(28,27,24,0.62)";

  // Monospace thermal printer header
  const title = h.getFieldText(options, "title");
  if (title) {
    ctx.save();
    ctx.fillStyle = ink;
    ctx.font = `700 ${Math.max(24, Math.round(rw * 0.048))}px ${MONO_STACK}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText(title.toUpperCase(), rx + rw / 2, ry + toothH + Math.round(rh * 0.03), rw - padX * 2);
    ctx.restore();
  }
  const subtitle = h.getFieldText(options, "subtitle");
  if (subtitle) {
    ctx.save();
    ctx.fillStyle = muted;
    ctx.font = `500 ${Math.max(14, Math.round(rw * 0.025))}px ${MONO_STACK}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText(subtitle.toUpperCase(), rx + rw / 2, ry + toothH + Math.round(rh * 0.088), rw - padX * 2);
    ctx.restore();
  }

  // Dotted thermal divider helper
  const drawThermalRule = (yPos: number) => {
    ctx.save();
    ctx.strokeStyle = cardDark ? "rgba(242,237,228,0.28)" : "rgba(28,27,24,0.28)";
    ctx.lineWidth = 1.6;
    ctx.setLineDash([4, 5]);
    ctx.beginPath();
    ctx.moveTo(rx + padX, yPos);
    ctx.lineTo(rx + rw - padX, yPos);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  };

  drawThermalRule(Math.round(H * slotRects[0].y) - 16);

  // 3 stacked photo thumbnail strips + thermal item line below each (zero text when cleared)
  const rawItemsText = h.getFieldText(options, "items");
  const rawItems = rawItemsText
    ? rawItemsText.split("|").map((s) => s.trim())
    : [];
  const times = ["09:14", "13:48", "18:22"];
  for (let i = 0; i < 3; i++) {
    const s = slotRects[i];
    const sx = Math.round(W * s.x);
    const sy = Math.round(H * s.y);
    const sw = Math.round(W * s.w);
    const sh = Math.round(H * s.h);
    const tile = await h.renderDevelopedTile(pickPhoto(options.photos, i), sw, sh, env);
    h.drawRecessedPhoto(ctx, tile, sx, sy, sw, sh, 2, cardDark);

    const itemLabel = rawItems[i];
    if (itemLabel) {
      ctx.save();
      ctx.fillStyle = ink;
      ctx.font = `600 ${Math.max(13, Math.round(rw * 0.024))}px ${MONO_STACK}`;
      ctx.textBaseline = "top";
      ctx.textAlign = "left";
      ctx.fillText(itemLabel.toUpperCase(), sx, sy + sh + 8, sw * 0.74);
      ctx.fillStyle = muted;
      ctx.textAlign = "right";
      ctx.fillText(times[i], sx + sw, sy + sh + 8);
      ctx.restore();
    }
  }

  const lastSlot = slotRects[2];
  const summaryY = Math.round(H * (lastSlot.y + lastSlot.h)) + Math.round(rh * 0.044);
  drawThermalRule(summaryY);

  // Total frame count row
  const stockTag = getRecipeLookName(photo0.recipe).toUpperCase();
  ctx.save();
  ctx.fillStyle = ink;
  ctx.font = `700 ${Math.max(15, Math.round(rw * 0.026))}px ${MONO_STACK}`;
  ctx.textBaseline = "top";
  ctx.textAlign = "left";
  ctx.fillText(`TOTAL FRAMES`, rx + padX, summaryY + 12);
  ctx.textAlign = "right";
  ctx.fillText(`03 · ${stockTag}`, rx + rw - padX, summaryY + 12, rw * 0.52);
  ctx.restore();

  const footer = h.getFieldText(options, "footer");
  if (footer) {
    ctx.save();
    ctx.fillStyle = muted;
    ctx.font = `500 ${Math.max(13, Math.round(rw * 0.023))}px ${MONO_STACK}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText(footer.toUpperCase(), rx + rw / 2, summaryY + 42, rw - padX * 2);
    ctx.restore();
  }

  // Genuine receipt barcode near bottom teeth
  const barW = Math.round((rw - padX * 2) * 0.78);
  const barX = rx + Math.round((rw - barW) / 2);
  const barY = ry + rh - toothH - 58;
  h.drawCompactBarcode(ctx, barX, barY, barW, 40, ink);

  h.drawCreditMark(ctx, W / 2, H - 22, creditsText, "rgba(246,240,230,0.58)", options.logoDark);
}

// ---------------------------------------------------------------------------
// B5 · now-playing (9:16 darkroom album listening card + scrubber + swatches)
// ---------------------------------------------------------------------------
async function drawNowPlaying(
  ctx: CanvasRenderingContext2D,
  options: ComposeRenderOptions,
  creditsText: string,
  env: RenderEnv,
  h: ViralTemplateHelpers,
) {
  const { width: W, height: H } = h.canvasSize(ctx, env.scale);
  const photo = pickPhoto(options.photos, 0);
  const { cover } = getNowPlayingRects(options.aspect);
  const cx = Math.round(W * cover.x);
  const cy = Math.round(H * cover.y);
  const cw = Math.round(W * cover.w);
  const ch = Math.round(H * cover.h);

  const coverTile = await h.renderDevelopedTile(photo, cw, ch, env);
  const swatches = h.getCachedPhotoSwatches(photo, coverTile, 5, env);

  // Rich atmospheric darkroom blur backdrop + radial vignette + tactile grain
  h.drawSoftBackdrop(ctx, coverTile, W, H, 0.56, env);
  const radVig = ctx.createRadialGradient(W * 0.5, H * 0.36, W * 0.12, W * 0.5, H * 0.5, Math.max(W, H) * 0.78);
  radVig.addColorStop(0, "rgba(255,248,236,0.06)");
  radVig.addColorStop(1, "rgba(6,6,8,0.52)");
  ctx.fillStyle = radVig;
  ctx.fillRect(0, 0, W, H);
  h.paintPaperMicroTexture(ctx, W, H, true, false);

  const cream = "#f5efe6";
  const muted = "rgba(245, 239, 230, 0.62)";

  // Top listening kicker
  const kicker = h.getFieldText(options, "kicker");
  if (kicker) {
    ctx.save();
    ctx.fillStyle = muted;
    ctx.font = `600 17px ${MONO_STACK}`;
    ctx.textBaseline = "middle";
    h.drawTrackedText(ctx, kicker.toUpperCase(), W / 2, Math.max(58, cy - Math.round(H * 0.055)), 2.8, "center", W * 0.8);
    ctx.restore();
  }

  // Floating square album cover with deep shadow + subtle vinyl sleeve sheen
  const radius = Math.round(cw * 0.022);
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.62)";
  ctx.shadowBlur = 54;
  ctx.shadowOffsetY = 24;
  ctx.fillStyle = "#0e0e10";
  ctx.beginPath();
  ctx.roundRect(cx, cy, cw, ch, radius);
  ctx.fill();
  ctx.restore();

  h.drawRecessedPhoto(ctx, coverTile, cx, cy, cw, ch, radius, true);

  // Subtle diagonal vinyl sleeve catchlight & hairline rim
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(cx, cy, cw, ch, radius);
  ctx.clip();
  const sleeveSheen = ctx.createLinearGradient(cx, cy, cx + cw, cy + ch);
  sleeveSheen.addColorStop(0, "rgba(255,255,255,0.12)");
  sleeveSheen.addColorStop(0.35, "rgba(255,255,255,0)");
  sleeveSheen.addColorStop(1, "rgba(0,0,0,0.14)");
  ctx.fillStyle = sleeveSheen;
  ctx.fillRect(cx, cy, cw, ch);
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = "rgba(255,252,245,0.16)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(cx + 0.75, cy + 0.75, cw - 1.5, ch - 1.5, radius);
  ctx.stroke();
  ctx.restore();

  // Track title (Instrument Serif) + Artist/Stock subtitle
  const title = h.getFieldText(options, "title");
  const subtitle = h.getFieldText(options, "subtitle");
  let cursorY = cy + ch + Math.round(H * 0.056);
  if (title) {
    ctx.save();
    ctx.fillStyle = cream;
    const tSize = Math.max(50, Math.round(W * 0.064));
    ctx.font = options.titleFont === "instrument-italic"
      ? `italic 400 ${tSize}px ${SERIF_STACK}`
      : h.getTitleFontCss(options.titleFont, tSize);
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText(title, W / 2, cursorY, W * 0.84);
    ctx.restore();
    cursorY += Math.round(tSize * 1.18);
  }
  if (subtitle) {
    ctx.save();
    ctx.fillStyle = muted;
    ctx.font = `500 18px ${MONO_STACK}`;
    ctx.textBaseline = "top";
    h.drawTrackedText(ctx, subtitle.toUpperCase(), W / 2, cursorY, 2.4, "center", W * 0.82);
    ctx.restore();
    cursorY += 44;
  } else {
    cursorY += 20;
  }

  // Delicate analog playback scrubber bar with glowing progress needle & timecodes
  const barX = cx;
  const barW = cw;
  const barY = Math.min(H - 210, cursorY + Math.round(H * 0.028));
  const progress = 0.42;

  ctx.save();
  ctx.fillStyle = "rgba(245, 239, 230, 0.22)";
  ctx.beginPath();
  ctx.roundRect(barX, barY, barW, 5, 3);
  ctx.fill();

  ctx.fillStyle = cream;
  ctx.beginPath();
  ctx.roundRect(barX, barY, Math.round(barW * progress), 5, 3);
  ctx.fill();

  // Glowing analog scrubber knob
  const knobX = barX + Math.round(barW * progress);
  ctx.shadowColor = "rgba(255, 248, 232, 0.65)";
  ctx.shadowBlur = 12;
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.arc(knobX, barY + 2.5, 8.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const rawTime = h.getFieldText(options, "timecode");
  const [elapsed, total] = rawTime
    ? rawTime.split("|").map((s) => s.trim())
    : ["", ""];
  if (elapsed || total) {
    ctx.save();
    ctx.fillStyle = muted;
    ctx.font = `500 16px ${MONO_STACK}`;
    ctx.textBaseline = "top";
    if (elapsed) {
      ctx.textAlign = "left";
      ctx.fillText(elapsed, barX, barY + 18);
    }
    if (total) {
      ctx.textAlign = "right";
      ctx.fillText(total, barX + barW, barY + 18);
    }
    ctx.restore();
  }

  // Minimalist vector transport glyphs (Prev · Pause Circle · Next)
  const ctrlY = Math.min(H - 128, barY + Math.round(H * 0.068));
  ctx.save();
  // Center frosted circular button with pause bars
  ctx.fillStyle = "rgba(245, 239, 230, 0.14)";
  ctx.strokeStyle = "rgba(245, 239, 230, 0.34)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(W / 2, ctrlY, 32, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = cream;
  ctx.fillRect(W / 2 - 9, ctrlY - 11, 6, 22);
  ctx.fillRect(W / 2 + 3, ctrlY - 11, 6, 22);

  // Previous glyph
  const prevX = W / 2 - 110;
  ctx.fillStyle = "rgba(245,239,230,0.78)";
  ctx.fillRect(prevX - 14, ctrlY - 10, 3.5, 20);
  ctx.beginPath();
  ctx.moveTo(prevX - 10, ctrlY);
  ctx.lineTo(prevX + 8, ctrlY - 11);
  ctx.lineTo(prevX + 8, ctrlY + 11);
  ctx.closePath();
  ctx.fill();

  // Next glyph
  const nextX = W / 2 + 110;
  ctx.fillRect(nextX + 10.5, ctrlY - 10, 3.5, 20);
  ctx.beginPath();
  ctx.moveTo(nextX + 10, ctrlY);
  ctx.lineTo(nextX - 8, ctrlY - 11);
  ctx.lineTo(nextX - 8, ctrlY + 11);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // 5-dot extracted mood palette strip
  const dotY = Math.min(H - 64, ctrlY + 58);
  const dotGap = 24;
  const startDotX = W / 2 - ((swatches.length - 1) * dotGap) / 2;
  ctx.save();
  swatches.forEach((hex, idx) => {
    const dx = startDotX + idx * dotGap;
    ctx.fillStyle = hex;
    ctx.beginPath();
    ctx.arc(dx, dotY, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.28)";
    ctx.lineWidth = 1;
    ctx.stroke();
  });
  ctx.restore();

  h.drawCreditMark(ctx, W / 2, H - 24, creditsText, "rgba(245,239,230,0.48)", options.logoDark);
}

// ---------------------------------------------------------------------------
// B6 · weekend-zine (4:5 warm cotton scrapbook zine spread with 5 photos)
// ---------------------------------------------------------------------------
async function drawWeekendZine(
  ctx: CanvasRenderingContext2D,
  options: ComposeRenderOptions,
  creditsText: string,
  env: RenderEnv,
  h: ViralTemplateHelpers,
) {
  const { width: W, height: H } = h.canvasSize(ctx, env.scale);
  const resolvedTone: TemplatePaperTone = options.paperTone ?? "ivory";
  const dark = h.isDarkPaper(resolvedTone);
  const fg = dark ? "#f5efe6" : "#1e1a16";
  const muted = dark ? "rgba(245,239,230,0.58)" : "rgba(30,26,22,0.56)";
  const accent = dark ? "#e5a66b" : "#a83d2c";

  // Subtle vertical zine center fold crease
  h.drawPaperFoldCreases(ctx, 0, 0, W, H, [0.5], [], dark ? 0.035 : 0.06);

  const slots = h.getComposedSlotRects("weekend-zine", options.aspect);

  // Hand-set Instrument Serif italic zine header
  const title = h.getFieldText(options, "title");
  if (title) {
    ctx.save();
    const headSize = Math.max(66, Math.round(W * 0.088));
    ctx.fillStyle = fg;
    ctx.font = options.titleFont === "instrument-italic"
      ? `italic 400 ${headSize}px ${SERIF_STACK}`
      : h.getTitleFontCss(options.titleFont, headSize);
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(title, Math.round(W * 0.08), Math.round(H * 0.04), W * 0.64);
    ctx.restore();
  }

  const subtitle = h.getFieldText(options, "subtitle");
  if (subtitle) {
    ctx.save();
    ctx.fillStyle = muted;
    ctx.font = `500 17px ${MONO_STACK}`;
    ctx.textBaseline = "top";
    h.drawTrackedText(ctx, subtitle.toUpperCase(), Math.round(W * 0.082), Math.round(H * 0.13), 2.2, "left", W * 0.56);
    ctx.restore();
  }

  // Right-corner zine stamp pill
  ctx.save();
  ctx.strokeStyle = dark ? "rgba(245,239,230,0.34)" : "rgba(30,26,22,0.32)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(W - 224, Math.round(H * 0.068), 140, 42, 21);
  ctx.stroke();
  ctx.fillStyle = accent;
  ctx.font = `600 16px ${MONO_STACK}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("VOL · 05", W - 154, Math.round(H * 0.068) + 21);
  ctx.restore();

  // Render 5 dynamic frames: slots 1 & 2 as tilted physical Polaroids with washi tape; slots 0, 3, 4 as crisp zine cuts
  const polaroidIndices = new Set([1, 2]);
  const angles: Record<number, number> = { 1: 0.048, 2: -0.052 };

  for (let i = 0; i < 5; i++) {
    const s = slots[i];
    const x = Math.round(W * s.x);
    const y = Math.round(H * s.y);
    const w = Math.round(W * s.w);
    const ht = Math.round(H * s.h);
    const tile = await h.renderDevelopedTile(pickPhoto(options.photos, i), w, ht, env);

    if (polaroidIndices.has(i)) {
      const cardTone: TemplatePaperTone = dark ? "ivory" : "white";
      const pad = Math.round(w * 0.055);
      const chin = Math.round(ht * 0.16);
      const cw = w + pad * 2;
      const ch = ht + pad + chin;
      const cx = x + w / 2;
      const cy = y + ht / 2;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angles[i] ?? 0);
      h.drawInstantCardSurface(ctx, -cw / 2, -ch / 2, cw, ch, 4, cardTone, W, H);
      h.drawInstantEmulsionWindow(ctx, tile, -cw / 2 + pad, -ch / 2 + pad, w, ht, 2, false);
      ctx.fillStyle = "rgba(30,26,22,0.58)";
      ctx.font = `500 14px ${MONO_STACK}`;
      ctx.textAlign = "right";
      ctx.textBaseline = "bottom";
      ctx.fillText(`NO. 0${i + 1}`, cw / 2 - pad, ch / 2 - 10);
      ctx.restore();
      // Translucent rice-paper washi tape pinning top center of Polaroid
      h.drawWashiTape(ctx, cx, cy - ch / 2 + 4, Math.round(cw * 0.36), 30, (angles[i] ?? 0) * 0.5 - 0.08, 4100 + i * 97);
    } else {
      h.drawRecessedPhoto(ctx, tile, x, y, w, ht, 2, dark);
      // Numbered zine plate tag
      ctx.save();
      ctx.fillStyle = muted;
      ctx.font = `600 14px ${MONO_STACK}`;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText(`0${i + 1}`, x, y + ht + 6);
      ctx.restore();
    }
  }

  // Caveat handwritten margin annotation at bottom-left (cleanly below Polaroid 2)
  const marginNote = h.getFieldText(options, "marginNote");
  if (marginNote) {
    ctx.save();
    ctx.translate(Math.round(W * 0.082), Math.round(H * 0.852));
    ctx.rotate(-0.028);
    ctx.fillStyle = fg;
    ctx.globalAlpha = 0.84;
    ctx.font = `500 ${Math.max(28, Math.round(W * 0.034))}px ${SCRIPT_STACK}`;
    ctx.textBaseline = "top";
    h.drawWrappedText(ctx, marginNote, 0, 0, W * 0.34, 34, 3, "left");
    ctx.restore();
  }

  h.drawCreditMark(ctx, W / 2, H - 24, creditsText, muted, dark ? options.logoDark : options.logoLight);
}

// ---------------------------------------------------------------------------
// B7 · gallery-exif (Museum gallery print + beveled mat + Leica/museum EXIF bar)
// ---------------------------------------------------------------------------
async function drawGalleryExif(
  ctx: CanvasRenderingContext2D,
  options: ComposeRenderOptions,
  creditsText: string,
  env: RenderEnv,
  h: ViralTemplateHelpers,
) {
  const { width: W, height: H } = h.canvasSize(ctx, env.scale);
  const resolvedTone: TemplatePaperTone = options.paperTone ?? "white";
  const dark = h.isDarkPaper(resolvedTone);
  const fg = dark ? "#f4efe6" : "#181715";
  const muted = dark ? "rgba(244,239,230,0.58)" : "rgba(24,23,21,0.56)";
  const photo = pickPhoto(options.photos, 0);
  const [slot] = h.getComposedSlotRects("gallery-exif", options.aspect);

  const px = Math.round(W * slot.x);
  const py = Math.round(H * slot.y);
  const pw = Math.round(W * slot.w);
  const ph = Math.round(H * slot.h);

  // Subtle debossed museum matboard bevel surrounding the recessed print
  const bevel = 14;
  ctx.save();
  ctx.strokeStyle = dark ? "rgba(255,255,255,0.08)" : "rgba(32,26,20,0.1)";
  ctx.lineWidth = 1.5;
  ctx.strokeRect(px - bevel, py - bevel, pw + bevel * 2, ph + bevel * 2);
  ctx.strokeStyle = dark ? "rgba(0,0,0,0.45)" : "rgba(255,255,255,0.75)";
  ctx.lineWidth = 1.5;
  ctx.strokeRect(px - bevel + 1.5, py - bevel + 1.5, pw + bevel * 2 - 3, ph + bevel * 2 - 3);
  ctx.restore();

  const tile = await h.renderDevelopedTile(photo, pw, ph, env);
  h.drawRecessedPhoto(ctx, tile, px, py, pw, ph, 0, dark);

  // Clean museum colophon strip below print
  const barTop = py + ph + Math.max(38, Math.round(H * 0.036));
  const title = h.getFieldText(options, "title");
  const subtitle = h.getFieldText(options, "subtitle");
  const metaField = h.getFieldText(options, "meta");

  const stockSpec = getFilmStock(photo.recipe.stock);
  const stockLabel = `${stockSpec.name.toUpperCase()} · ISO ${stockSpec.iso}`;
  const apertureLabel =
    photo.recipe.depth && photo.recipe.depth.aperture < 15.5
      ? `f/${photo.recipe.depth.aperture.toFixed(1)}`
      : "";
  const techRightBottom = [stockLabel, apertureLabel].filter(Boolean).join("  ·  ");

  // Left side: camera / title + subtle location/date
  ctx.save();
  if (title) {
    ctx.fillStyle = fg;
    ctx.font = options.titleFont === "instrument-italic"
      ? `600 ${Math.max(24, Math.round(W * 0.028))}px ${SANS_STACK}`
      : h.getTitleFontCss(options.titleFont, Math.max(24, Math.round(W * 0.028)));
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(title, px, barTop, pw * 0.48);
  }
  if (subtitle) {
    ctx.fillStyle = muted;
    ctx.font = `500 ${Math.max(15, Math.round(W * 0.0165))}px ${MONO_STACK}`;
    ctx.textBaseline = "top";
    h.drawTrackedText(ctx, subtitle.toUpperCase(), px, barTop + 38, 1.8, "left", pw * 0.48);
  }

  // Fine vertical hairline divider + tiny red optical dot accent (only when left text is present)
  if (title || subtitle) {
    const divX = px + Math.round(pw * 0.51);
    ctx.fillStyle = dark ? "rgba(244,239,230,0.22)" : "rgba(24,23,21,0.18)";
    ctx.fillRect(divX, barTop + 2, 1.5, 58);
    ctx.fillStyle = "#c0392b";
    ctx.beginPath();
    ctx.arc(divX + 0.75, barTop + 2, 3.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // Right side: lens/exposure line + authentic developed stock / ISO / aperture metadata
  const rightX = px + pw;
  if (metaField) {
    ctx.fillStyle = fg;
    ctx.font = `600 ${Math.max(18, Math.round(W * 0.0195))}px ${MONO_STACK}`;
    ctx.textAlign = "right";
    ctx.textBaseline = "top";
    ctx.fillText(metaField.toUpperCase(), rightX, barTop + 4, pw * 0.45);
  }
  ctx.fillStyle = muted;
  ctx.font = `500 ${Math.max(15, Math.round(W * 0.016))}px ${MONO_STACK}`;
  ctx.textAlign = "right";
  ctx.textBaseline = "top";
  ctx.fillText(techRightBottom, rightX, barTop + 38, pw * 0.45);
  ctx.restore();

  h.drawCreditMark(ctx, W / 2, H - 24, creditsText, muted, dark ? options.logoDark : options.logoLight);
}

// ---------------------------------------------------------------------------
// B8 · film-proof-split (Darkroom A/B optical lab proof: Raw vs Developed Film)
// ---------------------------------------------------------------------------
async function drawFilmProofSplit(
  ctx: CanvasRenderingContext2D,
  options: ComposeRenderOptions,
  creditsText: string,
  env: RenderEnv,
  h: ViralTemplateHelpers,
) {
  const { width: W, height: H } = h.canvasSize(ctx, env.scale);
  const resolvedTone: TemplatePaperTone = options.paperTone ?? "black";
  const dark = h.isDarkPaper(resolvedTone);
  const fg = dark ? "#f4efe6" : "#181715";
  const muted = dark ? "rgba(244,239,230,0.56)" : "rgba(24,23,21,0.56)";
  const tickCol = dark ? "rgba(244,239,230,0.28)" : "rgba(24,23,21,0.28)";

  // Ensure darkroom matte grain even when default black tone is selected
  if (resolvedTone === "black") {
    ctx.fillStyle = "#0e0e10";
    ctx.fillRect(0, 0, W, H);
    h.paintPaperMicroTexture(ctx, W, H, true, false);
  }

  const [slot] = h.getComposedSlotRects("film-proof-split", options.aspect, 1);
  const px = Math.round(W * slot.x);
  const py = Math.round(H * slot.y);
  const pw = Math.round(W * slot.w);
  const ph = Math.round(H * slot.h);
  const midX = px + Math.round(pw / 2);

  const primary = pickPhoto(options.photos, 0);
  const hasTwo = options.photos.length >= 2;
  const rawLeftId = `${primary.id}__raw_proof`;
  const leftPhoto: RollPhotoItem = hasTwo
    ? options.photos[0]
    : {
        ...primary,
        id: rawLeftId,
        autoToneEnabled: false,
        recipe: {
          ...primary.recipe,
          base: "original",
          grain: 0,
          fade: 0,
          light: 50,
          color: 50,
          mood: undefined,
          tone: undefined,
          optics: undefined,
          customLutData: undefined,
          customLutName: undefined,
          dateStamp: false,
          temp: undefined,
          tint: undefined,
          contrast: undefined,
          highlights: undefined,
          shadows: undefined,
          bloom: undefined,
          vignette: undefined,
          vibrance: undefined,
          clarity: undefined,
          hsl: undefined,
          splitTone: undefined,
          curve: undefined,
          tonePad: undefined,
          autoTone: undefined,
          autoToneEnabled: false,
        },
      };
  const rightPhoto: RollPhotoItem = hasTwo ? options.photos[1] : primary;

  let leftEnv: RenderEnv = env;
  if (!hasTwo) {
    const mappedOffsets = env.photoOffsets?.[primary.id]
      ? { ...env.photoOffsets, [rawLeftId]: env.photoOffsets[primary.id] }
      : env.photoOffsets;
    const mappedSources = env.preRotatedSources?.has(primary.id)
      ? new Map(env.preRotatedSources).set(rawLeftId, env.preRotatedSources.get(primary.id)!)
      : env.preRotatedSources;
    const mappedMasks = env.preRotatedMasks?.has(primary.id)
      ? new Map(env.preRotatedMasks).set(rawLeftId, env.preRotatedMasks.get(primary.id)!)
      : env.preRotatedMasks;
    const mappedVideos = env.videoElements?.has(primary.id)
      ? new Map(env.videoElements).set(rawLeftId, env.videoElements.get(primary.id)!)
      : env.videoElements;
    leftEnv = {
      ...env,
      photoOffsets: mappedOffsets,
      preRotatedSources: mappedSources,
      preRotatedMasks: mappedMasks,
      videoElements: mappedVideos,
      gradedVideoFrames: undefined,
    };
  }

  const [leftTile, rightTile] = await Promise.all([
    h.renderDevelopedTile(leftPhoto, pw, ph, leftEnv),
    h.renderDevelopedTile(rightPhoto, pw, ph, env),
  ]);
  const swatches = h.getCachedPhotoSwatches(rightPhoto, rightTile, 5, env);
  const rightStockName = getRecipeLookName(rightPhoto.recipe).toUpperCase();
  const leftLabel = hasTwo ? getRecipeLookName(leftPhoto.recipe).toUpperCase() : "RAW";

  // Top darkroom header
  const title = h.getFieldText(options, "title");
  if (title) {
    ctx.save();
    ctx.fillStyle = fg;
    ctx.font = `600 ${Math.max(22, Math.round(W * 0.025))}px ${MONO_STACK}`;
    ctx.textBaseline = "middle";
    h.drawTrackedText(ctx, title.toUpperCase(), px, Math.round(py * 0.45), 2.4, "left", pw * 0.68);
    ctx.restore();
  }
  ctx.save();
  ctx.fillStyle = dark ? "#e09f5a" : "#9e5418";
  ctx.font = `600 16px ${MONO_STACK}`;
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  ctx.fillText("A / B  PROOF", px + pw, Math.round(py * 0.45));
  ctx.restore();

  // Exposure calibration ruler ticks above & below the proof frame
  const drawRuler = (yLine: number, up: boolean) => {
    ctx.save();
    ctx.strokeStyle = tickCol;
    const ticks = 36;
    for (let i = 0; i <= ticks; i++) {
      const tx = px + (pw * i) / ticks;
      const major = i % 6 === 0;
      const len = major ? 12 : 6;
      ctx.lineWidth = major ? 1.5 : 1;
      ctx.beginPath();
      ctx.moveTo(tx, yLine);
      ctx.lineTo(tx, up ? yLine - len : yLine + len);
      ctx.stroke();
    }
    ctx.restore();
  };
  drawRuler(py - 10, true);
  drawRuler(py + ph + 10, false);

  // Composite split optical proof (left half raw, right half graded)
  ctx.save();
  ctx.shadowColor = dark ? "rgba(0,0,0,0.55)" : "rgba(24,20,14,0.18)";
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 8;
  ctx.fillStyle = "#080809";
  ctx.fillRect(px, py, pw, ph);
  ctx.restore();

  // Left half clip
  ctx.save();
  ctx.beginPath();
  ctx.rect(px, py, midX - px, ph);
  ctx.clip();
  ctx.drawImage(leftTile, px, py, pw, ph);
  ctx.restore();

  // Right half clip
  ctx.save();
  ctx.beginPath();
  ctx.rect(midX, py, px + pw - midX, ph);
  ctx.clip();
  ctx.drawImage(rightTile, px, py, pw, ph);
  ctx.restore();

  // Crisp frame perimeter + optical calibration seam line with center diamond reticle
  ctx.save();
  ctx.strokeStyle = dark ? "rgba(255,255,255,0.16)" : "rgba(24,20,14,0.18)";
  ctx.lineWidth = 1.5;
  ctx.strokeRect(px + 0.5, py + 0.5, pw - 1, ph - 1);

  ctx.strokeStyle = "rgba(255, 250, 240, 0.92)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(midX, py - 14);
  ctx.lineTo(midX, py + ph + 14);
  ctx.stroke();

  // Center calibration loupe ring
  const cy = py + ph / 2;
  ctx.fillStyle = "rgba(14, 14, 16, 0.72)";
  ctx.beginPath();
  ctx.arc(midX, cy, 18, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#f5efe6";
  ctx.lineWidth = 1.8;
  ctx.stroke();
  ctx.fillStyle = "#e09f5a";
  ctx.beginPath();
  ctx.arc(midX, cy, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Loupe badges: RAW (left) and {STOCK NAME} (right)
  const drawLoupeBadge = (label: string, bx: number, by: number, alignRight: boolean) => {
    ctx.save();
    ctx.font = `700 15px ${MONO_STACK}`;
    const tw = Math.min(pw * 0.38, ctx.measureText(label).width);
    const pillW = tw + 26;
    const pillH = 30;
    const left = alignRight ? bx - pillW : bx;
    ctx.fillStyle = "rgba(12, 12, 14, 0.74)";
    ctx.beginPath();
    ctx.roundRect(left, by, pillW, pillH, 6);
    ctx.fill();
    ctx.strokeStyle = "rgba(245, 239, 230, 0.34)";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = "#f7f3eb";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, left + pillW / 2, by + pillH / 2 + 0.5, pillW - 14);
    ctx.restore();
  };
  drawLoupeBadge(leftLabel, px + 18, py + 18, false);
  drawLoupeBadge(rightStockName, px + pw - 18, py + 18, true);

  // Comparison note + 5 extracted color swatch chips below
  const subtitle = h.getFieldText(options, "subtitle");
  if (subtitle) {
    ctx.save();
    ctx.fillStyle = muted;
    ctx.font = `500 16px ${MONO_STACK}`;
    ctx.textBaseline = "top";
    h.drawTrackedText(ctx, subtitle.toUpperCase(), W / 2, py + ph + 32, 2.2, "center", pw);
    ctx.restore();
  }

  const chipY = py + ph + 68;
  const chipGap = 14;
  const chipW = Math.floor((pw - chipGap * (swatches.length - 1)) / swatches.length);
  const chipH = 36;
  ctx.save();
  swatches.forEach((hex, idx) => {
    const sx = px + idx * (chipW + chipGap);
    ctx.fillStyle = hex;
    ctx.beginPath();
    ctx.roundRect(sx, chipY, chipW, chipH, 4);
    ctx.fill();
    ctx.strokeStyle = dark ? "rgba(255,255,255,0.16)" : "rgba(24,20,14,0.14)";
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = muted;
    ctx.font = `500 12px ${MONO_STACK}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText(hex, sx + chipW / 2, chipY + chipH + 7);
  });
  ctx.restore();

  h.drawCreditMark(ctx, W / 2, H - 22, creditsText, muted, dark ? options.logoDark : options.logoLight);
}

// ---------------------------------------------------------------------------
// B9 · airmail-postcard (Vintage cotton par-avion postcard + rubber postmark)
// ---------------------------------------------------------------------------
async function drawAirmailPostcard(
  ctx: CanvasRenderingContext2D,
  options: ComposeRenderOptions,
  creditsText: string,
  env: RenderEnv,
  h: ViralTemplateHelpers,
) {
  const { width: W, height: H } = h.canvasSize(ctx, env.scale);
  const resolvedTone: TemplatePaperTone = options.paperTone ?? "ivory";
  const darkOuter = h.isDarkPaper(resolvedTone);
  const rects = getAirmailPostcardRects(options.aspect);
  const photo = pickPhoto(options.photos, 0);

  // Soft warm desk surface behind floating postcard
  if (!darkOuter) {
    const desk = ctx.createLinearGradient(0, 0, W, H);
    desk.addColorStop(0, resolvedTone === "white" ? "#eceae4" : "#e3dcd0");
    desk.addColorStop(1, resolvedTone === "white" ? "#dad6ce" : "#cfc6b6");
    ctx.fillStyle = desk;
    ctx.fillRect(0, 0, W, H);
    h.paintPaperMicroTexture(ctx, W, H, false, false);
  }

  const cx = Math.round(W * rects.card.x);
  const cy = Math.round(H * rects.card.y);
  const cw = Math.round(W * rects.card.w);
  const ch = Math.round(H * rects.card.h);
  const borderT = Math.max(16, Math.round(W * rects.stripeW));

  // Physical cotton postcard base with ambient lift shadow
  h.drawInstantCardSurface(ctx, cx, cy, cw, ch, 6, "ivory", W, H);

  // Classic angled vermilion & cobalt par-avion airmail edge stripes
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(cx, cy, cw, ch, 6);
  ctx.clip();

  // Inner cream cutout clip via even-odd path so stripes only live on the perimeter border
  ctx.beginPath();
  ctx.rect(cx, cy, cw, ch);
  ctx.rect(cx + borderT, cy + borderT, cw - borderT * 2, ch - borderT * 2);
  ctx.clip("evenodd");

  ctx.fillStyle = "#f4efe5";
  ctx.fillRect(cx, cy, cw, ch);
  const diagSpan = cw + ch;
  const stripePitch = 38;
  const stripeBand = 15;
  ctx.translate(cx, cy);
  for (let d = -ch, k = 0; d < diagSpan; d += stripePitch, k++) {
    ctx.fillStyle = k % 2 === 0 ? "#c13b2b" : "#234a8a";
    ctx.beginPath();
    ctx.moveTo(d, 0);
    ctx.lineTo(d + stripeBand, 0);
    ctx.lineTo(d + stripeBand - ch, ch);
    ctx.lineTo(d - ch, ch);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Subtle hairline frame inside the par-avion border
  ctx.strokeStyle = "rgba(38, 30, 22, 0.14)";
  ctx.lineWidth = 1;
  ctx.strokeRect(cx + borderT, cy + borderT, cw - borderT * 2, ch - borderT * 2);

  // Left half: recessed scenic photograph
  const px = Math.round(W * rects.photo.x);
  const py = Math.round(H * rects.photo.y);
  const pw = Math.round(W * rects.photo.w);
  const ph = Math.round(H * rects.photo.h);
  const tile = await h.renderDevelopedTile(photo, pw, ph, env);
  h.drawRecessedPhoto(ctx, tile, px, py, pw, ph, 2, false);

  // Center vertical postcard divider rule
  const divX = Math.round(W * rects.dividerX);
  ctx.fillStyle = "rgba(42, 34, 26, 0.24)";
  ctx.fillRect(divX, py + 8, 1.5, ph - 16);

  // Right half: Par-Avion header, authentic vintage postage stamp + rubber postmark + cursive note
  const rightX = divX + Math.round(cw * 0.032);
  const rightEndX = cx + cw - borderT - Math.round(cw * 0.03);
  const rightW = rightEndX - rightX;

  // Blue PAR AVION airmail stamp box top-left of right pane
  const stampText = h.getFieldText(options, "stamp");
  if (stampText) {
    ctx.save();
    ctx.fillStyle = "#234a8a";
    ctx.fillRect(rightX, py + 8, Math.min(rightW * 0.62, 224), 34);
    ctx.fillStyle = "#f7f3eb";
    ctx.font = `700 14px ${MONO_STACK}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(stampText.toUpperCase(), rightX + Math.min(rightW * 0.62, 224) / 2, py + 25, 206);
    ctx.restore();
  }

  // Authentic perforated vintage postage stamp top-right + rubber postmark with wavy cancel lines
  const stampW = Math.max(76, Math.round(rightW * 0.27));
  const stampH = Math.round(stampW * 1.2);
  const stampCx = rightEndX - stampW / 2 - 4;
  const stampCy = py + stampH / 2 + 4;
  h.drawVintagePostageStamp(ctx, stampCx, stampCy, stampW, stampH, 0.04);

  // Curved double-ring rubber postmark + wavy cancel bars overlapping stamp left edge
  ctx.save();
  const pmX = stampCx - stampW * 0.68;
  const pmY = stampCy + 8;
  const pmR = Math.round(stampW * 0.42);
  ctx.strokeStyle = "rgba(42, 36, 30, 0.48)";
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(pmX, pmY, pmR, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(pmX, pmY, pmR - 7, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = "rgba(42, 36, 30, 0.56)";
  ctx.font = `700 10px ${MONO_STACK}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("ATELIER", pmX, pmY - 6);
  ctx.fillText("POST 26", pmX, pmY + 7);

  // 4 wavy cancellation lines extending across stamp
  ctx.strokeStyle = "rgba(42, 36, 30, 0.42)";
  ctx.lineWidth = 1.4;
  for (let wIdx = 0; wIdx < 4; wIdx++) {
    const wy = pmY - 15 + wIdx * 10;
    ctx.beginPath();
    ctx.moveTo(pmX + pmR + 4, wy);
    for (let sx = 0; sx <= stampW * 0.85; sx += 8) {
      ctx.lineTo(pmX + pmR + 4 + sx, wy + Math.sin(sx * 0.22) * 2.5);
    }
    ctx.stroke();
  }
  ctx.restore();

  // Fine ruled address / message lines on right pane
  const lineStartY = py + Math.round(ph * 0.42);
  const lineGap = Math.max(40, Math.round(ph * 0.11));
  ctx.save();
  ctx.strokeStyle = "rgba(42, 34, 26, 0.2)";
  ctx.lineWidth = 1.2;
  for (let l = 0; l < 4; l++) {
    const ly = lineStartY + l * lineGap;
    ctx.beginPath();
    ctx.moveTo(rightX, ly);
    ctx.lineTo(rightEndX, ly);
    ctx.stroke();
  }
  ctx.restore();

  // Handwritten Caveat postcard greeting sitting gracefully along ruled lines
  const greeting = h.getFieldText(options, "title");
  if (greeting) {
    ctx.save();
    ctx.fillStyle = "#26211c";
    ctx.font = `500 ${Math.max(28, Math.round(rightW * 0.088))}px ${SCRIPT_STACK}`;
    ctx.textBaseline = "bottom";
    h.drawWrappedText(ctx, greeting, rightX + 4, lineStartY - 4, rightW - 8, lineGap, 4, "left");
    ctx.restore();
  }

  // Signature & city stamp below rules
  const subtitle = h.getFieldText(options, "subtitle");
  if (subtitle) {
    ctx.save();
    ctx.fillStyle = "#c13b2b";
    ctx.font = `700 ${Math.max(14, Math.round(rightW * 0.04))}px ${MONO_STACK}`;
    ctx.textBaseline = "bottom";
    h.drawTrackedText(ctx, subtitle.toUpperCase(), rightX + 4, py + ph - 8, 1.8, "left", rightW - 8);
    ctx.restore();
  }

  h.drawCreditMark(
    ctx,
    W / 2,
    H - 26,
    creditsText,
    darkOuter ? "rgba(246,240,230,0.58)" : "rgba(42,34,26,0.56)",
    darkOuter ? options.logoDark : options.logoLight,
  );
}

// ---------------------------------------------------------------------------
// B10 · story-chapter (TOP PRIORITY: Atmospheric darkroom + 3 physical Polaroids)
// ---------------------------------------------------------------------------
async function drawStoryChapter(
  ctx: CanvasRenderingContext2D,
  options: ComposeRenderOptions,
  creditsText: string,
  env: RenderEnv,
  h: ViralTemplateHelpers,
) {
  const { width: W, height: H } = h.canvasSize(ctx, env.scale);
  const photo0 = pickPhoto(options.photos, 0);

  // Warm darkroom atmospheric blur from hero photo (NEVER a flat black box!)
  const bgTile = await h.renderDevelopedTile(photo0, 320, Math.round((320 * H) / W), env);
  h.drawSoftBackdrop(ctx, bgTile, W, H, 0.5, env);

  // Rich charcoal-espresso darkroom vignette + warm archival grain
  const espressoVig = ctx.createRadialGradient(W * 0.5, H * 0.42, W * 0.14, W * 0.5, H * 0.5, Math.max(W, H) * 0.78);
  espressoVig.addColorStop(0, "rgba(48, 34, 24, 0.18)");
  espressoVig.addColorStop(0.55, "rgba(22, 17, 14, 0.44)");
  espressoVig.addColorStop(1, "rgba(10, 8, 7, 0.78)");
  ctx.fillStyle = espressoVig;
  ctx.fillRect(0, 0, W, H);
  h.paintPaperMicroTexture(ctx, W, H, true, false);

  // Subtle archival corner registration ticks
  ctx.save();
  ctx.strokeStyle = "rgba(245, 239, 230, 0.28)";
  ctx.lineWidth = 1.5;
  const tickPad = 36;
  const tickLen = 22;
  const corners: [number, number, number, number][] = [
    [tickPad, tickPad, 1, 1],
    [W - tickPad, tickPad, -1, 1],
    [tickPad, H - tickPad, 1, -1],
    [W - tickPad, H - tickPad, -1, -1],
  ];
  for (const [x, y, dx, dy] of corners) {
    ctx.beginPath();
    ctx.moveTo(x, y + dy * tickLen);
    ctx.lineTo(x, y);
    ctx.lineTo(x + dx * tickLen, y);
    ctx.stroke();
  }
  ctx.restore();

  const cream = "#f5efe6";
  const creamSoft = "rgba(245, 239, 230, 0.7)";

  // Header: tracked monospace eyebrow + italic Instrument Serif title + hairline rule + location/date
  const kicker = h.getFieldText(options, "kicker");
  const titleY = Math.round(H * 0.08);
  const tSize = Math.min(Math.round(H * 0.056), Math.max(66, Math.round(W * 0.09)));
  if (kicker) {
    ctx.save();
    ctx.fillStyle = creamSoft;
    ctx.font = `600 18px ${MONO_STACK}`;
    ctx.textBaseline = "top";
    h.drawTrackedText(ctx, kicker.toUpperCase(), W / 2, Math.round(H * 0.044), 3.4, "center", W * 0.8);
    ctx.restore();
  }

  const title = h.getFieldText(options, "title");
  if (title) {
    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.46)";
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 5;
    ctx.fillStyle = cream;
    ctx.font = options.titleFont === "instrument-italic"
      ? `italic 400 ${tSize}px ${SERIF_STACK}`
      : h.getTitleFontCss(options.titleFont, tSize);
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText(title, W / 2, titleY, W * 0.86);
    ctx.restore();
  }

  // Whisper-thin hairline rule + location/date subtitle (clean clearance below descenders; skipped if both empty)
  const subtitle = h.getFieldText(options, "subtitle");
  const ruleY = titleY + Math.round(tSize * 1.2);
  if (title || subtitle) {
    ctx.fillStyle = "rgba(245, 239, 230, 0.24)";
    ctx.fillRect(W / 2 - 140, ruleY, 280, 1);
  }

  if (subtitle) {
    ctx.save();
    ctx.fillStyle = creamSoft;
    ctx.font = `500 16px ${MONO_STACK}`;
    ctx.textBaseline = "top";
    h.drawTrackedText(ctx, subtitle.toUpperCase(), W / 2, ruleY + 14, 2.6, "center", W * 0.8);
    ctx.restore();
  }

  // 3 Real Physical Polaroids (drawInstantCardSurface + drawInstantEmulsionWindow + drawWashiTape + Caveat chin notes)
  const cards = getStoryChapterCards(options.aspect);
  const tapeOffsets = [
    { dx: -0.26, dy: -0.49, rot: -0.28 },
    { dx: 0.28, dy: -0.49, rot: 0.24 },
    { dx: -0.22, dy: -0.49, rot: -0.18 },
  ];

  for (let i = 0; i < cards.length; i++) {
    const spec = cards[i];
    const cw = Math.round(W * spec.card.w);
    const ch = Math.round(H * spec.card.h);
    const cx = Math.round(W * (spec.card.x + spec.card.w / 2));
    const cy = Math.round(H * (spec.card.y + spec.card.h / 2));
    const pw = Math.round(W * spec.photo.w);
    const ph = Math.round(H * spec.photo.h);
    const padX = Math.round((cw - pw) / 2);
    const padTop = Math.round(ch * 0.054);

    const tile = await h.renderDevelopedTile(pickPhoto(options.photos, i), pw, ph, env);
    const note = h.getFieldText(options, spec.captionField);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(spec.angle);

    // Physical warm ivory instant card stock with ambient + contact shadows & grain
    h.drawInstantCardSurface(ctx, -cw / 2, -ch / 2, cw, ch, 6, "ivory", W, H);
    // Recessed dark emulsion aperture with debossed shadow & catchlight
    h.drawInstantEmulsionWindow(ctx, tile, -cw / 2 + padX, -ch / 2 + padTop, pw, ph, 2, false);

    // Handwritten Caveat ink caption in Polaroid chin
    if (note) {
      const chinTop = -ch / 2 + padTop + ph;
      const chinMid = chinTop + (ch / 2 - chinTop) * 0.54;
      ctx.fillStyle = "#2b241d";
      ctx.font = `500 ${Math.max(28, Math.round(cw * 0.082))}px ${SCRIPT_STACK}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(note, 0, chinMid, pw * 0.94);
    }

    // Subtle archival frame index tucked in bottom-right chin corner
    ctx.fillStyle = "rgba(43, 36, 29, 0.34)";
    ctx.font = `500 12px ${MONO_STACK}`;
    ctx.textAlign = "right";
    ctx.textBaseline = "bottom";
    ctx.fillText(`0${i + 1}`, cw / 2 - padX, ch / 2 - 8);
    ctx.restore();

    // Translucent rice-paper washi tape pinning the upper corner of each Polaroid
    const tape = tapeOffsets[i];
    const tx = cx + Math.round(cw * tape.dx * Math.cos(spec.angle) - ch * tape.dy * Math.sin(spec.angle));
    const ty = cy + Math.round(cw * tape.dx * Math.sin(spec.angle) + ch * tape.dy * Math.cos(spec.angle));
    h.drawWashiTape(ctx, tx, ty, Math.round(cw * 0.34), 32, spec.angle + tape.rot, 8201 + i * 131);
  }

  // Quiet editorial footer note + credit mark
  const footer = h.getFieldText(options, "footer");
  if (footer) {
    ctx.save();
    ctx.fillStyle = creamSoft;
    ctx.font = `italic 400 ${Math.max(26, Math.round(W * 0.03))}px ${SERIF_STACK}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(footer, W / 2, H - 106, W * 0.82);
    ctx.restore();
  }

  h.drawCreditMark(ctx, W / 2, H - 28, creditsText, "rgba(245,239,230,0.52)", options.logoDark);
}

// ---------------------------------------------------------------------------
// Dispatcher invoked from posterComposer.ts drawFramePreset
// ---------------------------------------------------------------------------
export async function renderViralTemplate(
  ctx: CanvasRenderingContext2D,
  preset: FramePreset,
  options: ComposeRenderOptions,
  creditsText: string,
  env: RenderEnv,
  helpers: ViralTemplateHelpers,
): Promise<boolean> {
  switch (preset.id) {
    case "atelier-spine":
      await drawAtelierSpine(ctx, options, creditsText, env, helpers);
      return true;
    case "bracket-study":
      await drawBracketStudy(ctx, options, creditsText, env, helpers);
      return true;
    case "lookbook-inset":
      await drawLookbookInset(ctx, options, creditsText, env, helpers);
      return true;
    case "studio-plate":
      await drawStudioPlate(ctx, options, creditsText, env, helpers);
      return true;
    case "edition-grid":
      await drawEditionGrid(ctx, options, creditsText, env, helpers);
      return true;
    case "atelier-broadsheet":
      await drawAtelierBroadsheet(ctx, options, creditsText, env, helpers);
      return true;
    case "monthly-calendar":
      await drawMonthlyCalendar(ctx, options, creditsText, env, helpers);
      return true;
    case "year-in-film":
      await drawYearInFilm(ctx, options, creditsText, env, helpers);
      return true;
    case "boarding-pass":
      await drawBoardingPass(ctx, options, creditsText, env, helpers);
      return true;
    case "receipt-diary":
      await drawReceiptDiary(ctx, options, creditsText, env, helpers);
      return true;
    case "now-playing":
      await drawNowPlaying(ctx, options, creditsText, env, helpers);
      return true;
    case "weekend-zine":
      await drawWeekendZine(ctx, options, creditsText, env, helpers);
      return true;
    case "gallery-exif":
      await drawGalleryExif(ctx, options, creditsText, env, helpers);
      return true;
    case "film-proof-split":
      await drawFilmProofSplit(ctx, options, creditsText, env, helpers);
      return true;
    case "airmail-postcard":
      await drawAirmailPostcard(ctx, options, creditsText, env, helpers);
      return true;
    case "story-chapter":
      await drawStoryChapter(ctx, options, creditsText, env, helpers);
      return true;
    default:
      return false;
  }
}
