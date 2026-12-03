import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_MONETIZATION_POLICY, getMonetizationPolicy, type MonetizationPolicy } from "../supabase";
import {
  applyFoundingEligibility,
  createEmptyLedger,
  evaluateExportAccess,
  loadExportQuotaLedger,
  recordUniqueExport,
  saveExportQuotaLedger,
} from "../exportQuota";

const keychainMocks = vi.hoisted(() => ({
  readQuotaKeychain: vi.fn<() => Promise<string | null>>(),
  writeQuotaKeychain: vi.fn<(key: string, value: string) => Promise<void>>(),
}));

vi.mock("../nativeCamera", () => ({
  readQuotaKeychain: keychainMocks.readQuotaKeychain,
  writeQuotaKeychain: keychainMocks.writeQuotaKeychain,
}));

const OPEN_POLICY: MonetizationPolicy = { ...DEFAULT_MONETIZATION_POLICY };
const METERED_POLICY: MonetizationPolicy = {
  ...DEFAULT_MONETIZATION_POLICY,
  mode: "metered",
  exportQuotaEnabled: true,
};

describe("Monetization policy & anonymous funnel telemetry", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("parses remote monetization_policy defensively with sane clamping and single-flag flip", () => {
    expect(getMonetizationPolicy(null)).toEqual(DEFAULT_MONETIZATION_POLICY);
    expect(getMonetizationPolicy({
      monetization_policy: { key: "monetization_policy", value: "invalid", updatedAt: "2026-12-03T00:00:00Z" },
    })).toEqual(DEFAULT_MONETIZATION_POLICY);

    // Flipping only export_quota_enabled: true activates metered mode cleanly.
    expect(getMonetizationPolicy({
      monetization_policy: {
        key: "monetization_policy",
        value: {
          mode: "open",
          export_quota_enabled: true,
          guest_daily_free_exports: -5,
          initial_free_exports: 7,
          monthly_free_exports: 3,
          founding_free_exports: 9999,
          founding_max_build: 45,
        },
        updatedAt: "2026-12-03T00:00:00Z",
      },
    })).toEqual({
      mode: "metered",
      exportQuotaEnabled: true,
      guestDailyFreeExports: 0,
      initialFreeExports: 7,
      monthlyFreeExports: 3,
      foundingFreeExports: 500,
      foundingMaxBuild: 45,
    });
  });

  it("posts anonymous funnel events with zero PII and deduplicates one-time install events", async () => {
    vi.resetModules();
    vi.stubEnv("VITE_SUPABASE_URL", "https://trouvaille.example.test");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "sb_publishable_test");

    const calls: Array<{ url: string; method?: string; headers: Headers; body: Record<string, unknown> }> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method,
        headers: new Headers(init?.headers),
        body: JSON.parse(String(init?.body ?? "{}")),
      });
      return new Response(null, { status: 201 });
    }));

    const { trackFunnelEvent } = await import("../supabase");
    trackFunnelEvent("install", { build: 46 });
    trackFunnelEvent("install", { build: 46 }); // deduped one-time
    trackFunnelEvent("paywall_view", { source: "guest-daily-quota" });
    trackFunnelEvent("paywall_view", { source: "highres" }); // repeatable

    await vi.waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[0].url).toBe("https://trouvaille.example.test/rest/v1/funnel_events");
    expect(calls[0].method).toBe("POST");
    expect(calls[0].headers.get("Prefer")).toBe("return=minimal");
    expect(calls[0].headers.get("apikey")).toBe("sb_publishable_test");
    expect(calls[0].body.event_name).toBe("install");
    expect(typeof calls[0].body.device_hash).toBe("string");
    expect(calls[0].body.device_hash).toBe(calls[1].body.device_hash);
    expect(localStorage.getItem("trouvaille_anon_device_v1")).toBe(calls[0].body.device_hash);
    expect(calls[1].body.event_name).toBe("paywall_view");
    expect(calls[2].body.event_name).toBe("paywall_view");
  });
});

describe("Export quota ledger & access evaluation", () => {
  beforeEach(() => {
    keychainMocks.readQuotaKeychain.mockReset();
    keychainMocks.writeQuotaKeychain.mockReset();
  });

  it("loads malformed storage defensively and caps stored ID arrays at 100 entries on save", async () => {
    keychainMocks.readQuotaKeychain.mockResolvedValueOnce("{broken-json");
    const day = new Date(2026, 11, 3, 10, 0, 0);
    const loaded = await loadExportQuotaLedger(day);
    expect(loaded.guestDayKey).toBe("2026-12-03");
    expect(loaded.monthKey).toBe("2026-12");
    expect(loaded.isFounding).toBe(false);

    const manyIds = Array.from({ length: 125 }, (_, i) => `item-${i}`);
    await saveExportQuotaLedger({
      ...loaded,
      guestDailyIds: manyIds,
      initialIds: manyIds,
      monthlyIds: manyIds,
    });
    expect(keychainMocks.writeQuotaKeychain).toHaveBeenCalledOnce();
    const [key, serialized] = keychainMocks.writeQuotaKeychain.mock.calls[0];
    expect(key).toBe("trouvaille_export_quota_v1");
    const saved = JSON.parse(serialized);
    expect(saved.guestDailyIds).toHaveLength(100);
    expect(saved.guestDailyIds[0]).toBe("item-25");
    expect(saved.initialIds).toHaveLength(100);
    expect(saved.monthlyIds).toHaveLength(100);
  });

  it("marks Founding eligibility stickily for <=45 builds, existing local Roll, or Stage 1 users", () => {
    const base = createEmptyLedger(new Date(2026, 11, 3));

    // Brand-new Stage 2 user on build 46 with empty roll -> not Founding
    const notFounding = applyFoundingEligibility(base, {
      originalAppVersion: "46",
      hasExistingLocalRoll: false,
      policy: METERED_POLICY,
    });
    expect(notFounding.isFounding).toBe(false);

    // v1.7 build 37 user -> Founding
    const fromBuild = applyFoundingEligibility(base, {
      originalAppVersion: "37",
      hasExistingLocalRoll: false,
      policy: METERED_POLICY,
    });
    expect(fromBuild.isFounding).toBe(true);

    // Pre-existing local Roll -> Founding
    const fromRoll = applyFoundingEligibility(base, {
      originalAppVersion: "48",
      hasExistingLocalRoll: true,
      policy: METERED_POLICY,
    });
    expect(fromRoll.isFounding).toBe(true);

    // Stage 1 open-mode user -> Founding, and remains sticky after Stage 2 flip
    const fromStage1 = applyFoundingEligibility(base, {
      originalAppVersion: "46",
      hasExistingLocalRoll: false,
      policy: OPEN_POLICY,
    });
    expect(fromStage1.isFounding).toBe(true);
    const stillFounding = applyFoundingEligibility(fromStage1, {
      originalAppVersion: "99",
      hasExistingLocalRoll: false,
      policy: METERED_POLICY,
    });
    expect(stillFounding.isFounding).toBe(true);
  });

  it("enforces Guest 3 unique exports/day with 0-cost re-exports and local midnight reset", () => {
    const day1 = new Date(2026, 11, 3, 14, 0, 0);
    const day2 = new Date(2026, 11, 4, 8, 0, 0);
    let ledger = createEmptyLedger(day1);

    // 3 of 3 available
    expect(evaluateExportAccess({
      ledger, policy: OPEN_POLICY, hasPro: false, isSignedIn: false, itemId: "p1", now: day1,
    })).toMatchObject({
      allowed: true, alreadyExported: false, showPill: true, remaining: 3, limit: 3, isLastFree: false,
      cycle: "guest-daily", paywallSource: null, pillText: "3 of 3 free prints today",
    });

    ledger = recordUniqueExport({ ledger, policy: OPEN_POLICY, hasPro: false, isSignedIn: false, itemId: "p1", now: day1 });
    ledger = recordUniqueExport({ ledger, policy: OPEN_POLICY, hasPro: false, isSignedIn: false, itemId: "p1", now: day1 }); // duplicate = 0 cost
    ledger = recordUniqueExport({ ledger, policy: OPEN_POLICY, hasPro: false, isSignedIn: false, itemId: "p2", now: day1 });

    // 1 free print left warning
    expect(evaluateExportAccess({
      ledger, policy: OPEN_POLICY, hasPro: false, isSignedIn: false, itemId: "p3", now: day1,
    })).toMatchObject({
      allowed: true, remaining: 1, isLastFree: true, pillText: "1 free print left today",
    });

    ledger = recordUniqueExport({ ledger, policy: OPEN_POLICY, hasPro: false, isSignedIn: false, itemId: "p3", now: day1 });

    // Re-exporting already-exported p1 is still allowed at 0 remaining
    expect(evaluateExportAccess({
      ledger, policy: OPEN_POLICY, hasPro: false, isSignedIn: false, itemId: "p1", now: day1,
    })).toMatchObject({
      allowed: true, alreadyExported: true, remaining: 0, paywallSource: null, pillText: "Free daily limit reached",
    });

    // 4th unique print on same day triggers guest-daily-quota paywall
    expect(evaluateExportAccess({
      ledger, policy: OPEN_POLICY, hasPro: false, isSignedIn: false, itemId: "p4", now: day1,
    })).toMatchObject({
      allowed: false, alreadyExported: false, remaining: 0, limit: 3,
      cycle: "guest-daily", paywallSource: "guest-daily-quota", pillText: "0 of 3 free prints today",
    });

    // Next local day resets quota back to 3/3
    expect(evaluateExportAccess({
      ledger, policy: OPEN_POLICY, hasPro: false, isSignedIn: false, itemId: "p4", now: day2,
    })).toMatchObject({
      allowed: true, remaining: 3, limit: 3, cycle: "guest-daily", pillText: "3 of 3 free prints today",
    });
  });

  it("grants unlimited open exports to signed-in users in Stage 1 without burning Stage 2 Founding Prints", () => {
    const day = new Date(2026, 11, 3, 12, 0, 0);
    const ledger = applyFoundingEligibility(createEmptyLedger(day), {
      originalAppVersion: null,
      hasExistingLocalRoll: false,
      policy: OPEN_POLICY,
    });

    const access = evaluateExportAccess({
      ledger, policy: OPEN_POLICY, hasPro: false, isSignedIn: true, itemId: "p1", now: day,
    });
    expect(access).toEqual({
      allowed: true, alreadyExported: false, showPill: false, remaining: null, limit: null,
      isLastFree: false, cycle: "open", paywallSource: null, pillText: null,
    });

    const after = recordUniqueExport({
      ledger, policy: OPEN_POLICY, hasPro: false, isSignedIn: true, itemId: "p1", now: day,
    });
    expect(after).toBe(ledger);
    expect(after.initialIds).toHaveLength(0);

    // Later Stage 2 remote flip gives full 20 Founding Prints untouched!
    const stage2Access = evaluateExportAccess({
      ledger: after, policy: METERED_POLICY, hasPro: false, isSignedIn: true, itemId: "p2", now: day,
    });
    expect(stage2Access).toMatchObject({
      allowed: true, showPill: true, remaining: 20, limit: 20, cycle: "initial", pillText: "20 of 20 free prints",
    });
  });

  it("enforces Stage 2 Model 4 (5 initial -> 2/month) with 0-cost re-exports, monthly reset, and Pro bypass", () => {
    const dec = new Date(2026, 11, 3, 12, 0, 0);
    const jan = new Date(2027, 0, 2, 12, 0, 0);
    let ledger = createEmptyLedger(dec);

    // Exhaust 5 initial prints
    for (let i = 1; i <= 4; i++) {
      ledger = recordUniqueExport({ ledger, policy: METERED_POLICY, hasPro: false, isSignedIn: true, itemId: `init-${i}`, now: dec });
    }
    expect(evaluateExportAccess({
      ledger, policy: METERED_POLICY, hasPro: false, isSignedIn: true, itemId: "init-5", now: dec,
    })).toMatchObject({
      allowed: true, remaining: 1, limit: 5, isLastFree: true, cycle: "initial", pillText: "1 free print left",
    });
    ledger = recordUniqueExport({ ledger, policy: METERED_POLICY, hasPro: false, isSignedIn: true, itemId: "init-5", now: dec });

    // Enters monthly cycle (2/month)
    expect(evaluateExportAccess({
      ledger, policy: METERED_POLICY, hasPro: false, isSignedIn: true, itemId: "m1", now: dec,
    })).toMatchObject({
      allowed: true, remaining: 2, limit: 2, cycle: "monthly", pillText: "2 of 2 prints this month",
    });
    ledger = recordUniqueExport({ ledger, policy: METERED_POLICY, hasPro: false, isSignedIn: true, itemId: "m1", now: dec });
    expect(evaluateExportAccess({
      ledger, policy: METERED_POLICY, hasPro: false, isSignedIn: true, itemId: "m2", now: dec,
    })).toMatchObject({
      allowed: true, remaining: 1, limit: 2, isLastFree: true, cycle: "monthly", pillText: "1 free print left this month",
    });
    ledger = recordUniqueExport({ ledger, policy: METERED_POLICY, hasPro: false, isSignedIn: true, itemId: "m2", now: dec });

    // 3rd unique monthly print blocked -> export-quota paywall
    expect(evaluateExportAccess({
      ledger, policy: METERED_POLICY, hasPro: false, isSignedIn: true, itemId: "m3", now: dec,
    })).toMatchObject({
      allowed: false, remaining: 0, limit: 2, cycle: "monthly", paywallSource: "export-quota", pillText: "0 prints left this month",
    });

    // Re-exporting prior initial or monthly item stays allowed at 0 cost
    expect(evaluateExportAccess({
      ledger, policy: METERED_POLICY, hasPro: false, isSignedIn: true, itemId: "init-1", now: dec,
    })).toMatchObject({ allowed: true, alreadyExported: true, paywallSource: null });
    expect(evaluateExportAccess({
      ledger, policy: METERED_POLICY, hasPro: false, isSignedIn: true, itemId: "m1", now: dec,
    })).toMatchObject({ allowed: true, alreadyExported: true, paywallSource: null });

    // Next month resets monthly cycle to 2/2 while keeping initial exhausted
    expect(evaluateExportAccess({
      ledger, policy: METERED_POLICY, hasPro: false, isSignedIn: true, itemId: "m3", now: jan,
    })).toMatchObject({
      allowed: true, remaining: 2, limit: 2, cycle: "monthly", pillText: "2 of 2 prints this month",
    });

    // Pro bypasses everything cleanly with no pill and no ledger mutation
    expect(evaluateExportAccess({
      ledger, policy: METERED_POLICY, hasPro: true, isSignedIn: false, itemId: "m3", now: dec,
    })).toEqual({
      allowed: true, alreadyExported: false, showPill: false, remaining: null, limit: null,
      isLastFree: false, cycle: "pro", paywallSource: null, pillText: null,
    });
    expect(recordUniqueExport({
      ledger, policy: METERED_POLICY, hasPro: true, isSignedIn: false, itemId: "m3", now: dec,
    })).toBe(ledger);
  });
});
