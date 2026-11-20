import { useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import { Aperture, CalendarDays, ChevronLeft, Contrast, Copy, Crop, Droplet, Layers2, Sparkles, Sun } from "lucide-react";
import type { CropAspect, FilmStockId, RecipeValues, RollPhotoItem } from "@/types";
import { createDefaultRecipe, FILM_STOCKS } from "@/lib/filmStocks";
import {
  createLayeredLookRecipe,
  createLookRecipe,
  extractLookLayersFromRecipe,
  getRecipeLookName,
  updateLookLayers,
  type CameraLook,
} from "@/lib/cameraLooks";
import { formatFilmDateStamp, renderFullResolutionPhoto } from "@/lib/filmEngine";
import { DEFAULT_OPTICS_INTENSITY, FILM_OPTIC_GROUPS, type FilmOpticCategory } from "@/lib/filmOptics";
import { triggerSelectionHaptic } from "@/lib/haptics";
import { playDialTick } from "@/lib/soundEffects";
import { FilmCanvas } from "./FilmCanvas";
import { FilmTonePicker } from "./FilmTonePicker";
import { OpticPresetPicker } from "./OpticPresetPicker";
import { GlassSheet } from "./GlassSheet";

const tools = [
  { id: "light", label: "Light", Icon: Sun },
  { id: "color", label: "Color", Icon: Droplet },
  { id: "grain", label: "Grain", Icon: Sparkles },
  { id: "fade", label: "Fade", Icon: Contrast },
] as const;

const cropAspects: { id: CropAspect; label: string }[] = [
  { id: "free", label: "Original" },
  { id: "4:5", label: "4:5" },
  { id: "1:1", label: "1:1" },
  { id: "3:4", label: "3:4" },
  { id: "16:9", label: "16:9" },
];

export function DevelopScreen({ photo, dualPreset = false, canExportFullResolution, onOpenPro, onCopyRecipe, onUpdateRecipe, onBack, onCompose }: {
  photo: RollPhotoItem;
  dualPreset?: boolean;
  canExportFullResolution: boolean;
  onOpenPro: () => void;
  onCopyRecipe?: (recipe: RecipeValues) => void;
  onUpdateRecipe: (recipe: RecipeValues) => void;
  onBack: () => void;
  onCompose: () => void;
}) {
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const exportFullResolution = async () => {
    if (!canExportFullResolution) { onOpenPro(); return; }
    if (exporting) return;
    setExporting(true);
    setExportError("");
    try {
      const jpeg = await renderFullResolutionPhoto(photo);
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
  const { recipe } = photo;
  const activeLayers = extractLookLayersFromRecipe(recipe);
  const stockLook = recipe.base !== "original";
  const originalLook = activeLayers.length === 0;
  const displayedLook = getRecipeLookName(recipe);
  const label = tools.find((item) => item.id === tool)?.label;
  const opticsIntensity = recipe.opticsIntensity ?? DEFAULT_OPTICS_INTENSITY;

  const switchStock = (id: FilmStockId) => {
    setOriginal(false);
    if (!dualPreset) {
      if (id !== recipe.stock || !stockLook || recipe.tone || recipe.optics) {
        onUpdateRecipe(createDefaultRecipe(id, recipe.dateStamp));
      }
      setStockPicker(false);
      return;
    }
    const nextLayers = updateLookLayers(activeLayers, { kind: "stock" }, true, { keepIfSameStock: id !== recipe.stock });
    onUpdateRecipe(createLayeredLookRecipe(id, nextLayers, recipe.dateStamp, opticsIntensity));
    void triggerSelectionHaptic();
  };

  const changeLook = (look: CameraLook) => {
    setOriginal(false);
    if (!dualPreset) {
      onUpdateRecipe(createLookRecipe(recipe.stock, look, recipe.dateStamp));
    } else {
      const nextLayers = updateLookLayers(activeLayers, look, true);
      onUpdateRecipe(createLayeredLookRecipe(recipe.stock, nextLayers, recipe.dateStamp, opticsIntensity));
    }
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
          <button type="button" className="control-primary" onClick={onCompose}><Layers2 size={15} /> Compose</button>
        </header>

        <div className="develop-dock">
          {photo.parentRecipe && <p className="editor-note">Remix of {photo.parentRecipe.title} by @{photo.parentRecipe.authorHandle}</p>}
          {exportError && <p className="editor-note" role="alert">{exportError}</p>}
          <button type="button" className="control-quiet" disabled={exporting} onClick={() => void exportFullResolution()}>
            {exporting ? "Exporting…" : canExportFullResolution ? "Export full resolution" : "Full-resolution export · Pro"}
          </button>
          <div className="develop-dock-top">
            {recipe.dateStamp && !original && <time className="capture-date" dateTime={photo.createdAt}>{formatFilmDateStamp(photo.createdAt)}</time>}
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
              {original ? "Original" : "Hold for original"}
            </button>
          </div>
          <div className="liquid-glass editor-panel develop-panel">
            <div className="develop-value">
              <label htmlFor="develop-adjustment">{label}</label>
              <output htmlFor="develop-adjustment">{recipe[tool]}</output>
            </div>
            <div className="develop-ticks">
              <input
                id="develop-adjustment"
                className="develop-range"
                type="range"
                min="0"
                max="100"
                value={recipe[tool]}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  if (Math.floor(value / 5) !== Math.floor(recipe[tool] / 5)) { void triggerSelectionHaptic(); playDialTick(); }
                  setOriginal(false);
                  onUpdateRecipe({ ...recipe, [tool]: value });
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
          <button type="button" className="control-quiet my-3 w-full" aria-pressed={recipe.dateStamp} onClick={() => onUpdateRecipe({ ...recipe, dateStamp: !recipe.dateStamp })}>
            <CalendarDays size={15} /> Date stamp {recipe.dateStamp ? "on" : "off"}
          </button>
          <FilmTonePicker stock={recipe.stock} source={photo.originalDataUrl}
            selected={recipe.tone}
            original={originalLook}
            layerBadge={getLayerBadge((layer) => layer.kind === "tone")}
            onSelect={(id) => changeLook(id ? { kind: "tone", id } : { kind: "original" })} />
          <div className="editor-actions mt-3">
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
          </div>
          <div className="stock-list">
            {FILM_STOCKS.map((film) => (
              <button type="button" key={film.id} aria-pressed={stockLook && recipe.stock === film.id} onClick={() => switchStock(film.id)}>
                <span className="font-serif-title">{film.name} {film.iso}</span><span>{film.subtitle}</span>
              </button>
            ))}
          </div>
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
          <OpticPresetPicker category={opticCategory} stock={recipe.stock} source={photo.originalDataUrl}
            selected={recipe.optics?.[opticCategory]}
            original={originalLook}
            layerBadge={getLayerBadge((layer) => layer.kind === "optic" && layer.category === opticCategory)}
            onSelect={(id) => changeLook(id ? { kind: "optic", category: opticCategory, id } : { kind: "original" })} />
          {recipe.optics && (
            <div className="capture-light mt-3">
              <div className="develop-value">
                <label htmlFor="develop-optics-strength">Strength</label>
                <output htmlFor="develop-optics-strength">{opticsIntensity}</output>
              </div>
              <div className="develop-ticks">
                <input
                  id="develop-optics-strength"
                  className="develop-range"
                  type="range"
                  min="10"
                  max="100"
                  value={opticsIntensity}
                  onChange={(event) => {
                    const value = Number(event.target.value);
                    if (Math.floor(value / 5) !== Math.floor(opticsIntensity / 5)) void triggerSelectionHaptic();
                    setOriginal(false);
                    onUpdateRecipe({ ...recipe, opticsIntensity: value });
                  }}
                />
              </div>
            </div>
          )}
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
    </main>
  );
}
