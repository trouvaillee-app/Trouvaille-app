import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import { Check, ChevronLeft, Download, Share2 } from "lucide-react";
import type { ComposedPosterItem, ExportFormat } from "@/types";
import { getFilmStock } from "@/lib/filmStocks";
import { getPosterRatio } from "@/lib/framePresets";
import { extensionForImageDataUrl, saveImageToGallery, saveVideoToLibrary } from "@/lib/saveToGallery";
import { recordDeliberateSaveAndMaybePromptReview } from "@/lib/reviewPrompt";
import { getWebVideoBlob, resolveVideoPlaybackUrl } from "@/lib/videoStorage";
import type { ExportAccessDecision } from "@/lib/exportQuota";
import { getComposeProBlock, type ProPaywallContext } from "@/lib/proCatalog";

export function ShareScreen({
  piece,
  exportFormat = "heic",
  hasPro = true,
  onBack,
  onEditInCompose,
  getExportAccess,
  onCommitExport,
  onOpenPro,
}: {
  piece: ComposedPosterItem;
  exportFormat?: ExportFormat;
  hasPro?: boolean;
  onBack: () => void;
  onEditInCompose?: () => void;
  getExportAccess?: (itemId: string) => ExportAccessDecision;
  onCommitExport?: (itemId: string) => void;
  onOpenPro?: (context?: ProPaywallContext) => void;
}) {
  const isVideo = piece.mediaType === "video" && Boolean(piece.videoUri || piece.videoFilePath);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const [savingToPhotos, setSavingToPhotos] = useState(false);
  const [savedToPhotos, setSavedToPhotos] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const videoRef = useRef<HTMLVideoElement>(null);

  const slug = piece.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "trouvaille";
  const stamp = new Date(piece.createdAt || Date.now()).toISOString().replace(/[:.]/g, "").slice(0, 15);
  const actualDataExt = extensionForImageDataUrl(piece.renderedDataUrl, exportFormat);
  const shareImageFileName = `${slug}-${stamp}${actualDataExt}`;
  const imageExt = exportFormat === "png" ? "png" : exportFormat === "heic" ? "heic" : "jpg";
  const imageFileName = `${slug}-${stamp}.${imageExt}`;
  const videoFileName = `${slug}-${stamp}.mp4`;
  const native = Capacitor.isNativePlatform();
  const artStyle = { "--art-ratio": getPosterRatio(piece.aspect) } as CSSProperties;
  const exportAccess = getExportAccess?.(piece.id);
  const checkExportQuotaGate = (): boolean => {
    const proBlock = getComposeProBlock(
      { layout: piece.layout, stockOverride: piece.stockOverride },
      hasPro,
      undefined,
      piece.recipe ? [piece.recipe] : undefined,
    );
    if (proBlock) {
      onOpenPro?.(proBlock);
      return true;
    }
    const access = getExportAccess?.(piece.id);
    if (access && !access.allowed) {
      onOpenPro?.({
        source: access.paywallSource ?? "export-quota",
        remaining: 0,
        limit: access.limit ?? undefined,
      });
      return true;
    }
    return false;
  };

  useEffect(() => {
    if (!isVideo) {
      setVideoUrl(null);
      return;
    }
    let cancelled = false;
    let revokeFn: (() => void) | undefined;

    void resolveVideoPlaybackUrl(piece.videoUri, piece.videoFilePath).then((resolved) => {
      if (cancelled) {
        resolved.revoke?.();
        return;
      }
      revokeFn = resolved.revoke;
      setVideoUrl(resolved.url);
    });

    return () => {
      cancelled = true;
      const v = videoRef.current;
      if (v) {
        v.pause();
        v.removeAttribute("src");
        v.load();
      }
      revokeFn?.();
    };
  }, [isVideo, piece.videoUri, piece.videoFilePath]);

  // Pause video cleanly when ShareScreen is hidden in DOM (e.g. returning to Compose) or backgrounded
  useEffect(() => {
    const video = videoRef.current;
    if (!isVideo || !video) return;
    const pauseVideo = () => {
      if (!video.paused) video.pause();
    };
    const onVisibility = () => {
      if (document.hidden) pauseVideo();
    };
    document.addEventListener("visibilitychange", onVisibility);

    let observer: IntersectionObserver | undefined;
    if (typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver((entries) => {
        if (entries.some((e) => !e.isIntersecting)) pauseVideo();
      });
      observer.observe(video);
    }

    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      observer?.disconnect();
    };
  }, [isVideo, videoUrl]);

  const saveToPhotos = async () => {
    if (savingToPhotos) return;
    if (checkExportQuotaGate()) return;
    setError("");
    setFeedback("");
    setSavingToPhotos(true);
    try {
      if (isVideo) {
        const result = await saveVideoToLibrary({
          filePath: piece.videoFilePath,
          videoUri: piece.videoUri,
          filename: videoFileName,
        });
        onCommitExport?.(piece.id);
        if (result.saved) void recordDeliberateSaveAndMaybePromptReview({ delightSource: "compose_print" });
        setSavedToPhotos(true);
        setFeedback(result.destination === "photos" ? "Saved to Photos." : "Download started.");
        return;
      }
      const result = await saveImageToGallery(piece.renderedDataUrl, imageFileName, {
        format: exportFormat,
        stockName: getFilmStock(piece.stock).name,
      });
      onCommitExport?.(piece.id);
      if (result.saved) void recordDeliberateSaveAndMaybePromptReview({ delightSource: "compose_print" });
      setSavedToPhotos(true);
      setFeedback(result.target === "photos" ? "Saved to Photos." : "Download started.");
    } catch (err) {
      const msg = String(err);
      if (/PERMISSION_DENIED/i.test(msg)) {
        setError("Allow Photos access in Settings to save directly.");
      } else {
        setError(isVideo ? "Couldn’t save this video. Try again." : "Couldn’t save this image. Try again.");
      }
    } finally {
      setSavingToPhotos(false);
    }
  };

  const sharePoster = async () => {
    if (sharing) return;
    if (checkExportQuotaGate()) return;
    setError("");
    setFeedback("");
    setSharing(true);
    try {
      if (isVideo) {
        if (native) {
          // Pass local file path / file:// URI directly to Capacitor Share with ZERO base64 copy
          const rawPath = piece.videoFilePath || piece.videoUri;
          if (!rawPath) throw new Error("Video could not be opened");
          const shareUri = rawPath.startsWith("file://")
            ? rawPath
            : rawPath.startsWith("/")
              ? `file://${rawPath}`
              : rawPath;
          await Share.share({ title: piece.title || "Trouvaille", files: [shareUri] });
          onCommitExport?.(piece.id);
          return;
        }
        // On Web, prefer native navigator.share with File when available, else clean download
        if (typeof navigator !== "undefined" && typeof navigator.share === "function" && typeof navigator.canShare === "function") {
          const blob = piece.videoUri ? await getWebVideoBlob(piece.videoUri) : null;
          if (blob) {
            const ext = blob.type.includes("webm") ? "webm" : "mp4";
            const file = new File([blob], `${slug}-${stamp}.${ext}`, { type: blob.type || "video/mp4" });
            if (navigator.canShare({ files: [file] })) {
              await navigator.share({ title: piece.title || "Trouvaille", files: [file] });
              onCommitExport?.(piece.id);
              return;
            }
          }
        }
        await saveVideoToLibrary({
          filePath: piece.videoFilePath,
          videoUri: piece.videoUri,
          filename: videoFileName,
        });
        onCommitExport?.(piece.id);
        setFeedback("Download started.");
        return;
      }

      if (native) {
        const encoded = piece.renderedDataUrl.split(",")[1];
        if (!encoded) throw new Error("Image could not be opened");
        const path = `trouvaille-share/${shareImageFileName}`;
        const { uri } = await Filesystem.writeFile({ path, data: encoded, directory: Directory.Cache, recursive: true });
        try {
          await Share.share({ title: piece.title, files: [uri] });
          onCommitExport?.(piece.id);
        } finally {
          await Filesystem.deleteFile({ path, directory: Directory.Cache }).catch(() => undefined);
        }
        return;
      }
      await saveImageToGallery(piece.renderedDataUrl, shareImageFileName);
      onCommitExport?.(piece.id);
      setFeedback("Download started.");
    } catch (err) {
      if (err instanceof Error && /abort|cancel/i.test(`${err.name} ${err.message}`)) return;
      setError(isVideo ? "Couldn’t share this video. Try again." : "Couldn’t share this image. Try again.");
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
          {isVideo && videoUrl ? (
            <video
              key={videoUrl}
              ref={videoRef}
              className="editor-art share-paper"
              src={videoUrl}
              poster={piece.renderedDataUrl}
              preload="auto"
              playsInline
              loop
              controls
              style={artStyle}
            />
          ) : (
            <img className="editor-art share-paper" src={piece.renderedDataUrl} alt={piece.title || "Composed print"} style={artStyle} />
          )}
        </div>
        {exportAccess?.showPill && exportAccess.pillText && (
          <div className="share-quota-row">
            <button
              type="button"
              className={`export-quota-pill${exportAccess.isLastFree || exportAccess.remaining === 0 ? " is-warn" : ""}`}
              onClick={() =>
                onOpenPro?.({
                  source:
                    exportAccess.paywallSource ??
                    (exportAccess.cycle === "guest-daily" ? "guest-daily-quota" : "export-quota"),
                  remaining: exportAccess.remaining ?? undefined,
                  limit: exportAccess.limit ?? undefined,
                })
              }
            >
              <span className="export-quota-pill-dot" aria-hidden="true" />
              <span>{exportAccess.pillText}</span>
            </button>
          </div>
        )}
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
