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
] as const;

/**
 * Active curated optics groups exposed in Camera & Develop UI.
 * Patina & retired optics live in LEGACY_FILM_OPTIC_GROUPS
 * so previously saved photos remain readable.
 */
export const FILM_OPTIC_GROUPS = [
  { id: "leak", label: "Leaks", options: [
    { id: "edge-leak", name: "Edge Leak", detail: "Soft amber seep along one edge." },
    { id: "rose-leak", name: "Rose Leak", detail: "Muted rose bleed in the upper corner." },
    { id: "cool-edge", name: "Cool Edge", detail: "Subtle coastal blue wash at the edge." },
    { id: "window-veil", name: "Window Veil", detail: "Warm diagonal afternoon light." },
    { id: "split-gate", name: "Split Gate", detail: "Warm and cool bleed from opposite edges." },
    { id: "frame-seam", name: "Frame Seam", detail: "Organic vertical light-leak slash." },
    { id: "film-burn", name: "Film Burn", detail: "Crimson edge burn with a pale core." },
    { id: "perforation", name: "Perforation", detail: "Subtle rhythmic bleed along the film gate." },
  ] },
  { id: "flare", label: "Flare", options: [
    { id: "diffusion", name: "Diffusion", detail: "Creamy Pro-Mist glow around highlights." },
    { id: "highlight-halo", name: "Halation", detail: "Warm red-amber fringe around bright edges." },
    { id: "sun-glare", name: "Sun Glare", detail: "Warm glare around a dominant light source." },
    { id: "lens-ghost", name: "Lens Ghost", detail: "Optical reflections opposite strong lights." },
    { id: "prism-glass", name: "Prism Glass", detail: "Spectral reflections from bright highlights." },
    { id: "blue-streak", name: "Blue Streak", detail: "Cool horizontal anamorphic streak." },
    { id: "gold-streak", name: "Gold Streak", detail: "Warm horizontal anamorphic streak." },
    { id: "star-filter", name: "Star Filter", detail: "4-point diffraction rays on bright lights." },
  ] },
  { id: "lens", label: "Lenses", options: [
    { id: "holga", name: "Plastic Lens", detail: "Sharp center with radial peripheral blur & CA." },
    { id: "prism-lens", name: "Prism", detail: "Multi-facet refractive ghosting & edge split." },
    { id: "fisheye", name: "Wide 0.6x", detail: "Vintage wide-angle barrel curve & corner falloff." },
    { id: "dust-specks", name: "Neg Dust", detail: "Sparse micro white film dust & scanner lint." },
    { id: "flash-gel-warm", name: "Warm Strobe", detail: "Direct xenon hotspot with warm peach skin." },
    { id: "flash-gel-party", name: "Party Gel", detail: "Amber-crimson strobe with cool teal shadow falloff." },
    { id: "flash-gel-cyber", name: "Cyber Gel", detail: "Cool electric cyan strobe center & indigo edge." },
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
