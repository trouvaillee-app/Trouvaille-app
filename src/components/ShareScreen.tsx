import { useState, type CSSProperties } from "react";
import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import { Check, ChevronLeft, Download, Share2 } from "lucide-react";
import type { ComposedPosterItem } from "@/types";
import { getPosterRatio } from "@/lib/framePresets";
import { saveImageToGallery } from "@/lib/saveToGallery";

export function ShareScreen({ piece, onBack, onEditInCompose }: {
  piece: ComposedPosterItem;
  onBack: () => void;
  onEditInCompose?: () => void;
}) {
  const [sharing, setSharing] = useState(false);
  const [savingToPhotos, setSavingToPhotos] = useState(false);
  const [savedToPhotos, setSavedToPhotos] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const slug = piece.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "trouvaille";
  const stamp = new Date(piece.createdAt || Date.now()).toISOString().replace(/[:.]/g, "").slice(0, 15);
  const fileName = `${slug}-${stamp}.jpg`;
  const native = Capacitor.isNativePlatform();
  const artStyle = { "--art-ratio": getPosterRatio(piece.aspect) } as CSSProperties;

  const saveToPhotos = async () => {
    if (savingToPhotos) return;
    setError("");
    setFeedback("");
    setSavingToPhotos(true);
    try {
      const result = await saveImageToGallery(piece.renderedDataUrl, fileName);
      setSavedToPhotos(true);
      setFeedback(result.target === "photos" ? "Saved to Photos." : "Download started.");
    } catch (err) {
      const msg = String(err);
      if (/PERMISSION_DENIED/i.test(msg)) {
        setError("Allow Photos access in Settings to save directly.");
      } else {
        setError("Couldn’t save this image. Try again.");
      }
    } finally {
      setSavingToPhotos(false);
    }
  };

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
          await Share.share({ title: piece.title, files: [uri] });
        } finally {
          await Filesystem.deleteFile({ path, directory: Directory.Cache }).catch(() => undefined);
        }
        return;
      }
      await saveImageToGallery(piece.renderedDataUrl, fileName);
      setFeedback("Download started.");
    } catch (err) {
      if (err instanceof Error && /abort|cancel/i.test(`${err.name} ${err.message}`)) return;
      setError("Couldn’t share this image. Try again.");
    } finally {
      setSharing(false);
    }
  };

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
          <img className="editor-art share-paper" src={piece.renderedDataUrl} alt={piece.title || "Composed print"} style={artStyle} />
        </div>
        <div className="editor-actions mb-3">
          <button type="button" className="control-primary" disabled={savingToPhotos} onClick={() => void saveToPhotos()}>
            {savedToPhotos ? <Check size={17} /> : <Download size={17} />}
            {savingToPhotos ? "Saving…" : savedToPhotos ? "Saved to Photos" : "Save to Photos"}
          </button>
          <button type="button" className="control-quiet" disabled={sharing} onClick={() => void sharePoster()}>
            <Share2 size={17} />
            {sharing ? "Preparing…" : "Share"}
          </button>
        </div>

        {feedback && <p className="editor-note mt-2 text-center" role="status">{feedback}</p>}
        {error && <p className="editor-note mt-2 text-center text-white" role="alert">{error}</p>}
      </div>
    </main>
  );
}
