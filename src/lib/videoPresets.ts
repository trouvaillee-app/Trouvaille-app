import type { FilmStockId, RecipeValues, VideoFps } from "@/types";
import { createDefaultRecipe } from "./filmStocks";

export type VideoCadenceFps = VideoFps;

export interface VideoPreset {
  id: string;
  name: string;
  shortName: string;
  description: string;
  stock: FilmStockId;
  defaultFps: VideoCadenceFps;
  gateWeave?: boolean;
  shutterFlicker?: boolean;
  sprocketHalation?: boolean;
  chromaBlur?: boolean;
}

/** Curated analog cinema motion presets built on Engine v4 film stocks. */
export const VIDEO_PRESETS: readonly VideoPreset[] = [
  {
    id: "daylight",
    name: "Daylight 400",
    shortName: "Daylight",
    description: "Balanced filmic roll-off for everyday daylight reels.",
    stock: "aster-400",
    defaultFps: 24,
    gateWeave: false,
    shutterFlicker: false,
  },
  {
    id: "cinema",
    name: "Cinema 200T",
    shortName: "Cinema",
    description: "Cool sapphire night tungsten balance with subtle halation.",
    stock: "cobalt-200",
    defaultFps: 24,
    gateWeave: false,
    shutterFlicker: false,
  },
  {
    id: "super8",
    name: "Super-8",
    shortName: "Super-8",
    description: "Sun-drenched amber highlights, 18fps cadence, organic gate weave & flicker.",
    stock: "sunset-400",
    defaultFps: 18,
    gateWeave: true,
    shutterFlicker: true,
  },
  {
    id: "compact",
    name: "Compact 35",
    shortName: "Compact",
    description: "Punchy night street contrast with crisp 35mm grain.",
    stock: "flash-35",
    defaultFps: 30,
    gateWeave: false,
    shutterFlicker: false,
  },
  {
    id: "noir",
    name: "Noir 800",
    shortName: "Noir",
    description: "High-acutance silver-halide monochrome motion reel.",
    stock: "noir-800",
    defaultFps: 24,
    gateWeave: false,
    shutterFlicker: false,
  },
  {
    id: "16mm",
    name: "16mm Reel",
    shortName: "16mm",
    description: "24fps cinema emulsion with subtle gate weave, shutter breath & sprocket halation.",
    stock: "cine-2383",
    defaultFps: 24,
    gateWeave: true,
    shutterFlicker: true,
    sprocketHalation: true,
  },
  {
    id: "hi8",
    name: "Hi8 Tape",
    shortName: "Hi8",
    description: "Early-2000s analog camcorder CCD color with soft Y/C chroma roll-off & tape flicker.",
    stock: "ccd-200",
    defaultFps: 30,
    gateWeave: false,
    shutterFlicker: true,
    chromaBlur: true,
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
