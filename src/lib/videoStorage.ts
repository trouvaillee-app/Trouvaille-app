import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import type { VideoFps } from "@/types";

export const VIDEO_BLOB_URI_PREFIX = "__idb_video__:";

export interface ExtractedVideoMeta {
  posterDataUrl: string;
  durationSec: number;
  width: number;
  height: number;
  fps: VideoFps;
  hasAudio: boolean;
}

const VIDEO_DB_NAME = "trouvaille-video-blobs";
const VIDEO_STORE_NAME = "videoBlobs";
const POSTER_MAX_EDGE = 960;

let videoDbPromise: Promise<IDBDatabase> | null = null;

function openVideoDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("IndexedDB unavailable"));
  }
  if (videoDbPromise) return videoDbPromise;
  videoDbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(VIDEO_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(VIDEO_STORE_NAME)) {
        db.createObjectStore(VIDEO_STORE_NAME);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => { videoDbPromise = null; };
      db.onversionchange = () => { db.close(); videoDbPromise = null; };
      resolve(db);
    };
    req.onerror = () => {
      videoDbPromise = null;
      reject(req.error);
    };
    req.onblocked = () => {
      videoDbPromise = null;
      reject(new Error("Video blob store is blocked."));
    };
  });
  return videoDbPromise;
}

function stripVideoBlobPrefix(uriOrId: string): string {
  return uriOrId.startsWith(VIDEO_BLOB_URI_PREFIX)
    ? uriOrId.slice(VIDEO_BLOB_URI_PREFIX.length)
    : uriOrId;
}

function isDirectUrl(value: string): boolean {
  return (
    value.startsWith("blob:") ||
    value.startsWith("http://") ||
    value.startsWith("https://") ||
    value.startsWith("capacitor://") ||
    value.startsWith("trouvaille-cam://") ||
    value.startsWith("data:")
  );
}

export function extractNativeMediaRelativePath(
  raw?: string,
): { folder: "videos" | "pieces"; filename: string } | null {
  if (!raw) return null;
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    decoded = raw;
  }
  const match = decoded.match(/(?:^|\/)(?:Documents\/)?(videos|pieces)\/([^/?#]+)(?:[?#].*)?$/i);
  if (!match) return null;
  const folder = match[1].toLowerCase() as "videos" | "pieces";
  const filename = match[2];
  if (!filename || filename === "." || filename === "..") return null;
  return { folder, filename };
}

export function toNativeIosMediaUrl(raw?: string): string | null {
  const rel = extractNativeMediaRelativePath(raw);
  if (!rel) return null;
  return `trouvaille-cam://media/${rel.folder}/${encodeURIComponent(rel.filename)}`;
}

export async function saveWebVideoBlob(id: string, blob: Blob): Promise<string> {
  const key = stripVideoBlobPrefix(id);
  const db = await openVideoDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(VIDEO_STORE_NAME, "readwrite");
    tx.objectStore(VIDEO_STORE_NAME).put(blob, key);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
  return `${VIDEO_BLOB_URI_PREFIX}${key}`;
}

export async function getWebVideoBlob(uriOrId: string): Promise<Blob | null> {
  if (!uriOrId || typeof indexedDB === "undefined") return null;
  try {
    const key = stripVideoBlobPrefix(uriOrId);
    const db = await openVideoDb();
    return await new Promise<Blob | null>((resolve, reject) => {
      const tx = db.transaction(VIDEO_STORE_NAME, "readonly");
      const req = tx.objectStore(VIDEO_STORE_NAME).get(key);
      req.onsuccess = () => resolve(req.result instanceof Blob ? req.result : null);
      tx.onabort = () => reject(tx.error);
    });
  } catch {
    return null;
  }
}

export async function resolveVideoPlaybackUrl(
  videoUri?: string,
  videoFilePath?: string,
): Promise<{ url: string | null; revoke?: () => void }> {
  const isNative = Capacitor.isNativePlatform();
  const isNativeIos = isNative && Capacitor.getPlatform() === "ios";

  // On native iOS, serve Documents/(videos|pieces) through trouvaille-cam://media/ so
  // WKURLSchemeHandler provides RFC-7233 206 byte ranges and survives TestFlight UUID rotation.
  if (isNativeIos) {
    const mediaUrl = toNativeIosMediaUrl(videoFilePath) ?? toNativeIosMediaUrl(videoUri);
    if (mediaUrl) {
      return { url: mediaUrl };
    }
  }

  if (isNative && videoFilePath) {
    return {
      url: isDirectUrl(videoFilePath) ? videoFilePath : Capacitor.convertFileSrc(videoFilePath),
    };
  }

  if (videoUri) {
    if (videoUri.startsWith(VIDEO_BLOB_URI_PREFIX)) {
      const blob = await getWebVideoBlob(videoUri);
      if (!blob) return { url: null };
      const url = URL.createObjectURL(blob);
      return { url, revoke: () => URL.revokeObjectURL(url) };
    }
    if (isDirectUrl(videoUri) || videoUri.startsWith("/")) {
      return { url: videoUri };
    }
    if (isNative) {
      return { url: Capacitor.convertFileSrc(videoUri) };
    }
  }

  if (videoFilePath) {
    if (isDirectUrl(videoFilePath) || videoFilePath.startsWith("/")) {
      return { url: videoFilePath };
    }
  }

  return { url: null };
}

export async function deleteStoredVideo(
  videoUri?: string,
  videoFilePath?: string,
): Promise<void> {
  if (videoUri?.startsWith(VIDEO_BLOB_URI_PREFIX) && typeof indexedDB !== "undefined") {
    try {
      const key = stripVideoBlobPrefix(videoUri);
      const db = await openVideoDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(VIDEO_STORE_NAME, "readwrite");
        tx.objectStore(VIDEO_STORE_NAME).delete(key);
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
    } catch {
      // Ignore cleanup errors on already-removed or unavailable blobs.
    }
  }

  if (Capacitor.isNativePlatform() && videoFilePath) {
    const match = videoFilePath.match(/(?:^|\/)(?:Documents\/)?((?:videos|pieces)\/[^/]+)$/);
    if (match) {
      try {
        await Filesystem.deleteFile({ path: match[1], directory: Directory.Data });
      } catch {
        // Ignore missing native files safely.
      }
    }
  }
}

type VideoWithAudioProbe = HTMLVideoElement & {
  mozHasAudio?: boolean;
  webkitAudioDecodedByteCount?: number;
  audioTracks?: { length: number };
};

function detectHasAudio(video: VideoWithAudioProbe): boolean {
  if (typeof video.audioTracks?.length === "number") {
    return video.audioTracks.length > 0;
  }
  if (typeof video.mozHasAudio === "boolean") {
    return video.mozHasAudio;
  }
  if (typeof video.webkitAudioDecodedByteCount === "number" && video.webkitAudioDecodedByteCount > 0) {
    return true;
  }
  return true;
}

function waitForEvent(
  target: EventTarget,
  event: string,
  timeoutMs: number,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const done = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      target.removeEventListener(event, onSuccess);
      target.removeEventListener("error", onError);
      if (err) reject(err);
      else resolve();
    };
    const onSuccess = () => done();
    const onError = () => done(new Error(`Video failed during ${event}`));
    const timer = setTimeout(() => done(), timeoutMs);
    target.addEventListener(event, onSuccess, { once: true });
    target.addEventListener("error", onError, { once: true });
  });
}

export async function extractVideoPosterAndMeta(
  source: Blob | string,
  fallbackFps: VideoFps = 24,
): Promise<ExtractedVideoMeta> {
  let url: string | null = null;
  let revoke: (() => void) | undefined;

  if (source instanceof Blob) {
    url = URL.createObjectURL(source);
    revoke = () => URL.revokeObjectURL(url!);
  } else if (source.startsWith(VIDEO_BLOB_URI_PREFIX)) {
    const resolved = await resolveVideoPlaybackUrl(source);
    url = resolved.url;
    revoke = resolved.revoke;
  } else {
    url = source;
  }

  if (!url) {
    throw new Error("Unable to resolve video source for poster extraction.");
  }

  const video = document.createElement("video") as VideoWithAudioProbe;
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  if (
    url.startsWith("http://") ||
    url.startsWith("https://") ||
    url.startsWith("trouvaille-cam://")
  ) {
    video.crossOrigin = "anonymous";
  }

  try {
    video.src = url;
    video.load();
    await waitForEvent(video, "loadedmetadata", 8000);

    // Handle Chromium MediaRecorder WebM blobs that initially report Infinity duration.
    if (!Number.isFinite(video.duration) || video.duration <= 0) {
      video.currentTime = 1e6;
      await waitForEvent(video, "timeupdate", 1500).catch(() => undefined);
    }

    const durationSec =
      Number.isFinite(video.duration) && video.duration > 0
        ? Math.round(video.duration * 100) / 100
        : 0;

    const targetTime = durationSec > 0.1 ? Math.min(0.05, durationSec * 0.1) : 0;
    if (video.readyState < 2 || Math.abs(video.currentTime - targetTime) > 0.01) {
      const seekPromise = waitForEvent(video, "seeked", 2000).catch(() => undefined);
      video.currentTime = targetTime;
      await seekPromise;
    }
    if (video.readyState < 2) {
      await waitForEvent(video, "loadeddata", 2000).catch(() => undefined);
    }

    const width = video.videoWidth || 1080;
    const height = video.videoHeight || 1920;
    const scale = Math.min(1, POSTER_MAX_EDGE / Math.max(width, height));
    const posterW = Math.max(2, Math.round(width * scale));
    const posterH = Math.max(2, Math.round(height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = posterW;
    canvas.height = posterH;
    const ctx = canvas.getContext("2d");
    if (ctx && video.videoWidth > 0 && video.videoHeight > 0) {
      ctx.drawImage(video, 0, 0, posterW, posterH);
    }
    const posterDataUrl = canvas.toDataURL("image/jpeg", 0.82);

    return {
      posterDataUrl,
      durationSec,
      width,
      height,
      fps: fallbackFps,
      hasAudio: detectHasAudio(video),
    };
  } finally {
    video.pause();
    video.removeAttribute("src");
    video.load();
    revoke?.();
  }
}
