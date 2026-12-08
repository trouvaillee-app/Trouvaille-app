export type ProPaywallSource =
  | "guest-daily-quota"
  | "export-quota"
  | "compose-quota"
  | "custom-lut-quota"
  | "pro-capture-quota"
  | "highres"
  | "onboarding"
  | "profile";

export interface ProPaywallContext {
  source: ProPaywallSource;
  itemName?: string;
  remaining?: number;
  limit?: number;
}

export const FREE_PHOTO_MAX_EDGE = 4032;

export function computeAnnualSavingsPercent(monthlyPrice?: number, yearlyPrice?: number): number | null {
  if (
    typeof monthlyPrice !== "number"
    || typeof yearlyPrice !== "number"
    || !Number.isFinite(monthlyPrice)
    || !Number.isFinite(yearlyPrice)
    || monthlyPrice <= 0
    || yearlyPrice <= 0
  ) {
    return null;
  }
  const pct = Math.round((1 - yearlyPrice / (monthlyPrice * 12)) * 100);
  return pct > 0 && pct < 95 ? pct : null;
}
