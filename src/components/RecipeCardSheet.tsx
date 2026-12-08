import { useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import { Check, Copy, Download, Share2 } from "lucide-react";
import type { RecipeValues } from "@/types";
import { getRecipeLookName } from "@/lib/cameraLooks";
import {
  buildRecipeWebShareUrl,
  encodeRecipeCode,
  renderRecipeCardToDataUrl,
  type RecipeCardTheme,
} from "@/lib/recipeCard";
import { trackFunnelEvent } from "@/lib/supabase";
import { saveImageToGallery } from "@/lib/saveToGallery";
import { triggerSelectionHaptic, triggerSuccessHaptic } from "@/lib/haptics";
import { GlassSheet } from "./GlassSheet";

export function RecipeCardSheet({
  photoUrl,
  recipe,
  initialName,
  authorHandle,
  capturedAt,
  appearance = "dark",
  onClose,
}: {
  photoUrl: string;
  recipe: RecipeValues;
  initialName?: string;
  authorHandle?: string;
  capturedAt?: string;
  appearance?: "dark" | "light";
  onClose: () => void;
}) {
  const isLight = appearance === "light";
  const defaultTitle = initialName?.trim() || getRecipeLookName(recipe, false);
  const [title, setTitle] = useState(defaultTitle);
  const [theme, setTheme] = useState<RecipeCardTheme>("dark");
  const [previewUrl, setPreviewUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let alive = true;
    const timer = window.setTimeout(() => {
      void renderRecipeCardToDataUrl({
        photoUrl,
        name: title.trim() || defaultTitle,
        recipe,
        authorHandle,
        theme,
        capturedAt,
      }).then((url) => {
        if (alive) setPreviewUrl(url);
      });
    }, 120);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [photoUrl, title, defaultTitle, recipe, authorHandle, theme, capturedAt]);

  async function ensureCard(): Promise<string> {
    if (previewUrl) return previewUrl;
    return renderRecipeCardToDataUrl({
      photoUrl,
      name: title.trim() || defaultTitle,
      recipe,
      authorHandle,
      theme,
      capturedAt,
    });
  }

  async function handleSave() {
    if (busy) return;
    setBusy(true);
    setStatus("");
    try {
      const dataUrl = await ensureCard();
      if (!dataUrl) throw new Error("Empty card render");
      const slug = (title.trim() || "recipe").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 28) || "recipe";
      const res = await saveImageToGallery(dataUrl, `trouvaille-${slug}-card.jpg`, { format: "jpeg" });
      if (!res.saved) throw new Error("Save failed");
      void triggerSuccessHaptic();
      setStatus(res.target === "photos" ? "Saved to Photos" : "Saved");
    } catch {
      setStatus("Could not save card.");
    } finally {
      setBusy(false);
    }
  }

  async function handleShare() {
    if (busy) return;
    setBusy(true);
    setStatus("");
    try {
      const dataUrl = await ensureCard();
      if (!dataUrl) throw new Error("Empty card render");
      const shareUrl = buildRecipeWebShareUrl(title.trim() || defaultTitle, recipe);
      if (Capacitor.isNativePlatform()) {
        const path = `trouvaille-cards/${crypto.randomUUID()}.jpg`;
        const { uri } = await Filesystem.writeFile({
          path,
          data: dataUrl.split(",")[1],
          directory: Directory.Cache,
          recursive: true,
        });
        try {
          await Share.share({ files: [uri], url: shareUrl });
        } finally {
          await Filesystem.deleteFile({ path, directory: Directory.Cache }).catch(() => undefined);
        }
      } else {
        const link = document.createElement("a");
        link.href = dataUrl;
        link.download = "trouvaille-recipe-card.jpg";
        link.click();
      }
      trackFunnelEvent("recipe_shared", { method: "share_sheet" });
      void triggerSuccessHaptic();
    } catch (err) {
      if (!/cancel|abort/i.test(String(err))) setStatus("Could not share card.");
    } finally {
      setBusy(false);
    }
  }

  function handleCopyCode() {
    const code = encodeRecipeCode(title.trim() || defaultTitle, recipe);
    void navigator.clipboard?.writeText(code).catch(() => undefined);
    trackFunnelEvent("recipe_shared", { method: "copy_code" });
    setCopied(true);
    void triggerSelectionHaptic();
    window.setTimeout(() => setCopied(false), 1600);
  }

  return (
    <GlassSheet title="Recipe Card" appearance={appearance} onClose={onClose}>
      <div className="grid gap-3 pt-1">
        <div
          style={{
            width: "100%",
            maxWidth: 236,
            aspectRatio: "9 / 16",
            margin: "0 auto",
            background: theme === "dark" ? "#09090b" : "#f4f4f6",
            border: isLight ? "1px solid rgba(15,23,42,0.14)" : "1px solid rgba(255,255,255,0.14)",
            overflow: "hidden",
          }}
        >
          {previewUrl ? (
            <img src={previewUrl} alt="Recipe Card preview" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
          ) : (
            <div style={{ width: "100%", height: "100%", display: "grid", placeItems: "center", fontSize: 12, opacity: 0.6 }}>
              Rendering card…
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          <input
            type="text"
            value={title}
            maxLength={40}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Recipe title"
            aria-label="Recipe title"
            className={`flex-1 min-w-0 rounded-xl px-3 py-2 text-sm text-current outline-none ${isLight ? "bg-black/5 border border-black/15" : "bg-white/10 border border-white/15"}`}
          />
          <div
            className={`inline-flex rounded-xl p-0.5 text-xs shrink-0 ${isLight ? "bg-black/5 border border-black/15" : "bg-white/10 border border-white/15"}`}
            role="group"
            aria-label="Card theme"
          >
            <button
              type="button"
              aria-pressed={theme === "dark"}
              className={`px-2.5 py-1.5 rounded-lg font-medium ${theme === "dark" ? (isLight ? "bg-black text-white" : "bg-white text-black") : "opacity-75"}`}
              onClick={() => { setTheme("dark"); void triggerSelectionHaptic(); }}
            >
              Dark
            </button>
            <button
              type="button"
              aria-pressed={theme === "light"}
              className={`px-2.5 py-1.5 rounded-lg font-medium ${theme === "light" ? (isLight ? "bg-black text-white" : "bg-white text-black") : "opacity-75"}`}
              onClick={() => { setTheme("light"); void triggerSelectionHaptic(); }}
            >
              Light
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button type="button" className="control-primary w-full" disabled={busy} onClick={() => void handleSave()}>
            <Download size={15} aria-hidden="true" /> Save Card
          </button>
          <button type="button" className="control-quiet w-full" disabled={busy} onClick={() => void handleShare()}>
            <Share2 size={15} aria-hidden="true" /> Share Card
          </button>
        </div>
        <button type="button" className="control-quiet w-full" onClick={handleCopyCode}>
          {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          {copied ? "Copied TRV1 Recipe Code" : "Copy TRV1 Recipe Code"}
        </button>
        {status && <p role="status" aria-live="polite" className="editor-note text-center m-0">{status}</p>}
      </div>
    </GlassSheet>
  );
}
