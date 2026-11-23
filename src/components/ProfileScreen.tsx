import { useEffect, useState } from "react";
import { ArrowUpRight, ChevronRight, LogOut, ShieldCheck, Trash2 } from "lucide-react";
import type {
  CreatorProfile,
  SavedLookPreset,
  SharedRecipeRecord,
  ThemePreference,
} from "@/types";
import { getRecipeLookName } from "@/lib/cameraLooks";
import { deleteUserAccount, updateCreatorHandle } from "@/lib/supabase";
import { triggerHaptic, triggerSelectionHaptic, triggerSuccessHaptic } from "@/lib/haptics";
import { useTranslation } from "@/lib/i18n";
import { RECIPE_SAMPLE_IMAGE } from "@/lib/samplePhotos";
import { FilmCanvas } from "./FilmCanvas";
import { GlassSheet } from "./GlassSheet";

interface ProfileScreenProps {
  profile: CreatorProfile | null;
  ownRecipes: SharedRecipeRecord[];
  savedLooks: SavedLookPreset[];
  hasPro: boolean;
  onOpenPro: () => void;
  theme: ThemePreference;
  dark: boolean;
  supportUrl: string;
  privacyUrl: string;
  termsUrl: string;
  onChangeTheme: (theme: ThemePreference) => void;
  onOpenAuth: () => void;
  onUpdateProfile: (profile: CreatorProfile | null) => void;
  onOpenRecipe: (recipe: SharedRecipeRecord) => void;
  onSelectSavedLook?: (look: SavedLookPreset) => void;
  onDeleteSavedLook?: (id: string) => void;
  onAccountDeleted: () => void;
}

const themes = ["system", "light", "dark"] as const;

export function ProfileScreen({
  profile, ownRecipes, savedLooks, hasPro, onOpenPro, theme, dark, supportUrl, privacyUrl, termsUrl, onChangeTheme, onOpenAuth, onUpdateProfile, onOpenRecipe, onSelectSavedLook, onDeleteSavedLook, onAccountDeleted,
}: ProfileScreenProps) {
  const { t } = useTranslation();
  const [handle, setHandle] = useState(profile?.handle ?? "");
  const [handleStatus, setHandleStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(false);
  const glass = dark ? "liquid-glass" : "liquid-glass-light";

  useEffect(() => { setHandle(profile?.handle ?? ""); }, [profile?.handle]);

  const saveHandle = async () => {
    if (!profile || handleStatus === "saving") return;
    setHandleStatus("saving");
    try {
      const edited = await updateCreatorHandle(profile, handle);
      onUpdateProfile(edited);
      setHandle(edited.handle);
      setHandleStatus("saved");
      void triggerSuccessHaptic();
    } catch {
      setHandleStatus("error");
    }
  };

  const deleteAccount = async () => {
    if (!profile || deleting) return;
    setDeleting(true);
    setDeleteError(false);
    try {
      await deleteUserAccount(profile);
      onAccountDeleted();
      setDeleteOpen(false);
    } catch {
      setDeleteError(true);
    } finally {
      setDeleting(false);
    }
  };

  const openRecipe = (recipe: SharedRecipeRecord) => {
    void triggerHaptic("light");
    onOpenRecipe(recipe);
  };

  return (
    <main className="profile-screen" data-appearance={dark ? "dark" : "light"}>
      <header className="profile-hero screen-dark-locked">
        <img src={RECIPE_SAMPLE_IMAGE} alt="" fetchPriority="high" />
        <h1 className="profile-heading">{t.profile.title}</h1>
        <section className="liquid-glass profile-account" aria-label="Account">
          {profile?.isSignedIn ? (
            <>
              <h2 className="profile-account-title">{profile.name}</h2>
              <form className="profile-handle" onSubmit={(event) => { event.preventDefault(); void saveHandle(); }}>
                <label className="sr-only" htmlFor="profile-handle">{t.profile.handleLabel}</label>
                <span aria-hidden="true">@</span>
                <input
                  id="profile-handle"
                  type="text"
                  autoComplete="username"
                  value={handle}
                  onChange={(event) => { setHandle(event.target.value); setHandleStatus("idle"); }}
                />
                <button type="submit" className="control-primary" disabled={handleStatus === "saving"}>
                  {handleStatus === "saving" ? "Saving…" : handleStatus === "saved" ? t.profile.handleSaved : t.profile.saveHandle}
                </button>
              </form>
              {handleStatus === "error" && <p className="profile-handle-error" role="alert">Couldn’t save the handle. Try again.</p>}
            </>
          ) : (
            <>
              <h2 className="profile-account-title">Your studio</h2>
              <p>Sign in to publish and credit your recipes.</p>
              <button type="button" className="control-primary" onClick={onOpenAuth}>Sign in</button>
            </>
          )}
        </section>
      </header>

      <div className="profile-body">
        <button type="button" className={`${glass} profile-pref-row w-full`} onClick={onOpenPro}>
          <span>Trouvaille Pro</span>
          <span>{hasPro ? "Active" : "View plans"}</span>
        </button>

        {savedLooks.length > 0 && (
          <section aria-labelledby="saved-looks-heading">
            <h2 id="saved-looks-heading" className="profile-section-title">Saved looks</h2>
            <div className="profile-studio">
              {savedLooks.map((look) => (
                <div key={look.id} className="profile-recipe-card">
                  <button
                    type="button"
                    className="profile-recipe-trigger"
                    aria-label={`Try saved look ${look.name}`}
                    onClick={() => {
                      void triggerHaptic("light");
                      onSelectSavedLook?.(look);
                    }}
                  >
                    <FilmCanvas sourceUrl={RECIPE_SAMPLE_IMAGE} recipe={look.recipe} className="profile-recipe-photo" targetWidth={260} targetHeight={340} />
                    <span className="liquid-glass profile-recipe-caption">
                      <strong>{look.name}</strong>
                      <small>{getRecipeLookName(look.recipe)}</small>
                    </span>
                  </button>
                  {onDeleteSavedLook && (
                    <button
                      type="button"
                      className="capture-saved-delete"
                      aria-label={`Delete ${look.name}`}
                      onClick={() => {
                        void triggerSelectionHaptic();
                        onDeleteSavedLook(look.id);
                      }}
                    >
                      <Trash2 size={11} aria-hidden="true" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {profile?.isSignedIn && (
          <section aria-labelledby="owned-recipes">
            <h2 id="owned-recipes" className="profile-section-title">{t.profile.myRecipesTitle}</h2>
            {ownRecipes.length ? (
              <div className={`${glass} profile-list`}>
                {ownRecipes.map((recipe) => (
                  <button type="button" key={recipe.id} onClick={() => openRecipe(recipe)}>
                    <span><strong>{recipe.title}</strong><small>{getRecipeLookName(recipe.values)}</small></span>
                    <ChevronRight size={17} />
                  </button>
                ))}
              </div>
            ) : <p className="profile-note">{t.profile.myRecipesEmpty}</p>}
          </section>
        )}

        <section aria-labelledby="profile-appearance">
          <h2 id="profile-appearance" className="profile-section-title">{t.profile.appearanceLabel}</h2>
          <div className={`${glass} profile-theme`} role="group" aria-label={t.profile.appearanceLabel}>
            {themes.map((option) => (
              <button
                type="button"
                key={option}
                aria-pressed={option === theme}
                onClick={() => { void triggerSelectionHaptic(); onChangeTheme(option); }}
              >
                {t.profile.themes[option]}
              </button>
            ))}
          </div>
        </section>

        <p className="profile-note profile-privacy"><ShieldCheck size={16} /> {t.profile.localPrivacyNote}</p>
        <nav className={`${glass} profile-resource-links`} aria-label="Support and policies">
          {[
            ["Support", supportUrl],
            ["Privacy Policy", privacyUrl],
            ["Terms of Use", termsUrl],
          ].map(([label, href]) => (
            <a key={label} href={href} target="_blank" rel="noreferrer">
              {label} <ArrowUpRight size={15} aria-hidden="true" />
            </a>
          ))}
        </nav>
        {profile?.isSignedIn && (
          <div className="profile-account-actions">
            <button type="button" onClick={() => onUpdateProfile(null)}><LogOut size={15} /> {t.profile.signOut}</button>
            <button type="button" onClick={() => { setDeleteError(false); setDeleteOpen(true); }}><Trash2 size={15} /> {t.profile.deleteAccount}</button>
          </div>
        )}
      </div>

      {deleteOpen && (
        <GlassSheet title={t.profile.deleteConfirmTitle} appearance={dark ? "dark" : "light"} onClose={() => { if (!deleting) setDeleteOpen(false); }}>
          <p className="editor-note mt-3">{t.profile.deleteConfirmBody}</p>
          {deleteError && <p className="editor-note mt-3" role="alert">Couldn’t delete the account. Try again.</p>}
          <div className="editor-actions mt-4">
            <button type="button" className="control-quiet" disabled={deleting} onClick={() => setDeleteOpen(false)}>Cancel</button>
            <button type="button" className="control-primary" disabled={deleting} onClick={() => void deleteAccount()}>{deleting ? "Deleting…" : t.profile.deleteConfirmAction}</button>
          </div>
        </GlassSheet>
      )}
    </main>
  );
}
