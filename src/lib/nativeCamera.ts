import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import type { DualCameraLayout, DualPipCorner } from "@/types";
import type { V3FinishParams } from "./filmEngine";

export type NativeCaptureProfile = "natural" | "raw" | "superraw" | "proraw";
export type NativeMeteringMode = "matrix" | "highlight";
export type NativePhotoFormat = "heic" | "jpeg" | "png";
export type NativeVideoCodec = "hevc10" | "h264";
export type NativeMechanicalHapticKind =
  | "detent"
  | "shutter"
  | "filmAdvance"
  | "heavy"
  | "medium"
  | "light"
  | "success";

export interface NativeCameraStartOptions {
  facing: "environment" | "user";
  captureProfile?: NativeCaptureProfile;
  highResExport?: boolean;
  targetMegapixels?: 12 | 24 | 48;
  videoMode?: boolean;
  withAudio?: boolean;
  focalStop?: number;
}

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
  bayerRawAvailable?: boolean;
  proRawAvailable?: boolean;
  activeCaptureProfile?: NativeCaptureProfile;
  maxPhotoMegapixels?: number;
  constantColorSupported?: boolean;
  appleLogSupported?: boolean;
  lensFocalLength35mm?: number;
  minIso?: number;
  maxIso?: number;
  minExposureDurationSec?: number;
  maxExposureDurationSec?: number;
  supportsCameraControl?: boolean;
  supportsShutterSoundSuppression?: boolean;
  lowLightBoostSupported?: boolean;
  continuousFocusSupported?: boolean;
  continuousExposureSupported?: boolean;
  continuousWhiteBalanceSupported?: boolean;
  livePhotoSupported?: boolean;
  multiCamSupported?: boolean;
}

export interface NativeNormalizedCrop {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface NativePhotoExifSummary {
  focalLength35mm?: number;
  iso?: number;
  exposureDurationSec?: number;
  fNumber?: number;
  lensModel?: string;
}

export interface NativeCameraCaptureOptions {
  flashMode: "off" | "on" | "auto";
  maxEdge: number;
  quality: number;
  crop?: NativeNormalizedCrop;
  mirror?: boolean;
  highResExport?: boolean;
  targetMegapixels?: 12 | 24 | 48;
  flashStyle?: "film" | "true-color";
  stockName?: string;
  format?: "heic" | "jpeg";
  suppressShutterSound?: boolean;
  asyncMask?: boolean;
  captureId?: string;
  livePhoto?: boolean;
}

export interface NativeCameraCaptureResult {
  photoUrl: string;
  photoFileUri?: string;
  masterFileUri?: string;
  photoWebPath?: string;
  previewWebPath?: string;
  captureId?: string;
  width: number;
  height: number;
  flashFired: boolean;
  constantColor?: boolean;
  frontCamera: boolean;
  rotation?: 0 | 90 | 180 | 270;
  maskUrl?: string;
  maskFileUri?: string;
  faceCount?: number;
  format?: "heic" | "jpeg";
  isRaw?: boolean;
  rawFileUri?: string;
  depthFileUri?: string;
  livePhotoPending?: boolean;
  livePhotoVideoUri?: string;
  livePhotoWebPath?: string;
  captureCrop?: NativeNormalizedCrop;
  captureRotation?: number;
  captureMirror?: boolean;
  exif?: NativePhotoExifSummary;
}

export type NativeCaptureResult = NativeCameraCaptureResult;

export interface NativeRawDevelopValues {
  exposure: number;
  highlights: number;
  shadows: number;
  noise: number;
}

export interface NativeRawDevelopOptions extends NativeRawDevelopValues {
  rawFileUri: string;
  captureCrop?: NativeNormalizedCrop;
  captureRotation?: number;
  captureMirror?: boolean;
  maxEdge?: number;
  outputName?: string;
}

export interface NativeRawDevelopResult {
  webPath: string;
  width: number;
  height: number;
  mode?: "optical" | "subject";
}

export interface NativeDepthBokehValues {
  aperture: number; // 1.4..16
  focusX: number; // 0..1
  focusY: number; // 0..1
}

export interface NativeDepthPreviewOptions {
  sourceFileUri: string;
  depthFileUri?: string;
  maskFileUri?: string;
  aperture: number;
  focusX?: number;
  focusY?: number;
  maxEdge?: number;
  outputName?: string;
  rawFileUri?: string;
  raw?: NativeRawDevelopValues;
  captureCrop?: NativeNormalizedCrop;
  captureRotation?: number;
  captureMirror?: boolean;
}

export interface NativePhotoExportOptions {
  sourceFileUri: string;
  rawFileUri?: string;
  raw?: NativeRawDevelopValues;
  captureCrop?: NativeNormalizedCrop;
  captureRotation?: number;
  captureMirror?: boolean;
  saveToLibrary?: boolean;
  format?: "heic" | "jpeg" | "png";
  quality?: number;
  maxEdge?: number;
  isOriginalPassThrough?: boolean;
  stockName?: string;
  crop?: { x: number; y: number; width: number; height: number };
  rotation?: number;
  mirror?: boolean;
  lutDimension?: number;
  lutFloat32Base64?: string;
  lutBase64?: string;
  halation?: number;
  bloom?: number;
  grain?: number;
  vignette?: number;
  preGrainSoften?: number;
  organicClarity?: number;
  sharpenDetail?: number;
  grainSizeRatio?: number;
  smartLight?: boolean;
  smartLightScale?: number;
  flashFired?: boolean;
  gainMapScale?: number;
  dateStampText?: string;
  dateStampColor?: string;
  dateStampPosition?: string;
  dateStampStyle?: string;
  finish?: V3FinishParams;
  maskFileUri?: string;
  depthFileUri?: string;
  depthCacheKey?: string;
  depth?: NativeDepthBokehValues;
  livePhotoVideoUri?: string;
}

export interface NativePhotoExportResult {
  saved: boolean;
  fileUri?: string;
  width: number;
  height: number;
  byteSize: number;
  format: "heic" | "jpeg" | "png";
  usedPassThrough: boolean;
  preservedGainMap: boolean;
}

export interface StoreImportedPhotoOptions {
  base64Data: string;
  ext?: string;
  captureId?: string;
}

export interface StoreImportedPhotoResult {
  photoFileUri: string;
  masterFileUri: string;
  photoWebPath: string;
  previewWebPath: string;
  width: number;
  height: number;
  depthFileUri?: string;
}

export interface NativeVideoRecordingOptions {
  fps?: 18 | 24 | 30 | 60;
  withAudio?: boolean;
  aspect?: string;
  mirrored?: boolean;
  residualZoom?: number;
  autoMotion180?: boolean;
  codec?: NativeVideoCodec;
  highResExport?: boolean;
  bakeFilmLook?: boolean;
  appleLog?: boolean;
}

export interface NativeVideoEffectsOptions {
  halation?: number;
  bloom?: number;
  grain?: number;
  gateWeave?: boolean;
  shutterFlicker?: boolean;
  focusPeaking?: boolean;
  focusPeakingThreshold?: number;
  preGrainSoften?: number;
  ccdMode?: boolean;
}

export interface NativeVideoSnapshotResult {
  photoFileUri: string;
  photoWebPath: string;
  previewDataUrl: string;
  width: number;
  height: number;
}

export interface NativeVideoCaptureResult {
  filePath: string;
  webPath: string;
  posterDataUrl: string;
  durationSec: number;
  width: number;
  height: number;
  fps: 18 | 24 | 30 | 60;
  hasAudio: boolean;
  codec?: NativeVideoCodec;
}

export interface NativePickedVideoResult {
  cancelled?: boolean;
  filePath?: string;
  webPath?: string;
  posterDataUrl?: string;
  durationSec?: number;
  width?: number;
  height?: number;
  fps?: 18 | 24 | 30 | 60;
  hasAudio?: boolean;
}

export interface NativePreviewLookPayload {
  cubeBase64: string;
  vignette: number;
  halation?: number;
  bloom?: number;
  grain?: number;
  preGrainSoften?: number;
  organicClarity?: number;
  smartLightEnabled?: boolean;
  smartLightScale?: number;
  wideColor?: boolean;
}

export interface NativeSaveImageOptions {
  base64Jpeg: string;
  format?: NativePhotoFormat;
  quality?: number;
  stockName?: string;
  sourceFileUri?: string;
}

export interface NativeCameraTelemetryEvent {
  iso: number;
  exposureDurationSec: number;
  focalLength35mm: number;
  lensPosition: number;
  zoom: number;
  evBias: number;
  kelvin: number;
}

export interface NativeDeviceOrientationEvent {
  rotation: 0 | 90 | 180 | 270;
  rollDeg: number;
  pitchDeg: number;
}

export interface NativeHardwareShutterEvent {
  source: "volume" | "cameraControl";
  phase: "began" | "ended" | "cancelled";
  isSecondary?: boolean;
}

export interface NativeCameraControlEvent {
  control: "zoom" | "ev" | "state";
  value?: number;
  fullscreen?: boolean;
  active?: boolean;
}

export interface NativeSubjectMaskReadyEvent {
  captureId: string;
  maskFileUri: string;
  maskUrl: string;
  faceCount: number;
}

export interface NativeShutterExposedEvent {
  captureId: string;
  flashFired: boolean;
}

export interface NativeCameraHistogramEvent {
  bins: number[];
  clipHi: number;
  clipLo: number;
}

export interface NativeCameraThermalEvent {
  state: "nominal" | "fair" | "serious" | "critical";
}

export interface NativeDiagnosticSummary {
  crashCount: number;
  hangCount: number;
  diskWriteCount: number;
  cpuExceptionCount: number;
  appVersion?: string;
  osVersion?: string;
  receivedAt?: string;
}

export interface TrouvailleCameraPluginInterface {
  start(options: NativeCameraStartOptions): Promise<NativeCameraStartResult>;
  switchCamera(options: {
    facing: "environment" | "user";
    highResExport?: boolean;
    targetMegapixels?: 12 | 24 | 48;
  }): Promise<NativeCameraStartResult>;
  setCaptureProfile(options: {
    captureProfile: NativeCaptureProfile;
    highResExport?: boolean;
    targetMegapixels?: 12 | 24 | 48;
  }): Promise<NativeCameraStartResult>;
  stop(): Promise<void>;
  setZoom(options: {
    zoom: number;
    smooth?: boolean;
    rate?: number;
    rebindPrimeLens?: boolean;
  }): Promise<{
    zoom: number;
    lensFocalLength35mm?: number;
    rawAvailable?: boolean;
    bayerRawAvailable?: boolean;
  }>;
  setFocusPoint(options: { x: number; y: number; lock?: boolean; reset?: boolean }): Promise<{ focused: boolean }>;
  setExposureBias(options: { ev: number }): Promise<{ ev: number }>;
  setMeteringMode(options: { mode: NativeMeteringMode }): Promise<{ mode: NativeMeteringMode }>;
  setLivePhotoEnabled(options: { enabled: boolean }): Promise<{ enabled: boolean; supported: boolean }>;
  setNativeTonePad(options: { tone: number; warmth: number; palette: number }): Promise<void>;
  startDualCamera(options?: {
    layout?: DualCameraLayout;
    corner?: DualPipCorner;
    pipX?: number;
    pipY?: number;
    swapped?: boolean;
  }): Promise<{
    active: boolean;
    multiCam: boolean;
    hasAudio?: boolean;
    rearWidth?: number;
    rearHeight?: number;
    frontWidth?: number;
    frontHeight?: number;
  }>;
  stopDualCamera(): Promise<{ stopped: boolean }>;
  setDualCameraConfig(options: {
    layout?: DualCameraLayout;
    corner?: DualPipCorner;
    pipX?: number;
    pipY?: number;
    swapped?: boolean;
    dragging?: boolean;
  }): Promise<{ updated: boolean }>;
  startDualRecording(options: { withAudio: boolean }): Promise<{ started: boolean; hasAudio?: boolean; codec?: string }>;
  stopDualRecording(): Promise<NativeVideoCaptureResult>;
  setWhiteBalanceKelvin(options: {
    kelvin?: number;
    tint?: number;
    auto?: boolean;
  }): Promise<{ kelvin: number; tint: number; locked: boolean }>;
  setManualFocus(options: {
    lensPosition?: number;
    auto?: boolean;
    focusPeaking?: boolean;
  }): Promise<{ lensPosition: number; locked: boolean; focusPeaking: boolean }>;
  setExposureManual(options: {
    iso?: number;
    exposureDurationSec?: number;
    auto?: boolean;
  }): Promise<{ iso: number; exposureDurationSec: number; locked: boolean }>;
  setFocusPeaking(options: { enabled: boolean; threshold?: number }): Promise<{ enabled: boolean }>;
  setNativeScopes(options: {
    histogram: boolean;
    zebra: boolean;
    zebraThreshold?: number;
  }): Promise<{ histogram: boolean; zebra: boolean; zebraThreshold: number }>;
  prepareVideoMode(options: {
    enabled: boolean;
    withAudio?: boolean;
    fps?: 18 | 24 | 30 | 60;
    autoMotion180?: boolean;
    appleLog?: boolean;
  }): Promise<{ ready: boolean; hasAudio: boolean }>;
  capturePhoto(options: NativeCameraCaptureOptions): Promise<NativeCameraCaptureResult>;
  exportPhotoNative(options: NativePhotoExportOptions): Promise<NativePhotoExportResult>;
  storeImportedPhotoNative(options: StoreImportedPhotoOptions): Promise<StoreImportedPhotoResult>;
  segmentImage(options: { base64Jpeg: string }): Promise<{ maskBase64?: string; faceCount: number }>;
  setNativePreview(options: {
    enabled: boolean;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    mirror?: boolean;
    zoom?: number;
  }): Promise<{ active: boolean; metalPipeline?: boolean }>;
  setNativePreviewLook(options: NativePreviewLookPayload): Promise<void>;
  saveImageToLibrary(options: NativeSaveImageOptions): Promise<{ saved: boolean; format?: NativePhotoFormat }>;
  saveRawToLibrary(options: { rawFileUri: string }): Promise<{ saved: boolean }>;
  renderRawDevelop(options: NativeRawDevelopOptions): Promise<NativeRawDevelopResult>;
  renderDepthPreview(options: NativeDepthPreviewOptions): Promise<NativeRawDevelopResult>;
  startVideoRecording(options: NativeVideoRecordingOptions): Promise<{ started: boolean }>;
  stopVideoRecording(): Promise<NativeVideoCaptureResult>;
  setRecordingPaused(options: { paused: boolean }): Promise<{ paused: boolean }>;
  captureVideoSnapshot(): Promise<NativeVideoSnapshotResult>;
  setTorch(options: { enabled: boolean }): Promise<{ enabled: boolean }>;
  setVideoEffects(options: NativeVideoEffectsOptions): Promise<void>;
  pickVideo(): Promise<NativePickedVideoResult>;
  saveVideoToLibrary(options: { filePath: string }): Promise<{ saved: boolean }>;
  triggerMechanicalHaptic(options: {
    kind: NativeMechanicalHapticKind;
    intensity?: number;
    sharpness?: number;
  }): Promise<void>;
  requestAppReview(): Promise<{ requested: boolean }>;
  getKeychainItem(options: { key: string }): Promise<{ value: string | null }>;
  setKeychainItem(options: { key: string; value: string }): Promise<{ saved: boolean }>;
  requestCameraPermission(): Promise<{ status: "granted" | "denied" | "restricted" }>;
  drainPendingDiagnostics(): Promise<{ items: NativeDiagnosticSummary[] }>;
  addListener(
    eventName: "cameraInterrupted",
    listenerFunc: (info: { interrupted: boolean }) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "hardwareShutter",
    listenerFunc: (info: NativeHardwareShutterEvent) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "cameraControlChanged",
    listenerFunc: (info: NativeCameraControlEvent) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "cameraTelemetry",
    listenerFunc: (info: NativeCameraTelemetryEvent) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "cameraHistogram",
    listenerFunc: (info: NativeCameraHistogramEvent) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "deviceOrientation",
    listenerFunc: (info: NativeDeviceOrientationEvent) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "subjectMaskReady",
    listenerFunc: (info: NativeSubjectMaskReadyEvent) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "shutterExposed",
    listenerFunc: (info: NativeShutterExposedEvent) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "cameraThermal",
    listenerFunc: (info: NativeCameraThermalEvent) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "livePhotoRecordingEnded",
    listenerFunc: (info: { captureId: string }) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "livePhotoMovieReady",
    listenerFunc: (info: {
      captureId: string;
      livePhotoVideoUri: string;
      livePhotoWebPath?: string;
      photoDisplayTimeSec?: number;
      failed?: boolean;
    }) => void,
  ): Promise<PluginListenerHandle>;
}

export type TrouvailleCameraPlugin = TrouvailleCameraPluginInterface;

export const TrouvailleCamera = registerPlugin<TrouvailleCameraPluginInterface>("TrouvailleCamera");

export function isNativeIosCameraSupported(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "ios";
}

export function prepareNativeVideoMode(opts: {
  enabled: boolean;
  withAudio?: boolean;
  fps?: 18 | 24 | 30 | 60;
  autoMotion180?: boolean;
  appleLog?: boolean;
}): Promise<{ ready: boolean; hasAudio: boolean }> {
  return TrouvailleCamera.prepareVideoMode(opts);
}

export function startNativeVideoRecording(
  opts: NativeVideoRecordingOptions = {},
): Promise<{ started: boolean }> {
  return TrouvailleCamera.startVideoRecording(opts);
}

export function stopNativeVideoRecording(): Promise<NativeVideoCaptureResult> {
  return TrouvailleCamera.stopVideoRecording();
}

export function setNativeRecordingPaused(paused: boolean): Promise<{ paused: boolean }> {
  return TrouvailleCamera.setRecordingPaused({ paused });
}

export function captureNativeVideoSnapshot(): Promise<NativeVideoSnapshotResult> {
  return TrouvailleCamera.captureVideoSnapshot();
}

export function setNativeTorch(enabled: boolean): Promise<{ enabled: boolean }> {
  return TrouvailleCamera.setTorch({ enabled });
}

export function setNativeVideoEffects(opts: NativeVideoEffectsOptions): Promise<void> {
  return TrouvailleCamera.setVideoEffects(opts);
}

export function setNativeWhiteBalanceKelvin(opts: {
  kelvin?: number;
  tint?: number;
  auto?: boolean;
}): Promise<{ kelvin: number; tint: number; locked: boolean }> {
  return TrouvailleCamera.setWhiteBalanceKelvin(opts);
}

export function setNativeManualFocus(opts: {
  lensPosition?: number;
  auto?: boolean;
  focusPeaking?: boolean;
}): Promise<{ lensPosition: number; locked: boolean; focusPeaking: boolean }> {
  return TrouvailleCamera.setManualFocus(opts);
}

export function setNativeExposureManual(opts: {
  iso?: number;
  exposureDurationSec?: number;
  auto?: boolean;
}): Promise<{ iso: number; exposureDurationSec: number; locked: boolean }> {
  return TrouvailleCamera.setExposureManual(opts);
}

export function setNativeFocusPeaking(
  enabled: boolean,
  threshold?: number,
): Promise<{ enabled: boolean }> {
  return TrouvailleCamera.setFocusPeaking({ enabled, threshold });
}

export function setNativeScopes(options: {
  histogram: boolean;
  zebra: boolean;
  zebraThreshold?: number;
}): Promise<{ histogram: boolean; zebra: boolean; zebraThreshold: number }> {
  return TrouvailleCamera.setNativeScopes(options);
}

export function pickNativeVideo(): Promise<NativePickedVideoResult> {
  return TrouvailleCamera.pickVideo();
}

export function saveNativeVideoToLibrary(filePath: string): Promise<{ saved: boolean }> {
  return TrouvailleCamera.saveVideoToLibrary({ filePath });
}

export function resolveNativeFileSrc(fileUriOrPath: string): string {
  if (!fileUriOrPath) return "";
  if (isNativeIosCameraSupported()) {
    let decoded = fileUriOrPath;
    try {
      decoded = decodeURIComponent(fileUriOrPath);
    } catch {
      decoded = fileUriOrPath;
    }
    const mediaMatch = decoded.match(/(?:^|\/)(?:Documents\/)?(photos|videos|pieces)\/([^/?#]+)(?:[?#].*)?$/i);
    if (mediaMatch && !fileUriOrPath.startsWith("trouvaille-cam://")) {
      const folder = mediaMatch[1].toLowerCase();
      const name = mediaMatch[2];
      if (name && name !== "." && name !== "..") {
        return `trouvaille-cam://media/${folder}/${encodeURIComponent(name)}`;
      }
    }
  }
  if (
    fileUriOrPath.startsWith("data:") ||
    fileUriOrPath.startsWith("blob:") ||
    fileUriOrPath.startsWith("http://") ||
    fileUriOrPath.startsWith("https://") ||
    fileUriOrPath.startsWith("trouvaille-cam://") ||
    fileUriOrPath.startsWith("capacitor://")
  ) {
    return fileUriOrPath;
  }
  return Capacitor.convertFileSrc(fileUriOrPath);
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
  const resolved = resolveNativeFileSrc(url);
  const res = await fetch(resolved, { cache: "no-store", signal });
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
  const resolved = resolveNativeFileSrc(photoUrl);
  const res = await fetch(resolved, { cache: "no-store", signal });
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

function safeReadLocalStorage(key: string): string | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeWriteLocalStorage(key: string, value: string): void {
  try {
    if (typeof localStorage === "undefined") return;
    if (value) {
      localStorage.setItem(key, value);
    } else {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage quota or private-mode failures.
  }
}

export function saveRawToLibrary(options: { rawFileUri: string }): Promise<{ saved: boolean }> {
  return TrouvailleCamera.saveRawToLibrary(options);
}

export function renderRawDevelop(options: NativeRawDevelopOptions): Promise<NativeRawDevelopResult> {
  return TrouvailleCamera.renderRawDevelop(options);
}

export function renderOpticalDepthPreview(options: NativeDepthPreviewOptions): Promise<NativeRawDevelopResult> {
  return TrouvailleCamera.renderDepthPreview(options);
}

export function setNativeMeteringMode(mode: NativeMeteringMode): Promise<{ mode: NativeMeteringMode }> {
  return TrouvailleCamera.setMeteringMode({ mode });
}

export function setNativeTonePad(options: { tone: number; warmth: number; palette: number }): Promise<void> {
  return TrouvailleCamera.setNativeTonePad(options);
}

export function setNativeLivePhotoEnabled(enabled: boolean): Promise<{ enabled: boolean; supported: boolean }> {
  return TrouvailleCamera.setLivePhotoEnabled({ enabled });
}

export function startDualCamera(options?: {
  layout?: DualCameraLayout;
  corner?: DualPipCorner;
  pipX?: number;
  pipY?: number;
  swapped?: boolean;
}): Promise<{
  active: boolean;
  multiCam: boolean;
  hasAudio?: boolean;
  rearWidth?: number;
  rearHeight?: number;
  frontWidth?: number;
  frontHeight?: number;
}> {
  return TrouvailleCamera.startDualCamera(options);
}

export function stopDualCamera(): Promise<{ stopped: boolean }> {
  return TrouvailleCamera.stopDualCamera();
}

export function setDualCameraConfig(options: {
  layout?: DualCameraLayout;
  corner?: DualPipCorner;
  pipX?: number;
  pipY?: number;
  swapped?: boolean;
  dragging?: boolean;
}): Promise<{ updated: boolean }> {
  return TrouvailleCamera.setDualCameraConfig(options);
}

export function startDualRecording(options: {
  withAudio: boolean;
}): Promise<{ started: boolean; hasAudio?: boolean; codec?: string }> {
  return TrouvailleCamera.startDualRecording(options);
}

export function stopDualRecording(): Promise<NativeVideoCaptureResult> {
  return TrouvailleCamera.stopDualRecording();
}

export function setNativeCaptureProfile(options: {
  captureProfile: NativeCaptureProfile;
  highResExport?: boolean;
  targetMegapixels?: 12 | 24 | 48;
}): Promise<NativeCameraStartResult> {
  return TrouvailleCamera.setCaptureProfile(options);
}

export async function readQuotaKeychain(key: string): Promise<string | null> {
  if (!key) return null;
  if (isNativeIosCameraSupported()) {
    try {
      const res = await TrouvailleCamera.getKeychainItem({ key });
      if (typeof res?.value === "string") {
        return res.value;
      }
    } catch {
      // Fall back to localStorage below.
    }
  }
  return safeReadLocalStorage(key);
}

export async function writeQuotaKeychain(key: string, value: string): Promise<void> {
  if (!key) return;
  safeWriteLocalStorage(key, value);
  if (isNativeIosCameraSupported()) {
    try {
      await TrouvailleCamera.setKeychainItem({ key, value });
    } catch {
      // Never throw; localStorage mirror already holds the ledger.
    }
  }
}

export async function requestNativeCameraPermission(): Promise<"granted" | "denied" | "restricted"> {
  if (!isNativeIosCameraSupported()) return "granted";
  try {
    const res = await TrouvailleCamera.requestCameraPermission();
    return res?.status ?? "denied";
  } catch {
    return "denied";
  }
}

export async function drainNativeDiagnostics(): Promise<NativeDiagnosticSummary[]> {
  if (!isNativeIosCameraSupported()) return [];
  try {
    const res = await TrouvailleCamera.drainPendingDiagnostics();
    return Array.isArray(res?.items) ? res.items : [];
  } catch {
    return [];
  }
}
