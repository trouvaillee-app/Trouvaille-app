import { useMemo, useState } from "react";
import { ArrowUpRight, Camera, Images } from "lucide-react";
import type {
  CameraFramePreset,
  FilmStockId,
  RollPhotoItem,
  TemplateCategory,
  TemplatePaperTone,
} from "@/types";
import {
  getDefaultTextFields,
  getTemplatesForCategory,
  isDarkPaper,
  PAPER_SWATCHES,
  TEMPLATE_CATEGORIES,
  type CameraFrameSpec,
} from "@/lib/framePresets";
import { FILM_STOCKS } from "@/lib/filmStocks";
import { isFramePro } from "@/lib/proCatalog";
import { triggerSelectionHaptic } from "@/lib/haptics";
import { GlassSheet } from "./GlassSheet";
import { RealTemplatePreview } from "./RealTemplatePreview";

const CATEGORIES = TEMPLATE_CATEGORIES;

export interface TemplateLaunchOptions {
  preset: CameraFramePreset;
  title: string;
  subtitle: string;
  paperTone: TemplatePaperTone;
  stockOverride?: FilmStockId;
  useSamples: boolean;
  photoIds?: string[];
}

export function TemplatesScreen({
  rollPhotos,
  dark,
  hasPro = true,
  onUseTemplate,
  onShootWithFrame,
}: {
  rollPhotos: RollPhotoItem[];
  dark: boolean;
  hasPro?: boolean;
  onUseTemplate: (options: TemplateLaunchOptions) => void;
  onShootWithFrame: (preset: CameraFramePreset) => void;
}) {
  const [category, setCategory] = useState<TemplateCategory>("picks");
  const [previewMine, setPreviewMine] = useState(false);
  const [selected, setSelected] = useState<CameraFrameSpec>();
  const [textDrawerOpen, setTextDrawerOpen] = useState(false);
  const [selectedPhotos, setSelectedPhotos] = useState<RollPhotoItem[]>();
  const [customTitle, setCustomTitle] = useState("");
  const [customSubtitle, setCustomSubtitle] = useState("");
  const [paperTone, setPaperTone] = useState<TemplatePaperTone>("ivory");
  const [stockOverride, setStockOverride] = useState<FilmStockId>();
  const glass = dark ? "liquid-glass" : "liquid-glass-light";
  const hasRoll = rollPhotos.length > 0;

  const visibleTemplates = useMemo(
    () => getTemplatesForCategory(category),
    [category],
  );

  const openTemplate = (item: CameraFrameSpec, photos?: RollPhotoItem[]) => {
    const defaults = getDefaultTextFields(item.id);
    setSelected(item);
    setTextDrawerOpen(false);
    setSelectedPhotos(photos);
    setCustomTitle(defaults.title);
    setCustomSubtitle(defaults.subtitle);
    setPaperTone(item.defaultTone);
    setStockOverride(undefined);
    void triggerSelectionHaptic();
  };

  const launchTemplate = (preset: CameraFramePreset, useSamples: boolean) => {
    setSelected(undefined);
    onUseTemplate({
      preset,
      title: customTitle,
      subtitle: customSubtitle,
      paperTone,
      stockOverride,
      useSamples,
      photoIds: useSamples ? undefined : selectedPhotos?.map((photo) => photo.id),
    });
  };

  const detailDefaults = useMemo(
    () => (selected ? getDefaultTextFields(selected.id) : undefined),
    [selected],
  );
  const isDetailCustomized = Boolean(
    selected
    && detailDefaults
    && (
      Boolean(selectedPhotos?.length)
      || paperTone !== selected.defaultTone
      || Boolean(stockOverride)
      || customTitle.trim() !== detailDefaults.title.trim()
      || customSubtitle.trim() !== detailDefaults.subtitle.trim()
    ),
  );

  return (
    <main className="templates-screen cosmos-gallery" data-appearance={dark ? "dark" : "light"}>
      <header className="cosmos-header">
        <div>
          <h1 className="templates-title">Gallery</h1>
        </div>
        {hasRoll && (
          <button
            type="button"
            className={`${glass} liquid-pill cosmos-mine-toggle`}
            aria-pressed={previewMine}
            onClick={() => {
              setPreviewMine((current) => !current);
              void triggerSelectionHaptic();
            }}
          >
            <Images size={14} strokeWidth={1.75} aria-hidden="true" /> My photos
          </button>
        )}
      </header>

      <div className="cosmos-pill-bar" role="group" aria-label="Template collections">
        {CATEGORIES.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            className={category === id ? `${glass} cosmos-pill` : "cosmos-pill"}
            aria-pressed={category === id}
            onClick={() => {
              setCategory(id);
              void triggerSelectionHaptic();
            }}
          >
            {label}
          </button>
        ))}
      </div>

      <section className="cosmos-grid" aria-label="Templates">
        {visibleTemplates.map((item, cardIndex) => {
          const maxPick = item.maxPhotos ?? item.count;
          const photos = previewMine && hasRoll
            ? Array.from({ length: Math.min(maxPick, rollPhotos.length) }, (_, index) => rollPhotos[(cardIndex + index) % rollPhotos.length])
            : undefined;
          const isEditing = selected?.id === item.id;
          const frameLabel = item.maxPhotos && item.maxPhotos > item.count
            ? `1–${item.maxPhotos} frames`
            : `${item.count} ${item.count === 1 ? "frame" : "frames"}`;
          return (
            <button
              key={item.id}
              type="button"
              className="cosmos-tile"
              data-featured={item.id === "sprocket-135" || undefined}
              onClick={() => openTemplate(item, photos)}
            >
              <span className="cosmos-tile-mount">
                <RealTemplatePreview
                  preset={item}
                  photos={photos}
                  paperTone={isEditing ? paperTone : item.defaultTone}
                  title={isEditing ? customTitle : undefined}
                  subtitle={isEditing ? customSubtitle : undefined}
                  stockOverride={isEditing ? stockOverride : undefined}
                  useCustomRender={Boolean(photos?.length) || (isEditing && isDetailCustomized)}
                  className="cosmos-tile-art"
                />
              </span>
              <span className="cosmos-tile-caption">
                <strong>
                  {item.name}
                  {!hasPro && isFramePro(item.id) && <span className="pro-badge-pill">PRO</span>}
                </strong>
                <small>{frameLabel} · {item.aspect}</small>
              </span>
            </button>
          );
        })}
      </section>

      {selected && (
        <GlassSheet
          title={selected.name}
          className="template-detail-sheet"
          appearance={dark ? "dark" : "light"}
          onClose={() => setSelected(undefined)}
          footer={
            <div className="template-detail-actions">
              <button
                type="button"
                className="control-primary w-full"
                onClick={() => launchTemplate(selected.id, !hasRoll)}
              >
                {hasRoll ? <Images size={16} aria-hidden="true" /> : <ArrowUpRight size={15} aria-hidden="true" />}
                {hasRoll ? "Use Roll photos" : "Try with samples"}
              </button>
              <div className="template-detail-ghost-row">
                {hasRoll && (
                  <>
                    <button
                      type="button"
                      className="template-detail-ghost"
                      onClick={() => launchTemplate(selected.id, true)}
                    >
                      <ArrowUpRight size={13} aria-hidden="true" /> Try with samples
                    </button>
                    <span aria-hidden="true">·</span>
                  </>
                )}
                <button
                  type="button"
                  className="template-detail-ghost"
                  onClick={() => {
                    setSelected(undefined);
                    onShootWithFrame(selected.id);
                  }}
                >
                  <Camera size={13} aria-hidden="true" /> Shoot in frame
                </button>
              </div>
            </div>
          }
        >
          <div className="template-detail-showcase">
            <RealTemplatePreview
              preset={selected}
              photos={selectedPhotos}
              paperTone={paperTone}
              title={customTitle}
              subtitle={customSubtitle}
              stockOverride={stockOverride}
              useCustomRender={isDetailCustomized}
              className="template-detail-art"
            />
            <small className="template-detail-meta">
              {selected.maxPhotos && selected.maxPhotos > selected.count
                ? `1–${selected.maxPhotos} frames`
                : `${selected.count} ${selected.count === 1 ? "frame" : "frames"}`}
              {" · "}
              {selected.aspect}
            </small>
            <p className="template-detail-desc">{selected.description}</p>
            <button
              type="button"
              className="template-detail-disclosure"
              aria-expanded={textDrawerOpen}
              onClick={() => {
                setTextDrawerOpen((open) => !open);
                void triggerSelectionHaptic();
              }}
            >
              {textDrawerOpen ? "Hide title & caption" : "+ Add title & caption"}
            </button>

            {textDrawerOpen && (
              <div className="template-detail-text-drawer">
                <label className="sr-only" htmlFor="template-custom-title">Title</label>
                <input
                  id="template-custom-title"
                  className="template-detail-line-input"
                  value={customTitle}
                  placeholder="Custom title (optional)"
                  maxLength={48}
                  onChange={(event) => setCustomTitle(event.target.value)}
                />
                <label className="sr-only" htmlFor="template-custom-subtitle">Caption</label>
                <input
                  id="template-custom-subtitle"
                  className="template-detail-line-input"
                  value={customSubtitle}
                  placeholder="Optional caption or date"
                  maxLength={56}
                  onChange={(event) => setCustomSubtitle(event.target.value)}
                />
              </div>
            )}
          </div>

          <div className="grid min-w-0 gap-3 pt-3">
            {selected.supportsPaper && (
              <div>
                <p className="editor-note">Canvas paper</p>
                <div className="compose-paper-swatches" role="group" aria-label="Paper tone">
                  {PAPER_SWATCHES.map((swatch) => (
                    <button
                      key={swatch.id}
                      type="button"
                      aria-pressed={paperTone === swatch.id}
                      onClick={() => { setPaperTone(swatch.id); void triggerSelectionHaptic(); }}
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
            <div className="min-w-0">
              <p className="editor-note">Film look</p>
              <div className="compose-look-strip" role="group" aria-label="Film stock override">
                <button
                  type="button"
                  className="compose-look-pill"
                  aria-pressed={!stockOverride}
                  onClick={() => { setStockOverride(undefined); void triggerSelectionHaptic(); }}
                >
                  Keep photo look
                </button>
                {FILM_STOCKS.map((film) => (
                  <button
                    key={film.id}
                    type="button"
                    className="compose-look-pill"
                    aria-pressed={stockOverride === film.id}
                    onClick={() => { setStockOverride(film.id); void triggerSelectionHaptic(); }}
                  >
                    {film.name} {film.iso}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </GlassSheet>
      )}
    </main>
  );
}
