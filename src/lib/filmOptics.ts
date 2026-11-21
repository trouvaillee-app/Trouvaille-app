export const LEGACY_FILM_OPTIC_GROUPS = [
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

export const FILM_OPTIC_GROUPS = [
  { id: "leak", label: "Leaks", options: [
    { id: "edge-leak", name: "Edge Leak", detail: "Soft amber seep along one edge." },
    { id: "rose-leak", name: "Rose Leak", detail: "A muted rose leak in the upper corner." },
    { id: "cool-edge", name: "Cool Edge", detail: "A narrow wash of blue at the edge." },
    { id: "gate-fog", name: "Gate Fog", detail: "Pale fog rising from the lower edge." },
    { id: "window-veil", name: "Window Veil", detail: "Warm diagonal light with gradual falloff." },
    { id: "split-gate", name: "Split Gate", detail: "Warm and cool light from opposite edges." },
    { id: "frame-seam", name: "Frame Seam", detail: "A slim, uneven seam of exposed film." },
    { id: "leader-flash", name: "Leader Flash", detail: "Bright exposure sweeping in from below." },
    { id: "film-burn", name: "Film Burn", detail: "An intense red edge with a pale core." },
    { id: "perforation", name: "Perforation", detail: "Intermittent light bleeding in along the film gate." },
  ] },
  { id: "flare", label: "Flare", options: [
    { id: "diffusion", name: "Diffusion", detail: "Neutral glow around windows and bright highlights." },
    { id: "highlight-halo", name: "Halation", detail: "A fine warm fringe around bright edges." },
    { id: "soft-mist", name: "Soft Mist", detail: "Wide, low-contrast diffusion around bright areas." },
    { id: "sun-glare", name: "Sun Glare", detail: "Warm glare around a dominant light source." },
    { id: "lens-ghost", name: "Lens Ghost", detail: "Soft reflections opposite a strong light." },
    { id: "prism-glass", name: "Prism Glass", detail: "Subtle spectral reflections from a strong light." },
    { id: "blue-streak", name: "Blue Streak", detail: "A cool horizontal streak from a bright point." },
    { id: "gold-streak", name: "Gold Streak", detail: "A warm horizontal streak with soft reflections." },
    { id: "star-filter", name: "Star Filter", detail: "Diffraction rays around concentrated lights." },
    { id: "tungsten-trail", name: "Tungsten Trail", detail: "A short amber trail from a bright light in dark scenes." },
  ] },
  { id: "patina", label: "Patina", options: [
    { id: "silver-scan", name: "Silver Scan", detail: "Fine, even scan texture with a neutral finish." },
    { id: "edge-mark", name: "Edge Mark", detail: "A soft film rebate along one edge." },
    { id: "fiber-paper", name: "Fiber Paper", detail: "Broad variations in print density, like fiber paper." },
    { id: "scan-dust", name: "Fine Dust", detail: "Sparse, fine flecks like dust on a scan." },
    { id: "negative-dust", name: "Negative Dust", detail: "Small dark marks from a handled negative." },
    { id: "hairline", name: "Hairline", detail: "Delicate broken traces from film transport." },
    { id: "paper-fiber", name: "Paper Fiber", detail: "Fine texture with the bite of a matte print." },
    { id: "matte-print", name: "Matte Print", detail: "Soft paper grain and gently lifted edges." },
    { id: "corner-burn", name: "Corner Burn", detail: "Restrained optical darkening at the corners." },
    { id: "contact-print", name: "Contact Print", detail: "Tactile print texture with subtle edge detail." },
    { id: "archive-print", name: "Archive Print", detail: "Uneven fading and wear near the margins." },
    { id: "film-scuffs", name: "Film Scuffs", detail: "Short, irregular scuffs on the outer frame." },
    { id: "scan-lines", name: "Scan Lines", detail: "Faint streaks and marks from an imperfect scan." },
  ] },
] as const;

export type FilmOpticCategory = typeof FILM_OPTIC_GROUPS[number]["id"];
export type CurrentFilmOpticId = typeof FILM_OPTIC_GROUPS[number]["options"][number]["id"];
export type FilmOpticId = CurrentFilmOpticId | typeof LEGACY_FILM_OPTIC_GROUPS[number]["options"][number]["id"];
export type FilmOptics = Partial<Record<FilmOpticCategory, FilmOpticId>>;

export const DEFAULT_OPTICS_INTENSITY = 75;
export const NEW_OPTICS_INTENSITY = 45;

const allOpticGroups = [...FILM_OPTIC_GROUPS, ...LEGACY_FILM_OPTIC_GROUPS];

export function getFilmOptic(preset?: FilmOpticId) {
  for (const { options } of allOpticGroups) {
    const match = options.find(({ id }) => id === preset);
    if (match) return match;
  }
  return undefined;
}

export function getFilmOpticCategory(preset?: FilmOpticId): FilmOpticCategory | undefined {
  for (const { id, options } of allOpticGroups) {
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
  for (const { id, options } of allOpticGroups) {
    const match = options.find((option) => option.id === raw[id]);
    if (match) optics = setFilmOptic(optics, id, match.id);
  }
  return optics;
}

export function getOpticsSeed(source: string) {
  let hash = 2166136261;
  for (let i = 0; i < source.length; i++) hash = Math.imul(hash ^ source.charCodeAt(i), 16777619);
  return hash >>> 0;
}
