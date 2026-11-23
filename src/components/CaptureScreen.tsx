import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Aperture, ArrowUpRight, ImagePlus, Images, LayoutTemplate, RotateCcw, Scan, SlidersHorizontal, Star, SwitchCamera, Trash2, Video, X, Zap, ZapOff } from "lucide-react";
import { Capacitor } from "@capacitor/core";
import type { CameraFramePreset, CameraPreservedSettings, DateStampSettings, FilmRollSession, FilmStockId, RecipeValues, RollPhotoItem, SavedLookPreset, TemplateCategory, WhiteBalancePreset } from "@/types";
import { MAX_CAMERA_ZOOM, MIN_CAMERA_ZOOM, clampCameraZoom, formatZoomFactor, getCaptureCrop, getFrameCaptureCrop } from "@/lib/captureFraming";
import { canUseCameraTorch, setCameraTorch, waitForTorchExposure } from "@/lib/cameraFlash";
import { createDefaultRecipe, FILM_STOCKS, getFilmStock } from "@/lib/filmStocks";
import { DEFAULT_OPTICS_INTENSITY, NEW_OPTICS_INTENSITY, type ActiveFilmOpticCategory, type FilmOpticId } from "@/lib/filmOptics";
import { createLayeredLookRecipe, createLookRecipe, extractLookLayersFromRecipe, getRecipeLookName, selectOpticLayer, updateLookLayers, type CameraLook, type CameraLookLayer } from "@/lib/cameraLooks";
import type { OpticsFrame } from "@/lib/filmOpticsRenderer";
import { DATE_STAMP_COLORS, formatFilmDateStamp, renderFilmFrameToCanvas } from "@/lib/filmEngine";
import { triggerHaptic, triggerSelectionHaptic } from "@/lib/haptics";
import { playFilmAdvance, playShutterSound } from "@/lib/soundEffects";
import { useTranslation } from "@/lib/i18n";
import { RECIPE_SAMPLE_IMAGE } from "@/lib/samplePhotos";
import { getCameraFramePreset, getPosterRatio } from "@/lib/framePresets";
import { CameraFrameCards } from "./CameraFrameCards";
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
  onCaptureFrame: (url: string, recipe: RecipeValues) => (() => void) | void;
  framePreset?: CameraFramePreset;
  capturedForPreset: number;
  capturedSlotPhotos: RollPhotoItem[];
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
const frameCategories: { id: TemplateCategory; label: string }[] = [{ id: "all", label: "All" }, { id: "cinema", label: "Cinema" }, { id: "editorial", label: "Editorial" }, { id: "strip", label: "Strip" }, { id: "archive", label: "Archive" }];
const frameRatios = { "3:4": 3 / 4, "4:5": 4 / 5, "1:1": 1, "9:16": 9 / 16 };
type FrameRatio = "full" | keyof typeof frameRatios;
const aspectChoices: FrameRatio[] = ["full", "3:4", "4:5", "1:1", "9:16"];
const quickZoomStops = [0.5, 1, 2];
const filmPreviews = FILM_STOCKS.map((film) => createDefaultRecipe(film.id, false));
const originalPreview = createLookRecipe("aster-400", { kind: "original" });
type FocusMode = "continuous" | "single-shot";
type Point = { x: number; y: number };
type FocusCapabilities = MediaTrackCapabilities & { focusMode?: string[] };
type OrientationWithPermission = typeof DeviceOrientationEvent & { requestPermission?: () => Promise<PermissionState> };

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

function resolveStageOrSlotCrop(
  source: { width: number; height: number },
  stage: DOMRect,
  frame: DOMRect,
  zoom: number,
  fullFrame: boolean,
  hasHardwareUltraWide: boolean,
  presetId?: string,
  activeSlot?: { x: number; y: number; w: number; h: number },
) {
  if (!presetId || presetId === "cinema") {
    const captureRect = fullFrame
      ? { x: 0, y: 0, width: stage.width, height: stage.height }
      : presetId && activeSlot
        ? {
            x: (frame.left - stage.left) + activeSlot.x * frame.width,
            y: (frame.top - stage.top) + activeSlot.y * frame.height,
            width: activeSlot.w * frame.width,
            height: activeSlot.h * frame.height,
          }
        : {
            x: frame.left - stage.left,
            y: frame.top - stage.top,
            width: frame.width,
            height: frame.height,
          };
    return getCaptureCrop(source, { width: stage.width, height: stage.height }, captureRect, zoom);
  }
  const target = fullFrame
    ? "full"
    : activeSlot
      ? { width: frame.width * activeSlot.w, height: frame.height * activeSlot.h }
      : { width: frame.width, height: frame.height };
  return getFrameCaptureCrop(source, target, zoom, hasHardwareUltraWide);
}

function appendRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function traceRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  appendRoundedRect(ctx, x, y, w, h, r);
}

export function CaptureScreen({
  activeRoll, lastPhoto, resumeCamera, onCameraConnected, onCaptureFrame, onTryStudio, onImportPhoto, onRequestSwitchStock,
  onConfirmSwitchStock, onOpenContactSheet, onOpenRoll, onOpenTemplates,
  framePreset, capturedForPreset, capturedSlotPhotos, onRetakeFrameSlot, onChangeFramePreset, onPreviewFramePreset, looks, onChangeLooks, dualPreset, hasPro = false, onToggleDualPreset, soundEnabled, onToggleSound, hapticsEnabled, onToggleHaptics, showFocalTag, onToggleShowFocalTag, mirrorCamera = false, cameraDateStamp = defaultDateStamp, onChangeDateStamp, onToggleMirror, highResExport, onToggleHighResExport, preserveCameraSettings, onTogglePreserveCameraSettings, savedCameraPrefs, onChangeSavedCameraPrefs, savedLooks, pinnedStocks, onTogglePinStock, onSaveLook, onDeleteSavedLook,
}: CaptureScreenProps) {
  const { t } = useTranslation();
  const initialPrefs = preserveCameraSettings ? savedCameraPrefs : undefined;
  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const viewfinder = useRef<HTMLCanvasElement>(null);
  const rawViewfinder = useRef<{ canvas: HTMLCanvasElement; frame: OpticsFrame }>(undefined);
  const importInput = useRef<HTMLInputElement>(null);
  const selectedStock = useRef<HTMLButtonElement>(null);
  const restorePanelFocus = useRef<CapturePanel>(undefined);
  const flashTimer = useRef<number>(undefined);
  const torchExposure = useRef<AbortController>(undefined);
  const shutterTimer = useRef<number>(undefined);
  const zoomDialTimer = useRef<number>(undefined);
  const videoNoticeTimer = useRef<number>(undefined);
  const zoomDialRef = useRef<HTMLDivElement>(null);
  const changingLock = useRef(false);
  const lastSavedPrefsJson = useRef<string>(undefined);
  const defaultHwZoomRef = useRef<number>(1);
  const hwZoomAppliedRef = useRef<boolean>(false);
  const [wantsCamera, setWantsCamera] = useState(() => resumeCamera || Capacitor.isNativePlatform());
  const [camera, setCamera] = useState<CameraStatus>(() => wantsCamera ? "starting" : "studio");
  const [attempt, setAttempt] = useState(0);
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [frontCamera, setFrontCamera] = useState(false);
  const [ratio, setRatio] = useState<FrameRatio>(() => initialPrefs?.ratio ?? "3:4");
  const [videoRatio, setVideoRatio] = useState(3 / 4);
  const [sampleRatio, setSampleRatio] = useState(2 / 3);
  const [effectiveZoom, setZoom] = useState(1);
  const [zoomDialOpen, setZoomDialOpen] = useState(false);
  const [hwZoomRange, setHwZoomRange] = useState<{ min: number; max: number; base: number }>();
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
  const [lookSavedNotice, setLookSavedNotice] = useState(false);
  const [videoNotice, setVideoNotice] = useState(false);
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
  const canLockFocus = live && focusModes.includes("continuous") && focusModes.includes("single-shot");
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
      opticsSeed,
      engineVersion: lookVersion,
      dateStamp,
      dateStyle,
      dateColor,
      datePosition,
    };
  }, [stockId, dateStamp, dateStyle, dateColor, datePosition, opticsSeed, lookVersion, lightOffset, grainOverride, fadeOverride, halationOverride, bloomOverride, tempOverride, tintOverride, contrastOverride, vignetteOverride]);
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
  const activeSlotIndex = preset ? Math.min(capturedSlotPhotos.length, Math.max(0, preset.slots.length - 1)) : 0;
  const activeSlot = preset?.slots[activeSlotIndex];
  const fullFrame = !preset && ratio === "full";
  const sourceRatio = live ? videoRatio : sampleRatio;
  const captureRatio = preset ? getPosterRatio(preset.aspect) : (ratio === "full" ? sourceRatio : frameRatios[ratio]);
  const controlsDisabled = camera === "starting" || remaining > 0 || flash || lighting;
  const flashAvailable = !live || hasTorch;
  const flashArmed = flashAvailable && flashEnabled;
  const hasHardwareUltraWide = live && Boolean(hwZoomRange && hwZoomRange.min <= hwZoomRange.base * 0.65);
  const stampDate = new Date().toISOString();
  const stampPalette = DATE_STAMP_COLORS[dateColor ?? "white"] ?? DATE_STAMP_COLORS.white;

  const applyZoom = (value: number) => {
    const next = clampCameraZoom(value);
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

  useEffect(() => {
    if (presetCategory === "saved" && savedLooks.length === 0) setPresetCategory("film");
  }, [presetCategory, savedLooks.length]);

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
    };
    const serialized = JSON.stringify(nextPrefs);
    if (serialized === lastSavedPrefsJson.current) return;
    lastSavedPrefsJson.current = serialized;
    onChangeSavedCameraPrefs(nextPrefs);
  }, [preserveCameraSettings, ratio, guide, levelEnabled, showFocalTag, delay, wbPreset, tempOverride, tintOverride, doubleExposure, onChangeSavedCameraPrefs]);

  useEffect(() => {
    if (!wantsCamera) return;
    let cancelled = false;
    let stream: MediaStream | undefined;
    let torchRecheckTimer: number | undefined;
    const video = videoRef.current;

    async function connect() {
      try {
        if (!navigator.mediaDevices?.getUserMedia || !video) throw new Error("Camera unavailable");
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: facing, width: { ideal: 1080 }, height: { ideal: 1440 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        video.srcObject = stream;
        await video.play();
        if (cancelled) return;
        updateVideoRatio(video);
        const [track] = stream.getVideoTracks();
        const isFront = (track?.getSettings().facingMode ?? facing) === "user";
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
          const initialHwZoom = (track.getSettings() as MediaTrackSettings & { zoom?: number }).zoom;
          const baseZoom = typeof initialHwZoom === "number" && Number.isFinite(initialHwZoom) && initialHwZoom > 0 ? initialHwZoom : 1;
          defaultHwZoomRef.current = baseZoom;
          hwZoomAppliedRef.current = false;
          try {
            const zoomCap = (track.getCapabilities() as MediaTrackCapabilities & { zoom?: { min?: number; max?: number } }).zoom;
            if (zoomCap && typeof zoomCap.max === "number" && zoomCap.max > (zoomCap.min ?? 1)) {
              setHwZoomRange({ min: zoomCap.min ?? 1, max: zoomCap.max, base: baseZoom });
            } else {
              setHwZoomRange(undefined);
            }
          } catch {
            setHwZoomRange(undefined);
          }
          track.onended = () => {
            if (cancelled) return;
            torchExposure.current?.abort();
            setLockedPoint(undefined);
            setHwZoomRange(undefined);
            hwZoomAppliedRef.current = false;
            setCamera("unavailable");
          };
        } else {
          defaultHwZoomRef.current = 1;
          hwZoomAppliedRef.current = false;
          setHwZoomRange(undefined);
        }
        // Always open on native uncropped 1x wide lens like iPhone Camera.
        setZoom(1);
        setCamera("live");
        onCameraConnected(true);
      } catch (error) {
        stream?.getTracks().forEach((track) => track.stop());
        if (!cancelled) {
          hwZoomAppliedRef.current = false;
          setHwZoomRange(undefined);
          setCamera(error instanceof DOMException && error.name === "NotAllowedError" ? "denied" : "unavailable");
        }
      }
    }

    queueMicrotask(() => { if (!cancelled) void connect(); });
    return () => {
      cancelled = true;
      window.clearTimeout(torchRecheckTimer);
      stream?.getTracks().forEach((track) => track.stop());
      if (video) video.srcObject = null;
    };
  }, [wantsCamera, attempt, facing, onCameraConnected]);

  useEffect(() => {
    if (!hasHardwareUltraWide || !hwZoomRange) return;
    // Never force zoom constraints automatically on startup when at default 1x lens.
    if (effectiveZoom >= 1 && !hwZoomAppliedRef.current) return;
    const track = (videoRef.current?.srcObject as MediaStream | null | undefined)?.getVideoTracks()[0];
    if (!track || track.readyState !== "live") return;
    const requestingWide = effectiveZoom < 1;
    const targetHwZoom = requestingWide
      ? Math.max(hwZoomRange.min, Math.min(hwZoomRange.base, hwZoomRange.base * effectiveZoom))
      : hwZoomRange.base;
    const appliedZoom = (track.getSettings() as MediaTrackSettings & { zoom?: number }).zoom;
    if (appliedZoom !== undefined && Math.abs(appliedZoom - targetHwZoom) < 0.05) {
      hwZoomAppliedRef.current = requestingWide;
      return;
    }
    let cancelled = false;
    void track.applyConstraints({ advanced: [{ zoom: targetHwZoom } as MediaTrackConstraintSet] }).then(() => {
      if (cancelled) return;
      const actual = (track.getSettings() as MediaTrackSettings & { zoom?: number }).zoom;
      if (typeof actual !== "number" || Math.abs(actual - targetHwZoom) > 0.15) {
        hwZoomAppliedRef.current = false;
        setHwZoomRange(undefined);
      } else {
        hwZoomAppliedRef.current = requestingWide;
      }
    }).catch(() => {
      if (!cancelled) {
        hwZoomAppliedRef.current = false;
        setHwZoomRange(undefined);
      }
    });
    return () => { cancelled = true; };
  }, [hasHardwareUltraWide, hwZoomRange, effectiveZoom]);

  useEffect(() => {
    const video = videoRef.current;
    const canvas = viewfinder.current;
    const stage = stageRef.current;
    const captureFrame = frameRef.current;
    if (!canvas || !stage || !captureFrame || (!live && !studio)) return;

    const raw = document.createElement("canvas");
    const ctx = raw.getContext("2d");
    const graded = document.createElement("canvas");
    if (!ctx) return;

    const sample = studio ? new Image() : undefined;
    let width = 0;
    let height = 0;
    let frameRect: OpticsFrame | undefined;
    let frame = 0;
    let last = -Infinity;
    let lastVideoTime = -1;
    let useVideoFrames = Boolean(video && typeof video.requestVideoFrameCallback === "function");
    let frameTimeout: number | undefined;

    function draw() {
      if (!canvas || !ctx || !width || !height) return;
      const source = live ? video : sample;
      if (!source) return;
      const srcW = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
      const srcH = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
      if (!srcW || !srcH || (source instanceof HTMLVideoElement && source.readyState < 2)) return;

      const targetWidth = Math.min(420, width);
      const targetHeight = Math.max(2, Math.round(targetWidth * height / width));
      if (canvas.width !== targetWidth) canvas.width = targetWidth;
      if (canvas.height !== targetHeight) canvas.height = targetHeight;

      const seed = live && recipe.engineVersion >= 2 ? Math.floor(performance.now() / 100) : undefined;

      if (fullFrame) {
        const fullTarget = { x: 0, y: 0, width: targetWidth, height: targetHeight };
        const frameCrop = getCaptureCrop({ width: srcW, height: srcH }, { width: targetWidth, height: targetHeight }, fullTarget, effectiveZoom);
        if (raw.width !== targetWidth) raw.width = targetWidth;
        if (raw.height !== targetHeight) raw.height = targetHeight;
        ctx.save();
        ctx.clearRect(0, 0, targetWidth, targetHeight);
        if (mirrorPreview) {
          ctx.translate(targetWidth, 0);
          ctx.scale(-1, 1);
        }
        ctx.drawImage(
          source,
          frameCrop.x,
          frameCrop.y,
          frameCrop.width,
          frameCrop.height,
          0,
          0,
          targetWidth,
          targetHeight,
        );
        ctx.restore();
        rawViewfinder.current = { canvas: raw, frame: fullTarget };
        const opticsFrame = recipe.optics ? fullTarget : undefined;
        renderFilmFrameToCanvas(canvas, raw, recipe, { targetWidth, targetHeight, opticsFrame, seed });
        return;
      }

      const baseFrame = frameRect && frameRect.width > 0 && frameRect.height > 0
        ? frameRect
        : { x: 0, y: 0, width: targetWidth, height: targetHeight };
      const slotRect = preset && activeSlot
        ? {
            x: baseFrame.x + activeSlot.x * baseFrame.width,
            y: baseFrame.y + activeSlot.y * baseFrame.height,
            width: Math.max(2, activeSlot.w * baseFrame.width),
            height: Math.max(2, activeSlot.h * baseFrame.height),
          }
        : baseFrame;

      const showOutsideSensor = !preset || preset.id === "cinema";
      const vctx = canvas.getContext("2d");
      if (!vctx) return;
      const pxScale = targetWidth / width;

      if (showOutsideSensor) {
        const stageCrop = getCaptureCrop(
          { width: srcW, height: srcH },
          { width: targetWidth, height: targetHeight },
          { x: 0, y: 0, width: targetWidth, height: targetHeight },
          effectiveZoom,
        );
        if (raw.width !== targetWidth) raw.width = targetWidth;
        if (raw.height !== targetHeight) raw.height = targetHeight;

        ctx.save();
        ctx.clearRect(0, 0, targetWidth, targetHeight);
        if (mirrorPreview) {
          ctx.translate(targetWidth, 0);
          ctx.scale(-1, 1);
        }
        ctx.drawImage(
          source,
          stageCrop.x,
          stageCrop.y,
          stageCrop.width,
          stageCrop.height,
          0,
          0,
          targetWidth,
          targetHeight,
        );
        ctx.restore();

        rawViewfinder.current = { canvas: raw, frame: slotRect };
        const opticsFrame = recipe.optics ? slotRect : undefined;
        renderFilmFrameToCanvas(graded, raw, recipe, { targetWidth, targetHeight, opticsFrame, seed });

        const frameRadius = Math.round((preset ? 16 : 20) * pxScale);
        vctx.save();
        // Full-bleed crisp graded image edge-to-edge (no black bars, no blur/glassing)
        vctx.drawImage(graded, 0, 0, targetWidth, targetHeight);

        // Clean translucent dark scrim outside the rounded framing box
        vctx.save();
        vctx.beginPath();
        vctx.rect(0, 0, targetWidth, targetHeight);
        appendRoundedRect(vctx, baseFrame.x, baseFrame.y, baseFrame.width, baseFrame.height, frameRadius);
        vctx.clip("evenodd");
        vctx.fillStyle = "rgba(10, 11, 14, 0.54)";
        vctx.fillRect(0, 0, targetWidth, targetHeight);
        vctx.restore();

        if (preset) {
          // Cinema 2.39:1 subtle dark trim inside baseFrame with exact sub-pixel aligned inner still
          traceRoundedRect(vctx, baseFrame.x, baseFrame.y, baseFrame.width, baseFrame.height, frameRadius);
          vctx.clip();
          vctx.fillStyle = preset.previewBg;
          vctx.fillRect(baseFrame.x, baseFrame.y, baseFrame.width, baseFrame.height);
          const slotRadius = Math.round((activeSlot?.radius ?? 0) * baseFrame.width);
          traceRoundedRect(vctx, slotRect.x, slotRect.y, slotRect.width, slotRect.height, slotRadius);
          vctx.clip();
          vctx.drawImage(graded, 0, 0, targetWidth, targetHeight);
        }
        vctx.restore();
        return;
      }

      const frameCrop = getFrameCaptureCrop({ width: srcW, height: srcH }, slotRect, effectiveZoom, hasHardwareUltraWide);

      const slotW = Math.max(2, Math.round(slotRect.width));
      const slotH = Math.max(2, Math.round(slotRect.height));
      if (raw.width !== slotW) raw.width = slotW;
      if (raw.height !== slotH) raw.height = slotH;

      ctx.save();
      ctx.clearRect(0, 0, slotW, slotH);
      if (mirrorPreview) {
        ctx.translate(slotW, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(
        source,
        frameCrop.x,
        frameCrop.y,
        frameCrop.width,
        frameCrop.height,
        0,
        0,
        slotW,
        slotH,
      );
      ctx.restore();

      rawViewfinder.current = { canvas: raw, frame: { x: 0, y: 0, width: slotW, height: slotH } };
      const opticsFrame = recipe.optics ? { x: 0, y: 0, width: slotW, height: slotH } : undefined;
      renderFilmFrameToCanvas(graded, raw, recipe, { targetWidth: slotW, targetHeight: slotH, opticsFrame, seed });

      vctx.save();
      // Calm, clean dark matte surround without upscaled pixelated background blocks
      vctx.fillStyle = "#131417";
      vctx.fillRect(0, 0, targetWidth, targetHeight);

      traceRoundedRect(vctx, baseFrame.x, baseFrame.y, baseFrame.width, baseFrame.height, Math.round(16 * pxScale));
      vctx.clip();

      if (preset.id === "glass-mount" || preset.id === "polaroid-float" || preset.id === "viewfinder") {
        const g = vctx.createRadialGradient(
          baseFrame.x + baseFrame.width * 0.5,
          baseFrame.y + baseFrame.height * 0.45,
          baseFrame.width * 0.1,
          baseFrame.x + baseFrame.width * 0.5,
          baseFrame.y + baseFrame.height * 0.45,
          baseFrame.height * 0.72,
        );
        if (preset.id === "glass-mount") {
          g.addColorStop(0, "#2c313b");
          g.addColorStop(1, "#14161b");
        } else if (preset.id === "polaroid-float") {
          g.addColorStop(0, "#38342e");
          g.addColorStop(1, "#111215");
        } else {
          g.addColorStop(0, "#1c1f1e");
          g.addColorStop(1, "#0d0f0e");
        }
        vctx.fillStyle = g;
      } else {
        vctx.fillStyle = preset.previewBg;
      }
      vctx.fillRect(baseFrame.x, baseFrame.y, baseFrame.width, baseFrame.height);

      if (preset.id === "contact-strip") {
        vctx.fillStyle = "#0e0e0f";
        vctx.fillRect(baseFrame.x + baseFrame.width * 0.25, baseFrame.y, baseFrame.width * 0.5, baseFrame.height);
      } else if (preset.id === "polaroid-float") {
        vctx.save();
        vctx.fillStyle = "#ffffff";
        vctx.shadowColor = "rgba(0,0,0,0.45)";
        vctx.shadowBlur = Math.round(16 * pxScale);
        vctx.shadowOffsetY = Math.round(6 * pxScale);
        vctx.fillRect(
          baseFrame.x + baseFrame.width * 0.159,
          baseFrame.y + baseFrame.height * 0.254,
          baseFrame.width * 0.681,
          baseFrame.height * 0.474,
        );
        vctx.restore();
      } else if (preset.id === "glass-mount") {
        const sx = baseFrame.x + baseFrame.width * 0.07;
        const sy = baseFrame.y + baseFrame.height * 0.071;
        const sw = baseFrame.width * 0.86;
        const sh = baseFrame.height * 0.858;
        traceRoundedRect(vctx, sx, sy, sw, sh, Math.round(baseFrame.width * 0.032));
        vctx.fillStyle = "rgba(255, 255, 255, 0.10)";
        vctx.fill();
        vctx.strokeStyle = "rgba(255, 255, 255, 0.34)";
        vctx.lineWidth = Math.max(1, pxScale);
        vctx.stroke();
      }

      const slotRadius = Math.round((activeSlot?.radius ?? 0) * baseFrame.width);
      traceRoundedRect(vctx, slotRect.x, slotRect.y, slotRect.width, slotRect.height, slotRadius);
      vctx.clip();
      vctx.drawImage(graded, slotRect.x, slotRect.y, slotRect.width, slotRect.height);
      vctx.restore();
    }

    const measure = () => {
      width = stage.clientWidth;
      height = stage.clientHeight;
      if (!width || !height) return;
      const stageBounds = stage.getBoundingClientRect();
      const frameBounds = captureFrame.getBoundingClientRect();
      const scale = Math.min(420, width) / width;
      frameRect = {
        x: (frameBounds.left - stageBounds.left) * scale,
        y: (frameBounds.top - stageBounds.top) * scale,
        width: frameBounds.width * scale,
        height: frameBounds.height * scale,
      };
    };
    const observer = new ResizeObserver(() => {
      measure();
      if ((studio && sample?.complete) || live) draw();
    });
    observer.observe(stage);
    observer.observe(captureFrame);
    measure();

    if (sample) {
      sample.onload = draw;
      sample.src = RECIPE_SAMPLE_IMAGE;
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
        // Keep the renderer at up to ~30 fps. The tolerance avoids skipping
        // half of a 30 fps feed due to variations in frame delivery.
        if (document.hidden || now - last < (1000 / 30) - 2) return;
        if (!useVideoFrames && video?.currentTime === lastVideoTime) return;
        last = now;
        lastVideoTime = video?.currentTime ?? -1;
        draw();
      }
      draw();
      schedule();
    }

    return () => {
      observer.disconnect();
      window.clearTimeout(frameTimeout);
      if (useVideoFrames) video?.cancelVideoFrameCallback(frame);
      else cancelAnimationFrame(frame);
      if (sample) sample.onload = null;
    };
  }, [live, studio, recipe, effectiveZoom, mirrorPreview, hasHardwareUltraWide, fullFrame, preset, activeSlot, activeSlotIndex]);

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
    const cancelWhenHidden = () => {
      if (!document.hidden) return;
      cancelCountdown();
      torchExposure.current?.abort();
    };
    document.addEventListener("visibilitychange", cancelWhenHidden);
    return () => {
      document.removeEventListener("visibilitychange", cancelWhenHidden);
      window.clearInterval(shutterTimer.current);
      window.clearTimeout(flashTimer.current);
      window.clearTimeout(zoomDialTimer.current);
      window.clearTimeout(videoNoticeTimer.current);
      torchExposure.current?.abort();
    };
  }, [cancelCountdown]);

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
    }
    selectLook({ kind: "stock" }, { keepIfSameStock: switchingStock });
  };

  const takePhoto = () => {
    const video = videoRef.current;
    const stage = stageRef.current?.getBoundingClientRect();
    const frame = frameRef.current?.getBoundingClientRect();
    if (!live || full || !video || video.readyState < 2 || !video.videoWidth || !video.videoHeight
      || !stage?.width || !stage.height || !frame?.width || !frame.height) return;

    const crop = resolveStageOrSlotCrop(
      { width: video.videoWidth, height: video.videoHeight },
      stage,
      frame,
      effectiveZoom,
      fullFrame,
      hasHardwareUltraWide,
      preset?.id,
      activeSlot,
    );
    const photo = document.createElement("canvas");
    photo.width = highResExport ? Math.max(1, Math.floor(crop.width)) : 900;
    photo.height = highResExport ? Math.max(1, Math.floor(crop.height)) : Math.max(1, Math.round(photo.width * crop.height / crop.width));
    const ctx = photo.getContext("2d");
    if (!ctx) return;
    ctx.save();
    if (mirrorCapture) {
      ctx.translate(photo.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, crop.x, crop.y, crop.width, crop.height, 0, 0, photo.width, photo.height);
    ctx.restore();
    playShutterSound();
    if (doubleExposure) {
      const currentData = photo.toDataURL("image/jpeg", highResExport ? 0.92 : 0.85);
      if (!firstExposure) {
        setFirstExposure(currentData);
        void triggerHaptic("light");
        window.clearTimeout(flashTimer.current);
        setFlash(true);
        flashTimer.current = window.setTimeout(() => setFlash(false), 180);
        return;
      }
      // Blend shot 1 + shot 2 optically via film-additive screen compositing
      const baseImg = new Image();
      baseImg.onload = () => {
        const blend = document.createElement("canvas");
        blend.width = photo.width;
        blend.height = photo.height;
        const bctx = blend.getContext("2d");
        if (!bctx) return;
        bctx.drawImage(baseImg, 0, 0, blend.width, blend.height);
        bctx.globalCompositeOperation = doubleBlend;
        bctx.globalAlpha = doubleOpacity;
        bctx.drawImage(photo, 0, 0, blend.width, blend.height);
        setFirstExposure(undefined);
        const openComp = onCaptureFrame(blend.toDataURL("image/jpeg", 0.84), recipe);
        setOpticsSeed((seed) => (seed + 1) >>> 0);
        void triggerHaptic("heavy");
        window.clearTimeout(flashTimer.current);
        setFlash(true);
        flashTimer.current = window.setTimeout(() => {
          setFlash(false);
          openComp?.();
        }, 240);
      };
      baseImg.src = firstExposure;
      return;
    }
    const openComposition = onCaptureFrame(photo.toDataURL("image/jpeg", highResExport ? 0.92 : 0.82), recipe);
    setOpticsSeed((seed) => (seed + 1) >>> 0);
    void triggerHaptic("heavy");
    window.clearTimeout(flashTimer.current);
    setFlash(true);
    flashTimer.current = window.setTimeout(() => {
      setFlash(false);
      openComposition?.();
    }, 240);
  };

  const fireShutter = async () => {
    if (torchExposure.current) return;
    if (!flashEnabled || !hasTorch) {
      takePhoto();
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
        await setCameraTorch(track, true);
        torchLit = true;
      } catch {
        if (!exposure.signal.aborted && track.readyState === "live") {
          await new Promise((resolve) => window.setTimeout(resolve, 60));
          try {
            await setCameraTorch(track, true);
            torchLit = true;
          } catch {
            if (!canUseCameraTorch(track)) setHasTorch(false);
          }
        }
      }
      if (torchLit) {
        await waitForTorchExposure(exposure.signal, video);
      }
      if (!exposure.signal.aborted && video.srcObject === stream && track.readyState === "live") takePhoto();
    } finally {
      try {
        if (torchLit && track.readyState === "live") {
          await setCameraTorch(track, false);
        }
      } catch {
        // Stopping the stream releases the torch if the device rejects the off constraint.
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
    const video = videoRef.current;
    const stream = video?.srcObject as MediaStream | null | undefined;
    const track = stream?.getVideoTracks()[0];
    const stage = stageRef.current?.getBoundingClientRect();
    const frame = frameRef.current?.getBoundingClientRect();
    if (!live || !video?.videoWidth || !video.videoHeight || !track || track.readyState !== "live"
      || !stage?.width || !stage.height || !frame?.width || !frame.height) return false;

    const mode = requestedMode ?? (focusModes.includes("continuous") ? "continuous" : focusModes[0]);
    if (!mode || (!requestedMode && (lockedPoint || changingLock.current))) return false;

    try {
      const source = { width: video.videoWidth, height: video.videoHeight };
      const crop = resolveStageOrSlotCrop(
        source,
        stage,
        frame,
        effectiveZoom,
        fullFrame,
        hasHardwareUltraWide,
        preset?.id,
        activeSlot,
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

  const pressShutter = () => {
    closeZoomDial();
    if (flash || torchExposure.current) return;
    if (shutterTimer.current !== undefined) return cancelCountdown();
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
        {studio && <img className="capture-photo opacity-0 pointer-events-none" src={RECIPE_SAMPLE_IMAGE} alt="" fetchPriority="high"
          onLoad={({ currentTarget }) => setSampleRatio(currentTarget.naturalWidth / currentTarget.naturalHeight)} />}
        <canvas ref={viewfinder} className="capture-preview" aria-label={live ? "Live viewfinder" : "Studio preview"} />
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
                <>
                  <img
                    src={firstExposure}
                    alt=""
                    className="capture-double-ghost"
                    style={{ opacity: doubleOpacity * 0.62, mixBlendMode: doubleBlend, scale: mirrorPreview && !mirrorCapture ? "-1 1" : undefined }}
                    aria-hidden="true"
                  />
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
                </>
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
              className="capture-video-trigger"
              aria-label="Video mode (coming soon)"
              title="Video mode (coming soon)"
              disabled={controlsDisabled}
              onClick={() => {
                // TODO: Implement film video recording mode
                void triggerSelectionHaptic();
                window.clearTimeout(videoNoticeTimer.current);
                setVideoNotice(true);
                videoNoticeTimer.current = window.setTimeout(() => setVideoNotice(false), 1800);
              }}
            >
              <Video size={18} strokeWidth={1.7} aria-hidden="true" />
            </button>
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
              type="button" className="capture-flash-trigger"
              aria-label="Flash" aria-pressed={flashArmed}
              title={flashAvailable ? undefined : "Flash unavailable on this camera"}
              disabled={controlsDisabled || !flashAvailable}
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
              aria-label="Camera settings" aria-expanded={panel === "settings"} disabled={controlsDisabled}
              onClick={() => { closeZoomDial(); setPanel("settings"); }}
            >
              <SlidersHorizontal size={18} strokeWidth={1.7} aria-hidden="true" />
            </button>
          </div>
          {camera === "starting" && (
            <p className="capture-source" role="status">Opening camera…</p>
          )}
        </header>

        {videoNotice && <p className="capture-hud-toast liquid-glass" role="status">Video · Coming soon</p>}
        {lookSavedNotice && <p className="capture-hud-toast liquid-glass" role="status">Saved to your looks</p>}
        {remaining > 0 && <output className="capture-countdown" aria-label="Shutter countdown">{remaining}</output>}
        {panel && <button type="button" className="capture-dismiss-panel" aria-label="Close camera panel" onClick={closePanel} />}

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
                      if (choice === "full") setZoom(1);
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
                        {capturedSlotPhotos.map((slotPhoto, index) => (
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
                            <img src={slotPhoto.originalDataUrl} alt="" />
                            <span className="capture-frame-slot-index">{String(index + 1).padStart(2, "0")}</span>
                            <span className="capture-frame-slot-remove" aria-hidden="true"><X size={11} /></span>
                          </button>
                        ))}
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
                  {presetCategories.filter(({ id }) => id !== "saved" || savedLooks.length > 0).map(({ id, label }) => {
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
                              : false;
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
                      <FilmCanvas sourceUrl={(live && opticPreviewUrl) || RECIPE_SAMPLE_IMAGE} recipe={originalPreview} targetWidth={126} targetHeight={160} />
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
                            <FilmCanvas sourceUrl={(live && opticPreviewUrl) || RECIPE_SAMPLE_IMAGE} recipe={filmPreviews[idx]} targetWidth={126} targetHeight={160} />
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
                <FilmMoodPicker source={(live && opticPreviewUrl) || RECIPE_SAMPLE_IMAGE} stock={stockId} selected={activeMoodId}
                  original={isOriginalLook}
                  layerBadge={getLayerBadge((item) => item.kind === "mood")}
                  onSelect={(id) => selectLook(id ? { kind: "mood", id } : { kind: "original" })} />
              ) : presetCategory === "tone" ? (
                <FilmTonePicker source={(live && opticPreviewUrl) || RECIPE_SAMPLE_IMAGE} stock={stockId} selected={activeToneId}
                  original={isOriginalLook}
                  layerBadge={getLayerBadge((item) => item.kind === "tone")}
                  onSelect={(id) => selectLook(id ? { kind: "tone", id } : { kind: "original" })} />
              ) : presetCategory === "saved" ? (
                <div className="capture-film-picker capture-stock-strip" role="group" aria-label="Saved custom looks">
                  {savedLooks.map((item) => (
                    <div key={item.id} className="capture-saved-card">
                      <button type="button" onClick={() => applySavedLook(item)}>
                        <span className="capture-film-thumbnail">
                          <FilmCanvas sourceUrl={(live && opticPreviewUrl) || RECIPE_SAMPLE_IMAGE} recipe={item.recipe} targetWidth={126} targetHeight={160} />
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
                        aria-valuetext={formatZoomFactor(effectiveZoom, true)} min={MIN_CAMERA_ZOOM} max={MAX_CAMERA_ZOOM} step={0.1}
                        value={effectiveZoom} onChange={(event) => { applyZoom(Number(event.target.value)); scheduleZoomClose(); }}
                        onPointerDown={() => window.clearTimeout(zoomDialTimer.current)}
                        onPointerUp={scheduleZoomClose} onPointerCancel={scheduleZoomClose} onBlur={scheduleZoomClose} />
                    </div>
                  )}

                  <div className="liquid-glass capture-zoom-ring" role="group" aria-label="Camera zoom">
                    {quickZoomStops.map((stop) => {
                      const active = stop === (effectiveZoom < 0.85 ? 0.5 : effectiveZoom < 1.75 ? 1 : 2);
                      const label = formatZoomFactor(active ? effectiveZoom : stop, active);
                      const isSoftwareWide = stop === MIN_CAMERA_ZOOM && !hasHardwareUltraWide;
                      return <button key={stop} type="button" className="capture-zoom-stop" aria-pressed={active}
                        aria-expanded={active ? zoomDialOpen : undefined} disabled={controlsDisabled}
                        aria-label={`Zoom ${label}${isSoftwareWide ? ", wide crop" : ""}${active ? ", fine control" : ""}`}
                        title={isSoftwareWide ? "Widest available crop" : undefined}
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
                  {lastPhoto ? <img src={lastPhoto.originalDataUrl} alt="" /> : <Images size={20} strokeWidth={1.6} />}
                </button>
                <button type="button" className="capture-shutter" aria-label={shutterLabel} disabled={camera === "starting" || flash || lighting} onClick={pressShutter}>
                  <span />
                </button>
                <button
                  ref={(element) => focusTrigger("frame", element)}
                  type="button"
                  className="liquid-glass capture-side-button capture-frame-trigger"
                  data-active={Boolean(preset) || undefined}
                  aria-label="Framing and templates"
                  aria-expanded={false}
                  disabled={controlsDisabled}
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
