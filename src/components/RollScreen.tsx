import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownUp, Check, ChevronLeft, ChevronRight, ClipboardPaste, Copy, Film, ImagePlus, Layers2, Play, Sparkles, Trash2, Video, X } from "lucide-react";
import type { ComposeLayout, ComposedPosterItem, FilmRollSession, RecipeValues, RollPhotoItem, VideoMediaMeta } from "@/types";
import { getRecipeLookName } from "@/lib/cameraLooks";
import { getFilmStock } from "@/lib/filmStocks";
import { getCameraFramePreset } from "@/lib/framePresets";
import { triggerSelectionHaptic } from "@/lib/haptics";
import { useTranslation } from "@/lib/i18n";
import { isNativeIosCameraSupported, pickNativeVideo, TrouvailleCamera } from "@/lib/nativeCamera";
import { formatVideoDuration } from "@/lib/videoExposure";
import { extractVideoPosterAndMeta, saveWebVideoBlob } from "@/lib/videoStorage";
import { FilmCanvas } from "./FilmCanvas";
import { GlassSheet } from "./GlassSheet";
import { TopNotificationPill } from "./TopNotificationPill";

function LazyRollFilmCanvas({
  sourceUrl,
  subjectMaskUrl,
  recipe,
  createdAt,
  targetWidth,
  targetHeight,
  className,
}: {
  sourceUrl: string;
  subjectMaskUrl?: string;
  recipe: RecipeValues;
  createdAt?: string;
  targetWidth: number;
  targetHeight: number;
  className?: string;
}) {
  const hostRef = useRef<HTMLSpanElement | null>(null);
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === "undefined");

  useEffect(() => {
    if (visible || typeof IntersectionObserver === "undefined") return;
    const node = hostRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "240px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [visible]);

  if (visible) {
    return (
      <FilmCanvas
        sourceUrl={sourceUrl}
        subjectMaskUrl={subjectMaskUrl}
        recipe={recipe}
        createdAt={createdAt}
        targetWidth={targetWidth}
        targetHeight={targetHeight}
        className={className}
      />
    );
  }
  return <span ref={hostRef} className={className} style={{ display: "block" }} aria-hidden="true" />;
}

export interface ImportedPhotoPayload {
  originalDataUrl: string;
  photoFileUri?: string;
  masterFileUri?: string;
  depthFileUri?: string;
}

export interface ImportedVideoPayload {
  posterDataUrl: string;
  videoUri?: string;
  videoFilePath?: string;
  videoMeta: VideoMediaMeta;
  caption?: string;
}

function isVideoFile(file: File): boolean {
  return file.type.startsWith("video/") || /\.(mp4|mov|m4v|webm|mkv)$/i.test(file.name);
}

function inferImageExt(file: File, dataUrl: string): string {
  const nameMatch = file.name.match(/\.([a-z0-9]+)$/i);
  const rawExt = nameMatch?.[1]?.toLowerCase();
  if (rawExt && /^(heic|heif|jpe?g|png|webp|dng|tiff?)$/.test(rawExt)) {
    return rawExt === "jpeg" ? "jpg" : rawExt;
  }
  const mime = (file.type || "").toLowerCase();
  if (mime.includes("heic") || mime.includes("heif")) return "heic";
  if (mime.includes("png")) return "png";
  if (mime.includes("webp")) return "webp";
  const header = dataUrl.slice(0, 48).toLowerCase();
  if (header.startsWith("data:image/heic") || header.startsWith("data:image/heif")) return "heic";
  if (header.startsWith("data:image/png")) return "png";
  return "jpg";
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => (typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Invalid file")));
    reader.onerror = () => reject(reader.error ?? new Error("Read failed"));
    reader.readAsDataURL(file);
  });
}

async function normalizeImportedImage(file: File, maxEdge = 3200): Promise<ImportedPhotoPayload> {
  const dataUrl = await readFileAsDataUrl(file);
  // On native iOS, store untouched raw file bytes on disk (zero canvas resize) to preserve
  // full 12/24/48MP resolution, Display P3, EXIF/MakerApple, and Apple HDR Gain Map.
  if (isNativeIosCameraSupported()) {
    const commaIdx = dataUrl.indexOf(",");
    const base64Data = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
    const ext = inferImageExt(file, dataUrl);
    try {
      const stored = await TrouvailleCamera.storeImportedPhotoNative({ base64Data, ext });
      const masterUri = stored.masterFileUri || stored.photoFileUri;
      const previewUrl = stored.previewWebPath || stored.photoWebPath || dataUrl;
      return {
        originalDataUrl: previewUrl,
        photoFileUri: masterUri,
        masterFileUri: masterUri,
        ...(stored.depthFileUri ? { depthFileUri: stored.depthFileUri } : {}),
      };
    } catch {
      // Fall back to canvas normalization if native storage rejects an unsupported image format.
    }
  }
  const image = new Image();
  image.src = dataUrl;
  await image.decode();
  const longest = Math.max(image.naturalWidth, image.naturalHeight);
  if (!longest || longest <= maxEdge) return { originalDataUrl: dataUrl };
  const scale = maxEdge / longest;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return { originalDataUrl: dataUrl };
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return { originalDataUrl: canvas.toDataURL("image/jpeg", 0.92) };
}

interface RollScreenProps {
  photos: RollPhotoItem[];
  posters: ComposedPosterItem[];
  activeRoll: FilmRollSession;
  parkedRolls: FilmRollSession[];
  dark: boolean;
  onSelectPhoto: (photoId: string) => void;
  onComposeSelected: (layout: ComposeLayout, photos: RollPhotoItem[]) => void;
  onImportPhotos: (items: (string | ImportedPhotoPayload)[], openSingle: boolean) => void | Promise<void>;
  onImportVideos?: (videos: ImportedVideoPayload[], openSingle: boolean) => void | Promise<void>;
  onLoadSamplePhotos: () => void;
  onOpenContactSheet: () => void;
  onResumeParkedRoll: (stock: FilmRollSession["stock"]) => void;
  onGoToCapture: () => void;
  onOpenPiece: (piece: ComposedPosterItem) => void;
  copiedRecipe?: RecipeValues;
  onCopyRecipe: (recipe: RecipeValues) => void;
  onPasteRecipe: (photoIds: string[]) => void;
  onDeletePhotos: (photoIds: string[]) => void;
  onDeletePieces: (pieceIds: string[]) => void;
}

const rollDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const coverDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const rollCount = new Intl.NumberFormat("en");

export function RollScreen({
  photos, posters, activeRoll, parkedRolls, dark, onSelectPhoto, onComposeSelected, onImportPhotos, onImportVideos, onLoadSamplePhotos,
  onOpenContactSheet, onResumeParkedRoll, onGoToCapture, onOpenPiece, copiedRecipe, onCopyRecipe, onPasteRecipe, onDeletePhotos, onDeletePieces,
}: RollScreenProps) {
  const { t } = useTranslation();
  const isNativeIos = isNativeIosCameraSupported();
  const fileInput = useRef<HTMLInputElement>(null);
  const library = useRef<HTMLElement>(null);
  const [tab, setTab] = useState<"photos" | "pieces">("photos");
  const [options, setOptions] = useState(false);
  const [newestFirst, setNewestFirst] = useState(true);
  const [selecting, setSelecting] = useState(false);
  const [clean, setClean] = useState(true);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [importing, setImporting] = useState(false);
  const [importMessage, setImportMessage] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!importMessage) return;
    const timer = window.setTimeout(() => setImportMessage(""), 2800);
    return () => window.clearTimeout(timer);
  }, [importMessage]);
  const stock = getFilmStock(activeRoll.stock);
  const glass = dark ? "liquid-glass" : "liquid-glass-light";
  const showPhotos = tab === "photos";
  const hasSamplePhotos = photos.some((photo) => photo.originalDataUrl.startsWith("/studio-roll/"));

  const photoDays = useMemo(() => {
    const groups = new Map<string, RollPhotoItem[]>();
    const ordered = photos.map((photo) => ({ photo, stamp: Date.parse(photo.createdAt) }));
    ordered.sort((a, b) => {
      if (!Number.isFinite(a.stamp)) return Number.isFinite(b.stamp) ? 1 : 0;
      if (!Number.isFinite(b.stamp)) return -1;
      return newestFirst ? b.stamp - a.stamp : a.stamp - b.stamp;
    });
    for (const { photo, stamp } of ordered) {
      const day = Number.isFinite(stamp) ? rollDate.format(stamp) : "Undated";
      const group = groups.get(day);
      if (group) group.push(photo);
      else groups.set(day, [photo]);
    }
    return [...groups];
  }, [photos, newestFirst]);

  const [coverDay, coverFrames] = photoDays[0] ?? [];
  const coverPhoto = coverFrames?.[0];
  const showCover = showPhotos && Boolean(coverPhoto);
  const datedCover = showPhotos && coverDay && coverDay !== "Undated" && coverPhoto ? new Date(coverPhoto.createdAt) : null;
  const count = showPhotos ? photos.length : posters.length;
  const visibleIds = useMemo(
    () => (showPhotos ? photoDays.flatMap(([, frames]) => frames.map((photo) => photo.id)) : posters.map((piece) => piece.id)),
    [showPhotos, photoDays, posters],
  );
  const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));

  const toggleSelectAll = () => {
    void triggerSelectionHaptic();
    setSelectedIds(allSelected ? [] : visibleIds);
  };

  const compose = () => {
    const byId = new Map(photos.map((photo) => [photo.id, photo]));
    const selected = selectedIds.map((id) => byId.get(id)).filter((photo): photo is RollPhotoItem => !!photo);
    if (!selected.length) return;
    const layout: ComposeLayout =
      selected.length >= 5 ? "contact-sheet"
      : selected.length === 4 ? "photobooth-4"
      : selected.length >= 2 ? "monograph"
      : "sprocket-135";
    onComposeSelected(layout, selected);
  };

  function cancelSelection() {
    setSelecting(false);
    setSelectedIds([]);
  }

  const handlePickNativeVideo = async () => {
    if (importing || !onImportVideos) return;
    setImporting(true);
    setImportMessage("");
    try {
      const picked = await pickNativeVideo();
      if (picked.cancelled || !picked.filePath) return;
      await onImportVideos(
        [
          {
            posterDataUrl: picked.posterDataUrl || "",
            videoUri: picked.webPath,
            videoFilePath: picked.filePath,
            videoMeta: {
              durationSec: picked.durationSec ?? 0,
              width: picked.width ?? 1080,
              height: picked.height ?? 1920,
              fps: picked.fps ?? 24,
              hasAudio: picked.hasAudio ?? true,
            },
          },
        ],
        true,
      );
    } catch {
      setImportMessage("Couldn’t import the selected video.");
    } finally {
      setImporting(false);
    }
  };

  return (
    <main ref={library} className="library-screen" aria-label="Roll" data-appearance={dark ? "dark" : "light"}>
      <input
        ref={fileInput}
        type="file"
        accept={isNativeIos ? "image/*" : "image/*,video/*"}
        multiple
        disabled={importing}
        hidden
        onChange={async (event) => {
          const selected = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          if (!selected.length || importing) return;
          setImporting(true);
          setImportMessage("");
          const importedPhotos: ImportedPhotoPayload[] = [];
          const videos: ImportedVideoPayload[] = [];
          for (const file of selected) {
            try {
              if (isVideoFile(file)) {
                const clipId = `vid_${crypto.randomUUID?.().slice(0, 8) ?? Math.random().toString(36).slice(2, 10)}`;
                const [videoUri, extracted] = await Promise.all([
                  saveWebVideoBlob(clipId, file),
                  extractVideoPosterAndMeta(file, 24),
                ]);
                videos.push({
                  posterDataUrl: extracted.posterDataUrl,
                  videoUri,
                  videoMeta: {
                    durationSec: extracted.durationSec,
                    width: extracted.width,
                    height: extracted.height,
                    fps: extracted.fps,
                    hasAudio: extracted.hasAudio,
                  },
                  caption: file.name.replace(/\.[^.]+$/, "") || "Imported clip",
                });
              } else {
                const item = await normalizeImportedImage(file);
                importedPhotos.push(item);
              }
            } catch {
              // Keep readable files when the picker also returned an unsupported item.
            }
          }
          try {
            const totalImported = importedPhotos.length + videos.length;
            if (importedPhotos.length) await onImportPhotos(importedPhotos, selected.length === 1 && videos.length === 0);
            if (videos.length) await onImportVideos?.(videos, selected.length === 1 && importedPhotos.length === 0);
            const skipped = selected.length - totalImported;
            if (skipped) setImportMessage(totalImported ? `Imported ${totalImported}. Couldn’t open ${skipped}.` : "Couldn’t open the selected items.");
            else if (totalImported > 1) setImportMessage(`Imported ${totalImported} items.`);
          } catch {
            setImportMessage("Couldn’t save the imported media to this device.");
          } finally {
            setImporting(false);
          }
        }}
      />

      <div className="library-actions">
        {selecting ? (
          <button
            type="button"
            className={`${glass} liquid-pill library-select-all`}
            aria-pressed={allSelected}
            disabled={visibleIds.length === 0}
            onClick={toggleSelectAll}
          >
            {allSelected ? "Deselect All" : "Select All"}
          </button>
        ) : (
          <button type="button" className={`${glass} liquid-circle`} onClick={onGoToCapture} aria-label="Back to Capture">
            <ChevronLeft size={22} strokeWidth={1.75} />
          </button>
        )}
        <div>
          {selecting ? (
            <>
              <button
                type="button"
                className={`${glass} liquid-circle library-delete`}
                disabled={!selectedIds.length}
                aria-label={`Delete selected ${showPhotos ? "photos" : "pieces"}`}
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 size={17} strokeWidth={1.75} />
              </button>
              {showPhotos && selectedIds.length === 1 && (
                <button
                  type="button"
                  className={`${glass} liquid-circle`}
                  aria-label="Copy recipe from selected photo"
                  title="Copy look"
                  onClick={() => {
                    const target = photos.find((p) => p.id === selectedIds[0]);
                    if (target) {
                      onCopyRecipe(target.recipe);
                      void triggerSelectionHaptic();
                    }
                  }}
                >
                  <Copy size={16} strokeWidth={1.75} />
                </button>
              )}
              {showPhotos && copiedRecipe && selectedIds.length > 0 && (
                <button
                  type="button"
                  className={`${glass} liquid-pill`}
                  onClick={() => {
                    onPasteRecipe(selectedIds);
                    cancelSelection();
                    void triggerSelectionHaptic();
                  }}
                >
                  <ClipboardPaste size={14} strokeWidth={1.8} /> Paste
                </button>
              )}
              {showPhotos && (
                <button type="button" className={`${glass} liquid-pill library-compose`} disabled={!selectedIds.length} onClick={compose}>
                  Compose{selectedIds.length ? ` (${selectedIds.length})` : ""}
                </button>
              )}
              <button type="button" className={`${glass} liquid-circle`} onClick={cancelSelection} aria-label="Cancel selection">
                <X size={19} />
              </button>
            </>
          ) : (
            <>
              <button type="button" className={`${glass} liquid-circle`} onClick={() => setOptions(true)} aria-haspopup="dialog" aria-label="Roll options"><ArrowDownUp size={18} strokeWidth={1.7} /></button>
              {showPhotos && photos.length > 0 && copiedRecipe && (
                <button
                  type="button"
                  className={`${glass} liquid-pill`}
                  aria-label={`Paste copied look to all ${photos.length} photos`}
                  onClick={() => {
                    onPasteRecipe(photos.map((p) => p.id));
                    void triggerSelectionHaptic();
                  }}
                >
                  <ClipboardPaste size={14} strokeWidth={1.8} /> Paste All
                </button>
              )}
              {((showPhotos && photos.length > 0) || (!showPhotos && posters.length > 0)) && (
                <button type="button" className={`${glass} liquid-pill`} onClick={() => setSelecting(true)}>Select</button>
              )}
            </>
          )}
        </div>
      </div>

      <header className="library-header" data-cover={showCover || undefined}>
        {showPhotos && coverPhoto ? (
          <LazyRollFilmCanvas
            sourceUrl={coverPhoto.originalDataUrl}
            subjectMaskUrl={coverPhoto.subjectMaskDataUrl}
            recipe={coverPhoto.recipe}
            createdAt={coverPhoto.createdAt}
            targetWidth={760}
            targetHeight={680}
            className="library-cover-canvas"
          />
        ) : null}
        <div className="library-cover-caption">
          <h1 className="library-title">
            {datedCover ? <>{coverDate.format(datedCover)} <span>{datedCover.getFullYear()}</span></> : showPhotos ? "Roll" : "Pieces"}
          </h1>
          {showPhotos && photos.length > 0 && (
            <button type="button" className={`${glass} liquid-pill library-clean`} aria-label="Clean view" aria-pressed={clean} onClick={() => setClean(!clean)}>
              Clean <Sparkles size={15} strokeWidth={1.65} />
            </button>
          )}
        </div>
      </header>

      <div className="library-body">
        <div className="library-collection">
          <div className="library-view-pills" role="group" aria-label="Collection">
            <button
              type="button"
              aria-pressed={showPhotos}
              onClick={() => {
                if (showPhotos) return;
                setTab("photos");
                cancelSelection();
                void triggerSelectionHaptic();
                library.current?.scrollTo(0, 0);
              }}
            >
              Photos
            </button>
            <button
              type="button"
              aria-pressed={!showPhotos}
              onClick={() => {
                if (!showPhotos) return;
                setTab("pieces");
                cancelSelection();
                void triggerSelectionHaptic();
                library.current?.scrollTo(0, 0);
              }}
            >
              Pieces
            </button>
          </div>
          <p aria-live="polite"><span className="sr-only">{showPhotos ? "Photographs: " : "Pieces: "}</span>{rollCount.format(count)}</p>
        </div>

        {showPhotos && (photos.length ? (
          photoDays.map(([day, frames], dayIndex) => (
            <section className="library-day" key={day} aria-label={day}>
              {dayIndex !== 0 && <h2>{day}</h2>}
              <div className="library-grid">
                {frames.map((photo, index) => {
                  const selectedIndex = selectedIds.indexOf(photo.id);
                  const isSelected = selectedIndex !== -1;
                  return (
                    <button
                      key={photo.id}
                      type="button"
                      aria-label={`${photo.caption || `Photo ${index + 1}`}, ${day}`}
                      aria-pressed={selecting ? isSelected : undefined}
                      onClick={() => {
                        if (!selecting) {
                          onSelectPhoto(photo.id);
                          return;
                        }
                        void triggerSelectionHaptic();
                        setSelectedIds((ids) => isSelected ? ids.filter((id) => id !== photo.id) : [...ids, photo.id]);
                      }}
                    >
                      <LazyRollFilmCanvas sourceUrl={photo.originalDataUrl} subjectMaskUrl={photo.subjectMaskDataUrl} recipe={photo.recipe} createdAt={photo.createdAt} className="library-tile" targetWidth={250} targetHeight={344} />
                      {photo.mediaType !== "video" && (photo.livePhotoVideoUri || photo.livePhotoWebPath) && (
                        <span
                          className="pointer-events-none absolute left-1.5 bottom-1.5 inline-flex items-center gap-0.5 rounded-full bg-black/65 px-1.5 py-0.5 text-[9px] font-bold tracking-wider text-[#ffe2a4] backdrop-blur-sm"
                          aria-label="Live Photo"
                        >
                          LIVE
                        </span>
                      )}
                      {photo.mediaType === "video" && (
                        <span
                          className="pointer-events-none absolute right-1.5 bottom-1.5 inline-flex items-center gap-1 rounded-full bg-black/70 px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none tabular-nums text-white backdrop-blur-sm"
                          aria-label={`Video, ${formatVideoDuration(photo.videoMeta?.durationSec)}`}
                        >
                          <Play size={8} fill="currentColor" strokeWidth={0} aria-hidden="true" />
                          <span>{formatVideoDuration(photo.videoMeta?.durationSec)}</span>
                        </span>
                      )}
                      {!clean && <span className="liquid-glass library-stock">{getRecipeLookName(photo.recipe, false)}</span>}
                      {isSelected && <span className="liquid-glass-light library-selected" aria-hidden="true"><Check size={13} strokeWidth={2.4} />{selectedIndex + 1}</span>}
                    </button>
                  );
                })}
              </div>
            </section>
          ))
        ) : (
          <div className="library-empty">
            <Film size={24} strokeWidth={1.3} />
            <h2>First frame</h2>
            <p>Import a photograph or video, or shoot a frame to begin.</p>
            <button type="button" className="control-primary" disabled={importing} onClick={() => fileInput.current?.click()}>
              {isNativeIos ? "Import photos" : "Import photos & videos"}
            </button>
            {isNativeIos && onImportVideos && (
              <button type="button" className={`${glass} liquid-pill`} disabled={importing} onClick={() => void handlePickNativeVideo()}>
                <Video size={14} aria-hidden="true" /> Import video
              </button>
            )}
            <button type="button" className={`${glass} liquid-pill`} onClick={onLoadSamplePhotos}>Load sample photos</button>
          </div>
        ))}

        {!showPhotos && (posters.length ? (
          <div className="library-pieces">
            {posters.map((piece) => {
              const selectedIndex = selectedIds.indexOf(piece.id);
              const isSelected = selectedIndex !== -1;
              return (
                <button
                  type="button"
                  key={piece.id}
                  aria-pressed={selecting ? isSelected : undefined}
                  onClick={() => {
                    if (!selecting) {
                      onOpenPiece(piece);
                      return;
                    }
                    void triggerSelectionHaptic();
                    setSelectedIds((ids) => isSelected ? ids.filter((id) => id !== piece.id) : [...ids, piece.id]);
                  }}
                >
                  <img src={piece.renderedDataUrl} alt="" loading="lazy" />
                  {piece.mediaType === "video" && (
                    <span
                      className="pointer-events-none absolute top-2 left-2 inline-flex items-center gap-1 rounded-full bg-black/70 px-2 py-0.5 font-mono text-[10px] font-semibold leading-none tabular-nums text-white backdrop-blur-sm"
                      aria-label={`Video piece, ${formatVideoDuration(piece.videoDuration)}`}
                    >
                      <Play size={8} fill="currentColor" strokeWidth={0} aria-hidden="true" />
                      <span>{formatVideoDuration(piece.videoDuration)}</span>
                    </span>
                  )}
                  <span>{piece.title || getCameraFramePreset(piece.layout)?.name || "Piece"}</span>
                  {isSelected && <em className="liquid-glass-light library-selected" aria-hidden="true"><Check size={13} strokeWidth={2.4} />{selectedIndex + 1}</em>}
                </button>
              );
            })}
          </div>
        ) : (
          <div className="library-empty">
            <Layers2 size={24} strokeWidth={1.3} />
            <h2>No pieces yet</h2>
            <p>Saved posters, strips, and contact sheets appear here.</p>
          </div>
        ))}
      </div>

      {confirmDelete && selectedIds.length > 0 ? (
        <>
          <div className="top-pill-scrim" aria-hidden="true" onClick={() => setConfirmDelete(false)} />
          <TopNotificationPill
            role="alertdialog"
            icon="trash"
            tone="danger"
            dark={dark}
            message={`Delete ${selectedIds.length} ${showPhotos ? (selectedIds.length === 1 ? "photo" : "photos") : (selectedIds.length === 1 ? "piece" : "pieces")}?`}
            secondaryLabel="Cancel"
            onSecondaryAction={() => setConfirmDelete(false)}
            actionLabel="Delete"
            actionTone="danger"
            onAction={() => {
              if (showPhotos) onDeletePhotos(selectedIds);
              else onDeletePieces(selectedIds);
              setConfirmDelete(false);
              cancelSelection();
              void triggerSelectionHaptic();
            }}
          />
        </>
      ) : (importing || importMessage) ? (
        <TopNotificationPill
          dark={dark}
          role={/couldn’t/i.test(importMessage) ? "alert" : "status"}
          tone={/couldn’t/i.test(importMessage) ? "danger" : "neutral"}
          icon={/couldn’t/i.test(importMessage) ? "alert" : "check"}
          message={importing ? "Importing…" : importMessage}
          onDismiss={importing ? undefined : () => setImportMessage("")}
        />
      ) : null}

      {options && (
        <GlassSheet
          title="Roll options"
          className="roll-options-sheet"
          appearance={dark ? "dark" : "light"}
          onClose={() => setOptions(false)}
        >
          <div className="roll-opt-stack">
            {showPhotos && (
              <div className="roll-opt-segment" role="group" aria-label="Sort photos">
                <button
                  type="button"
                  aria-pressed={newestFirst}
                  onClick={() => {
                    if (!newestFirst) {
                      setNewestFirst(true);
                      library.current?.scrollTo(0, 0);
                    }
                    setOptions(false);
                    void triggerSelectionHaptic();
                  }}
                >
                  Newest
                </button>
                <button
                  type="button"
                  aria-pressed={!newestFirst}
                  onClick={() => {
                    if (newestFirst) {
                      setNewestFirst(false);
                      library.current?.scrollTo(0, 0);
                    }
                    setOptions(false);
                    void triggerSelectionHaptic();
                  }}
                >
                  Oldest
                </button>
              </div>
            )}

            <div className="roll-opt-tiles" role="group" aria-label="Import media">
              <button
                type="button"
                className="roll-opt-tile"
                disabled={importing}
                onClick={() => {
                  setOptions(false);
                  void triggerSelectionHaptic();
                  fileInput.current?.click();
                }}
              >
                <span className="roll-opt-tile-icon" aria-hidden="true">
                  <ImagePlus size={18} strokeWidth={1.75} />
                </span>
                <span className="roll-opt-tile-label">{isNativeIos ? "Import Photos" : "Import Media"}</span>
              </button>

              {isNativeIos && onImportVideos && (
                <button
                  type="button"
                  className="roll-opt-tile"
                  disabled={importing}
                  onClick={() => {
                    setOptions(false);
                    void triggerSelectionHaptic();
                    void handlePickNativeVideo();
                  }}
                >
                  <span className="roll-opt-tile-icon" aria-hidden="true">
                    <Video size={18} strokeWidth={1.75} />
                  </span>
                  <span className="roll-opt-tile-label">Import Video</span>
                </button>
              )}

              {!hasSamplePhotos && (
                <button
                  type="button"
                  className="roll-opt-tile"
                  onClick={() => {
                    setOptions(false);
                    cancelSelection();
                    setTab("photos");
                    onLoadSamplePhotos();
                    library.current?.scrollTo(0, 0);
                    void triggerSelectionHaptic();
                  }}
                >
                  <span className="roll-opt-tile-icon" aria-hidden="true">
                    <Sparkles size={17} strokeWidth={1.75} />
                  </span>
                  <span className="roll-opt-tile-label">Sample Roll</span>
                </button>
              )}
            </div>

            <div className="roll-opt-group" role="group" aria-label="Film rolls">
              <button
                type="button"
                className="roll-opt-row"
                onClick={() => {
                  setOptions(false);
                  void triggerSelectionHaptic();
                  onOpenContactSheet();
                }}
              >
                <span className="roll-opt-row-icon" aria-hidden="true">
                  <Film size={16} strokeWidth={1.75} />
                </span>
                <span className="roll-opt-row-copy">
                  <strong>Contact sheet</strong>
                  <small>{stock.name} · {t.capture.frameCounter(activeRoll.frameIds.length, activeRoll.frameLimit)}</small>
                </span>
                <ChevronRight size={15} strokeWidth={1.85} className="roll-opt-chevron" aria-hidden="true" />
              </button>

              {parkedRolls.map((roll) => (
                <button
                  type="button"
                  key={roll.id}
                  className="roll-opt-row"
                  onClick={() => {
                    setOptions(false);
                    void triggerSelectionHaptic();
                    onResumeParkedRoll(roll.stock);
                  }}
                >
                  <span className="roll-opt-row-icon" aria-hidden="true">
                    <Layers2 size={15} strokeWidth={1.75} />
                  </span>
                  <span className="roll-opt-row-copy">
                    <strong>Resume {getFilmStock(roll.stock).name}</strong>
                    <small>{roll.frameIds.length}/{roll.frameLimit} frames</small>
                  </span>
                  <ChevronRight size={15} strokeWidth={1.85} className="roll-opt-chevron" aria-hidden="true" />
                </button>
              ))}
            </div>
          </div>
        </GlassSheet>
      )}
    </main>
  );
}
