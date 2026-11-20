import { useEffect, useMemo, useRef } from "react";
import type { FilmStockId } from "@/types";
import { createLookRecipe } from "@/lib/cameraLooks";
import { FILM_OPTIC_GROUPS, type FilmOpticCategory, type FilmOpticId } from "@/lib/filmOptics";
import { RECIPE_SAMPLE_IMAGE, STUDIO_ROLL_PHOTOS } from "@/lib/samplePhotos";
import { FilmCanvas } from "./FilmCanvas";

const previewSources: Record<FilmOpticCategory, string> = {
  leak: RECIPE_SAMPLE_IMAGE,
  flare: `/studio-roll/${STUDIO_ROLL_PHOTOS[5].file}.jpg`,
  patina: `/studio-roll/${STUDIO_ROLL_PHOTOS[3].file}.jpg`,
};

export function OpticPresetPicker({ category, stock, selected, original, layerBadge, source = previewSources[category], onSelect }: {
  category: FilmOpticCategory;
  stock: FilmStockId;
  selected?: FilmOpticId;
  original: boolean;
  layerBadge?: number;
  source?: string;
  onSelect: (preset?: FilmOpticId) => void;
}) {
  const activeButton = useRef<HTMLButtonElement>(null);
  const group = FILM_OPTIC_GROUPS.find(({ id }) => id === category)!;
  const cards = useMemo(() => [{ id: undefined, name: "Original" }, ...group.options].map((item) => ({
    ...item,
    recipe: createLookRecipe(stock, item.id ? { kind: "optic", category, id: item.id } : { kind: "original" }, false),
  })), [stock, category, group]);

  useEffect(() => {
    activeButton.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [category, original, selected]);

  return (
    <div className="capture-film-picker capture-stock-strip" role="group" aria-label={`${group.label} presets`}>
      {cards.map(({ id, name, recipe: preview }) => {
        const active = id ? selected === id : original;
        return (
          <button key={name} ref={active ? activeButton : undefined}
            type="button" aria-pressed={active} onClick={() => onSelect(id)}>
            <span className="capture-film-thumbnail">
              <FilmCanvas sourceUrl={source} recipe={preview} targetWidth={126} targetHeight={160} />
              {active && id && layerBadge ? <em className="capture-layer-badge" aria-hidden="true">{layerBadge}</em> : null}
            </span>
            <span>{name}</span>
          </button>
        );
      })}
    </div>
  );
}
