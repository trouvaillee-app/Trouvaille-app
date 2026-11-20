import { useEffect, useMemo, useRef } from "react";
import type { FilmStockId, FilmToneId } from "@/types";
import { createLookRecipe } from "@/lib/cameraLooks";
import { FILM_TONES } from "@/lib/filmTones";
import { RECIPE_SAMPLE_IMAGE } from "@/lib/samplePhotos";
import { FilmCanvas } from "./FilmCanvas";

const choices = [{ id: undefined, name: "Original" }, ...FILM_TONES];

export function FilmTonePicker({ stock, selected, original, layerBadge, source = RECIPE_SAMPLE_IMAGE, onSelect }: {
  stock: FilmStockId;
  selected?: FilmToneId;
  original: boolean;
  layerBadge?: number;
  source?: string;
  onSelect: (id?: FilmToneId) => void;
}) {
  const activeTone = useRef<HTMLButtonElement>(null);
  const recipes = useMemo(() => choices.map(({ id }) => createLookRecipe(stock, id ? { kind: "tone", id } : { kind: "original" }, false)), [stock]);
  useEffect(() => {
    activeTone.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [original, selected]);

  return (
    <div className="capture-film-picker capture-stock-strip" role="group" aria-label="Film tones">
      {choices.map(({ id, name }, index) => {
        const active = id ? selected === id : original;
        return (
          <button key={name} ref={active ? activeTone : undefined} type="button" aria-pressed={active} onClick={() => onSelect(id)}>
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
