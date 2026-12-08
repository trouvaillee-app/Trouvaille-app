import { encode as encodeQr } from "uqr";
import type { RecipeValues } from "@/types";
import { cloneColorGrade, hasActiveHsl, hasActiveSplitTone, HSL_BANDS, SPLIT_TONE_SWATCHES } from "./colorGrade";
import { createDefaultRecipe, getFilmStock } from "./filmStocks";
import { getRecipeLookName } from "./cameraLooks";
import { renderFilmFrameToCanvas } from "./filmEngine";

const PREFIX = "TRV1:";

export type RecipeCardTheme = "dark" | "light";

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(b64u: string): Uint8Array {
  const b64 = b64u.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64u.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Encodes a film recipe into a compact shareable `TRV1:` string, omitting default values
 * so QR matrices stay low-density and scan instantly.
 */
export function encodeRecipeCode(name: string, recipe: RecipeValues): string {
  const defaults = createDefaultRecipe(recipe.stock, Boolean(recipe.dateStamp));
  const compact: Partial<RecipeValues> = { stock: recipe.stock };
  const keys: (keyof RecipeValues)[] = [
    "base", "mood", "tone", "dualMix", "light", "color", "fade", "grain", "grainSize",
    "halation", "bloom", "temp", "tint", "contrast", "highlights", "shadows",
    "chromaticAberration", "vignette", "optics", "opticsIntensity", "opticsSeed",
    "dateStamp", "dateStyle", "dateColor", "datePosition", "lookIntensity",
  ];
  for (const k of keys) {
    const val = recipe[k];
    if (val !== undefined && JSON.stringify(val) !== JSON.stringify(defaults[k])) {
      (compact as Record<string, unknown>)[k] = val;
    }
  }
  const { splitTone, hsl } = cloneColorGrade(recipe);
  if (splitTone) compact.splitTone = splitTone;
  if (hsl) compact.hsl = hsl;
  if ((recipe.engineVersion ?? 3) !== 3) compact.engineVersion = recipe.engineVersion;

  const payload = JSON.stringify({
    v: 1,
    n: name.trim().slice(0, 40) || getRecipeLookName(recipe, false),
    r: compact,
  });
  return `${PREFIX}${toBase64Url(new TextEncoder().encode(payload))}`;
}

export const DEFAULT_RECIPE_WEB_BASE = "https://trouvaille-web.trouvaillee-app.workers.dev";

export function buildRecipeDeepLink(name: string, recipe: RecipeValues): string {
  return `trouvaille://recipe?c=${encodeURIComponent(encodeRecipeCode(name, recipe))}`;
}

export function buildRecipeWebShareUrl(
  name: string,
  recipe: RecipeValues,
  baseUrl = DEFAULT_RECIPE_WEB_BASE,
): string {
  return `${baseUrl.replace(/\/+$/, "")}/r/?c=${encodeURIComponent(encodeRecipeCode(name, recipe))}`;
}

export function encodeRecipeQrMatrix(name: string, recipe: RecipeValues): { size: number; data: boolean[][] } {
  const res = encodeQr(buildRecipeWebShareUrl(name, recipe), { ecc: "M", border: 2 });
  return { size: res.size, data: res.data };
}

/**
 * Decodes a raw `TRV1:` string, a `trouvaille://recipe?c=TRV1:...` deep link,
 * or an `https://.../r/?c=TRV1:...` web recipe share URL.
 */
export function decodeRecipeCode(input: string): { name: string; recipe: RecipeValues } | null {
  let trimmed = input.trim();
  if (!trimmed || trimmed.length > 8192) return null;
  if (!trimmed.startsWith(PREFIX)) {
    try {
      const url = new URL(trimmed);
      if (url.protocol !== "trouvaille:" && url.protocol !== "https:" && url.protocol !== "http:") {
        return null;
      }
      const param = url.searchParams.get("c") ?? url.searchParams.get("code") ?? "";
      trimmed = param.trim();
    } catch {
      const idx = trimmed.indexOf(PREFIX);
      if (idx >= 0) trimmed = trimmed.slice(idx).split(/\s/)[0];
    }
  }
  if (!trimmed.startsWith(PREFIX)) return null;
  try {
    const json = new TextDecoder().decode(fromBase64Url(trimmed.slice(PREFIX.length)));
    const parsed = JSON.parse(json) as { v?: number; n?: unknown; r?: Partial<RecipeValues> };
    if (
      parsed.v !== 1
      || !parsed.r
      || typeof parsed.r !== "object"
      || Array.isArray(parsed.r)
      || typeof parsed.r.stock !== "string"
    ) {
      return null;
    }
    const base = createDefaultRecipe(parsed.r.stock, Boolean(parsed.r.dateStamp));
    const grade = cloneColorGrade(parsed.r);
    const recipe: RecipeValues = {
      ...base,
      ...parsed.r,
      stock: base.stock,
      splitTone: grade.splitTone,
      hsl: grade.hsl,
      engineVersion: 3,
    };
    const cleanedName =
      typeof parsed.n === "string"
        ? parsed.n.replace(/[\u0000-\u001F\u007F<>]/g, "").trim().slice(0, 40)
        : "";
    const name = cleanedName || getRecipeLookName(recipe, false);
    return { name, recipe };
  } catch {
    return null;
  }
}

function nearestSplitSwatch(hue?: number) {
  const target = (((hue ?? 38) % 360) + 360) % 360;
  let best = SPLIT_TONE_SWATCHES[0];
  let bestDist = 360;
  for (const sw of SPLIT_TONE_SWATCHES) {
    const d = Math.abs(sw.hue - target);
    const wrap = d > 180 ? 360 - d : d;
    if (wrap < bestDist) {
      bestDist = wrap;
      best = sw;
    }
  }
  return best;
}

function formatRecipeMetrics(recipe: RecipeValues) {
  const stockSpec = getFilmStock(recipe.stock);
  const ev = ((recipe.light - 50) / 25);
  const evText = `${ev >= 0 ? "+" : ""}${ev.toFixed(1)}`;
  const evPos = Math.max(4, Math.min(96, 50 + (ev / 2) * 50));

  const splitActive = hasActiveSplitTone(recipe.splitTone);
  const shadowSw = splitActive && (recipe.splitTone?.shadowAmount ?? 0) > 0.5
    ? nearestSplitSwatch(recipe.splitTone?.shadowHue)
    : null;
  const hiSw = splitActive && (recipe.splitTone?.highlightAmount ?? 0) > 0.5
    ? nearestSplitSwatch(recipe.splitTone?.highlightHue)
    : null;

  const splitShadowColor = shadowSw?.color ?? (stockSpec.monochrome ? "#7f8794" : "#4898b0");
  const splitHiColor = hiSw?.color ?? (stockSpec.monochrome ? "#e6e0d4" : "#e59a4c");
  const splitLabel = shadowSw && hiSw
    ? `${shadowSw.label} · ${hiSw.label}`
    : shadowSw
      ? `${shadowSw.label} Shd`
      : hiSw
        ? `${hiSw.label} Hi`
        : stockSpec.monochrome
          ? "Silver Mono"
          : "Stock Color";

  let topHslLabel = stockSpec.monochrome ? "Pure B&W" : "Natural";
  let topMag = 0;
  const hslActive = hasActiveHsl(recipe.hsl);
  const hslDots = HSL_BANDS.map((band) => {
    const adj = recipe.hsl?.[band.id];
    const h = adj?.hue ?? 0;
    const s = adj?.sat ?? 0;
    const l = adj?.lum ?? 0;
    const mag = Math.max(Math.abs(h), Math.abs(s), Math.abs(l));
    if (mag > topMag && mag > 0.5) {
      topMag = mag;
      const primary = Math.abs(s) >= Math.abs(h) && Math.abs(s) >= Math.abs(l)
        ? s
        : Math.abs(h) >= Math.abs(l)
          ? h
          : l;
      topHslLabel = `${band.label} ${primary >= 0 ? "+" : ""}${Math.round(primary)}`;
    }
    return { color: band.swatch, on: hslActive && mag > 0.5 };
  });

  return {
    stockName: stockSpec.name,
    iso: stockSpec.iso || "400",
    evText,
    evPos,
    grain: String(Math.round(recipe.grain)).padStart(2, "0"),
    fade: String(Math.round(recipe.fade)).padStart(2, "0"),
    halation: String(Math.round(recipe.halation ?? 0)).padStart(2, "0"),
    splitShadowColor,
    splitHiColor,
    splitLabel,
    hslDots,
    topHslLabel,
  };
}

function loadImageSafe(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawCover(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  sw: number,
  sh: number,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
) {
  const scale = Math.max(dw / Math.max(1, sw), dh / Math.max(1, sh));
  const rw = sw * scale;
  const rh = sh * scale;
  const ox = dx + (dw - rw) * 0.5;
  const oy = dy + (dh - rh) * 0.5;
  ctx.drawImage(source, ox, oy, rw, rh);
}

/**
 * Renders the sharp 0px double-notched Liquid Glass Shareable Recipe Card + scannable QR Code
 * (Varian A · Optical Dial & Color DNA, full English) at 1080×1920 (2× 540×960 artboard).
 */
export async function renderRecipeCardToDataUrl({
  photoUrl,
  name,
  recipe,
  authorHandle,
  theme = "dark",
  capturedAt,
}: {
  photoUrl: string;
  name: string;
  recipe: RecipeValues;
  authorHandle?: string;
  theme?: RecipeCardTheme;
  capturedAt?: string;
}): Promise<string> {
  const SCALE = 2;
  const W = 540;
  const H = 960;
  const canvas = document.createElement("canvas");
  canvas.width = W * SCALE;
  canvas.height = H * SCALE;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  if (typeof document !== "undefined" && document.fonts?.load) {
    await Promise.allSettled([
      document.fonts.load('400 40px "Instrument Serif"'),
      document.fonts.load('italic 46px "Instrument Serif"'),
    ]);
  }

  const dark = theme === "dark";
  const stageBg = dark ? "#09090b" : "#f4f4f6";
  const ink = dark ? "#fafafa" : "#0f172a";
  const sub = dark ? "#a1a1aa" : "#52525b";
  const mute = dark ? "rgba(255,255,255,0.42)" : "rgba(15,23,42,0.44)";
  const hair = dark ? "rgba(255,255,255,0.12)" : "rgba(15,23,42,0.10)";
  const dash = dark ? "rgba(255,255,255,0.22)" : "rgba(15,23,42,0.18)";
  const glassTile = dark ? "rgba(255,255,255,0.055)" : "rgba(15,23,42,0.038)";
  const needle = dark ? "#f5d08a" : "#0f172a";

  const metrics = formatRecipeMetrics(recipe);
  const titleText = name.trim() || getRecipeLookName(recipe, false);
  const cleanHandle = authorHandle?.trim().replace(/^@/, "");
  const handleText = cleanHandle ? `@${cleanHandle}` : "Trouvaille Lab";
  const dateObj = capturedAt ? new Date(capturedAt) : new Date();
  const dateText = Number.isNaN(dateObj.getTime())
    ? new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
    : dateObj.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  const trvCode = encodeRecipeCode(titleText, recipe);
  const qr = encodeRecipeQrMatrix(titleText, recipe);

  ctx.scale(SCALE, SCALE);
  ctx.fillStyle = stageBg;
  ctx.fillRect(0, 0, W, H);

  // Top centered Trouvaille mark + italic serif brand
  const logoImg = await loadImageSafe(dark ? "/logo-mark-light.webp" : "/logo-mark-dark.png");
  ctx.save();
  ctx.font = 'italic 400 26px "Instrument Serif", Georgia, serif';
  const brandW = ctx.measureText("Trouvaille").width;
  const markH = 24;
  const markRatio =
    logoImg && logoImg.naturalWidth > 0 && logoImg.naturalHeight > 0
      ? logoImg.naturalWidth / logoImg.naturalHeight
      : 215 / 320;
  const markW = Math.max(12, Math.round(markH * markRatio));
  const gap = 8;
  const startX = (W - (logoImg ? markW + gap + brandW : brandW)) * 0.5;
  if (logoImg) {
    ctx.save();
    ctx.globalAlpha = dark ? 0.96 : 0.92;
    ctx.drawImage(logoImg, startX, Math.round(46 - markH / 2), markW, markH);
    ctx.restore();
  }
  ctx.fillStyle = ink;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillText("Trouvaille", logoImg ? startX + markW + gap : startX, 46);
  ctx.restore();

  // Build sharp 0px double-notched ticket on offscreen canvas for clean drop-shadow + true cutout notches
  const TX = 36;
  const TY = 100;
  const TW = 468;
  const TH = 800;
  const ticketCanvas = document.createElement("canvas");
  ticketCanvas.width = TW * SCALE;
  ticketCanvas.height = TH * SCALE;
  const t = ticketCanvas.getContext("2d");
  if (!t) return canvas.toDataURL("image/jpeg", 0.94);
  t.scale(SCALE, SCALE);

  // Ticket Liquid Glass body gradient (exact SKD foundation)
  const bodyGrad = t.createLinearGradient(0, 0, TW * 0.65, TH);
  if (dark) {
    bodyGrad.addColorStop(0, "#333640");
    bodyGrad.addColorStop(0.58, "#22242c");
    bodyGrad.addColorStop(1, "#15171c");
  } else {
    bodyGrad.addColorStop(0, "#ffffff");
    bodyGrad.addColorStop(1, "#eceef2");
  }
  t.fillStyle = bodyGrad;
  t.fillRect(0, 0, TW, TH);

  // Specular top-left & bottom-right glass catchlights
  const topSheen = t.createRadialGradient(TW * 0.14, 0, 8, TW * 0.14, 0, TW * 0.95);
  topSheen.addColorStop(0, dark ? "rgba(255,255,255,0.18)" : "rgba(255,255,255,0.95)");
  topSheen.addColorStop(0.62, "rgba(255,255,255,0)");
  t.fillStyle = topSheen;
  t.fillRect(0, 0, TW, TH);

  const botSheen = t.createRadialGradient(TW * 0.92, TH, 8, TW * 0.92, TH, TW * 0.72);
  botSheen.addColorStop(0, dark ? "rgba(255,255,255,0.08)" : "rgba(255,255,255,0.70)");
  botSheen.addColorStop(0.58, "rgba(255,255,255,0)");
  t.fillStyle = botSheen;
  t.fillRect(0, 0, TW, TH);

  // Outer 1px bevel border + crisp top highlight
  t.strokeStyle = dark ? "rgba(255,255,255,0.14)" : "rgba(15,23,42,0.10)";
  t.lineWidth = 1;
  t.strokeRect(0.5, 0.5, TW - 1, TH - 1);
  t.fillStyle = dark ? "rgba(255,255,255,0.26)" : "rgba(255,255,255,0.95)";
  t.fillRect(1, 0, TW - 2, 1.5);

  // TOP HERO PHOTO (Opsi 3: 308px tall sharp gallery window)
  const px = 14, py = 14, pw = TW - 28, ph = 308;
  const photoImg = await loadImageSafe(photoUrl);
  t.save();
  t.beginPath();
  t.rect(px, py, pw, ph);
  t.clip();
  t.fillStyle = dark ? "#14161b" : "#dfe2e7";
  t.fillRect(px, py, pw, ph);
  if (photoImg) {
    const devCanvas = document.createElement("canvas");
    renderFilmFrameToCanvas(devCanvas, photoImg, recipe, { targetWidth: pw * 2, targetHeight: ph * 2 });
    drawCover(t, devCanvas, devCanvas.width, devCanvas.height, px, py, pw, ph);
  }
  const photoGlaze = t.createRadialGradient(px + pw * 0.14, py, 4, px + pw * 0.14, py, pw * 0.85);
  photoGlaze.addColorStop(0, "rgba(255,255,255,0.22)");
  photoGlaze.addColorStop(0.58, "rgba(255,255,255,0)");
  t.fillStyle = photoGlaze;
  t.fillRect(px, py, pw, ph);

  const photoFoot = t.createLinearGradient(0, py + ph * 0.65, 0, py + ph);
  photoFoot.addColorStop(0, "rgba(0,0,0,0)");
  photoFoot.addColorStop(1, "rgba(0,0,0,0.42)");
  t.fillStyle = photoFoot;
  t.fillRect(px, py, pw, ph);

  t.font = '600 11px ui-monospace, "SF Mono", Menlo, monospace';
  t.fillStyle = "rgba(255,255,255,0.92)";
  t.textBaseline = "bottom";
  t.textAlign = "left";
  t.fillText(metrics.stockName.toUpperCase(), px + 16, py + ph - 14);
  t.textAlign = "right";
  t.fillText(`ISO ${metrics.iso}  ·  35MM`, px + pw - 16, py + ph - 14);
  t.restore();

  t.strokeStyle = dark ? "rgba(255,255,255,0.24)" : "rgba(15,23,42,0.12)";
  t.lineWidth = 1;
  t.strokeRect(px + 0.5, py + 0.5, pw - 1, ph - 1);

  // TITLE BAND (y: 322 -> 412)
  t.fillStyle = ink;
  t.textAlign = "center";
  t.textBaseline = "middle";
  t.font = 'italic 400 44px "Instrument Serif", Georgia, serif';
  t.fillText(titleText, TW * 0.5, 358, TW - 56);

  t.fillStyle = sub;
  t.font = '600 11px ui-monospace, "SF Mono", Menlo, monospace';
  t.fillText(`${metrics.stockName.toUpperCase()}  ·  35MM FILM RECIPE`, TW * 0.5, 392, TW - 56);

  // Perforated seams at y=412 and y=680
  const drawDashedSeam = (yPos: number) => {
    t.save();
    t.strokeStyle = dash;
    t.lineWidth = 1.5;
    t.setLineDash([6, 5]);
    t.beginPath();
    t.moveTo(28, yPos);
    t.lineTo(TW - 28, yPos);
    t.stroke();
    t.restore();
  };
  drawDashedSeam(412);
  drawDashedSeam(680);

  // MIDDLE CHAMBER (Varian A · Optical Dial & Color DNA, y: 412 -> 680)
  const mx = 28;
  const mw = TW - 56;

  // 1. Quiet Apple EXIF meta row
  t.textBaseline = "middle";
  t.textAlign = "left";
  t.fillStyle = ink;
  t.font = '600 13px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
  t.fillText(handleText, mx, 437, mw * 0.52);
  t.textAlign = "right";
  t.fillStyle = sub;
  t.font = '500 11px ui-monospace, "SF Mono", Menlo, monospace';
  t.fillText(`${dateText.toUpperCase()}  ·  35MM`, mx + mw, 437, mw * 0.48);

  // 2. Exposure Dial glass box (y: 456 -> 528)
  const dy = 456, dh = 72;
  t.fillStyle = glassTile;
  t.fillRect(mx, dy, mw, dh);
  t.strokeStyle = hair;
  t.strokeRect(mx + 0.5, dy + 0.5, mw - 1, dh - 1);

  t.textAlign = "left";
  t.textBaseline = "alphabetic";
  t.fillStyle = sub;
  t.font = '600 10.5px ui-monospace, "SF Mono", Menlo, monospace';
  t.fillText("EXPOSURE DIAL", mx + 14, dy + 22);

  t.textAlign = "right";
  t.fillStyle = ink;
  t.font = '400 25px "Instrument Serif", Georgia, serif';
  const evLabel = `${metrics.evText} EV`;
  t.fillText(evLabel, mx + mw - 14, dy + 24);

  const rx0 = mx + 14;
  const rw = mw - 28;
  const tickBaseY = dy + 50;
  for (let i = 0; i < 25; i++) {
    const major = i % 6 === 0;
    const txPos = rx0 + (i / 24) * rw;
    t.fillStyle = major ? (dark ? "rgba(250,250,250,0.65)" : "rgba(15,23,42,0.65)") : mute;
    t.fillRect(txPos - 0.5, tickBaseY - (major ? 14 : 7), 1, major ? 14 : 7);
  }
  const needleX = rx0 + (metrics.evPos / 100) * rw;
  t.save();
  t.fillStyle = needle;
  if (dark) {
    t.shadowColor = "rgba(245,208,138,0.55)";
    t.shadowBlur = 8;
  }
  t.fillRect(needleX - 1.5, tickBaseY - 18, 3, 18);
  t.restore();

  t.font = '500 9.5px ui-monospace, "SF Mono", Menlo, monospace';
  t.fillStyle = mute;
  t.textBaseline = "top";
  const stops = ["-2", "-1", "0", "+1", "+2"];
  stops.forEach((s, idx) => {
    t.textAlign = idx === 0 ? "left" : idx === 4 ? "right" : "center";
    t.fillText(s, rx0 + (idx / 4) * rw, tickBaseY + 5);
  });

  // 3. 3-Column borderless optical readouts (y: 544 -> 604)
  const sy = 544;
  const colW = mw / 3;
  const specs = [
    { k: "GRAIN", v: metrics.grain },
    { k: "FADE", v: metrics.fade },
    { k: "HALATION", v: metrics.halation },
  ];
  specs.forEach((sp, idx) => {
    const cx = mx + idx * colW + (idx === 0 ? 0 : 12);
    if (idx > 0) {
      t.fillStyle = hair;
      t.fillRect(mx + idx * colW, sy + 2, 1, 52);
    }
    t.textAlign = "left";
    t.textBaseline = "top";
    t.fillStyle = sub;
    t.font = '600 10px ui-monospace, "SF Mono", Menlo, monospace';
    t.fillText(sp.k, cx, sy + 2);
    t.fillStyle = ink;
    t.font = '400 34px "Instrument Serif", Georgia, serif';
    t.fillText(sp.v, cx, sy + 20);
  });

  // 4. Color DNA bar: Split-Tone gradient capsule + 6-band OKLCh beads (y: 620 -> 658)
  const cy = 620, ch = 36;
  t.fillStyle = glassTile;
  t.fillRect(mx, cy, mw, ch);
  t.strokeStyle = hair;
  t.strokeRect(mx + 0.5, cy + 0.5, mw - 1, ch - 1);

  const swGrad = t.createLinearGradient(mx + 12, cy, mx + 44, cy);
  swGrad.addColorStop(0, metrics.splitShadowColor);
  swGrad.addColorStop(1, metrics.splitHiColor);
  t.fillStyle = swGrad;
  t.fillRect(mx + 12, cy + 13, 32, 10);

  t.textAlign = "left";
  t.textBaseline = "middle";
  t.fillStyle = ink;
  t.font = '500 10.5px ui-monospace, "SF Mono", Menlo, monospace';
  t.fillText(metrics.splitLabel, mx + 52, cy + ch * 0.5);

  t.textAlign = "right";
  t.fillStyle = sub;
  t.fillText(metrics.topHslLabel, mx + mw - 12, cy + ch * 0.5);
  const hslTextW = t.measureText(metrics.topHslLabel).width;
  const dotsRight = mx + mw - 12 - hslTextW - 10;
  for (let i = metrics.hslDots.length - 1; i >= 0; i--) {
    const dot = metrics.hslDots[i];
    const dxPos = dotsRight - (metrics.hslDots.length - 1 - i) * 11;
    t.save();
    t.globalAlpha = dot.on ? 1 : 0.24;
    t.fillStyle = dot.color;
    t.beginPath();
    t.arc(dxPos, cy + ch * 0.5, 3.5, 0, Math.PI * 2);
    t.fill();
    t.restore();
  }

  // BOTTOM FOOTER (Opsi 1 · Full English, Single Real Scannable QR Code, y: 680 -> 800)
  const fy = 740;
  t.textAlign = "left";
  t.textBaseline = "middle";
  t.fillStyle = ink;
  t.font = 'italic 400 25px "Instrument Serif", Georgia, serif';
  t.fillText("Trouvaille", 32, fy - 18);

  t.fillStyle = sub;
  t.font = '500 12.5px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
  t.fillText("Scan QR to load recipe", 32, fy + 6);

  t.fillStyle = mute;
  t.font = '500 10.5px ui-monospace, "SF Mono", Menlo, monospace';
  t.fillText(trvCode.slice(0, 24), 32, fy + 25);

  // Crisp white QR plate on right (84×84)
  const qrBox = 84;
  const qx = TW - 32 - qrBox;
  const qy = fy - qrBox * 0.5;
  t.fillStyle = "#ffffff";
  t.fillRect(qx, qy, qrBox, qrBox);
  t.strokeStyle = dark ? "rgba(255,255,255,0.22)" : "rgba(15,23,42,0.12)";
  t.strokeRect(qx + 0.5, qy + 0.5, qrBox - 1, qrBox - 1);

  const cell = qrBox / qr.size;
  t.fillStyle = "#0f172a";
  for (let r = 0; r < qr.size; r++) {
    const row = qr.data[r];
    for (let c = 0; c < qr.size; c++) {
      if (row[c]) {
        t.fillRect(qx + c * cell, qy + r * cell, Math.ceil(cell), Math.ceil(cell));
      }
    }
  }

  // Punch semicircular die-cut side notches cleanly via destination-out
  t.save();
  t.globalCompositeOperation = "destination-out";
  for (const ny of [412, 680]) {
    for (const nx of [0, TW]) {
      t.beginPath();
      t.arc(nx, ny, 13, 0, Math.PI * 2);
      t.fill();
    }
  }
  t.restore();

  // Composite ticket onto matte stage with authentic Liquid Glass shadow
  ctx.save();
  ctx.shadowColor = dark ? "rgba(0,0,0,0.62)" : "rgba(15,23,42,0.16)";
  ctx.shadowBlur = dark ? 30 : 26;
  ctx.shadowOffsetY = 20;
  ctx.drawImage(ticketCanvas, TX, TY, TW, TH);
  ctx.restore();

  return canvas.toDataURL("image/jpeg", 0.94);
}
