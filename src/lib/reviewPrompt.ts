import { isNativeIosCameraSupported, TrouvailleCamera } from "./nativeCamera";
import { trackFunnelEvent } from "./supabase";

export const REVIEW_PROMPT_STORAGE_KEY = "trouvaille_review_prompt_v1";
export const REVIEW_SAVE_THRESHOLD = 3;
export const REVIEW_COOLDOWN_MS = 90 * 24 * 60 * 60 * 1000;

export type ReviewDelightSource = "save" | "compose_print" | "recipe_card";

interface ReviewPromptState {
  saves: number;
  lastPromptAt: number;
}

function readReviewState(storage: Pick<Storage, "getItem">): ReviewPromptState {
  try {
    const raw = storage.getItem(REVIEW_PROMPT_STORAGE_KEY);
    if (!raw) return { saves: 0, lastPromptAt: 0 };
    const parsed = JSON.parse(raw) as Partial<ReviewPromptState> | null;
    return {
      saves: typeof parsed?.saves === "number" && Number.isFinite(parsed.saves) && parsed.saves >= 0 ? parsed.saves : 0,
      lastPromptAt:
        typeof parsed?.lastPromptAt === "number" && Number.isFinite(parsed.lastPromptAt) && parsed.lastPromptAt >= 0
          ? parsed.lastPromptAt
          : 0,
    };
  } catch {
    return { saves: 0, lastPromptAt: 0 };
  }
}

function writeReviewState(storage: Pick<Storage, "setItem">, next: ReviewPromptState): void {
  try {
    storage.setItem(REVIEW_PROMPT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota or private-mode write failures.
  }
}

/**
 * Records a deliberate user photo/video save and requests a native iOS App Store review prompt
 * on peak delight (e.g. finished Compose print) or after at least 3 saves, respecting a 90-day cooldown
 * and never prompting after a session error.
 */
export async function recordDeliberateSaveAndMaybePromptReview(options?: {
  now?: number;
  storage?: Pick<Storage, "getItem" | "setItem">;
  isNativeIos?: boolean;
  requestReview?: () => Promise<{ requested: boolean }>;
  delightSource?: ReviewDelightSource;
  hadSessionError?: boolean;
}): Promise<boolean> {
  const storage = options?.storage ?? (typeof window !== "undefined" ? window.localStorage : undefined);
  if (!storage) return false;

  const now = options?.now ?? Date.now();
  const prev = readReviewState(storage);
  const saves = prev.saves + 1;

  if (options?.hadSessionError === true) {
    writeReviewState(storage, { saves, lastPromptAt: prev.lastPromptAt });
    return false;
  }

  const nativeIos = options?.isNativeIos ?? isNativeIosCameraSupported();
  const cooldownElapsed = prev.lastPromptAt === 0 || now - prev.lastPromptAt >= REVIEW_COOLDOWN_MS;
  const meetsDelight = options?.delightSource === "compose_print" || saves >= REVIEW_SAVE_THRESHOLD;

  if (!nativeIos || !meetsDelight || !cooldownElapsed) {
    writeReviewState(storage, { saves, lastPromptAt: prev.lastPromptAt });
    return false;
  }

  writeReviewState(storage, { saves, lastPromptAt: now });
  try {
    const invoke = options?.requestReview ?? (() => TrouvailleCamera.requestAppReview());
    const res = await invoke();
    const requested = Boolean(res?.requested);
    if (requested) {
      trackFunnelEvent("review_prompt_shown", { source: options?.delightSource ?? "save" });
    }
    return requested;
  } catch {
    return false;
  }
}
