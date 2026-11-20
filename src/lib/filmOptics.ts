export const FILM_OPTIC_GROUPS = [
  { id: "leak", label: "Leaks", options: [
    { id: "apricot", name: "Apricot" },
    { id: "red-edge", name: "Red Edge" },
    { id: "sea-glass", name: "Sea Glass" },
    { id: "sunbeam", name: "Window Light" },
    { id: "crimson-band", name: "Film Burn" },
    { id: "teal-burn", name: "Emerald Burn" },
    { id: "sprocket-burn", name: "Sprocket Burn" },
  ] },
  { id: "flare", label: "Flare", options: [
    { id: "halo", name: "Halo" },
    { id: "prism", name: "Prism" },
    { id: "starfall", name: "Starfall" },
    { id: "anamorphic", name: "Anamorphic" },
    { id: "chroma-shift", name: "Chroma Edge" },
    { id: "night-streak", name: "Night Trail" },
  ] },
  { id: "patina", label: "Patina", options: [
    { id: "fine-dust", name: "Fine Dust" },
    { id: "silver-trace", name: "Silver Trace" },
    { id: "worn-print", name: "Worn Print" },
    { id: "soft-bloom", name: "Pro Mist" },
    { id: "vignette-burn", name: "Darkroom Burn" },
  ] },
] as const;

export type FilmOpticCategory = typeof FILM_OPTIC_GROUPS[number]["id"];
export type FilmOpticId = typeof FILM_OPTIC_GROUPS[number]["options"][number]["id"];
export type FilmOptics = Partial<Record<FilmOpticCategory, FilmOpticId>>;

export const DEFAULT_OPTICS_INTENSITY = 75;

export function getFilmOptic(preset?: FilmOpticId) {
  for (const { options } of FILM_OPTIC_GROUPS) {
    const match = options.find(({ id }) => id === preset);
    if (match) return match;
  }
  return undefined;
}

export function getFilmOpticCategory(preset?: FilmOpticId): FilmOpticCategory | undefined {
  for (const { id, options } of FILM_OPTIC_GROUPS) {
    if (options.some((option) => option.id === preset)) return id;
  }
  return undefined;
}

export function setFilmOptic(
  optics: FilmOptics | undefined, category: FilmOpticCategory, preset?: FilmOpticId,
): FilmOptics | undefined {
  const next = { ...optics };
  if (preset) next[category] = preset;
  else delete next[category];
  return Object.keys(next).length ? next : undefined;
}

export function parseFilmOptics(input: unknown): FilmOptics | undefined {
  if (!input || typeof input !== "object") return undefined;
  const raw = input as Record<string, unknown>;
  let optics: FilmOptics | undefined;
  for (const { id, options } of FILM_OPTIC_GROUPS) {
    const match = options.find((option) => option.id === raw[id]);
    if (match) optics = setFilmOptic(optics, id, match.id);
  }
  return optics;
}
