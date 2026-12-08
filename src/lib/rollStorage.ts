import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import type {
  AppStorageState,
  CameraPreservedSettings,
  ComposedPosterItem,
  CreatorProfile,
  ExportFormat,
  ExportQuality,
  FilmRollSession,
  FilmStockId,
  FinderStyle,
  LineageRef,
  MediaKind,
  RecipeValues,
  RollPhotoItem,
  SavedLookPreset,
  SharedRecipeRecord,
  ThemePreference,
  VideoMediaMeta,
} from "@/types";
import { createDefaultRecipe, FILM_STOCKS } from "./filmStocks";
import { cloneColorGrade } from "./colorGrade";
import { STUDIO_ROLL_PHOTOS } from "./samplePhotos";
import { deleteStoredVideo } from "./videoStorage";

declare module "@/types" {
  interface RollPhotoItem {
    masterFileUri?: string;
    rawFileUri?: string;
    rawCaptureGeometry?: {
      crop?: { x: number; y: number; width: number; height: number };
      rotation: number;
      mirror: boolean;
    };
  }
}

export function getPhotoMasterFileUri(
  photo: Pick<RollPhotoItem, "masterFileUri" | "photoFileUri">,
): string | undefined {
  return photo.masterFileUri || photo.photoFileUri;
}

export function getDefaultExportFormat(): ExportFormat {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "ios" ? "heic" : "jpeg";
}

export function resolveRollFileUri(fileUri?: string): string {
  if (!fileUri) return "";
  if (
    fileUri.startsWith("data:") ||
    fileUri.startsWith("blob:") ||
    fileUri.startsWith("http://") ||
    fileUri.startsWith("https://") ||
    fileUri.startsWith("capacitor://") ||
    fileUri.startsWith("trouvaille-cam://")
  ) {
    return fileUri;
  }
  return Capacitor.isNativePlatform() ? Capacitor.convertFileSrc(fileUri) : fileUri;
}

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

const CURRENT_PREFS_VERSION = 2;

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
    finderStyle: "glass",
    histogramEnabled: false,
    zebraEnabled: false,
    dualPreset: false,
    pinnedStocks: [],
    exportQuality: "high",
    exportFormat: getDefaultExportFormat(),
    puristRollMode: false,
    autoSaveToPhotos: false,
    soundEnabled: true,
    hapticsEnabled: true,
    showFocalTag: true,
    mirrorCamera: true,
    preserveCameraSettings: false,
    prefsVersion: CURRENT_PREFS_VERSION,
  };
}

export function migrateCameraPrefsV2(state: AppStorageState): AppStorageState {
  if ((state.prefsVersion ?? 0) >= CURRENT_PREFS_VERSION) return state;
  const cleanedCameraPrefs = state.savedCameraPrefs
    ? { ...state.savedCameraPrefs, captureProfile: "natural" as const }
    : undefined;
  return {
    ...state,
    prefsVersion: CURRENT_PREFS_VERSION,
    exportFormat: getDefaultExportFormat(),
    exportQuality: "high",
    ...(cleanedCameraPrefs ? { savedCameraPrefs: cleanedCameraPrefs } : {}),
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
      finderStyle: parsed.finderStyle ?? "glass",
      histogramEnabled: Boolean(parsed.histogramEnabled),
      zebraEnabled: Boolean(parsed.zebraEnabled),
      dualPreset: Boolean(parsed.dualPreset),
      pinnedStocks: Array.isArray(parsed.pinnedStocks) ? parsed.pinnedStocks : [],
      exportQuality: parsed.exportQuality === "standard" ? "standard" : "high",
      exportFormat:
        parsed.exportFormat === "jpeg" || parsed.exportFormat === "png" || parsed.exportFormat === "heic"
          ? parsed.exportFormat
          : getDefaultExportFormat(),
      puristRollMode: Boolean(parsed.puristRollMode),
      autoSaveToPhotos: Boolean(parsed.autoSaveToPhotos),
      ...(typeof parsed.hdrFilm === "boolean" ? { hdrFilm: parsed.hdrFilm } : {}),
      ...(typeof parsed.wideColor === "boolean" ? { wideColor: parsed.wideColor } : {}),
      soundEnabled: parsed.soundEnabled !== false,
      hapticsEnabled: parsed.hapticsEnabled !== false,
      showFocalTag: parsed.showFocalTag !== false,
      mirrorCamera: parsed.mirrorCamera !== false,
      preserveCameraSettings: Boolean(parsed.preserveCameraSettings),
      savedCameraPrefs: parsed.savedCameraPrefs,
      cameraDateStamp: parsed.cameraDateStamp,
      prefsVersion: typeof parsed.prefsVersion === "number" ? parsed.prefsVersion : 0,
    };
  } catch {
    return createInitialAppState();
  }
}

const ASSET_REF_PREFIX = "__idb_asset__:";
const VIDEO_PURGE_DELAY_MS = 6500;
let dbPromise: Promise<IDBDatabase> | null = null;
const persistedAssets = new Map<string, string>();
const persistedVideos = new Map<string, { videoUri?: string; videoFilePath?: string }>();
const pendingVideoPurges = new Map<string, ReturnType<typeof setTimeout>>();

function videoRefKey(item: { videoUri?: string; videoFilePath?: string }): string | null {
  if (!item.videoUri && !item.videoFilePath) return null;
  return `${item.videoUri ?? ""}|${item.videoFilePath ?? ""}`;
}

function collectVideoRefs(state: AppStorageState): Map<string, { videoUri?: string; videoFilePath?: string }> {
  const refs = new Map<string, { videoUri?: string; videoFilePath?: string }>();
  for (const item of state.photos) {
    const key = videoRefKey(item);
    if (key) refs.set(key, { videoUri: item.videoUri, videoFilePath: item.videoFilePath });
  }
  for (const piece of state.posters) {
    const key = videoRefKey(piece);
    if (key) refs.set(key, { videoUri: piece.videoUri, videoFilePath: piece.videoFilePath });
  }
  return refs;
}

function syncPersistedVideos(state: AppStorageState, schedulePurge: boolean): void {
  const active = collectVideoRefs(state);

  // Cancel any scheduled purge if Undo restored the item before purge ran.
  for (const key of active.keys()) {
    const timer = pendingVideoPurges.get(key);
    if (timer !== undefined) {
      clearTimeout(timer);
      pendingVideoPurges.delete(key);
    }
  }

  if (schedulePurge) {
    for (const [key, ref] of persistedVideos) {
      if (active.has(key) || pendingVideoPurges.has(key)) continue;
      const timer = setTimeout(() => {
        pendingVideoPurges.delete(key);
        if (!persistedVideos.has(key)) {
          void deleteStoredVideo(ref.videoUri, ref.videoFilePath);
        }
      }, VIDEO_PURGE_DELAY_MS);
      pendingVideoPurges.set(key, timer);
    }
  }

  persistedVideos.clear();
  for (const [key, ref] of active) {
    persistedVideos.set(key, ref);
  }
}

export function purgeStoredVideos(
  items: readonly { videoUri?: string; videoFilePath?: string }[],
): void {
  for (const item of items) {
    const key = videoRefKey(item);
    if (!key) continue;
    const timer = pendingVideoPurges.get(key);
    if (timer !== undefined) {
      clearTimeout(timer);
      pendingVideoPurges.delete(key);
    }
    if (!persistedVideos.has(key)) {
      void deleteStoredVideo(item.videoUri, item.videoFilePath);
    }
  }
}

function openLibrary(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("trouvaille-library", 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("library")) db.createObjectStore("library");
      if (!db.objectStoreNames.contains("assets")) db.createObjectStore("assets");
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onclose = () => { dbPromise = null; };
      db.onversionchange = () => { db.close(); dbPromise = null; };
      resolve(db);
    };
    request.onerror = () => {
      dbPromise = null;
      reject(request.error);
    };
    request.onblocked = () => {
      dbPromise = null;
      reject(new Error("The local library is open in another window."));
    };
  });
  return dbPromise;
}

function isInlineImageData(value: string | undefined): value is string {
  return typeof value === "string" && value.startsWith("data:image/");
}

function splitAssetsForStorage(state: AppStorageState): {
  metadata: AppStorageState;
  assetsToWrite: Map<string, string>;
  activeKeys: Set<string>;
} {
  const assetsToWrite = new Map<string, string>();
  const activeKeys = new Set<string>();

  const stageAsset = (key: string, value: string | undefined): string | undefined => {
    if (!value) return value;
    if (!value.startsWith("data:image/")) {
      if (value.startsWith(ASSET_REF_PREFIX)) activeKeys.add(value.slice(ASSET_REF_PREFIX.length));
      return value;
    }
    activeKeys.add(key);
    if (persistedAssets.get(key) !== value) {
      assetsToWrite.set(key, value);
    }
    return `${ASSET_REF_PREFIX}${key}`;
  };

  const photos = state.photos.map((photo) => {
    const masterUri = getPhotoMasterFileUri(photo);
    // Disk-backed native captures persist lightweight file URIs instead of bloating IndexedDB with multi-MB Base64 strings.
    const originalDataUrl = masterUri
      ? (photo.originalDataUrl.startsWith("data:image/") ? resolveRollFileUri(masterUri) : photo.originalDataUrl)
      : (stageAsset(`photo:${photo.id}`, photo.originalDataUrl) ?? photo.originalDataUrl);
    const previewDataUrl = stageAsset(`thumb:${photo.id}`, photo.previewDataUrl);
    const subjectMaskDataUrl = photo.maskFileUri
      ? (photo.subjectMaskDataUrl?.startsWith("data:image/") ? resolveRollFileUri(photo.maskFileUri) : photo.subjectMaskDataUrl)
      : stageAsset(`mask:${photo.id}`, photo.subjectMaskDataUrl);
    return {
      ...photo,
      originalDataUrl,
      ...(previewDataUrl ? { previewDataUrl } : {}),
      ...(subjectMaskDataUrl ? { subjectMaskDataUrl } : {}),
    };
  });

  const posters = state.posters.map((poster) => ({
    ...poster,
    renderedDataUrl: stageAsset(`poster:${poster.id}`, poster.renderedDataUrl) ?? poster.renderedDataUrl,
  }));

  return {
    metadata: { ...state, photos, posters },
    assetsToWrite,
    activeKeys,
  };
}

async function hydrateAssetsFromDb(database: IDBDatabase, state: AppStorageState): Promise<AppStorageState> {
  const resolveDiskPhoto = (photo: RollPhotoItem): RollPhotoItem => {
    const masterUri = getPhotoMasterFileUri(photo);
    const keepPreviewSidecar =
      typeof photo.originalDataUrl === "string" &&
      photo.originalDataUrl.startsWith("trouvaille-cam://media/");
    const diskOriginal =
      masterUri && !keepPreviewSidecar ? resolveRollFileUri(masterUri) : undefined;
    const diskMask = photo.maskFileUri ? resolveRollFileUri(photo.maskFileUri) : undefined;
    if (!diskOriginal && !diskMask) return photo;
    return {
      ...photo,
      ...(diskOriginal ? { originalDataUrl: diskOriginal } : {}),
      ...(diskMask ? { subjectMaskDataUrl: diskMask } : {}),
    };
  };

  if (!database.objectStoreNames.contains("assets")) {
    return { ...state, photos: state.photos.map(resolveDiskPhoto) };
  }
  const neededKeys = new Set<string>();
  const collectRef = (value: string | undefined) => {
    if (typeof value === "string" && value.startsWith(ASSET_REF_PREFIX)) {
      neededKeys.add(value.slice(ASSET_REF_PREFIX.length));
    }
  };
  for (const photo of state.photos) {
    if (!getPhotoMasterFileUri(photo)) collectRef(photo.originalDataUrl);
    collectRef(photo.previewDataUrl);
    if (!photo.maskFileUri) collectRef(photo.subjectMaskDataUrl);
  }
  for (const poster of state.posters) {
    collectRef(poster.renderedDataUrl);
  }
  if (neededKeys.size === 0) {
    return { ...state, photos: state.photos.map(resolveDiskPhoto) };
  }

  const resolved = new Map<string, string>();
  await new Promise<void>((resolve, reject) => {
    const tx = database.transaction("assets", "readonly");
    const store = tx.objectStore("assets");
    for (const key of neededKeys) {
      const req = store.get(key);
      req.onsuccess = () => {
        if (typeof req.result === "string") {
          resolved.set(key, req.result);
          persistedAssets.set(key, req.result);
        }
      };
    }
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });

  const resolveRef = (value: string | undefined): string | undefined => {
    if (!value || !value.startsWith(ASSET_REF_PREFIX)) return value;
    const key = value.slice(ASSET_REF_PREFIX.length);
    return resolved.get(key) ?? "";
  };

  return {
    ...state,
    photos: state.photos.map((photo) => {
      const withDisk = resolveDiskPhoto(photo);
      return {
        ...withDisk,
        originalDataUrl: getPhotoMasterFileUri(photo)
          ? withDisk.originalDataUrl
          : (resolveRef(withDisk.originalDataUrl) ?? withDisk.originalDataUrl),
        ...(withDisk.previewDataUrl
          ? (() => {
              const resolvedPreview = resolveRef(withDisk.previewDataUrl);
              return resolvedPreview ? { previewDataUrl: resolvedPreview } : { previewDataUrl: undefined };
            })()
          : {}),
        ...(withDisk.subjectMaskDataUrl
          ? {
              subjectMaskDataUrl: photo.maskFileUri
                ? withDisk.subjectMaskDataUrl
                : resolveRef(withDisk.subjectMaskDataUrl),
            }
          : {}),
      };
    }),
    posters: state.posters.map((poster) => ({
      ...poster,
      renderedDataUrl: resolveRef(poster.renderedDataUrl) ?? poster.renderedDataUrl,
    })),
  };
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
      : { id, originalDataUrl, caption, createdAt, source: "import", recipe });
    changed = true;
  });

  return changed ? { ...state, photos: [...photos.values()] } : state;
}

function migrateLegacyPhotos(state: AppStorageState): AppStorageState {
  const legacyIds = STUDIO_ROLL_PHOTOS.slice(0, 4).map((photo) => photo.id as string);
  const hasLegacyPhotos = state.photos.some((photo) => legacyIds.includes(photo.id) && !photo.originalDataUrl.startsWith("/studio-roll/"));
  const updated = hasLegacyPhotos ? addStudioRollPhotos(state) : state;
  let changed = false;
  const photos = updated.photos.map((photo) => {
    if (photo.source !== "capture" || !photo.caption?.startsWith("data:image/jpeg;base64,")) return photo;
    changed = true;
    return {
      ...photo,
      caption: photo.frameNumber === undefined ? "Captured frame" : `Frame ${String(photo.frameNumber).padStart(2, "0")}`,
    };
  });
  return changed ? { ...updated, photos } : updated;
}

export async function loadAppState(): Promise<AppStorageState> {
  if (typeof indexedDB === "undefined") {
    const previous = loadLegacyAppState();
    const updated = migrateCameraPrefsV2(migrateLegacyPhotos(previous));
    syncPersistedVideos(updated, false);
    if (updated !== previous) await saveAppState(updated).catch(() => undefined);
    return updated;
  }

  let loaded: AppStorageState | undefined;
  const readOnce = async (): Promise<AppStorageState> => {
    const database = await openLibrary();
    const rawState = await new Promise<AppStorageState>((resolve, reject) => {
      const transaction = database.transaction("library", "readonly");
      const store = transaction.objectStore("library");
      const request = store.get("current");
      request.onsuccess = () => {
        const previous = (request.result as AppStorageState | undefined) ?? loadLegacyAppState();
        loaded = previous;
      };
      transaction.oncomplete = () => resolve(loaded!);
      transaction.onabort = () => reject(transaction.error);
    });
    const hydrated = await hydrateAssetsFromDb(database, rawState);
    const updated = migrateCameraPrefsV2(migrateLegacyPhotos({
      ...hydrated,
      finderStyle: hydrated.finderStyle ?? "glass",
      mirrorCamera: hydrated.mirrorCamera !== false,
      exportFormat: hydrated.exportFormat ?? getDefaultExportFormat(),
    }));
    syncPersistedVideos(updated, false);
    const needsAssetMigration = updated.photos.some(
      (p) => isInlineImageData(p.originalDataUrl) || isInlineImageData(p.previewDataUrl) || isInlineImageData(p.subjectMaskDataUrl),
    ) || updated.posters.some((p) => isInlineImageData(p.renderedDataUrl));
    if (updated !== hydrated || needsAssetMigration) {
      await saveAppState(updated).catch(() => undefined);
    }
    return updated;
  };
  try {
    return await readOnce();
  } catch (firstErr) {
    try {
      return await readOnce();
    } catch {
      console.warn("[rollStorage] IDB hydration failed after retry, falling back to legacy storage", firstErr);
      const fallback = migrateCameraPrefsV2(loaded ?? migrateLegacyPhotos(loadLegacyAppState()));
      syncPersistedVideos(fallback, false);
      return fallback;
    }
  }
}

export async function saveAppState(state: AppStorageState): Promise<void> {
  if (typeof indexedDB === "undefined") {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    syncPersistedVideos(state, true);
    return;
  }
  const database = await openLibrary();
  const hasAssetsStore = database.objectStoreNames.contains("assets");
  if (!hasAssetsStore) {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction("library", "readwrite");
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
      transaction.objectStore("library").put(state, "current");
    });
    syncPersistedVideos(state, true);
    return;
  }

  const { metadata, assetsToWrite, activeKeys } = splitAssetsForStorage(state);
  const staleKeys: string[] = [];
  for (const key of persistedAssets.keys()) {
    if (!activeKeys.has(key)) staleKeys.push(key);
  }

  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(["library", "assets"], "readwrite");
    const libraryStore = transaction.objectStore("library");
    const assetStore = transaction.objectStore("assets");
    for (const [key, value] of assetsToWrite) {
      assetStore.put(value, key);
    }
    for (const key of staleKeys) {
      assetStore.delete(key);
    }
    libraryStore.put(metadata, "current");
    transaction.oncomplete = () => {
      for (const [key, value] of assetsToWrite) persistedAssets.set(key, value);
      for (const key of staleKeys) persistedAssets.delete(key);
      resolve();
    };
    transaction.onabort = () => reject(transaction.error);
  });
  syncPersistedVideos(state, true);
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

  // Mid-roll stock confirmation applies only when opt-in Purist 24-Roll Mode is enabled;
  // Zero-Friction default switches stocks immediately with 1 tap while still parking rolls cleanly.
  if (
    state.puristRollMode === true &&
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

export function parseCameraDeepLinkStock(rawUrl: string): FilmStockId | null {
  if (!rawUrl || !rawUrl.startsWith("trouvaille://")) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.hostname.toLowerCase() !== "camera") return null;
    const requestedStock = parsed.searchParams.get("stock")?.trim();
    if (!requestedStock) return null;
    return FILM_STOCKS.some((s) => s.id === requestedStock)
      ? (requestedStock as FilmStockId)
      : null;
  } catch {
    return null;
  }
}

export function applyCameraDeepLinkStock(
  state: AppStorageState,
  rawUrl: string,
): { nextState: AppStorageState; stock: FilmStockId } | null {
  const stock = parseCameraDeepLinkStock(rawUrl);
  if (!stock) return null;
  return {
    nextState: confirmSwitchRollStock(state, stock),
    stock,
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
  captionOrMeta?:
    | string
    | {
        caption?: string;
        photoFileUri?: string;
        masterFileUri?: string;
        rawFileUri?: string;
        depthFileUri?: string;
        livePhotoVideoUri?: string;
        livePhotoWebPath?: string;
        rawCaptureGeometry?: RollPhotoItem["rawCaptureGeometry"];
        previewDataUrl?: string;
        flashFired?: boolean;
        captureRotation?: 0 | 90 | 180 | 270;
        subjectMaskDataUrl?: string;
        maskFileUri?: string;
        mediaType?: MediaKind;
        videoUri?: string;
        videoFilePath?: string;
        videoMeta?: VideoMediaMeta;
      },
): { nextState: AppStorageState; photo: RollPhotoItem; rollCompleted: boolean } {
  const active = getActiveRoll(state);
  const now = new Date().toISOString();
  const meta = typeof captionOrMeta === "string" ? { caption: captionOrMeta } : (captionOrMeta ?? {});
  const flashFired = meta.flashFired ?? customRecipe?.flashFired;
  const autoTone = customRecipe?.autoTone;

  // If active roll is somehow already full, start a fresh roll of the same stock first
  const workingState =
    active.status === "completed" || active.frameIds.length >= active.frameLimit
      ? confirmSwitchRollStock(state, active.stock)
      : state;

  const currentRoll = getActiveRoll(workingState);
  const maxExisting = workingState.photos
    .filter((p) => p.rollId === currentRoll.id)
    .reduce((max, p) => Math.max(max, p.frameNumber ?? 0), 0);
  const frameNumber = Math.max(currentRoll.frameIds.length + 1, maxExisting + 1);
  const baseRecipe = createDefaultRecipe(currentRoll.stock, true);
  const resolvedFileUri = meta.photoFileUri ?? meta.masterFileUri;
  const resolvedMasterUri = meta.masterFileUri ?? meta.photoFileUri;
  const resolvedOriginal = originalDataUrl || resolveRollFileUri(resolvedFileUri);
  const resolvedMask = meta.subjectMaskDataUrl || (meta.maskFileUri ? resolveRollFileUri(meta.maskFileUri) : undefined);

  const photo: RollPhotoItem = {
    id: uid("ph"),
    originalDataUrl: resolvedOriginal,
    ...(resolvedFileUri ? { photoFileUri: resolvedFileUri } : {}),
    ...(resolvedMasterUri ? { masterFileUri: resolvedMasterUri } : {}),
    ...(meta.rawFileUri ? { rawFileUri: meta.rawFileUri } : {}),
    ...(meta.depthFileUri ? { depthFileUri: meta.depthFileUri } : {}),
    ...(meta.livePhotoVideoUri ? { livePhotoVideoUri: meta.livePhotoVideoUri } : {}),
    ...(meta.livePhotoWebPath ? { livePhotoWebPath: meta.livePhotoWebPath } : {}),
    ...(meta.rawCaptureGeometry ? { rawCaptureGeometry: meta.rawCaptureGeometry } : {}),
    ...(meta.previewDataUrl ? { previewDataUrl: meta.previewDataUrl } : {}),
    ...(meta.mediaType ? { mediaType: meta.mediaType } : {}),
    ...(meta.videoUri ? { videoUri: meta.videoUri } : {}),
    ...(meta.videoFilePath ? { videoFilePath: meta.videoFilePath } : {}),
    ...(meta.videoMeta ? { videoMeta: meta.videoMeta } : {}),
    ...(flashFired ? { flashFired: true } : {}),
    ...(autoTone ? { autoTone } : {}),
    ...(meta.captureRotation ? { captureRotation: meta.captureRotation } : {}),
    ...(resolvedMask ? { subjectMaskDataUrl: resolvedMask } : {}),
    ...(meta.maskFileUri ? { maskFileUri: meta.maskFileUri } : {}),
    caption: meta.caption ?? `Frame ${String(frameNumber).padStart(2, "0")}`,
    createdAt: now,
    source: "capture",
    rollId: currentRoll.id,
    frameNumber,
    recipe: {
      ...baseRecipe,
      ...customRecipe,
      stock: currentRoll.stock,
      flashFired,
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
  media?: {
    photoFileUri?: string;
    masterFileUri?: string;
    depthFileUri?: string;
    mediaType?: MediaKind;
    videoUri?: string;
    videoFilePath?: string;
    videoMeta?: VideoMediaMeta;
  },
): { nextState: AppStorageState; photo: RollPhotoItem } {
  const now = new Date().toISOString();
  const resolvedFileUri = media?.photoFileUri ?? media?.masterFileUri;
  const resolvedMasterUri = media?.masterFileUri ?? media?.photoFileUri;
  const photo: RollPhotoItem = {
    id: uid("ph"),
    originalDataUrl,
    ...(resolvedFileUri ? { photoFileUri: resolvedFileUri } : {}),
    ...(resolvedMasterUri ? { masterFileUri: resolvedMasterUri } : {}),
    ...(media?.depthFileUri ? { depthFileUri: media.depthFileUri } : {}),
    ...(media?.mediaType ? { mediaType: media.mediaType } : {}),
    ...(media?.videoUri ? { videoUri: media.videoUri } : {}),
    ...(media?.videoFilePath ? { videoFilePath: media.videoFilePath } : {}),
    ...(media?.videoMeta ? { videoMeta: media.videoMeta } : {}),
    caption: caption ?? (media?.mediaType === "video" ? "Imported clip" : "Imported frame"),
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
        previewDataUrl: undefined,
        recipe: { ...recipe },
        parentRecipe: parentRecipe !== undefined ? parentRecipe : p.parentRecipe,
      };
    }),
  };
}

export function updatePhotoVideoMeta(
  state: AppStorageState,
  photoId: string,
  patch: Partial<VideoMediaMeta>,
): AppStorageState {
  return {
    ...state,
    photos: state.photos.map((p) => {
      if (p.id !== photoId || !p.videoMeta) return p;
      return {
        ...p,
        videoMeta: { ...p.videoMeta, ...patch },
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
  customLut?: { data: string; name?: string },
): AppStorageState {
  const entry: SavedLookPreset = {
    id: uid("look"),
    name: name.trim() || "Custom Look",
    recipe: {
      ...recipe,
      optics: recipe.optics ? { ...recipe.optics } : undefined,
      flashFired: undefined,
      autoTone: undefined,
    },
    ...(customLut ? { customLutData: customLut.data, customLutName: customLut.name } : {}),
    createdAt: new Date().toISOString(),
  };
  return { ...state, savedLooks: [entry, ...(state.savedLooks ?? [])].slice(0, 24) };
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
    rolls: state.rolls.map((roll) => {
      const nextFrameIds = roll.frameIds.filter((id) => !removed.has(id));
      if (roll.status === "completed" && nextFrameIds.length < roll.frameLimit) {
        return {
          ...roll,
          frameIds: nextFrameIds,
          status: roll.id === state.activeRollId ? "active" : "parked",
          completedAt: undefined,
        };
      }
      return { ...roll, frameIds: nextFrameIds };
    }),
  };
}

function stripUriQuery(uri: string): string {
  const q = uri.indexOf("?");
  return q >= 0 ? uri.slice(0, q) : uri;
}

function sanitizeNativePhotoId(raw: string): string {
  return raw.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 96);
}

export function extractNativePhotoRefs(photo: RollPhotoItem): string[] {
  const refs: string[] = [];
  const push = (val?: string) => {
    if (!val) return;
    const clean = stripUriQuery(val.trim());
    if (clean) refs.push(clean);
  };
  push(photo.masterFileUri);
  push(photo.photoFileUri);
  push(photo.maskFileUri);
  push(photo.rawFileUri);
  push(photo.depthFileUri);
  push(photo.livePhotoVideoUri);
  push(photo.livePhotoWebPath);
  if (photo.originalDataUrl?.startsWith("trouvaille-cam://media/photos/")) {
    push(photo.originalDataUrl);
  }
  if (photo.previewDataUrl?.startsWith("trouvaille-cam://media/photos/")) {
    push(photo.previewDataUrl);
  }
  if (photo.subjectMaskDataUrl?.startsWith("trouvaille-cam://media/photos/")) {
    push(photo.subjectMaskDataUrl);
  }
  const safePhotoId = sanitizeNativePhotoId(photo.id);
  if (safePhotoId) {
    refs.push(`trouvaille-cam://media/photos/${safePhotoId}-preview.jpg`);
    refs.push(`trouvaille-cam://media/photos/${safePhotoId}-mask.jpg`);
    refs.push(`trouvaille-cam://media/photos/${safePhotoId}-live.mov`);
    refs.push(`trouvaille-cam://media/photos/${safePhotoId}-rawdev.jpg`);
    refs.push(`trouvaille-cam://media/photos/${safePhotoId}-export-rawdev.jpg`);
    refs.push(`trouvaille-cam://media/photos/${safePhotoId}-depthdev.jpg`);
    refs.push(`trouvaille-cam://media/photos/${safePhotoId}-subjdepth.png`);
  }
  for (const uri of [
    photo.masterFileUri,
    photo.photoFileUri,
    photo.maskFileUri,
    photo.rawFileUri,
    photo.depthFileUri,
    photo.livePhotoVideoUri,
    photo.livePhotoWebPath,
  ]) {
    if (!uri) continue;
    const clean = stripUriQuery(uri);
    const m = clean.match(/\/photos\/([A-Za-z0-9_-]+)-(?:master\.[^/]+|raw\.dng|depth\.png|mask\.jpg|live\.mov|preview\.jpg)$/);
    if (m?.[1]) {
      refs.push(`trouvaille-cam://media/photos/${m[1]}-preview.jpg`);
      refs.push(`trouvaille-cam://media/photos/${m[1]}-mask.jpg`);
      refs.push(`trouvaille-cam://media/photos/${m[1]}-live.mov`);
      refs.push(`trouvaille-cam://media/photos/${m[1]}-rawdev.jpg`);
      refs.push(`trouvaille-cam://media/photos/${m[1]}-export-rawdev.jpg`);
      refs.push(`trouvaille-cam://media/photos/${m[1]}-depthdev.jpg`);
      refs.push(`trouvaille-cam://media/photos/${m[1]}-subjdepth.png`);
    }
  }
  return refs;
}

function extractPhotoBasename(uri: string): string | null {
  const clean = stripUriQuery(uri.trim());
  if (clean.startsWith("trouvaille-cam://media/photos/")) {
    const name = clean.slice("trouvaille-cam://media/photos/".length);
    return name && !name.includes("/") && !name.includes("..") ? name : null;
  }
  if (clean.startsWith("file://")) {
    let decoded = clean.slice("file://".length);
    try {
      decoded = decodeURIComponent(decoded);
    } catch {
      // keep raw path if malformed escape
    }
    const idx = decoded.lastIndexOf("/photos/");
    if (idx >= 0) {
      const name = decoded.slice(idx + "/photos/".length);
      return name && !name.includes("/") && !name.includes("..") ? name : null;
    }
  }
  return null;
}

export async function purgeOrphanedNativePhotoFiles(
  removed: readonly RollPhotoItem[],
  remainingState: AppStorageState,
): Promise<void> {
  const nonVideoRemoved = removed.filter((photo) => photo.mediaType !== "video");
  if (nonVideoRemoved.length === 0) return;

  const retainedRefs = new Set<string>();
  const retainedNames = new Set<string>();
  for (const photo of remainingState.photos) {
    if (photo.mediaType === "video") continue;
    for (const ref of extractNativePhotoRefs(photo)) {
      retainedRefs.add(ref);
      const name = extractPhotoBasename(ref);
      if (name) retainedNames.add(name);
    }
  }

  const candidateNames = new Set<string>();
  const fallbackAbsPaths = new Set<string>();
  for (const photo of nonVideoRemoved) {
    for (const ref of extractNativePhotoRefs(photo)) {
      if (retainedRefs.has(ref)) continue;
      const name = extractPhotoBasename(ref);
      if (name) {
        if (!retainedNames.has(name)) candidateNames.add(name);
        continue;
      }
      if (ref.startsWith("file://")) {
        let absPath = ref.slice("file://".length);
        try {
          absPath = decodeURIComponent(absPath);
        } catch {
          // keep raw path
        }
        if (absPath.includes("/photos/") && !absPath.includes("..")) {
          fallbackAbsPaths.add(absPath);
        }
      }
    }
  }

  for (const name of candidateNames) {
    try {
      await Filesystem.deleteFile({ path: `photos/${name}`, directory: Directory.Documents });
    } catch {
      // Best-effort cleanup; ignore missing files or non-native platforms.
    }
  }
  for (const absPath of fallbackAbsPaths) {
    try {
      await Filesystem.deleteFile({ path: absPath });
    } catch {
      // Best-effort cleanup.
    }
  }
}

const KNOWN_NATIVE_PHOTO_EXT = /\.(?:heic|jpe?g|png|dng|mov)$/i;

export async function sweepOrphanedNativePhotos(
  state: AppStorageState,
  protectedPhotos: readonly RollPhotoItem[] = [],
): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    const dir = await Filesystem.readdir({ path: "photos", directory: Directory.Documents });
    if (!dir?.files?.length) return;
    const retainedNames = new Set<string>();
    for (const photo of [...state.photos, ...protectedPhotos]) {
      for (const ref of extractNativePhotoRefs(photo)) {
        const name = extractPhotoBasename(ref);
        if (name) retainedNames.add(name);
      }
    }
    const cutoffMs = Date.now() - 120_000;
    for (const entry of dir.files) {
      const name = typeof entry === "string" ? entry : entry.name;
      if (!name || name.includes("/") || name.includes("..") || !KNOWN_NATIVE_PHOTO_EXT.test(name)) continue;
      if (retainedNames.has(name)) continue;
      const mtime = typeof entry === "object" && typeof entry.mtime === "number" ? entry.mtime : undefined;
      if (mtime !== undefined && mtime > cutoffMs) continue;
      await Filesystem.deleteFile({ path: `photos/${name}`, directory: Directory.Documents }).catch(() => undefined);
    }
  } catch {
    // Best-effort startup orphan sweep.
  }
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
  const clonedGrade = cloneColorGrade(recipe);
  const template: RecipeValues = {
    ...recipe,
    optics: recipe.optics ? { ...recipe.optics } : undefined,
    splitTone: clonedGrade.splitTone,
    hsl: clonedGrade.hsl,
    curve: clonedGrade.curve,
    crop: undefined, // Keep each photo's own crop/straighten untouched during batch paste
    autoTone: undefined,
  };
  return {
    ...state,
    photos: state.photos.map((photo) =>
      targets.has(photo.id)
        ? {
            ...photo,
            previewDataUrl: undefined,
            recipe: {
              ...template,
              crop: photo.recipe.crop,
              flashFired: photo.flashFired ?? photo.recipe.flashFired,
              autoTone: photo.autoTone ?? photo.recipe.autoTone,
            },
          }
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

export function setFinderStylePreference(
  state: AppStorageState,
  finderStyle: FinderStyle,
): AppStorageState {
  return { ...state, finderStyle };
}

export function setHistogramPreference(
  state: AppStorageState,
  histogramEnabled: boolean,
): AppStorageState {
  return { ...state, histogramEnabled };
}

export function setZebraPreference(
  state: AppStorageState,
  zebraEnabled: boolean,
): AppStorageState {
  return { ...state, zebraEnabled };
}

export function setColophonPreference(
  state: AppStorageState,
  colophonEnabled: boolean,
): AppStorageState {
  return { ...state, colophonEnabled };
}

export function setPuristRollModePreference(
  state: AppStorageState,
  puristRollMode: boolean,
): AppStorageState {
  return { ...state, puristRollMode };
}

export function setAutoSaveToPhotosPreference(
  state: AppStorageState,
  autoSaveToPhotos: boolean,
): AppStorageState {
  return { ...state, autoSaveToPhotos };
}

export function setHdrFilmPreference(
  state: AppStorageState,
  hdrFilm: boolean,
): AppStorageState {
  return { ...state, hdrFilm };
}

export function setWideColorPreference(
  state: AppStorageState,
  wideColor: boolean,
): AppStorageState {
  return { ...state, wideColor };
}

export function setExportFormatPreference(
  state: AppStorageState,
  exportFormat: ExportFormat,
): AppStorageState {
  return { ...state, exportFormat };
}

export function attachPhotoMaskAndMetadata(
  state: AppStorageState,
  photoId: string,
  patch: {
    subjectMaskDataUrl?: string;
    maskFileUri?: string;
    previewDataUrl?: string;
    autoTone?: RollPhotoItem["autoTone"];
    livePhotoVideoUri?: string;
    livePhotoWebPath?: string;
  },
): AppStorageState {
  return {
    ...state,
    photos: state.photos.map((photo) => {
      if (photo.id !== photoId) return photo;
      const nextMask = patch.subjectMaskDataUrl ?? (patch.maskFileUri ? resolveRollFileUri(patch.maskFileUri) : photo.subjectMaskDataUrl);
      return {
        ...photo,
        ...(nextMask ? { subjectMaskDataUrl: nextMask } : {}),
        ...(patch.maskFileUri ? { maskFileUri: patch.maskFileUri } : {}),
        ...(patch.previewDataUrl ? { previewDataUrl: patch.previewDataUrl } : {}),
        ...(patch.livePhotoVideoUri ? { livePhotoVideoUri: patch.livePhotoVideoUri } : {}),
        ...(patch.livePhotoWebPath ? { livePhotoWebPath: patch.livePhotoWebPath } : {}),
        ...(patch.autoTone ? { autoTone: patch.autoTone, recipe: { ...photo.recipe, autoTone: patch.autoTone } } : {}),
      };
    }),
  };
}
