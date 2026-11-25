import type { FilmMoodId, FilmStockId, FilmStockSpec, RecipeValues } from "@/types";
import type { FilmOptics } from "./filmOptics";

type Tint = FilmStockSpec["shadowTint"];

export interface FilmMoodSpec {
  id: FilmMoodId;
  name: string;
  subtitle: string;
  // Color-science grade applied over neutral or layered stock
  warmth: number;
  contrast: number;
  saturation: number;
  shadowTint: Tint;
  highlightTint: Tint;
  agxPunch: number;
  colorGrain: number;
  // Full recipe optical & exposure defaults (0..100 scale, 50 neutral unless noted)
  light: number;
  color: number;
  grain: number;
  grainSize: number; // physical scale ~0.75..1.05
  fade: number;
  temp: number;
  tint: number;
  userContrast: number;
  highlights: number;
  shadows: number;
  halation: number; // 0..100
  bloom: number; // 0..100
  chromaticAberration: number; // 0..100
  vignette: number; // 0..100
  defaultOptics?: FilmOptics;
  defaultOpticsIntensity?: number;
}

/**
 * Curated atmospheric editorial mood recipes inspired by Trouvaille's tone-preset references:
 * combining color grading, exposure mood, matte fade, Pro-Mist bloom, halation, and fine grain.
 */
export const FILM_MOODS: readonly FilmMoodSpec[] = [
  {
    id: "after-hours",
    name: "After Hours",
    subtitle: "Pearl highlights and deep slate shadows for direct-flash portraits",
    warmth: -0.015,
    contrast: 1.14,
    saturation: 0.91,
    shadowTint: [-0.022, 0.006, 0.027],
    highlightTint: [0.023, 0.012, -0.008],
    agxPunch: 0.30,
    colorGrain: 0.12,
    light: 50,
    color: 49,
    grain: 12,
    grainSize: 0.78,
    fade: 3,
    temp: 52,
    tint: 51,
    userContrast: 52,
    highlights: 37,
    shadows: 48,
    halation: 10,
    bloom: 8,
    chromaticAberration: 0,
    vignette: 9,
  },
  {
    id: "pocket-400",
    name: "Pocket 400",
    subtitle: "Warm paper whites, soft olive shadows and fine disposable-camera grain",
    warmth: 0.045,
    contrast: 1.07,
    saturation: 0.92,
    shadowTint: [-0.008, 0.018, -0.009],
    highlightTint: [0.045, 0.024, -0.021],
    agxPunch: 0.24,
    colorGrain: 0.16,
    light: 50,
    color: 51,
    grain: 18,
    grainSize: 0.86,
    fade: 8,
    temp: 56,
    tint: 49,
    userContrast: 50,
    highlights: 42,
    shadows: 51,
    halation: 16,
    bloom: 13,
    chromaticAberration: 3,
    vignette: 13,
  },
  {
    id: "amber-room",
    name: "Amber Room",
    subtitle: "Warm 7900K cafe terracotta & moody olive-espresso shadows",
    warmth: 0.14,
    contrast: 1.12,
    saturation: 0.92,
    shadowTint: [0.012, 0.022, -0.036],
    highlightTint: [0.105, 0.056, -0.068],
    agxPunch: 0.36,
    colorGrain: 0.22,
    light: 44,
    color: 52,
    grain: 18,
    grainSize: 0.84,
    fade: 14,
    temp: 68,
    tint: 40,
    userContrast: 56,
    highlights: 46,
    shadows: 44,
    halation: 24,
    bloom: 22,
    chromaticAberration: 8,
    vignette: 28,
  },
  {
    id: "sunset-flash",
    name: "Sunset 67",
    subtitle: "Blazing burnt-orange sunset sky with crisp flash skin & cyan shadows",
    warmth: 0.12,
    contrast: 1.20,
    saturation: 1.14,
    shadowTint: [-0.048, 0.028, 0.032],
    highlightTint: [0.125, 0.044, -0.078],
    agxPunch: 0.44,
    colorGrain: 0.24,
    light: 49,
    color: 58,
    grain: 19,
    grainSize: 0.86,
    fade: 8,
    temp: 62,
    tint: 52,
    userContrast: 58,
    highlights: 52,
    shadows: 46,
    halation: 28,
    bloom: 18,
    chromaticAberration: 14,
    vignette: 30,
  },
  {
    id: "hong-kong",
    name: "Harbour",
    subtitle: "Hong Kong coastal teal cinema with warm crimson-gold highlights",
    warmth: -0.05,
    contrast: 1.06,
    saturation: 1.04,
    shadowTint: [-0.064, 0.034, 0.062],
    highlightTint: [0.088, 0.032, -0.042],
    agxPunch: 0.34,
    colorGrain: 0.22,
    light: 47,
    color: 56,
    grain: 18,
    grainSize: 0.86,
    fade: 15,
    temp: 44,
    tint: 46,
    userContrast: 48,
    highlights: 44,
    shadows: 46,
    halation: 24,
    bloom: 20,
    chromaticAberration: 10,
    vignette: 24,
  },
  {
    id: "emerald-dusk",
    name: "Nocturne Tea",
    subtitle: "Moody emerald-green dusk streets & glowing amber streetlamps",
    warmth: -0.02,
    contrast: 1.18,
    saturation: 0.80,
    shadowTint: [-0.072, 0.068, 0.016],
    highlightTint: [0.104, 0.054, -0.062],
    agxPunch: 0.42,
    colorGrain: 0.24,
    light: 44,
    color: 44,
    grain: 22,
    grainSize: 0.92,
    fade: 14,
    temp: 58,
    tint: 34,
    userContrast: 60,
    highlights: 48,
    shadows: 42,
    halation: 42,
    bloom: 34,
    chromaticAberration: 14,
    vignette: 34,
  },
  {
    id: "matte-35",
    name: "Matte 35",
    subtitle: "Retro indie 35mm flash with lifted sage-olive matte fade & clean skin",
    warmth: -0.02,
    contrast: 0.96,
    saturation: 0.84,
    shadowTint: [-0.028, 0.036, 0.010],
    highlightTint: [0.044, 0.024, -0.018],
    agxPunch: 0.28,
    colorGrain: 0.22,
    light: 47,
    color: 46,
    grain: 20,
    grainSize: 0.88,
    fade: 26,
    temp: 47,
    tint: 42,
    userContrast: 46,
    highlights: 42,
    shadows: 54,
    halation: 14,
    bloom: 18,
    chromaticAberration: 10,
    vignette: 22,
  },
  {
    id: "sea-glow",
    name: "Sea Glow",
    subtitle: "Misty coastal teal horizon with warm sunset bloom & soft edge bleed",
    warmth: -0.03,
    contrast: 1.12,
    saturation: 0.96,
    shadowTint: [-0.062, 0.038, 0.056],
    highlightTint: [0.118, 0.056, -0.068],
    agxPunch: 0.36,
    colorGrain: 0.24,
    light: 48,
    color: 54,
    grain: 22,
    grainSize: 0.92,
    fade: 16,
    temp: 48,
    tint: 48,
    userContrast: 54,
    highlights: 54,
    shadows: 46,
    halation: 44,
    bloom: 42,
    chromaticAberration: 14,
    vignette: 32,
    defaultOptics: { leak: "apricot" },
    defaultOpticsIntensity: 46,
  },
  {
    id: "sunlit-halo",
    name: "Sunlit Halo",
    subtitle: "Dreamy backlit golden Pro-Mist bloom over velvety dark shadows",
    warmth: 0.13,
    contrast: 1.08,
    saturation: 0.94,
    shadowTint: [0.014, 0.018, -0.026],
    highlightTint: [0.112, 0.072, -0.058],
    agxPunch: 0.30,
    colorGrain: 0.22,
    light: 51,
    color: 53,
    grain: 18,
    grainSize: 0.86,
    fade: 12,
    temp: 62,
    tint: 46,
    userContrast: 54,
    highlights: 56,
    shadows: 44,
    halation: 38,
    bloom: 56,
    chromaticAberration: 8,
    vignette: 26,
  },
  {
    id: "rainlight",
    name: "Rainlight",
    subtitle: "Cool steel-blue rainy twilight with warm tungsten & crimson halation",
    warmth: -0.10,
    contrast: 1.10,
    saturation: 0.80,
    shadowTint: [-0.052, 0.024, 0.064],
    highlightTint: [0.068, 0.028, -0.024],
    agxPunch: 0.36,
    colorGrain: 0.24,
    light: 45,
    color: 45,
    grain: 23,
    grainSize: 0.94,
    fade: 16,
    temp: 38,
    tint: 47,
    userContrast: 54,
    highlights: 48,
    shadows: 46,
    halation: 40,
    bloom: 28,
    chromaticAberration: 10,
    vignette: 30,
  },
];

const MOOD_MAP: Record<FilmMoodId, FilmMoodSpec> = FILM_MOODS.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<FilmMoodId, FilmMoodSpec>,
);

export function getFilmMood(id?: string): FilmMoodSpec | undefined {
  if (!id) return undefined;
  return MOOD_MAP[id as FilmMoodId];
}

function addTint(base: Tint, offset: Tint, weight = 1): Tint {
  return [
    base[0] + offset[0] * weight,
    base[1] + offset[1] * weight,
    base[2] + offset[2] * weight,
  ];
}

export function applyFilmMood(stock: FilmStockSpec, id?: FilmMoodId, mix = 1): FilmStockSpec {
  const mood = getFilmMood(id);
  if (!mood) return stock;
  const w = Math.max(0, Math.min(1, mix));

  return {
    ...stock,
    warmth: stock.warmth + mood.warmth * w,
    contrast: stock.contrast * (1 + (mood.contrast - 1) * w),
    saturation: stock.saturation * (1 + (mood.saturation - 1) * w),
    halation: Math.max(stock.halation, (mood.halation / 100) * w),
    bloom: Math.max(stock.bloom ?? 0, (mood.bloom / 100) * w),
    grainSize: stock.grainSize === 1 ? mood.grainSize : stock.grainSize * (1 - w * 0.5) + mood.grainSize * (w * 0.5),
    colorGrain: stock.monochrome ? 0 : Math.max(stock.colorGrain ?? 0, mood.colorGrain * w),
    agxPunch: Math.max(stock.agxPunch ?? 0, mood.agxPunch * w),
    vignette: Math.max(stock.vignette ?? 0, (mood.vignette / 100) * w),
    shadowTint: addTint(stock.shadowTint, mood.shadowTint, w),
    highlightTint: addTint(stock.highlightTint, mood.highlightTint, w),
  };
}

export function createMoodRecipe(stock: FilmStockId, id: FilmMoodId, dateStamp = true): RecipeValues {
  const mood = getFilmMood(id) ?? MOOD_MAP["amber-room"];
  return {
    stock,
    base: "original",
    mood: mood.id,
    light: mood.light,
    color: mood.color,
    grain: mood.grain,
    fade: mood.fade,
    temp: mood.temp,
    tint: mood.tint,
    contrast: mood.userContrast,
    highlights: mood.highlights,
    shadows: mood.shadows,
    halation: mood.halation,
    bloom: mood.bloom,
    chromaticAberration: mood.chromaticAberration,
    vignette: mood.vignette,
    ...(mood.defaultOptics ? { optics: { ...mood.defaultOptics }, opticsIntensity: mood.defaultOpticsIntensity ?? 48 } : {}),
    dateStamp,
    engineVersion: 3,
  };
}
