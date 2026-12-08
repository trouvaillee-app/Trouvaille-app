import type { FilmStockId } from "@/types";
import type { PrimaryTab } from "@/components/BottomTabBar";

export const ONBOARDING_STORAGE_KEY = "trouvaille_onboarding_v1";

export type OnboardingCraft = "film-35mm" | "dual-vlog" | "editorial-prints";

export interface OnboardingEligibilityParams {
  storage?: Pick<Storage, "getItem">;
  hasExistingLocalRoll: boolean;
  isFounding: boolean;
  hasPro: boolean;
}

export function shouldShowOnboarding(params: OnboardingEligibilityParams): boolean {
  if (params.hasExistingLocalRoll || params.isFounding || params.hasPro) {
    return false;
  }
  try {
    const store = params.storage ?? (typeof window !== "undefined" ? window.localStorage : undefined);
    if (store?.getItem(ONBOARDING_STORAGE_KEY)) {
      return false;
    }
  } catch {
    // Ignore private-mode storage errors.
  }
  return true;
}

export function markOnboardingCompleted(
  choice: OnboardingCraft,
  storage?: Pick<Storage, "setItem">,
): void {
  try {
    const store = storage ?? (typeof window !== "undefined" ? window.localStorage : undefined);
    store?.setItem(
      ONBOARDING_STORAGE_KEY,
      JSON.stringify({ version: 1, choice, completedAt: Date.now() }),
    );
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export function getStarterConfigForCraft(
  choice: OnboardingCraft,
): { stock: FilmStockId; initialTab: PrimaryTab } {
  switch (choice) {
    case "dual-vlog":
      return { stock: "cine-2383", initialTab: "capture" };
    case "editorial-prints":
      return { stock: "classic-neg-200", initialTab: "templates" };
    case "film-35mm":
    default:
      return { stock: "portra-atelier", initialTab: "capture" };
  }
}
