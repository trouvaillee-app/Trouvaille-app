import { useEffect, useId, useRef, useState } from "react";
import type { RecipeValues } from "@/types";
import { FILM_OPTIC_GROUPS, getFilmOptic, type FilmOpticCategory, type FilmOpticId } from "@/lib/filmOptics";
import { triggerSelectionHaptic } from "@/lib/haptics";
import { RECIPE_SAMPLE_IMAGE } from "@/lib/samplePhotos";
import { FilmCanvas } from "./FilmCanvas";

const sampleSources: Record<FilmOpticCategory, string> = {
  leak: RECIPE_SAMPLE_IMAGE,
  flare: "/studio-roll/rain-bus.jpg",
  patina: "/studio-roll/concrete-passage.jpg",
};

export function OpticPresetPicker({
  category, selected, layerBadge, source = sampleSources[category], strength, onStrengthChange, getPreviewRecipe, onSelect,
}: {
  category: FilmOpticCategory;
  selected?: FilmOpticId;
  layerBadge?: number;
  source?: string;
  strength?: number;
  onStrengthChange: (value: number) => void;
  getPreviewRecipe: (preset?: FilmOpticId) => RecipeValues;
  onSelect: (preset?: FilmOpticId) => void;
}) {
  const strip = useRef<HTMLDivElement>(null);
  const activeButton = useRef<HTMLButtonElement>(null);
  const strengthId = useId();
  const [visible, setVisible] = useState<Set<string>>(() => new Set());
  const group = FILM_OPTIC_GROUPS.find(({ id }) => id === category)!;
  const selectedLook = selected ? getFilmOptic(selected) : undefined;
  const legacyLook = selectedLook && !("detail" in selectedLook) ? selectedLook : undefined;
  const cards = [{ id: undefined, name: "Off" }, ...(legacyLook ? [legacyLook] : []), ...group.options];

  useEffect(() => {
    const root = strip.current;
    if (!root) return;
    const observer = new IntersectionObserver((entries) => {
      const appeared = entries.filter((entry) => entry.isIntersecting).map((entry) => (entry.target as HTMLElement).dataset.optic!);
      if (appeared.length) setVisible((previous) => new Set([...previous, ...appeared]));
    }, { root, rootMargin: "0px 72px" });
    root.querySelectorAll("[data-optic]").forEach((card) => observer.observe(card));
    return () => observer.disconnect();
  }, [category, legacyLook]);

  useEffect(() => {
    activeButton.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [category, selected]);

  const detail = selectedLook && "detail" in selectedLook ? selectedLook.detail : legacyLook
    ? "Original rendering for this saved look."
    : category === "flare" ? "Look for windows, streetlights, or reflections." : undefined;

  return (
    <div className="optic-picker">
      <div ref={strip} className="capture-film-picker capture-stock-strip optic-strip" role="group" aria-label={group.label + " presets"}>
        {cards.map(({ id, name }) => {
          const active = id === selected;
          const key = id ?? "off";
          return (
            <button key={key} data-optic={key} ref={active ? activeButton : undefined} type="button" aria-pressed={active}
              onClick={() => onSelect(id)}>
              <span className="capture-film-thumbnail">
                {visible.has(key) || active ? (
                  <FilmCanvas sourceUrl={source} recipe={getPreviewRecipe(id)} targetWidth={144} targetHeight={180} />
                ) : <img src={source} alt="" loading="lazy" />}
                {active && id && layerBadge ? <em className="capture-layer-badge" aria-hidden="true">{layerBadge}</em> : null}
              </span>
              <span>{name}</span>
            </button>
          );
        })}
      </div>

      {detail && <p className="optic-detail editor-note">{detail}</p>}
      {strength !== undefined && (
        <div className="optic-strength">
          <label htmlFor={strengthId}>Strength</label>
          <input id={strengthId} type="range" min={0} max={100} value={strength}
            aria-label="Optics strength"
            onChange={(event) => {
              const value = Number(event.target.value);
              if (Math.floor(value / 10) !== Math.floor(strength / 10)) void triggerSelectionHaptic();
              onStrengthChange(value);
            }} />
          <output htmlFor={strengthId}>{strength}</output>
        </div>
      )}
    </div>
  );
}
