import type { RecipeValues } from "@/types";
import { createDefaultRecipe } from "./filmStocks";
import { getRecipeLookName } from "./cameraLooks";
import { renderFilmFrameToCanvas } from "./filmEngine";

const PREFIX = "TRV1:";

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
 * Encodes a saved film recipe into a compact shareable `TRV1:` code string.
 */
export function encodeRecipeCode(name: string, recipe: RecipeValues): string {
  const compact: Partial<RecipeValues> = {
    stock: recipe.stock,
    base: recipe.base,
    mood: recipe.mood,
    tone: recipe.tone,
    dualMix: recipe.dualMix,
    light: recipe.light,
    color: recipe.color,
    fade: recipe.fade,
    grain: recipe.grain,
    grainSize: recipe.grainSize,
    halation: recipe.halation,
    bloom: recipe.bloom,
    temp: recipe.temp,
    tint: recipe.tint,
    contrast: recipe.contrast,
    highlights: recipe.highlights,
    shadows: recipe.shadows,
    chromaticAberration: recipe.chromaticAberration,
    vignette: recipe.vignette,
    optics: recipe.optics,
    opticsIntensity: recipe.opticsIntensity,
    opticsSeed: recipe.opticsSeed,
    dateStamp: recipe.dateStamp,
    dateStyle: recipe.dateStyle,
    dateColor: recipe.dateColor,
    datePosition: recipe.datePosition,
    engineVersion: recipe.engineVersion ?? 3,
  };
  const payload = JSON.stringify({
    v: 1,
    n: name.trim().slice(0, 40) || getRecipeLookName(recipe, false),
    r: compact,
  });
  const bytes = new TextEncoder().encode(payload);
  return `${PREFIX}${toBase64Url(bytes)}`;
}

/**
 * Decodes a `TRV1:` recipe code back into a validated `{ name, recipe }` pair, or returns null.
 */
export function decodeRecipeCode(code: string): { name: string; recipe: RecipeValues } | null {
  const trimmed = code.trim();
  if (!trimmed.startsWith(PREFIX)) return null;
  try {
    const json = new TextDecoder().decode(fromBase64Url(trimmed.slice(PREFIX.length)));
    const parsed = JSON.parse(json) as { v?: number; n?: unknown; r?: Partial<RecipeValues> };
    if (parsed.v !== 1 || !parsed.r || typeof parsed.r.stock !== "string") return null;
    const base = createDefaultRecipe(parsed.r.stock, Boolean(parsed.r.dateStamp));
    const recipe: RecipeValues = {
      ...base,
      ...parsed.r,
      stock: base.stock,
      engineVersion: 3,
    };
    const name = typeof parsed.n === "string" && parsed.n.trim() ? parsed.n.trim().slice(0, 40) : getRecipeLookName(recipe, false);
    return { name, recipe };
  } catch {
    return null;
  }
}

/**
 * Renders a Liquid Glass Recipe Specimen Card JPEG suitable for sharing recipes with friends.
 */
export async function renderRecipeCardToDataUrl({
  photoUrl,
  name,
  recipe,
  authorHandle,
}: {
  photoUrl: string;
  name: string;
  recipe: RecipeValues;
  authorHandle?: string;
}): Promise<string> {
  const W = 720;
  const H = 960;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  ctx.fillStyle = "#0e0e10";
  ctx.fillRect(0, 0, W, H);

  try {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = photoUrl;
    await img.decode();
    const preview = document.createElement("canvas");
    renderFilmFrameToCanvas(preview, img, recipe, { targetWidth: 624, targetHeight: 540 });

    // Subtle frosted blur background
    ctx.save();
    ctx.filter = "blur(32px) brightness(0.32)";
    ctx.drawImage(preview, -40, -40, W + 80, H + 80);
    ctx.restore();

    // Inner Liquid Glass card
    ctx.save();
    ctx.fillStyle = "rgba(22, 22, 24, 0.72)";
    ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(48, 48, W - 96, H - 96, 28);
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.roundRect(72, 72, W - 144, 520, 18);
    ctx.clip();
    ctx.drawImage(preview, 72, 72, W - 144, 520);
    ctx.restore();
  } catch {
    // Fallback if preview image cannot be decoded
  }

  ctx.fillStyle = "#f4efe6";
  ctx.textAlign = "left";
  ctx.font = 'italic 400 44px "Instrument Serif", Georgia, serif';
  ctx.fillText(name || getRecipeLookName(recipe), 72, 668, W - 144);

  ctx.fillStyle = "rgba(244, 239, 230, 0.62)";
  ctx.font = '500 15px ui-monospace, "SF Mono", Menlo, monospace';
  ctx.fillText(getRecipeLookName(recipe).toUpperCase(), 72, 704, W - 144);

  const metrics = [
    `EXP ${recipe.light - 50 >= 0 ? "+" : ""}${recipe.light - 50}`,
    `GRN ${recipe.grain}`,
    `FADE ${recipe.fade}`,
    `HAL ${recipe.halation ?? 0}`,
  ].join("   ·   ");
  ctx.fillStyle = "rgba(244, 239, 230, 0.78)";
  ctx.fillText(metrics, 72, 760, W - 144);

  ctx.fillStyle = "rgba(244, 239, 230, 0.48)";
  ctx.font = '500 13px ui-monospace, "SF Mono", Menlo, monospace';
  const cleanHandle = authorHandle?.trim().replace(/^@/, "");
  ctx.fillText(cleanHandle ? `TROUVAILLE RECIPE  ·  @${cleanHandle.toUpperCase()}` : "TROUVAILLE RECIPE CARD", 72, 876, W - 144);

  return canvas.toDataURL("image/jpeg", 0.92);
}
