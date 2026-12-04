import { describe, expect, it, vi } from "vitest";
import {
  recordDeliberateSaveAndMaybePromptReview,
  REVIEW_COOLDOWN_MS,
  REVIEW_PROMPT_STORAGE_KEY,
  REVIEW_SAVE_THRESHOLD,
} from "../reviewPrompt";

function makeMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

describe("recordDeliberateSaveAndMaybePromptReview", () => {
  it("waits until 3 deliberate saves on native iOS, then respects the 90-day cooldown", async () => {
    const storage = makeMemoryStorage();
    const requestReview = vi.fn(async () => ({ requested: true }));
    const t0 = 1_700_000_000_000;

    for (let i = 1; i < REVIEW_SAVE_THRESHOLD; i++) {
      const triggered = await recordDeliberateSaveAndMaybePromptReview({
        now: t0 + i * 1000,
        storage,
        isNativeIos: true,
        requestReview,
      });
      expect(triggered).toBe(false);
    }
    expect(requestReview).not.toHaveBeenCalled();

    // 3rd deliberate save triggers review prompt
    const third = await recordDeliberateSaveAndMaybePromptReview({
      now: t0 + 10_000,
      storage,
      isNativeIos: true,
      requestReview,
    });
    expect(third).toBe(true);
    expect(requestReview).toHaveBeenCalledTimes(1);

    // Subsequent saves inside the 90-day cooldown stay silent
    const insideCooldown = await recordDeliberateSaveAndMaybePromptReview({
      now: t0 + 10_000 + REVIEW_COOLDOWN_MS - 60_000,
      storage,
      isNativeIos: true,
      requestReview,
    });
    expect(insideCooldown).toBe(false);
    expect(requestReview).toHaveBeenCalledTimes(1);

    // After 90 days elapsed, eligible again
    const afterCooldown = await recordDeliberateSaveAndMaybePromptReview({
      now: t0 + 10_000 + REVIEW_COOLDOWN_MS + 1000,
      storage,
      isNativeIos: true,
      requestReview,
    });
    expect(afterCooldown).toBe(true);
    expect(requestReview).toHaveBeenCalledTimes(2);
    expect(JSON.parse(storage.getItem(REVIEW_PROMPT_STORAGE_KEY) || "{}").saves).toBe(5);
  });

  it("never prompts on web / non-iOS platforms", async () => {
    const storage = makeMemoryStorage();
    const requestReview = vi.fn(async () => ({ requested: true }));
    for (let i = 0; i < 5; i++) {
      const triggered = await recordDeliberateSaveAndMaybePromptReview({
        now: 1_700_000_000_000 + i * 1000,
        storage,
        isNativeIos: false,
        requestReview,
      });
      expect(triggered).toBe(false);
    }
    expect(requestReview).not.toHaveBeenCalled();
  });
});
