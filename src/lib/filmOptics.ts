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
 * Active curated optics groups exposed in Camera & Develop UI.
 * Retired patina, flash gels & legacy optics live in LEGACY_FILM_OPTIC_GROUPS
 * so previously saved photos remain readable.
 */
export const FILM_OPTIC_GROUPS = [
  { id: "leak", label: "Leaks", options: [
    { id: "edge-leak", name: "Amber Edge", detail: "Soft amber seep along one edge." },
    { id: "film-burn", name: "Film Burn", detail: "Crimson edge burn with a pale core." },
    { id: "cool-edge", name: "Blue Edge", detail: "Deep coastal cobalt wash along the edge." },
    { id: "rose-leak", name: "Rose Leak", detail: "Muted rose bleed in the upper corner." },
    { id: "rainbow-leak", name: "Rainbow", detail: "Prismatic diagonal spectral emulsion leak." },
    { id: "green-fog", name: "Emerald Fog", detail: "Organic emerald light fog rising from the lower corner." },
    { id: "violet-burn", name: "Violet Burn", detail: "Electric ultraviolet left-edge film burn." },
    { id: "double-strip", name: "Twin Strip", detail: "Opposing warm amber and cool cyan gate strips." },
  ] },
  { id: "flare", label: "Flare", options: [
    { id: "diffusion", name: "Pro Mist", detail: "Creamy Pro-Mist glow around highlights." },
    { id: "highlight-halo", name: "Halation", detail: "Warm red-amber fringe around bright edges." },
    { id: "sun-glare", name: "Sun Flare", detail: "Radiant sun burst with optical lens ghosts." },
    { id: "lens-ghost", name: "Lens Ghost", detail: "Optical reflections opposite strong lights." },
    { id: "rainbow-ring", name: "Rainbow Ring", detail: "Prismatic chromatic halo ring around a light source." },
    { id: "bokeh-orbs", name: "Bokeh Orbs", detail: "Soft floating multi-color optical bokeh discs." },
    { id: "blue-streak", name: "Anamorphic", detail: "Cool horizontal anamorphic streak." },
    { id: "star-filter", name: "Star Filter", detail: "4-point diffraction rays on bright lights." },
  ] },
  { id: "lens", label: "Lenses", options: [
    { id: "holga", name: "Plastic Lens", detail: "Vintage plastic-lens peripheral smear and chromatic edge." },
    { id: "prism-lens", name: "Prism", detail: "Multi-facet refractive glass ghosting around bright edges." },
    { id: "dust-specks", name: "Neg Dust", detail: "Sparse crisp negative dust specks and fine archival lint." },
  ] },
] as const;

export type ActiveFilmOpticCategory = typeof FILM_OPTIC_GROUPS[number]["id"];
export type FilmOpticCategory = ActiveFilmOpticCategory | typeof LEGACY_FILM_OPTIC_GROUPS[number]["id"];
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
