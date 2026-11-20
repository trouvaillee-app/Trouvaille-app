import { useMemo, useState } from "react";
import { ArrowUpRight, Camera, Images, Sparkles } from "lucide-react";
import type {
  CameraFramePreset,
  FilmStockId,
  RollPhotoItem,
  TemplateCategory,
  TemplatePaperTone,
} from "@/types";
import { CAMERA_FRAME_PRESETS, getFramePreviewImages, type CameraFrameSpec } from "@/lib/framePresets";
import { triggerSelectionHaptic } from "@/lib/haptics";
import { GlassSheet } from "./GlassSheet";

const CATEGORIES: { id: TemplateCategory; label: string; thumb: string }[] = [
  { id: "all", label: "Curated", thumb: "/studio-roll/hill-village.jpg" },
  { id: "cinema", label: "Cinema Stills", thumb: "/studio-roll/last-train.jpg" },
  { id: "editorial", label: "Editorial Prints", thumb: "/studio-roll/blood-orange.jpg" },
  { id: "strip", label: "Film Strips", thumb: "/studio-roll/rain-bus.jpg" },
  { id: "archive", label: "Darkroom Archive", thumb: "/studio-roll/concrete-passage.jpg" },
];

const QUICK_LOOKS: { id?: FilmStockId; label: string }[] = [
  { id: undefined, label: "Keep photo look" },
  { id: "koda-200", label: "Solstice 200" },
  { id: "velvet-500", label: "Velvet 500" },
  { id: "chrome-400", label: "Solitude 400" },
  { id: "linen-160", label: "Linen 160" },
  { id: "halide-1600", label: "Nocturne 1600" },
];

export interface TemplateLaunchOptions {
  preset: CameraFramePreset;
  title: string;
  subtitle: string;
  paperTone: TemplatePaperTone;
  stockOverride?: FilmStockId;
  useSamples: boolean;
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

  const getCardImages = (item: CameraFrameSpec, cardIndex: number) => {
    if (previewMine && hasRoll) {
      return Array.from({ length: item.count }, (_, slotIdx) => {
        const photo = rollPhotos[(cardIndex + slotIdx) % rollPhotos.length];
        return photo.originalDataUrl;
      });
    }
    return getFramePreviewImages(item.id, item.count);
  };

  const openTemplate = (item: CameraFrameSpec) => {
    setSelected(item);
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
        {visibleTemplates.map((item, cardIndex) => (
          <button
            key={item.id}
            type="button"
            className="cosmos-tile"
            onClick={() => openTemplate(item)}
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
              {getCardImages(item, cardIndex).map((src, idx) => (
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
        ))}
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
            <div className="editor-selects">
              <label>
                Paper
                <select
                  value={paperTone}
                  onChange={(event) => setPaperTone(event.target.value as TemplatePaperTone)}
                >
                  <option value="white">Gallery White</option>
                  <option value="ivory">Warm Ivory</option>
                  <option value="sage">Archival Sage</option>
                  <option value="obsidian">Obsidian Dark</option>
                </select>
              </label>
              <label>
                Film Look
                <select
                  value={stockOverride ?? ""}
                  onChange={(event) => setStockOverride((event.target.value || undefined) as FilmStockId | undefined)}
                >
                  {QUICK_LOOKS.map((look) => (
                    <option key={look.label} value={look.id ?? ""}>{look.label}</option>
                  ))}
                </select>
              </label>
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
