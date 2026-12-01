import type { CSSProperties } from "react";
import type { CameraFrameSpec } from "@/lib/framePresets";
import {
  getComposedSlotRects,
  getFilmDiaryCardRect,
  getInstantCardRect,
  getPaperHex,
  getPinboardCardRects,
  getPolaroidStackFrontCard,
  getPosterRatio,
  getSonderCardRect,
  getSpecimenCardRect,
  getSwatchCardRect,
  isDarkPaper,
} from "@/lib/framePresets";
import type { PosterAspect, TemplatePaperTone } from "@/types";

function getInstantCardFill(tone: TemplatePaperTone): string {
  switch (tone) {
    case "ivory": return "#f3ede2";
    case "royal-blue": return "#16357d";
    case "sage": return "#e5ebe2";
    case "burgundy": return "#4a151b";
    case "black":
    case "obsidian": return "#141416";
    default: return "#faf9f5";
  }
}

function getBackdropStyle(preset: CameraFrameSpec, paperTone: TemplatePaperTone): string {
  const darkTone = isDarkPaper(paperTone);
  if (preset.id === "glass-mount") return "radial-gradient(circle at 50% 42%, #2e3440, #14161b 82%)";
  if (preset.id === "polaroid-aura") return "linear-gradient(180deg, #8e8177 0%, #4b505d 52%, #1d202b 100%)";
  if (preset.id === "instax-mini" || preset.id === "polaroid-script") {
    return darkTone ? "#e6e1d8" : "#151517";
  }
  if (preset.id === "polaroid-float") {
    return darkTone
      ? "radial-gradient(circle at 50% 42%, #ede8df, #d5cfc4 82%)"
      : "radial-gradient(circle at 50% 42%, #3a352f, #111215 80%)";
  }
  if (preset.id === "viewfinder") return "radial-gradient(circle at 50% 50%, #1d211f, #0d0f0e 85%)";
  if (preset.id === "cinephile" || preset.id === "cinema-rail" || preset.id === "cinema-poster" || preset.id === "cinema-review" || preset.id === "cinema-cutout") return "#0b0b0c";
  if (preset.id === "polaroid-pinboard") return "linear-gradient(160deg, #323e46 0%, #1d242a 60%, #101417 100%)";
  if (preset.id === "calendar-recap") return "linear-gradient(180deg, #3b3732 0%, #1f1d1b 100%)";
  if (preset.id === "film-top-sprocket") return "#060607";
  if (preset.supportsPaper) {
    if (paperTone === "burgundy") return "radial-gradient(circle at 50% 40%, #5c1c24, #3b1015 86%)";
    if (paperTone === "royal-blue") return "radial-gradient(circle at 50% 40%, #1e46a0, #10265c 86%)";
    return getPaperHex(paperTone);
  }
  return preset.previewBg;
}

/**
 * Shared faithful preview renderer used in CameraFrameCards, TemplatesScreen, and ComposeScreen,
 * driven directly by `getComposedSlotRects` so thumbnails match live capture and exported compositions 1-to-1.
 */
export function FrameTemplateArt({
  preset,
  images,
  className = "",
  aspect = preset.aspect,
  paperTone = preset.defaultTone,
  title = "",
  subtitle = "",
}: {
  preset: CameraFrameSpec;
  images: readonly string[];
  className?: string;
  aspect?: PosterAspect;
  paperTone?: TemplatePaperTone;
  title?: string;
  subtitle?: string;
}) {
  const aspectRatio = getPosterRatio(aspect);
  const slots = getComposedSlotRects(preset.id, aspect);
  const darkPaper = isDarkPaper(paperTone);
  const captionAt = preset.captionAt;
  const instantCard =
    preset.id === "instax-mini"
    || preset.id === "polaroid-float"
    || preset.id === "polaroid-script"
    || preset.id === "polaroid-aura"
      ? getInstantCardRect(preset.id, aspect)
      : undefined;
  const swatchCard = preset.id === "swatch-card" ? getSwatchCardRect(aspect) : undefined;
  const specimenCard = preset.id === "specimen-card" ? getSpecimenCardRect(aspect) : undefined;
  const polaroidStackFront = preset.id === "polaroid-stack" ? getPolaroidStackFrontCard(aspect) : undefined;
  const filmDiaryCard = preset.id === "film-diary" ? getFilmDiaryCardRect(aspect) : undefined;
  const pinboardCards = preset.id === "polaroid-pinboard" ? getPinboardCardRects(aspect) : undefined;
  const sonderCard = preset.id === "sonder-collage" ? getSonderCardRect(aspect) : undefined;
  const slot0 = slots[0];
  const isHorizontalFilmTrio = preset.id === "film-trio" && aspectRatio >= 0.95;

  return (
    <span
      className={`tpl-art ${className}`.trim()}
      data-preset={preset.id}
      data-aspect={aspect}
      style={{
        aspectRatio: String(aspectRatio),
        "--tpl-ratio": aspectRatio,
        background: getBackdropStyle(preset, paperTone),
        color: preset.supportsPaper ? (darkPaper ? "#f4efe6" : "#26231d") : undefined,
      } as CSSProperties}
      aria-hidden="true"
    >
      {preset.id === "contact-strip" && <span className="tpl-art-strip" />}
      {isHorizontalFilmTrio && (
        <span className="tpl-art-trio-h-band" />
      )}
      {preset.id === "sprocket-135" && slot0 && (
        <span
          className="tpl-art-film-band"
          style={{
            top: `${Math.max(0, slot0.y - 0.12 * aspectRatio) * 100}%`,
            height: `${Math.min(1, slot0.h + 0.24 * aspectRatio) * 100}%`,
          }}
        />
      )}
      {preset.id === "square-120" && slot0 && (
        <span
          className="tpl-art-rebate-120"
          style={{
            left: `${Math.max(0, slot0.x - slot0.w * 0.11) * 100}%`,
            top: `${Math.max(0, slot0.y - slot0.h * 0.12) * 100}%`,
            width: `${Math.min(1, slot0.w * 1.22) * 100}%`,
            height: `${Math.min(1, slot0.h * 1.24) * 100}%`,
          }}
        />
      )}
      {(preset.id === "over-sprocket" || preset.id === "half-sprocket" || preset.id === "cinema-5" || preset.id === "contact-sheet") && (
        <span className="tpl-art-sprocket-35" />
      )}
      {preset.id === "slide-mount" && slot0 && (
        <span
          className="tpl-art-slide-mount"
          style={{
            left: `${Math.max(0.03, slot0.x - 0.05) * 100}%`,
            top: `${Math.max(0.03, slot0.y - 0.06) * 100}%`,
            width: `${Math.min(0.94, slot0.w + 0.1) * 100}%`,
            height: `${Math.min(0.94, slot0.h + 0.12) * 100}%`,
            borderColor: darkPaper ? "rgba(255,255,255,0.2)" : "rgba(36,30,22,0.18)",
          }}
        />
      )}
      {instantCard && (
        <span
          className={preset.id === "instax-mini" ? "tpl-art-instax-card" : "tpl-art-polaroid"}
          style={{
            left: `${instantCard.x * 100}%`,
            top: `${instantCard.y * 100}%`,
            width: `${instantCard.w * 100}%`,
            height: `${instantCard.h * 100}%`,
            background: getInstantCardFill(paperTone),
            boxShadow: darkPaper
              ? "0 3px 10px rgba(0,0,0,0.28), inset 0 0 0 0.5px rgba(255,255,255,0.12)"
              : "0 3px 10px rgba(0,0,0,0.34), inset 0 0 0 0.5px rgba(0,0,0,0.08)",
          }}
        />
      )}
      {swatchCard && (
        <span
          className="tpl-art-specimen-card"
          style={{
            left: `${swatchCard.x * 100}%`,
            top: `${swatchCard.y * 100}%`,
            width: `${swatchCard.w * 100}%`,
            height: `${swatchCard.h * 100}%`,
            background: "#f8f7f3",
          }}
        >
          <i className="tpl-art-swatch-chip" />
        </span>
      )}
      {specimenCard && (
        <span
          className="tpl-art-specimen-card"
          style={{
            left: `${specimenCard.x * 100}%`,
            top: `${specimenCard.y * 100}%`,
            width: `${specimenCard.w * 100}%`,
            height: `${specimenCard.h * 100}%`,
            background: darkPaper ? "#f4f1ea" : "#151517",
          }}
        >
          <span className="tpl-art-specimen-foot" data-dark={darkPaper ? undefined : ""} />
        </span>
      )}
      {preset.id === "polaroid-stack" && <span className="tpl-art-folded-sheet" />}
      {preset.id === "film-diary" && filmDiaryCard && (
        <>
          <span className="tpl-art-diary-book" />
          <span
            className="tpl-art-diary-card"
            style={{
              left: `${filmDiaryCard.x * 100}%`,
              top: `${filmDiaryCard.y * 100}%`,
              width: `${filmDiaryCard.w * 100}%`,
              height: `${filmDiaryCard.h * 100}%`,
            }}
          />
        </>
      )}
      {pinboardCards && pinboardCards.map((c, idx) => (
        <span
          key={`pin-${idx}`}
          className="tpl-art-pin-card"
          style={{
            left: `${c.x * 100}%`,
            top: `${c.y * 100}%`,
            width: `${c.w * 100}%`,
            height: `${c.h * 100}%`,
            transform: `rotate(${(c.angle * 180) / Math.PI}deg)`,
          }}
        />
      ))}
      {preset.id === "film-top-sprocket" && <span className="tpl-art-top-sprocket" />}
      {preset.id === "darkroom-carrier" && <span className="tpl-art-darkroom" />}
      {preset.id === "contact-6" && <span className="tpl-art-darkroom" style={{ inset: "11% 6.75% auto", height: "1px", border: 0, background: "rgba(38,33,27,0.16)" }} />}
      {preset.id === "glass-mount" && <span className="tpl-art-glass-slab" />}

      {slots.map((slot, index) => {
        const src = images.length ? images[index % images.length] : undefined;
        if (!src) return null;
        const isStackFrontPhoto = preset.id === "polaroid-stack" && index === 1;
        const pinAngle = pinboardCards?.[index]?.angle;
        const isReviewInset = preset.id === "cinema-review" && index > 0;
        const isTripInset = preset.id === "trip-overlay" && index > 0;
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
              borderRadius: slot.radius ? `${Math.max(1, Math.round(slot.radius * 100))}px` : undefined,
              transform: pinAngle ? `rotate(${(pinAngle * 180) / Math.PI}deg)` : undefined,
              border: isReviewInset || isTripInset ? "1px solid rgba(255,255,255,0.92)" : undefined,
              boxShadow: isTripInset ? "0 1px 4px rgba(0,0,0,0.35)" : undefined,
              zIndex: isStackFrontPhoto || isReviewInset || isTripInset ? 3 : 1,
            }}
          />
        );
      })}
      {preset.id === "moodboard-4" && (
        <span
          style={{
            position: "absolute",
            left: "61.3%",
            top: "64.3%",
            width: "38.7%",
            height: "35.7%",
            background: darkPaper ? "#2a2621" : "#d4c6b1",
            zIndex: 1,
          }}
        />
      )}
      {sonderCard && (
        <span
          style={{
            position: "absolute",
            left: `${sonderCard.x * 100}%`,
            top: `${sonderCard.y * 100}%`,
            width: `${sonderCard.w * 100}%`,
            height: `${sonderCard.h * 100}%`,
            background: darkPaper ? getPaperHex(paperTone) : "#ffffff",
            boxShadow: "0 2px 8px rgba(0,0,0,0.38)",
            zIndex: 4,
          }}
        />
      )}

      {polaroidStackFront && (
        <span
          className="tpl-art-polaroid-stack-card"
          style={{
            left: `${polaroidStackFront.x * 100}%`,
            top: `${polaroidStackFront.y * 100}%`,
            width: `${polaroidStackFront.w * 100}%`,
            height: `${polaroidStackFront.h * 100}%`,
            zIndex: 2,
          }}
        />
      )}

      {captionAt !== undefined && (title || subtitle) && (
        <span className="tpl-art-caption" style={{ top: `${captionAt * 100}%` }}>
          {title && <strong>{title}</strong>}
          {subtitle && <small>{subtitle}</small>}
        </span>
      )}

      {preset.id === "polaroid-script" && instantCard && (
        <span
          className="tpl-art-script-line"
          style={{
            top: `${(instantCard.y + instantCard.h * 0.88) * 100}%`,
            background: darkPaper ? "rgba(244,239,230,0.68)" : "rgba(30,28,25,0.58)",
          }}
        />
      )}
      {preset.id === "cinema-rail" && <span className="tpl-art-cinema-rail" />}
      {preset.id === "cinephile" && (
        <span className="tpl-art-cinephile-scrim">
          <strong />
          <small />
        </span>
      )}
      {preset.id === "cinema-poster" && (
        <span className="tpl-art-cinema-poster">
          <strong />
          <small />
        </span>
      )}
      {preset.id === "cinema-review" && (
        <span className="tpl-art-cinema-review">
          <i className="tpl-art-review-swatches" />
        </span>
      )}
      {preset.id === "cinema-cutout" && images[0] && (
        <span className="tpl-art-cutout-pair">
          <img src={images[1] ?? images[0]} alt="" loading="lazy" />
          <img src={images[0]} alt="" loading="lazy" />
        </span>
      )}
      {preset.id === "editorial-poster" && (
        <span
          className="tpl-art-ed-poster"
          style={{
            "--ed-frame-bg":
              paperTone === "burgundy"
                ? "#720d14"
                : paperTone === "royal-blue"
                  ? "#16357d"
                  : paperTone === "white"
                    ? "#ffffff"
                    : paperTone === "ivory"
                      ? "#efeae0"
                      : "#0f0f11",
          } as CSSProperties}
        >
          <i />
        </span>
      )}
      {preset.id === "editorial-scribble" && (
        <span className="tpl-art-scribble" data-dark={darkPaper ? "" : undefined} />
      )}
      {preset.id === "editorial-scale" && (
        <span className="tpl-art-scale" data-dark={darkPaper ? "" : undefined} />
      )}
      {preset.id === "editorial-letter" && (
        <span className="tpl-art-letter-mark" data-dark={darkPaper ? "" : undefined}>Th · e</span>
      )}
      {preset.id === "diptych-notes" && (
        <span className="tpl-art-stanza-idx">
          <span>(1)</span>
          <span>(2)</span>
        </span>
      )}
      {preset.id === "calendar-recap" && (
        <span className="tpl-art-cal-head">november</span>
      )}
      {preset.id === "magazine-cover" && (
        <span className="tpl-art-mag-header" data-dark={darkPaper ? "" : undefined}>
          <small>27</small>
          <strong>ATELIER</strong>
        </span>
      )}
      {preset.id === "spiral-journal" && (
        <>
          <span className="tpl-art-spiral-wire" />
          <span className="tpl-art-journal-lines" data-dark={darkPaper ? "" : undefined}>
            <i />
            <i />
          </span>
        </>
      )}
      {preset.id === "photo-dump" && (
        <span className="tpl-art-dump-tag" data-dark={darkPaper ? "" : undefined}>(dump)</span>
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
      {(preset.id === "specimen" || preset.id === "binder-9") && (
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
      {preset.id === "contact-sheet" && slot0 && (
        <span
          className="tpl-art-contact-mark"
          style={{
            left: `${(slot0.x - 0.02) * 100}%`,
            top: `${(slot0.y - 0.018) * 100}%`,
            width: `${(slot0.w + 0.04) * 100}%`,
            height: `${(slot0.h + 0.036) * 100}%`,
          }}
        />
      )}
    </span>
  );
}
