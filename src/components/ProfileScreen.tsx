import { useEffect, useRef, useState } from "react";
import { App as CapacitorApp } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import {
  Aperture,
  ArrowUpRight,
  Check,
  ChevronRight,
  Copy,
  FileText,
  Film,
  FlipHorizontal2,
  Images,
  LayoutTemplate,
  LogIn,
  LogOut,
  Scan,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Vibrate,
  Volume2,
} from "lucide-react";
import { version } from "../../package.json";
import type {
  CreatorProfile,
  FilmRollSession,
  FilmStockId,
  FinderStyle,
  RecipeValues,
  RollPhotoItem,
  SavedLookPreset,
  ThemePreference,
} from "@/types";
import { getRecipeLookName } from "@/lib/cameraLooks";
import { parseCubeLutFile, encodeLut33ToBase64 } from "@/lib/cubeLutParser";
import { getFilmStock } from "@/lib/filmStocks";
import { MANAGE_APP_STORE_SUBSCRIPTIONS_URL } from "@/lib/proBilling";
import type { ProPaywallContext } from "@/lib/proCatalog";
import { decodeRecipeCode, encodeRecipeCode } from "@/lib/recipeCard";
import { deleteUserAccount, updateCreatorHandle } from "@/lib/supabase";
import { triggerHaptic, triggerSelectionHaptic, triggerSuccessHaptic } from "@/lib/haptics";
import { useTranslation } from "@/lib/i18n";
import { RECIPE_SAMPLE_IMAGE } from "@/lib/samplePhotos";
import { FilmCanvas } from "./FilmCanvas";
import { GlassSheet } from "./GlassSheet";
import "./ProfileScreen.reform.css";

interface ProfileScreenProps {
  profile: CreatorProfile | null;
  savedLooks: SavedLookPreset[];
  photoCount: number;
  rollCount?: number;
  pieceCount?: number;
  latestPhoto?: RollPhotoItem;
  activeRoll?: FilmRollSession;
  parkedRolls?: FilmRollSession[];
  finderStyle?: FinderStyle;
  mirrorCamera?: boolean;
  soundEnabled?: boolean;
  hapticsEnabled?: boolean;
  preserveCameraSettings?: boolean;
  highResExport?: boolean;
  colophonEnabled?: boolean;
  onChangeFinderStyle?: (style: FinderStyle) => void;
  onToggleMirror?: (enabled: boolean) => void;
  onToggleSound?: (enabled: boolean) => void;
  onToggleHaptics?: (enabled: boolean) => void;
  onTogglePreserveCameraSettings?: (enabled: boolean) => void;
  onToggleHighResExport?: (enabled: boolean) => void;
  onToggleColophon?: (enabled: boolean) => void;
  onImportLook?: (name: string, recipe: RecipeValues, customLut?: { data: string; name?: string }) => void;
  onResumeParkedRoll?: (stock: FilmStockId) => void;
  onOpenContactSheet?: () => void;
  onOpenRoll: () => void;
  onOpenGallery: () => void;
  hasPro: boolean;
  onOpenPro: (context?: ProPaywallContext) => void;
  theme: ThemePreference;
  dark: boolean;
  supportUrl: string;
  privacyUrl: string;
  termsUrl: string;
  onChangeTheme: (theme: ThemePreference) => void;
  onOpenAuth: () => void;
  onUpdateProfile: (profile: CreatorProfile | null) => void;
  onSelectSavedLook?: (look: SavedLookPreset) => void;
  onDeleteSavedLook?: (id: string) => void;
  onAccountDeleted: () => void;
}

const themes = ["system", "light", "dark"] as const;

export function ProfileScreen({
  profile,
  savedLooks,
  photoCount,
  rollCount = 1,
  pieceCount = 0,
  latestPhoto,
  activeRoll,
  parkedRolls = [],
  finderStyle = "glass",
  mirrorCamera = true,
  soundEnabled = true,
  hapticsEnabled = true,
  preserveCameraSettings = false,
  highResExport = false,
  colophonEnabled = true,
  onChangeFinderStyle,
  onToggleMirror,
  onToggleSound,
  onToggleHaptics,
  onTogglePreserveCameraSettings,
  onToggleHighResExport,
  onToggleColophon,
  onImportLook,
  onResumeParkedRoll,
  onOpenContactSheet,
  onOpenRoll,
  onOpenGallery,
  hasPro,
  onOpenPro,
  theme,
  dark,
  supportUrl,
  privacyUrl,
  termsUrl,
  onChangeTheme,
  onOpenAuth,
  onUpdateProfile,
  onSelectSavedLook,
  onDeleteSavedLook,
  onAccountDeleted,
}: ProfileScreenProps) {
  const { t } = useTranslation();
  const [handle, setHandle] = useState(profile?.handle ?? "");
  const [editingHandle, setEditingHandle] = useState(false);
  const [handleStatus, setHandleStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [looksSheetOpen, setLooksSheetOpen] = useState(false);
  const [trv1FormOpen, setTrv1FormOpen] = useState(false);
  const [settingsSheetOpen, setSettingsSheetOpen] = useState(false);
  const [deletingProfileId, setDeletingProfileId] = useState<string | null>(null);
  const [deleteConfirmed, setDeleteConfirmed] = useState(false);
  const [appleAccessNeedsRemoval, setAppleAccessNeedsRemoval] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(false);
  const [copiedLookId, setCopiedLookId] = useState<string>();
  const [recipeCodeInput, setRecipeCodeInput] = useState("");
  const [recipeCodeError, setRecipeCodeError] = useState("");
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const deletePending = useRef(false);
  const cubeInputRef = useRef<HTMLInputElement>(null);
  const [appVersion, setAppVersion] = useState(version);
  const appearance = dark ? "dark" : "light";

  const activeStock = activeRoll ? getFilmStock(activeRoll.stock) : undefined;
  const heroBgSrc = latestPhoto ? (latestPhoto.previewDataUrl ?? latestPhoto.originalDataUrl) : RECIPE_SAMPLE_IMAGE;

  useEffect(() => { setHandle(profile?.handle ?? ""); }, [profile?.handle]);
  useEffect(() => { setHeroImgFailed(false); }, [heroBgSrc]);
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
      setEditingHandle(false);
      void triggerSuccessHaptic();
    } catch {
      setHandleStatus("error");
    }
  };

  const deleteAccount = async () => {
    if (!profile || deletingProfileId !== profile.id || !deleteConfirmed || deletePending.current) return;
    deletePending.current = true;
    setDeleting(true);
    setDeleteError(false);
    try {
      const linkedToApple = await deleteUserAccount(profile);
      setDeletingProfileId(null);
      setAppleAccessNeedsRemoval(linkedToApple);
      onAccountDeleted();
    } catch {
      setDeleteError(true);
    } finally {
      deletePending.current = false;
      setDeleting(false);
    }
  };

  const handleCubeImport = async (file: File) => {
    if (!onImportLook) return;
    try {
      const parsed = parseCubeLutFile(await file.text());
      const customLutData = encodeLut33ToBase64(parsed.lut33);
      const name = parsed.title || file.name.replace(/\.cube$/i, "");
      const recipe: RecipeValues = {
        stock: "aster-400",
        base: "original",
        light: 50,
        color: 50,
        grain: 24,
        fade: 0,
        dateStamp: false,
        engineVersion: 3,
        customLutData,
        customLutName: name,
      };
      setRecipeCodeError("");
      onImportLook(name, recipe, { data: customLutData, name });
      void triggerSuccessHaptic();
    } catch {
      setRecipeCodeError("Couldn't read that .cube LUT file.");
      setLooksSheetOpen(true);
    }
  };

  const handleImportCode = () => {
    if (!onImportLook) return;
    const decoded = decodeRecipeCode(recipeCodeInput);
    if (!decoded) {
      setRecipeCodeError("Paste a valid TRV1 recipe code.");
      return;
    }
    onImportLook(decoded.name, decoded.recipe);
    setRecipeCodeInput("");
    setRecipeCodeError("");
    setTrv1FormOpen(false);
    void triggerSuccessHaptic();
  };

  const contactSheetMeta = activeRoll && activeStock
    ? `${activeStock.name} · ${activeRoll.frameIds.length}/${activeRoll.frameLimit}`
    : `${photoCount} ${photoCount === 1 ? "frame" : "frames"}`;

  const savedLooksMeta = savedLooks.length > 0
    ? `${savedLooks.length} ${savedLooks.length === 1 ? "look" : "looks"} · .cube`
    : ".cube · TRV1";

  const hasInstrumentSettings = Boolean(
    onChangeFinderStyle
      || onToggleMirror
      || onToggleSound
      || onToggleHaptics
      || onTogglePreserveCameraSettings
      || onToggleHighResExport,
  );

  return (
    <main
      className="profile-screen profile-spatial"
      data-appearance={appearance}
      aria-label={t.profile.title}
    >
      {/* Full-screen color-matched heavily blurred ambient backdrop */}
      <div className="profile-spatial-ambient" aria-hidden="true">
        {!heroImgFailed && (
          <img
            src={heroBgSrc}
            alt=""
            className="profile-spatial-ambient-img"
            onError={() => setHeroImgFailed(true)}
          />
        )}
        <div className="profile-spatial-ambient-tint" />
      </div>

      <div className="profile-spatial-scroll">
        <div className="profile-spatial-top-scrim" aria-hidden="true" />

        {/* Top ~38% crisp gallery photo seamlessly dissolving into spatial canvas */}
        <header className="profile-spatial-hero">
          {!heroImgFailed && (
            <img
              src={heroBgSrc}
              alt=""
              fetchPriority="high"
              className="profile-spatial-hero-img"
              onError={() => setHeroImgFailed(true)}
            />
          )}
        </header>

        {/* Centered floating studio identity + single unified 3-row Liquid Glass group */}
        <div className="profile-spatial-content">
          <h1 className="profile-spatial-title">
            {profile?.isSignedIn ? profile.name : "Your studio"}
          </h1>

          <div className="profile-spatial-actions">
            {profile?.isSignedIn ? (
              <button
                type="button"
                className="profile-account-chip"
                aria-expanded={editingHandle}
                onClick={() => {
                  setEditingHandle((v) => !v);
                  void triggerSelectionHaptic();
                }}
              >
                <span>@{profile.handle || "set-handle"}</span>
              </button>
            ) : (
              <button
                type="button"
                className="profile-signin-pill"
                onClick={() => {
                  void triggerSelectionHaptic();
                  onOpenAuth();
                }}
              >
                Sign in
              </button>
            )}
            <button
              type="button"
              className="profile-pro-chip"
              data-active={hasPro ? "true" : "false"}
              onClick={() => {
                void triggerSelectionHaptic();
                onOpenPro();
              }}
            >
              <Sparkles size={13} aria-hidden="true" />
              <span>{hasPro ? "Pro active" : "Pro"}</span>
            </button>
          </div>

          {profile?.isSignedIn && editingHandle && (
            <form
              className="profile-spatial-handle-form"
              onSubmit={(event) => {
                event.preventDefault();
                void saveHandle();
              }}
            >
              <label className="sr-only" htmlFor="profile-handle">{t.profile.handleLabel}</label>
              <span aria-hidden="true">@</span>
              <input
                id="profile-handle"
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                value={handle}
                onChange={(event) => {
                  setHandle(event.target.value);
                  setHandleStatus("idle");
                }}
              />
              <button
                type="submit"
                className="profile-spatial-handle-save"
                disabled={handleStatus === "saving" || handle.trim() === profile.handle}
              >
                {handleStatus === "saving" ? "Saving..." : handleStatus === "saved" ? t.profile.handleSaved : t.profile.saveHandle}
              </button>
            </form>
          )}
          {handleStatus === "error" && (
            <p className="profile-spatial-handle-error" role="alert">
              Couldn't save the handle. Try again.
            </p>
          )}

          {/* Compact single-line translucent Liquid Glass stat pill */}
          <div className="profile-stat-pill" role="group" aria-label="Darkroom ledger">
            <button type="button" onClick={onOpenRoll}>
              <strong>{photoCount}</strong>
              <span>{photoCount === 1 ? "Frame" : "Frames"}</span>
            </button>
            <span className="profile-stat-dot" aria-hidden="true" />
            <button type="button" onClick={onOpenRoll}>
              <strong>{rollCount}</strong>
              <span>{rollCount === 1 ? "Roll" : "Rolls"}</span>
            </button>
            <span className="profile-stat-dot" aria-hidden="true" />
            <button
              type="button"
              onClick={() => {
                setRecipeCodeError("");
                setLooksSheetOpen(true);
                void triggerSelectionHaptic();
              }}
            >
              <strong>{savedLooks.length}</strong>
              <span>{savedLooks.length === 1 ? "Look" : "Looks"}</span>
            </button>
          </div>

          {/* ONE Unified Frosted Liquid Glass 3-Row Group */}
          <section className="profile-unified-group" aria-label="Studio controls">
            <button
              type="button"
              className="profile-unified-row"
              onClick={() => {
                void triggerSelectionHaptic();
                if (onOpenContactSheet) onOpenContactSheet();
                else onOpenRoll();
              }}
            >
              <span className="profile-unified-left">
                <Film size={16} strokeWidth={1.65} aria-hidden="true" />
                <span>Contact Sheet</span>
              </span>
              <span className="profile-unified-right">
                <span className="profile-unified-meta">{contactSheetMeta}</span>
                <ChevronRight size={14} aria-hidden="true" />
              </span>
            </button>

            <button
              type="button"
              className="profile-unified-row"
              onClick={() => {
                setRecipeCodeError("");
                setLooksSheetOpen(true);
                void triggerSelectionHaptic();
              }}
            >
              <span className="profile-unified-left">
                <Upload size={16} strokeWidth={1.65} aria-hidden="true" />
                <span>Saved Looks &amp; LUTs</span>
              </span>
              <span className="profile-unified-right">
                <span className="profile-unified-meta">{savedLooksMeta}</span>
                <ChevronRight size={14} aria-hidden="true" />
              </span>
            </button>

            <button
              type="button"
              className="profile-unified-row"
              onClick={() => {
                setSettingsSheetOpen(true);
                void triggerSelectionHaptic();
              }}
            >
              <span className="profile-unified-left">
                <Settings size={16} strokeWidth={1.65} aria-hidden="true" />
                <span>Settings &amp; Privacy</span>
              </span>
              <span className="profile-unified-right">
                <span className="profile-unified-meta">Appearance · Camera · Legal</span>
                <ChevronRight size={14} aria-hidden="true" />
              </span>
            </button>
          </section>

          {/* Subtle quiet legal links directly visible on Profile for App Store review */}
          <nav className="profile-quiet-legal" aria-label="Legal and support">
            <a href={termsUrl} target="_blank" rel="noreferrer">Terms</a>
            <span aria-hidden="true">·</span>
            <a href={privacyUrl} target="_blank" rel="noreferrer">Privacy</a>
            <span aria-hidden="true">·</span>
            <a href={supportUrl} target="_blank" rel="noreferrer">Support</a>
          </nav>
        </div>
      </div>

      {/* Saved Looks & LUTs Liquid Glass Sheet */}
      {looksSheetOpen && (
        <GlassSheet
          title="Saved Looks & LUTs"
          className="profile-sheet"
          appearance={appearance}
          onClose={() => {
            setLooksSheetOpen(false);
            setTrv1FormOpen(false);
            setRecipeCodeError("");
          }}
        >
          <div className="profile-sheet-body">
            {onImportLook && (
              <>
                <input
                  ref={cubeInputRef}
                  type="file"
                  accept=".cube,text/plain"
                  hidden
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) void handleCubeImport(file);
                  }}
                />
                <div className="profile-looks-import-bar">
                  <button
                    type="button"
                    className="profile-looks-import-btn"
                    onClick={() => {
                      setRecipeCodeError("");
                      if (!hasPro) {
                        onOpenPro({ source: "lut", itemName: "Custom .cube LUT" });
                        return;
                      }
                      cubeInputRef.current?.click();
                    }}
                  >
                    <Upload size={14} aria-hidden="true" />
                    <span>Import .cube</span>
                    {!hasPro && <em className="pro-chip-badge is-inline" aria-hidden="true">PRO</em>}
                  </button>
                  <button
                    type="button"
                    className="profile-looks-import-btn"
                    aria-expanded={trv1FormOpen}
                    onClick={() => {
                      setRecipeCodeError("");
                      setTrv1FormOpen((open) => !open);
                      void triggerSelectionHaptic();
                    }}
                  >
                    <Aperture size={14} aria-hidden="true" />
                    <span>Import TRV1</span>
                  </button>
                </div>

                {trv1FormOpen && (
                  <div className="profile-trv1-panel">
                    <label htmlFor="trv1-code-input">
                      Paste a shared TRV1 recipe string to save it into your looks.
                    </label>
                    <input
                      id="trv1-code-input"
                      type="text"
                      className="profile-code-input"
                      placeholder="TRV1:..."
                      value={recipeCodeInput}
                      onChange={(event) => {
                        setRecipeCodeInput(event.target.value);
                        setRecipeCodeError("");
                      }}
                    />
                    {recipeCodeError && (
                      <p role="alert" className="profile-handle-error">{recipeCodeError}</p>
                    )}
                    <div className="profile-trv1-actions">
                      <button
                        type="button"
                        className="control-quiet"
                        onClick={() => {
                          setTrv1FormOpen(false);
                          setRecipeCodeError("");
                        }}
                      >
                        Cancel
                      </button>
                      <button type="button" className="control-primary" onClick={handleImportCode}>
                        Import look
                      </button>
                    </div>
                  </div>
                )}

                {recipeCodeError && !trv1FormOpen && (
                  <p role="alert" className="profile-handle-error">{recipeCodeError}</p>
                )}
              </>
            )}

            {savedLooks.length > 0 ? (
              <div className="profile-studio">
                {savedLooks.map((look) => {
                  const isCopied = copiedLookId === look.id;
                  return (
                    <div key={look.id} className="profile-recipe-card">
                      <button
                        type="button"
                        className="profile-recipe-trigger"
                        aria-label={`Try saved look ${look.name}`}
                        onClick={() => {
                          void triggerHaptic("light");
                          setLooksSheetOpen(false);
                          onSelectSavedLook?.(look);
                        }}
                      >
                        <FilmCanvas
                          sourceUrl={heroBgSrc}
                          recipe={look.recipe}
                          className="profile-recipe-photo"
                          targetWidth={260}
                          targetHeight={340}
                        />
                        <span className="liquid-glass profile-recipe-caption">
                          <strong>{look.name}</strong>
                          <small>{look.customLutName ?? getRecipeLookName(look.recipe)}</small>
                        </span>
                      </button>
                      <button
                        type="button"
                        className="capture-saved-copy"
                        aria-label={`Copy TRV1 code for ${look.name}`}
                        onClick={() => {
                          const code = encodeRecipeCode(look.name, look.recipe);
                          void navigator.clipboard?.writeText(code).catch(() => undefined);
                          setCopiedLookId(look.id);
                          window.setTimeout(
                            () => setCopiedLookId((cur) => (cur === look.id ? undefined : cur)),
                            1400,
                          );
                          void triggerSelectionHaptic();
                        }}
                      >
                        {isCopied ? <Check size={11} aria-hidden="true" /> : <Copy size={11} aria-hidden="true" />}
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
                  );
                })}
              </div>
            ) : (
              <p className="profile-sheet-note">
                Save a look from the camera or Develop, or import a .cube LUT or TRV1 recipe code.
              </p>
            )}
          </div>
        </GlassSheet>
      )}

      {/* Settings & Privacy Liquid Glass Sheet — Full Compliance & Controls */}
      {settingsSheetOpen && (
        <GlassSheet
          title="Settings & Privacy"
          className="profile-sheet"
          appearance={appearance}
          footer={<p className="profile-sheet-version">Trouvaille {appVersion}</p>}
          onClose={() => setSettingsSheetOpen(false)}
        >
          <div className="profile-sheet-body">
            {/* Appearance */}
            <section className="profile-sheet-section" aria-labelledby="profile-settings-appearance">
              <h3 id="profile-settings-appearance" className="profile-sheet-kicker">
                {t.profile.appearanceLabel}
              </h3>
              <div className="profile-sheet-segment" role="group" aria-label={t.profile.appearanceLabel}>
                {themes.map((option) => (
                  <button
                    type="button"
                    key={option}
                    aria-pressed={option === theme}
                    onClick={() => {
                      void triggerSelectionHaptic();
                      onChangeTheme(option);
                    }}
                  >
                    {t.profile.themes[option]}
                  </button>
                ))}
              </div>
            </section>

            {/* Instrument / Camera Settings */}
            {hasInstrumentSettings && (
              <section className="profile-sheet-section" aria-labelledby="profile-settings-instrument">
                <h3 id="profile-settings-instrument" className="profile-sheet-kicker">
                  Instrument
                </h3>
                <div className="profile-sheet-group">
                  {onChangeFinderStyle && (
                    <button
                      type="button"
                      className="profile-sheet-row"
                      onClick={() => {
                        onChangeFinderStyle(finderStyle === "rangefinder" ? "glass" : "rangefinder");
                        void triggerSelectionHaptic();
                      }}
                    >
                      <span className="profile-sheet-row-label">
                        <Scan size={15} aria-hidden="true" />
                        <strong>Viewfinder</strong>
                      </span>
                      <span className="profile-sheet-row-value">
                        {finderStyle === "rangefinder" ? "Rangefinder" : "Liquid Glass"}
                      </span>
                    </button>
                  )}
                  {onToggleMirror && (
                    <button
                      type="button"
                      className="profile-sheet-row"
                      aria-pressed={mirrorCamera}
                      onClick={() => {
                        onToggleMirror(!mirrorCamera);
                        void triggerSelectionHaptic();
                      }}
                    >
                      <span className="profile-sheet-row-label">
                        <FlipHorizontal2 size={15} aria-hidden="true" />
                        <strong>Mirror front camera</strong>
                      </span>
                      <span className="profile-sheet-row-value">{mirrorCamera ? "On" : "Off"}</span>
                    </button>
                  )}
                  {onToggleSound && (
                    <button
                      type="button"
                      className="profile-sheet-row"
                      aria-pressed={soundEnabled}
                      onClick={() => {
                        onToggleSound(!soundEnabled);
                        void triggerSelectionHaptic();
                      }}
                    >
                      <span className="profile-sheet-row-label">
                        <Volume2 size={15} aria-hidden="true" />
                        <strong>Shutter acoustics</strong>
                      </span>
                      <span className="profile-sheet-row-value">{soundEnabled ? "On" : "Off"}</span>
                    </button>
                  )}
                  {onToggleHaptics && (
                    <button
                      type="button"
                      className="profile-sheet-row"
                      aria-pressed={hapticsEnabled}
                      onClick={() => {
                        onToggleHaptics(!hapticsEnabled);
                        void triggerSelectionHaptic();
                      }}
                    >
                      <span className="profile-sheet-row-label">
                        <Vibrate size={15} aria-hidden="true" />
                        <strong>Tactile haptics</strong>
                      </span>
                      <span className="profile-sheet-row-value">{hapticsEnabled ? "On" : "Off"}</span>
                    </button>
                  )}
                  {onTogglePreserveCameraSettings && (
                    <button
                      type="button"
                      className="profile-sheet-row"
                      aria-pressed={preserveCameraSettings}
                      onClick={() => {
                        onTogglePreserveCameraSettings(!preserveCameraSettings);
                        void triggerSelectionHaptic();
                      }}
                    >
                      <span className="profile-sheet-row-label">
                        <Aperture size={15} aria-hidden="true" />
                        <strong>Preserve camera settings</strong>
                      </span>
                      <span className="profile-sheet-row-value">
                        {preserveCameraSettings ? "On" : "Off"}
                      </span>
                    </button>
                  )}
                  {onToggleHighResExport && (
                    <button
                      type="button"
                      className="profile-sheet-row"
                      aria-pressed={highResExport}
                      onClick={() => {
                        onToggleHighResExport(!highResExport);
                        void triggerSelectionHaptic();
                      }}
                    >
                      <span className="profile-sheet-row-label">
                        <Sparkles size={15} aria-hidden="true" />
                        <strong>Full-res 3200px export</strong>
                      </span>
                      <span className="profile-sheet-row-value">
                        {highResExport ? "On" : hasPro ? "Off" : "Pro"}
                      </span>
                    </button>
                  )}
                </div>
              </section>
            )}

            {/* Membership & Studio */}
            <section className="profile-sheet-section" aria-labelledby="profile-settings-studio">
              <h3 id="profile-settings-studio" className="profile-sheet-kicker">
                Subscription &amp; Studio
              </h3>
              <div className="profile-sheet-group">
                <button
                  type="button"
                  className="profile-sheet-row"
                  onClick={() => {
                    setSettingsSheetOpen(false);
                    void triggerSelectionHaptic();
                    onOpenPro();
                  }}
                >
                  <span className="profile-sheet-row-label">
                    <Sparkles size={15} aria-hidden="true" />
                    <span>
                      <strong>Trouvaille Pro</strong>
                      <span className="profile-sheet-row-sub">
                        {hasPro ? "Active · Manage membership" : "Plans & Restore Purchases"}
                      </span>
                    </span>
                  </span>
                  <span className="profile-sheet-row-value">
                    {hasPro ? "Active" : "Upgrade"}
                    <ChevronRight size={14} aria-hidden="true" />
                  </span>
                </button>
                <div className="profile-sheet-dual">
                  <button
                    type="button"
                    onClick={() => {
                      setSettingsSheetOpen(false);
                      onOpenRoll();
                    }}
                  >
                    <Images size={14} aria-hidden="true" />
                    <span>Photo library ({photoCount})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSettingsSheetOpen(false);
                      onOpenGallery();
                    }}
                  >
                    <LayoutTemplate size={14} aria-hidden="true" />
                    <span>Templates ({pieceCount})</span>
                  </button>
                </div>
                {parkedRolls.length > 0 && (
                  <div className="profile-sheet-parked" role="group" aria-label="Parked rolls">
                    <span className="profile-sheet-parked-label">Parked rolls</span>
                    <div className="profile-parked-strip">
                      {parkedRolls.map((roll) => {
                        const st = getFilmStock(roll.stock);
                        return (
                          <button
                            key={roll.id}
                            type="button"
                            className="profile-parked-pill"
                            onClick={() => {
                              setSettingsSheetOpen(false);
                              onResumeParkedRoll?.(roll.stock);
                              void triggerSelectionHaptic();
                            }}
                          >
                            <Film size={13} aria-hidden="true" />
                            <span>{st.name}</span>
                            <small>{roll.frameIds.length}/{roll.frameLimit}</small>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </section>

            {/* Account */}
            <section className="profile-sheet-section" aria-labelledby="profile-settings-account">
              <h3 id="profile-settings-account" className="profile-sheet-kicker">
                Account
              </h3>
              <div className="profile-sheet-group">
                {profile?.isSignedIn ? (
                  <>
                    {onToggleColophon && profile.handle && (
                      <button
                        type="button"
                        className="profile-sheet-row"
                        aria-pressed={colophonEnabled}
                        onClick={() => {
                          onToggleColophon(!colophonEnabled);
                          void triggerSelectionHaptic();
                        }}
                      >
                        <span className="profile-sheet-row-label">
                          <FileText size={15} aria-hidden="true" />
                          <strong>Sign prints as @{profile.handle}</strong>
                        </span>
                        <span className="profile-sheet-row-value">
                          {colophonEnabled ? "On" : "Off"}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="profile-sheet-row"
                      onClick={() => {
                        setSettingsSheetOpen(false);
                        onUpdateProfile(null);
                      }}
                    >
                      <span className="profile-sheet-row-label">
                        <LogOut size={15} aria-hidden="true" />
                        <span>{t.profile.signOut}</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="profile-sheet-row profile-delete-action"
                      onClick={() => {
                        setSettingsSheetOpen(false);
                        setDeleteError(false);
                        setDeleteConfirmed(false);
                        setDeletingProfileId(profile.id);
                      }}
                    >
                      <span className="profile-sheet-row-label">
                        <Trash2 size={15} aria-hidden="true" />
                        <span>{t.profile.deleteAccount}</span>
                      </span>
                      <ChevronRight size={15} aria-hidden="true" />
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="profile-sheet-row"
                    onClick={() => {
                      setSettingsSheetOpen(false);
                      onOpenAuth();
                    }}
                  >
                    <span className="profile-sheet-row-label">
                      <LogIn size={15} aria-hidden="true" />
                      <span>
                        <strong>Sign in</strong>
                        <span className="profile-sheet-row-sub">
                          Manage handle, Pro &amp; account deletion
                        </span>
                      </span>
                    </span>
                    <ChevronRight size={15} aria-hidden="true" />
                  </button>
                )}
              </div>
            </section>

            {/* Help & Privacy / Legal */}
            <section className="profile-sheet-section" aria-labelledby="profile-settings-legal">
              <h3 id="profile-settings-legal" className="profile-sheet-kicker">
                Help &amp; Privacy
              </h3>
              <nav className="profile-sheet-legal-grid" aria-label="Support and policies">
                <a className="profile-sheet-legal-pill" href={privacyUrl} target="_blank" rel="noreferrer">
                  <span>Privacy Policy</span>
                  <ArrowUpRight size={12} aria-hidden="true" />
                </a>
                <a className="profile-sheet-legal-pill" href={termsUrl} target="_blank" rel="noreferrer">
                  <span>Terms of Use</span>
                  <ArrowUpRight size={12} aria-hidden="true" />
                </a>
                <a className="profile-sheet-legal-pill" href={supportUrl} target="_blank" rel="noreferrer">
                  <span>Support</span>
                  <ArrowUpRight size={12} aria-hidden="true" />
                </a>
              </nav>
              <p className="profile-sheet-note">
                <ShieldCheck size={14} aria-hidden="true" />
                <span>{t.profile.localPrivacyNote}</span>
              </p>
            </section>
          </div>
        </GlassSheet>
      )}

      {/* Mandatory Apple App Review Guideline 5.1.1(v) Account Deletion Sheet */}
      {deletingProfileId && deletingProfileId === profile?.id && (
        <GlassSheet
          title={t.profile.deleteConfirmTitle}
          className="account-deletion-sheet profile-sheet"
          appearance={appearance}
          onClose={() => {
            if (!deletePending.current) setDeletingProfileId(null);
          }}
        >
          <form onSubmit={(event) => { event.preventDefault(); void deleteAccount(); }}>
            <p>{t.profile.deleteConfirmBody}</p>
            {profile.authProvider !== "local" && (
              <p>
                If you have an Apple subscription, cancel it in the App Store before deleting your account. Billing can continue after deletion.
                {" "}
                <a href={MANAGE_APP_STORE_SUBSCRIPTIONS_URL} target="_blank" rel="noreferrer">
                  Manage Apple subscriptions
                </a>
              </p>
            )}
            <label className="account-delete-consent">
              <input
                type="checkbox"
                checked={deleteConfirmed}
                disabled={deleting}
                onChange={(event) => setDeleteConfirmed(event.target.checked)}
              />
              <span>I understand that this permanently deletes my Trouvaille account.</span>
            </label>
            {deleteError && <p role="alert">Couldn't delete the account. Try again.</p>}
            <div className="editor-actions">
              <button
                type="button"
                className="control-quiet"
                disabled={deleting}
                onClick={() => setDeletingProfileId(null)}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="control-primary account-delete-confirm"
                disabled={!deleteConfirmed || deleting}
              >
                {deleting ? "Deleting..." : "Delete permanently"}
              </button>
            </div>
          </form>
        </GlassSheet>
      )}

      {appleAccessNeedsRemoval && (
        <GlassSheet
          title="Account deleted"
          className="account-deletion-sheet profile-sheet"
          appearance={appearance}
          onClose={() => setAppleAccessNeedsRemoval(false)}
        >
          <div className="account-delete-followup">
            <p>
              To remove Trouvaille's Sign in with Apple access, open Settings, tap your name, then choose Sign in with Apple. Select Trouvaille, tap Delete, and confirm Stop Using.
            </p>
            <a href="https://support.apple.com/en-us/102571" target="_blank" rel="noreferrer">
              View Apple's instructions
            </a>
            <button
              type="button"
              className="control-primary"
              onClick={() => setAppleAccessNeedsRemoval(false)}
            >
              Done
            </button>
          </div>
        </GlassSheet>
      )}
    </main>
  );
}
