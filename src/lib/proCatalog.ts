export type ProPaywallSource =
  | "guest-daily-quota"
  | "export-quota"
  | "highres"
  | "profile";

export interface ProPaywallContext {
  source: ProPaywallSource;
  itemName?: string;
  remaining?: number;
  limit?: number;
}

export const FREE_PHOTO_MAX_EDGE = 4032;
