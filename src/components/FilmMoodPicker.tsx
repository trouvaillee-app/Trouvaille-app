import { useEffect, useMemo, useRef } from "react";
import type { FilmMoodId, FilmStockId } from "@/types";
import { createLookRecipe } from "@/lib/cameraLooks";
import { FILM_MOODS } from "@/lib/filmMoods";
import { RECIPE_SAMPLE_IMAGE } from "@/lib/samplePhotos";
import { FilmCanvas } from "./FilmCanvas";

const choices = [{ id: undefined, name: "Original" }, ...FILM_MOODS];

export function FilmMoodPicker({ stock, selected, original, layerBadge, flashFired, source = RECIPE_SAMPLE_IMAGE, onSelect }: {
  stock: FilmStockId;
  selected?: FilmMoodId;
  original: boolean;
  layerBadge?: number;
  flashFired?: boolean;
  source?: string;
  onSelect: (id?: FilmMoodId) => void;
}) {
  const activeMood = useRef<HTMLButtonElement>(null);
  const recipes = useMemo(
    () => choices.map(({ id }) => ({
      ...createLookRecipe(stock, id ? { kind: "mood", id } : { kind: "original" }, false),
      flashFired,
    })),
    [stock, flashFired],
  );

  useEffect(() => {
    activeMood.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [original, selected]);

  return (
    <div className="capture-film-picker capture-stock-strip" role="group" aria-label="Mood presets">
      {choices.map(({ id, name }, index) => {
        const active = id ? selected === id : original;
        return (
          <button
            key={name}
            ref={active ? activeMood : undefined}
            type="button"
            aria-pressed={active}
            onClick={() => onSelect(id)}
          >
            <span className="capture-film-thumbnail">
              <FilmCanvas sourceUrl={source} recipe={recipes[index]} targetWidth={126} targetHeight={160} />
              {active && id && layerBadge ? <em className="capture-layer-badge" aria-hidden="true">{layerBadge}</em> : null}
            </span>
            <span>{name}</span>
          </button>
        );
      })}
    </div>
  );
}
