import { Capacitor, registerPlugin } from "@capacitor/core";
import type { NativeVideoCodec } from "./nativeCamera";

export interface NativeVideoAudioSource {
  filePath: string;
  trimStart?: number;
  trimEnd?: number;
  loop?: boolean;
  volume?: number;
}

export interface NativeVideoBeginExportOptions {
  width: number;
  height: number;
  fps: number;
  bitrate?: number;
  outputName?: string;
  codec?: NativeVideoCodec;
}

export interface NativeVideoAppendFrameOptions {
  jobId: string;
  frameIndex: number;
  jpegBase64: string;
}

export interface NativeVideoFinishExportOptions {
  jobId: string;
  totalDurationSec: number;
  saveToPhotos?: boolean;
  audioSources?: NativeVideoAudioSource[];
}

export interface NativeVideoFinishExportResult {
  filePath: string;
  webPath: string;
  durationSec: number;
  savedToPhotos: boolean;
}

export interface NativeGradedVideoExportOptions {
  sourceFilePath: string;
  outputName?: string;
  width?: number;
  height?: number;
  fps?: 18 | 24 | 30 | 60;
  trimStart?: number;
  trimEnd?: number;
  bitrate?: number;
  codec?: NativeVideoCodec;
  saveToPhotos?: boolean;
  cubeBase64?: string;
  vignette?: number;
  halation?: number;
  bloom?: number;
  grain?: number;
  gateWeave?: boolean;
  shutterFlicker?: boolean;
  preGrainSoften?: number;
  mirrored?: boolean;
  muteAudio?: boolean;
  audioSources?: NativeVideoAudioSource[];
}

export interface NativeGradedVideoExportResult {
  filePath: string;
  webPath: string;
  durationSec: number;
  width: number;
  height: number;
  codec: NativeVideoCodec;
  savedToPhotos: boolean;
}

export interface TrouvailleVideoExportPluginInterface {
  beginExport(options: NativeVideoBeginExportOptions): Promise<{ jobId: string }>;
  appendFrame(options: NativeVideoAppendFrameOptions): Promise<void>;
  finishExport(options: NativeVideoFinishExportOptions): Promise<NativeVideoFinishExportResult>;
  cancelExport(options: { jobId: string }): Promise<void>;
  exportGradedVideoNative(
    options: NativeGradedVideoExportOptions,
  ): Promise<NativeGradedVideoExportResult>;
}

export const TrouvailleVideoExport =
  registerPlugin<TrouvailleVideoExportPluginInterface>("TrouvailleVideoExport");

export function isNativeVideoExportAvailable(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "ios";
}

export function isNativeSinglePassVideoExportAvailable(): boolean {
  return isNativeVideoExportAvailable();
}

export function beginExport(
  options: NativeVideoBeginExportOptions,
): Promise<{ jobId: string }> {
  return TrouvailleVideoExport.beginExport(options);
}

export function appendFrame(options: NativeVideoAppendFrameOptions): Promise<void> {
  return TrouvailleVideoExport.appendFrame(options);
}

export function finishExport(
  options: NativeVideoFinishExportOptions,
): Promise<NativeVideoFinishExportResult> {
  return TrouvailleVideoExport.finishExport(options);
}

export function cancelExport(options: { jobId: string }): Promise<void> {
  return TrouvailleVideoExport.cancelExport(options);
}

/**
 * Single-pass native GPU video export (AVAssetReader -> TrouvailleFilmShaders.metal ->
 * 10-bit HEVC Display P3 AVAssetWriter + passthrough/AAC stereo audio).
 * Callers should catch and fall back to the JS/frame bridge on web or older paths.
 */
export function exportGradedVideoNative(
  options: NativeGradedVideoExportOptions,
): Promise<NativeGradedVideoExportResult> {
  if (!isNativeVideoExportAvailable()) {
    return Promise.reject(new Error("NATIVE_EXPORT_UNAVAILABLE"));
  }
  return TrouvailleVideoExport.exportGradedVideoNative(options);
}
