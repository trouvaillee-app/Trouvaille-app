import { useEffect, useId, useRef, useState } from "react";
import type { RecipeValues } from "@/types";
import { FILM_OPTIC_GROUPS, getFilmOptic, type ActiveFilmOpticCategory, type FilmOpticId } from "@/lib/filmOptics";
import { isProOptic } from "@/lib/proCatalog";
import { triggerSelectionHaptic } from "@/lib/haptics";
import { RECIPE_SAMPLE_IMAGE } from "@/lib/samplePhotos";
import { FilmCanvas } from "./FilmCanvas";

const sampleSources: Record<string, string> = {
  leak: RECIPE_SAMPLE_IMAGE,
  flare: "/studio-roll/lit-window.jpg",
  lens: RECIPE_SAMPLE_IMAGE,
};

export function OpticPresetPicker({
  category, selected, layerBadge, hasPro = true, source = sampleSources[category], strength, onStrengthChange, getPreviewRecipe, onSelect,
}: {
  category: ActiveFilmOpticCategory;
  selected?: FilmOpticId;
  layerBadge?: number;
  hasPro?: boolean;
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
  const group = FILM_OPTIC_GROUPS.find(({ id }) => id === category) ?? FILM_OPTIC_GROUPS[0];
  const selectedLook = selected ? getFilmOptic(selected) : undefined;
  const legacyLook = selectedLook && !("detail" in selectedLook) ? selectedLook : undefined;
  const selectedDetail = selectedLook && "detail" in selectedLook ? selectedLook.detail : undefined;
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

  return (
    <div className="optic-picker">
      <div className="optic-picker-meta">
        <strong>{selectedLook ? selectedLook.name : group.label}</strong>
        <span>{selectedDetail ?? (selectedLook ? "Legacy optic" : "Select an optical filter")}</span>
      </div>
      <div ref={strip} className="capture-film-picker capture-stock-strip optic-strip" role="group" aria-label={group.label + " presets"}>
        {cards.map(({ id, name }) => {
          const active = id === selected;
          const key = id ?? "off";
          const rawPreview = getPreviewRecipe(id);
          // Boost thumbnail preview strength so subtle analog optics (Pro Mist, Halation, Neg Dust, Helios 58)
          // remain unmistakably legible at 126x160 card size.
          const previewRecipe = id
            ? { ...rawPreview, opticsIntensity: Math.max(rawPreview.opticsIntensity ?? 78, 82) }
            : rawPreview;
          return (
            <button key={key} data-optic={key} ref={active ? activeButton : undefined} type="button" aria-pressed={active}
              onClick={() => onSelect(id)}>
              <span className="capture-film-thumbnail">
                {visible.has(key) || active ? (
                  <FilmCanvas sourceUrl={source} recipe={previewRecipe} targetWidth={126} targetHeight={160} />
                ) : <img src={source} alt="" loading="lazy" />}
                {!hasPro && id && isProOptic(id) && <em className="pro-chip-badge is-thumb" aria-hidden="true">PRO</em>}
                {active && id && layerBadge ? <em className="capture-layer-badge" aria-hidden="true">{layerBadge}</em> : null}
              </span>
              <span>{name}</span>
            </button>
          );
        })}
      </div>

      {strength !== undefined && (
        <div className="optic-strength">
          <label htmlFor={strengthId}>Intensity</label>
          <input id={strengthId} type="range" min={0} max={100} value={strength}
            aria-label={`${group.label} intensity`}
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
