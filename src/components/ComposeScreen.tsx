import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ChevronLeft,
  Ellipsis,
  ImagePlus,
  Images,
  Palette,
  Plus,
  Sparkles,
  Type,
  X,
} from "lucide-react";
import type {
  ComposeDraft,
  ComposeLayout,
  ComposedPosterItem,
  FilmStockId,
  RollPhotoItem,
  TemplatePaperTone,
} from "@/types";
import { CAMERA_FRAME_PRESETS, getCameraFramePreset, getPosterRatio, PAPER_SWATCHES } from "@/lib/framePresets";
import { createDefaultRecipe, FILM_STOCKS } from "@/lib/filmStocks";
import { renderComposedPieceToDataUrl } from "@/lib/posterComposer";
import { triggerSelectionHaptic, triggerSuccessHaptic } from "@/lib/haptics";
import { FilmCanvas } from "./FilmCanvas";
import { GlassSheet } from "./GlassSheet";

const layouts: { id: ComposeLayout; name: string; minPhotos: number; maxPhotos: number }[] = [
  { id: "poster", name: "Poster", minPhotos: 1, maxPhotos: 1 },
  { id: "strip", name: "Strip", minPhotos: 3, maxPhotos: 3 },
  { id: "diptych", name: "Diptych", minPhotos: 2, maxPhotos: 2 },
  { id: "contact", name: "Sheet", minPhotos: 1, maxPhotos: 24 },
  ...CAMERA_FRAME_PRESETS.map(({ id, name, count }) => ({ id, name, minPhotos: count, maxPhotos: count })),
];

const FONT_OPTIONS: { id: ComposeDraft["titleFont"]; label: string }[] = [
  { id: "instrument-italic", label: "Instrument" },
  { id: "new-york", label: "Editorial" },
  { id: "mono", label: "Mono" },
];

type ComposeSheet = "text" | "style" | "look" | "photos";

function loadLogo(url: string) {
  return new Promise<HTMLImageElement | null>((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
  });
}
let logos: Promise<[HTMLImageElement | null, HTMLImageElement | null]> | undefined;

export function ComposeScreen({
  draft, photos, savedPreview, rollPhotos, highResExport = false, authorHandle, onDraftChange, onAddPhoto, onRemovePhoto, onSwapPhotos, onImportPhoto, onBack, onSavePiece, onContinueToShare,
}: {
  draft: ComposeDraft;
  highResExport?: boolean;
  authorHandle?: string;
  photos: RollPhotoItem[];
  savedPreview?: string;
  rollPhotos: RollPhotoItem[];
  onDraftChange: (changes: Partial<ComposeDraft>) => void;
  onAddPhoto: (photoId: string) => void;
  onRemovePhoto: (photoId: string) => void;
  onSwapPhotos: (fromIndex: number, toIndex: number) => void;
  onImportPhoto: (url: string) => void;
  onBack: () => void;
  onSavePiece: (piece: ComposedPosterItem) => Promise<void>;
  onContinueToShare: (piece: ComposedPosterItem) => void;
}) {
  const missingCount = draft.photoIds.length - photos.length;
  const [sheet, setSheet] = useState<ComposeSheet | undefined>(missingCount ? "photos" : undefined);
  const [reframePhotoId, setReframePhotoId] = useState<string>();
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [importError, setImportError] = useState(false);
  const [preview, setPreview] = useState<{ key: string; url: string }>();
  const [failedKey, setFailedKey] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const selectedLayout = layouts.find((layout) => layout.id === draft.layout) ?? (() => {
    const legacy = getCameraFramePreset(draft.layout);
    return legacy ? { id: legacy.id, name: legacy.name, minPhotos: legacy.count, maxPhotos: legacy.count } : layouts[0];
  })();
  const framePreset = getCameraFramePreset(draft.layout);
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
  const needed = Math.max(0, selectedLayout.minPhotos - usedPhotos.length);
  const title = draft.title.trim() || "Untitled";
  const renderTitle = framePreset ? draft.title.trim() : title;
  const showCredits = draft.showCredits !== false;
  const activePaperTone: TemplatePaperTone = draft.paperTone ?? framePreset?.defaultTone ?? "ivory";
  const renderKey = JSON.stringify([
    draft.layout,
    draft.aspect,
    draft.titleFont,
    activePaperTone,
    showCredits,
    authorHandle ?? "",
    draft.stockOverride ?? "",
    draft.photoOffsets ?? {},
    renderTitle,
    draft.subtitle ?? "",
    usedPhotos.map((photo) => [photo.id, photo.recipe]),
  ]);
  const artStyle = { "--art-ratio": getPosterRatio(draft.aspect) } as CSSProperties;
  const waitingForPhotos = missingCount > 0 || needed > 0;
  const canAddPhoto = missingCount > 0 || usedPhotos.length < selectedLayout.maxPhotos;
  const ready = !waitingForPhotos && preview?.key === renderKey;
  const candidates = rollPhotos.filter((photo) => !photos.some((selected) => selected.id === photo.id));
  const missingMessage = missingCount === 1
    ? "One source photo is missing. Choose a replacement to keep editing."
    : `${missingCount} source photos are missing. Choose replacements to keep editing.`;

  useEffect(() => {
    if (waitingForPhotos) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        logos ??= Promise.all([loadLogo("/logo-dark.png"), loadLogo("/logo-light.png")]);
        const [logoDark, logoLight] = await logos;
        if (draft.titleFont === "instrument-italic") await document.fonts.load('italic 16px "Instrument Serif"');
        if (cancelled) return;
        const url = await renderComposedPieceToDataUrl({
          layout: draft.layout,
          aspect: draft.aspect,
          title: renderTitle,
          subtitle: draft.subtitle,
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
    }, 100);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [draft.layout, draft.aspect, draft.titleFont, draft.subtitle, draft.photoOffsets, activePaperTone, showCredits, highResExport, waitingForPhotos, renderKey, renderTitle, usedPhotos]);

  const save = async (share: boolean) => {
    const first = usedPhotos[0];
    if (!ready || !preview || !first || saving) return;
    const piece: ComposedPosterItem = {
      id: draft.id,
      title: framePreset ? renderTitle : title,
      subtitle: draft.subtitle,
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
    setSaveError(false);
    try {
      await onSavePiece(piece);
      setSaved(true);
      if (share) {
        onContinueToShare(piece);
        return;
      }
      void triggerSuccessHaptic();
    } catch {
      setSaved(false);
      setSaveError(true);
    } finally {
      setSaving(false);
    }
  };

  const update = (changes: Partial<ComposeDraft>) => {
    setSaved(false);
    onDraftChange(changes);
  };

  return (
    <main className="screen-dark-locked editor-screen compose-screen">
      <div className="editor-content">
        {usedPhotos[0] && <img className="editor-ambience" src={usedPhotos[0].originalDataUrl} alt="" />}
        <header className="editor-header">
          <button type="button" className="liquid-glass liquid-circle" aria-label="Back" onClick={onBack}><ChevronLeft size={19} /></button>
          <h1>Compose</h1>
          <button type="button" className="liquid-glass liquid-circle" aria-label="Style settings" onClick={() => setSheet("style")}><Ellipsis size={20} /></button>
        </header>

        <div className="editor-stage" aria-busy={!ready && !waitingForPhotos && failedKey !== renderKey}>
          {missingCount > 0 && savedPreview ? (
            <img className="editor-art" style={artStyle} src={savedPreview} alt={`Saved version of ${title}`} />
          ) : waitingForPhotos ? (
            <div className="editor-art compose-slots" style={artStyle} data-layout={draft.layout}>
              {Array.from({ length: selectedLayout.minPhotos }, (_, i) => {
                const photo = usedPhotos[i];
                return photo ? (
                  <FilmCanvas key={i} sourceUrl={photo.originalDataUrl} recipe={photo.recipe} className="h-full w-full object-cover" />
                ) : (
                  <button key={i} type="button" onClick={() => { setSaved(false); setSheet("photos"); }}>
                    <Plus size={19} /> Add photo
                  </button>
                );
              })}
            </div>
          ) : preview ? (
            <img
              className="editor-art cursor-pointer"
              style={artStyle}
              src={preview.url}
              alt={`Preview of ${title}`}
              onClick={() => {
                setReframePhotoId(usedPhotos[0]?.id);
                setSheet("photos");
                void triggerSelectionHaptic();
              }}
            />
          ) : (
            <div className="editor-art editor-empty-art" style={artStyle} role="status">
              {failedKey === renderKey ? "Couldn’t render this piece" : "Developing preview…"}
            </div>
          )}
        </div>

        <div className="liquid-glass editor-panel compose-controls">
          {draft.layout === "contact" && <p className="editor-note text-center">Contact sheet</p>}
          <div className="editor-tabs" role="group" aria-label="Layout" data-frame-presets="">
            {layouts.filter((layout) => layout.id !== "contact" || draft.layout === "contact").map((layout) => (
              <button type="button" key={layout.id} aria-pressed={draft.layout === layout.id} onClick={() => {
                if (draft.layout === layout.id) return;
                const nextPreset = getCameraFramePreset(layout.id);
                const fallbackAspect = layout.id === "strip" ? "9:16" : "4:5";
                const nextAspect = nextPreset?.aspect ?? (getPosterRatio(draft.aspect) >= 1 ? fallbackAspect : draft.aspect);
                update({
                  layout: layout.id,
                  aspect: nextAspect,
                  paperTone: nextPreset?.defaultTone ?? draft.paperTone,
                });
                void triggerSelectionHaptic();
              }}>{layout.name}</button>
            ))}
          </div>

          <div
            className="compose-quick-bar"
            role="group"
            aria-label="Composition tools"
            style={framePreset && !framePreset.supportsPaper ? { gridTemplateColumns: "repeat(3, minmax(0, 1fr))" } : undefined}
          >
            <button type="button" aria-pressed={sheet === "text"} onClick={() => { setSheet("text"); void triggerSelectionHaptic(); }}>
              <Type size={14} strokeWidth={1.8} aria-hidden="true" /> Text
            </button>
            {(!framePreset || framePreset.supportsPaper) && (
              <button type="button" aria-pressed={sheet === "style"} onClick={() => { setSheet("style"); void triggerSelectionHaptic(); }}>
                <Palette size={14} strokeWidth={1.8} aria-hidden="true" /> Paper
              </button>
            )}
            <button type="button" aria-pressed={sheet === "look" || Boolean(draft.stockOverride)} onClick={() => { setSheet("look"); void triggerSelectionHaptic(); }}>
              <Sparkles size={14} strokeWidth={1.8} aria-hidden="true" /> Look
            </button>
            <button type="button" aria-pressed={sheet === "photos"} onClick={() => { setSheet("photos"); void triggerSelectionHaptic(); }}>
              <Images size={14} strokeWidth={1.8} aria-hidden="true" /> Photos
            </button>
          </div>

          {missingCount > 0 ? (
            <p className="editor-note text-center" role="status">{missingMessage} Go back to export the saved image.</p>
          ) : needed > 0 && <p className="editor-note text-center">Add {needed} more {needed === 1 ? "photo" : "photos"} for this layout.</p>}
          {failedKey === renderKey && !waitingForPhotos && <p className="editor-note" role="alert">Couldn’t render this selection. Try a different layout or photograph.</p>}
          {saveError && <p className="editor-note" role="alert">Couldn’t save. You can still export the image.</p>}
          <div className="editor-actions">
            <button type="button" className="control-quiet" disabled={!ready || saving} onClick={() => void save(false)}>
              {saving ? "Saving…" : saved ? "Saved" : "Save to Roll"}
            </button>
            <button type="button" className="control-primary" disabled={!ready || saving} onClick={() => void save(true)}>Share</button>
          </div>
        </div>
      </div>

      {sheet === "text" && (
        <GlassSheet title="Typography" onClose={() => setSheet(undefined)}>
          <div className="grid gap-3 pt-3">
            {draft.layout !== "strip" && (
              <>
                <div className="editor-field">
                  <label htmlFor="piece-title">Title</label>
                  <input id="piece-title" value={draft.title} placeholder="Untitled" maxLength={48} onChange={(event) => update({ title: event.target.value })} />
                </div>
                {framePreset && (
                  <div className="editor-field">
                    <label htmlFor="piece-subtitle">Caption</label>
                    <input id="piece-subtitle" value={draft.subtitle ?? ""} placeholder="Optional caption or date" maxLength={56} onChange={(event) => update({ subtitle: event.target.value })} />
                  </div>
                )}
              </>
            )}
            <div>
              <p className="editor-note mb-1.5">Typeface</p>
              <div className="editor-tabs" role="group" aria-label="Title typeface">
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
            <button
              type="button"
              className="control-quiet w-full"
              aria-pressed={showCredits}
              onClick={() => { update({ showCredits: !showCredits }); void triggerSelectionHaptic(); }}
            >
              Credits {showCredits ? "On" : "Off"}
            </button>
          </div>
        </GlassSheet>
      )}

      {sheet === "style" && (
        <GlassSheet title="Paper & format" onClose={() => setSheet(undefined)}>
          <div className="grid gap-3 pt-3">
            {framePreset?.supportsPaper && (
              <div>
                <p className="editor-note">Canvas paper</p>
                <div className="compose-paper-swatches" role="group" aria-label="Paper tone">
                  {PAPER_SWATCHES.map((swatch) => (
                    <button
                      key={swatch.id}
                      type="button"
                      aria-pressed={activePaperTone === swatch.id}
                      onClick={() => { update({ paperTone: swatch.id }); void triggerSelectionHaptic(); }}
                    >
                      <span className="compose-paper-dot" style={{ background: swatch.hex }} aria-hidden="true" />
                      {swatch.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {(!framePreset || (!framePreset.fixedAspect && getPosterRatio(framePreset.aspect) < 1)) && (
              <div>
                <p className="editor-note mb-1.5">Format</p>
                <div className="editor-tabs" role="group" aria-label="Canvas aspect ratio">
                  <button
                    type="button"
                    aria-pressed={draft.aspect === "4:5"}
                    onClick={() => { update({ aspect: "4:5" }); void triggerSelectionHaptic(); }}
                  >
                    4:5 Print
                  </button>
                  <button
                    type="button"
                    aria-pressed={draft.aspect === "9:16"}
                    onClick={() => { update({ aspect: "9:16" }); void triggerSelectionHaptic(); }}
                  >
                    9:16 Story
                  </button>
                </div>
              </div>
            )}
            <button
              type="button"
              className="control-quiet w-full"
              aria-pressed={showCredits}
              onClick={() => { update({ showCredits: !showCredits }); void triggerSelectionHaptic(); }}
            >
              Credits {showCredits ? "On" : "Off"}
            </button>
            {draft.layout !== "contact" && (
              <button type="button" className="control-quiet w-full" onClick={() => { update({ layout: "contact", aspect: getPosterRatio(draft.aspect) >= 1 ? "4:5" : draft.aspect }); setSheet(undefined); }}>
                Switch to Contact sheet
              </button>
            )}
          </div>
        </GlassSheet>
      )}

      {sheet === "look" && (
        <GlassSheet title="Batch film look" onClose={() => setSheet(undefined)}>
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
        <GlassSheet title={missingCount > 0 ? "Replace missing sources" : needed ? "Add a photograph" : "Arrange & swap photos"} onClose={() => setSheet(undefined)}>
          {missingCount > 0 && <p className="editor-note mt-2">{missingMessage}</p>}
          {photos.length > 0 && (
            <div className="editor-pick-grid" aria-label="Selected photographs">
              {photos.map((photo, i) => (
                <div
                  className="compose-slot-order"
                  data-selected={reframePhotoId === photo.id ? "" : undefined}
                  key={photo.id}
                  onClick={() => setReframePhotoId(photo.id)}
                >
                  <img src={photo.originalDataUrl} alt="" loading="lazy" />
                  <div className="compose-slot-controls">
                    <button
                      type="button"
                      aria-label={`Move photo ${i + 1} earlier`}
                      disabled={missingCount > 0 || i === 0}
                      onClick={() => { setSaved(false); onSwapPhotos(i, i - 1); void triggerSelectionHaptic(); }}
                    >
                      <ArrowLeft size={12} />
                    </button>
                    <button
                      type="button"
                      aria-label={`Move photo ${i + 1} later`}
                      disabled={missingCount > 0 || i === photos.length - 1}
                      onClick={() => { setSaved(false); onSwapPhotos(i, i + 1); void triggerSelectionHaptic(); }}
                    >
                      <ArrowRight size={12} />
                    </button>
                    {photos.length > 1 && missingCount === 0 && (
                      <button
                        type="button"
                        aria-label={`Remove ${photo.caption || `photo ${i + 1}`}`}
                        onClick={() => { setSaved(false); onRemovePhoto(photo.id); }}
                      >
                        <X size={12} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
          {(() => {
            const targetPhoto = usedPhotos.find((p) => p.id === reframePhotoId) ?? usedPhotos[0];
            if (!targetPhoto) return null;
            const cur = draft.photoOffsets?.[targetPhoto.id] ?? { x: 0, y: 0, zoom: 1 };
            const setOffset = (patchOffset: Partial<typeof cur>) => {
              update({
                photoOffsets: {
                  ...draft.photoOffsets,
                  [targetPhoto.id]: { ...cur, ...patchOffset },
                },
              });
            };
            return (
              <div className="compose-reframe-box">
                <div className="compose-reframe-head">
                  <span>Reframe slot {usedPhotos.findIndex((p) => p.id === targetPhoto.id) + 1}</span>
                  {(cur.x !== 0 || cur.y !== 0 || cur.zoom > 1.01) && (
                    <button type="button" onClick={() => setOffset({ x: 0, y: 0, zoom: 1 })}>Reset</button>
                  )}
                </div>
                <label className="compose-reframe-row">
                  <span>Pan X</span>
                  <input type="range" min={-100} max={100} value={Math.round(cur.x * 100)} onChange={(e) => setOffset({ x: Number(e.target.value) / 100 })} />
                </label>
                <label className="compose-reframe-row">
                  <span>Pan Y</span>
                  <input type="range" min={-100} max={100} value={Math.round(cur.y * 100)} onChange={(e) => setOffset({ y: Number(e.target.value) / 100 })} />
                </label>
                <label className="compose-reframe-row">
                  <span>Zoom</span>
                  <input type="range" min={100} max={220} value={Math.round(cur.zoom * 100)} onChange={(e) => setOffset({ zoom: Number(e.target.value) / 100 })} />
                </label>
              </div>
            );
          })()}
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
          {canAddPhoto && (
            <button type="button" className="control-primary mt-4 w-full" onClick={() => fileInput.current?.click()}>
              <ImagePlus size={17} /> Import photo
            </button>
          )}
          {importError && <p className="mt-2 text-sm" role="alert">Couldn’t open this photo.</p>}
          {!!candidates.length && canAddPhoto && (
            <div className="editor-pick-grid" aria-label="From your roll">
              {candidates.map((photo, i) => (
                <button type="button" key={photo.id} aria-label={`Add ${photo.caption || `photo ${i + 1}`}`} onClick={() => {
                  setSaved(false);
                  onAddPhoto(photo.id);
                  if (missingCount <= 1) setSheet(undefined);
                }}>
                  <img src={photo.originalDataUrl} alt="" loading="lazy" />
                </button>
              ))}
            </div>
          )}
        </GlassSheet>
      )}
    </main>
  );
}
