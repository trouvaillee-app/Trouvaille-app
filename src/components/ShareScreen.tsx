import { useState, type CSSProperties } from "react";
import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import { ArrowUpRight, ChevronLeft, Copy, Download, Share2 } from "lucide-react";
import type { ComposedPosterItem, CreatorProfile, SharedRecipeRecord } from "@/types";
import { getRecipeLookName } from "@/lib/cameraLooks";
import { getPosterRatio } from "@/lib/framePresets";
import { INITIAL_SHARED_RECIPES } from "@/lib/rollStorage";
import { buildRecipeShareUrl, isRecipePublishingConfigured, publishSharedRecipe } from "@/lib/supabase";
import { triggerSuccessHaptic } from "@/lib/haptics";

export function ShareScreen({ piece, published, profile, onBack, onEditInCompose, onRequestAuth, onRecipePublished, onPreviewRecipePage }: {
  piece: ComposedPosterItem;
  published?: SharedRecipeRecord;
  profile: CreatorProfile | null;
  onBack: () => void;
  onEditInCompose?: () => void;
  onRequestAuth: (onAuthenticated: (profile: CreatorProfile) => void) => void;
  onRecipePublished: (record: SharedRecipeRecord) => void;
  onPreviewRecipePage: (record: SharedRecipeRecord) => void;
}) {
  const lookName = getRecipeLookName(piece.recipe);
  const [title, setTitle] = useState(piece.title);
  const [allowRemix, setAllowRemix] = useState(true);
  const [publishing, setPublishing] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const link = published ? buildRecipeShareUrl(published.slug) : "";
  const fileName = `${piece.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "trouvaille"}.jpg`;
  const native = Capacitor.isNativePlatform();
  const isCloudSignedIn = Boolean(profile?.isSignedIn && profile.authProvider !== "local");
  const canPublish = isRecipePublishingConfigured && (native || isCloudSignedIn);
  const artStyle = { "--art-ratio": getPosterRatio(piece.aspect) } as CSSProperties;

  const sharePoster = async () => {
    if (sharing) return;
    setError("");
    setFeedback("");
    setSharing(true);
    try {
      if (native) {
        const encoded = piece.renderedDataUrl.split(",")[1];
        if (!encoded) throw new Error("Image could not be opened");
        const path = `trouvaille-share/${fileName}`;
        const { uri } = await Filesystem.writeFile({ path, data: encoded, directory: Directory.Cache, recursive: true });
        try {
          await Share.share({ title: piece.title, files: [uri], url: link || undefined });
        } finally {
          await Filesystem.deleteFile({ path, directory: Directory.Cache }).catch(() => undefined);
        }
        return;
      }
      const download = document.createElement("a");
      download.href = piece.renderedDataUrl;
      download.download = fileName;
      download.click();
      setFeedback("Download started.");
    } catch (err) {
      if (err instanceof Error && /abort|cancel/i.test(`${err.name} ${err.message}`)) return;
      setError("Couldn’t share this image. Try again.");
    } finally {
      setSharing(false);
    }
  };

  const publish = async (author: CreatorProfile) => {
    if (publishing) return;
    setPublishing(true);
    setFeedback("");
    setError("");
    try {
      const parentRecipe = INITIAL_SHARED_RECIPES.some((record) => record.id === piece.parentRecipe?.recipeId)
        ? undefined
        : piece.parentRecipe;
      const record = await publishSharedRecipe({ title, values: piece.recipe, allowRemix, author, parentRecipe });
      onRecipePublished(record);
      setFeedback("Recipe published.");
      void triggerSuccessHaptic();
    } catch {
      setError("Couldn’t publish the recipe. Your image is ready to share.");
    } finally {
      setPublishing(false);
    }
  };

  const preview = () => onPreviewRecipePage(published ?? {
    id: "draft_preview", slug: "", title: title.trim() || piece.title,
    authorId: profile?.id ?? "", authorName: profile?.name ?? "", authorHandle: profile?.handle ?? "",
    parentRecipe: piece.parentRecipe, values: piece.recipe, allowRemix, remixCount: 0, createdAt: piece.createdAt,
  });

  return (
    <main className="screen-dark-locked editor-screen">
      <div className="editor-content">
        <img className="editor-ambience" src={piece.renderedDataUrl} alt="" />
        <header className="editor-header">
          <button type="button" className="liquid-glass liquid-circle" onClick={onBack} aria-label="Back"><ChevronLeft size={19} /></button>
          <h1>Share</h1>
          {onEditInCompose ? (
            <button type="button" className="liquid-glass liquid-pill" onClick={onEditInCompose}>
              Edit
            </button>
          ) : <span aria-hidden="true" />}
        </header>

        <div className="editor-stage">
          <img className="editor-art share-paper" src={piece.renderedDataUrl} alt={piece.title || "Untitled print"} style={artStyle} />
        </div>
        <button type="button" className="control-primary mb-3" disabled={sharing} onClick={() => void sharePoster()}>
          {native ? <Share2 size={17} /> : <Download size={17} />}
          {sharing ? "Preparing image…" : native ? "Share image" : "Export image"}
        </button>

        {piece.layout === "poster" && <section className="editor-panel liquid-glass share-recipe" aria-label="Recipe settings">
          <div className="flex flex-wrap items-center justify-between gap-x-2">
            <h2>{published ? "Published recipe" : "Recipe draft"}</h2>
            <button type="button" className="liquid-pill px-1 text-white/85" onClick={preview}>Preview <ArrowUpRight size={15} /></button>
          </div>
          {published ? (
            <button
              type="button"
              className="share-link"
              onClick={async () => {
                setError("");
                try {
                  await navigator.clipboard.writeText(link);
                  setFeedback("Link copied.");
                } catch {
                  setFeedback("");
                  setError("Couldn’t copy the link. You can select it below.");
                }
              }}
            >
              <Copy size={17} className="shrink-0" /> <span>Copy recipe link</span>
            </button>
          ) : (
            <>
              <div className="editor-field">
                <label htmlFor="recipe-name">Name</label>
                <input id="recipe-name" maxLength={48} value={title} disabled={publishing} onChange={(event) => setTitle(event.target.value)} />
              </div>
              <button type="button" className="share-remix" role="switch" aria-checked={allowRemix} disabled={publishing} onClick={() => setAllowRemix(!allowRemix)}>
                <span>Allow remixes</span><span className="share-switch" aria-hidden="true" />
              </button>
              {canPublish ? (
                <button
                  type="button"
                  className="control-quiet w-full"
                  disabled={publishing}
                  onClick={() => {
                    if (isCloudSignedIn && profile) void publish(profile);
                    else onRequestAuth((author) => void publish(author));
                  }}
                >
                  {publishing ? "Publishing…" : isCloudSignedIn ? "Publish recipe" : "Sign in to publish"}
                </button>
              ) : (
                <p className="editor-note">Recipe publishing is unavailable in this build.</p>
              )}
            </>
          )}
          {link && <a className="selectable-text editor-note break-all" href={link} target="_blank" rel="noreferrer">{link}</a>}
          <p className="editor-note">{piece.recipe.base === "original" ? lookName : `Shot on ${lookName}`}</p>
        </section>}
        {feedback && <p className="editor-note mt-2" role="status">{feedback}</p>}
        {error && <p className="editor-note mt-2 text-white" role="alert">{error}</p>}
      </div>
    </main>
  );
}
