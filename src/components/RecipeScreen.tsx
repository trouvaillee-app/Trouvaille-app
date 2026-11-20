import { useMemo, useRef, useState } from "react";
import { ChevronLeft, ImagePlus, Lock, MoveHorizontal } from "lucide-react";
import type { RollPhotoItem, SharedRecipeRecord } from "@/types";
import { getRecipeLookName } from "@/lib/cameraLooks";
import { canRemixRecipe, INITIAL_SHARED_RECIPES } from "@/lib/rollStorage";
import { RECIPE_SAMPLE_IMAGE, STUDIO_FRAME_TITLE } from "@/lib/samplePhotos";
import { FilmCanvas } from "./FilmCanvas";
import { GlassSheet } from "./GlassSheet";

interface RecipeScreenProps {
  recipe: SharedRecipeRecord;
  rollPhotos: RollPhotoItem[];
  onBack: () => void;
  onTryOnExistingPhoto: (photoId: string, recipe: SharedRecipeRecord) => void;
  onTryOnImportedPhoto: (dataUrl: string, recipe: SharedRecipeRecord) => void;
  onOpenParentRecipe?: (slug: string) => void;
}

export function RecipeScreen({ recipe, rollPhotos, onBack, onTryOnExistingPhoto, onTryOnImportedPhoto, onOpenParentRecipe }: RecipeScreenProps) {
  const [split, setSplit] = useState(50);
  const [picker, setPicker] = useState(false);
  const [importError, setImportError] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const isDraft = recipe.id === "draft_preview";
  const studioRecipe = INITIAL_SHARED_RECIPES.some((item) => item.id === recipe.id);
  const values = useMemo(() => ({ ...recipe.values, dateStamp: false }), [recipe.values]);
  const canRemix = !isDraft && canRemixRecipe(recipe);

  return (
    <main className="screen-dark-locked editor-screen">
      <div className="editor-content">
        <header className="editor-header">
          <button type="button" className="liquid-glass liquid-circle" aria-label="Back" onClick={onBack}><ChevronLeft size={19} /></button>
          <h1>{isDraft ? "Draft preview" : "Recipe"}</h1>
          <span aria-hidden="true" />
        </header>
        <div className="recipe-stage">
          <FilmCanvas sourceUrl={RECIPE_SAMPLE_IMAGE} recipe={values} targetWidth={640} targetHeight={960} />
          <div className="absolute inset-0" style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}>
            <FilmCanvas sourceUrl={RECIPE_SAMPLE_IMAGE} recipe={values} showOriginal targetWidth={640} targetHeight={960} />
          </div>
          <div className="recipe-split-line" style={{ left: `${split}%` }} aria-hidden="true">
            <div className="liquid-glass"><MoveHorizontal size={18} /></div>
          </div>
          <span className="recipe-before">Original</span>
          <span className="recipe-after">Recipe</span>
          <input
            type="range"
            min="5"
            max="95"
            value={split}
            aria-label="Compare original and recipe"
            aria-valuetext={`${split}% original`}
            onChange={(event) => setSplit(Number(event.target.value))}
          />
        </div>

        <section className="liquid-glass editor-panel recipe-info" aria-label="Recipe details">
          <div>
            <p className="editor-note mb-1">{STUDIO_FRAME_TITLE} · Sample photograph</p>
            <h2>{recipe.title}</h2>
            {!isDraft && (
              <p className="editor-note mt-1">{studioRecipe ? "Trouvaille Studio" : `By @${recipe.authorHandle}`}</p>
            )}
          </div>
          {!studioRecipe && recipe.parentRecipe && (
            <button className="share-link editor-note" type="button" onClick={() => onOpenParentRecipe?.(recipe.parentRecipe!.slug)}>
              Remix of {recipe.parentRecipe.title} by @{recipe.parentRecipe.authorHandle}
            </button>
          )}
          <dl className="recipe-values">
            <div><dt>Preset</dt><dd>{getRecipeLookName(values)}</dd></div>
            <div><dt>Light</dt><dd>{values.light}</dd></div>
            <div><dt>Color</dt><dd>{values.color}</dd></div>
            <div><dt>Grain</dt><dd>{values.grain}</dd></div>
            <div><dt>Fade</dt><dd>{values.fade}</dd></div>
          </dl>
          {canRemix ? (
            <button type="button" className="control-primary" onClick={() => setPicker(true)}>Try on my photo</button>
          ) : (
            <p className="editor-note flex min-h-8 items-center gap-2">
              {!isDraft && <Lock size={14} />} {isDraft ? "Preview only. Publish the recipe to create a link." : "Remixes disabled by creator."}
            </p>
          )}
        </section>
      </div>

      {picker && (
        <GlassSheet title="Choose a photograph" onClose={() => setPicker(false)}>
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              setImportError(false);
              const reader = new FileReader();
              reader.onload = () => {
                if (typeof reader.result === "string") onTryOnImportedPhoto(reader.result, recipe);
              };
              reader.onerror = () => setImportError(true);
              reader.readAsDataURL(file);
            }}
          />
          <button className="control-primary mt-4 w-full" type="button" onClick={() => fileInput.current?.click()}><ImagePlus size={17} /> Import photo</button>
          {importError && <p className="mt-2 text-sm" role="alert">Couldn’t open this photo.</p>}
          {!!rollPhotos.length && (
            <div className="editor-pick-grid" aria-label="From your roll">
              {rollPhotos.map((photo, i) => (
                <button type="button" key={photo.id} aria-label={photo.caption || `Photo ${i + 1}`} onClick={() => onTryOnExistingPhoto(photo.id, recipe)}>
                  <img src={photo.originalDataUrl} alt="" loading="lazy" />
                </button>
              ))}
            </div>
          )}
        </GlassSheet>
      )}
    </main>
  );
}
