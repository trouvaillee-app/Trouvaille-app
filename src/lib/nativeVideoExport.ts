import { Capacitor, registerPlugin } from "@capacitor/core";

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

export interface TrouvailleVideoExportPluginInterface {
  beginExport(options: NativeVideoBeginExportOptions): Promise<{ jobId: string }>;
  appendFrame(options: NativeVideoAppendFrameOptions): Promise<void>;
  finishExport(options: NativeVideoFinishExportOptions): Promise<NativeVideoFinishExportResult>;
  cancelExport(options: { jobId: string }): Promise<void>;
}

export const TrouvailleVideoExport =
  registerPlugin<TrouvailleVideoExportPluginInterface>("TrouvailleVideoExport");

export function isNativeVideoExportAvailable(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "ios";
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
