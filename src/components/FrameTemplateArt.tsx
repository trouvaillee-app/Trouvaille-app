import type { CSSProperties } from "react";
import type { CameraFrameSpec } from "@/lib/framePresets";
import { getPosterRatio, PAPER_SWATCHES } from "@/lib/framePresets";
import type { TemplatePaperTone } from "@/types";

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
  paperTone = preset.defaultTone,
  title = preset.title,
  subtitle = preset.subtitle,
}: {
  preset: CameraFrameSpec;
  images: readonly string[];
  className?: string;
  paperTone?: TemplatePaperTone;
  title?: string;
  subtitle?: string;
}) {
  const aspectRatio = getPosterRatio(preset.aspect);
  const captionAt = preset.captionAt;
  const paper = preset.supportsPaper ? PAPER_SWATCHES.find(({ id }) => id === paperTone) : undefined;

  return (
    <span
      className={`tpl-art ${className}`.trim()}
      data-preset={preset.id}
      data-aspect={preset.aspect}
      style={{
        aspectRatio: String(aspectRatio),
        "--tpl-ratio": aspectRatio,
        background: paper?.hex ?? getBackdropStyle(preset),
        color: paper ? (paperTone === "obsidian" ? "#f4efe6" : "#26231d") : undefined,
      } as CSSProperties}
      aria-hidden="true"
    >
      {preset.id === "contact-strip" && <span className="tpl-art-strip" />}
      {(preset.id === "sprocket-135" || preset.id === "over-sprocket" || preset.id === "half-sprocket" || preset.id === "cinema-5" || preset.id === "contact-sheet") && (
        <span className="tpl-art-sprocket-35" />
      )}
      {preset.id === "slide-mount" && <span className="tpl-art-slide-mount" />}
      {preset.id === "instax-mini" && <span className="tpl-art-instax-card" />}
      {preset.id === "darkroom-carrier" && <span className="tpl-art-darkroom" />}
      {preset.id === "contact-6" && <span className="tpl-art-darkroom" style={{ inset: "11% 6.75% auto", height: "1px", border: 0, background: "rgba(38,33,27,0.16)" }} />}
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

      {captionAt !== undefined && (
        <span className="tpl-art-caption" style={{ top: `${captionAt * 100}%` }}>
          {title && <strong>{title}</strong>}
          {subtitle && <small>{subtitle}</small>}
        </span>
      )}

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
      {preset.id === "photobooth-4" && <span className="tpl-art-photobooth-date">′26.11</span>}
      {preset.id === "contact-sheet" && <span className="tpl-art-contact-mark" />}
    </span>
  );
}
