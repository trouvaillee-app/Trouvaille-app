import type { FilmStockId, RecipeValues } from "@/types";
import { createDefaultRecipe } from "./filmStocks";

export interface VideoPreset {
  id: string;
  name: string;
  shortName: string;
  description: string;
  stock: FilmStockId;
}

/** Built-in motion looks. They share the same film engine as still capture. */
export const VIDEO_PRESETS: readonly VideoPreset[] = [
  {
    id: "daylight",
    name: "Daylight 400",
    shortName: "Daylight",
    description: "Balanced colour with a soft dusk roll-off.",
    stock: "aster-400",
  },
  {
    id: "linen",
    name: "Linen 160",
    shortName: "Linen",
    description: "Airy highlights and gentle portrait contrast.",
    stock: "linen-160",
  },
  {
    id: "chrome",
    name: "Chrome 400",
    shortName: "Chrome",
    description: "Muted reds with a quiet slate shadow floor.",
    stock: "chrome-400",
  },
  {
    id: "compact",
    name: "Compact 35",
    shortName: "Compact",
    description: "Direct-flash colour and crisp grain for night walks.",
    stock: "flash-35",
  },
] as const;

export function getVideoPreset(id: string) {
  return VIDEO_PRESETS.find((preset) => preset.id === id) ?? VIDEO_PRESETS[0];
}

export function createVideoPresetRecipe(preset: VideoPreset): RecipeValues {
  return {
    ...createDefaultRecipe(preset.stock, false),
    dateStamp: false,
  };
}
