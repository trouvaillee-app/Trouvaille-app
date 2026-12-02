import type { FilmStockId } from "@/types";
import { ACTIVE_FINISHING_WASHES } from "./filmMoods";
import { FILM_OPTIC_GROUPS, getFilmOptic, type FilmOpticId } from "./filmOptics";
import { FILM_STOCKS, getFilmStock } from "./filmStocks";
import { CAMERA_FRAME_PRESETS, LEGACY_CAMERA_FRAME_PRESETS } from "./framePresets";
import { VIDEO_PRESETS } from "./videoPresets";

export type ProPaywallSource =
  | "stock"
  | "wash"
  | "optic"
  | "dual"
  | "frame"
  | "video"
  | "lut"
  | "superraw"
  | "highres"
  | "saved-looks"
  | "profile";

export interface ProPaywallContext {
  source: ProPaywallSource;
  itemName?: string;
}

export const FREE_PHOTO_MAX_EDGE = 2048;
export const FREE_MAX_SAVED_LOOKS = 3;

export const FREE_STOCK_IDS = new Set<string>([
  "portra-atelier",
  "aster-400",
  "flash-35",
  "gold-100",
  "eterna-3513",
  "cine-2383",
  "silver-50",
]);

export const FREE_WASH_KEYS = new Set<string>([
  "tone:warm-ivory",
  "mood:magic-hour",
]);

export const FREE_OPTIC_IDS = new Set<string>([
  "edge-leak",
  "film-burn",
  "diffusion",
  "holga",
  "dust-specks",
]);

export const FREE_FRAME_IDS = new Set<string>([
  "sprocket-135",
  "square-120",
  "polaroid-float",
  "over-sprocket",
  "cinema",
  "viewfinder",
  "cinema-poster",
  "chroniques",
  "magazine-cover",
  "swatch-card",
  "spiral-journal",
  "photobooth-4",
  "photo-dump",
  "quad-strip",
  "monolith",
  "contact-sheet",
  "calendar-recap",
  "moodboard-4",
]);

export const FREE_VIDEO_PRESET_IDS = new Set<string>([
  "daylight",
  "compact",
  "noir",
]);

const ACTIVE_STOCK_ID_SET = new Set<string>(FILM_STOCKS.map((stock) => stock.id));
const ACTIVE_WASH_MAP = new Map<string, (typeof ACTIVE_FINISHING_WASHES)[number]>(
  ACTIVE_FINISHING_WASHES.map((wash) => [wash.key, wash]),
);
const ACTIVE_OPTIC_MAP = new Map<string, { id: string; name: string }>(
  FILM_OPTIC_GROUPS.flatMap((group) => group.options.map((option) => [option.id, option] as const)),
);
const ACTIVE_FRAME_ID_SET = new Set<string>(CAMERA_FRAME_PRESETS.map((preset) => preset.id));
const LEGACY_FRAME_ID_SET = new Set<string>(LEGACY_CAMERA_FRAME_PRESETS.map((preset) => preset.id));
const ACTIVE_VIDEO_PRESET_ID_SET = new Set<string>(VIDEO_PRESETS.map((preset) => preset.id));

/** Returns true only for active curated Pro stocks; legacy/retired stocks stay free. */
export function isProStock(id?: string): boolean {
  if (!id || id === "original") return false;
  return ACTIVE_STOCK_ID_SET.has(id) && !FREE_STOCK_IDS.has(id);
}

/** Returns true only for active curated Pro finishing washes; legacy/empty washes stay free. */
export function isProWash(key?: string): boolean {
  if (!key) return false;
  return ACTIVE_WASH_MAP.has(key) && !FREE_WASH_KEYS.has(key);
}

/** Returns true only for active curated Pro optics; legacy/retired optics stay free. */
export function isProOptic(id?: string): boolean {
  if (!id) return false;
  return ACTIVE_OPTIC_MAP.has(id) && !FREE_OPTIC_IDS.has(id);
}

/** Returns true only for active curated Pro Compose frames; legacy frames stay free. */
export function isProFrame(id?: string): boolean {
  if (!id) return false;
  return ACTIVE_FRAME_ID_SET.has(id) && !LEGACY_FRAME_ID_SET.has(id) && !FREE_FRAME_IDS.has(id);
}

/** Returns true only for active curated Pro cinema video presets. */
export function isProVideoPreset(id?: string): boolean {
  if (!id) return false;
  return ACTIVE_VIDEO_PRESET_ID_SET.has(id) && !FREE_VIDEO_PRESET_IDS.has(id);
}

/**
 * Inspects a live camera/editor look state and returns the highest-priority Pro paywall context,
 * or null if the look is completely free (including grandfathered legacy presets).
 */
export function findProGateInLookState(params: {
  stockId?: string;
  finishingWashKey?: string;
  optics?: Partial<Record<string, string>>;
  layersCount?: number;
}): ProPaywallContext | null {
  if (params.stockId && isProStock(params.stockId)) {
    return {
      source: "stock",
      itemName: getFilmStock(params.stockId as FilmStockId).name,
    };
  }

  if (params.finishingWashKey && isProWash(params.finishingWashKey)) {
    return {
      source: "wash",
      itemName: ACTIVE_WASH_MAP.get(params.finishingWashKey)?.name,
    };
  }

  const activeOpticIds = Object.values(params.optics ?? {}).filter(
    (value): value is string => typeof value === "string" && value.length > 0,
  );

  for (const opticId of activeOpticIds) {
    if (isProOptic(opticId)) {
      return {
        source: "optic",
        itemName: ACTIVE_OPTIC_MAP.get(opticId)?.name ?? getFilmOptic(opticId as FilmOpticId)?.name,
      };
    }
  }

  if (activeOpticIds.length > 1 || (params.layersCount ?? 0) > 1) {
    return {
      source: "dual",
      itemName: "Multi-Layer Optics",
    };
  }

  return null;
}
