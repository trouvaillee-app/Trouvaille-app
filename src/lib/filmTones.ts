import type { FilmStockSpec, FilmToneId } from "@/types";

type Tint = FilmStockSpec["shadowTint"];

interface FilmTone {
  id: FilmToneId;
  name: string;
  warmth: number;
  contrast: number;
  saturation: number;
  halation: number;
  shadow: Tint;
  highlight: Tint;
}

const CURRENT_TONES: readonly FilmTone[] = [
  {
    id: "blue-hour", name: "Deep Blue",
    warmth: -.10, contrast: 1.02, saturation: .94, halation: .8,
    shadow: [-.040, -.006, .070], highlight: [-.016, .006, .026],
  },
  {
    id: "azure", name: "Azure",
    warmth: -.04, contrast: 1.0, saturation: 1.02, halation: .9,
    shadow: [-.014, .004, .024], highlight: [-.006, .006, .016],
  },
  {
    id: "cyanotype", name: "Cyanotype",
    warmth: -.08, contrast: 1.04, saturation: .72, halation: .7,
    shadow: [-.030, -.010, .060], highlight: [-.010, .004, .016],
  },
  {
    id: "soft-rain", name: "Mint",
    warmth: -.03, contrast: .98, saturation: .86, halation: .8,
    shadow: [-.020, .030, .020], highlight: [-.006, .016, .008],
  },
  {
    id: "neon-mist", name: "Jade",
    warmth: -.04, contrast: 1.02, saturation: .96, halation: 1.15,
    shadow: [-.050, .044, .020], highlight: [.006, .012, -.006],
  },
  {
    id: "amber-veil", name: "Citrus",
    warmth: .0, contrast: 1.0, saturation: 1.04, halation: 1.0,
    shadow: [-.006, .012, .004], highlight: [.010, .022, -.010],
  },
  {
    id: "white-light", name: "Porcelain",
    warmth: -.02, contrast: 1.0, saturation: .78, halation: .7,
    shadow: [-.004, .0, .006], highlight: [-.004, .002, .010],
  },
  {
    id: "rose-dusk", name: "Rose",
    warmth: .0, contrast: 1.0, saturation: .98, halation: 1.04,
    shadow: [.012, -.009, .012], highlight: [.011, -.002, .006],
  },
  {
    id: "warm-ivory", name: "Warm Ivory",
    warmth: .025, contrast: 1.0, saturation: 1.0, halation: 1.04,
    shadow: [.004, .002, -.006], highlight: [.012, .007, -.011],
  },
  {
    id: "velvet-plum", name: "Plum",
    warmth: -.01, contrast: 1.02, saturation: .94, halation: 1.06,
    shadow: [.030, -.030, .050], highlight: [.012, .0, .014],
  },
  {
    id: "smoke", name: "Cinder",
    warmth: -.02, contrast: 1.10, saturation: .45, halation: .7,
    shadow: [-.006, -.002, .004], highlight: [.0, .0, .0],
  },
  {
    id: "warm-ochre", name: "Terracotta",
    warmth: .08, contrast: 1.02, saturation: .96, halation: 1.12,
    shadow: [.010, .008, -.016], highlight: [.034, .012, -.030],
  },
];

const EXISTING_LEGACY_TONES: readonly FilmTone[] = [
  {
    id: "soft-daylight", name: "Soft Daylight",
    warmth: .019, contrast: .90, saturation: .94, halation: 1,
    shadow: [.001, .007, .014], highlight: [.024, .017, -.009],
  },
  {
    id: "cool-print", name: "Cool Print",
    warmth: -.024, contrast: .97, saturation: .86, halation: 1,
    shadow: [-.022, .008, .020], highlight: [.016, .014, .005],
  },
  {
    id: "late-sun", name: "Honeyed Air",
    warmth: .055, contrast: .93, saturation: .9, halation: 1.2,
    shadow: [.016, .032, -.023], highlight: [.072, .048, -.07],
  },
];

const ALL_FILM_TONES: readonly FilmTone[] = [...CURRENT_TONES, ...EXISTING_LEGACY_TONES];

/** Curated, ordered list shown in the pickers; retired tones stay resolvable (legacy). */
const ACTIVE_TONE_IDS: FilmToneId[] = ["warm-ivory", "rose-dusk", "cyanotype"];

export const FILM_TONES: readonly FilmTone[] = ACTIVE_TONE_IDS.map((id) => ALL_FILM_TONES.find((t) => t.id === id)!);
export const LEGACY_FILM_TONES: readonly FilmTone[] = ALL_FILM_TONES.filter((t) => !ACTIVE_TONE_IDS.includes(t.id));

export function getFilmTone(id?: string) {
  return ALL_FILM_TONES.find((tone) => tone.id === id);
}

function addTint(base: Tint, offset: Tint, weight = 1): Tint {
  return [
    base[0] + offset[0] * weight,
    base[1] + offset[1] * weight,
    base[2] + offset[2] * weight,
  ];
}

export function applyFilmTone(stock: FilmStockSpec, id?: FilmToneId, mix = 1): FilmStockSpec {
  const tone = getFilmTone(id);
  if (!tone) return stock;
  const w = Math.max(0, Math.min(1, mix));

  return {
    ...stock,
    warmth: stock.warmth + tone.warmth * w,
    contrast: stock.contrast * (1 + (tone.contrast - 1) * w),
    saturation: stock.saturation * (1 + (tone.saturation - 1) * w),
    halation: stock.halation * (1 + (tone.halation - 1) * w),
    shadowTint: addTint(stock.shadowTint, tone.shadow, w),
    highlightTint: addTint(stock.highlightTint, tone.highlight, w),
  };
}
