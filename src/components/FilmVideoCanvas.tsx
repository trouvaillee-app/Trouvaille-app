import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { RecipeValues, RollPhotoItem } from "@/types";
import {
  formatFilmDateStamp,
  getEffectiveCropDimensions,
  renderFilmFrameToCanvas,
} from "@/lib/filmEngine";
import { compositeVideoFrame } from "@/lib/videoExposure";
import { resolveVideoPlaybackUrl } from "@/lib/videoStorage";

export interface FilmVideoCanvasProps {
  photo: RollPhotoItem;
  recipe?: RecipeValues;
  showOriginal?: boolean;
  playing?: boolean;
  muted?: boolean;
  seekTime?: number | null;
  gateWeave?: boolean;
  shutterFlicker?: boolean;
  trimStart?: number;
  trimEnd?: number;
  fitSource?: boolean;
  targetWidth?: number;
  targetHeight?: number;
  className?: string;
  style?: CSSProperties;
  onTimeUpdate?: (timeSec: number, durationSec: number) => void;
  onReady?: (meta: { width: number; height: number; durationSec: number }) => void;
}

export function FilmVideoCanvas({
  photo,
  recipe: recipeProp,
  showOriginal = false,
  playing = true,
  muted,
  seekTime = null,
  gateWeave,
  shutterFlicker,
  trimStart,
  trimEnd,
  fitSource = false,
  targetWidth = 540,
  targetHeight = 720,
  className = "",
  style,
  onTimeUpdate,
  onReady,
}: FilmVideoCanvasProps) {
  const recipe = recipeProp ?? photo.recipe;
  const effectiveMuted = muted ?? photo.videoMeta?.muted ?? false;
  const effectiveGateWeave = gateWeave ?? photo.videoMeta?.gateWeave ?? false;
  const effectiveShutterFlicker = shutterFlicker ?? photo.videoMeta?.shutterFlicker ?? false;
  const effectiveTrimStart = Math.max(0, trimStart ?? photo.videoMeta?.trimStart ?? 0);
  const effectiveTrimEnd = trimEnd ?? photo.videoMeta?.trimEnd;

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const scratchRef = useRef<HTMLCanvasElement | null>(null);
  const frameIndexRef = useRef(0);
  const drawFrameRef = useRef<(() => void) | null>(null);
  const resumeLoopRef = useRef<(() => void) | null>(null);
  const [rendered, setRendered] = useState(false);
  const [videoDims, setVideoDims] = useState<{ width: number; height: number }>(() => ({
    width: photo.videoMeta?.width || 1080,
    height: photo.videoMeta?.height || 1920,
  }));

  const stateRef = useRef({
    recipe,
    showOriginal,
    playing,
    muted: effectiveMuted,
    gateWeave: effectiveGateWeave,
    shutterFlicker: effectiveShutterFlicker,
    trimStart: effectiveTrimStart,
    trimEnd: effectiveTrimEnd,
    createdAt: photo.createdAt,
    fitSource,
    targetWidth,
    targetHeight,
    onTimeUpdate,
    onReady,
  });
  stateRef.current = {
    recipe,
    showOriginal,
    playing,
    muted: effectiveMuted,
    gateWeave: effectiveGateWeave,
    shutterFlicker: effectiveShutterFlicker,
    trimStart: effectiveTrimStart,
    trimEnd: effectiveTrimEnd,
    createdAt: photo.createdAt,
    fitSource,
    targetWidth,
    targetHeight,
    onTimeUpdate,
    onReady,
  };

  const effDims = fitSource
    ? getEffectiveCropDimensions(
        videoDims.width,
        videoDims.height,
        showOriginal ? undefined : recipe.crop,
      )
    : undefined;
  const width = effDims
    ? Math.max(
        2,
        2 * Math.round((Math.min(900, Math.max(effDims.width, effDims.height)) * (effDims.width >= effDims.height ? 1 : effDims.ratio)) / 2),
      )
    : targetWidth;
  const height = effDims
    ? Math.max(2, 2 * Math.round((width / effDims.ratio) / 2))
    : targetHeight;

  useEffect(() => {
    let cancelled = false;
    let revoke: (() => void) | undefined;
    let frameHandle = 0;
    let usingVfc = false;
    let lastReport = 0;

    setRendered(false);
    const video = document.createElement("video");
    video.playsInline = true;
    video.preload = "auto";
    video.muted = Boolean(stateRef.current.muted);
    videoRef.current = video;

    const getBounds = () => {
      const rawDur =
        Number.isFinite(video.duration) && video.duration > 0
          ? video.duration
          : (photo.videoMeta?.durationSec ?? 0);
      const start = Math.max(0, Math.min(stateRef.current.trimStart, Math.max(0, rawDur - 0.1)));
      const end =
        stateRef.current.trimEnd !== undefined && rawDur > 0
          ? Math.max(start + 0.1, Math.min(stateRef.current.trimEnd, rawDur))
          : rawDur;
      return { rawDur, start, end };
    };

    const drawFrame = () => {
      if (cancelled) return;
      const canvas = canvasRef.current;
      if (!canvas || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;

      const cur = stateRef.current;
      const dims = cur.fitSource
        ? getEffectiveCropDimensions(
            video.videoWidth,
            video.videoHeight,
            cur.showOriginal ? undefined : cur.recipe.crop,
          )
        : undefined;
      const w = dims
        ? Math.max(
            2,
            2 * Math.round((Math.min(900, Math.max(dims.width, dims.height)) * (dims.width >= dims.height ? 1 : dims.ratio)) / 2),
          )
        : cur.targetWidth;
      const h = dims ? Math.max(2, 2 * Math.round((w / dims.ratio) / 2)) : cur.targetHeight;
      const frameIdx = (frameIndexRef.current = (frameIndexRef.current + 1) % 1_000_000);
      const dateText = cur.createdAt
        ? formatFilmDateStamp(cur.createdAt, cur.recipe.dateStyle)
        : undefined;

      const applyMotion = !cur.showOriginal && (cur.gateWeave || cur.shutterFlicker);
      if (applyMotion) {
        const scratch = (scratchRef.current ??= document.createElement("canvas"));
        renderFilmFrameToCanvas(scratch, video, cur.recipe, {
          showOriginal: cur.showOriginal,
          targetWidth: w,
          targetHeight: h,
          seed: frameIdx,
          dateText,
        });
        if (canvas.width !== w) canvas.width = w;
        if (canvas.height !== h) canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          compositeVideoFrame(ctx, scratch, 0, 0, w, h, w, h, {
            frameIndex: frameIdx,
            gateWeave: cur.gateWeave,
            shutterFlicker: cur.shutterFlicker,
          });
        }
      } else {
        renderFilmFrameToCanvas(canvas, video, cur.recipe, {
          showOriginal: cur.showOriginal,
          targetWidth: w,
          targetHeight: h,
          seed: frameIdx,
          dateText,
        });
      }
      setRendered(true);
    };
    drawFrameRef.current = drawFrame;

    const enforceTrimLoop = () => {
      const { rawDur, start, end } = getBounds();
      if (rawDur <= 0) return;
      if (end > start && video.currentTime >= end - 0.03) {
        video.currentTime = start;
        if (stateRef.current.playing && video.paused) {
          void video.play().catch(() => undefined);
        }
      } else if (video.currentTime < start - 0.05) {
        video.currentTime = start;
      }
      const now = performance.now();
      if (now - lastReport >= 66) {
        lastReport = now;
        stateRef.current.onTimeUpdate?.(video.currentTime, rawDur);
      }
    };

    const cancelSchedule = () => {
      if (!frameHandle) return;
      if (usingVfc && typeof video.cancelVideoFrameCallback === "function") {
        video.cancelVideoFrameCallback(frameHandle);
      } else {
        cancelAnimationFrame(frameHandle);
      }
      frameHandle = 0;
    };

    const scheduleNext = () => {
      if (cancelled || document.hidden || !stateRef.current.playing || frameHandle) return;
      if (typeof video.requestVideoFrameCallback === "function") {
        usingVfc = true;
        frameHandle = video.requestVideoFrameCallback(onTick);
      } else {
        usingVfc = false;
        frameHandle = requestAnimationFrame(onTick);
      }
    };

    const onTick = () => {
      frameHandle = 0;
      if (cancelled) return;
      enforceTrimLoop();
      drawFrame();
      scheduleNext();
    };

    const safePlay = () => {
      if (cancelled || document.hidden || !stateRef.current.playing) return;
      video.muted = Boolean(stateRef.current.muted);
      const p = video.play();
      if (p) {
        void p.catch(() => {
          if (cancelled || video.muted) return;
          video.muted = true;
          void video.play().catch(() => undefined);
        });
      }
      scheduleNext();
    };
    resumeLoopRef.current = safePlay;

    const onLoadedMetadata = () => {
      if (cancelled) return;
      const w = video.videoWidth || photo.videoMeta?.width || 1080;
      const h = video.videoHeight || photo.videoMeta?.height || 1920;
      const rawDur =
        Number.isFinite(video.duration) && video.duration > 0
          ? video.duration
          : (photo.videoMeta?.durationSec ?? 0);
      setVideoDims({ width: w, height: h });
      stateRef.current.onReady?.({ width: w, height: h, durationSec: rawDur });
      const { start } = getBounds();
      if (start > 0.02) video.currentTime = start;
    };

    const onLoadedData = () => {
      if (cancelled) return;
      drawFrame();
      if (stateRef.current.playing) safePlay();
    };

    const onSeeked = () => {
      if (cancelled) return;
      drawFrame();
      const rawDur =
        Number.isFinite(video.duration) && video.duration > 0
          ? video.duration
          : (photo.videoMeta?.durationSec ?? 0);
      stateRef.current.onTimeUpdate?.(video.currentTime, rawDur);
    };

    const onEnded = () => {
      if (cancelled) return;
      const { start } = getBounds();
      video.currentTime = start;
      if (stateRef.current.playing) safePlay();
    };

    const onVisibility = () => {
      if (document.hidden) {
        cancelSchedule();
        video.pause();
      } else if (stateRef.current.playing) {
        safePlay();
      }
    };

    video.addEventListener("loadedmetadata", onLoadedMetadata);
    video.addEventListener("loadeddata", onLoadedData);
    video.addEventListener("seeked", onSeeked);
    video.addEventListener("ended", onEnded);
    document.addEventListener("visibilitychange", onVisibility);

    void resolveVideoPlaybackUrl(photo.videoUri, photo.videoFilePath).then((resolved) => {
      if (cancelled) {
        resolved.revoke?.();
        return;
      }
      revoke = resolved.revoke;
      if (!resolved.url) return;
      if (resolved.url.startsWith("http://") || resolved.url.startsWith("https://")) {
        video.crossOrigin = "anonymous";
      }
      video.src = resolved.url;
      video.load();
    });

    return () => {
      cancelled = true;
      drawFrameRef.current = null;
      resumeLoopRef.current = null;
      cancelSchedule();
      document.removeEventListener("visibilitychange", onVisibility);
      video.removeEventListener("loadedmetadata", onLoadedMetadata);
      video.removeEventListener("loadeddata", onLoadedData);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("ended", onEnded);
      video.pause();
      video.removeAttribute("src");
      video.load();
      videoRef.current = null;
      revoke?.();
    };
  }, [photo.videoUri, photo.videoFilePath, photo.videoMeta?.durationSec, photo.videoMeta?.width, photo.videoMeta?.height]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = Boolean(effectiveMuted);
  }, [effectiveMuted]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (playing && !document.hidden) {
      resumeLoopRef.current?.();
    } else {
      video.pause();
    }
  }, [playing]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || seekTime === null || !Number.isFinite(seekTime)) return;
    const rawDur =
      Number.isFinite(video.duration) && video.duration > 0
        ? video.duration
        : (photo.videoMeta?.durationSec ?? 0);
    const clamped = rawDur > 0 ? Math.max(0, Math.min(seekTime, Math.max(0, rawDur - 0.02))) : Math.max(0, seekTime);
    if (Math.abs(video.currentTime - clamped) > 0.015) {
      video.currentTime = clamped;
    } else {
      drawFrameRef.current?.();
    }
  }, [seekTime, photo.videoMeta?.durationSec]);

  useEffect(() => {
    drawFrameRef.current?.();
  }, [recipe, showOriginal, effectiveGateWeave, effectiveShutterFlicker, width, height]);

  const mergedStyle: CSSProperties = rendered
    ? { ...style }
    : {
        backgroundImage: `url("${photo.originalDataUrl}")`,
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
