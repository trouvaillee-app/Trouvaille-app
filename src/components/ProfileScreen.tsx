import { useEffect, useState } from "react";
import { App as CapacitorApp } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { ArrowUpRight, ChevronRight, FileText, Images, LayoutTemplate, LifeBuoy, LogOut, ShieldCheck, Trash2 } from "lucide-react";
import { version } from "../../package.json";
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
  photoCount: number;
  onOpenRoll: () => void;
  onOpenGallery: () => void;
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
  profile, ownRecipes, savedLooks, photoCount, onOpenRoll, onOpenGallery, hasPro, onOpenPro, theme, dark,
  supportUrl, privacyUrl, termsUrl, onChangeTheme, onOpenAuth, onUpdateProfile, onOpenRecipe,
  onSelectSavedLook, onDeleteSavedLook, onAccountDeleted,
}: ProfileScreenProps) {
  const { t } = useTranslation();
  const [handle, setHandle] = useState(profile?.handle ?? "");
  const [handleStatus, setHandleStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(false);
  const [appVersion, setAppVersion] = useState(version);
  const glass = dark ? "liquid-glass" : "liquid-glass-light";

  useEffect(() => { setHandle(profile?.handle ?? ""); }, [profile?.handle]);
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let active = true;
    void CapacitorApp.getInfo().then(({ version, build }) => {
      if (active) setAppVersion(`${version} (${build})`);
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);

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
              {profile.authProvider !== "local" && <p>Signed in with {profile.authProvider === "apple" ? "Apple" : "Google"}</p>}
              <form className="profile-handle" onSubmit={(event) => { event.preventDefault(); void saveHandle(); }}>
                <label className="sr-only" htmlFor="profile-handle">{t.profile.handleLabel}</label>
                <span aria-hidden="true">@</span>
                <input
                  id="profile-handle"
                  type="text"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={handle}
                  onChange={(event) => { setHandle(event.target.value); setHandleStatus("idle"); }}
                />
                <button type="submit" className="control-primary" disabled={handleStatus === "saving" || handle.trim() === profile.handle}>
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
          <span>{hasPro ? "Active" : "Plans & restore"} <ChevronRight size={15} aria-hidden="true" /></span>
        </button>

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

        <section aria-labelledby="profile-library">
          <h2 id="profile-library" className="profile-section-title">Studio</h2>
          <div className={`${glass} profile-list`}>
            <button type="button" onClick={onOpenRoll}>
              <span className="profile-row-label">
                <Images size={17} aria-hidden="true" />
                <span><strong>Photo library</strong><small>{photoCount} {photoCount === 1 ? "photo" : "photos"}</small></span>
              </span>
              <ChevronRight size={16} aria-hidden="true" />
            </button>
            <button type="button" onClick={onOpenGallery}>
              <span className="profile-row-label"><LayoutTemplate size={17} aria-hidden="true" /> <strong>Browse templates</strong></span>
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          </div>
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

        {profile?.isSignedIn && (
          <section aria-labelledby="profile-account-settings">
            <h2 id="profile-account-settings" className="profile-section-title">Account</h2>
            <div className={`${glass} profile-list`}>
              <button type="button" onClick={() => onUpdateProfile(null)}>
                <span className="profile-row-label"><LogOut size={17} aria-hidden="true" /> {t.profile.signOut}</span>
              </button>
              <button type="button" className="profile-delete-action" onClick={() => { setDeleteError(false); setDeleteOpen(true); }}>
                <span className="profile-row-label"><Trash2 size={17} aria-hidden="true" /> {t.profile.deleteAccount}</span>
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            </div>
          </section>
        )}
        <section aria-labelledby="profile-support">
          <h2 id="profile-support" className="profile-section-title">Help & privacy</h2>
          <nav className={`${glass} profile-resource-links`} aria-label="Support and policies">
            {[
              { label: "Support", href: supportUrl, Icon: LifeBuoy },
              { label: "Privacy Policy", href: privacyUrl, Icon: ShieldCheck },
              { label: "Terms of Use", href: termsUrl, Icon: FileText },
            ].map(({ label, href, Icon }) => (
              <a key={label} href={href} target="_blank" rel="noreferrer">
                <span className="profile-row-label"><Icon size={17} aria-hidden="true" /> {label}</span>
                <ArrowUpRight size={15} aria-hidden="true" />
              </a>
            ))}
          </nav>
          <p className="profile-note profile-privacy"><ShieldCheck size={16} aria-hidden="true" /> {t.profile.localPrivacyNote}</p>
        </section>
        <p className="profile-version">Trouvaille {appVersion}</p>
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
