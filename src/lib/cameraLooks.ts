import type { FilmStockId, FilmToneId, RecipeValues } from "@/types";
import { DEFAULT_OPTICS_INTENSITY, getFilmOptic, type FilmOpticCategory, type FilmOpticId, type FilmOptics } from "./filmOptics";
import { createDefaultRecipe, getFilmStock } from "./filmStocks";
import { getFilmTone } from "./filmTones";

export type CameraLook =
  | { kind: "stock" }
  | { kind: "original" }
  | { kind: "tone"; id: FilmToneId }
  | { kind: "optic"; category: FilmOpticCategory; id: FilmOpticId };

export type CameraLookLayer = Exclude<CameraLook, { kind: "original" }>;

export function getLookCategoryKey(look: CameraLookLayer): string {
  return look.kind === "optic" ? `optic:${look.category}` : look.kind;
}

export function isSameLookLayer(a: CameraLookLayer, b: CameraLookLayer): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "stock" && b.kind === "stock") return true;
  if (a.kind === "tone" && b.kind === "tone") return a.id === b.id;
  if (a.kind === "optic" && b.kind === "optic") return a.category === b.category && a.id === b.id;
  return false;
}

/**
 * Updates the active preset stack (1 preset when dualPreset is off, up to 2 presets when dualPreset is on).
 * - Selecting "original" clears all active presets.
 * - When dualPreset is off, returns a single preset.
 * - When dualPreset is on:
 *   - Tapping an already active preset toggles it off (unless it is the stock being switched to a different stock ID).
 *   - Selecting a preset in the same category replaces that category's preset.
 *   - Selecting a preset from a new category layers it as the 2nd preset (evicting the oldest if 2 are already active).
 */
export function updateLookLayers(
  current: readonly CameraLookLayer[],
  next: CameraLook,
  dualPreset: boolean,
  options?: { keepIfSameStock?: boolean },
): CameraLookLayer[] {
  if (next.kind === "original") return [];
  if (!dualPreset) return [next];

  const existingIndex = current.findIndex((item) => isSameLookLayer(item, next));
  if (existingIndex !== -1) {
    if (next.kind === "stock" && options?.keepIfSameStock) return [...current];
    return current.filter((_, idx) => idx !== existingIndex);
  }

  const nextCategory = getLookCategoryKey(next);
  const withoutSameCategory = current.filter((item) => getLookCategoryKey(item) !== nextCategory);
  if (withoutSameCategory.length >= 2) {
    return [withoutSameCategory[withoutSameCategory.length - 1], next];
  }
  return [...withoutSameCategory, next];
}

export function trimLookLayersToSingle(layers: readonly CameraLookLayer[]): CameraLookLayer[] {
  if (layers.length <= 1) return [...layers];
  return [layers[layers.length - 1]];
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
  return {
    stock, base: "original", light: 50, color: 50, grain: 0, fade: 0,
    dateStamp: look.kind !== "original" && dateStamp,
    engineVersion: 1,
    ...(look.kind === "tone" && { tone: look.id }),
    ...(look.kind === "optic" && { optics: { [look.category]: look.id }, opticsIntensity: DEFAULT_OPTICS_INTENSITY }),
  };
}

export function createLayeredLookRecipe(
  stock: FilmStockId,
  layers: readonly CameraLookLayer[],
  dateStamp = true,
  opticsIntensity = DEFAULT_OPTICS_INTENSITY,
): RecipeValues {
  if (layers.length === 0) return createLookRecipe(stock, { kind: "original" }, false);
  if (layers.length === 1) {
    const single = createLookRecipe(stock, layers[0], dateStamp);
    return single.optics ? { ...single, opticsIntensity } : single;
  }

  const hasStock = layers.some((layer) => layer.kind === "stock");
  const toneLayer = layers.find((layer): layer is { kind: "tone"; id: FilmToneId } => layer.kind === "tone");
  const opticLayers = layers.filter((layer): layer is { kind: "optic"; category: FilmOpticCategory; id: FilmOpticId } => layer.kind === "optic");

  let optics: FilmOptics | undefined;
  for (const optic of opticLayers) {
    optics = { ...optics, [optic.category]: optic.id };
  }

  const baseRecipe: RecipeValues = hasStock
    ? createDefaultRecipe(stock, dateStamp)
    : { stock, base: "original", light: 50, color: 50, grain: 0, fade: 0, dateStamp, engineVersion: 1 };

  return {
    ...baseRecipe,
    ...(toneLayer ? { tone: toneLayer.id } : {}),
    ...(optics ? { optics, opticsIntensity } : {}),
  };
}

export function extractLookLayersFromRecipe(recipe: RecipeValues): CameraLookLayer[] {
  const layers: CameraLookLayer[] = [];
  if (recipe.base !== "original") layers.push({ kind: "stock" });
  if (recipe.tone) layers.push({ kind: "tone", id: recipe.tone });
  if (recipe.optics) {
    for (const [category, id] of Object.entries(recipe.optics) as [FilmOpticCategory, FilmOpticId | undefined][]) {
      if (id) layers.push({ kind: "optic", category, id });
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
  const toneName = getFilmTone(recipe.tone)?.name;
  if (toneName) parts.push(toneName);
  if (recipe.optics) {
    for (const id of Object.values(recipe.optics)) {
      const opticName = getFilmOptic(id)?.name;
      if (opticName) parts.push(opticName);
    }
  }
  if (parts.length === 0) return "Original";
  return parts.join(" + ");
}
