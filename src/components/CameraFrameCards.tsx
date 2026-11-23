import type { CameraFramePreset, TemplateCategory } from "@/types";
import { CAMERA_FRAME_PRESETS, getFramePreviewImages } from "@/lib/framePresets";
import { FrameTemplateArt } from "./FrameTemplateArt";

export function CameraFrameCards({
  selected,
  category = "all",
  onSelect,
}: {
  selected?: CameraFramePreset;
  category?: TemplateCategory;
  onSelect: (preset: CameraFramePreset) => void;
}) {
  const visible = category === "all"
    ? CAMERA_FRAME_PRESETS
    : CAMERA_FRAME_PRESETS.filter((item) => item.category === category);

  return (
    <div className="camera-frame-cards" role="group" aria-label="Frame presets">
      {visible.map((preset) => (
        <button key={preset.id} type="button" aria-pressed={selected === preset.id} onClick={() => onSelect(preset.id)}>
          <span className="camera-frame-card-stage" aria-hidden="true">
            <FrameTemplateArt
              preset={preset}
              images={getFramePreviewImages(preset.id, preset.count)}
              className="camera-frame-card-art"
            />
          </span>
          <span>{preset.name}</span>
          <small>{preset.count} {preset.count === 1 ? "photo" : "photos"}</small>
        </button>
      ))}
    </div>
  );
}
