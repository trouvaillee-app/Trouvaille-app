import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Aperture, ArrowLeftRight, ArrowUpRight, CalendarDays, ChevronDown, ImagePlus, Images, LayoutTemplate, Mic, MicOff, Pause, Play, Plus, RotateCcw, Scan, SlidersHorizontal, Star, SwitchCamera, Trash2, Upload, X, Zap, ZapOff } from "lucide-react";
import { Capacitor } from "@capacitor/core";
import type { AutoTone, CameraFramePreset, CameraPreservedSettings, CaptureAspect, CaptureProfileMode, DateStampSettings, DualCameraLayout, DualPipPosition, ExportFormat, FilmMoodId, FilmRollSession, FilmStockId, FilmStockSpec, FilmToneId, FinderStyle, FinishingWashRef, FlashMode, PosterAspect, RecipeValues, RollPhotoItem, SavedLookPreset, TemplateCategory, TonePadValues, VideoMediaMeta, WhiteBalancePreset } from "@/types";
import { analyzeAutoTone, getSmartLightScale } from "@/lib/autoTone";
import { enableContinuousAutofocus, getFocusModes, type FocusMode } from "@/lib/cameraAutofocus";
import { recipeForBakedNativeClip, recordCameraClip } from "@/lib/cameraRecording";
import { VIDEO_CADENCES, type VideoCadenceFps, type VideoPreset } from "@/lib/videoPresets";
import { compositeVideoFrame, drawVideoDateStamp, formatVideoDuration, PHOTO_ASPECT_CHOICES, VIDEO_ASPECT_CHOICES, VIDEO_ASPECT_RATIOS, videoRaster, videoSizeForAspect, type VideoTakeSize } from "@/lib/videoExposure";
import { extractVideoPosterAndMeta, saveWebVideoBlob } from "@/lib/videoStorage";
import { MAX_CAMERA_ZOOM, MIN_CAMERA_ZOOM, clampCameraZoom, formatZoomFactor, getFrameCrop, getFrameFocusPoint, normalizeFrameCrop } from "@/lib/captureFraming";
import { canUseCameraTorch, setCameraTorch, waitForRetinaFlashExposure, waitForTorchExposure } from "@/lib/cameraFlash";
import { encodeLut33ToBase64, parseCubeLutFile } from "@/lib/cubeLutParser";
import { createDefaultRecipe, FILM_STOCKS, getFilmStock, getStocksForTab } from "@/lib/filmStocks";
import type { ProPaywallContext } from "@/lib/proCatalog";
import type { FeatureQuotaDecision } from "@/lib/exportQuota";
import { ACTIVE_FINISHING_WASHES } from "@/lib/filmMoods";
import { DEFAULT_OPTICS_INTENSITY, getOpticDefaultIntensity, type ActiveFilmOpticCategory, type FilmOpticId } from "@/lib/filmOptics";
import { createLayeredLookRecipe, createLookRecipe, extractLookLayersFromRecipe, getRecipeLookName, selectOpticLayer, updateLookLayers, type CameraLook, type CameraLookLayer } from "@/lib/cameraLooks";
import { drawFilmOptics, hasRenderableOptics, type OpticsFrame } from "@/lib/filmOpticsRenderer";
import { bakeNativePreviewLook, DATE_STAMP_COLORS, DEFAULT_TONE_PAD, formatFilmDateStamp, hasNonNeutralTonePad, loadSubjectMaskImage, renderFilmFrameToCanvas, type FilmSourceImage } from "@/lib/filmEngine";
import { triggerHaptic, triggerMechanicalDetent, triggerSelectionHaptic, triggerShutterHaptic } from "@/lib/haptics";
import { captureNativeVideoSnapshot, fetchNativeAsDataUrl, fetchNativeFrameBitmap, isNativeIosCameraSupported, prepareNativeVideoMode, resolveNativeFileSrc, setDualCameraConfig, setNativeCaptureProfile, setNativeExposureManual, setNativeFocusPeaking, setNativeLivePhotoEnabled, setNativeManualFocus, setNativeMeteringMode, setNativeRecordingPaused, setNativeScopes, setNativeTonePad, setNativeTorch, setNativeVideoEffects, setNativeWhiteBalanceKelvin, startDualCamera, startDualRecording, startNativeVideoRecording, stopDualCamera, stopDualRecording, stopNativeVideoRecording, TrouvailleCamera } from "@/lib/nativeCamera";
import { queueNativeCameraOperation } from "@/lib/nativeCameraSession";
import { playDialTick, playFilmAdvance, playShutterSound } from "@/lib/soundEffects";
import { useTranslation } from "@/lib/i18n";
import { CAMERA_SAMPLE_IMAGE } from "@/lib/samplePhotos";
import { clampDualPipPosition, getDefaultDualPipPosition, getDualPipNormalizedBox } from "@/lib/dualCamGeometry";
import type { CameraFrameSpec, TemplateSlotRect } from "@/lib/framePresets";
import { CaptureHistogram, CaptureZebraOverlay } from "./CaptureHistogram";
import type { FrameGuide, SettingsMode } from "./CameraSettingsDeck";
import { CaptureHorizon } from "./CaptureHorizon";
import { FilmCanvas } from "./FilmCanvas";
import { OpticPresetPicker } from "./OpticPresetPicker";
import { GlassSheet } from "./GlassSheet";
import { TonePadPopover } from "./TonePadPopover";
import { TopNotificationPill } from "./TopNotificationPill";
import { ViewfinderLight } from "./ViewfinderLight";
import "./CaptureScreen.reform.css";

const CameraFrameCards = lazy(() => import("./CameraFrameCards").then((m) => ({ default: m.CameraFrameCards })));
const LiveTemplateOverlay = lazy(() => import("./LiveTemplateOverlay").then((m) => ({ default: m.LiveTemplateOverlay })));
const CameraSettingsDeck = lazy(() => import("./CameraSettingsDeck").then((m) => ({ default: m.CameraSettingsDeck })));
const DateStampSheet = lazy(() => import("./DateStampControls").then((m) => ({ default: m.DateStampSheet })));

const WB_PRESET_TUNING: Record<WhiteBalancePreset, { temp?: number; tint?: number }> = {
  auto: {},
  tungsten: { temp: 28, tint: 52 },
  fluorescent: { temp: 38, tint: 58 },
  daylight: { temp: 50, tint: 50 },
  cloudy: { temp: 64, tint: 51 },
  shade: { temp: 76, tint: 53 },
};

function getPosterRatio(aspect: PosterAspect): number {
  switch (aspect) {
    case "1:1": return 1;
    case "3:4": return 3 / 4;
    case "3:2": return 1.5;
    case "2.39:1": return 2.39;
    case "9:16": return 9 / 16;
    default: return 4 / 5;
  }
}

interface CaptureScreenProps {
  activeRoll: FilmRollSession;
  lastPhoto?: RollPhotoItem;
  resumeCamera: boolean;
  onCameraConnected: (connected: boolean) => void;
  onCaptureFrame: (
    url: string,
    recipe: RecipeValues,
    previewDataUrl?: string,
    meta?: {
      rotation?: 0 | 90 | 180 | 270;
      maskDataUrl?: string;
      photoFileUri?: string;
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
  ) => (() => void) | void;
  onAttachCaptureMetadata?: (
    photoId: string,
    patch: {
      subjectMaskDataUrl?: string;
      maskFileUri?: string;
      previewDataUrl?: string;
      autoTone?: AutoTone;
      autoToneEnabled?: boolean;
      livePhotoVideoUri?: string;
      livePhotoWebPath?: string;
      livePhotoDone?: boolean;
    },
  ) => void;
  onCaptureVideo?: (payload: {
    posterDataUrl: string;
    recipe: RecipeValues;
    videoUri?: string;
    videoFilePath?: string;
    videoMeta: VideoMediaMeta;
  }) => RollPhotoItem | undefined;
  onDevelopPhoto?: (photoId: string) => void;
  onOpenVideoInCompose?: (photo: RollPhotoItem) => void;
  framePreset?: CameraFramePreset;
  capturedForPreset: number;
  capturedSlotPhotos: readonly (RollPhotoItem | undefined)[];
  onRetakeFrameSlot: (index: number) => void;
  looks: CameraLookLayer[];
  onChangeLooks: (looks: CameraLookLayer[]) => void;
  finishingWash?: FinishingWashRef | null;
  onChangeFinishingWash?: (wash: FinishingWashRef | null) => void;
  dualPreset: boolean;
  hasPro?: boolean;
  onOpenPro?: (ctx: ProPaywallContext) => void;
  getCustomLutAccess?: () => FeatureQuotaDecision;
  onCommitCustomLut?: () => void;
  getProCaptureAccess?: () => FeatureQuotaDecision;
  onCommitProCapture?: () => void;
  onToggleDualPreset: (enabled: boolean) => void;
  smartLightEnabled?: boolean;
  soundEnabled: boolean;
  onToggleSound: (enabled: boolean) => void;
  hapticsEnabled: boolean;
  onToggleHaptics: (enabled: boolean) => void;
  showFocalTag?: boolean;
  onToggleShowFocalTag?: (enabled: boolean) => void;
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
  exportFormat?: ExportFormat;
  onChangeExportFormat?: (format: ExportFormat) => void;
  puristRollMode?: boolean;
  onTogglePuristRollMode?: (enabled: boolean) => void;
  autoSaveToPhotos?: boolean;
  onToggleAutoSaveToPhotos?: (enabled: boolean) => void;
  hdrFilm?: boolean;
  onToggleHdrFilm?: (enabled: boolean) => void;
  wideColor?: boolean;
  onToggleWideColor?: (enabled: boolean) => void;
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
  appHandlesLivePhotoReady?: boolean;
}

type CameraStatus = "studio" | "starting" | "live" | "denied" | "unavailable";
type CapturePanel = "film" | "frame" | "settings";
const presetCategories = [{ id: "film", label: "Film" }, { id: "cinema", label: "Cinema" }, { id: "bw", label: "B&W" }, { id: "leak", label: "Leaks" }, { id: "flare", label: "Flare" }, { id: "lens", label: "Lens" }, { id: "saved", label: "Saved" }] as const;
const defaultDateStamp: DateStampSettings = { dateStamp: true };
const frameCategories: readonly { id: TemplateCategory; label: string }[] = [
  { id: "picks", label: "Editorial Picks" },
  { id: "all", label: "All" },
  { id: "film", label: "Film" },
  { id: "cinema", label: "Cinema" },
  { id: "editorial", label: "Editorial" },
  { id: "strip", label: "Strip" },
  { id: "archive", label: "Archive" },
];
const frameRatios: Record<Exclude<CaptureAspect, "full">, number> = VIDEO_ASPECT_RATIOS;
const PHOTO_ASPECTS: readonly CaptureAspect[] = PHOTO_ASPECT_CHOICES;
type FrameRatio = CaptureAspect;
const quickZoomStops = [0.5, 1, 2, 3];
const filmTabStocks = getStocksForTab("film");
const cinemaTabStocks = getStocksForTab("cinema");
const bwTabStocks = getStocksForTab("bw");
const stockPreviewRecipes = new Map<FilmStockId, RecipeValues>(
  FILM_STOCKS.map((film) => [film.id, createDefaultRecipe(film.id, false)]),
);
const originalPreview = createLookRecipe("aster-400", { kind: "original" });
type Point = { x: number; y: number };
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
  activeRoll, lastPhoto, resumeCamera, onCameraConnected, onCaptureFrame, onAttachCaptureMetadata, onCaptureVideo, onDevelopPhoto, onOpenVideoInCompose: _onOpenVideoInCompose, onTryStudio, onImportPhoto, onRequestSwitchStock,
  onConfirmSwitchStock, onOpenContactSheet, onOpenRoll, onOpenTemplates, appHandlesLivePhotoReady = false,
  framePreset, capturedForPreset, capturedSlotPhotos, onRetakeFrameSlot, onChangeFramePreset, onPreviewFramePreset, looks, onChangeLooks, finishingWash: controlledFinishingWash, onChangeFinishingWash, dualPreset, hasPro = false, onOpenPro, getCustomLutAccess, onCommitCustomLut, getProCaptureAccess, onCommitProCapture, onToggleDualPreset, smartLightEnabled = true, soundEnabled, onToggleSound, hapticsEnabled, onToggleHaptics, showFocalTag = false, onToggleShowFocalTag: _onToggleShowFocalTag, histogramEnabled = false, onToggleHistogram, zebraEnabled = false, onToggleZebra, finderStyle = "glass", onChangeFinderStyle, mirrorCamera = true, cameraDateStamp = defaultDateStamp, onChangeDateStamp, onToggleMirror, highResExport, exportFormat = "heic", onChangeExportFormat, puristRollMode = false, onTogglePuristRollMode, autoSaveToPhotos = false, onToggleAutoSaveToPhotos, hdrFilm = false, onToggleHdrFilm, wideColor = false, onToggleWideColor, preserveCameraSettings, onTogglePreserveCameraSettings, savedCameraPrefs, onChangeSavedCameraPrefs, savedLooks, pinnedStocks, onTogglePinStock, onSaveLook, onDeleteSavedLook,
}: CaptureScreenProps) {
  const { t } = useTranslation();
  const usingNative = isNativeIosCameraSupported();
  const initialPrefs = preserveCameraSettings ? savedCameraPrefs : undefined;
  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const viewfinder = useRef<HTMLCanvasElement>(null);
  const nativeOpticsRef = useRef<HTMLCanvasElement>(null);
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
  const inFlightCapturesRef = useRef(0);
  const inFlightProCapturesRef = useRef(0);
  const pendingMaskPhotoIdsRef = useRef<Map<string, string>>(new Map());
  const pendingLivePhotoIdsRef = useRef<Map<string, string>>(new Map());
  const completedLivePhotoByCaptureIdRef = useRef<Map<string, { livePhotoVideoUri: string; livePhotoWebPath?: string; failed?: boolean }>>(new Map());
  const liveCaptureTimerRef = useRef<number>(undefined);
  const pressShutterRef = useRef<() => void>(() => undefined);
  const shutterTimer = useRef<number>(undefined);
  const zoomDialTimer = useRef<number>(undefined);
  const videoFrameRef = useRef<HTMLCanvasElement | null>(null);
  const frameIndexRef = useRef(0);
  const recorderSession = useRef<AbortController | undefined>(undefined);
  const recorderStarted = useRef(false);
  const nativeRecordingRef = useRef(false);
  const recordingSecondsRef = useRef(0);
  const takeSize = useRef<VideoTakeSize | undefined>(undefined);
  const zoomDialRef = useRef<HTMLDivElement>(null);
  const changingLock = useRef(false);
  const lastSavedPrefsJson = useRef<string>(undefined);
  const zoomQueue = useRef(Promise.resolve());
  const [wantsCamera, setWantsCamera] = useState(() => resumeCamera || Capacitor.isNativePlatform());
  const [camera, setCamera] = useState<CameraStatus>(() => wantsCamera ? "starting" : "studio");
  const [attempt, setAttempt] = useState(0);
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const facingRef = useRef(facing);
  facingRef.current = facing;
  const [frontCamera, setFrontCamera] = useState(false);
  const frontCameraRef = useRef(frontCamera);
  frontCameraRef.current = frontCamera;
  const [ratio, setRatio] = useState<FrameRatio>(() => initialPrefs?.ratio ?? "3:4");
  const [videoRatio, setVideoRatio] = useState(3 / 4);
  const [sampleRatio, setSampleRatio] = useState(9 / 16);
  const [effectiveZoom, setZoom] = useState(1);
  const [zoomDialOpen, setZoomDialOpen] = useState(false);
  const [ultraWideAvailable, setUltraWideAvailable] = useState(false);
  const [maxHardwareZoom, setMaxHardwareZoom] = useState(MAX_CAMERA_ZOOM);
  const [appliedLensZoom, setAppliedLensZoom] = useState(1);
  const [zoomApplying, setZoomApplying] = useState(false);
  const zoomApplyingCountRef = useRef(0);
  const lastHardwareZoomRef = useRef<{ value: number; at: number } | null>(null);
  const lastHardwareEvRef = useRef<{ value: number; at: number } | null>(null);
  const [nativeHasFlash, setNativeHasFlash] = useState(false);
  const [retinaFlash, setRetinaFlash] = useState(false);
  const [customLut, setCustomLut] = useState<{ data: string; name: string }>();
  const { dateStamp, dateStyle, dateColor, datePosition } = cameraDateStamp;
  const [originalDateStampEnabled, setOriginalDateStampEnabled] = useState(false);
  const [guide, setGuide] = useState<FrameGuide>(() => initialPrefs?.guide ?? "off");
  const [levelEnabled, setLevelEnabled] = useState(() => Boolean(initialPrefs?.levelEnabled));
  const [orientationAllowed, setOrientationAllowed] = useState(
    () => typeof window !== "undefined" && typeof (window.DeviceOrientationEvent as OrientationWithPermission | undefined)?.requestPermission !== "function",
  );
  const [focusModes, setFocusModes] = useState<FocusMode[]>([]);
  const [canSelectFocusPoint, setCanSelectFocusPoint] = useState(false);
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
  const [opticsIntensity, setOpticsIntensity] = useState(() => getOpticDefaultIntensity());
  const [opticsSeed, setOpticsSeed] = useState(() => Math.floor(Math.random() * 0xffffffff));
  const [lookVersion, setLookVersion] = useState<RecipeValues["engineVersion"]>(3);
  const [opticPreviewUrl, setOpticPreviewUrl] = useState<string>();
  const [nativeHistogram, setNativeHistogram] = useState<{ bins: number[]; clipHi: number } | null>(null);
  const [sensorRanges, setSensorRanges] = useState({
    minIso: 50,
    maxIso: 3200,
    minExposureDurationSec: 1 / 8000,
    maxExposureDurationSec: 0.5,
  });
  const [liveTelemetry, setLiveTelemetry] = useState<{
    iso?: number;
    exposureDurationSec?: number;
    kelvin?: number;
    evBias?: number;
  }>({});
  const [manualIso, setManualIso] = useState<number | null>(null);
  const [manualShutterSec, setManualShutterSec] = useState<number | null>(null);
  const [manualKelvin, setManualKelvin] = useState<number | null>(null);
  const [manualTint, setManualTint] = useState<number>(0);
  const [doubleExposure, setDoubleExposure] = useState(() => Boolean(initialPrefs?.doubleExposure));
  const [doubleBlend, setDoubleBlend] = useState<"screen" | "lighten" | "soft-light">("screen");
  const [doubleOpacity, setDoubleOpacity] = useState<number>(0.65);
  const [firstExposure, setFirstExposure] = useState<string>();
  const [captureProfile, setCaptureProfile] = useState<CaptureProfileMode>(() => initialPrefs?.captureProfile ?? "natural");
  const [meteringMode, setMeteringMode] = useState<"matrix" | "highlight">(() => initialPrefs?.meteringMode ?? "matrix");
  const [captureDepthAperture, setCaptureDepthAperture] = useState<number>(() => initialPrefs?.captureDepthAperture ?? 16);
  const [livePhotoSupported, setLivePhotoSupported] = useState(false);
  const [livePhotoEnabled, setLivePhotoEnabled] = useState(() => Boolean(initialPrefs?.livePhotoEnabled));
  const [livePhotoCapturing, setLivePhotoCapturing] = useState(false);
  const [multiCamSupported, setMultiCamSupported] = useState(false);
  const [dualMode, setDualMode] = useState(false);
  const [dualLayout, setDualLayout] = useState<DualCameraLayout>("square");
  const [dualPipPos, setDualPipPos] = useState<DualPipPosition>(() => getDefaultDualPipPosition("square"));
  const [dualPipDragging, setDualPipDragging] = useState(false);
  const [dualSwapped, setDualSwapped] = useState(false);
  const dualHasCustomPosRef = useRef(false);
  const dualLayoutRef = useRef(dualLayout);
  dualLayoutRef.current = dualLayout;
  const dualPipPosRef = useRef(dualPipPos);
  dualPipPosRef.current = dualPipPos;
  const dualPipDraggingRef = useRef(dualPipDragging);
  dualPipDraggingRef.current = dualPipDragging;
  const dualSwappedRef = useRef(dualSwapped);
  dualSwappedRef.current = dualSwapped;
  const dualModeRef = useRef(dualMode);
  dualModeRef.current = dualMode;
  const pipDragRafRef = useRef<number>(undefined);
  const pipPendingConfigPosRef = useRef<DualPipPosition | null>(null);
  const pipDragStateRef = useRef<{
    pointerId: number;
    offsetNormX: number;
    offsetNormY: number;
  } | null>(null);
  const [tonePad, setTonePad] = useState<TonePadValues>(() => initialPrefs?.tonePad ?? DEFAULT_TONE_PAD);
  const [tonePadOpen, setTonePadOpen] = useState(false);
  const [hudExpanded, setHudExpanded] = useState(false);
  const tonePadActive = hasNonNeutralTonePad(tonePad);
  const [settingsInitialMode, setSettingsInitialMode] = useState<SettingsMode | undefined>(undefined);
  const [nativeSessionGen, setNativeSessionGen] = useState(0);
  const [photoResolution, setPhotoResolution] = useState<24 | 48>(() => initialPrefs?.photoResolution ?? 48);
  const [proHighResArmed, setProHighResArmed] = useState(false);
  const proHighResArmedRef = useRef(proHighResArmed);
  proHighResArmedRef.current = proHighResArmed;
  const photoResolutionRef = useRef<24 | 48>(photoResolution);
  photoResolutionRef.current = photoResolution;
  const proCaptureAccess = getProCaptureAccess?.();
  const canUseProCapture = hasPro || (proCaptureAccess?.allowed ?? true);
  const effectiveCaptureProfile: CaptureProfileMode = canUseProCapture ? captureProfile : "natural";
  const effectiveCaptureProfileRef = useRef<CaptureProfileMode>(effectiveCaptureProfile);
  effectiveCaptureProfileRef.current = effectiveCaptureProfile;
  const isProPhotoCapture = !frontCamera && (effectiveCaptureProfile !== "natural" || (!hasPro && proHighResArmed));
  const effectiveTargetMp: 12 | 24 | 48 = !frontCamera && (hasPro || (isProPhotoCapture && canUseProCapture))
    ? photoResolution
    : 12;
  const effectiveTargetMpRef = useRef<12 | 24 | 48>(effectiveTargetMp);
  effectiveTargetMpRef.current = effectiveTargetMp;
  const appliedProfileKeyRef = useRef<string>("");
  const lastTapFocusRef = useRef<Point | null>(null);
  const [flashStyle, setFlashStyle] = useState<"film" | "true-color">(() => initialPrefs?.flashStyle ?? "film");
  const [rearMaxPhotoMp, setRearMaxPhotoMp] = useState<number>(0);
  const [constantColorSupported, setConstantColorSupported] = useState(false);
  const [appleLogSupported, setAppleLogSupported] = useState(false);
  const [appleLog, setAppleLog] = useState<boolean>(() => Boolean(preserveCameraSettings && savedCameraPrefs?.appleLog));
  const recordingAppleLogRef = useRef(false);
  const resetAppleLogAfterStopRef = useRef(false);
  const [rearRawAvailable, setRearRawAvailable] = useState(false);
  const [rearProRawAvailable, setRearProRawAvailable] = useState(false);
  const [focusPeaking, setFocusPeaking] = useState(() => Boolean(initialPrefs?.focusPeaking));
  const [manualFocus, setManualFocus] = useState<number | null>(null);
  const [nativePreviewEnabled, setNativePreviewEnabled] = useState(() => usingNative);
  const highResExportRef = useRef(highResExport);
  highResExportRef.current = highResExport;
  const micEnabledRef = useRef(true);
  const onAttachCaptureMetadataRef = useRef(onAttachCaptureMetadata);
  onAttachCaptureMetadataRef.current = onAttachCaptureMetadata;
  const lastNativeLookKeyRef = useRef<string | undefined>(undefined);
  const [cameraNotice, setCameraNotice] = useState("");
  const cameraNoticeTimer = useRef<number>(undefined);
  const [lookSavedNotice, setLookSavedNotice] = useState(false);
  const [videoMode, setVideoMode] = useState(false);
  const [videoFps, setVideoFps] = useState<VideoCadenceFps>(24);
  const [fpsPopoverOpen, setFpsPopoverOpen] = useState(false);
  const [stampSheetOpen, setStampSheetOpen] = useState(false);
  const [customStampDate, setCustomStampDate] = useState<string>();
  const [activeVideoPresetId, setActiveVideoPresetId] = useState<string>("daylight");
  const [videoGateWeave, setVideoGateWeave] = useState(false);
  const [videoShutterFlicker, setVideoShutterFlicker] = useState(false);
  const [autoMotion180, setAutoMotion180] = useState(() => initialPrefs?.autoMotion180 !== false);
  const [micEnabled, setMicEnabled] = useState(true);
  micEnabledRef.current = micEnabled;
  const [torchEnabled, setTorchEnabled] = useState(false);
  const [localFinishingWash, setLocalFinishingWash] = useState<FinishingWashRef | null>(null);
  const finishingWash = controlledFinishingWash !== undefined ? controlledFinishingWash : localFinishingWash;
  const setFinishingWash = useCallback(
    (next: FinishingWashRef | null | ((prev: FinishingWashRef | null) => FinishingWashRef | null)) => {
      const resolved = typeof next === "function" ? next(finishingWash) : next;
      if (onChangeFinishingWash) onChangeFinishingWash(resolved);
      else setLocalFinishingWash(resolved);
    },
    [finishingWash, onChangeFinishingWash],
  );
  const [videoPhase, setVideoPhase] = useState<"idle" | "starting" | "recording" | "finishing">("idle");
  const recording = videoPhase === "recording";
  const videoBusy = videoPhase !== "idle";
  const [recordingPaused, setRecordingPaused] = useState(false);
  const [pauseBusy, setPauseBusy] = useState(false);
  const [instantPhotoBusy, setInstantPhotoBusy] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const recordingElapsedMsRef = useRef(0);
  const webRecorderControlsRef = useRef<{ pause: () => void; resume: () => void } | null>(null);
  const [justSavedVideo, setJustSavedVideo] = useState<{
    photoId: string;
    durationSec: number;
  }>();
  const [videoNotice, setVideoNotice] = useState("");
  const videoModeRef = useRef(videoMode);
  const videoFpsRef = useRef(videoFps);
  const videoGateWeaveRef = useRef(videoGateWeave);
  const videoShutterFlickerRef = useRef(videoShutterFlicker);
  videoModeRef.current = videoMode;
  videoFpsRef.current = videoFps;
  videoGateWeaveRef.current = videoGateWeave;
  videoShutterFlickerRef.current = videoShutterFlicker;
  recordingSecondsRef.current = recordingSeconds;
  const swipeStartY = useRef<number | null>(null);
  const stopVideoRecordingRef = useRef<() => void>(() => undefined);
  const [delay, setDelay] = useState(() => initialPrefs?.delay ?? 0);
  const [remaining, setRemaining] = useState(0);
  const [studioStock, setStudioStock] = useState(activeRoll.stock);
  const [panel, setPanel] = useState<CapturePanel>();
  const [presetCategory, setPresetCategory] = useState<(typeof presetCategories)[number]["id"]>(
    () => getFilmStock(activeRoll.stock).drawerTab ?? "film",
  );
  const prevActiveStockRef = useRef(activeRoll.stock);
  useEffect(() => {
    if (prevActiveStockRef.current === activeRoll.stock) return;
    prevActiveStockRef.current = activeRoll.stock;
    setStudioStock(activeRoll.stock);
    setPresetCategory(getFilmStock(activeRoll.stock).drawerTab ?? "film");
    // Apple Photographic Styles discipline: reset 2D Tone Pad cleanly on Film Stock switch.
    setTonePad(DEFAULT_TONE_PAD);
    setTonePadOpen(false);
  }, [activeRoll.stock]);
  const dockOpen = panel === "film" || panel === "frame" || panel === "settings";
  useEffect(() => {
    if (dockOpen || stampSheetOpen) {
      setHudExpanded(false);
      setTonePadOpen(false);
    }
  }, [dockOpen, stampSheetOpen]);
  const [frameTools, setFrameTools] = useState(false);
  const [frameCategory, setFrameCategory] = useState<TemplateCategory>("all");
  const [pending, setPending] = useState<{ stock: FilmStockId; count: number; parked: number; savedLook?: SavedLookPreset }>();
  const [flash, setFlash] = useState(false);
  const [meteringFlash, setMeteringFlash] = useState(false);
  const [flippingCamera, setFlippingCamera] = useState(false);
  const deferredShutterMapRef = useRef<Map<string, boolean>>(new Map());
  const [flashMode, setFlashMode] = useState<FlashMode>(() => initialPrefs?.flashMode ?? "off");
  const [hasTorch, setHasTorch] = useState(false);
  const [lighting, setLighting] = useState(false);
  const [importError, setImportError] = useState(false);
  const live = camera === "live";
  const nativePreviewActive = usingNative && live && nativePreviewEnabled && !(doubleExposure && Boolean(firstExposure));
  const nativePreviewActiveRef = useRef(nativePreviewActive);
  nativePreviewActiveRef.current = nativePreviewActive;
  const effectiveLivePhoto =
    usingNative &&
    live &&
    livePhotoSupported &&
    livePhotoEnabled &&
    !videoMode &&
    !dualMode &&
    !doubleExposure &&
    effectiveCaptureProfile === "natural" &&
    captureDepthAperture >= 15.8;
  const studio = camera === "studio" || camera === "unavailable" || camera === "denied";
  const mirrorPreview = live && frontCamera;
  const mirrorCapture = mirrorPreview && mirrorCamera;
  const stockId = live || camera === "starting" ? activeRoll.stock : studioStock;
  const stock = getFilmStock(stockId);
  const isOriginalLook = looks.length === 0 && !finishingWash;
  const hasStockLook = looks.some((item) => item.kind === "stock");
  const activeMoodId = finishingWash?.kind === "mood" ? finishingWash.id : looks.find((item) => item.kind === "mood")?.id;
  const activeToneId = finishingWash?.kind === "tone" ? finishingWash.id : looks.find((item) => item.kind === "tone")?.id;
  const activeOpticCat: ActiveFilmOpticCategory =
    presetCategory === "flare" ? "flare" : presetCategory === "lens" ? "lens" : "leak";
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
    const effectiveDateStamp = base.base === "original" ? originalDateStampEnabled : dateStamp;
    // Single-owner EV: on native iOS, hardware setExposureBias owns live EV so software
    // recipe.light stays at base.light without double-applying exposure compensation.
    const hardwareOwnsEv = usingNative && live;
    const effectiveLight = hardwareOwnsEv
      ? base.light
      : Math.min(100, Math.max(0, base.light + lightOffset));
    return {
      ...base,
      ...(finishingWash?.kind === "mood" ? { mood: finishingWash.id } : {}),
      ...(finishingWash?.kind === "tone" ? { tone: finishingWash.id } : {}),
      light: effectiveLight,
      grain: grainOverride ?? base.grain,
      fade: fadeOverride ?? base.fade,
      ...(typeof halationOverride === "number" ? { halation: halationOverride } : {}),
      ...(typeof bloomOverride === "number" ? { bloom: bloomOverride } : {}),
      ...(typeof tempOverride === "number" ? { temp: tempOverride } : {}),
      ...(typeof tintOverride === "number" ? { tint: tintOverride } : {}),
      ...(typeof contrastOverride === "number" ? { contrast: contrastOverride } : {}),
      ...(typeof vignetteOverride === "number" ? { vignette: vignetteOverride } : {}),
      ...(customLut ? { customLutData: customLut.data, customLutName: customLut.name } : {}),
      ...(hasNonNeutralTonePad(tonePad) ? { tonePad } : {}),
      opticsSeed,
      engineVersion: lookVersion,
      dateStamp: effectiveDateStamp,
      dateStyle,
      dateColor,
      datePosition,
    };
  }, [stockId, usingNative, live, finishingWash, dateStamp, originalDateStampEnabled, dateStyle, dateColor, datePosition, opticsSeed, lookVersion, lightOffset, grainOverride, fadeOverride, halationOverride, bloomOverride, tempOverride, tintOverride, contrastOverride, vignetteOverride, customLut, tonePad]);
  const recipe = useMemo(() => buildRecipe(looks, opticsIntensity), [buildRecipe, looks, opticsIntensity]);
  const hasActiveOptics = hasRenderableOptics(recipe.optics);
  const previewOptic = (id?: FilmOpticId) => buildRecipe(
    selectOpticLayer(looks, activeOpticCat, id, dualPreset),
    id ? getOpticDefaultIntensity(id) : opticsIntensity,
  );
  const selectOptic = (id?: FilmOpticId) => {
    if (id) {
      const currentOptic = getActiveOpticId(activeOpticCat);
      if (currentOptic !== id || opticsIntensity === 0) {
        setOpticsIntensity(getOpticDefaultIntensity(id));
      }
    }
    onChangeLooks(selectOpticLayer(looks, activeOpticCat, id, dualPreset));
    void triggerSelectionHaptic();
  };
  const full = activeRoll.frameIds.length >= activeRoll.frameLimit;
  const rollLocked = Boolean(puristRollMode) && full;
  const [loadedFramePreset, setLoadedFramePreset] = useState<CameraFrameSpec | undefined>(undefined);
  useEffect(() => {
    if (!framePreset) {
      setLoadedFramePreset(undefined);
      return;
    }
    let active = true;
    void import("@/lib/framePresets").then(({ getCameraFramePreset }) => {
      if (active) setLoadedFramePreset(getCameraFramePreset(framePreset));
    }).catch(() => undefined);
    return () => { active = false; };
  }, [framePreset]);
  const selectedPreset = framePreset && loadedFramePreset?.id === framePreset ? loadedFramePreset : undefined;
  const preset = videoMode || dualMode ? undefined : selectedPreset;
  const firstEmptySlot = capturedSlotPhotos.findIndex((item) => !item);
  const activeSlotIndex = selectedPreset
    ? (firstEmptySlot >= 0 ? firstEmptySlot : Math.min(capturedSlotPhotos.length, Math.max(0, selectedPreset.slots.length - 1)))
    : 0;
  const activeSlot = preset?.slots[activeSlotIndex];
  const availableAspects: readonly FrameRatio[] = videoMode ? VIDEO_ASPECT_CHOICES : PHOTO_ASPECTS;
  const fullFrame = !dualMode && !preset && ratio === "full";
  const tallVideoFrame = !fullFrame && !preset && (dualMode || (videoMode && ratio === "9:16"));
  const sourceRatio = live ? videoRatio : sampleRatio;
  const captureRatio = dualMode ? 9 / 16 : preset ? getPosterRatio(preset.aspect) : (ratio === "full" ? sourceRatio : frameRatios[ratio]);
  const resolvedFixedAspect = preset
    ? getPosterRatio(preset.aspect) * (activeSlot ? activeSlot.w / activeSlot.h : 1)
    : ratio === "full"
      ? undefined
      : frameRatios[ratio];
  const resolvedFixedAspectRef = useRef<number | undefined>(resolvedFixedAspect);
  resolvedFixedAspectRef.current = resolvedFixedAspect;
  const controlsDisabled = camera === "starting" || remaining > 0 || flash || lighting || retinaFlash || videoBusy;
  const flashAvailable = !live || hasTorch || nativeHasFlash || frontCamera;
  const videoTorchAvailable = live && hasTorch && !frontCamera;
  const flashArmed = flashAvailable && flashMode !== "off";
  const hasHardwareUltraWide = live && ultraWideAvailable;
  const hwZoomMin = hasHardwareUltraWide ? MIN_CAMERA_ZOOM : 1;
  const requestedLensZoom = live && (usingNative || hasHardwareUltraWide || maxHardwareZoom > 1)
    ? Math.min(maxHardwareZoom, Math.max(hwZoomMin, effectiveZoom))
    : 1;
  const residualZoom = Math.max(1, effectiveZoom / Math.max(1, appliedLensZoom));
  const switchingLens = flippingCamera || zoomApplying;
  const canLockFocus = live && (usingNative || (canSelectFocusPoint && focusModes.includes("continuous") && focusModes.includes("single-shot")));
  const stampDate = customStampDate ?? new Date().toISOString();
  const stampDateRef = useRef(stampDate);
  stampDateRef.current = stampDate;
  const defaultStampColor = dateStyle === "dot" ? "amber" : "white";
  const stampPalette = DATE_STAMP_COLORS[dateColor ?? defaultStampColor] ?? DATE_STAMP_COLORS.white;
  const hasFreshSavedVideo = Boolean(justSavedVideo && lastPhoto?.id === justSavedVideo.photoId);
  const showRollVideoDuration = lastPhoto?.mediaType === "video" || hasFreshSavedVideo;
  const rollVideoDurationSec = hasFreshSavedVideo ? justSavedVideo!.durationSec : lastPhoto?.videoMeta?.durationSec;

  const applyZoom = (value: number) => {
    const next = clampCameraZoom(Math.max(hasHardwareUltraWide ? MIN_CAMERA_ZOOM : 1, value));
    if (Math.floor(effectiveZoom * 2) !== Math.floor(next * 2)) {
      playDialTick();
      void triggerMechanicalDetent(0.38);
    }
    setZoom(next);
  };
  const applyZoomRef = useRef(applyZoom);
  applyZoomRef.current = applyZoom;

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
    if (panel === "film" && (presetCategory === "film" || presetCategory === "cinema" || presetCategory === "bw")) {
      selectedStock.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [panel, presetCategory, stockId, hasStockLook, isOriginalLook, activeMoodId, activeToneId]);

  const recipeRef = useRef(recipe);
  const residualZoomRef = useRef(residualZoom);
  const mirrorPreviewRef = useRef(mirrorPreview);
  const mirrorCaptureRef = useRef(mirrorCapture);
  const activeSlotRef = useRef(activeSlot);
  const doubleStateRef = useRef({ enabled: doubleExposure, blend: doubleBlend, opacity: doubleOpacity });
  recipeRef.current = recipe;
  residualZoomRef.current = residualZoom;
  mirrorPreviewRef.current = mirrorPreview;
  mirrorCaptureRef.current = mirrorCapture;
  activeSlotRef.current = activeSlot;
  doubleStateRef.current = { enabled: doubleExposure, blend: doubleBlend, opacity: doubleOpacity };

  useEffect(() => {
    if (!preserveCameraSettings) {
      lastSavedPrefsJson.current = undefined;
      return;
    }
    const savedPhotoRatio: CameraPreservedSettings["ratio"] =
      ratio === "16:9" || ratio === "2.39:1" ? "3:4" : ratio;
    const nextPrefs: CameraPreservedSettings = {
      ratio: savedPhotoRatio,
      guide,
      levelEnabled,
      showFocalTag,
      delay,
      wbPreset,
      tempOverride,
      tintOverride,
      doubleExposure,
      captureProfile,
      autoMotion180,
      focusPeaking,
      flashMode,
      photoResolution,
      flashStyle,
      meteringMode,
      captureDepthAperture: captureDepthAperture < 15.8 ? captureDepthAperture : undefined,
      tonePad: hasNonNeutralTonePad(tonePad) ? tonePad : undefined,
      livePhotoEnabled,
    };
    const serialized = JSON.stringify(nextPrefs);
    if (serialized === lastSavedPrefsJson.current) return;
    lastSavedPrefsJson.current = serialized;
    onChangeSavedCameraPrefs(nextPrefs);
  }, [preserveCameraSettings, ratio, guide, levelEnabled, showFocalTag, delay, wbPreset, tempOverride, tintOverride, doubleExposure, captureProfile, autoMotion180, focusPeaking, flashMode, photoResolution, flashStyle, meteringMode, captureDepthAperture, tonePad, livePhotoEnabled, onChangeSavedCameraPrefs]);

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
    const runDual = usingNative && dualMode;
    let stream: MediaStream | undefined;
    let torchRecheckTimer: number | undefined;
    let interruptedListener: { remove: () => Promise<void> } | undefined;
    let hardwareShutterListener: { remove: () => Promise<void> } | undefined;
    let cameraControlListener: { remove: () => Promise<void> } | undefined;
    let telemetryListener: { remove: () => Promise<void> } | undefined;
    let maskReadyListener: { remove: () => Promise<void> } | undefined;
    let shutterExposedListener: { remove: () => Promise<void> } | undefined;
    let thermalListener: { remove: () => Promise<void> } | undefined;
    let liveEndedListener: { remove: () => Promise<void> } | undefined;
    let liveReadyListener: { remove: () => Promise<void> } | undefined;
    const video = videoRef.current;

    async function connectNative() {
      try {
        if (runDual) {
          await queueNativeCameraOperation(() =>
            startDualCamera({
              layout: dualLayoutRef.current,
              pipX: dualHasCustomPosRef.current ? dualPipPosRef.current.x : undefined,
              pipY: dualHasCustomPosRef.current ? dualPipPosRef.current.y : undefined,
              swapped: dualSwappedRef.current,
            }),
          );
          if (cancelled) return;
          appliedProfileKeyRef.current = "";
          setFrontCamera(false);
          setUltraWideAvailable(false);
          setMaxHardwareZoom(1);
          setHasTorch(false);
          setNativeHasFlash(false);
          setAppliedLensZoom(1);
          setZoom(1);
          setManualFocus(null);
          setManualIso(null);
          setManualShutterSec(null);
          setManualKelvin(null);
          setManualTint(0);
          setVideoRatio(9 / 16);
          lastNativeLookKeyRef.current = undefined;
          setNativeSessionGen((g) => g + 1);
          setCamera("live");
          onCameraConnected(true);
        } else {
          const isFrontStart = facingRef.current === "user";
          const startProfile: CaptureProfileMode = isFrontStart ? "natural" : effectiveCaptureProfileRef.current;
          const startTargetMp: 12 | 24 | 48 = isFrontStart ? 12 : effectiveTargetMpRef.current;
          const res = await queueNativeCameraOperation(() =>
            TrouvailleCamera.start({
              facing: facingRef.current,
              captureProfile: startProfile,
              highResExport: !isFrontStart && Boolean(highResExportRef.current || startTargetMp > 12),
              targetMegapixels: startTargetMp,
              videoMode: videoModeRef.current,
              withAudio: micEnabledRef.current,
            }),
          );
          if (cancelled) return;
          appliedProfileKeyRef.current = `${startProfile}|${startTargetMp}`;
          setFrontCamera(res.frontCamera);
          if (!res.frontCamera) {
            setRearRawAvailable(Boolean(res.rawAvailable || res.proRawAvailable));
            setRearProRawAvailable(Boolean(res.proRawAvailable));
            if (typeof res.maxPhotoMegapixels === "number" && res.maxPhotoMegapixels > 0) {
              setRearMaxPhotoMp(res.maxPhotoMegapixels);
            }
          }
          setConstantColorSupported(Boolean(res.constantColorSupported));
          setAppleLogSupported(Boolean(res.appleLogSupported));
          setLivePhotoSupported(Boolean(res.livePhotoSupported));
          setMultiCamSupported(Boolean(res.multiCamSupported));
          if (res.width && res.height) setVideoRatio(res.width / res.height);
          nativePhotoSizeRef.current = {
            width: res.photoWidth || res.width || 3024,
            height: res.photoHeight || res.height || 4032,
          };
          setSensorRanges({
            minIso: res.minIso && res.minIso > 0 ? res.minIso : 50,
            maxIso: res.maxIso && res.maxIso > 0 ? res.maxIso : 3200,
            minExposureDurationSec:
              res.minExposureDurationSec && res.minExposureDurationSec > 0 ? res.minExposureDurationSec : 1 / 8000,
            maxExposureDurationSec:
              res.maxExposureDurationSec && res.maxExposureDurationSec > 0 ? res.maxExposureDurationSec : 0.5,
          });
          setUltraWideAvailable(res.ultraWideAvailable);
          setMaxHardwareZoom(Math.max(1, res.maxZoom || MAX_CAMERA_ZOOM));
          setHasTorch(res.hasTorch);
          setNativeHasFlash(res.hasFlash);
          setAppliedLensZoom(1);
          setZoom(1);
          setManualFocus(null);
          setManualIso(null);
          setManualShutterSec(null);
          setManualKelvin(null);
          setManualTint(0);
          lastNativeLookKeyRef.current = undefined;
          setNativeSessionGen((g) => g + 1);
          setCamera("live");
          onCameraConnected(true);
        }
        const [interruptedHandle, shutterHandle, controlHandle, telemetryHandle, maskHandle, exposedHandle, thermalHandle, liveEndHandle] = await Promise.all([
          TrouvailleCamera.addListener("cameraInterrupted", ({ interrupted }) => {
            if (cancelled) return;
            if (interrupted) {
              torchExposure.current?.abort();
              setCamera("unavailable");
            } else {
              setCamera("live");
            }
          }),
          TrouvailleCamera.addListener("hardwareShutter", ({ phase }) => {
            if (cancelled || phase !== "began") return;
            pressShutterRef.current();
          }),
          TrouvailleCamera.addListener("cameraControlChanged", ({ control, value }) => {
            if (cancelled || typeof value !== "number") return;
            const now = performance.now();
            if (control === "zoom") {
              const clamped = clampCameraZoom(value);
              lastHardwareZoomRef.current = { value: clamped, at: now };
              setAppliedLensZoom(clamped);
              applyZoomRef.current(clamped);
            } else if (control === "ev") {
              const offset = Math.max(-24, Math.min(24, Math.round(value * 12)));
              lastHardwareEvRef.current = { value: offset, at: now };
              setLightOffset(offset);
            }
          }),
          TrouvailleCamera.addListener("cameraTelemetry", ({ iso, exposureDurationSec, kelvin, evBias }) => {
            if (cancelled) return;
            setLiveTelemetry({
              ...(typeof iso === "number" && iso > 0 ? { iso } : {}),
              ...(typeof exposureDurationSec === "number" && exposureDurationSec > 0 ? { exposureDurationSec } : {}),
              ...(typeof kelvin === "number" && kelvin > 0 ? { kelvin } : {}),
              ...(typeof evBias === "number" && Number.isFinite(evBias) ? { evBias } : {}),
            });
          }),
          TrouvailleCamera.addListener("subjectMaskReady", ({ captureId, maskFileUri, maskUrl }) => {
            if (cancelled || !captureId) return;
            const photoId = pendingMaskPhotoIdsRef.current.get(captureId);
            if (!photoId) return;
            pendingMaskPhotoIdsRef.current.delete(captureId);
            const resolvedMask = maskFileUri ? resolveNativeFileSrc(maskFileUri) : (maskUrl || undefined);
            onAttachCaptureMetadataRef.current?.(photoId, {
              ...(maskFileUri ? { maskFileUri } : {}),
              ...(resolvedMask ? { subjectMaskDataUrl: resolvedMask } : {}),
            });
          }),
          TrouvailleCamera.addListener("shutterExposed", ({ captureId }) => {
            if (cancelled || !captureId) return;
            const isFirstDouble = deferredShutterMapRef.current.get(captureId);
            if (isFirstDouble === undefined) return;
            deferredShutterMapRef.current.delete(captureId);
            if (deferredShutterMapRef.current.size === 0) setMeteringFlash(false);
            playShutterSound();
            if (isFirstDouble) {
              void triggerHaptic("light");
            } else {
              void triggerShutterHaptic("shutter");
            }
            window.clearTimeout(flashTimer.current);
            setFlash(true);
            flashTimer.current = window.setTimeout(() => setFlash(false), 150);
          }),
          TrouvailleCamera.addListener("cameraThermal", ({ state }) => {
            if (cancelled) return;
            if (state === "serious") {
              setCameraNotice("Device is hot — recording quality may drop");
              window.clearTimeout(cameraNoticeTimer.current);
              cameraNoticeTimer.current = window.setTimeout(() => setCameraNotice(""), 2600);
            } else if (state === "critical") {
              setCameraNotice("Device overheated — stopping recording");
              window.clearTimeout(cameraNoticeTimer.current);
              cameraNoticeTimer.current = window.setTimeout(() => setCameraNotice(""), 2600);
              if (nativeRecordingRef.current) {
                stopVideoRecordingRef.current();
              }
            }
          }),
          TrouvailleCamera.addListener("livePhotoRecordingEnded", () => {
            if (cancelled) return;
            window.clearTimeout(liveCaptureTimerRef.current);
            liveCaptureTimerRef.current = window.setTimeout(() => setLivePhotoCapturing(false), 320);
          }),
        ]);
        interruptedListener = interruptedHandle;
        hardwareShutterListener = shutterHandle;
        cameraControlListener = controlHandle;
        telemetryListener = telemetryHandle;
        maskReadyListener = maskHandle;
        shutterExposedListener = exposedHandle;
        thermalListener = thermalHandle;
        liveEndedListener = liveEndHandle;
        if (!appHandlesLivePhotoReady) {
          liveReadyListener = await TrouvailleCamera.addListener(
            "livePhotoMovieReady",
            ({ captureId, livePhotoVideoUri, livePhotoWebPath, failed }) => {
              if (cancelled || !captureId) return;
              const photoId = pendingLivePhotoIdsRef.current.get(captureId);
              if (photoId) {
                pendingLivePhotoIdsRef.current.delete(captureId);
                onAttachCaptureMetadataRef.current?.(photoId, {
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
          );
        }
        if (cancelled) {
          void interruptedListener.remove();
          void hardwareShutterListener.remove();
          void cameraControlListener.remove();
          void telemetryListener.remove();
          void maskReadyListener.remove();
          void shutterExposedListener.remove();
          void thermalListener.remove();
          void liveEndedListener.remove();
          void liveReadyListener?.remove();
          interruptedListener = undefined;
          hardwareShutterListener = undefined;
          cameraControlListener = undefined;
          telemetryListener = undefined;
          maskReadyListener = undefined;
          shutterExposedListener = undefined;
          thermalListener = undefined;
          liveEndedListener = undefined;
          liveReadyListener = undefined;
        }
      } catch (error) {
        if (!cancelled) {
          setUltraWideAvailable(false);
          setNativeHasFlash(false);
          const msg = error instanceof Error ? error.message : String(error);
          if (runDual && !/DENIED/i.test(msg)) {
            setDualMode(false);
            setVideoNotice(msg || "Dual Camera unavailable");
            return;
          }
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
          const modes = getFocusModes(track);
          setFocusModes(modes);
          let supportsPoint = false;
          try {
            supportsPoint = Boolean(
              (navigator.mediaDevices.getSupportedConstraints() as MediaTrackSupportedConstraints & { pointsOfInterest?: boolean }).pointsOfInterest,
            );
          } catch {
            // Browser does not expose point focus.
          }
          setCanSelectFocusPoint(supportsPoint);
          await enableContinuousAutofocus(track, modes);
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
      torchExposure.current?.abort();
      window.clearTimeout(torchRecheckTimer);
      void interruptedListener?.remove();
      void hardwareShutterListener?.remove();
      void cameraControlListener?.remove();
      void telemetryListener?.remove();
      void maskReadyListener?.remove();
      void shutterExposedListener?.remove();
      void thermalListener?.remove();
      void liveEndedListener?.remove();
      void liveReadyListener?.remove();
      window.clearTimeout(liveCaptureTimerRef.current);
      deferredShutterMapRef.current.clear();
      setMeteringFlash(false);
      if (usingNative) {
        if (nativeFrameRef.current && "close" in nativeFrameRef.current.bitmap) {
          nativeFrameRef.current.bitmap.close();
        }
        nativeFrameRef.current = undefined;
        void queueNativeCameraOperation(() =>
          (runDual ? stopDualCamera().then(() => undefined) : TrouvailleCamera.stop()),
        ).catch(() => undefined);
      }
      stream?.getTracks().forEach((track) => track.stop());
      if (video) video.srcObject = null;
    };
  }, [wantsCamera, attempt, usingNative ? (dualMode ? "dual" : "native") : facing, onCameraConnected, usingNative, dualMode]);

  useEffect(() => {
    if (!usingNative || !dualMode || !live || dualPipDraggingRef.current) return;
    void setDualCameraConfig({
      layout: dualLayout,
      pipX: dualPipPos.x,
      pipY: dualPipPos.y,
      swapped: dualSwapped,
      dragging: false,
    }).catch(() => undefined);
  }, [usingNative, dualMode, live, dualLayout, dualPipPos.x, dualPipPos.y, dualSwapped]);

  useEffect(() => {
    if (dualMode) return;
    if (pipDragRafRef.current !== undefined) cancelAnimationFrame(pipDragRafRef.current);
    pipDragStateRef.current = null;
    setDualPipDragging(false);
  }, [dualMode]);

  useEffect(() => () => {
    if (pipDragRafRef.current !== undefined) cancelAnimationFrame(pipDragRafRef.current);
  }, []);

  // Hot-reconfigure captureProfile / resolution in-place without stopping AVCaptureSession or tearing down nativePreviewView.
  useEffect(() => {
    if (!usingNative || !live || dualMode) return;
    const profileToApply: CaptureProfileMode = frontCamera ? "natural" : effectiveCaptureProfile;
    const targetMp: 12 | 24 | 48 = frontCamera ? 12 : effectiveTargetMp;
    const nextKey = `${profileToApply}|${targetMp}`;
    if (appliedProfileKeyRef.current === nextKey) return;
    let cancelled = false;
    void queueNativeCameraOperation(() =>
      setNativeCaptureProfile({
        captureProfile: profileToApply,
        highResExport: !frontCamera && Boolean(highResExport || targetMp > 12),
        targetMegapixels: targetMp,
      }),
    )
      .then((res) => {
        if (cancelled || !res) return;
        appliedProfileKeyRef.current = nextKey;
        if (!res.frontCamera) {
          if (typeof res.rawAvailable === "boolean" || typeof res.proRawAvailable === "boolean") {
            setRearRawAvailable(Boolean(res.rawAvailable || res.proRawAvailable));
            setRearProRawAvailable(Boolean(res.proRawAvailable));
          }
          if (typeof res.maxPhotoMegapixels === "number" && res.maxPhotoMegapixels > 0) {
            setRearMaxPhotoMp(res.maxPhotoMegapixels);
          }
        }
        if (typeof res.constantColorSupported === "boolean") {
          setConstantColorSupported(Boolean(res.constantColorSupported));
        }
        if (typeof res.appleLogSupported === "boolean") {
          setAppleLogSupported(Boolean(res.appleLogSupported));
        }
        if (res.width && res.height) setVideoRatio(res.width / res.height);
        if (res.photoWidth && res.photoHeight) {
          nativePhotoSizeRef.current = { width: res.photoWidth, height: res.photoHeight };
        }
        if (typeof res.ultraWideAvailable === "boolean") {
          setUltraWideAvailable(res.ultraWideAvailable);
        }
        if (typeof res.maxZoom === "number" && res.maxZoom > 0) {
          setMaxHardwareZoom(Math.max(1, res.maxZoom));
        }
        setAppliedLensZoom(1);
        setZoom(1);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [usingNative, live, dualMode, frontCamera, effectiveCaptureProfile, effectiveTargetMp, highResExport]);

  useEffect(() => {
    if (!live || !usingNative || dualMode) return;
    let cancelled = false;
    const now = performance.now();
    const hwEv = lastHardwareEvRef.current;
    const isHardwareEvEcho = Boolean(hwEv && hwEv.value === lightOffset && now - hwEv.at < 350);
    if (!isHardwareEvEcho) {
      void TrouvailleCamera.setExposureBias({ ev: lightOffset / 12 }).catch(() => undefined);
    }
    const hwZoom = lastHardwareZoomRef.current;
    const isHardwareZoomEcho = Boolean(hwZoom && Math.abs(hwZoom.value - requestedLensZoom) < 0.05 && now - hwZoom.at < 350);
    if (!isHardwareZoomEcho && Math.abs(requestedLensZoom - appliedLensZoom) >= 0.05) {
      zoomApplyingCountRef.current += 1;
      setZoomApplying(true);
      zoomQueue.current = zoomQueue.current.then(async () => {
        try {
          if (cancelled) return;
          const res = await TrouvailleCamera.setZoom({
            zoom: requestedLensZoom,
            smooth: true,
            rebindPrimeLens: true,
          });
          if (!cancelled) {
            const actualZoom = typeof res.zoom === "number" && Number.isFinite(res.zoom) ? res.zoom : requestedLensZoom;
            setAppliedLensZoom(actualZoom);
            if (Math.abs(requestedLensZoom - actualZoom) >= 0.05) {
              setZoom(clampCameraZoom(actualZoom));
              if (requestedLensZoom <= 0.65 && actualZoom >= 0.95) {
                setUltraWideAvailable(false);
              }
            }
          }
        } catch {
          // Hardware zoom unavailable; reconcile to applied zoom so shutter never deadlocks.
          if (!cancelled && requestedLensZoom <= 0.65) {
            setZoom(1);
            setAppliedLensZoom(1);
          }
        } finally {
          zoomApplyingCountRef.current = Math.max(0, zoomApplyingCountRef.current - 1);
          if (zoomApplyingCountRef.current === 0) setZoomApplying(false);
        }
      });
    }
    return () => { cancelled = true; };
  }, [live, usingNative, dualMode, lightOffset, requestedLensZoom, appliedLensZoom]);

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
    const reelCanvas = document.createElement("canvas");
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
      if (!canvas || !ctx || !bounds.width || !bounds.height || !frameRect.width || !frameRect.height || (live && document.hidden)) return;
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
      const isVideoLive = live && videoModeRef.current;
      const cap = isVideoLive ? Math.max(previewCapRef.current, takeSize.current ? 1920 : 1280) : previewCapRef.current;
      const targetWidth = Math.min(cap, Math.max(Math.round(bounds.width * dpr), takeSize.current ? Math.min(cap, Math.round((takeSize.current.width * bounds.width) / Math.max(1, frameRect.width))) : 0));
      const targetHeight = Math.max(1, Math.round(targetWidth * bounds.height / bounds.width));
      const scaleX = targetWidth / bounds.width;
      const scaleY = targetHeight / bounds.height;
      const slot = {
        x: frameRect.x * scaleX,
        y: frameRect.y * scaleY,
        width: frameRect.width * scaleX,
        height: frameRect.height * scaleY,
      };
      const frameAspect = resolvedFixedAspectRef.current ?? (frameRect.width / Math.max(1, frameRect.height));
      const crop = getFrameCrop(sourceSize, frameAspect, curZoom);
      if (raw.width !== targetWidth) raw.width = targetWidth;
      if (raw.height !== targetHeight) raw.height = targetHeight;

      ctx.fillStyle = "#090b10";
      ctx.fillRect(0, 0, targetWidth, targetHeight);
      ctx.save();
      if (curMirror) {
        ctx.translate(slot.x + slot.width, slot.y);
        ctx.scale(-1, 1);
        ctx.drawImage(source, crop.x, crop.y, crop.width, crop.height, 0, 0, slot.width, slot.height);
      } else {
        ctx.drawImage(source, crop.x, crop.y, crop.width, crop.height, slot.x, slot.y, slot.width, slot.height);
      }
      ctx.restore();
      if (dbl.enabled && firstExposureImgRef.current) {
        ctx.save();
        ctx.globalCompositeOperation = dbl.blend;
        ctx.globalAlpha = dbl.opacity;
        ctx.drawImage(firstExposureImgRef.current, slot.x, slot.y, slot.width, slot.height);
        ctx.restore();
      }
      rawViewfinder.current = { canvas: raw, frame: slot };
      const frameIdx = (frameIndexRef.current = (frameIndexRef.current + 1) % 1_000_000);
      const seed = live && curRecipe.engineVersion >= 2 ? frameIdx : undefined;
      const renderStart = performance.now();
      renderFilmFrameToCanvas(canvas, raw, curRecipe, {
        targetWidth,
        targetHeight,
        opticsFrame: slot,
        seed,
      });
      if (isVideoLive && !usingNative) {
        const videoLimit = Math.max(1280, Math.min(1920, previewCapRef.current));
        const raster = takeSize.current ?? videoRaster({ width: slot.width, height: slot.height }, videoLimit);
        if (reelCanvas.width !== raster.width) reelCanvas.width = raster.width;
        if (reelCanvas.height !== raster.height) reelCanvas.height = raster.height;
        const reelCtx = reelCanvas.getContext("2d");
        if (reelCtx) {
          const unmirrorForCapture = mirrorPreviewRef.current && !mirrorCaptureRef.current;
          compositeVideoFrame(
            reelCtx,
            canvas,
            slot.x,
            slot.y,
            slot.width,
            slot.height,
            raster.width,
            raster.height,
            {
              frameIndex: frameIdx,
              gateWeave: videoGateWeaveRef.current,
              shutterFlicker: videoShutterFlickerRef.current,
              flipX: unmirrorForCapture,
            },
          );
          if (curRecipe.dateStamp) {
            drawVideoDateStamp(
              reelCtx,
              raster.width,
              raster.height,
              formatFilmDateStamp(stampDateRef.current, curRecipe.dateStyle),
              curRecipe,
            );
          }
          videoFrameRef.current = reelCanvas;
        }
      } else {
        videoFrameRef.current = null;
      }
      if (live) {
        const dt = performance.now() - renderStart;
        renderEmaRef.current = renderEmaRef.current * 0.85 + dt * 0.15;
        const slowLimit = isVideoLive ? 960 : 900;
        const fastLimit = isVideoLive ? 1920 : 1200;
        if (renderEmaRef.current > 32) {
          slowFramesRef.current += 1;
          fastFramesRef.current = 0;
          if (slowFramesRef.current >= 20) {
            previewCapRef.current = slowLimit;
            slowFramesRef.current = 0;
          }
        } else if (renderEmaRef.current < 16) {
          fastFramesRef.current += 1;
          slowFramesRef.current = 0;
          if (fastFramesRef.current >= 45) {
            previewCapRef.current = Math.min(fastLimit, isVideoLive && previewCapRef.current < 1280 ? 1280 : fastLimit);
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
              const now = performance.now();
              const fpsCap = videoModeRef.current ? videoFpsRef.current : renderEmaRef.current > 30 ? 15 : 24;
              const interval = 1000 / fpsCap;
              if (now >= last + interval - 1) {
                last = videoModeRef.current && now - last < 2 * interval ? last + interval : now;
                draw();
              }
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
        const interval = 1000 / fpsCap;
        if (document.hidden || now - last < interval - 2) return;
        if (!useVideoFrames && video?.currentTime === lastVideoTime) return;
        last = videoModeRef.current && now - last < 2 * interval ? last + interval : now;
        lastVideoTime = video?.currentTime ?? -1;
        draw();
      }
      draw();
      schedule();
    }

    return () => {
      disposed = true;
      videoFrameRef.current = null;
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
  }, [studio, recipe, effectiveZoom, mirrorPreview, activeSlot, ratio, preset?.id, doubleExposure, doubleBlend, doubleOpacity, videoMode, facing]);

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
    const frame = frameRef.current;
    if (!stage || !frame) return;
    let cancelled = false;
    let rafId = 0;
    const syncRect = () => {
      const frameRect = frame.getBoundingClientRect();
      if (!frameRect.width || !frameRect.height) return;
      const slot = activeSlotRef.current;
      const left = frameRect.left + (slot ? slot.x * frameRect.width : 0);
      const top = frameRect.top + (slot ? slot.y * frameRect.height : 0);
      const width = frameRect.width * (slot ? slot.w : 1);
      const height = frameRect.height * (slot ? slot.h : 1);
      if (!width || !height) return;
      void TrouvailleCamera.setNativePreview({
        enabled: true,
        x: left,
        y: top,
        width,
        height,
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
    rafId = window.requestAnimationFrame(syncRect);
    const ro = new ResizeObserver(syncRect);
    ro.observe(stage);
    ro.observe(frame);
    window.addEventListener("resize", syncRect);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
      window.removeEventListener("resize", syncRect);
    };
  }, [nativePreviewActive, nativeSessionGen, mirrorPreview, residualZoom, camera, facing, ratio, preset?.id, activeSlotIndex, fullFrame, stampSheetOpen, recording, videoPhase, dualMode]);

  useEffect(() => {
    if (!usingNative || !live || (!nativePreviewActive && !videoMode)) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      const baked = bakeNativePreviewLook(recipe, { includeTonePad: false });
      const linear = recipe.base === "original" && !recipe.mood && !recipe.tone && !recipe.customLutData;
      const activeStock = getFilmStock(recipe.stock);
      const opticStrength = Math.max(0, Math.min(1, (recipe.opticsIntensity ?? DEFAULT_OPTICS_INTENSITY) / 100));
      const flareId = recipe.optics?.flare;
      const lensId = recipe.optics?.lens;
      const baseHalation = typeof recipe.halation === "number" ? recipe.halation / 100 : linear ? 0 : activeStock.halation;
      const baseBloom = typeof recipe.bloom === "number" ? recipe.bloom / 100 : linear ? 0 : (activeStock.bloom ?? 0.14);
      const halation = Math.min(1, baseHalation + (flareId === "highlight-halo" ? opticStrength * 0.65 : 0));
      const bloom = Math.min(1, baseBloom + (flareId === "diffusion" ? opticStrength * 0.48 : flareId === "soft-mist" ? opticStrength * 0.65 : 0));
      const vignette = Math.min(1, baked.vignette + (lensId === "holga" ? opticStrength * 0.36 : 0));
      const grain = Math.max(0, Math.min(1, recipe.grain / 100));
      const preGrainSoften = Math.min(1, (!linear && grain > 0.005 ? 0.45 : 0) + (lensId === "holga" ? opticStrength * 0.55 : 0));
      const lookMix = typeof recipe.lookIntensity === "number" ? Math.max(0, Math.min(1, recipe.lookIntensity / 100)) : 1;
      const organicClarity = linear ? 0 : Math.round((activeStock.detail ?? 0) * lookMix * 1000) / 1000;
      const effectiveSmartLight = recipe.base !== "original" && smartLightEnabled && Math.abs(lightOffset) < 0.05;
      const smartLightScale = getSmartLightScale(activeStock);
      const lookKey = `${baked.key}|h${halation.toFixed(2)}|b${bloom.toFixed(2)}|g${grain.toFixed(2)}|v${vignette.toFixed(2)}|s${preGrainSoften.toFixed(2)}|oc${organicClarity.toFixed(2)}|sl${effectiveSmartLight ? 1 : 0}|ss${smartLightScale.toFixed(2)}|wc${wideColor ? 1 : 0}`;
      if (lookKey === lastNativeLookKeyRef.current) return;
      lastNativeLookKeyRef.current = lookKey;
      void TrouvailleCamera.setNativePreviewLook({
        cubeBase64: baked.cubeBase64,
        vignette,
        halation,
        bloom,
        grain,
        preGrainSoften,
        organicClarity,
        smartLightEnabled: effectiveSmartLight,
        smartLightScale,
        wideColor,
      }).catch(() => undefined);
    }, 80);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [usingNative, live, nativePreviewActive, nativeSessionGen, videoMode, recipe, smartLightEnabled, lightOffset, wideColor]);

  useEffect(() => {
    if (!usingNative || !live) return;
    const linear = recipe.base === "original" && !recipe.mood && !recipe.tone && !recipe.customLutData;
    const activeStock = getFilmStock(recipe.stock);
    const opticStrength = Math.max(0, Math.min(1, (recipe.opticsIntensity ?? DEFAULT_OPTICS_INTENSITY) / 100));
    const flareId = recipe.optics?.flare;
    const lensId = recipe.optics?.lens;
    const baseHalation = typeof recipe.halation === "number" ? recipe.halation / 100 : linear ? 0 : activeStock.halation;
    const baseBloom = typeof recipe.bloom === "number" ? recipe.bloom / 100 : linear ? 0 : (activeStock.bloom ?? 0.14);
    const halation = (videoMode || nativePreviewActive)
      ? Math.min(1, baseHalation + (flareId === "highlight-halo" ? opticStrength * 0.65 : 0))
      : 0;
    const bloom = (videoMode || nativePreviewActive)
      ? Math.min(1, baseBloom + (flareId === "diffusion" ? opticStrength * 0.48 : flareId === "soft-mist" ? opticStrength * 0.65 : 0))
      : 0;
    const grain = (videoMode || nativePreviewActive)
      ? Math.max(0, Math.min(1, recipe.grain / 100))
      : 0;
    const preGrainSoften = Math.min(1, (!linear && grain > 0.005 ? 0.45 : 0) + (lensId === "holga" ? opticStrength * 0.55 : 0));
    void setNativeVideoEffects({
      halation,
      bloom,
      grain,
      gateWeave: videoMode ? videoGateWeave : false,
      shutterFlicker: videoMode ? videoShutterFlicker : false,
      focusPeaking,
      preGrainSoften,
      ccdMode: recipe.stock === "ccd-200",
    }).catch(() => undefined);
  }, [usingNative, live, videoMode, nativePreviewActive, recipe.base, recipe.mood, recipe.tone, recipe.customLutData, recipe.stock, recipe.halation, recipe.bloom, recipe.grain, recipe.optics?.flare, recipe.optics?.lens, recipe.opticsIntensity, videoGateWeave, videoShutterFlicker, focusPeaking]);

  useEffect(() => {
    if (!nativePreviewActive) return;
    void setNativeTonePad(tonePad).catch(() => undefined);
  }, [nativePreviewActive, nativeSessionGen, tonePad]);

  useEffect(() => {
    const canvas = nativeOpticsRef.current;
    if (!canvas || !nativePreviewActive || !hasActiveOptics || !recipe.optics) return;

    const paint = () => {
      const rect = canvas.getBoundingClientRect();
      const cssW = rect.width > 0 ? rect.width : 360;
      const cssH = rect.height > 0 ? rect.height : Math.max(1, Math.round(360 / Math.max(0.3, captureRatio)));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const scale = Math.min(dpr, 640 / Math.max(1, cssW, cssH));
      const w = Math.max(1, Math.round(cssW * scale));
      const h = Math.max(1, Math.round(cssH * scale));
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.clearRect(0, 0, w, h);
      drawFilmOptics(
        ctx,
        { x: 0, y: 0, width: w, height: h },
        recipe.optics!,
        recipe.opticsIntensity ?? DEFAULT_OPTICS_INTENSITY,
        undefined,
        recipe.opticsSeed ?? 1,
      );
    };

    paint();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(paint);
    ro.observe(canvas);
    return () => {
      ro.disconnect();
    };
  }, [
    nativePreviewActive,
    hasActiveOptics,
    recipe.optics,
    recipe.opticsIntensity,
    recipe.opticsSeed,
    captureRatio,
    preset?.id,
    activeSlotIndex,
    fullFrame,
  ]);

  const effectiveAppleLog = usingNative && videoMode && appleLogSupported && appleLog && (canUseProCapture || recordingAppleLogRef.current);

  useEffect(() => {
    if (!usingNative || !live || dualMode) return;
    void prepareNativeVideoMode({
      enabled: videoMode,
      withAudio: micEnabled,
      fps: videoFps,
      autoMotion180,
      appleLog: effectiveAppleLog,
    }).catch(() => undefined);
  }, [usingNative, live, dualMode, videoMode, micEnabled, videoFps, autoMotion180, effectiveAppleLog]);

  useEffect(() => {
    if (!usingNative || !live || dualMode) return;
    void setNativeFocusPeaking(focusPeaking).catch(() => undefined);
  }, [usingNative, live, dualMode, focusPeaking]);

  useEffect(() => {
    if (!usingNative || !live || dualMode) return;
    void setNativeMeteringMode(meteringMode).catch(() => undefined);
  }, [usingNative, live, dualMode, nativeSessionGen, meteringMode]);

  useEffect(() => {
    if (!usingNative || !live || dualMode) return;
    void setNativeLivePhotoEnabled(effectiveLivePhoto).catch(() => undefined);
  }, [usingNative, live, dualMode, nativeSessionGen, effectiveLivePhoto]);

  useEffect(() => {
    if (!usingNative || !live || dualMode || !nativePreviewActive) {
      if (usingNative && live && !dualMode) {
        void setNativeScopes({ histogram: false, zebra: false }).catch(() => undefined);
      }
      return;
    }
    const wantHist = histogramEnabled && !panel;
    const wantZebra = zebraEnabled && !panel;
    void setNativeScopes({ histogram: wantHist, zebra: wantZebra }).catch(() => undefined);
    return () => {
      void setNativeScopes({ histogram: false, zebra: false }).catch(() => undefined);
    };
  }, [usingNative, live, dualMode, nativePreviewActive, histogramEnabled, zebraEnabled, panel]);

  useEffect(() => {
    if (!usingNative || !live || dualMode || !nativePreviewActive || !histogramEnabled || Boolean(panel)) {
      setNativeHistogram(null);
      return;
    }
    let cancelled = false;
    let handle: { remove: () => Promise<void> } | undefined;
    void TrouvailleCamera.addListener("cameraHistogram", ({ bins, clipHi }) => {
      if (cancelled || !Array.isArray(bins)) return;
      setNativeHistogram({ bins, clipHi: typeof clipHi === "number" ? clipHi : 0 });
    }).then((h) => {
      if (cancelled) {
        void h.remove();
      } else {
        handle = h;
      }
    }).catch(() => undefined);
    return () => {
      cancelled = true;
      void handle?.remove();
    };
  }, [usingNative, live, dualMode, nativePreviewActive, histogramEnabled, panel]);

  useEffect(() => {
    if (!usingNative || !live || dualMode) return;
    if (manualFocus === null) {
      void setNativeManualFocus({ auto: true, focusPeaking }).catch(() => undefined);
      return;
    }
    void setNativeManualFocus({ auto: false, lensPosition: manualFocus, focusPeaking }).catch(() => undefined);
  }, [usingNative, live, manualFocus, focusPeaking]);

  useEffect(() => {
    if (!videoMode) return;
    setManualIso(null);
    setManualShutterSec(null);
    setManualKelvin(null);
    setManualTint(0);
    if (usingNative && live) {
      void setNativeExposureManual({ auto: true }).catch(() => undefined);
      void setNativeWhiteBalanceKelvin({ auto: true }).catch(() => undefined);
    }
  }, [videoMode, usingNative, live]);

  const handleChangeManualIso = useCallback(
    (iso: number | null) => {
      setManualIso(iso);
      if (!usingNative || !live) return;
      if (iso === null && manualShutterSec === null) {
        void setNativeExposureManual({ auto: true }).catch(() => undefined);
        return;
      }
      void setNativeExposureManual({
        auto: false,
        iso: iso ?? liveTelemetry.iso ?? sensorRanges.minIso,
        exposureDurationSec: manualShutterSec ?? liveTelemetry.exposureDurationSec ?? 1 / 120,
      }).catch(() => undefined);
    },
    [usingNative, live, manualShutterSec, liveTelemetry.iso, liveTelemetry.exposureDurationSec, sensorRanges.minIso],
  );

  const handleChangeManualShutter = useCallback(
    (durationSec: number | null) => {
      setManualShutterSec(durationSec);
      if (!usingNative || !live) return;
      if (manualIso === null && durationSec === null) {
        void setNativeExposureManual({ auto: true }).catch(() => undefined);
        return;
      }
      void setNativeExposureManual({
        auto: false,
        iso: manualIso ?? liveTelemetry.iso ?? sensorRanges.minIso,
        exposureDurationSec: durationSec ?? liveTelemetry.exposureDurationSec ?? 1 / 120,
      }).catch(() => undefined);
    },
    [usingNative, live, manualIso, liveTelemetry.iso, liveTelemetry.exposureDurationSec, sensorRanges.minIso],
  );

  const handleChangeManualWb = useCallback(
    (kelvin: number | null, tint = 0) => {
      setManualKelvin(kelvin);
      setManualTint(tint);
      if (!usingNative || !live) return;
      if (kelvin === null) {
        void setNativeWhiteBalanceKelvin({ auto: true }).catch(() => undefined);
        return;
      }
      setWbPreset("auto");
      setTempOverride(undefined);
      setTintOverride(undefined);
      void setNativeWhiteBalanceKelvin({ auto: false, kelvin, tint }).catch(() => undefined);
    },
    [usingNative, live],
  );

  useEffect(() => {
    if (videoMode) return;
    setTorchEnabled(false);
    if (usingNative) {
      void setNativeTorch(false).catch(() => undefined);
    } else {
      const track = (videoRef.current?.srcObject as MediaStream | null | undefined)?.getVideoTracks()[0];
      if (track && track.readyState === "live" && canUseCameraTorch(track)) {
        void setCameraTorch(track, false, readTrackZoom(track)).catch(() => undefined);
      }
    }
  }, [videoMode, usingNative]);

  const snapshotInFlightRef = useRef(false);
  const snapshotLookScene = useCallback(() => {
    if (!live) return;
    if (nativePreviewActiveRef.current) {
      if (snapshotInFlightRef.current) return;
      snapshotInFlightRef.current = true;
      void fetchNativeAsDataUrl(`trouvaille-cam://frame/snapshot?t=${Date.now()}`)
        .then((url) => {
          if (url) setOpticPreviewUrl(url);
        })
        .catch(() => undefined)
        .finally(() => {
          snapshotInFlightRef.current = false;
        });
      return;
    }
    const scene = rawViewfinder.current;
    if (!scene) return;
    const { canvas, frame } = scene;
    const thumbnail = document.createElement("canvas");
    const scale = Math.min(1, 360 / Math.max(frame.width, frame.height));
    thumbnail.width = Math.max(1, Math.round(frame.width * scale));
    thumbnail.height = Math.max(1, Math.round(frame.height * scale));
    const ctx = thumbnail.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(canvas, frame.x, frame.y, frame.width, frame.height, 0, 0, thumbnail.width, thumbnail.height);
    setOpticPreviewUrl(thumbnail.toDataURL("image/jpeg", .86));
  }, [live]);

  useEffect(() => {
    if (!live) return;
    const delayMs = panel === "film" ? 90 : 320;
    const timer = window.setTimeout(() => {
      snapshotLookScene();
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [live, nativePreviewActive, facing, panel, snapshotLookScene]);

  const cancelCountdown = useCallback(() => {
    window.clearInterval(shutterTimer.current);
    shutterTimer.current = undefined;
    setRemaining(0);
  }, []);

  useEffect(() => () => {
    const session = recorderSession.current;
    recorderSession.current = undefined;
    session?.abort();
    if (nativeRecordingRef.current) {
      nativeRecordingRef.current = false;
      void stopNativeVideoRecording().catch(() => undefined);
    }
    if (usingNative) {
      void setNativeTorch(false).catch(() => undefined);
    }
  }, [usingNative]);

  useEffect(() => {
    if (!recording || recordingPaused) return;
    const segStart = performance.now();
    const timer = window.setInterval(() => {
      setRecordingSeconds(Math.floor((recordingElapsedMsRef.current + (performance.now() - segStart)) / 1000));
    }, 200);
    return () => {
      window.clearInterval(timer);
      recordingElapsedMsRef.current += Math.max(0, performance.now() - segStart);
    };
  }, [recording, recordingPaused]);

  const interruptVideo = useCallback(() => {
    setRecordingPaused(false);
    webRecorderControlsRef.current = null;
    if (nativeRecordingRef.current) {
      nativeRecordingRef.current = false;
      setVideoPhase("finishing");
      void (dualModeRef.current ? stopDualRecording() : stopNativeVideoRecording())
        .catch(() => undefined)
        .finally(() => setVideoPhase("idle"));
      return;
    }
    const session = recorderSession.current;
    if (!session || session.signal.aborted) return;
    session.abort();
    if (recorderStarted.current) {
      setVideoPhase("finishing");
    } else {
      recorderSession.current = undefined;
      takeSize.current = undefined;
      setVideoPhase("idle");
    }
  }, []);

  useEffect(() => {
    if (!live) interruptVideo();
  }, [live, interruptVideo]);

  useEffect(() => {
    const handleVisibility = () => {
      if (document.hidden) {
        cancelCountdown();
        torchExposure.current?.abort();
        interruptVideo();
      } else if (wantsCamera && (camera === "unavailable" || camera === "denied")) {
        setAttempt((v) => v + 1);
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      window.clearInterval(shutterTimer.current);
      window.clearTimeout(flashTimer.current);
      window.clearTimeout(zoomDialTimer.current);
      torchExposure.current?.abort();
    };
  }, [cancelCountdown, wantsCamera, camera, interruptVideo]);

  useEffect(() => {
    if (!live || rollLocked) cancelCountdown();
  }, [live, rollLocked, cancelCountdown]);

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
    const spec = WB_PRESET_TUNING[presetId];
    setTempOverride(spec?.temp);
    setTintOverride(spec?.tint);
  };

  const selectLook = (next: CameraLook, opts?: { keepIfSameStock?: boolean }) => {
    setLookVersion(3);
    if ((next.kind === "original" && !isOriginalLook) || (next.kind === "stock" && isOriginalLook)) {
      setTonePad(DEFAULT_TONE_PAD);
    }
    if (next.kind === "original" || next.kind === "mood") {
      if (next.kind === "original") {
        setLightOffset(0);
        setFinishingWash(null);
        setWbPreset("auto");
        setTempOverride(undefined);
        setTintOverride(undefined);
        setCustomLut(undefined);
        setOriginalDateStampEnabled(false);
      }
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
    setTonePad(saved.recipe.tonePad ?? DEFAULT_TONE_PAD);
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
      setTonePad(DEFAULT_TONE_PAD);
      setTonePadOpen(false);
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
        dateText: captureRecipe.dateStamp ? formatFilmDateStamp(stampDateRef.current, captureRecipe.dateStyle) : undefined,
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
    constantColor,
    rotation,
    maskDataUrl,
    photoFileUri,
    maskFileUri,
    rawFileUri,
    depthFileUri,
    livePhotoVideoUri,
    livePhotoWebPath,
    awaitingLivePhoto,
    captureId,
    rawCaptureGeometry,
    autoTone,
    onPhotoCreated,
  }: {
    dataUrl: string;
    image?: HTMLCanvasElement | HTMLImageElement;
    flashFired: boolean;
    constantColor?: boolean;
    rotation?: 0 | 90 | 180 | 270;
    maskDataUrl?: string;
    photoFileUri?: string;
    maskFileUri?: string;
    rawFileUri?: string;
    depthFileUri?: string;
    livePhotoVideoUri?: string;
    livePhotoWebPath?: string;
    awaitingLivePhoto?: boolean;
    captureId?: string;
    rawCaptureGeometry?: RollPhotoItem["rawCaptureGeometry"];
    autoTone?: AutoTone;
    onPhotoCreated?: (photoId: string) => void;
  }) => {
    const usedFlash = flashFired || Boolean(doubleExposure && firstExposure && firstExposureUsedFlash.current);
    const applyFlashGrade = usedFlash && !constantColor;
    const autoToneActive = recipe.base !== "original" && smartLightEnabled && Math.abs(lightOffset) < 0.05;
    const captureDepthPayload =
      usingNative && !videoMode && !doubleExposure && captureDepthAperture < 15.8
        ? {
            aperture: captureDepthAperture,
            focusX: lastTapFocusRef.current?.x ?? 0.5,
            focusY: lastTapFocusRef.current?.y ?? 0.5,
          }
        : undefined;
    const captureRecipe: RecipeValues = {
      ...recipe,
      ...(captureDepthPayload ? { engineVersion: 3 as const, depth: captureDepthPayload } : {}),
      ...(applyFlashGrade ? { flashFired: true } : {}),
      ...(autoTone && !doubleExposure ? { autoTone, autoToneEnabled: autoToneActive } : {}),
    };
    const jpegQuality = highResExport ? 0.96 : 0.93;
    if (doubleExposure) {
      if (!firstExposure) {
        firstExposureUsedFlash.current = flashFired;
        setFirstExposure(dataUrl);
        return;
      }
      if (!image) return;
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
          maskFileUri,
          onPhotoCreated,
        });
        setOpticsSeed((seed) => (seed + 1) >>> 0);
        openComp?.();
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
    const preview = image ? makeDevelopedPreview(image, captureRecipe) : undefined;
    const openComposition = onCaptureFrame(dataUrl, captureRecipe, preview, {
      rotation,
      maskDataUrl,
      photoFileUri,
      maskFileUri,
      rawFileUri,
      depthFileUri,
      ...(livePhotoVideoUri ? { livePhotoVideoUri } : {}),
      ...(livePhotoWebPath ? { livePhotoWebPath } : {}),
      ...(awaitingLivePhoto ? { awaitingLivePhoto: true } : {}),
      ...(captureId ? { captureId } : {}),
      rawCaptureGeometry,
      onPhotoCreated,
    });
    setOpticsSeed((seed) => (seed + 1) >>> 0);
    openComposition?.();
  };

  const takePhoto = (flashFired = false) => {
    const video = videoRef.current;
    const stage = stageRef.current?.getBoundingClientRect();
    const frame = frameRef.current?.getBoundingClientRect();
    if (!live || rollLocked || !video || video.readyState < 2 || !video.videoWidth || !video.videoHeight
      || !stage?.width || !stage.height || !frame?.width || !frame.height) return;

    const frameAspect = resolvedFixedAspect ?? (frame.width / Math.max(1, frame.height));
    const crop = getFrameCrop(
      { width: video.videoWidth, height: video.videoHeight },
      frameAspect,
      residualZoom,
    );
    const photo = document.createElement("canvas");
    photo.width = Math.min(4032, Math.max(1, Math.floor(crop.width)));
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
    const autoTone = analyzeAutoTone(photo, undefined, {
      flashFired,
      frontCamera,
      lightOffset,
      manualEvActive: lightOffset !== 0,
    });
    commitCaptured({
      dataUrl: photo.toDataURL("image/jpeg", jpegQuality),
      image: photo,
      flashFired,
      autoTone,
    });
  };

  const triggerShutterFeedback = (isFirstDouble: boolean) => {
    playShutterSound();
    if (isFirstDouble) {
      void triggerHaptic("light");
    } else {
      void triggerShutterHaptic("shutter");
    }
    window.clearTimeout(flashTimer.current);
    setFlash(true);
    flashTimer.current = window.setTimeout(() => setFlash(false), 150);
  };

  const fireShutter = async () => {
    if (inFlightCapturesRef.current >= 4 || torchExposure.current || switchingLens || !live || rollLocked) return;
    const isFirstDouble = Boolean(doubleExposure && !firstExposure);
    const isFrontCapture = frontCameraRef.current;
    const activeProfile = effectiveCaptureProfileRef.current;
    const wasProCapture = usingNative && live && !isFrontCapture && (
      activeProfile !== "natural" || (!hasPro && proHighResArmedRef.current)
    );
    let proCaptureRemainingBefore: number | null = null;
    let reservedProCapture = false;
    if (wasProCapture) {
      const access = getProCaptureAccess?.();
      const effectiveRemaining = access?.remaining != null
        ? access.remaining - inFlightProCapturesRef.current
        : null;
      if (access && (!access.allowed || (effectiveRemaining !== null && effectiveRemaining <= 0))) {
        onOpenPro?.({
          source: "pro-capture-quota",
          itemName: activeProfile === "proraw"
            ? "ProRAW"
            : activeProfile !== "natural"
              ? "RAW Fusion"
              : `${photoResolutionRef.current}MP RAW Fusion`,
          remaining: 0,
          limit: access.limit ?? undefined,
        });
        return;
      }
      proCaptureRemainingBefore = effectiveRemaining;
      if (!isFirstDouble) {
        inFlightProCapturesRef.current += 1;
        reservedProCapture = true;
      }
    }
    const captureTargetMp: 12 | 24 | 48 = isFrontCapture ? 12 : effectiveTargetMpRef.current;
    inFlightCapturesRef.current += 1;

    const captureId = `cap_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const deferShutterFeedback = usingNative && live && flashArmed;

    if (deferShutterFeedback) {
      // Wait for AVFoundation `willCapturePhotoFor` so shutter sound/blink matches actual flash exposure.
      deferredShutterMapRef.current.set(captureId, isFirstDouble);
      setMeteringFlash(true);
      void triggerHaptic("light");
    } else {
      // Zero-Shutter-Lag non-flash captures fire immediately on tap.
      triggerShutterFeedback(isFirstDouble);
    }

    try {
      if (usingNative && live) {
        const stage = stageRef.current?.getBoundingClientRect();
        const frame = frameRef.current?.getBoundingClientRect();
        if (rollLocked || !stage?.width || !stage.height || !frame?.width || !frame.height) {
          deferredShutterMapRef.current.delete(captureId);
          if (deferredShutterMapRef.current.size === 0) setMeteringFlash(false);
          return;
        }
        const capturedLightOffset = lightOffset;
        const capturedRecipe = { ...recipe };
        try {
          const photoDims = nativePhotoSizeRef.current.width && nativePhotoSizeRef.current.height
            ? nativePhotoSizeRef.current
            : { width: 3024, height: 4032 };
          const frameAspect = resolvedFixedAspect ?? (frame.width / Math.max(1, frame.height));
          const cropPx = getFrameCrop(photoDims, frameAspect, residualZoom);
          const rawNorm = normalizeFrameCrop(cropPx, photoDims);
          const normalizedCrop = {
            x: Math.max(0, Math.min(1, rawNorm.x)),
            y: Math.max(0, Math.min(1, rawNorm.y)),
            width: Math.max(0.01, Math.min(1, rawNorm.width)),
            height: Math.max(0.01, Math.min(1, rawNorm.height)),
          };
          if (effectiveLivePhoto) {
            window.clearTimeout(liveCaptureTimerRef.current);
            setLivePhotoCapturing(true);
            liveCaptureTimerRef.current = window.setTimeout(() => setLivePhotoCapturing(false), 2600);
          }
          const res = await TrouvailleCamera.capturePhoto({
            flashMode: flashAvailable ? flashMode : "off",
            maxEdge: 0,
            quality: highResExport ? 0.89 : 0.86,
            crop: normalizedCrop,
            mirror: mirrorCapture,
            highResExport: !isFrontCapture && Boolean(highResExport || captureTargetMp > 12),
            targetMegapixels: captureTargetMp,
            flashStyle,
            stockName: capturedRecipe.base === "original" ? undefined : stock.name,
            format: "heic",
            asyncMask: true,
            captureId,
            livePhoto: effectiveLivePhoto,
          });
          if (wasProCapture && !isFirstDouble) {
            onCommitProCapture?.();
            if (reservedProCapture) {
              inFlightProCapturesRef.current = Math.max(0, inFlightProCapturesRef.current - 1);
              reservedProCapture = false;
            }
            if (!hasPro && proCaptureRemainingBefore !== null && proCaptureRemainingBefore <= 1) {
              setCaptureProfile("natural");
              setProHighResArmed(false);
            }
          }
          if (deferredShutterMapRef.current.has(captureId)) {
            deferredShutterMapRef.current.delete(captureId);
            if (deferredShutterMapRef.current.size === 0) setMeteringFlash(false);
            triggerShutterFeedback(isFirstDouble);
          }
          const resolvedMasterFileUri = res.masterFileUri || res.photoFileUri;
          const resolvedPhotoSrc = res.previewWebPath || res.photoWebPath || (resolvedMasterFileUri ? resolveNativeFileSrc(resolvedMasterFileUri) : undefined);
          const resolvedMaskSrc = res.maskFileUri ? resolveNativeFileSrc(res.maskFileUri) : undefined;
          const rawCaptureGeometry: RollPhotoItem["rawCaptureGeometry"] = res.rawFileUri
            ? {
                ...(res.captureCrop ? { crop: res.captureCrop } : {}),
                rotation: typeof res.captureRotation === "number" ? res.captureRotation : (res.rotation ?? 0),
                mirror: Boolean(res.captureMirror),
              }
            : undefined;

          // Disk-backed fast path: commit immediately without Base64 RAM hydration, then run
          // AutoTone + thumbnail preview generation off the shutter critical path.
          if (resolvedPhotoSrc && !doubleExposure) {
            const effectiveCaptureId = res.captureId || captureId;
            const earlyLive = !appHandlesLivePhotoReady
              ? completedLivePhotoByCaptureIdRef.current.get(effectiveCaptureId)
              : undefined;
            if (earlyLive) completedLivePhotoByCaptureIdRef.current.delete(effectiveCaptureId);
            const resolvedLiveUri = res.livePhotoVideoUri || (!earlyLive?.failed ? earlyLive?.livePhotoVideoUri : undefined);
            const resolvedLiveWeb = res.livePhotoWebPath || (!earlyLive?.failed ? earlyLive?.livePhotoWebPath : undefined);
            const stillAwaitingLive = Boolean(res.livePhotoPending) && !resolvedLiveUri && !earlyLive;
            commitCaptured({
              dataUrl: resolvedPhotoSrc,
              flashFired: res.flashFired,
              constantColor: res.constantColor,
              rotation: res.rotation,
              photoFileUri: resolvedMasterFileUri,
              maskFileUri: res.maskFileUri,
              rawFileUri: res.rawFileUri,
              depthFileUri: res.depthFileUri,
              livePhotoVideoUri: resolvedLiveUri,
              livePhotoWebPath: resolvedLiveWeb,
              awaitingLivePhoto: stillAwaitingLive,
              captureId: effectiveCaptureId,
              rawCaptureGeometry,
              maskDataUrl: resolvedMaskSrc,
              onPhotoCreated: (photoId) => {
                if (!res.maskFileUri && !res.maskUrl) {
                  pendingMaskPhotoIdsRef.current.set(effectiveCaptureId, photoId);
                }
                if (stillAwaitingLive && !appHandlesLivePhotoReady) {
                  pendingLivePhotoIdsRef.current.set(effectiveCaptureId, photoId);
                }
                void (async () => {
                  try {
                    const decoded = new Image();
                    decoded.crossOrigin = "anonymous";
                    decoded.src = resolvedPhotoSrc;
                    await decoded.decode();
                    const maskImg = resolvedMaskSrc
                      ? await loadSubjectMaskImage(resolvedMaskSrc).catch(() => undefined)
                      : undefined;
                    const autoTone = analyzeAutoTone(decoded, maskImg, {
                      flashFired: res.flashFired,
                      frontCamera: res.frontCamera,
                      lightOffset: capturedLightOffset,
                      manualEvActive: capturedLightOffset !== 0,
                    });
                    const autoToneEnabled = capturedRecipe.base !== "original" && smartLightEnabled && Math.abs(capturedLightOffset) < 0.05;
                    const recipeWithTone: RecipeValues = {
                      ...capturedRecipe,
                      ...(res.flashFired && !res.constantColor ? { flashFired: true } : {}),
                      autoTone,
                      autoToneEnabled,
                    };
                    const previewDataUrl = makeDevelopedPreview(decoded, recipeWithTone);
                    onAttachCaptureMetadataRef.current?.(photoId, {
                      autoTone,
                      autoToneEnabled,
                      ...(previewDataUrl ? { previewDataUrl } : {}),
                    });
                  } catch {
                    // Roll frame remains intact via disk-backed original photoFileUri.
                  }
                })();
              },
            });
            return;
          }

          const [dataUrl, maskDataUrl] = await Promise.all([
            resolvedPhotoSrc ? Promise.resolve(resolvedPhotoSrc) : fetchNativeAsDataUrl(res.photoUrl),
            resolvedMaskSrc
              ? Promise.resolve(resolvedMaskSrc)
              : res.maskUrl
                ? fetchNativeAsDataUrl(res.maskUrl).catch(() => undefined)
                : Promise.resolve(undefined),
          ]);
          const decoded = new Image();
          decoded.crossOrigin = "anonymous";
          decoded.src = dataUrl;
          await decoded.decode();
          const maskImg = maskDataUrl ? await loadSubjectMaskImage(maskDataUrl) : undefined;
          const autoTone = analyzeAutoTone(decoded, maskImg, {
            flashFired: res.flashFired,
            frontCamera: res.frontCamera,
            lightOffset: capturedLightOffset,
            manualEvActive: capturedLightOffset !== 0,
          });
          commitCaptured({
            dataUrl,
            image: decoded,
            flashFired: res.flashFired,
            constantColor: res.constantColor,
            rotation: res.rotation,
            photoFileUri: resolvedMasterFileUri,
            maskFileUri: res.maskFileUri,
            rawFileUri: res.rawFileUri,
            depthFileUri: res.depthFileUri,
            rawCaptureGeometry,
            maskDataUrl,
            autoTone,
          });
        } catch {
          deferredShutterMapRef.current.delete(captureId);
          if (deferredShutterMapRef.current.size === 0) setMeteringFlash(false);
          setCameraNotice("Could not capture photo. Please try again.");
          window.clearTimeout(cameraNoticeTimer.current);
          cameraNoticeTimer.current = window.setTimeout(() => setCameraNotice(""), 2600);
        }
        return;
      }

      const webFlashOn = flashAvailable && flashMode === "on";
      if (webFlashOn && frontCamera) {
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
          if (torchExposure.current === exposure) torchExposure.current = undefined;
          setLighting(false);
        }
        return;
      }

      if (!webFlashOn || !hasTorch) {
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
          if (torchExposure.current === exposure) torchExposure.current = undefined;
          setLighting(false);
        }
      }
    } finally {
      if (reservedProCapture) {
        inFlightProCapturesRef.current = Math.max(0, inFlightProCapturesRef.current - 1);
      }
      inFlightCapturesRef.current = Math.max(0, inFlightCapturesRef.current - 1);
    }
  };

  const focusCameraAt = async (point: Point, requestedMode?: FocusMode) => {
    const stage = stageRef.current?.getBoundingClientRect();
    const frame = frameRef.current?.getBoundingClientRect();
    if (!live || switchingLens || !stage?.width || !stage.height || !frame?.width || !frame.height) return false;

    const slot = activeSlot ?? { x: 0, y: 0, w: 1, h: 1 };
    const localPoint = {
      x: (point.x - slot.x) / slot.w,
      y: (point.y - slot.y) / slot.h,
    };
    lastTapFocusRef.current = {
      x: Math.max(0.02, Math.min(0.98, localPoint.x)),
      y: Math.max(0.02, Math.min(0.98, localPoint.y)),
    };
    const bitmap = nativeFrameRef.current?.bitmap;
    const sourceSize = usingNative
      ? (bitmap?.width && bitmap?.height
        ? { width: bitmap.width, height: bitmap.height }
        : nativePhotoSizeRef.current.width && nativePhotoSizeRef.current.height
          ? nativePhotoSizeRef.current
          : { width: Math.round(videoRatio * 4000), height: 4000 })
      : { width: videoRef.current?.videoWidth ?? 0, height: videoRef.current?.videoHeight ?? 0 };
    if (!sourceSize.width || !sourceSize.height) return false;

    const frameAspect = resolvedFixedAspect ?? (frame.width / Math.max(1, frame.height));
    const cropPx = getFrameCrop(sourceSize, frameAspect, residualZoom);
    const crop = normalizeFrameCrop(cropPx, sourceSize);
    const sensorPoint = getFrameFocusPoint(crop, localPoint, mirrorPreview);
    if (!sensorPoint) return false;

    if (usingNative) {
      if (!requestedMode && (lockedPoint || changingLock.current)) return false;
      try {
        const isUnlock = requestedMode === "continuous";
        const res = await TrouvailleCamera.setFocusPoint({
          x: isUnlock ? 0.5 : sensorPoint.x,
          y: isUnlock ? 0.5 : sensorPoint.y,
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
    if (!canSelectFocusPoint || !mode || (!requestedMode && (lockedPoint || changingLock.current))) return false;

    try {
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
    setFpsPopoverOpen(false);
    setFrameTools(videoMode || !preset);
    setPanel("frame");
  };

  const toggleVideoTorch = async () => {
    if (!videoTorchAvailable) return;
    const next = !torchEnabled;
    try {
      if (usingNative) {
        const res = await setNativeTorch(next);
        setTorchEnabled(res.enabled);
      } else {
        const track = (videoRef.current?.srcObject as MediaStream | null | undefined)?.getVideoTracks()[0];
        if (!track || track.readyState !== "live") return;
        await setCameraTorch(track, next, readTrackZoom(track));
        setTorchEnabled(next);
      }
      void triggerSelectionHaptic();
    } catch {
      setTorchEnabled(false);
      setVideoNotice("Torch unavailable on this camera.");
    }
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
    if (recorderSession.current || nativeRecordingRef.current || videoBusy || document.hidden) return;
    setFpsPopoverOpen(false);
    setJustSavedVideo(undefined);
    setVideoNotice("");

    if (usingNative) {
      let appleLogRemainingBefore: number | null = null;
      if (!dualMode && effectiveAppleLog) {
        const access = getProCaptureAccess?.();
        if (access && !access.allowed) {
          onOpenPro?.({
            source: "pro-capture-quota",
            itemName: "10-Bit Apple Log",
            remaining: 0,
            limit: access.limit ?? undefined,
          });
          return;
        }
        appleLogRemainingBefore = access?.remaining ?? null;
      }
      setVideoPhase("starting");
      try {
        if (dualMode) {
          recordingAppleLogRef.current = false;
          resetAppleLogAfterStopRef.current = false;
          const res = await startDualRecording({ withAudio: micEnabled });
          if (!res.started) throw new Error("Could not start dual recording.");
          nativeRecordingRef.current = true;
          recordingElapsedMsRef.current = 0;
          setRecordingPaused(false);
          setVideoPhase("recording");
          setRecordingSeconds(0);
          void triggerHaptic("light");
          return;
        }
        recordingAppleLogRef.current = effectiveAppleLog;
        const res = await startNativeVideoRecording({
          fps: videoFps,
          withAudio: micEnabled,
          aspect: ratio,
          mirrored: mirrorCapture,
          residualZoom,
          autoMotion180,
          codec: "hevc10",
          highResExport,
          bakeFilmLook: !effectiveAppleLog,
          appleLog: effectiveAppleLog,
        });
        if (!res.started) throw new Error("Could not start video recording.");
        if (effectiveAppleLog) {
          onCommitProCapture?.();
          resetAppleLogAfterStopRef.current = !hasPro && appleLogRemainingBefore !== null && appleLogRemainingBefore <= 1;
        }
        nativeRecordingRef.current = true;
        recordingElapsedMsRef.current = 0;
        setRecordingPaused(false);
        setVideoPhase("recording");
        setRecordingSeconds(0);
        void triggerHaptic("light");
      } catch (error) {
        recordingAppleLogRef.current = false;
        resetAppleLogAfterStopRef.current = false;
        nativeRecordingRef.current = false;
        setVideoPhase("idle");
        setVideoNotice(error instanceof Error ? error.message : "Could not start video recording.");
      }
      return;
    }

    studioRedrawRef.current?.();
    const reel = videoFrameRef.current;
    if (!reel || !reel.width || !reel.height) {
      setVideoNotice("Waiting for the first camera frame.");
      return;
    }
    const webLimit = Math.max(1280, Math.min(1920, previewCapRef.current));
    takeSize.current = videoSizeForAspect(ratio, sourceRatio, webLimit);
    const session = new AbortController();
    recorderSession.current = session;
    setVideoPhase("starting");
    try {
      const blob = await recordCameraClip(
        reel,
        undefined,
        micEnabled,
        session.signal,
        () => {
          studioRedrawRef.current?.();
          recorderStarted.current = true;
          recordingElapsedMsRef.current = 0;
          setRecordingPaused(false);
          setVideoPhase("recording");
          setRecordingSeconds(0);
          void triggerHaptic("light");
        },
        () => {
          setMicEnabled(false);
          setVideoNotice("Microphone unavailable. Recording silent reel.");
        },
        (controls) => {
          webRecorderControlsRef.current = controls;
        },
      );
      if (recorderSession.current !== session) return;
      setVideoPhase("finishing");
      const clipId = `vid_${crypto.randomUUID?.().slice(0, 8) ?? Date.now().toString(36)}`;
      const [videoUri, extracted] = await Promise.all([
        saveWebVideoBlob(clipId, blob),
        extractVideoPosterAndMeta(blob, videoFps),
      ]);
      const videoMeta: VideoMediaMeta = {
        durationSec: extracted.durationSec || Math.max(1, recordingSecondsRef.current),
        width: extracted.width,
        height: extracted.height,
        fps: videoFps,
        hasAudio: micEnabled && extracted.hasAudio,
        muted: !micEnabled,
        ...(videoGateWeave ? { gateWeave: true } : {}),
        ...(videoShutterFlicker ? { shutterFlicker: true } : {}),
      };
      // Web MediaRecorder already bakes the live Engine v3.5 grade & date stamp into the clip;
      // persist a neutral v3 recipe so Roll/Develop never double-grade while staying editable.
      const saved = onCaptureVideo?.({
        posterDataUrl: extracted.posterDataUrl,
        recipe: { ...createLookRecipe(stockId, { kind: "original" }, false), engineVersion: 3 },
        videoUri,
        videoMeta,
      });
      if (saved) setJustSavedVideo({ photoId: saved.id, durationSec: videoMeta.durationSec });
    } catch (error) {
      if (recorderSession.current === session && !(error instanceof DOMException && error.name === "AbortError")) {
        setVideoNotice(error instanceof Error ? error.message : "Could not record video.");
      }
    } finally {
      if (recorderSession.current === session) {
        recorderSession.current = undefined;
        recorderStarted.current = false;
        takeSize.current = undefined;
        webRecorderControlsRef.current = null;
        setRecordingPaused(false);
        setVideoPhase("idle");
      }
    }
  };

  const toggleRecordingPause = async () => {
    if (!recording || pauseBusy) return;
    const nextPaused = !recordingPaused;
    if (nativeRecordingRef.current) {
      setPauseBusy(true);
      try {
        const res = await setNativeRecordingPaused(nextPaused);
        setRecordingPaused(Boolean(res.paused));
        void triggerSelectionHaptic();
      } catch {
        setVideoNotice("Couldn’t pause recording.");
      } finally {
        setPauseBusy(false);
      }
      return;
    }
    const ctrl = webRecorderControlsRef.current;
    if (!ctrl) return;
    if (nextPaused) ctrl.pause();
    else ctrl.resume();
    setRecordingPaused(nextPaused);
    void triggerSelectionHaptic();
  };

  const captureInstantPhoto = async () => {
    if (!recording || instantPhotoBusy || rollLocked) return;
    setInstantPhotoBusy(true);
    setFlash(true);
    window.setTimeout(() => setFlash(false), 110);
    void triggerShutterHaptic("shutter");
    try {
      const snapRecipe: RecipeValues = recordingAppleLogRef.current
        ? { ...createLookRecipe(stockId, { kind: "original" }, false), engineVersion: 3 }
        : recipeForBakedNativeClip(recipe);
      if (nativeRecordingRef.current) {
        const snap = await captureNativeVideoSnapshot();
        onCaptureFrame(snap.photoWebPath || snap.previewDataUrl, snapRecipe, snap.previewDataUrl, {
          photoFileUri: snap.photoFileUri,
        });
      } else {
        studioRedrawRef.current?.();
        const reel = videoFrameRef.current;
        if (!reel || !reel.width || !reel.height) return;
        const dataUrl = reel.toDataURL("image/jpeg", 0.92);
        onCaptureFrame(dataUrl, snapRecipe, dataUrl);
      }
    } catch {
      setVideoNotice("Couldn’t capture photo.");
    } finally {
      setInstantPhotoBusy(false);
    }
  };

  const stopVideoRecording = async () => {
    setRecordingPaused(false);
    if (nativeRecordingRef.current) {
      const wasDualRecord = dualModeRef.current;
      nativeRecordingRef.current = false;
      setVideoPhase("finishing");
      void triggerHaptic("heavy");
      try {
        const res = wasDualRecord
          ? await stopDualRecording()
          : await stopNativeVideoRecording();
        // Native recording bakes film look unless Apple Log ungraded mode is active;
        // persist a clean Original v3 recipe for Apple Log clips and neutral recipe for baked clips.
        const wasAppleLog = recordingAppleLogRef.current;
        recordingAppleLogRef.current = false;
        const videoMeta: VideoMediaMeta = {
          durationSec: res.durationSec || Math.max(1, recordingSecondsRef.current),
          width: res.width || 1080,
          height: res.height || 1920,
          fps: res.fps || (wasDualRecord ? 30 : videoFps),
          hasAudio: res.hasAudio,
          muted: !res.hasAudio,
          ...(!wasDualRecord && videoGateWeave ? { gateWeave: true } : {}),
          ...(!wasDualRecord && videoShutterFlicker ? { shutterFlicker: true } : {}),
          ...(wasAppleLog ? { appleLog: true } : {}),
        };
        const saved = onCaptureVideo?.({
          posterDataUrl: res.posterDataUrl,
          recipe: wasAppleLog
            ? { ...createLookRecipe(stockId, { kind: "original" }, false), engineVersion: 3 }
            : recipeForBakedNativeClip(recipe),
          videoUri: res.webPath,
          videoFilePath: res.filePath,
          videoMeta,
        });
        if (saved) setJustSavedVideo({ photoId: saved.id, durationSec: videoMeta.durationSec });
      } catch (error) {
        setVideoNotice(error instanceof Error ? error.message : "Could not finish video recording.");
      } finally {
        if (resetAppleLogAfterStopRef.current) {
          resetAppleLogAfterStopRef.current = false;
          setAppleLog(false);
        }
        setVideoPhase("idle");
      }
      return;
    }
    if (recorderSession.current?.signal.aborted) return;
    interruptVideo();
    void triggerHaptic("heavy");
  };

  const pressShutter = () => {
    closeZoomDial();
    if (recorderSession.current || nativeRecordingRef.current) {
      if (recording) void stopVideoRecording();
      return;
    }
    if (torchExposure.current || switchingLens || videoBusy) return;
    if (shutterTimer.current !== undefined) return cancelCountdown();
    if (videoMode || dualMode) {
      void startVideoRecording();
      return;
    }
    if (!live) return openCamera();
    if (rollLocked) return openProof();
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
  pressShutterRef.current = pressShutter;
  stopVideoRecordingRef.current = () => {
    void stopVideoRecording();
  };

  const shutterLabel = videoPhase === "finishing" ? "Finishing clip"
    : recording ? "Stop recording"
    : videoPhase === "starting" ? "Starting recording"
    : remaining ? "Cancel timer"
    : !live ? (camera === "unavailable" || camera === "denied" ? "Retry camera" : "Open camera")
    : videoMode || dualMode ? "Start recording"
    : rollLocked ? "Roll complete. Open contact sheet" : "Shutter";

  const lookPreviewSource = (live && opticPreviewUrl) || CAMERA_SAMPLE_IMAGE;
  const activeStockTab = stock.drawerTab ?? "film";
  const sortTabStocks = (items: readonly FilmStockSpec[]) =>
    items.map((film, idx) => ({ film, idx })).sort((a, b) => {
      const aPin = pinnedStocks.includes(a.film.id) ? 0 : 1;
      const bPin = pinnedStocks.includes(b.film.id) ? 0 : 1;
      return aPin - bPin || a.idx - b.idx;
    });
  const selectFinishingWash = (
    next: { kind: "mood"; id: FilmMoodId } | { kind: "tone"; id: FilmToneId } | null,
  ) => {
    setFinishingWash((prev) =>
      next && prev && prev.kind === next.kind && prev.id === next.id ? null : next,
    );
    if (looks.some((item) => item.kind === "mood" || item.kind === "tone")) {
      onChangeLooks(looks.filter((item) => item.kind !== "mood" && item.kind !== "tone"));
    }
    void triggerSelectionHaptic();
  };

  const renderStockCard = (film: FilmStockSpec) => {
    const active = hasStockLook && stockId === film.id;
    const pinned = pinnedStocks.includes(film.id);
    const badge = active ? getLayerBadge((item) => item.kind === "stock") : undefined;
    return (
      <div key={film.id} className="capture-stock-item">
        <button
          ref={active ? selectedStock : undefined}
          type="button"
          aria-pressed={active}
          aria-label={`${film.name} ${film.iso}`}
          onClick={() => changeStock(film.id)}
        >
          <span className="capture-film-thumbnail">
            <FilmCanvas
              sourceUrl={lookPreviewSource}
              recipe={stockPreviewRecipes.get(film.id) ?? createDefaultRecipe(film.id, false)}
              targetWidth={126}
              targetHeight={160}
            />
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
  };

  return (
    <main
      className="screen-dark-locked capture-screen"
      data-stamp-open={stampSheetOpen || undefined}
      data-recording={(recording || videoPhase === "finishing") || undefined}
      data-dual={dualMode || undefined}
      aria-label="Capture"
      onKeyDown={(event) => {
        if (event.key === "Escape" && panel && !pending) {
          event.preventDefault();
          closePanel();
        } else if (event.key === "Escape" && fpsPopoverOpen) {
          event.preventDefault();
          setFpsPopoverOpen(false);
        } else if (event.key === "Escape" && zoomDialOpen) {
          event.preventDefault();
          closeZoomDial();
        }
      }}
    >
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
        const el = event.target instanceof Element ? event.target : null;
        if (zoomDialOpen && el && !el.closest(".capture-zoom-hud")) closeZoomDial();
        if (fpsPopoverOpen && el && !el.closest(".capture-fps-anchor")) setFpsPopoverOpen(false);
        if (tonePadOpen && el && !el.closest(".capture-tonepad-popover") && !el.closest(".capture-tonepad-trigger")) {
          setTonePadOpen(false);
        }
        if (hudExpanded && el && !el.closest(".capture-hud-capsule")) {
          setHudExpanded(false);
        }
      }}>
        <video ref={videoRef} playsInline muted aria-hidden="true"
          className={live ? "capture-photo opacity-0 pointer-events-none" : "hidden"}
          onResize={(event) => updateVideoRatio(event.currentTarget)} />
        {retinaFlash && <div className="capture-retina-flash" aria-hidden="true" />}
        <canvas ref={viewfinder} className="capture-preview" aria-label={live ? "Live viewfinder" : "Studio preview"} />
        <CaptureZebraOverlay sourceCanvasRef={viewfinder} active={zebraEnabled && !panel && !nativePreviewActive} />
        <CaptureHistogram
          sourceCanvasRef={viewfinder}
          bins={nativePreviewActive ? (nativeHistogram?.bins ?? []) : undefined}
          clipHi={nativePreviewActive ? nativeHistogram?.clipHi : undefined}
          active={histogramEnabled && !panel}
        />
        <div className="capture-frame-space" data-full={fullFrame || undefined} data-tall-video={tallVideoFrame || undefined}>
          <div className="capture-frame-wrap" style={{ "--frame-ratio": captureRatio } as CSSProperties}>
            {!fullFrame && !preset && !dualMode && usingNative && !videoMode && (captureDepthAperture < 15.8 || meteringMode === "highlight" || effectiveLivePhoto) && (
              <div className="capture-focal-row">
                {effectiveLivePhoto && (
                  <span className="capture-depth-badge capture-live-badge" aria-label="Live Photo active">
                    LIVE
                  </span>
                )}
                {meteringMode === "highlight" && (
                  <button
                    type="button"
                    className="capture-depth-badge capture-hl-badge"
                    aria-label="Highlight-Safe Metering active, tap for Matrix"
                    onClick={() => {
                      setMeteringMode("matrix");
                      setCameraNotice("Matrix Metering");
                      window.clearTimeout(cameraNoticeTimer.current);
                      cameraNoticeTimer.current = window.setTimeout(() => setCameraNotice(""), 1600);
                      void triggerSelectionHaptic();
                    }}
                  >
                    HL
                  </button>
                )}
                {captureDepthAperture < 15.8 && (
                  <button
                    type="button"
                    className="capture-depth-badge"
                    aria-label={`Optical depth f/${captureDepthAperture.toFixed(1)}, open depth settings`}
                    onClick={() => {
                      closeZoomDial();
                      setSettingsInitialMode("depth");
                      setPanel("settings");
                      void triggerSelectionHaptic();
                    }}
                  >
                    <Aperture size={10} strokeWidth={2} aria-hidden="true" />
                    <span>f/{captureDepthAperture.toFixed(1)}</span>
                  </button>
                )}
              </div>
            )}
            <div ref={frameRef} className="capture-frame" data-template={preset?.id}>
              {preset && (
                <Suspense fallback={null}>
                  <LiveTemplateOverlay preset={preset} stock={stock} capturedSlots={capturedSlotPhotos} frameNumber={activeRoll.frameIds.length + 1} />
                </Suspense>
              )}
              <div
                className="capture-slot-stage"
                style={preset && activeSlot ? {
                  left: `${activeSlot.x * 100}%`,
                  top: `${activeSlot.y * 100}%`,
                  width: `${activeSlot.w * 100}%`,
                  height: `${activeSlot.h * 100}%`,
                } : undefined}
              >
                {nativePreviewActive && hasActiveOptics && (
                  <canvas
                    ref={nativeOpticsRef}
                    data-testid="native-optics-overlay"
                    aria-hidden="true"
                    style={{
                      position: "absolute",
                      inset: 0,
                      width: "100%",
                      height: "100%",
                      borderRadius: preset ? undefined : fullFrame ? 0 : 22,
                      pointerEvents: "none",
                    }}
                  />
                )}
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
                {recipe.dateStamp && (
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
              {!dualMode && !panel && !remaining && !flash && !lighting && camera !== "starting" && (
                <ViewfinderLight light={lightOffset} onLightChange={setLightOffset} onSelectPoint={focusCameraAt}
                  lockedPoint={lockedPoint} onToggleLock={canLockFocus ? toggleFocusLock : undefined}
                  zoom={effectiveZoom} onZoomChange={applyZoom} />
              )}
              {dualMode && live && dualLayout !== "split" && !panel && !tonePadOpen && !remaining && (() => {
                const pipBox = getDualPipNormalizedBox(dualLayout);
                const leftPct = ((dualPipPos.x - pipBox.w / 2) * 100).toFixed(2);
                const topPct = ((dualPipPos.y - pipBox.h / 2) * 100).toFixed(2);
                const widthPct = (pipBox.w * 100).toFixed(2);
                const heightPct = (pipBox.h * 100).toFixed(2);
                const finishPipDrag = (pointerId: number, el?: HTMLDivElement) => {
                  if (pipDragStateRef.current?.pointerId !== pointerId) return;
                  if (pipDragRafRef.current !== undefined) {
                    cancelAnimationFrame(pipDragRafRef.current);
                    pipDragRafRef.current = undefined;
                  }
                  pipDragStateRef.current = null;
                  if (el?.hasPointerCapture?.(pointerId)) {
                    try { el.releasePointerCapture(pointerId); } catch { /* ignore */ }
                  }
                  const finalPos = pipPendingConfigPosRef.current ?? dualPipPosRef.current;
                  pipPendingConfigPosRef.current = null;
                  setDualPipPos(finalPos);
                  setDualPipDragging(false);
                  void setDualCameraConfig({
                    layout: dualLayoutRef.current,
                    pipX: finalPos.x,
                    pipY: finalPos.y,
                    swapped: dualSwappedRef.current,
                    dragging: false,
                  }).catch(() => undefined);
                };
                return (
                  <div
                    role="application"
                    aria-label="Dual camera inset frame, drag to reposition"
                    className={`capture-dual-pip-handle${dualPipDragging ? " is-dragging" : ""}`}
                    style={{
                      left: `${leftPct}%`,
                      top: `${topPct}%`,
                      width: `${widthPct}%`,
                      height: `${heightPct}%`,
                      borderRadius: dualLayout === "circle" ? "9999px" : "20px",
                    }}
                    onPointerDown={(event) => {
                      if (!event.isPrimary) return;
                      if (event.pointerType === "mouse" && event.button !== 0) return;
                      if (remaining > 0 || videoPhase === "finishing") return;
                      const frameBounds = frameRef.current?.getBoundingClientRect();
                      if (!frameBounds || !frameBounds.width || !frameBounds.height) return;
                      event.stopPropagation();
                      const pointerNormX = (event.clientX - frameBounds.left) / frameBounds.width;
                      const pointerNormY = (event.clientY - frameBounds.top) / frameBounds.height;
                      pipDragStateRef.current = {
                        pointerId: event.pointerId,
                        offsetNormX: pointerNormX - dualPipPosRef.current.x,
                        offsetNormY: pointerNormY - dualPipPosRef.current.y,
                      };
                      try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* ignore */ }
                      dualHasCustomPosRef.current = true;
                      setDualPipDragging(true);
                      void triggerSelectionHaptic();
                      void setDualCameraConfig({
                        layout: dualLayoutRef.current,
                        pipX: dualPipPosRef.current.x,
                        pipY: dualPipPosRef.current.y,
                        swapped: dualSwappedRef.current,
                        dragging: true,
                      }).catch(() => undefined);
                    }}
                    onPointerMove={(event) => {
                      const drag = pipDragStateRef.current;
                      if (!drag || drag.pointerId !== event.pointerId) return;
                      const frameBounds = frameRef.current?.getBoundingClientRect();
                      if (!frameBounds || !frameBounds.width || !frameBounds.height) return;
                      event.stopPropagation();
                      const pointerNormX = (event.clientX - frameBounds.left) / frameBounds.width;
                      const pointerNormY = (event.clientY - frameBounds.top) / frameBounds.height;
                      const clamped = clampDualPipPosition(dualLayoutRef.current, {
                        x: pointerNormX - drag.offsetNormX,
                        y: pointerNormY - drag.offsetNormY,
                      });
                      dualHasCustomPosRef.current = true;
                      dualPipPosRef.current = clamped;
                      pipPendingConfigPosRef.current = clamped;
                      setDualPipPos(clamped);
                      if (pipDragRafRef.current === undefined) {
                        pipDragRafRef.current = requestAnimationFrame(() => {
                          pipDragRafRef.current = undefined;
                          const latestPos = pipPendingConfigPosRef.current ?? dualPipPosRef.current;
                          void setDualCameraConfig({
                            layout: dualLayoutRef.current,
                            pipX: latestPos.x,
                            pipY: latestPos.y,
                            swapped: dualSwappedRef.current,
                            dragging: true,
                          }).catch(() => undefined);
                        });
                      }
                    }}
                    onPointerUp={(event) => finishPipDrag(event.pointerId, event.currentTarget)}
                    onPointerCancel={(event) => finishPipDrag(event.pointerId, event.currentTarget)}
                  />
                );
              })()}
              {tonePadOpen && !videoMode && !panel && (
                <TonePadPopover
                  value={tonePad}
                  onChange={setTonePad}
                  onReset={() => setTonePad(DEFAULT_TONE_PAD)}
                />
              )}
              {livePhotoCapturing && (
                <span className="capture-live-pill" role="status" aria-live="polite">
                  LIVE
                </span>
              )}
            </div>
          </div>
        </div>
        <div className="capture-shade" data-full={fullFrame || undefined} aria-hidden="true" />

        <header className="capture-header" inert={dockOpen || recording || videoPhase === "finishing"}>
          <h1 className="sr-only">Trouvaille</h1>
          {dualMode ? (
            <div className="liquid-glass capture-dual-status-pill" aria-label="Dual camera resolution 1080p 30fps">
              <span>1080p · 30fps</span>
            </div>
          ) : (
            <button
              ref={(element) => focusTrigger("frame", element)}
            type="button"
            className="liquid-glass capture-aspect-pill"
            data-active={Boolean(preset) || undefined}
            aria-label="Framing and templates"
            aria-expanded={panel === "frame"}
            disabled={controlsDisabled || Boolean(firstExposure)}
            onClick={openFramePanel}
          >
            {preset ? (
              <>
                <LayoutTemplate size={14} strokeWidth={1.75} aria-hidden="true" />
                <span>{preset.count > 1 ? `${capturedForPreset}/${preset.count}` : "Frame"}</span>
              </>
            ) : (
              <>
                <Scan size={14} strokeWidth={1.75} aria-hidden="true" />
                <span>{fullFrame ? "Full" : ratio}</span>
              </>
            )}
          </button>
          )}

          {dualMode ? (
            <div className="capture-dual-capsule liquid-glass" role="group" aria-label="Dual camera controls">
              <button
                type="button"
                className="capture-dual-text-btn"
                aria-label={`Dual layout: ${dualLayout}`}
                disabled={controlsDisabled}
                onClick={() => {
                  const order: DualCameraLayout[] = ["square", "pip", "circle", "split"];
                  const next = order[(order.indexOf(dualLayout) + 1) % order.length];
                  setDualLayout(next);
                  setDualPipPos((prev) =>
                    dualHasCustomPosRef.current
                      ? clampDualPipPosition(next, prev)
                      : getDefaultDualPipPosition(next),
                  );
                  void triggerSelectionHaptic();
                }}
              >
                {dualLayout === "square"
                  ? "Square"
                  : dualLayout === "pip"
                    ? "PiP"
                    : dualLayout === "circle"
                      ? "Circle"
                      : "Split"}
              </button>
              <span className="vc-divider" aria-hidden="true" />
              <button
                type="button"
                className={`vc-icon-btn${dualSwapped ? " is-amber" : ""}`}
                aria-label="Swap primary and secondary cameras"
                aria-pressed={dualSwapped}
                disabled={controlsDisabled}
                onClick={() => {
                  setDualSwapped((v) => !v);
                  void triggerSelectionHaptic();
                }}
              >
                <ArrowLeftRight size={14} strokeWidth={1.9} aria-hidden="true" />
              </button>
              <button
                type="button"
                className={`vc-icon-btn${micEnabled ? " is-active" : " is-muted"}`}
                aria-label={micEnabled ? "Mute microphone" : "Record ambient audio"}
                aria-pressed={micEnabled}
                disabled={controlsDisabled}
                onClick={() => {
                  setMicEnabled((v) => !v);
                  void triggerSelectionHaptic();
                }}
              >
                {micEnabled ? <Mic size={14} strokeWidth={1.9} aria-hidden="true" /> : <MicOff size={14} strokeWidth={1.9} aria-hidden="true" />}
              </button>
            </div>
          ) : videoMode ? (
            <div className="capture-video-capsule liquid-glass" role="group" aria-label="Video capture controls">
              <div className="capture-fps-anchor">
                <button
                  type="button"
                  className="vc-fps-btn"
                  aria-label={`Frame rate ${videoFps}fps`}
                  aria-expanded={fpsPopoverOpen}
                  disabled={controlsDisabled}
                  onClick={() => {
                    closeZoomDial();
                    setFpsPopoverOpen((open) => !open);
                    void triggerSelectionHaptic();
                  }}
                >
                  <span>{videoFps}fps</span>
                  <ChevronDown size={11} strokeWidth={2} aria-hidden="true" />
                </button>
                {fpsPopoverOpen && !videoBusy && (
                  <div className="capture-fps-popover liquid-glass" role="group" aria-label="Frame rate cadence">
                    <span className="fps-pop-label" aria-hidden="true">FPS</span>
                    {VIDEO_CADENCES.map(({ fps, label }) => {
                      const selected = videoFps === fps;
                      return (
                        <button
                          key={fps}
                          type="button"
                          className={`fps-option${selected ? " is-selected" : ""}`}
                          aria-label={label}
                          aria-pressed={selected}
                          onClick={() => {
                            setVideoFps(fps);
                            setFpsPopoverOpen(false);
                            void triggerSelectionHaptic();
                          }}
                        >
                          {selected && <span className="fps-opt-dot" aria-hidden="true" />}
                          <span>{fps}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              <span className="vc-divider" aria-hidden="true" />
              <button
                type="button"
                className={`vc-icon-btn${micEnabled ? " is-active" : " is-muted"}`}
                aria-label={micEnabled ? "Mute microphone" : "Record ambient audio"}
                aria-pressed={micEnabled}
                disabled={controlsDisabled}
                onClick={() => {
                  setFpsPopoverOpen(false);
                  setMicEnabled((v) => !v);
                  void triggerSelectionHaptic();
                }}
              >
                {micEnabled ? <Mic size={14} strokeWidth={1.9} aria-hidden="true" /> : <MicOff size={14} strokeWidth={1.9} aria-hidden="true" />}
              </button>
              <button
                type="button"
                className={`vc-icon-btn${torchEnabled ? " is-active" : " is-muted"}`}
                aria-label={torchEnabled ? "Turn off torch" : "Turn on torch"}
                aria-pressed={torchEnabled}
                title={videoTorchAvailable ? "Video torch" : "Torch unavailable on this camera"}
                disabled={controlsDisabled || !videoTorchAvailable}
                onClick={() => {
                  setFpsPopoverOpen(false);
                  void toggleVideoTorch();
                }}
              >
                {torchEnabled ? <Zap size={14} strokeWidth={1.9} aria-hidden="true" /> : <ZapOff size={14} strokeWidth={1.9} aria-hidden="true" />}
              </button>
              <button
                type="button"
                className={`vc-icon-btn${recipe.dateStamp ? " is-amber" : ""}`}
                aria-label="Date stamp"
                aria-expanded={stampSheetOpen}
                disabled={controlsDisabled}
                onClick={() => {
                  setFpsPopoverOpen(false);
                  closeZoomDial();
                  setStampSheetOpen(true);
                  void triggerSelectionHaptic();
                }}
              >
                <CalendarDays size={14} strokeWidth={1.9} aria-hidden="true" />
              </button>
              <button
                ref={(element) => focusTrigger("settings", element)}
                type="button"
                className="vc-icon-btn"
                aria-label="Camera settings"
                aria-expanded={panel === "settings"}
                disabled={controlsDisabled}
                onClick={() => {
                  setFpsPopoverOpen(false);
                  closeZoomDial();
                  setSettingsInitialMode(undefined);
                  setPanel("settings");
                  void triggerSelectionHaptic();
                }}
              >
                <SlidersHorizontal size={14} strokeWidth={1.9} aria-hidden="true" />
              </button>
            </div>
          ) : (
            <div className="capture-header-right">
              <div
                className={`capture-hud-capsule liquid-glass${hudExpanded ? " is-expanded" : ""}`}
                role="toolbar"
                aria-label="Camera quick controls"
              >
                <div
                  className={`capture-hud-drawer capture-hud-drawer-pro${hudExpanded ? " is-open" : ""}`}
                  aria-hidden={!hudExpanded}
                >
                  {usingNative && (
                    <button
                      type="button"
                      className={`capture-hud-btn capture-hud-text-btn${meteringMode === "highlight" ? " is-amber" : ""}`}
                      aria-label="Highlight-Safe Metering"
                      aria-pressed={meteringMode === "highlight"}
                      title={meteringMode === "highlight" ? "HL Metering: On" : "HL Metering: Off"}
                      disabled={controlsDisabled}
                      tabIndex={hudExpanded ? 0 : -1}
                      onClick={() => {
                        const next = meteringMode === "highlight" ? "matrix" : "highlight";
                        setMeteringMode(next);
                        setCameraNotice(next === "highlight" ? "HL Metering On" : "Matrix Metering");
                        window.clearTimeout(cameraNoticeTimer.current);
                        cameraNoticeTimer.current = window.setTimeout(() => setCameraNotice(""), 1600);
                        void triggerSelectionHaptic();
                      }}
                    >
                      HL
                    </button>
                  )}
                  {usingNative && !doubleExposure && (
                    <button
                      type="button"
                      className={`capture-hud-btn${captureDepthAperture < 15.8 ? " capture-hud-text-btn is-amber" : ""}`}
                      aria-label="Optical Depth Aperture"
                      aria-pressed={captureDepthAperture < 15.8}
                      title={captureDepthAperture < 15.8 ? `Depth f/${captureDepthAperture.toFixed(1)}` : "Optical Depth Off"}
                      disabled={controlsDisabled}
                      tabIndex={hudExpanded ? 0 : -1}
                      onClick={() => {
                        const stops = [16, 2.8, 1.8, 1.4];
                        const curIdx = stops.findIndex((s) => Math.abs(s - captureDepthAperture) < 0.25);
                        const next = stops[(curIdx + 1) % stops.length];
                        setCaptureDepthAperture(next);
                        if (next < 15.8 && livePhotoEnabled) {
                          setLivePhotoEnabled(false);
                        }
                        setCameraNotice(next < 15.8 ? `Depth f/${next.toFixed(1)}` : "Depth Off");
                        window.clearTimeout(cameraNoticeTimer.current);
                        cameraNoticeTimer.current = window.setTimeout(() => setCameraNotice(""), 1600);
                        void triggerSelectionHaptic();
                      }}
                    >
                      {captureDepthAperture < 15.8 ? (
                        `f/${captureDepthAperture.toFixed(1)}`
                      ) : (
                        <Aperture size={15} strokeWidth={1.85} aria-hidden="true" />
                      )}
                    </button>
                  )}
                </div>

                {usingNative && livePhotoSupported && !doubleExposure && effectiveCaptureProfile === "natural" && (
                  <button
                    type="button"
                    className={`capture-hud-btn${effectiveLivePhoto ? " is-amber" : ""}`}
                    aria-label="Live Photo"
                    aria-pressed={effectiveLivePhoto}
                    title={effectiveLivePhoto ? "Live Photo: On" : "Live Photo: Off"}
                    disabled={controlsDisabled}
                    onClick={() => {
                      const next = !livePhotoEnabled;
                      setLivePhotoEnabled(next);
                      if (next && captureDepthAperture < 15.8) {
                        setCaptureDepthAperture(16);
                      }
                      setCameraNotice(next ? "Live Photo · On" : "Live Photo · Off");
                      window.clearTimeout(cameraNoticeTimer.current);
                      cameraNoticeTimer.current = window.setTimeout(() => setCameraNotice(""), 1600);
                      void triggerSelectionHaptic();
                    }}
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" aria-hidden="true">
                      <circle cx="12" cy="12" r="9" strokeDasharray="2.5 2" />
                      <circle cx="12" cy="12" r="5.5" />
                      <circle cx="12" cy="12" r="1.8" fill="currentColor" />
                    </svg>
                  </button>
                )}

                <button
                  type="button"
                  className={`capture-hud-btn capture-flash-trigger${flashArmed ? " is-amber" : ""}`}
                  aria-label={`Flash: ${flashMode}`}
                  aria-pressed={flashArmed}
                  title={flashAvailable ? `Flash: ${flashMode}` : "Flash unavailable on this camera"}
                  disabled={controlsDisabled || !flashAvailable}
                  onClick={() => {
                    const order: FlashMode[] = ["off", "auto", "on"];
                    setFlashMode(order[(order.indexOf(flashMode) + 1) % order.length]);
                    void triggerSelectionHaptic();
                  }}
                >
                  {flashArmed ? (
                    <>
                      <Zap size={15} strokeWidth={1.85} aria-hidden="true" />
                      {flashMode === "auto" && (
                        <span className="capture-flash-auto-badge" aria-hidden="true">A</span>
                      )}
                    </>
                  ) : (
                    <ZapOff size={15} strokeWidth={1.85} aria-hidden="true" />
                  )}
                </button>

                <div
                  className={`capture-hud-drawer capture-hud-drawer-tools${hudExpanded ? " is-open" : ""}`}
                  aria-hidden={!hudExpanded}
                >
                  <button
                    type="button"
                    className={`capture-hud-btn${recipe.dateStamp ? " is-amber" : ""}`}
                    aria-label="Date stamp"
                    aria-expanded={stampSheetOpen}
                    disabled={controlsDisabled}
                    tabIndex={hudExpanded ? 0 : -1}
                    onClick={() => {
                      closeZoomDial();
                      setHudExpanded(false);
                      setStampSheetOpen(true);
                      void triggerSelectionHaptic();
                    }}
                  >
                    <CalendarDays size={15} strokeWidth={1.85} aria-hidden="true" />
                  </button>
                  <button
                    ref={(element) => focusTrigger("settings", element)}
                    type="button"
                    className={`capture-hud-btn${panel === "settings" ? " is-amber" : ""}`}
                    aria-label="Camera settings"
                    aria-expanded={panel === "settings"}
                    disabled={controlsDisabled}
                    tabIndex={hudExpanded ? 0 : -1}
                    onClick={() => {
                      closeZoomDial();
                      setHudExpanded(false);
                      setSettingsInitialMode(undefined);
                      setPanel("settings");
                    }}
                  >
                    <SlidersHorizontal size={15} strokeWidth={1.85} aria-hidden="true" />
                  </button>
                </div>

                <button
                  type="button"
                  className={`capture-hud-btn capture-hud-plus${hudExpanded ? " is-expanded" : ""}`}
                  aria-label={hudExpanded ? "Collapse camera controls" : "Expand camera controls"}
                  aria-expanded={hudExpanded}
                  title={hudExpanded ? "Minimize controls" : "More camera controls"}
                  onClick={() => {
                    setHudExpanded((v) => !v);
                    void triggerSelectionHaptic();
                  }}
                >
                  <Plus size={16} strokeWidth={2} className="capture-hud-plus-icon" aria-hidden="true" />
                  {!hudExpanded && (
                    (usingNative && (meteringMode === "highlight" || captureDepthAperture < 15.8)) || Boolean(recipe.dateStamp)
                  ) && <span className="capture-hud-active-dot" aria-hidden="true" />}
                </button>
              </div>
            </div>
          )}
          {camera === "starting" && (
            <p className="capture-source" role="status">Opening camera…</p>
          )}
        </header>
        {(videoMode || dualMode) && !panel && (recording || videoPhase === "finishing") && (
          <div className="video-hud-stack">
            <span className="liquid-glass video-hud-rec-pill" role="timer" aria-label={recordingPaused ? "Recording paused" : "Recording duration"}>
              <span className={`video-hud-rec-dot${recordingPaused ? " is-paused" : ""}`} aria-hidden="true" />
              {videoPhase === "finishing"
                ? "Saving…"
                : `${recordingPaused ? "PAUSED" : "REC"} ${String(Math.floor(recordingSeconds / 60)).padStart(2, "0")}:${String(recordingSeconds % 60).padStart(2, "0")}`}
            </span>
          </div>
        )}
        {(videoNotice || cameraNotice || lookSavedNotice) && (
          <TopNotificationPill
            placement="below-header"
            icon={lookSavedNotice ? "sparkle" : videoNotice ? "alert" : "check"}
            tone={videoNotice && !/silent/i.test(videoNotice) ? "danger" : "neutral"}
            role={videoNotice ? "alert" : "status"}
            message={videoNotice || cameraNotice || "Saved to Looks"}
            onDismiss={() => {
              setVideoNotice("");
              setCameraNotice("");
              setLookSavedNotice(false);
            }}
          />
        )}
        {remaining > 0 && <output className="capture-countdown" aria-label="Shutter countdown">{remaining}</output>}
        {panel && <button type="button" className="capture-dismiss-panel" aria-label="Close camera panel" onClick={closePanel} />}

        <div
          className="capture-controls"
          data-panel-open={dockOpen || undefined}
          onTouchStart={(event) => {
            if (!dockOpen && !controlsDisabled && !recorderSession.current) swipeStartY.current = event.touches[0]?.clientY ?? null;
          }}
          onTouchEnd={(event) => {
            const start = swipeStartY.current;
            swipeStartY.current = null;
            const end = event.changedTouches[0]?.clientY;
            if (start !== null && typeof end === "number" && start - end > 58 && !dockOpen && !controlsDisabled && !recorderSession.current) {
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
            <Suspense fallback={null}>
              <CameraSettingsDeck
              focusRef={focusPanel}
              onClose={closePanel}
              stock={stock}
              recipe={recipe}
              live={live}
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
              exportFormat={exportFormat}
              onChangeExportFormat={onChangeExportFormat}
              puristRollMode={puristRollMode}
              onTogglePuristRollMode={onTogglePuristRollMode}
              autoSaveToPhotos={autoSaveToPhotos}
              onToggleAutoSaveToPhotos={onToggleAutoSaveToPhotos}
              hdrFilm={hdrFilm}
              onToggleHdrFilm={onToggleHdrFilm}
              wideColor={wideColor}
              onToggleWideColor={onToggleWideColor}
              preserveCameraSettings={preserveCameraSettings}
              onTogglePreserveCameraSettings={onTogglePreserveCameraSettings}
              usingNativeIos={usingNative}
              captureProfile={effectiveCaptureProfile}
              rawCaptureSupported={rearRawAvailable}
              proRawSupported={rearProRawAvailable}
              isFrontCamera={frontCamera}
              onChangeCaptureProfile={(mode) => {
                if (mode !== "natural" && !canUseProCapture) {
                  onOpenPro?.({
                    source: "pro-capture-quota",
                    itemName: mode === "proraw" ? "ProRAW" : "RAW Fusion",
                    remaining: 0,
                    limit: proCaptureAccess?.limit ?? undefined,
                  });
                  return;
                }
                setCaptureProfile(mode);
                if (mode === "natural") setProHighResArmed(false);
              }}
              maxPhotoMegapixels={rearMaxPhotoMp}
              photoResolution={photoResolution}
              activePhotoResolution={effectiveTargetMp}
              onChangePhotoResolution={(mp) => {
                if (!hasPro && !canUseProCapture) {
                  onOpenPro?.({
                    source: "pro-capture-quota",
                    itemName: `${mp}MP RAW Fusion`,
                    remaining: 0,
                    limit: proCaptureAccess?.limit ?? undefined,
                  });
                  return;
                }
                setPhotoResolution(mp);
                if (!hasPro) setProHighResArmed(true);
              }}
              onSelectStandardResolution={
                !hasPro
                  ? () => {
                      setProHighResArmed(false);
                      if (captureProfile !== "natural") setCaptureProfile("natural");
                    }
                  : undefined
              }
              constantColorSupported={constantColorSupported}
              flashStyle={flashStyle}
              onChangeFlashStyle={setFlashStyle}
              meteringMode={meteringMode}
              onChangeMeteringMode={(nextMode) => {
                setMeteringMode(nextMode);
                setCameraNotice(
                  nextMode === "highlight"
                    ? "HL Metering On"
                    : "Matrix Metering",
                );
                window.clearTimeout(cameraNoticeTimer.current);
                cameraNoticeTimer.current = window.setTimeout(() => setCameraNotice(""), 1800);
              }}
              captureDepthAperture={captureDepthAperture}
              onChangeCaptureDepthAperture={(nextF) => {
                setCaptureDepthAperture(nextF);
                setCameraNotice(
                  nextF < 15.8
                    ? `Depth f/${nextF.toFixed(1)}`
                    : "Depth Off",
                );
                window.clearTimeout(cameraNoticeTimer.current);
                cameraNoticeTimer.current = window.setTimeout(() => setCameraNotice(""), 1500);
              }}
              depthHardwareActive={frontCamera || (effectiveCaptureProfile === "natural" && effectiveZoom >= 0.98 && effectiveZoom <= 1.55)}
              initialMode={settingsInitialMode}
              focusPeaking={focusPeaking}
              onToggleFocusPeaking={setFocusPeaking}
              manualFocus={manualFocus}
              onChangeManualFocus={setManualFocus}
              minIso={sensorRanges.minIso}
              maxIso={sensorRanges.maxIso}
              minExposureDurationSec={sensorRanges.minExposureDurationSec}
              maxExposureDurationSec={sensorRanges.maxExposureDurationSec}
              manualIso={manualIso}
              manualShutterSec={manualShutterSec}
              manualKelvin={manualKelvin}
              manualTint={manualTint}
              telemetry={liveTelemetry}
              onChangeManualIso={handleChangeManualIso}
              onChangeManualShutter={handleChangeManualShutter}
              onChangeManualWb={handleChangeManualWb}
              videoMode={videoMode}
              activeVideoPresetId={activeVideoPresetId}
              onSelectVideoPreset={(vp: VideoPreset) => {
                setActiveVideoPresetId(vp.id);
                setVideoFps(vp.defaultFps);
                setVideoGateWeave(Boolean(vp.gateWeave));
                setVideoShutterFlicker(Boolean(vp.shutterFlicker));
                changeStock(vp.stock);
              }}
              videoGateWeave={videoGateWeave}
              onToggleVideoGateWeave={setVideoGateWeave}
              videoShutterFlicker={videoShutterFlicker}
              onToggleVideoShutterFlicker={setVideoShutterFlicker}
              autoMotion180={autoMotion180}
              onToggleAutoMotion180={setAutoMotion180}
              appleLogSupported={appleLogSupported}
              appleLog={effectiveAppleLog}
              onToggleAppleLog={(next) => {
                if (next && !canUseProCapture) {
                  onOpenPro?.({
                    source: "pro-capture-quota",
                    itemName: "10-Bit Apple Log",
                    remaining: 0,
                    limit: proCaptureAccess?.limit ?? undefined,
                  });
                  return;
                }
                setAppleLog(next);
              }}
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
            </Suspense>
          ) : panel === "frame" ? (
            <section ref={focusPanel} tabIndex={-1} className="capture-dock-panel capture-framing-panel liquid-glass" aria-labelledby="capture-framing-title">
              <div className="capture-panel-heading capture-panel-heading-compact">
                <h2 id="capture-framing-title" className="sr-only">Framing</h2>
                <div className="editor-tabs capture-section-tabs" role="group" aria-label="Framing mode">
                  <button type="button" aria-pressed={frameTools || videoMode} onClick={() => setFrameTools(true)}>Format</button>
                  {!videoMode && (
                    <button type="button" aria-pressed={!frameTools} onClick={() => setFrameTools(false)}>Templates</button>
                  )}
                </div>
                <button type="button" className="capture-panel-button" aria-label="Close framing" onClick={closePanel}>
                  <X size={16} aria-hidden="true" />
                </button>
              </div>
              {frameTools || videoMode ? (
                <div className="capture-picker" data-picker="aspect" role="group" aria-label="Aspect ratio">
                  {availableAspects.map((choice) => (
                    <button key={choice} type="button" aria-pressed={!selectedPreset && ratio === choice} onClick={() => {
                      setRatio(choice);
                      onChangeFramePreset(undefined);
                      closePanel();
                      void triggerSelectionHaptic();
                    }}>
                      <span
                        className="capture-aspect-shape"
                        data-full={choice === "full" || undefined}
                        data-wide={(choice !== "full" && frameRatios[choice] > 1.2) || undefined}
                        style={{ aspectRatio: choice === "full" ? sourceRatio : frameRatios[choice] }}
                        aria-hidden="true"
                      />
                      <span>{choice === "full" ? "Full" : choice}</span>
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
                  <Suspense fallback={null}>
                    <CameraFrameCards selected={framePreset} category={frameCategory} onSelect={(selection) => {
                      onChangeFramePreset(selection === framePreset ? undefined : selection);
                      closePanel();
                      void triggerSelectionHaptic();
                    }} />
                  </Suspense>
                  <div className="camera-frame-footer">
                    {preset && (
                      <button type="button" className="camera-frame-preview" onClick={() => onPreviewFramePreset(preset.id, recipe)}>
                        Preview <ArrowUpRight size={14} aria-hidden="true" />
                      </button>
                    )}
                    {preset && (
                      <button
                        type="button"
                        className="camera-frame-preview"
                        onClick={() => {
                          onChangeFramePreset(undefined);
                          void triggerSelectionHaptic();
                        }}
                      >
                        Clear
                      </button>
                    )}
                    <button type="button" className="camera-frame-preview" onClick={() => { closePanel(); onOpenTemplates(); }}>
                      <LayoutTemplate size={14} aria-hidden="true" /> {preset ? "Gallery" : "Open Gallery"}
                    </button>
                  </div>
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
                      ? hasStockLook && activeStockTab === "film"
                      : id === "cinema"
                        ? hasStockLook && activeStockTab === "cinema"
                        : id === "bw"
                          ? hasStockLook && activeStockTab === "bw"
                          : id === "leak"
                            ? Boolean(getActiveOpticId("leak"))
                            : id === "flare"
                              ? Boolean(getActiveOpticId("flare"))
                              : id === "lens"
                                ? Boolean(getActiveOpticId("lens"))
                                : Boolean(customLut);
                    return (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={presetCategory === id}
                        data-active-layer={hasActiveLayer ? "" : undefined}
                        onClick={() => {
                          setPresetCategory(id);
                          void triggerSelectionHaptic();
                        }}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
                {dualPreset && (
                  <span className="capture-dual-pill" aria-label={`Multi-layer optics: ${looks.length} active`}>
                    {looks.length}×
                  </span>
                )}
              </div>

              {presetCategory === "film" || presetCategory === "cinema" || presetCategory === "bw" ? (
                <>
                  <div
                    key={presetCategory}
                    className="capture-film-picker capture-stock-strip"
                    role="group"
                    aria-label={presetCategory === "film" ? "Film stocks" : presetCategory === "cinema" ? "Cinema film stocks" : "Black and white film stocks"}
                  >
                    <button ref={isOriginalLook ? selectedStock : undefined}
                      type="button" aria-pressed={isOriginalLook} onClick={() => selectLook({ kind: "original" })}>
                      <span className="capture-film-thumbnail">
                        <FilmCanvas sourceUrl={lookPreviewSource} recipe={originalPreview} targetWidth={126} targetHeight={160} />
                      </span>
                      <span>Original</span>
                    </button>
                    {sortTabStocks(
                      presetCategory === "film"
                        ? filmTabStocks
                        : presetCategory === "cinema"
                          ? cinemaTabStocks
                          : bwTabStocks,
                    ).map(({ film }) => renderStockCard(film))}
                  </div>
                  <div className="finishing-wash-section" role="group" aria-label="Wash">
                    <div className="finishing-wash-head">
                      <div className="finishing-wash-title">
                        <span>Wash</span>
                        <small>{activeMoodId || activeToneId ? "Layered" : "Optional"}</small>
                      </div>
                    </div>
                    <div className="finishing-wash-strip">
                      <button
                        type="button"
                        className="finishing-wash-pill"
                        aria-pressed={!activeMoodId && !activeToneId}
                        onClick={() => selectFinishingWash(null)}
                      >
                        None
                      </button>
                      {ACTIVE_FINISHING_WASHES.map((wash) => {
                        const active = wash.kind === "mood"
                          ? activeMoodId === wash.id
                          : activeToneId === wash.id;
                        return (
                          <button
                            key={wash.key}
                            type="button"
                            className="finishing-wash-pill"
                            aria-pressed={active}
                            onClick={() => selectFinishingWash(
                              wash.kind === "mood"
                                ? { kind: "mood", id: wash.id as FilmMoodId }
                                : { kind: "tone", id: wash.id as FilmToneId },
                            )}
                          >
                            {wash.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </>
              ) : presetCategory === "saved" ? (
                <div key="saved" className="capture-film-picker capture-stock-strip" role="group" aria-label="Saved custom looks">
                  <input
                    ref={cubeInputRef}
                    type="file"
                    accept=".cube,text/plain"
                    hidden
                    onChange={async (event) => {
                      const file = event.target.files?.[0];
                      event.target.value = "";
                      if (!file) return;
                      const lutAccess = getCustomLutAccess?.();
                      if (lutAccess && !lutAccess.allowed) {
                        onOpenPro?.({ source: "custom-lut-quota", remaining: 0, limit: lutAccess.limit ?? undefined });
                        return;
                      }
                      try {
                        const parsed = parseCubeLutFile(await file.text());
                        const encoded = encodeLut33ToBase64(parsed.lut33);
                        const lutName = parsed.title || file.name.replace(/\.cube$/i, "");
                        setCustomLut({ data: encoded, name: lutName });
                        const customRecipe: RecipeValues = { ...buildRecipe(looks, opticsIntensity), engineVersion: 3, customLutData: encoded, customLutName: lutName };
                        onSaveLook(lutName, customRecipe);
                        onCommitCustomLut?.();
                        void triggerSelectionHaptic();
                      } catch {
                        setImportError(true);
                      }
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const lutAccess = getCustomLutAccess?.();
                      if (lutAccess && !lutAccess.allowed) {
                        onOpenPro?.({ source: "custom-lut-quota", remaining: 0, limit: lutAccess.limit ?? undefined });
                        return;
                      }
                      cubeInputRef.current?.click();
                    }}
                  >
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
                {dualMode ? (
                  <div className="liquid-glass capture-dual-lens-pill" aria-label="Dual camera stream order">
                    <span>{dualSwapped ? "Front + Rear" : "Rear + Front"}</span>
                  </div>
                ) : (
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
                )}
                <button
                  ref={(element) => focusTrigger("film", element)}
                  type="button"
                  className="capture-tool-pill liquid-glass liquid-pill"
                  data-original={isOriginalLook || undefined}
                  data-toned={looks.length > 1 || Boolean(activeMoodId) || Boolean(activeToneId) || Boolean(recipe.optics) ? "" : undefined}
                  aria-label="Camera presets"
                  aria-expanded={false}
                  disabled={controlsDisabled}
                  onClick={() => { closeZoomDial(); setFpsPopoverOpen(false); snapshotLookScene(); setPanel("film"); }}
                >
                  <span className="capture-film-dot" aria-hidden="true" />
                  <span>{getRecipeLookName(recipe)}</span>
                  {dualPreset && <em className="capture-moat-badge">2×</em>}
                  {doubleExposure && <em className="capture-moat-badge">DBL</em>}
                  <ChevronDown size={13} strokeWidth={2} className="capture-film-chevron" aria-hidden="true" />
                </button>
                {!videoMode && (
                  <button
                    type="button"
                    className={`capture-tonepad-trigger liquid-glass${tonePadOpen || tonePadActive ? " is-active" : ""}`}
                    aria-label="Tone and Warmth Pad"
                    aria-expanded={tonePadOpen}
                    title="Tone & Warmth Pad"
                    disabled={controlsDisabled}
                    onClick={() => {
                      closeZoomDial();
                      setFpsPopoverOpen(false);
                      setTonePadOpen((v) => !v);
                      void triggerSelectionHaptic();
                    }}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" aria-hidden="true">
                      <rect x="3" y="3" width="18" height="18" rx="4" />
                      <path d="M12 3v18M3 12h18" />
                      <circle cx="15" cy="9" r="2" fill="currentColor" />
                    </svg>
                    {tonePadActive && !tonePadOpen && <span className="capture-hud-active-dot" aria-hidden="true" />}
                  </button>
                )}
              </div>
              <div className="liquid-glass capture-mode-capsule" role="group" aria-label="Capture mode">
                <button
                  type="button"
                  aria-pressed={!videoMode && !dualMode}
                  disabled={controlsDisabled || switchingLens || Boolean(firstExposure)}
                  onClick={() => {
                    if ((!videoMode && !dualMode) || recorderSession.current || nativeRecordingRef.current || torchExposure.current) return;
                    closeZoomDial();
                    setFpsPopoverOpen(false);
                    setVideoNotice("");
                    if (ratio === "16:9" || ratio === "2.39:1") setRatio("3:4");
                    setDualMode(false);
                    setVideoMode(false);
                    void triggerSelectionHaptic();
                  }}
                >
                  Photo
                </button>
                <button
                  type="button"
                  aria-pressed={videoMode && !dualMode}
                  disabled={controlsDisabled || switchingLens || Boolean(firstExposure)}
                  onClick={() => {
                    if ((videoMode && !dualMode) || recorderSession.current || nativeRecordingRef.current || torchExposure.current) return;
                    closeZoomDial();
                    setFpsPopoverOpen(false);
                    setVideoNotice("");
                    setDualMode(false);
                    setVideoMode(true);
                    void triggerSelectionHaptic();
                  }}
                >
                  {videoMode && !dualMode && <span className="capture-mode-rec-dot" aria-hidden="true" />}
                  Video
                </button>
                {usingNative && multiCamSupported && (
                  <button
                    type="button"
                    aria-pressed={dualMode}
                    disabled={controlsDisabled || switchingLens || Boolean(firstExposure)}
                    onClick={() => {
                      if (dualMode || recorderSession.current || nativeRecordingRef.current || torchExposure.current) return;
                      closeZoomDial();
                      setFpsPopoverOpen(false);
                      setHudExpanded(false);
                      setTonePadOpen(false);
                      setVideoNotice("");
                      setVideoMode(false);
                      setDualMode(true);
                      void triggerSelectionHaptic();
                    }}
                  >
                    {dualMode && <span className="capture-mode-rec-dot" aria-hidden="true" />}
                    Dual
                  </button>
                )}
              </div>
              <div className="capture-actions">
                {(videoMode || dualMode) && (recording || videoPhase === "finishing") ? (
                  <button
                    type="button"
                    className={`liquid-glass capture-side-button capture-rec-pause-btn${recordingPaused ? " is-paused" : ""}`}
                    aria-label={recordingPaused ? "Resume recording" : "Pause recording"}
                    aria-pressed={recordingPaused}
                    disabled={!recording || pauseBusy}
                    onClick={() => void toggleRecordingPause()}
                  >
                    {recordingPaused ? <Play size={18} fill="currentColor" strokeWidth={1.8} aria-hidden="true" /> : <Pause size={18} fill="currentColor" strokeWidth={1.8} aria-hidden="true" />}
                  </button>
                ) : (
                <button
                  type="button"
                  className="liquid-glass capture-side-button capture-roll"
                  data-fresh-video={hasFreshSavedVideo ? "" : undefined}
                  onClick={() => {
                    if (hasFreshSavedVideo && justSavedVideo && onDevelopPhoto) {
                      const id = justSavedVideo.photoId;
                      setJustSavedVideo(undefined);
                      cancelCountdown();
                      onDevelopPhoto(id);
                      return;
                    }
                    setJustSavedVideo(undefined);
                    openGallery();
                  }}
                  disabled={controlsDisabled}
                  aria-label={hasFreshSavedVideo ? "Develop saved video clip" : "Open Roll gallery"}
                >
                  {lastPhoto ? <img src={lastPhoto.previewDataUrl ?? lastPhoto.originalDataUrl} alt="" /> : <Images size={20} strokeWidth={1.6} />}
                  {!showRollVideoDuration && Boolean(lastPhoto?.livePhotoVideoUri || lastPhoto?.livePhotoWebPath) && (
                    <span className="capture-roll-live-badge" aria-hidden="true">LIVE</span>
                  )}
                  {hasFreshSavedVideo && <span className="capture-roll-saved-dot" aria-hidden="true" />}
                  {showRollVideoDuration && (
                    <span className="capture-roll-duration" aria-hidden="true">
                      {formatVideoDuration(rollVideoDurationSec)}
                    </span>
                  )}
                </button>
                )}
                <button
                  type="button"
                  className={`capture-shutter${videoMode || dualMode ? " is-video" : ""}${recording || videoPhase === "finishing" ? " is-recording" : ""}${meteringFlash ? " is-metering" : ""}`}
                  aria-label={shutterLabel}
                  disabled={!recording && (videoBusy || camera === "starting" || switchingLens || retinaFlash)}
                  onPointerDown={(event) => {
                    if (event.button !== 0) return;
                    event.preventDefault();
                    pressShutter();
                  }}
                  onClick={(event) => {
                    if (event.detail === 0) pressShutter();
                  }}
                >
                  <span className="capture-shutter-core" aria-hidden="true" />
                </button>
                {(videoMode || dualMode) && (recording || videoPhase === "finishing") ? (
                  <button
                    type="button"
                    className="capture-side-button capture-instant-photo-btn"
                    aria-label="Take instant photo"
                    disabled={!recording || instantPhotoBusy || rollLocked}
                    onClick={() => void captureInstantPhoto()}
                  >
                    <span className="capture-instant-photo-core" aria-hidden="true" />
                  </button>
                ) : (
                <button
                  type="button"
                  className="liquid-glass capture-side-button capture-flip-button"
                  aria-label={dualMode ? "Swap primary and secondary cameras" : "Flip camera"}
                  title={dualMode ? "Swap front and rear views" : live ? "Flip camera" : "Camera inactive"}
                  disabled={controlsDisabled || !live || switchingLens}
                  onClick={() => {
                    if (dualMode) {
                      setDualSwapped((v) => !v);
                      void triggerSelectionHaptic();
                      return;
                    }
                    cancelCountdown();
                    setLockedPoint(undefined);
                    lastTapFocusRef.current = null;
                    setHasTorch(false);
                    setTorchEnabled(false);
                    setZoom(1);
                    setManualIso(null);
                    setManualShutterSec(null);
                    setManualKelvin(null);
                    setManualTint(0);
                    if (usingNative && live) {
                      void setNativeExposureManual({ auto: true }).catch(() => undefined);
                      void setNativeWhiteBalanceKelvin({ auto: true }).catch(() => undefined);
                    }
                    closeZoomDial();
                    const nextFacing = facing === "environment" ? "user" : "environment";
                    setFacing(nextFacing);
                    void triggerSelectionHaptic();
                    if (usingNative && live) {
                      setFlippingCamera(true);
                      const isFrontNext = nextFacing === "user";
                      const rearUsesHighRes = hasPro || (
                        (effectiveCaptureProfileRef.current !== "natural" || proHighResArmedRef.current)
                        && canUseProCapture
                      );
                      const switchTargetMp: 12 | 24 | 48 = isFrontNext ? 12 : (rearUsesHighRes ? photoResolutionRef.current : 12);
                      void queueNativeCameraOperation(() =>
                        TrouvailleCamera.switchCamera({
                          facing: nextFacing,
                          highResExport: !isFrontNext && Boolean(highResExportRef.current || switchTargetMp > 12),
                          targetMegapixels: switchTargetMp,
                        }),
                      )
                        .then((res) => {
                          setFrontCamera(res.frontCamera);
                          if (!res.frontCamera) {
                            setRearRawAvailable(Boolean(res.rawAvailable || res.proRawAvailable));
                            setRearProRawAvailable(Boolean(res.proRawAvailable));
                            if (typeof res.maxPhotoMegapixels === "number" && res.maxPhotoMegapixels > 0) {
                              setRearMaxPhotoMp(res.maxPhotoMegapixels);
                            }
                          }
                          setConstantColorSupported(Boolean(res.constantColorSupported));
        setAppleLogSupported(Boolean(res.appleLogSupported));
        setLivePhotoSupported(Boolean(res.livePhotoSupported));
                          if (res.width && res.height) setVideoRatio(res.width / res.height);
                          nativePhotoSizeRef.current = {
                            width: res.photoWidth || res.width || 3024,
                            height: res.photoHeight || res.height || 4032,
                          };
                          setSensorRanges({
                            minIso: res.minIso && res.minIso > 0 ? res.minIso : 50,
                            maxIso: res.maxIso && res.maxIso > 0 ? res.maxIso : 3200,
                            minExposureDurationSec:
                              res.minExposureDurationSec && res.minExposureDurationSec > 0
                                ? res.minExposureDurationSec
                                : 1 / 8000,
                            maxExposureDurationSec:
                              res.maxExposureDurationSec && res.maxExposureDurationSec > 0
                                ? res.maxExposureDurationSec
                                : 0.5,
                          });
                          setUltraWideAvailable(res.ultraWideAvailable);
                          setMaxHardwareZoom(Math.max(1, res.maxZoom || MAX_CAMERA_ZOOM));
                          setHasTorch(res.hasTorch);
                          setNativeHasFlash(res.hasFlash);
                          setAppliedLensZoom(1);
                          setZoom(1);
                          setManualFocus(null);
                        })
                        .catch(() => {
                          setCamera("starting");
                          setAttempt((n) => n + 1);
                        })
                        .finally(() => {
                          setFlippingCamera(false);
                        });
                      return;
                    }
                    setCamera("starting");
                  }}
                >
                  <SwitchCamera size={20} strokeWidth={1.65} aria-hidden="true" />
                </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
      {flash && <div className="animate-shutter-flash capture-flash" aria-hidden="true" />}

      {stampSheetOpen && (
        <Suspense fallback={null}>
          <DateStampSheet
          settings={recipe.base === "original" ? { ...cameraDateStamp, dateStamp: originalDateStampEnabled } : cameraDateStamp}
          date={stampDate}
          customDateActive={Boolean(customStampDate)}
          onChange={(changes) => {
            if (recipe.base === "original" && typeof changes.dateStamp === "boolean") {
              setOriginalDateStampEnabled(changes.dateStamp);
              const { dateStamp: _ignored, ...rest } = changes;
              if (Object.keys(rest).length > 0) onChangeDateStamp(rest);
            } else {
              onChangeDateStamp(changes);
            }
          }}
          onDateChange={setCustomStampDate}
          onClose={() => setStampSheetOpen(false)}
        />
        </Suspense>
      )}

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
