import { Haptics, ImpactStyle, NotificationType } from "@capacitor/haptics";

let hapticsEnabled = true;

export function isHapticsEnabled(): boolean {
  return hapticsEnabled;
}

export function setHapticsEnabled(enabled: boolean): void {
  hapticsEnabled = enabled;
}

export async function triggerHaptic(
  style: "light" | "medium" | "heavy" = "light",
): Promise<void> {
  if (!hapticsEnabled) return;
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
  try {
    await Haptics.selectionChanged();
  } catch {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(5);
    }
  }
}

export async function triggerSuccessHaptic(): Promise<void> {
  if (!hapticsEnabled) return;
  try {
    await Haptics.notification({ type: NotificationType.Success });
  } catch {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate([10, 25, 14]);
    }
  }
}
