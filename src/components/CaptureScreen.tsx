import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Aperture, ArrowUpRight, Download, Film, ImagePlus, Images, LayoutTemplate, Mic, MicOff, RotateCcw, Scan, SlidersHorizontal, Square, Star, SwitchCamera, Trash2, Upload, Video, X, Zap, ZapOff } from "lucide-react";
import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import type { AutoTone, CameraFramePreset, CameraPreservedSettings, DateStampSettings, FilmRollSession, FilmStockId, FinderStyle, RecipeValues, RollPhotoItem, SavedLookPreset, TemplateCategory, WhiteBalancePreset } from "@/types";
import { analyzeAutoTone } from "@/lib/autoTone";
import { VIDEO_CADENCES, type VideoCadenceFps } from "@/lib/videoPresets";
import { MAX_CAMERA_ZOOM, MIN_CAMERA_ZOOM, clampCameraZoom, formatZoomFactor, getCaptureCrop } from "@/lib/captureFraming";
import { canUseCameraTorch, setCameraTorch, waitForRetinaFlashExposure, waitForTorchExposure } from "@/lib/cameraFlash";
import { encodeLut33ToBase64, parseCubeLutFile } from "@/lib/cubeLutParser";
import { createDefaultRecipe, FILM_STOCKS, getFilmStock } from "@/lib/filmStocks";
import { DEFAULT_OPTICS_INTENSITY, NEW_OPTICS_INTENSITY, type ActiveFilmOpticCategory, type FilmOpticId } from "@/lib/filmOptics";
import { createLayeredLookRecipe, createLookRecipe, extractLookLayersFromRecipe, getRecipeLookName, selectOpticLayer, updateLookLayers, type CameraLook, type CameraLookLayer } from "@/lib/cameraLooks";
import type { OpticsFrame } from "@/lib/filmOpticsRenderer";
import { bakeNativePreviewLook, DATE_STAMP_COLORS, formatFilmDateStamp, loadSubjectMaskImage, renderFilmFrameToCanvas, type FilmSourceImage } from "@/lib/filmEngine";
import { triggerHaptic, triggerSelectionHaptic } from "@/lib/haptics";
import { fetchNativeAsDataUrl, fetchNativeFrameBitmap, isNativeIosCameraSupported, TrouvailleCamera } from "@/lib/nativeCamera";
import { playFilmAdvance, playShutterSound } from "@/lib/soundEffects";
import { useTranslation } from "@/lib/i18n";
import { CAMERA_SAMPLE_IMAGE } from "@/lib/samplePhotos";
import { getCameraFramePreset, getPosterRatio, type TemplateSlotRect } from "@/lib/framePresets";
import { CameraFrameCards } from "./CameraFrameCards";
import { CaptureHistogram, CaptureZebraOverlay } from "./CaptureHistogram";
import { CameraSettingsDeck, WB_PRESETS, type FrameGuide } from "./CameraSettingsDeck";
import { CaptureHorizon } from "./CaptureHorizon";
import { FilmCanvas } from "./FilmCanvas";
import { FilmMoodPicker } from "./FilmMoodPicker";
import { FilmTonePicker } from "./FilmTonePicker";
import { OpticPresetPicker } from "./OpticPresetPicker";
import { GlassSheet } from "./GlassSheet";
import { ViewfinderLight } from "./ViewfinderLight";
import { LiveTemplateOverlay } from "./LiveTemplateOverlay";

interface CaptureScreenProps {
  activeRoll: FilmRollSession;
  lastPhoto?: RollPhotoItem;
  resumeCamera: boolean;
  onCameraConnected: (connected: boolean) => void;
  onCaptureFrame: (
    url: string,
    recipe: RecipeValues,
    previewDataUrl?: string,
    meta?: { rotation?: 0 | 90 | 180 | 270; maskDataUrl?: string },
  ) => (() => void) | void;
  framePreset?: CameraFramePreset;
  capturedForPreset: number;
  capturedSlotPhotos: readonly (RollPhotoItem | undefined)[];
  onRetakeFrameSlot: (index: number) => void;
  looks: CameraLookLayer[];
  onChangeLooks: (looks: CameraLookLayer[]) => void;
  dualPreset: boolean;
  hasPro?: boolean;
  onToggleDualPreset: (enabled: boolean) => void;
  soundEnabled: boolean;
  onToggleSound: (enabled: boolean) => void;
  hapticsEnabled: boolean;
  onToggleHaptics: (enabled: boolean) => void;
  showFocalTag: boolean;
  onToggleShowFocalTag: (enabled: boolean) => void;
  histogramEnabled?: boolean;
  onToggleHistogram?: () => void;
  zebraEnabled?: boolean;
  onToggleZebra?: () => void;
  finderStyle?: FinderStyle;
  onChangeFinderStyle?: (style: FinderStyle) => void;
  mirrorCamera?: boolean;
  cameraDateStamp?: DateStampSettings;
  onChangeDateStamp: (changes: Partial<DateStampSettings>) => void;
  onToggleMirror?: (enabled: boolean) => void;
  highResExport: boolean;
  onToggleHighResExport: (enabled: boolean) => void;
  preserveCameraSettings: boolean;
  onTogglePreserveCameraSettings: (enabled: boolean) => void;
  savedCameraPrefs?: CameraPreservedSettings;
  onChangeSavedCameraPrefs: (prefs: CameraPreservedSettings) => void;
  savedLooks: SavedLookPreset[];
  pinnedStocks: FilmStockId[];
  onTogglePinStock: (stock: FilmStockId) => void;
  onSaveLook: (name: string, recipe: RecipeValues) => void;
  onDeleteSavedLook: (id: string) => void;
  onChangeFramePreset: (preset?: CameraFramePreset) => void;
  onPreviewFramePreset: (preset: CameraFramePreset, recipe: RecipeValues) => void;
  onTryStudio: (recipe: RecipeValues) => void;
  onImportPhoto: (url: string, stock: FilmStockId, recipe: RecipeValues) => void;
  onRequestSwitchStock: (stock: FilmStockId) => {
    requiresConfirm: boolean;
    activeFrameCount: number;
    parkedMatchFrameCount: number;
  };
  onConfirmSwitchStock: (stock: FilmStockId) => void;
  onOpenContactSheet: () => void;
  onOpenRoll: () => void;
  onOpenTemplates: () => void;
}

type CameraStatus = "studio" | "starting" | "live" | "denied" | "unavailable";
type CapturePanel = "film" | "frame" | "settings";
const presetCategories = [{ id: "film", label: "Film" }, { id: "mood", label: "Mood" }, { id: "tone", label: "Tones" }, { id: "leak", label: "Leaks" }, { id: "flare", label: "Flare" }, { id: "saved", label: "Saved" }] as const;
const defaultDateStamp: DateStampSettings = { dateStamp: true };
const frameCategories: { id: TemplateCategory; label: string }[] = [{ id: "all", label: "All" }, { id: "film", label: "Film" }, { id: "cinema", label: "Cinema" }, { id: "editorial", label: "Editorial" }, { id: "strip", label: "Strip" }, { id: "archive", label: "Archive" }];
const frameRatios = { "3:4": 3 / 4, "4:5": 4 / 5, "1:1": 1, "9:16": 9 / 16 };
type FrameRatio = "full" | keyof typeof frameRatios;
const aspectChoices: FrameRatio[] = ["full", "3:4", "4:5", "1:1", "9:16"];
const quickZoomStops = [0.5, 1, 2, 3];
const filmPreviews = FILM_STOCKS.map((film) => createDefaultRecipe(film.id, false));
const originalPreview = createLookRecipe("aster-400", { kind: "original" });
type FocusMode = "continuous" | "single-shot";
type Point = { x: number; y: number };
type FocusCapabilities = MediaTrackCapabilities & { focusMode?: string[] };
type ZoomConstraints = MediaTrackConstraints & { zoom?: ConstrainDouble };
type OrientationWithPermission = typeof DeviceOrientationEvent & { requestPermission?: () => Promise<PermissionState> };

function readTrackZoom(track: MediaStreamTrack) {
  return (track.getSettings() as MediaTrackSettings & { zoom?: number }).zoom;
}

async function setTrackZoom(track: MediaStreamTrack, zoom: number) {
  if (Math.abs((readTrackZoom(track) ?? Infinity) - zoom) < 0.05) return;
  const constraints: ZoomConstraints = { ...track.getConstraints(), zoom: { exact: zoom } };
  await track.applyConstraints(constraints);
  if (Math.abs((readTrackZoom(track) ?? Infinity) - zoom) >= 0.05) {
    throw new Error("Camera zoom unavailable");
  }
}

function getFocusModes(track: MediaStreamTrack) {
  try {
    const supported = navigator.mediaDevices.getSupportedConstraints() as MediaTrackSupportedConstraints & { pointsOfInterest?: boolean };
    if (!supported.pointsOfInterest) return [];
    const modes = (track.getCapabilities() as FocusCapabilities).focusMode ?? [];
    return modes.filter((mode): mode is FocusMode => mode === "continuous" || mode === "single-shot");
  } catch {
    return [];
  }
}

function getViewfinderFrame(
  stage: DOMRect,
  frame: DOMRect,
  slot?: TemplateSlotRect,
): OpticsFrame {
  return {
    x: frame.left - stage.left + (slot?.x ?? 0) * frame.width,
    y: frame.top - stage.top + (slot?.y ?? 0) * frame.height,
    width: frame.width * (slot?.w ?? 1),
    height: frame.height * (slot?.h ?? 1),
  };
}

export function CaptureScreen({
  activeRoll, lastPhoto, resumeCamera, onCameraConnected, onCaptureFrame, onTryStudio, onImportPhoto, onRequestSwitchStock,
  onConfirmSwitchStock, onOpenContactSheet, onOpenRoll, onOpenTemplates,
  framePreset, capturedForPreset, capturedSlotPhotos, onRetakeFrameSlot, onChangeFramePreset, onPreviewFramePreset, looks, onChangeLooks, dualPreset, hasPro = false, onToggleDualPreset, soundEnabled, onToggleSound, hapticsEnabled, onToggleHaptics, showFocalTag, onToggleShowFocalTag, histogramEnabled = false, onToggleHistogram, zebraEnabled = false, onToggleZebra, finderStyle = "glass", onChangeFinderStyle, mirrorCamera = true, cameraDateStamp = defaultDateStamp, onChangeDateStamp, onToggleMirror, highResExport, onToggleHighResExport, preserveCameraSettings, onTogglePreserveCameraSettings, savedCameraPrefs, onChangeSavedCameraPrefs, savedLooks, pinnedStocks, onTogglePinStock, onSaveLook, onDeleteSavedLook,
}: CaptureScreenProps) {
  const { t } = useTranslation();
  const usingNative = isNativeIosCameraSupported();
  const initialPrefs = preserveCameraSettings ? savedCameraPrefs : undefined;
  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const viewfinder = useRef<HTMLCanvasElement>(null);
  const rawViewfinder = useRef<{ canvas: HTMLCanvasElement; frame: OpticsFrame }>(undefined);
  const importInput = useRef<HTMLInputElement>(null);
  const cubeInputRef = useRef<HTMLInputElement>(null);
  const firstExposureImgRef = useRef<HTMLImageElement>(null);
  const firstExposureUsedFlash = useRef(false);
  const nativeFrameRef = useRef<{ bitmap: ImageBitmap | HTMLImageElement; frontCamera: boolean }>(undefined);
  const nativePhotoSizeRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });
  const previewCapRef = useRef(1200);
  const renderEmaRef = useRef(16);
  const slowFramesRef = useRef(0);
  const fastFramesRef = useRef(0);
  const studioRedrawRef = useRef<() => void>(undefined);
  const selectedStock = useRef<HTMLButtonElement>(null);
  const restorePanelFocus = useRef<CapturePanel>(undefined);
  const flashTimer = useRef<number>(undefined);
  const torchExposure = useRef<AbortController>(undefined);
  const shutterTimer = useRef<number>(undefined);
  const zoomDialTimer = useRef<number>(undefined);
  const recordingTimer = useRef<number>(undefined);
  const mediaRecorder = useRef<MediaRecorder>(undefined);
  const micStreamRef = useRef<MediaStream>(undefined);
  const videoChunks = useRef<Blob[]>([]);
  const zoomDialRef = useRef<HTMLDivElement>(null);
  const changingLock = useRef(false);
  const lastSavedPrefsJson = useRef<string>(undefined);
  const zoomQueue = useRef(Promise.resolve());
  const [wantsCamera, setWantsCamera] = useState(() => resumeCamera || Capacitor.isNativePlatform());
  const [camera, setCamera] = useState<CameraStatus>(() => wantsCamera ? "starting" : "studio");
  const [attempt, setAttempt] = useState(0);
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [frontCamera, setFrontCamera] = useState(false);
  const [ratio, setRatio] = useState<FrameRatio>(() => initialPrefs?.ratio ?? "3:4");
  const [videoRatio, setVideoRatio] = useState(3 / 4);
  const [sampleRatio, setSampleRatio] = useState(9 / 16);
  const [effectiveZoom, setZoom] = useState(1);
  const [zoomDialOpen, setZoomDialOpen] = useState(false);
  const [ultraWideAvailable, setUltraWideAvailable] = useState(false);
  const [maxHardwareZoom, setMaxHardwareZoom] = useState(MAX_CAMERA_ZOOM);
  const [appliedLensZoom, setAppliedLensZoom] = useState(1);
  const [nativeHasFlash, setNativeHasFlash] = useState(false);
  const [retinaFlash, setRetinaFlash] = useState(false);
  const [customLut, setCustomLut] = useState<{ data: string; name: string }>();
  const { dateStamp, dateStyle, dateColor, datePosition } = cameraDateStamp;
  const [guide, setGuide] = useState<FrameGuide>(() => initialPrefs?.guide ?? "off");
  const [levelEnabled, setLevelEnabled] = useState(() => Boolean(initialPrefs?.levelEnabled));
  const [orientationAllowed, setOrientationAllowed] = useState(
    () => typeof window !== "undefined" && typeof (window.DeviceOrientationEvent as OrientationWithPermission | undefined)?.requestPermission !== "function",
  );
  const [focusModes, setFocusModes] = useState<FocusMode[]>([]);
  const [lockedPoint, setLockedPoint] = useState<Point>();
  const [lightOffset, setLightOffset] = useState(0);
  const [wbPreset, setWbPreset] = useState<WhiteBalancePreset>(() => initialPrefs?.wbPreset ?? "auto");
  const [grainOverride, setGrainOverride] = useState<number>();
  const [fadeOverride, setFadeOverride] = useState<number>();
  const [halationOverride, setHalationOverride] = useState<number>();
  const [bloomOverride, setBloomOverride] = useState<number>();
  const [tempOverride, setTempOverride] = useState<number | undefined>(() => initialPrefs?.tempOverride);
  const [tintOverride, setTintOverride] = useState<number | undefined>(() => initialPrefs?.tintOverride);
  const [contrastOverride, setContrastOverride] = useState<number>();
  const [vignetteOverride, setVignetteOverride] = useState<number>();
  const [opticsIntensity, setOpticsIntensity] = useState(NEW_OPTICS_INTENSITY);
  const [opticsSeed, setOpticsSeed] = useState(() => Math.floor(Math.random() * 0xffffffff));
  const [lookVersion, setLookVersion] = useState<RecipeValues["engineVersion"]>(3);
  const [opticPreviewUrl, setOpticPreviewUrl] = useState<string>();
  const [doubleExposure, setDoubleExposure] = useState(() => Boolean(initialPrefs?.doubleExposure));
  const [doubleBlend, setDoubleBlend] = useState<"screen" | "lighten" | "soft-light">("screen");
  const [doubleOpacity, setDoubleOpacity] = useState<number>(0.65);
  const [firstExposure, setFirstExposure] = useState<string>();
  const [captureProfile, setCaptureProfile] = useState<"natural" | "raw">(() => initialPrefs?.captureProfile ?? "natural");
  const [rawAvailable, setRawAvailable] = useState(false);
  const [nativePreviewEnabled, setNativePreviewEnabled] = useState(false);
  const lastNativeLookKeyRef = useRef<string | undefined>(undefined);
  const [cameraNotice, setCameraNotice] = useState("");
  const cameraNoticeTimer = useRef<number>(undefined);
  const [lookSavedNotice, setLookSavedNotice] = useState(false);
  const [videoMode, setVideoMode] = useState(false);
  const [videoFps, setVideoFps] = useState<VideoCadenceFps>(24);
  const [micEnabled, setMicEnabled] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [videoClip, setVideoClip] = useState<{ url: string; blob: Blob; ext: string }>();
  const [videoNotice, setVideoNotice] = useState("");
  const videoClipRef = useRef<{ url: string; blob: Blob; ext: string } | undefined>(undefined);
  const videoModeRef = useRef(videoMode);
  const videoFpsRef = useRef(videoFps);
  videoModeRef.current = videoMode;
  videoFpsRef.current = videoFps;
  const swipeStartY = useRef<number | null>(null);
  const [delay, setDelay] = useState(() => initialPrefs?.delay ?? 0);
  const [remaining, setRemaining] = useState(0);
  const [studioStock, setStudioStock] = useState(activeRoll.stock);
  const [panel, setPanel] = useState<CapturePanel>();
  const [presetCategory, setPresetCategory] = useState<(typeof presetCategories)[number]["id"]>("film");
  const dockOpen = panel === "film" || panel === "frame" || panel === "settings";
  const [frameTools, setFrameTools] = useState(false);
  const [frameCategory, setFrameCategory] = useState<TemplateCategory>("all");
  const [pending, setPending] = useState<{ stock: FilmStockId; count: number; parked: number; savedLook?: SavedLookPreset }>();
  const [flash, setFlash] = useState(false);
  const [flashEnabled, setFlashEnabled] = useState(false);
  const [hasTorch, setHasTorch] = useState(false);
  const [lighting, setLighting] = useState(false);
  const [importError, setImportError] = useState(false);
  const live = camera === "live";
  const nativePreviewActive = usingNative && live && nativePreviewEnabled && !videoMode && !(doubleExposure && Boolean(firstExposure));
  const nativePreviewActiveRef = useRef(nativePreviewActive);
  nativePreviewActiveRef.current = nativePreviewActive;
  const studio = camera === "studio" || camera === "unavailable" || camera === "denied";
  const mirrorPreview = live && frontCamera;
  const mirrorCapture = mirrorPreview && mirrorCamera;
  const stockId = live || camera === "starting" ? activeRoll.stock : studioStock;
  const stock = getFilmStock(stockId);
  const isOriginalLook = looks.length === 0;
  const hasStockLook = looks.some((item) => item.kind === "stock");
  const activeMoodId = looks.find((item) => item.kind === "mood")?.id;
  const activeToneId = looks.find((item) => item.kind === "tone")?.id;
  const activeOpticCat: ActiveFilmOpticCategory = presetCategory === "flare" ? "flare" : "leak";
  const getActiveOpticId = (category: ActiveFilmOpticCategory) =>
    looks.find(
      (item): item is Extract<CameraLookLayer, { kind: "optic" }> =>
        item.kind === "optic" && item.category === category,
    )?.id;
  const getLayerBadge = (predicate: (item: CameraLookLayer) => boolean) => {
    if (!dualPreset) return undefined;
    const index = looks.findIndex(predicate);
    return index >= 0 ? index + 1 : undefined;
  };
  const buildRecipe = useCallback((layers: readonly CameraLookLayer[], intensity: number) => {
    const base = createLayeredLookRecipe(stockId, layers, dateStamp, intensity);
    return {
      ...base,
      light: Math.min(100, Math.max(0, base.light + lightOffset)),
      grain: grainOverride ?? base.grain,
      fade: fadeOverride ?? base.fade,
      ...(typeof halationOverride === "number" ? { halation: halationOverride } : {}),
      ...(typeof bloomOverride === "number" ? { bloom: bloomOverride } : {}),
      ...(typeof tempOverride === "number" ? { temp: tempOverride } : {}),
      ...(typeof tintOverride === "number" ? { tint: tintOverride } : {}),
      ...(typeof contrastOverride === "number" ? { contrast: contrastOverride } : {}),
      ...(typeof vignetteOverride === "number" ? { vignette: vignetteOverride } : {}),
      ...(customLut ? { customLutData: customLut.data, customLutName: customLut.name } : {}),
      opticsSeed,
      engineVersion: lookVersion,
      dateStamp,
      dateStyle,
      dateColor,
      datePosition,
    };
  }, [stockId, dateStamp, dateStyle, dateColor, datePosition, opticsSeed, lookVersion, lightOffset, grainOverride, fadeOverride, halationOverride, bloomOverride, tempOverride, tintOverride, contrastOverride, vignetteOverride, customLut]);
  const recipe = useMemo(() => buildRecipe(looks, opticsIntensity), [buildRecipe, looks, opticsIntensity]);
  const previewOptic = (id?: FilmOpticId) => buildRecipe(
    selectOpticLayer(looks, activeOpticCat, id, dualPreset),
    recipe.optics ? opticsIntensity : NEW_OPTICS_INTENSITY,
  );
  const selectOptic = (id?: FilmOpticId) => {
    if (id && !recipe.optics) setOpticsIntensity(NEW_OPTICS_INTENSITY);
    onChangeLooks(selectOpticLayer(looks, activeOpticCat, id, dualPreset));
    void triggerSelectionHaptic();
  };
  const full = activeRoll.frameIds.length >= activeRoll.frameLimit;
  const preset = framePreset && getCameraFramePreset(framePreset);
  const firstEmptySlot = capturedSlotPhotos.findIndex((item) => !item);
  const activeSlotIndex = preset
    ? (firstEmptySlot >= 0 ? firstEmptySlot : Math.min(capturedSlotPhotos.length, Math.max(0, preset.slots.length - 1)))
    : 0;
  const activeSlot = preset?.slots[activeSlotIndex];
  const fullFrame = !preset && ratio === "full";
  const sourceRatio = live ? videoRatio : sampleRatio;
  const captureRatio = preset ? getPosterRatio(preset.aspect) : (ratio === "full" ? sourceRatio : frameRatios[ratio]);
  const controlsDisabled = camera === "starting" || remaining > 0 || flash || lighting || retinaFlash;
  const flashAvailable = !live || hasTorch || nativeHasFlash || frontCamera;
  const flashArmed = flashAvailable && flashEnabled;
  const hasHardwareUltraWide = live && ultraWideAvailable;
  const hwZoomMin = hasHardwareUltraWide ? MIN_CAMERA_ZOOM : 1;
  const requestedLensZoom = live && (usingNative || hasHardwareUltraWide || maxHardwareZoom > 1)
    ? Math.min(maxHardwareZoom, Math.max(hwZoomMin, effectiveZoom))
    : 1;
  const residualZoom = Math.max(1, effectiveZoom / Math.max(1, appliedLensZoom));
  const switchingLens = live && Math.abs(requestedLensZoom - appliedLensZoom) >= 0.05;
  const canLockFocus = live && (usingNative || (focusModes.includes("continuous") && focusModes.includes("single-shot")));
  const stampDate = new Date().toISOString();
  const stampPalette = DATE_STAMP_COLORS[dateColor ?? "white"] ?? DATE_STAMP_COLORS.white;

  const applyZoom = (value: number) => {
    const next = clampCameraZoom(Math.max(hasHardwareUltraWide ? MIN_CAMERA_ZOOM : 1, value));
    if (Math.floor(effectiveZoom * 2) !== Math.floor(next * 2)) void triggerSelectionHaptic();
    setZoom(next);
  };

  const scheduleZoomClose = () => {
    window.clearTimeout(zoomDialTimer.current);
    zoomDialTimer.current = window.setTimeout(() => {
      if (!zoomDialRef.current?.querySelector(":focus-visible")) setZoomDialOpen(false);
    }, 1800);
  };

  const closeZoomDial = () => {
    window.clearTimeout(zoomDialTimer.current);
    setZoomDialOpen(false);
  };

  const updateVideoRatio = (video: HTMLVideoElement) => {
    if (video.videoWidth && video.videoHeight) setVideoRatio(video.videoWidth / video.videoHeight);
  };

  useEffect(() => {
    if (panel === "film" && presetCategory === "film") selectedStock.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [panel, presetCategory, stockId, hasStockLook, isOriginalLook]);

  const recipeRef = useRef(recipe);
  const residualZoomRef = useRef(residualZoom);
  const mirrorPreviewRef = useRef(mirrorPreview);
  const activeSlotRef = useRef(activeSlot);
  const doubleStateRef = useRef({ enabled: doubleExposure, blend: doubleBlend, opacity: doubleOpacity });
  recipeRef.current = recipe;
  residualZoomRef.current = residualZoom;
  mirrorPreviewRef.current = mirrorPreview;
  activeSlotRef.current = activeSlot;
  doubleStateRef.current = { enabled: doubleExposure, blend: doubleBlend, opacity: doubleOpacity };

  useEffect(() => {
    if (!preserveCameraSettings) {
      lastSavedPrefsJson.current = undefined;
      return;
    }
    const nextPrefs: CameraPreservedSettings = {
      ratio,
      guide,
      levelEnabled,
      showFocalTag,
      delay,
      wbPreset,
      tempOverride,
      tintOverride,
      doubleExposure,
      captureProfile,
    };
    const serialized = JSON.stringify(nextPrefs);
    if (serialized === lastSavedPrefsJson.current) return;
    lastSavedPrefsJson.current = serialized;
    onChangeSavedCameraPrefs(nextPrefs);
  }, [preserveCameraSettings, ratio, guide, levelEnabled, showFocalTag, delay, wbPreset, tempOverride, tintOverride, doubleExposure, captureProfile, onChangeSavedCameraPrefs]);

  useEffect(() => {
    if (!firstExposure) {
      firstExposureImgRef.current = null;
      studioRedrawRef.current?.();
      return;
    }
    const img = new Image();
    img.onload = () => {
      firstExposureImgRef.current = img;
      studioRedrawRef.current?.();
    };
    img.src = firstExposure;
    return () => { img.onload = null; };
  }, [firstExposure]);

  useEffect(() => {
    if (!wantsCamera) return;
    let cancelled = false;
    let stream: MediaStream | undefined;
    let torchRecheckTimer: number | undefined;
    let interruptedListener: { remove: () => Promise<void> } | undefined;
    const video = videoRef.current;

    async function connectNative() {
      try {
        const res = await TrouvailleCamera.start({ facing, captureProfile });
        if (cancelled) {
          void TrouvailleCamera.stop().catch(() => undefined);
          return;
        }
        setFrontCamera(res.frontCamera);
        if (res.width && res.height) setVideoRatio(res.width / res.height);
        nativePhotoSizeRef.current = {
          width: res.photoWidth || res.width || 3024,
          height: res.photoHeight || res.height || 4032,
        };
        const hasRaw = Boolean(res.rawAvailable);
        setRawAvailable(hasRaw);
        if (captureProfile === "raw" && !hasRaw) {
          setCaptureProfile("natural");
          setCameraNotice("RAW unavailable on this lens — using Natural");
          window.clearTimeout(cameraNoticeTimer.current);
          cameraNoticeTimer.current = window.setTimeout(() => setCameraNotice(""), 2600);
        }
        setUltraWideAvailable(res.ultraWideAvailable);
        setMaxHardwareZoom(Math.max(1, res.maxZoom || MAX_CAMERA_ZOOM));
        setHasTorch(res.hasTorch);
        setNativeHasFlash(res.hasFlash);
        setAppliedLensZoom(1);
        setZoom(1);
        setCamera("live");
        onCameraConnected(true);
        interruptedListener = await TrouvailleCamera.addListener("cameraInterrupted", ({ interrupted }) => {
          if (cancelled) return;
          if (!interrupted) setCamera("live");
        });
      } catch (error) {
        if (!cancelled) {
          setUltraWideAvailable(false);
          setNativeHasFlash(false);
          const msg = error instanceof Error ? error.message : String(error);
          setCamera(/DENIED/i.test(msg) ? "denied" : "unavailable");
        }
      }
    }

    async function connectWeb() {
      try {
        if (!navigator.mediaDevices?.getUserMedia || !video) throw new Error("Camera unavailable");
        const constraints: ZoomConstraints = {
          facingMode: facing,
          aspectRatio: { ideal: 4 / 3 },
          width: { ideal: 1920 },
          zoom: { ideal: 1 },
        };
        stream = await navigator.mediaDevices.getUserMedia({ video: constraints, audio: false });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        video.srcObject = stream;
        await video.play();
        if (cancelled) return;
        updateVideoRatio(video);
        const [track] = stream.getVideoTracks();
        const rawFacing = track?.getSettings().facingMode;
        const isFront = (rawFacing || facing) === "user";
        setFrontCamera(isFront);
        if (isFront) {
          setHasTorch(false);
        } else {
          const torchSupported = Boolean(track && canUseCameraTorch(track));
          setHasTorch(torchSupported);
          if (!torchSupported && track) {
            torchRecheckTimer = window.setTimeout(() => {
              if (!cancelled && track.readyState === "live" && canUseCameraTorch(track)) {
                setHasTorch(true);
              }
            }, 180);
          }
        }
        if (track) {
          setFocusModes(getFocusModes(track));
          let ultraWide = false;
          let hwMax = 1;
          try {
            const zoomCap = (track.getCapabilities() as MediaTrackCapabilities & { zoom?: { min?: number; max?: number } }).zoom;
            if ((zoomCap?.min ?? 1) <= 1 && (zoomCap?.max ?? 0) >= 1) {
              await setTrackZoom(track, 1);
              ultraWide = !isFront && (zoomCap?.min ?? 1) <= MIN_CAMERA_ZOOM;
              hwMax = !isFront && zoomCap?.max ? Math.min(MAX_CAMERA_ZOOM, zoomCap.max) : 1;
            }
          } catch {
            const actualZoom = readTrackZoom(track);
            if (actualZoom !== undefined && Math.abs(actualZoom - 1) >= 0.05) {
              throw new Error("Could not reset camera to the main lens");
            }
          }
          if (cancelled) return;
          setUltraWideAvailable(ultraWide);
          setMaxHardwareZoom(hwMax);
          track.onended = () => {
            if (cancelled) return;
            torchExposure.current?.abort();
            setLockedPoint(undefined);
            setUltraWideAvailable(false);
            setCamera("unavailable");
          };
        } else {
          setUltraWideAvailable(false);
          setMaxHardwareZoom(1);
        }
        setAppliedLensZoom(1);
        setZoom(1);
        setCamera("live");
        onCameraConnected(true);
      } catch (error) {
        stream?.getTracks().forEach((track) => track.stop());
        if (!cancelled) {
          setUltraWideAvailable(false);
          setCamera(error instanceof DOMException && error.name === "NotAllowedError" ? "denied" : "unavailable");
        }
      }
    }

    queueMicrotask(() => {
      if (cancelled) return;
      void (usingNative ? connectNative() : connectWeb());
    });
    return () => {
      cancelled = true;
      window.clearTimeout(torchRecheckTimer);
      void interruptedListener?.remove();
      if (usingNative) {
        if (nativeFrameRef.current && "close" in nativeFrameRef.current.bitmap) {
          nativeFrameRef.current.bitmap.close();
        }
        nativeFrameRef.current = undefined;
        void TrouvailleCamera.stop().catch(() => undefined);
      }
      stream?.getTracks().forEach((track) => track.stop());
      if (video) video.srcObject = null;
    };
  }, [wantsCamera, attempt, facing, captureProfile, onCameraConnected, usingNative]);

  useEffect(() => {
    if (!live || !usingNative) return;
    let cancelled = false;
    void TrouvailleCamera.setExposureBias({ ev: lightOffset / 12 }).catch(() => undefined);
    if (Math.abs(requestedLensZoom - appliedLensZoom) >= 0.05) {
      zoomQueue.current = zoomQueue.current.then(async () => {
        if (cancelled) return;
        try {
          const res = await TrouvailleCamera.setZoom({ zoom: requestedLensZoom });
          if (!cancelled) setAppliedLensZoom(res.zoom);
        } catch {
          // Hardware zoom unavailable; digital crop still handles residual zoom.
        }
      });
    }
    return () => { cancelled = true; };
  }, [live, usingNative, lightOffset, requestedLensZoom, appliedLensZoom]);

  useEffect(() => {
    if (usingNative || !live || (!hasHardwareUltraWide && maxHardwareZoom <= 1)) return;
    const track = (videoRef.current?.srcObject as MediaStream | null | undefined)?.getVideoTracks()[0];
    if (!track || track.readyState !== "live") return;
    let cancelled = false;
    zoomQueue.current = zoomQueue.current.then(async () => {
      if (cancelled || track.readyState !== "live") return;
      try {
        await setTrackZoom(track, requestedLensZoom);
        if (!cancelled) setAppliedLensZoom(requestedLensZoom);
      } catch {
        if (cancelled) return;
        try {
          await setTrackZoom(track, 1);
        } catch {
          if (cancelled) return;
          track.stop();
          setCamera("unavailable");
        }
        if (cancelled) return;
        setUltraWideAvailable(false);
        setMaxHardwareZoom(1);
        setAppliedLensZoom(1);
        setZoom(1);
      }
    });
    return () => { cancelled = true; };
  }, [usingNative, live, hasHardwareUltraWide, maxHardwareZoom, requestedLensZoom]);

  useEffect(() => {
    const video = videoRef.current;
    const canvas = viewfinder.current;
    const stage = stageRef.current;
    const captureFrame = frameRef.current;
    if (!canvas || !stage || !captureFrame || (!live && !studio)) return;

    const raw = document.createElement("canvas");
    const ctx = raw.getContext("2d");
    if (!ctx) return;

    const sample = studio ? new Image() : undefined;
    let bounds = stage.getBoundingClientRect();
    let frameRect = getViewfinderFrame(bounds, captureFrame.getBoundingClientRect(), activeSlotRef.current);
    let frame = 0;
    let last = -Infinity;
    let lastVideoTime = -1;
    let useVideoFrames = Boolean(!usingNative && video && typeof video.requestVideoFrameCallback === "function");
    let frameTimeout: number | undefined;
    let disposed = false;
    let nativeSeq = 0;
    const nativeAbort = new AbortController();

    function draw() {
      if (!canvas || !ctx || !bounds.width || !bounds.height || !frameRect.width || !frameRect.height) return;
      const curRecipe = recipeRef.current;
      const curZoom = residualZoomRef.current;
      const curMirror = mirrorPreviewRef.current;
      const dbl = doubleStateRef.current;

      const source: FilmSourceImage | undefined = live
        ? (usingNative ? nativeFrameRef.current?.bitmap : video ?? undefined)
        : sample;
      if (!source) return;
      const sourceSize = source instanceof HTMLVideoElement
        ? { width: source.videoWidth, height: source.videoHeight }
        : "naturalWidth" in source
          ? { width: source.naturalWidth, height: source.naturalHeight }
          : { width: source.width, height: source.height };
      if (!sourceSize.width || !sourceSize.height || (source instanceof HTMLVideoElement && source.readyState < 2)) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const targetWidth = Math.min(previewCapRef.current, Math.round(bounds.width * dpr));
      const targetHeight = Math.max(1, Math.round(targetWidth * bounds.height / bounds.width));
      const stageRect = { x: 0, y: 0, width: bounds.width, height: bounds.height };
      const crop = getCaptureCrop(sourceSize, bounds, stageRect, curZoom);
      if (raw.width !== targetWidth) raw.width = targetWidth;
      if (raw.height !== targetHeight) raw.height = targetHeight;

      ctx.save();
      if (curMirror) {
        ctx.translate(targetWidth, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(source, crop.x, crop.y, crop.width, crop.height, 0, 0, targetWidth, targetHeight);
      ctx.restore();

      const scaleX = targetWidth / bounds.width;
      const scaleY = targetHeight / bounds.height;
      const slot = {
        x: frameRect.x * scaleX,
        y: frameRect.y * scaleY,
        width: frameRect.width * scaleX,
        height: frameRect.height * scaleY,
      };
      if (dbl.enabled && firstExposureImgRef.current) {
        ctx.save();
        ctx.globalCompositeOperation = dbl.blend;
        ctx.globalAlpha = dbl.opacity;
        ctx.drawImage(firstExposureImgRef.current, slot.x, slot.y, slot.width, slot.height);
        ctx.restore();
      }
      rawViewfinder.current = { canvas: raw, frame: slot };
      const seed = live && curRecipe.engineVersion >= 2 ? Math.floor(performance.now() / 100) : undefined;
      const renderStart = performance.now();
      renderFilmFrameToCanvas(canvas, raw, curRecipe, {
        targetWidth,
        targetHeight,
        opticsFrame: slot,
        seed,
      });
      if (live) {
        const dt = performance.now() - renderStart;
        renderEmaRef.current = renderEmaRef.current * 0.85 + dt * 0.15;
        if (renderEmaRef.current > 30) {
          slowFramesRef.current += 1;
          fastFramesRef.current = 0;
          if (slowFramesRef.current >= 20) {
            previewCapRef.current = 900;
            slowFramesRef.current = 0;
          }
        } else if (renderEmaRef.current < 18) {
          fastFramesRef.current += 1;
          slowFramesRef.current = 0;
          if (fastFramesRef.current >= 90) {
            previewCapRef.current = 1200;
            fastFramesRef.current = 0;
          }
        }
      }
    }

    const measure = () => {
      bounds = stage.getBoundingClientRect();
      frameRect = getViewfinderFrame(bounds, captureFrame.getBoundingClientRect(), activeSlotRef.current);
    };
    studioRedrawRef.current = () => {
      measure();
      draw();
    };
    const observer = new ResizeObserver(() => {
      measure();
      if ((studio && sample?.complete) || live) draw();
    });
    observer.observe(stage);
    observer.observe(captureFrame);
    measure();

    if (sample) {
      sample.onload = () => {
        setSampleRatio(sample.naturalWidth / sample.naturalHeight);
        draw();
      };
      sample.src = CAMERA_SAMPLE_IMAGE;
    } else if (usingNative) {
      const pollNative = async () => {
        while (!disposed) {
          if (nativePreviewActiveRef.current) {
            await new Promise((r) => window.setTimeout(r, 150));
            continue;
          }
          if (document.hidden) {
            await new Promise((r) => window.setTimeout(r, 120));
            continue;
          }
          try {
            const next = await fetchNativeFrameBitmap(nativeSeq, nativeAbort.signal);
            if (disposed) {
              if (next && "close" in next.bitmap) next.bitmap.close();
              break;
            }
            if (next) {
              nativeSeq = next.seq;
              const prev = nativeFrameRef.current;
              nativeFrameRef.current = { bitmap: next.bitmap, frontCamera: next.frontCamera };
              if (prev && "close" in prev.bitmap) prev.bitmap.close();
              if (next.width && next.height) setVideoRatio(next.width / next.height);
              draw();
              continue;
            }
          } catch {
            if (disposed) break;
          }
          await new Promise((r) => window.setTimeout(r, 18));
        }
      };
      void pollNative();
    } else {
      const schedule = () => {
        if (!useVideoFrames || !video) {
          frame = requestAnimationFrame(tick);
          return;
        }
        frame = video.requestVideoFrameCallback(tick);
        frameTimeout = window.setTimeout(() => {
          video.cancelVideoFrameCallback(frame);
          useVideoFrames = false;
          frame = requestAnimationFrame(tick);
        }, 250);
      };

      function tick(now: number) {
        window.clearTimeout(frameTimeout);
        schedule();
        const fpsCap = videoModeRef.current ? videoFpsRef.current : 30;
        if (document.hidden || now - last < (1000 / fpsCap) - 2) return;
        if (!useVideoFrames && video?.currentTime === lastVideoTime) return;
        last = now;
        lastVideoTime = video?.currentTime ?? -1;
        draw();
      }
      draw();
      schedule();
    }

    return () => {
      disposed = true;
      studioRedrawRef.current = undefined;
      nativeAbort.abort();
      observer.disconnect();
      window.clearTimeout(frameTimeout);
      if (useVideoFrames) video?.cancelVideoFrameCallback(frame);
      else cancelAnimationFrame(frame);
      if (sample) sample.onload = null;
    };
  }, [live, studio, usingNative]);

  useEffect(() => {
    studioRedrawRef.current?.();
  }, [studio, recipe, effectiveZoom, mirrorPreview, activeSlot, doubleExposure, doubleBlend, doubleOpacity]);

  useEffect(() => {
    document.documentElement.classList.toggle("native-preview-active", nativePreviewActive);
    return () => {
      document.documentElement.classList.remove("native-preview-active");
    };
  }, [nativePreviewActive]);

  useEffect(() => {
    if (!usingNative) return;
    if (!nativePreviewActive) {
      lastNativeLookKeyRef.current = undefined;
      void TrouvailleCamera.setNativePreview({ enabled: false }).catch(() => undefined);
      return;
    }
    lastNativeLookKeyRef.current = undefined;
    return () => {
      lastNativeLookKeyRef.current = undefined;
      void TrouvailleCamera.setNativePreview({ enabled: false }).catch(() => undefined);
    };
  }, [nativePreviewActive, usingNative]);

  useEffect(() => {
    if (!nativePreviewActive) return;
    const stage = stageRef.current;
    if (!stage) return;
    let cancelled = false;
    const syncRect = () => {
      const rect = stage.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      void TrouvailleCamera.setNativePreview({
        enabled: true,
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
        mirror: mirrorPreview,
        zoom: residualZoom,
      }).catch(() => {
        if (cancelled) return;
        setNativePreviewEnabled(false);
        setCameraNotice("Native viewfinder unavailable — using standard");
        window.clearTimeout(cameraNoticeTimer.current);
        cameraNoticeTimer.current = window.setTimeout(() => setCameraNotice(""), 2600);
      });
    };
    syncRect();
    const ro = new ResizeObserver(syncRect);
    ro.observe(stage);
    return () => {
      cancelled = true;
      ro.disconnect();
    };
  }, [nativePreviewActive, mirrorPreview, residualZoom, camera, facing]);

  useEffect(() => {
    if (!nativePreviewActive) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      const baked = bakeNativePreviewLook(recipe);
      if (baked.key === lastNativeLookKeyRef.current) return;
      lastNativeLookKeyRef.current = baked.key;
      void TrouvailleCamera.setNativePreviewLook({
        cubeBase64: baked.cubeBase64,
        vignette: baked.vignette,
      }).catch(() => undefined);
    }, 80);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [nativePreviewActive, recipe]);

  const snapshotLookScene = () => {
    const scene = rawViewfinder.current;
    if (!live || !scene) return;
    const { canvas, frame } = scene;
    const thumbnail = document.createElement("canvas");
    const scale = Math.min(1, 360 / Math.max(frame.width, frame.height));
    thumbnail.width = Math.max(1, Math.round(frame.width * scale));
    thumbnail.height = Math.max(1, Math.round(frame.height * scale));
    const ctx = thumbnail.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(canvas, frame.x, frame.y, frame.width, frame.height, 0, 0, thumbnail.width, thumbnail.height);
    setOpticPreviewUrl(thumbnail.toDataURL("image/jpeg", .86));
  };

  const cancelCountdown = useCallback(() => {
    window.clearInterval(shutterTimer.current);
    shutterTimer.current = undefined;
    setRemaining(0);
  }, []);

  useEffect(() => {
    videoClipRef.current = videoClip;
  }, [videoClip]);

  useEffect(() => {
    const handleVisibility = () => {
      if (document.hidden) {
        cancelCountdown();
        torchExposure.current?.abort();
        if (mediaRecorder.current?.state === "recording") mediaRecorder.current.stop();
      } else if (wantsCamera && camera === "unavailable") {
        setAttempt((v) => v + 1);
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      window.clearInterval(shutterTimer.current);
      window.clearTimeout(flashTimer.current);
      window.clearTimeout(zoomDialTimer.current);
      window.clearInterval(recordingTimer.current);
      if (mediaRecorder.current?.state === "recording") mediaRecorder.current.stop();
      micStreamRef.current?.getTracks().forEach((track) => track.stop());
      if (videoClipRef.current) URL.revokeObjectURL(videoClipRef.current.url);
      torchExposure.current?.abort();
    };
  }, [cancelCountdown, wantsCamera, camera]);

  useEffect(() => {
    if (!live || full) cancelCountdown();
  }, [live, full, cancelCountdown]);

  const openCamera = () => {
    setLockedPoint(undefined);
    setZoom(1);
    closeZoomDial();
    setCamera("starting");
    setWantsCamera(true);
    setAttempt((value) => value + 1);
  };

  const ensureOrientationPermission = async () => {
    if (orientationAllowed || !window.DeviceOrientationEvent) return;
    const orientation = window.DeviceOrientationEvent as OrientationWithPermission;
    try {
      setOrientationAllowed(!orientation.requestPermission || (await orientation.requestPermission()) === "granted");
    } catch {
      // Orientation level remains hidden when sensor access is unavailable.
    }
  };

  const changeGuide = async (next: FrameGuide) => {
    setGuide(next);
    if (next === "grid") await ensureOrientationPermission();
  };

  const toggleLevel = async () => {
    const next = !levelEnabled;
    setLevelEnabled(next);
    if (next) await ensureOrientationPermission();
  };

  const selectWbPreset = (presetId: WhiteBalancePreset) => {
    setWbPreset(presetId);
    const spec = WB_PRESETS.find((p) => p.id === presetId);
    setTempOverride(spec?.temp);
    setTintOverride(spec?.tint);
  };

  const selectLook = (next: CameraLook, opts?: { keepIfSameStock?: boolean }) => {
    setLookVersion(3);
    if (next.kind === "original" || next.kind === "mood") {
      if (next.kind === "original") setLightOffset(0);
      setGrainOverride(undefined);
      setFadeOverride(undefined);
      setHalationOverride(undefined);
      setBloomOverride(undefined);
      setVignetteOverride(undefined);
      setContrastOverride(undefined);
    }
    onChangeLooks(updateLookLayers(looks, next, dualPreset, opts));
    void triggerSelectionHaptic();
  };

  const commitSavedLook = (saved: SavedLookPreset) => {
    setLookVersion(saved.recipe.engineVersion ?? 1);
    const extracted = extractLookLayersFromRecipe(saved.recipe);
    if (extracted.length > 1 && !dualPreset) onToggleDualPreset(true);
    onChangeLooks(extracted);
    const base = createLayeredLookRecipe(saved.recipe.stock, extracted, dateStamp, saved.recipe.opticsIntensity ?? DEFAULT_OPTICS_INTENSITY);
    setLightOffset(Math.max(-24, Math.min(24, saved.recipe.light - base.light)));
    setGrainOverride(saved.recipe.grain);
    setFadeOverride(saved.recipe.fade);
    setHalationOverride(saved.recipe.halation);
    setBloomOverride(saved.recipe.bloom);
    setTempOverride(saved.recipe.temp);
    setTintOverride(saved.recipe.tint);
    setContrastOverride(saved.recipe.contrast);
    setVignetteOverride(saved.recipe.vignette);
    if (saved.recipe.optics) setOpticsIntensity(saved.recipe.opticsIntensity ?? DEFAULT_OPTICS_INTENSITY);
    const { dateStyle, dateColor, datePosition } = saved.recipe;
    if (dateStyle || dateColor || datePosition) onChangeDateStamp({
      ...(dateStyle ? { dateStyle } : {}),
      ...(dateColor ? { dateColor } : {}),
      ...(datePosition ? { datePosition } : {}),
    });
    void triggerSelectionHaptic();
  };

  const applySavedLook = (saved: SavedLookPreset) => {
    if (!live) {
      setStudioStock(saved.recipe.stock);
    } else if (saved.recipe.base !== "original" && saved.recipe.stock !== activeRoll.stock) {
      const result = onRequestSwitchStock(saved.recipe.stock);
      if (result.requiresConfirm) {
        setPending({ stock: saved.recipe.stock, count: result.activeFrameCount, parked: result.parkedMatchFrameCount, savedLook: saved });
        return;
      }
    }
    commitSavedLook(saved);
  };

  const changeStock = (id: FilmStockId) => {
    const switchingStock = id !== stockId;
    if (!live) {
      setStudioStock(id);
    } else if (switchingStock) {
      const result = onRequestSwitchStock(id);
      if (result.requiresConfirm) {
        setPending({ stock: id, count: result.activeFrameCount, parked: result.parkedMatchFrameCount });
        return;
      }
    }
    if (switchingStock) {
      setGrainOverride(undefined);
      setFadeOverride(undefined);
      setHalationOverride(undefined);
      setBloomOverride(undefined);
      setVignetteOverride(undefined);
      setContrastOverride(undefined);
    }
    selectLook({ kind: "stock" }, { keepIfSameStock: switchingStock });
  };

  const makeDevelopedPreview = (sourceImage: HTMLCanvasElement | HTMLImageElement, captureRecipe: RecipeValues): string | undefined => {
    try {
      const srcW = sourceImage instanceof HTMLImageElement ? sourceImage.naturalWidth : sourceImage.width;
      const srcH = sourceImage instanceof HTMLImageElement ? sourceImage.naturalHeight : sourceImage.height;
      if (!srcW || !srcH) return undefined;
      const thumbW = 280;
      const thumbH = Math.max(1, Math.round((thumbW * srcH) / srcW));
      const thumb = document.createElement("canvas");
      renderFilmFrameToCanvas(thumb, sourceImage, captureRecipe, {
        targetWidth: thumbW,
        targetHeight: thumbH,
        dateText: captureRecipe.dateStamp ? formatFilmDateStamp(new Date().toISOString(), captureRecipe.dateStyle) : undefined,
      });
      return thumb.toDataURL("image/jpeg", 0.8);
    } catch {
      return undefined;
    }
  };

  const commitCaptured = ({
    dataUrl,
    image,
    flashFired,
    rotation,
    maskDataUrl,
    autoTone,
  }: {
    dataUrl: string;
    image: HTMLCanvasElement | HTMLImageElement;
    flashFired: boolean;
    rotation?: 0 | 90 | 180 | 270;
    maskDataUrl?: string;
    autoTone?: AutoTone;
  }) => {
    const usedFlash = flashFired || Boolean(doubleExposure && firstExposure && firstExposureUsedFlash.current);
    const captureRecipe: RecipeValues = {
      ...recipe,
      ...(usedFlash ? { flashFired: true } : {}),
      ...(autoTone && !doubleExposure ? { autoTone } : {}),
    };
    const jpegQuality = highResExport ? 0.96 : 0.93;
    playShutterSound();
    if (doubleExposure) {
      if (!firstExposure) {
        firstExposureUsedFlash.current = flashFired;
        setFirstExposure(dataUrl);
        void triggerHaptic("light");
        window.clearTimeout(flashTimer.current);
        setFlash(true);
        flashTimer.current = window.setTimeout(() => setFlash(false), 180);
        return;
      }
      const finalizeDouble = (baseImg: HTMLImageElement) => {
        const w = image instanceof HTMLImageElement ? image.naturalWidth : image.width;
        const h = image instanceof HTMLImageElement ? image.naturalHeight : image.height;
        const blend = document.createElement("canvas");
        blend.width = Math.max(1, w);
        blend.height = Math.max(1, h);
        const bctx = blend.getContext("2d");
        if (!bctx) return;
        bctx.drawImage(baseImg, 0, 0, blend.width, blend.height);
        bctx.globalCompositeOperation = doubleBlend;
        bctx.globalAlpha = doubleOpacity;
        bctx.drawImage(image, 0, 0, blend.width, blend.height);
        setFirstExposure(undefined);
        const preview = makeDevelopedPreview(blend, captureRecipe);
        const openComp = onCaptureFrame(blend.toDataURL("image/jpeg", jpegQuality), captureRecipe, preview, {
          rotation,
          maskDataUrl,
        });
        setOpticsSeed((seed) => (seed + 1) >>> 0);
        void triggerHaptic("heavy");
        window.clearTimeout(flashTimer.current);
        setFlash(true);
        flashTimer.current = window.setTimeout(() => {
          setFlash(false);
          openComp?.();
        }, 240);
      };
      if (firstExposureImgRef.current) {
        finalizeDouble(firstExposureImgRef.current);
      } else {
        const baseImg = new Image();
        baseImg.onload = () => finalizeDouble(baseImg);
        baseImg.src = firstExposure;
      }
      return;
    }
    const preview = makeDevelopedPreview(image, captureRecipe);
    const openComposition = onCaptureFrame(dataUrl, captureRecipe, preview, { rotation, maskDataUrl });
    setOpticsSeed((seed) => (seed + 1) >>> 0);
    void triggerHaptic("heavy");
    window.clearTimeout(flashTimer.current);
    setFlash(true);
    flashTimer.current = window.setTimeout(() => {
      setFlash(false);
      openComposition?.();
    }, 240);
  };

  const takePhoto = (flashFired = false) => {
    const video = videoRef.current;
    const stage = stageRef.current?.getBoundingClientRect();
    const frame = frameRef.current?.getBoundingClientRect();
    if (!live || full || !video || video.readyState < 2 || !video.videoWidth || !video.videoHeight
      || !stage?.width || !stage.height || !frame?.width || !frame.height) return;

    const crop = getCaptureCrop(
      { width: video.videoWidth, height: video.videoHeight },
      stage,
      getViewfinderFrame(stage, frame, activeSlot),
      residualZoom,
      mirrorPreview,
    );
    const photo = document.createElement("canvas");
    photo.width = highResExport
      ? Math.min(4032, Math.max(1, Math.floor(crop.width)))
      : Math.min(2560, Math.max(960, Math.floor(crop.width)));
    photo.height = Math.max(1, Math.round((photo.width * crop.height) / crop.width));
    const ctx = photo.getContext("2d");
    if (!ctx) return;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.save();
    if (mirrorCapture) {
      ctx.translate(photo.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, crop.x, crop.y, crop.width, crop.height, 0, 0, photo.width, photo.height);
    ctx.restore();
    const jpegQuality = highResExport ? 0.96 : 0.93;
    const autoTone = analyzeAutoTone(photo, undefined, { flashFired, frontCamera });
    commitCaptured({
      dataUrl: photo.toDataURL("image/jpeg", jpegQuality),
      image: photo,
      flashFired,
      autoTone,
    });
  };

  const fireShutter = async () => {
    if (torchExposure.current || switchingLens) return;

    if (usingNative && live) {
      const stage = stageRef.current?.getBoundingClientRect();
      const frame = frameRef.current?.getBoundingClientRect();
      if (full || !stage?.width || !stage.height || !frame?.width || !frame.height) return;
      const exposure = new AbortController();
      torchExposure.current = exposure;
      setLighting(true);
      try {
        const photoDims = nativePhotoSizeRef.current.width && nativePhotoSizeRef.current.height
          ? nativePhotoSizeRef.current
          : { width: 3024, height: 4032 };
        const cropPx = getCaptureCrop(
          photoDims,
          stage,
          getViewfinderFrame(stage, frame, activeSlot),
          residualZoom,
          mirrorPreview,
        );
        const normalizedCrop = {
          x: Math.max(0, Math.min(1, cropPx.x / photoDims.width)),
          y: Math.max(0, Math.min(1, cropPx.y / photoDims.height)),
          width: Math.max(0.01, Math.min(1, cropPx.width / photoDims.width)),
          height: Math.max(0.01, Math.min(1, cropPx.height / photoDims.height)),
        };
        const res = await TrouvailleCamera.capturePhoto({
          flashMode: flashArmed ? "on" : "off",
          maxEdge: highResExport ? 0 : 3072,
          quality: highResExport ? 0.96 : 0.95,
          crop: normalizedCrop,
          mirror: mirrorCapture,
        });
        if (exposure.signal.aborted) return;
        const [dataUrl, maskDataUrl] = await Promise.all([
          fetchNativeAsDataUrl(res.photoUrl, exposure.signal),
          res.maskUrl ? fetchNativeAsDataUrl(res.maskUrl, exposure.signal).catch(() => undefined) : Promise.resolve(undefined),
        ]);
        if (exposure.signal.aborted) return;
        const decoded = new Image();
        decoded.src = dataUrl;
        await decoded.decode();
        if (exposure.signal.aborted) return;
        const maskImg = maskDataUrl ? await loadSubjectMaskImage(maskDataUrl) : undefined;
        if (exposure.signal.aborted) return;
        const autoTone = analyzeAutoTone(decoded, maskImg, {
          flashFired: res.flashFired,
          frontCamera: res.frontCamera,
        });
        commitCaptured({
          dataUrl,
          image: decoded,
          flashFired: res.flashFired,
          rotation: res.rotation,
          maskDataUrl,
          autoTone,
        });
      } catch {
        // Ignore cancelled or transient capture errors.
      } finally {
        torchExposure.current = undefined;
        setLighting(false);
      }
      return;
    }

    if (flashArmed && frontCamera) {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || document.hidden) return;
      const exposure = new AbortController();
      torchExposure.current = exposure;
      setLighting(true);
      setRetinaFlash(true);
      try {
        await waitForRetinaFlashExposure(exposure.signal, video, 240);
        if (!exposure.signal.aborted) takePhoto(true);
      } finally {
        setRetinaFlash(false);
        torchExposure.current = undefined;
        setLighting(false);
      }
      return;
    }

    if (!flashEnabled || !hasTorch) {
      takePhoto(false);
      return;
    }

    const video = videoRef.current;
    const stream = video?.srcObject as MediaStream | null | undefined;
    const track = stream?.getVideoTracks()[0];
    if (!video || !track || track.readyState !== "live" || document.hidden) return;

    const exposure = new AbortController();
    torchExposure.current = exposure;
    setLighting(true);
    let torchLit = false;
    try {
      try {
        await setCameraTorch(track, true, readTrackZoom(track));
        torchLit = true;
      } catch {
        if (!exposure.signal.aborted && track.readyState === "live") {
          await new Promise((resolve) => window.setTimeout(resolve, 60));
          try {
            await setCameraTorch(track, true, readTrackZoom(track));
            torchLit = true;
          } catch {
            if (!canUseCameraTorch(track)) setHasTorch(false);
          }
        }
      }
      if (torchLit) {
        await waitForTorchExposure(exposure.signal, video);
      }
      if (!exposure.signal.aborted && video.srcObject === stream && track.readyState === "live") takePhoto(torchLit);
    } finally {
      try {
        if (torchLit && track.readyState === "live") {
          await setCameraTorch(track, false, readTrackZoom(track));
        }
      } catch {
        track.stop();
        if (video.srcObject === stream) {
          openCamera();
        }
      } finally {
        torchExposure.current = undefined;
        setLighting(false);
      }
    }
  };

  const focusCameraAt = async (point: Point, requestedMode?: FocusMode) => {
    const stage = stageRef.current?.getBoundingClientRect();
    const frame = frameRef.current?.getBoundingClientRect();
    if (!live || switchingLens || !stage?.width || !stage.height || !frame?.width || !frame.height) return false;

    if (usingNative) {
      if (!requestedMode && (lockedPoint || changingLock.current)) return false;
      try {
        const sensorX = mirrorPreview ? 1 - point.x : point.x;
        const res = await TrouvailleCamera.setFocusPoint({
          x: sensorX,
          y: point.y,
          lock: requestedMode === "single-shot",
        });
        return res.focused;
      } catch {
        return false;
      }
    }

    const video = videoRef.current;
    const stream = video?.srcObject as MediaStream | null | undefined;
    const track = stream?.getVideoTracks()[0];
    if (!video?.videoWidth || !video.videoHeight || !track || track.readyState !== "live") return false;

    const mode = requestedMode ?? (focusModes.includes("continuous") ? "continuous" : focusModes[0]);
    if (!mode || (!requestedMode && (lockedPoint || changingLock.current))) return false;

    try {
      const source = { width: video.videoWidth, height: video.videoHeight };
      const crop = getCaptureCrop(
        source,
        stage,
        getViewfinderFrame(stage, frame, activeSlot),
        residualZoom,
        mirrorPreview,
      );
      const sensorPointX = mirrorPreview ? 1 - point.x : point.x;
      const sensorPoint = {
        x: (crop.x + crop.width * sensorPointX) / source.width,
        y: (crop.y + crop.height * point.y) / source.height,
      };
      const previousConstraints = track.getConstraints();
      const constraints = {
        ...previousConstraints,
        focusMode: { ideal: mode },
        pointsOfInterest: { ideal: [sensorPoint] },
      };
      await track.applyConstraints(constraints);
      const settings = track.getSettings() as MediaTrackSettings & {
        pointsOfInterest?: { x: number; y: number }[];
        focusMode?: string;
      };
      if (video.srcObject !== stream || settings.focusMode !== mode) return false;
      if (requestedMode === "continuous") return true;
      const acceptedPoint = settings.pointsOfInterest?.some(
        ({ x, y }) => Math.abs(x - sensorPoint.x) < .03 && Math.abs(y - sensorPoint.y) < .03,
      ) === true;
      if (requestedMode === "single-shot" && !acceptedPoint) await track.applyConstraints(previousConstraints);
      return acceptedPoint;
    } catch {
      return false;
    }
  };

  const toggleFocusLock = async (point: Point) => {
    if (!canLockFocus || changingLock.current) return false;
    changingLock.current = true;
    try {
      if (!await focusCameraAt(point, lockedPoint ? "continuous" : "single-shot")) return false;
      setLockedPoint(lockedPoint ? undefined : point);
      void triggerSelectionHaptic();
      return true;
    } finally {
      changingLock.current = false;
    }
  };

  const openGallery = () => {
    cancelCountdown();
    onOpenRoll();
  };

  const openProof = () => {
    cancelCountdown();
    onOpenContactSheet();
  };

  const closePanel = () => {
    restorePanelFocus.current = panel;
    setPanel(undefined);
  };

  const openFramePanel = () => {
    closeZoomDial();
    setFrameTools(!preset);
    setPanel("frame");
  };

  const focusTrigger = (target: CapturePanel, element: HTMLButtonElement | null) => {
    if (element && restorePanelFocus.current === target) {
      restorePanelFocus.current = undefined;
      element.focus({ preventScroll: true });
    }
  };

  const focusPanel = useCallback((element: HTMLElement | null) => {
    element?.focus({ preventScroll: true });
  }, []);

  const startVideoRecording = async () => {
    if (!live) {
      openCamera();
      return;
    }
    const canvas = viewfinder.current;
    if (!canvas || typeof canvas.captureStream !== "function" || typeof MediaRecorder === "undefined") {
      setVideoNotice("Video recording unavailable on this device.");
      return;
    }
    const mimeType = [
      "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
      "video/mp4;codecs=h264",
      "video/mp4",
      "video/webm;codecs=vp9",
      "video/webm",
    ].find((type) => MediaRecorder.isTypeSupported(type));
    if (!mimeType) {
      setVideoNotice("Video encoding unavailable on this device.");
      return;
    }
    setVideoNotice("");
    if (videoClip) {
      URL.revokeObjectURL(videoClip.url);
      setVideoClip(undefined);
    }

    const canvasStream = canvas.captureStream(videoFps);
    const combinedTracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];
    if (micEnabled && navigator.mediaDevices?.getUserMedia) {
      try {
        const audioStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        micStreamRef.current = audioStream;
        combinedTracks.push(...audioStream.getAudioTracks());
      } catch {
        setVideoNotice("Microphone denied. Recording silent reel.");
      }
    }

    const combinedStream = new MediaStream(combinedTracks);
    const ext = mimeType.includes("mp4") ? "mp4" : "webm";
    const recorder = new MediaRecorder(combinedStream, { mimeType, videoBitsPerSecond: 8_000_000 });
    videoChunks.current = [];
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) videoChunks.current.push(event.data);
    };
    recorder.onstop = () => {
      const blob = new Blob(videoChunks.current, { type: mimeType });
      canvasStream.getTracks().forEach((track) => track.stop());
      micStreamRef.current?.getTracks().forEach((track) => track.stop());
      micStreamRef.current = undefined;
      const url = URL.createObjectURL(blob);
      setVideoClip({ url, blob, ext });
      setRecording(false);
      setRecordingSeconds(0);
      window.clearInterval(recordingTimer.current);
    };
    mediaRecorder.current = recorder;
    recorder.start(200);
    setRecording(true);
    setRecordingSeconds(0);
    recordingTimer.current = window.setInterval(() => setRecordingSeconds((seconds) => seconds + 1), 1000);
    void triggerHaptic("light");
  };

  const stopVideoRecording = () => {
    if (mediaRecorder.current?.state === "recording") {
      mediaRecorder.current.stop();
      void triggerHaptic("heavy");
    }
  };

  const saveOrShareVideoClip = async () => {
    if (!videoClip) return;
    if (Capacitor.isNativePlatform()) {
      const path = `trouvaille-video/reel-${Date.now()}.${videoClip.ext}`;
      try {
        const base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const res = typeof reader.result === "string" ? reader.result.split(",")[1] : "";
            if (res) resolve(res);
            else reject(new Error("Invalid clip data"));
          };
          reader.onerror = () => reject(reader.error ?? new Error("Read failed"));
          reader.readAsDataURL(videoClip.blob);
        });
        const { uri } = await Filesystem.writeFile({ path, data: base64, directory: Directory.Cache, recursive: true });
        try {
          await Share.share({ title: "Trouvaille Film Reel", files: [uri] });
        } finally {
          await Filesystem.deleteFile({ path, directory: Directory.Cache }).catch(() => undefined);
        }
      } catch (err) {
        if (!/cancel|abort/i.test(String(err))) setVideoNotice("Couldn't share clip.");
      }
      return;
    }
    const link = document.createElement("a");
    link.href = videoClip.url;
    link.download = `trouvaille-reel-${Date.now()}.${videoClip.ext}`;
    link.click();
  };

  const pressShutter = () => {
    closeZoomDial();
    if (flash || torchExposure.current || switchingLens) return;
    if (shutterTimer.current !== undefined) return cancelCountdown();
    if (videoMode) {
      if (recording) stopVideoRecording();
      else void startVideoRecording();
      return;
    }
    if (!live) return openCamera();
    if (full) return openProof();
    if (!delay) { void fireShutter(); return; }

    const deadline = performance.now() + delay * 1000;
    setRemaining(delay);
    shutterTimer.current = window.setInterval(() => {
      if (document.hidden) return cancelCountdown();
      const seconds = Math.ceil((deadline - performance.now()) / 1000);
      if (seconds > 0) {
        setRemaining(seconds);
      } else {
        cancelCountdown();
        void fireShutter();
      }
    }, 90);
  };

  const shutterLabel = remaining ? "Cancel timer"
    : videoMode ? (recording ? "Stop recording" : live ? "Start recording" : "Open camera")
    : live ? full ? "Roll complete. Open contact sheet" : "Shutter"
    : camera === "unavailable" || camera === "denied" ? "Retry camera" : "Open camera";

  return (
    <main className="screen-dark-locked capture-screen" aria-label="Capture" onKeyDown={(event) => {
      if (event.key === "Escape" && panel && !pending) {
        event.preventDefault();
        closePanel();
      } else if (event.key === "Escape" && zoomDialOpen) {
        event.preventDefault();
        closeZoomDial();
      }
    }}>
      <input
        ref={importInput}
        type="file"
        accept="image/*"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          setImportError(false);
          const reader = new FileReader();
          reader.onload = () => {
            if (typeof reader.result === "string") onImportPhoto(reader.result, stockId, { ...recipe, dateStamp: false });
          };
          reader.onerror = () => setImportError(true);
          reader.readAsDataURL(file);
        }}
      />

      <div ref={stageRef} className="capture-stage" onPointerDownCapture={(event) => {
        if (zoomDialOpen && event.target instanceof Element && !event.target.closest(".capture-zoom-hud")) closeZoomDial();
      }}>
        <video ref={videoRef} playsInline muted aria-hidden="true"
          className={live ? "capture-photo opacity-0 pointer-events-none" : "hidden"}
          onResize={(event) => updateVideoRatio(event.currentTarget)} />
        {retinaFlash && <div className="capture-retina-flash" aria-hidden="true" />}
        <canvas ref={viewfinder} className="capture-preview" aria-label={live ? "Live viewfinder" : "Studio preview"} />
        <CaptureZebraOverlay sourceCanvasRef={viewfinder} active={zebraEnabled && !panel && !nativePreviewActive} />
        <CaptureHistogram sourceCanvasRef={viewfinder} active={histogramEnabled && !panel && !nativePreviewActive} />
        <div className="capture-frame-space" data-full={fullFrame || undefined}>
          <div className="capture-frame-wrap" style={{ "--frame-ratio": captureRatio } as CSSProperties}>
            {showFocalTag && !fullFrame && !preset && (
              <span className="capture-focal-tag" aria-hidden="true">
                {Math.round(26 * effectiveZoom)}mm
              </span>
            )}
            <div ref={frameRef} className="capture-frame" data-template={preset?.id}>
              {preset && <LiveTemplateOverlay preset={preset} stock={stock} capturedSlots={capturedSlotPhotos} frameNumber={activeRoll.frameIds.length + 1} />}
              <div
                className="capture-slot-stage"
                style={preset && activeSlot ? {
                  left: `${activeSlot.x * 100}%`,
                  top: `${activeSlot.y * 100}%`,
                  width: `${activeSlot.w * 100}%`,
                  height: `${activeSlot.h * 100}%`,
                } : undefined}
              >
                {finderStyle === "rangefinder" && (
                  <div className="capture-rangefinder-frame" aria-hidden="true">
                    <span className="capture-rf-corner tl" />
                    <span className="capture-rf-corner tr" />
                    <span className="capture-rf-corner bl" />
                    <span className="capture-rf-corner br" />
                    <span className="capture-rf-patch" />
                  </div>
                )}
                {guide === "grid" && <div className="capture-grid" aria-hidden="true"><span /><span /><span /><span /></div>}
                {levelEnabled && orientationAllowed && <CaptureHorizon />}
                {guide === "center" && <div className="capture-center-guide" aria-hidden="true" />}
                {dateStamp && (
                  <span className="capture-date" data-position={datePosition ?? "bottom-right"} aria-hidden="true"
                    style={{ "--stamp-ink": stampPalette.ink, "--stamp-shadow": stampPalette.shadow } as CSSProperties}>
                    {formatFilmDateStamp(stampDate, dateStyle)}
                  </span>
                )}
              </div>
              {firstExposure && (
                <div className="liquid-glass capture-double-bar" role="group" aria-label="Double exposure controls">
                  <span>DBL 1/2</span>
                  <button
                    type="button"
                    onClick={() => {
                      const order: ("screen" | "lighten" | "soft-light")[] = ["screen", "lighten", "soft-light"];
                      setDoubleBlend(order[(order.indexOf(doubleBlend) + 1) % order.length]);
                      void triggerSelectionHaptic();
                    }}
                  >
                    {doubleBlend === "soft-light" ? "Soft" : doubleBlend === "lighten" ? "Lighten" : "Screen"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const next = doubleOpacity < 0.5 ? 0.65 : doubleOpacity < 0.78 ? 0.85 : 0.42;
                      setDoubleOpacity(next);
                      void triggerSelectionHaptic();
                    }}
                  >
                    {Math.round(doubleOpacity * 100)}%
                  </button>
                  <button type="button" aria-label="Clear first exposure" onClick={() => setFirstExposure(undefined)}>
                    <X size={13} />
                  </button>
                </div>
              )}
              {!panel && !remaining && !flash && !lighting && camera !== "starting" && (
                <ViewfinderLight light={lightOffset} onLightChange={setLightOffset} onSelectPoint={focusCameraAt}
                  lockedPoint={lockedPoint} onToggleLock={canLockFocus ? toggleFocusLock : undefined}
                  zoom={effectiveZoom} onZoomChange={applyZoom} />
              )}
            </div>
          </div>
        </div>
        <div className="capture-shade" data-full={fullFrame || undefined} aria-hidden="true" />

        <header className="capture-header" inert={dockOpen}>
          <h1 className="sr-only">Trouvaille</h1>
          <div className="capture-header-actions capture-header-left liquid-glass">
            <button
              type="button"
              aria-label="Flip camera"
              title={live ? "Flip camera" : "Camera inactive"}
              disabled={controlsDisabled || !live}
              onClick={() => {
                cancelCountdown();
                setLockedPoint(undefined);
                setHasTorch(false);
                setCamera("starting");
                setZoom(1);
                closeZoomDial();
                setFacing(facing === "environment" ? "user" : "environment");
                void triggerSelectionHaptic();
              }}
            >
              <SwitchCamera size={18} strokeWidth={1.7} aria-hidden="true" />
            </button>
          </div>
          <div className="capture-header-actions liquid-glass">
            <button
              type="button"
              className="capture-video-trigger"
              aria-label={videoMode ? "Switch to photo mode" : "Switch to video mode"}
              aria-pressed={videoMode}
              title={videoMode ? "Photo mode" : "Film video mode"}
              disabled={controlsDisabled || recording}
              onClick={() => {
                closeZoomDial();
                closePanel();
                setVideoNotice("");
                setVideoMode((cur) => !cur);
                void triggerSelectionHaptic();
              }}
            >
              {videoMode ? <Film size={18} strokeWidth={1.7} aria-hidden="true" /> : <Video size={18} strokeWidth={1.7} aria-hidden="true" />}
            </button>
            <button
              type="button" className="capture-flash-trigger"
              aria-label="Flash" aria-pressed={flashArmed}
              title={flashAvailable ? undefined : "Flash unavailable on this camera"}
              disabled={controlsDisabled || !flashAvailable || videoMode}
              onClick={() => {
                setFlashEnabled(!flashEnabled);
                void triggerSelectionHaptic();
              }}
            >
              {flashArmed ? <Zap size={18} strokeWidth={1.7} aria-hidden="true" /> : <ZapOff size={18} strokeWidth={1.7} aria-hidden="true" />}
            </button>
            <button
              ref={(element) => focusTrigger("settings", element)}
              type="button"
              aria-label="Camera settings" aria-expanded={panel === "settings"} disabled={controlsDisabled || recording}
              onClick={() => { closeZoomDial(); setPanel("settings"); }}
            >
              <SlidersHorizontal size={18} strokeWidth={1.7} aria-hidden="true" />
            </button>
          </div>
          {camera === "starting" && (
            <p className="capture-source" role="status">Opening camera…</p>
          )}
        </header>

        {videoMode && !panel && (
          <div className="liquid-glass video-hud-bar" role="group" aria-label="Film video settings">
            <div className="video-hud-cadence" role="group" aria-label="Frame rate cadence">
              {VIDEO_CADENCES.map(({ fps, label }) => (
                <button
                  key={fps}
                  type="button"
                  aria-pressed={videoFps === fps}
                  disabled={recording}
                  onClick={() => {
                    setVideoFps(fps);
                    void triggerSelectionHaptic();
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="video-hud-mic"
              aria-pressed={micEnabled}
              disabled={recording}
              aria-label={micEnabled ? "Mute microphone" : "Record ambient audio"}
              onClick={() => {
                setMicEnabled((v) => !v);
                void triggerSelectionHaptic();
              }}
            >
              {micEnabled ? <Mic size={13} aria-hidden="true" /> : <MicOff size={13} aria-hidden="true" />}
              <span>{micEnabled ? "Mic" : "Silent"}</span>
            </button>
            {recording && (
              <span className="video-hud-rec" role="status">
                REC 00:{String(recordingSeconds).padStart(2, "0")}
              </span>
            )}
          </div>
        )}
        {videoNotice && <p className="capture-hud-toast liquid-glass" role="status">{videoNotice}</p>}
        {cameraNotice && <p className="capture-hud-toast liquid-glass" role="status">{cameraNotice}</p>}
        {lookSavedNotice && <p className="capture-hud-toast liquid-glass" role="status">Saved to your looks</p>}
        {remaining > 0 && <output className="capture-countdown" aria-label="Shutter countdown">{remaining}</output>}
        {panel && <button type="button" className="capture-dismiss-panel" aria-label="Close camera panel" onClick={closePanel} />}

        {videoClip && !recording && (
          <aside className="video-clip-card liquid-glass" aria-label="Recorded clip">
            <video src={videoClip.url} controls playsInline preload="metadata" />
            <div className="video-clip-meta">
              <span>{getRecipeLookName(recipe)} · {videoFps}fps</span>
              <div className="video-clip-actions">
                <button type="button" onClick={() => void saveOrShareVideoClip()} aria-label="Save recorded clip">
                  <Download size={14} aria-hidden="true" />
                  <span>{Capacitor.isNativePlatform() ? "Save" : "Export"}</span>
                </button>
                <button type="button" aria-label="Dismiss clip" onClick={() => {
                  URL.revokeObjectURL(videoClip.url);
                  setVideoClip(undefined);
                }}>
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
            </div>
          </aside>
        )}

        <div
          className="capture-controls"
          data-panel-open={dockOpen || undefined}
          onTouchStart={(event) => {
            if (!dockOpen) swipeStartY.current = event.touches[0]?.clientY ?? null;
          }}
          onTouchEnd={(event) => {
            const start = swipeStartY.current;
            swipeStartY.current = null;
            const end = event.changedTouches[0]?.clientY;
            if (start !== null && typeof end === "number" && start - end > 58 && !dockOpen) {
              void triggerSelectionHaptic();
              onOpenRoll();
            }
          }}
        >
          {!panel && (camera === "denied" || camera === "unavailable") && (
            <div className="capture-error capture-recovery">
              <p role="status">
                {camera === "denied"
                  ? Capacitor.isNativePlatform()
                    ? "Camera access is off. Enable Camera for Trouvaille in iPhone Settings, then retry."
                    : "Camera access is blocked. Allow Camera in your browser’s site settings, then retry."
                  : "Camera unavailable. Tap the shutter to retry."}
              </p>
              <button type="button" className="control-quiet" onClick={() => importInput.current?.click()}>
                <ImagePlus size={15} aria-hidden="true" /> Import Photo
              </button>
            </div>
          )}
          {importError && <p className="capture-error" role="alert">Couldn’t open this photo.</p>}

          {panel === "settings" ? (
            <CameraSettingsDeck
              focusRef={focusPanel}
              onClose={closePanel}
              stock={stock}
              recipe={recipe}
              live={live}
              hasPro={hasPro}
              wbPreset={wbPreset}
              tempOverride={tempOverride}
              tintOverride={tintOverride}
              onSelectWbPreset={selectWbPreset}
              onChangeTemp={setTempOverride}
              onChangeTint={setTintOverride}
              lightOffset={lightOffset}
              onChangeLightOffset={setLightOffset}
              delay={delay}
              onChangeDelay={setDelay}
              guide={guide}
              onChangeGuide={(next) => void changeGuide(next)}
              levelEnabled={levelEnabled}
              onToggleLevel={() => void toggleLevel()}
              showFocalTag={showFocalTag}
              onToggleFocalTag={onToggleShowFocalTag}
              histogramEnabled={histogramEnabled}
              onToggleHistogram={onToggleHistogram}
              zebraEnabled={zebraEnabled}
              onToggleZebra={onToggleZebra}
              finderStyle={finderStyle}
              onChangeFinderStyle={onChangeFinderStyle}
              dualPreset={dualPreset}
              onToggleDualPreset={onToggleDualPreset}
              grainOverride={grainOverride}
              fadeOverride={fadeOverride}
              halationOverride={halationOverride}
              bloomOverride={bloomOverride}
              vignetteOverride={vignetteOverride}
              contrastOverride={contrastOverride}
              onChangeGrain={setGrainOverride}
              onChangeFade={setFadeOverride}
              onChangeHalation={setHalationOverride}
              onChangeBloom={setBloomOverride}
              onChangeVignette={setVignetteOverride}
              onChangeContrast={setContrastOverride}
              stampDate={stampDate}
              cameraDateStamp={cameraDateStamp}
              onChangeDateStamp={onChangeDateStamp}
              mirrorCamera={mirrorCamera}
              onToggleMirror={(val) => onToggleMirror?.(val)}
              doubleExposure={doubleExposure}
              doubleBlend={doubleBlend}
              onToggleDoubleExposure={(enabled) => {
                if (!enabled) setFirstExposure(undefined);
                setDoubleExposure(enabled);
              }}
              onCycleDoubleBlend={() => {
                const order: ("screen" | "lighten" | "soft-light")[] = ["screen", "lighten", "soft-light"];
                setDoubleBlend(order[(order.indexOf(doubleBlend) + 1) % order.length]);
              }}
              soundEnabled={soundEnabled}
              onToggleSound={onToggleSound}
              hapticsEnabled={hapticsEnabled}
              onToggleHaptics={onToggleHaptics}
              highResExport={highResExport}
              onToggleHighResExport={onToggleHighResExport}
              preserveCameraSettings={preserveCameraSettings}
              onTogglePreserveCameraSettings={onTogglePreserveCameraSettings}
              usingNativeIos={usingNative}
              captureProfile={captureProfile}
              rawAvailable={rawAvailable}
              onToggleCaptureProfile={(nextProfile) => {
                if (nextProfile === "raw" && !rawAvailable) {
                  setCameraNotice("RAW unavailable on this lens — using Natural");
                  window.clearTimeout(cameraNoticeTimer.current);
                  cameraNoticeTimer.current = window.setTimeout(() => setCameraNotice(""), 2600);
                  return;
                }
                setCaptureProfile(nextProfile);
              }}
              nativePreview={nativePreviewEnabled}
              onToggleNativePreview={setNativePreviewEnabled}
              onSaveLook={() => {
                const label = getRecipeLookName(recipe, false);
                onSaveLook(label, recipe);
                setLookSavedNotice(true);
                window.setTimeout(() => setLookSavedNotice(false), 1600);
                void triggerSelectionHaptic();
              }}
              onImportPhoto={() => { closePanel(); importInput.current?.click(); }}
              onOpenTemplates={() => { closePanel(); onOpenTemplates(); }}
              onTryStudio={() => onTryStudio(recipe)}
            />
          ) : panel === "frame" ? (
            <section ref={focusPanel} tabIndex={-1} className="capture-dock-panel capture-framing-panel liquid-glass" aria-labelledby="capture-framing-title">
              <div className="capture-panel-heading capture-panel-heading-compact">
                <h2 id="capture-framing-title" className="sr-only">Framing</h2>
                <div className="editor-tabs capture-section-tabs" role="group" aria-label="Framing mode">
                  <button type="button" aria-pressed={frameTools} onClick={() => setFrameTools(true)}>Format</button>
                  <button type="button" aria-pressed={!frameTools} onClick={() => setFrameTools(false)}>Templates</button>
                </div>
                <button type="button" className="capture-panel-button" aria-label="Close framing" onClick={closePanel}>
                  <X size={16} aria-hidden="true" />
                </button>
              </div>
              {frameTools ? (
                <div className="capture-picker" data-picker="aspect" role="group" aria-label="Aspect ratio">
                  {aspectChoices.map((choice) => (
                    <button key={choice} type="button" aria-pressed={!preset && ratio === choice} onClick={() => {
                      setRatio(choice);
                      onChangeFramePreset(undefined);
                      closePanel();
                      void triggerSelectionHaptic();
                    }}>
                      <span className="capture-aspect-shape" data-full={choice === "full" || undefined}
                        style={{ aspectRatio: choice === "full" ? sourceRatio : frameRatios[choice] }} aria-hidden="true" />
                      {choice === "full" ? "Full" : choice}
                    </button>
                  ))}
                </div>
              ) : (
                <>
                  <div className="capture-preset-tabs" role="group" aria-label="Template categories">
                    {frameCategories.map(({ id, label }) => (
                      <button key={id} type="button" aria-pressed={frameCategory === id} onClick={() => setFrameCategory(id)}>{label}</button>
                    ))}
                  </div>
                  {preset && preset.count > 1 && capturedSlotPhotos.length > 0 && (
                    <div className="capture-frame-slots" aria-label="Captured frame slots">
                      <span className="capture-frame-slots-label">
                        <RotateCcw size={12} aria-hidden="true" /> Tap to retake ({capturedSlotPhotos.length}/{preset.count})
                      </span>
                      <div className="capture-frame-slots-strip">
                        {capturedSlotPhotos.map((slotPhoto, index) => slotPhoto ? (
                          <button
                            key={slotPhoto.id}
                            type="button"
                            className="capture-frame-slot-thumb"
                            aria-label={`Retake slot ${index + 1}`}
                            onClick={() => {
                              onRetakeFrameSlot(index);
                              void triggerSelectionHaptic();
                            }}
                          >
                            <img src={slotPhoto.previewDataUrl ?? slotPhoto.originalDataUrl} alt="" />
                            <span className="capture-frame-slot-index">{String(index + 1).padStart(2, "0")}</span>
                            <span className="capture-frame-slot-remove" aria-hidden="true"><X size={11} /></span>
                          </button>
                        ) : null)}
                      </div>
                    </div>
                  )}
                  <CameraFrameCards selected={framePreset} category={frameCategory} onSelect={(selection) => {
                    onChangeFramePreset(selection === framePreset ? undefined : selection);
                    closePanel();
                    void triggerSelectionHaptic();
                  }} />
                  {preset && (
                    <button type="button" className="camera-frame-preview" onClick={() => onPreviewFramePreset(preset.id, recipe)}>
                      Preview with samples <ArrowUpRight size={14} aria-hidden="true" />
                    </button>
                  )}
                  <button type="button" className="camera-frame-preview" onClick={() => { closePanel(); onOpenTemplates(); }}>
                    <LayoutTemplate size={14} aria-hidden="true" /> Open Gallery
                  </button>
                </>
              )}
            </section>
          ) : panel === "film" ? (
            <section ref={focusPanel} tabIndex={-1} className="capture-dock-panel liquid-glass" aria-labelledby="capture-picker-title">
              <div className="capture-panel-heading">
                <h2 id="capture-picker-title" className="sr-only">Camera presets</h2>
                <div className="capture-preset-tabs" role="group" aria-label="Preset categories">
                  {presetCategories.map(({ id, label }) => {
                    const hasActiveLayer = id === "film"
                      ? hasStockLook
                      : id === "mood"
                        ? Boolean(activeMoodId)
                        : id === "tone"
                          ? Boolean(activeToneId)
                          : id === "leak"
                            ? Boolean(getActiveOpticId("leak"))
                            : id === "flare"
                              ? Boolean(getActiveOpticId("flare"))
                              : Boolean(customLut);
                    return (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={presetCategory === id}
                        data-active-layer={hasActiveLayer ? "" : undefined}
                        onClick={() => { setPresetCategory(id); }}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
                {dualPreset && (
                  <span className="capture-dual-pill" aria-label={`Dual preset: ${looks.length} of 2 active`}>
                    {looks.length}/2
                  </span>
                )}
              </div>

              {presetCategory === "film" ? (
                <div className="capture-film-picker capture-stock-strip" role="group" aria-label="Film stocks">
                  <button ref={isOriginalLook ? selectedStock : undefined}
                    type="button" aria-pressed={isOriginalLook} onClick={() => selectLook({ kind: "original" })}>
                    <span className="capture-film-thumbnail">
                      <FilmCanvas sourceUrl={(live && opticPreviewUrl) || CAMERA_SAMPLE_IMAGE} recipe={originalPreview} targetWidth={126} targetHeight={160} />
                    </span>
                    <span>Original</span>
                  </button>
                  {[...FILM_STOCKS.map((film, idx) => ({ film, idx }))].sort((a, b) => {
                    const aPin = pinnedStocks.includes(a.film.id) ? 0 : 1;
                    const bPin = pinnedStocks.includes(b.film.id) ? 0 : 1;
                    return aPin - bPin || a.idx - b.idx;
                  }).map(({ film, idx }) => {
                    const active = hasStockLook && stockId === film.id;
                    const pinned = pinnedStocks.includes(film.id);
                    const badge = active ? getLayerBadge((item) => item.kind === "stock") : undefined;
                    return (
                      <div key={film.id} className="capture-stock-item">
                        <button ref={active ? selectedStock : undefined}
                          type="button" aria-pressed={active} aria-label={`${film.name} ${film.iso}`} onClick={() => changeStock(film.id)}>
                          <span className="capture-film-thumbnail">
                            <FilmCanvas sourceUrl={(live && opticPreviewUrl) || CAMERA_SAMPLE_IMAGE} recipe={filmPreviews[idx]} targetWidth={126} targetHeight={160} />
                            {badge ? <em className="capture-layer-badge" aria-hidden="true">{badge}</em> : null}
                          </span>
                          <span>{film.name}</span>
                          <small>{film.iso}</small>
                        </button>
                        {(active || pinned) && (
                          <button
                            type="button"
                            className="capture-pin-btn"
                            aria-pressed={pinned}
                            aria-label={pinned ? `Unpin ${film.name}` : `Pin ${film.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onTogglePinStock(film.id);
                              void triggerSelectionHaptic();
                            }}
                          >
                            <Star size={10} fill={pinned ? "currentColor" : "none"} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : presetCategory === "mood" ? (
                <FilmMoodPicker source={(live && opticPreviewUrl) || CAMERA_SAMPLE_IMAGE} stock={stockId} selected={activeMoodId}
                  original={isOriginalLook}
                  layerBadge={getLayerBadge((item) => item.kind === "mood")}
                  onSelect={(id) => selectLook(id ? { kind: "mood", id } : hasStockLook ? { kind: "stock" } : { kind: "original" })} />
              ) : presetCategory === "tone" ? (
                <FilmTonePicker source={(live && opticPreviewUrl) || CAMERA_SAMPLE_IMAGE} stock={stockId} selected={activeToneId}
                  original={isOriginalLook}
                  layerBadge={getLayerBadge((item) => item.kind === "tone")}
                  onSelect={(id) => selectLook(id ? { kind: "tone", id } : hasStockLook ? { kind: "stock" } : { kind: "original" })} />
              ) : presetCategory === "saved" ? (
                <div className="capture-film-picker capture-stock-strip" role="group" aria-label="Saved custom looks">
                  <input
                    ref={cubeInputRef}
                    type="file"
                    accept=".cube,text/plain"
                    hidden
                    onChange={async (event) => {
                      const file = event.target.files?.[0];
                      event.target.value = "";
                      if (!file) return;
                      try {
                        const parsed = parseCubeLutFile(await file.text());
                        const encoded = encodeLut33ToBase64(parsed.lut33);
                        const lutName = parsed.title || file.name.replace(/\.cube$/i, "");
                        setCustomLut({ data: encoded, name: lutName });
                        const customRecipe: RecipeValues = { ...buildRecipe(looks, opticsIntensity), engineVersion: 3, customLutData: encoded, customLutName: lutName };
                        onSaveLook(lutName, customRecipe);
                        void triggerSelectionHaptic();
                      } catch {
                        setImportError(true);
                      }
                    }}
                  />
                  <button type="button" onClick={() => cubeInputRef.current?.click()}>
                    <span className="capture-film-thumbnail grid place-content-center">
                      <Upload size={18} aria-hidden="true" />
                    </span>
                    <span>Import .cube</span>
                  </button>
                  {savedLooks.map((item) => (
                    <div key={item.id} className="capture-saved-card">
                      <button type="button" onClick={() => applySavedLook(item)}>
                        <span className="capture-film-thumbnail">
                          <FilmCanvas sourceUrl={(live && opticPreviewUrl) || CAMERA_SAMPLE_IMAGE} recipe={item.recipe} targetWidth={126} targetHeight={160} />
                        </span>
                        <span>{item.name}</span>
                      </button>
                      <button type="button" className="capture-saved-delete" aria-label={`Delete ${item.name}`} onClick={() => onDeleteSavedLook(item.id)}>
                        <Trash2 size={11} aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <OpticPresetPicker category={activeOpticCat} selected={getActiveOpticId(activeOpticCat)}
                  source={live ? opticPreviewUrl : undefined}
                  strength={getActiveOpticId(activeOpticCat) ? opticsIntensity : undefined} onStrengthChange={setOpticsIntensity}
                  layerBadge={getLayerBadge((item) => item.kind === "optic" && item.category === activeOpticCat)}
                  getPreviewRecipe={previewOptic} onSelect={selectOptic} />
              )}
            </section>
          ) : (
            <>
              <div className="capture-quick-controls">
                <div className="capture-zoom-hud">
                  {zoomDialOpen && (
                    <div ref={zoomDialRef} className="liquid-glass capture-zoom-dial">
                      <input type="range" className="develop-range" aria-label="Fine zoom"
                        aria-valuetext={formatZoomFactor(effectiveZoom, true)} min={hasHardwareUltraWide ? MIN_CAMERA_ZOOM : 1} max={MAX_CAMERA_ZOOM} step={0.1}
                        disabled={controlsDisabled}
                        value={effectiveZoom} onChange={(event) => { applyZoom(Number(event.target.value)); scheduleZoomClose(); }}
                        onPointerDown={() => window.clearTimeout(zoomDialTimer.current)}
                        onPointerUp={scheduleZoomClose} onPointerCancel={scheduleZoomClose} onBlur={scheduleZoomClose} />
                    </div>
                  )}

                  <div className="liquid-glass capture-zoom-ring" role="group" aria-label="Camera zoom" aria-busy={switchingLens}>
                    {quickZoomStops.map((stop) => {
                      const active = stop === (effectiveZoom < 0.85 ? 0.5 : effectiveZoom < 1.65 ? 1 : effectiveZoom < 2.65 ? 2 : 3);
                      const label = formatZoomFactor(active ? effectiveZoom : stop, active);
                      const unavailable = (stop === MIN_CAMERA_ZOOM && !hasHardwareUltraWide)
                        || (stop === 3 && live && usingNative && maxHardwareZoom < 2.5);
                      return <button key={stop} type="button" className="capture-zoom-stop" aria-pressed={active}
                        aria-expanded={active ? zoomDialOpen : undefined} disabled={controlsDisabled || unavailable}
                        aria-label={`Zoom ${label}${unavailable ? ", lens unavailable" : ""}${active ? ", fine control" : ""}`}
                        title={unavailable ? "Lens unavailable on this camera" : undefined}
                        onClick={() => {
                          if (active && Math.abs(effectiveZoom - stop) < 0.05 && !zoomDialOpen) {
                            setZoomDialOpen(true);
                            scheduleZoomClose();
                          } else {
                            if (!active || !zoomDialOpen) applyZoom(stop);
                            closeZoomDial();
                          }
                        }}>
                        {label}
                      </button>;
                    })}
                  </div>
                </div>
                <button
                  ref={(element) => focusTrigger("film", element)}
                  type="button"
                  className="capture-tool-pill liquid-glass liquid-pill"
                  data-toned={looks.length > 1 || Boolean(activeMoodId) || Boolean(activeToneId) || Boolean(recipe.optics) ? "" : undefined}
                  aria-label="Camera presets"
                  aria-expanded={false}
                  disabled={controlsDisabled}
                  onClick={() => { closeZoomDial(); snapshotLookScene(); setPanel("film"); }}
                >
                  <Aperture size={16} />
                  <span>{getRecipeLookName(recipe)}</span>
                  {dualPreset && <em className="capture-moat-badge">2×</em>}
                  {doubleExposure && <em className="capture-moat-badge">DBL</em>}
                </button>
              </div>
              <div className="capture-actions">
                <button type="button" className="liquid-glass capture-side-button capture-roll" onClick={openGallery}
                  disabled={flash || lighting} aria-label="Open Roll gallery">
                  {lastPhoto ? <img src={lastPhoto.previewDataUrl ?? lastPhoto.originalDataUrl} alt="" /> : <Images size={20} strokeWidth={1.6} />}
                </button>
                <button
                  type="button"
                  className={`capture-shutter${recording ? " is-recording" : ""}`}
                  aria-label={shutterLabel}
                  disabled={camera === "starting" || switchingLens || flash || lighting}
                  onClick={pressShutter}
                >
                  {recording ? <Square size={22} fill="currentColor" strokeWidth={1.5} aria-hidden="true" /> : <span />}
                </button>
                <button
                  ref={(element) => focusTrigger("frame", element)}
                  type="button"
                  className="liquid-glass capture-side-button capture-frame-trigger"
                  data-active={Boolean(preset) || undefined}
                  aria-label="Framing and templates"
                  aria-expanded={false}
                  disabled={controlsDisabled || recording}
                  onClick={openFramePanel}
                >
                  {preset ? (
                    <>
                      <LayoutTemplate size={16} strokeWidth={1.65} aria-hidden="true" />
                      <small>{preset.count > 1 ? `${capturedForPreset}/${preset.count}` : "FRAME"}</small>
                    </>
                  ) : (
                    <>
                      <Scan size={15} strokeWidth={1.7} aria-hidden="true" />
                      <small>{fullFrame ? "FULL" : ratio}</small>
                    </>
                  )}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
      {flash && <div className="animate-shutter-flash capture-flash" aria-hidden="true" />}

      {pending && (
        <GlassSheet title={t.capture.switchRollTitle} onClose={() => setPending(undefined)}>
          <p className="mt-3 text-sm leading-relaxed text-white/75">
            {t.capture.switchRollBody(stock.name, pending.count, getFilmStock(pending.stock).name)}
          </p>
          <button
            type="button"
            className="control-primary mt-5 w-full"
            onClick={() => {
              playFilmAdvance();
              onConfirmSwitchStock(pending.stock);
              setGrainOverride(undefined);
              setFadeOverride(undefined);
              setHalationOverride(undefined);
              setBloomOverride(undefined);
              setVignetteOverride(undefined);
              setContrastOverride(undefined);
              if (pending.savedLook) commitSavedLook(pending.savedLook);
              else selectLook({ kind: "stock" }, { keepIfSameStock: true });
              setPending(undefined);
            }}
          >
            {pending.parked > 0 ? t.capture.switchRollResume(getFilmStock(pending.stock).name, pending.parked) : t.capture.switchRollConfirm}
          </button>
          <button type="button" className="control-quiet mt-2 w-full" onClick={() => setPending(undefined)}>{t.capture.cancel}</button>
        </GlassSheet>
      )}
    </main>
  );
}
