import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type CSSProperties } from "react";
import { Capacitor } from "@capacitor/core";
import type { RecipeValues, RollPhotoItem } from "@/types";
import {
  formatFilmDateStamp,
  getEffectiveCropDimensions,
  renderFilmFrameToCanvas,
  type FilmSourceImage,
} from "@/lib/filmEngine";
import { compositeVideoFrame } from "@/lib/videoExposure";
import { resolveVideoPlaybackUrl } from "@/lib/videoStorage";

export interface FilmVideoCanvasHandle {
  play: () => void;
  pause: () => void;
  togglePlay: () => boolean;
  seek: (timeSec: number) => void;
  setMuted: (muted: boolean) => void;
}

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
  onPlayingChange?: (playing: boolean) => void;
  onReady?: (meta: { width: number; height: number; durationSec: number }) => void;
}

const MAX_VIDEO_SNAPSHOT_EDGE = 1280;
const SEEK_SETTLE_TIMEOUT_MS = 1500;

function getRetinaVideoCap(): number {
  if (typeof window === "undefined") return 1080;
  const dpr = Math.min(window.devicePixelRatio || 2, 3);
  const longest = Math.max(window.innerWidth || 0, window.innerHeight || 0);
  if (!longest) return 1080;
  return Math.max(900, Math.min(1440, Math.round(longest * dpr)));
}

// Keep decoded <video> inside viewport with non-zero dimensions so iOS WKWebView never
// suspends AVPlayer decoding while the graded <canvas> paints cleanly on top.
const HIDDEN_VIDEO_STYLE: CSSProperties = {
  position: "fixed",
  top: 0,
  left: 0,
  width: 16,
  height: 16,
  opacity: 0.01,
  pointerEvents: "none",
  zIndex: 0,
};

export const FilmVideoCanvas = forwardRef<FilmVideoCanvasHandle, FilmVideoCanvasProps>(
  function FilmVideoCanvas(
    {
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
      onPlayingChange,
      onReady,
    },
    ref,
  ) {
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
    const resumeLoopRef = useRef<((fromGesture?: boolean) => void) | null>(null);
    const pauseLoopRef = useRef<(() => void) | null>(null);
    const seekOnceRef = useRef<((targetSec: number, force?: boolean) => void) | null>(null);
    const autoplayMutedFallbackRef = useRef(false);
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
      onPlayingChange,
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
      onPlayingChange,
      onReady,
    };

    const retinaCap = getRetinaVideoCap();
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
          2 *
            Math.round(
              (Math.min(retinaCap, Math.max(effDims.width, effDims.height)) *
                (effDims.width >= effDims.height ? 1 : effDims.ratio)) /
                2,
            ),
        )
      : targetWidth;
    const height = effDims ? Math.max(2, 2 * Math.round(width / effDims.ratio / 2)) : targetHeight;

    useImperativeHandle(ref, () => ({
      play: () => {
        autoplayMutedFallbackRef.current = false;
        stateRef.current.playing = true;
        resumeLoopRef.current?.(true);
      },
      pause: () => {
        stateRef.current.playing = false;
        pauseLoopRef.current?.();
      },
      togglePlay: () => {
        const next = !stateRef.current.playing;
        stateRef.current.playing = next;
        if (next) {
          autoplayMutedFallbackRef.current = false;
          resumeLoopRef.current?.(true);
        } else {
          pauseLoopRef.current?.();
        }
        return next;
      },
      seek: (timeSec: number) => {
        seekOnceRef.current?.(timeSec, true);
      },
      setMuted: (nextMuted: boolean) => {
        autoplayMutedFallbackRef.current = false;
        stateRef.current.muted = nextMuted;
        const video = videoRef.current;
        if (video) {
          video.muted = Boolean(nextMuted);
          if (stateRef.current.playing && video.paused && !document.hidden) {
            resumeLoopRef.current?.(true);
          }
        }
      },
    }), []);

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
      const video = videoRef.current;
      if (!video) return;

      let cancelled = false;
      let revoke: (() => void) | undefined;
      let rafId = 0;
      let vfcId = 0;
      let lastReport = 0;
      let lastReportedTime = -1;
      let lastDrawMs = 0;
      let lastDrawnVideoTime = -1;
      let hasDrawnVideoFrame = false;
      let playAttemptPending = false;
      let sourceLoaded = false;
      let triedFallbackUrl = false;
      let pendingSeekTarget: number | null = null;
      let pendingSeekStartedAt = 0;
      let deferredSeekTarget: number | null = null;

      setRendered(false);
      dirtyRef.current = true;
      autoplayMutedFallbackRef.current = false;

      video.playsInline = true;
      video.setAttribute("playsinline", "");
      video.setAttribute("webkit-playsinline", "");
      video.preload = "auto";
      video.loop = false;
      // Start muted before load so iOS WKWebView never blocks initial frame decode.
      video.muted = true;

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

      const reportTime = (force = false, nowMs?: number) => {
        const { rawDur } = getBounds();
        const now = nowMs ?? performance.now();
        const reported =
          pendingSeekTarget !== null && now - pendingSeekStartedAt < SEEK_SETTLE_TIMEOUT_MS
            ? pendingSeekTarget
            : video.currentTime;
        const safeReported = Number.isFinite(reported) ? reported : 0;
        const jumped = Math.abs(safeReported - lastReportedTime) >= 0.08;
        if (!force && !jumped && now - lastReport < 50) return;
        lastReport = now;
        lastReportedTime = safeReported;
        stateRef.current.onTimeUpdate?.(safeReported, rawDur);
      };

      const seekVideoOnce = (targetSec: number, force = false) => {
        if (cancelled || !Number.isFinite(targetSec)) return;
        const { rawDur } = getBounds();
        const clamped =
          rawDur > 0 ? Math.max(0, Math.min(targetSec, Math.max(0, rawDur - 0.02))) : Math.max(0, targetSec);

        // Defer seek until metadata arrives so readyState === 0 never silently drops trimStart.
        if (video.readyState < 1) {
          deferredSeekTarget = clamped;
          pendingSeekTarget = clamped;
          pendingSeekStartedAt = performance.now();
          reportTime(true);
          return;
        }

        const now = performance.now();
        if (
          !force &&
          pendingSeekTarget !== null &&
          Math.abs(pendingSeekTarget - clamped) < 0.05 &&
          now - pendingSeekStartedAt < SEEK_SETTLE_TIMEOUT_MS
        ) {
          return;
        }
        if (Math.abs(video.currentTime - clamped) <= 0.015 && !video.seeking) {
          pendingSeekTarget = null;
          dirtyRef.current = true;
          drawFrame();
          reportTime(true);
          return;
        }

        deferredSeekTarget = null;
        pendingSeekTarget = clamped;
        pendingSeekStartedAt = now;
        try {
          video.currentTime = clamped;
        } catch {
          deferredSeekTarget = clamped;
        }
        reportTime(true);
      };
      seekOnceRef.current = seekVideoOnce;

      const drawFrame = () => {
        if (cancelled) return;
        const canvas = canvasRef.current;
        if (!canvas) return;

        const videoReady = video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0;
        const poster = posterImgRef.current;
        const posterReady = Boolean(
          poster && poster.complete && poster.naturalWidth > 0 && poster.naturalHeight > 0,
        );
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
        const cap = getRetinaVideoCap();
        const dims = cur.fitSource
          ? getEffectiveCropDimensions(srcW, srcH, cur.showOriginal ? undefined : cur.recipe.crop)
          : undefined;
        const w = dims
          ? Math.max(
              2,
              2 *
                Math.round(
                  (Math.min(cap, Math.max(dims.width, dims.height)) *
                    (dims.width >= dims.height ? 1 : dims.ratio)) /
                    2,
                ),
            )
          : cur.targetWidth;
        const h = dims ? Math.max(2, 2 * Math.round(w / dims.ratio / 2)) : cur.targetHeight;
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

      const enforceTrimLoop = (nowMs?: number) => {
        const { rawDur, start, end } = getBounds();
        if (rawDur <= 0 || video.readyState < 1) return;

        const now = nowMs ?? performance.now();
        if (pendingSeekTarget !== null) {
          if (
            !video.seeking &&
            Math.abs(video.currentTime - pendingSeekTarget) <= 0.12
          ) {
            pendingSeekTarget = null;
          } else if (now - pendingSeekStartedAt < SEEK_SETTLE_TIMEOUT_MS) {
            // Never thrash currentTime while AVPlayer/WebKit is completing a seek.
            reportTime(false, now);
            return;
          } else {
            pendingSeekTarget = null;
          }
        }

        if (video.seeking) {
          reportTime(false, now);
          return;
        }

        if (end > start && video.currentTime >= end - 0.03) {
          seekVideoOnce(start);
          if (stateRef.current.playing && video.paused) {
            safePlay(false);
          }
        } else if (start > 0.02 && video.currentTime < start - 0.08) {
          seekVideoOnce(start);
        }
        reportTime(false, now);
      };

      const cancelSchedule = () => {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
        if (vfcId && typeof video.cancelVideoFrameCallback === "function") {
          try {
            video.cancelVideoFrameCallback(vfcId);
          } catch {
            // Ignore cancellation errors on torn-down video elements.
          }
          vfcId = 0;
        }
      };

      const scheduleNext = () => {
        if (cancelled || document.hidden || !stateRef.current.playing) return;
        if (!rafId) {
          rafId = requestAnimationFrame(onTick);
        }
        if (!vfcId && typeof video.requestVideoFrameCallback === "function") {
          vfcId = video.requestVideoFrameCallback(() => {
            vfcId = 0;
            if (cancelled || document.hidden || !stateRef.current.playing) return;
            enforceTrimLoop();
            drawFrame();
            scheduleNext();
          });
        }
      };

      const safePlay = (fromGesture = false) => {
        if (cancelled || document.hidden || !stateRef.current.playing) return;
        if (!sourceLoaded) {
          scheduleNext();
          return;
        }

        const { rawDur, start, end } = getBounds();
        if (rawDur > 0 && video.readyState >= 1 && !video.seeking) {
          if ((start > 0.02 && video.currentTime < start - 0.08) || (end > start && video.currentTime >= end - 0.03)) {
            seekVideoOnce(start);
          }
        } else if (start > 0.02 && video.readyState < 1 && deferredSeekTarget === null) {
          deferredSeekTarget = start;
        }

        if (fromGesture) {
          autoplayMutedFallbackRef.current = false;
        }
        const desiredMuted = autoplayMutedFallbackRef.current ? true : Boolean(stateRef.current.muted);
        if (video.muted !== desiredMuted) {
          video.muted = desiredMuted;
        }

        if (!playAttemptPending && video.paused) {
          playAttemptPending = true;
          const p = video.play();
          if (p && typeof p.then === "function") {
            void p
              .then(() => {
                playAttemptPending = false;
                if (!cancelled && stateRef.current.playing) {
                  scheduleNext();
                }
              })
              .catch(() => {
                if (cancelled) {
                  playAttemptPending = false;
                  return;
                }
                if (!video.muted) {
                  // iOS WKWebView may block non-gesture unmuted autoplay; keep fallback muted
                  // without flapping mute back off on the next animation frame.
                  autoplayMutedFallbackRef.current = true;
                  video.muted = true;
                  const retry = video.play();
                  if (retry && typeof retry.then === "function") {
                    void retry
                      .then(() => {
                        playAttemptPending = false;
                        if (!cancelled && stateRef.current.playing) {
                          scheduleNext();
                        }
                      })
                      .catch(() => {
                        playAttemptPending = false;
                        if (!cancelled) {
                          stateRef.current.playing = false;
                          stateRef.current.onPlayingChange?.(false);
                        }
                      });
                    return;
                  }
                }
                playAttemptPending = false;
                if (!cancelled && video.paused) {
                  stateRef.current.playing = false;
                  stateRef.current.onPlayingChange?.(false);
                }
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
        reportTime(true);
      };

      const onTick = (now: number) => {
        rafId = 0;
        if (cancelled || document.hidden || !stateRef.current.playing) return;
        if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
          if (video.paused && !playAttemptPending) {
            safePlay(false);
          }
          enforceTrimLoop(now);
          const videoTimeChanged = Math.abs(video.currentTime - lastDrawnVideoTime) > 0.0005;
          if (dirtyRef.current || !hasDrawnVideoFrame || videoTimeChanged || now - lastDrawMs >= 41) {
            drawFrame();
          }
        } else {
          if (sourceLoaded && video.paused && !playAttemptPending) {
            safePlay(false);
          }
          if (dirtyRef.current) {
            drawFrame();
          }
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
        const initialTarget = deferredSeekTarget ?? (start > 0.02 ? start : null);
        deferredSeekTarget = null;
        if (initialTarget !== null && initialTarget > 0.01) {
          seekVideoOnce(initialTarget, true);
        } else {
          reportTime(true);
        }
        dirtyRef.current = true;
        drawFrame();
        if (stateRef.current.playing) safePlay(false);
      };

      const onReadyToDraw = () => {
        if (cancelled) return;
        dirtyRef.current = true;
        drawFrame();
        if (stateRef.current.playing) safePlay(false);
      };

      const onPlaying = () => {
        if (cancelled) return;
        playAttemptPending = false;
        dirtyRef.current = true;
        enforceTrimLoop();
        drawFrame();
        reportTime(true);
        scheduleNext();
      };

      const onSeeked = () => {
        if (cancelled) return;
        pendingSeekTarget = null;
        dirtyRef.current = true;
        drawFrame();
        reportTime(true);
        if (stateRef.current.playing && video.paused && !playAttemptPending) {
          safePlay(false);
        }
      };

      const onTimeUpdateEvent = () => {
        if (cancelled) return;
        enforceTrimLoop();
        reportTime(false);
        if (!rafId && video.readyState >= 2) {
          drawFrame();
        }
      };

      const onEnded = () => {
        if (cancelled) return;
        const { start } = getBounds();
        seekVideoOnce(start, true);
        if (stateRef.current.playing) safePlay(false);
      };

      const onError = () => {
        if (cancelled) return;
        playAttemptPending = false;
        if (!triedFallbackUrl && video.src.startsWith("trouvaille-cam://media/") && photo.videoFilePath) {
          triedFallbackUrl = true;
          const fallbackUrl = Capacitor.convertFileSrc(photo.videoFilePath);
          if (fallbackUrl && fallbackUrl !== video.src) {
            video.removeAttribute("crossorigin");
            video.src = fallbackUrl;
            video.load();
            if (stateRef.current.playing) safePlay(false);
            return;
          }
        }
        if (stateRef.current.playing) {
          stateRef.current.playing = false;
          stateRef.current.onPlayingChange?.(false);
        }
      };

      const onVisibility = () => {
        if (document.hidden) {
          cancelSchedule();
          video.pause();
        } else if (stateRef.current.playing) {
          safePlay(false);
        }
      };

      video.addEventListener("loadedmetadata", onLoadedMetadata);
      video.addEventListener("loadeddata", onReadyToDraw);
      video.addEventListener("canplay", onReadyToDraw);
      video.addEventListener("playing", onPlaying);
      video.addEventListener("seeked", onSeeked);
      video.addEventListener("timeupdate", onTimeUpdateEvent);
      video.addEventListener("ended", onEnded);
      video.addEventListener("error", onError);
      document.addEventListener("visibilitychange", onVisibility);

      // Draw graded poster immediately if already loaded while video resolves.
      drawFrame();

      void resolveVideoPlaybackUrl(photo.videoUri, photo.videoFilePath).then((resolved) => {
        if (cancelled) {
          resolved.revoke?.();
          return;
        }
        revoke = resolved.revoke;
        if (!resolved.url) {
          if (stateRef.current.playing) {
            stateRef.current.playing = false;
            stateRef.current.onPlayingChange?.(false);
          }
          return;
        }
        if (
          resolved.url.startsWith("http://") ||
          resolved.url.startsWith("https://") ||
          resolved.url.startsWith("trouvaille-cam://")
        ) {
          video.crossOrigin = "anonymous";
        } else {
          video.removeAttribute("crossorigin");
        }
        sourceLoaded = true;
        video.src = resolved.url;
        video.load();
        if (stateRef.current.playing) {
          // Trigger play immediately after load so iOS WKWebView starts decoding frames.
          safePlay(false);
        }
      });

      return () => {
        cancelled = true;
        drawFrameRef.current = null;
        resumeLoopRef.current = null;
        pauseLoopRef.current = null;
        seekOnceRef.current = null;
        cancelSchedule();
        document.removeEventListener("visibilitychange", onVisibility);
        video.removeEventListener("loadedmetadata", onLoadedMetadata);
        video.removeEventListener("loadeddata", onReadyToDraw);
        video.removeEventListener("canplay", onReadyToDraw);
        video.removeEventListener("playing", onPlaying);
        video.removeEventListener("seeked", onSeeked);
        video.removeEventListener("timeupdate", onTimeUpdateEvent);
        video.removeEventListener("ended", onEnded);
        video.removeEventListener("error", onError);
        video.pause();
        video.removeAttribute("src");
        video.load();
        revoke?.();
      };
    }, [photo.videoUri, photo.videoFilePath]);

    useEffect(() => {
      const video = videoRef.current;
      if (!video) return;
      if (!effectiveMuted) {
        // Only lift autoplay fallback when user explicitly toggles muted prop.
        autoplayMutedFallbackRef.current = false;
      }
      video.muted = Boolean(effectiveMuted);
      if (stateRef.current.playing && video.paused && video.readyState >= 1 && !document.hidden) {
        resumeLoopRef.current?.(false);
      }
    }, [effectiveMuted]);

    useEffect(() => {
      const video = videoRef.current;
      if (!video) return;
      if (playing && !document.hidden) {
        resumeLoopRef.current?.(false);
      } else {
        pauseLoopRef.current?.();
      }
    }, [playing]);

    useEffect(() => {
      if (seekTime === null || !Number.isFinite(seekTime)) return;
      seekOnceRef.current?.(seekTime, true);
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
      <>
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
        <video
          ref={videoRef}
          playsInline
          preload="auto"
          muted={effectiveMuted}
          style={HIDDEN_VIDEO_STYLE}
          tabIndex={-1}
          aria-hidden="true"
        />
      </>
    );
  },
);
