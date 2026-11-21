import { useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import { Aperture, BookmarkPlus, CalendarDays, ChevronLeft, Contrast, Copy, Crop, Droplet, Layers2, Share2, Sparkles, Sun } from "lucide-react";
import type { CropAspect, FilmStockId, RecipeValues, RollPhotoItem, SavedLookPreset } from "@/types";
import { createDefaultRecipe, FILM_STOCKS, getFilmStock } from "@/lib/filmStocks";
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
import { DEFAULT_OPTICS_INTENSITY, FILM_OPTIC_GROUPS, getOpticsSeed, NEW_OPTICS_INTENSITY, type FilmOpticCategory, type FilmOpticId } from "@/lib/filmOptics";
import { triggerSelectionHaptic } from "@/lib/haptics";
import { playDialTick } from "@/lib/soundEffects";
import { FilmCanvas } from "./FilmCanvas";
import { FilmTonePicker } from "./FilmTonePicker";
import { OpticPresetPicker } from "./OpticPresetPicker";
import { GlassSheet } from "./GlassSheet";
import { DateStampControls } from "./DateStampControls";

const tools = [
  { id: "light", label: "Light", Icon: Sun },
  { id: "color", label: "Color", Icon: Droplet },
  { id: "grain", label: "Grain", Icon: Sparkles },
  { id: "fade", label: "Fade", Icon: Contrast },
  { id: "halation", label: "Halation", Icon: Aperture },
] as const;

const stockPreviews = FILM_STOCKS.map((film) => createDefaultRecipe(film.id, false));
const originalPreview = createLookRecipe("aster-400", { kind: "original" }, false);

const cropAspects: { id: CropAspect; label: string }[] = [
  { id: "free", label: "Original" },
  { id: "4:5", label: "4:5" },
  { id: "1:1", label: "1:1" },
  { id: "3:4", label: "3:4" },
  { id: "16:9", label: "16:9" },
];

export function DevelopScreen({ photo, dualPreset = false, canExportFullResolution, savedLooks = [], onSaveLook, onOpenPro, onCopyRecipe, onUpdateRecipe, onBack, onCompose }: {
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
  const [opticCategory, setOpticCategory] = useState<FilmOpticCategory>();
  const [cropOpen, setCropOpen] = useState(false);
  const [stampOpen, setStampOpen] = useState(false);
  const { recipe } = photo;
  const activeLayers = extractLookLayersFromRecipe(recipe);
  const stockLook = recipe.base !== "original";
  const originalLook = activeLayers.length === 0;
  const displayedLook = getRecipeLookName(recipe);
  const label = tools.find((item) => item.id === tool)?.label;
  const opticsIntensity = recipe.opticsIntensity ?? DEFAULT_OPTICS_INTENSITY;
  const currentToolValue = tool === "halation"
    ? (recipe.halation ?? Math.round(getFilmStock(recipe.stock).halation * 100))
    : recipe[tool];

  const withPreservedMetadata = (nextRecipe: RecipeValues): RecipeValues => ({
    ...nextRecipe,
    dateStamp: recipe.dateStamp,
    dateStyle: recipe.dateStyle,
    dateColor: recipe.dateColor,
    datePosition: recipe.datePosition,
    crop: recipe.crop,
    opticsSeed: nextRecipe.optics ? recipe.opticsSeed ?? getOpticsSeed(photo.id) : undefined,
  });

  const switchStock = (id: FilmStockId) => {
    setOriginal(false);
    if (!dualPreset) {
      if (id !== recipe.stock || !stockLook || recipe.tone || recipe.optics) {
        onUpdateRecipe(withPreservedMetadata(createDefaultRecipe(id, recipe.dateStamp)));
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
    const { base, tone, optics } = createLayeredLookRecipe(photo.recipe.stock, next, recipe.dateStamp, strength);
    return {
      ...recipe,
      base,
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
          createdAt={photo.createdAt}
          recipe={recipe}
          showOriginal={original}
          fitSource
          className="develop-photo"
        />
        <div className="develop-shade" aria-hidden="true" />
        <header className="editor-header">
          <button type="button" className="liquid-glass liquid-circle" onClick={onBack} aria-label="Back"><ChevronLeft size={19} /></button>
          <div className="develop-heading">
            <h1>Develop</h1>
            <button type="button" aria-label={`Film settings: ${displayedLook}`} onClick={() => setStockPicker(true)}>
              {displayedLook}
            </button>
          </div>
          <button type="button" className="liquid-glass liquid-circle" aria-label="Share Photo" disabled={exporting}
            onClick={() => setExportOpen(true)}>
            <Share2 size={17} aria-hidden="true" />
          </button>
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
            <button type="button" className="liquid-glass liquid-pill develop-compose" onClick={onCompose}>
              <Layers2 size={15} aria-hidden="true" /> Compose
            </button>
          </div>
          <div className="liquid-glass editor-panel develop-panel">
            <div className="develop-value">
              <label htmlFor="develop-adjustment">{label}</label>
              <output htmlFor="develop-adjustment">{currentToolValue}</output>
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
                  if (tool === "halation") onUpdateRecipe({ ...recipe, halation: value });
                  else onUpdateRecipe({ ...recipe, [tool]: value });
                }}
              />
            </div>
            <div className="editor-tabs develop-tools" role="group" aria-label="Film adjustments">
              {tools.map(({ id, label, Icon }) => (
                <button key={id} type="button" aria-pressed={tool === id} onClick={() => { setTool(id); setOriginal(false); void triggerSelectionHaptic(); }}>
                  <Icon size={15} strokeWidth={1.7} /> {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
      {stockPicker && (
        <GlassSheet title="Film settings" onClose={() => setStockPicker(false)}>
          {dualPreset && (
            <p className="editor-note mt-2">Dual preset active · {displayedLook}</p>
          )}
          <p className="editor-note mb-1">Emulsion</p>
          <div className="capture-film-picker capture-stock-strip" role="group" aria-label="Film stocks">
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
          </div>

          <p className="editor-note mt-3 mb-1">Hues</p>
          <FilmTonePicker stock={recipe.stock} source={photo.originalDataUrl}
            selected={recipe.tone}
            original={originalLook}
            layerBadge={getLayerBadge((layer) => layer.kind === "tone")}
            onSelect={(id) => changeLook(id ? { kind: "tone", id } : { kind: "original" })} />

          {savedLooks.length > 0 && (
            <>
              <p className="editor-note mt-3 mb-1">Saved looks</p>
              <div className="capture-film-picker capture-stock-strip" role="group" aria-label="Saved custom looks">
                {savedLooks.map((item) => (
                  <button key={item.id} type="button" onClick={() => applySaved(item)}>
                    <span className="capture-film-thumbnail">
                      <FilmCanvas sourceUrl={photo.originalDataUrl} recipe={item.recipe} targetWidth={126} targetHeight={160} />
                    </span>
                    <span>{item.name}</span>
                  </button>
                ))}
              </div>
            </>
          )}

          <div className="grid grid-cols-2 gap-2 mt-3">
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
              <Aperture size={15} /> Optics
            </button>
            <button type="button" className="control-quiet" onClick={() => {
              setStockPicker(false);
              setCropOpen(true);
            }}>
              <Crop size={15} /> Crop
            </button>
            {onCopyRecipe && (
              <button type="button" className="control-quiet" onClick={() => {
                onCopyRecipe(recipe);
                setStockPicker(false);
                void triggerSelectionHaptic();
              }}>
                <Copy size={15} /> Copy
              </button>
            )}
            {onSaveLook && (
              <button type="button" className="control-quiet" onClick={() => {
                onSaveLook(getRecipeLookName(recipe, false), recipe);
                setLookSavedNotice(true);
                window.clearTimeout(savedNoticeTimer.current);
                savedNoticeTimer.current = window.setTimeout(() => setLookSavedNotice(false), 1600);
                void triggerSelectionHaptic();
              }}>
                <BookmarkPlus size={15} /> Save
              </button>
            )}
          </div>
          {lookSavedNotice && <p className="capture-saved-toast" role="status">Saved to your looks</p>}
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
        <GlassSheet title="Date stamp" onClose={() => { setStampOpen(false); setStockPicker(true); }}>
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
