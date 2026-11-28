import { useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import { Aperture, BookmarkPlus, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, CircleDot, Contrast, Copy, Crop, Droplet, Layers2, Palette, RotateCcw, Share2, SlidersHorizontal, Sparkles, Sun, SunDim, Thermometer, Trash2, Upload } from "lucide-react";
import type { CropAspect, FilmStockId, RecipeValues, RollPhotoItem, SavedLookPreset } from "@/types";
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
import { renderPhotoForExport, STANDARD_PHOTO_EXPORT_EDGE } from "@/lib/filmEngine";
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

const tools = [
  { id: "light", label: "Light", fullLabel: "Light", Icon: Sun },
  { id: "temp", label: "Temp", fullLabel: "Temperature", Icon: Thermometer },
  { id: "tint", label: "Tint", fullLabel: "Tint", Icon: Palette },
  { id: "contrast", label: "Contrast", fullLabel: "Contrast", Icon: Contrast },
  { id: "highlights", label: "High", fullLabel: "Highlights", Icon: SunDim },
  { id: "shadows", label: "Shadow", fullLabel: "Shadows", Icon: SlidersHorizontal },
  { id: "color", label: "Color", fullLabel: "Saturation", Icon: Droplet },
  { id: "fade", label: "Fade", fullLabel: "Fade", Icon: Contrast },
  { id: "halation", label: "Halation", fullLabel: "Halation", Icon: Aperture },
  { id: "bloom", label: "Bloom", fullLabel: "Bloom", Icon: Sparkles },
  { id: "grain", label: "Grain", fullLabel: "Grain", Icon: Sparkles },
  { id: "grainSize", label: "Size", fullLabel: "Grain Size", Icon: CircleDot },
  { id: "chromaticAberration", label: "Optics", fullLabel: "Chromatic Aberration", Icon: Aperture },
  { id: "vignette", label: "Vignette", fullLabel: "Vignette", Icon: CircleDot },
  { id: "skinFinish", label: "Skin", fullLabel: "Skin Finish", Icon: Sparkles },
  { id: "dualMix", label: "Mix", fullLabel: "Dual Mix", Icon: Layers2 },
] as const;

const stockPreviews = FILM_STOCKS.map((film) => createDefaultRecipe(film.id, false));
const originalPreview = createLookRecipe("aster-400", { kind: "original" }, false);
const filmSections = ["Emulsion", "Mood", "Hues", "Saved"] as const;

const cropAspects: { id: CropAspect; label: string }[] = [
  { id: "free", label: "Original" },
  { id: "4:5", label: "4:5" },
  { id: "1:1", label: "1:1" },
  { id: "3:4", label: "3:4" },
  { id: "16:9", label: "16:9" },
];

export function DevelopScreen({
  photo,
  dualPreset = false,
  canExportFullResolution,
  savedLooks = [],
  onSaveLook,
  onOpenPro,
  onCopyRecipe,
  onUpdateRecipe,
  onBack,
  onCompose,
  onPrevPhoto,
  onNextPhoto,
  onDeletePhoto,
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
  const [exportOpen, setExportOpen] = useState(false);
  const [exportError, setExportError] = useState("");
  const [lookSavedNotice, setLookSavedNotice] = useState(false);
  const savedNoticeTimer = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(savedNoticeTimer.current), []);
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
  const [tool, setTool] = useState<(typeof tools)[number]["id"]>("light");
  const [original, setOriginal] = useState(false);
  const [stockPicker, setStockPicker] = useState(false);
  const [filmSection, setFilmSection] = useState<(typeof filmSections)[number]>("Emulsion");
  const [opticCategory, setOpticCategory] = useState<ActiveFilmOpticCategory>();
  const [cropOpen, setCropOpen] = useState(false);
  const [stampOpen, setStampOpen] = useState(false);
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
  const getToolDefault = (id: (typeof tools)[number]["id"]): number => {
    if (moodSpec) {
      switch (id) {
        case "light": return moodSpec.light;
        case "color": return moodSpec.color;
        case "grain": return moodSpec.grain;
        case "fade": return moodSpec.fade;
        case "temp": return moodSpec.temp;
        case "tint": return moodSpec.tint;
        case "contrast": return moodSpec.userContrast;
        case "highlights": return moodSpec.highlights;
        case "shadows": return moodSpec.shadows;
        case "halation": return moodSpec.halation;
        case "bloom": return moodSpec.bloom;
        case "chromaticAberration": return moodSpec.chromaticAberration;
        case "vignette": return moodSpec.vignette;
        case "skinFinish": return 0;
        case "dualMix": return 100;
        default: return 50;
      }
    }
    switch (id) {
      case "light": return stockSpec.defaultLight;
      case "color": return stockSpec.defaultColor;
      case "grain": return stockSpec.defaultGrain;
      case "fade": return stockSpec.defaultFade;
      case "halation": return Math.round(stockSpec.halation * 100);
      case "bloom": return Math.round((stockSpec.bloom ?? 0.14) * 100);
      case "chromaticAberration": return Math.round((stockSpec.chromaticAberration ?? 0.10) * 100);
      case "vignette": return Math.round((stockSpec.vignette ?? 0.22) * 100);
      case "skinFinish": return 0;
      case "dualMix": return 100;
      default: return 50;
    }
  };
  const getToolValue = (id: (typeof tools)[number]["id"]): number => {
    const v = recipe[id as keyof RecipeValues];
    return typeof v === "number" ? v : getToolDefault(id);
  };
  const currentToolValue = getToolValue(tool);
  const cubeInputRef = useRef<HTMLInputElement>(null);
  const hasActiveCrop = Boolean((recipe.crop?.aspect && recipe.crop.aspect !== "free") || Math.abs(recipe.crop?.angle ?? 0) > 0.05);
  const hasActiveOptics = Boolean(recipe.optics?.leak || recipe.optics?.flare || recipe.optics?.lens);
  const hasDateStamp = Boolean(recipe.dateStamp);
  const isV3Tool = tool === "temp" || tool === "tint" || tool === "contrast" || tool === "highlights"
    || tool === "shadows" || tool === "bloom" || tool === "grainSize"
    || tool === "chromaticAberration" || tool === "vignette" || tool === "skinFinish" || tool === "dualMix";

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
      onUpdateRecipe(nextRecipe);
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
        onUpdateRecipe(withPreservedMetadata({
          ...nextBase,
          optics: recipe.optics,
          opticsIntensity: recipe.opticsIntensity,
        }));
      }
      setStockPicker(false);
      return;
    }
    const nextLayers = updateLookLayers(activeLayers, { kind: "stock" }, true, { keepIfSameStock: id !== recipe.stock });
    onUpdateRecipe(withPreservedMetadata(createLayeredLookRecipe(id, nextLayers, recipe.dateStamp, opticsIntensity)));
    void triggerSelectionHaptic();
  };

  const changeLook = (look: CameraLook) => {
    setOriginal(false);
    if (!dualPreset) {
      onUpdateRecipe(withPreservedMetadata(createLookRecipe(recipe.stock, look, recipe.dateStamp)));
    } else {
      const nextLayers = updateLookLayers(activeLayers, look, true);
      onUpdateRecipe(withPreservedMetadata(createLayeredLookRecipe(recipe.stock, nextLayers, recipe.dateStamp, opticsIntensity)));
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
    onUpdateRecipe(withPreservedMetadata(saved.recipe));
    void triggerSelectionHaptic();
  };

  const getLayerBadge = (matcher: (layer: (typeof activeLayers)[number]) => boolean) => {
    if (!dualPreset) return undefined;
    const idx = activeLayers.findIndex(matcher);
    return idx >= 0 ? idx + 1 : undefined;
  };

  return (
    <main className="screen-dark-locked editor-screen develop-screen">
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
        <header className="editor-header">
          <div className="flex items-center gap-1.5">
            <button type="button" className="liquid-glass liquid-circle" onClick={onBack} aria-label="Back"><ChevronLeft size={19} /></button>
            {onPrevPhoto && (
              <button type="button" className="liquid-glass liquid-circle" onClick={onPrevPhoto} aria-label="Previous photo">
                <ChevronLeft size={16} />
              </button>
            )}
            {onNextPhoto && (
              <button type="button" className="liquid-glass liquid-circle" onClick={onNextPhoto} aria-label="Next photo">
                <ChevronRight size={16} />
              </button>
            )}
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
          <div className="flex items-center gap-1.5">
            {onDeletePhoto && (
              <button type="button" className="liquid-glass liquid-circle" onClick={onDeletePhoto} aria-label="Delete photo">
                <Trash2 size={16} aria-hidden="true" />
              </button>
            )}
            <button type="button" className="liquid-glass liquid-circle" aria-label="Share Photo" disabled={exporting}
              onClick={() => setExportOpen(true)}>
              <Share2 size={17} aria-hidden="true" />
            </button>
          </div>
        </header>

        <div className="develop-dock">
          {photo.parentRecipe && <p className="editor-note">Remix of {photo.parentRecipe.title} by @{photo.parentRecipe.authorHandle}</p>}
          {exportError && <p className="editor-note" role="alert">{exportError}</p>}
          {exporting && <p className="editor-note" role="status">Preparing photo…</p>}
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
                {currentToolValue !== getToolDefault(tool) && (
                  <button
                    type="button"
                    aria-label={`Reset ${label}`}
                    className="develop-reset-btn"
                    onClick={() => {
                      onUpdateRecipe({ ...recipe, [tool]: getToolDefault(tool) });
                      void triggerSelectionHaptic();
                    }}
                  >
                    <RotateCcw size={12} />
                    <span>Reset</span>
                  </button>
                )}
                <output htmlFor="develop-adjustment">{currentToolValue}</output>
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
                onChange={(event) => {
                  const value = Number(event.target.value);
                  if (Math.floor(value / 5) !== Math.floor(currentToolValue / 5)) { void triggerSelectionHaptic(); playDialTick(); }
                  setOriginal(false);
                  const nextVersion = isV3Tool ? 3 : recipe.engineVersion;
                  onUpdateRecipe({ ...recipe, engineVersion: nextVersion, [tool]: value });
                }}
              />
            </div>
            <div className="develop-tools" role="group" aria-label="Film adjustments">
              {tools
                .filter(({ id }) => {
                  if (id === "dualMix") return dualPreset && activeLayers.length > 1;
                  if (id === "skinFinish") return Boolean(photo.subjectMaskDataUrl);
                  return true;
                })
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
          footer={
            <div className="develop-film-footer">
              <div className="develop-film-tools">
                <button type="button" className="control-quiet" onClick={() => {
                  setStockPicker(false);
                  setStampOpen(true);
                }}>
                  <CalendarDays size={15} aria-hidden="true" /> Date stamp
                </button>
                <button type="button" className="control-quiet" onClick={() => {
                  setStockPicker(false);
                  setOpticCategory("leak");
                }}>
                  <Aperture size={15} aria-hidden="true" /> Optics
                </button>
                <button type="button" className="control-quiet" onClick={() => {
                  setStockPicker(false);
                  setCropOpen(true);
                }}>
                  <Crop size={15} aria-hidden="true" /> Crop
                </button>
              </div>
              {(onCopyRecipe || onSaveLook) && (
                <div className="develop-film-actions">
                  {onCopyRecipe && (
                    <button type="button" className="control-quiet" onClick={() => {
                      onCopyRecipe(recipe);
                      setStockPicker(false);
                      void triggerSelectionHaptic();
                    }}>
                      <Copy size={15} aria-hidden="true" /> Copy look
                    </button>
                  )}
                  {onSaveLook && (
                    <button type="button" className="control-primary" onClick={() => {
                      onSaveLook(getRecipeLookName(recipe, false), recipe);
                      setLookSavedNotice(true);
                      window.clearTimeout(savedNoticeTimer.current);
                      savedNoticeTimer.current = window.setTimeout(() => setLookSavedNotice(false), 1600);
                      void triggerSelectionHaptic();
                    }}>
                      <BookmarkPlus size={15} aria-hidden="true" /> {lookSavedNotice ? "Look saved" : "Save look"}
                    </button>
                  )}
                  <span className="sr-only" role="status">{lookSavedNotice ? "Saved to your looks" : ""}</span>
                </div>
              )}
            </div>
          }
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

          {filmSection === "Saved" && (
              <div className="capture-film-picker capture-stock-strip" role="group" aria-label="Saved custom looks">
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
            <div className="capture-preset-tabs" role="group" aria-label="Optics categories">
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
            onStrengthChange={(value) => { setOriginal(false); onUpdateRecipe({ ...recipe, opticsIntensity: value }); }}
            layerBadge={getLayerBadge((layer) => layer.kind === "optic" && layer.category === opticCategory)}
            getPreviewRecipe={previewOptic}
            onSelect={(id) => {
              setOriginal(false);
              onUpdateRecipe(previewOptic(id));
              void triggerSelectionHaptic();
            }} />
        </GlassSheet>
      )}
      {cropOpen && (
        <GlassSheet title="Crop & straighten" onClose={() => setCropOpen(false)}>
          <div className="compose-look-strip mt-3" role="group" aria-label="Crop aspect ratio">
            {cropAspects.map(({ id, label: aspectLabel }) => (
              <button
                key={id}
                type="button"
                className="compose-look-pill"
                aria-pressed={(recipe.crop?.aspect ?? "free") === id}
                onClick={() => {
                  setOriginal(false);
                  onUpdateRecipe({ ...recipe, crop: { ...recipe.crop, aspect: id } });
                  void triggerSelectionHaptic();
                }}
              >
                {aspectLabel}
              </button>
            ))}
          </div>
          <div className="capture-light mt-3">
            <div className="develop-value">
              <label htmlFor="develop-straighten">Straighten</label>
              <output htmlFor="develop-straighten">{(recipe.crop?.angle ?? 0) > 0 ? "+" : ""}{(recipe.crop?.angle ?? 0).toFixed(1)}°</output>
            </div>
            <div className="develop-ticks">
              <input
                id="develop-straighten"
                className="develop-range"
                type="range"
                min={-15}
                max={15}
                step={0.5}
                value={recipe.crop?.angle ?? 0}
                onChange={(event) => {
                  const angle = Number(event.target.value);
                  if (Math.round(angle) !== Math.round(recipe.crop?.angle ?? 0)) {
                    void triggerSelectionHaptic();
                    playDialTick();
                  }
                  setOriginal(false);
                  onUpdateRecipe({ ...recipe, crop: { ...recipe.crop, angle } });
                }}
              />
            </div>
          </div>
          {(recipe.crop?.aspect && recipe.crop.aspect !== "free") || Math.abs(recipe.crop?.angle ?? 0) > 0.05 ? (
            <button
              type="button"
              className="control-quiet mt-3 w-full"
              onClick={() => {
                setOriginal(false);
                onUpdateRecipe({ ...recipe, crop: undefined });
                void triggerSelectionHaptic();
              }}
            >
              Reset crop &amp; angle
            </button>
          ) : null}
        </GlassSheet>
      )}
      {stampOpen && (
        <GlassSheet title="Date stamp" onClose={() => setStampOpen(false)}>
          <DateStampControls settings={recipe} date={photo.createdAt}
            onChange={(changes) => { setOriginal(false); onUpdateRecipe({ ...recipe, ...changes }); }} />
        </GlassSheet>
      )}
      {exportOpen && (
        <GlassSheet title="Share Photo" onClose={() => setExportOpen(false)}>
          <p className="editor-note my-3">Export this photo as a JPEG with your current edits and crop.</p>
          <div className="grid gap-2">
            <button type="button" className="control-primary w-full" onClick={() => void exportPhoto("standard")}>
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
