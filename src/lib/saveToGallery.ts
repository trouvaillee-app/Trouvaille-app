import { isNativeIosCameraSupported, TrouvailleCamera } from "./nativeCamera";
import { triggerSuccessHaptic } from "./haptics";

export interface SaveToGalleryResult {
  saved: boolean;
  target: "photos" | "download";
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
