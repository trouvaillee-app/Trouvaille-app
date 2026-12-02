import { Check } from "lucide-react";
import type { CameraFramePreset, TemplateCategory } from "@/types";
import { CAMERA_FRAME_PRESETS } from "@/lib/framePresets";
import { RealTemplatePreview } from "./RealTemplatePreview";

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
      {visible.map((preset) => {
        const active = selected === preset.id;
        return (
          <button
            key={preset.id}
            type="button"
            aria-pressed={active}
            aria-label={`${preset.name}, ${preset.count} ${preset.count === 1 ? "photo" : "photos"}, ${preset.aspect}`}
            onClick={() => onSelect(preset.id)}
          >
            <span className="camera-frame-card-stage" aria-hidden="true">
              <RealTemplatePreview
                preset={preset}
                className="camera-frame-card-art"
              />
              {active && (
                <span className="camera-frame-card-check">
                  <Check size={11} strokeWidth={2.8} />
                </span>
              )}
            </span>
            <span className="camera-frame-card-meta">
              <span className="camera-frame-card-name">{preset.name}</span>
              <small className="camera-frame-card-sub">
                {preset.count}× · {preset.aspect}
              </small>
            </span>
          </button>
        );
      })}
    </div>
  );
}
