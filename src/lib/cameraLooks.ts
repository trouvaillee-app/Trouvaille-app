import type { FilmMoodId, FilmStockId, FilmToneId, RecipeValues } from "@/types";
import { DEFAULT_OPTICS_INTENSITY, getFilmOptic, type FilmOpticCategory, type FilmOpticId, type FilmOptics } from "./filmOptics";
import { createMoodRecipe, getFilmMood } from "./filmMoods";
import { createDefaultRecipe, getFilmStock } from "./filmStocks";
import { getFilmTone } from "./filmTones";

const TONE_DEFAULT_GRAIN = 30;

export type CameraLook =
  | { kind: "stock" }
  | { kind: "original" }
  | { kind: "mood"; id: FilmMoodId }
  | { kind: "tone"; id: FilmToneId }
  | { kind: "optic"; category: FilmOpticCategory; id: FilmOpticId };

export type CameraLookLayer = Exclude<CameraLook, { kind: "original" }>;

export function getLookCategoryKey(look: CameraLookLayer): string {
  return look.kind === "optic" ? `optic:${look.category}` : look.kind;
}

export function isSameLookLayer(a: CameraLookLayer, b: CameraLookLayer): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "stock" && b.kind === "stock") return true;
  if (a.kind === "mood" && b.kind === "mood") return a.id === b.id;
  if (a.kind === "tone" && b.kind === "tone") return a.id === b.id;
  if (a.kind === "optic" && b.kind === "optic") return a.category === b.category && a.id === b.id;
  return false;
}

export function isWashLayer(look: CameraLookLayer): look is Extract<CameraLookLayer, { kind: "mood" | "tone" }> {
  return look.kind === "mood" || look.kind === "tone";
}

/**
 * Updates the active preset stack.
 * - Free (`dualPreset = false`): orthogonal `1 Film Stock + 1 Wash + 1 Optic`
 *   so tapping Leaks/Flare/Lens or a Wash NEVER wipes the active Film Stock.
 * - Pro (`dualPreset = true`): `1 Film Stock + Wash(es) + Multi-Optic stacking`
 *   (Leaks + Flare + Lens simultaneously).
 */
export function updateLookLayers(
  current: readonly CameraLookLayer[],
  next: CameraLook,
  dualPreset: boolean,
  options?: { keepIfSameStock?: boolean },
): CameraLookLayer[] {
  if (next.kind === "original") return [];

  const existingIndex = current.findIndex((item) => isSameLookLayer(item, next));

  if (!dualPreset) {
    if (next.kind === "stock") {
      if (existingIndex !== -1) return [...current];
      return [next, ...current.filter((item) => item.kind !== "stock")];
    }
    if (next.kind === "optic") {
      if (existingIndex !== -1) return [...current];
      return [...current.filter((item) => item.kind !== "optic"), next];
    }
    // Wash layer (mood or tone): toggle off if tapped again, else replace any prior wash while keeping stock + optic
    if (existingIndex !== -1) {
      return current.filter((_, idx) => idx !== existingIndex);
    }
    return [...current.filter((item) => !isWashLayer(item)), next];
  }

  if (existingIndex !== -1) {
    if (next.kind === "stock" && options?.keepIfSameStock) return [...current];
    return current.filter((_, idx) => idx !== existingIndex);
  }

  const nextCategory = getLookCategoryKey(next);
  const withoutSameCategory = current.filter((item) => getLookCategoryKey(item) !== nextCategory);
  return [...withoutSameCategory, next];
}

/**
 * Trims a multi-layer Pro stack down to the Free orthogonal stack:
 * up to 1 Film Stock + 1 Wash (latest) + 1 Optic (latest), preserving the stock.
 */
export function trimLookLayersToSingle(layers: readonly CameraLookLayer[]): CameraLookLayer[] {
  const stockLayer = layers.find((layer) => layer.kind === "stock");
  let latestWash: CameraLookLayer | undefined;
  let latestOptic: CameraLookLayer | undefined;
  for (const layer of layers) {
    if (isWashLayer(layer)) latestWash = layer;
    else if (layer.kind === "optic") latestOptic = layer;
  }
  const result: CameraLookLayer[] = [];
  if (stockLayer) result.push(stockLayer);
  if (latestWash) result.push(latestWash);
  if (latestOptic) result.push(latestOptic);
  return result;
}

export function selectOpticLayer(
  current: readonly CameraLookLayer[], category: FilmOpticCategory, preset: FilmOpticId | undefined, dualPreset: boolean,
): CameraLookLayer[] {
  if (!preset) return current.filter((layer) => layer.kind !== "optic" || layer.category !== category);
  const next = { kind: "optic", category, id: preset } as const;
  if (current.some((layer) => isSameLookLayer(layer, next))) return [...current];
  return updateLookLayers(current, next, dualPreset);
}

export function createLookRecipe(stock: FilmStockId, look: CameraLook, dateStamp = true): RecipeValues {
  if (look.kind === "stock") return createDefaultRecipe(stock, dateStamp);
  if (look.kind === "mood") return createMoodRecipe(stock, look.id, dateStamp);
  return {
    stock, base: "original", light: 50, color: 50, grain: look.kind === "tone" ? TONE_DEFAULT_GRAIN : 0, fade: 0,
    dateStamp: look.kind !== "original" && dateStamp,
    engineVersion: 3,
    ...(look.kind === "tone" && { tone: look.id }),
    ...(look.kind === "optic" && { optics: { [look.category]: look.id }, opticsIntensity: DEFAULT_OPTICS_INTENSITY }),
  };
}

export function createLayeredLookRecipe(
  stock: FilmStockId,
  layers: readonly CameraLookLayer[],
  dateStamp = true,
  opticsIntensity = DEFAULT_OPTICS_INTENSITY,
  dualMix?: number,
): RecipeValues {
  if (layers.length === 0) return createLookRecipe(stock, { kind: "original" }, false);
  if (layers.length === 1) {
    const single = createLookRecipe(stock, layers[0], dateStamp);
    if (layers[0].kind === "optic" && single.optics) return { ...single, opticsIntensity };
    return single;
  }

  const hasStock = layers.some((layer) => layer.kind === "stock");
  const moodLayer = layers.find((layer): layer is { kind: "mood"; id: FilmMoodId } => layer.kind === "mood");
  const toneLayer = layers.find((layer): layer is { kind: "tone"; id: FilmToneId } => layer.kind === "tone");
  const opticLayers = layers.filter((layer): layer is { kind: "optic"; category: FilmOpticCategory; id: FilmOpticId } => layer.kind === "optic");

  const baseRecipe: RecipeValues = hasStock
    ? createDefaultRecipe(stock, dateStamp)
    : moodLayer
      ? createMoodRecipe(stock, moodLayer.id, dateStamp)
      : { stock, base: "original", light: 50, color: 50, grain: 0, fade: 0, dateStamp, engineVersion: 3 };

  let optics: FilmOptics | undefined = baseRecipe.optics ? { ...baseRecipe.optics } : undefined;
  for (const optic of opticLayers) {
    optics = { ...optics, [optic.category]: optic.id };
  }

  return {
    ...baseRecipe,
    ...(moodLayer ? { mood: moodLayer.id } : {}),
    ...(toneLayer ? { tone: toneLayer.id } : {}),
    ...(optics ? { optics, opticsIntensity: opticLayers.length > 0 ? opticsIntensity : baseRecipe.opticsIntensity ?? opticsIntensity } : {}),
    ...(typeof dualMix === "number" ? { dualMix } : {}),
  };
}

export function extractLookLayersFromRecipe(recipe: RecipeValues): CameraLookLayer[] {
  const layers: CameraLookLayer[] = [];
  if (recipe.base !== "original") layers.push({ kind: "stock" });
  if (recipe.mood && getFilmMood(recipe.mood)) layers.push({ kind: "mood", id: recipe.mood });
  if (recipe.tone) layers.push({ kind: "tone", id: recipe.tone });
  const moodDefaultOptics = recipe.mood ? getFilmMood(recipe.mood)?.defaultOptics : undefined;
  if (recipe.optics) {
    for (const [category, id] of Object.entries(recipe.optics) as [FilmOpticCategory, FilmOpticId | undefined][]) {
      if (!id) continue;
      // Built-in mood optics (e.g. Sea Glow's subtle edge bleed) stay bundled with the mood layer
      if (moodDefaultOptics && moodDefaultOptics[category] === id) continue;
      layers.push({ kind: "optic", category, id });
    }
  }
  return layers;
}

export function getRecipeLookName(recipe: RecipeValues, includeIso = true): string {
  const parts: string[] = [];
  if (recipe.base !== "original") {
    const { name, iso } = getFilmStock(recipe.stock);
    parts.push(includeIso ? `${name} ${iso}` : name);
  }
  const moodName = getFilmMood(recipe.mood)?.name;
  if (moodName) parts.push(moodName);
  const toneName = getFilmTone(recipe.tone)?.name;
  if (toneName) parts.push(toneName);
  const moodDefaultOptics = recipe.mood ? getFilmMood(recipe.mood)?.defaultOptics : undefined;
  if (recipe.optics) {
    for (const [category, id] of Object.entries(recipe.optics) as [FilmOpticCategory, FilmOpticId | undefined][]) {
      if (!id) continue;
      if (moodDefaultOptics && moodDefaultOptics[category] === id) continue;
      const opticName = getFilmOptic(id)?.name;
      if (opticName) parts.push(opticName);
    }
  }
  if (parts.length === 0) return "Original";
  return parts.join(" + ");
}
