import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  createFramePreviewPhotos,
  getDefaultTextFields,
  getPosterRatio,
  type CameraFrameSpec,
} from "@/lib/framePresets";
import { createDefaultRecipe } from "@/lib/filmStocks";
import { renderComposedPieceToCanvas, type ComposeRenderOptions } from "@/lib/posterComposer";
import type {
  ComposeDraft,
  FilmStockId,
  PosterAspect,
  RollPhotoItem,
  TemplatePaperTone,
} from "@/types";

const MAX_PREVIEW_CACHE = 40;
const previewUrlCache = new Map<string, string>();
const mountedCacheKeys = new Map<string, number>();

let sharedPreviewCanvas: HTMLCanvasElement | null = null;
let sharedLogosPromise: Promise<[HTMLImageElement | null, HTMLImageElement | null]> | null = null;

interface RenderQueueJob {
  cacheKey: string;
  options: Omit<ComposeRenderOptions, "logoDark" | "logoLight">;
  cancelled: boolean;
  resolve: (url: string) => void;
  reject: (err: unknown) => void;
}

const pendingQueue: RenderQueueJob[] = [];
let queueRunning = false;

function loadLogoImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

function getSharedLogos(): Promise<[HTMLImageElement | null, HTMLImageElement | null]> {
  sharedLogosPromise ??= Promise.all([
    loadLogoImage("/logo-dark.png"),
    loadLogoImage("/logo-light.png"),
  ]);
  return sharedLogosPromise;
}

function touchCacheEntry(key: string, url: string) {
  if (previewUrlCache.has(key)) {
    previewUrlCache.delete(key);
  }
  previewUrlCache.set(key, url);

  while (previewUrlCache.size > MAX_PREVIEW_CACHE) {
    let evictKey: string | undefined;
    for (const candidate of previewUrlCache.keys()) {
      if (!mountedCacheKeys.get(candidate)) {
        evictKey = candidate;
        break;
      }
    }
    evictKey ??= previewUrlCache.keys().next().value;
    if (!evictKey) break;
    const evictedUrl = previewUrlCache.get(evictKey);
    previewUrlCache.delete(evictKey);
    if (evictedUrl) URL.revokeObjectURL(evictedUrl);
  }
}

async function drainRenderQueue() {
  if (queueRunning) return;
  queueRunning = true;
  try {
    while (pendingQueue.length > 0) {
      const job = pendingQueue.shift()!;
      if (job.cancelled) continue;

      const cached = previewUrlCache.get(job.cacheKey);
      if (cached) {
        touchCacheEntry(job.cacheKey, cached);
        job.resolve(cached);
        continue;
      }

      try {
        if (typeof document !== "undefined" && document.fonts?.ready) {
          await document.fonts.ready;
        }
        const [logoDark, logoLight] = await getSharedLogos();
        if (job.cancelled) continue;

        sharedPreviewCanvas ??= document.createElement("canvas");
        const { width, height } = await renderComposedPieceToCanvas(
          sharedPreviewCanvas,
          { ...job.options, logoDark, logoLight },
          { scale: 0.32 },
        );
        if (!width || !height || job.cancelled) continue;

        const blob = await new Promise<Blob | null>((res) => {
          sharedPreviewCanvas!.toBlob(res, "image/jpeg", 0.82);
        });
        if (!blob) throw new Error("Preview blob failed");
        if (job.cancelled) continue;

        const objectUrl = URL.createObjectURL(blob);
        touchCacheEntry(job.cacheKey, objectUrl);
        job.resolve(objectUrl);
      } catch (err) {
        if (!job.cancelled) job.reject(err);
      }
    }
  } finally {
    queueRunning = false;
  }
}

function enqueuePreviewRender(
  cacheKey: string,
  options: Omit<ComposeRenderOptions, "logoDark" | "logoLight">,
): { promise: Promise<string>; cancel: () => void } {
  let jobRef: RenderQueueJob | undefined;
  const promise = new Promise<string>((resolve, reject) => {
    jobRef = { cacheKey, options, cancelled: false, resolve, reject };
    pendingQueue.push(jobRef);
    void drainRenderQueue();
  });
  return {
    promise,
    cancel: () => {
      if (jobRef) jobRef.cancelled = true;
    },
  };
}

function defaultTitleFontForPreset(id: CameraFrameSpec["id"]): ComposeDraft["titleFont"] {
  if (id === "polaroid-script") return "handwritten";
  if (id === "cinephile") return "condensed";
  return "instrument-italic";
}

export function RealTemplatePreview({
  preset,
  className = "",
  aspect,
  paperTone,
  title,
  subtitle,
  stockOverride,
  photos,
  useCustomRender = false,
}: {
  preset: CameraFrameSpec;
  className?: string;
  aspect?: PosterAspect;
  paperTone?: TemplatePaperTone;
  title?: string;
  subtitle?: string;
  stockOverride?: FilmStockId;
  photos?: RollPhotoItem[];
  useCustomRender?: boolean;
}) {
  const rootRef = useRef<HTMLSpanElement>(null);
  const effectiveAspect = preset.fixedAspect ? preset.aspect : (aspect ?? preset.aspect);
  const aspectRatio = getPosterRatio(effectiveAspect);
  const resolvedTone = paperTone ?? preset.defaultTone;
  const staticSrc = `/template-previews/${preset.id}.jpg`;

  const renderInputs = useMemo(() => {
    if (!useCustomRender) return null;
    const defaults = getDefaultTextFields(preset.id);
    const resolvedTitle = title ?? defaults.title;
    const resolvedSubtitle = subtitle ?? defaults.subtitle;
    const basePhotos = photos?.length
      ? photos
      : createFramePreviewPhotos(preset.id, createDefaultRecipe(stockOverride ?? "aster-400", false));

    const effectivePhotos = stockOverride && photos?.length
      ? basePhotos.map((photo) => {
          const nextBase = createDefaultRecipe(stockOverride, Boolean(photo.recipe.dateStamp));
          return {
            ...photo,
            recipe: {
              ...nextBase,
              dateStyle: photo.recipe.dateStyle,
              dateColor: photo.recipe.dateColor,
              datePosition: photo.recipe.datePosition,
              crop: photo.recipe.crop,
              flashFired: photo.recipe.flashFired,
              autoTone: photo.autoTone ?? photo.recipe.autoTone,
              optics: photo.recipe.optics,
              opticsIntensity: photo.recipe.opticsIntensity,
              opticsSeed: photo.recipe.opticsSeed,
            },
          };
        })
      : basePhotos;

    const cacheKey = JSON.stringify([
      preset.id,
      effectiveAspect,
      resolvedTone,
      stockOverride ?? "",
      resolvedTitle,
      resolvedSubtitle,
      effectivePhotos.map((p) => [p.id, p.recipe.stock, p.recipe.light, p.recipe.color, p.recipe.fade]),
    ]);

    const options: Omit<ComposeRenderOptions, "logoDark" | "logoLight"> = {
      layout: preset.id,
      aspect: effectiveAspect,
      title: resolvedTitle,
      subtitle: resolvedSubtitle,
      textFields: Object.keys(defaults.textFields).length ? defaults.textFields : undefined,
      showTitle: true,
      titleFont: defaultTitleFontForPreset(preset.id),
      paperTone: resolvedTone,
      showCredits: true,
      highRes: false,
      photos: effectivePhotos,
    };

    return { cacheKey, options };
  }, [useCustomRender, preset.id, effectiveAspect, resolvedTone, stockOverride, title, subtitle, photos]);

  const [inView, setInView] = useState(false);
  const [customState, setCustomState] = useState<{ key: string; url: string } | null>(null);
  const [decodedKey, setDecodedKey] = useState<string>("");

  useEffect(() => {
    if (!useCustomRender) {
      setInView(false);
      return;
    }
    const node = rootRef.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          setInView(entry.isIntersecting);
        }
      },
      { rootMargin: "220px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [useCustomRender]);

  useEffect(() => {
    if (!renderInputs) return;
    const { cacheKey } = renderInputs;
    mountedCacheKeys.set(cacheKey, (mountedCacheKeys.get(cacheKey) ?? 0) + 1);
    return () => {
      const next = (mountedCacheKeys.get(cacheKey) ?? 1) - 1;
      if (next <= 0) mountedCacheKeys.delete(cacheKey);
      else mountedCacheKeys.set(cacheKey, next);
    };
  }, [renderInputs]);

  useEffect(() => {
    if (!renderInputs) {
      setCustomState(null);
      return;
    }
    const cached = previewUrlCache.get(renderInputs.cacheKey);
    if (cached) {
      touchCacheEntry(renderInputs.cacheKey, cached);
      setCustomState({ key: renderInputs.cacheKey, url: cached });
      return;
    }
    if (!inView) return;

    let active = true;
    const { promise, cancel } = enqueuePreviewRender(renderInputs.cacheKey, renderInputs.options);
    promise
      .then((url) => {
        if (active) setCustomState({ key: renderInputs.cacheKey, url });
      })
      .catch(() => {});

    return () => {
      active = false;
      cancel();
    };
  }, [renderInputs, inView]);

  const activeCustomUrl =
    useCustomRender && renderInputs && customState?.key === renderInputs.cacheKey
      ? customState.url
      : null;

  return (
    <span
      ref={rootRef}
      className={`real-tpl-preview ${className}`.trim()}
      data-preset={preset.id}
      data-aspect={effectiveAspect}
      style={{
        aspectRatio: String(aspectRatio),
        "--tpl-ratio": aspectRatio,
      } as CSSProperties}
      aria-hidden="true"
    >
      <img
        className="real-tpl-preview-img"
        src={staticSrc}
        alt=""
        loading="lazy"
        decoding="async"
        draggable={false}
      />
      {activeCustomUrl && renderInputs && (
        <img
          className="real-tpl-preview-img real-tpl-preview-custom"
          data-ready={decodedKey === renderInputs.cacheKey ? "" : undefined}
          src={activeCustomUrl}
          alt=""
          decoding="async"
          draggable={false}
          onLoad={() => setDecodedKey(renderInputs.cacheKey)}
        />
      )}
    </span>
  );
}
