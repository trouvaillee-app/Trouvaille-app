import { describe, expect, it, vi } from "vitest";
import {
  recordDeliberateSaveAndMaybePromptReview,
  REVIEW_COOLDOWN_MS,
  REVIEW_PROMPT_STORAGE_KEY,
  REVIEW_SAVE_THRESHOLD,
} from "../reviewPrompt";

const trackFunnelEventMock = vi.fn();
vi.mock("../supabase", () => ({
  trackFunnelEvent: (...args: unknown[]) => trackFunnelEventMock(...args),
}));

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
    trackFunnelEventMock.mockClear();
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
    expect(trackFunnelEventMock).toHaveBeenCalledWith("review_prompt_shown", { source: "save" });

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

  it("prompts on the 1st save for peak-delight compose_print while still honoring 90-day cooldown", async () => {
    trackFunnelEventMock.mockClear();
    const storage = makeMemoryStorage();
    const requestReview = vi.fn(async () => ({ requested: true }));
    const t0 = 1_700_000_000_000;

    const first = await recordDeliberateSaveAndMaybePromptReview({
      now: t0,
      storage,
      isNativeIos: true,
      requestReview,
      delightSource: "compose_print",
    });
    expect(first).toBe(true);
    expect(requestReview).toHaveBeenCalledTimes(1);
    expect(trackFunnelEventMock).toHaveBeenCalledWith("review_prompt_shown", { source: "compose_print" });

    const secondInCooldown = await recordDeliberateSaveAndMaybePromptReview({
      now: t0 + REVIEW_COOLDOWN_MS - 10_000,
      storage,
      isNativeIos: true,
      requestReview,
      delightSource: "compose_print",
    });
    expect(secondInCooldown).toBe(false);
    expect(requestReview).toHaveBeenCalledTimes(1);

    const afterCooldown = await recordDeliberateSaveAndMaybePromptReview({
      now: t0 + REVIEW_COOLDOWN_MS + 10_000,
      storage,
      isNativeIos: true,
      requestReview,
      delightSource: "compose_print",
    });
    expect(afterCooldown).toBe(true);
    expect(requestReview).toHaveBeenCalledTimes(2);
  });

  it("suppresses the prompt after a session error while still counting the save", async () => {
    trackFunnelEventMock.mockClear();
    const storage = makeMemoryStorage();
    const requestReview = vi.fn(async () => ({ requested: true }));
    const t0 = 1_700_000_000_000;

    const suppressed = await recordDeliberateSaveAndMaybePromptReview({
      now: t0,
      storage,
      isNativeIos: true,
      requestReview,
      delightSource: "compose_print",
      hadSessionError: true,
    });
    expect(suppressed).toBe(false);
    expect(requestReview).not.toHaveBeenCalled();
    expect(trackFunnelEventMock).not.toHaveBeenCalled();
    expect(JSON.parse(storage.getItem(REVIEW_PROMPT_STORAGE_KEY) || "{}")).toEqual({
      saves: 1,
      lastPromptAt: 0,
    });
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
