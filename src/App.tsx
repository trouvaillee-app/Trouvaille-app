import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { App as CapacitorApp } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { drainNativeDiagnostics, isNativeIosCameraSupported, TrouvailleCamera } from "@/lib/nativeCamera";
import type {
  AppStorageState,
  CameraFramePreset,
  ComposeDraft,
  ComposeLayout,
  ComposedPosterItem,
  CreatorProfile,
  FilmStockId,
  FinishingWashRef,
  RecipeValues,
  RollPhotoItem,
  ScreenId,
  VideoMediaMeta,
} from "@/types";
import {
  addComposedPoster,
  addSavedLook,
  addStudioRollPhotos,
  attachPhotoMaskAndMetadata,
  deleteComposedPosters,
  deleteRollPhotos,
  deleteSavedLook,
  purgeOrphanedNativePhotoFiles,
  sweepOrphanedNativePhotos,
  applyCameraDeepLinkStock,
  applyRecipeToPhotos,
  captureFrameToActiveRoll,
  clearLocalCreatorSession,
  closeRollEarly,
  confirmSwitchRollStock,
  createInitialAppState,
  getActiveRoll,
  getDefaultExportFormat,
  getPhotoMasterFileUri,
  getRollFrames,
  importPhotoToRoll,
  loadAppState,
  parseCameraDeepLinkStock,
  saveAppState,
  setAutoSaveToPhotosPreference,
  setHdrFilmPreference,
  setWideColorPreference,
  setCreatorProfile,
  setColophonPreference,
  setDualPresetPreference,
  setExportFormatPreference,
  setFinderStylePreference,
  setHapticsPreference,
  setHistogramPreference,
  setMirrorPreference,
  setPreserveCameraSettingsPreference,
  setPuristRollModePreference,
  setSavedCameraPrefs,
  setShowFocalTagPreference,
  setSoundPreference,
  setThemePreference,
  setZebraPreference,
  switchRollStock,
  togglePinnedStock,
  updatePhotoRecipe,
  updatePhotoVideoMeta,
} from "@/lib/rollStorage";
import {
  getCachedRemoteAppConfig,
  getMonetizationPolicy,
  getSupabaseClient,
  signOutCreator,
  syncRemoteAppConfig,
  trackFunnelEvent,
  type MonetizationPolicy,
} from "@/lib/supabase";
import { AppleCredential } from "@/lib/appleCredential";
import { ANONYMOUS_BILLING_OWNER, getProStatusInfo, isStoreConfigured } from "@/lib/proBilling";
import {
  getStarterConfigForCraft,
  markOnboardingCompleted,
  shouldShowOnboarding,
  type OnboardingCraft,
} from "@/lib/onboarding";
import { FREE_PHOTO_MAX_EDGE, type ProPaywallContext } from "@/lib/proCatalog";
import {
  applyFoundingEligibility,
  createEmptyLedger,
  evaluateComposeAccess,
  evaluateCustomLutAccess,
  evaluateExportAccess,
  evaluateProCaptureAccess,
  loadExportQuotaLedger,
  recordComposeExport,
  recordCustomLutImport,
  recordProCapture,
  recordUniqueExport,
  saveExportQuotaLedger,
  type ExportAccessDecision,
  type ExportQuotaLedger,
  type FeatureQuotaDecision,
} from "@/lib/exportQuota";
import { RECIPE_SAMPLE_IMAGE, STUDIO_FRAME_TITLE } from "@/lib/samplePhotos";
import { createDefaultRecipe, getFilmStock } from "@/lib/filmStocks";
import { analyzeAutoTone } from "@/lib/autoTone";
import { bakeNativeExportPayload, canUseNativePhotoExport, loadSubjectMaskImage, renderPhotoForExport, setWideColorGamutEnabled } from "@/lib/filmEngine";
import { extensionForImageDataUrl, saveImageToGallery } from "@/lib/saveToGallery";
import { trimLookLayersToSingle, type CameraLookLayer } from "@/lib/cameraLooks";
import { playFilmAdvance, setCameraSoundEnabled } from "@/lib/soundEffects";
import { setHapticsEnabled, triggerShutterHaptic } from "@/lib/haptics";
import { CaptureScreen } from "./components/CaptureScreen";
import type { ImportedPhotoPayload, ImportedVideoPayload } from "./components/RollScreen";
import type { TemplateLaunchOptions } from "./components/TemplatesScreen";
import { BottomTabBar, type PrimaryTab } from "./components/BottomTabBar";
import { TopNotificationPill } from "./components/TopNotificationPill";

const RollScreen = lazy(() => import("./components/RollScreen").then((m) => ({ default: m.RollScreen })));
const TemplatesScreen = lazy(() => import("./components/TemplatesScreen").then((m) => ({ default: m.TemplatesScreen })));
const DevelopScreen = lazy(() => import("./components/DevelopScreen").then((m) => ({ default: m.DevelopScreen })));
const ComposeScreen = lazy(() => import("./components/ComposeScreen").then((m) => ({ default: m.ComposeScreen })));
const ShareScreen = lazy(() => import("./components/ShareScreen").then((m) => ({ default: m.ShareScreen })));
const ProfileScreen = lazy(() => import("./components/ProfileScreen").then((m) => ({ default: m.ProfileScreen })));
const ProSheet = lazy(() => import("./components/ProSheet").then((m) => ({ default: m.ProSheet })));
const ContactSheetModal = lazy(() => import("./components/ContactSheetModal").then((m) => ({ default: m.ContactSheetModal })));
const AuthPage = lazy(() => import("./components/AuthPage").then((m) => ({ default: m.AuthPage })));
const OnboardingFlow = lazy(() => import("./components/OnboardingFlow").then((m) => ({ default: m.OnboardingFlow })));

const FINISHING_WASH_STORAGE_KEY = "trouvaille_finishing_wash_v1";

function loadStoredFinishingWash(): FinishingWashRef | null {
  try {
    if (typeof window === "undefined") return null;
    const raw = window.localStorage.getItem(FINISHING_WASH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<FinishingWashRef> | null;
    if (!parsed || (parsed.kind !== "mood" && parsed.kind !== "tone") || typeof parsed.id !== "string") return null;
    return parsed as FinishingWashRef;
  } catch {
    return null;
  }
}

export function isSupportedIncomingAppUrl(rawUrl: string): boolean {
  if (!rawUrl) return false;
  if (rawUrl.startsWith("trouvaille://")) return true;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const path = parsed.pathname;
    if (path !== "/r" && !path.startsWith("/r/")) return false;
    const code = (parsed.searchParams.get("c") ?? parsed.searchParams.get("code") ?? "").trim();
    return code.startsWith("TRV1:");
  } catch {
    return false;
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
  const [finishingWash, setFinishingWash] = useState<FinishingWashRef | null>(loadStoredFinishingWash);
  const smartLightEnabled = true;

  const handleChangeFinishingWash = useCallback((next: FinishingWashRef | null) => {
    setFinishingWash(next);
    try {
      if (typeof window !== "undefined") {
        if (next) window.localStorage.setItem(FINISHING_WASH_STORAGE_KEY, JSON.stringify(next));
        else window.localStorage.removeItem(FINISHING_WASH_STORAGE_KEY);
      }
    } catch {
      // Ignore storage failures.
    }
  }, []);
  const [frameSession, setFrameSession] = useState<{ preset?: CameraFramePreset; slots: (string | null)[] }>({ slots: [] });
  const framePresetSeqRef = useRef(0);
  const [draftSamplePhotos, setDraftSamplePhotos] = useState<RollPhotoItem[]>([]);
  const [draft, setDraft] = useState<ComposeDraft>();
  const draftSession = useRef<string>(undefined);
  const draftAnchor = useRef<string>(undefined);
  const [composeFrom, setComposeFrom] = useState<ScreenId>("develop");
  const [developFrom, setDevelopFrom] = useState<ScreenId>("capture");
  const [notice, setNotice] = useState("");
  const [copiedRecipe, setCopiedRecipe] = useState<RecipeValues>();
  const [undoToast, setUndoToast] = useState<{ message: string; snapshot: AppStorageState }>();
  const undoToastRef = useRef<{ message: string; snapshot: AppStorageState }>(undefined);
  undoToastRef.current = undoToast;
  const undoTimer = useRef<number>(undefined);
  const [sharePiece, setSharePiece] = useState<ComposedPosterItem | null>(null);
  const [contactSheetRollId, setContactSheetRollId] = useState<string | null>(
    null,
  );
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [proOpen, setProOpen] = useState(false);
  const [proContext, setProContext] = useState<ProPaywallContext | null>(null);
  const [sessionOwnerId, setSessionOwnerId] = useState<string | null>(null);
  const [authSessionSettled, setAuthSessionSettled] = useState<boolean>(() => !getSupabaseClient());
  const [proStatus, setProStatus] = useState<{
    ownerKey: string;
    active: boolean;
    originalApplicationVersion: string | null;
  }>();
  const [monetizationPolicy, setMonetizationPolicy] = useState<MonetizationPolicy>(() =>
    getMonetizationPolicy(getCachedRemoteAppConfig()),
  );
  const [exportQuotaLedger, setExportQuotaLedger] = useState<ExportQuotaLedger>(() => createEmptyLedger());
  const [quotaLedgerLoaded, setQuotaLedgerLoaded] = useState(false);
  const [proStatusSettled, setProStatusSettled] = useState(!isStoreConfigured);
  const [launchUrlSettled, setLaunchUrlSettled] = useState(() => !Capacitor.isNativePlatform());
  const onboardingEvaluatedRef = useRef(false);
  const [onboardingReady, setOnboardingReady] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const exportQuotaLedgerRef = useRef(exportQuotaLedger);
  exportQuotaLedgerRef.current = exportQuotaLedger;

  const openPro = useCallback((ctx?: ProPaywallContext) => {
    const resolved: ProPaywallContext = ctx ?? { source: "profile" };
    setProContext(resolved);
    setProOpen(true);
    trackFunnelEvent("paywall_view", { source: resolved.source });
    const isDepletedGate = resolved.remaining === undefined || resolved.remaining <= 0;
    if (
      isDepletedGate
      && (
        resolved.source === "compose-quota"
        || resolved.source === "custom-lut-quota"
        || resolved.source === "pro-capture-quota"
        || resolved.source === "highres"
        || resolved.source === "export-quota"
        || resolved.source === "guest-daily-quota"
      )
    ) {
      trackFunnelEvent("pro_gate_hit", {
        source: resolved.source,
        ...(resolved.source !== "custom-lut-quota" && resolved.itemName ? { item: resolved.itemName } : {}),
      });
    }
  }, []);

  useEffect(() => {
    let alive = true;
    trackFunnelEvent("install");
    if (typeof navigator === "undefined" || navigator.onLine !== false) {
      void drainNativeDiagnostics().then((items) => {
        for (const item of items) {
          trackFunnelEvent("native_diagnostic", { ...item });
        }
      });
    }
    void syncRemoteAppConfig().then((cfg) => {
      if (alive && cfg) setMonetizationPolicy(getMonetizationPolicy(cfg));
    });
    void loadExportQuotaLedger().then((loaded) => {
      if (!alive) return;
      exportQuotaLedgerRef.current = loaded;
      setExportQuotaLedger(loaded);
      setQuotaLedgerLoaded(true);
    });
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    const client = getSupabaseClient();
    if (!client) {
      setAuthSessionSettled(true);
      return;
    }
    let alive = true;
    void client.auth.getSession()
      .then(({ data }) => {
        if (!alive) return;
        setSessionOwnerId(data.session?.user.id ?? null);
        setAuthSessionSettled(true);
      })
      .catch(() => {
        if (alive) setAuthSessionSettled(true);
      });
    const listener = client.auth.onAuthStateChange((_event, session) => {
      if (!alive) return;
      setSessionOwnerId(session?.user.id ?? null);
      setAuthSessionSettled(true);
    });
    return () => {
      alive = false;
      listener.data.subscription.unsubscribe();
    };
  }, []);
  const pendingAuthCallbackRef = useRef<
    ((profile: CreatorProfile) => void) | null
  >(null);

  const [systemIsDark, setSystemIsDark] = useState<boolean>(() => {
    if (typeof window === "undefined" || !window.matchMedia) return true;
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  });

  const libraryReadyRef = useRef(false);
  const pendingDeepLinksRef = useRef<string[]>([]);
  const coldLaunchUrlRef = useRef<string | undefined>(undefined);
  const hadColdDeepLinkRef = useRef(false);
  const handleIncomingUrlRef = useRef<(rawUrl: string) => void>(() => undefined);

  useEffect(() => {
    let cancelled = false;
    void loadAppState().then((loaded) => {
      if (cancelled) return;
      let hydrated = loaded;
      let needsFlush = false;
      const queued = pendingDeepLinksRef.current.splice(0, pendingDeepLinksRef.current.length);
      const deferredNonCamera: string[] = [];

      for (const rawUrl of queued) {
        const applied = applyCameraDeepLinkStock(hydrated, rawUrl);
        if (applied) {
          hydrated = applied.nextState;
          needsFlush = true;
          handleChangeFinishingWash(null);
          setCaptureLooks([{ kind: "stock" }]);
          setPreviousTab("capture");
          setScreen("capture");
          setResumeCamera(true);
        } else {
          deferredNonCamera.push(rawUrl);
        }
      }

      latestState.current = hydrated;
      libraryReadyRef.current = true;
      setState(hydrated);
      setActivePhotoId((prev) => prev || hydrated.photos[0]?.id || "");
      setLibraryReady(true);
      if (needsFlush) {
        void enqueueSave(hydrated, true);
      }
      for (const rawUrl of deferredNonCamera) {
        handleIncomingUrlRef.current(rawUrl);
      }
    });
    return () => { cancelled = true; };
  }, []);

  const enqueueSave = useCallback((snapshot: AppStorageState, force = false) => {
    const write = writeTail.current.catch(() => undefined).then(() => {
      if (force || snapshot === latestState.current) return saveAppState(snapshot);
    });
    writeTail.current = write;
    void write.catch(() => setNotice("Couldn’t save changes"));
    return write;
  }, []);

  const updateState = useCallback((apply: (snapshot: AppStorageState) => AppStorageState, flush = false) => {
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
  }, [enqueueSave]);

  const appleProfileId = state.profile?.authProvider === "apple" ? state.profile.id : null;
  useEffect(() => {
    const client = getSupabaseClient();
    if (!client || !appleProfileId || appleProfileId !== sessionOwnerId || Capacitor.getPlatform() !== "ios") return;
    let current = true;
    let checking = false;
    const check = async () => {
      if (checking) return;
      checking = true;
      try {
        const { data: { session } } = await client.auth.getSession();
        if (!current || session?.user.id !== appleProfileId) return;
        const subject = session.user.identities?.find(identity => identity.provider === "apple")?.identity_data?.sub;
        if (typeof subject !== "string" || !subject) return;
        const { revoked } = await AppleCredential.checkCredential({ subject });
        const profile = latestState.current.profile;
        if (!current || !revoked || profile?.id !== appleProfileId || profile.authProvider !== "apple") return;
        await signOutCreator(profile, true).catch(() => undefined);
        if (latestState.current.profile === profile) {
          window.clearTimeout(undoTimer.current);
          undoTimer.current = undefined;
          const pendingUndo = undoToastRef.current;
          undoToastRef.current = undefined;
          setUndoToast(undefined);
          if (pendingUndo) flushUndoPurge(pendingUndo);
          await updateState(clearLocalCreatorSession, true);
        }
      } catch {
        // A temporary credential check failure can be retried when the app becomes active.
      } finally {
        checking = false;
      }
    };
    const revoked = AppleCredential.addListener("credentialsRevoked", () => { void check(); });
    const foreground = CapacitorApp.addListener("appStateChange", ({ isActive }) => { if (isActive) void check(); });
    void check();
    return () => {
      current = false;
      void revoked.then(handle => handle.remove()).catch(() => undefined);
      void foreground.then(handle => handle.remove()).catch(() => undefined);
    };
  }, [appleProfileId, sessionOwnerId, updateState]);

  useEffect(() => {
    const flushPending = () => {
      if (document.visibilityState === "hidden") {
        if (saveTimer.current !== undefined) {
          window.clearTimeout(saveTimer.current);
          saveTimer.current = undefined;
          void enqueueSave(latestState.current, true);
        }
        if (undoToastRef.current) {
          window.clearTimeout(undoTimer.current);
          undoTimer.current = undefined;
          const pendingUndo = undoToastRef.current;
          undoToastRef.current = undefined;
          setUndoToast(undefined);
          flushUndoPurge(pendingUndo);
        }
      }
    };
    const flushPageHide = () => {
      if (saveTimer.current !== undefined) {
        window.clearTimeout(saveTimer.current);
        saveTimer.current = undefined;
        void enqueueSave(latestState.current, true);
      }
      if (undoToastRef.current) {
        window.clearTimeout(undoTimer.current);
        undoTimer.current = undefined;
        const pendingUndo = undoToastRef.current;
        undoToastRef.current = undefined;
        setUndoToast(undefined);
        flushUndoPurge(pendingUndo);
      }
    };
    document.addEventListener("visibilitychange", flushPending);
    window.addEventListener("pagehide", flushPageHide);
    return () => {
      document.removeEventListener("visibilitychange", flushPending);
      window.removeEventListener("pagehide", flushPageHide);
      if (saveTimer.current !== undefined) {
        window.clearTimeout(saveTimer.current);
        saveTimer.current = undefined;
        void enqueueSave(latestState.current, true);
      }
    };
  }, [enqueueSave]);

  useEffect(() => {
    if (!libraryReady || !Capacitor.isNativePlatform()) return;
    const timer = window.setTimeout(() => {
      void sweepOrphanedNativePhotos(
        latestState.current,
        undoToastRef.current?.snapshot.photos,
      );
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [libraryReady]);

  useEffect(() => {
    if (!libraryReady || !authSessionSettled || sessionOwnerId !== null) return;
    const currentProfile = latestState.current.profile;
    if (currentProfile?.isSignedIn && currentProfile.authProvider !== "local") {
      void updateState(clearLocalCreatorSession, true);
    }
  }, [libraryReady, authSessionSettled, sessionOwnerId, updateState]);

  const handledImportUrlRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    const handleIncomingUrl = (rawUrl: string) => {
      if (!isSupportedIncomingAppUrl(rawUrl)) return;
      onboardingEvaluatedRef.current = true;
      setOnboardingOpen(false);
      setOnboardingReady(true);
      try {
        const parsed = new URL(rawUrl);
        const isHttpsRecipe = parsed.protocol === "https:";
        const host = parsed.hostname.toLowerCase();
        if (!isHttpsRecipe && host === "import-file") {
          if (handledImportUrlRef.current === rawUrl) return;
          handledImportUrlRef.current = rawUrl;
          const masterUri = parsed.searchParams.get("master")?.trim();
          const previewUrl = parsed.searchParams.get("preview")?.trim() || masterUri;
          if (!previewUrl) return;
          const importedStock = getActiveRoll(latestState.current).stock;
          const res = importPhotoToRoll(
            latestState.current,
            previewUrl,
            importedStock,
            undefined,
            undefined,
            undefined,
            {
              photoFileUri: masterUri || undefined,
              masterFileUri: masterUri || undefined,
            },
          );
          void updateState(() => res.nextState, true);
          analyzeImportedPhotoBestEffort(res.photo.id, previewUrl);
          setActivePhotoId(res.photo.id);
          setDevelopFrom("roll");
          setScreen("develop");
          setNotice("Opened in Develop");
          return;
        }
        if (isHttpsRecipe || host === "recipe") {
          void import("@/lib/recipeCard").then(({ decodeRecipeCode }) => {
            const decoded = decodeRecipeCode(rawUrl);
            if (!decoded) return;
            void updateState((prev) => addSavedLook(prev, decoded.name, decoded.recipe), true);
            handleOpenStudioPhoto({
              id: `studio-frame-${Date.now()}`,
              originalDataUrl: RECIPE_SAMPLE_IMAGE,
              caption: decoded.name,
              source: "import",
              createdAt: new Date().toISOString(),
              recipe: decoded.recipe,
            });
            setNotice(`Loaded recipe: ${decoded.name}`);
          }).catch(() => undefined);
          return;
        }
        if (!isHttpsRecipe && host === "camera") {
          const requestedStock = parseCameraDeepLinkStock(rawUrl);
          if (requestedStock) {
            void updateState((prev) => confirmSwitchRollStock(prev, requestedStock), true);
            handleChangeFinishingWash(null);
            setCaptureLooks([{ kind: "stock" }]);
          }
          setPreviousTab("capture");
          setScreen("capture");
          setResumeCamera(true);
        }
      } catch {
        // Ignore malformed deep links
      }
    };

    handleIncomingUrlRef.current = handleIncomingUrl;

    const dispatchIncomingUrl = (rawUrl: string, source: "launch" | "event") => {
      if (!isSupportedIncomingAppUrl(rawUrl)) return;
      hadColdDeepLinkRef.current = true;
      if (source === "launch") {
        if (coldLaunchUrlRef.current === rawUrl) return;
        coldLaunchUrlRef.current = rawUrl;
      } else if (coldLaunchUrlRef.current === rawUrl && !libraryReadyRef.current) {
        return;
      } else if (source === "event") {
        // Warm-launch event clears the cold-launch dedup marker so repeated taps on the same widget always apply.
        coldLaunchUrlRef.current = undefined;
      }
      if (!libraryReadyRef.current) {
        if (!pendingDeepLinksRef.current.includes(rawUrl)) {
          pendingDeepLinksRef.current.push(rawUrl);
        }
        return;
      }
      handleIncomingUrl(rawUrl);
    };

    let mounted = true;
    const urlSub = CapacitorApp.addListener("appUrlOpen", ({ url }) => {
      dispatchIncomingUrl(url, "event");
    });
    void CapacitorApp.getLaunchUrl()
      .then((res) => {
        if (res?.url) dispatchIncomingUrl(res.url, "launch");
      })
      .catch(() => undefined)
      .finally(() => {
        if (mounted) setLaunchUrlSettled(true);
      });

    return () => {
      mounted = false;
      void urlSub.then((handle) => handle.remove()).catch(() => undefined);
    };
  }, [updateState]);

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
  const activeBillingKey = ownerId ?? ANONYMOUS_BILLING_OWNER;
  const hasPro = Boolean(proStatus?.ownerKey === activeBillingKey && proStatus.active);
  const dualPreset = Boolean(state.dualPreset);
  const defaultExportFormat = getDefaultExportFormat();
  // Always maximize native resolution automatically per tier (no downgrade toggle in Settings).
  const exportQuality = hasPro ? "high" : "standard";
  const exportFormat = state.exportFormat ?? defaultExportFormat;
  const puristRollMode = Boolean(state.puristRollMode);
  const autoSaveToPhotos = Boolean(state.autoSaveToPhotos);
  const hdrFilm = Boolean(state.hdrFilm);
  const wideColor = Boolean(state.wideColor);
  setWideColorGamutEnabled(wideColor);
  const website = "https://trouvaille-web.trouvaillee-app.workers.dev";
  const privacyUrl = import.meta.env.VITE_PRIVACY_POLICY_URL?.startsWith("https://")
    ? import.meta.env.VITE_PRIVACY_POLICY_URL : `${website}/privacy`;
  useEffect(() => {
    if (!authSessionSettled || !libraryReady) return;
    setProStatus(undefined);
    if (isStoreConfigured) setProStatusSettled(false);
    let live = true;
    const refresh = () => void getProStatusInfo(ownerId).then((info) => {
      if (live) {
        setProStatus({
          ownerKey: activeBillingKey,
          active: info.active,
          originalApplicationVersion: info.originalApplicationVersion,
        });
      }
    }).catch(() => undefined).finally(() => {
      if (live) setProStatusSettled(true);
    });
    refresh();
    const onVisible = () => { if (document.visibilityState === "visible") refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { live = false; document.removeEventListener("visibilitychange", onVisible); };
  }, [authSessionSettled, libraryReady, ownerId, activeBillingKey]);

  useEffect(() => {
    if (!libraryReady || !quotaLedgerLoaded) return;
    const hasExistingLocalRoll =
      latestState.current.photos.length > 0 || latestState.current.posters.length > 0;
    const nextLedger = applyFoundingEligibility(exportQuotaLedgerRef.current, {
      originalAppVersion: proStatus?.originalApplicationVersion,
      hasExistingLocalRoll,
      policy: monetizationPolicy,
    });
    if (nextLedger !== exportQuotaLedgerRef.current) {
      exportQuotaLedgerRef.current = nextLedger;
      setExportQuotaLedger(nextLedger);
      void saveExportQuotaLedger(nextLedger);
    }
  }, [libraryReady, quotaLedgerLoaded, proStatus?.originalApplicationVersion, monetizationPolicy]);

  useEffect(() => {
    if (onboardingEvaluatedRef.current) return;
    if (!libraryReady || !quotaLedgerLoaded || !launchUrlSettled) return;
    if (hadColdDeepLinkRef.current || Boolean(coldLaunchUrlRef.current)) {
      onboardingEvaluatedRef.current = true;
      setOnboardingOpen(false);
      setOnboardingReady(true);
      return;
    }
    const hasExistingLocalRoll =
      latestState.current.photos.length > 0 || latestState.current.posters.length > 0;
    const effectiveFounding =
      exportQuotaLedger.isFounding ||
      applyFoundingEligibility(exportQuotaLedgerRef.current, {
        originalAppVersion: proStatus?.originalApplicationVersion,
        hasExistingLocalRoll,
        policy: monetizationPolicy,
      }).isFounding;
    const shouldOpen = shouldShowOnboarding({
      hasExistingLocalRoll,
      isFounding: effectiveFounding,
      hasPro,
    });
    if (!shouldOpen) {
      onboardingEvaluatedRef.current = true;
      setOnboardingOpen(false);
      setOnboardingReady(true);
      return;
    }
    if (isStoreConfigured && proStatus === undefined && !proStatusSettled) {
      return;
    }
    onboardingEvaluatedRef.current = true;
    setOnboardingOpen(true);
    setOnboardingReady(true);
  }, [
    libraryReady,
    quotaLedgerLoaded,
    launchUrlSettled,
    exportQuotaLedger.isFounding,
    hasPro,
    proStatus,
    proStatusSettled,
    monetizationPolicy,
  ]);

  const handleCompleteOnboarding = useCallback((choice: OnboardingCraft) => {
    markOnboardingCompleted(choice);
    const starter = getStarterConfigForCraft(choice);
    void updateState((prev) => confirmSwitchRollStock(prev, starter.stock), true);
    setPreviousTab(starter.initialTab);
    setScreen(starter.initialTab);
    setOnboardingOpen(false);
  }, [updateState]);

  const getExportAccess = useCallback(
    (itemId: string): ExportAccessDecision =>
      evaluateExportAccess({
        ledger: exportQuotaLedger,
        policy: monetizationPolicy,
        hasPro,
        isSignedIn: Boolean(ownerId),
        itemId,
      }),
    [exportQuotaLedger, monetizationPolicy, hasPro, ownerId],
  );

  const commitExport = useCallback(
    (itemId: string) => {
      trackFunnelEvent("first_export");
      const nextLedger = recordUniqueExport({
        ledger: exportQuotaLedgerRef.current,
        policy: monetizationPolicy,
        hasPro,
        isSignedIn: Boolean(ownerId),
        itemId,
      });
      if (nextLedger !== exportQuotaLedgerRef.current) {
        exportQuotaLedgerRef.current = nextLedger;
        setExportQuotaLedger(nextLedger);
        void saveExportQuotaLedger(nextLedger);
      }
    },
    [monetizationPolicy, hasPro, ownerId],
  );

  const getComposeAccess = useCallback(
    (itemId: string): ExportAccessDecision =>
      evaluateComposeAccess({
        ledger: exportQuotaLedger,
        policy: monetizationPolicy,
        hasPro,
        itemId,
      }),
    [exportQuotaLedger, monetizationPolicy, hasPro],
  );

  const commitComposeExport = useCallback(
    (itemId: string) => {
      trackFunnelEvent("first_export");
      const nextLedger = recordComposeExport({
        ledger: exportQuotaLedgerRef.current,
        policy: monetizationPolicy,
        hasPro,
        itemId,
      });
      if (nextLedger !== exportQuotaLedgerRef.current) {
        exportQuotaLedgerRef.current = nextLedger;
        setExportQuotaLedger(nextLedger);
        void saveExportQuotaLedger(nextLedger);
      }
    },
    [monetizationPolicy, hasPro],
  );

  const getCustomLutAccess = useCallback(
    (): FeatureQuotaDecision =>
      evaluateCustomLutAccess({
        ledger: exportQuotaLedgerRef.current,
        policy: monetizationPolicy,
        hasPro,
      }),
    [exportQuotaLedger, monetizationPolicy, hasPro],
  );

  const commitCustomLut = useCallback(() => {
    const nextLedger = recordCustomLutImport({
      ledger: exportQuotaLedgerRef.current,
      policy: monetizationPolicy,
      hasPro,
    });
    if (nextLedger !== exportQuotaLedgerRef.current) {
      exportQuotaLedgerRef.current = nextLedger;
      setExportQuotaLedger(nextLedger);
      void saveExportQuotaLedger(nextLedger);
    }
  }, [monetizationPolicy, hasPro]);

  const getProCaptureAccess = useCallback(
    (): FeatureQuotaDecision =>
      evaluateProCaptureAccess({
        ledger: exportQuotaLedgerRef.current,
        policy: monetizationPolicy,
        hasPro,
      }),
    [exportQuotaLedger, monetizationPolicy, hasPro],
  );

  const commitProCapture = useCallback(() => {
    const nextLedger = recordProCapture({
      ledger: exportQuotaLedgerRef.current,
      policy: monetizationPolicy,
      hasPro,
    });
    if (nextLedger !== exportQuotaLedgerRef.current) {
      exportQuotaLedgerRef.current = nextLedger;
      setExportQuotaLedger(nextLedger);
      void saveExportQuotaLedger(nextLedger);
    }
  }, [monetizationPolicy, hasPro]);

  useEffect(() => {
    if (!dualPreset) setCaptureLooks((current) => current.length > 1 ? trimLookLayersToSingle(current) : current);
  }, [dualPreset]);
  const soundEnabled = state.soundEnabled !== false;
  const hapticsEnabled = state.hapticsEnabled !== false;
  const showFocalTag = state.showFocalTag !== false;
  const preserveCameraSettings = Boolean(state.preserveCameraSettings);
  const histogramEnabled = Boolean(state.histogramEnabled);
  const zebraEnabled = Boolean(state.zebraEnabled);
  const finderStyle = state.finderStyle ?? "glass";
  const colophonEnabled = state.colophonEnabled !== false;

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(""), 2800);
    return () => window.clearTimeout(t);
  }, [notice]);

  useEffect(() => {
    setCameraSoundEnabled(soundEnabled);
  }, [soundEnabled]);

  useEffect(() => {
    setHapticsEnabled(hapticsEnabled);
  }, [hapticsEnabled]);

  const handleToggleDualPreset = (enabled: boolean) => {
    void updateState((prev) => setDualPresetPreference(prev, enabled));
    if (!enabled) setCaptureLooks((current) => trimLookLayersToSingle(current));
  };

  const handleSaveLook = (
    name: string,
    recipe: RecipeValues,
    customLut?: { data: string; name?: string },
  ) => {
    void updateState((prev) => addSavedLook(prev, name, recipe, customLut), true);
  };

  const flushUndoPurge = (
    toast: { message: string; snapshot: AppStorageState },
    protectedPhotos: readonly RollPhotoItem[] = [],
  ) => {
    const latest = latestState.current;
    const retainedPhotos = protectedPhotos.length > 0 ? [...latest.photos, ...protectedPhotos] : latest.photos;
    const ids = new Set(retainedPhotos.map((p) => p.id));
    const removed = toast.snapshot.photos.filter((p) => !ids.has(p.id));
    if (removed.length > 0) {
      void purgeOrphanedNativePhotoFiles(removed, { ...latest, photos: retainedPhotos });
    }
  };

  const showUndoToast = (message: string, snapshot: AppStorageState) => {
    window.clearTimeout(undoTimer.current);
    const previous = undoToastRef.current;
    if (previous) {
      flushUndoPurge(previous, snapshot.photos);
    }
    const nextToast = { message, snapshot };
    undoToastRef.current = nextToast;
    setUndoToast(nextToast);
    undoTimer.current = window.setTimeout(() => {
      const expired = undoToastRef.current;
      undoToastRef.current = undefined;
      setUndoToast(undefined);
      if (expired) {
        flushUndoPurge(expired);
      }
    }, 5200);
  };

  const frameSessionPhotos = useMemo(() => {
    const byId = new Map(state.photos.map((photo) => [photo.id, photo]));
    return frameSession.slots.map((id) => (id ? byId.get(id) : undefined));
  }, [state.photos, frameSession.slots]);

  const activeRoll = useMemo(() => getActiveRoll(state), [state]);
  const parkedRolls = useMemo(
    () => state.rolls.filter((r) => r.status === "parked"),
    [state.rolls],
  );

  const activePhoto = useMemo(
    () =>
      studioPhoto?.id === activePhotoId
        ? studioPhoto
        : state.photos.find((p) => p.id === activePhotoId)
          ?? draftSamplePhotos.find((p) => p.id === activePhotoId),
    [state.photos, activePhotoId, studioPhoto, draftSamplePhotos],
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

  const pendingLivePhotoAutoSaveRef = useRef<Set<string>>(new Set());
  const inFlightAutoSaveCountRef = useRef(0);
  const hasProRef = useRef(hasPro);
  hasProRef.current = hasPro;
  const ownerIdRef = useRef(ownerId);
  ownerIdRef.current = ownerId;
  const monetizationPolicyRef = useRef(monetizationPolicy);
  monetizationPolicyRef.current = monetizationPolicy;
  const pendingLivePhotoByCaptureIdRef = useRef<Map<string, string>>(new Map());
  const completedLivePhotoByCaptureIdRef = useRef<
    Map<string, { livePhotoVideoUri: string; livePhotoWebPath?: string; failed?: boolean }>
  >(new Map());
  const handleAttachCaptureMetadataRef = useRef<
    | ((
        photoId: string,
        patch: {
          subjectMaskDataUrl?: string;
          maskFileUri?: string;
          previewDataUrl?: string;
          autoTone?: RollPhotoItem["autoTone"];
          autoToneEnabled?: boolean;
          livePhotoVideoUri?: string;
          livePhotoWebPath?: string;
          livePhotoDone?: boolean;
        },
      ) => void)
    | undefined
  >(undefined);

  useEffect(() => {
    if (!isNativeIosCameraSupported()) return;
    let alive = true;
    let listenerHandle: { remove: () => Promise<void> } | undefined;
    void TrouvailleCamera.addListener(
      "livePhotoMovieReady",
      ({ captureId, livePhotoVideoUri, livePhotoWebPath, failed }) => {
        if (!alive || !captureId) return;
        const photoId = pendingLivePhotoByCaptureIdRef.current.get(captureId);
        if (photoId) {
          pendingLivePhotoByCaptureIdRef.current.delete(captureId);
          handleAttachCaptureMetadataRef.current?.(photoId, {
            ...(livePhotoVideoUri && !failed ? { livePhotoVideoUri } : {}),
            ...(livePhotoWebPath && !failed ? { livePhotoWebPath } : {}),
            livePhotoDone: true,
          });
        } else {
          completedLivePhotoByCaptureIdRef.current.set(captureId, {
            livePhotoVideoUri: livePhotoVideoUri || "",
            livePhotoWebPath,
            failed,
          });
        }
      },
    )
      .then((handle) => {
        if (!alive) {
          void handle.remove();
        } else {
          listenerHandle = handle;
        }
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      void listenerHandle?.remove();
    };
  }, []);

  const autoSaveCapturedPhoto = (
    snapshot: AppStorageState,
    capturedPhoto: RollPhotoItem,
    livePhotoVideoUriOverride?: string,
  ) => {
    const liveHasPro = hasProRef.current;
    const liveOwnerId = ownerIdRef.current;
    const livePolicy = monetizationPolicyRef.current;
    const decision = evaluateExportAccess({
      ledger: exportQuotaLedgerRef.current,
      policy: livePolicy,
      hasPro: liveHasPro,
      isSignedIn: Boolean(liveOwnerId),
      itemId: capturedPhoto.id,
    });
    const effectiveRemaining =
      decision.remaining !== null
        ? decision.remaining - inFlightAutoSaveCountRef.current
        : null;
    if (!decision.allowed || (effectiveRemaining !== null && effectiveRemaining <= 0)) {
      setNotice(
        liveOwnerId
          ? "Saved to Roll · Pro unlocks Auto-Save"
          : "Saved to Roll · Sign in for Auto-Save",
      );
      return;
    }
    inFlightAutoSaveCountRef.current += 1;
    const releaseReservation = () => {
      inFlightAutoSaveCountRef.current = Math.max(0, inFlightAutoSaveCountRef.current - 1);
    };
    const fmt = snapshot.exportFormat ?? defaultExportFormat;
    const quality = liveHasPro ? (snapshot.exportQuality ?? "high") : "standard";
    const masterUri = getPhotoMasterFileUri(capturedPhoto);
    const liveUri = livePhotoVideoUriOverride ?? capturedPhoto.livePhotoVideoUri;
    if (
      isNativeIosCameraSupported() &&
      masterUri &&
      canUseNativePhotoExport(capturedPhoto.recipe, {
        hasSubjectMask: Boolean(capturedPhoto.subjectMaskDataUrl),
        quality,
      })
    ) {
      const payload = bakeNativeExportPayload(capturedPhoto.recipe, {
        stampDate: new Date(capturedPhoto.createdAt),
        hdrFilm: Boolean(snapshot.hdrFilm),
        wideColor: Boolean(snapshot.wideColor),
      });
      void TrouvailleCamera.exportPhotoNative({
        sourceFileUri: masterUri,
        maskFileUri: capturedPhoto.maskFileUri,
        ...(capturedPhoto.depthFileUri ? { depthFileUri: capturedPhoto.depthFileUri } : {}),
        ...(liveUri ? { livePhotoVideoUri: liveUri } : {}),
        depthCacheKey: capturedPhoto.id,
        ...(capturedPhoto.rawFileUri ? { rawFileUri: capturedPhoto.rawFileUri } : {}),
        ...(capturedPhoto.rawCaptureGeometry?.crop ? { captureCrop: capturedPhoto.rawCaptureGeometry.crop } : {}),
        ...(capturedPhoto.rawCaptureGeometry
          ? {
              captureRotation: capturedPhoto.rawCaptureGeometry.rotation,
              captureMirror: capturedPhoto.rawCaptureGeometry.mirror,
            }
          : {}),
        saveToLibrary: true,
        format: fmt,
        maxEdge: quality === "high" ? 0 : FREE_PHOTO_MAX_EDGE,
        ...payload,
      })
        .then((exported) => {
          if (exported.saved) commitExport(capturedPhoto.id);
        })
        .catch(() => undefined)
        .finally(releaseReservation);
    } else {
      void renderPhotoForExport(capturedPhoto, quality, fmt)
        .then((rendered) => {
          const ext = extensionForImageDataUrl(rendered, fmt);
          return saveImageToGallery(rendered, `trouvaille-${capturedPhoto.id}${ext}`, {
            format: fmt,
            stockName:
              capturedPhoto.recipe.base === "original"
                ? undefined
                : getFilmStock(capturedPhoto.recipe.stock).name,
            sourceFileUri: masterUri,
          });
        })
        .then((savedRes) => {
          if (savedRes.saved) commitExport(capturedPhoto.id);
        })
        .catch(() => undefined)
        .finally(releaseReservation);
    }
  };

  // Handlers
  const handleSelectPrimaryTab = (tab: PrimaryTab) => {
    setPreviousTab(tab);
    setScreen(tab);
  };

  const handleCaptureFrame = (
    originalDataUrl: string,
    recipe: RecipeValues,
    previewDataUrl?: string,
    meta?: {
      rotation?: 0 | 90 | 180 | 270;
      maskDataUrl?: string;
      photoFileUri?: string;
      masterFileUri?: string;
      maskFileUri?: string;
      rawFileUri?: string;
      depthFileUri?: string;
      livePhotoVideoUri?: string;
      livePhotoWebPath?: string;
      awaitingLivePhoto?: boolean;
      captureId?: string;
      rawCaptureGeometry?: RollPhotoItem["rawCaptureGeometry"];
      onPhotoCreated?: (photoId: string) => void;
    },
  ) => {
    const snapshot = latestState.current;
    const roll = getActiveRoll(snapshot);
    // Only lock shutter on Frame 24 when opt-in Purist 24-Roll Mode is enabled;
    // Zero-Friction default seamlessly advances to a fresh roll on Frame 25!
    if (snapshot.puristRollMode && roll.frameIds.length >= roll.frameLimit) return;
    const earlyLive = meta?.captureId ? completedLivePhotoByCaptureIdRef.current.get(meta.captureId) : undefined;
    if (earlyLive && meta?.captureId) completedLivePhotoByCaptureIdRef.current.delete(meta.captureId);
    const resolvedLiveUri = meta?.livePhotoVideoUri || (!earlyLive?.failed ? earlyLive?.livePhotoVideoUri : undefined);
    const resolvedLiveWeb = meta?.livePhotoWebPath || (!earlyLive?.failed ? earlyLive?.livePhotoWebPath : undefined);
    const stillAwaitingLive = Boolean(meta?.awaitingLivePhoto) && !resolvedLiveUri && !earlyLive;
    const res = captureFrameToActiveRoll(snapshot, originalDataUrl, recipe, {
      previewDataUrl,
      captureRotation: meta?.rotation,
      subjectMaskDataUrl: meta?.maskDataUrl,
      photoFileUri: meta?.photoFileUri,
      masterFileUri: meta?.masterFileUri,
      maskFileUri: meta?.maskFileUri,
      rawFileUri: meta?.rawFileUri,
      depthFileUri: meta?.depthFileUri,
      livePhotoVideoUri: resolvedLiveUri,
      livePhotoWebPath: resolvedLiveWeb,
      rawCaptureGeometry: meta?.rawCaptureGeometry,
    });
    void updateState(() => res.nextState);
    setActivePhotoId(res.photo.id);
    if (stillAwaitingLive && meta?.captureId) {
      pendingLivePhotoByCaptureIdRef.current.set(meta.captureId, res.photo.id);
    }
    meta?.onPhotoCreated?.(res.photo.id);
    trackFunnelEvent("first_capture");

    if (snapshot.autoSaveToPhotos) {
      if (stillAwaitingLive) {
        pendingLivePhotoAutoSaveRef.current.add(res.photo.id);
      } else {
        autoSaveCapturedPhoto(snapshot, res.photo);
      }
    }

    const activeFramePreset = frameSession.preset;
    const slotCount = frameSession.slots.length;
    if (activeFramePreset && slotCount > 0) {
      const available = new Map(res.nextState.photos.map((photo) => [photo.id, photo]));
      const nextSlots = Array.from({ length: slotCount }, (_, idx) => {
        const existing = frameSession.slots[idx];
        return existing && available.has(existing) ? existing : null;
      });
      const targetIndex = nextSlots.findIndex((id) => id === null);
      if (targetIndex >= 0) nextSlots[targetIndex] = res.photo.id;
      if (nextSlots.every((id) => id && available.has(id))) {
        const frames = nextSlots.map((id) => available.get(id!)!);
        setFrameSession({ preset: activeFramePreset, slots: Array(slotCount).fill(null) });
        return () => void handleCreatePieceFromPhotos(activeFramePreset, frames);
      }
      setFrameSession({ preset: activeFramePreset, slots: nextSlots });
    }
    if (res.rollCompleted) {
      playFilmAdvance();
      void triggerShutterHaptic("filmAdvance");
      if (snapshot.puristRollMode) {
        setContactSheetRollId(res.photo.rollId ?? activeRoll.id);
      } else {
        setNotice(`Roll complete · New ${getFilmStock(res.photo.recipe.stock).name}`);
      }
    }
  };

  const handleAttachCaptureMetadata = (
    photoId: string,
    patch: {
      subjectMaskDataUrl?: string;
      maskFileUri?: string;
      previewDataUrl?: string;
      autoTone?: RollPhotoItem["autoTone"];
      autoToneEnabled?: boolean;
      livePhotoVideoUri?: string;
      livePhotoWebPath?: string;
      livePhotoDone?: boolean;
    },
  ) => {
    void updateState((prev) => {
      const nextState = attachPhotoMaskAndMetadata(prev, photoId, patch);
      if (patch.autoTone === undefined && patch.autoToneEnabled === undefined) return nextState;
      const enabled = patch.autoToneEnabled ?? smartLightEnabled;
      return {
        ...nextState,
        photos: nextState.photos.map((photo) =>
          photo.id === photoId
            ? {
                ...photo,
                autoToneEnabled: enabled,
                recipe: {
                  ...photo.recipe,
                  ...(patch.autoTone ? { autoTone: patch.autoTone } : {}),
                  autoToneEnabled: enabled,
                },
              }
            : photo,
        ),
      };
    });
    if ((patch.livePhotoVideoUri || patch.livePhotoDone) && pendingLivePhotoAutoSaveRef.current.has(photoId)) {
      pendingLivePhotoAutoSaveRef.current.delete(photoId);
      const snapshot = latestState.current;
      const targetPhoto = snapshot.photos.find((p) => p.id === photoId);
      if (snapshot.autoSaveToPhotos && targetPhoto) {
        autoSaveCapturedPhoto(
          snapshot,
          {
            ...targetPhoto,
            ...(patch.livePhotoVideoUri ? { livePhotoVideoUri: patch.livePhotoVideoUri } : {}),
            ...(patch.livePhotoWebPath ? { livePhotoWebPath: patch.livePhotoWebPath } : {}),
          },
          patch.livePhotoVideoUri,
        );
      }
    }
  };
  handleAttachCaptureMetadataRef.current = handleAttachCaptureMetadata;

  const analyzeImportedPhotoBestEffort = (
    photoId: string,
    dataUrl: string,
    maskDataUrl?: string,
  ) => {
    if (typeof Image === "undefined" || !dataUrl) return;
    void (async () => {
      try {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.src = dataUrl;
        await img.decode();
        const maskImg = maskDataUrl
          ? await loadSubjectMaskImage(maskDataUrl).catch(() => undefined)
          : undefined;
        const autoTone = analyzeAutoTone(img, maskImg, {
          flashFired: false,
          frontCamera: false,
        });
        if (!autoTone) return;
        const enabled = smartLightEnabled;
        void updateState((prev) => ({
          ...prev,
          photos: prev.photos.map((p) => {
            if (p.id !== photoId) return p;
            const effectiveEnabled = p.recipe.autoToneEnabled ?? p.autoToneEnabled ?? enabled;
            return {
              ...p,
              autoTone,
              autoToneEnabled: effectiveEnabled,
              recipe: {
                ...p.recipe,
                autoTone,
                autoToneEnabled: effectiveEnabled,
              },
            };
          }),
        }));
      } catch {
        // Non-critical: photo stays cleanly usable without autoTone.
      }
    })();
  };

  const segmentImportedPhotoBestEffort = (photoId: string, dataUrl: string) => {
    if (!isNativeIosCameraSupported() || !dataUrl.startsWith("data:image/")) return;
    void TrouvailleCamera.segmentImage({ base64Jpeg: dataUrl })
      .then((res) => {
        if (!res.maskBase64) return;
        void updateState((prev) => ({
          ...prev,
          photos: prev.photos.map((p) =>
            p.id === photoId ? { ...p, subjectMaskDataUrl: res.maskBase64 } : p,
          ),
        }));
        analyzeImportedPhotoBestEffort(photoId, dataUrl, res.maskBase64);
      })
      .catch(() => undefined);
  };

  const handleCaptureVideo = (payload: {
    posterDataUrl: string;
    recipe: RecipeValues;
    videoUri?: string;
    videoFilePath?: string;
    videoMeta: VideoMediaMeta;
  }): RollPhotoItem => {
    const res = captureFrameToActiveRoll(latestState.current, payload.posterDataUrl, payload.recipe, {
      mediaType: "video",
      videoUri: payload.videoUri,
      videoFilePath: payload.videoFilePath,
      videoMeta: payload.videoMeta,
    });
    void updateState(() => res.nextState, true);
    setActivePhotoId(res.photo.id);
    trackFunnelEvent("first_capture");
    if (res.rollCompleted) {
      playFilmAdvance();
      void triggerShutterHaptic("filmAdvance");
      if (latestState.current.puristRollMode) {
        setContactSheetRollId(res.photo.rollId ?? activeRoll.id);
      } else {
        setNotice(`Roll complete · New ${getFilmStock(res.photo.recipe.stock).name}`);
      }
    }
    return res.photo;
  };

  const handleImportVideos = (videos: ImportedVideoPayload[], openSingle: boolean) => {
    if (!videos.length) return;
    let firstImported: RollPhotoItem | undefined;
    const promise = updateState((current) => videos.reduceRight((next, item) => {
      const res = importPhotoToRoll(
        next,
        item.posterDataUrl,
        activeRoll.stock,
        undefined,
        undefined,
        item.caption,
        {
          mediaType: "video",
          videoUri: item.videoUri,
          videoFilePath: item.videoFilePath,
          videoMeta: item.videoMeta,
        },
      );
      firstImported = res.photo;
      return res.nextState;
    }, current), true);
    if (openSingle && videos.length === 1 && firstImported) {
      setActivePhotoId(firstImported.id);
      setDevelopFrom(previousTab);
      setScreen("develop");
    }
    return promise;
  };

  const handleImportPhoto = (
    input: string | ImportedPhotoPayload,
    stock: FilmStockId = activeRoll.stock,
    recipe?: RecipeValues,
  ) => {
    const payload: ImportedPhotoPayload = typeof input === "string" ? { originalDataUrl: input } : input;
    const res = importPhotoToRoll(
      latestState.current,
      payload.originalDataUrl,
      stock,
      recipe,
      undefined,
      undefined,
      {
        photoFileUri: payload.photoFileUri,
        masterFileUri: payload.masterFileUri,
        depthFileUri: payload.depthFileUri,
      },
    );
    void updateState(() => res.nextState);
    analyzeImportedPhotoBestEffort(res.photo.id, payload.originalDataUrl);
    segmentImportedPhotoBestEffort(res.photo.id, payload.originalDataUrl);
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
    if (activePhoto.id === studioPhoto?.id) {
      setStudioPhoto({ ...studioPhoto, recipe });
    } else if (draftSamplePhotos.some((p) => p.id === activePhoto.id)) {
      setDraftSamplePhotos((prev) => prev.map((p) => (p.id === activePhoto.id ? { ...p, recipe } : p)));
    } else {
      void updateState((prev) => updatePhotoRecipe(prev, activePhoto.id, recipe));
    }
  };

  const handleUpdateActiveVideoMeta = (patch: Partial<VideoMediaMeta>) => {
    if (!activePhoto) return;
    void updateState((prev) => updatePhotoVideoMeta(prev, activePhoto.id, patch));
  };

  const handleCreatePieceFromPhotos = async (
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
    let framePresetsMod: typeof import("@/lib/framePresets");
    try {
      framePresetsMod = await import("@/lib/framePresets");
    } catch {
      return;
    }
    setComposeFrom(screen);
    const preset = framePresetsMod.getCameraFramePreset(layout);
    const defaults = framePresetsMod.getDefaultTextFields(layout);
    const id = `piece_${crypto.randomUUID?.() ?? Date.now().toString(36)}`;
    const firstVideo = photos.find((p) => p.mediaType === "video");
    draftSession.current = id;
    draftAnchor.current = photos[0].id;
    setDraftSamplePhotos(sample ? photos : []);
    setDraft({
      id,
      title: overrides?.title !== undefined ? overrides.title : defaults.title,
      subtitle: overrides?.subtitle !== undefined ? overrides.subtitle : defaults.subtitle,
      textFields: Object.keys(defaults.textFields).length ? defaults.textFields : undefined,
      showTitle: true,
      showCredits: !preset,
      layout,
      aspect: preset?.aspect ?? "4:5",
      titleFont: layout === "polaroid-script"
        ? "handwritten"
        : "instrument-italic",
      paperTone: overrides?.paperTone ?? preset?.defaultTone,
      stockOverride: overrides?.stockOverride,
      photoIds: photos.map((photo) => photo.id),
      ...(firstVideo ? {
        mediaType: "video" as const,
        videoAudioMode: "primary" as const,
        videoAudioSlot: 0,
        videoDurationMode: "longest" as const,
        videoFps: firstVideo.videoMeta?.fps ?? 24,
      } : {}),
    });
    setSharePiece(null);
    setScreen("compose");
  };

  const handleOpenVideoInCompose = (videoPhoto: RollPhotoItem) => {
    const layout: ComposeLayout = videoPhoto.videoMeta?.gateWeave
      ? "super-8"
      : (videoPhoto.videoMeta?.width ?? 0) > (videoPhoto.videoMeta?.height ?? 0)
        ? "cinema"
        : "sprocket-135";
    void handleCreatePieceFromPhotos(layout, [videoPhoto]);
  };

  const handleUseTemplate = async (options: TemplateLaunchOptions) => {
    let framePresetsMod: typeof import("@/lib/framePresets");
    try {
      framePresetsMod = await import("@/lib/framePresets");
    } catch {
      return;
    }
    const { createFramePreviewPhotos, getCameraFramePreset, getPresetPhotoBounds } = framePresetsMod;
    const preset = getCameraFramePreset(options.preset);
    if (!preset) return;
    const baseRecipe = state.photos[0]?.recipe ?? createDefaultRecipe(activeRoll.stock, false);
    const chosen = options.useSamples
      ? createFramePreviewPhotos(options.preset, baseRecipe)
      : options.photoIds
        ? options.photoIds.map((id) => composeSources.get(id)).filter((photo): photo is RollPhotoItem => Boolean(photo))
        : state.photos.slice(0, getPresetPhotoBounds(preset.id).max);
    await handleCreatePieceFromPhotos(options.preset, chosen, options.useSamples, {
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
      const temp = next[fromIndex];
      next[fromIndex] = next[toIndex];
      next[toIndex] = temp;
      return { ...current, photoIds: next };
    });
  };

  const reorderDraftPhotos = (fromIndex: number, toIndex: number) => {
    setDraft((current) => {
      if (!current || fromIndex === toIndex) return current;
      if (fromIndex < 0 || toIndex < 0 || fromIndex >= current.photoIds.length || toIndex >= current.photoIds.length) return current;
      const next = [...current.photoIds];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return { ...current, photoIds: next };
    });
  };

  const replaceDraftPhoto = (slotIndex: number, photoId: string) => {
    setDraft((current) => {
      if (!current) return current;
      const next = [...current.photoIds];
      if (slotIndex >= 0 && slotIndex < next.length) {
        next[slotIndex] = photoId;
      } else {
        next.push(photoId);
      }
      return { ...current, photoIds: next };
    });
  };

  const importDraftPhoto = (expectedDraftId: string, dataUrl: string) => {
    if (draftSession.current !== expectedDraftId) return;
    const input = importPhotoToRoll(latestState.current, dataUrl, composePhotos[0]?.recipe.stock ?? activeRoll.stock);
    void updateState(() => input.nextState);
    analyzeImportedPhotoBestEffort(input.photo.id, dataUrl);
    segmentImportedPhotoBestEffort(input.photo.id, dataUrl);
    addDraftPhoto(input.photo.id);
  };

  const importDraftVideo = (
    expectedDraftId: string,
    payload: ImportedVideoPayload & { replaceSlotIndex?: number },
  ) => {
    if (draftSession.current !== expectedDraftId) return;
    const input = importPhotoToRoll(
      latestState.current,
      payload.posterDataUrl,
      composePhotos[0]?.recipe.stock ?? activeRoll.stock,
      undefined,
      undefined,
      payload.caption,
      {
        mediaType: "video",
        videoUri: payload.videoUri,
        videoFilePath: payload.videoFilePath,
        videoMeta: payload.videoMeta,
      },
    );
    void updateState(() => input.nextState, true);
    if (typeof payload.replaceSlotIndex === "number") {
      replaceDraftPhoto(payload.replaceSlotIndex, input.photo.id);
    } else {
      addDraftPhoto(input.photo.id);
    }
  };

  const finalizePiece = (piece: ComposedPosterItem) => {
    const samples = [...draftSamplePhotos, ...(studioPhoto ? [studioPhoto] : [])];
    const sampleSources = samples.filter((photo) => piece.photoIds.includes(photo.id));
    return { ...piece, sampleSources: sampleSources.length ? sampleSources : undefined };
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
      current.mediaType === piece.mediaType &&
      current.videoUri === piece.videoUri &&
      current.videoFilePath === piece.videoFilePath &&
      current.layout === piece.layout &&
      JSON.stringify(current.recipe) === JSON.stringify(piece.recipe) ? current : linked);
    setScreen("share");
  };

  const handleAuthenticated = (profile: CreatorProfile) => {
    void updateState((prev) => setCreatorProfile(prev, profile), true);
    const cb = pendingAuthCallbackRef.current;
    pendingAuthCallbackRef.current = null;
    if (cb) cb(profile);
  };

  const showPrimaryTabBar = !onboardingOpen && (screen === "roll" || screen === "templates" || screen === "profile");

  const tabBarVariant = effectiveIsDark ? "dark" : "light";

  if (!libraryReady || !onboardingReady) {
    return <main className="app-shell screen-dark-locked grid place-content-center" aria-busy="true"><h1 className="capture-wordmark">Trouvaille</h1></main>;
  }

  return (
    <div className="app-shell">
      {!onboardingOpen && screen === "capture" && (
        <CaptureScreen
          activeRoll={activeRoll}
          lastPhoto={state.photos[0]}
          resumeCamera={resumeCamera}
          onCameraConnected={setResumeCamera}
          onCaptureFrame={handleCaptureFrame}
          onAttachCaptureMetadata={handleAttachCaptureMetadata}
          onCaptureVideo={handleCaptureVideo}
          onDevelopPhoto={handleOpenPhotoInDevelop}
          onOpenVideoInCompose={handleOpenVideoInCompose}
          framePreset={frameSession.preset}
          capturedForPreset={frameSessionPhotos.filter(Boolean).length}
          capturedSlotPhotos={frameSessionPhotos}
          onRetakeFrameSlot={(index) => setFrameSession((current) => ({
            ...current,
            slots: current.slots.map((id, i) => (i === index ? null : id)),
          }))}
          looks={captureLooks}
          onChangeLooks={(looks) => setCaptureLooks(dualPreset ? looks : trimLookLayersToSingle(looks))}
          finishingWash={finishingWash}
          onChangeFinishingWash={handleChangeFinishingWash}
          dualPreset={dualPreset}
          hasPro={hasPro}
          appHandlesLivePhotoReady
          onOpenPro={openPro}
          getCustomLutAccess={getCustomLutAccess}
          onCommitCustomLut={commitCustomLut}
          getProCaptureAccess={getProCaptureAccess}
          onCommitProCapture={commitProCapture}
          onToggleDualPreset={handleToggleDualPreset}
          smartLightEnabled={smartLightEnabled}
          soundEnabled={soundEnabled}
          onToggleSound={(val) => void updateState((prev) => setSoundPreference(prev, val))}
          hapticsEnabled={hapticsEnabled}
          onToggleHaptics={(val) => void updateState((prev) => setHapticsPreference(prev, val))}
          showFocalTag={showFocalTag}
          onToggleShowFocalTag={(val) => void updateState((prev) => setShowFocalTagPreference(prev, val))}
          histogramEnabled={histogramEnabled}
          onToggleHistogram={() => void updateState((prev) => setHistogramPreference(prev, !histogramEnabled))}
          zebraEnabled={zebraEnabled}
          onToggleZebra={() => void updateState((prev) => setZebraPreference(prev, !zebraEnabled))}
          finderStyle={finderStyle}
          onChangeFinderStyle={(style) => void updateState((prev) => setFinderStylePreference(prev, style))}
          highResExport={exportQuality === "high"}
          exportFormat={exportFormat}
          onChangeExportFormat={(fmt) => void updateState((prev) => setExportFormatPreference(prev, fmt))}
          puristRollMode={puristRollMode}
          onTogglePuristRollMode={(val) => void updateState((prev) => setPuristRollModePreference(prev, val))}
          autoSaveToPhotos={autoSaveToPhotos}
          onToggleAutoSaveToPhotos={(val) => void updateState((prev) => setAutoSaveToPhotosPreference(prev, val))}
          hdrFilm={hdrFilm}
          onToggleHdrFilm={(val) => void updateState((prev) => setHdrFilmPreference(prev, val))}
          wideColor={wideColor}
          onToggleWideColor={(val) => void updateState((prev) => setWideColorPreference(prev, val))}
          mirrorCamera={state.mirrorCamera !== false}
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
          onSaveLook={(name, recipe) => handleSaveLook(name, recipe)}
          onDeleteSavedLook={(id) => void updateState((prev) => deleteSavedLook(prev, id))}
          onChangeFramePreset={(preset) => {
            const seq = ++framePresetSeqRef.current;
            if (!preset) {
              setFrameSession({ preset: undefined, slots: [] });
              return;
            }
            void import("@/lib/framePresets").then(({ getCameraFramePreset }) => {
              if (seq !== framePresetSeqRef.current) return;
              setFrameSession((current) => current.preset === preset
                ? current
                : { preset, slots: Array(getCameraFramePreset(preset)?.count ?? 0).fill(null) });
            }).catch(() => undefined);
          }}
          onPreviewFramePreset={(preset, recipe) => {
            void import("@/lib/framePresets").then(({ createFramePreviewPhotos }) =>
              handleCreatePieceFromPhotos(preset, createFramePreviewPhotos(preset, recipe), true),
            ).catch(() => undefined);
          }}
          onTryStudio={handleTryStudio}
          onImportPhoto={handleImportPhoto}
          onRequestSwitchStock={handleRequestSwitchStock}
          onConfirmSwitchStock={handleConfirmSwitchStock}
          onOpenContactSheet={() => setContactSheetRollId(activeRoll.id)}
          onOpenRoll={() => handleSelectPrimaryTab("roll")}
          onOpenTemplates={() => handleSelectPrimaryTab("templates")}
        />
      )}

      <Suspense fallback={<div className="screen-dark-locked h-full" aria-busy="true" />}>
      {screen === "roll" && (
        <RollScreen
          photos={state.photos}
          posters={state.posters}
          dark={effectiveIsDark}
          activeRoll={activeRoll}
          parkedRolls={parkedRolls}
          onSelectPhoto={handleOpenPhotoInDevelop}
          onComposeSelected={(layout, photos) => void handleCreatePieceFromPhotos(layout, photos)}
          onImportPhotos={(items, openSingle) => {
            const payloads: ImportedPhotoPayload[] = items.map((item) =>
              typeof item === "string" ? { originalDataUrl: item } : item,
            );
            if (openSingle && payloads.length === 1) handleImportPhoto(payloads[0], activeRoll.stock);
            else if (payloads.length) {
              const imported: { id: string; url: string }[] = [];
              const promise = updateState((current) => payloads.reduceRight((next, item) => {
                const res = importPhotoToRoll(next, item.originalDataUrl, activeRoll.stock, undefined, undefined, undefined, {
                  photoFileUri: item.photoFileUri,
                  masterFileUri: item.masterFileUri,
                  depthFileUri: item.depthFileUri,
                });
                imported.push({ id: res.photo.id, url: item.originalDataUrl });
                return res.nextState;
              }, current), true);
              for (const item of imported) {
                analyzeImportedPhotoBestEffort(item.id, item.url);
                segmentImportedPhotoBestEffort(item.id, item.url);
              }
              return promise;
            }
          }}
          onImportVideos={handleImportVideos}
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
            setNotice("Look copied");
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
              slots: cur.slots.map((id) => (id && photoIds.includes(id) ? null : id)),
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
          onUseTemplate={(options) => void handleUseTemplate(options)}
          onShootWithFrame={(preset) => {
            const seq = ++framePresetSeqRef.current;
            void import("@/lib/framePresets").then(({ getCameraFramePreset }) => {
              if (seq !== framePresetSeqRef.current) return;
              const count = getCameraFramePreset(preset)?.count ?? 0;
              setFrameSession({ preset, slots: Array(count).fill(null) });
              handleSelectPrimaryTab("capture");
            }).catch(() => undefined);
          }}
        />
      )}

      {screen === "develop" && activePhoto && (() => {
        const photoIdx = state.photos.findIndex((p) => p.id === activePhoto.id);
        return (
          <DevelopScreen
            photo={activePhoto}
            dualPreset={dualPreset}
            canExportFullResolution={hasPro}
            exportFormat={exportFormat}
            hdrFilm={hdrFilm}
            wideColor={wideColor}
            savedLooks={state.savedLooks ?? []}
            onSaveLook={(name, recipe) => handleSaveLook(name, recipe)}
            onOpenPro={openPro}
            getExportAccess={getExportAccess}
            onCommitExport={commitExport}
            getCustomLutAccess={getCustomLutAccess}
            onCommitCustomLut={commitCustomLut}
            copiedRecipe={copiedRecipe}
            authorHandle={state.profile?.handle}
            onCopyRecipe={(rec) => {
              setCopiedRecipe(rec);
              setNotice("Look copied");
            }}
            onUpdateRecipe={handleUpdateActiveRecipe}
            onUpdateVideoMeta={handleUpdateActiveVideoMeta}
            onBack={() => setScreen(developFrom)}
            onCompose={() => {
              if (developFrom === "compose" && draft) {
                setScreen("compose");
              } else if (activePhoto.mediaType === "video") {
                handleOpenVideoInCompose(activePhoto);
              } else {
                void handleCreatePieceFromPhotos("sprocket-135", [activePhoto]);
              }
            }}
            onPrevPhoto={photoIdx > 0 ? () => setActivePhotoId(state.photos[photoIdx - 1].id) : undefined}
            onNextPhoto={photoIdx >= 0 && photoIdx < state.photos.length - 1 ? () => setActivePhotoId(state.photos[photoIdx + 1].id) : undefined}
            onDeletePhoto={photoIdx >= 0 ? () => {
              const snap = latestState.current;
              const removedId = activePhoto.id;
              const neighbor = state.photos[photoIdx + 1]?.id ?? state.photos[photoIdx - 1]?.id ?? "";
              void updateState((prev) => deleteRollPhotos(prev, [removedId]), true);
              setActivePhotoId(neighbor);
              if (!neighbor) setScreen(developFrom);
              showUndoToast("Deleted photo", snap);
            } : undefined}
          />
        );
      })()}

      {screen === "compose" && draft && (
        <ComposeScreen
          draft={draft}
          photos={composePhotos}
          savedPreview={composeFrom === "share" ? sharePiece?.renderedDataUrl : undefined}
          rollPhotos={state.photos}
          highResExport={exportQuality === "high"}
          exportFormat={exportFormat}
          authorHandle={colophonEnabled ? state.profile?.handle : undefined}
          onOpenPro={openPro}
          getExportAccess={getComposeAccess}
          onCommitExport={commitComposeExport}
          onDraftChange={(changes) => setDraft((current) => current && { ...current, ...changes })}
          onAddPhoto={addDraftPhoto}
          onReplacePhoto={replaceDraftPhoto}
          onRemovePhoto={(photoId) => setDraft((current) => current && { ...current, photoIds: current.photoIds.filter((id) => id !== photoId) })}
          onSwapPhotos={swapDraftPhotos}
          onReorderPhotos={reorderDraftPhotos}
          onImportPhoto={(url) => importDraftPhoto(draft.id, url)}
          onImportVideo={(payload) => importDraftVideo(draft.id, payload)}
          onEditPhoto={(photoId) => {
            setActivePhotoId(photoId);
            setDevelopFrom("compose");
            setScreen("develop");
          }}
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
            key={`${sharePiece.id}-${sharePiece.createdAt}-${sharePiece.videoUri ?? ""}`}
            piece={sharePiece}
            exportFormat={exportFormat}
            getExportAccess={getComposeAccess}
            onCommitExport={commitComposeExport}
            onOpenPro={openPro}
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
                textFields: sharePiece.textFields,
                showTitle: sharePiece.showTitle ?? true,
                layout: sharePiece.layout,
                aspect: sharePiece.aspect,
                titleFont: sharePiece.titleFont,
                paperTone: sharePiece.paperTone,
                showCredits: sharePiece.showCredits,
                stockOverride: sharePiece.stockOverride,
                moodOverride: sharePiece.moodOverride,
                toneOverride: sharePiece.toneOverride,
                photoOffsets: sharePiece.photoOffsets,
                photoIds: sharePiece.photoIds,
                mediaType: sharePiece.mediaType,
                videoUri: sharePiece.videoUri,
                videoFilePath: sharePiece.videoFilePath,
                videoDuration: sharePiece.videoDuration,
                videoAudioMode: sharePiece.videoAudioMode,
                videoAudioSlot: sharePiece.videoAudioSlot,
                videoDurationMode: sharePiece.videoDurationMode,
                videoFps: sharePiece.videoFps,
              });
              setComposeFrom("share");
              setScreen("compose");
            }}
          />
        </div>
      )}

      {screen === "profile" && (
        <ProfileScreen
          dark={effectiveIsDark}
          supportUrl={`${website}/support`}
          privacyUrl={privacyUrl}
          termsUrl={`${website}/terms`}
          profile={state.profile}
          savedLooks={state.savedLooks ?? []}
          photoCount={state.photos.length}
          rollCount={state.rolls.length}
          pieceCount={state.posters.length}
          latestPhoto={state.photos[0]}
          activeRoll={activeRoll}
          parkedRolls={parkedRolls}
          finderStyle={finderStyle}
          mirrorCamera={state.mirrorCamera !== false}
          soundEnabled={soundEnabled}
          hapticsEnabled={hapticsEnabled}
          preserveCameraSettings={preserveCameraSettings}
          highResExport={exportQuality === "high"}
          colophonEnabled={colophonEnabled}
          onChangeFinderStyle={(style) => void updateState((prev) => setFinderStylePreference(prev, style))}
          onToggleMirror={(val) => void updateState((prev) => setMirrorPreference(prev, val))}
          onToggleSound={(val) => void updateState((prev) => setSoundPreference(prev, val))}
          onToggleHaptics={(val) => void updateState((prev) => setHapticsPreference(prev, val))}
          onTogglePreserveCameraSettings={(val) => void updateState((prev) => setPreserveCameraSettingsPreference(prev, val))}
          onToggleColophon={(val) => void updateState((prev) => setColophonPreference(prev, val))}
          onImportLook={handleSaveLook}
          onResumeParkedRoll={(stock) => {
            void updateState((prev) => confirmSwitchRollStock(prev, stock));
            handleSelectPrimaryTab("capture");
          }}
          onOpenContactSheet={() => setContactSheetRollId(activeRoll.id)}
          onOpenRoll={() => handleSelectPrimaryTab("roll")}
          onOpenGallery={() => handleSelectPrimaryTab("templates")}
          hasPro={hasPro}
          onOpenPro={openPro}
          getCustomLutAccess={getCustomLutAccess}
          onCommitCustomLut={commitCustomLut}
          theme={state.theme}
          onChangeTheme={(t) => void updateState((prev) => setThemePreference(prev, t))}
          onOpenAuth={() => setAuthModalOpen(true)}
          onUpdateProfile={(p) => {
            if (p) { void updateState((prev) => setCreatorProfile(prev, p), true); return; }
            const current = latestState.current.profile;
            void signOutCreator(current).then(() => {
              setProStatus(undefined);
              return updateState((prev) => clearLocalCreatorSession(prev), true);
            }).catch(() => setNotice("Couldn’t sign out"));
          }}
          onSelectSavedLook={(look) => handleTryStudio(look.recipe)}
          onDeleteSavedLook={(id) => void updateState((prev) => deleteSavedLook(prev, id), true)}
          onAccountDeleted={() => {
            setProStatus(undefined);
            window.clearTimeout(undoTimer.current);
            undoTimer.current = undefined;
            const pendingUndo = undoToastRef.current;
            undoToastRef.current = undefined;
            setUndoToast(undefined);
            if (pendingUndo) flushUndoPurge(pendingUndo);
            void updateState(clearLocalCreatorSession, true);
          }}
        />
      )}
      </Suspense>

      {showPrimaryTabBar && (
        <BottomTabBar
          activeTab={screen}
          onSelect={handleSelectPrimaryTab}
          variant={tabBarVariant}
        />
      )}

      {contactSheetRollId !== null && (
        <Suspense fallback={null}>
          <ContactSheetModal
            open
            dark={effectiveIsDark}
            placement={screen === "capture" ? "top" : "bottom"}
            roll={contactSheetRoll}
            frames={contactSheetFrames}
            onClose={() => setContactSheetRollId(null)}
            onCreatePiece={(layout, photos) => void handleCreatePieceFromPhotos(layout, photos)}
            onStartFreshRoll={() => {
              void updateState((prev) => closeRollEarly(prev, contactSheetRoll.id));
              setContactSheetRollId(null);
            }}
            onOpenPhotoInDevelop={handleOpenPhotoInDevelop}
            onOpenSampleInDevelop={handleOpenStudioPhoto}
          />
        </Suspense>
      )}

      {onboardingOpen && (
        <Suspense fallback={<div className="screen-dark-locked h-full" aria-busy="true" />}>
          <OnboardingFlow
            ownerId={ownerId}
            privacyUrl={privacyUrl}
            onComplete={handleCompleteOnboarding}
            onProActivated={(ownerKey, info) => {
              if (ownerKey === activeBillingKey) {
                setProStatus((prev) => ({
                  ownerKey,
                  active: true,
                  originalApplicationVersion: prev?.originalApplicationVersion ?? null,
                }));
              }
              trackFunnelEvent(info.kind, { productId: info.productId });
            }}
            onProRestored={(ownerKey) => {
              if (ownerKey === activeBillingKey) {
                setProStatus((prev) => ({
                  ownerKey,
                  active: true,
                  originalApplicationVersion: prev?.originalApplicationVersion ?? null,
                }));
              }
            }}
          />
        </Suspense>
      )}

      {proOpen && (
        <Suspense fallback={null}>
          <ProSheet
            key={activeBillingKey}
            ownerId={ownerId}
            active={hasPro}
            context={proContext}
            appearance={effectiveIsDark ? "dark" : "light"}
            privacyUrl={privacyUrl}
            onClose={() => setProOpen(false)}
            onStatus={(ownerKey, active) => {
              if (ownerKey === activeBillingKey) {
                setProStatus((prev) => ({
                  ownerKey,
                  active,
                  originalApplicationVersion: prev?.originalApplicationVersion ?? null,
                }));
              }
            }}
            onActivated={(info) => {
              trackFunnelEvent(info.kind, { productId: info.productId });
            }}
          />
        </Suspense>
      )}
      {authModalOpen && (
        <Suspense fallback={null}>
          <AuthPage
            privacyUrl={privacyUrl}
            termsUrl={website + "/terms"}
            supportUrl={website + "/support"}
            onClose={() => {
              pendingAuthCallbackRef.current = null;
              setAuthModalOpen(false);
            }}
            onAuthenticated={handleAuthenticated}
          />
        </Suspense>
      )}
      {undoToast ? (
        <TopNotificationPill
          dark={effectiveIsDark}
          icon={undoToast.message.startsWith("Deleted") ? "trash" : "sparkle"}
          message={undoToast.message}
          actionLabel="Undo"
          onAction={() => {
            window.clearTimeout(undoTimer.current);
            const snap = undoToast.snapshot;
            undoToastRef.current = undefined;
            setUndoToast(undefined);
            void updateState(() => snap, true);
          }}
        />
      ) : notice ? (
        <TopNotificationPill
          dark={effectiveIsDark}
          role={/couldn’t|failed/i.test(notice) ? "alert" : "status"}
          tone={/couldn’t|failed/i.test(notice) ? "danger" : "neutral"}
          icon={/couldn’t|failed/i.test(notice) ? "alert" : /copied|recipe|roll complete/i.test(notice) ? "sparkle" : "check"}
          message={notice}
          onDismiss={() => setNotice("")}
        />
      ) : null}
    </div>
  );
}
