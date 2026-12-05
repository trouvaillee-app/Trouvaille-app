import { Capacitor } from "@capacitor/core";
import type {
  PhotoCropOffset,
  RollPhotoItem,
  VideoAudioMode,
  VideoDurationMode,
  VideoFps,
} from "@/types";
import {
  computeComposedDimensions,
  gradeVideoSourceToCanvas,
  renderComposedPieceToCanvas,
  type ComposeRenderOptions,
  type RenderEnv,
} from "./posterComposer";
import {
  appendFrame,
  beginExport,
  cancelExport,
  finishExport,
  isNativeVideoExportAvailable,
  type NativeVideoAudioSource,
} from "./nativeVideoExport";
import {
  getWebVideoBlob,
  resolveVideoPlaybackUrl,
  saveWebVideoBlob,
} from "./videoStorage";
import { getCanvas2DContext } from "./shaders/glContext";

export const MAX_UNIQUE_VIDEOS_PER_PIECE = 4;
export const MAX_COMPOSED_VIDEO_DURATION_SEC = 15;

export interface AudioTrackSpec {
  photoId: string;
  slotIndex: number;
  videoUri?: string;
  filePath?: string;
  trimStart: number;
  trimEnd: number;
  volume: number;
  loop: boolean;
}

export function getClipTrimBounds(photo: RollPhotoItem): {
  trimStart: number;
  trimEnd: number;
  duration: number;
} {
  const rawDur =
    Number.isFinite(photo.videoMeta?.durationSec) && (photo.videoMeta?.durationSec ?? 0) > 0
      ? photo.videoMeta!.durationSec
      : 3;
  const clampedRaw = Math.max(0.2, rawDur);
  const rawStart = Number.isFinite(photo.videoMeta?.trimStart) ? photo.videoMeta!.trimStart! : 0;
  const trimStart = Math.max(0, Math.min(clampedRaw - 0.1, rawStart));
  const rawEnd = Number.isFinite(photo.videoMeta?.trimEnd) ? photo.videoMeta!.trimEnd! : clampedRaw;
  const trimEnd = Math.max(trimStart + 0.1, Math.min(clampedRaw, rawEnd));
  return {
    trimStart,
    trimEnd,
    duration: Math.max(0.1, trimEnd - trimStart),
  };
}

/**
 * Deduplicates video items by `photo.id` preserving first-seen slot order,
 * capped at `maxCount` (default `MAX_UNIQUE_VIDEOS_PER_PIECE = 4`).
 */
export function collectUniqueVideos(
  photos: readonly RollPhotoItem[],
  maxCount = MAX_UNIQUE_VIDEOS_PER_PIECE,
): RollPhotoItem[] {
  const seen = new Set<string>();
  const out: RollPhotoItem[] = [];
  for (const item of photos) {
    if (!item || item.mediaType !== "video") continue;
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
    if (out.length >= maxCount) break;
  }
  return out;
}

/**
 * Computes composed output duration across unique video clips, honoring trim bounds
 * and capping at `maxSec` (default 15s).
 */
export function computeComposedDuration(
  videos: readonly RollPhotoItem[],
  mode: VideoDurationMode = "longest",
  maxSec = MAX_COMPOSED_VIDEO_DURATION_SEC,
): number {
  const unique = collectUniqueVideos(videos);
  if (unique.length === 0) return 0;
  const durations = unique.map((v) => getClipTrimBounds(v).duration);
  const target = mode === "shortest" ? Math.min(...durations) : Math.max(...durations);
  const cap = Math.max(0.2, Number.isFinite(maxSec) ? maxSec : MAX_COMPOSED_VIDEO_DURATION_SEC);
  return Math.round(Math.max(0.2, Math.min(cap, target)) * 100) / 100;
}

/**
 * Clamps looped clip seek time cleanly inside `[trimStart, trimEnd - 0.04]`
 * so video decoders never hit EOF stalls.
 */
export function loopTimeForClip(
  masterTime: number,
  trimStart: number,
  trimEnd: number,
): number {
  const start = Math.max(0, Number.isFinite(trimStart) ? trimStart : 0);
  const rawEnd = Number.isFinite(trimEnd) ? trimEnd : start + 0.1;
  if (rawEnd <= start + 0.04) return start;
  const safeEnd = rawEnd - 0.04;
  const span = rawEnd - start;
  const t = Number.isFinite(masterTime) ? masterTime : 0;
  const mod = ((t % span) + span) % span;
  return Math.min(safeEnd, Math.max(start, start + mod));
}

/**
 * Builds the audio mix plan across slots:
 * - `"mute"`: silent (`[]`)
 * - `"primary"`: 1st audible video slot at volume 1.0 (default for 1 or 2+ videos)
 * - `"slot"`: specific `activeSlotIndex` video at volume 1.0 (silent if that slot is muted/non-audible)
 * - `"mix"`: all unique audible videos with equal-power `1 / Math.sqrt(n)` gain
 */
export function buildAudioPlan(
  slots: readonly RollPhotoItem[],
  mode: VideoAudioMode = "primary",
  activeSlotIndex?: number,
): AudioTrackSpec[] {
  if (mode === "mute") return [];

  const toTrack = (photo: RollPhotoItem, slotIndex: number, volume: number): AudioTrackSpec => {
    const { trimStart, trimEnd } = getClipTrimBounds(photo);
    return {
      photoId: photo.id,
      slotIndex,
      videoUri: photo.videoUri,
      filePath: photo.videoFilePath,
      trimStart,
      trimEnd,
      volume,
      loop: true,
    };
  };

  const isAudibleVideo = (photo: RollPhotoItem | undefined): photo is RollPhotoItem =>
    Boolean(
      photo
      && photo.mediaType === "video"
      && photo.videoMeta?.hasAudio !== false
      && !photo.videoMeta?.muted,
    );

  const audibleEntries: { photo: RollPhotoItem; slotIndex: number }[] = [];
  for (let i = 0; i < slots.length; i++) {
    const item = slots[i];
    if (isAudibleVideo(item)) {
      audibleEntries.push({ photo: item, slotIndex: i });
    }
  }
  if (audibleEntries.length === 0) return [];

  if (mode === "slot") {
    if (typeof activeSlotIndex === "number") {
      const exact = audibleEntries.find((e) => e.slotIndex === activeSlotIndex);
      if (exact) return [toTrack(exact.photo, exact.slotIndex, 1)];
      // If caller targeted a specific video slot that is muted/silent, honor silence
      if (slots[activeSlotIndex]?.mediaType === "video") return [];
    }
    return [toTrack(audibleEntries[0].photo, audibleEntries[0].slotIndex, 1)];
  }

  if (mode === "mix") {
    const unique: { photo: RollPhotoItem; slotIndex: number }[] = [];
    const seen = new Set<string>();
    for (const entry of audibleEntries) {
      if (seen.has(entry.photo.id)) continue;
      seen.add(entry.photo.id);
      unique.push(entry);
      if (unique.length >= MAX_UNIQUE_VIDEOS_PER_PIECE) break;
    }
    const gain = 1 / Math.sqrt(unique.length);
    return unique.map((e) => toTrack(e.photo, e.slotIndex, gain));
  }

  // Default "primary": first audible video slot
  return [toTrack(audibleEntries[0].photo, audibleEntries[0].slotIndex, 1)];
}

function waitForVideoEvent(
  video: HTMLVideoElement,
  event: string,
  timeoutMs: number,
): Promise<void> {
  return new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.removeEventListener(event, finish);
      video.removeEventListener("error", finish);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    video.addEventListener(event, finish, { once: true });
    video.addEventListener("error", finish, { once: true });
  });
}

async function seekVideoSafely(
  video: HTMLVideoElement,
  targetTime: number,
  timeoutMs = 450,
): Promise<void> {
  if (video.readyState < 1) {
    await waitForVideoEvent(video, "loadedmetadata", 1500);
  }
  const safeTarget = Math.max(
    0,
    Number.isFinite(video.duration) && video.duration > 0.08
      ? Math.min(video.duration - 0.04, targetTime)
      : targetTime,
  );
  if (Math.abs(video.currentTime - safeTarget) < 0.012 && video.readyState >= 2) {
    return;
  }
  const seeked = waitForVideoEvent(video, "seeked", timeoutMs);
  try {
    video.currentTime = safeTarget;
  } catch {
    return;
  }
  await seeked;
}

let decoderHostEl: HTMLDivElement | null = null;

function mountDecoderVideo(video: HTMLVideoElement): void {
  if (typeof document === "undefined" || !document.body) return;
  if (!decoderHostEl || !decoderHostEl.isConnected) {
    const host = document.createElement("div");
    host.setAttribute("aria-hidden", "true");
    host.setAttribute("data-compose-video-host", "");
    Object.assign(host.style, {
      position: "fixed",
      top: "0",
      left: "0",
      width: "16px",
      height: "16px",
      opacity: "0.01",
      pointerEvents: "none",
      overflow: "hidden",
      zIndex: "0",
    });
    document.body.appendChild(host);
    decoderHostEl = host;
  }
  Object.assign(video.style, {
    width: "16px",
    height: "16px",
    display: "block",
  });
  video.tabIndex = -1;
  video.setAttribute("aria-hidden", "true");
  decoderHostEl.appendChild(video);
}

function disposeVideoElement(video: HTMLVideoElement, revoke?: () => void): void {
  try {
    video.pause();
    video.removeAttribute("src");
    video.load();
    video.remove();
  } catch {
    // Ignore teardown errors on detached elements.
  }
  if (decoderHostEl && decoderHostEl.childElementCount === 0) {
    decoderHostEl.remove();
    decoderHostEl = null;
  }
  revoke?.();
}

interface DecoderEntry {
  photoId: string;
  sourceKey: string;
  video: HTMLVideoElement;
  gradedCanvas: HTMLCanvasElement;
  revoke?: () => void;
  ready: boolean;
}

export interface ComposeVideoSessionConfig {
  previewWidth?: number;
  fps?: VideoFps;
  audioMode?: VideoAudioMode;
  audioSlotIndex?: number;
  durationMode?: VideoDurationMode;
  autoPlay?: boolean;
  onTimeUpdate?: (currentTime: number, duration: number) => void;
  onPlayingChange?: (playing: boolean) => void;
  onReady?: () => void;
  onError?: (err: Error) => void;
}

/**
 * Live 540px 24fps mixed photo+video preview engine.
 * Pools at most 4 unique `<video>` decoders keyed by `photo.id`, grades each unique
 * video ONCE per tick, and composites all 61+ templates through `renderComposedPieceToCanvas`.
 */
export class ComposeVideoSession {
  private canvas: HTMLCanvasElement;
  private backCanvas: HTMLCanvasElement;
  private options: ComposeRenderOptions;
  private previewWidth: number;
  private fps: VideoFps;
  private audioMode: VideoAudioMode;
  private audioSlotIndex?: number;
  private durationMode: VideoDurationMode;
  private callbacks: Pick<ComposeVideoSessionConfig, "onTimeUpdate" | "onPlayingChange" | "onReady" | "onError">;

  private decoders = new Map<string, DecoderEntry>();
  private decodersSyncPromise: Promise<void> = Promise.resolve();
  private env: Partial<RenderEnv>;
  private playing = false;
  private userPaused = false;
  private modalPaused = false;
  private hiddenPaused = false;
  private disposed = false;
  private currentTime = 0;
  private duration = 0;
  private rafId: number | null = null;
  private lastTickMs = 0;
  private lastClockMs = 0;
  private rendering = false;
  private pendingRender = false;
  private pendingResolvers: Array<() => void> = [];
  private readyNotified = false;
  private visibilityHandler: () => void;

  constructor(
    canvas: HTMLCanvasElement,
    options: ComposeRenderOptions,
    config: ComposeVideoSessionConfig = {},
  ) {
    this.canvas = canvas;
    this.backCanvas = document.createElement("canvas");
    this.options = options;
    this.previewWidth = config.previewWidth ?? 540;
    this.fps = config.fps ?? 24;
    this.audioMode = config.audioMode ?? "primary";
    this.audioSlotIndex = config.audioSlotIndex;
    this.durationMode = config.durationMode ?? "longest";
    this.callbacks = {
      onTimeUpdate: config.onTimeUpdate,
      onPlayingChange: config.onPlayingChange,
      onReady: config.onReady,
      onError: config.onError,
    };

    this.env = {
      scale: this.previewWidth / 1080,
      photoOffsets: options.photoOffsets,
      gradedVideoFrames: new Map(),
      slotCanvasPool: new Map(),
      paletteCache: new Map(),
      swatchesCache: new Map(),
      imageCache: new Map(),
      frameIndex: 0,
    };

    this.visibilityHandler = () => {
      if (this.disposed) return;
      if (document.hidden) {
        this.hiddenPaused = true;
        this.syncPlaybackState();
      } else {
        this.hiddenPaused = false;
        this.syncPlaybackState();
      }
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.visibilityHandler);
    }

    this.duration = computeComposedDuration(options.photos, this.durationMode);
    this.userPaused = config.autoPlay === false;
    this.decodersSyncPromise = this.syncDecoders(options.photos).then(() => {
      if (this.disposed) return;
      this.syncPlaybackState();
      void this.renderTickNow();
    });
  }

  public updateOptions(
    options: ComposeRenderOptions,
    config?: Partial<Pick<ComposeVideoSessionConfig, "fps" | "audioMode" | "audioSlotIndex" | "durationMode">>,
  ): void {
    if (this.disposed) return;
    const layoutChanged =
      options.layout !== this.options.layout || options.aspect !== this.options.aspect;
    this.options = options;
    this.env.photoOffsets = options.photoOffsets;
    if (layoutChanged && this.env.slotCanvasPool) {
      for (const canvas of this.env.slotCanvasPool.values()) {
        canvas.width = 0;
        canvas.height = 0;
      }
      this.env.slotCanvasPool.clear();
    }
    if (config?.fps) this.fps = config.fps;
    if (config?.audioMode !== undefined) this.audioMode = config.audioMode;
    if (config && "audioSlotIndex" in config) this.audioSlotIndex = config.audioSlotIndex;
    if (config?.durationMode) this.durationMode = config.durationMode;

    const nextDuration = computeComposedDuration(options.photos, this.durationMode);
    this.duration = nextDuration;
    if (nextDuration > 0 && this.currentTime >= nextDuration) {
      this.currentTime = 0;
    }

    this.decodersSyncPromise = this.decodersSyncPromise
      .catch(() => undefined)
      .then(() => {
        if (this.disposed) return;
        return this.syncDecoders(this.options.photos);
      })
      .then(() => {
        if (this.disposed) return;
        this.applyAudioPlan();
        void this.renderTickNow();
      });
  }

  /** Direct zero-React-lag offset update for slot pan/zoom dragging. */
  public setPhotoOffsets(offsets?: Record<string, PhotoCropOffset>): void {
    if (this.disposed) return;
    this.options = { ...this.options, photoOffsets: offsets };
    this.env.photoOffsets = offsets;
    void this.renderTickNow();
  }

  public setModalPaused(paused: boolean): void {
    if (this.disposed || this.modalPaused === paused) return;
    this.modalPaused = paused;
    this.syncPlaybackState();
  }

  public play(): void {
    if (this.disposed) return;
    this.userPaused = false;
    this.syncPlaybackState();
  }

  public pause(): void {
    if (this.disposed) return;
    this.userPaused = true;
    this.syncPlaybackState();
  }

  public togglePlay(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  public async seek(timeSec: number): Promise<void> {
    if (this.disposed) return;
    await this.decodersSyncPromise;
    if (this.disposed) return;
    const dur = Math.max(0.2, this.duration || 0.2);
    this.currentTime = Math.max(0, Math.min(dur, timeSec));
    this.callbacks.onTimeUpdate?.(this.currentTime, this.duration);

    const uniqueVideos = collectUniqueVideos(this.options.photos);
    await Promise.all(
      uniqueVideos.map(async (photo) => {
        const entry = this.decoders.get(photo.id);
        if (!entry) return;
        if (!entry.ready && entry.video.readyState < 2) {
          await waitForVideoEvent(entry.video, "loadeddata", 2500);
          if (this.disposed) return;
        }
        if (entry.video.readyState >= 2) {
          entry.ready = true;
        }
        const { trimStart, trimEnd } = getClipTrimBounds(photo);
        const clipT = loopTimeForClip(this.currentTime, trimStart, trimEnd);
        await seekVideoSafely(entry.video, clipT, 500);
      }),
    );
    if (!this.disposed) {
      await this.renderTickNow();
    }
  }

  public getDuration(): number {
    return this.duration;
  }

  public getCurrentTime(): number {
    return this.currentTime;
  }

  public isPlaying(): boolean {
    return this.playing;
  }

  public getActiveDecoderCount(): number {
    return this.decoders.size;
  }

  public async renderTickNow(): Promise<void> {
    if (this.disposed) return;
    if (this.rendering) {
      this.pendingRender = true;
      return new Promise<void>((resolve) => {
        this.pendingResolvers.push(resolve);
      });
    }
    this.rendering = true;
    try {
      const frameIdx = (this.env.frameIndex ?? 0) + 1;
      this.env.frameIndex = frameIdx;
      const gradedMap = (this.env.gradedVideoFrames ??= new Map());
      const uniqueVideos = collectUniqueVideos(this.options.photos);
      const maxEdge = Math.max(640, this.previewWidth);

      for (const photo of uniqueVideos) {
        const entry = this.decoders.get(photo.id);
        if (entry && entry.video.readyState >= 2 && entry.video.videoWidth > 0 && entry.video.videoHeight > 0) {
          entry.ready = true;
          gradeVideoSourceToCanvas(entry.gradedCanvas, entry.video, photo, maxEdge, frameIdx);
          gradedMap.set(photo.id, entry.gradedCanvas);
        } else {
          gradedMap.delete(photo.id);
        }
      }

      // Double-buffer render onto offscreen backCanvas so visible canvas NEVER shows a black/half-drawn frame
      await renderComposedPieceToCanvas(
        this.backCanvas,
        { ...this.options, highRes: false },
        this.env,
      );
      if (!this.disposed && this.backCanvas.width > 0 && this.backCanvas.height > 0) {
        if (this.canvas.width !== this.backCanvas.width) this.canvas.width = this.backCanvas.width;
        if (this.canvas.height !== this.backCanvas.height) this.canvas.height = this.backCanvas.height;
        const outCtx = getCanvas2DContext(this.canvas, { preferP3: true });
        if (outCtx) {
          outCtx.setTransform(1, 0, 0, 1, 0, 0);
          outCtx.clearRect(0, 0, this.canvas.width, this.canvas.height);
          outCtx.drawImage(this.backCanvas, 0, 0);
        }
      }
      if (!this.readyNotified && !this.disposed) {
        this.readyNotified = true;
        this.callbacks.onReady?.();
      }
    } catch (err) {
      if (!this.disposed) {
        this.callbacks.onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    } finally {
      this.rendering = false;
      if (this.pendingRender && !this.disposed) {
        this.pendingRender = false;
        const waiters = this.pendingResolvers.splice(0, this.pendingResolvers.length);
        void this.renderTickNow().finally(() => {
          for (const resolve of waiters) resolve();
        });
      } else if (this.pendingResolvers.length > 0) {
        const waiters = this.pendingResolvers.splice(0, this.pendingResolvers.length);
        for (const resolve of waiters) resolve();
      }
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.playing = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.visibilityHandler);
    }
    for (const entry of this.decoders.values()) {
      entry.gradedCanvas.width = 0;
      entry.gradedCanvas.height = 0;
      disposeVideoElement(entry.video, entry.revoke);
    }
    this.decoders.clear();
    this.backCanvas.width = 0;
    this.backCanvas.height = 0;
    const waiters = this.pendingResolvers.splice(0, this.pendingResolvers.length);
    for (const resolve of waiters) resolve();
    this.env.gradedVideoFrames?.clear();
    if (this.env.slotCanvasPool) {
      for (const canvas of this.env.slotCanvasPool.values()) {
        canvas.width = 0;
        canvas.height = 0;
      }
      this.env.slotCanvasPool.clear();
    }
    this.env.paletteCache?.clear();
    this.env.swatchesCache?.clear();
    this.env.imageCache?.clear();
  }

  private async syncDecoders(photos: readonly RollPhotoItem[]): Promise<void> {
    const uniqueVideos = collectUniqueVideos(photos);
    const keepIds = new Set(uniqueVideos.map((v) => v.id));

    for (const [id, entry] of this.decoders) {
      if (!keepIds.has(id)) {
        disposeVideoElement(entry.video, entry.revoke);
        this.decoders.delete(id);
        this.env.gradedVideoFrames?.delete(id);
      }
    }

    await Promise.all(
      uniqueVideos.map(async (photo) => {
        const sourceKey = `${photo.videoFilePath ?? ""}|${photo.videoUri ?? ""}`;
        const existing = this.decoders.get(photo.id);
        if (existing && existing.sourceKey === sourceKey) return;
        if (existing) {
          disposeVideoElement(existing.video, existing.revoke);
          this.decoders.delete(photo.id);
          this.env.gradedVideoFrames?.delete(photo.id);
        }

        const resolved = await resolveVideoPlaybackUrl(photo.videoUri, photo.videoFilePath);
        if (this.disposed) {
          resolved.revoke?.();
          return;
        }
        if (!resolved.url) return;

        const video = document.createElement("video");
        video.muted = true;
        video.playsInline = true;
        video.setAttribute("playsinline", "");
        video.setAttribute("webkit-playsinline", "");
        video.preload = "auto";
        video.loop = false;
        if (
          resolved.url.startsWith("http://") ||
          resolved.url.startsWith("https://") ||
          resolved.url.startsWith("trouvaille-cam://")
        ) {
          video.crossOrigin = "anonymous";
        }
        mountDecoderVideo(video);

        const entry: DecoderEntry = {
          photoId: photo.id,
          sourceKey,
          video,
          gradedCanvas: document.createElement("canvas"),
          revoke: resolved.revoke,
          ready: false,
        };
        this.decoders.set(photo.id, entry);

        let triedFallback = false;
        let initialized = false;
        const onLoaded = () => {
          if (initialized || this.disposed || this.decoders.get(photo.id) !== entry) return;
          initialized = true;
          entry.ready = true;
          const { trimStart, trimEnd } = getClipTrimBounds(photo);
          const target = loopTimeForClip(this.currentTime, trimStart, trimEnd);
          void seekVideoSafely(video, target, 250).then(() => {
            if (this.disposed) return;
            if (this.playing) this.startDecoderPlayback(entry);
            void this.renderTickNow();
          });
        };
        const onError = () => {
          if (this.disposed || this.decoders.get(photo.id) !== entry) return;
          if (!triedFallback && video.src.startsWith("trouvaille-cam://media/") && photo.videoFilePath) {
            triedFallback = true;
            const fallbackUrl = Capacitor.convertFileSrc(photo.videoFilePath);
            if (fallbackUrl && fallbackUrl !== video.src) {
              video.removeAttribute("crossorigin");
              video.src = fallbackUrl;
              video.load();
            }
          }
        };
        video.addEventListener("loadeddata", onLoaded, { once: true });
        video.addEventListener("canplay", onLoaded, { once: true });
        video.addEventListener("error", onError);
        video.src = resolved.url;
        video.load();
      }),
    );
  }

  private getTargetVolumeMap(): Map<string, number> {
    const plan = buildAudioPlan(this.options.photos, this.audioMode, this.audioSlotIndex);
    return new Map(plan.map((track) => [track.photoId, track.volume]));
  }

  private applyAudioPlan(): void {
    const volumes = this.getTargetVolumeMap();
    for (const entry of this.decoders.values()) {
      const vol = this.playing ? (volumes.get(entry.photoId) ?? 0) : 0;
      entry.video.muted = vol <= 0;
      entry.video.volume = Math.max(0, Math.min(1, vol));
    }
  }

  private startDecoderPlayback(entry: DecoderEntry): void {
    const volumes = this.getTargetVolumeMap();
    const vol = volumes.get(entry.photoId) ?? 0;
    entry.video.muted = vol <= 0;
    entry.video.volume = Math.max(0, Math.min(1, vol));
    const promise = entry.video.play();
    if (promise && typeof promise.catch === "function") {
      void promise.catch(() => {
        if (this.disposed || !this.playing) return;
        // Fallback to muted playback if browser autoplay policy blocks unmuted play before gesture
        entry.video.muted = true;
        entry.video.volume = 0;
        void entry.video.play().catch(() => undefined);
      });
    }
  }

  private syncPlaybackState(): void {
    const shouldPlay = !this.disposed && !this.userPaused && !this.modalPaused && !this.hiddenPaused && this.duration > 0;
    const changed = this.playing !== shouldPlay;
    this.playing = shouldPlay;

    if (shouldPlay) {
      this.lastClockMs = performance.now();
      this.lastTickMs = 0;
      for (const entry of this.decoders.values()) {
        if (entry.ready) this.startDecoderPlayback(entry);
      }
      if (this.rafId === null) {
        this.rafId = requestAnimationFrame(this.onFrame);
      }
    } else {
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      for (const entry of this.decoders.values()) {
        entry.video.pause();
        entry.video.muted = true;
      }
    }

    if (changed) {
      this.callbacks.onPlayingChange?.(this.playing);
    }
  }

  private onFrame = (nowMs: number): void => {
    if (this.disposed || !this.playing) {
      this.rafId = null;
      return;
    }
    this.rafId = requestAnimationFrame(this.onFrame);

    if (this.rendering) {
      return;
    }

    const frameIntervalMs = 1000 / this.fps;
    if (this.lastTickMs && nowMs - this.lastTickMs < frameIntervalMs - 2) {
      return;
    }
    const dtSec = this.lastClockMs ? Math.min(0.25, Math.max(0, (nowMs - this.lastClockMs) / 1000)) : 0;
    this.lastClockMs = nowMs;
    this.lastTickMs = nowMs;

    if (this.duration > 0) {
      this.currentTime = (this.currentTime + dtSec) % this.duration;
      this.callbacks.onTimeUpdate?.(this.currentTime, this.duration);

      const uniqueVideos = collectUniqueVideos(this.options.photos);
      for (const photo of uniqueVideos) {
        const entry = this.decoders.get(photo.id);
        if (!entry) continue;
        if (!entry.ready && entry.video.readyState >= 2) {
          entry.ready = true;
        }
        if (!entry.ready) continue;
        const { trimStart, trimEnd } = getClipTrimBounds(photo);
        const expected = loopTimeForClip(this.currentTime, trimStart, trimEnd);
        const drift = Math.abs(entry.video.currentTime - expected);
        if (
          !entry.video.seeking
          && (drift > 0.35 || entry.video.ended || entry.video.currentTime >= trimEnd - 0.03)
        ) {
          try {
            entry.video.currentTime = expected;
          } catch {
            // Ignore transient seek error while decoder buffers.
          }
        }
        if (entry.video.paused) {
          this.startDecoderPlayback(entry);
        }
      }
    }

    void this.renderTickNow();
  };
}

export interface ExportComposedVideoOptions {
  renderOptions: ComposeRenderOptions;
  /** Pro high-resolution export (2160px wide vs 1440px standard). Also respects `renderOptions.highRes`. */
  highResExport?: boolean;
  fps?: VideoFps;
  durationMode?: VideoDurationMode;
  audioMode?: VideoAudioMode;
  audioSlotIndex?: number;
  saveToPhotos?: boolean;
  outputName?: string;
  signal?: AbortSignal;
  onProgress?: (progress: number) => void;
}

export interface ExportComposedVideoResult {
  filePath?: string;
  webPath?: string;
  blob?: Blob;
  videoUri: string;
  posterDataUrl: string;
  durationSec: number;
  width: number;
  height: number;
  savedToPhotos: boolean;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException("Video export cancelled.", "AbortError");
  }
}

function pickWebExportMimeType(): string {
  if (typeof MediaRecorder === "undefined") {
    throw new Error("Video export is unavailable in this browser.");
  }
  const candidates = [
    "video/mp4;codecs=avc1.640028,mp4a.40.2",
    "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
    "video/mp4;codecs=h264",
    "video/mp4",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp9",
    "video/webm;codecs=vp8",
    "video/webm",
  ];
  const found = candidates.find((type) => MediaRecorder.isTypeSupported(type));
  if (!found) {
    throw new Error("No supported video encoder found in this browser.");
  }
  return found;
}

async function prepareWebAudioMix(
  audioPlan: AudioTrackSpec[],
): Promise<{
  audioCtx: AudioContext | null;
  tracks: MediaStreamTrack[];
  startAll: () => void;
  cleanup: () => void;
}> {
  if (audioPlan.length === 0 || typeof AudioContext === "undefined") {
    return { audioCtx: null, tracks: [], startAll: () => undefined, cleanup: () => undefined };
  }
  let audioCtx: AudioContext | null = null;
  const sources: AudioBufferSourceNode[] = [];
  try {
    audioCtx = new AudioContext();
    const dest = audioCtx.createMediaStreamDestination();
    const pendingStarts: Array<() => void> = [];

    for (const spec of audioPlan) {
      let arrayBuffer: ArrayBuffer | null = null;
      if (spec.videoUri?.startsWith("__idb_video__:")) {
        const blob = await getWebVideoBlob(spec.videoUri);
        if (blob) arrayBuffer = await blob.arrayBuffer();
      } else if (spec.videoUri || spec.filePath) {
        const resolved = await resolveVideoPlaybackUrl(spec.videoUri, spec.filePath);
        try {
          if (resolved.url) {
            const res = await fetch(resolved.url);
            if (res.ok) arrayBuffer = await res.arrayBuffer();
          }
        } finally {
          resolved.revoke?.();
        }
      }
      if (!arrayBuffer) continue;

      try {
        const decoded = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
        const src = audioCtx.createBufferSource();
        src.buffer = decoded;
        src.loop = spec.loop;
        src.loopStart = Math.max(0, Math.min(decoded.duration, spec.trimStart));
        src.loopEnd = Math.max(src.loopStart + 0.05, Math.min(decoded.duration, spec.trimEnd));
        const gain = audioCtx.createGain();
        gain.gain.value = Math.max(0, Math.min(1, spec.volume));
        src.connect(gain);
        gain.connect(dest);
        sources.push(src);
        pendingStarts.push(() => {
          try {
            src.start(0, src.loopStart);
          } catch {
            // Ignore double-start errors.
          }
        });
      } catch {
        // Clip has no decodable audio track — skip cleanly.
      }
    }

    if (sources.length === 0) {
      await audioCtx.close().catch(() => undefined);
      return { audioCtx: null, tracks: [], startAll: () => undefined, cleanup: () => undefined };
    }

    return {
      audioCtx,
      tracks: dest.stream.getAudioTracks(),
      startAll: () => {
        void audioCtx?.resume().catch(() => undefined);
        for (const run of pendingStarts) run();
      },
      cleanup: () => {
        for (const src of sources) {
          try { src.stop(); } catch { /* ignore */ }
        }
        for (const t of dest.stream.getTracks()) t.stop();
        void audioCtx?.close().catch(() => undefined);
      },
    };
  } catch {
    await audioCtx?.close().catch(() => undefined);
    return { audioCtx: null, tracks: [], startAll: () => undefined, cleanup: () => undefined };
  }
}

/**
 * Deterministic 1080p composed video exporter:
 * - Native iOS: streams even-aligned 1080p JPEG frames to `TrouvailleVideoExport` + native `AVMutableComposition` audio mix.
 * - Web fallback: steps frames onto a 1080p canvas captured by `MediaRecorder` (12 Mbps) + optional WebAudio mix, persisted to IndexedDB.
 */
export async function exportComposedVideo(
  options: ExportComposedVideoOptions,
): Promise<ExportComposedVideoResult> {
  throwIfAborted(options.signal);

  const { renderOptions, signal, onProgress } = options;
  const uniqueVideos = collectUniqueVideos(renderOptions.photos);
  if (uniqueVideos.length === 0) {
    throw new Error("No videos found in this composition.");
  }

  const durationMode = options.durationMode ?? "longest";
  const audioMode = options.audioMode ?? "primary";
  const fps: VideoFps = options.fps ?? 24;
  const isHighRes = Boolean(options.highResExport ?? renderOptions.highRes);
  let targetWidth = isHighRes ? 1440 : 1080;
  let { width, height } = computeComposedDimensions(renderOptions.layout, renderOptions.aspect, targetWidth);
  const maxPixels = isHighRes ? 1440 * 1920 : 1080 * 1920;
  if (width * height > maxPixels) {
    targetWidth = Math.max(720, Math.floor((targetWidth * Math.sqrt(maxPixels / (width * height))) / 2) * 2);
    ({ width, height } = computeComposedDimensions(renderOptions.layout, renderOptions.aspect, targetWidth));
  }
  const tileMaxEdge = Math.min(1920, Math.max(width, height));
  const durationSec = computeComposedDuration(uniqueVideos, durationMode, MAX_COMPOSED_VIDEO_DURATION_SEC);
  const totalFrames = Math.max(1, Math.round(durationSec * fps));
  const audioPlan = buildAudioPlan(renderOptions.photos, audioMode, options.audioSlotIndex);

  // Load dedicated DOM-mounted decoders for export (max 4 unique videos).
  // Mounting into the hidden decoder host is required on iOS WKWebView so seeks decode real frames instead of timing out.
  const decoders = new Map<string, { photo: RollPhotoItem; video: HTMLVideoElement; gradedCanvas: HTMLCanvasElement; revoke?: () => void }>();

  try {
    await Promise.all(
      uniqueVideos.map(async (photo) => {
        throwIfAborted(signal);
        const resolved = await resolveVideoPlaybackUrl(photo.videoUri, photo.videoFilePath);
        if (!resolved.url) return;
        const video = document.createElement("video");
        video.muted = true;
        video.playsInline = true;
        video.setAttribute("playsinline", "");
        video.setAttribute("webkit-playsinline", "");
        video.preload = "auto";
        if (
          resolved.url.startsWith("http://") ||
          resolved.url.startsWith("https://") ||
          resolved.url.startsWith("trouvaille-cam://")
        ) {
          video.crossOrigin = "anonymous";
        }
        mountDecoderVideo(video);
        decoders.set(photo.id, {
          photo,
          video,
          gradedCanvas: document.createElement("canvas"),
          revoke: resolved.revoke,
        });

        let triedFallback = false;
        const onLoadError = () => {
          if (!triedFallback && video.src.startsWith("trouvaille-cam://media/") && photo.videoFilePath) {
            triedFallback = true;
            const fallbackUrl = Capacitor.convertFileSrc(photo.videoFilePath);
            if (fallbackUrl && fallbackUrl !== video.src) {
              video.removeAttribute("crossorigin");
              video.src = fallbackUrl;
              video.load();
            }
          }
        };
        video.addEventListener("error", onLoadError);
        try {
          video.src = resolved.url;
          video.load();
          await waitForVideoEvent(video, "loadeddata", 4000);
          if (video.readyState < 2 && triedFallback) {
            await waitForVideoEvent(video, "loadeddata", 3000);
          }
        } finally {
          video.removeEventListener("error", onLoadError);
        }

        // Prime hardware video decoding on iOS WKWebView before deterministic frame seeks.
        try {
          const playPromise = video.play();
          if (playPromise && typeof playPromise.then === "function") {
            await playPromise.catch(() => undefined);
          }
          video.pause();
        } catch {
          // Continue with mounted seek decoder even if autoplay is blocked.
        }
      }),
    );

    throwIfAborted(signal);

    const exportCanvas = document.createElement("canvas");
    exportCanvas.width = width;
    exportCanvas.height = height;

    const env: Partial<RenderEnv> = {
      scale: width / 1080,
      photoOffsets: renderOptions.photoOffsets,
      gradedVideoFrames: new Map(),
      slotCanvasPool: new Map(),
      paletteCache: new Map(),
      swatchesCache: new Map(),
      imageCache: new Map(),
      frameIndex: 0,
    };

    const renderFrameAt = async (frameIdx: number): Promise<void> => {
      const t = frameIdx / fps;
      await Promise.all(
        uniqueVideos.map(async (photo) => {
          const entry = decoders.get(photo.id);
          if (!entry) return;
          const { trimStart, trimEnd } = getClipTrimBounds(photo);
          const clipT = loopTimeForClip(t, trimStart, trimEnd);
          await seekVideoSafely(entry.video, clipT, 450);
          if (entry.video.readyState >= 2 && entry.video.videoWidth > 0 && entry.video.videoHeight > 0) {
            gradeVideoSourceToCanvas(entry.gradedCanvas, entry.video, photo, tileMaxEdge, frameIdx);
            env.gradedVideoFrames!.set(photo.id, entry.gradedCanvas);
          }
        }),
      );
      env.frameIndex = frameIdx;
      await renderComposedPieceToCanvas(
        exportCanvas,
        { ...renderOptions, highRes: isHighRes },
        env,
      );
    };

    // --- Native iOS deterministic AVAssetWriter bridge ---
    if (isNativeVideoExportAvailable()) {
      const rawBase = (options.outputName || "trouvaille-piece").replace(/\.mp4$/i, "");
      const uniqueOutputName = `${rawBase}-${Date.now().toString(36)}`;
      const { jobId } = await beginExport({
        width,
        height,
        fps,
        bitrate: isHighRes ? 20_000_000 : 14_000_000,
        outputName: uniqueOutputName,
      });

      let posterDataUrl = "";
      let pendingAppend: Promise<void> | null = null;
      try {
        for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
          if (signal?.aborted) {
            await pendingAppend?.catch(() => undefined);
            await cancelExport({ jobId }).catch(() => undefined);
            throw new DOMException("Video export cancelled.", "AbortError");
          }
          await renderFrameAt(frameIdx);
          if (frameIdx === 0) {
            posterDataUrl = exportCanvas.toDataURL("image/jpeg", 0.90);
          }
          const frameDataUrl = exportCanvas.toDataURL("image/jpeg", 0.88);
          const comma = frameDataUrl.indexOf(",");
          const jpegBase64 = comma >= 0 ? frameDataUrl.slice(comma + 1) : frameDataUrl;
          // Overlap 1 in-flight native JPEG decode/encode with JS render of the next frame while keeping strict order.
          if (pendingAppend) {
            await pendingAppend;
          }
          pendingAppend = appendFrame({ jobId, frameIndex: frameIdx, jpegBase64 });
          onProgress?.(Math.min(0.95, (frameIdx + 1) / totalFrames));
        }
        if (pendingAppend) {
          await pendingAppend;
          pendingAppend = null;
        }

        const audioSources: NativeVideoAudioSource[] = audioPlan
          .filter((track) => Boolean(track.filePath))
          .map((track) => ({
            filePath: track.filePath!,
            trimStart: track.trimStart,
            trimEnd: track.trimEnd,
            loop: track.loop,
            volume: track.volume,
          }));

        const finished = await finishExport({
          jobId,
          totalDurationSec: durationSec,
          saveToPhotos: options.saveToPhotos ?? true,
          audioSources,
        });
        onProgress?.(1);

        return {
          filePath: finished.filePath,
          webPath: finished.webPath,
          videoUri: finished.webPath || finished.filePath,
          posterDataUrl,
          durationSec: finished.durationSec || durationSec,
          width,
          height,
          savedToPhotos: finished.savedToPhotos,
        };
      } catch (err) {
        await pendingAppend?.catch(() => undefined);
        await cancelExport({ jobId }).catch(() => undefined);
        throw err;
      }
    }

    // --- Web Fallback: 1080p captureStream + MediaRecorder (12 Mbps) + optional WebAudio ---
    if (typeof exportCanvas.captureStream !== "function") {
      throw new Error("Video export is unavailable in this browser.");
    }
    const mimeType = pickWebExportMimeType();
    const audioMix = await prepareWebAudioMix(audioPlan);
    const videoStream = exportCanvas.captureStream(fps);
    const videoTrack = videoStream.getVideoTracks()[0] as MediaStreamTrack & { requestFrame?: () => void };
    const combinedStream = new MediaStream([videoTrack, ...audioMix.tracks]);

    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(combinedStream, {
        mimeType,
        videoBitsPerSecond: isHighRes ? 18_000_000 : 14_000_000,
      });
    } catch {
      recorder = new MediaRecorder(combinedStream, { mimeType });
    }

    const chunks: Blob[] = [];
    let posterDataUrl = "";

    const blobPromise = new Promise<Blob>((resolve, reject) => {
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onerror = () => reject(new Error("Video encoder failed during export."));
      recorder.onstop = () => {
        if (chunks.length === 0) {
          reject(new Error("No video frames were encoded."));
          return;
        }
        resolve(new Blob(chunks, { type: recorder.mimeType || mimeType }));
      };
    });

    try {
      // Paint frame 0 before starting recorder so the first captured frame is never blank
      await renderFrameAt(0);
      posterDataUrl = exportCanvas.toDataURL("image/jpeg", 0.85);

      recorder.start(200);
      audioMix.startAll();
      videoTrack?.requestFrame?.();
      onProgress?.(Math.min(0.95, 1 / totalFrames));

      const startWallMs = performance.now();
      const frameIntervalMs = 1000 / fps;

      for (let frameIdx = 1; frameIdx < totalFrames; frameIdx++) {
        throwIfAborted(signal);
        await renderFrameAt(frameIdx);
        videoTrack?.requestFrame?.();
        onProgress?.(Math.min(0.95, (frameIdx + 1) / totalFrames));

        const targetWallMs = startWallMs + frameIdx * frameIntervalMs;
        const waitMs = targetWallMs - performance.now();
        if (waitMs > 4) {
          await new Promise<void>((r) => setTimeout(r, Math.min(waitMs, 80)));
        }
      }

      // Hold the final frame for one frame interval before stopping MediaRecorder
      await new Promise<void>((r) => setTimeout(r, Math.round(frameIntervalMs)));
      if (recorder.state !== "inactive") recorder.stop();
      const blob = await blobPromise;
      throwIfAborted(signal);

      const exportId = `piece_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      const videoUri = await saveWebVideoBlob(exportId, blob);
      onProgress?.(1);

      return {
        blob,
        videoUri,
        posterDataUrl,
        durationSec,
        width,
        height,
        savedToPhotos: false,
      };
    } catch (err) {
      if (recorder.state !== "inactive") {
        try { recorder.stop(); } catch { /* ignore */ }
      }
      throw err;
    } finally {
      audioMix.cleanup();
      for (const track of videoStream.getTracks()) track.stop();
    }
  } finally {
    for (const entry of decoders.values()) {
      disposeVideoElement(entry.video, entry.revoke);
    }
    decoders.clear();
  }
}
