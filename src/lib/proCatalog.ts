import type { CameraFramePreset, ComposeDraft, ComposeLayout, FilmStockId, RecipeValues } from "@/types";
import { getFilmStock } from "./filmStocks";

export type ProPaywallSource =
  | "guest-daily-quota"
  | "export-quota"
  | "highres"
  | "stock"
  | "frame"
  | "custom-lut"
  | "pro-capture"
  | "onboarding"
  | "profile";

export interface ProPaywallContext {
  source: ProPaywallSource;
  itemName?: string;
  remaining?: number;
  limit?: number;
}

export const FREE_PHOTO_MAX_EDGE = 4032;

export const FREE_STOCK_IDS: ReadonlySet<FilmStockId> = new Set<FilmStockId>([
  "portra-atelier",
  "gold-400",
  "classic-neg-200",
  "aster-400",
  "eterna-3513",
  "cine-2383",
  "silvertone-100",
  "tri-400",
]);

export const FREE_FRAME_IDS: ReadonlySet<CameraFramePreset> = new Set<CameraFramePreset>([
  "sprocket-135",
  "square-120",
  "polaroid-float",
  "instax-mini",
  "cinema",
  "viewfinder",
  "magazine-cover",
  "swatch-card",
  "editorial-letter",
  "polaroid-stack",
  "photobooth-4",
  "film-roll-4",
  "film-trio",
  "slide-mount",
  "calendar-recap",
]);

export function isStockPro(id: FilmStockId): boolean {
  return !FREE_STOCK_IDS.has(id);
}

export function isFramePro(id: ComposeLayout): boolean {
  return !FREE_FRAME_IDS.has(id as CameraFramePreset);
}

export function getRecipeProBlock(
  recipe: RecipeValues,
  hasPro: boolean,
  options?: { isBakedVideo?: boolean },
): ProPaywallContext | null {
  if (hasPro) return null;
  if (recipe.customLutData) {
    return { source: "custom-lut", itemName: recipe.customLutName || "Custom .cube LUT" };
  }
  if ((options?.isBakedVideo || recipe.base !== "original") && isStockPro(recipe.stock)) {
    return { source: "stock", itemName: getFilmStock(recipe.stock).name };
  }
  return null;
}

export function getComposeProBlock(
  draft: Pick<ComposeDraft, "layout" | "stockOverride">,
  hasPro: boolean,
  frameName?: string,
  slotRecipes?: readonly RecipeValues[],
): ProPaywallContext | null {
  if (hasPro) return null;
  if (isFramePro(draft.layout)) {
    return { source: "frame", itemName: frameName || draft.layout };
  }
  if (draft.stockOverride && isStockPro(draft.stockOverride)) {
    return { source: "stock", itemName: getFilmStock(draft.stockOverride).name };
  }
  if (!draft.stockOverride && slotRecipes?.length) {
    for (const recipe of slotRecipes) {
      const block = getRecipeProBlock(recipe, hasPro);
      if (block) return block;
    }
  }
  return null;
}

export function computeAnnualSavingsPercent(monthlyPrice?: number, yearlyPrice?: number): number | null {
  if (
    typeof monthlyPrice !== "number"
    || typeof yearlyPrice !== "number"
    || !Number.isFinite(monthlyPrice)
    || !Number.isFinite(yearlyPrice)
    || monthlyPrice <= 0
    || yearlyPrice <= 0
  ) {
    return null;
  }
  const pct = Math.round((1 - yearlyPrice / (monthlyPrice * 12)) * 100);
  return pct > 0 && pct < 95 ? pct : null;
}
