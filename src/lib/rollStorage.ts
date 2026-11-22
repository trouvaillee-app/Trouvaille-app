import type {
  AppStorageState,
  CameraPreservedSettings,
  ComposedPosterItem,
  CreatorProfile,
  ExportQuality,
  FilmRollSession,
  FilmStockId,
  LineageRef,
  RecipeValues,
  RollPhotoItem,
  SavedLookPreset,
  SharedRecipeRecord,
  ThemePreference,
} from "@/types";
import { createDefaultRecipe } from "./filmStocks";
import { STUDIO_ROLL_PHOTOS } from "./samplePhotos";

const STORAGE_KEY = "trouvaille_app_state_v2";

function uid(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

export const INITIAL_SHARED_RECIPES: SharedRecipeRecord[] = [
  {
    id: "rec_dune_arlo",
    slug: "dune-200",
    title: "Dune 200",
    authorId: "usr_arlo",
    authorName: "Arlo Vance",
    authorHandle: "arlo",
    values: {
      stock: "dune-200",
      light: 54,
      color: 56,
      grain: 24,
      fade: 18,
      dateStamp: true,
      engineVersion: 1,
    },
    allowRemix: true,
    remixCount: 3420,
    createdAt: "2026-11-10T14:20:00.000Z",
  },
  {
    id: "rec_late_light_mira",
    slug: "late-light",
    title: "Late light",
    authorId: "usr_mira",
    authorName: "Mira K.",
    authorHandle: "mira.k",
    parentRecipe: {
      recipeId: "rec_dune_arlo",
      slug: "dune-200",
      title: "Dune 200",
      authorHandle: "arlo",
      stock: "dune-200",
    },
    values: {
      stock: "aster-400",
      light: 52,
      color: 58,
      grain: 38,
      fade: 14,
      dateStamp: true,
      engineVersion: 1,
    },
    allowRemix: true,
    remixCount: 1248,
    createdAt: "2026-11-18T17:10:00.000Z",
  },
  {
    id: "rec_silent_silver",
    slug: "silent-silver",
    title: "Silent silver",
    authorId: "usr_mira",
    authorName: "Mira K.",
    authorHandle: "mira.k",
    values: {
      stock: "noir-800",
      light: 44,
      color: 50,
      grain: 62,
      fade: 6,
      dateStamp: false,
      engineVersion: 1,
    },
    allowRemix: false,
    remixCount: 0,
    createdAt: "2026-11-15T09:00:00.000Z",
  },
];

export function createInitialAppState(): AppStorageState {
  const rollId = "roll_aster_initial";
  const initialRoll: FilmRollSession = {
    id: rollId,
    stock: "aster-400",
    frameLimit: 24,
    frameIds: [],
    status: "active",
    createdAt: new Date().toISOString(),
  };

  return {
    rolls: [initialRoll],
    activeRollId: rollId,
    photos: [],
    posters: [],
    sharedRecipes: [...INITIAL_SHARED_RECIPES],
    savedLooks: [],
    profile: null,
    theme: "system",
    dualPreset: false,
    pinnedStocks: [],
    exportQuality: "standard",
    soundEnabled: true,
    hapticsEnabled: true,
    showFocalTag: true,
    mirrorCamera: false,
    preserveCameraSettings: false,
  };
}

function loadLegacyAppState(): AppStorageState {
  if (typeof window === "undefined") return createInitialAppState();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialAppState();
    const parsed = JSON.parse(raw) as Partial<AppStorageState>;
    const fallback = createInitialAppState();
    return {
      rolls: Array.isArray(parsed.rolls) && parsed.rolls.length > 0 ? parsed.rolls : fallback.rolls,
      activeRollId: parsed.activeRollId || fallback.activeRollId,
      photos: Array.isArray(parsed.photos) ? parsed.photos : fallback.photos,
      posters: Array.isArray(parsed.posters) ? parsed.posters : [],
      sharedRecipes:
        Array.isArray(parsed.sharedRecipes) && parsed.sharedRecipes.length > 0
          ? parsed.sharedRecipes
          : fallback.sharedRecipes,
      savedLooks: Array.isArray(parsed.savedLooks) ? parsed.savedLooks : [],
      profile: parsed.profile ?? null,
      theme: parsed.theme ?? "system",
      dualPreset: Boolean(parsed.dualPreset),
      pinnedStocks: Array.isArray(parsed.pinnedStocks) ? parsed.pinnedStocks : [],
      exportQuality: parsed.exportQuality === "high" ? "high" : "standard",
      soundEnabled: parsed.soundEnabled !== false,
      hapticsEnabled: parsed.hapticsEnabled !== false,
      showFocalTag: parsed.showFocalTag !== false,
      mirrorCamera: Boolean(parsed.mirrorCamera),
      preserveCameraSettings: Boolean(parsed.preserveCameraSettings),
      savedCameraPrefs: parsed.savedCameraPrefs,
      cameraDateStamp: parsed.cameraDateStamp,
    };
  } catch {
    return createInitialAppState();
  }
}

function openLibrary(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("trouvaille-library", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("library");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("The local library is open in another window."));
  });
}

export function addStudioRollPhotos(state: AppStorageState): AppStorageState {
  const photos = new Map(state.photos.map((photo) => [photo.id, photo]));
  const now = new Date();
  let changed = false;

  STUDIO_ROLL_PHOTOS.forEach(({ id, file, caption }, index) => {
    const originalDataUrl = `/studio-roll/${file}.jpg`;
    const existing = photos.get(id);
    if (existing?.originalDataUrl === originalDataUrl) return;

    const dayOffset = index < 6 ? 0 : index < 9 ? 1 : 2;
    const createdAt = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dayOffset, 10, 40 - index).toISOString();
    const recipe = createDefaultRecipe(file === "concrete-passage" ? "noir-800" : "aster-400", false);
    photos.set(id, existing
      ? { ...existing, originalDataUrl, caption, createdAt }
      : { id, originalDataUrl, caption, createdAt, source: "import", recipe: { ...recipe, grain: 18, fade: 5 } });
    changed = true;
  });

  return changed ? { ...state, photos: [...photos.values()] } : state;
}

function migrateLegacyStudioPhotos(state: AppStorageState): AppStorageState {
  const legacyIds = STUDIO_ROLL_PHOTOS.slice(0, 4).map((photo) => photo.id as string);
  const hasLegacyPhotos = state.photos.some((photo) => legacyIds.includes(photo.id) && !photo.originalDataUrl.startsWith("/studio-roll/"));
  return hasLegacyPhotos ? addStudioRollPhotos(state) : state;
}

export async function loadAppState(): Promise<AppStorageState> {
  if (typeof indexedDB === "undefined") {
    const previous = loadLegacyAppState();
    const updated = migrateLegacyStudioPhotos(previous);
    if (updated !== previous) await saveAppState(updated).catch(() => undefined);
    return updated;
  }

  let loaded: AppStorageState | undefined;
  try {
    const database = await openLibrary();
    try {
      return await new Promise<AppStorageState>((resolve, reject) => {
        const transaction = database.transaction("library", "readwrite");
        const store = transaction.objectStore("library");
        const request = store.get("current");
        request.onsuccess = () => {
          const previous = (request.result as AppStorageState | undefined) ?? loadLegacyAppState();
          loaded = migrateLegacyStudioPhotos(previous);
          if (loaded !== previous) store.put(loaded, "current");
        };
        transaction.oncomplete = () => resolve(loaded!);
        transaction.onabort = () => reject(transaction.error);
      });
    } finally {
      database.close();
    }
  } catch {
    return loaded ?? migrateLegacyStudioPhotos(loadLegacyAppState());
  }
}

export async function saveAppState(state: AppStorageState): Promise<void> {
  if (typeof indexedDB === "undefined") {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return;
  }
  const database = await openLibrary();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction("library", "readwrite");
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
      transaction.objectStore("library").put(state, "current");
    });
  } finally {
    database.close();
  }
}

export function clearLocalCreatorSession(state: AppStorageState): AppStorageState {
  return {
    ...state,
    profile: null,
  };
}

export function getActiveRoll(state: AppStorageState): FilmRollSession {
  const active = state.rolls.find((r) => r.id === state.activeRollId);
  if (active) return active;
  const fallback = state.rolls.find((r) => r.status === "active");
  if (fallback) return fallback;
  return state.rolls[0];
}

export function getRollFrames(
  state: AppStorageState,
  rollId: string,
): RollPhotoItem[] {
  const roll = state.rolls.find((r) => r.id === rollId);
  if (!roll) return [];
  const byId = new Map(state.photos.map((p) => [p.id, p]));
  return roll.frameIds
    .map((id) => byId.get(id))
    .filter((p): p is RollPhotoItem => Boolean(p));
}

export function switchRollStock(
  state: AppStorageState,
  targetStock: FilmStockId,
): {
  nextState: AppStorageState;
  requiresConfirm: boolean;
  activeFrameCount: number;
  parkedMatchFrameCount: number;
} {
  const active = getActiveRoll(state);
  const parkedMatch = state.rolls.find(
    (r) => r.status === "parked" && r.stock === targetStock,
  );
  const parkedMatchFrameCount = parkedMatch ? parkedMatch.frameIds.length : 0;

  if (active.stock === targetStock && active.status === "active") {
    return {
      nextState: state,
      requiresConfirm: false,
      activeFrameCount: active.frameIds.length,
      parkedMatchFrameCount: 0,
    };
  }

  // Mid-roll stock change requires explicit park confirmation so a roll stays single-stock
  if (
    active.status === "active" &&
    active.frameIds.length > 0 &&
    active.frameIds.length < active.frameLimit
  ) {
    return {
      nextState: state,
      requiresConfirm: true,
      activeFrameCount: active.frameIds.length,
      parkedMatchFrameCount,
    };
  }

  // If 0 frames or already completed, switch seamlessly
  return {
    nextState: confirmSwitchRollStock(state, targetStock),
    requiresConfirm: false,
    activeFrameCount: active.frameIds.length,
    parkedMatchFrameCount,
  };
}

export function confirmSwitchRollStock(
  state: AppStorageState,
  targetStock: FilmStockId,
): AppStorageState {
  const active = getActiveRoll(state);
  const now = new Date().toISOString();

  // Park non-empty active roll, discard empty roll, or keep completed roll
  let rolls = state.rolls
    .map((roll) => {
      if (roll.id !== active.id) return roll;
      if (roll.frameIds.length >= roll.frameLimit) {
        return {
          ...roll,
          status: "completed" as const,
          completedAt: roll.completedAt ?? now,
        };
      }
      if (roll.frameIds.length > 0) {
        return { ...roll, status: "parked" as const };
      }
      return null;
    })
    .filter((r): r is FilmRollSession => r !== null);

  // Resume parked roll of target stock if one exists
  const parkedTarget = rolls.find(
    (r) => r.status === "parked" && r.stock === targetStock,
  );

  if (parkedTarget) {
    rolls = rolls.map((r) =>
      r.id === parkedTarget.id ? { ...r, status: "active" as const } : r,
    );
    return {
      ...state,
      rolls,
      activeRollId: parkedTarget.id,
    };
  }

  const freshRoll: FilmRollSession = {
    id: uid("roll"),
    stock: targetStock,
    frameLimit: 24,
    frameIds: [],
    status: "active",
    createdAt: now,
  };

  return {
    ...state,
    rolls: [...rolls, freshRoll],
    activeRollId: freshRoll.id,
  };
}

export function closeRollEarly(
  state: AppStorageState,
  rollId?: string,
): AppStorageState {
  const targetId = rollId ?? state.activeRollId;
  const target = state.rolls.find((r) => r.id === targetId);
  if (!target) return state;

  const now = new Date().toISOString();
  const updatedRolls = state.rolls.map((r) =>
    r.id === target.id
      ? { ...r, status: "completed" as const, completedAt: r.completedAt ?? now }
      : r,
  );

  if (target.id !== state.activeRollId) {
    return { ...state, rolls: updatedRolls };
  }

  const freshRoll: FilmRollSession = {
    id: uid("roll"),
    stock: target.stock,
    frameLimit: 24,
    frameIds: [],
    status: "active",
    createdAt: now,
  };

  return {
    ...state,
    rolls: [...updatedRolls, freshRoll],
    activeRollId: freshRoll.id,
  };
}

export function captureFrameToActiveRoll(
  state: AppStorageState,
  originalDataUrl: string,
  customRecipe?: Partial<RecipeValues>,
  caption?: string,
): { nextState: AppStorageState; photo: RollPhotoItem; rollCompleted: boolean } {
  const active = getActiveRoll(state);
  const now = new Date().toISOString();

  // If active roll is somehow already full, start a fresh roll of the same stock first
  const workingState =
    active.status === "completed" || active.frameIds.length >= active.frameLimit
      ? confirmSwitchRollStock(state, active.stock)
      : state;

  const currentRoll = getActiveRoll(workingState);
  const frameNumber = currentRoll.frameIds.length + 1;
  const baseRecipe = createDefaultRecipe(currentRoll.stock, true);

  const photo: RollPhotoItem = {
    id: uid("ph"),
    originalDataUrl,
    caption: caption ?? `Frame ${String(frameNumber).padStart(2, "0")}`,
    createdAt: now,
    source: "capture",
    rollId: currentRoll.id,
    frameNumber,
    recipe: {
      ...baseRecipe,
      ...customRecipe,
      stock: currentRoll.stock,
    },
  };

  const nextFrameIds = [...currentRoll.frameIds, photo.id];
  const rollCompleted = nextFrameIds.length >= currentRoll.frameLimit;

  const updatedRolls = workingState.rolls.map((r) =>
    r.id === currentRoll.id
      ? {
          ...r,
          frameIds: nextFrameIds,
          status: rollCompleted ? ("completed" as const) : ("active" as const),
          completedAt: rollCompleted ? now : undefined,
        }
      : r,
  );

  return {
    nextState: {
      ...workingState,
      rolls: updatedRolls,
      photos: [photo, ...workingState.photos],
    },
    photo,
    rollCompleted,
  };
}

export function importPhotoToRoll(
  state: AppStorageState,
  originalDataUrl: string,
  stock: FilmStockId,
  presetRecipe?: RecipeValues,
  parentRecipe?: LineageRef,
  caption?: string,
): { nextState: AppStorageState; photo: RollPhotoItem } {
  const now = new Date().toISOString();
  const photo: RollPhotoItem = {
    id: uid("ph"),
    originalDataUrl,
    caption: caption ?? "Imported frame",
    createdAt: now,
    source: "import",
    recipe: presetRecipe
      ? { ...presetRecipe }
      : createDefaultRecipe(stock, false),
    parentRecipe,
  };

  return {
    nextState: {
      ...state,
      photos: [photo, ...state.photos],
    },
    photo,
  };
}

export function updatePhotoRecipe(
  state: AppStorageState,
  photoId: string,
  recipe: RecipeValues,
  parentRecipe?: LineageRef,
): AppStorageState {
  return {
    ...state,
    photos: state.photos.map((p) => {
      if (p.id !== photoId) return p;
      return {
        ...p,
        recipe: { ...recipe },
        parentRecipe: parentRecipe !== undefined ? parentRecipe : p.parentRecipe,
      };
    }),
  };
}

export function canRemixRecipe(recipe: SharedRecipeRecord): boolean {
  return recipe.allowRemix === true;
}

export function createRemixedPhotoSession(
  state: AppStorageState,
  sourceRecipe: SharedRecipeRecord,
  photoId: string,
): AppStorageState {
  if (!canRemixRecipe(sourceRecipe)) {
    throw new Error("Remixes are disabled by the creator of this recipe.");
  }

  const lineage: LineageRef = {
    recipeId: sourceRecipe.id,
    slug: sourceRecipe.slug,
    title: sourceRecipe.title,
    authorHandle: sourceRecipe.authorHandle,
    stock: sourceRecipe.values.stock,
  };

  return updatePhotoRecipe(state, photoId, { ...sourceRecipe.values }, lineage);
}

export function addComposedPoster(
  state: AppStorageState,
  poster: ComposedPosterItem,
): AppStorageState {
  return {
    ...state,
    posters: [poster, ...state.posters.filter((item) => item.id !== poster.id)],
  };
}

export function addSharedRecipe(
  state: AppStorageState,
  recipe: SharedRecipeRecord,
): AppStorageState {
  const existingIdx = state.sharedRecipes.findIndex((r) => r.slug === recipe.slug);
  const next =
    existingIdx >= 0
      ? state.sharedRecipes.map((r, i) => (i === existingIdx ? recipe : r))
      : [recipe, ...state.sharedRecipes];

  // Increment remix counter on parent recipe locally if present
  const incremented = recipe.parentRecipe
    ? next.map((r) =>
        r.id === recipe.parentRecipe?.recipeId
          ? { ...r, remixCount: r.remixCount + 1 }
          : r,
      )
    : next;

  return {
    ...state,
    sharedRecipes: incremented,
  };
}

export function setThemePreference(
  state: AppStorageState,
  theme: ThemePreference,
): AppStorageState {
  return { ...state, theme };
}

export function setDualPresetPreference(
  state: AppStorageState,
  dualPreset: boolean,
): AppStorageState {
  return { ...state, dualPreset };
}

export function addSavedLook(
  state: AppStorageState,
  name: string,
  recipe: RecipeValues,
): AppStorageState {
  const entry: SavedLookPreset = {
    id: uid("look"),
    name: name.trim() || "Custom Look",
    recipe: { ...recipe, optics: recipe.optics ? { ...recipe.optics } : undefined },
    createdAt: new Date().toISOString(),
  };
  return { ...state, savedLooks: [entry, ...(state.savedLooks ?? [])].slice(0, 16) };
}

export function deleteSavedLook(
  state: AppStorageState,
  lookId: string,
): AppStorageState {
  return { ...state, savedLooks: (state.savedLooks ?? []).filter((item) => item.id !== lookId) };
}

export function deleteRollPhotos(
  state: AppStorageState,
  photoIds: readonly string[],
): AppStorageState {
  if (photoIds.length === 0) return state;
  const removed = new Set(photoIds);
  return {
    ...state,
    photos: state.photos.filter((photo) => !removed.has(photo.id)),
    rolls: state.rolls.map((roll) => ({
      ...roll,
      frameIds: roll.frameIds.filter((id) => !removed.has(id)),
    })),
  };
}

export function deleteComposedPosters(
  state: AppStorageState,
  posterIds: readonly string[],
): AppStorageState {
  if (posterIds.length === 0) return state;
  const removed = new Set(posterIds);
  return {
    ...state,
    posters: state.posters.filter((piece) => !removed.has(piece.id)),
  };
}

export function togglePinnedStock(
  state: AppStorageState,
  stock: FilmStockId,
): AppStorageState {
  const current = state.pinnedStocks ?? [];
  const exists = current.includes(stock);
  const next = exists ? current.filter((id) => id !== stock) : [stock, ...current].slice(0, 6);
  return { ...state, pinnedStocks: next };
}

export function applyRecipeToPhotos(
  state: AppStorageState,
  photoIds: readonly string[],
  recipe: RecipeValues,
): AppStorageState {
  if (photoIds.length === 0) return state;
  const targets = new Set(photoIds);
  const template: RecipeValues = {
    ...recipe,
    optics: recipe.optics ? { ...recipe.optics } : undefined,
    crop: undefined, // Keep each photo's own crop/straighten untouched during batch paste
  };
  return {
    ...state,
    photos: state.photos.map((photo) =>
      targets.has(photo.id)
        ? { ...photo, recipe: { ...template, crop: photo.recipe.crop } }
        : photo,
    ),
  };
}

export function setExportQualityPreference(
  state: AppStorageState,
  exportQuality: ExportQuality,
): AppStorageState {
  return { ...state, exportQuality };
}

export function setSoundPreference(
  state: AppStorageState,
  soundEnabled: boolean,
): AppStorageState {
  return { ...state, soundEnabled };
}

export function setMirrorPreference(
  state: AppStorageState,
  mirrorCamera: boolean,
): AppStorageState {
  return { ...state, mirrorCamera };
}

export function setHapticsPreference(
  state: AppStorageState,
  hapticsEnabled: boolean,
): AppStorageState {
  return { ...state, hapticsEnabled };
}

export function setShowFocalTagPreference(
  state: AppStorageState,
  showFocalTag: boolean,
): AppStorageState {
  return { ...state, showFocalTag };
}

export function setPreserveCameraSettingsPreference(
  state: AppStorageState,
  preserveCameraSettings: boolean,
): AppStorageState {
  return { ...state, preserveCameraSettings };
}

export function setSavedCameraPrefs(
  state: AppStorageState,
  savedCameraPrefs: CameraPreservedSettings,
): AppStorageState {
  return { ...state, savedCameraPrefs };
}

export function setCreatorProfile(
  state: AppStorageState,
  profile: CreatorProfile | null,
): AppStorageState {
  return { ...state, profile };
}
