import type { FilmStockId, RecipeValues } from "@/types";
import { createDefaultRecipe } from "./filmStocks";

export type VideoCadenceFps = 18 | 24 | 30;

export interface VideoPreset {
  id: string;
  name: string;
  shortName: string;
  description: string;
  stock: FilmStockId;
  defaultFps: VideoCadenceFps;
}

/** Curated motion presets built on Engine v3.5 film stocks. */
export const VIDEO_PRESETS: readonly VideoPreset[] = [
  {
    id: "daylight",
    name: "Daylight 400",
    shortName: "Daylight",
    description: "Balanced filmic roll-off for everyday daylight reels.",
    stock: "aster-400",
    defaultFps: 24,
  },
  {
    id: "cinema",
    name: "Cinema 200T",
    shortName: "Cinema",
    description: "Cool sapphire night tungsten balance with subtle halation.",
    stock: "cobalt-200",
    defaultFps: 24,
  },
  {
    id: "super8",
    name: "Super-8 Warm",
    shortName: "Super 8",
    description: "Sun-drenched amber highlights and 18fps home-movie cadence.",
    stock: "sunset-400",
    defaultFps: 18,
  },
  {
    id: "compact",
    name: "Compact 35",
    shortName: "Compact",
    description: "Punchy night street contrast with crisp 35mm grain.",
    stock: "flash-35",
    defaultFps: 30,
  },
  {
    id: "noir",
    name: "Noir 800",
    shortName: "Noir",
    description: "High-acutance silver-halide monochrome motion reel.",
    stock: "noir-800",
    defaultFps: 24,
  },
] as const;

export const VIDEO_CADENCES: readonly { fps: VideoCadenceFps; label: string }[] = [
  { fps: 18, label: "18fps" },
  { fps: 24, label: "24fps" },
  { fps: 30, label: "30fps" },
];

export function getVideoPreset(id: string): VideoPreset {
  return VIDEO_PRESETS.find((preset) => preset.id === id) ?? VIDEO_PRESETS[0];
}

export function createVideoPresetRecipe(preset: VideoPreset): RecipeValues {
  return {
    ...createDefaultRecipe(preset.stock, false),
    dateStamp: false,
  };
}
