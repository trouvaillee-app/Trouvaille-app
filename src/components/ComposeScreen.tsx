import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from "react";
import {
  Aperture,
  Check,
  ChevronDown,
  ChevronLeft,
  Eraser,
  ImagePlus,
  Images,
  Maximize2,
  Minimize2,
  Palette,
  Pencil,
  Plus,
  Ratio,
  RotateCcw,
  Share,
  SlidersHorizontal,
  Type,
  X,
} from "lucide-react";
import type {
  ComposeDraft,
  ComposeLayout,
  ComposedPosterItem,
  FilmStockId,
  PhotoCropOffset,
  PosterAspect,
  RollPhotoItem,
  TemplateCategory,
  TemplatePaperTone,
} from "@/types";
import {
  CAMERA_FRAME_PRESETS,
  getAllowedAspects,
  getCameraFramePreset,
  getComposedSlotRects,
  getComposedTextZones,
  getDefaultTextFields,
  getFramePreviewImages,
  getPaperHex,
  getPolaroidStackFrontCard,
  getPosterRatio,
  isDarkPaper,
  PAPER_SWATCHES,
  TEMPLATE_CATEGORIES,
} from "@/lib/framePresets";
import { createDefaultRecipe, FILM_STOCKS } from "@/lib/filmStocks";
import { renderComposedPieceToDataUrl } from "@/lib/posterComposer";
import { saveImageToGallery } from "@/lib/saveToGallery";
import { triggerSelectionHaptic, triggerSuccessHaptic } from "@/lib/haptics";
import { FilmCanvas } from "./FilmCanvas";
import { FrameTemplateArt } from "./FrameTemplateArt";
import { GlassSheet } from "./GlassSheet";
import "./ComposeScreen.reform.css";

const FONT_OPTIONS: { id: ComposeDraft["titleFont"]; label: string }[] = [
  { id: "instrument-italic", label: "Instrument" },
  { id: "new-york", label: "Editorial" },
  { id: "handwritten", label: "Script" },
  { id: "condensed", label: "Bold" },
  { id: "mono", label: "Mono" },
];

const ASPECT_LABELS: Record<PosterAspect, string> = {
  "1:1": "1:1",
  "4:5": "4:5",
  "3:4": "3:4",
  "9:16": "9:16",
  "3:2": "3:2",
  "2.39:1": "2.39:1",
};

type ComposeSheet = "text" | "format" | "paper" | "look" | "photos";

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

function getLayoutLimits(layout: ComposeLayout) {
  const preset = getCameraFramePreset(layout);
  if (preset) {
    const cyclic =
      preset.id === "grid-15"
      || preset.id === "masonry-9"
      || preset.id === "sonder-collage"
      || preset.id === "film-roll-4";
    return { id: preset.id, name: preset.name, minPhotos: cyclic ? 1 : preset.count, maxPhotos: preset.count };
  }
  if (layout === "diptych") return { id: layout, name: "Diptych", minPhotos: 2, maxPhotos: 2 };
  if (layout === "strip") return { id: layout, name: "Strip", minPhotos: 3, maxPhotos: 3 };
  if (layout === "contact") return { id: layout, name: "Sheet", minPhotos: 1, maxPhotos: 24 };
  return { id: layout, name: "Poster", minPhotos: 1, maxPhotos: 1 };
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
  authorHandle,
  onDraftChange,
  onAddPhoto,
  onReplacePhoto,
  onRemovePhoto,
  onSwapPhotos,
  onImportPhoto,
  onEditPhoto,
  onBack,
  onSavePiece,
  onContinueToShare,
}: {
  draft: ComposeDraft;
  highResExport?: boolean;
  authorHandle?: string;
  photos: RollPhotoItem[];
  savedPreview?: string;
  rollPhotos: RollPhotoItem[];
  onDraftChange: (changes: Partial<ComposeDraft>) => void;
  onAddPhoto: (photoId: string) => void;
  onReplacePhoto?: (slotIndex: number, photoId: string) => void;
  onRemovePhoto: (photoId: string) => void;
  onSwapPhotos: (fromIndex: number, toIndex: number) => void;
  onImportPhoto: (url: string) => void;
  onEditPhoto?: (photoId: string) => void;
  onBack: () => void;
  onSavePiece: (piece: ComposedPosterItem) => Promise<void>;
  onContinueToShare: (piece: ComposedPosterItem) => void;
}) {
  const missingCount = draft.photoIds.length - photos.length;
  const [sheet, setSheet] = useState<ComposeSheet | undefined>(missingCount ? "photos" : undefined);
  const [hudMinimized, setHudMinimized] = useState(false);
  const [templateCategory, setTemplateCategory] = useState<TemplateCategory>("all");
  const [categoryMenuOpen, setCategoryMenuOpen] = useState(false);
  const [editingTextZoneId, setEditingTextZoneId] = useState<string | null>(null);
  const [textHintVisible, setTextHintVisible] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState<number | null>(null);
  const [swapSourceIndex, setSwapSourceIndex] = useState<number | null>(null);
  const [dragVisual, setDragVisual] = useState<{
    slotIndex: number;
    snapX: boolean;
    snapY: boolean;
    zoom: number;
  } | null>(null);
  const [savedNotice, setSavedNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [importError, setImportError] = useState(false);
  const [preview, setPreview] = useState<{ key: string; url: string }>();
  const [failedKey, setFailedKey] = useState("");

  const fileInput = useRef<HTMLInputElement>(null);
  const quickTextInputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const thumbRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const gestureRef = useRef<ActiveGesture | null>(null);
  const lastTapRef = useRef<{ slotIndex: number; time: number }>({ slotIndex: -1, time: 0 });
  const lastCommitRef = useRef(0);
  const savedNoticeTimer = useRef<number>(undefined);
  const textHintTimer = useRef<number>(undefined);

  useEffect(() => () => {
    window.clearTimeout(savedNoticeTimer.current);
    window.clearTimeout(textHintTimer.current);
  }, []);

  useEffect(() => {
    if (!categoryMenuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setCategoryMenuOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [categoryMenuOpen]);

  const selectedLayout = getLayoutLimits(draft.layout);
  const framePreset = getCameraFramePreset(draft.layout);
  const allowedAspects = useMemo(() => getAllowedAspects(draft.layout), [draft.layout]);
  const supportsPaper = !framePreset || Boolean(framePreset.supportsPaper);
  const activeCategoryLabel = TEMPLATE_CATEGORIES.find((c) => c.id === templateCategory)?.label ?? "All";
  const visiblePresets = useMemo(
    () => (templateCategory === "all"
      ? CAMERA_FRAME_PRESETS
      : CAMERA_FRAME_PRESETS.filter((preset) => preset.category === templateCategory)),
    [templateCategory],
  );

  const usedPhotos = useMemo(() => {
    const sliced = photos.slice(0, selectedLayout.maxPhotos);
    if (!draft.stockOverride) return sliced;
    return sliced.map((photo) => {
      const nextBase = createDefaultRecipe(draft.stockOverride!, Boolean(photo.recipe.dateStamp));
      return {
        ...photo,
        recipe: {
          ...nextBase,
          dateStyle: photo.recipe.dateStyle,
          dateColor: photo.recipe.dateColor,
          datePosition: photo.recipe.datePosition,
          crop: photo.recipe.crop,
          flashFired: photo.recipe.flashFired,
          autoTone: photo.autoTone ?? photo.recipe.autoTone,
          optics: photo.recipe.optics,
          opticsIntensity: photo.recipe.opticsIntensity,
          opticsSeed: photo.recipe.opticsSeed,
        },
      };
    });
  }, [photos, selectedLayout, draft.stockOverride]);

  const userThumbUrls = useMemo(
    () => usedPhotos.map((p) => p.previewDataUrl ?? p.originalDataUrl),
    [usedPhotos],
  );

  const slotRects = useMemo(
    () => getComposedSlotRects(draft.layout, draft.aspect),
    [draft.layout, draft.aspect],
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

  const needed = Math.max(0, selectedLayout.minPhotos - usedPhotos.length);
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

  const renderKey = JSON.stringify([
    draft.layout,
    draft.aspect,
    draft.titleFont,
    activePaperTone,
    showTitle,
    showCredits,
    authorHandle ?? "",
    draft.stockOverride ?? "",
    draft.photoOffsets ?? {},
    effectiveTitle,
    effectiveSubtitle,
    effectiveTextFields,
    usedPhotos.map((photo) => [photo.id, photo.recipe]),
  ]);

  const artStyle = { "--art-ratio": getPosterRatio(draft.aspect) } as CSSProperties;
  const waitingForPhotos = missingCount > 0 || needed > 0;
  const canAddPhoto = missingCount > 0 || usedPhotos.length < selectedLayout.maxPhotos;
  const ready = !waitingForPhotos && preview?.key === renderKey;
  const rollCandidates = rollPhotos.filter((photo) => !photos.some((selected) => selected.id === photo.id));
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
    const activeBtn = thumbRefs.current[draft.layout];
    activeBtn?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
  }, [draft.layout, templateCategory]);

  useEffect(() => {
    if (!editingTextZoneId) return;
    const raf = window.requestAnimationFrame(() => {
      const el = quickTextInputRef.current;
      if (!el) return;
      el.focus();
      const len = el.value.length;
      if (typeof el.setSelectionRange === "function") el.setSelectionRange(len, len);
    });
    return () => window.cancelAnimationFrame(raf);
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

  useEffect(() => {
    if (waitingForPhotos) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        logos ??= Promise.all([loadLogo("/logo-dark.png"), loadLogo("/logo-light.png")]);
        const [logoDark, logoLight] = await logos;
        if (typeof document !== "undefined" && document.fonts?.load) {
          const loads: Promise<FontFace[]>[] = [];
          if (
            draft.titleFont === "instrument-italic"
            || draft.layout === "magazine-cover"
            || draft.layout === "monograph"
            || draft.layout === "poetry-frames"
            || draft.layout === "photo-dump"
            || draft.layout === "spiral-journal"
            || draft.layout === "cinema-poster"
            || draft.layout === "editorial-letter"
            || draft.layout === "quad-strip"
            || draft.layout === "layered-note"
            || draft.layout === "sonder-collage"
          ) {
            loads.push(document.fonts.load('italic 16px "Instrument Serif"'));
          }
          if (
            draft.layout === "editorial-essay"
            || draft.layout === "knockout-poster"
            || draft.layout === "sonder-collage"
          ) {
            loads.push(document.fonts.load('400 24px "Instrument Serif"'));
          }
          if (
            draft.titleFont === "handwritten"
            || draft.layout === "polaroid-script"
            || draft.layout === "film-diary"
            || draft.layout === "polaroid-pinboard"
            || draft.layout === "editorial-scribble"
            || draft.layout === "moodboard-4"
          ) {
            loads.push(document.fonts.load('500 24px "Caveat"'));
          }
          if (
            draft.titleFont === "condensed"
            || draft.layout === "cinephile"
            || draft.layout === "magazine-cover"
            || draft.layout === "cinema-poster"
            || draft.layout === "editorial-poster"
          ) {
            loads.push(document.fonts.load('400 24px "Bebas Neue"'));
          }
          if (loads.length) await Promise.allSettled(loads);
        }
        if (cancelled) return;
        const url = await renderComposedPieceToDataUrl({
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
          photoOffsets: draft.photoOffsets,
          highRes: highResExport,
          photos: usedPhotos,
          logoDark,
          logoLight,
        });
        if (!url) throw new Error("Preview unavailable");
        if (!cancelled) setPreview({ key: renderKey, url });
      } catch {
        if (!cancelled) setFailedKey(renderKey);
      }
    }, 75);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [
    draft.layout,
    draft.aspect,
    draft.titleFont,
    draft.photoOffsets,
    activePaperTone,
    showTitle,
    showCredits,
    authorHandle,
    highResExport,
    waitingForPhotos,
    renderKey,
    effectiveTitle,
    effectiveSubtitle,
    effectiveTextFields,
    usedPhotos,
  ]);

  const update = (changes: Partial<ComposeDraft>) => {
    setSavedNotice("");
    setSaveError("");
    onDraftChange(changes);
  };

  const commitPhotoOffset = (photoId: string, nextOffset: PhotoCropOffset) => {
    update({
      photoOffsets: {
        ...draft.photoOffsets,
        [photoId]: nextOffset,
      },
    });
  };

  const resetSlotOffset = (photoId: string) => {
    commitPhotoOffset(photoId, { x: 0, y: 0, zoom: 1 });
    void triggerSelectionHaptic();
  };

  const resetAllOffsets = () => {
    update({ photoOffsets: undefined });
    void triggerSelectionHaptic();
  };

  const save = async (share: boolean) => {
    const first = usedPhotos[0];
    if (!ready || !preview || !first || saving) return;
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
      photoOffsets: draft.photoOffsets && Object.fromEntries(
        Object.entries(draft.photoOffsets).filter(([id]) => usedPhotos.some((photo) => photo.id === id)),
      ),
      photoIds: usedPhotos.map((photo) => photo.id),
      stock: first.recipe.stock,
      recipe: first.recipe,
      parentRecipe: first.parentRecipe,
      renderedDataUrl: preview.url,
      createdAt: new Date().toISOString(),
    };
    setSaving(true);
    setSaveError("");
    try {
      await onSavePiece(piece);
      if (share) {
        onContinueToShare(piece);
        return;
      }
      const slug = effectiveTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "trouvaille";
      const fileName = `${slug}-${draft.layout}.jpg`;
      const result = await saveImageToGallery(preview.url, fileName);
      setSavedNotice(result.target === "photos" ? "Saved to Photos" : "Saved");
      window.clearTimeout(savedNoticeTimer.current);
      savedNoticeTimer.current = window.setTimeout(() => setSavedNotice(""), 2400);
    } catch (err) {
      const msg = String(err);
      if (/PERMISSION_DENIED/i.test(msg)) {
        setSaveError("Saved to Roll. Allow Photos access in Settings to save directly.");
      } else {
        setSaveError("Couldn’t save image. You can still share it.");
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
    const cur = draft.photoOffsets?.[photo.id] ?? { x: 0, y: 0, zoom: 1 };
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

    const now = performance.now();
    if (now - lastCommitRef.current >= 95) {
      lastCommitRef.current = now;
      commitPhotoOffset(g.photoId, {
        x: Number(nextX.toFixed(3)),
        y: Number(nextY.toFixed(3)),
        zoom: Number(nextZoom.toFixed(2)),
      });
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

  const closeTextModal = () => {
    setEditingTextZoneId(null);
    if (typeof window !== "undefined") {
      window.requestAnimationFrame(() => window.scrollTo(0, 0));
    }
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
        {usedPhotos[0] && <img className="editor-ambience" src={usedPhotos[0].originalDataUrl} alt="" />}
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
            <div className="compose-stage-stack">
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
                    <FilmCanvas sourceUrl={photo.originalDataUrl} recipe={photo.recipe} className="h-full w-full object-cover" />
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
          ) : preview ? (
            <div className="compose-stage-frame" style={artStyle}>
              <img
                className="editor-art compose-stage-img"
                src={preview.url}
                alt={effectiveTitle || framePreset?.name || "Composition preview"}
                draggable={false}
              />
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
                        setSelectedSlot(null);
                        setCategoryMenuOpen(false);
                        setSheet(undefined);
                        setTextHintVisible(false);
                        setEditingTextZoneId(zone.id);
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
                      setCategoryMenuOpen(false);
                      setTextHintVisible(false);
                      setEditingTextZoneId(textZones[0].id);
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

              <div className="compose-template-strip" role="group" aria-label="Frame templates">
                {visiblePresets.map((preset) => {
                  const active = draft.layout === preset.id;
                  const fallbackSamples = getFramePreviewImages(preset.id, preset.count);
                  const thumbImages = Array.from(
                    { length: preset.count },
                    (_, idx) => userThumbUrls[idx] ?? fallbackSamples[idx] ?? userThumbUrls[0] ?? fallbackSamples[0],
                  );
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
                            : preset.id === "cinephile"
                              ? "condensed"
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
                        <FrameTemplateArt
                          preset={preset}
                          images={thumbImages}
                          aspect={active ? draft.aspect : preset.aspect}
                          paperTone={active ? activePaperTone : preset.defaultTone}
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
                aria-pressed={sheet === "text" || Boolean(editingTextZoneId) || hasAnyTextContent}
                onClick={() => {
                  setCategoryMenuOpen(false);
                  setEditingTextZoneId(null);
                  setSheet("text");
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
                aria-pressed={sheet === "look" || Boolean(draft.stockOverride)}
                onClick={() => {
                  setCategoryMenuOpen(false);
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

      {activeTextZone && (
        <div
          className="compose-text-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`Edit ${activeTextZone.label}`}
          onClick={closeTextModal}
        >
          <div className="liquid-glass compose-text-modal" onClick={(e) => e.stopPropagation()}>
            <div className="compose-text-modal-head">
              <div className="compose-text-modal-title">
                <Pencil size={13} aria-hidden="true" />
                <span>{activeTextZone.label}</span>
              </div>
              <div className="compose-text-modal-actions">
                {getZoneValue(activeTextZone.id) && (
                  <button
                    type="button"
                    className="compose-text-modal-clear"
                    onClick={() => {
                      setZoneValue(activeTextZone.id, "");
                      void triggerSelectionHaptic();
                    }}
                  >
                    <Eraser size={12} aria-hidden="true" /> Clear
                  </button>
                )}
                <button
                  type="button"
                  className="compose-text-modal-done"
                  onClick={() => {
                    closeTextModal();
                    void triggerSelectionHaptic();
                  }}
                >
                  <Check size={13} aria-hidden="true" /> Done
                </button>
              </div>
            </div>

            {textZones.length > 1 && (
              <div className="compose-text-slot-pills" role="tablist" aria-label="Text fields">
                {textZones.map((zone) => (
                  <button
                    key={zone.id}
                    type="button"
                    role="tab"
                    aria-selected={zone.id === activeTextZone.id}
                    onClick={() => {
                      setEditingTextZoneId(zone.id);
                      void triggerSelectionHaptic();
                    }}
                  >
                    {zone.label}
                  </button>
                ))}
              </div>
            )}

            {activeTextZone.multiline ? (
              <textarea
                key={activeTextZone.id}
                ref={(el) => { quickTextInputRef.current = el; }}
                className="compose-text-modal-input"
                rows={3}
                value={getZoneValue(activeTextZone.id)}
                placeholder={activeTextZone.placeholder}
                maxLength={activeTextZone.maxLength ?? 220}
                onChange={(event) => setZoneValue(activeTextZone.id, event.target.value)}
                onBlur={() => window.scrollTo(0, 0)}
              />
            ) : (
              <input
                key={activeTextZone.id}
                ref={(el) => { quickTextInputRef.current = el; }}
                type="text"
                className="compose-text-modal-input"
                value={getZoneValue(activeTextZone.id)}
                placeholder={activeTextZone.placeholder}
                maxLength={activeTextZone.maxLength ?? 64}
                onChange={(event) => setZoneValue(activeTextZone.id, event.target.value)}
                onBlur={() => window.scrollTo(0, 0)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === "Escape") {
                    event.preventDefault();
                    closeTextModal();
                  }
                }}
              />
            )}

            <div className="compose-font-strip" role="group" aria-label="Typeface">
              {FONT_OPTIONS.map((font) => (
                <button
                  key={font.id}
                  type="button"
                  aria-pressed={draft.titleFont === font.id}
                  onClick={() => { update({ titleFont: font.id }); void triggerSelectionHaptic(); }}
                >
                  {font.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              className="compose-text-modal-hide"
              onClick={() => {
                update({ showTitle: false });
                closeTextModal();
                void triggerSelectionHaptic();
              }}
            >
              Hide text on frame
            </button>
          </div>
        </div>
      )}

      {sheet === "text" && (
        <GlassSheet title="Typography" onClose={() => setSheet(undefined)}>
          <div className="grid gap-3 pt-3">
            <div className="compose-toggle-row">
              <button
                type="button"
                className="control-quiet flex-1"
                aria-pressed={showTitle}
                onClick={() => { update({ showTitle: !showTitle }); void triggerSelectionHaptic(); }}
              >
                Text {showTitle ? "On" : "Off"}
              </button>
              <button
                type="button"
                className="control-quiet flex-1"
                aria-pressed={showCredits}
                onClick={() => { update({ showCredits: !showCredits }); void triggerSelectionHaptic(); }}
              >
                Credits {showCredits ? "On" : "Off"}
              </button>
            </div>
            {showTitle && textZones.length > 0 && (
              <>
                <div className="compose-text-fields-list">
                  {textZones.map((zone) => (
                    <div key={zone.id} className="editor-field">
                      <label htmlFor={`piece-field-${zone.id}`}>{zone.label}</label>
                      {zone.multiline ? (
                        <textarea
                          id={`piece-field-${zone.id}`}
                          rows={2}
                          value={getZoneValue(zone.id)}
                          placeholder={zone.placeholder}
                          maxLength={zone.maxLength ?? 220}
                          onChange={(event) => setZoneValue(zone.id, event.target.value)}
                        />
                      ) : (
                        <input
                          id={`piece-field-${zone.id}`}
                          value={getZoneValue(zone.id)}
                          placeholder={zone.placeholder}
                          maxLength={zone.maxLength ?? 64}
                          onChange={(event) => setZoneValue(zone.id, event.target.value)}
                        />
                      )}
                    </div>
                  ))}
                </div>
                <div>
                  <p className="editor-note mb-1.5">Typeface</p>
                  <div className="compose-font-strip" role="group" aria-label="Title typeface">
                    {FONT_OPTIONS.map((font) => (
                      <button
                        key={font.id}
                        type="button"
                        aria-pressed={draft.titleFont === font.id}
                        onClick={() => { update({ titleFont: font.id }); void triggerSelectionHaptic(); }}
                      >
                        {font.label}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        </GlassSheet>
      )}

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
              className="control-quiet w-full"
              aria-pressed={showCredits}
              onClick={() => { update({ showCredits: !showCredits }); void triggerSelectionHaptic(); }}
            >
              <Palette size={14} aria-hidden="true" />
              Credits {showCredits ? "On" : "Off"}
            </button>
          </div>
        </GlassSheet>
      )}

      {sheet === "look" && (
        <GlassSheet title="Film look" onClose={() => setSheet(undefined)}>
          <p className="editor-note mt-2">Apply one consistent film stock across all frames in this piece.</p>
          <div className="compose-look-strip" role="group" aria-label="Film stock override">
            <button
              type="button"
              className="compose-look-pill"
              aria-pressed={!draft.stockOverride}
              onClick={() => { update({ stockOverride: undefined }); void triggerSelectionHaptic(); }}
            >
              Keep original
            </button>
            {FILM_STOCKS.map((film) => (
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
        </GlassSheet>
      )}

      {sheet === "photos" && (
        <GlassSheet
          title={missingCount > 0 ? "Replace photos" : needed ? "Add photos" : "Photos"}
          onClose={() => { setSwapSourceIndex(null); setSheet(undefined); }}
        >
          {missingCount > 0 && <p className="editor-note mt-2">{missingMessage}</p>}

          {photos.length > 0 && (
            <div className="mt-3">
              <div className="compose-photos-bar-head">
                <span>
                  {swapSourceIndex !== null
                    ? photos.length > 1
                      ? `Slot ${swapSourceIndex + 1} selected · tap another to swap or pick below`
                      : "Pick a photo below to replace"
                    : photos.length > 1
                      ? "Tap two slots to swap order"
                      : "Selected frame"}
                </span>
                {needed > 0 && rollCandidates.length > 0 ? (
                  <button
                    type="button"
                    className="compose-reset-link"
                    onClick={() => {
                      const batch = rollCandidates.slice(0, needed);
                      for (const candidate of batch) onAddPhoto(candidate.id);
                      if (batch.length >= needed) setSheet(undefined);
                      void triggerSuccessHaptic();
                    }}
                  >
                    Fill {Math.min(needed, rollCandidates.length)} from Roll
                  </button>
                ) : hasAnyOffsets && (
                  <button type="button" className="compose-reset-link" onClick={resetAllOffsets}>
                    <RotateCcw size={11} aria-hidden="true" /> Reset framing
                  </button>
                )}
              </div>

              <div className="compose-slot-strip" aria-label="Selected photographs">
                {photos.map((photo, i) => {
                  const isSwapSource = swapSourceIndex === i;
                  return (
                    <div
                      key={`${photo.id}-${i}`}
                      className="compose-slot-card"
                      data-selected={isSwapSource ? "" : undefined}
                    >
                      <button
                        type="button"
                        className="compose-slot-card-btn"
                        aria-label={`Slot ${i + 1}`}
                        aria-pressed={isSwapSource}
                        onClick={() => {
                          if (swapSourceIndex === null) {
                            setSwapSourceIndex(i);
                            void triggerSelectionHaptic();
                          } else if (swapSourceIndex === i) {
                            setSwapSourceIndex(null);
                          } else {
                            setSavedNotice("");
                            onSwapPhotos(swapSourceIndex, i);
                            setSwapSourceIndex(null);
                            void triggerSuccessHaptic();
                          }
                        }}
                      >
                        <img src={photo.previewDataUrl ?? photo.originalDataUrl} alt="" loading="lazy" />
                        <span className="compose-slot-badge">{i + 1}</span>
                      </button>
                      {photos.length > 1 && missingCount === 0 && (
                        <button
                          type="button"
                          className="compose-slot-remove"
                          aria-label={`Remove photo ${i + 1}`}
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
                  <button
                    type="button"
                    className="compose-slot-add"
                    aria-label="Import photo"
                    onClick={() => fileInput.current?.click()}
                  >
                    <ImagePlus size={18} strokeWidth={1.7} />
                    <span>Import</span>
                  </button>
                )}
              </div>
            </div>
          )}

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
              if (!file) return;
              setImportError(false);
              const reader = new FileReader();
              reader.onload = () => {
                if (typeof reader.result === "string") {
                  onImportPhoto(reader.result);
                  if (missingCount <= 1) setSheet(undefined);
                }
              };
              reader.onerror = () => setImportError(true);
              reader.readAsDataURL(file);
            }}
          />

          {!canAddPhoto && (
            <button type="button" className="control-quiet mt-2 w-full" onClick={() => fileInput.current?.click()}>
              <ImagePlus size={16} /> Import from device
            </button>
          )}
          {importError && <p className="mt-2 text-sm" role="alert">Couldn’t open this photo.</p>}

          {!!rollCandidates.length && (canAddPhoto || swapSourceIndex !== null || photos.length === 1) && (
            <div className="mt-3">
              <p className="editor-note mb-1.5">From your roll</p>
              <div className="compose-roll-grid" aria-label="From your roll">
                {rollCandidates.map((photo, i) => (
                  <button
                    type="button"
                    key={photo.id}
                    aria-label={`Use ${photo.caption || `photo ${i + 1}`}`}
                    onClick={() => {
                      setSavedNotice("");
                      if (!canAddPhoto && onReplacePhoto) {
                        const targetSlot = swapSourceIndex ?? 0;
                        onReplacePhoto(targetSlot, photo.id);
                        setSwapSourceIndex(null);
                        setSheet(undefined);
                      } else {
                        onAddPhoto(photo.id);
                        if (missingCount <= 1 && usedPhotos.length + 1 >= selectedLayout.minPhotos) {
                          setSheet(undefined);
                        }
                      }
                      void triggerSelectionHaptic();
                    }}
                  >
                    <img src={photo.previewDataUrl ?? photo.originalDataUrl} alt="" loading="lazy" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </GlassSheet>
      )}
    </main>
  );
}
