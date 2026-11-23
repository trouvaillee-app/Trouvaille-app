import { useEffect, useState } from "react";
import { ArrowUpRight, ChevronRight, Film, LogOut, ShieldCheck, Trash2 } from "lucide-react";
import type {
  CreatorProfile,
  ExportQuality,
  FilmRollSession,
  SavedLookPreset,
  SharedRecipeRecord,
  ThemePreference,
} from "@/types";
import { getRecipeLookName } from "@/lib/cameraLooks";
import { getFilmStock } from "@/lib/filmStocks";
import { deleteUserAccount, updateCreatorHandle } from "@/lib/supabase";
import { triggerHaptic, triggerSelectionHaptic, triggerSuccessHaptic } from "@/lib/haptics";
import { useTranslation } from "@/lib/i18n";
import { RECIPE_SAMPLE_IMAGE } from "@/lib/samplePhotos";
import { FilmCanvas } from "./FilmCanvas";
import { GlassSheet } from "./GlassSheet";

interface ProfileScreenProps {
  profile: CreatorProfile | null;
  ownRecipes: SharedRecipeRecord[];
  curatedRecipes: SharedRecipeRecord[];
  savedLooks: SavedLookPreset[];
  activeRoll: FilmRollSession;
  stats: {
    photosCount: number;
    rollsCount: number;
    piecesCount: number;
    looksCount: number;
  };
  dualPreset: boolean;
  hasPro: boolean;
  onOpenPro: () => void;
  onToggleDualPreset: (enabled: boolean) => void;
  exportQuality: ExportQuality;
  onChangeExportQuality: (quality: ExportQuality) => void;
  soundEnabled: boolean;
  onToggleSound: (enabled: boolean) => void;
  onOpenContactSheet: () => void;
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
  profile, ownRecipes, curatedRecipes, savedLooks, activeRoll, stats, dualPreset, hasPro, onOpenPro, onToggleDualPreset, exportQuality, onChangeExportQuality, soundEnabled, onToggleSound,
  onOpenContactSheet, theme, dark, supportUrl, privacyUrl, termsUrl, onChangeTheme, onOpenAuth, onUpdateProfile, onOpenRecipe, onSelectSavedLook, onDeleteSavedLook, onAccountDeleted,
}: ProfileScreenProps) {
  const { t } = useTranslation();
  const [handle, setHandle] = useState(profile?.handle ?? "");
  const [handleStatus, setHandleStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(false);
  const loadedStock = getFilmStock(activeRoll.stock);
  const rollProgress = Math.min(100, Math.round((activeRoll.frameIds.length / activeRoll.frameLimit) * 100));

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
      <header className="profile-head">
        <div className="profile-head-row">
          <h1 className="profile-heading">{t.profile.title}</h1>
          {!profile?.isSignedIn && (
            <button type="button" className="control-primary profile-signin-btn" onClick={onOpenAuth}>
              Sign in
            </button>
          )}
        </div>
        {profile?.isSignedIn ? (
          <div className="profile-creator-meta" aria-label="Account">
            <strong>{profile.name}</strong>
            <form className="profile-handle-inline" onSubmit={(event) => { event.preventDefault(); void saveHandle(); }}>
              <label className="sr-only" htmlFor="profile-handle">{t.profile.handleLabel}</label>
              <span aria-hidden="true">@</span>
              <input
                id="profile-handle"
                type="text"
                autoComplete="username"
                value={handle}
                onChange={(event) => { setHandle(event.target.value); setHandleStatus("idle"); }}
              />
              {handle !== profile.handle && (
                <button type="submit" className="profile-save-handle" disabled={handleStatus === "saving"}>
                  {handleStatus === "saving" ? "Saving…" : handleStatus === "saved" ? t.profile.handleSaved : t.profile.saveHandle}
                </button>
              )}
            </form>
            {handleStatus === "error" && <p className="profile-handle-error" role="alert">Couldn’t save the handle. Try again.</p>}
          </div>
        ) : (
          <p className="profile-head-note">Sign in to publish and credit your recipes.</p>
        )}
      </header>

      <div className="profile-body">
        <section aria-label="Studio metrics" className="profile-metrics">
          <div>
            <strong>{stats.photosCount}</strong>
            <span>Frames</span>
          </div>
          <div>
            <strong>{stats.rollsCount}</strong>
            <span>Rolls</span>
          </div>
          <div>
            <strong>{stats.piecesCount}</strong>
            <span>Pieces</span>
          </div>
          <div>
            <strong>{stats.looksCount}</strong>
            <span>Looks</span>
          </div>
        </section>

        <section className="profile-section" aria-label="Membership">
          <button type="button" className="profile-line-row" onClick={onOpenPro}>
            <span className="profile-line-copy">
              <strong>Trouvaille Pro</strong>
              <small>{hasPro ? "All pro presets & 2K active" : "Dual presets & 2K exports"}</small>
            </span>
            <span className="profile-line-action">
              {hasPro ? "Active" : "View plans"}
              <ChevronRight size={15} strokeWidth={1.7} aria-hidden="true" />
            </span>
          </button>
        </section>

        <section className="profile-section" aria-labelledby="active-roll-heading">
          <h2 id="active-roll-heading" className="profile-kicker">Loaded film</h2>
          <button type="button" className="profile-roll-row" onClick={onOpenContactSheet}>
            <div className="profile-roll-top">
              <span className="profile-roll-name">
                <Film size={15} strokeWidth={1.65} aria-hidden="true" />
                <strong>{loadedStock.name} {loadedStock.iso}</strong>
              </span>
              <span className="profile-roll-count">
                {activeRoll.frameIds.length}/{activeRoll.frameLimit}
                <ChevronRight size={15} strokeWidth={1.7} aria-hidden="true" />
              </span>
            </div>
            <div className="profile-roll-bar" aria-hidden="true">
              <span style={{ width: `${rollProgress}%` }} />
            </div>
            <p className="profile-roll-sub">{loadedStock.subtitle}</p>
          </button>
        </section>

        {savedLooks.length > 0 && (
          <section className="profile-section" aria-labelledby="saved-looks-heading">
            <h2 id="saved-looks-heading" className="profile-kicker">Saved looks</h2>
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
                    <span className="profile-recipe-meta">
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

        {curatedRecipes.length > 0 && (
          <section className="profile-section" aria-labelledby="studio-recipes">
            <h2 id="studio-recipes" className="profile-kicker">Studio recipes</h2>
            <div className="profile-studio">
              {curatedRecipes.map((recipe) => (
                <button type="button" key={recipe.id} className="profile-recipe-card profile-recipe-trigger" onClick={() => openRecipe(recipe)}>
                  <FilmCanvas sourceUrl={RECIPE_SAMPLE_IMAGE} recipe={recipe.values} className="profile-recipe-photo" targetWidth={260} targetHeight={340} />
                  <span className="profile-recipe-meta">
                    <strong>{recipe.title}</strong>
                    <small>{getRecipeLookName(recipe.values)}</small>
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}

        {profile?.isSignedIn && (
          <section className="profile-section" aria-labelledby="owned-recipes">
            <h2 id="owned-recipes" className="profile-kicker">{t.profile.myRecipesTitle}</h2>
            {ownRecipes.length ? (
              <div className="profile-lines">
                {ownRecipes.map((recipe) => (
                  <button type="button" key={recipe.id} className="profile-line-row" onClick={() => openRecipe(recipe)}>
                    <span className="profile-line-copy">
                      <strong>{recipe.title}</strong>
                      <small>{getRecipeLookName(recipe.values)}</small>
                    </span>
                    <ChevronRight size={15} strokeWidth={1.7} aria-hidden="true" />
                  </button>
                ))}
              </div>
            ) : <p className="profile-note">{t.profile.myRecipesEmpty}</p>}
          </section>
        )}

        <section className="profile-section" aria-labelledby="profile-preferences">
          <h2 id="profile-preferences" className="profile-kicker">Preferences</h2>
          <div className="profile-lines">
            <div className="profile-line-row">
              <span className="profile-line-copy">
                <strong>Dual preset</strong>
                <small>Layer 2 looks together</small>
              </span>
              <div className="profile-pref-toggle" role="group" aria-label="Dual preset">
                <button type="button" aria-pressed={!dualPreset} onClick={() => { void triggerSelectionHaptic(); onToggleDualPreset(false); }}>Off</button>
                <button type="button" aria-pressed={dualPreset} onClick={() => { void triggerSelectionHaptic(); onToggleDualPreset(true); }}>
                  2× {!hasPro && <em className="capture-moat-badge">PRO</em>}
                </button>
              </div>
            </div>
            <div className="profile-line-row">
              <span className="profile-line-copy">
                <strong>Export quality</strong>
                <small>2K prints &amp; posters</small>
              </span>
              <div className="profile-pref-toggle" role="group" aria-label="Export quality">
                <button type="button" aria-pressed={exportQuality === "standard"} onClick={() => { void triggerSelectionHaptic(); onChangeExportQuality("standard"); }}>1080p</button>
                <button type="button" aria-pressed={exportQuality === "high"} onClick={() => { void triggerSelectionHaptic(); onChangeExportQuality("high"); }}>
                  2K {!hasPro && <em className="capture-moat-badge">PRO</em>}
                </button>
              </div>
            </div>
            <div className="profile-line-row">
              <span className="profile-line-copy">
                <strong>Shutter &amp; dial sound</strong>
                <small>35mm tactile audio</small>
              </span>
              <div className="profile-pref-toggle" role="group" aria-label="Camera sound">
                <button type="button" aria-pressed={!soundEnabled} onClick={() => { void triggerSelectionHaptic(); onToggleSound(false); }}>Silent</button>
                <button type="button" aria-pressed={soundEnabled} onClick={() => { void triggerSelectionHaptic(); onToggleSound(true); }}>On</button>
              </div>
            </div>
            <div className="profile-line-row">
              <span className="profile-line-copy">
                <strong>Appearance</strong>
              </span>
              <div className="profile-pref-toggle" role="group" aria-label={t.profile.appearanceLabel}>
                {themes.map((option) => (
                  <button type="button" key={option} aria-pressed={option === theme} onClick={() => { void triggerSelectionHaptic(); onChangeTheme(option); }}>
                    {t.profile.themes[option]}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>

        <footer className="profile-footer">
          <p className="profile-note profile-privacy"><ShieldCheck size={14} strokeWidth={1.7} /> {t.profile.localPrivacyNote}</p>
          <nav className="profile-inline-links" aria-label="Support and policies">
            {[
              ["Support", supportUrl],
              ["Privacy", privacyUrl],
              ["Terms", termsUrl],
            ].map(([label, href]) => (
              <a key={label} href={href} target="_blank" rel="noreferrer">
                {label} <ArrowUpRight size={13} aria-hidden="true" />
              </a>
            ))}
          </nav>
          {profile?.isSignedIn && (
            <div className="profile-account-actions">
              <button type="button" onClick={() => onUpdateProfile(null)}><LogOut size={14} /> {t.profile.signOut}</button>
              <button type="button" onClick={() => { setDeleteError(false); setDeleteOpen(true); }}><Trash2 size={14} /> {t.profile.deleteAccount}</button>
            </div>
          )}
        </footer>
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
