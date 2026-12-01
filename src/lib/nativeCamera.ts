import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

export interface NativeCameraStartResult {
  ultraWideAvailable: boolean;
  maxZoom: number;
  hasFlash: boolean;
  hasTorch: boolean;
  frontCamera: boolean;
  width: number;
  height: number;
  photoWidth?: number;
  photoHeight?: number;
  rawAvailable?: boolean;
}

export interface NativeNormalizedCrop {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface NativeCameraCaptureResult {
  photoUrl: string;
  width: number;
  height: number;
  flashFired: boolean;
  frontCamera: boolean;
  rotation?: 0 | 90 | 180 | 270;
  maskUrl?: string;
  faceCount?: number;
}

export interface NativeVideoRecordingOptions {
  fps?: 18 | 24 | 30;
  withAudio?: boolean;
  aspect?: string;
  mirrored?: boolean;
}

export interface NativeVideoEffectsOptions {
  halation?: number;
  bloom?: number;
  grain?: number;
  gateWeave?: boolean;
  shutterFlicker?: boolean;
}

export interface NativeVideoCaptureResult {
  filePath: string;
  webPath: string;
  posterDataUrl: string;
  durationSec: number;
  width: number;
  height: number;
  fps: 18 | 24 | 30;
  hasAudio: boolean;
}

export interface NativePickedVideoResult {
  cancelled?: boolean;
  filePath?: string;
  webPath?: string;
  posterDataUrl?: string;
  durationSec?: number;
  width?: number;
  height?: number;
  fps?: 18 | 24 | 30;
  hasAudio?: boolean;
}

export interface TrouvailleCameraPluginInterface {
  start(options: { facing: "environment" | "user"; captureProfile?: "natural" | "raw" }): Promise<NativeCameraStartResult>;
  stop(): Promise<void>;
  setZoom(options: { zoom: number }): Promise<{ zoom: number }>;
  setFocusPoint(options: { x: number; y: number; lock?: boolean }): Promise<{ focused: boolean }>;
  setExposureBias(options: { ev: number }): Promise<{ ev: number }>;
  capturePhoto(options: {
    flashMode: "off" | "on" | "auto";
    maxEdge: number;
    quality: number;
    crop?: NativeNormalizedCrop;
    mirror?: boolean;
  }): Promise<NativeCameraCaptureResult>;
  segmentImage(options: { base64Jpeg: string }): Promise<{ maskBase64?: string; faceCount: number }>;
  setNativePreview(options: {
    enabled: boolean;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    mirror?: boolean;
    zoom?: number;
  }): Promise<{ active: boolean }>;
  setNativePreviewLook(options: { cubeBase64: string; vignette: number }): Promise<void>;
  saveImageToLibrary(options: { base64Jpeg: string }): Promise<{ saved: boolean }>;
  startVideoRecording(options: NativeVideoRecordingOptions): Promise<{ started: boolean }>;
  stopVideoRecording(): Promise<NativeVideoCaptureResult>;
  setTorch(options: { enabled: boolean }): Promise<{ enabled: boolean }>;
  setVideoEffects(options: NativeVideoEffectsOptions): Promise<void>;
  pickVideo(): Promise<NativePickedVideoResult>;
  saveVideoToLibrary(options: { filePath: string }): Promise<{ saved: boolean }>;
  addListener(
    eventName: "cameraInterrupted",
    listenerFunc: (info: { interrupted: boolean }) => void,
  ): Promise<PluginListenerHandle>;
}

export const TrouvailleCamera = registerPlugin<TrouvailleCameraPluginInterface>("TrouvailleCamera");

export function isNativeIosCameraSupported(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "ios";
}

export function startNativeVideoRecording(
  opts: NativeVideoRecordingOptions = {},
): Promise<{ started: boolean }> {
  return TrouvailleCamera.startVideoRecording(opts);
}

export function stopNativeVideoRecording(): Promise<NativeVideoCaptureResult> {
  return TrouvailleCamera.stopVideoRecording();
}

export function setNativeTorch(enabled: boolean): Promise<{ enabled: boolean }> {
  return TrouvailleCamera.setTorch({ enabled });
}

export function setNativeVideoEffects(opts: NativeVideoEffectsOptions): Promise<void> {
  return TrouvailleCamera.setVideoEffects(opts);
}

export function pickNativeVideo(): Promise<NativePickedVideoResult> {
  return TrouvailleCamera.pickVideo();
}

export function saveNativeVideoToLibrary(filePath: string): Promise<{ saved: boolean }> {
  return TrouvailleCamera.saveVideoToLibrary({ filePath });
}

export async function fetchNativeFrameBitmap(
  afterSeq: number,
  signal?: AbortSignal,
): Promise<{
  bitmap: ImageBitmap | HTMLImageElement;
  seq: number;
  width: number;
  height: number;
  frontCamera: boolean;
} | null> {
  const res = await fetch(`trouvaille-cam://frame/latest?after=${afterSeq}`, {
    cache: "no-store",
    signal,
  });
  if (res.status === 204 || !res.ok) return null;
  const seq = Number(res.headers.get("X-Frame-Seq") ?? afterSeq + 1);
  const width = Number(res.headers.get("X-Frame-Width") ?? 0);
  const height = Number(res.headers.get("X-Frame-Height") ?? 0);
  const frontCamera = res.headers.get("X-Front") === "1";
  const blob = await res.blob();
  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(blob);
    return { bitmap, seq, width: width || bitmap.width, height: height || bitmap.height, frontCamera };
  }
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = objectUrl;
    await img.decode();
    return { bitmap: img, seq, width: width || img.naturalWidth, height: height || img.naturalHeight, frontCamera };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function fetchNativeAsDataUrl(url: string, signal?: AbortSignal): Promise<string> {
  const res = await fetch(url, { cache: "no-store", signal });
  if (!res.ok) throw new Error("Failed to read captured asset");
  const blob = await res.blob();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Failed to encode captured asset"));
    };
    reader.onerror = () => reject(reader.error ?? new Error("Failed to encode captured asset"));
    reader.readAsDataURL(blob);
  });
}

export async function fetchNativeCapturedImage(photoUrl: string, signal?: AbortSignal): Promise<HTMLImageElement> {
  const res = await fetch(photoUrl, { cache: "no-store", signal });
  if (!res.ok) throw new Error("Failed to read captured photo");
  const url = URL.createObjectURL(await res.blob());
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}
