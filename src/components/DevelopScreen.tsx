import { useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import { Aperture, CalendarDays, Check, ChevronDown, ChevronLeft, CircleDot, Contrast, Crop, Download, Droplet, Focus, Layers2, Maximize2, Minimize2, Palette, Redo2, RotateCcw, Share2, SlidersHorizontal, Sparkles, Sun, SunDim, Thermometer, Undo2, Upload } from "lucide-react";
import type { FilmStockId, RecipeCrop, RecipeValues, RollPhotoItem, SavedLookPreset } from "@/types";
import { createDefaultRecipe, FILM_STOCKS, getFilmStock } from "@/lib/filmStocks";
import { getFilmMood } from "@/lib/filmMoods";
import {
  createLayeredLookRecipe,
  createLookRecipe,
  extractLookLayersFromRecipe,
  getRecipeLookName,
  selectOpticLayer,
  updateLookLayers,
  type CameraLook,
} from "@/lib/cameraLooks";
import { isFullCropRect, renderPhotoForExport, STANDARD_PHOTO_EXPORT_EDGE } from "@/lib/filmEngine";
import { saveImageToGallery } from "@/lib/saveToGallery";
import { encodeLut33ToBase64, parseCubeLutFile } from "@/lib/cubeLutParser";
import { DEFAULT_OPTICS_INTENSITY, FILM_OPTIC_GROUPS, getOpticsSeed, NEW_OPTICS_INTENSITY, type ActiveFilmOpticCategory, type FilmOpticId } from "@/lib/filmOptics";
import { triggerSelectionHaptic } from "@/lib/haptics";
import { playDialTick } from "@/lib/soundEffects";
import { FilmCanvas } from "./FilmCanvas";
import { FilmMoodPicker } from "./FilmMoodPicker";
import { FilmTonePicker } from "./FilmTonePicker";
import { OpticPresetPicker } from "./OpticPresetPicker";
import { GlassSheet } from "./GlassSheet";
import { DateStampControls } from "./DateStampControls";
import { InteractiveCropStage } from "./InteractiveCropStage";

const toolGroups = ["Light", "Color", "Effects"] as const;
type ToolGroup = (typeof toolGroups)[number];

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
  { id: "skinFinish", group: "Effects" as ToolGroup, label: "Skin", fullLabel: "Skin Finish", centered: false, Icon: Sparkles },
  { id: "dualMix", group: "Effects" as ToolGroup, label: "Mix", fullLabel: "Dual Mix", centered: false, Icon: Layers2 },
] as const;

type ToolId = (typeof tools)[number]["id"];

function grainSizeToSlider(scale: number): number {
  return Math.max(0, Math.min(100, Math.round(((scale - 0.55) / 1.35) * 100)));
}

const stockPreviews = FILM_STOCKS.map((film) => createDefaultRecipe(film.id, false));
const originalPreview = createLookRecipe("aster-400", { kind: "original" }, false);
const filmSections = ["Emulsion", "Mood", "Hues", "LUTs"] as const;
const MAX_HISTORY = 25;

export function DevelopScreen({
  photo,
  dualPreset = false,
  canExportFullResolution,
  savedLooks = [],
  onSaveLook,
  onOpenPro,
  onUpdateRecipe,
  onBack,
  onCompose,
  onPrevPhoto,
  onNextPhoto,
}: {
  photo: RollPhotoItem;
  dualPreset?: boolean;
  canExportFullResolution: boolean;
  savedLooks?: SavedLookPreset[];
  onSaveLook?: (name: string, recipe: RecipeValues) => void;
  onOpenPro: () => void;
  onCopyRecipe?: (recipe: RecipeValues) => void;
  onUpdateRecipe: (recipe: RecipeValues) => void;
  onBack: () => void;
  onCompose: () => void;
  onPrevPhoto?: () => void;
  onNextPhoto?: () => void;
  onDeletePhoto?: () => void;
}) {
  const [exporting, setExporting] = useState(false);
  const [savingDirect, setSavingDirect] = useState(false);
  const [savedDirectNotice, setSavedDirectNotice] = useState("");
  const [exportOpen, setExportOpen] = useState(false);
  const [exportError, setExportError] = useState("");
  const [hudMinimized, setHudMinimized] = useState(false);
  const [past, setPast] = useState<RecipeValues[]>([]);
  const [future, setFuture] = useState<RecipeValues[]>([]);
  const sliderBatchRef = useRef(false);
  const sliderBatchTimer = useRef<number>(undefined);
  const directSaveTimer = useRef<number>(undefined);
  const swipeStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const prevPhotoIdRef = useRef(photo.id);

  useEffect(() => {
    if (prevPhotoIdRef.current !== photo.id) {
      prevPhotoIdRef.current = photo.id;
      setPast([]);
      setFuture([]);
      setHudMinimized(false);
      sliderBatchRef.current = false;
    }
  }, [photo.id]);

  useEffect(() => () => {
    window.clearTimeout(directSaveTimer.current);
    window.clearTimeout(sliderBatchTimer.current);
  }, []);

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

  const saveDirectToPhotos = async () => {
    if (savingDirect || exporting) return;
    setSavingDirect(true);
    setExportError("");
    try {
      const quality = canExportFullResolution ? "high" : "standard";
      const jpeg = await renderPhotoForExport(photo, quality);
      const result = await saveImageToGallery(jpeg, "trouvaille-photo.jpg");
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
  const exportPhoto = async (quality: "standard" | "high") => {
    if (exporting) return;
    setExportOpen(false);
    if (quality === "high" && !canExportFullResolution) { onOpenPro(); return; }
    setExporting(true);
    setExportError("");
    try {
      const jpeg = await renderPhotoForExport(photo, quality);
      if (Capacitor.isNativePlatform()) {
        const path = "trouvaille-develop/" + crypto.randomUUID() + ".jpg";
        const { uri } = await Filesystem.writeFile({ path, data: jpeg.split(",")[1], directory: Directory.Cache, recursive: true });
        try { await Share.share({ files: [uri] }); }
        finally { await Filesystem.deleteFile({ path, directory: Directory.Cache }).catch(() => undefined); }
      } else {
        const link = document.createElement("a");
        link.href = jpeg;
        link.download = "trouvaille-photo.jpg";
        link.click();
      }
    } catch (error) {
      if (!/cancel|abort/i.test(String(error))) setExportError("Couldn’t export the photo. Try again.");
    } finally {
      setExporting(false);
    }
  };
  const [toolGroup, setToolGroup] = useState<ToolGroup>("Light");
  const [tool, setTool] = useState<ToolId>("light");
  const [original, setOriginal] = useState(false);
  const [stockPicker, setStockPicker] = useState(false);
  const [filmSection, setFilmSection] = useState<(typeof filmSections)[number]>("Emulsion");
  const [opticCategory, setOpticCategory] = useState<ActiveFilmOpticCategory>();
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
  const hasDateStamp = Boolean(recipe.dateStamp);
  const isV3Tool = (id: ToolId) =>
    id === "temp" || id === "tint" || id === "contrast" || id === "highlights"
    || id === "shadows" || id === "glow" || id === "grainSize"
    || id === "vignette" || id === "vibrance" || id === "sharpen"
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
    visibleTools.some((item) => getToolValue(item.id) !== getToolDefault(item.id));
  const resetAllEdits = () => {
    setOriginal(false);
    const baseReset = recipe.base === "original"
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
    autoTone: recipe.autoTone,
    opticsSeed: recipe.opticsSeed ?? getOpticsSeed(photo.id),
  });

  const handleImportCube = async (file: File) => {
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
      void triggerSelectionHaptic();
    } catch {
      setExportError("Couldn't read that .cube LUT file.");
    }
  };

  const switchStock = (id: FilmStockId) => {
    setOriginal(false);
    if (!dualPreset) {
      if (recipe.engineVersion !== 3 || id !== recipe.stock || !stockLook || recipe.mood || recipe.tone || recipe.customLutData) {
        const nextBase = createDefaultRecipe(id, recipe.dateStamp);
        commitRecipe(withPreservedMetadata({
          ...nextBase,
          optics: recipe.optics,
          opticsIntensity: recipe.opticsIntensity,
        }));
      }
      setStockPicker(false);
      return;
    }
    const nextLayers = updateLookLayers(activeLayers, { kind: "stock" }, true, { keepIfSameStock: id !== recipe.stock });
    commitRecipe(withPreservedMetadata(createLayeredLookRecipe(id, nextLayers, recipe.dateStamp, opticsIntensity)));
    void triggerSelectionHaptic();
  };

  const changeLook = (look: CameraLook) => {
    setOriginal(false);
    if (!dualPreset) {
      commitRecipe(withPreservedMetadata(createLookRecipe(recipe.stock, look, recipe.dateStamp)));
    } else {
      const nextLayers = updateLookLayers(activeLayers, look, true);
      commitRecipe(withPreservedMetadata(createLayeredLookRecipe(recipe.stock, nextLayers, recipe.dateStamp, opticsIntensity)));
    }
    void triggerSelectionHaptic();
  };

  const previewOptic = (id?: FilmOpticId): RecipeValues => {
    if (!opticCategory) return recipe;
    const next = selectOpticLayer(activeLayers, opticCategory, id, dualPreset);
    const strength = recipe.optics ? opticsIntensity : NEW_OPTICS_INTENSITY;
    const { base, mood, tone, optics } = createLayeredLookRecipe(photo.recipe.stock, next, recipe.dateStamp, strength);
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

  return (
    <main className="screen-dark-locked editor-screen develop-screen" data-minimized={hudMinimized ? "" : undefined}>
      <div className="editor-content">
        <img className="develop-backdrop" src={photo.originalDataUrl} alt="" />
        <FilmCanvas
          sourceUrl={photo.originalDataUrl}
          subjectMaskUrl={photo.subjectMaskDataUrl}
          createdAt={photo.createdAt}
          recipe={recipe}
          showOriginal={original}
          fitSource
          className="develop-photo"
        />
        <div className="develop-shade" aria-hidden="true" />
        <div
          className="develop-swipe-zone"
          aria-hidden="true"
          onPointerDown={(event) => {
            swipeStartRef.current = { x: event.clientX, y: event.clientY, time: Date.now() };
          }}
          onPointerUp={(event) => {
            const start = swipeStartRef.current;
            swipeStartRef.current = null;
            if (!start) return;
            const dx = event.clientX - start.x;
            const dy = event.clientY - start.y;
            const dt = Date.now() - start.time;
            if (Math.hypot(dx, dy) < 12 && dt < 320) {
              setHudMinimized((prev) => !prev);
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
          onPointerCancel={() => { swipeStartRef.current = null; }}
        />
        <header className="editor-header">
          <div className="develop-header-side">
            <button type="button" className="liquid-glass liquid-circle" onClick={onBack} aria-label="Back">
              <ChevronLeft size={19} />
            </button>
            <button
              type="button"
              className="liquid-glass liquid-circle"
              aria-label={hudMinimized ? "Show controls" : "Minimize controls for full preview"}
              aria-pressed={hudMinimized}
              onClick={() => { setHudMinimized((prev) => !prev); void triggerSelectionHaptic(); }}
            >
              {hudMinimized ? <Minimize2 size={16} aria-hidden="true" /> : <Maximize2 size={16} aria-hidden="true" />}
            </button>
          </div>
          <div className="develop-heading">
            <h1 className="sr-only">Develop</h1>
            <button
              type="button"
              className="liquid-glass liquid-pill develop-look-pill"
              aria-label={`Film settings: ${displayedLook}`}
              onClick={() => setStockPicker(true)}
            >
              <Aperture size={14} strokeWidth={1.75} aria-hidden="true" />
              <span>{recipe.customLutName ?? displayedLook}</span>
              <ChevronDown size={13} strokeWidth={1.8} aria-hidden="true" />
            </button>
          </div>
          <div className="develop-header-side develop-header-right">
            <button
              type="button"
              className="liquid-glass liquid-circle"
              aria-label="Save to Photos"
              disabled={savingDirect || exporting}
              onClick={() => void saveDirectToPhotos()}
            >
              {savedDirectNotice ? <Check size={17} aria-hidden="true" /> : <Download size={17} aria-hidden="true" />}
            </button>
            <button
              type="button"
              className="liquid-glass liquid-circle"
              aria-label="Share Photo"
              disabled={exporting || savingDirect}
              onClick={() => setExportOpen(true)}
            >
              <Share2 size={16} aria-hidden="true" />
            </button>
          </div>
        </header>

        {hudMinimized && (
          <div className="hud-restore-bar">
            {(exportError || savingDirect || savedDirectNotice) && (
              <p className="editor-note text-center" role={exportError ? "alert" : "status"}>
                {exportError || (savingDirect ? "Saving to Photos…" : savedDirectNotice)}
              </p>
            )}
            <div className="hud-restore-pills">
              <button
                type="button"
                className="liquid-glass liquid-pill hud-restore-btn"
                onClick={() => { setHudMinimized(false); void triggerSelectionHaptic(); }}
              >
                <SlidersHorizontal size={14} aria-hidden="true" /> Show controls
              </button>
              <button
                type="button"
                className="liquid-glass liquid-pill hud-restore-save"
                disabled={savingDirect || exporting}
                onClick={() => void saveDirectToPhotos()}
              >
                {savedDirectNotice ? <Check size={14} aria-hidden="true" /> : <Download size={14} aria-hidden="true" />}
                {savedDirectNotice ? "Saved" : "Save"}
              </button>
            </div>
          </div>
        )}

        <div className="develop-dock" aria-hidden={hudMinimized || undefined}>
          {photo.parentRecipe && <p className="editor-note">Remix of {photo.parentRecipe.title} by @{photo.parentRecipe.authorHandle}</p>}
          {exportError && <p className="editor-note text-center" role="alert">{exportError}</p>}
          {(exporting || savingDirect) && <p className="editor-note text-center" role="status">{savingDirect ? "Saving to Photos…" : "Preparing photo…"}</p>}
          {savedDirectNotice && !savingDirect && <p className="editor-note text-center" role="status">{savedDirectNotice}</p>}
          <div className="develop-dock-top">
            <button
              type="button"
              className="liquid-glass liquid-pill develop-compare"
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
              Original
            </button>
            <div className="liquid-glass develop-quick-actions" role="group" aria-label="Framing and optical tools">
              <button
                type="button"
                aria-label="Crop & straighten"
                aria-pressed={hasActiveCrop}
                onClick={() => { setCropOpen(true); void triggerSelectionHaptic(); }}
              >
                <Crop size={15} strokeWidth={1.75} aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="Optics & light leaks"
                aria-pressed={hasActiveOptics}
                onClick={() => { setOpticCategory("leak"); void triggerSelectionHaptic(); }}
              >
                <Aperture size={15} strokeWidth={1.75} aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="Date stamp"
                aria-pressed={hasDateStamp}
                onClick={() => { setStampOpen(true); void triggerSelectionHaptic(); }}
              >
                <CalendarDays size={15} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>
            <button type="button" className="liquid-glass liquid-pill develop-compose" onClick={onCompose}>
              <Layers2 size={15} aria-hidden="true" /> Compose
            </button>
          </div>
          <div className="liquid-glass editor-panel develop-panel">
            <div className="develop-value">
              <label htmlFor="develop-adjustment">{label}</label>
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
                </div>
                {currentToolValue !== currentToolDefault ? (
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
                <output htmlFor="develop-adjustment">{formatToolValue(activeToolSpec, currentToolValue)}</output>
              </div>
            </div>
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
                  if (crossedDetent) { void triggerSelectionHaptic(); playDialTick(); }
                  setOriginal(false);
                  applyToolValue(tool, value);
                }}
              />
            </div>
            <div className="develop-group-tabs" role="group" aria-label="Adjustment groups">
              {toolGroups.map((group) => {
                const groupTools = visibleTools.filter((item) => item.group === group);
                const hasModified = groupTools.some((item) => getToolValue(item.id) !== getToolDefault(item.id));
                return (
                  <button
                    key={group}
                    type="button"
                    aria-pressed={toolGroup === group}
                    data-active-layer={hasModified ? "" : undefined}
                    onClick={() => {
                      setToolGroup(group);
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
            <div className="develop-tools" role="group" aria-label="Film adjustments">
              {visibleTools
                .filter((item) => item.group === toolGroup)
                .map(({ id, label: shortLabel, fullLabel, Icon }) => (
                <button
                  key={id}
                  type="button"
                  aria-label={fullLabel}
                  aria-pressed={tool === id}
                  data-modified={getToolValue(id) !== getToolDefault(id) ? "" : undefined}
                  onClick={() => { setTool(id); setOriginal(false); void triggerSelectionHaptic(); }}
                >
                  <Icon size={15} strokeWidth={1.7} aria-hidden="true" />
                  <span>{shortLabel}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
      {stockPicker && (
        <GlassSheet
          title="Film settings"
          className="develop-film-sheet"
          onClose={() => setStockPicker(false)}
        >
          <div className="develop-film-sections" role="group" aria-label="Film settings categories">
            {filmSections.map((section) => (
              <button type="button" key={section} aria-pressed={section === filmSection} onClick={() => {
                setFilmSection(section);
                void triggerSelectionHaptic();
              }}>{section}</button>
            ))}
          </div>
          {dualPreset && (
            <p className="editor-note">Dual preset active · {displayedLook}</p>
          )}
          {filmSection === "Emulsion" && <div className="capture-film-picker capture-stock-strip" role="group" aria-label="Film stocks">
            <button type="button" aria-pressed={originalLook} onClick={() => changeLook({ kind: "original" })}>
              <span className="capture-film-thumbnail">
                <FilmCanvas sourceUrl={photo.originalDataUrl} recipe={originalPreview} targetWidth={126} targetHeight={160} />
              </span>
              <span>Original</span>
            </button>
            {FILM_STOCKS.map((film, idx) => {
              const active = stockLook && recipe.stock === film.id;
              const badge = active ? getLayerBadge((layer) => layer.kind === "stock") : undefined;
              return (
                <button
                  key={film.id}
                  type="button"
                  aria-pressed={active}
                  aria-label={`${film.name} ${film.iso}`}
                  onClick={() => switchStock(film.id)}
                >
                  <span className="capture-film-thumbnail">
                    <FilmCanvas sourceUrl={photo.originalDataUrl} recipe={stockPreviews[idx]} targetWidth={126} targetHeight={160} />
                    {badge ? <em className="capture-layer-badge" aria-hidden="true">{badge}</em> : null}
                  </span>
                  <span>{film.name}</span>
                  <small>{film.iso}</small>
                </button>
              );
            })}
          </div>}

          {filmSection === "Mood" && <FilmMoodPicker stock={recipe.stock} source={photo.originalDataUrl} flashFired={recipe.flashFired}
            selected={recipe.mood}
            original={originalLook}
            layerBadge={getLayerBadge((layer) => layer.kind === "mood")}
            onSelect={(id) => changeLook(id ? { kind: "mood", id } : { kind: "stock" })} />}

          {filmSection === "Hues" && <FilmTonePicker stock={recipe.stock} source={photo.originalDataUrl}
            selected={recipe.tone}
            original={originalLook}
            layerBadge={getLayerBadge((layer) => layer.kind === "tone")}
            onSelect={(id) => changeLook(id ? { kind: "tone", id } : { kind: "stock" })} />}

          {filmSection === "LUTs" && (
              <div className="capture-film-picker capture-stock-strip" role="group" aria-label="Custom LUTs and saved looks">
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
                <button type="button" onClick={() => cubeInputRef.current?.click()}>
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
      {opticCategory && (
        <GlassSheet title="Optics" onClose={() => setOpticCategory(undefined)}>
          <div className="capture-panel-heading mt-2">
            <div className="capture-preset-tabs develop-optics-tabs" role="group" aria-label="Optics categories">
              {FILM_OPTIC_GROUPS.map(({ id, label }) => (
                <button key={id} type="button" aria-pressed={opticCategory === id}
                  data-active-layer={recipe.optics?.[id] ? "" : undefined}
                  onClick={() => setOpticCategory(id)}>{label}</button>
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
        <GlassSheet title="Date stamp" onClose={() => setStampOpen(false)}>
          <DateStampControls settings={recipe} date={photo.createdAt}
            onChange={(changes) => { setOriginal(false); commitRecipe({ ...recipe, ...changes }); }} />
        </GlassSheet>
      )}
      {exportOpen && (
        <GlassSheet title="Save & Share" onClose={() => setExportOpen(false)}>
          <p className="editor-note my-3">Save directly to Photos or share as a JPEG with your current edits and crop.</p>
          <div className="grid gap-2">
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
            <button type="button" className="control-quiet w-full" onClick={() => void exportPhoto("standard")}>
              Share Standard · up to {STANDARD_PHOTO_EXPORT_EDGE} px
            </button>
            <button type="button" className="control-quiet w-full" onClick={() => void exportPhoto("high")}>
              Share Full Resolution{canExportFullResolution ? "" : " · Pro"}
            </button>
          </div>
        </GlassSheet>
      )}
    </main>
  );
}
