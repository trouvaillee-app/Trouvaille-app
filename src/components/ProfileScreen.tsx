import { useEffect, useState } from "react";
import { ArrowUpRight, ChevronRight, Film, Layers2, LogOut, ShieldCheck, Sparkles, Trash2, Volume2 } from "lucide-react";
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
  const glass = dark ? "liquid-glass" : "liquid-glass-light";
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
        <button type="button" className={glass + " profile-pref-row w-full"} onClick={onOpenPro}>
          <span>Trouvaille Pro</span>
          <span>{hasPro ? "Active" : "View plans"}</span>
        </button>
        <section aria-label="Studio metrics" className="profile-stats-grid">
          <div className={`${glass} profile-stat-card`}>
            <strong>{stats.photosCount}</strong>
            <span>Frames</span>
          </div>
          <div className={`${glass} profile-stat-card`}>
            <strong>{stats.rollsCount}</strong>
            <span>Rolls</span>
          </div>
          <div className={`${glass} profile-stat-card`}>
            <strong>{stats.piecesCount}</strong>
            <span>Pieces</span>
          </div>
          <div className={`${glass} profile-stat-card`}>
            <strong>{stats.looksCount}</strong>
            <span>Looks</span>
          </div>
        </section>

        <section aria-labelledby="active-roll-heading">
          <h2 id="active-roll-heading" className="profile-section-title">Loaded film</h2>
          <button type="button" className={`${glass} profile-roll-card`} onClick={onOpenContactSheet}>
            <div className="profile-roll-top">
              <span className="profile-roll-name">
                <Film size={16} strokeWidth={1.7} aria-hidden="true" />
                <strong>{loadedStock.name} {loadedStock.iso}</strong>
              </span>
              <span className="profile-roll-count">
                {activeRoll.frameIds.length}/{activeRoll.frameLimit}
                <ChevronRight size={15} aria-hidden="true" />
              </span>
            </div>
            <div className="profile-roll-bar" aria-hidden="true">
              <span style={{ width: `${rollProgress}%` }} />
            </div>
            <p className="profile-roll-sub">{loadedStock.subtitle}</p>
          </button>
        </section>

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

        {curatedRecipes.length > 0 && (
          <section aria-labelledby="studio-recipes">
            <h2 id="studio-recipes" className="profile-section-title">Studio recipes</h2>
            <div className="profile-studio">
              {curatedRecipes.map((recipe) => (
                <button type="button" key={recipe.id} className="profile-recipe-card" onClick={() => openRecipe(recipe)}>
                  <FilmCanvas sourceUrl={RECIPE_SAMPLE_IMAGE} recipe={recipe.values} className="profile-recipe-photo" targetWidth={260} targetHeight={340} />
                  <span className="liquid-glass profile-recipe-caption">
                    <strong>{recipe.title}</strong>
                    <small>{getRecipeLookName(recipe.values)}</small>
                  </span>
                </button>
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

        <section aria-labelledby="profile-preferences">
          <h2 id="profile-preferences" className="profile-section-title">Camera &amp; appearance</h2>
          <div className={`${glass} profile-pref-row`}>
            <span className="profile-pref-label">
              <Layers2 size={16} strokeWidth={1.7} aria-hidden="true" />
              <span>
                <strong>Dual preset</strong>
                <small>Layer up to 2 looks at once</small>
              </span>
            </span>
            <div className="profile-pref-toggle" role="group" aria-label="Dual preset">
              <button type="button" aria-pressed={!dualPreset} onClick={() => { void triggerSelectionHaptic(); onToggleDualPreset(false); }}>Off</button>
              <button type="button" aria-pressed={dualPreset} onClick={() => { void triggerSelectionHaptic(); onToggleDualPreset(true); }}>
                2× {!hasPro && <em className="capture-moat-badge">PRO</em>}
              </button>
            </div>
          </div>
          <div className={`${glass} profile-pref-row mt-2`}>
            <span className="profile-pref-label">
              <Sparkles size={16} strokeWidth={1.7} aria-hidden="true" />
              <span>
                <strong>Export quality</strong>
                <small>2K High for razor-sharp prints</small>
              </span>
            </span>
            <div className="profile-pref-toggle" role="group" aria-label="Export quality">
              <button type="button" aria-pressed={exportQuality === "standard"} onClick={() => { void triggerSelectionHaptic(); onChangeExportQuality("standard"); }}>1080p</button>
              <button type="button" aria-pressed={exportQuality === "high"} onClick={() => { void triggerSelectionHaptic(); onChangeExportQuality("high"); }}>
                2K {!hasPro && <em className="capture-moat-badge">PRO</em>}
              </button>
            </div>
          </div>
          <div className={`${glass} profile-pref-row mt-2`}>
            <span className="profile-pref-label">
              <Volume2 size={16} strokeWidth={1.7} aria-hidden="true" />
              <span>
                <strong>Shutter &amp; dial sound</strong>
                <small>Mechanical 35mm audio feedback</small>
              </span>
            </span>
            <div className="profile-pref-toggle" role="group" aria-label="Camera sound">
              <button type="button" aria-pressed={!soundEnabled} onClick={() => { void triggerSelectionHaptic(); onToggleSound(false); }}>Silent</button>
              <button type="button" aria-pressed={soundEnabled} onClick={() => { void triggerSelectionHaptic(); onToggleSound(true); }}>On</button>
            </div>
          </div>
          <div className={`${glass} profile-theme mt-3`} role="group" aria-label={t.profile.appearanceLabel}>
            {themes.map((option) => (
              <button type="button" key={option} aria-pressed={option === theme} onClick={() => { void triggerSelectionHaptic(); onChangeTheme(option); }}>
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
