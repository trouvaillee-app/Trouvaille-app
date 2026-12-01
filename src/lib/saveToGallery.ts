import { isNativeIosCameraSupported, saveNativeVideoToLibrary, TrouvailleCamera } from "./nativeCamera";
import { triggerSuccessHaptic } from "./haptics";
import { resolveVideoPlaybackUrl } from "./videoStorage";

export interface SaveToGalleryResult {
  saved: boolean;
  target: "photos" | "download";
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

/**
 * Saves a rendered JPEG data URL directly into Apple Photos on native iOS
 * (via PHPhotoLibrary .addOnly without re-compression), or triggers a browser download on web.
 */
export async function saveImageToGallery(
  dataUrl: string,
  fileName = "trouvaille-photo.jpg",
): Promise<SaveToGalleryResult> {
  if (!dataUrl || !dataUrl.includes(",")) {
    throw new Error("Invalid image data");
  }
  if (isNativeIosCameraSupported()) {
    await TrouvailleCamera.saveImageToLibrary({ base64Jpeg: dataUrl });
    void triggerSuccessHaptic();
    return { saved: true, target: "photos" };
  }
  const link = document.createElement("a");
  link.href = dataUrl;
  link.download = fileName;
  link.click();
  void triggerSuccessHaptic();
  return { saved: true, target: "download" };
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
