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

export const FILM_TONES: readonly FilmTone[] = [
  {
    id: "blue-hour", name: "Deep Blue",
    warmth: -.16, contrast: 1.05, saturation: .82, halation: .6,
    shadow: [-.08, .044, .075], highlight: [-.028, .012, .047],
  },
  {
    id: "amber-veil", name: "Sunlit",
    warmth: .095, contrast: .96, saturation: .95, halation: 1.32,
    shadow: [.024, .016, -.032], highlight: [.098, .052, -.068],
  },
  {
    id: "white-light", name: "Porcelain",
    warmth: -.12, contrast: 1.16, saturation: .78, halation: .42,
    shadow: [-.023, -.016, .002], highlight: [-.004, .013, .042],
  },
  {
    id: "soft-rain", name: "After Rain",
    warmth: -.115, contrast: .86, saturation: .71, halation: .5,
    shadow: [-.01, .039, .064], highlight: [-.024, .018, .04],
  },
  {
    id: "rose-dusk", name: "Rose Haze",
    warmth: .01, contrast: .975, saturation: .92, halation: 1.14,
    shadow: [.031, -.03, .035], highlight: [.091, -.008, .035],
  },
  {
    id: "smoke", name: "Cinder",
    warmth: -.07, contrast: 1.1, saturation: .49, halation: .45,
    shadow: [-.022, -.009, .003], highlight: [.012, .009, .004],
  },
  {
    id: "neon-mist", name: "Jade Night",
    warmth: -.065, contrast: 1.08, saturation: .94, halation: 1.28,
    shadow: [-.078, .056, .048], highlight: [.082, .036, -.044],
  },
  {
    id: "velvet-plum", name: "Dusk Plum",
    warmth: -.02, contrast: 1.03, saturation: .88, halation: 1.12,
    shadow: [.038, -.036, .058], highlight: [.074, .038, -.018],
  },
  {
    id: "warm-ochre", name: "Terracotta",
    warmth: .11, contrast: 1.01, saturation: .91, halation: 1.16,
    shadow: [.014, .024, -.028], highlight: [.094, .028, -.054],
  },
];

export const LEGACY_FILM_TONES: readonly FilmTone[] = [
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

const ALL_FILM_TONES: readonly FilmTone[] = [...FILM_TONES, ...LEGACY_FILM_TONES];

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
