import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from "react";
import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share as NativeShare } from "@capacitor/share";
import {
  Aperture,
  Check,
  ChevronDown,
  ChevronLeft,
  Clock,
  EyeOff,
  Film,
  ImagePlus,
  Images,
  Maximize2,
  Minimize2,
  Pause,
  Pencil,
  Play,
  Plus,
  Ratio,
  RotateCcw,
  Share,
  SlidersHorizontal,
  Type,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type {
  ComposeDraft,
  ComposeLayout,
  ComposedPosterItem,
  ExportFormat,
  FilmMoodId,
  FilmStockId,
  FilmToneId,
  PhotoCropOffset,
  PosterAspect,
  RollPhotoItem,
  TemplateCategory,
  TemplatePaperTone,
  VideoAudioMode,
  VideoDurationMode,
  VideoMediaMeta,
} from "@/types";
import {
  getAllowedAspects,
  getCameraFramePreset,
  getComposedSlotRects,
  getComposedTextZones,
  getDefaultTextFields,
  getPaperHex,
  getPolaroidStackFrontCard,
  getPosterRatio,
  getPresetPhotoBounds,
  getTemplatesForCategory,
  isDarkPaper,
  PAPER_SWATCHES,
  TEMPLATE_CATEGORIES,
} from "@/lib/framePresets";
import { createDefaultRecipe, FILM_DRAWER_TABS, getFilmStock, getStocksForTab, type FilmDrawerTab } from "@/lib/filmStocks";
import { ACTIVE_FINISHING_WASHES } from "@/lib/filmMoods";
import type { ProPaywallContext } from "@/lib/proCatalog";
import type { ExportAccessDecision } from "@/lib/exportQuota";
import {
  renderComposedPieceToCanvas,
  renderComposedPieceToDataUrl,
  type ComposeRenderOptions,
} from "@/lib/posterComposer";
import {
  buildAudioPlan,
  collectUniqueVideos,
  ComposeVideoSession,
  computeComposedDuration,
  exportComposedVideo,
  getClipTrimBounds,
  MAX_UNIQUE_VIDEOS_PER_PIECE,
} from "@/lib/composeVideoEngine";
import { isNativeIosCameraSupported, pickNativeVideo } from "@/lib/nativeCamera";
import { extractVideoPosterAndMeta, getWebVideoBlob, saveWebVideoBlob } from "@/lib/videoStorage";
import { extensionForImageDataUrl, saveImageToGallery, saveVideoToLibrary } from "@/lib/saveToGallery";
import { triggerSelectionHaptic, triggerSuccessHaptic } from "@/lib/haptics";
import { FilmCanvas } from "./FilmCanvas";
import { GlassSheet } from "./GlassSheet";
import { RealTemplatePreview } from "./RealTemplatePreview";
import "./ComposeScreen.reform.css";

export interface ComposeImportedVideoPayload {
  posterDataUrl: string;
  videoUri?: string;
  videoFilePath?: string;
  videoMeta: VideoMediaMeta;
  caption?: string;
  replaceSlotIndex?: number;
}

function formatDurationBadge(sec?: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(sec) ? (sec ?? 0) : 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

async function ensureComposeFontsLoaded(
  layout: ComposeLayout,
  titleFont: ComposeDraft["titleFont"],
): Promise<void> {
  if (typeof document === "undefined" || !document.fonts?.load) return;
  const loads: Promise<FontFace[]>[] = [];
  if (
    titleFont === "instrument-italic"
    || layout === "magazine-cover"
    || layout === "monograph"
    || layout === "poetry-frames"
    || layout === "photo-dump"
    || layout === "spiral-journal"
    || layout === "cinema-poster"
    || layout === "editorial-letter"
    || layout === "quad-strip"
    || layout === "layered-note"
    || layout === "sonder-collage"
  ) {
    loads.push(document.fonts.load('italic 16px "Instrument Serif"'));
  }
  if (
    layout === "editorial-essay"
    || layout === "knockout-poster"
    || layout === "sonder-collage"
  ) {
    loads.push(document.fonts.load('400 24px "Instrument Serif"'));
  }
  if (
    titleFont === "handwritten"
    || layout === "polaroid-script"
    || layout === "film-diary"
    || layout === "polaroid-pinboard"
    || layout === "editorial-scribble"
    || layout === "moodboard-4"
  ) {
    loads.push(document.fonts.load('500 24px "Caveat"'));
  }
  if (
    titleFont === "condensed"
    || layout === "magazine-cover"
    || layout === "cinema-poster"
    || layout === "editorial-poster"
  ) {
    loads.push(document.fonts.load('400 24px "Bebas Neue"'));
  }
  if (loads.length) await Promise.allSettled(loads);
}

const FONT_OPTIONS: { id: ComposeDraft["titleFont"]; label: string; spec: string }[] = [
  { id: "new-york", label: "Serif", spec: "Instrument Serif" },
  { id: "instrument-italic", label: "Italic", spec: "Instrument Italic" },
  { id: "mono", label: "Mono", spec: "Studio Mono" },
  { id: "handwritten", label: "Script", spec: "Caveat Script" },
  { id: "condensed", label: "Condensed", spec: "Bebas Condensed" },
];

const ASPECT_LABELS: Record<PosterAspect, string> = {
  "1:1": "1:1",
  "4:5": "4:5",
  "3:4": "3:4",
  "9:16": "9:16",
  "3:2": "3:2",
  "2.39:1": "2.39:1",
};

type ComposeSheet = "format" | "paper" | "look" | "photos";

const COMPOSE_LOOK_TABS = FILM_DRAWER_TABS;

function loadLogo(url: string) {
  return new Promise<HTMLImageElement | null>((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
  });
}
let logos: Promise<[HTMLImageElement | null, HTMLImageElement | null]> | undefined;

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function photoSourceSignature(src?: string): string {
  if (!src) return "";
  if (src.length <= 96) return src;
  return `${src.slice(0, 48)}:${src.length}:${src.slice(-24)}`;
}

function getLayoutLimits(layout: ComposeLayout) {
  const preset = getCameraFramePreset(layout);
  const bounds = getPresetPhotoBounds(layout);
  if (preset) {
    return { id: preset.id, name: preset.name, minPhotos: bounds.min, maxPhotos: bounds.max };
  }
  if (layout === "diptych") return { id: layout, name: "Diptych", minPhotos: bounds.min, maxPhotos: bounds.max };
  if (layout === "strip") return { id: layout, name: "Strip", minPhotos: bounds.min, maxPhotos: bounds.max };
  if (layout === "contact") return { id: layout, name: "Sheet", minPhotos: bounds.min, maxPhotos: bounds.max };
  return { id: layout, name: "Poster", minPhotos: bounds.min, maxPhotos: bounds.max };
}

interface ActiveGesture {
  slotIndex: number;
  photoId: string;
  slotW: number;
  slotH: number;
  startOffset: PhotoCropOffset;
  startPoint: { x: number; y: number };
  startDist: number;
  moved: boolean;
  wasSnappedX: boolean;
  wasSnappedY: boolean;
}

export function ComposeScreen({
  draft,
  photos,
  savedPreview,
  rollPhotos,
  highResExport = false,
  exportFormat = "heic",
  authorHandle,
  onOpenPro,
  getExportAccess,
  onCommitExport,
  onDraftChange,
  onAddPhoto,
  onReplacePhoto,
  onRemovePhoto,
  onSwapPhotos,
  onReorderPhotos,
  onImportPhoto,
  onImportVideo,
  onEditPhoto,
  onBack,
  onSavePiece,
}: {
  draft: ComposeDraft;
  highResExport?: boolean;
  exportFormat?: ExportFormat;
  authorHandle?: string;
  onOpenPro?: (context?: ProPaywallContext) => void;
  getExportAccess?: (itemId: string) => ExportAccessDecision;
  onCommitExport?: (itemId: string) => void;
  photos: RollPhotoItem[];
  savedPreview?: string;
  rollPhotos: RollPhotoItem[];
  onDraftChange: (changes: Partial<ComposeDraft>) => void;
  onAddPhoto: (photoId: string) => void;
  onReplacePhoto?: (slotIndex: number, photoId: string) => void;
  onRemovePhoto: (photoId: string) => void;
  onSwapPhotos: (fromIndex: number, toIndex: number) => void;
  onReorderPhotos?: (fromIndex: number, toIndex: number) => void;
  onImportPhoto: (url: string) => void;
  onImportVideo?: (payload: ComposeImportedVideoPayload) => void;
  onEditPhoto?: (photoId: string) => void;
  onBack: () => void;
  onSavePiece: (piece: ComposedPosterItem) => Promise<void>;
  onContinueToShare?: (piece: ComposedPosterItem) => void;
}) {
  const exportAccess = getExportAccess?.(draft.id);
  const missingCount = draft.photoIds.length - photos.length;
  const [sheet, setSheet] = useState<ComposeSheet | undefined>(missingCount ? "photos" : undefined);
  const [lookTab, setLookTab] = useState<FilmDrawerTab>(() => (
    draft.stockOverride ? (getFilmStock(draft.stockOverride).drawerTab ?? "film") : "film"
  ));
  const [hudMinimized, setHudMinimized] = useState(false);
  const [templateCategory, setTemplateCategory] = useState<TemplateCategory>("all");
  const [categoryMenuOpen, setCategoryMenuOpen] = useState(false);
  const [editingTextZoneId, setEditingTextZoneId] = useState<string | null>(null);
  const [textHintVisible, setTextHintVisible] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState<number | null>(null);
  const [swapSourceIndex, setSwapSourceIndex] = useState<number | null>(null);
  const [draggingSlot, setDraggingSlot] = useState<{ index: number; offsetX: number } | null>(null);
  const [dragVisual, setDragVisual] = useState<{
    slotIndex: number;
    snapX: boolean;
    snapY: boolean;
    zoom: number;
  } | null>(null);
  const [savedNotice, setSavedNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [exportProgress, setExportProgress] = useState<number | null>(null);
  const [saveError, setSaveError] = useState("");
  const [importError, setImportError] = useState(false);
  const [importingVideo, setImportingVideo] = useState(false);
  const [preview, setPreview] = useState<{ key: string; url: string }>();
  const [failedKey, setFailedKey] = useState("");
  const [liveReady, setLiveReady] = useState(false);
  const [livePlaying, setLivePlaying] = useState(true);
  const [liveTime, setLiveTime] = useState(0);
  const [liveDuration, setLiveDuration] = useState(0);
  const [vvMetrics, setVvMetrics] = useState<{ top: number; height: number; kbInset: number } | null>(null);

  const fileInput = useRef<HTMLInputElement>(null);
  const videoFileInput = useRef<HTMLInputElement>(null);
  const liveCanvasRef = useRef<HTMLCanvasElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewImageCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const staticRenderGenRef = useRef(0);
  const staticRenderChainRef = useRef<Promise<void>>(Promise.resolve());
  const sessionRef = useRef<ComposeVideoSession | null>(null);
  const offsetsRef = useRef<Record<string, PhotoCropOffset> | undefined>(draft.photoOffsets);
  const exportAbortRef = useRef<AbortController | null>(null);
  const lastExportCacheRef = useRef<{ signature: string; piece: ComposedPosterItem; blob?: Blob } | null>(null);
  const quickTextInputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const textSnapshotRef = useRef<Pick<ComposeDraft, "title" | "subtitle" | "textFields" | "titleFont" | "showTitle"> | null>(null);
  const zoneSwipeStartXRef = useRef<number | null>(null);
  const scrollResetTimersRef = useRef<number[]>([]);
  const templateStripRef = useRef<HTMLDivElement>(null);
  const thumbRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const gestureRef = useRef<ActiveGesture | null>(null);
  const lastTapRef = useRef<{ slotIndex: number; time: number }>({ slotIndex: -1, time: 0 });
  const lastCommitRef = useRef(0);
  const savedNoticeTimer = useRef<number>(undefined);
  const textHintTimer = useRef<number>(undefined);
  const slotStripRef = useRef<HTMLDivElement | null>(null);
  const slotCardRefs = useRef<(HTMLDivElement | null)[]>([]);
  const slotDragRef = useRef<{
    pointerId: number;
    active: boolean;
    index: number;
    startX: number;
    startY: number;
    timerId?: number;
    moved: boolean;
    suppressClick: boolean;
    el: HTMLDivElement | null;
  } | null>(null);

  useEffect(() => {
    offsetsRef.current = draft.photoOffsets;
  }, [draft.photoOffsets]);

  useEffect(() => () => {
    window.clearTimeout(savedNoticeTimer.current);
    window.clearTimeout(textHintTimer.current);
    if (slotDragRef.current?.timerId !== undefined) {
      window.clearTimeout(slotDragRef.current.timerId);
    }
    for (const id of scrollResetTimersRef.current) window.clearTimeout(id);
    exportAbortRef.current?.abort();
    staticRenderGenRef.current += 1;
    if (previewCanvasRef.current) {
      previewCanvasRef.current.width = 0;
      previewCanvasRef.current.height = 0;
      previewCanvasRef.current = null;
    }
    previewImageCacheRef.current.clear();
  }, []);

  useEffect(() => {
    if (sheet !== "photos") {
      if (slotDragRef.current?.timerId !== undefined) {
        window.clearTimeout(slotDragRef.current.timerId);
      }
      slotDragRef.current = null;
      setDraggingSlot(null);
    }
  }, [sheet]);

  const reorderSlot = (fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex) return;
    if (onReorderPhotos) onReorderPhotos(fromIndex, toIndex);
    else onSwapPhotos(fromIndex, toIndex);
  };

  const clearSlotDrag = (commitHaptic = false) => {
    const drag = slotDragRef.current;
    if (!drag) return;
    if (drag.timerId !== undefined) {
      window.clearTimeout(drag.timerId);
      drag.timerId = undefined;
    }
    if (drag.active) {
      try {
        drag.el?.releasePointerCapture?.(drag.pointerId);
      } catch {
        // Ignore if capture was already released.
      }
      if (commitHaptic && drag.moved) {
        void triggerSuccessHaptic();
      }
      // Keep suppressClick briefly so the pointerup's synthetic click doesn't toggle selection.
      slotDragRef.current = { ...drag, active: false, suppressClick: true };
      setDraggingSlot(null);
      window.setTimeout(() => {
        if (slotDragRef.current?.suppressClick) slotDragRef.current = null;
      }, 80);
      return;
    }
    slotDragRef.current = null;
  };

  const handleSlotCardPointerDown = (index: number, event: ReactPointerEvent<HTMLDivElement>) => {
    if (photos.length < 2) return;
    if ((event.target as HTMLElement | null)?.closest(".compose-slot-remove, .compose-slot-audio-btn")) {
      return;
    }
    if (slotDragRef.current?.timerId !== undefined) {
      window.clearTimeout(slotDragRef.current.timerId);
    }
    const captureTarget = slotStripRef.current ?? event.currentTarget;
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startY = event.clientY;
    const state = {
      pointerId,
      active: false,
      index,
      startX,
      startY,
      moved: false,
      suppressClick: false,
      el: captureTarget,
      timerId: undefined as number | undefined,
    };
    state.timerId = window.setTimeout(() => {
      if (slotDragRef.current !== state) return;
      state.timerId = undefined;
      state.active = true;
      setSwapSourceIndex(null);
      try {
        captureTarget.setPointerCapture?.(pointerId);
      } catch {
        // Ignore in jsdom or synthetic pointer environments.
      }
      setDraggingSlot({ index: state.index, offsetX: 0 });
      void triggerSelectionHaptic();
    }, 200);
    slotDragRef.current = state;
  };

  const handleSlotCardPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = slotDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.active) {
      if (Math.hypot(dx, dy) > 8) {
        clearSlotDrag(false);
      }
      return;
    }
    event.preventDefault();
    const curIdx = drag.index;
    let targetIdx = curIdx;
    for (let j = 0; j < photos.length; j += 1) {
      const node = slotCardRefs.current[j];
      if (!node) continue;
      const rect = node.getBoundingClientRect();
      const midX = rect.left + rect.width * 0.5;
      if (j < curIdx && event.clientX < midX) {
        targetIdx = j;
        break;
      }
      if (j > curIdx && event.clientX > midX) {
        targetIdx = j;
      }
    }
    if (targetIdx !== curIdx) {
      const curRect = slotCardRefs.current[curIdx]?.getBoundingClientRect();
      const targetRect = slotCardRefs.current[targetIdx]?.getBoundingClientRect();
      if (curRect && targetRect) {
        drag.startX += targetRect.left - curRect.left;
      }
      drag.index = targetIdx;
      drag.moved = true;
      setSavedNotice("");
      reorderSlot(curIdx, targetIdx);
      void triggerSelectionHaptic();
    }
    setDraggingSlot({ index: drag.index, offsetX: event.clientX - drag.startX });
  };

  useEffect(() => {
    if (!categoryMenuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setCategoryMenuOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [categoryMenuOpen]);

  const selectedLayout = useMemo(() => getLayoutLimits(draft.layout), [draft.layout]);
  const framePreset = getCameraFramePreset(draft.layout);
  const allowedAspects = useMemo(() => getAllowedAspects(draft.layout), [draft.layout]);
  const supportsPaper = !framePreset || Boolean(framePreset.supportsPaper);
  const activeCategoryLabel = TEMPLATE_CATEGORIES.find((c) => c.id === templateCategory)?.label ?? "All";
  const visiblePresets = useMemo(
    () => getTemplatesForCategory(templateCategory),
    [templateCategory],
  );

  const usedPhotos = useMemo(() => {
    const sliced = photos.slice(0, selectedLayout.maxPhotos);
    if (!draft.stockOverride && !draft.moodOverride && !draft.toneOverride) return sliced;
    return sliced.map((photo) => {
      const prev = photo.recipe;
      const nextBase = draft.stockOverride
        ? createDefaultRecipe(draft.stockOverride, Boolean(prev.dateStamp))
        : prev;
      return {
        ...photo,
        recipe: {
          ...nextBase,
          engineVersion: 3 as const,
          ...(draft.moodOverride ? { mood: draft.moodOverride } : prev.mood ? { mood: prev.mood } : {}),
          ...(draft.toneOverride ? { tone: draft.toneOverride } : prev.tone ? { tone: prev.tone } : {}),
          dateStamp: prev.dateStamp,
          dateStyle: prev.dateStyle,
          dateColor: prev.dateColor,
          datePosition: prev.datePosition,
          crop: prev.crop,
          flashFired: prev.flashFired,
          autoTone: photo.autoTone ?? prev.autoTone,
          ...(prev.autoToneEnabled !== undefined ? { autoToneEnabled: prev.autoToneEnabled } : {}),
          ...(prev.raw ? { raw: prev.raw } : {}),
          ...(prev.depth ? { depth: { ...prev.depth } } : {}),
          ...(prev.hsl ? { hsl: prev.hsl } : {}),
          ...(prev.splitTone ? { splitTone: prev.splitTone } : {}),
          ...(prev.curve ? { curve: prev.curve } : {}),
          ...(prev.tonePad ? { tonePad: { ...prev.tonePad } } : {}),
          ...(prev.clarity !== undefined ? { clarity: prev.clarity } : {}),
          ...(prev.sharpen !== undefined ? { sharpen: prev.sharpen } : {}),
          ...(prev.skinFinish !== undefined ? { skinFinish: prev.skinFinish } : {}),
          ...(prev.chromaticAberration !== undefined ? { chromaticAberration: prev.chromaticAberration } : {}),
          ...(prev.grainSize !== undefined ? { grainSize: prev.grainSize } : {}),
          ...(prev.temp !== undefined ? { temp: prev.temp } : {}),
          ...(prev.tint !== undefined ? { tint: prev.tint } : {}),
          ...(prev.contrast !== undefined ? { contrast: prev.contrast } : {}),
          ...(prev.highlights !== undefined ? { highlights: prev.highlights } : {}),
          ...(prev.shadows !== undefined ? { shadows: prev.shadows } : {}),
          ...(prev.vibrance !== undefined ? { vibrance: prev.vibrance } : {}),
          ...(prev.lookIntensity !== undefined ? { lookIntensity: prev.lookIntensity } : {}),
          light: prev.light,
          color: prev.color,
          optics: prev.optics,
          opticsIntensity: prev.opticsIntensity,
          opticsSeed: prev.opticsSeed,
        },
      };
    });
  }, [photos, selectedLayout, draft.stockOverride, draft.moodOverride, draft.toneOverride]);

  const needed = Math.max(0, selectedLayout.minPhotos - usedPhotos.length);
  const waitingForPhotos = missingCount > 0 || needed > 0;
  const showTitle = draft.showTitle !== false;
  const effectiveTitle = showTitle ? draft.title.trim() : "";
  const effectiveSubtitle = showTitle ? (draft.subtitle?.trim() ?? "") : "";
  const effectiveTextFields = useMemo(
    () => (showTitle ? (draft.textFields ?? {}) : {}),
    [showTitle, draft.textFields],
  );
  const hasAnyTextContent = Boolean(
    effectiveTitle
    || effectiveSubtitle
    || Object.values(effectiveTextFields).some((value) => value.trim().length > 0),
  );
  const showCredits = draft.showCredits !== false;
  const activePaperTone: TemplatePaperTone = draft.paperTone ?? framePreset?.defaultTone ?? "ivory";

  const slotRects = useMemo(
    () => getComposedSlotRects(
      draft.layout,
      draft.aspect,
      waitingForPhotos ? undefined : usedPhotos.length,
      effectiveTitle,
    ),
    [draft.layout, draft.aspect, waitingForPhotos, usedPhotos.length, effectiveTitle],
  );

  const textZones = useMemo(
    () => getComposedTextZones(draft.layout, draft.aspect),
    [draft.layout, draft.aspect],
  );

  const activeTextZone = useMemo(
    () => (editingTextZoneId ? (textZones.find((z) => z.id === editingTextZoneId) ?? textZones[0]) : undefined),
    [editingTextZoneId, textZones],
  );

  const getZoneValue = (zoneId: string): string => {
    if (zoneId === "title") return draft.title;
    if (zoneId === "subtitle") return draft.subtitle ?? "";
    return draft.textFields?.[zoneId] ?? "";
  };

  const setZoneValue = (zoneId: string, value: string) => {
    if (zoneId === "title") {
      update({ title: value, showTitle: true });
    } else if (zoneId === "subtitle") {
      update({ subtitle: value, showTitle: true });
    } else {
      update({
        textFields: {
          ...(draft.textFields ?? {}),
          [zoneId]: value,
        },
        showTitle: true,
      });
    }
  };

  const renderKey = useMemo(
    () => JSON.stringify([
      draft.layout,
      draft.aspect,
      draft.titleFont,
      activePaperTone,
      showTitle,
      showCredits,
      authorHandle ?? "",
      draft.stockOverride ?? "",
      draft.moodOverride ?? "",
      draft.toneOverride ?? "",
      draft.photoOffsets ?? {},
      effectiveTitle,
      effectiveSubtitle,
      effectiveTextFields,
      usedPhotos.map((photo) => [
        photo.id,
        photoSourceSignature(photo.originalDataUrl),
        photoSourceSignature(photo.subjectMaskDataUrl),
        photo.captureRotation ?? 0,
        photo.recipe,
      ]),
    ]),
    [
      draft.layout,
      draft.aspect,
      draft.titleFont,
      activePaperTone,
      showTitle,
      showCredits,
      authorHandle,
      draft.stockOverride,
      draft.moodOverride,
      draft.toneOverride,
      draft.photoOffsets,
      effectiveTitle,
      effectiveSubtitle,
      effectiveTextFields,
      usedPhotos,
    ],
  );

  const uniqueVideos = useMemo(() => collectUniqueVideos(usedPhotos, Infinity), [usedPhotos]);
  const hasVideo = uniqueVideos.length > 0;
  const uniqueVideoIds = useMemo(() => new Set(uniqueVideos.map((v) => v.id)), [uniqueVideos]);
  const videoLimitReached = uniqueVideos.length >= MAX_UNIQUE_VIDEOS_PER_PIECE;
  const videoSlotIndices = useMemo(
    () => usedPhotos.reduce<number[]>((acc, p, idx) => {
      if (p.mediaType === "video") acc.push(idx);
      return acc;
    }, []),
    [usedPhotos],
  );
  const audioMode: VideoAudioMode = draft.videoAudioMode ?? "primary";
  const durationMode: VideoDurationMode = draft.videoDurationMode ?? "longest";
  const videoFps = draft.videoFps ?? 24;
  const activeAudioPlan = useMemo(
    () => buildAudioPlan(usedPhotos, audioMode, draft.videoAudioSlot),
    [usedPhotos, audioMode, draft.videoAudioSlot],
  );
  const activeAudioSlotIndex = activeAudioPlan.length === 1 ? activeAudioPlan[0].slotIndex : null;
  const longestDurationSec = useMemo(() => computeComposedDuration(uniqueVideos, "longest"), [uniqueVideos]);
  const shortestDurationSec = useMemo(() => computeComposedDuration(uniqueVideos, "shortest"), [uniqueVideos]);
  const durationDiffers = useMemo(() => {
    if (uniqueVideos.length < 2) return false;
    const durs = uniqueVideos.map((v) => getClipTrimBounds(v).duration);
    return Math.max(...durs) - Math.min(...durs) > 1;
  }, [uniqueVideos]);
  const rollHasAnyVideos = useMemo(
    () => hasVideo || rollPhotos.some((p) => p.mediaType === "video"),
    [hasVideo, rollPhotos],
  );

  const artStyle = { "--art-ratio": getPosterRatio(draft.aspect) } as CSSProperties;
  const canAddPhoto = missingCount > 0 || usedPhotos.length < selectedLayout.maxPhotos;
  const ready = !waitingForPhotos && (hasVideo ? liveReady : preview?.key === renderKey);
  const rollCandidates = rollPhotos.filter((photo) => !photos.some((selected) => selected.id === photo.id));
  const isFlexibleMulti = swapSourceIndex === null && selectedLayout.maxPhotos > selectedLayout.minPhotos;
  const remainingCapacity = Math.max(0, selectedLayout.maxPhotos - usedPhotos.length);
  const missingMessage = missingCount === 1
    ? "One source photo is missing. Choose a replacement to keep editing."
    : `${missingCount} source photos are missing. Choose replacements to keep editing.`;

  const hasAnyOffsets = useMemo(
    () => usedPhotos.some((p) => {
      const o = draft.photoOffsets?.[p.id];
      return Boolean(o && (Math.abs(o.x) > 0.005 || Math.abs(o.y) > 0.005 || o.zoom > 1.01));
    }),
    [usedPhotos, draft.photoOffsets],
  );

  useEffect(() => {
    const strip = templateStripRef.current;
    const activeBtn = thumbRefs.current[draft.layout];
    if (!strip || !activeBtn) return;
    const stripRect = strip.getBoundingClientRect();
    const btnRect = activeBtn.getBoundingClientRect();
    const targetLeft =
      strip.scrollLeft + (btnRect.left - stripRect.left) - (strip.clientWidth - btnRect.width) / 2;
    const maxScroll = Math.max(0, strip.scrollWidth - strip.clientWidth);
    const clampedLeft = Math.max(0, Math.min(maxScroll, targetLeft));
    if (typeof strip.scrollTo === "function") {
      strip.scrollTo({ left: clampedLeft, behavior: "smooth" });
    } else {
      strip.scrollLeft = clampedLeft;
    }
  }, [draft.layout, templateCategory]);

  const resetViewportScroll = () => {
    if (typeof window === "undefined") return;
    for (const id of scrollResetTimersRef.current) window.clearTimeout(id);
    const snap = () => {
      window.scrollTo(0, 0);
      document.documentElement.scrollLeft = 0;
      document.documentElement.scrollTop = 0;
      document.body.scrollLeft = 0;
      document.body.scrollTop = 0;
    };
    snap();
    scrollResetTimersRef.current = [
      window.setTimeout(snap, 100),
      window.setTimeout(snap, 320),
    ];
  };

  useEffect(() => {
    if (!editingTextZoneId) {
      setVvMetrics(null);
      return;
    }
    const raf = window.requestAnimationFrame(() => {
      const el = quickTextInputRef.current;
      if (!el) return;
      el.focus({ preventScroll: true });
      const len = el.value.length;
      if (typeof el.setSelectionRange === "function") el.setSelectionRange(len, len);
      resetViewportScroll();
    });

    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    const syncViewport = () => {
      if (!vv) {
        setVvMetrics(null);
        return;
      }
      const kbInset = Math.max(0, Math.round(window.innerHeight - (vv.height + vv.offsetTop)));
      setVvMetrics({
        top: Math.max(0, Math.round(vv.offsetTop)),
        height: Math.round(vv.height),
        kbInset,
      });
    };
    syncViewport();
    vv?.addEventListener("resize", syncViewport);
    vv?.addEventListener("scroll", syncViewport);
    window.addEventListener("resize", syncViewport);

    return () => {
      window.cancelAnimationFrame(raf);
      vv?.removeEventListener("resize", syncViewport);
      vv?.removeEventListener("scroll", syncViewport);
      window.removeEventListener("resize", syncViewport);
    };
  }, [editingTextZoneId]);

  useEffect(() => {
    const hasRichText = textZones.some((zone) => Boolean(zone.defaultText));
    if (!hasRichText || !showTitle) {
      setTextHintVisible(false);
      return;
    }
    setTextHintVisible(true);
    window.clearTimeout(textHintTimer.current);
    textHintTimer.current = window.setTimeout(() => setTextHintVisible(false), 3200);
    return () => window.clearTimeout(textHintTimer.current);
  }, [draft.layout, showTitle, textZones]);

  const buildRenderOptions = (
    logoDark: HTMLImageElement | null,
    logoLight: HTMLImageElement | null,
    offsetsOverride?: Record<string, PhotoCropOffset>,
  ): ComposeRenderOptions => ({
    layout: draft.layout,
    aspect: draft.aspect,
    title: effectiveTitle,
    subtitle: effectiveSubtitle,
    textFields: showTitle ? effectiveTextFields : undefined,
    showTitle,
    authorHandle,
    titleFont: draft.titleFont,
    paperTone: activePaperTone,
    showCredits,
    photoOffsets: offsetsOverride ?? draft.photoOffsets,
    highRes: false,
    photos: usedPhotos,
    logoDark,
    logoLight,
  });

  const latestRenderOptsRef = useRef(buildRenderOptions);
  latestRenderOptsRef.current = buildRenderOptions;

  // Static photo-only preview (0% idle CPU when no video is in the piece; serialized on a single reusable canvas)
  useEffect(() => {
    if (waitingForPhotos || hasVideo) return;
    const gen = ++staticRenderGenRef.current;
    const activeKey = renderKey;
    const delayMs = gestureRef.current?.moved ? 45 : 16;
    const timer = window.setTimeout(() => {
      if (staticRenderGenRef.current !== gen) return;
      staticRenderChainRef.current = staticRenderChainRef.current
        .catch(() => undefined)
        .then(async () => {
          if (staticRenderGenRef.current !== gen) return;
          try {
            logos ??= Promise.all([loadLogo("/logo-dark.png"), loadLogo("/logo-light.png")]);
            const [logoDark, logoLight] = await logos;
            if (staticRenderGenRef.current !== gen) return;
            const opts = latestRenderOptsRef.current(logoDark, logoLight);
            await ensureComposeFontsLoaded(opts.layout, opts.titleFont);
            if (staticRenderGenRef.current !== gen) return;
            const cache = previewImageCacheRef.current;
            while (cache.size > 48) {
              const oldest = cache.keys().next().value;
              if (!oldest) break;
              cache.delete(oldest);
            }
            const canvas = (previewCanvasRef.current ??= document.createElement("canvas"));
            const { width, height } = await renderComposedPieceToCanvas(
              canvas,
              { ...opts, highRes: false },
              { scale: 1, imageCache: cache },
            );
            if (staticRenderGenRef.current !== gen) return;
            if (!width || !height) throw new Error("Preview unavailable");
            const url = canvas.toDataURL("image/jpeg", 0.9);
            if (!url) throw new Error("Preview unavailable");
            if (staticRenderGenRef.current === gen) {
              setFailedKey((cur) => (cur === activeKey ? "" : cur));
              setPreview({ key: activeKey, url });
            }
          } catch {
            if (staticRenderGenRef.current === gen) setFailedKey(activeKey);
          }
        });
    }, delayMs);
    return () => {
      window.clearTimeout(timer);
      if (staticRenderGenRef.current === gen) {
        staticRenderGenRef.current += 1;
      }
    };
  }, [waitingForPhotos, hasVideo, renderKey]);

  // Live 540px mixed photo+video preview session (mounted ONLY when >=1 video is in draft)
  useEffect(() => {
    if (!hasVideo || waitingForPhotos) {
      sessionRef.current?.dispose();
      sessionRef.current = null;
      setLiveReady(false);
      return;
    }
    const canvas = liveCanvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    setLiveReady(false);
    setLiveDuration(computeComposedDuration(uniqueVideos, durationMode));

    const session = new ComposeVideoSession(
      canvas,
      latestRenderOptsRef.current(null, null, offsetsRef.current),
      {
        previewWidth: 540,
        fps: videoFps,
        audioMode,
        audioSlotIndex: draft.videoAudioSlot,
        durationMode,
        autoPlay: true,
        onReady: () => {
          if (!cancelled) setLiveReady(true);
        },
        onPlayingChange: (playing) => {
          if (!cancelled) setLivePlaying(playing);
        },
        onTimeUpdate: (t, dur) => {
          if (!cancelled) {
            setLiveTime(t);
            setLiveDuration(dur);
          }
        },
        onError: () => {
          if (!cancelled) setFailedKey(renderKey);
        },
      },
    );
    sessionRef.current = session;

    void (async () => {
      logos ??= Promise.all([loadLogo("/logo-dark.png"), loadLogo("/logo-light.png")]);
      const [logoDark, logoLight] = await logos;
      await ensureComposeFontsLoaded(draft.layout, draft.titleFont);
      if (!cancelled && sessionRef.current === session) {
        session.updateOptions(latestRenderOptsRef.current(logoDark, logoLight, offsetsRef.current));
      }
    })();

    return () => {
      cancelled = true;
      session.dispose();
      if (sessionRef.current === session) sessionRef.current = null;
    };
  // Only recreate decoder session when entering/leaving video stage; options update live below.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasVideo, waitingForPhotos]);

  // Live-update existing ComposeVideoSession without tearing down active <video> decoders
  useEffect(() => {
    const session = sessionRef.current;
    if (!hasVideo || waitingForPhotos || !session) return;
    let cancelled = false;
    void (async () => {
      logos ??= Promise.all([loadLogo("/logo-dark.png"), loadLogo("/logo-light.png")]);
      const [logoDark, logoLight] = await logos;
      const opts = latestRenderOptsRef.current(logoDark, logoLight, offsetsRef.current);
      await ensureComposeFontsLoaded(opts.layout, opts.titleFont);
      if (cancelled || sessionRef.current !== session) return;
      session.updateOptions(
        latestRenderOptsRef.current(logoDark, logoLight, offsetsRef.current),
        {
          fps: videoFps,
          audioMode,
          audioSlotIndex: draft.videoAudioSlot,
          durationMode,
        },
      );
      setLiveDuration(session.getDuration());
    })();
    return () => { cancelled = true; };
  }, [
    hasVideo,
    waitingForPhotos,
    renderKey,
    audioMode,
    draft.videoAudioSlot,
    durationMode,
    videoFps,
  ]);

  // Pause live preview cleanly while modals/sheets/export are active
  useEffect(() => {
    sessionRef.current?.setModalPaused(Boolean(sheet || editingTextZoneId || saving));
  }, [sheet, editingTextZoneId, saving]);

  const update = (changes: Partial<ComposeDraft>) => {
    setSavedNotice("");
    setSaveError("");
    onDraftChange(changes);
  };

  const commitPhotoOffset = (photoId: string, nextOffset: PhotoCropOffset) => {
    const nextOffsets = {
      ...offsetsRef.current,
      [photoId]: nextOffset,
    };
    offsetsRef.current = nextOffsets;
    sessionRef.current?.setPhotoOffsets(nextOffsets);
    update({ photoOffsets: nextOffsets });
  };

  const resetSlotOffset = (photoId: string) => {
    commitPhotoOffset(photoId, { x: 0, y: 0, zoom: 1 });
    void triggerSelectionHaptic();
  };

  const resetAllOffsets = () => {
    offsetsRef.current = undefined;
    sessionRef.current?.setPhotoOffsets(undefined);
    update({ photoOffsets: undefined });
    void triggerSelectionHaptic();
  };

  const handleImportVideoAction = async () => {
    if (!onImportVideo || importingVideo) return;
    setImportError(false);
    if (isNativeIosCameraSupported()) {
      setImportingVideo(true);
      try {
        const picked = await pickNativeVideo();
        if (picked.cancelled || !picked.posterDataUrl) return;
        const replaceSlotIndex = (!canAddPhoto || swapSourceIndex !== null) ? (swapSourceIndex ?? 0) : undefined;
        onImportVideo({
          posterDataUrl: picked.posterDataUrl,
          videoUri: picked.webPath || picked.filePath,
          videoFilePath: picked.filePath,
          videoMeta: {
            durationSec: picked.durationSec ?? 3,
            width: picked.width ?? 1080,
            height: picked.height ?? 1920,
            fps: picked.fps ?? 24,
            hasAudio: picked.hasAudio ?? true,
          },
          replaceSlotIndex,
        });
        if (replaceSlotIndex !== undefined) {
          setSwapSourceIndex(null);
          setSheet(undefined);
        } else if (missingCount <= 1 && usedPhotos.length + 1 >= selectedLayout.maxPhotos) {
          setSheet(undefined);
        }
        void triggerSuccessHaptic();
      } catch {
        setImportError(true);
      } finally {
        setImportingVideo(false);
      }
      return;
    }
    videoFileInput.current?.click();
  };

  const handleWebVideoFileChange = async (file: File) => {
    if (!onImportVideo) return;
    setImportError(false);
    setImportingVideo(true);
    try {
      const id = `vid_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const [meta, videoUri] = await Promise.all([
        extractVideoPosterAndMeta(file, 24),
        saveWebVideoBlob(id, file),
      ]);
      const replaceSlotIndex = (!canAddPhoto || swapSourceIndex !== null) ? (swapSourceIndex ?? 0) : undefined;
      onImportVideo({
        posterDataUrl: meta.posterDataUrl,
        videoUri,
        videoMeta: {
          durationSec: meta.durationSec,
          width: meta.width,
          height: meta.height,
          fps: meta.fps,
          hasAudio: meta.hasAudio,
        },
        caption: file.name.replace(/\.[^.]+$/, "") || "Imported clip",
        replaceSlotIndex,
      });
      if (replaceSlotIndex !== undefined) {
        setSwapSourceIndex(null);
        setSheet(undefined);
      } else if (missingCount <= 1 && usedPhotos.length + 1 >= selectedLayout.minPhotos) {
        setSheet(undefined);
      }
      void triggerSuccessHaptic();
    } catch {
      setImportError(true);
    } finally {
      setImportingVideo(false);
    }
  };

  const sharePieceDirectly = async (
    piece: ComposedPosterItem,
    slug: string,
    blob?: Blob,
  ): Promise<void> => {
    const stamp = Date.now().toString(36);
    const native = Capacitor.isNativePlatform();
    const isVideoPiece = piece.mediaType === "video" && Boolean(piece.videoFilePath || piece.videoUri);

    if (isVideoPiece) {
      if (native) {
        const rawPath = piece.videoFilePath || piece.videoUri;
        if (!rawPath) throw new Error("Video could not be opened");
        const shareUri = rawPath.startsWith("file://")
          ? rawPath
          : rawPath.startsWith("/")
            ? `file://${rawPath}`
            : rawPath;
        await NativeShare.share({ title: piece.title || "Trouvaille", files: [shareUri] });
        return;
      }
      if (typeof navigator !== "undefined" && typeof navigator.share === "function" && typeof navigator.canShare === "function") {
        const webBlob = blob ?? (piece.videoUri ? await getWebVideoBlob(piece.videoUri) : null);
        if (webBlob) {
          const ext = webBlob.type.includes("webm") ? "webm" : "mp4";
          const file = new File([webBlob], `${slug}-${stamp}.${ext}`, { type: webBlob.type || "video/mp4" });
          if (navigator.canShare({ files: [file] })) {
            await navigator.share({ title: piece.title || "Trouvaille", files: [file] });
            return;
          }
        }
      }
      await saveVideoToLibrary({
        filePath: piece.videoFilePath,
        blob,
        videoUri: piece.videoUri,
        filename: `${slug}-${piece.layout}.mp4`,
      });
      return;
    }

    const actualExt = extensionForImageDataUrl(piece.renderedDataUrl, exportFormat);
    const shareImageFileName = `${slug}-${stamp}${actualExt}`;
    if (native) {
      const encoded = piece.renderedDataUrl.split(",")[1];
      if (!encoded) throw new Error("Image could not be opened");
      const path = `trouvaille-share/${shareImageFileName}`;
      const { uri } = await Filesystem.writeFile({ path, data: encoded, directory: Directory.Cache, recursive: true });
      try {
        await NativeShare.share({ title: piece.title || "Trouvaille", files: [uri] });
      } finally {
        await Filesystem.deleteFile({ path, directory: Directory.Cache }).catch(() => undefined);
      }
      return;
    }
    await saveImageToGallery(piece.renderedDataUrl, shareImageFileName);
  };

  const save = async (share: boolean) => {
    const first = usedPhotos[0];
    if (!ready || !first || saving) return;

    const access = getExportAccess?.(draft.id);
    if (access && !access.allowed) {
      onOpenPro?.({
        source: access.paywallSource ?? "compose-quota",
        remaining: 0,
        limit: access.limit ?? undefined,
      });
      return;
    }

    const filteredOffsets = draft.photoOffsets && Object.fromEntries(
      Object.entries(draft.photoOffsets).filter(([id]) => usedPhotos.some((photo) => photo.id === id)),
    );
    const slug = effectiveTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "trouvaille";
    const exportSignature = [
      renderKey,
      highResExport ? 1 : 0,
      hasVideo ? `${videoFps}|${durationMode}|${audioMode}|${draft.videoAudioSlot ?? ""}` : exportFormat,
    ].join("::");
    const cached = lastExportCacheRef.current?.signature === exportSignature ? lastExportCacheRef.current : null;

    if (cached) {
      setSaving(true);
      setSaveError("");
      try {
        if (share) {
          onCommitExport?.(draft.id);
          await sharePieceDirectly(cached.piece, slug, cached.blob);
          return;
        }
        if (cached.piece.mediaType === "video") {
          const res = await saveVideoToLibrary({
            filePath: cached.piece.videoFilePath,
            blob: cached.blob,
            videoUri: cached.piece.videoUri,
            filename: `${slug}-${draft.layout}.mp4`,
          });
          if (!res.saved) {
            throw new Error("Couldn’t save video to Photos.");
          }
          onCommitExport?.(draft.id);
          setSavedNotice(res.destination === "photos" ? "Saved to Photos" : "Saved");
        } else {
          const ext = exportFormat === "png" ? "png" : exportFormat === "heic" ? "heic" : "jpg";
          const result = await saveImageToGallery(cached.piece.renderedDataUrl, `${slug}-${draft.layout}.${ext}`, {
            format: exportFormat,
            stockName: getFilmStock(first.recipe.stock).name,
          });
          if (!result.saved) {
            throw new Error("Couldn’t save image to Photos.");
          }
          onCommitExport?.(draft.id);
          setSavedNotice(result.target === "photos" ? "Saved to Photos" : "Saved");
        }
        window.clearTimeout(savedNoticeTimer.current);
        savedNoticeTimer.current = window.setTimeout(() => setSavedNotice(""), 2400);
        return;
      } catch (err) {
        if (err instanceof Error && /abort|cancel/i.test(`${err.name} ${err.message}`)) return;
        const msg = String(err);
        if (/PERMISSION_DENIED/i.test(msg)) {
          setSaveError("Saved to Roll. Allow Photos access in Settings to save directly.");
        } else {
          setSaveError(share ? "Couldn’t share this composition. Try again." : "Couldn’t save. Try again.");
        }
        return;
      } finally {
        setSaving(false);
      }
    }

    if (hasVideo) {
      const controller = new AbortController();
      exportAbortRef.current = controller;
      setSaving(true);
      setExportProgress(0);
      setSaveError("");
      try {
        logos ??= Promise.all([loadLogo("/logo-dark.png"), loadLogo("/logo-light.png")]);
        const [logoDark, logoLight] = await logos;
        await ensureComposeFontsLoaded(draft.layout, draft.titleFont);

        const exported = await exportComposedVideo({
          renderOptions: { ...buildRenderOptions(logoDark, logoLight, filteredOffsets), highRes: highResExport },
          highResExport,
          fps: videoFps,
          durationMode,
          audioMode,
          audioSlotIndex: draft.videoAudioSlot,
          saveToPhotos: !share,
          outputName: `${slug}-${draft.layout}`,
          signal: controller.signal,
          onProgress: (p) => setExportProgress(p),
        });

        const piece: ComposedPosterItem = {
          id: draft.id,
          title: effectiveTitle,
          subtitle: effectiveSubtitle,
          textFields: showTitle && Object.keys(effectiveTextFields).length ? effectiveTextFields : undefined,
          showTitle,
          layout: draft.layout,
          aspect: draft.aspect,
          titleFont: draft.titleFont,
          paperTone: activePaperTone,
          showCredits,
          stockOverride: draft.stockOverride,
          moodOverride: draft.moodOverride,
          toneOverride: draft.toneOverride,
          photoOffsets: filteredOffsets,
          photoIds: usedPhotos.map((photo) => photo.id),
          mediaType: "video",
          videoUri: exported.videoUri,
          videoFilePath: exported.filePath,
          videoDuration: exported.durationSec,
          videoAudioMode: audioMode,
          videoAudioSlot: draft.videoAudioSlot,
          videoDurationMode: durationMode,
          videoFps,
          stock: first.recipe.stock,
          recipe: first.recipe,
          parentRecipe: first.parentRecipe,
          renderedDataUrl: exported.posterDataUrl || first.originalDataUrl,
          createdAt: new Date().toISOString(),
        };

        await onSavePiece(piece);
        lastExportCacheRef.current = { signature: exportSignature, piece, blob: exported.blob };
        if (share) {
          onCommitExport?.(draft.id);
          await sharePieceDirectly(piece, slug, exported.blob);
          return;
        }
        if (exported.savedToPhotos) {
          onCommitExport?.(draft.id);
          void triggerSuccessHaptic();
          setSavedNotice("Saved to Photos");
        } else {
          const res = await saveVideoToLibrary({
            filePath: exported.filePath,
            blob: exported.blob,
            videoUri: exported.videoUri,
            filename: `${slug}-${draft.layout}.mp4`,
          });
          if (!res.saved) {
            throw new Error("Couldn’t save video to Photos.");
          }
          onCommitExport?.(draft.id);
          setSavedNotice(res.destination === "photos" ? "Saved to Photos" : "Saved");
        }
        window.clearTimeout(savedNoticeTimer.current);
        savedNoticeTimer.current = window.setTimeout(() => setSavedNotice(""), 2400);
      } catch (err) {
        if ((err instanceof DOMException && err.name === "AbortError")
          || (err instanceof Error && /abort|cancel/i.test(`${err.name} ${err.message}`))) {
          return;
        }
        const msg = String(err);
        if (/PERMISSION_DENIED/i.test(msg)) {
          setSaveError("Saved to Roll. Allow Photos access in Settings to save directly.");
        } else {
          setSaveError(share ? "Couldn’t share video. Try again." : "Couldn’t export video. Try again.");
        }
      } finally {
        exportAbortRef.current = null;
        setExportProgress(null);
        setSaving(false);
      }
      return;
    }

    if (!preview) return;
    setSaving(true);
    setSaveError("");
    try {
      logos ??= Promise.all([loadLogo("/logo-dark.png"), loadLogo("/logo-light.png")]);
      const [logoDark, logoLight] = await logos;
      await ensureComposeFontsLoaded(draft.layout, draft.titleFont);
      const exportUrl =
        (await renderComposedPieceToDataUrl({
          ...buildRenderOptions(logoDark, logoLight, filteredOffsets),
          highRes: highResExport,
        })) || preview.url;
      const piece: ComposedPosterItem = {
        id: draft.id,
        title: effectiveTitle,
        subtitle: effectiveSubtitle,
        textFields: showTitle && Object.keys(effectiveTextFields).length ? effectiveTextFields : undefined,
        showTitle,
        layout: draft.layout,
        aspect: draft.aspect,
        titleFont: draft.titleFont,
        paperTone: activePaperTone,
        showCredits,
        stockOverride: draft.stockOverride,
        moodOverride: draft.moodOverride,
        toneOverride: draft.toneOverride,
        photoOffsets: filteredOffsets,
        photoIds: usedPhotos.map((photo) => photo.id),
        stock: first.recipe.stock,
        recipe: first.recipe,
        parentRecipe: first.parentRecipe,
        renderedDataUrl: exportUrl,
        createdAt: new Date().toISOString(),
      };
      await onSavePiece(piece);
      lastExportCacheRef.current = { signature: exportSignature, piece };
      if (share) {
        onCommitExport?.(draft.id);
        await sharePieceDirectly(piece, slug);
        return;
      }
      const ext = exportFormat === "png" ? "png" : exportFormat === "heic" ? "heic" : "jpg";
      const fileName = `${slug}-${draft.layout}.${ext}`;
      const result = await saveImageToGallery(exportUrl, fileName, {
        format: exportFormat,
        stockName: getFilmStock(first.recipe.stock).name,
      });
      if (!result.saved) {
        throw new Error("Couldn’t save image to Photos.");
      }
      onCommitExport?.(draft.id);
      setSavedNotice(result.target === "photos" ? "Saved to Photos" : "Saved");
      window.clearTimeout(savedNoticeTimer.current);
      savedNoticeTimer.current = window.setTimeout(() => setSavedNotice(""), 2400);
    } catch (err) {
      if (err instanceof Error && /abort|cancel/i.test(`${err.name} ${err.message}`)) return;
      const msg = String(err);
      if (/PERMISSION_DENIED/i.test(msg)) {
        setSaveError("Saved to Roll. Allow Photos access in Settings to save directly.");
      } else {
        setSaveError(share ? "Couldn’t share image. Try again." : "Couldn’t save image. You can still share it.");
      }
    } finally {
      setSaving(false);
    }
  };

  // --- Direct Instagram-style slot drag, pinch & double-tap handlers ---
  const handleSlotPointerDown = (slotIndex: number, photo: RollPhotoItem, event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });

    const rect = event.currentTarget.getBoundingClientRect();
    const cur = offsetsRef.current?.[photo.id] ?? draft.photoOffsets?.[photo.id] ?? { x: 0, y: 0, zoom: 1 };
    const pts = [...pointersRef.current.values()];

    if (pts.length === 1) {
      gestureRef.current = {
        slotIndex,
        photoId: photo.id,
        slotW: Math.max(40, rect.width),
        slotH: Math.max(40, rect.height),
        startOffset: { ...cur },
        startPoint: { x: event.clientX, y: event.clientY },
        startDist: 0,
        moved: false,
        wasSnappedX: Math.abs(cur.x) < 0.005,
        wasSnappedY: Math.abs(cur.y) < 0.005,
      };
    } else if (pts.length >= 2) {
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      gestureRef.current = {
        slotIndex,
        photoId: photo.id,
        slotW: Math.max(40, rect.width),
        slotH: Math.max(40, rect.height),
        startOffset: { ...cur },
        startPoint: { x: midX, y: midY },
        startDist: Math.max(12, dist),
        moved: true,
        wasSnappedX: false,
        wasSnappedY: false,
      };
    }
  };

  const handleSlotPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(event.pointerId)) return;
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const g = gestureRef.current;
    if (!g) return;

    const pts = [...pointersRef.current.values()];
    let nextX = g.startOffset.x;
    let nextY = g.startOffset.y;
    let nextZoom = g.startOffset.zoom;

    if (pts.length >= 2 && g.startDist > 0) {
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      nextZoom = clamp(Number((g.startOffset.zoom * (dist / g.startDist)).toFixed(2)), 1, 2.5);
      const dx = midX - g.startPoint.x;
      const dy = midY - g.startPoint.y;
      nextX = clamp(g.startOffset.x - dx / (g.slotW * 0.55), -1, 1);
      nextY = clamp(g.startOffset.y - dy / (g.slotH * 0.55), -1, 1);
      g.moved = true;
    } else if (pts.length === 1) {
      const dx = pts[0].x - g.startPoint.x;
      const dy = pts[0].y - g.startPoint.y;
      if (!g.moved && Math.hypot(dx, dy) < 5) return;
      g.moved = true;
      nextX = clamp(g.startOffset.x - dx / (g.slotW * 0.55), -1, 1);
      nextY = clamp(g.startOffset.y - dy / (g.slotH * 0.55), -1, 1);
    }

    const snapX = Math.abs(nextX) < 0.035;
    const snapY = Math.abs(nextY) < 0.035;
    if (snapX) nextX = 0;
    if (snapY) nextY = 0;
    if ((snapX && !g.wasSnappedX) || (snapY && !g.wasSnappedY)) {
      void triggerSelectionHaptic();
    }
    g.wasSnappedX = snapX;
    g.wasSnappedY = snapY;

    setSelectedSlot(g.slotIndex);
    setDragVisual({ slotIndex: g.slotIndex, snapX, snapY, zoom: nextZoom });

    const nextOffset: PhotoCropOffset = {
      x: Number(nextX.toFixed(3)),
      y: Number(nextY.toFixed(3)),
      zoom: Number(nextZoom.toFixed(2)),
    };

    // For live video pieces, mutate offsetsRef & tick canvas directly with zero React re-render lag
    if (hasVideo && sessionRef.current) {
      offsetsRef.current = { ...offsetsRef.current, [g.photoId]: nextOffset };
      sessionRef.current.setPhotoOffsets(offsetsRef.current);
      return;
    }

    const now = performance.now();
    if (now - lastCommitRef.current >= 95) {
      lastCommitRef.current = now;
      commitPhotoOffset(g.photoId, nextOffset);
    }
  };

  const handleSlotPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    const ptsBefore = [...pointersRef.current.values()];
    pointersRef.current.delete(event.pointerId);

    if (g && pointersRef.current.size === 0) {
      if (!g.moved) {
        const now = Date.now();
        if (lastTapRef.current.slotIndex === g.slotIndex && now - lastTapRef.current.time < 320) {
          lastTapRef.current = { slotIndex: -1, time: 0 };
          resetSlotOffset(g.photoId);
        } else {
          lastTapRef.current = { slotIndex: g.slotIndex, time: now };
          setSelectedSlot((cur) => (cur === g.slotIndex ? null : g.slotIndex));
          void triggerSelectionHaptic();
        }
      } else if (ptsBefore.length >= 1) {
        const pt = ptsBefore[0];
        let nextX = g.startOffset.x;
        let nextY = g.startOffset.y;
        let nextZoom = dragVisual?.zoom ?? g.startOffset.zoom;
        if (ptsBefore.length === 1) {
          const dx = pt.x - g.startPoint.x;
          const dy = pt.y - g.startPoint.y;
          nextX = clamp(g.startOffset.x - dx / (g.slotW * 0.55), -1, 1);
          nextY = clamp(g.startOffset.y - dy / (g.slotH * 0.55), -1, 1);
          if (Math.abs(nextX) < 0.035) nextX = 0;
          if (Math.abs(nextY) < 0.035) nextY = 0;
        }
        commitPhotoOffset(g.photoId, {
          x: Number(nextX.toFixed(3)),
          y: Number(nextY.toFixed(3)),
          zoom: Number(nextZoom.toFixed(2)),
        });
      }
      gestureRef.current = null;
      setDragVisual(null);
    } else if (g && pointersRef.current.size === 1) {
      // Transition cleanly from 2-finger pinch to 1-finger pan
      const remaining = [...pointersRef.current.values()][0];
      const cur = draft.photoOffsets?.[g.photoId] ?? g.startOffset;
      gestureRef.current = {
        ...g,
        startOffset: { ...cur },
        startPoint: { ...remaining },
        startDist: 0,
      };
    }
  };

  const handleSlotWheel = (photo: RollPhotoItem, event: ReactWheelEvent<HTMLDivElement>) => {
    if (!event.ctrlKey && Math.abs(event.deltaY) < 2) return;
    event.preventDefault();
    const cur = draft.photoOffsets?.[photo.id] ?? { x: 0, y: 0, zoom: 1 };
    const delta = -event.deltaY * 0.0025;
    const nextZoom = clamp(Number((cur.zoom + delta).toFixed(2)), 1, 2.5);
    if (nextZoom !== cur.zoom) {
      commitPhotoOffset(photo.id, { ...cur, zoom: nextZoom });
    }
  };

  const selectedPhoto = selectedSlot !== null && usedPhotos.length > 0
    ? usedPhotos[selectedSlot % usedPhotos.length]
    : undefined;
  const selectedPhotoOffset = selectedPhoto ? (draft.photoOffsets?.[selectedPhoto.id] ?? { x: 0, y: 0, zoom: 1 }) : undefined;
  const selectedPhotoModified = Boolean(
    selectedPhotoOffset && (Math.abs(selectedPhotoOffset.x) > 0.005 || Math.abs(selectedPhotoOffset.y) > 0.005 || selectedPhotoOffset.zoom > 1.01),
  );

  const openTextEditor = (zoneId?: string) => {
    const targetId = zoneId ?? textZones[0]?.id ?? "title";
    if (!editingTextZoneId) {
      textSnapshotRef.current = {
        title: draft.title,
        subtitle: draft.subtitle,
        textFields: draft.textFields ? { ...draft.textFields } : undefined,
        titleFont: draft.titleFont,
        showTitle: draft.showTitle,
      };
    }
    setSelectedSlot(null);
    setCategoryMenuOpen(false);
    setSheet(undefined);
    setTextHintVisible(false);
    if (draft.showTitle === false) {
      update({ showTitle: true });
    }
    setEditingTextZoneId(targetId);
  };

  const applyTextModal = () => {
    textSnapshotRef.current = null;
    setEditingTextZoneId(null);
    resetViewportScroll();
  };

  const cancelTextModal = () => {
    if (textSnapshotRef.current) {
      update(textSnapshotRef.current);
      textSnapshotRef.current = null;
    }
    setEditingTextZoneId(null);
    resetViewportScroll();
  };

  const waitingBackdrop = useMemo(() => {
    if (!supportsPaper) return framePreset?.previewBg ?? "#0b0b0c";
    if (activePaperTone === "burgundy") return "radial-gradient(circle at 50% 42%, #5c1c24, #3b1015 86%)";
    if (activePaperTone === "royal-blue") return "radial-gradient(circle at 50% 42%, #1e46a0, #10265c 86%)";
    return getPaperHex(activePaperTone);
  }, [supportsPaper, framePreset, activePaperTone]);
  const waitingDark = !supportsPaper || isDarkPaper(activePaperTone);
  const waitingStackCard = draft.layout === "polaroid-stack" ? getPolaroidStackFrontCard(draft.aspect) : undefined;
  const waitingHorizontalTrio = draft.layout === "film-trio" && getPosterRatio(draft.aspect) >= 0.95;

  const quickBarCols = 3 + (supportsPaper ? 1 : 0) + (allowedAspects.length > 1 ? 1 : 0);

  return (
    <main className="screen-dark-locked editor-screen compose-screen compose-reform" data-minimized={hudMinimized ? "" : undefined}>
      <div className="editor-content">
        {usedPhotos[0] && (
          <div className="compose-ambience-wrap" aria-hidden="true">
            <img className="editor-ambience" src={usedPhotos[0].originalDataUrl} alt="" />
          </div>
        )}
        <header className="editor-header compose-reform-header">
          <div className="compose-header-left">
            <button
              type="button"
              className="liquid-glass liquid-circle compose-header-circle"
              aria-label="Back"
              onClick={onBack}
            >
              <ChevronLeft size={19} strokeWidth={1.9} />
            </button>
            <button
              type="button"
              className="liquid-glass liquid-circle compose-header-circle"
              aria-label={hudMinimized ? "Show controls" : "Minimize controls for full preview"}
              aria-pressed={hudMinimized}
              onClick={() => {
                setSelectedSlot(null);
                setCategoryMenuOpen(false);
                setHudMinimized((prev) => !prev);
                void triggerSelectionHaptic();
              }}
            >
              {hudMinimized ? <Minimize2 size={15} strokeWidth={1.85} aria-hidden="true" /> : <Maximize2 size={15} strokeWidth={1.85} aria-hidden="true" />}
            </button>
          </div>

          <h1 className="compose-reform-title">Compose</h1>

          <div className="compose-header-right">
            <button
              type="button"
              className="liquid-glass liquid-circle compose-header-circle"
              aria-label="Share"
              disabled={!ready || saving}
              onClick={() => {
                setCategoryMenuOpen(false);
                void save(true);
              }}
            >
              <Share size={15} strokeWidth={1.85} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="compose-save-btn"
              disabled={!ready || saving}
              onClick={() => {
                setCategoryMenuOpen(false);
                void save(false);
              }}
            >
              {savedNotice && <Check size={13} strokeWidth={2.3} aria-hidden="true" />}
              <span>{saving ? "Saving…" : savedNotice ? "Saved" : "Save"}</span>
            </button>
          </div>
        </header>

        <div
          className="editor-stage"
          aria-busy={!ready && !waitingForPhotos && failedKey !== renderKey}
          onClick={() => {
            setSelectedSlot(null);
            setCategoryMenuOpen(false);
          }}
        >
          <div className="compose-stage-box">
            <div className="compose-stage-stack" data-has-video={hasVideo ? "" : undefined}>
              {missingCount > 0 && savedPreview ? (
                <img className="editor-art" style={artStyle} src={savedPreview} alt="Saved composition" />
              ) : waitingForPhotos ? (
            <div
              className="compose-stage-frame compose-waiting-stage"
              style={{
                ...artStyle,
                background: waitingBackdrop,
                color: waitingDark ? "#f4efe6" : "#26231d",
              }}
              data-layout={draft.layout}
              data-tone={waitingDark ? "dark" : "light"}
            >
              {draft.layout === "contact-sheet" && <span className="tpl-art-sprocket-35" aria-hidden="true" />}
              {draft.layout === "binder-9" && (
                <span className="tpl-art-binder" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
              )}
              {draft.layout === "polaroid-stack" && <span className="tpl-art-folded-sheet" aria-hidden="true" />}
              {waitingStackCard && (
                <span
                  className="tpl-art-polaroid-stack-card"
                  style={{
                    left: `${waitingStackCard.x * 100}%`,
                    top: `${waitingStackCard.y * 100}%`,
                    width: `${waitingStackCard.w * 100}%`,
                    height: `${waitingStackCard.h * 100}%`,
                    zIndex: 2,
                  }}
                  aria-hidden="true"
                />
              )}
              {waitingHorizontalTrio && <span className="tpl-art-trio-h-band" aria-hidden="true" />}
              {slotRects.slice(0, selectedLayout.minPhotos).map((slot, i) => {
                const photo = usedPhotos[i];
                const compactCell = slot.w < 0.3 || slot.h < 0.24;
                const slotStyle: CSSProperties = {
                  left: `${slot.x * 100}%`,
                  top: `${slot.y * 100}%`,
                  width: `${slot.w * 100}%`,
                  height: `${slot.h * 100}%`,
                  borderRadius: slot.radius ? `${Math.max(2, Math.round(slot.radius * 120))}px` : undefined,
                  zIndex: draft.layout === "polaroid-stack" && i === 1 ? 3 : 1,
                };
                return photo ? (
                  <div key={`${draft.layout}-wait-${i}`} className="compose-waiting-slot-photo" style={slotStyle}>
                    <FilmCanvas
                      sourceUrl={photo.originalDataUrl}
                      recipe={photo.recipe}
                      targetWidth={260}
                      targetHeight={320}
                      className="h-full w-full object-cover"
                    />
                  </div>
                ) : (
                  <button
                    key={`${draft.layout}-wait-${i}`}
                    type="button"
                    className="compose-waiting-slot-empty"
                    data-compact={compactCell ? "" : undefined}
                    style={slotStyle}
                    aria-label={`Add photo for frame ${i + 1}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSavedNotice("");
                      setSheet("photos");
                      void triggerSelectionHaptic();
                    }}
                  >
                    <Plus size={compactCell ? 14 : 18} strokeWidth={1.9} aria-hidden="true" />
                    <span>{compactCell ? `${i + 1}` : `Photo ${i + 1}`}</span>
                  </button>
                );
              })}
            </div>
          ) : hasVideo || preview ? (
            <div className="compose-stage-frame" style={artStyle}>
              {hasVideo ? (
                <canvas
                  ref={liveCanvasRef}
                  className="editor-art compose-stage-img compose-live-canvas"
                  aria-label={effectiveTitle || framePreset?.name || "Live video composition"}
                />
              ) : (
                <img
                  className="editor-art compose-stage-img"
                  src={preview!.url}
                  alt={effectiveTitle || framePreset?.name || "Composition preview"}
                  draggable={false}
                />
              )}
              <div className="compose-interactive-layer" aria-label="Drag or pinch any frame to reposition">
                {slotRects.map((slot, slotIndex) => {
                  const photo = usedPhotos.length > 0 ? usedPhotos[slotIndex % usedPhotos.length] : undefined;
                  if (!photo) return null;
                  const isDragging = dragVisual?.slotIndex === slotIndex;
                  const isActive = selectedSlot === slotIndex;
                  return (
                    <div
                      key={`${draft.layout}-${slotIndex}`}
                      role="button"
                      tabIndex={0}
                      aria-label={`Reposition frame ${slotIndex + 1}. Drag to pan, pinch to zoom, double-tap to reset.`}
                      className="compose-interactive-slot"
                      data-active={isActive || isDragging ? "" : undefined}
                      data-dragging={isDragging ? "" : undefined}
                      style={{
                        left: `${slot.x * 100}%`,
                        top: `${slot.y * 100}%`,
                        width: `${slot.w * 100}%`,
                        height: `${slot.h * 100}%`,
                        borderRadius: slot.radius ? `${Math.max(2, Math.round(slot.radius * 120))}px` : undefined,
                      }}
                      onClick={(e) => e.stopPropagation()}
                      onPointerDown={(e) => handleSlotPointerDown(slotIndex, photo, e)}
                      onPointerMove={handleSlotPointerMove}
                      onPointerUp={handleSlotPointerUp}
                      onPointerCancel={handleSlotPointerUp}
                      onWheel={(e) => handleSlotWheel(photo, e)}
                    >
                      {isDragging && dragVisual.snapX && <span className="compose-snap-line compose-snap-x" aria-hidden="true" />}
                      {isDragging && dragVisual.snapY && <span className="compose-snap-line compose-snap-y" aria-hidden="true" />}
                      {isDragging && (
                        <span className="compose-drag-badge" aria-hidden="true">
                          {dragVisual.zoom > 1.01 ? `${dragVisual.zoom.toFixed(1)}×` : dragVisual.snapX && dragVisual.snapY ? "Centered" : "Panning"}
                        </span>
                      )}
                    </div>
                  );
                })}
                {showTitle && textZones.map((zone) => {
                  const isEditingThis = editingTextZoneId === zone.id;
                  return (
                    <button
                      key={`${draft.layout}-text-${zone.id}`}
                      type="button"
                      className="compose-interactive-text"
                      data-zone={zone.id}
                      data-active={isEditingThis ? "" : undefined}
                      aria-label={`Edit ${zone.label}`}
                      style={{
                        left: `${zone.x * 100}%`,
                        top: `${zone.y * 100}%`,
                        width: `${zone.w * 100}%`,
                        height: `${zone.h * 100}%`,
                      }}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        openTextEditor(zone.id);
                        void triggerSelectionHaptic();
                      }}
                    >
                      <span className="sr-only">Edit {zone.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="editor-art editor-empty-art" style={artStyle} role="status">
              {failedKey === renderKey ? "Couldn’t render this piece" : "Developing preview…"}
            </div>
          )}

              {hasVideo && !waitingForPhotos && !hudMinimized && (
                <div className="compose-video-controls" onClick={(e) => e.stopPropagation()}>
                  <div className="liquid-glass compose-video-transport">
                    <button
                      type="button"
                      className="compose-video-play-btn"
                      aria-label={livePlaying ? "Pause video preview" : "Play video preview"}
                      onClick={() => {
                        sessionRef.current?.togglePlay();
                        void triggerSelectionHaptic();
                      }}
                    >
                      {livePlaying ? <Pause size={12} fill="currentColor" aria-hidden="true" /> : <Play size={12} fill="currentColor" aria-hidden="true" />}
                    </button>
                    <input
                      type="range"
                      className="compose-video-scrubber"
                      aria-label="Scrub video preview"
                      min={0}
                      max={Math.max(0.2, liveDuration || longestDurationSec)}
                      step={0.04}
                      value={Math.min(liveTime, Math.max(0.2, liveDuration || longestDurationSec))}
                      onChange={(e) => {
                        const nextTime = Number(e.target.value);
                        setLiveTime(nextTime);
                        void sessionRef.current?.seek(nextTime);
                      }}
                    />
                    <span className="compose-video-time">
                      {formatDurationBadge(liveTime)} / {formatDurationBadge(liveDuration || longestDurationSec)}
                    </span>
                    {uniqueVideos.length === 1 && (
                      <button
                        type="button"
                        className="compose-video-sound-pill"
                        aria-pressed={audioMode !== "mute"}
                        aria-label={audioMode === "mute" ? "Unmute sound" : "Mute sound"}
                        onClick={() => {
                          update({ videoAudioMode: audioMode === "mute" ? "primary" : "mute" });
                          void triggerSelectionHaptic();
                        }}
                      >
                        {audioMode === "mute" ? <VolumeX size={12} aria-hidden="true" /> : <Volume2 size={12} aria-hidden="true" />}
                        <span>{audioMode === "mute" ? "Muted" : "Sound On"}</span>
                      </button>
                    )}
                  </div>

                  {(uniqueVideos.length >= 2 || durationDiffers) && (
                    <div className="compose-video-audio-row" role="group" aria-label="Video audio and duration">
                      {uniqueVideos.length >= 2 && (
                        <>
                          {videoSlotIndices.map((slotIdx) => {
                            const isActiveSlotAudio =
                              audioMode !== "mute"
                              && audioMode !== "mix"
                              && activeAudioSlotIndex === slotIdx;
                            return (
                              <button
                                key={`audio-slot-${slotIdx}`}
                                type="button"
                                className="liquid-glass compose-video-chip"
                                aria-pressed={isActiveSlotAudio}
                                aria-label={`Audio from slot ${slotIdx + 1}`}
                                onClick={() => {
                                  update({ videoAudioMode: "slot", videoAudioSlot: slotIdx });
                                  void triggerSelectionHaptic();
                                }}
                              >
                                <Volume2 size={11} aria-hidden="true" />
                                <span>#{slotIdx + 1}</span>
                              </button>
                            );
                          })}
                          <button
                            type="button"
                            className="liquid-glass compose-video-chip"
                            aria-pressed={audioMode === "mix"}
                            onClick={() => {
                              update({ videoAudioMode: audioMode === "mix" ? "primary" : "mix" });
                              void triggerSelectionHaptic();
                            }}
                          >
                            <span>Mix all</span>
                          </button>
                          <button
                            type="button"
                            className="liquid-glass compose-video-chip"
                            aria-pressed={audioMode === "mute"}
                            onClick={() => {
                              update({ videoAudioMode: audioMode === "mute" ? "primary" : "mute" });
                              void triggerSelectionHaptic();
                            }}
                          >
                            <VolumeX size={11} aria-hidden="true" />
                            <span>Mute</span>
                          </button>
                        </>
                      )}
                      {durationDiffers && (
                        <button
                          type="button"
                          className="liquid-glass compose-video-chip"
                          aria-pressed={durationMode === "shortest"}
                          aria-label="Toggle composed duration mode"
                          onClick={() => {
                            update({ videoDurationMode: durationMode === "longest" ? "shortest" : "longest" });
                            void triggerSelectionHaptic();
                          }}
                        >
                          <Clock size={11} aria-hidden="true" />
                          <span>
                            {durationMode === "longest"
                              ? `Longest (${Math.round(longestDurationSec)}s)`
                              : `Shortest (${Math.round(shortestDurationSec)}s)`}
                          </span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="compose-stage-meta">
                {selectedPhoto && selectedSlot !== null && !dragVisual && !waitingForPhotos ? (
                  <div className="liquid-glass compose-slot-chip" onClick={(e) => e.stopPropagation()}>
                    {selectedLayout.maxPhotos > 1 && <span className="compose-slot-chip-label">#{selectedSlot + 1}</span>}
                    <button
                      type="button"
                      onClick={() => {
                        const cur = selectedPhotoOffset ?? { x: 0, y: 0, zoom: 1 };
                        const nextZoom = cur.zoom >= 1.8 ? 1 : Number(clamp(cur.zoom + 0.35, 1, 2.5).toFixed(2));
                        commitPhotoOffset(selectedPhoto.id, { ...cur, zoom: nextZoom });
                        void triggerSelectionHaptic();
                      }}
                    >
                      {(selectedPhotoOffset?.zoom ?? 1).toFixed(1)}×
                    </button>
                    {selectedPhoto.mediaType === "video" && uniqueVideos.length >= 2 && (
                      <button
                        type="button"
                        aria-pressed={audioMode !== "mute" && audioMode !== "mix" && activeAudioSlotIndex === selectedSlot}
                        onClick={() => {
                          const isThisActive = audioMode !== "mute" && audioMode !== "mix" && activeAudioSlotIndex === selectedSlot;
                          update(isThisActive
                            ? { videoAudioMode: "mute" }
                            : { videoAudioMode: "slot", videoAudioSlot: selectedSlot });
                          void triggerSelectionHaptic();
                        }}
                      >
                        {audioMode !== "mute" && audioMode !== "mix" && activeAudioSlotIndex === selectedSlot
                          ? <Volume2 size={11} aria-hidden="true" />
                          : <VolumeX size={11} aria-hidden="true" />}
                        {" "}Audio
                      </button>
                    )}
                    {onEditPhoto && (
                      <button
                        type="button"
                        onClick={() => {
                          onEditPhoto(selectedPhoto.id);
                          void triggerSelectionHaptic();
                        }}
                      >
                        <SlidersHorizontal size={11} aria-hidden="true" /> Edit
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setSwapSourceIndex(selectedSlot);
                        setSheet("photos");
                        void triggerSelectionHaptic();
                      }}
                    >
                      Replace
                    </button>
                    {selectedPhotoModified && (
                      <button type="button" onClick={() => resetSlotOffset(selectedPhoto.id)}>
                        <RotateCcw size={11} aria-hidden="true" /> Reset
                      </button>
                    )}
                  </div>
                ) : saveError ? (
                  <p className="liquid-glass compose-stage-pill" data-tone="error" role="alert">
                    {saveError}
                  </p>
                ) : savedNotice ? (
                  <p className="liquid-glass compose-stage-pill" role="status">
                    <Check size={12} strokeWidth={2.3} aria-hidden="true" />
                    <span>{savedNotice}</span>
                  </p>
                ) : missingCount > 0 ? (
                  <button
                    type="button"
                    className="liquid-glass compose-stage-pill"
                    role="status"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSheet("photos");
                      void triggerSelectionHaptic();
                    }}
                  >
                    {missingMessage}
                  </button>
                ) : needed > 0 ? (
                  <button
                    type="button"
                    className="liquid-glass compose-stage-pill"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSheet("photos");
                      void triggerSelectionHaptic();
                    }}
                  >
                    <Plus size={12} strokeWidth={2.2} aria-hidden="true" />
                    <span>Add {needed} more {needed === 1 ? "photo" : "photos"} for {selectedLayout.name}</span>
                  </button>
                ) : failedKey === renderKey && !waitingForPhotos ? (
                  <p className="liquid-glass compose-stage-pill" data-tone="error" role="alert">
                    Couldn’t render this selection. Try another template or photo.
                  </p>
                ) : !dragVisual && !waitingForPhotos && !editingTextZoneId && textHintVisible && textZones.length > 0 ? (
                  <button
                    type="button"
                    className="liquid-glass compose-text-hint-pill"
                    onClick={(e) => {
                      e.stopPropagation();
                      openTextEditor(textZones[0]?.id);
                      void triggerSelectionHaptic();
                    }}
                  >
                    <Pencil size={11} aria-hidden="true" /> Tap any text to edit
                  </button>
                ) : (
                  <span className="compose-frame-caption">
                    {framePreset?.name ?? selectedLayout.name} · {ASPECT_LABELS[draft.aspect]}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        {hudMinimized && (
          <div className="hud-restore-bar">
            <div className="hud-restore-pills">
              <button
                type="button"
                className="liquid-glass liquid-pill hud-restore-btn"
                onClick={() => { setHudMinimized(false); void triggerSelectionHaptic(); }}
              >
                <SlidersHorizontal size={14} aria-hidden="true" /> Show controls
              </button>
            </div>
          </div>
        )}

        <div className="compose-tray-wrap" aria-hidden={hudMinimized || undefined}>
          {!hudMinimized && exportAccess?.showPill && exportAccess.pillText && (
            <div className="compose-quota-row">
              <button
                type="button"
                className={`export-quota-pill${exportAccess.isLastFree || exportAccess.remaining === 0 ? " is-warn" : ""}`}
                onClick={() => {
                  onOpenPro?.({
                    source: exportAccess.paywallSource ?? "compose-quota",
                    remaining: exportAccess.remaining ?? undefined,
                    limit: exportAccess.limit ?? undefined,
                  });
                  void triggerSelectionHaptic();
                }}
              >
                <span className="export-quota-pill-dot" aria-hidden="true" />
                <span>{exportAccess.pillText}</span>
              </button>
            </div>
          )}
          {categoryMenuOpen && !hudMinimized && (
            <div className="liquid-glass compose-category-popover" role="group" aria-label="Template categories">
              {TEMPLATE_CATEGORIES.map(({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={templateCategory === id}
                  onClick={() => {
                    setTemplateCategory(id);
                    setCategoryMenuOpen(false);
                    void triggerSelectionHaptic();
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          <div className="liquid-glass editor-panel compose-controls compose-tray">
            <div className="compose-tier-frames">
              <button
                type="button"
                className="compose-filter-btn"
                aria-label={`Filter templates (${activeCategoryLabel})`}
                aria-expanded={categoryMenuOpen}
                aria-haspopup="true"
                data-filtered={templateCategory !== "all" ? "" : undefined}
                onClick={() => {
                  setCategoryMenuOpen((prev) => !prev);
                  void triggerSelectionHaptic();
                }}
              >
                <span className="compose-filter-label">
                  <span>{activeCategoryLabel}</span>
                  <ChevronDown size={11} strokeWidth={2.1} className="compose-filter-chevron" aria-hidden="true" />
                </span>
                <span className="compose-filter-sub">Frames</span>
              </button>

              <span className="compose-strip-divider" aria-hidden="true" />

              <div ref={templateStripRef} className="compose-template-strip" role="group" aria-label="Frame templates">
                {visiblePresets.map((preset) => {
                  const active = draft.layout === preset.id;
                  return (
                    <button
                      key={preset.id}
                      ref={(el) => { thumbRefs.current[preset.id] = el; }}
                      type="button"
                      className="compose-template-thumb"
                      aria-pressed={active}
                      onClick={() => {
                        setCategoryMenuOpen(false);
                        if (active) return;
                        setSelectedSlot(null);
                        setEditingTextZoneId(null);
                        const prevDefaults = getDefaultTextFields(draft.layout);
                        const nextDefaults = getDefaultTextFields(preset.id);
                        const prevHasStarter = Boolean(
                          prevDefaults.title
                          || prevDefaults.subtitle
                          || Object.keys(prevDefaults.textFields).length,
                        );
                        const nextHasStarter = Boolean(
                          nextDefaults.title
                          || nextDefaults.subtitle
                          || Object.keys(nextDefaults.textFields).length,
                        );
                        const keepUserTitle = !prevHasStarter && !nextHasStarter;
                        const nextFont: ComposeDraft["titleFont"] =
                          preset.id === "polaroid-script"
                            ? "handwritten"
                            : (draft.titleFont === "handwritten" || draft.titleFont === "condensed")
                              ? "instrument-italic"
                              : draft.titleFont;
                        update({
                          layout: preset.id,
                          aspect: preset.aspect,
                          paperTone: preset.supportsPaper ? preset.defaultTone : draft.paperTone,
                          title: keepUserTitle ? draft.title : nextDefaults.title,
                          subtitle: keepUserTitle ? draft.subtitle : nextDefaults.subtitle,
                          textFields: Object.keys(nextDefaults.textFields).length ? nextDefaults.textFields : undefined,
                          titleFont: nextFont,
                          showTitle: true,
                        });
                        void triggerSelectionHaptic();
                      }}
                    >
                      <span className="compose-template-thumb-stage" aria-hidden="true">
                        <RealTemplatePreview
                          preset={preset}
                          aspect={active ? draft.aspect : preset.aspect}
                          className="compose-template-thumb-art"
                        />
                      </span>
                      <span className="compose-template-thumb-name">{preset.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="compose-tray-divider" aria-hidden="true" />

            <div
              className="compose-quick-bar compose-tier-dock"
              role="group"
              aria-label="Composition tools"
              style={{ gridTemplateColumns: `repeat(${quickBarCols}, minmax(0, 1fr))` }}
            >
              <button
                type="button"
                aria-pressed={Boolean(editingTextZoneId) || hasAnyTextContent}
                onClick={() => {
                  openTextEditor(textZones[0]?.id);
                  void triggerSelectionHaptic();
                }}
              >
                <Type size={16} strokeWidth={1.65} aria-hidden="true" />
                <span>Text</span>
              </button>
              {supportsPaper && (
                <button
                  type="button"
                  aria-pressed={sheet === "paper"}
                  onClick={() => {
                    setCategoryMenuOpen(false);
                    setSheet("paper");
                    void triggerSelectionHaptic();
                  }}
                >
                  <span
                    className="compose-quick-dot"
                    style={{ background: getPaperHex(activePaperTone) }}
                    aria-hidden="true"
                  />
                  <span>Paper</span>
                </button>
              )}
              {allowedAspects.length > 1 && (
                <button
                  type="button"
                  aria-pressed={sheet === "format"}
                  onClick={() => {
                    setCategoryMenuOpen(false);
                    setSheet("format");
                    void triggerSelectionHaptic();
                  }}
                >
                  <Ratio size={16} strokeWidth={1.65} aria-hidden="true" />
                  <span>{ASPECT_LABELS[draft.aspect]}</span>
                </button>
              )}
              <button
                type="button"
                aria-pressed={sheet === "look" || Boolean(draft.stockOverride || draft.moodOverride || draft.toneOverride)}
                onClick={() => {
                  setCategoryMenuOpen(false);
                  setLookTab(draft.stockOverride ? (getFilmStock(draft.stockOverride).drawerTab ?? "film") : "film");
                  setSheet("look");
                  void triggerSelectionHaptic();
                }}
              >
                <Aperture size={16} strokeWidth={1.65} aria-hidden="true" />
                <span>Look</span>
              </button>
              <button
                type="button"
                aria-pressed={sheet === "photos"}
                onClick={() => {
                  setCategoryMenuOpen(false);
                  setSwapSourceIndex(null);
                  setSheet("photos");
                  void triggerSelectionHaptic();
                }}
              >
                <Images size={16} strokeWidth={1.65} aria-hidden="true" />
                <span>Photos</span>
                {(needed > 0 || missingCount > 0) && <span className="compose-tool-badge" aria-hidden="true" />}
              </button>
            </div>
          </div>
        </div>
      </div>

      {activeTextZone && (() => {
        const currentText = getZoneValue(activeTextZone.id);
        const templateName = framePreset?.name ?? selectedLayout.name;
        const activeFontMeta = FONT_OPTIONS.find((f) => f.id === draft.titleFont) ?? FONT_OPTIONS[0];
        const backdropStyle = vvMetrics
          ? ({
              "--vv-top": `${vvMetrics.top}px`,
              "--vv-height": `${vvMetrics.height}px`,
              "--kb-pad": vvMetrics.kbInset > 0
                ? "10px"
                : "max(16px, var(--bottom-inset))",
            } as CSSProperties)
          : undefined;
        const cycleZone = (delta: number) => {
          if (textZones.length < 2) return;
          const idx = textZones.findIndex((z) => z.id === activeTextZone.id);
          const next = textZones[(idx + delta + textZones.length) % textZones.length];
          if (next) {
            setEditingTextZoneId(next.id);
            void triggerSelectionHaptic();
          }
        };

        return (
          <div
            className="compose-text-modal-backdrop"
            style={backdropStyle}
            role="dialog"
            aria-modal="true"
            aria-label={`Edit ${activeTextZone.label}`}
            onClick={applyTextModal}
          >
            <div className="compose-stage-focus-upper" onClick={(e) => e.stopPropagation()}>
              <div className="compose-stage-top-row">
                {textZones.length > 1 ? (
                  <div className="compose-stage-zone-strip" role="tablist" aria-label="Text fields">
                    {textZones.map((zone) => {
                      const isSelected = zone.id === activeTextZone.id;
                      return (
                        <button
                          key={zone.id}
                          type="button"
                          role="tab"
                          className="compose-stage-zone-pill"
                          aria-selected={isSelected}
                          onClick={() => {
                            setEditingTextZoneId(zone.id);
                            void triggerSelectionHaptic();
                          }}
                        >
                          {isSelected && <span className="compose-stage-kicker-dot" aria-hidden="true" />}
                          <span>{isSelected ? `${zone.label} · ${templateName}` : zone.label}</span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="liquid-glass compose-stage-kicker">
                    <span className="compose-stage-kicker-dot" aria-hidden="true" />
                    <span>{activeTextZone.label} · {templateName}</span>
                  </div>
                )}

                <button
                  type="button"
                  className="compose-stage-hide-pill"
                  aria-label="Hide text on frame"
                  onClick={() => {
                    textSnapshotRef.current = null;
                    update({ showTitle: false });
                    setEditingTextZoneId(null);
                    resetViewportScroll();
                    void triggerSelectionHaptic();
                  }}
                >
                  <EyeOff size={12} aria-hidden="true" />
                </button>
              </div>

              <div className="compose-stage-focus-center">
                <div
                  className="compose-elevated-text-card"
                  onPointerDown={(e) => { zoneSwipeStartXRef.current = e.clientX; }}
                  onPointerUp={(e) => {
                    if (zoneSwipeStartXRef.current === null) return;
                    const dx = e.clientX - zoneSwipeStartXRef.current;
                    zoneSwipeStartXRef.current = null;
                    if (Math.abs(dx) >= 36) {
                      cycleZone(dx < 0 ? 1 : -1);
                    }
                  }}
                >
                  <span className="compose-stage-reticle" data-corner="tl" aria-hidden="true" />
                  <span className="compose-stage-reticle" data-corner="tr" aria-hidden="true" />
                  <span className="compose-stage-reticle" data-corner="bl" aria-hidden="true" />
                  <span className="compose-stage-reticle" data-corner="br" aria-hidden="true" />
                  <div
                    className="compose-elevated-type-live"
                    data-font={draft.titleFont}
                    data-multiline={activeTextZone.multiline ? "" : undefined}
                    data-placeholder={currentText ? undefined : ""}
                  >
                    <span>{currentText || activeTextZone.placeholder}</span>
                    <span className="compose-elevated-caret" aria-hidden="true" />
                  </div>
                  <span className="compose-elevated-type-spec">
                    {activeFontMeta.spec} · {activeTextZone.label}
                  </span>
                </div>

                <div className="liquid-glass compose-stage-font-rail" role="group" aria-label="Typeface">
                  {FONT_OPTIONS.map((font) => (
                    <button
                      key={font.id}
                      type="button"
                      className="compose-stage-font-chip"
                      data-font={font.id}
                      aria-pressed={draft.titleFont === font.id}
                      onClick={() => {
                        update({ titleFont: font.id });
                        quickTextInputRef.current?.focus({ preventScroll: true });
                        void triggerSelectionHaptic();
                      }}
                    >
                      {font.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div
              className="liquid-glass compose-stage-input-rail"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                className="compose-stage-cancel-btn"
                onClick={() => {
                  cancelTextModal();
                  void triggerSelectionHaptic();
                }}
              >
                Cancel
              </button>
              <span className="compose-stage-rail-divider" aria-hidden="true" />
              {activeTextZone.multiline ? (
                <textarea
                  key={activeTextZone.id}
                  ref={(el) => { quickTextInputRef.current = el; }}
                  className="compose-stage-rail-input compose-stage-rail-textarea"
                  rows={1}
                  value={currentText}
                  placeholder={activeTextZone.placeholder}
                  maxLength={activeTextZone.maxLength ?? 220}
                  onChange={(event) => setZoneValue(activeTextZone.id, event.target.value)}
                  onBlur={resetViewportScroll}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.preventDefault();
                      cancelTextModal();
                    }
                  }}
                />
              ) : (
                <input
                  key={activeTextZone.id}
                  ref={(el) => { quickTextInputRef.current = el; }}
                  type="text"
                  className="compose-stage-rail-input"
                  value={currentText}
                  placeholder={activeTextZone.placeholder}
                  maxLength={activeTextZone.maxLength ?? 64}
                  onChange={(event) => setZoneValue(activeTextZone.id, event.target.value)}
                  onBlur={resetViewportScroll}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      applyTextModal();
                    } else if (event.key === "Escape") {
                      event.preventDefault();
                      cancelTextModal();
                    }
                  }}
                />
              )}
              {currentText.length > 0 && (
                <button
                  type="button"
                  className="compose-stage-clear-btn"
                  aria-label="Clear text"
                  onClick={() => {
                    setZoneValue(activeTextZone.id, "");
                    quickTextInputRef.current?.focus({ preventScroll: true });
                    void triggerSelectionHaptic();
                  }}
                >
                  <X size={12} aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                className="compose-stage-apply-btn"
                onClick={() => {
                  applyTextModal();
                  void triggerSelectionHaptic();
                }}
              >
                Apply
              </button>
            </div>
          </div>
        );
      })()}

      {(sheet === "paper" || sheet === "format") && (
        <GlassSheet title={sheet === "paper" ? "Paper & format" : "Format & paper"} onClose={() => setSheet(undefined)}>
          <div className="grid gap-3.5 pt-3">
            {supportsPaper && (
              <div>
                <p className="editor-note">
                  {draft.layout === "instax-mini" || draft.layout === "polaroid-float" || draft.layout === "polaroid-script" || draft.layout === "polaroid-aura"
                    ? "Card paper"
                    : "Canvas paper"}
                </p>
                <div className="compose-paper-swatches" role="group" aria-label="Paper tone">
                  {PAPER_SWATCHES.map((swatch) => (
                    <button
                      key={swatch.id}
                      type="button"
                      aria-pressed={activePaperTone === swatch.id}
                      onClick={() => { update({ paperTone: swatch.id }); void triggerSelectionHaptic(); }}
                    >
                      <span
                        className="compose-paper-dot"
                        data-dark={isDarkPaper(swatch.id) ? "" : undefined}
                        style={{ background: swatch.hex }}
                        aria-hidden="true"
                      />
                      {swatch.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <p className="editor-note mb-2">Canvas format</p>
              <div className="compose-aspect-grid" role="group" aria-label="Canvas aspect ratio">
                {allowedAspects.map((ratioId) => {
                  const r = getPosterRatio(ratioId);
                  const iconW = r >= 1 ? 22 : Math.max(11, Math.round(20 * r));
                  const iconH = r >= 1 ? Math.max(9, Math.round(22 / r)) : 20;
                  return (
                    <button
                      key={ratioId}
                      type="button"
                      className="compose-aspect-pill"
                      aria-pressed={draft.aspect === ratioId}
                      onClick={() => { update({ aspect: ratioId }); void triggerSelectionHaptic(); }}
                    >
                      <span
                        className="compose-aspect-icon"
                        style={{ width: `${iconW}px`, height: `${iconH}px` }}
                        aria-hidden="true"
                      />
                      <span>{ASPECT_LABELS[ratioId]}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={showCredits}
              className="sheet-hairline-row sheet-hairline-single"
              onClick={() => { update({ showCredits: !showCredits }); void triggerSelectionHaptic(); }}
            >
              <span>Film border credits</span>
              <span className="sheet-ios-switch" aria-hidden="true" />
            </button>
          </div>
        </GlassSheet>
      )}

      {sheet === "look" && (
        <GlassSheet title="Film look" onClose={() => setSheet(undefined)}>
          <p className="editor-note mt-2">Apply one consistent film stock across all frames in this piece, plus an optional Finishing Wash.</p>
          <div className="compose-look-tabs" role="tablist" aria-label="Film look categories">
            {COMPOSE_LOOK_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={lookTab === tab.id}
                aria-pressed={lookTab === tab.id}
                onClick={() => {
                  setLookTab(tab.id);
                  void triggerSelectionHaptic();
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <div key={lookTab} className="compose-look-strip" role="group" aria-label="Film stock override">
            <button
              type="button"
              className="compose-look-pill"
              aria-pressed={!draft.stockOverride}
              onClick={() => { update({ stockOverride: undefined }); void triggerSelectionHaptic(); }}
            >
              Keep original
            </button>
            {getStocksForTab(lookTab).map((film) => (
              <button
                key={film.id}
                type="button"
                className="compose-look-pill"
                aria-pressed={draft.stockOverride === film.id}
                onClick={() => { update({ stockOverride: film.id as FilmStockId }); void triggerSelectionHaptic(); }}
              >
                {film.name} {film.iso}
              </button>
            ))}
          </div>
          <div className="finishing-wash-section" role="region" aria-label="Wash optional modifier">
            <div className="finishing-wash-head">
              <div className="finishing-wash-title">
                <span>Wash</span>
                <small>{draft.moodOverride || draft.toneOverride ? "Layered" : "Optional"}</small>
              </div>
            </div>
            <div className="finishing-wash-strip" role="group" aria-label="Finishing wash">
              <button
                type="button"
                className="finishing-wash-pill"
                aria-pressed={!draft.moodOverride && !draft.toneOverride}
                onClick={() => {
                  update({ moodOverride: undefined, toneOverride: undefined });
                  void triggerSelectionHaptic();
                }}
              >
                None
              </button>
              {ACTIVE_FINISHING_WASHES.map((wash) => {
                const active = wash.kind === "mood"
                  ? draft.moodOverride === wash.id
                  : draft.toneOverride === wash.id;
                return (
                  <button
                    key={wash.key}
                    type="button"
                    className="finishing-wash-pill"
                    aria-pressed={active}
                    onClick={() => {
                      if (wash.kind === "mood") {
                        const nextMood: FilmMoodId | undefined = active ? undefined : (wash.id as FilmMoodId);
                        update({ moodOverride: nextMood, ...(nextMood ? { toneOverride: undefined } : {}) });
                      } else {
                        const nextTone: FilmToneId | undefined = active ? undefined : (wash.id as FilmToneId);
                        update({ toneOverride: nextTone, ...(nextTone ? { moodOverride: undefined } : {}) });
                      }
                      void triggerSelectionHaptic();
                    }}
                  >
                    {wash.name}
                  </button>
                );
              })}
            </div>
          </div>
        </GlassSheet>
      )}

      {sheet === "photos" && (() => {
        const showDonePill = usedPhotos.length >= selectedLayout.minPhotos && swapSourceIndex === null;
        const rollDisplayList = isFlexibleMulti ? rollPhotos : rollCandidates;
        return (
          <GlassSheet
            title={missingCount > 0 ? "Replace media" : needed ? "Add media" : "Media"}
            className="compose-photos-sheet"
            onClose={() => { setSwapSourceIndex(null); setSheet(undefined); }}
            headerAction={
              showDonePill ? (
                <button
                  type="button"
                  className="compose-photos-done-pill"
                  onClick={() => {
                    setSwapSourceIndex(null);
                    setSheet(undefined);
                    void triggerSelectionHaptic();
                  }}
                >
                  <Check size={13} strokeWidth={2.4} aria-hidden="true" />
                  <span>Done ({usedPhotos.length})</span>
                </button>
              ) : undefined
            }
          >
            <div className="compose-photos-sheet-body">
              {missingCount > 0 && <p className="editor-note mt-1">{missingMessage}</p>}

              <div className="mt-2">
                <div className="compose-photos-bar-head">
                  <span className="compose-photos-bar-title">
                    <span className="compose-capacity-badge">
                      {usedPhotos.length} / {selectedLayout.maxPhotos} {selectedLayout.maxPhotos === 1 ? "frame" : "frames"}
                    </span>
                    <span>
                      {swapSourceIndex !== null
                        ? photos.length > 1
                          ? `Slot ${swapSourceIndex + 1} · pick media below to replace`
                          : "Pick media below to replace"
                        : photos.length > 1
                          ? "Hold & drag to reorder"
                          : ""}
                    </span>
                    {rollHasAnyVideos && (
                      <span
                        className="compose-video-quota-badge"
                        data-full={videoLimitReached ? "" : undefined}
                      >
                        {uniqueVideos.length}/{MAX_UNIQUE_VIDEOS_PER_PIECE} videos
                      </span>
                    )}
                  </span>
                  {remainingCapacity > 0 && rollCandidates.length > 0 ? (
                    <button
                      type="button"
                      className="compose-reset-link"
                      onClick={() => {
                        let videoCount = uniqueVideos.length;
                        const picked: RollPhotoItem[] = [];
                        for (const candidate of rollCandidates) {
                          if (picked.length >= remainingCapacity) break;
                          if (candidate.mediaType === "video") {
                            if (videoCount >= MAX_UNIQUE_VIDEOS_PER_PIECE) continue;
                            videoCount += 1;
                          }
                          picked.push(candidate);
                        }
                        for (const candidate of picked) onAddPhoto(candidate.id);
                        if (usedPhotos.length + picked.length >= selectedLayout.maxPhotos) {
                          setSheet(undefined);
                        }
                        void triggerSuccessHaptic();
                      }}
                    >
                      Fill from Roll
                    </button>
                  ) : hasAnyOffsets && (
                    <button type="button" className="compose-reset-link" onClick={resetAllOffsets}>
                      <RotateCcw size={11} aria-hidden="true" /> Reset framing
                    </button>
                  )}
                </div>

                {(photos.length > 0 || canAddPhoto) && (
                  <div
                    ref={slotStripRef}
                    className="compose-slot-strip"
                    data-dragging={draggingSlot ? "" : undefined}
                    aria-label="Selected media"
                    onPointerMove={handleSlotCardPointerMove}
                    onPointerUp={(e) => {
                      if (slotDragRef.current?.pointerId === e.pointerId) clearSlotDrag(true);
                    }}
                    onPointerCancel={(e) => {
                      if (slotDragRef.current?.pointerId === e.pointerId) clearSlotDrag(false);
                    }}
                  >
                    {photos.map((photo, i) => {
                      const isSwapSource = swapSourceIndex === i;
                      const isDragging = draggingSlot?.index === i;
                      const isVideo = photo.mediaType === "video";
                      const isSlotAudioActive =
                        isVideo
                        && audioMode !== "mute"
                        && audioMode !== "mix"
                        && activeAudioSlotIndex === i;
                      return (
                        <div
                          key={`${photo.id}-${i}`}
                          ref={(node) => { slotCardRefs.current[i] = node; }}
                          className="compose-slot-card"
                          data-selected={isSwapSource ? "" : undefined}
                          data-dragging={isDragging ? "" : undefined}
                          style={isDragging ? { transform: `translate3d(${draggingSlot.offsetX}px, -4px, 0) scale(1.07)` } : undefined}
                          onPointerDown={(e) => handleSlotCardPointerDown(i, e)}
                          onContextMenu={(e) => e.preventDefault()}
                        >
                          <button
                            type="button"
                            className="compose-slot-card-btn"
                            aria-label={`Slot ${i + 1}${isVideo ? " video" : ""}`}
                            aria-pressed={isSwapSource}
                            onClick={() => {
                              if (slotDragRef.current?.suppressClick) {
                                slotDragRef.current = null;
                                return;
                              }
                              setSwapSourceIndex((cur) => {
                                const next = cur === i ? null : i;
                                if (next !== null) void triggerSelectionHaptic();
                                return next;
                              });
                            }}
                          >
                            <img src={photo.previewDataUrl ?? photo.originalDataUrl} alt="" loading="lazy" draggable={false} />
                            <span className="compose-slot-badge">{i + 1}</span>
                            {isVideo && (
                              <span className="compose-media-duration-pill">
                                <Play size={8} fill="currentColor" aria-hidden="true" />
                                {formatDurationBadge(photo.videoMeta?.durationSec)}
                              </span>
                            )}
                          </button>
                          {isVideo && videoSlotIndices.length >= 2 && (
                            <button
                              type="button"
                              className="compose-slot-audio-btn"
                              data-active={isSlotAudioActive ? "" : undefined}
                              aria-label={isSlotAudioActive ? `Mute slot ${i + 1}` : `Use audio from slot ${i + 1}`}
                              aria-pressed={isSlotAudioActive}
                              onClick={(e) => {
                                e.stopPropagation();
                                update(isSlotAudioActive
                                  ? { videoAudioMode: "mute" }
                                  : { videoAudioMode: "slot", videoAudioSlot: i });
                                void triggerSelectionHaptic();
                              }}
                            >
                              {isSlotAudioActive ? <Volume2 size={10} aria-hidden="true" /> : <VolumeX size={10} aria-hidden="true" />}
                            </button>
                          )}
                          {photos.length > 1 && missingCount === 0 && (
                            <button
                              type="button"
                              className="compose-slot-remove"
                              aria-label={`Remove slot ${i + 1}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setSavedNotice("");
                                setSwapSourceIndex(null);
                                onRemovePhoto(photo.id);
                              }}
                            >
                              <X size={11} />
                            </button>
                          )}
                        </div>
                      );
                    })}
                    {canAddPhoto && (
                      <>
                        <button
                          type="button"
                          className="compose-slot-add"
                          aria-label="Import photo"
                          onClick={() => fileInput.current?.click()}
                        >
                          <ImagePlus size={18} strokeWidth={1.7} />
                          <span>Photo</span>
                        </button>
                        {onImportVideo && (
                          <button
                            type="button"
                            className="compose-slot-add"
                            aria-label="Import video"
                            disabled={videoLimitReached || importingVideo}
                            onClick={() => void handleImportVideoAction()}
                          >
                            <Film size={18} strokeWidth={1.7} />
                            <span>{importingVideo ? "Loading…" : "Video"}</span>
                          </button>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>

              <p className="compose-reframe-hint">
                Drag or pinch directly on the preview to pan and zoom. Double-tap a frame to reset.
              </p>

              <input
                ref={fileInput}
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
                    if (typeof reader.result === "string") {
                      onImportPhoto(reader.result);
                      if (missingCount <= 1 && usedPhotos.length + 1 >= selectedLayout.maxPhotos) {
                        setSheet(undefined);
                      }
                    }
                  };
                  reader.onerror = () => setImportError(true);
                  reader.readAsDataURL(file);
                }}
              />

              <input
                ref={videoFileInput}
                type="file"
                accept="video/*"
                hidden
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (!file) return;
                  void handleWebVideoFileChange(file);
                }}
              />

              {!canAddPhoto && (
                <div className="compose-import-row mt-2">
                  <button type="button" className="control-quiet flex-1" onClick={() => fileInput.current?.click()}>
                    <ImagePlus size={16} /> Import Photo
                  </button>
                  {onImportVideo && (
                    <button
                      type="button"
                      className="control-quiet flex-1"
                      disabled={(videoLimitReached && photos[swapSourceIndex ?? 0]?.mediaType !== "video") || importingVideo}
                      onClick={() => void handleImportVideoAction()}
                    >
                      <Film size={16} /> {importingVideo ? "Loading…" : "Import Video"}
                    </button>
                  )}
                </div>
              )}
              {importError && <p className="mt-2 text-sm" role="alert">Couldn’t open this file.</p>}

              {!!rollDisplayList.length && (isFlexibleMulti || canAddPhoto || swapSourceIndex !== null || photos.length === 1) && (
                <div className="mt-3">
                  <p className="editor-note mb-1.5">From your roll</p>
                  <div className="compose-roll-grid" aria-label="From your roll">
                    {rollDisplayList.map((photo, i) => {
                      const isVideo = photo.mediaType === "video";
                      const pickedIndex = photos.findIndex((selected) => selected.id === photo.id);
                      const isPicked = pickedIndex !== -1;
                      const replacingSlot = (!canAddPhoto || swapSourceIndex !== null) && !isFlexibleMulti
                        ? photos[swapSourceIndex ?? 0]
                        : undefined;
                      const replacingVideo = replacingSlot?.mediaType === "video";
                      const blockedByLimit =
                        !isPicked
                        && (
                          (isFlexibleMulti && !canAddPhoto)
                          || (
                            isVideo
                            && videoLimitReached
                            && !uniqueVideoIds.has(photo.id)
                            && !replacingVideo
                          )
                        );
                      return (
                        <button
                          type="button"
                          key={photo.id}
                          className="compose-roll-tile"
                          data-picked={isPicked ? "" : undefined}
                          aria-pressed={isFlexibleMulti ? isPicked : undefined}
                          disabled={blockedByLimit}
                          aria-label={
                            isPicked
                              ? `Selected frame ${pickedIndex + 1}: ${photo.caption || `${isVideo ? "video" : "photo"} ${i + 1}`}`
                              : `Use ${photo.caption || `${isVideo ? "video" : "photo"} ${i + 1}`}`
                          }
                          onClick={() => {
                            if (blockedByLimit) return;
                            setSavedNotice("");
                            if (isFlexibleMulti && isPicked) {
                              if (photos.length > 1 && missingCount === 0) {
                                onRemovePhoto(photo.id);
                                void triggerSelectionHaptic();
                              }
                              return;
                            }
                            if ((!canAddPhoto || swapSourceIndex !== null) && !isFlexibleMulti && onReplacePhoto) {
                              const targetSlot = swapSourceIndex ?? 0;
                              onReplacePhoto(targetSlot, photo.id);
                              setSwapSourceIndex(null);
                              setSheet(undefined);
                            } else {
                              onAddPhoto(photo.id);
                              if (missingCount <= 1 && usedPhotos.length + 1 >= selectedLayout.maxPhotos) {
                                setSheet(undefined);
                              }
                            }
                            void triggerSelectionHaptic();
                          }}
                        >
                          <img src={photo.previewDataUrl ?? photo.originalDataUrl} alt="" loading="lazy" />
                          {isPicked && (
                            <span className="compose-roll-picked-badge" aria-hidden="true">
                              {pickedIndex + 1}
                            </span>
                          )}
                          {isVideo && (
                            <span className="compose-media-duration-pill">
                              <Play size={8} fill="currentColor" aria-hidden="true" />
                              {formatDurationBadge(photo.videoMeta?.durationSec)}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </GlassSheet>
        );
      })()}

      {exportProgress !== null && (
        <div className="compose-export-overlay" role="dialog" aria-modal="true" aria-label="Exporting video">
          <div className="liquid-glass compose-export-card">
            <p className="compose-export-title">
              Exporting {Math.round(exportProgress * 100)}%…
            </p>
            <div className="compose-export-track" aria-hidden="true">
              <span
                className="compose-export-fill"
                style={{ width: `${Math.max(4, Math.round(exportProgress * 100))}%` }}
              />
            </div>
            <button
              type="button"
              className="control-quiet compose-export-cancel"
              onClick={() => exportAbortRef.current?.abort()}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
