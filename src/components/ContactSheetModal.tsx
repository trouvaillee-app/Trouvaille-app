import { Grid2x2 } from "lucide-react";
import type { ComposeLayout, FilmRollSession, RollPhotoItem } from "@/types";
import { createDefaultRecipe, getFilmStock } from "@/lib/filmStocks";
import { useTranslation } from "@/lib/i18n";
import { triggerHaptic } from "@/lib/haptics";
import { STUDIO_ROLL_PHOTOS } from "@/lib/samplePhotos";
import { FilmCanvas } from "./FilmCanvas";
import { GlassSheet } from "./GlassSheet";

interface ContactSheetModalProps {
  open: boolean;
  dark?: boolean;
  placement?: "top" | "bottom";
  roll: FilmRollSession;
  frames: RollPhotoItem[];
  onClose: () => void;
  onCreatePiece: (layout: ComposeLayout, photos: RollPhotoItem[]) => void;
  onStartFreshRoll: () => void;
  onOpenPhotoInDevelop: (photoId: string) => void;
  onOpenSampleInDevelop: (photo: RollPhotoItem) => void;
}

export function ContactSheetModal({ open, dark = true, placement, roll, frames, onClose, onCreatePiece, onStartFreshRoll, onOpenPhotoInDevelop, onOpenSampleInDevelop }: ContactSheetModalProps) {
  const { t } = useTranslation();
  if (!open) return null;
  const stock = getFilmStock(roll.stock);
  const complete = roll.status === "completed" || frames.length >= roll.frameLimit;
  const count = t.capture.frameCounter(frames.length, roll.frameLimit);
  const showingSamples = frames.length === 0;
  const displayedFrames: RollPhotoItem[] = showingSamples ? STUDIO_ROLL_PHOTOS.slice(0, 4).map(({ id, file, caption }) => ({
    id: `studio-contact-${roll.id}-${id}`,
    originalDataUrl: `/studio-roll/${file}.jpg`,
    caption,
    createdAt: roll.createdAt,
    source: "import",
    recipe: createDefaultRecipe(roll.stock, false),
  })) : frames;

  return (
    <GlassSheet title="Contact sheet" appearance={dark ? "dark" : "light"} onClose={onClose} placement={placement}>
      <p className="editor-note mt-2">{stock.name} {stock.iso} · {count}{complete ? " · Roll complete" : ""}</p>
      {showingSamples && <p id="contact-sample-label" className="contact-sample-label">Sample frames</p>}
      <div className="contact-proof" role="group" aria-labelledby={showingSamples ? "contact-sample-label" : undefined} aria-label={showingSamples ? undefined : "Roll frames"}>
        {displayedFrames.map((frame, index) => {
          const number = String(frame.frameNumber ?? index + 1).padStart(2, "0");
          return (
            <button type="button" key={frame.id}
              aria-label={showingSamples ? `Develop sample: ${frame.caption}` : `Develop frame ${number}`}
              onClick={() => showingSamples ? onOpenSampleInDevelop(frame) : onOpenPhotoInDevelop(frame.id)}>
              <FilmCanvas sourceUrl={frame.originalDataUrl} recipe={frame.recipe} targetWidth={180} targetHeight={240} className="h-full w-full object-cover" />
              <span aria-hidden="true">{number}</span>
            </button>
          );
        })}
      </div>

      {!showingSamples && (
        <div className="mt-3 grid gap-2">
          <button type="button" className="control-primary" onClick={() => {
            void triggerHaptic("medium");
            const layout: ComposeLayout =
              frames.length >= 5 ? "contact-sheet"
              : frames.length === 4 ? "photobooth-4"
              : frames.length >= 2 ? "monograph"
              : "sprocket-135";
            onCreatePiece(layout, frames);
          }}>
            <Grid2x2 size={17} /> {frames.length >= 5 ? "Compose contact sheet" : "Compose piece"}
          </button>
          <div className="editor-actions">
            {frames.length >= 3 && (
              <button type="button" className="control-quiet" onClick={() => onCreatePiece("monograph", frames.slice(0, 3))}>Compose strip</button>
            )}
            <button type="button" className="control-quiet" onClick={onStartFreshRoll}>{complete ? "Load fresh roll" : "Finish roll early"}</button>
          </div>
        </div>
      )}
    </GlassSheet>
  );
}
