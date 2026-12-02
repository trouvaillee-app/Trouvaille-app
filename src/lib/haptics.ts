import { Haptics, ImpactStyle, NotificationType } from "@capacitor/haptics";
import {
  isNativeIosCameraSupported,
  TrouvailleCamera,
  type NativeMechanicalHapticKind,
} from "./nativeCamera";

let hapticsEnabled = true;

export function isHapticsEnabled(): boolean {
  return hapticsEnabled;
}

export function setHapticsEnabled(enabled: boolean): void {
  hapticsEnabled = enabled;
}

async function tryNativeCoreHaptic(
  kind: NativeMechanicalHapticKind,
  intensity?: number,
  sharpness?: number,
): Promise<boolean> {
  if (!isNativeIosCameraSupported()) return false;
  try {
    await TrouvailleCamera.triggerMechanicalHaptic({
      kind,
      ...(typeof intensity === "number" ? { intensity } : {}),
      ...(typeof sharpness === "number" ? { sharpness } : {}),
    });
    return true;
  } catch {
    return false;
  }
}

export async function triggerHaptic(
  style: "light" | "medium" | "heavy" = "light",
): Promise<void> {
  if (!hapticsEnabled) return;
  if (await tryNativeCoreHaptic(style)) return;
  try {
    const impactStyle =
      style === "heavy"
        ? ImpactStyle.Heavy
        : style === "medium"
          ? ImpactStyle.Medium
          : ImpactStyle.Light;
    await Haptics.impact({ style: impactStyle });
  } catch {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(style === "heavy" ? 24 : style === "medium" ? 14 : 7);
    }
  }
}

export async function triggerSelectionHaptic(): Promise<void> {
  if (!hapticsEnabled) return;
  if (await tryNativeCoreHaptic("detent", 0.55, 0.78)) return;
  try {
    await Haptics.selectionChanged();
  } catch {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(5);
    }
  }
}

/**
 * Velocity-scaled mechanical dial detent powered by native CoreHaptics (CHHapticEngine) on iOS,
 * falling back to Capacitor selection haptic / navigator.vibrate on web.
 */
export async function triggerMechanicalDetent(velocity = 0.5): Promise<void> {
  if (!hapticsEnabled) return;
  const clamped = Math.max(0, Math.min(1, velocity));
  const intensity = 0.35 + clamped * 0.5;
  const sharpness = 0.65 + clamped * 0.3;
  if (await tryNativeCoreHaptic("detent", intensity, sharpness)) return;
  await triggerSelectionHaptic();
}

/**
 * Tactile shutter release or mechanical film-advance transient via CoreHaptics on iOS.
 */
export async function triggerShutterHaptic(
  kind: "shutter" | "filmAdvance" = "shutter",
): Promise<void> {
  if (!hapticsEnabled) return;
  if (await tryNativeCoreHaptic(kind)) return;
  await triggerHaptic(kind === "shutter" ? "heavy" : "medium");
}

export async function triggerSuccessHaptic(): Promise<void> {
  if (!hapticsEnabled) return;
  if (await tryNativeCoreHaptic("success")) return;
  try {
    await Haptics.notification({ type: NotificationType.Success });
  } catch {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate([10, 25, 14]);
    }
  }
}
