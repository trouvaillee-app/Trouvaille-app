import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { RecipeValues } from "@/types";
import { formatFilmDateStamp, getEffectiveCropDimensions, loadSubjectMaskImage, renderFilmFrameToCanvas } from "@/lib/filmEngine";

interface FilmCanvasProps {
  sourceUrl: string;
  subjectMaskUrl?: string;
  recipe: RecipeValues;
  showOriginal?: boolean;
  preserveCropOnOriginal?: boolean;
  createdAt?: string;
  targetWidth?: number;
  targetHeight?: number;
  fitSource?: boolean;
  className?: string;
  style?: CSSProperties;
}

const MAX_THUMB_CACHE = 96;
const thumbCache = new Map<string, HTMLCanvasElement>();

function getThumbKey(
  sourceUrl: string,
  subjectMaskUrl: string | undefined,
  recipe: RecipeValues,
  showOriginal: boolean,
  createdAt: string | undefined,
  w: number,
  h: number,
): string {
  const srcKey = sourceUrl.length > 96 ? `${sourceUrl.slice(0, 48)}:${sourceUrl.length}:${sourceUrl.slice(-24)}` : sourceUrl;
  return `${srcKey}|${subjectMaskUrl ? "m1" : "m0"}|${w}x${h}|${showOriginal ? "orig" : JSON.stringify(recipe)}|${recipe.dateStamp ? createdAt ?? "" : ""}`;
}

export function FilmCanvas({
  sourceUrl, subjectMaskUrl, recipe, showOriginal = false, preserveCropOnOriginal = false, createdAt, targetWidth = 540,
  targetHeight = 720, fitSource = false, className = "", style,
}: FilmCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [loadedSource, setLoadedSource] = useState<{ url: string; image: HTMLImageElement }>();
  const [loadedMask, setLoadedMask] = useState<{ url: string; image: HTMLImageElement }>();
  const [rendered, setRendered] = useState(false);
  const image = loadedSource?.url === sourceUrl ? loadedSource.image : undefined;
  const maskImage = subjectMaskUrl && loadedMask?.url === subjectMaskUrl ? loadedMask.image : undefined;

  const isThumb = !fitSource && targetWidth <= 300;

  useEffect(() => {
    setRendered(false);
    const loaded = new Image();
    loaded.crossOrigin = "anonymous";
    loaded.onload = () => setLoadedSource({ url: sourceUrl, image: loaded });
    loaded.src = sourceUrl;
    return () => { loaded.onload = null; };
  }, [sourceUrl]);

  useEffect(() => {
    if (!subjectMaskUrl) {
      setLoadedMask(undefined);
      return;
    }
    let cancelled = false;
    void loadSubjectMaskImage(subjectMaskUrl).then((img) => {
      if (!cancelled && img) setLoadedMask({ url: subjectMaskUrl, image: img });
    });
    return () => { cancelled = true; };
  }, [subjectMaskUrl]);

  const effDims = fitSource && image
    ? getEffectiveCropDimensions(
        image.naturalWidth,
        image.naturalHeight,
        showOriginal && !preserveCropOnOriginal ? undefined : recipe.crop,
      )
    : undefined;
  const ratio = effDims?.ratio;
  const retinaMaxEdge =
    typeof window !== "undefined"
      ? Math.max(
          900,
          Math.min(
            1600,
            Math.round(
              Math.max(window.innerWidth || 0, window.innerHeight || 0) *
                Math.min(window.devicePixelRatio || 2, 3),
            ),
          ),
        )
      : 1200;
  const width = effDims
    ? Math.max(1, Math.round(Math.min(retinaMaxEdge, Math.max(effDims.width, effDims.height)) * (effDims.width >= effDims.height ? 1 : effDims.ratio)))
    : targetWidth;
  const height = ratio ? Math.max(1, Math.round(width / ratio)) : targetHeight;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !image) return;

    if (isThumb) {
      const key = getThumbKey(sourceUrl, subjectMaskUrl, recipe, showOriginal, createdAt, width, height);
      const cached = thumbCache.get(key);
      if (cached) {
        thumbCache.delete(key);
        thumbCache.set(key, cached);
        const ctx = canvas.getContext("2d");
        if (ctx) {
          if (canvas.width !== width) canvas.width = width;
          if (canvas.height !== height) canvas.height = height;
          ctx.drawImage(cached, 0, 0, width, height);
          setRendered(true);
          return;
        }
      }
      renderFilmFrameToCanvas(canvas, image, recipe, {
        showOriginal,
        preserveCropOnOriginal,
        targetWidth: width,
        targetHeight: height,
        subjectMask: maskImage,
        dateText: createdAt ? formatFilmDateStamp(createdAt, recipe.dateStyle) : undefined,
      });
      const snapshot = document.createElement("canvas");
      snapshot.width = width;
      snapshot.height = height;
      snapshot.getContext("2d")?.drawImage(canvas, 0, 0);
      thumbCache.set(key, snapshot);
      if (thumbCache.size > MAX_THUMB_CACHE) thumbCache.delete(thumbCache.keys().next().value!);
      setRendered(true);
      return;
    }

    renderFilmFrameToCanvas(canvas, image, recipe, {
      showOriginal,
      preserveCropOnOriginal,
      targetWidth: width,
      targetHeight: height,
      subjectMask: maskImage,
      dateText: createdAt ? formatFilmDateStamp(createdAt, recipe.dateStyle) : undefined,
    });
    setRendered(true);
  }, [image, maskImage, sourceUrl, subjectMaskUrl, recipe, showOriginal, preserveCropOnOriginal, createdAt, width, height, isThumb]);

  const mergedStyle: CSSProperties = rendered
    ? { ...style }
    : {
        backgroundImage: `url("${sourceUrl}")`,
        backgroundSize: "cover",
        backgroundPosition: "center",
        ...style,
      };

  return (
    <canvas
      ref={canvasRef}
      width={width}
      height={height}
      className={className}
      style={mergedStyle}
      data-wide={fitSource && width > height ? "" : undefined}
      data-ready={rendered ? "" : undefined}
      aria-hidden="true"
    />
  );
}
