import type { CSSProperties } from "react";
import type { CameraFrameSpec } from "@/lib/framePresets";
import { getPosterRatio } from "@/lib/framePresets";

function getBackdropStyle(preset: CameraFrameSpec): string {
  if (preset.id === "glass-mount") return "radial-gradient(circle at 50% 42%, #2e3440, #14161b 82%)";
  if (preset.id === "polaroid-float") return "radial-gradient(circle at 50% 42%, #3a352f, #111215 80%)";
  if (preset.id === "viewfinder") return "radial-gradient(circle at 50% 50%, #1d211f, #0d0f0e 85%)";
  return preset.previewBg;
}

/**
 * Shared faithful preview renderer used in BOTH CameraFrameCards and TemplatesScreen,
 * driven directly by `preset.slots` so preview thumbnails match live capture and exported compositions.
 */
export function FrameTemplateArt({
  preset,
  images,
  className = "",
}: {
  preset: CameraFrameSpec;
  images: readonly string[];
  className?: string;
}) {
  const aspectRatio = getPosterRatio(preset.aspect);

  return (
    <span
      className={`tpl-art ${className}`.trim()}
      data-preset={preset.id}
      data-aspect={preset.aspect}
      style={{
        aspectRatio: String(aspectRatio),
        background: getBackdropStyle(preset),
      } as CSSProperties}
      aria-hidden="true"
    >
      {preset.id === "contact-strip" && <span className="tpl-art-strip" />}
      {preset.id === "polaroid-float" && <span className="tpl-art-polaroid" />}
      {preset.id === "glass-mount" && <span className="tpl-art-glass-slab" />}

      {preset.slots.map((slot, index) => {
        const src = images[index] ?? images[0];
        if (!src) return null;
        return (
          <img
            key={`${preset.id}-slot-${index}`}
            className="tpl-art-slot"
            src={src}
            alt=""
            loading="lazy"
            style={{
              left: `${slot.x * 100}%`,
              top: `${slot.y * 100}%`,
              width: `${slot.w * 100}%`,
              height: `${slot.h * 100}%`,
              borderRadius: slot.radius ? `${Math.max(2, Math.round(slot.radius * 120))}px` : undefined,
            }}
          />
        );
      })}

      {preset.id === "viewfinder" && (
        <span className="tpl-art-vf">
          <i />
        </span>
      )}
      {preset.id === "medium-67" && (
        <>
          <span className="tpl-art-m67-top">120 · 6×7</span>
          <span className="tpl-art-m67-bot" />
        </>
      )}
      {preset.id === "super-8" && <span className="tpl-art-sprocket" />}
      {preset.id === "specimen" && (
        <span className="tpl-art-binder">
          <i />
          <i />
          <i />
        </span>
      )}
      {preset.id === "lookbook" && (
        <span className="tpl-art-lookbook-meta">
          <strong />
          <small />
        </span>
      )}
      {preset.id === "triptych-press" && (
        <span className="tpl-art-press-band">
          <small>PRESS EDITION</small>
        </span>
      )}
      {preset.id === "monograph" && <span className="tpl-art-mono-rule" />}
      {preset.id === "monolith" && <span className="tpl-art-monolith-rule" />}
      {preset.id === "interlude" && <span className="tpl-art-interlude-rule" />}
      {preset.id === "stanza" && (
        <span className="tpl-art-stanza-idx">
          <span>(1)</span>
          <span>(2)</span>
        </span>
      )}
    </span>
  );
}
