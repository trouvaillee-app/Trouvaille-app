import type { CameraFramePreset, TemplateCategory } from "@/types";
import { CAMERA_FRAME_PRESETS, getFramePreviewImages } from "@/lib/framePresets";
import { RECIPE_SAMPLE_IMAGE } from "@/lib/samplePhotos";

export function CameraFrameCards({
  selected,
  category = "all",
  onSelect,
}: {
  selected?: CameraFramePreset;
  category?: TemplateCategory;
  onSelect: (preset?: CameraFramePreset) => void;
}) {
  const visible = category === "all"
    ? CAMERA_FRAME_PRESETS
    : CAMERA_FRAME_PRESETS.filter((item) => item.category === category);

  return (
    <div className="camera-frame-cards" role="group" aria-label="Frame presets">
      {category === "all" && (
        <button type="button" aria-pressed={!selected} onClick={() => onSelect()}>
          <span className="camera-frame-card-art" data-preset="original" aria-hidden="true">
            <img src={RECIPE_SAMPLE_IMAGE} alt="" />
          </span>
          <span>Original</span>
        </button>
      )}
      {visible.map(({ id, name, title, count }) => (
        <button key={id} type="button" aria-pressed={selected === id} onClick={() => onSelect(id)}>
          <span className="camera-frame-card-art" data-preset={id} aria-hidden="true">
            {(id === "journal" || id === "folio" || id === "proof" || id === "monograph"
              || id === "exhibition" || id === "poetry-strip" || id === "stanza"
              || id === "triptych-grid" || id === "monolith") && <span>{title || name}</span>}
            {getFramePreviewImages(id, count).map((src, idx) => <img key={`${id}-${idx}-${src}`} src={src} alt="" />)}
            {(id === "cinema" || id === "interlude" || id === "triptych-press" || id === "polaroid-float" || id === "contact-strip") && <span>{title || name}</span>}
          </span>
          <span>{name}</span>
          <small>{count} {count === 1 ? "photo" : "photos"}</small>
        </button>
      ))}
    </div>
  );
}
