import { isDarkPaper, type CameraFrameSpec } from "@/lib/framePresets";
import type { FilmStockSpec, RollPhotoItem } from "@/types";

/**
 * Live diegetic template overlay rendered transparently inside the camera viewfinder.
 * Driven by the exact `preset.slots` coordinates so live viewfinder framing matches
 * both thumbnail previews and final composed prints 1-to-1.
 */
export function LiveTemplateOverlay({
  preset,
  stock,
  capturedSlots,
  frameNumber,
}: {
  preset: CameraFrameSpec;
  stock: FilmStockSpec;
  capturedSlots: readonly (RollPhotoItem | undefined)[];
  frameNumber: number;
}) {
  const id = preset.id;
  const firstEmpty = capturedSlots.findIndex((item) => !item);
  const activeIndex = firstEmpty >= 0
    ? firstEmpty
    : Math.min(capturedSlots.length, Math.max(0, preset.slots.length - 1));
  const darkPaper =
    isDarkPaper(preset.defaultTone)
    || id === "polaroid-float"
    || id === "polaroid-script"
    || id === "polaroid-aura"
    || id === "cinephile"
    || id === "cinema-rail"
    || id === "cinema-poster"
    || id === "cinema-review"
    || id === "cinema-cutout"
    || id === "film-diary"
    || id === "polaroid-pinboard"
    || id === "film-top-sprocket"
    || id === "editorial-poster"
    || id === "editorial-scale"
    || id === "calendar-recap"
    || id === "glass-mount"
    || id === "slide-mount"
    || id === "darkroom-carrier"
    || id === "cinema-5"
    || id === "contact-register";

  return (
    <div className="live-tpl" data-preset={id} data-tone={darkPaper ? "dark" : "light"} aria-hidden="true">
      {preset.slots.map((slot, index) => {
        const radius = slot.radius ? `${Math.round(slot.radius * 100)}%` : undefined;
        const style = {
          left: `${slot.x * 100}%`,
          top: `${slot.y * 100}%`,
          width: `${slot.w * 100}%`,
          height: `${slot.h * 100}%`,
          borderRadius: radius,
        };

        const captured = capturedSlots[index];
        if (captured) {
          return (
            <img
              key={`${id}-live-${index}`}
              className="live-tpl-captured-slot"
              src={captured.previewDataUrl ?? captured.originalDataUrl}
              alt=""
              style={style}
            />
          );
        }

        if (index === activeIndex) {
          return (
            <div
              key={`${id}-live-${index}`}
              className="live-tpl-active-slot"
              style={style}
            >
              {id === "viewfinder" && (
                <span className="live-tpl-vf-box">
                  <span className="live-tpl-vf-reticle" />
                </span>
              )}
              {(id === "cinema" || id === "letterbox") && <span className="live-tpl-cinema-tag">2.39:1</span>}
            </div>
          );
        }

        return (
          <div key={`${id}-live-${index}`} className="live-tpl-pending-slot" style={style}>
            <span>{String(index + 1).padStart(2, "0")}</span>
          </div>
        );
      })}

      {id === "medium-67" && (
        <>
          <div className="live-tpl-rebate-top">
            <span>TROUVAILLE {stock.name.toUpperCase()} {stock.iso}</span>
            <span>{String(frameNumber).padStart(2, "0")}</span>
            <span>120 · 6×7</span>
          </div>
          <div className="live-tpl-rebate-bot">
            <span>ISO {stock.iso} · 1/125 · f/2.8</span>
          </div>
        </>
      )}

      {(id === "super-8" || id === "sprocket-135" || id === "over-sprocket" || id === "half-sprocket" || id === "cinema-5") && (
        <span className="live-tpl-sprocket" />
      )}

      {(id === "sprocket-135" || id === "over-sprocket" || id === "square-120" || id === "darkroom-carrier") && (
        <>
          <div className="live-tpl-rebate-top">
            <span>TROUVAILLE {stock.name.toUpperCase()} {stock.iso}</span>
            <span>{String(frameNumber).padStart(2, "0")}</span>
            <span>{id === "square-120" ? "120 · 6×6" : "35MM ·DX"}</span>
          </div>
          <div className="live-tpl-rebate-bot">
            <span>{id === "over-sprocket" ? "OVER-SPROCKET GATE" : "ANALOG GATE"}</span>
          </div>
        </>
      )}

      {id === "slide-mount" && (
        <div className="live-tpl-rebate-top">
          <span>EKTACHROME MOUNT</span>
          <span>{String(frameNumber).padStart(2, "0")}</span>
          <span>50×50</span>
        </div>
      )}

      {id === "instax-mini" && (
        <div className="live-tpl-lookbook-copy">
          <strong>{stock.name}</strong>
          <span>INSTANT FILM</span>
        </div>
      )}

      {id === "chroniques" && (
        <div className="live-tpl-press-band">
          <span>CHRONIQUES PHOTOGRAPHIQUES</span>
        </div>
      )}

      {(id === "specimen" || id === "binder-9") && (
        <>
          <span className="live-tpl-binder-holes">
            <i />
            <i />
            <i />
          </span>
          {id === "specimen" && (
            <span className="live-tpl-paper-tag" style={{ left: "7.8%", top: "4.4%" }}>ARCHIVE SPECIMEN</span>
          )}
        </>
      )}

      {id === "cinema-rail" && <span className="live-tpl-cinema-rail" />}
      {id === "spiral-journal" && <span className="live-tpl-spiral-wire" />}

      {id === "lookbook" && (
        <div className="live-tpl-lookbook-copy">
          <strong>{stock.name} {stock.iso}</strong>
          <span>EDITORIAL ISSUE</span>
        </div>
      )}

      {id === "triptych-press" && (
        <div className="live-tpl-press-band">
          <span>A TROUVAILLE PRINT</span>
        </div>
      )}

      {id === "interlude" && (
        <div className="live-tpl-interlude-rule">
          <i />
          <span>NO. {String(frameNumber).padStart(2, "0")}</span>
        </div>
      )}

      {id === "monograph" && <span className="live-tpl-monograph-rule" />}

      {(id === "stanza" || id === "diptych-notes") && (
        <>
          <span className="live-tpl-stanza-num" style={{ top: "29%" }}>(1)</span>
          <span className="live-tpl-stanza-num" style={{ top: "65%" }}>(2)</span>
        </>
      )}

      {id === "contact-strip" && (
        <div className="live-tpl-sprockets-strip">
          {[0, 1, 2, 3].map((row) => (
            <span key={row} className="live-tpl-strip-num" style={{ top: `${4.1 + row * 23.05}%` }}>
              {row + 1}A
            </span>
          ))}
        </div>
      )}

      {id === "sequence" && preset.slots.map((slot, idx) => (
        <span
          key={`seq-${idx}`}
          className="live-tpl-seq-num"
          style={{
            top: `${(slot.y + slot.h - 0.015) * 100}%`,
            left: idx % 2 ? "89%" : undefined,
            right: idx % 2 ? undefined : "89%",
          }}
        >
          {String(idx + 1).padStart(2, "0")}
        </span>
      ))}

      {preset.count > 1 && (
        <div className="live-tpl-slot-pill liquid-glass">
          <span>{preset.name}</span>
          <strong>{activeIndex + 1}/{preset.count}</strong>
        </div>
      )}
    </div>
  );
}
