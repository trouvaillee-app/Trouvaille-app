import {
  isNativeIosCameraSupported,
  saveNativeVideoToLibrary,
  TrouvailleCamera,
  type NativePhotoFormat,
} from "./nativeCamera";
import { triggerSuccessHaptic } from "./haptics";
import { resolveVideoPlaybackUrl } from "./videoStorage";

export interface SaveImageToGalleryOptions {
  format?: NativePhotoFormat;
  quality?: number;
  stockName?: string;
  sourceFileUri?: string;
}

export interface SaveToGalleryResult {
  saved: boolean;
  target: "photos" | "download";
  format?: NativePhotoFormat;
}

export interface SaveVideoToLibraryOptions {
  filePath?: string;
  blob?: Blob;
  videoUri?: string;
  filename: string;
}

export interface SaveVideoToLibraryResult {
  saved: boolean;
  destination: "photos" | "download";
}

export function extensionForImageDataUrl(
  dataUrl: string,
  requestedFormat?: NativePhotoFormat,
): ".png" | ".jpg" | ".heic" | ".webp" {
  const header = dataUrl.slice(0, 48).toLowerCase();
  if (header.startsWith("data:image/png")) return ".png";
  if (header.startsWith("data:image/jpeg") || header.startsWith("data:image/jpg")) return ".jpg";
  if (header.startsWith("data:image/heic") || header.startsWith("data:image/heif")) return ".heic";
  if (header.startsWith("data:image/webp")) return ".webp";
  if (requestedFormat === "png") return ".png";
  if (requestedFormat === "heic") return ".heic";
  return ".jpg";
}

function normalizeDownloadFilename(
  fileName: string,
  dataUrl: string,
  format?: NativePhotoFormat,
): string {
  const ext = extensionForImageDataUrl(dataUrl, format);
  if (/\.(jpe?g|png|heic|heif|webp)$/i.test(fileName)) {
    return fileName.replace(/\.(jpe?g|png|heic|heif|webp)$/i, ext);
  }
  return `${fileName}${ext}`;
}

/**
 * Saves a rendered image data URL directly into Apple Photos on native iOS
 * (supporting Display P3 HEIC / JPEG / PNG + EXIF/TIFF/GPS preservation when sourceFileUri is supplied),
 * or triggers a browser download on web.
 */
export async function saveImageToGallery(
  dataUrl: string,
  fileName = "trouvaille-photo.jpg",
  options?: SaveImageToGalleryOptions,
): Promise<SaveToGalleryResult> {
  if (!dataUrl || !dataUrl.includes(",")) {
    throw new Error("Invalid image data");
  }
  if (isNativeIosCameraSupported()) {
    const res = await TrouvailleCamera.saveImageToLibrary({
      base64Jpeg: dataUrl,
      ...(options?.format ? { format: options.format } : {}),
      ...(typeof options?.quality === "number" ? { quality: options.quality } : {}),
      ...(options?.stockName ? { stockName: options.stockName } : {}),
      ...(options?.sourceFileUri ? { sourceFileUri: options.sourceFileUri } : {}),
    });
    const saved = Boolean(res.saved);
    if (saved) void triggerSuccessHaptic();
    return { saved, target: "photos", format: res.format ?? options?.format };
  }
  const actualExt = extensionForImageDataUrl(dataUrl, options?.format);
  const actualFormat: NativePhotoFormat =
    actualExt === ".png" ? "png" : actualExt === ".heic" ? "heic" : "jpeg";
  const link = document.createElement("a");
  link.href = dataUrl;
  link.download = normalizeDownloadFilename(fileName, dataUrl, options?.format);
  link.click();
  void triggerSuccessHaptic();
  return { saved: true, target: "download", format: actualFormat };
}

/**
 * Saves a video file directly into Apple Photos on native iOS when a local filePath is present,
 * or triggers a clean browser download on web (resolving stored IndexedDB blobs when needed).
 */
export async function saveVideoToLibrary(
  opts: SaveVideoToLibraryOptions,
): Promise<SaveVideoToLibraryResult> {
  if (isNativeIosCameraSupported() && opts.filePath) {
    const res = await saveNativeVideoToLibrary(opts.filePath);
    if (res.saved) void triggerSuccessHaptic();
    return { saved: res.saved, destination: "photos" };
  }

  let href: string | null = null;
  let revoke: (() => void) | undefined;

  if (opts.blob) {
    const objectUrl = URL.createObjectURL(opts.blob);
    href = objectUrl;
    revoke = () => URL.revokeObjectURL(objectUrl);
  } else if (opts.videoUri || opts.filePath) {
    const resolved = await resolveVideoPlaybackUrl(opts.videoUri, opts.filePath);
    href = resolved.url;
    revoke = resolved.revoke;
  }

  if (!href) {
    throw new Error("Video source unavailable for download");
  }

  const link = document.createElement("a");
  link.href = href;
  link.download = opts.filename || "trouvaille-video.mp4";
  document.body.appendChild(link);
  link.click();
  link.remove();
  if (revoke) {
    setTimeout(revoke, 1500);
  }
  void triggerSuccessHaptic();
  return { saved: true, destination: "download" };
}
