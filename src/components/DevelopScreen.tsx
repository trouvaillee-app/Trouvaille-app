import { useEffect, useMemo, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import { Aperture, CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, CircleDot, ClipboardPaste, Columns2, Contrast, Copy, Crop, Download, Droplet, Focus, Layers2, Maximize2, Minimize2, Palette, Pause, Play, QrCode, Redo2, RotateCcw, Share2, SlidersHorizontal, Sparkles, Sun, SunDim, Thermometer, Undo2, Upload, Volume2, VolumeX, X } from "lucide-react";
import type { ExportFormat, FilmMoodId, FilmStockId, FilmToneId, HslBandId, RecipeCrop, RecipeValues, RollPhotoItem, SavedLookPreset, VideoMediaMeta } from "@/types";
import { cloneColorGrade, hasActiveCurve, hasActiveHsl, hasActiveSplitTone, HSL_BANDS, SPLIT_TONE_SWATCHES } from "@/lib/colorGrade";
import { createDefaultRecipe, FILM_STOCKS, getFilmStock, getStocksForTab } from "@/lib/filmStocks";
import { ACTIVE_FINISHING_WASHES, getFilmMood } from "@/lib/filmMoods";
import { analyzeAutoTone } from "@/lib/autoTone";
import {
  createLayeredLookRecipe,
  createLookRecipe,
  extractLookLayersFromRecipe,
  getRecipeLookName,
  selectOpticLayer,
  updateLookLayers,
  type CameraLook,
} from "@/lib/cameraLooks";
import {
  bakeNativeExportPayload,
  bakeNativePreviewLook,
  canUseNativePhotoExport,
  formatFilmDateStamp,
  getEffectiveCropDimensions,
  getFilmCropRatio,
  hasNonNeutralDepthBokeh,
  hasNonNeutralRawDevelop,
  isFullCropRect,
  loadExportSourceImage,
  loadSubjectMaskImage,
  renderFilmFrameToCanvas,
  renderPhotoForExport,
  resolveRawFallbackExportUrl,
} from "@/lib/filmEngine";
import { isNativeIosCameraSupported, renderOpticalDepthPreview, renderRawDevelop, saveRawToLibrary, TrouvailleCamera } from "@/lib/nativeCamera";
import { exportBeforeAfterWipeVideo } from "@/lib/beforeAfterExport";
import { getPhotoMasterFileUri } from "@/lib/rollStorage";
import { FREE_PHOTO_MAX_EDGE, type ProPaywallContext } from "@/lib/proCatalog";
import type { ExportAccessDecision, FeatureQuotaDecision } from "@/lib/exportQuota";
import { extensionForImageDataUrl, saveImageToGallery, saveVideoToLibrary } from "@/lib/saveToGallery";
import { recordDeliberateSaveAndMaybePromptReview } from "@/lib/reviewPrompt";
import { captureAudioStreamFromVideo, getSupportedVideoMimeTypes, recommendedVideoBitrate, VIDEO_RECORDING_BITRATE_BPS } from "@/lib/cameraRecording";
import { compositeVideoFrame, formatVideoDuration, videoRaster } from "@/lib/videoExposure";
import { resolveVideoPlaybackUrl } from "@/lib/videoStorage";
import { appendFrame, beginExport, cancelExport, exportGradedVideoNative, finishExport, isNativeSinglePassVideoExportAvailable, isNativeVideoExportAvailable } from "@/lib/nativeVideoExport";
import { encodeLut33ToBase64, parseCubeLutFile } from "@/lib/cubeLutParser";
import { DEFAULT_OPTICS_INTENSITY, FILM_OPTIC_GROUPS, getOpticDefaultIntensity, getOpticsSeed, type ActiveFilmOpticCategory, type FilmOpticId } from "@/lib/filmOptics";
import { triggerMechanicalDetent, triggerSelectionHaptic, triggerSuccessHaptic } from "@/lib/haptics";
import { playDialTick } from "@/lib/soundEffects";
import { FilmCanvas } from "./FilmCanvas";
import { FilmVideoCanvas, type FilmVideoCanvasHandle } from "./FilmVideoCanvas";
import { OpticPresetPicker } from "./OpticPresetPicker";
import { GlassSheet } from "./GlassSheet";
import { DateStampSheet } from "./DateStampControls";
import { InteractiveCropStage } from "./InteractiveCropStage";
import { RecipeCardSheet } from "./RecipeCardSheet";
import { TopNotificationPill } from "./TopNotificationPill";
import "./DevelopSpatial.css";

const toolGroups = ["Light", "Color", "Effects", "Depth", "RAW"] as const;
type ToolGroup = (typeof toolGroups)[number];

const DEPTH_APERTURE_PRESETS = [
  { label: "Off", value: 16 },
  { label: "f/5.6", value: 5.6 },
  { label: "f/2.8", value: 2.8 },
  { label: "f/1.8", value: 1.8 },
  { label: "f/1.4", value: 1.4 },
] as const;

function apertureFromSlider(pct: number): number {
  const clamped = Math.max(0, Math.min(100, pct));
  if (clamped <= 0) return 16;
  if (clamped >= 100) return 1.4;
  return Math.round(16 * Math.pow(1.4 / 16, clamped / 100) * 10) / 10;
}

function sliderFromAperture(fStop: number): number {
  const clamped = Math.max(1.4, Math.min(16, fStop));
  if (clamped >= 15.8) return 0;
  return Math.max(0, Math.min(100, Math.round((Math.log(clamped / 16) / Math.log(1.4 / 16)) * 100)));
}

const tools = [
  { id: "light", group: "Light" as ToolGroup, label: "Exposure", fullLabel: "Exposure", centered: true, Icon: Sun },
  { id: "contrast", group: "Light" as ToolGroup, label: "Contrast", fullLabel: "Contrast", centered: true, Icon: Contrast },
  { id: "highlights", group: "Light" as ToolGroup, label: "High", fullLabel: "Highlights", centered: true, Icon: SunDim },
  { id: "shadows", group: "Light" as ToolGroup, label: "Shadow", fullLabel: "Shadows", centered: true, Icon: SlidersHorizontal },
  { id: "fade", group: "Light" as ToolGroup, label: "Fade", fullLabel: "Fade", centered: false, Icon: Contrast },
  { id: "lookIntensity", group: "Color" as ToolGroup, label: "Strength", fullLabel: "Look Strength", centered: false, Icon: SlidersHorizontal },
  { id: "temp", group: "Color" as ToolGroup, label: "Temp", fullLabel: "Temperature", centered: true, Icon: Thermometer },
  { id: "tint", group: "Color" as ToolGroup, label: "Tint", fullLabel: "Tint", centered: true, Icon: Palette },
  { id: "color", group: "Color" as ToolGroup, label: "Sat", fullLabel: "Saturation", centered: true, Icon: Droplet },
  { id: "vibrance", group: "Color" as ToolGroup, label: "Vibrance", fullLabel: "Vibrance", centered: false, Icon: Sparkles },
  { id: "grain", group: "Effects" as ToolGroup, label: "Grain", fullLabel: "Grain", centered: false, Icon: Sparkles },
  { id: "grainSize", group: "Effects" as ToolGroup, label: "Size", fullLabel: "Grain Size", centered: false, Icon: CircleDot },
  { id: "glow", group: "Effects" as ToolGroup, label: "Glow", fullLabel: "Glow", centered: false, Icon: Aperture },
  { id: "vignette", group: "Effects" as ToolGroup, label: "Vignette", fullLabel: "Vignette", centered: false, Icon: CircleDot },
  { id: "sharpen", group: "Effects" as ToolGroup, label: "Sharpen", fullLabel: "Sharpen", centered: false, Icon: Focus },
  { id: "clarity", group: "Effects" as ToolGroup, label: "Clarity", fullLabel: "Clarity", centered: false, Icon: Focus },
  { id: "skinFinish", group: "Effects" as ToolGroup, label: "Skin", fullLabel: "Skin Finish", centered: false, Icon: Sparkles },
  { id: "dualMix", group: "Effects" as ToolGroup, label: "Mix", fullLabel: "Dual Mix", centered: false, Icon: Layers2 },
] as const;

type ToolId = (typeof tools)[number]["id"];

function grainSizeToSlider(scale: number): number {
  return Math.max(0, Math.min(100, Math.round(((scale - 0.55) / 1.35) * 100)));
}

const filmTabStocks = getStocksForTab("film");
const cinemaTabStocks = getStocksForTab("cinema");
const bwTabStocks = getStocksForTab("bw");
const stockPreviewRecipes = new Map<FilmStockId, RecipeValues>(
  FILM_STOCKS.map((film) => [film.id, createDefaultRecipe(film.id, false)]),
);
const originalPreview = createLookRecipe("aster-400", { kind: "original" }, false);
const filmSections = ["Film", "Cinema", "B&W", "Optics", "Saved"] as const;
const MAX_HISTORY = 25;

export function DevelopScreen({
  photo,
  dualPreset = false,
  canExportFullResolution,
  exportFormat = "heic",
  hdrFilm = false,
  wideColor = false,
  savedLooks = [],
  onSaveLook,
  onOpenPro,
  getExportAccess,
  onCommitExport,
  getCustomLutAccess,
  onCommitCustomLut,
  copiedRecipe,
  onCopyRecipe,
  authorHandle,
  onUpdateRecipe,
  onUpdateVideoMeta,
  onBack,
  onCompose,
  onPrevPhoto,
  onNextPhoto,
}: {
  photo: RollPhotoItem;
  dualPreset?: boolean;
  canExportFullResolution: boolean;
  exportFormat?: ExportFormat;
  hdrFilm?: boolean;
  wideColor?: boolean;
  savedLooks?: SavedLookPreset[];
  onSaveLook?: (name: string, recipe: RecipeValues) => void;
  onOpenPro: (context?: ProPaywallContext) => void;
  getExportAccess?: (itemId: string) => ExportAccessDecision;
  onCommitExport?: (itemId: string) => void;
  getCustomLutAccess?: () => FeatureQuotaDecision;
  onCommitCustomLut?: () => void;
  copiedRecipe?: RecipeValues;
  onCopyRecipe?: (recipe: RecipeValues) => void;
  authorHandle?: string;
  onUpdateRecipe: (recipe: RecipeValues) => void;
  onUpdateVideoMeta?: (patch: Partial<VideoMediaMeta>) => void;
  onBack: () => void;
  onCompose: () => void;
  onPrevPhoto?: () => void;
  onNextPhoto?: () => void;
  onDeletePhoto?: () => void;
}) {
  const isVideo = photo.mediaType === "video" && Boolean(photo.videoUri || photo.videoFilePath);
  const [exporting, setExporting] = useState(false);
  const [savingDirect, setSavingDirect] = useState(false);
  const [savedDirectNotice, setSavedDirectNotice] = useState("");
  const [exportOpen, setExportOpen] = useState(false);
  const [recipeCardOpen, setRecipeCardOpen] = useState(false);
  const [exportError, setExportError] = useState("");
  const [videoExportProgress, setVideoExportProgress] = useState<number | null>(null);
  const videoExportAbortRef = useRef<AbortController | null>(null);
  const videoCanvasRef = useRef<FilmVideoCanvasHandle>(null);
  const [videoPlaying, setVideoPlaying] = useState(true);
  const [videoTime, setVideoTime] = useState(() => photo.videoMeta?.trimStart ?? 0);
  const [videoDuration, setVideoDuration] = useState(() => photo.videoMeta?.durationSec ?? 0);
  const [livePlaying, setLivePlaying] = useState(false);
  const [videoSeekTime, setVideoSeekTime] = useState<number | null>(null);
  const [localVideoMeta, setLocalVideoMeta] = useState<Partial<VideoMediaMeta>>({});
  const [hudMinimized, setHudMinimized] = useState(false);
  // shortcut: CSS zoom over preview raster; render higher-res tile when zoom > 2 if users ask
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isGesturing, setIsGesturing] = useState(false);
  const stagePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchBaseRef = useRef<{ dist: number; zoom: number } | null>(null);
  const panBaseRef = useRef<{ startX: number; startY: number; panX: number; panY: number } | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const singleTapTimerRef = useRef<number>(undefined);
  const [splitCompare, setSplitCompare] = useState(false);
  const [splitPos, setSplitPos] = useState(0.5);
  const [colorPanel, setColorPanel] = useState<"split" | "hsl" | "curve" | null>(null);
  const [splitZone, setSplitZone] = useState<"shadow" | "highlight">("shadow");
  const [hslBand, setHslBand] = useState<HslBandId>("red");
  const [hslChannel, setHslChannel] = useState<"hue" | "sat" | "lum">("sat");
  const [customStampDate, setCustomStampDate] = useState<string>();
  const [rawPreviewSrc, setRawPreviewSrc] = useState<string>();
  const [depthPreviewSrc, setDepthPreviewSrc] = useState<string>();
  const [focusReticle, setFocusReticle] = useState<{ x: number; y: number } | null>(null);
  const focusReticleTimerRef = useRef<number>(undefined);
  const [autoAnalyzing, setAutoAnalyzing] = useState(false);
  const [past, setPast] = useState<RecipeValues[]>([]);
  const [future, setFuture] = useState<RecipeValues[]>([]);
  const filmstripRef = useRef<HTMLDivElement>(null);
  const sliderBatchRef = useRef(false);
  const sliderBatchTimer = useRef<number>(undefined);
  const directSaveTimer = useRef<number>(undefined);
  const swipeStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const prevPhotoIdRef = useRef(photo.id);

  useEffect(() => {
    if (prevPhotoIdRef.current !== photo.id) {
      prevPhotoIdRef.current = photo.id;
      videoExportAbortRef.current?.abort();
      setPast([]);
      setFuture([]);
      setHudMinimized(false);
      setZoom(1);
      setPan({ x: 0, y: 0 });
      setIsGesturing(false);
      stagePointersRef.current.clear();
      pinchBaseRef.current = null;
      panBaseRef.current = null;
      lastTapRef.current = null;
      window.clearTimeout(singleTapTimerRef.current);
      setSplitCompare(false);
      setSplitPos(0.5);
      setLivePlaying(false);
      setCustomStampDate(undefined);
      setRawPreviewSrc(undefined);
      setDepthPreviewSrc(undefined);
      setFocusReticle(null);
      window.clearTimeout(focusReticleTimerRef.current);
      setVideoPlaying(true);
      setVideoTime(photo.videoMeta?.trimStart ?? 0);
      setVideoDuration(photo.videoMeta?.durationSec ?? 0);
      setVideoSeekTime(null);
      setLocalVideoMeta({});
      setVideoExportProgress(null);
      sliderBatchRef.current = false;
    }
  }, [photo.id, photo.videoMeta?.durationSec, photo.videoMeta?.trimStart]);

  useEffect(() => () => {
    videoExportAbortRef.current?.abort();
    window.clearTimeout(directSaveTimer.current);
    window.clearTimeout(sliderBatchTimer.current);
    window.clearTimeout(focusReticleTimerRef.current);
    window.clearTimeout(singleTapTimerRef.current);
  }, []);

  const effectiveStampDate = customStampDate ?? photo.createdAt;
  const videoPhoto = useMemo(
    () => (customStampDate ? { ...photo, createdAt: customStampDate } : photo),
    [photo, customStampDate],
  );
  const effectiveDuration = Math.max(videoDuration, photo.videoMeta?.durationSec ?? 0);
  const effectiveMuted = localVideoMeta.muted ?? photo.videoMeta?.muted ?? false;
  const effectiveGateWeave = localVideoMeta.gateWeave ?? photo.videoMeta?.gateWeave ?? false;
  const effectiveShutterFlicker = localVideoMeta.shutterFlicker ?? photo.videoMeta?.shutterFlicker ?? false;
  const effectiveTrimStart = Math.max(
    0,
    Math.min(
      localVideoMeta.trimStart ?? photo.videoMeta?.trimStart ?? 0,
      Math.max(0, effectiveDuration - 0.25),
    ),
  );
  const effectiveTrimEnd =
    effectiveDuration > 0
      ? Math.max(
          Math.min(effectiveDuration, effectiveTrimStart + 0.25),
          Math.min(localVideoMeta.trimEnd ?? photo.videoMeta?.trimEnd ?? effectiveDuration, effectiveDuration),
        )
      : 0;

  const patchVideoMeta = (patch: Partial<VideoMediaMeta>) => {
    setLocalVideoMeta((prev) => ({ ...prev, ...patch }));
    onUpdateVideoMeta?.(patch);
  };

  const commitRecipe = (nextRecipe: RecipeValues, continuous = false) => {
    if (continuous) {
      if (!sliderBatchRef.current) {
        sliderBatchRef.current = true;
        setPast((prev) => [...prev.slice(-(MAX_HISTORY - 1)), photo.recipe]);
        setFuture([]);
      }
      window.clearTimeout(sliderBatchTimer.current);
      sliderBatchTimer.current = window.setTimeout(() => {
        sliderBatchRef.current = false;
      }, 650);
    } else {
      sliderBatchRef.current = false;
      window.clearTimeout(sliderBatchTimer.current);
      setPast((prev) => [...prev.slice(-(MAX_HISTORY - 1)), photo.recipe]);
      setFuture([]);
    }
    onUpdateRecipe(nextRecipe);
  };

  const handleUndo = () => {
    if (past.length === 0) return;
    sliderBatchRef.current = false;
    const previous = past[past.length - 1];
    setPast((prev) => prev.slice(0, -1));
    setFuture((prev) => [...prev.slice(-(MAX_HISTORY - 1)), photo.recipe]);
    setOriginal(false);
    onUpdateRecipe(previous);
    void triggerSelectionHaptic();
  };

  const handleRedo = () => {
    if (future.length === 0) return;
    sliderBatchRef.current = false;
    const next = future[future.length - 1];
    setFuture((prev) => prev.slice(0, -1));
    setPast((prev) => [...prev.slice(-(MAX_HISTORY - 1)), photo.recipe]);
    setOriginal(false);
    onUpdateRecipe(next);
    void triggerSelectionHaptic();
  };

  const exportAccess = getExportAccess?.(photo.id);
  const checkExportQuotaGate = (): boolean => {
    const access = getExportAccess?.(photo.id);
    if (access && !access.allowed) {
      setExportOpen(false);
      onOpenPro({
        source: access.paywallSource ?? "export-quota",
        remaining: 0,
        limit: access.limit ?? undefined,
      });
      return true;
    }
    return false;
  };

  const renderDevelopPhotoForExport = async (
    quality: "standard" | "high",
    format: ExportFormat = exportFormat,
  ) => {
    if (quality === "high") {
      return renderPhotoForExport({ ...photo, createdAt: effectiveStampDate }, "high", format);
    }
    const rawOverrideUrl = await resolveRawFallbackExportUrl(photo, FREE_PHOTO_MAX_EDGE);
    const [image, subjectMask] = await Promise.all([
      loadExportSourceImage(photo, rawOverrideUrl),
      loadSubjectMaskImage(photo.subjectMaskDataUrl),
    ]);
    const canvas = document.createElement("canvas");
    renderFilmFrameToCanvas(canvas, image, photo.recipe, {
      originalResolution: true,
      maxEdge: FREE_PHOTO_MAX_EDGE,
      dateText: formatFilmDateStamp(effectiveStampDate, photo.recipe.dateStyle),
      subjectMask,
    });
    if (format === "png") {
      const png = canvas.toDataURL("image/png");
      if (!png.startsWith("data:image/png;base64,")) {
        throw new Error("This image is too large to export on this device.");
      }
      return png;
    }
    const jpeg = canvas.toDataURL("image/jpeg", 0.95);
    if (!jpeg.startsWith("data:image/jpeg;base64,")) {
      throw new Error("This image is too large to export on this device.");
    }
    return jpeg;
  };

  const exportGradedVideo = async (mode: "save" | "share") => {
    if (!isVideo || savingDirect || exporting) return;
    if (checkExportQuotaGate()) return;
    setExportOpen(false);
    setExportError("");
    if (mode === "save") setSavingDirect(true);
    else setExporting(true);
    setVideoPlaying(false);
    setVideoExportProgress(0);
    const controller = new AbortController();
    videoExportAbortRef.current = controller;

    let revoke: (() => void) | undefined;
    let video: HTMLVideoElement | null = null;
    let audioCap: ReturnType<typeof captureAudioStreamFromVideo> = null;
    let nativeJobId: string | undefined;

    try {
      const resolved = await resolveVideoPlaybackUrl(photo.videoUri, photo.videoFilePath);
      revoke = resolved.revoke;
      if (!resolved.url) throw new Error("Video source unavailable.");

      video = document.createElement("video");
      video.playsInline = true;
      video.preload = "auto";
      video.muted = true;
      if (
        resolved.url.startsWith("http://") ||
        resolved.url.startsWith("https://") ||
        resolved.url.startsWith("trouvaille-cam://")
      ) {
        video.crossOrigin = "anonymous";
      }
      video.src = resolved.url;
      video.load();

      await new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(() => resolve(), 6000);
        const done = (err?: Error) => {
          window.clearTimeout(timer);
          video?.removeEventListener("loadedmetadata", onLoaded);
          video?.removeEventListener("error", onError);
          if (err) reject(err);
          else resolve();
        };
        const onLoaded = () => done();
        const onError = () => done(new Error("Couldn't open video for export."));
        video!.addEventListener("loadedmetadata", onLoaded, { once: true });
        video!.addEventListener("error", onError, { once: true });
      });

      if (controller.signal.aborted) throw new DOMException("Aborted", "AbortError");

      const rawDur =
        Number.isFinite(video.duration) && video.duration > 0
          ? video.duration
          : effectiveDuration;
      const start = Math.max(0, Math.min(effectiveTrimStart, Math.max(0, rawDur - 0.1)));
      const end = effectiveTrimEnd > start ? Math.min(effectiveTrimEnd, rawDur || effectiveTrimEnd) : rawDur;
      const totalDurationSec = Math.max(0.25, end - start);
      const fps = photo.videoMeta?.fps ?? 24;
      const srcW = video.videoWidth || photo.videoMeta?.width || 1080;
      const srcH = video.videoHeight || photo.videoMeta?.height || 1920;
      const eff = getEffectiveCropDimensions(srcW, srcH, photo.recipe.crop);
      const { width: outW, height: outH } = videoRaster(
        { width: eff.width, height: eff.height },
        canExportFullResolution ? 1920 : 1280,
      );
      const exportCanvas = document.createElement("canvas");
      exportCanvas.width = outW;
      exportCanvas.height = outH;
      const exportCtx = exportCanvas.getContext("2d");
      const scratchCanvas = effectiveGateWeave || effectiveShutterFlicker ? document.createElement("canvas") : null;
      const dateText = formatFilmDateStamp(effectiveStampDate, photo.recipe.dateStyle);

      const maskImg = photo.subjectMaskDataUrl
        ? await loadSubjectMaskImage(photo.subjectMaskDataUrl).catch(() => undefined)
        : undefined;
      const paintFrame = (frameIdx: number) => {
        if (!video) return;
        if (scratchCanvas && exportCtx) {
          renderFilmFrameToCanvas(scratchCanvas, video, photo.recipe, {
            targetWidth: outW,
            targetHeight: outH,
            seed: frameIdx + 1,
            dateText,
            subjectMask: maskImg,
          });
          compositeVideoFrame(exportCtx, scratchCanvas, 0, 0, outW, outH, outW, outH, {
            frameIndex: frameIdx,
            gateWeave: effectiveGateWeave,
            shutterFlicker: effectiveShutterFlicker,
          });
        } else {
          renderFilmFrameToCanvas(exportCanvas, video, photo.recipe, {
            targetWidth: outW,
            targetHeight: outH,
            seed: frameIdx + 1,
            dateText,
            subjectMask: maskImg,
          });
        }
      };

      const seekTo = (timeSec: number) =>
        new Promise<void>((resolve) => {
          if (!video) { resolve(); return; }
          const clamped = Math.max(0, Math.min(timeSec, Math.max(0, rawDur - 0.02)));
          if (Math.abs(video.currentTime - clamped) < 0.008 && video.readyState >= 2) {
            resolve();
            return;
          }
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            window.clearTimeout(timer);
            video?.removeEventListener("seeked", finish);
            resolve();
          };
          const timer = window.setTimeout(finish, 1200);
          video.addEventListener("seeked", finish, { once: true });
          video.currentTime = clamped;
        });

      const audioSources =
        !effectiveMuted && photo.videoMeta?.hasAudio && photo.videoFilePath
          ? [{ filePath: photo.videoFilePath, trimStart: start, trimEnd: end, loop: false, volume: 1 }]
          : [];

      // Single-pass native GPU Metal export (10-bit HEVC Display P3) when available & no WebGL-only spatial passes active
      const hasWebGlOnlyVideoPasses = Boolean(
        (photo.recipe.autoToneEnabled !== false && photo.recipe.autoTone)
        || Math.abs(photo.recipe.clarity ?? 0) > 0.5
        || Math.abs(photo.recipe.sharpen ?? 0) > 0.5
        || Math.abs(photo.recipe.chromaticAberration ?? 0) > 0.5
        || Math.abs(photo.recipe.skinFinish ?? 0) > 0.5
        || photo.recipe.stock === "ccd-200"
        || (typeof photo.recipe.grainSize === "number" && Math.abs(photo.recipe.grainSize - 50) > 2),
      );
      if (
        isNativeSinglePassVideoExportAvailable() &&
        photo.videoFilePath &&
        !photo.recipe.dateStamp &&
        !hasActiveCrop &&
        !hasActiveOptics &&
        !hasWebGlOnlyVideoPasses
      ) {
        try {
          const baked = bakeNativePreviewLook(photo.recipe);
          const linear = photo.recipe.base === "original" && !photo.recipe.mood && !photo.recipe.tone && !photo.recipe.customLutData;
          const halation = typeof photo.recipe.halation === "number" ? photo.recipe.halation / 100 : linear ? 0 : stockSpec.halation;
          const bloom = typeof photo.recipe.bloom === "number" ? photo.recipe.bloom / 100 : linear ? 0 : (stockSpec.bloom ?? 0.14);
          const grain = Math.max(0, Math.min(1, photo.recipe.grain / 100));
          setVideoExportProgress(0.25);
          const nativeFinished = await exportGradedVideoNative({
            sourceFilePath: photo.videoFilePath,
            outputName: `graded-${Date.now()}`,
            width: outW,
            height: outH,
            fps,
            trimStart: start,
            trimEnd: end,
            codec: "hevc10",
            saveToPhotos: mode === "save",
            cubeBase64: baked.cubeBase64,
            vignette: baked.vignette,
            halation,
            bloom,
            grain,
            gateWeave: effectiveGateWeave,
            shutterFlicker: effectiveShutterFlicker,
            muteAudio: effectiveMuted || !photo.videoMeta?.hasAudio,
            audioSources,
          });
          setVideoExportProgress(1);
          if (mode === "share") {
            const uri = nativeFinished.filePath.startsWith("file://")
              ? nativeFinished.filePath
              : `file://${nativeFinished.filePath}`;
            await Share.share({ files: [uri] });
            onCommitExport?.(photo.id);
          } else {
            if (!nativeFinished.savedToPhotos) {
              throw new Error("Couldn’t save video to Photos.");
            }
            onCommitExport?.(photo.id);
            setSavedDirectNotice("Saved to Photos");
            void recordDeliberateSaveAndMaybePromptReview();
            window.clearTimeout(directSaveTimer.current);
            directSaveTimer.current = window.setTimeout(() => setSavedDirectNotice(""), 2600);
          }
          return;
        } catch (nativeErr) {
          if (controller.signal.aborted) throw new DOMException("Aborted", "AbortError");
          if (nativeErr instanceof Error && nativeErr.message === "Couldn’t save video to Photos.") {
            throw nativeErr;
          }
          // Fall back gracefully to frame bridge when native single-pass is unavailable.
          void nativeErr;
        }
      }

      if (isNativeVideoExportAvailable()) {
        const totalFrames = Math.max(1, Math.round(totalDurationSec * fps));
        const { jobId } = await beginExport({
          width: outW,
          height: outH,
          fps,
          bitrate: recommendedVideoBitrate(outW, outH, fps),
          codec: "hevc10",
          outputName: `graded-${Date.now()}`,
        });
        nativeJobId = jobId;

        for (let i = 0; i < totalFrames; i += 1) {
          if (controller.signal.aborted) {
            await cancelExport({ jobId }).catch(() => undefined);
            nativeJobId = undefined;
            throw new DOMException("Aborted", "AbortError");
          }
          await seekTo(start + i / fps);
          paintFrame(i);
          const jpegBase64 = exportCanvas.toDataURL("image/jpeg", 0.95).split(",")[1] ?? "";
          await appendFrame({ jobId, frameIndex: i, jpegBase64 });
          setVideoExportProgress((i + 1) / totalFrames);
        }

        const finished = await finishExport({
          jobId,
          totalDurationSec,
          saveToPhotos: mode === "save",
          audioSources,
        });
        nativeJobId = undefined;
        if (mode === "share") {
          const uri = finished.filePath.startsWith("file://") ? finished.filePath : `file://${finished.filePath}`;
          await Share.share({ files: [uri] });
          onCommitExport?.(photo.id);
        } else {
          if (!finished.savedToPhotos) {
            throw new Error("Couldn’t save video to Photos.");
          }
          onCommitExport?.(photo.id);
          setSavedDirectNotice("Saved to Photos");
          void recordDeliberateSaveAndMaybePromptReview();
          window.clearTimeout(directSaveTimer.current);
          directSaveTimer.current = window.setTimeout(() => setSavedDirectNotice(""), 2600);
        }
        return;
      }

      const formats = getSupportedVideoMimeTypes();
      if (!formats.length || typeof exportCanvas.captureStream !== "function") {
        throw new Error("Video export is unavailable in this browser.");
      }

      const keepAudio = !effectiveMuted && Boolean(photo.videoMeta?.hasAudio);
      video.muted = !keepAudio;
      audioCap = keepAudio ? captureAudioStreamFromVideo(video) : null;
      const streamTracks: MediaStreamTrack[] = [
        ...exportCanvas.captureStream(fps).getVideoTracks(),
        ...(audioCap ? audioCap.stream.getAudioTracks() : []),
      ];
      const stream = new MediaStream(streamTracks);
      let recorder: MediaRecorder | undefined;
      for (const mimeType of formats) {
        try {
          recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: VIDEO_RECORDING_BITRATE_BPS });
          break;
        } catch (err) {
          if (!(err instanceof DOMException && err.name === "NotSupportedError")) throw err;
        }
      }
      if (!recorder) throw new Error("Video encoding unavailable.");

      const chunks: Blob[] = [];
      const blobPromise = new Promise<Blob>((resolve, reject) => {
        recorder!.ondataavailable = (ev) => { if (ev.data.size) chunks.push(ev.data); };
        recorder!.onerror = () => reject(new Error("Video encoder failed."));
        recorder!.onstop = () => {
          if (!chunks.length) reject(new Error("Exported clip was empty."));
          else resolve(new Blob(chunks, { type: recorder!.mimeType || chunks[0].type }));
        };
      });

      await seekTo(start);
      paintFrame(0);
      recorder.start(200);
      await video.play().catch(() => {
        if (video) {
          video.muted = true;
          return video.play();
        }
      });

      let frameCounter = 1;
      const deadline = performance.now() + totalDurationSec * 1000 + 3500;
      await new Promise<void>((resolve) => {
        let rafId = 0;
        const finishLoop = () => {
          if (rafId) cancelAnimationFrame(rafId);
          resolve();
        };
        const step = () => {
          if (!video || controller.signal.aborted || video.ended || video.currentTime >= end - 0.03 || performance.now() > deadline) {
            finishLoop();
            return;
          }
          paintFrame(frameCounter++);
          setVideoExportProgress(Math.min(0.99, Math.max(0, (video.currentTime - start) / totalDurationSec)));
          rafId = requestAnimationFrame(step);
        };
        rafId = requestAnimationFrame(step);
      });

      video.pause();
      if (recorder.state !== "inactive") recorder.stop();
      streamTracks.forEach((track) => track.stop());
      const blob = await blobPromise;
      if (controller.signal.aborted) throw new DOMException("Aborted", "AbortError");
      setVideoExportProgress(1);

      const ext = blob.type.includes("webm") ? "webm" : "mp4";
      const saved = await saveVideoToLibrary({
        blob,
        filename: `trouvaille-video-${Date.now()}.${ext}`,
      });
      if (!saved.saved) {
        throw new Error("Couldn’t save video to Photos.");
      }
      onCommitExport?.(photo.id);
      void recordDeliberateSaveAndMaybePromptReview();
      setSavedDirectNotice(saved.destination === "photos" ? "Saved to Photos" : "Exported video");
      window.clearTimeout(directSaveTimer.current);
      directSaveTimer.current = window.setTimeout(() => setSavedDirectNotice(""), 2600);
    } catch (error) {
      if (nativeJobId) {
        await cancelExport({ jobId: nativeJobId }).catch(() => undefined);
      }
      if (!(error instanceof DOMException && error.name === "AbortError") && !/cancel|abort/i.test(String(error))) {
        setExportError(error instanceof Error ? error.message : "Couldn’t export graded video.");
      }
    } finally {
      audioCap?.dispose();
      if (video) {
        video.pause();
        video.removeAttribute("src");
        video.load();
      }
      revoke?.();
      if (videoExportAbortRef.current === controller) {
        videoExportAbortRef.current = null;
      }
      setVideoExportProgress(null);
      setSavingDirect(false);
      setExporting(false);
    }
  };

  const canExportPhotoViaNativeMetal = (
    masterUri: string | undefined,
    quality: "standard" | "high",
  ): masterUri is string => {
    if (!isNativeIosCameraSupported() || !masterUri) return false;
    if (
      !canUseNativePhotoExport(photo.recipe, {
        hasSubjectMask: Boolean(photo.subjectMaskDataUrl),
        quality,
      })
    ) {
      return false;
    }
    // Legacy aspect-only recipes without explicit normalized rect stay on WebGL crop math.
    if (photo.recipe.crop?.aspect && getFilmCropRatio(photo.recipe.crop.aspect) && !photo.recipe.crop.rect) {
      return false;
    }
    return true;
  };

  const saveDirectToPhotos = async () => {
    if (isVideo) {
      await exportGradedVideo("save");
      return;
    }
    if (savingDirect || exporting) return;
    if (checkExportQuotaGate()) return;
    setSavingDirect(true);
    setExportError("");
    try {
      const quality = canExportFullResolution ? "high" : "standard";
      const masterUri = getPhotoMasterFileUri(photo);
      if (canExportPhotoViaNativeMetal(masterUri, quality)) {
        const payload = bakeNativeExportPayload(photo.recipe, {
          stampDate: new Date(effectiveStampDate),
          hdrFilm,
          wideColor,
        });
        const res = await TrouvailleCamera.exportPhotoNative({
          sourceFileUri: masterUri,
          maskFileUri: photo.maskFileUri,
          ...(photo.depthFileUri ? { depthFileUri: photo.depthFileUri } : {}),
          ...(photo.livePhotoVideoUri ? { livePhotoVideoUri: photo.livePhotoVideoUri } : {}),
          depthCacheKey: photo.id,
          ...(photo.rawFileUri ? { rawFileUri: photo.rawFileUri } : {}),
          ...(photo.rawCaptureGeometry?.crop ? { captureCrop: photo.rawCaptureGeometry.crop } : {}),
          ...(photo.rawCaptureGeometry
            ? {
                captureRotation: photo.rawCaptureGeometry.rotation,
                captureMirror: photo.rawCaptureGeometry.mirror,
              }
            : {}),
          saveToLibrary: true,
          format: exportFormat,
          maxEdge: quality === "high" ? 0 : FREE_PHOTO_MAX_EDGE,
          ...payload,
        });
        if (!res.saved) throw new Error("Native photo save failed");
        void triggerSuccessHaptic();
        onCommitExport?.(photo.id);
        void recordDeliberateSaveAndMaybePromptReview();
        setSavedDirectNotice("Saved to Photos");
        window.clearTimeout(directSaveTimer.current);
        directSaveTimer.current = window.setTimeout(() => setSavedDirectNotice(""), 2400);
        return;
      }

      const dataUrl = await renderDevelopPhotoForExport(quality, exportFormat);
      const ext = extensionForImageDataUrl(dataUrl, exportFormat);
      const result = await saveImageToGallery(dataUrl, `trouvaille-photo${ext}`, {
        format: exportFormat,
        stockName: photo.recipe.base === "original" ? undefined : stockSpec.name,
        sourceFileUri: masterUri,
      });
      if (!result.saved) {
        throw new Error("Couldn’t save photo to Photos.");
      }
      onCommitExport?.(photo.id);
      void recordDeliberateSaveAndMaybePromptReview();
      setSavedDirectNotice(result.target === "photos" ? "Saved to Photos" : "Saved");
      window.clearTimeout(directSaveTimer.current);
      directSaveTimer.current = window.setTimeout(() => setSavedDirectNotice(""), 2400);
    } catch (error) {
      if (/PERMISSION_DENIED/i.test(String(error))) {
        setExportError("Allow Photos access in Settings to save directly.");
      } else {
        setExportError("Couldn’t save the photo. Try again.");
      }
    } finally {
      setSavingDirect(false);
    }
  };

  const saveRawDngToPhotos = async () => {
    if (isVideo || !photo.rawFileUri || savingDirect || exporting) return;
    if (checkExportQuotaGate()) return;
    setExportOpen(false);
    setSavingDirect(true);
    setExportError("");
    try {
      const res = await saveRawToLibrary({ rawFileUri: photo.rawFileUri });
      if (!res.saved) throw new Error("Save RAW failed");
      void triggerSuccessHaptic();
      onCommitExport?.(photo.id);
      void recordDeliberateSaveAndMaybePromptReview();
      setSavedDirectNotice("Saved RAW (DNG) to Photos");
      window.clearTimeout(directSaveTimer.current);
      directSaveTimer.current = window.setTimeout(() => setSavedDirectNotice(""), 2400);
    } catch (error) {
      if (/PERMISSION_DENIED/i.test(String(error))) {
        setExportError("Allow Photos access in Settings to save directly.");
      } else {
        setExportError("Couldn’t save the RAW file. Try again.");
      }
    } finally {
      setSavingDirect(false);
    }
  };
  const exportBeforeAfterClip = async (mode: "save" | "share") => {
    if (isVideo || exporting || savingDirect) return;
    if (checkExportQuotaGate()) return;
    setExportOpen(false);
    setExporting(true);
    setExportError("");
    setVideoExportProgress(0);
    const controller = new AbortController();
    videoExportAbortRef.current = controller;
    try {
      const result = await exportBeforeAfterWipeVideo({
        sourceUrl: photo.originalDataUrl,
        subjectMaskUrl: photo.subjectMaskDataUrl,
        recipe: photo.recipe,
        stockLabel: recipe.customLutName ?? displayedLook,
        createdAt: effectiveStampDate,
        saveToPhotos: mode === "save",
        signal: controller.signal,
        onProgress: (p) => setVideoExportProgress(p),
      });
      if (result.nativeFilePath) {
        if (mode === "share") {
          const uri = result.nativeFilePath.startsWith("file://")
            ? result.nativeFilePath
            : `file://${result.nativeFilePath}`;
          await Share.share({ files: [uri] });
          onCommitExport?.(photo.id);
        } else {
          if (!result.savedToPhotos) {
            throw new Error("Couldn’t save 3s clip to Photos.");
          }
          onCommitExport?.(photo.id);
          setSavedDirectNotice("Saved 3s clip to Photos");
          window.clearTimeout(directSaveTimer.current);
          directSaveTimer.current = window.setTimeout(() => setSavedDirectNotice(""), 2400);
        }
        void triggerSuccessHaptic();
        return;
      }
      if (result.blob) {
        const url = URL.createObjectURL(result.blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = result.filename;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1500);
        onCommitExport?.(photo.id);
        setSavedDirectNotice("Exported 3s wipe clip");
        window.clearTimeout(directSaveTimer.current);
        directSaveTimer.current = window.setTimeout(() => setSavedDirectNotice(""), 2400);
      }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        setExportError(err instanceof Error ? err.message : "Couldn’t export before/after clip.");
      }
    } finally {
      videoExportAbortRef.current = null;
      setVideoExportProgress(null);
      setExporting(false);
    }
  };

  const exportPhoto = async (quality: "standard" | "high") => {
    if (exporting) return;
    setExportOpen(false);
    if (quality === "high" && !canExportFullResolution) {
      onOpenPro({ source: "highres", itemName: "Full Resolution Export" });
      return;
    }
    if (checkExportQuotaGate()) return;
    setExporting(true);
    setExportError("");
    try {
      const masterUri = getPhotoMasterFileUri(photo);
      if (canExportPhotoViaNativeMetal(masterUri, quality)) {
        const payload = bakeNativeExportPayload(photo.recipe, {
          stampDate: new Date(effectiveStampDate),
          hdrFilm,
          wideColor,
        });
        const res = await TrouvailleCamera.exportPhotoNative({
          sourceFileUri: masterUri,
          maskFileUri: photo.maskFileUri,
          ...(photo.depthFileUri ? { depthFileUri: photo.depthFileUri } : {}),
          ...(photo.livePhotoVideoUri ? { livePhotoVideoUri: photo.livePhotoVideoUri } : {}),
          depthCacheKey: photo.id,
          ...(photo.rawFileUri ? { rawFileUri: photo.rawFileUri } : {}),
          ...(photo.rawCaptureGeometry?.crop ? { captureCrop: photo.rawCaptureGeometry.crop } : {}),
          ...(photo.rawCaptureGeometry
            ? {
                captureRotation: photo.rawCaptureGeometry.rotation,
                captureMirror: photo.rawCaptureGeometry.mirror,
              }
            : {}),
          saveToLibrary: false,
          format: exportFormat,
          maxEdge: quality === "high" ? 0 : FREE_PHOTO_MAX_EDGE,
          ...payload,
        });
        if (!res.fileUri) throw new Error("Native export did not return a file URI");
        await Share.share({ files: [res.fileUri] });
        onCommitExport?.(photo.id);
        return;
      }

      const webFormat: ExportFormat = exportFormat === "png" ? "png" : "jpeg";
      const dataUrl = await renderDevelopPhotoForExport(quality, webFormat);
      const ext = extensionForImageDataUrl(dataUrl, webFormat);
      if (Capacitor.isNativePlatform()) {
        const path = `trouvaille-develop/${crypto.randomUUID()}${ext}`;
        const { uri } = await Filesystem.writeFile({ path, data: dataUrl.split(",")[1], directory: Directory.Cache, recursive: true });
        try { await Share.share({ files: [uri] }); }
        finally { await Filesystem.deleteFile({ path, directory: Directory.Cache }).catch(() => undefined); }
      } else {
        const link = document.createElement("a");
        link.href = dataUrl;
        link.download = `trouvaille-photo${ext}`;
        link.click();
      }
      onCommitExport?.(photo.id);
    } catch (error) {
      if (!/cancel|abort/i.test(String(error))) setExportError("Couldn’t export the photo. Try again.");
    } finally {
      setExporting(false);
    }
  };
  const [toolGroup, setToolGroup] = useState<ToolGroup>("Light");
  const [tool, setTool] = useState<ToolId>("light");
  useEffect(() => {
    sliderBatchRef.current = false;
  }, [tool]);
  const [original, setOriginal] = useState(false);
  const [stockPicker, setStockPicker] = useState(false);
  const [filmSection, setFilmSection] = useState<(typeof filmSections)[number]>("Film");
  const [opticCategory, setOpticCategory] = useState<ActiveFilmOpticCategory>("leak");
  const [cropOpen, setCropOpen] = useState(false);
  const [stampOpen, setStampOpen] = useState(false);
  const sliderTapRef = useRef(0);
  const { recipe } = photo;
  const activeLayers = extractLookLayersFromRecipe(recipe);
  const stockLook = recipe.base !== "original";
  const originalLook = activeLayers.length === 0;
  const displayedLook = getRecipeLookName(recipe);
  const activeToolSpec = tools.find((item) => item.id === tool) ?? tools[0];
  const label = activeToolSpec.fullLabel;
  const opticsIntensity = recipe.opticsIntensity ?? DEFAULT_OPTICS_INTENSITY;
  const stockSpec = getFilmStock(recipe.stock);
  const moodSpec = recipe.base === "original" ? getFilmMood(recipe.mood) : undefined;
  const getToolDefault = (id: ToolId): number => {
    if (moodSpec) {
      switch (id) {
        case "light": return moodSpec.light;
        case "color": return moodSpec.color;
        case "grain": return moodSpec.grain;
        case "grainSize": return grainSizeToSlider(moodSpec.grainSize);
        case "fade": return moodSpec.fade;
        case "temp": return moodSpec.temp;
        case "tint": return moodSpec.tint;
        case "contrast": return moodSpec.userContrast;
        case "highlights": return moodSpec.highlights;
        case "shadows": return moodSpec.shadows;
        case "glow": return moodSpec.halation;
        case "vignette": return moodSpec.vignette;
        case "vibrance":
        case "sharpen":
        case "clarity":
        case "skinFinish": return 0;
        case "lookIntensity":
        case "dualMix": return 100;
        default: return 50;
      }
    }
    if (recipe.base === "original") {
      switch (id) {
        case "light":
        case "temp":
        case "tint":
        case "contrast":
        case "highlights":
        case "shadows":
        case "color": return 50;
        case "grain": return recipe.tone ? 30 : 0;
        case "grainSize": return grainSizeToSlider(1);
        case "fade":
        case "glow":
        case "vignette":
        case "vibrance":
        case "sharpen":
        case "clarity":
        case "skinFinish": return 0;
        case "lookIntensity":
        case "dualMix": return 100;
      }
    }
    switch (id) {
      case "light": return stockSpec.defaultLight;
      case "color": return stockSpec.defaultColor;
      case "grain": return stockSpec.defaultGrain;
      case "grainSize": return grainSizeToSlider(stockSpec.grainSize);
      case "fade": return stockSpec.defaultFade;
      case "glow": return Math.round(stockSpec.halation * 100);
      case "vignette": return Math.round((stockSpec.vignette ?? 0.22) * 100);
      case "vibrance":
      case "sharpen":
      case "clarity":
      case "skinFinish": return 0;
      case "lookIntensity":
      case "dualMix": return 100;
      default: return 50;
    }
  };
  const getToolValue = (id: ToolId): number => {
    if (id === "glow") {
      return typeof recipe.halation === "number" ? recipe.halation : getToolDefault("glow");
    }
    const v = recipe[id as keyof RecipeValues];
    return typeof v === "number" ? v : getToolDefault(id);
  };
  const formatToolValue = (spec: (typeof tools)[number], value: number): string => {
    if (spec.id === "lookIntensity") return `${value}%`;
    if (!spec.centered) return String(value);
    const delta = value - 50;
    return delta > 0 ? `+${delta}` : String(delta);
  };
  const currentToolValue = getToolValue(tool);
  const currentToolDefault = getToolDefault(tool);
  const cubeInputRef = useRef<HTMLInputElement>(null);
  const hasActiveCrop = Boolean(
    (recipe.crop?.aspect && recipe.crop.aspect !== "free") ||
    (recipe.crop?.rect && !isFullCropRect(recipe.crop.rect)) ||
    Math.abs(recipe.crop?.angle ?? 0) > 0.05 ||
    recipe.crop?.rotation ||
    recipe.crop?.flipX,
  );
  const hasActiveOptics = Boolean(recipe.optics?.leak || recipe.optics?.flare || recipe.optics?.lens);
  const hasActiveSplit = hasActiveSplitTone(recipe.splitTone);
  const hasActiveHslVal = hasActiveHsl(recipe.hsl);
  const hasActiveCurveVal = hasActiveCurve(recipe.curve);
  const canRawDevelop = !isVideo && Boolean(photo.rawFileUri);
  const hasHardwareDepth = !isVideo && Boolean(photo.depthFileUri);
  const canDepthDevelop =
    !isVideo && (hasHardwareDepth || (isNativeIosCameraSupported() && Boolean(getPhotoMasterFileUri(photo))));
  const visibleToolGroups: readonly ToolGroup[] = useMemo(() => {
    const groups: ToolGroup[] = ["Light", "Color", "Effects"];
    if (canDepthDevelop) groups.push("Depth");
    if (canRawDevelop) groups.push("RAW");
    return groups;
  }, [canDepthDevelop, canRawDevelop]);
  const hasActiveDepth = hasNonNeutralDepthBokeh(recipe.depth);
  const depthAperture = recipe.depth?.aperture ?? 16;
  const depthFocusX = recipe.depth?.focusX ?? 0.5;
  const depthFocusY = recipe.depth?.focusY ?? 0.5;
  const depthKey = hasActiveDepth
    ? `${depthAperture.toFixed(1)}|${depthFocusX.toFixed(3)}|${depthFocusY.toFixed(3)}`
    : "";
  const hasActiveRaw = hasNonNeutralRawDevelop(recipe.raw);
  const rawExposure = recipe.raw?.exposure ?? 0;
  const rawHighlights = recipe.raw?.highlights ?? 0;
  const rawShadows = recipe.raw?.shadows ?? 0;
  const rawNoise = recipe.raw?.noise ?? 0;
  const rawKey = hasActiveRaw
    ? `${rawExposure.toFixed(2)}|${Math.round(rawHighlights)}|${Math.round(rawShadows)}|${Math.round(rawNoise)}`
    : "";

  useEffect(() => {
    if (!canRawDevelop && toolGroup === "RAW") {
      setToolGroup("Light");
    }
    if (!canDepthDevelop && toolGroup === "Depth") {
      setToolGroup("Light");
    }
  }, [canDepthDevelop, canRawDevelop, toolGroup]);

  useEffect(() => {
    const masterUri = getPhotoMasterFileUri(photo);
    if (!canDepthDevelop || !depthKey || !masterUri) {
      setDepthPreviewSrc(undefined);
      return;
    }
    if (!isNativeIosCameraSupported()) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void renderOpticalDepthPreview({
        sourceFileUri: masterUri,
        ...(photo.depthFileUri ? { depthFileUri: photo.depthFileUri } : {}),
        ...(photo.maskFileUri ? { maskFileUri: photo.maskFileUri } : {}),
        aperture: depthAperture,
        focusX: depthFocusX,
        focusY: depthFocusY,
        maxEdge: 1440,
        outputName: photo.id,
        ...(hasActiveRaw && photo.rawFileUri
          ? {
              rawFileUri: photo.rawFileUri,
              raw: {
                exposure: rawExposure,
                highlights: rawHighlights,
                shadows: rawShadows,
                noise: rawNoise,
              },
              captureCrop: photo.rawCaptureGeometry?.crop,
              captureRotation: photo.rawCaptureGeometry?.rotation ?? 0,
              captureMirror: photo.rawCaptureGeometry?.mirror ?? false,
            }
          : {}),
      })
        .then((res) => {
          if (!cancelled && res.webPath) {
            setDepthPreviewSrc(res.webPath);
          }
        })
        .catch(() => {
          // Keep existing preview if native optical depth render fails.
        });
    }, 140);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    canDepthDevelop,
    depthAperture,
    depthFocusX,
    depthFocusY,
    depthKey,
    hasActiveRaw,
    photo,
    rawExposure,
    rawHighlights,
    rawNoise,
    rawShadows,
  ]);

  useEffect(() => {
    if (!canRawDevelop || !rawKey || !photo.rawFileUri) {
      setRawPreviewSrc(undefined);
      return;
    }
    if (!isNativeIosCameraSupported()) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void renderRawDevelop({
        rawFileUri: photo.rawFileUri!,
        exposure: rawExposure,
        highlights: rawHighlights,
        shadows: rawShadows,
        noise: rawNoise,
        captureCrop: photo.rawCaptureGeometry?.crop,
        captureRotation: photo.rawCaptureGeometry?.rotation ?? 0,
        captureMirror: photo.rawCaptureGeometry?.mirror ?? false,
        maxEdge: 1440,
        outputName: photo.id,
      })
        .then((res) => {
          if (!cancelled && res.webPath) {
            setRawPreviewSrc(res.webPath);
          }
        })
        .catch(() => {
          // Keep existing preview if native RAW develop render fails.
        });
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    canRawDevelop,
    photo.id,
    photo.rawFileUri,
    photo.rawCaptureGeometry,
    rawExposure,
    rawHighlights,
    rawKey,
    rawNoise,
    rawShadows,
  ]);

  const updateRawDevelop = (patch: Partial<NonNullable<RecipeValues["raw"]>>) => {
    const nextRaw = {
      exposure: 0,
      highlights: 0,
      shadows: 0,
      noise: 0,
      ...recipe.raw,
      ...patch,
    };
    commitRecipe(
      {
        ...recipe,
        engineVersion: 3,
        raw: hasNonNeutralRawDevelop(nextRaw) ? nextRaw : undefined,
      },
      true,
    );
  };

  const resetRawDevelop = () => {
    const next: RecipeValues = { ...recipe };
    delete next.raw;
    setRawPreviewSrc(undefined);
    commitRecipe(next);
  };

  const updateDepthBokeh = (patch: Partial<NonNullable<RecipeValues["depth"]>>) => {
    const nextDepth = {
      aperture: recipe.depth?.aperture ?? 16,
      focusX: recipe.depth?.focusX ?? 0.5,
      focusY: recipe.depth?.focusY ?? 0.5,
      ...patch,
    };
    commitRecipe(
      {
        ...recipe,
        engineVersion: 3,
        depth: hasNonNeutralDepthBokeh(nextDepth) ? nextDepth : undefined,
      },
      true,
    );
  };

  const resetDepthBokeh = () => {
    const next: RecipeValues = { ...recipe };
    delete next.depth;
    setDepthPreviewSrc(undefined);
    setFocusReticle(null);
    commitRecipe(next);
  };
  const hasDateStamp = Boolean(recipe.dateStamp);
  const isV3Tool = (id: ToolId) =>
    id === "temp" || id === "tint" || id === "contrast" || id === "highlights"
    || id === "shadows" || id === "glow" || id === "grainSize"
    || id === "vignette" || id === "vibrance" || id === "sharpen" || id === "clarity"
    || id === "skinFinish" || id === "dualMix";
  const applyToolValue = (id: ToolId, value: number) => {
    const nextVersion = isV3Tool(id) ? 3 : recipe.engineVersion;
    if (id === "glow") {
      commitRecipe({ ...recipe, engineVersion: 3, halation: value, bloom: Math.round(value * 0.8) }, true);
      return;
    }
    commitRecipe({ ...recipe, engineVersion: nextVersion, [id]: value }, true);
  };
  const resetTool = (id: ToolId) => {
    const def = getToolDefault(id);
    if (id === "glow") {
      if (moodSpec) {
        commitRecipe({ ...recipe, halation: moodSpec.halation, bloom: moodSpec.bloom });
      } else {
        const next: RecipeValues = { ...recipe };
        delete next.halation;
        delete next.bloom;
        commitRecipe(next);
      }
      return;
    }
    if (id === "light" || id === "color" || id === "grain" || id === "fade") {
      commitRecipe({ ...recipe, [id]: def });
      return;
    }
    if (moodSpec && (id === "temp" || id === "tint" || id === "contrast" || id === "highlights" || id === "shadows" || id === "vignette")) {
      commitRecipe({ ...recipe, [id]: def });
      return;
    }
    const next: RecipeValues = { ...recipe };
    delete next[id];
    commitRecipe(next);
  };
  const visibleTools = tools.filter(({ id }) => {
    if (id === "dualMix") return dualPreset && activeLayers.length > 1;
    if (id === "skinFinish") return Boolean(photo.subjectMaskDataUrl);
    return true;
  });
  const hasAnyModifiedAdjustment =
    hasActiveCrop ||
    hasActiveOptics ||
    hasActiveSplit ||
    hasActiveHslVal ||
    hasActiveCurveVal ||
    hasActiveRaw ||
    visibleTools.some((item) => getToolValue(item.id) !== getToolDefault(item.id));
  const updateSplitTone = (patch: Partial<NonNullable<RecipeValues["splitTone"]>>) => {
    const nextSplit = {
      shadowHue: 210,
      shadowAmount: 0,
      highlightHue: 42,
      highlightAmount: 0,
      ...recipe.splitTone,
      ...patch,
    };
    commitRecipe({ ...recipe, engineVersion: 3, splitTone: hasActiveSplitTone(nextSplit) ? nextSplit : undefined }, true);
  };
  const resetSplitTone = () => {
    const next: RecipeValues = { ...recipe };
    delete next.splitTone;
    commitRecipe(next);
  };
  const updateHslBand = (band: HslBandId, channel: "hue" | "sat" | "lum", value: number) => {
    const prevBand = recipe.hsl?.[band] ?? {};
    const nextBand = { ...prevBand, [channel]: value };
    const nextHsl: NonNullable<RecipeValues["hsl"]> = { ...(recipe.hsl ?? {}) };
    if (Math.abs(nextBand.hue ?? 0) <= 0.5 && Math.abs(nextBand.sat ?? 0) <= 0.5 && Math.abs(nextBand.lum ?? 0) <= 0.5) {
      delete nextHsl[band];
    } else {
      nextHsl[band] = nextBand;
    }
    commitRecipe({ ...recipe, engineVersion: 3, hsl: hasActiveHsl(nextHsl) ? nextHsl : undefined }, true);
  };
  const resetHslBand = (band: HslBandId) => {
    if (!recipe.hsl?.[band]) return;
    const nextHsl: NonNullable<RecipeValues["hsl"]> = { ...recipe.hsl };
    delete nextHsl[band];
    const next: RecipeValues = { ...recipe };
    if (hasActiveHsl(nextHsl)) next.hsl = nextHsl;
    else delete next.hsl;
    commitRecipe(next);
  };
  const updateCurve = (patch: Partial<NonNullable<RecipeValues["curve"]>>) => {
    const nextCurve = {
      shadows: 0,
      darks: 0,
      lights: 0,
      highlights: 0,
      ...recipe.curve,
      ...patch,
    };
    commitRecipe({ ...recipe, engineVersion: 3, curve: hasActiveCurve(nextCurve) ? nextCurve : undefined }, true);
  };
  const resetCurve = () => {
    const next: RecipeValues = { ...recipe };
    delete next.curve;
    commitRecipe(next);
  };
  const curveShadows = Math.round(recipe.curve?.shadows ?? 0);
  const curveDarks = Math.round(recipe.curve?.darks ?? 0);
  const curveLights = Math.round(recipe.curve?.lights ?? 0);
  const curveHighlights = Math.round(recipe.curve?.highlights ?? 0);
  const activeSplitHue = splitZone === "shadow" ? (recipe.splitTone?.shadowHue ?? 210) : (recipe.splitTone?.highlightHue ?? 42);
  const activeSplitAmount = splitZone === "shadow" ? (recipe.splitTone?.shadowAmount ?? 0) : (recipe.splitTone?.highlightAmount ?? 0);
  const activeHslSpec = HSL_BANDS.find((b) => b.id === hslBand) ?? HSL_BANDS[0];
  const activeHslAdj = recipe.hsl?.[hslBand] ?? {};
  const activeHslValue = Math.round(activeHslAdj[hslChannel] ?? 0);
  const activeHslBandModified =
    Math.abs(activeHslAdj.hue ?? 0) > 0.5 || Math.abs(activeHslAdj.sat ?? 0) > 0.5 || Math.abs(activeHslAdj.lum ?? 0) > 0.5;
  const pasteCopiedLook = () => {
    if (!copiedRecipe) return;
    const cloned = cloneColorGrade(copiedRecipe);
    setOriginal(false);
    commitRecipe(
      withPreservedMetadata({
        ...copiedRecipe,
        optics: copiedRecipe.optics ? { ...copiedRecipe.optics } : undefined,
        splitTone: cloned.splitTone,
        hsl: cloned.hsl,
        curve: cloned.curve,
        crop: recipe.crop,
      }),
    );
    void triggerSelectionHaptic();
  };
  const resetAllEdits = () => {
    setOriginal(false);
    const isOriginalBase = recipe.base === "original";
    const baseReset = isOriginalBase
      ? createLookRecipe(recipe.stock, { kind: "original" }, recipe.dateStamp)
      : createDefaultRecipe(recipe.stock, recipe.dateStamp);
    commitRecipe({
      ...baseReset,
      dateStamp: recipe.dateStamp,
      dateStyle: recipe.dateStyle,
      dateColor: recipe.dateColor,
      datePosition: recipe.datePosition,
      flashFired: recipe.flashFired,
      autoTone: recipe.autoTone,
      ...(isOriginalBase
        ? { autoToneEnabled: false }
        : recipe.autoToneEnabled !== undefined
          ? { autoToneEnabled: recipe.autoToneEnabled }
          : {}),
    });
    void triggerSelectionHaptic();
  };

  const withPreservedMetadata = (nextRecipe: RecipeValues): RecipeValues => ({
    ...nextRecipe,
    dateStamp: recipe.dateStamp,
    dateStyle: recipe.dateStyle,
    dateColor: recipe.dateColor,
    datePosition: recipe.datePosition,
    crop: recipe.crop,
    flashFired: recipe.flashFired,
    ...(recipe.raw ? { raw: recipe.raw } : {}),
    ...(recipe.depth ? { depth: { ...recipe.depth } } : {}),
    ...(recipe.tonePad ? { tonePad: { ...recipe.tonePad } } : {}),
    ...(recipe.hsl ? { hsl: recipe.hsl } : {}),
    ...(recipe.splitTone ? { splitTone: recipe.splitTone } : {}),
    ...(recipe.curve ? { curve: recipe.curve } : {}),
    ...(recipe.clarity !== undefined ? { clarity: recipe.clarity } : {}),
    ...(recipe.sharpen !== undefined ? { sharpen: recipe.sharpen } : {}),
    ...(recipe.skinFinish !== undefined ? { skinFinish: recipe.skinFinish } : {}),
    ...(recipe.chromaticAberration !== undefined ? { chromaticAberration: recipe.chromaticAberration } : {}),
    ...(recipe.grainSize !== undefined ? { grainSize: recipe.grainSize } : {}),
    autoTone: recipe.autoTone,
    ...(recipe.autoToneEnabled !== undefined ? { autoToneEnabled: recipe.autoToneEnabled } : {}),
    opticsSeed: recipe.opticsSeed ?? getOpticsSeed(photo.id),
  });

  const effectiveAutoTone = recipe.autoTone ?? photo.autoTone;
  const smartAutoActive = Boolean(effectiveAutoTone) && recipe.autoToneEnabled !== false;

  const handleToggleSmartAuto = async () => {
    if (autoAnalyzing) return;
    setOriginal(false);
    if (smartAutoActive) {
      commitRecipe({ ...recipe, autoToneEnabled: false });
      void triggerSelectionHaptic();
      return;
    }
    if (effectiveAutoTone) {
      commitRecipe({ ...recipe, autoTone: effectiveAutoTone, autoToneEnabled: true });
      void triggerSelectionHaptic();
      return;
    }
    // On-demand Smart Light analysis for older Roll items lacking autoTone
    setAutoAnalyzing(true);
    try {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.src = photo.originalDataUrl;
      await img.decode();
      const maskImg = photo.subjectMaskDataUrl
        ? await loadSubjectMaskImage(photo.subjectMaskDataUrl).catch(() => undefined)
        : undefined;
      const computed = analyzeAutoTone(img, maskImg, {
        flashFired: Boolean(recipe.flashFired),
        frontCamera: false,
      });
      if (computed) {
        commitRecipe({ ...recipe, autoTone: computed, autoToneEnabled: true });
        void triggerSelectionHaptic();
      }
    } catch {
      // Keep photo untouched if decode fails
    } finally {
      setAutoAnalyzing(false);
    }
  };

  const handleImportCube = async (file: File) => {
    const lutAccess = getCustomLutAccess?.();
    if (lutAccess && !lutAccess.allowed) {
      onOpenPro({ source: "custom-lut-quota", remaining: 0, limit: lutAccess.limit ?? undefined });
      return;
    }
    try {
      const text = await file.text();
      const parsed = parseCubeLutFile(text);
      const customLutData = encodeLut33ToBase64(parsed.lut33);
      const customLutName = parsed.title || file.name.replace(/\.cube$/i, "");
      const nextRecipe: RecipeValues = {
        ...withPreservedMetadata(createLookRecipe(recipe.stock, { kind: "original" }, recipe.dateStamp)),
        engineVersion: 3,
        customLutData,
        customLutName,
      };
      setOriginal(false);
      commitRecipe(nextRecipe);
      onSaveLook?.(customLutName, nextRecipe);
      onCommitCustomLut?.();
      void triggerSelectionHaptic();
    } catch {
      setExportError("Couldn't read that .cube LUT file.");
    }
  };

  const switchStock = (id: FilmStockId) => {
    setOriginal(false);
    if (!dualPreset) {
      if (recipe.engineVersion !== 3 || id !== recipe.stock || !stockLook || recipe.customLutData) {
        const nextBase = createDefaultRecipe(id, recipe.dateStamp);
        commitRecipe(withPreservedMetadata({
          ...nextBase,
          ...(recipe.mood ? { mood: recipe.mood } : {}),
          ...(recipe.tone ? { tone: recipe.tone } : {}),
          optics: recipe.optics,
          opticsIntensity: recipe.opticsIntensity,
        }));
      }
      void triggerSelectionHaptic();
      setStockPicker(false);
      return;
    }
    const nextLayers = updateLookLayers(activeLayers, { kind: "stock" }, true, { keepIfSameStock: id !== recipe.stock });
    commitRecipe(withPreservedMetadata(createLayeredLookRecipe(id, nextLayers, recipe.dateStamp, opticsIntensity)));
    void triggerSelectionHaptic();
  };

  const openStockPicker = (targetSection?: (typeof filmSections)[number]) => {
    if (targetSection) {
      setFilmSection(targetSection);
    } else if (recipe.customLutData) {
      setFilmSection("Saved");
    } else if (stockLook && cinemaTabStocks.some((s) => s.id === recipe.stock)) {
      setFilmSection("Cinema");
    } else if (stockLook && bwTabStocks.some((s) => s.id === recipe.stock)) {
      setFilmSection("B&W");
    } else {
      setFilmSection("Film");
    }
    if (targetSection === "Optics") {
      if (recipe.optics?.flare && !recipe.optics?.leak) setOpticCategory("flare");
      else if (recipe.optics?.lens && !recipe.optics?.leak) setOpticCategory("lens");
      else setOpticCategory("leak");
    }
    setStockPicker(true);
  };

  const applyFinishingWash = (wash: { kind: "none" } | { kind: "mood"; id: FilmMoodId } | { kind: "tone"; id: FilmToneId }) => {
    setOriginal(false);
    if (wash.kind === "none") {
      const next: RecipeValues = { ...recipe };
      delete next.mood;
      delete next.tone;
      commitRecipe(next);
      void triggerSelectionHaptic();
      return;
    }
    if (wash.kind === "mood") {
      const togglingOff = recipe.mood === wash.id;
      if (stockLook) {
        const next: RecipeValues = { ...recipe, engineVersion: 3 };
        if (togglingOff) delete next.mood;
        else {
          next.mood = wash.id;
          delete next.tone;
        }
        commitRecipe(next);
      } else {
        commitRecipe(withPreservedMetadata(
          togglingOff
            ? createLookRecipe(recipe.stock, { kind: "original" }, recipe.dateStamp)
            : createLookRecipe(recipe.stock, { kind: "mood", id: wash.id }, recipe.dateStamp),
        ));
      }
      void triggerSelectionHaptic();
      return;
    }
    const togglingOff = recipe.tone === wash.id;
    if (stockLook) {
      const next: RecipeValues = { ...recipe, engineVersion: 3 };
      if (togglingOff) delete next.tone;
      else {
        next.tone = wash.id;
        delete next.mood;
      }
      commitRecipe(next);
    } else {
      commitRecipe(withPreservedMetadata(
        togglingOff
          ? createLookRecipe(recipe.stock, { kind: "original" }, recipe.dateStamp)
          : createLookRecipe(recipe.stock, { kind: "tone", id: wash.id }, recipe.dateStamp),
      ));
    }
    void triggerSelectionHaptic();
  };

  const changeLook = (look: CameraLook) => {
    setOriginal(false);
    const next = !dualPreset
      ? withPreservedMetadata(createLookRecipe(recipe.stock, look, recipe.dateStamp))
      : withPreservedMetadata(
          createLayeredLookRecipe(
            recipe.stock,
            updateLookLayers(activeLayers, look, true),
            recipe.dateStamp,
            opticsIntensity,
          ),
        );
    commitRecipe(look.kind === "original" ? { ...next, autoToneEnabled: false } : next);
    void triggerSelectionHaptic();
  };

  const previewOptic = (id?: FilmOpticId): RecipeValues => {
    const next = selectOpticLayer(activeLayers, opticCategory, id, dualPreset);
    const sameActive = id !== undefined && recipe.optics?.[opticCategory] === id;
    const strength = id
      ? (sameActive ? opticsIntensity : getOpticDefaultIntensity(id))
      : opticsIntensity;
    const { base, mood, tone, optics } = createLayeredLookRecipe(recipe.stock, next, recipe.dateStamp, strength);
    return {
      ...recipe,
      base,
      mood,
      tone,
      optics,
      opticsIntensity: optics ? strength : undefined,
      opticsSeed: optics ? recipe.opticsSeed ?? getOpticsSeed(photo.id) : undefined,
    };
  };

  const applySaved = (saved: SavedLookPreset) => {
    setOriginal(false);
    commitRecipe(withPreservedMetadata(saved.recipe));
    void triggerSelectionHaptic();
  };

  const handleApplyCrop = (nextCrop: RecipeCrop | undefined) => {
    setOriginal(false);
    const next: RecipeValues = { ...recipe };
    if (nextCrop) next.crop = nextCrop;
    else delete next.crop;
    commitRecipe(next);
    setCropOpen(false);
  };

  const getLayerBadge = (matcher: (layer: (typeof activeLayers)[number]) => boolean) => {
    if (!dualPreset) return undefined;
    const idx = activeLayers.findIndex(matcher);
    return idx >= 0 ? idx + 1 : undefined;
  };

  const safeDur = Math.max(0.25, effectiveDuration || 1);
  const trimInPct = effectiveDuration > 0 ? Math.max(0, Math.min(92, (effectiveTrimStart / safeDur) * 100)) : 0;
  const trimOutPct = effectiveDuration > 0 ? Math.max(trimInPct + 5, Math.min(100, (effectiveTrimEnd / safeDur) * 100)) : 100;
  const playheadPct = effectiveDuration > 0 ? Math.max(trimInPct, Math.min(trimOutPct, (videoTime / safeDur) * 100)) : 0;
  const activeScrubModeRef = useRef<"scrub" | "in" | "out" | null>(null);

  const timeFromClientX = (clientX: number): number => {
    const track = filmstripRef.current;
    if (!track || safeDur <= 0) return 0;
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    const pct = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return Number((pct * safeDur).toFixed(2));
  };

  const clampPan = (x: number, y: number, scale: number, el: HTMLElement | null) => {
    if (scale <= 1.01) return { x: 0, y: 0 };
    const rect = el?.getBoundingClientRect();
    const maxX = Math.max(120, rect?.width || 360) * (scale - 1) * 0.5;
    const maxY = Math.max(120, rect?.height || 480) * (scale - 1) * 0.5;
    return {
      x: Math.max(-maxX, Math.min(maxX, x)),
      y: Math.max(-maxY, Math.min(maxY, y)),
    };
  };

  const handlePhotoStagePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (isVideo) return;
    stagePointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (stagePointersRef.current.size === 1) {
      swipeStartRef.current = { x: event.clientX, y: event.clientY, time: Date.now() };
      if (zoom > 1) {
        setIsGesturing(true);
        panBaseRef.current = { startX: event.clientX, startY: event.clientY, panX: pan.x, panY: pan.y };
      } else {
        panBaseRef.current = null;
      }
      pinchBaseRef.current = null;
    } else if (stagePointersRef.current.size === 2) {
      swipeStartRef.current = null;
      panBaseRef.current = null;
      const pts = Array.from(stagePointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      pinchBaseRef.current = { dist: Math.max(1, dist), zoom };
      setIsGesturing(true);
    }
  };

  const handlePhotoStagePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (isVideo || !stagePointersRef.current.has(event.pointerId)) return;
    stagePointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (stagePointersRef.current.size >= 2 && pinchBaseRef.current) {
      const pts = Array.from(stagePointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const nextZoom = Math.max(1, Math.min(4, pinchBaseRef.current.zoom * (dist / pinchBaseRef.current.dist)));
      setZoom(nextZoom);
      if (nextZoom <= 1.01) {
        setPan({ x: 0, y: 0 });
      } else {
        setPan((prev) => clampPan(prev.x, prev.y, nextZoom, event.currentTarget));
      }
      return;
    }
    if (stagePointersRef.current.size === 1 && zoom > 1 && panBaseRef.current) {
      const dx = event.clientX - panBaseRef.current.startX;
      const dy = event.clientY - panBaseRef.current.startY;
      setPan(clampPan(panBaseRef.current.panX + dx, panBaseRef.current.panY + dy, zoom, event.currentTarget));
    }
  };

  const handlePhotoStagePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (isVideo) return;
    const wasMulti = stagePointersRef.current.size >= 2;
    stagePointersRef.current.delete(event.pointerId);
    if (stagePointersRef.current.size < 2) {
      pinchBaseRef.current = null;
    }
    if (stagePointersRef.current.size === 0) {
      setIsGesturing(false);
      panBaseRef.current = null;
    }
    if (wasMulti) {
      swipeStartRef.current = null;
      return;
    }
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    const dt = Date.now() - start.time;
    if (Math.hypot(dx, dy) < 12 && dt < 320) {
      const now = Date.now();
      const prevTap = lastTapRef.current;
      if (prevTap && now - prevTap.time < 300 && Math.hypot(event.clientX - prevTap.x, event.clientY - prevTap.y) < 24) {
        lastTapRef.current = null;
        window.clearTimeout(singleTapTimerRef.current);
        const nextZoom = zoom > 1.05 ? 1 : 2.5;
        setZoom(nextZoom);
        setPan({ x: 0, y: 0 });
        void triggerSelectionHaptic();
        return;
      }
      lastTapRef.current = { time: now, x: event.clientX, y: event.clientY };
      if (toolGroup === "Depth" && hasHardwareDepth && zoom <= 1.05) {
        const photoEl = event.currentTarget.querySelector(".develop-photo") ?? event.currentTarget;
        const rect = photoEl.getBoundingClientRect();
        if (rect.width > 1 && rect.height > 1) {
          const fx = Math.max(0.02, Math.min(0.98, (event.clientX - rect.left) / rect.width));
          const fy = Math.max(0.02, Math.min(0.98, (event.clientY - rect.top) / rect.height));
          setOriginal(false);
          updateDepthBokeh({
            aperture: hasActiveDepth ? depthAperture : 2.8,
            focusX: fx,
            focusY: fy,
          });
          setFocusReticle({ x: fx, y: fy });
          window.clearTimeout(focusReticleTimerRef.current);
          focusReticleTimerRef.current = window.setTimeout(() => setFocusReticle(null), 1100);
          void triggerSelectionHaptic();
        }
        return;
      }
      if (zoom <= 1.01) {
        window.clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = window.setTimeout(() => {
          setHudMinimized((prev) => !prev);
          void triggerSelectionHaptic();
        }, 260);
      }
      return;
    }
    if (zoom > 1) return;
    if (Math.abs(dx) < 52 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
    if (dx > 0 && onPrevPhoto) {
      onPrevPhoto();
      void triggerSelectionHaptic();
    } else if (dx < 0 && onNextPhoto) {
      onNextPhoto();
      void triggerSelectionHaptic();
    }
  };

  const handlePhotoStagePointerCancel = (event: React.PointerEvent<HTMLDivElement>) => {
    stagePointersRef.current.delete(event.pointerId);
    if (stagePointersRef.current.size === 0) {
      setIsGesturing(false);
      pinchBaseRef.current = null;
      panBaseRef.current = null;
      swipeStartRef.current = null;
    }
  };

  return (
    <main
      className="screen-dark-locked editor-screen develop-screen develop-spatial"
      data-minimized={hudMinimized ? "" : undefined}
      data-is-photo={!isVideo ? "" : undefined}
      data-stamp-open={stampOpen ? "" : undefined}
    >
      <div className="editor-content">
        <img className="develop-backdrop" src={photo.originalDataUrl} alt="" />
        {isVideo ? (
          <FilmVideoCanvas
            ref={videoCanvasRef}
            photo={videoPhoto}
            recipe={recipe}
            showOriginal={original}
            playing={videoPlaying && !exporting && !savingDirect}
            muted={effectiveMuted}
            seekTime={videoSeekTime}
            gateWeave={effectiveGateWeave}
            shutterFlicker={effectiveShutterFlicker}
            trimStart={effectiveTrimStart}
            trimEnd={effectiveTrimEnd > 0 ? effectiveTrimEnd : undefined}
            fitSource
            className="develop-photo"
            onTimeUpdate={(timeSec, dur) => {
              setVideoTime(timeSec);
              if (dur > 0 && Math.abs(dur - videoDuration) > 0.05) setVideoDuration(dur);
            }}
            onPlayingChange={setVideoPlaying}
            onReady={({ durationSec }) => {
              if (durationSec > 0) setVideoDuration(durationSec);
            }}
          />
        ) : (
          <div
            className={`develop-zoom-layer${isGesturing ? " is-gesturing" : ""}`}
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: "center center",
            }}
            onPointerDown={handlePhotoStagePointerDown}
            onPointerMove={handlePhotoStagePointerMove}
            onPointerUp={handlePhotoStagePointerUp}
            onPointerCancel={handlePhotoStagePointerCancel}
          >
            <FilmCanvas
              sourceUrl={depthPreviewSrc ?? rawPreviewSrc ?? photo.originalDataUrl}
              subjectMaskUrl={photo.subjectMaskDataUrl}
              createdAt={effectiveStampDate}
              recipe={recipe}
              showOriginal={original}
              fitSource
              className="develop-photo"
            />
            {livePlaying && (photo.livePhotoWebPath || photo.livePhotoVideoUri) && (
              <video
                src={photo.livePhotoWebPath ?? (photo.livePhotoVideoUri ? Capacitor.convertFileSrc(photo.livePhotoVideoUri) : undefined)}
                autoPlay
                playsInline
                className="develop-photo develop-live-video"
                style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain", pointerEvents: "none" }}
                onEnded={() => setLivePlaying(false)}
              />
            )}
            {toolGroup === "Depth" && focusReticle && !original && (
              <span
                className="develop-depth-reticle"
                aria-hidden="true"
                style={{ left: `${(focusReticle.x * 100).toFixed(1)}%`, top: `${(focusReticle.y * 100).toFixed(1)}%` }}
              />
            )}
            {splitCompare && !original && (
              <FilmCanvas
                sourceUrl={photo.originalDataUrl}
                subjectMaskUrl={photo.subjectMaskDataUrl}
                createdAt={effectiveStampDate}
                recipe={recipe}
                showOriginal
                preserveCropOnOriginal
                fitSource
                className="develop-photo develop-photo-split-orig"
                style={{ clipPath: `inset(0 ${((1 - splitPos) * 100).toFixed(2)}% 0 0)` }}
              />
            )}
          </div>
        )}
        <div className="develop-shade" aria-hidden="true" />
        {!isVideo && (photo.livePhotoWebPath || photo.livePhotoVideoUri) && !hudMinimized && (
          <button
            type="button"
            className={`liquid-glass develop-live-pill${livePlaying ? " is-playing" : ""}`}
            style={{
              position: "absolute",
              top: "calc(var(--top-inset) + 56px)",
              left: "16px",
              zIndex: 8,
              padding: "4px 10px",
              borderRadius: "999px",
              fontSize: "10px",
              fontWeight: 700,
              letterSpacing: "0.08em",
              color: livePlaying ? "#111216" : "#ffe2a4",
              background: livePlaying ? "rgba(255, 214, 102, 0.94)" : "rgba(14, 17, 24, 0.54)",
            }}
            aria-label={livePlaying ? "Stop Live Photo playback" : "Play Live Photo"}
            aria-pressed={livePlaying}
            onClick={() => {
              setLivePlaying((v) => !v);
              void triggerSelectionHaptic();
            }}
          >
            LIVE
          </button>
        )}
        {!isVideo && splitCompare && !original && (
          <div
            className="develop-split-overlay"
            role="slider"
            aria-label="Before and after split divider"
            aria-valuemin={5}
            aria-valuemax={95}
            aria-valuenow={Math.round(splitPos * 100)}
            tabIndex={0}
            style={zoom > 1 ? { pointerEvents: "none" } : undefined}
            onPointerDown={(event) => {
              if (zoom > 1) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              const rect = event.currentTarget.getBoundingClientRect();
              if (rect.width > 0) {
                setSplitPos(Math.max(0.05, Math.min(0.95, (event.clientX - rect.left) / rect.width)));
              }
            }}
            onPointerMove={(event) => {
              if (zoom > 1) return;
              if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
              const rect = event.currentTarget.getBoundingClientRect();
              if (rect.width > 0) {
                setSplitPos(Math.max(0.05, Math.min(0.95, (event.clientX - rect.left) / rect.width)));
              }
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowLeft") setSplitPos((p) => Math.max(0.05, p - 0.05));
              if (event.key === "ArrowRight") setSplitPos((p) => Math.min(0.95, p + 0.05));
            }}
          >
            <div className="develop-split-line" style={{ left: `${(splitPos * 100).toFixed(2)}%` }}>
              <span className="develop-split-handle" aria-hidden="true">
                <Columns2 size={13} strokeWidth={2} />
              </span>
            </div>
            <span className="develop-split-tag is-left">Original</span>
            <span className="develop-split-tag is-right">{recipe.customLutName ?? displayedLook}</span>
          </div>
        )}
        <div
          className="develop-swipe-zone"
          aria-hidden="true"
          style={!isVideo ? { touchAction: "none" } : undefined}
          onPointerDown={(event) => {
            if (!isVideo) {
              handlePhotoStagePointerDown(event);
              return;
            }
            swipeStartRef.current = { x: event.clientX, y: event.clientY, time: Date.now() };
          }}
          onPointerMove={(event) => {
            if (!isVideo) handlePhotoStagePointerMove(event);
          }}
          onPointerUp={(event) => {
            if (!isVideo) {
              handlePhotoStagePointerUp(event);
              return;
            }
            const start = swipeStartRef.current;
            swipeStartRef.current = null;
            if (!start) return;
            const dx = event.clientX - start.x;
            const dy = event.clientY - start.y;
            const dt = Date.now() - start.time;
            if (Math.hypot(dx, dy) < 12 && dt < 320) {
              const next = videoCanvasRef.current ? videoCanvasRef.current.togglePlay() : !videoPlaying;
              setVideoPlaying(next);
              void triggerSelectionHaptic();
              return;
            }
            if (Math.abs(dx) < 52 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
            if (dx > 0 && onPrevPhoto) {
              onPrevPhoto();
              void triggerSelectionHaptic();
            } else if (dx < 0 && onNextPhoto) {
              onNextPhoto();
              void triggerSelectionHaptic();
            }
          }}
          onPointerCancel={(event) => {
            if (!isVideo) handlePhotoStagePointerCancel(event);
            swipeStartRef.current = null;
          }}
        />

        <header className="editor-header">
          <div className="develop-header-left">
            <button type="button" className="liquid-glass develop-top-orb" onClick={onBack} aria-label="Back">
              <ChevronLeft size={18} />
            </button>
            <button
              type="button"
              className="liquid-glass develop-top-orb"
              aria-label={hudMinimized ? "Show controls" : "Minimize controls for full preview"}
              aria-pressed={hudMinimized}
              onClick={() => { setHudMinimized((prev) => !prev); void triggerSelectionHaptic(); }}
            >
              {hudMinimized ? <Minimize2 size={15} aria-hidden="true" /> : <Maximize2 size={15} aria-hidden="true" />}
            </button>
          </div>

          <div className="develop-header-center">
            <h1 className="sr-only">Develop</h1>
            <button
              type="button"
              className="liquid-glass liquid-pill develop-look-pill"
              aria-label={`Film settings: ${displayedLook}`}
              onClick={() => openStockPicker()}
            >
              <span className="develop-emulsion-dot" data-original={originalLook ? "" : undefined} aria-hidden="true" />
              <span>{recipe.customLutName ?? displayedLook}</span>
              <ChevronDown size={12} strokeWidth={1.9} aria-hidden="true" />
            </button>
          </div>

          <div className="develop-header-right">
            {!hudMinimized && (
              <button
                type="button"
                className="develop-save-pill"
                aria-label={isVideo ? "Export graded video" : "Save to Photos"}
                disabled={savingDirect || exporting}
                onClick={() => void saveDirectToPhotos()}
              >
                {savedDirectNotice ? (
                  <>
                    <Check size={13} aria-hidden="true" />
                    <span>Saved</span>
                  </>
                ) : (
                  <span>Save</span>
                )}
              </button>
            )}
            <button
              type="button"
              className="liquid-glass develop-top-orb"
              aria-label={isVideo ? "Share video" : "Share Photo"}
              disabled={exporting || savingDirect}
              onClick={() => setExportOpen(true)}
            >
              <Share2 size={15} aria-hidden="true" />
            </button>
          </div>
        </header>

        {(exportError || (savedDirectNotice && !savingDirect)) && (
          <TopNotificationPill
            placement="below-header"
            dark
            role={exportError ? "alert" : "status"}
            tone={exportError ? "danger" : "success"}
            icon={exportError ? "alert" : "check"}
            message={exportError || savedDirectNotice}
            onDismiss={() => {
              if (exportError) setExportError("");
              else setSavedDirectNotice("");
            }}
          />
        )}

        {hudMinimized && (
          <div className="hud-restore-bar">
            {videoExportProgress !== null ? (
              <div className="liquid-glass flex items-center justify-between gap-3 rounded-full px-3.5 py-2 text-xs text-white" role="status">
                <span>Exporting graded video · {Math.round(videoExportProgress * 100)}%</span>
                <button
                  type="button"
                  className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-semibold"
                  onClick={() => videoExportAbortRef.current?.abort()}
                >
                  <X size={12} aria-hidden="true" /> Cancel
                </button>
              </div>
            ) : savingDirect ? (
              <p className="editor-note text-center" role="status">
                Saving to Photos…
              </p>
            ) : null}
            <div className="hud-restore-pills">
              <button
                type="button"
                className="liquid-glass liquid-pill hud-restore-save"
                aria-label={isVideo ? "Export graded video" : "Save to Photos"}
                disabled={savingDirect || exporting}
                onClick={() => void saveDirectToPhotos()}
              >
                {savedDirectNotice ? <Check size={14} aria-hidden="true" /> : <Download size={14} aria-hidden="true" />}
                <span>{savedDirectNotice ? "Saved" : "Save"}</span>
              </button>
              <button
                type="button"
                className="liquid-glass liquid-pill hud-restore-btn"
                aria-label="Show controls"
                onClick={() => { setHudMinimized(false); void triggerSelectionHaptic(); }}
              >
                <SlidersHorizontal size={14} aria-hidden="true" />
                <span>Controls</span>
              </button>
            </div>
          </div>
        )}

        {!hudMinimized && (
        <div className="develop-dock">
          {photo.parentRecipe && <p className="editor-note">Remix of {photo.parentRecipe.title} by @{photo.parentRecipe.authorHandle}</p>}
          {videoExportProgress !== null ? (
            <div className="liquid-glass flex items-center justify-between gap-3 rounded-full px-3.5 py-2 text-xs text-white" role="status">
              <span>Exporting graded video · {Math.round(videoExportProgress * 100)}%</span>
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-semibold"
                onClick={() => videoExportAbortRef.current?.abort()}
              >
                <X size={12} aria-hidden="true" /> Cancel
              </button>
            </div>
          ) : (exporting || savingDirect) ? (
            <p className="editor-note text-center" role="status">{savingDirect ? "Saving to Photos…" : isVideo ? "Preparing video…" : "Preparing photo…"}</p>
          ) : null}

          <div className="develop-utility-row" role="group" aria-label="Preview controls">
            <div className="develop-utility-group">
              <button
                type="button"
                className="liquid-glass develop-utility-pill is-compare"
                aria-label="Compare with original"
                aria-pressed={original}
                onPointerDown={(event) => {
                  if (event.button !== 0) return;
                  event.currentTarget.setPointerCapture(event.pointerId);
                  setOriginal(true);
                }}
                onLostPointerCapture={() => setOriginal(false)}
                onPointerUp={() => setOriginal(false)}
                onPointerCancel={() => setOriginal(false)}
                onBlur={() => setOriginal(false)}
                onClick={(event) => { if (event.detail === 0) setOriginal(!original); }}
              >
                <Contrast size={14} strokeWidth={1.85} aria-hidden="true" />
                <span>Original</span>
              </button>

              {!isVideo && (
                <button
                  type="button"
                  className="liquid-glass develop-utility-pill is-icon-only"
                  aria-label="Toggle split before and after compare"
                  aria-pressed={splitCompare}
                  onClick={() => {
                    setSplitCompare((prev) => !prev);
                    void triggerSelectionHaptic();
                  }}
                >
                  <Columns2 size={14} strokeWidth={1.85} aria-hidden="true" />
                </button>
              )}

              {!isVideo && (
                <button
                  type="button"
                  className="liquid-glass develop-utility-pill is-auto"
                  aria-label="Smart Light Auto Enhance"
                  aria-pressed={smartAutoActive}
                  disabled={autoAnalyzing}
                  onClick={() => void handleToggleSmartAuto()}
                >
                  <Sparkles size={13} strokeWidth={1.85} aria-hidden="true" />
                  <span>Auto</span>
                  <span className="develop-auto-dot" aria-hidden="true" />
                </button>
              )}
            </div>

            {exportAccess?.showPill && exportAccess.pillText && (
              <button
                type="button"
                className={`export-quota-pill${exportAccess.isLastFree || exportAccess.remaining === 0 ? " is-warn" : ""}`}
                onClick={() => {
                  onOpenPro({
                    source:
                      exportAccess.paywallSource ??
                      (exportAccess.cycle === "guest-daily" ? "guest-daily-quota" : "export-quota"),
                    remaining: exportAccess.remaining ?? undefined,
                    limit: exportAccess.limit ?? undefined,
                  });
                  void triggerSelectionHaptic();
                }}
              >
                <span className="export-quota-pill-dot" aria-hidden="true" />
                <span>{exportAccess.pillText}</span>
              </button>
            )}

            {isVideo && (
              <button
                type="button"
                className={`liquid-glass develop-utility-pill develop-sound-pill${effectiveMuted ? " is-muted" : ""}`}
                aria-label={effectiveMuted ? "Unmute sound" : "Mute sound"}
                aria-pressed={!effectiveMuted}
                onClick={() => {
                  const nextMuted = !effectiveMuted;
                  videoCanvasRef.current?.setMuted(nextMuted);
                  patchVideoMeta({ muted: nextMuted });
                  void triggerSelectionHaptic();
                }}
              >
                {effectiveMuted ? <VolumeX size={14} strokeWidth={1.85} aria-hidden="true" /> : <Volume2 size={14} strokeWidth={1.85} aria-hidden="true" />}
                <span>Sound</span>
              </button>
            )}
          </div>

          {isVideo && (
            <div
              className="liquid-glass develop-edge-scrubber"
              role="region"
              aria-label="Video timeline and trim"
            >
              <div className="develop-scrub-transport">
                <button
                  type="button"
                  className="develop-scrub-play"
                  aria-label={videoPlaying ? "Pause video" : "Play video"}
                  onClick={() => {
                    const next = videoCanvasRef.current ? videoCanvasRef.current.togglePlay() : !videoPlaying;
                    setVideoPlaying(next);
                    void triggerSelectionHaptic();
                  }}
                >
                  {videoPlaying ? <Pause size={11} aria-hidden="true" /> : <Play size={11} fill="currentColor" aria-hidden="true" />}
                </button>
                <span className="develop-scrub-time">
                  {formatVideoDuration(videoTime)} <span>/ {formatVideoDuration(effectiveDuration)}</span>
                </span>
              </div>

              <div
                ref={filmstripRef}
                className="develop-filmstrip-track"
                onPointerDown={(event) => {
                  if (event.target instanceof Element && event.target.closest(".develop-trim-handle")) return;
                  activeScrubModeRef.current = "scrub";
                  event.currentTarget.setPointerCapture(event.pointerId);
                  const maxT = effectiveTrimEnd > effectiveTrimStart ? effectiveTrimEnd : safeDur;
                  const target = Math.max(effectiveTrimStart, Math.min(maxT, timeFromClientX(event.clientX)));
                  setVideoTime(target);
                  setVideoSeekTime(target);
                  videoCanvasRef.current?.seek(target);
                }}
                onPointerMove={(event) => {
                  if (activeScrubModeRef.current !== "scrub") return;
                  const maxT = effectiveTrimEnd > effectiveTrimStart ? effectiveTrimEnd : safeDur;
                  const target = Math.max(effectiveTrimStart, Math.min(maxT, timeFromClientX(event.clientX)));
                  setVideoTime(target);
                  setVideoSeekTime(target);
                  videoCanvasRef.current?.seek(target);
                }}
                onPointerUp={() => { activeScrubModeRef.current = null; setVideoSeekTime(null); }}
                onPointerCancel={() => { activeScrubModeRef.current = null; setVideoSeekTime(null); }}
                onLostPointerCapture={() => { activeScrubModeRef.current = null; setVideoSeekTime(null); }}
              >
                <div className="develop-filmstrip-frames" aria-hidden="true">
                  {[16, 28, 40, 50, 60, 72, 84].map((pos) => (
                    <img
                      key={pos}
                      className="develop-filmstrip-thumb"
                      style={{ objectPosition: `${pos}% 48%` }}
                      src={photo.originalDataUrl}
                      alt=""
                    />
                  ))}
                </div>
                <div className="develop-filmstrip-dim is-left" style={{ width: `${trimInPct}%` }} aria-hidden="true" />
                <div className="develop-filmstrip-dim is-right" style={{ width: `${Math.max(0, 100 - trimOutPct)}%` }} aria-hidden="true" />
                <div
                  className="develop-trim-window"
                  style={{ left: `${trimInPct}%`, right: `${Math.max(0, 100 - trimOutPct)}%` }}
                >
                  <button
                    type="button"
                    role="slider"
                    className="develop-trim-handle is-in"
                    aria-label="Trim start"
                    aria-valuemin={0}
                    aria-valuemax={Number(Math.max(0, (effectiveTrimEnd || safeDur) - 0.25).toFixed(2))}
                    aria-valuenow={Number(effectiveTrimStart.toFixed(2))}
                    onPointerDown={(event) => {
                      event.stopPropagation();
                      activeScrubModeRef.current = "in";
                      event.currentTarget.setPointerCapture(event.pointerId);
                    }}
                    onPointerMove={(event) => {
                      if (activeScrubModeRef.current !== "in") return;
                      const maxIn = Math.max(0, (effectiveTrimEnd || safeDur) - 0.25);
                      const nextStart = Math.max(0, Math.min(maxIn, timeFromClientX(event.clientX)));
                      patchVideoMeta({ trimStart: nextStart });
                      setVideoTime(nextStart);
                      setVideoSeekTime(nextStart);
                      videoCanvasRef.current?.seek(nextStart);
                    }}
                    onPointerUp={() => { activeScrubModeRef.current = null; setVideoSeekTime(null); }}
                    onPointerCancel={() => { activeScrubModeRef.current = null; setVideoSeekTime(null); }}
                    onLostPointerCapture={() => { activeScrubModeRef.current = null; setVideoSeekTime(null); }}
                    onKeyDown={(event) => {
                      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                      event.preventDefault();
                      const delta = event.key === "ArrowRight" ? 0.1 : -0.1;
                      const maxIn = Math.max(0, (effectiveTrimEnd || safeDur) - 0.25);
                      const nextStart = Number(Math.max(0, Math.min(maxIn, effectiveTrimStart + delta)).toFixed(2));
                      patchVideoMeta({ trimStart: nextStart });
                      setVideoTime(nextStart);
                      videoCanvasRef.current?.seek(nextStart);
                    }}
                  />
                  <button
                    type="button"
                    role="slider"
                    className="develop-trim-handle is-out"
                    aria-label="Trim end"
                    aria-valuemin={Number(Math.min(safeDur, effectiveTrimStart + 0.25).toFixed(2))}
                    aria-valuemax={Number(safeDur.toFixed(2))}
                    aria-valuenow={Number((effectiveTrimEnd || safeDur).toFixed(2))}
                    onPointerDown={(event) => {
                      event.stopPropagation();
                      activeScrubModeRef.current = "out";
                      event.currentTarget.setPointerCapture(event.pointerId);
                    }}
                    onPointerMove={(event) => {
                      if (activeScrubModeRef.current !== "out") return;
                      const minOut = Math.min(safeDur, effectiveTrimStart + 0.25);
                      const nextEnd = Math.min(safeDur, Math.max(minOut, timeFromClientX(event.clientX)));
                      const previewAt = Math.max(effectiveTrimStart, nextEnd - 0.04);
                      patchVideoMeta({ trimEnd: nextEnd });
                      setVideoTime(previewAt);
                      setVideoSeekTime(previewAt);
                      videoCanvasRef.current?.seek(previewAt);
                    }}
                    onPointerUp={() => { activeScrubModeRef.current = null; setVideoSeekTime(null); }}
                    onPointerCancel={() => { activeScrubModeRef.current = null; setVideoSeekTime(null); }}
                    onLostPointerCapture={() => { activeScrubModeRef.current = null; setVideoSeekTime(null); }}
                    onKeyDown={(event) => {
                      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                      event.preventDefault();
                      const delta = event.key === "ArrowRight" ? 0.1 : -0.1;
                      const minOut = Math.min(safeDur, effectiveTrimStart + 0.25);
                      const curOut = effectiveTrimEnd || safeDur;
                      const nextEnd = Number(Math.min(safeDur, Math.max(minOut, curOut + delta)).toFixed(2));
                      const previewAt = Math.max(effectiveTrimStart, nextEnd - 0.04);
                      patchVideoMeta({ trimEnd: nextEnd });
                      setVideoTime(previewAt);
                      videoCanvasRef.current?.seek(previewAt);
                    }}
                  />
                </div>
                <span className="develop-playhead-needle" style={{ left: `${playheadPct}%` }} aria-hidden="true" />
              </div>

              <button
                type="button"
                className="develop-s8-pill"
                aria-label="Toggle Super-8 gate weave"
                aria-pressed={effectiveGateWeave}
                onClick={() => {
                  const next = !effectiveGateWeave;
                  patchVideoMeta({ gateWeave: next, shutterFlicker: next });
                  void triggerSelectionHaptic();
                }}
              >
                S8
              </button>
            </div>
          )}

          <div className="liquid-glass editor-panel develop-unified-tray">
            <div className="develop-value">
              <label htmlFor="develop-adjustment">
                {toolGroup === "RAW"
                  ? "RAW Develop"
                  : toolGroup === "Depth"
                    ? (hasHardwareDepth ? "Optical Depth" : "Subject Bokeh")
                    : colorPanel === "curve"
                      ? "Tone Curve"
                      : colorPanel === "split"
                        ? `Split Tone · ${splitZone === "shadow" ? "Shadows" : "Highlights"}`
                        : colorPanel === "hsl"
                          ? `Color Mix · ${activeHslSpec.label}`
                          : label}
              </label>
              <div className="develop-value-meta">
                <div className="develop-history-btns" role="group" aria-label="Edit history">
                  <button
                    type="button"
                    className="develop-history-btn"
                    aria-label="Undo edit"
                    disabled={past.length === 0}
                    onClick={handleUndo}
                  >
                    <Undo2 size={13} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="develop-history-btn"
                    aria-label="Redo edit"
                    disabled={future.length === 0}
                    onClick={handleRedo}
                  >
                    <Redo2 size={13} aria-hidden="true" />
                  </button>
                  {onCopyRecipe && (
                    <button
                      type="button"
                      className="develop-history-btn"
                      aria-label="Copy recipe"
                      title="Copy look"
                      onClick={() => {
                        onCopyRecipe(recipe);
                        void triggerSelectionHaptic();
                      }}
                    >
                      <Copy size={12} aria-hidden="true" />
                    </button>
                  )}
                  {copiedRecipe && (
                    <button
                      type="button"
                      className="develop-history-btn is-paste"
                      aria-label="Paste copied recipe"
                      title="Paste look"
                      onClick={pasteCopiedLook}
                    >
                      <ClipboardPaste size={12} aria-hidden="true" />
                    </button>
                  )}
                </div>
                {toolGroup === "RAW" ? (
                  hasActiveRaw ? (
                    <button
                      type="button"
                      aria-label="Reset RAW Develop"
                      className="develop-reset-btn"
                      onClick={() => {
                        setOriginal(false);
                        resetRawDevelop();
                        void triggerSelectionHaptic();
                      }}
                    >
                      <RotateCcw size={12} />
                      <span>Reset</span>
                    </button>
                  ) : null
                ) : toolGroup === "Depth" ? (
                  hasActiveDepth ? (
                    <button
                      type="button"
                      aria-label="Reset Optical Depth"
                      className="develop-reset-btn"
                      onClick={() => {
                        setOriginal(false);
                        resetDepthBokeh();
                        void triggerSelectionHaptic();
                      }}
                    >
                      <RotateCcw size={12} />
                      <span>Reset</span>
                    </button>
                  ) : null
                ) : colorPanel === "curve" ? (
                  hasActiveCurveVal ? (
                    <button
                      type="button"
                      aria-label="Reset Tone Curve"
                      className="develop-reset-btn"
                      onClick={() => {
                        setOriginal(false);
                        resetCurve();
                        void triggerSelectionHaptic();
                      }}
                    >
                      <RotateCcw size={12} />
                      <span>Reset</span>
                    </button>
                  ) : null
                ) : colorPanel === "split" ? (
                  hasActiveSplit ? (
                    <button
                      type="button"
                      aria-label="Reset Split Tone"
                      className="develop-reset-btn"
                      onClick={() => {
                        setOriginal(false);
                        resetSplitTone();
                        void triggerSelectionHaptic();
                      }}
                    >
                      <RotateCcw size={12} />
                      <span>Reset</span>
                    </button>
                  ) : null
                ) : colorPanel === "hsl" ? (
                  activeHslBandModified ? (
                    <button
                      type="button"
                      aria-label={`Reset ${activeHslSpec.label}`}
                      className="develop-reset-btn"
                      onClick={() => {
                        setOriginal(false);
                        resetHslBand(hslBand);
                        void triggerSelectionHaptic();
                      }}
                    >
                      <RotateCcw size={12} />
                      <span>Reset</span>
                    </button>
                  ) : null
                ) : currentToolValue !== currentToolDefault ? (
                  <button
                    type="button"
                    aria-label={`Reset ${label}`}
                    className="develop-reset-btn"
                    onClick={() => {
                      setOriginal(false);
                      resetTool(tool);
                      void triggerSelectionHaptic();
                    }}
                  >
                    <RotateCcw size={12} />
                    <span>Reset</span>
                  </button>
                ) : hasAnyModifiedAdjustment ? (
                  <button
                    type="button"
                    aria-label="Reset all edits"
                    className="develop-reset-btn"
                    onClick={resetAllEdits}
                  >
                    <RotateCcw size={12} />
                    <span>Reset all</span>
                  </button>
                ) : null}
                <output htmlFor="develop-adjustment">
                  {toolGroup === "RAW"
                    ? `${rawExposure >= 0 ? "+" : ""}${rawExposure.toFixed(1)} EV`
                    : toolGroup === "Depth"
                      ? (hasActiveDepth ? `f/${depthAperture.toFixed(1)}` : "Off")
                      : colorPanel === "curve"
                        ? (hasActiveCurveVal ? "Custom" : "Linear")
                        : colorPanel === "split"
                          ? `${Math.round(activeSplitAmount)}%`
                          : colorPanel === "hsl"
                            ? (activeHslValue > 0 ? `+${activeHslValue}` : String(activeHslValue))
                            : formatToolValue(activeToolSpec, currentToolValue)}
                </output>
              </div>
            </div>

            {toolGroup === "Depth" && canDepthDevelop ? (
              <div className="develop-grade-panel develop-depth-panel" role="group" aria-label="Optical Depth bokeh controls">
                <div className="develop-depth-presets" role="group" aria-label="Aperture presets">
                  {DEPTH_APERTURE_PRESETS.map((preset) => {
                    const active = preset.value >= 15.8 ? !hasActiveDepth : Math.abs(depthAperture - preset.value) < 0.15;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        className={`develop-depth-chip${active ? " is-active" : ""}`}
                        aria-pressed={active}
                        onClick={() => {
                          setOriginal(false);
                          if (preset.value >= 15.8) {
                            resetDepthBokeh();
                          } else {
                            updateDepthBokeh({ aperture: preset.value });
                          }
                          void triggerSelectionHaptic();
                        }}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
                <div className="develop-ticks">
                  <input
                    id="develop-depth-aperture"
                    aria-label="Optical bokeh aperture"
                    className="develop-range"
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={sliderFromAperture(depthAperture)}
                    onChange={(event) => {
                      const pct = Number(event.target.value);
                      const prevPct = sliderFromAperture(depthAperture);
                      if (Math.floor(pct / 4) !== Math.floor(prevPct / 4)) {
                        playDialTick();
                        void triggerMechanicalDetent(0.36);
                      }
                      setOriginal(false);
                      const nextF = apertureFromSlider(pct);
                      if (nextF >= 15.8) {
                        resetDepthBokeh();
                      } else {
                        updateDepthBokeh({ aperture: nextF });
                      }
                    }}
                  />
                </div>
                <div className="develop-depth-hint-row">
                  <span>
                    {hasHardwareDepth
                      ? "Tap anywhere on photo to shift focus plane"
                      : "Portrait subject bokeh · sharp foreground, soft background"}
                  </span>
                  {hasHardwareDepth && (Math.abs(depthFocusX - 0.5) > 0.03 || Math.abs(depthFocusY - 0.5) > 0.03) && (
                    <button
                      type="button"
                      className="develop-depth-center-btn"
                      onClick={() => {
                        updateDepthBokeh({ focusX: 0.5, focusY: 0.5 });
                        void triggerSelectionHaptic();
                      }}
                    >
                      Center
                    </button>
                  )}
                </div>
              </div>
            ) : toolGroup === "RAW" && canRawDevelop ? (
              <div className="develop-grade-panel" role="group" aria-label="RAW Develop controls">
                <div className="develop-grade-sliders">
                  <div className="develop-ticks">
                    <div className="develop-value">
                      <label htmlFor="develop-raw-exposure">Exposure</label>
                      <output htmlFor="develop-raw-exposure">{`${rawExposure >= 0 ? "+" : ""}${rawExposure.toFixed(1)} EV`}</output>
                    </div>
                    <input
                      id="develop-raw-exposure"
                      aria-label="RAW Exposure"
                      className="develop-range"
                      type="range"
                      min="-2"
                      max="2"
                      step="0.1"
                      value={rawExposure}
                      onDoubleClick={() => {
                        setOriginal(false);
                        updateRawDevelop({ exposure: 0 });
                        void triggerSelectionHaptic();
                      }}
                      onChange={(event) => {
                        const val = Math.round(Number(event.target.value) * 10) / 10;
                        setOriginal(false);
                        updateRawDevelop({ exposure: val });
                      }}
                    />
                  </div>
                  <div className="develop-ticks">
                    <div className="develop-value">
                      <label htmlFor="develop-raw-highlights">Highlights</label>
                      <output htmlFor="develop-raw-highlights">{Math.round(rawHighlights)}</output>
                    </div>
                    <input
                      id="develop-raw-highlights"
                      aria-label="RAW Highlights"
                      className="develop-range"
                      type="range"
                      min="0"
                      max="100"
                      step="1"
                      value={Math.round(rawHighlights)}
                      onDoubleClick={() => {
                        setOriginal(false);
                        updateRawDevelop({ highlights: 0 });
                        void triggerSelectionHaptic();
                      }}
                      onChange={(event) => {
                        const val = Number(event.target.value);
                        setOriginal(false);
                        updateRawDevelop({ highlights: val });
                      }}
                    />
                  </div>
                  <div className="develop-ticks">
                    <div className="develop-value">
                      <label htmlFor="develop-raw-shadows">Shadows</label>
                      <output htmlFor="develop-raw-shadows">{Math.round(rawShadows)}</output>
                    </div>
                    <input
                      id="develop-raw-shadows"
                      aria-label="RAW Shadows"
                      className="develop-range"
                      type="range"
                      min="0"
                      max="100"
                      step="1"
                      value={Math.round(rawShadows)}
                      onDoubleClick={() => {
                        setOriginal(false);
                        updateRawDevelop({ shadows: 0 });
                        void triggerSelectionHaptic();
                      }}
                      onChange={(event) => {
                        const val = Number(event.target.value);
                        setOriginal(false);
                        updateRawDevelop({ shadows: val });
                      }}
                    />
                  </div>
                  <div className="develop-ticks">
                    <div className="develop-value">
                      <label htmlFor="develop-raw-noise">Noise</label>
                      <output htmlFor="develop-raw-noise">{Math.round(rawNoise)}</output>
                    </div>
                    <input
                      id="develop-raw-noise"
                      aria-label="RAW Noise"
                      className="develop-range"
                      type="range"
                      min="0"
                      max="100"
                      step="1"
                      value={Math.round(rawNoise)}
                      onDoubleClick={() => {
                        setOriginal(false);
                        updateRawDevelop({ noise: 0 });
                        void triggerSelectionHaptic();
                      }}
                      onChange={(event) => {
                        const val = Number(event.target.value);
                        setOriginal(false);
                        updateRawDevelop({ noise: val });
                      }}
                    />
                  </div>
                </div>
              </div>
            ) : colorPanel === "curve" ? (
              <div className="develop-grade-panel" role="group" aria-label="Tone Curve controls">
                <div className="develop-grade-sliders">
                  {(
                    [
                      { key: "shadows", id: "develop-curve-shadows", label: "Shadows", value: curveShadows },
                      { key: "darks", id: "develop-curve-darks", label: "Darks", value: curveDarks },
                      { key: "lights", id: "develop-curve-lights", label: "Lights", value: curveLights },
                      { key: "highlights", id: "develop-curve-highlights", label: "Highlights", value: curveHighlights },
                    ] as const
                  ).map((row) => (
                    <div key={row.key} className="develop-ticks">
                      <div className="develop-value">
                        <label htmlFor={row.id}>{row.label}</label>
                        <output htmlFor={row.id}>{row.value > 0 ? `+${row.value}` : String(row.value)}</output>
                      </div>
                      <input
                        id={row.id}
                        aria-label={`Curve ${row.label}`}
                        className="develop-range"
                        type="range"
                        min="-100"
                        max="100"
                        step="1"
                        value={row.value}
                        onDoubleClick={() => {
                          setOriginal(false);
                          updateCurve({ [row.key]: 0 });
                          void triggerSelectionHaptic();
                        }}
                        onChange={(event) => {
                          const val = Number(event.target.value);
                          setOriginal(false);
                          updateCurve({ [row.key]: val });
                        }}
                      />
                    </div>
                  ))}
                </div>
              </div>
            ) : colorPanel === "split" ? (
              <div className="develop-grade-panel">
                <div className="develop-grade-row">
                  <div className="develop-grade-tabs" role="group" aria-label="Split tone zone">
                    <button
                      type="button"
                      aria-pressed={splitZone === "shadow"}
                      onClick={() => { setSplitZone("shadow"); void triggerSelectionHaptic(); }}
                    >
                      Shadows
                    </button>
                    <button
                      type="button"
                      aria-pressed={splitZone === "highlight"}
                      onClick={() => { setSplitZone("highlight"); void triggerSelectionHaptic(); }}
                    >
                      Highlights
                    </button>
                  </div>
                  <div className="develop-grade-swatches" role="group" aria-label="Split tone swatches">
                    {SPLIT_TONE_SWATCHES.map((sw) => {
                      const active = Math.abs(activeSplitHue - sw.hue) <= 8 && activeSplitAmount > 0;
                      return (
                        <button
                          key={sw.label}
                          type="button"
                          className="develop-swatch-dot"
                          aria-label={sw.label}
                          aria-pressed={active}
                          style={{ "--dot-color": sw.color } as React.CSSProperties}
                          onClick={() => {
                            setOriginal(false);
                            const nextAmt = activeSplitAmount > 0 ? activeSplitAmount : 32;
                            updateSplitTone(
                              splitZone === "shadow"
                                ? { shadowHue: sw.hue, shadowAmount: nextAmt }
                                : { highlightHue: sw.hue, highlightAmount: nextAmt },
                            );
                            void triggerSelectionHaptic();
                          }}
                        />
                      );
                    })}
                  </div>
                </div>
                <div className="develop-grade-sliders">
                  <div className="develop-hue-wrap">
                    <input
                      aria-label={`${splitZone === "shadow" ? "Shadow" : "Highlight"} hue`}
                      className="develop-hue-range"
                      type="range"
                      min="0"
                      max="360"
                      value={Math.round(activeSplitHue)}
                      onChange={(event) => {
                        const hue = Number(event.target.value);
                        setOriginal(false);
                        updateSplitTone(
                          splitZone === "shadow"
                            ? { shadowHue: hue, shadowAmount: activeSplitAmount > 0 ? activeSplitAmount : 28 }
                            : { highlightHue: hue, highlightAmount: activeSplitAmount > 0 ? activeSplitAmount : 28 },
                        );
                      }}
                    />
                    <span className="develop-hue-deg">{Math.round(activeSplitHue)}°</span>
                  </div>
                  <div className="develop-ticks">
                    <input
                      id="develop-adjustment"
                      aria-label={`${splitZone === "shadow" ? "Shadow" : "Highlight"} amount`}
                      className="develop-range"
                      type="range"
                      min="0"
                      max="100"
                      value={Math.round(activeSplitAmount)}
                      onChange={(event) => {
                        const amt = Number(event.target.value);
                        setOriginal(false);
                        updateSplitTone(splitZone === "shadow" ? { shadowAmount: amt } : { highlightAmount: amt });
                      }}
                    />
                  </div>
                </div>
              </div>
            ) : colorPanel === "hsl" ? (
              <div className="develop-grade-panel">
                <div className="develop-grade-row">
                  <div className="develop-hsl-dots" role="group" aria-label="Color band">
                    {HSL_BANDS.map((band) => {
                      const adj = recipe.hsl?.[band.id];
                      const mod = Boolean(adj && (Math.abs(adj.hue ?? 0) > 0.5 || Math.abs(adj.sat ?? 0) > 0.5 || Math.abs(adj.lum ?? 0) > 0.5));
                      return (
                        <button
                          key={band.id}
                          type="button"
                          className="develop-swatch-dot"
                          aria-label={band.label}
                          aria-pressed={hslBand === band.id}
                          data-modified={mod ? "" : undefined}
                          style={{ "--dot-color": band.swatch } as React.CSSProperties}
                          onClick={() => { setHslBand(band.id); void triggerSelectionHaptic(); }}
                        />
                      );
                    })}
                  </div>
                  <div className="develop-grade-seg" role="group" aria-label="HSL channel">
                    {(["hue", "sat", "lum"] as const).map((ch) => (
                      <button
                        key={ch}
                        type="button"
                        aria-pressed={hslChannel === ch}
                        data-modified={Math.abs(activeHslAdj[ch] ?? 0) > 0.5 ? "" : undefined}
                        onClick={() => { setHslChannel(ch); void triggerSelectionHaptic(); }}
                      >
                        {ch === "hue" ? "Hue" : ch === "sat" ? "Sat" : "Lum"}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="develop-ticks">
                  <input
                    id="develop-adjustment"
                    className="develop-range"
                    type="range"
                    min="-100"
                    max="100"
                    value={activeHslValue}
                    onDoubleClick={() => {
                      setOriginal(false);
                      updateHslBand(hslBand, hslChannel, 0);
                      void triggerSelectionHaptic();
                    }}
                    onChange={(event) => {
                      const val = Number(event.target.value);
                      const crossedZero =
                        (activeHslValue !== 0 && val === 0) ||
                        (activeHslValue < 0 && val > 0) ||
                        (activeHslValue > 0 && val < 0);
                      if (crossedZero) {
                        void triggerMechanicalDetent(0.85);
                        playDialTick();
                      } else if (Math.floor(val / 8) !== Math.floor(activeHslValue / 8)) {
                        void triggerMechanicalDetent(0.32);
                        playDialTick();
                      }
                      setOriginal(false);
                      updateHslBand(hslBand, hslChannel, val);
                    }}
                  />
                </div>
              </div>
            ) : (
            <div className="develop-ticks">
              <input
                id="develop-adjustment"
                className="develop-range"
                type="range"
                min="0"
                max="100"
                value={currentToolValue}
                onDoubleClick={() => {
                  setOriginal(false);
                  resetTool(tool);
                  void triggerSelectionHaptic();
                }}
                onPointerDown={(event) => {
                  if (event.pointerType !== "touch") return;
                  const now = Date.now();
                  if (now - sliderTapRef.current < 320) {
                    sliderTapRef.current = 0;
                    setOriginal(false);
                    resetTool(tool);
                    void triggerSelectionHaptic();
                    return;
                  }
                  sliderTapRef.current = now;
                }}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  const crossedDetent =
                    (currentToolValue !== currentToolDefault && value === currentToolDefault) ||
                    (currentToolValue < currentToolDefault && value > currentToolDefault) ||
                    (currentToolValue > currentToolDefault && value < currentToolDefault);
                  if (crossedDetent) {
                    void triggerMechanicalDetent(0.85);
                    playDialTick();
                  } else if (Math.floor(value / 4) !== Math.floor(currentToolValue / 4)) {
                    void triggerMechanicalDetent(0.32);
                    playDialTick();
                  }
                  setOriginal(false);
                  applyToolValue(tool, value);
                }}
              />
            </div>
            )}

            <div className="develop-param-strip" role="group" aria-label="Film adjustments">
              {visibleTools
                .filter((item) => item.group === toolGroup)
                .map(({ id, label: shortLabel, fullLabel }) => (
                  <button
                    key={id}
                    type="button"
                    className="develop-param-chip"
                    aria-label={fullLabel}
                    aria-pressed={colorPanel === null && tool === id}
                    data-modified={getToolValue(id) !== getToolDefault(id) ? "" : undefined}
                    onClick={() => { setColorPanel(null); setTool(id); setOriginal(false); void triggerSelectionHaptic(); }}
                  >
                    <span>{shortLabel}</span>
                  </button>
                ))}
              {toolGroup === "Light" && (
                <button
                  type="button"
                  className="develop-param-chip"
                  aria-label="Tone Curve"
                  aria-pressed={colorPanel === "curve"}
                  data-modified={hasActiveCurveVal ? "" : undefined}
                  onClick={() => { setColorPanel("curve"); setOriginal(false); void triggerSelectionHaptic(); }}
                >
                  <span>Curve</span>
                </button>
              )}
              {toolGroup === "Color" && (
                <>
                  <button
                    type="button"
                    className="develop-param-chip"
                    aria-label="Split Tone"
                    aria-pressed={colorPanel === "split"}
                    data-modified={hasActiveSplit ? "" : undefined}
                    onClick={() => { setColorPanel("split"); setOriginal(false); void triggerSelectionHaptic(); }}
                  >
                    <span>Split</span>
                  </button>
                  <button
                    type="button"
                    className="develop-param-chip"
                    aria-label="HSL Color Mix"
                    aria-pressed={colorPanel === "hsl"}
                    data-modified={hasActiveHslVal ? "" : undefined}
                    onClick={() => { setColorPanel("hsl"); setOriginal(false); void triggerSelectionHaptic(); }}
                  >
                    <span>HSL</span>
                  </button>
                </>
              )}
              {toolGroup === "Effects" && (
                <button
                  type="button"
                  className="develop-param-chip"
                  aria-label="Optics & light leaks"
                  aria-pressed={stockPicker && filmSection === "Optics"}
                  data-modified={hasActiveOptics ? "" : undefined}
                  onClick={() => { openStockPicker("Optics"); void triggerSelectionHaptic(); }}
                >
                  <Aperture size={12} strokeWidth={1.8} aria-hidden="true" />
                  <span>Optics</span>
                </button>
              )}
            </div>

            <div className="develop-group-tabs" role="group" aria-label="Adjustment groups">
              {visibleToolGroups.map((group) => {
                const groupTools = visibleTools.filter((item) => item.group === group);
                const hasModified =
                  groupTools.some((item) => getToolValue(item.id) !== getToolDefault(item.id)) ||
                  (group === "Light" && hasActiveCurveVal) ||
                  (group === "Color" && (hasActiveSplit || hasActiveHslVal)) ||
                  (group === "Effects" && hasActiveOptics) ||
                  (group === "Depth" && hasActiveDepth) ||
                  (group === "RAW" && hasActiveRaw);
                return (
                  <button
                    key={group}
                    type="button"
                    aria-pressed={toolGroup === group}
                    data-active-layer={hasModified ? "" : undefined}
                    onClick={() => {
                      setToolGroup(group);
                      if (
                        (colorPanel === "curve" && group !== "Light") ||
                        ((colorPanel === "split" || colorPanel === "hsl") && group !== "Color")
                      ) {
                        setColorPanel(null);
                      }
                      if (!groupTools.some((item) => item.id === tool) && groupTools[0]) {
                        setTool(groupTools[0].id);
                      }
                      setOriginal(false);
                      void triggerSelectionHaptic();
                    }}
                  >
                    {group}
                  </button>
                );
              })}
            </div>

            <div className="develop-tray-hairline" aria-hidden="true" />

            <div className="develop-bottom-tools" role="group" aria-label="Develop mode actions">
              <button
                type="button"
                className="develop-bottom-tool"
                aria-label="Crop & straighten"
                aria-pressed={cropOpen}
                data-modified={hasActiveCrop ? "" : undefined}
                onClick={() => { setCropOpen(true); void triggerSelectionHaptic(); }}
              >
                <Crop size={15} strokeWidth={1.8} aria-hidden="true" />
                <span>Crop</span>
              </button>
              <button
                type="button"
                className={`develop-bottom-tool${!cropOpen && !stampOpen ? " is-active" : ""}`}
                aria-pressed={!cropOpen && !stampOpen}
                onClick={() => { setOriginal(false); void triggerSelectionHaptic(); }}
              >
                <Sun size={15} strokeWidth={1.85} aria-hidden="true" />
                <span>Adjust</span>
              </button>
              <button
                type="button"
                className="develop-bottom-tool"
                aria-label="Date stamp"
                aria-pressed={stampOpen}
                aria-expanded={stampOpen}
                data-modified={hasDateStamp ? "" : undefined}
                onClick={() => { setStampOpen(true); void triggerSelectionHaptic(); }}
              >
                <CalendarDays size={15} strokeWidth={1.8} aria-hidden="true" />
                <span>Date</span>
              </button>
              <button
                type="button"
                className="develop-bottom-tool"
                onClick={onCompose}
              >
                <Layers2 size={15} strokeWidth={1.8} aria-hidden="true" />
                <span>Frame</span>
              </button>
            </div>
          </div>
        </div>
        )}
      </div>
      {stockPicker && (
        <GlassSheet
          title="Film settings"
          className="develop-film-sheet"
          onClose={() => setStockPicker(false)}
        >
          <div className="develop-film-sections" role="group" aria-label="Film settings categories">
            {filmSections.map((section) => {
              const hasSectionActive = section === "Film"
                ? stockLook && filmTabStocks.some((s) => s.id === recipe.stock)
                : section === "Cinema"
                  ? stockLook && cinemaTabStocks.some((s) => s.id === recipe.stock)
                  : section === "B&W"
                    ? stockLook && bwTabStocks.some((s) => s.id === recipe.stock)
                    : section === "Optics"
                      ? hasActiveOptics
                      : Boolean(recipe.customLutData);
              return (
                <button
                  type="button"
                  key={section}
                  aria-pressed={section === filmSection}
                  data-active-layer={hasSectionActive ? "" : undefined}
                  onClick={() => {
                    setFilmSection(section);
                    void triggerSelectionHaptic();
                  }}
                >
                  {section}
                </button>
              );
            })}
          </div>
          {dualPreset && (
            <p className="editor-note">Multi-layer active · {displayedLook}</p>
          )}
          {(filmSection === "Film" || filmSection === "Cinema" || filmSection === "B&W") && (
            <>
              <div
                key={filmSection}
                className="capture-film-picker capture-stock-strip"
                role="group"
                aria-label={filmSection === "Film" ? "Film stocks" : filmSection === "Cinema" ? "Cinema film stocks" : "Black and white film stocks"}
              >
                <button type="button" aria-pressed={originalLook} onClick={() => changeLook({ kind: "original" })}>
                  <span className="capture-film-thumbnail">
                    <FilmCanvas sourceUrl={photo.originalDataUrl} recipe={originalPreview} targetWidth={126} targetHeight={160} />
                  </span>
                  <span>Original</span>
                </button>
                {(filmSection === "Film" ? filmTabStocks : filmSection === "Cinema" ? cinemaTabStocks : bwTabStocks).map((film) => {
                  const active = stockLook && recipe.stock === film.id;
                  const badge = active ? getLayerBadge((layer) => layer.kind === "stock") : undefined;
                  const previewRecipe = stockPreviewRecipes.get(film.id) ?? createDefaultRecipe(film.id, false);
                  return (
                    <button
                      key={film.id}
                      type="button"
                      aria-pressed={active}
                      aria-label={`${film.name} ${film.iso}`}
                      onClick={() => switchStock(film.id)}
                    >
                      <span className="capture-film-thumbnail">
                        <FilmCanvas sourceUrl={photo.originalDataUrl} recipe={previewRecipe} targetWidth={126} targetHeight={160} />
                        {badge ? <em className="capture-layer-badge" aria-hidden="true">{badge}</em> : null}
                      </span>
                      <span>{film.name}</span>
                      <small>{film.iso}</small>
                    </button>
                  );
                })}
              </div>

              <div className="finishing-wash-section" role="region" aria-label="Wash optional modifier">
                <div className="finishing-wash-head">
                  <div className="finishing-wash-title">
                    <span>Wash</span>
                    <small>{recipe.mood || recipe.tone ? "Layered" : "Optional"}</small>
                  </div>
                </div>
                <div className="finishing-wash-strip" role="group" aria-label="Finishing wash">
                  <button
                    type="button"
                    className="finishing-wash-pill"
                    aria-pressed={!recipe.mood && !recipe.tone}
                    onClick={() => applyFinishingWash({ kind: "none" })}
                  >
                    None
                  </button>
                  {ACTIVE_FINISHING_WASHES.map((wash) => {
                    const active = wash.kind === "mood"
                      ? recipe.mood === wash.id
                      : recipe.tone === wash.id;
                    return (
                      <button
                        key={wash.key}
                        type="button"
                        className="finishing-wash-pill"
                        aria-pressed={active}
                        onClick={() => applyFinishingWash(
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
          )}

          {filmSection === "Optics" && (
            <>
              <div className="capture-panel-heading mt-2">
                <div className="capture-preset-tabs develop-optics-tabs" role="group" aria-label="Optics categories">
                  {FILM_OPTIC_GROUPS.map(({ id, label: groupLabel }) => (
                    <button key={id} type="button" aria-pressed={opticCategory === id}
                      data-active-layer={recipe.optics?.[id] ? "" : undefined}
                      onClick={() => { setOpticCategory(id); void triggerSelectionHaptic(); }}>{groupLabel}</button>
                  ))}
                </div>
              </div>
              <OpticPresetPicker category={opticCategory} source={photo.originalDataUrl}
                selected={recipe.optics?.[opticCategory]}
                strength={recipe.optics?.[opticCategory] ? opticsIntensity : undefined}
                onStrengthChange={(value) => { setOriginal(false); commitRecipe({ ...recipe, opticsIntensity: value }, true); }}
                layerBadge={getLayerBadge((layer) => layer.kind === "optic" && layer.category === opticCategory)}
                getPreviewRecipe={previewOptic}
                onSelect={(id) => {
                  setOriginal(false);
                  commitRecipe(previewOptic(id));
                  void triggerSelectionHaptic();
                }} />
            </>
          )}

          {filmSection === "Saved" && (
            <div key="saved" className="capture-film-picker capture-stock-strip" role="group" aria-label="Saved custom looks">
              <input
                ref={cubeInputRef}
                type="file"
                accept=".cube,text/plain"
                hidden
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) void handleImportCube(file);
                }}
              />
              <button
                type="button"
                onClick={() => {
                  const lutAccess = getCustomLutAccess?.();
                  if (lutAccess && !lutAccess.allowed) {
                    onOpenPro({ source: "custom-lut-quota", remaining: 0, limit: lutAccess.limit ?? undefined });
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
                <button key={item.id} type="button" onClick={() => applySaved(item)}>
                  <span className="capture-film-thumbnail">
                    <FilmCanvas sourceUrl={photo.originalDataUrl} recipe={item.recipe} targetWidth={126} targetHeight={160} />
                  </span>
                  <span>{item.name}</span>
                </button>
              ))}
            </div>
          )}
        </GlassSheet>
      )}
      {cropOpen && (
        <InteractiveCropStage
          photo={photo}
          initialCrop={recipe.crop}
          onCancel={() => setCropOpen(false)}
          onApply={handleApplyCrop}
        />
      )}
      {stampOpen && (
        <DateStampSheet
          settings={recipe}
          date={effectiveStampDate}
          customDateActive={Boolean(customStampDate)}
          onChange={(changes) => {
            setOriginal(false);
            commitRecipe({ ...recipe, ...changes });
          }}
          onDateChange={setCustomStampDate}
          onClose={() => setStampOpen(false)}
        />
      )}
      {exportOpen && (
        <GlassSheet title="Save & Share" onClose={() => setExportOpen(false)}>
          {isVideo ? (
            <>
              <p className="editor-note my-3">
                Export your graded {photo.videoMeta?.fps ?? 24}fps reel with current film look, trim, and date stamp.
              </p>
              <div className="grid gap-2">
                <button
                  type="button"
                  className="control-primary w-full"
                  onClick={() => void exportGradedVideo("save")}
                >
                  <Download size={16} aria-hidden="true" /> Export Graded Video
                </button>
                {Capacitor.isNativePlatform() && (
                  <button
                    type="button"
                    className="control-quiet w-full"
                    onClick={() => void exportGradedVideo("share")}
                  >
                    <Share2 size={15} aria-hidden="true" /> Share Graded Video
                  </button>
                )}
              </div>
            </>
          ) : (
            <div className="grid gap-3 pt-3">
              <button
                type="button"
                className="control-primary w-full"
                onClick={() => {
                  setExportOpen(false);
                  void saveDirectToPhotos();
                }}
              >
                <Download size={16} aria-hidden="true" /> Save to Photos
              </button>
              <div className="sheet-hairline-list">
                {photo.rawFileUri && (
                  <button
                    type="button"
                    className="sheet-hairline-row"
                    onClick={() => void saveRawDngToPhotos()}
                  >
                    <span>Save RAW (DNG)</span>
                    <span className="sheet-hairline-meta">
                      DNG
                      <ChevronRight size={14} aria-hidden="true" />
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  className="sheet-hairline-row"
                  onClick={() => void exportPhoto("standard")}
                >
                  <span>Share Standard</span>
                  <span className="sheet-hairline-meta">
                    up to {FREE_PHOTO_MAX_EDGE} px
                    <ChevronRight size={14} aria-hidden="true" />
                  </span>
                </button>
                <button
                  type="button"
                  className="sheet-hairline-row"
                  onClick={() => void exportPhoto("high")}
                >
                  <span>Share Full Resolution</span>
                  <span className="sheet-hairline-meta">
                    Native
                    <ChevronRight size={14} aria-hidden="true" />
                  </span>
                </button>
                <button
                  type="button"
                  className="sheet-hairline-row"
                  onClick={() => void exportBeforeAfterClip("share")}
                >
                  <span className="sheet-hairline-label">
                    <Play size={15} aria-hidden="true" />
                    <span>Before / After Wipe Clip (3s)</span>
                  </span>
                  <span className="sheet-hairline-meta">
                    Reels · Threads
                    <ChevronRight size={14} aria-hidden="true" />
                  </span>
                </button>
                <button
                  type="button"
                  className="sheet-hairline-row"
                  onClick={() => {
                    setExportOpen(false);
                    setRecipeCardOpen(true);
                  }}
                >
                  <span className="sheet-hairline-label">
                    <QrCode size={15} aria-hidden="true" />
                    <span>Share Recipe Card + QR</span>
                  </span>
                  <span className="sheet-hairline-meta">
                    <ChevronRight size={14} aria-hidden="true" />
                  </span>
                </button>
              </div>
            </div>
          )}
        </GlassSheet>
      )}
      {recipeCardOpen && (
        <RecipeCardSheet
          photoUrl={photo.originalDataUrl}
          recipe={photo.recipe}
          initialName={photo.caption}
          authorHandle={authorHandle}
          capturedAt={photo.createdAt}
          onClose={() => setRecipeCardOpen(false)}
        />
      )}
    </main>
  );
}
