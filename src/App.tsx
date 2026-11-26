import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { App as CapacitorApp } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import type {
  AppStorageState,
  CameraFramePreset,
  ComposeDraft,
  ComposeLayout,
  ComposedPosterItem,
  CreatorProfile,
  FilmStockId,
  LineageRef,
  RecipeValues,
  RollPhotoItem,
  ScreenId,
  SharedRecipeRecord,
} from "@/types";
import {
  addComposedPoster,
  addSavedLook,
  addStudioRollPhotos,
  addSharedRecipe,
  deleteComposedPosters,
  deleteRollPhotos,
  deleteSavedLook,
  applyRecipeToPhotos,
  captureFrameToActiveRoll,
  clearLocalCreatorSession,
  closeRollEarly,
  confirmSwitchRollStock,
  createInitialAppState,
  createRemixedPhotoSession,
  getActiveRoll,
  getRollFrames,
  importPhotoToRoll,
  INITIAL_SHARED_RECIPES,
  loadAppState,
  saveAppState,
  setCreatorProfile,
  setDualPresetPreference,
  setExportQualityPreference,
  setHapticsPreference,
  setMirrorPreference,
  setPreserveCameraSettingsPreference,
  setSavedCameraPrefs,
  setShowFocalTagPreference,
  setSoundPreference,
  setThemePreference,
  switchRollStock,
  togglePinnedStock,
  updatePhotoRecipe,
} from "@/lib/rollStorage";
import { fetchSharedRecipeBySlug, getSupabaseClient, signOutCreator } from "@/lib/supabase";
import { getProStatus } from "@/lib/proBilling";
import { ProSheet } from "./components/ProSheet";
import { RECIPE_SAMPLE_IMAGE, STUDIO_FRAME_TITLE } from "@/lib/samplePhotos";
import { createFramePreviewPhotos, getCameraFramePreset } from "@/lib/framePresets";
import { createDefaultRecipe } from "@/lib/filmStocks";
import { trimLookLayersToSingle, type CameraLookLayer } from "@/lib/cameraLooks";
import { playFilmAdvance, setCameraSoundEnabled } from "@/lib/soundEffects";
import { setHapticsEnabled } from "@/lib/haptics";
import { CaptureScreen } from "./components/CaptureScreen";
import { RollScreen } from "./components/RollScreen";
import { TemplatesScreen, type TemplateLaunchOptions } from "./components/TemplatesScreen";
import { DevelopScreen } from "./components/DevelopScreen";
import { ComposeScreen } from "./components/ComposeScreen";
import { ShareScreen } from "./components/ShareScreen";
import { RecipeScreen } from "./components/RecipeScreen";
import { ProfileScreen } from "./components/ProfileScreen";
import { BottomTabBar, type PrimaryTab } from "./components/BottomTabBar";
import { ContactSheetModal } from "./components/ContactSheetModal";
import { AuthSheetModal } from "./components/AuthSheetModal";

function extractSlugFromUrl(urlStr: string): string | null {
  try {
    const url = new URL(urlStr, "https://trouvaille.app");
    const q = url.searchParams.get("r") || url.searchParams.get("recipe");
    if (q) return q;
    const match = url.pathname.match(/\/r\/([a-z0-9-]+)/i);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

export default function App() {
  const [state, setState] = useState<AppStorageState>(createInitialAppState);
  const [libraryReady, setLibraryReady] = useState(false);
  const latestState = useRef(state);
  const writeTail = useRef(Promise.resolve());
  const saveTimer = useRef<number>(undefined);
  const [screen, setScreen] = useState<ScreenId>("capture");
  const [previousTab, setPreviousTab] = useState<PrimaryTab>("capture");
  const [activePhotoId, setActivePhotoId] = useState(() => state.photos[0]?.id ?? "");
  const [studioPhoto, setStudioPhoto] = useState<RollPhotoItem>();
  const [resumeCamera, setResumeCamera] = useState(false);
  const [captureLooks, setCaptureLooks] = useState<CameraLookLayer[]>([{ kind: "stock" }]);
  const [frameSession, setFrameSession] = useState<{ preset?: CameraFramePreset; photoIds: string[] }>({ photoIds: [] });
  const [draftSamplePhotos, setDraftSamplePhotos] = useState<RollPhotoItem[]>([]);
  const [draft, setDraft] = useState<ComposeDraft>();
  const draftSession = useRef<string>(undefined);
  const draftAnchor = useRef<string>(undefined);
  const [composeFrom, setComposeFrom] = useState<ScreenId>("develop");
  const [developFrom, setDevelopFrom] = useState<ScreenId>("capture");
  const [recipeFrom, setRecipeFrom] = useState<PrimaryTab | "share">("capture");
  const [notice, setNotice] = useState("");
  const [copiedRecipe, setCopiedRecipe] = useState<RecipeValues>();
  const [undoToast, setUndoToast] = useState<{ message: string; snapshot: AppStorageState }>();
  const undoTimer = useRef<number>(undefined);
  const recipeRequest = useRef(0);
  const [sharePiece, setSharePiece] = useState<ComposedPosterItem | null>(null);
  const [activeRecipe, setActiveRecipe] = useState<SharedRecipeRecord | null>(
    null,
  );
  const [contactSheetRollId, setContactSheetRollId] = useState<string | null>(
    null,
  );
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [proOpen, setProOpen] = useState(false);
  const [sessionOwnerId, setSessionOwnerId] = useState<string | null>(null);
  const [proStatus, setProStatus] = useState<{ ownerId: string; active: boolean }>();
  useEffect(() => {
    const client = getSupabaseClient();
    const listener = client?.auth.onAuthStateChange((_event, session) => setSessionOwnerId(session?.user.id ?? null));
    return () => listener?.data.subscription.unsubscribe();
  }, []);
  const pendingAuthCallbackRef = useRef<
    ((profile: CreatorProfile) => void) | null
  >(null);

  const [systemIsDark, setSystemIsDark] = useState<boolean>(() => {
    if (typeof window === "undefined" || !window.matchMedia) return true;
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  });

  useEffect(() => {
    let cancelled = false;
    void loadAppState().then((loaded) => {
      if (cancelled) return;
      latestState.current = loaded;
      setState(loaded);
      setActivePhotoId((prev) => prev || loaded.photos[0]?.id || "");
      setLibraryReady(true);
    });
    return () => { cancelled = true; };
  }, []);

  const enqueueSave = useCallback((snapshot: AppStorageState, force = false) => {
    const write = writeTail.current.catch(() => undefined).then(() => {
      if (force || snapshot === latestState.current) return saveAppState(snapshot);
    });
    writeTail.current = write;
    void write.catch(() => setNotice("Couldn’t save changes to this device."));
    return write;
  }, []);

  const updateState = (apply: (snapshot: AppStorageState) => AppStorageState, flush = false) => {
    const next = apply(latestState.current);
    latestState.current = next;
    setState(next);
    window.clearTimeout(saveTimer.current);
    if (flush) {
      saveTimer.current = undefined;
      return enqueueSave(next, true);
    }
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = undefined;
      void enqueueSave(latestState.current);
    }, 220);
    return Promise.resolve();
  };

  useEffect(() => {
    const flushPending = () => {
      if (document.visibilityState === "hidden" && saveTimer.current !== undefined) {
        window.clearTimeout(saveTimer.current);
        saveTimer.current = undefined;
        void enqueueSave(latestState.current, true);
      }
    };
    document.addEventListener("visibilitychange", flushPending);
    return () => {
      document.removeEventListener("visibilitychange", flushPending);
      if (saveTimer.current !== undefined) {
        window.clearTimeout(saveTimer.current);
        saveTimer.current = undefined;
        void enqueueSave(latestState.current, true);
      }
    };
  }, [enqueueSave]);

  // Apply system & user theme preference
  useEffect(() => {
    const root = document.documentElement;
    if (state.theme === "system") {
      delete root.dataset.theme;
    } else {
      root.dataset.theme = state.theme;
    }

    if (!window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => setSystemIsDark(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, [state.theme]);

  const effectiveIsDark =
    state.theme === "dark" || (state.theme === "system" && systemIsDark);
  const ownerId = state.profile?.isSignedIn && state.profile.authProvider !== "local" && state.profile.id === sessionOwnerId
    ? sessionOwnerId : null;
  const hasPro = Boolean(ownerId && proStatus?.ownerId === ownerId && proStatus.active);
  const dualPreset = hasPro && Boolean(state.dualPreset);
  const exportQuality = hasPro && state.exportQuality === "high" ? "high" : "standard";
  const website = "https://trouvaille-web.trouvaillee-app.workers.dev";
  const privacyUrl = import.meta.env.VITE_PRIVACY_POLICY_URL?.startsWith("https://")
    ? import.meta.env.VITE_PRIVACY_POLICY_URL : `${website}/privacy`;
  useEffect(() => {
    setProStatus(undefined);
    if (!ownerId) return;
    let live = true;
    const refresh = () => void getProStatus(ownerId).then((active) => {
      if (live) setProStatus({ ownerId, active });
    }).catch(() => undefined);
    refresh();
    const onVisible = () => { if (document.visibilityState === "visible") refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { live = false; document.removeEventListener("visibilitychange", onVisible); };
  }, [ownerId]);
  useEffect(() => {
    if (!dualPreset) setCaptureLooks((current) => current.length > 1 ? trimLookLayersToSingle(current) : current);
  }, [dualPreset]);
  const soundEnabled = state.soundEnabled !== false;
  const hapticsEnabled = state.hapticsEnabled !== false;
  const showFocalTag = state.showFocalTag !== false;
  const preserveCameraSettings = Boolean(state.preserveCameraSettings);

  useEffect(() => {
    setCameraSoundEnabled(soundEnabled);
  }, [soundEnabled]);

  useEffect(() => {
    setHapticsEnabled(hapticsEnabled);
  }, [hapticsEnabled]);

  const handleToggleDualPreset = (enabled: boolean) => {
    if (enabled && !hasPro) { setProOpen(true); return; }
    void updateState((prev) => setDualPresetPreference(prev, enabled));
    if (!enabled) setCaptureLooks((current) => trimLookLayersToSingle(current));
  };

  const showUndoToast = (message: string, snapshot: AppStorageState) => {
    window.clearTimeout(undoTimer.current);
    setUndoToast({ message, snapshot });
    undoTimer.current = window.setTimeout(() => setUndoToast(undefined), 5200);
  };

  const frameSessionPhotos = useMemo(() => {
    const byId = new Map(state.photos.map((photo) => [photo.id, photo]));
    return frameSession.photoIds
      .map((id) => byId.get(id))
      .filter((photo): photo is RollPhotoItem => Boolean(photo));
  }, [state.photos, frameSession.photoIds]);

  const openRecipeSlug = useCallback(
    async (slug: string, from?: PrimaryTab) => {
      const request = ++recipeRequest.current;
      const found = await fetchSharedRecipeBySlug(slug, latestState.current.sharedRecipes).catch(() => null);
      if (request !== recipeRequest.current) return;
      if (found) {
        setNotice("");
        if (from) setRecipeFrom(from);
        setActiveRecipe(found);
        setScreen("recipe");
      } else {
        setNotice("This recipe link is unavailable.");
      }
    },
    [],
  );

  // Initial URL query/path check + Capacitor Universal Links
  useEffect(() => {
    if (!libraryReady) return;
    if (typeof window !== "undefined") {
      const slug = extractSlugFromUrl(window.location.href);
      if (slug) {
        void openRecipeSlug(slug, "capture");
      }
    }

    const listener = CapacitorApp.addListener("appUrlOpen", (event) => {
      const slug = extractSlugFromUrl(event.url);
      if (slug) void openRecipeSlug(slug, "capture");
    });
    if (Capacitor.isNativePlatform()) {
      void CapacitorApp.getLaunchUrl().then((launch) => {
        const slug = launch?.url && extractSlugFromUrl(launch.url);
        if (slug) void openRecipeSlug(slug, "capture");
      }).catch(() => undefined);
    }

    return () => {
      void listener.then((handle) => handle.remove()).catch(() => undefined);
    };
  }, [libraryReady, openRecipeSlug]);

  const activeRoll = useMemo(() => getActiveRoll(state), [state]);
  const parkedRolls = useMemo(
    () => state.rolls.filter((r) => r.status === "parked"),
    [state.rolls],
  );

  const activePhoto = useMemo(
    () => studioPhoto?.id === activePhotoId ? studioPhoto : state.photos.find((p) => p.id === activePhotoId),
    [state.photos, activePhotoId, studioPhoto],
  );

  const composeSources = useMemo(() => {
    const byId = new Map(state.photos.map((p) => [p.id, p]));
    if (studioPhoto) byId.set(studioPhoto.id, studioPhoto);
    for (const photo of draftSamplePhotos) byId.set(photo.id, photo);
    return byId;
  }, [state.photos, studioPhoto, draftSamplePhotos]);
  const composePhotos = useMemo(() => {
    return (draft?.photoIds ?? [])
      .map((id) => composeSources.get(id))
      .filter((p): p is RollPhotoItem => Boolean(p));
  }, [composeSources, draft?.photoIds]);

  const contactSheetRoll = useMemo(
    () =>
      state.rolls.find((r) => r.id === contactSheetRollId) ?? activeRoll,
    [state.rolls, contactSheetRollId, activeRoll],
  );

  const contactSheetFrames = useMemo(
    () => getRollFrames(state, contactSheetRoll.id),
    [state, contactSheetRoll.id],
  );

  const ownRecipes = useMemo(() => {
    if (!state.profile) return [];
    return state.sharedRecipes.filter(
      (r) =>
        r.authorId === state.profile?.id ||
        r.authorHandle === state.profile?.handle,
    );
  }, [state.sharedRecipes, state.profile]);

  // Handlers
  const handleSelectPrimaryTab = (tab: PrimaryTab) => {
    setPreviousTab(tab);
    setScreen(tab);
  };

  const handleCaptureFrame = (originalDataUrl: string, recipe: RecipeValues) => {
    const snapshot = latestState.current;
    const roll = getActiveRoll(snapshot);
    if (roll.frameIds.length >= roll.frameLimit) return;
    const res = captureFrameToActiveRoll(snapshot, originalDataUrl, recipe);
    void updateState(() => res.nextState);
    setActivePhotoId(res.photo.id);
    const preset = frameSession.preset && getCameraFramePreset(frameSession.preset);
    if (preset) {
      const available = new Map(res.nextState.photos.map((photo) => [photo.id, photo]));
      const photoIds = [...frameSession.photoIds.filter((id) => available.has(id)), res.photo.id];
      if (photoIds.length >= preset.count) {
        const frames = photoIds.map((id) => available.get(id)!);
        setFrameSession({ preset: preset.id, photoIds: [] });
        return () => handleCreatePieceFromPhotos(preset.id, frames);
      }
      setFrameSession({ preset: preset.id, photoIds });
    }
    if (res.rollCompleted) {
      playFilmAdvance();
      setContactSheetRollId(res.photo.rollId ?? activeRoll.id);
    }
  };

  const handleImportPhoto = (
    originalDataUrl: string,
    stock: FilmStockId = activeRoll.stock,
    recipe?: RecipeValues,
  ) => {
    const res = importPhotoToRoll(latestState.current, originalDataUrl, stock, recipe);
    void updateState(() => res.nextState);
    setActivePhotoId(res.photo.id);
    setDevelopFrom(previousTab);
    setScreen("develop");
  };

  const handleRequestSwitchStock = (targetStock: FilmStockId) => {
    const res = switchRollStock(latestState.current, targetStock);
    if (!res.requiresConfirm) {
      void updateState(() => res.nextState);
    }
    return {
      requiresConfirm: res.requiresConfirm,
      activeFrameCount: res.activeFrameCount,
      parkedMatchFrameCount: res.parkedMatchFrameCount,
    };
  };

  const handleConfirmSwitchStock = (targetStock: FilmStockId) => {
    void updateState((prev) => confirmSwitchRollStock(prev, targetStock));
  };

  const handleOpenPhotoInDevelop = (photoId: string) => {
    setActivePhotoId(photoId);
    setContactSheetRollId(null);
    setDevelopFrom(previousTab);
    setScreen("develop");
  };

  const handleOpenStudioPhoto = (photo: RollPhotoItem) => {
    setStudioPhoto(photo);
    handleOpenPhotoInDevelop(photo.id);
  };

  const handleTryStudio = (recipe: RecipeValues) => {
    handleOpenStudioPhoto({
      id: `studio-frame-${Date.now()}`,
      originalDataUrl: RECIPE_SAMPLE_IMAGE,
      caption: STUDIO_FRAME_TITLE,
      source: "import",
      createdAt: new Date().toISOString(),
      recipe,
    });
  };

  const handleUpdateActiveRecipe = (recipe: RecipeValues) => {
    if (!activePhoto) return;
    if (activePhoto.id === studioPhoto?.id) setStudioPhoto({ ...studioPhoto, recipe });
    else void updateState((prev) => updatePhotoRecipe(prev, activePhoto.id, recipe));
  };

  const handleCreatePieceFromPhotos = (
    layout: ComposeLayout,
    photos: RollPhotoItem[],
    sample = false,
    overrides?: Pick<Partial<ComposeDraft>, "title" | "subtitle" | "paperTone" | "stockOverride">,
  ) => {
    if (photos.length === 0) return;
    setContactSheetRollId(null);
    if (screen === "develop" && composeFrom === "develop" && draft && draftAnchor.current === photos[0].id && !overrides) {
      setScreen("compose");
      return;
    }
    setComposeFrom(screen);
    const preset = getCameraFramePreset(layout);
    const id = `piece_${crypto.randomUUID?.() ?? Date.now().toString(36)}`;
    draftSession.current = id;
    draftAnchor.current = photos[0].id;
    setDraftSamplePhotos(sample ? photos : []);
    setDraft({
      id,
      title: overrides?.title ?? (sample ? preset?.title : undefined) ?? (photos[0].id === studioPhoto?.id ? studioPhoto.caption ?? "" : ""),
      subtitle: overrides?.subtitle ?? (sample ? preset?.subtitle : undefined),
      showCredits: !preset,
      layout,
      aspect: preset?.aspect ?? "4:5",
      titleFont: "instrument-italic",
      paperTone: overrides?.paperTone ?? preset?.defaultTone,
      stockOverride: overrides?.stockOverride,
      photoIds: photos.map((photo) => photo.id),
    });
    setSharePiece(null);
    setScreen("compose");
  };

  const handleUseTemplate = (options: TemplateLaunchOptions) => {
    const preset = getCameraFramePreset(options.preset);
    if (!preset) return;
    const baseRecipe = state.photos[0]?.recipe ?? createDefaultRecipe(activeRoll.stock, false);
    const chosen = options.useSamples
      ? createFramePreviewPhotos(options.preset, baseRecipe)
      : options.photoIds
        ? options.photoIds.map((id) => composeSources.get(id)).filter((photo): photo is RollPhotoItem => Boolean(photo))
        : state.photos.slice(0, preset.count);
    handleCreatePieceFromPhotos(options.preset, chosen, options.useSamples, {
      title: options.title,
      subtitle: options.subtitle,
      paperTone: options.paperTone,
      stockOverride: options.stockOverride,
    });
  };

  const addDraftPhoto = (photoId: string) => {
    setDraft((current) => {
      if (!current || current.photoIds.includes(photoId)) return current;
      const photoIds = [...current.photoIds];
      const missingIndex = photoIds.findIndex((id) =>
        !composeSources.has(id) && !latestState.current.photos.some((photo) => photo.id === id),
      );
      if (missingIndex === -1) photoIds.push(photoId);
      else photoIds[missingIndex] = photoId;
      return { ...current, photoIds };
    });
  };

  const swapDraftPhotos = (fromIndex: number, toIndex: number) => {
    setDraft((current) => {
      if (!current) return current;
      if (fromIndex < 0 || toIndex < 0 || fromIndex >= current.photoIds.length || toIndex >= current.photoIds.length) return current;
      const next = [...current.photoIds];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return { ...current, photoIds: next };
    });
  };

  const importDraftPhoto = (expectedDraftId: string, dataUrl: string) => {
    if (draftSession.current !== expectedDraftId) return;
    const input = importPhotoToRoll(latestState.current, dataUrl, composePhotos[0]?.recipe.stock ?? activeRoll.stock);
    void updateState(() => input.nextState);
    addDraftPhoto(input.photo.id);
  };

  const linkPublishedRecipe = (piece: ComposedPosterItem) => {
    if (piece.layout !== "poster") return piece;
    const saved = latestState.current.posters.find((item) => item.id === piece.id);
    const corresponding = [sharePiece, saved].find((item) =>
      item?.id === piece.id && item.publishedRecipeId &&
      JSON.stringify(item.recipe) === JSON.stringify(piece.recipe) &&
      item.parentRecipe?.recipeId === piece.parentRecipe?.recipeId,
    );
    return { ...piece, publishedRecipeId: corresponding?.publishedRecipeId };
  };

  const finalizePiece = (piece: ComposedPosterItem) => {
    const samples = [...draftSamplePhotos, ...(studioPhoto ? [studioPhoto] : [])];
    const sampleSources = samples.filter((photo) => piece.photoIds.includes(photo.id));
    return linkPublishedRecipe({ ...piece, sampleSources: sampleSources.length ? sampleSources : undefined });
  };

  const handleSavePiece = async (piece: ComposedPosterItem) => {
    const linked = finalizePiece(piece);
    await updateState((prev) => addComposedPoster(prev, linked), true);
    setSharePiece((current) => current?.id === linked.id ? linked : current);
  };

  const handleContinueToShare = (piece: ComposedPosterItem) => {
    const linked = finalizePiece(piece);
    setSharePiece((current) => current?.id === piece.id &&
      current.renderedDataUrl === piece.renderedDataUrl &&
      current.layout === piece.layout &&
      JSON.stringify(current.recipe) === JSON.stringify(piece.recipe) ? current : linked);
    setScreen("share");
  };

  const handleTryOnExistingPhoto = (
    photoId: string,
    recipe: SharedRecipeRecord,
  ) => {
    void updateState((prev) => createRemixedPhotoSession(prev, recipe, photoId));
    setActivePhotoId(photoId);
    setDevelopFrom("recipe");
    setScreen("develop");
  };

  const handleTryOnImportedPhoto = (
    dataUrl: string,
    recipe: SharedRecipeRecord,
  ) => {
    const lineage: LineageRef = {
      recipeId: recipe.id,
      slug: recipe.slug,
      title: recipe.title,
      authorHandle: recipe.authorHandle,
      stock: recipe.values.stock,
    };
    const res = importPhotoToRoll(
      latestState.current,
      dataUrl,
      recipe.values.stock,
      recipe.values,
      lineage,
    );
    void updateState(() => res.nextState);
    setActivePhotoId(res.photo.id);
    setDevelopFrom("recipe");
    setScreen("develop");
  };

  const handleAuthenticated = (profile: CreatorProfile) => {
    void updateState((prev) => setCreatorProfile(prev, profile));
    const cb = pendingAuthCallbackRef.current;
    pendingAuthCallbackRef.current = null;
    if (cb) cb(profile);
  };

  const showPrimaryTabBar = screen === "roll" || screen === "templates" || screen === "profile";

  const tabBarVariant = effectiveIsDark ? "dark" : "light";

  if (!libraryReady) {
    return <main className="app-shell screen-dark-locked grid place-content-center" aria-busy="true"><h1 className="capture-wordmark">Trouvaille</h1></main>;
  }

  return (
    <div className="app-shell">
      {screen === "capture" && (
        <CaptureScreen
          activeRoll={activeRoll}
          lastPhoto={state.photos[0]}
          resumeCamera={resumeCamera}
          onCameraConnected={setResumeCamera}
          onCaptureFrame={handleCaptureFrame}
          framePreset={frameSession.preset}
          capturedForPreset={frameSession.photoIds.length}
          capturedSlotPhotos={frameSessionPhotos}
          onRetakeFrameSlot={(index) => setFrameSession((current) => ({
            ...current,
            photoIds: current.photoIds.filter((_, i) => i !== index),
          }))}
          looks={captureLooks}
          onChangeLooks={(looks) => setCaptureLooks(hasPro ? looks : trimLookLayersToSingle(looks))}
          dualPreset={dualPreset}
          hasPro={hasPro}
          onToggleDualPreset={handleToggleDualPreset}
          soundEnabled={soundEnabled}
          onToggleSound={(val) => void updateState((prev) => setSoundPreference(prev, val))}
          hapticsEnabled={hapticsEnabled}
          onToggleHaptics={(val) => void updateState((prev) => setHapticsPreference(prev, val))}
          showFocalTag={showFocalTag}
          onToggleShowFocalTag={(val) => void updateState((prev) => setShowFocalTagPreference(prev, val))}
          highResExport={exportQuality === "high"}
          onToggleHighResExport={(enabled) => {
            if (enabled && !hasPro) { setProOpen(true); return; }
            void updateState((prev) => setExportQualityPreference(prev, enabled ? "high" : "standard"));
          }}
          mirrorCamera={Boolean(state.mirrorCamera)}
          preserveCameraSettings={preserveCameraSettings}
          onTogglePreserveCameraSettings={(val) => void updateState((prev) => setPreserveCameraSettingsPreference(prev, val))}
          savedCameraPrefs={state.savedCameraPrefs}
          onChangeSavedCameraPrefs={(prefs) => void updateState((prev) => setSavedCameraPrefs(prev, prefs))}
          cameraDateStamp={state.cameraDateStamp}
          onChangeDateStamp={(changes) => void updateState((prev) => ({
            ...prev,
            cameraDateStamp: { dateStamp: true, ...prev.cameraDateStamp, ...changes },
          }))}
          onToggleMirror={(val) => void updateState((prev) => setMirrorPreference(prev, val))}
          savedLooks={state.savedLooks ?? []}
          pinnedStocks={state.pinnedStocks ?? []}
          onTogglePinStock={(id) => void updateState((prev) => togglePinnedStock(prev, id))}
          onSaveLook={(name, recipe) => void updateState((prev) => addSavedLook(prev, name, recipe))}
          onDeleteSavedLook={(id) => void updateState((prev) => deleteSavedLook(prev, id))}
          onChangeFramePreset={(preset) => setFrameSession((current) => current.preset === preset ? current : { preset, photoIds: [] })}
          onPreviewFramePreset={(preset, recipe) => handleCreatePieceFromPhotos(preset, createFramePreviewPhotos(preset, recipe), true)}
          onTryStudio={handleTryStudio}
          onImportPhoto={handleImportPhoto}
          onRequestSwitchStock={handleRequestSwitchStock}
          onConfirmSwitchStock={handleConfirmSwitchStock}
          onOpenContactSheet={() => setContactSheetRollId(activeRoll.id)}
          onOpenRoll={() => handleSelectPrimaryTab("roll")}
          onOpenTemplates={() => handleSelectPrimaryTab("templates")}
        />
      )}

      {screen === "roll" && (
        <RollScreen
          photos={state.photos}
          posters={state.posters}
          dark={effectiveIsDark}
          activeRoll={activeRoll}
          parkedRolls={parkedRolls}
          onSelectPhoto={handleOpenPhotoInDevelop}
          onComposeSelected={handleCreatePieceFromPhotos}
          onImportPhotos={(urls, openSingle) => {
            if (openSingle && urls.length === 1) handleImportPhoto(urls[0], activeRoll.stock);
            else if (urls.length) {
              return updateState((current) => urls.reduceRight(
                (next, url) => importPhotoToRoll(next, url, activeRoll.stock).nextState, current,
              ), true);
            }
          }}
          onLoadSamplePhotos={() => void updateState(addStudioRollPhotos)}
          onOpenContactSheet={() => setContactSheetRollId(activeRoll.id)}
          onResumeParkedRoll={(stock) =>
            void updateState((prev) => confirmSwitchRollStock(prev, stock))
          }
          onGoToCapture={() => handleSelectPrimaryTab("capture")}
          onOpenPiece={(piece) => {
            setSharePiece(piece);
            draftSession.current = undefined;
            setDraft(undefined);
            setDraftSamplePhotos([]);
            setScreen("share");
          }}
          copiedRecipe={copiedRecipe}
          onCopyRecipe={(rec) => {
            setCopiedRecipe(rec);
            setNotice("Look copied — select photos in Roll to paste.");
          }}
          onPasteRecipe={(photoIds) => {
            if (!copiedRecipe) return;
            const snap = latestState.current;
            void updateState((prev) => applyRecipeToPhotos(prev, photoIds, copiedRecipe), true);
            showUndoToast(`Applied look to ${photoIds.length} ${photoIds.length === 1 ? "photo" : "photos"}`, snap);
          }}
          onDeletePhotos={(photoIds) => {
            const snap = latestState.current;
            void updateState((prev) => deleteRollPhotos(prev, photoIds), true);
            setFrameSession((cur) => ({
              ...cur,
              photoIds: cur.photoIds.filter((id) => !photoIds.includes(id)),
            }));
            showUndoToast(`Deleted ${photoIds.length} ${photoIds.length === 1 ? "photo" : "photos"}`, snap);
          }}
          onDeletePieces={(pieceIds) => {
            const snap = latestState.current;
            void updateState((prev) => deleteComposedPosters(prev, pieceIds), true);
            showUndoToast(`Deleted ${pieceIds.length} ${pieceIds.length === 1 ? "piece" : "pieces"}`, snap);
          }}
        />
      )}

      {screen === "templates" && (
        <TemplatesScreen
          rollPhotos={state.photos}
          dark={effectiveIsDark}
          onUseTemplate={handleUseTemplate}
          onShootWithFrame={(preset) => {
            setFrameSession({ preset, photoIds: [] });
            handleSelectPrimaryTab("capture");
          }}
        />
      )}

      {screen === "develop" && activePhoto && (
        <DevelopScreen
          photo={activePhoto}
          dualPreset={dualPreset}
          canExportFullResolution={hasPro}
          savedLooks={state.savedLooks ?? []}
          onSaveLook={(name, recipe) => void updateState((prev) => addSavedLook(prev, name, recipe), true)}
          onOpenPro={() => setProOpen(true)}
          onCopyRecipe={(rec) => {
            setCopiedRecipe(rec);
            setNotice("Look copied — paste onto multiple photos in Roll.");
          }}
          onUpdateRecipe={handleUpdateActiveRecipe}
          onBack={() => setScreen(developFrom)}
          onCompose={() =>
            handleCreatePieceFromPhotos("poster", [activePhoto])
          }
        />
      )}

      {screen === "compose" && draft && (
        <ComposeScreen
          draft={draft}
          photos={composePhotos}
          savedPreview={composeFrom === "share" ? sharePiece?.renderedDataUrl : undefined}
          rollPhotos={state.photos}
          highResExport={exportQuality === "high"}
          onDraftChange={(changes) => setDraft((current) => current && { ...current, ...changes })}
          onAddPhoto={addDraftPhoto}
          onRemovePhoto={(photoId) => setDraft((current) => current && { ...current, photoIds: current.photoIds.filter((id) => id !== photoId) })}
          onSwapPhotos={swapDraftPhotos}
          onImportPhoto={(url) => importDraftPhoto(draft.id, url)}
          onBack={() => {
            if (composeFrom === "share") {
              draftSession.current = undefined;
              setDraft(undefined);
            }
            setScreen(composeFrom);
          }}
          onSavePiece={handleSavePiece}
          onContinueToShare={handleContinueToShare}
        />
      )}

      {sharePiece && (
        <div className="h-full" hidden={screen !== "share"}>
          <ShareScreen
            key={sharePiece.createdAt}
            piece={sharePiece}
            published={state.sharedRecipes.find((recipe) => recipe.id === sharePiece.publishedRecipeId)}
            profile={state.profile}
            onBack={() => setScreen(draft && composeFrom !== "share" ? "compose" : "roll")}
            onEditInCompose={() => {
              if (draft?.id === sharePiece.id) {
                setScreen("compose");
                return;
              }
              draftSession.current = sharePiece.id;
              draftAnchor.current = sharePiece.photoIds[0];
              setDraftSamplePhotos(sharePiece.sampleSources ?? []);
              setDraft({
                id: sharePiece.id,
                title: sharePiece.title,
                subtitle: sharePiece.subtitle,
                layout: sharePiece.layout,
                aspect: sharePiece.aspect,
                titleFont: sharePiece.titleFont,
                paperTone: sharePiece.paperTone,
                showCredits: sharePiece.showCredits,
                stockOverride: sharePiece.stockOverride,
                photoOffsets: sharePiece.photoOffsets,
                photoIds: sharePiece.photoIds,
              });
              setComposeFrom("share");
              setScreen("compose");
            }}
            onRequestAuth={(cb) => {
              pendingAuthCallbackRef.current = cb;
              setAuthModalOpen(true);
            }}
            onRecipePublished={(record) => {
              setSharePiece((current) => current?.createdAt === sharePiece.createdAt && current.id === sharePiece.id
                ? { ...current, publishedRecipeId: record.id }
                : current);
              void updateState((prev) => ({
                ...addSharedRecipe(prev, record),
                posters: prev.posters.map((poster) => poster.id === sharePiece.id &&
                  poster.layout === "poster" &&
                  JSON.stringify(poster.recipe) === JSON.stringify(sharePiece.recipe) &&
                  poster.parentRecipe?.recipeId === sharePiece.parentRecipe?.recipeId
                  ? { ...poster, publishedRecipeId: record.id }
                  : poster),
              }));
            }}
            onPreviewRecipePage={(record) => {
              setActiveRecipe(record);
              setRecipeFrom("share");
              setScreen("recipe");
            }}
          />
        </div>
      )}

      {screen === "recipe" && activeRecipe && (
        <RecipeScreen
          recipe={activeRecipe}
          rollPhotos={state.photos}
          onBack={() => setScreen(recipeFrom)}
          onTryOnExistingPhoto={handleTryOnExistingPhoto}
          onTryOnImportedPhoto={handleTryOnImportedPhoto}
          onOpenParentRecipe={(slug) => void openRecipeSlug(slug)}
        />
      )}

      {screen === "profile" && (
        <ProfileScreen
          dark={effectiveIsDark}
          supportUrl={`${website}/support`}
          privacyUrl={privacyUrl}
          termsUrl={`${website}/terms`}
          profile={state.profile}
          ownRecipes={ownRecipes}
          curatedRecipes={INITIAL_SHARED_RECIPES}
          savedLooks={state.savedLooks ?? []}
          activeRoll={activeRoll}
          stats={{
            photosCount: state.photos.length,
            rollsCount: state.rolls.length,
            piecesCount: state.posters.length,
            looksCount: (state.savedLooks ?? []).length,
          }}
          dualPreset={dualPreset}
          onToggleDualPreset={handleToggleDualPreset}
          exportQuality={exportQuality}
          onChangeExportQuality={(q) => {
            if (q === "high" && !hasPro) { setProOpen(true); return; }
            void updateState((prev) => setExportQualityPreference(prev, q));
          }}
          hasPro={hasPro}
          onOpenPro={() => setProOpen(true)}
          soundEnabled={soundEnabled}
          onToggleSound={(val) => void updateState((prev) => setSoundPreference(prev, val))}
          onOpenContactSheet={() => setContactSheetRollId(activeRoll.id)}
          theme={state.theme}
          onChangeTheme={(t) => void updateState((prev) => setThemePreference(prev, t))}
          onOpenAuth={() => setAuthModalOpen(true)}
          onUpdateProfile={(p) => {
            if (p) { void updateState((prev) => setCreatorProfile(prev, p)); return; }
            const current = latestState.current.profile;
            void signOutCreator(current).then(() => {
              setProStatus(undefined);
              return updateState((prev) => clearLocalCreatorSession(prev));
            }).catch(() => setNotice("Couldn’t sign out. Try again."));
          }}
          onOpenRecipe={(rec) => {
            setActiveRecipe(rec);
            setRecipeFrom("profile");
            setScreen("recipe");
          }}
          onSelectSavedLook={(look) => handleTryStudio(look.recipe)}
          onDeleteSavedLook={(id) => void updateState((prev) => deleteSavedLook(prev, id), true)}
          onAccountDeleted={() =>
            void updateState((prev) => clearLocalCreatorSession(prev))
          }
        />
      )}

      {showPrimaryTabBar && (
        <BottomTabBar
          activeTab={screen}
          onSelect={handleSelectPrimaryTab}
          variant={tabBarVariant}
        />
      )}

      <ContactSheetModal
        open={contactSheetRollId !== null}
        placement={screen === "capture" ? "top" : "bottom"}
        roll={contactSheetRoll}
        frames={contactSheetFrames}
        onClose={() => setContactSheetRollId(null)}
        onCreatePiece={handleCreatePieceFromPhotos}
        onStartFreshRoll={() => {
          void updateState((prev) => closeRollEarly(prev, contactSheetRoll.id));
          setContactSheetRollId(null);
        }}
        onOpenPhotoInDevelop={handleOpenPhotoInDevelop}
        onOpenSampleInDevelop={handleOpenStudioPhoto}
      />

      {proOpen && (
        <ProSheet
          key={ownerId ?? "guest"}
          ownerId={ownerId}
          active={hasPro}
          privacyUrl={privacyUrl}
          onClose={() => setProOpen(false)}
          onSignIn={() => {
            setProOpen(false);
            pendingAuthCallbackRef.current = () => setProOpen(true);
            setAuthModalOpen(true);
          }}
          onStatus={(id, active) => {
            if (latestState.current.profile?.id === id) setProStatus({ ownerId: id, active });
          }}
        />
      )}
      <AuthSheetModal
        open={authModalOpen}
        onClose={() => {
          pendingAuthCallbackRef.current = null;
          setAuthModalOpen(false);
        }}
        onAuthenticated={handleAuthenticated}
      />
      {undoToast && (
        <div className={`app-notice app-undo-toast ${effectiveIsDark ? "liquid-glass" : "liquid-glass-light"}`} role="status">
          <span>{undoToast.message}</span>
          <button
            type="button"
            onClick={() => {
              window.clearTimeout(undoTimer.current);
              const snap = undoToast.snapshot;
              setUndoToast(undefined);
              void updateState(() => snap, true);
            }}
          >
            Undo
          </button>
        </div>
      )}
      {notice && (
        <div className="app-notice liquid-glass" role="status">
          {notice}
          <button type="button" onClick={() => setNotice("")}>Dismiss</button>
        </div>
      )}
    </div>
  );
}
