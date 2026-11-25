import { useState, type CSSProperties } from "react";
import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import { ChevronLeft, Download, Share2 } from "lucide-react";
import type { ComposedPosterItem } from "@/types";
import { getPosterRatio } from "@/lib/framePresets";

export function ShareScreen({ piece, onBack, onEditInCompose }: {
  piece: ComposedPosterItem;
  onBack: () => void;
  onEditInCompose?: () => void;
}) {
  const [sharing, setSharing] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const slug = piece.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "trouvaille";
  const stamp = new Date(piece.createdAt || Date.now()).toISOString().replace(/[:.]/g, "").slice(0, 15);
  const fileName = `${slug}-${stamp}.jpg`;
  const native = Capacitor.isNativePlatform();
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
          await Share.share({ title: piece.title, files: [uri] });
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

        {feedback && <p className="editor-note mt-2" role="status">{feedback}</p>}
        {error && <p className="editor-note mt-2 text-white" role="alert">{error}</p>}
      </div>
    </main>
  );
}
