import { useMemo, useState } from "react";
import { ArrowUpRight, Camera, Images, Sparkles } from "lucide-react";
import type {
  CameraFramePreset,
  FilmStockId,
  RollPhotoItem,
  TemplateCategory,
  TemplatePaperTone,
} from "@/types";
import { CAMERA_FRAME_PRESETS, getFramePreviewImages, PAPER_SWATCHES, type CameraFrameSpec } from "@/lib/framePresets";
import { FILM_STOCKS } from "@/lib/filmStocks";
import { triggerSelectionHaptic } from "@/lib/haptics";
import { GlassSheet } from "./GlassSheet";

const CATEGORIES: { id: TemplateCategory; label: string; thumb: string }[] = [
  { id: "all", label: "Curated", thumb: "/studio-roll/hill-village.jpg" },
  { id: "cinema", label: "Cinema Stills", thumb: "/studio-roll/last-train.jpg" },
  { id: "editorial", label: "Editorial Prints", thumb: "/studio-roll/blood-orange.jpg" },
  { id: "strip", label: "Film Strips", thumb: "/studio-roll/rain-bus.jpg" },
  { id: "archive", label: "Darkroom Archive", thumb: "/studio-roll/concrete-passage.jpg" },
];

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
  onUseTemplate,
  onShootWithFrame,
}: {
  rollPhotos: RollPhotoItem[];
  dark: boolean;
  onUseTemplate: (options: TemplateLaunchOptions) => void;
  onShootWithFrame: (preset: CameraFramePreset) => void;
}) {
  const [category, setCategory] = useState<TemplateCategory>("all");
  const [previewMine, setPreviewMine] = useState(false);
  const [selected, setSelected] = useState<CameraFrameSpec>();
  const [selectedPhotoIds, setSelectedPhotoIds] = useState<string[]>();
  const [customTitle, setCustomTitle] = useState("");
  const [customSubtitle, setCustomSubtitle] = useState("");
  const [paperTone, setPaperTone] = useState<TemplatePaperTone>("ivory");
  const [stockOverride, setStockOverride] = useState<FilmStockId>();
  const glass = dark ? "liquid-glass" : "liquid-glass-light";
  const hasRoll = rollPhotos.length > 0;

  const visibleTemplates = useMemo(
    () => (category === "all"
      ? CAMERA_FRAME_PRESETS
      : CAMERA_FRAME_PRESETS.filter((item) => item.category === category)),
    [category],
  );

  const openTemplate = (item: CameraFrameSpec, photos?: RollPhotoItem[]) => {
    setSelected(item);
    setSelectedPhotoIds(photos?.map((photo) => photo.id));
    setCustomTitle(item.title);
    setCustomSubtitle(item.subtitle);
    setPaperTone(item.defaultTone);
    setStockOverride(undefined);
    void triggerSelectionHaptic();
  };

  return (
    <main className="templates-screen cosmos-gallery" data-appearance={dark ? "dark" : "light"}>
      <header className="cosmos-header">
        <div>
          <h1 className="templates-title">Gallery</h1>
          <span className="cosmos-count">{visibleTemplates.length} editions</span>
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

      <div className="cosmos-pill-bar" role="group" aria-label="Curated collections">
        {CATEGORIES.map(({ id, label, thumb }) => (
          <button
            key={id}
            type="button"
            className={`${glass} cosmos-pill`}
            aria-pressed={category === id}
            onClick={() => {
              setCategory(id);
              void triggerSelectionHaptic();
            }}
          >
            <img src={thumb} alt="" aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      <section className="cosmos-masonry" aria-label="Museum template collection">
        {visibleTemplates.map((item, cardIndex) => {
          const photos = previewMine && hasRoll
            ? Array.from({ length: Math.min(item.count, rollPhotos.length) }, (_, index) => rollPhotos[(cardIndex + index) % rollPhotos.length])
            : undefined;
          const images = photos?.map((photo) => photo.originalDataUrl) ?? getFramePreviewImages(item.id, item.count);
          return (
            <button
              key={item.id}
              type="button"
              className="cosmos-tile"
              onClick={() => openTemplate(item, photos)}
            >
              <span
                className="camera-frame-card-art cosmos-tile-art"
                data-preset={item.id}
                data-aspect={item.aspect}
                aria-hidden="true"
              >
                {(item.id === "journal" || item.id === "folio" || item.id === "proof" || item.id === "monograph"
                  || item.id === "exhibition" || item.id === "poetry-strip" || item.id === "stanza"
                  || item.id === "triptych-grid" || item.id === "monolith") && (
                  <span>{item.title || item.name}</span>
                )}
                {images.map((src, idx) => (
                  <img key={`${item.id}-${idx}-${src.slice(-24)}`} src={src} alt="" loading="lazy" />
                ))}
                {(item.id === "cinema" || item.id === "interlude" || item.id === "triptych-press" || item.id === "polaroid-float" || item.id === "contact-strip") && (
                  <span>{item.title || item.name}</span>
                )}
              </span>
              <span className="cosmos-tile-caption">
                <strong>{item.name}</strong>
                <small>{item.count} {item.count === 1 ? "frame" : "frames"} · {item.aspect}</small>
              </span>
            </button>
          );
        })}
      </section>

      {selected && (
        <GlassSheet title={selected.name} appearance={dark ? "dark" : "light"} onClose={() => setSelected(undefined)}>
          <p className="editor-note mt-2">{selected.description}</p>
          <div className="grid gap-2 pt-3">
            <div className="editor-field">
              <label htmlFor="template-custom-title">Title</label>
              <input
                id="template-custom-title"
                value={customTitle}
                placeholder="Custom title"
                maxLength={48}
                onChange={(event) => setCustomTitle(event.target.value)}
              />
            </div>
            <div className="editor-field">
              <label htmlFor="template-custom-subtitle">Caption</label>
              <input
                id="template-custom-subtitle"
                value={customSubtitle}
                placeholder="Optional caption or date"
                maxLength={56}
                onChange={(event) => setCustomSubtitle(event.target.value)}
              />
            </div>
            <div className="pt-1">
              <p className="editor-note">Canvas paper</p>
              <div className="compose-paper-swatches" role="group" aria-label="Paper tone">
                {PAPER_SWATCHES.map((swatch) => (
                  <button
                    key={swatch.id}
                    type="button"
                    aria-pressed={paperTone === swatch.id}
                    onClick={() => { setPaperTone(swatch.id); void triggerSelectionHaptic(); }}
                  >
                    <span className="compose-paper-dot" style={{ background: swatch.hex }} aria-hidden="true" />
                    {swatch.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="pt-1 min-w-0">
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

          <div className="grid gap-2 mt-4">
            {hasRoll && (
              <button
                type="button"
                className="control-primary w-full"
                onClick={() => {
                  const target = selected;
                  setSelected(undefined);
                  onUseTemplate({
                    preset: target.id,
                    title: customTitle,
                    subtitle: customSubtitle,
                    paperTone,
                    stockOverride,
                    useSamples: false,
                    photoIds: selectedPhotoIds,
                  });
                }}
              >
                <Sparkles size={16} aria-hidden="true" /> Use with your Roll
              </button>
            )}
            <button
              type="button"
              className={hasRoll ? "control-quiet w-full" : "control-primary w-full"}
              onClick={() => {
                const target = selected;
                setSelected(undefined);
                onUseTemplate({
                  preset: target.id,
                  title: customTitle,
                  subtitle: customSubtitle,
                  paperTone,
                  stockOverride,
                  useSamples: true,
                });
              }}
            >
              <ArrowUpRight size={16} aria-hidden="true" /> Customize with Studio Samples
            </button>
            <button
              type="button"
              className="control-quiet w-full"
              onClick={() => {
                const target = selected;
                setSelected(undefined);
                onShootWithFrame(target.id);
              }}
            >
              <Camera size={16} aria-hidden="true" /> Shoot live in this frame
            </button>
          </div>
        </GlassSheet>
      )}
    </main>
  );
}
