import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { RecipeValues, RollPhotoItem } from "@/types";
import {
  formatFilmDateStamp,
  getEffectiveCropDimensions,
  renderFilmFrameToCanvas,
  type FilmSourceImage,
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

const MAX_VIDEO_SNAPSHOT_EDGE = 1080;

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
  const posterImgRef = useRef<HTMLImageElement | null>(null);
  const videoSnapshotRef = useRef<HTMLCanvasElement | null>(null);
  const scratchRef = useRef<HTMLCanvasElement | null>(null);
  const frameIndexRef = useRef(0);
  const dirtyRef = useRef(true);
  const drawFrameRef = useRef<(() => void) | null>(null);
  const resumeLoopRef = useRef<(() => void) | null>(null);
  const pauseLoopRef = useRef<(() => void) | null>(null);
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
    metaDurationSec: photo.videoMeta?.durationSec ?? 0,
    metaWidth: photo.videoMeta?.width || 1080,
    metaHeight: photo.videoMeta?.height || 1920,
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
    metaDurationSec: photo.videoMeta?.durationSec ?? 0,
    metaWidth: photo.videoMeta?.width || 1080,
    metaHeight: photo.videoMeta?.height || 1920,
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

  // Keep a decoded poster Image ready so presets/sliders grade LIVE immediately
  // even before the <video> decoder delivers HAVE_CURRENT_DATA.
  useEffect(() => {
    posterImgRef.current = null;
    if (!photo.originalDataUrl) return;
    let active = true;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (!active) return;
      posterImgRef.current = img;
      dirtyRef.current = true;
      drawFrameRef.current?.();
    };
    img.src = photo.originalDataUrl;
    return () => {
      active = false;
      img.onload = null;
    };
  }, [photo.originalDataUrl]);

  useEffect(() => {
    let cancelled = false;
    let revoke: (() => void) | undefined;
    let rafId = 0;
    let lastReport = 0;
    let lastDrawMs = 0;
    let lastDrawnVideoTime = -1;
    let hasDrawnVideoFrame = false;
    let playAttemptPending = false;

    setRendered(false);
    dirtyRef.current = true;

    const video = document.createElement("video");
    video.playsInline = true;
    video.setAttribute("playsinline", "");
    video.setAttribute("webkit-playsinline", "");
    video.preload = "auto";
    video.loop = false;
    // Start muted before load so iOS WKWebView never blocks initial frame decode.
    video.muted = true;
    videoRef.current = video;

    const getBounds = () => {
      const rawDur =
        Number.isFinite(video.duration) && video.duration > 0
          ? video.duration
          : stateRef.current.metaDurationSec;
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
      if (!canvas) return;

      const videoReady = video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0;
      const poster = posterImgRef.current;
      const posterReady = Boolean(poster && poster.complete && poster.naturalWidth > 0 && poster.naturalHeight > 0);
      if (!videoReady && !posterReady) return;

      let source: FilmSourceImage;
      let srcW: number;
      let srcH: number;

      if (videoReady) {
        srcW = video.videoWidth;
        srcH = video.videoHeight;
        // Snapshot the current <video> frame onto a 2D canvas first so WebGL
        // texImage2D never hits iOS WKWebView direct HTMLVideoElement upload quirks.
        const snapScale = Math.min(1, MAX_VIDEO_SNAPSHOT_EDGE / Math.max(srcW, srcH));
        const snapW = Math.max(2, 2 * Math.round((srcW * snapScale) / 2));
        const snapH = Math.max(2, 2 * Math.round((srcH * snapScale) / 2));
        const snap = (videoSnapshotRef.current ??= document.createElement("canvas"));
        if (snap.width !== snapW) snap.width = snapW;
        if (snap.height !== snapH) snap.height = snapH;
        const snapCtx = snap.getContext("2d");
        if (snapCtx) {
          try {
            snapCtx.drawImage(video, 0, 0, snapW, snapH);
            source = snap;
          } catch {
            if (!posterReady || !poster) return;
            source = poster;
            srcW = poster.naturalWidth;
            srcH = poster.naturalHeight;
          }
        } else {
          source = video;
        }
        lastDrawnVideoTime = video.currentTime;
        hasDrawnVideoFrame = true;
      } else {
        source = poster!;
        srcW = poster!.naturalWidth;
        srcH = poster!.naturalHeight;
      }

      const cur = stateRef.current;
      const dims = cur.fitSource
        ? getEffectiveCropDimensions(
            srcW,
            srcH,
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
        renderFilmFrameToCanvas(scratch, source, cur.recipe, {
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
        renderFilmFrameToCanvas(canvas, source, cur.recipe, {
          showOriginal: cur.showOriginal,
          targetWidth: w,
          targetHeight: h,
          seed: frameIdx,
          dateText,
        });
      }
      dirtyRef.current = false;
      lastDrawMs = performance.now();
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
      if (!rafId) return;
      cancelAnimationFrame(rafId);
      rafId = 0;
    };

    const scheduleNext = () => {
      if (cancelled || document.hidden || !stateRef.current.playing || rafId) return;
      rafId = requestAnimationFrame(onTick);
    };

    const safePlay = () => {
      if (cancelled || document.hidden || !stateRef.current.playing) return;
      video.muted = Boolean(stateRef.current.muted);
      if (!playAttemptPending && video.paused) {
        playAttemptPending = true;
        const p = video.play();
        if (p && typeof p.then === "function") {
          void p
            .then(() => {
              playAttemptPending = false;
            })
            .catch(() => {
              playAttemptPending = false;
              if (cancelled || video.muted) return;
              video.muted = true;
              void video.play().catch(() => undefined);
            });
        } else {
          playAttemptPending = false;
        }
      }
      scheduleNext();
    };

    const pauseLoop = () => {
      cancelSchedule();
      video.pause();
      dirtyRef.current = true;
      drawFrame();
    };

    const onTick = (now: number) => {
      rafId = 0;
      if (cancelled || document.hidden || !stateRef.current.playing) return;
      if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
        if (video.paused && !playAttemptPending) {
          safePlay();
        }
        enforceTrimLoop();
        const videoTimeChanged = Math.abs(video.currentTime - lastDrawnVideoTime) > 0.0005;
        if (dirtyRef.current || !hasDrawnVideoFrame || videoTimeChanged || now - lastDrawMs >= 41) {
          drawFrame();
        }
      } else if (dirtyRef.current) {
        drawFrame();
      }
      scheduleNext();
    };

    resumeLoopRef.current = safePlay;
    pauseLoopRef.current = pauseLoop;

    const onLoadedMetadata = () => {
      if (cancelled) return;
      const w = video.videoWidth || stateRef.current.metaWidth || 1080;
      const h = video.videoHeight || stateRef.current.metaHeight || 1920;
      const rawDur =
        Number.isFinite(video.duration) && video.duration > 0
          ? video.duration
          : stateRef.current.metaDurationSec;
      setVideoDims({ width: w, height: h });
      stateRef.current.onReady?.({ width: w, height: h, durationSec: rawDur });
      const { start } = getBounds();
      if (start > 0.02) video.currentTime = start;
      dirtyRef.current = true;
      drawFrame();
      if (stateRef.current.playing) safePlay();
    };

    const onReadyToDraw = () => {
      if (cancelled) return;
      dirtyRef.current = true;
      drawFrame();
      if (stateRef.current.playing) safePlay();
    };

    const onPlaying = () => {
      if (cancelled) return;
      dirtyRef.current = true;
      drawFrame();
      scheduleNext();
    };

    const onSeeked = () => {
      if (cancelled) return;
      dirtyRef.current = true;
      drawFrame();
      const rawDur =
        Number.isFinite(video.duration) && video.duration > 0
          ? video.duration
          : stateRef.current.metaDurationSec;
      stateRef.current.onTimeUpdate?.(video.currentTime, rawDur);
    };

    const onTimeUpdateEvent = () => {
      if (cancelled || rafId) return;
      if (video.readyState >= 2) {
        drawFrame();
      }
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
    video.addEventListener("loadeddata", onReadyToDraw);
    video.addEventListener("canplay", onReadyToDraw);
    video.addEventListener("playing", onPlaying);
    video.addEventListener("seeked", onSeeked);
    video.addEventListener("timeupdate", onTimeUpdateEvent);
    video.addEventListener("ended", onEnded);
    document.addEventListener("visibilitychange", onVisibility);

    // Draw graded poster immediately if already loaded while video resolves.
    drawFrame();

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
      if (stateRef.current.playing) {
        scheduleNext();
      }
    });

    return () => {
      cancelled = true;
      drawFrameRef.current = null;
      resumeLoopRef.current = null;
      pauseLoopRef.current = null;
      cancelSchedule();
      document.removeEventListener("visibilitychange", onVisibility);
      video.removeEventListener("loadedmetadata", onLoadedMetadata);
      video.removeEventListener("loadeddata", onReadyToDraw);
      video.removeEventListener("canplay", onReadyToDraw);
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("timeupdate", onTimeUpdateEvent);
      video.removeEventListener("ended", onEnded);
      video.pause();
      video.removeAttribute("src");
      video.load();
      videoRef.current = null;
      revoke?.();
    };
  }, [photo.videoUri, photo.videoFilePath]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = Boolean(effectiveMuted);
    if (stateRef.current.playing && video.paused && video.readyState >= 2 && !document.hidden) {
      resumeLoopRef.current?.();
    }
  }, [effectiveMuted]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (playing && !document.hidden) {
      resumeLoopRef.current?.();
    } else {
      pauseLoopRef.current?.();
    }
  }, [playing]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || seekTime === null || !Number.isFinite(seekTime)) return;
    const rawDur =
      Number.isFinite(video.duration) && video.duration > 0
        ? video.duration
        : stateRef.current.metaDurationSec;
    const clamped = rawDur > 0 ? Math.max(0, Math.min(seekTime, Math.max(0, rawDur - 0.02))) : Math.max(0, seekTime);
    if (Math.abs(video.currentTime - clamped) > 0.015) {
      video.currentTime = clamped;
    } else {
      dirtyRef.current = true;
      drawFrameRef.current?.();
    }
  }, [seekTime]);

  useEffect(() => {
    dirtyRef.current = true;
    drawFrameRef.current?.();
  }, [
    recipe,
    showOriginal,
    effectiveGateWeave,
    effectiveShutterFlicker,
    effectiveTrimStart,
    effectiveTrimEnd,
    photo.createdAt,
    width,
    height,
  ]);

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
