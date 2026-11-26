import type { CameraFrameSpec } from "@/lib/framePresets";
import type { FilmStockSpec, RollPhotoItem } from "@/types";

/**
 * Live diegetic template frame overlay rendered directly inside the camera viewfinder
 * so selecting any Template immediately shows its real photographic border, gate,
 * rebate markings, or multi-shot slot preview in the camera.
 */
export function LiveTemplateOverlay({
  preset,
  stock,
  capturedSlots,
  frameNumber,
}: {
  preset: CameraFrameSpec;
  stock: FilmStockSpec;
  capturedSlots: RollPhotoItem[];
  frameNumber: number;
}) {
  const id = preset.id;

  if (id === "viewfinder") {
    return (
      <div className="live-tpl live-tpl-viewfinder" aria-hidden="true">
        <span className="live-tpl-vf-box">
          <span className="live-tpl-vf-reticle" />
        </span>
      </div>
    );
  }

  if (id === "medium-67") {
    return (
      <div className="live-tpl live-tpl-medium67" aria-hidden="true">
        <div className="live-tpl-rebate-top">
          <span>TROUVAILLE {stock.name.toUpperCase()} {stock.iso}</span>
          <span>{String(frameNumber).padStart(2, "0")}</span>
          <span>120 · 6×7</span>
        </div>
        <div className="live-tpl-rebate-bot">
          <span>ISO {stock.iso} · 1/125 · f/2.8</span>
        </div>
      </div>
    );
  }

  if (id === "super-8") {
    return (
      <div className="live-tpl live-tpl-super8" aria-hidden="true">
        <span className="live-tpl-sprocket" />
      </div>
    );
  }

  if (id === "instant-paper" || id === "polaroid-float" || id === "square-print") {
    return (
      <div className={`live-tpl live-tpl-print ${id === "square-print" ? "is-square" : "is-instant"}`} aria-hidden="true">
        <span className="live-tpl-print-caption">{stock.name} {stock.iso}</span>
      </div>
    );
  }

  if (id === "glass-mount") {
    return <div className="live-tpl live-tpl-glass" aria-hidden="true" />;
  }

  if (id === "cinema" || id === "triptych-press" || id === "letterbox") {
    return (
      <div className="live-tpl live-tpl-cinema" aria-hidden="true">
        <span className="live-tpl-cinema-tag">2.39:1</span>
      </div>
    );
  }

  if (id === "gate" || id === "contact-strip") {
    return (
      <div className="live-tpl live-tpl-gate" aria-hidden="true">
        <span className="live-tpl-gate-num">{String(frameNumber).padStart(2, "0")}</span>
      </div>
    );
  }

  // Multi-frame templates (Half Frame, Stanza, Triptych, Specimen, Lookbook, Sequence, etc.)
  if (preset.count > 1) {
    return (
      <div className="live-tpl live-tpl-multi" aria-hidden="true">
        <div className="live-tpl-slot-pill liquid-glass">
          <span>{preset.name}</span>
          <strong>{capturedSlots.length + 1}/{preset.count}</strong>
        </div>
        {id === "half-frame" && capturedSlots[0] && (
          <img className="live-tpl-half-prev" src={capturedSlots[0].originalDataUrl} alt="" />
        )}
      </div>
    );
  }

  return null;
}
