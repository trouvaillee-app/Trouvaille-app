export const LEGACY_FILM_OPTIC_GROUPS = [
  { id: "leak", label: "Leaks", options: [
    { id: "apricot", name: "Apricot" },
    { id: "red-edge", name: "Red Edge" },
    { id: "sea-glass", name: "Sea Glass" },
    { id: "sunbeam", name: "Window Light" },
    { id: "crimson-band", name: "Film Burn" },
    { id: "teal-burn", name: "Emerald Burn" },
    { id: "sprocket-burn", name: "Sprocket Burn" },
    { id: "gate-fog", name: "Gate Fog" },
    { id: "leader-flash", name: "Leader Flash" },
    { id: "window-veil", name: "Window Veil" },
    { id: "split-gate", name: "Split Gate" },
    { id: "frame-seam", name: "Frame Seam" },
    { id: "perforation", name: "Perforation" },
    { id: "rainbow-leak", name: "Rainbow" },
    { id: "green-fog", name: "Emerald Fog" },
    { id: "violet-burn", name: "Violet Burn" },
    { id: "double-strip", name: "Twin Strip" },
  ] },
  { id: "flare", label: "Flare", options: [
    { id: "halo", name: "Halo" },
    { id: "prism", name: "Prism" },
    { id: "starfall", name: "Starfall" },
    { id: "anamorphic", name: "Anamorphic" },
    { id: "chroma-shift", name: "Chroma Edge" },
    { id: "night-streak", name: "Night Trail" },
    { id: "soft-mist", name: "Soft Mist" },
    { id: "tungsten-trail", name: "Tungsten Trail" },
    { id: "prism-glass", name: "Prism Glass" },
    { id: "gold-streak", name: "Gold Streak" },
    { id: "sun-glare", name: "Sun Flare" },
    { id: "rainbow-ring", name: "Rainbow Ring" },
  ] },
  { id: "patina", label: "Patina", options: [
    { id: "fine-dust", name: "Fine Dust" },
    { id: "silver-trace", name: "Silver Trace" },
    { id: "worn-print", name: "Worn Print" },
    { id: "soft-bloom", name: "Pro Mist" },
    { id: "vignette-burn", name: "Darkroom Burn" },
    { id: "silver-scan", name: "Silver Scan" },
    { id: "edge-mark", name: "Edge Mark" },
    { id: "fiber-paper", name: "Fiber Paper" },
    { id: "scan-dust", name: "Fine Dust" },
    { id: "negative-dust", name: "Negative Dust" },
    { id: "hairline", name: "Hairline" },
    { id: "paper-fiber", name: "Paper Fiber" },
    { id: "matte-print", name: "Matte Print" },
    { id: "corner-burn", name: "Corner Burn" },
    { id: "contact-print", name: "Contact Print" },
    { id: "archive-print", name: "Archive Print" },
    { id: "film-scuffs", name: "Film Scuffs" },
    { id: "scan-lines", name: "Scan Lines" },
  ] },
  { id: "lens", label: "Lenses", options: [
    { id: "fisheye", name: "Wide 0.6x" },
    { id: "flash-gel-warm", name: "Warm Strobe" },
    { id: "flash-gel-party", name: "Party Gel" },
    { id: "flash-gel-cyber", name: "Cyber Gel" },
  ] },
] as const;

/**
 * Active curated optics groups exposed in Camera & Develop UI (4 Leaks, 6 Flare, 4 Lens = 14).
 * Retired leaks, flares, patina, flash gels & legacy optics live in LEGACY_FILM_OPTIC_GROUPS
 * so previously saved photos remain readable and render identically.
 */
export const FILM_OPTIC_GROUPS = [
  { id: "leak", label: "Leaks", options: [
    { id: "edge-leak", name: "Amber Edge", detail: "Soft amber seep along one edge.", defaultIntensity: 55 },
    { id: "film-burn", name: "Film Burn", detail: "Crimson edge burn with a pale core.", defaultIntensity: 50 },
    { id: "cool-edge", name: "Blue Edge", detail: "Deep coastal cobalt wash along the edge.", defaultIntensity: 60 },
    { id: "rose-leak", name: "Rose Leak", detail: "Muted rose bleed in the upper corner.", defaultIntensity: 55 },
  ] },
  { id: "flare", label: "Flare", options: [
    { id: "diffusion", name: "Pro Mist", detail: "Creamy 1/4 Black Pro-Mist highlight bloom.", defaultIntensity: 70 },
    { id: "highlight-halo", name: "Halation", detail: "Warm red-orange emulsion scatter around bright edges.", defaultIntensity: 72 },
    { id: "blue-streak", name: "Anamorphic", detail: "Horizontal cinema anamorphic flare across highlights.", defaultIntensity: 68 },
    { id: "star-filter", name: "Star Filter", detail: "Crisp 4-point diffraction spikes on specular lights.", defaultIntensity: 70 },
    { id: "lens-ghost", name: "Lens Ghost", detail: "Optical glass ring reflections opposite strong lights.", defaultIntensity: 65 },
    { id: "bokeh-orbs", name: "Bokeh Orbs", detail: "Soft floating multi-color optical bokeh discs.", defaultIntensity: 62 },
  ] },
  { id: "lens", label: "Lenses", options: [
    { id: "swirl-soft", name: "Helios 58", detail: "Vintage 58mm f/2 center-sharp swirl with pearlescent glow.", defaultIntensity: 68 },
    { id: "prism-lens", name: "Prism", detail: "Multi-facet refractive glass ghosting around bright edges.", defaultIntensity: 58 },
    { id: "holga", name: "Plastic Lens", detail: "Vintage plastic-lens peripheral smear, fringe & corner vignette.", defaultIntensity: 72 },
    { id: "dust-specks", name: "Neg Dust", detail: "Crisp archival negative dust specks and fine lint hairlines.", defaultIntensity: 75 },
  ] },
] as const;

export type ActiveFilmOpticCategory = typeof FILM_OPTIC_GROUPS[number]["id"];
export type FilmOpticCategory = ActiveFilmOpticCategory | typeof LEGACY_FILM_OPTIC_GROUPS[number]["id"];
export type CurrentFilmOpticId = typeof FILM_OPTIC_GROUPS[number]["options"][number]["id"];
export type FilmOpticId = CurrentFilmOpticId | typeof LEGACY_FILM_OPTIC_GROUPS[number]["options"][number]["id"];
export type FilmOptics = Partial<Record<FilmOpticCategory, FilmOpticId>>;

export interface OpticPreset {
  readonly id: FilmOpticId;
  readonly name: string;
  readonly detail?: string;
  readonly defaultIntensity?: number;
}

export const DEFAULT_OPTICS_INTENSITY = 75;
export const NEW_OPTICS_INTENSITY = 45;

const allOpticGroups = [...FILM_OPTIC_GROUPS, ...LEGACY_FILM_OPTIC_GROUPS];

export function getFilmOptic(preset?: FilmOpticId): OpticPreset | undefined {
  for (const { options } of allOpticGroups) {
    const match = options.find(({ id }) => id === preset);
    if (match) return match as OpticPreset;
  }
  return undefined;
}

export function getOpticDefaultIntensity(preset?: FilmOpticId): number {
  const match = getFilmOptic(preset);
  return match?.defaultIntensity ?? NEW_OPTICS_INTENSITY;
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
