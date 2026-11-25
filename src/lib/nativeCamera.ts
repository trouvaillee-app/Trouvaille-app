import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

export interface NativeCameraStartResult {
  ultraWideAvailable: boolean;
  maxZoom: number;
  hasFlash: boolean;
  hasTorch: boolean;
  frontCamera: boolean;
  width: number;
  height: number;
}

export interface NativeCameraCaptureResult {
  photoUrl: string;
  width: number;
  height: number;
  flashFired: boolean;
  frontCamera: boolean;
}

export interface TrouvailleCameraPluginInterface {
  start(options: { facing: "environment" | "user" }): Promise<NativeCameraStartResult>;
  stop(): Promise<void>;
  setZoom(options: { zoom: number }): Promise<{ zoom: number }>;
  setFocusPoint(options: { x: number; y: number; lock?: boolean }): Promise<{ focused: boolean }>;
  setExposureBias(options: { ev: number }): Promise<{ ev: number }>;
  capturePhoto(options: {
    flashMode: "off" | "on" | "auto";
    maxEdge: number;
    quality: number;
  }): Promise<NativeCameraCaptureResult>;
  addListener(
    eventName: "cameraInterrupted",
    listenerFunc: (info: { interrupted: boolean }) => void,
  ): Promise<PluginListenerHandle>;
}

export const TrouvailleCamera = registerPlugin<TrouvailleCameraPluginInterface>("TrouvailleCamera");

export function isNativeIosCameraSupported(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "ios";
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

export async function fetchNativeCapturedDataUrl(photoUrl: string): Promise<string> {
  const res = await fetch(photoUrl, { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to read captured photo");
  const blob = await res.blob();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => (typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Invalid blob")));
    reader.onerror = () => reject(reader.error ?? new Error("Read failed"));
    reader.readAsDataURL(blob);
  });
}
