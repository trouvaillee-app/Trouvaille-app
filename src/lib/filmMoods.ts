import type { FilmMoodId, FilmStockId, FilmStockSpec, FinishingWashSpec, RecipeValues } from "@/types";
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
 * Curated atmospheric editorial mood recipes routed directly through Film Lab 33^3 LUTs.
 */
const CURRENT_MOOD_SPECS: readonly FilmMoodSpec[] = [
  {
    id: "after-hours",
    name: "After Hours",
    subtitle: "Flash night editorial with crushed blacks & pearly skin",
    warmth: -0.02,
    contrast: 1.24,
    saturation: 0.92,
    shadowTint: [-0.020, -0.004, 0.036],
    highlightTint: [0.004, 0.006, 0.008],
    agxPunch: 0.40,
    colorGrain: 0.10,
    light: 50,
    color: 50,
    grain: 40,
    grainSize: 0.80,
    fade: 0,
    temp: 48,
    tint: 50,
    userContrast: 52,
    highlights: 44,
    shadows: 48,
    halation: 14,
    bloom: 10,
    chromaticAberration: 4,
    vignette: 18,
  },
  {
    id: "pocket-400",
    name: "Disposable",
    subtitle: "Punchy green-yellow consumer cast & compact vignette",
    warmth: 0.0,
    contrast: 1.16,
    saturation: 1.08,
    shadowTint: [-0.010, 0.026, 0.004],
    highlightTint: [0.012, 0.016, -0.006],
    agxPunch: 0.36,
    colorGrain: 0.22,
    light: 50,
    color: 50,
    grain: 20,
    grainSize: 0.88,
    fade: 4,
    temp: 50,
    tint: 48,
    userContrast: 52,
    highlights: 48,
    shadows: 50,
    halation: 16,
    bloom: 12,
    chromaticAberration: 14,
    vignette: 30,
  },
  {
    id: "amber-room",
    name: "Tungsten Café",
    subtitle: "Warm interior cafe glow with deep espresso shadows",
    warmth: 0.12,
    contrast: 1.18,
    saturation: 0.94,
    shadowTint: [0.006, 0.010, -0.020],
    highlightTint: [0.040, 0.018, -0.040],
    agxPunch: 0.36,
    colorGrain: 0.12,
    light: 48,
    color: 50,
    grain: 42,
    grainSize: 0.84,
    fade: 2,
    temp: 60,
    tint: 48,
    userContrast: 52,
    highlights: 48,
    shadows: 48,
    halation: 24,
    bloom: 22,
    chromaticAberration: 6,
    vignette: 24,
  },
  {
    id: "sunset-flash",
    name: "Summer '98",
    subtitle: "Saturated primaries, vibrant cyan skies & crisp red pop",
    warmth: 0.0,
    contrast: 1.22,
    saturation: 1.26,
    shadowTint: [-0.010, 0.006, 0.014],
    highlightTint: [0.006, 0.006, 0.0],
    agxPunch: 0.44,
    colorGrain: 0.12,
    light: 50,
    color: 52,
    grain: 42,
    grainSize: 0.82,
    fade: 0,
    temp: 50,
    tint: 50,
    userContrast: 54,
    highlights: 50,
    shadows: 50,
    halation: 18,
    bloom: 12,
    chromaticAberration: 10,
    vignette: 18,
  },
  {
    id: "hong-kong",
    name: "Chungking",
    subtitle: "Green-cyan neon shadows, scarlet pop & heavy cinema halation",
    warmth: -0.04,
    contrast: 1.16,
    saturation: 1.06,
    shadowTint: [-0.050, 0.050, 0.024],
    highlightTint: [0.020, 0.020, -0.010],
    agxPunch: 0.38,
    colorGrain: 0.13,
    light: 49,
    color: 50,
    grain: 44,
    grainSize: 0.88,
    fade: 0,
    temp: 47,
    tint: 46,
    userContrast: 52,
    highlights: 48,
    shadows: 48,
    halation: 40,
    bloom: 26,
    chromaticAberration: 12,
    vignette: 24,
  },
  {
    id: "emerald-dusk",
    name: "Evergreen",
    subtitle: "Deep teal-green woodland palette with restrained warm tones",
    warmth: -0.03,
    contrast: 1.14,
    saturation: 0.84,
    shadowTint: [-0.040, 0.040, 0.020],
    highlightTint: [-0.004, 0.010, 0.004],
    agxPunch: 0.36,
    colorGrain: 0.12,
    light: 48,
    color: 49,
    grain: 18,
    grainSize: 0.86,
    fade: 6,
    temp: 48,
    tint: 47,
    userContrast: 52,
    highlights: 48,
    shadows: 48,
    halation: 20,
    bloom: 16,
    chromaticAberration: 8,
    vignette: 24,
  },
  {
    id: "matte-35",
    name: "Matte Editorial",
    subtitle: "Lifted matte blacks, quiet sage-beige & editorial restraint",
    warmth: 0.0,
    contrast: 0.90,
    saturation: 0.72,
    shadowTint: [0.004, 0.010, 0.006],
    highlightTint: [0.008, 0.006, 0.0],
    agxPunch: 0.24,
    colorGrain: 0.18,
    light: 50,
    color: 49,
    grain: 16,
    grainSize: 0.84,
    fade: 18,
    temp: 50,
    tint: 50,
    userContrast: 48,
    highlights: 48,
    shadows: 52,
    halation: 10,
    bloom: 14,
    chromaticAberration: 4,
    vignette: 16,
  },
  {
    id: "sea-glow",
    name: "Coastal Air",
    subtitle: "Bright high-key aqua daylight with airy sea-glass highlights",
    warmth: -0.03,
    contrast: 0.94,
    saturation: 0.92,
    shadowTint: [-0.020, 0.020, 0.030],
    highlightTint: [-0.006, 0.008, 0.012],
    agxPunch: 0.26,
    colorGrain: 0.16,
    light: 52,
    color: 50,
    grain: 14,
    grainSize: 0.80,
    fade: 8,
    temp: 50,
    tint: 50,
    userContrast: 48,
    highlights: 52,
    shadows: 52,
    halation: 14,
    bloom: 22,
    chromaticAberration: 6,
    vignette: 14,
  },
  {
    id: "sunlit-halo",
    name: "Dreamy Pastel",
    subtitle: "Lilac shadows, soft pink-cream highlights & heavy Pro-Mist bloom",
    warmth: 0.0,
    contrast: 0.88,
    saturation: 0.88,
    shadowTint: [0.020, -0.004, 0.030],
    highlightTint: [0.016, 0.006, 0.010],
    agxPunch: 0.24,
    colorGrain: 0.16,
    light: 51,
    color: 50,
    grain: 14,
    grainSize: 0.80,
    fade: 10,
    temp: 50,
    tint: 52,
    userContrast: 48,
    highlights: 52,
    shadows: 52,
    halation: 30,
    bloom: 60,
    chromaticAberration: 6,
    vignette: 18,
  },
  {
    id: "rainlight",
    name: "Blue Night",
    subtitle: "Deep midnight navy cast preserving crimson taillights & skin",
    warmth: -0.14,
    contrast: 1.22,
    saturation: 0.88,
    shadowTint: [-0.050, -0.004, 0.080],
    highlightTint: [-0.010, 0.020, 0.030],
    agxPunch: 0.42,
    colorGrain: 0.12,
    light: 48,
    color: 50,
    grain: 44,
    grainSize: 0.90,
    fade: 0,
    temp: 44,
    tint: 50,
    userContrast: 52,
    highlights: 48,
    shadows: 48,
    halation: 36,
    bloom: 24,
    chromaticAberration: 10,
    vignette: 28,
  },
  {
    id: "bleach-bypass",
    name: "Bleach Bypass",
    subtitle: "Silver-retention cinema contrast with metallic desaturated tone",
    warmth: -0.02,
    contrast: 1.44,
    saturation: 0.46,
    shadowTint: [-0.010, -0.006, 0.004],
    highlightTint: [0.004, 0.004, 0.008],
    agxPunch: 0.56,
    colorGrain: 0.10,
    light: 49,
    color: 48,
    grain: 18,
    grainSize: 0.86,
    fade: 0,
    temp: 50,
    tint: 50,
    userContrast: 56,
    highlights: 50,
    shadows: 46,
    halation: 10,
    bloom: 8,
    chromaticAberration: 6,
    vignette: 26,
  },
  {
    id: "y2k-digicam",
    name: "Y2K Digicam",
    subtitle: "Cool white early-2000s CCD flash with cyan-magenta pop",
    warmth: -0.05,
    contrast: 1.20,
    saturation: 1.18,
    shadowTint: [-0.006, 0.004, 0.016],
    highlightTint: [0.0, 0.006, 0.016],
    agxPunch: 0.42,
    colorGrain: 0.09,
    light: 51,
    color: 52,
    grain: 36,
    grainSize: 0.68,
    fade: 0,
    temp: 46,
    tint: 52,
    userContrast: 54,
    highlights: 52,
    shadows: 50,
    halation: 8,
    bloom: 14,
    chromaticAberration: 22,
    vignette: 16,
  },
];

const NEW_MOOD_SPECS: readonly FilmMoodSpec[] = [
  {
    id: "magic-hour",
    name: "Magic Hour",
    subtitle: "Gentle late-sun peach glow with open shadows & warm highlights",
    warmth: 0.035,
    contrast: 1.02,
    saturation: 1.04,
    shadowTint: [0.006, -0.004, 0.012],
    highlightTint: [0.018, 0.008, -0.014],
    agxPunch: 0.22,
    colorGrain: 0.10,
    light: 50,
    color: 50,
    grain: 28,
    grainSize: 0.84,
    fade: 0,
    temp: 50,
    tint: 50,
    userContrast: 50,
    highlights: 50,
    shadows: 50,
    halation: 20,
    bloom: 16,
    chromaticAberration: 5,
    vignette: 16,
  },
  {
    id: "steel-blue",
    name: "Steel",
    subtitle: "Cool steel-blue mood with clean deep blacks",
    warmth: 0,
    contrast: 1.1,
    saturation: 1.1,
    shadowTint: [0, 0, 0],
    highlightTint: [0, 0, 0],
    agxPunch: 0.26,
    colorGrain: 0.12,
    light: 50,
    color: 50,
    grain: 44,
    grainSize: 0.86,
    fade: 0,
    temp: 50,
    tint: 50,
    userContrast: 50,
    highlights: 50,
    shadows: 50,
    halation: 14,
    bloom: 10,
    chromaticAberration: 6,
    vignette: 22,
  },
];

const ALL_MOOD_SPECS: readonly FilmMoodSpec[] = [...CURRENT_MOOD_SPECS, ...NEW_MOOD_SPECS];

/** Curated, ordered list shown in pickers; retired moods stay resolvable (legacy). */
const ACTIVE_MOOD_IDS: FilmMoodId[] = ["magic-hour"];

export const FILM_MOODS: readonly FilmMoodSpec[] = ACTIVE_MOOD_IDS.map((id) => ALL_MOOD_SPECS.find((m) => m.id === id)!);
export const LEGACY_FILM_MOODS: readonly FilmMoodSpec[] = ALL_MOOD_SPECS.filter((m) => !ACTIVE_MOOD_IDS.includes(m.id));

/**
 * Unified 1-row Finishing Wash shelf combining curated calibrated moods & tones (zero cellophane gels).
 * Replaces the overlapping Moods | Tints sub-tab split while preserving 100% legacy recipe resolution.
 */
export const ACTIVE_FINISHING_WASHES: readonly FinishingWashSpec[] = [
  {
    key: "tone:warm-ivory",
    kind: "tone",
    id: "warm-ivory",
    name: "Warm Ivory",
    subtitle: "Soft cream-ivory print warmth with clean highlights",
  },
  {
    key: "mood:magic-hour",
    kind: "mood",
    id: "magic-hour",
    name: "Magic Hour",
    subtitle: "Gentle late-sun peach glow with open shadows",
  },
  {
    key: "tone:rose-dusk",
    kind: "tone",
    id: "rose-dusk",
    name: "Rose",
    subtitle: "Subtle rose-blush split wash with porcelain whites",
  },
  {
    key: "tone:cyanotype",
    kind: "tone",
    id: "cyanotype",
    name: "Cyanotype",
    subtitle: "Classic Prussian-blue archival contact print",
  },
];

const MOOD_MAP: Record<FilmMoodId, FilmMoodSpec> = ALL_MOOD_SPECS.reduce(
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
