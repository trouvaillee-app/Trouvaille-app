import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_MONETIZATION_POLICY, getMonetizationPolicy, type MonetizationPolicy } from "../supabase";
import {
  applyFoundingEligibility,
  createEmptyLedger,
  evaluateComposeAccess,
  evaluateCustomLutAccess,
  evaluateExportAccess,
  evaluateProCaptureAccess,
  loadExportQuotaLedger,
  recordComposeExport,
  recordCustomLutImport,
  recordProCapture,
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

const OPEN_POLICY: MonetizationPolicy = {
  ...DEFAULT_MONETIZATION_POLICY,
  mode: "open",
  exportQuotaEnabled: false,
};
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

  it("defaults to metered zero-badge policy and parses remote overrides with clamping", () => {
    expect(DEFAULT_MONETIZATION_POLICY).toEqual({
      mode: "metered",
      exportQuotaEnabled: true,
      guestDailyFreeExports: 3,
      initialFreeExports: 8,
      monthlyFreeExports: 5,
      foundingFreeExports: 20,
      foundingMaxBuild: 45,
      composeInitialFree: 3,
      composeMonthlyFree: 2,
      customLutFreeLimit: 1,
      proCaptureFreeLimit: 3,
    });
    expect(getMonetizationPolicy(null)).toEqual(DEFAULT_MONETIZATION_POLICY);
    expect(getMonetizationPolicy({
      monetization_policy: { key: "monetization_policy", value: "invalid", updatedAt: "2026-12-03T00:00:00Z" },
    })).toEqual(DEFAULT_MONETIZATION_POLICY);

    // snake_case remote overrides with clamping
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
          compose_initial_free: 150,
          compose_monthly_free: -2,
          custom_lut_free_limit: 99,
          pro_capture_free_limit: 12,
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
      composeInitialFree: 100,
      composeMonthlyFree: 0,
      customLutFreeLimit: 50,
      proCaptureFreeLimit: 12,
    });

    // camelCase overrides
    expect(getMonetizationPolicy({
      monetization_policy: {
        key: "monetization_policy",
        value: {
          exportQuotaEnabled: false,
          composeInitialFree: 4,
          composeMonthlyFree: 3,
          customLutFreeLimit: 2,
          proCaptureFreeLimit: 5,
        },
        updatedAt: "2026-12-03T00:00:00Z",
      },
    })).toMatchObject({
      mode: "open",
      exportQuotaEnabled: false,
      composeInitialFree: 4,
      composeMonthlyFree: 3,
      customLutFreeLimit: 2,
      proCaptureFreeLimit: 5,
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

  it("loads malformed storage defensively and caps stored ID arrays at 500 entries on save", async () => {
    keychainMocks.readQuotaKeychain.mockResolvedValueOnce("{broken-json");
    const day = new Date(2026, 11, 3, 10, 0, 0);
    const loaded = await loadExportQuotaLedger(day);
    expect(loaded.guestDayKey).toBe("2026-12-03");
    expect(loaded.monthKey).toBe("2026-12");
    expect(loaded.isFounding).toBe(false);

    const manyIds = Array.from({ length: 525 }, (_, i) => `item-${i}`);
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
    expect(saved.guestDailyIds).toHaveLength(500);
    expect(saved.guestDailyIds[0]).toBe("item-25");
    expect(saved.initialIds).toHaveLength(500);
    expect(saved.monthlyIds).toHaveLength(500);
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

  it("enforces Stage 2 Model 4 (8 initial -> 5/month) with 0-cost re-exports, monthly reset, and Pro bypass", () => {
    const dec = new Date(2026, 11, 3, 12, 0, 0);
    const jan = new Date(2027, 0, 2, 12, 0, 0);
    let ledger = createEmptyLedger(dec);

    // Exhaust 8 initial prints
    for (let i = 1; i <= 7; i++) {
      ledger = recordUniqueExport({ ledger, policy: METERED_POLICY, hasPro: false, isSignedIn: true, itemId: `init-${i}`, now: dec });
    }
    expect(evaluateExportAccess({
      ledger, policy: METERED_POLICY, hasPro: false, isSignedIn: true, itemId: "init-8", now: dec,
    })).toMatchObject({
      allowed: true, remaining: 1, limit: 8, isLastFree: true, cycle: "initial", pillText: "1 free print left",
    });
    ledger = recordUniqueExport({ ledger, policy: METERED_POLICY, hasPro: false, isSignedIn: true, itemId: "init-8", now: dec });

    // Enters monthly cycle (5/month)
    expect(evaluateExportAccess({
      ledger, policy: METERED_POLICY, hasPro: false, isSignedIn: true, itemId: "m1", now: dec,
    })).toMatchObject({
      allowed: true, remaining: 5, limit: 5, cycle: "monthly", pillText: "5 of 5 prints this month",
    });
    for (let i = 1; i <= 4; i++) {
      ledger = recordUniqueExport({ ledger, policy: METERED_POLICY, hasPro: false, isSignedIn: true, itemId: `m${i}`, now: dec });
    }
    expect(evaluateExportAccess({
      ledger, policy: METERED_POLICY, hasPro: false, isSignedIn: true, itemId: "m5", now: dec,
    })).toMatchObject({
      allowed: true, remaining: 1, limit: 5, isLastFree: true, cycle: "monthly", pillText: "1 free print left this month",
    });
    ledger = recordUniqueExport({ ledger, policy: METERED_POLICY, hasPro: false, isSignedIn: true, itemId: "m5", now: dec });

    // 6th unique monthly print blocked -> export-quota paywall
    expect(evaluateExportAccess({
      ledger, policy: METERED_POLICY, hasPro: false, isSignedIn: true, itemId: "m6", now: dec,
    })).toMatchObject({
      allowed: false, remaining: 0, limit: 5, cycle: "monthly", paywallSource: "export-quota", pillText: "0 prints left this month",
    });

    // Re-exporting prior initial or monthly item stays allowed at 0 cost
    expect(evaluateExportAccess({
      ledger, policy: METERED_POLICY, hasPro: false, isSignedIn: true, itemId: "init-1", now: dec,
    })).toMatchObject({ allowed: true, alreadyExported: true, paywallSource: null });
    expect(evaluateExportAccess({
      ledger, policy: METERED_POLICY, hasPro: false, isSignedIn: true, itemId: "m1", now: dec,
    })).toMatchObject({ allowed: true, alreadyExported: true, paywallSource: null });

    // Next month resets monthly cycle to 5/5 while keeping initial exhausted
    expect(evaluateExportAccess({
      ledger, policy: METERED_POLICY, hasPro: false, isSignedIn: true, itemId: "m6", now: jan,
    })).toMatchObject({
      allowed: true, remaining: 5, limit: 5, cycle: "monthly", pillText: "5 of 5 prints this month",
    });

    // Pro bypasses everything cleanly with no pill and no ledger mutation
    expect(evaluateExportAccess({
      ledger, policy: METERED_POLICY, hasPro: true, isSignedIn: false, itemId: "m6", now: dec,
    })).toEqual({
      allowed: true, alreadyExported: false, showPill: false, remaining: null, limit: null,
      isLastFree: false, cycle: "pro", paywallSource: null, pillText: null,
    });
    expect(recordUniqueExport({
      ledger, policy: METERED_POLICY, hasPro: true, isSignedIn: false, itemId: "m6", now: dec,
    })).toBe(ledger);
  });

  it("migrates legacy Keychain ledger JSON cleanly with default compose/LUT/pro-capture fields", async () => {
    const legacy = {
      firstSeenAt: 1700000000000,
      isFounding: true,
      guestDayKey: "2026-12-03",
      guestDailyIds: ["g1"],
      initialIds: ["i1", "i2"],
      monthKey: "2026-12",
      monthlyIds: [],
    };
    keychainMocks.readQuotaKeychain.mockResolvedValueOnce(JSON.stringify(legacy));
    const day = new Date(2026, 11, 3, 10, 0, 0);
    const loaded = await loadExportQuotaLedger(day);
    expect(loaded).toEqual({
      ...legacy,
      composeInitialIds: [],
      composeMonthKey: "2026-12",
      composeMonthlyIds: [],
      customLutCount: 0,
      proCaptureCount: 0,
    });

    // Negative / invalid counts clamp to 0
    keychainMocks.readQuotaKeychain.mockResolvedValueOnce(JSON.stringify({
      ...legacy,
      customLutCount: -4,
      proCaptureCount: "NaN",
    }));
    const clamped = await loadExportQuotaLedger(day);
    expect(clamped.customLutCount).toBe(0);
    expect(clamped.proCaptureCount).toBe(0);
  });

  it("enforces Compose editorial print quotas (3 starter + 2/month) with 0-cost re-export, monthly reset, and Pro/open bypass", () => {
    const dec = new Date(2026, 11, 3, 12, 0, 0);
    const jan = new Date(2027, 0, 5, 12, 0, 0);
    let ledger = createEmptyLedger(dec);

    expect(evaluateComposeAccess({
      ledger, policy: METERED_POLICY, hasPro: false, itemId: "c1", now: dec,
    })).toMatchObject({
      allowed: true, remaining: 3, limit: 3, cycle: "initial", paywallSource: null,
      pillText: "3 of 3 free editorial prints",
    });

    ledger = recordComposeExport({ ledger, policy: METERED_POLICY, hasPro: false, itemId: "c1", now: dec });
    ledger = recordComposeExport({ ledger, policy: METERED_POLICY, hasPro: false, itemId: "c1", now: dec }); // dedupe
    ledger = recordComposeExport({ ledger, policy: METERED_POLICY, hasPro: false, itemId: "c2", now: dec });
    expect(ledger.composeInitialIds).toEqual(["c1", "c2"]);

    expect(evaluateComposeAccess({
      ledger, policy: METERED_POLICY, hasPro: false, itemId: "c3", now: dec,
    })).toMatchObject({
      allowed: true, remaining: 1, limit: 3, isLastFree: true, cycle: "initial",
      pillText: "1 free editorial print left",
    });
    ledger = recordComposeExport({ ledger, policy: METERED_POLICY, hasPro: false, itemId: "c3", now: dec });

    // Monthly phase (2/month)
    expect(evaluateComposeAccess({
      ledger, policy: METERED_POLICY, hasPro: false, itemId: "cm1", now: dec,
    })).toMatchObject({
      allowed: true, remaining: 2, limit: 2, cycle: "monthly",
      pillText: "2 of 2 editorial prints this month",
    });
    ledger = recordComposeExport({ ledger, policy: METERED_POLICY, hasPro: false, itemId: "cm1", now: dec });
    ledger = recordComposeExport({ ledger, policy: METERED_POLICY, hasPro: false, itemId: "cm2", now: dec });

    // Depleted -> compose-quota
    expect(evaluateComposeAccess({
      ledger, policy: METERED_POLICY, hasPro: false, itemId: "cm3", now: dec,
    })).toMatchObject({
      allowed: false, remaining: 0, limit: 2, cycle: "monthly",
      paywallSource: "compose-quota", pillText: "0 editorial prints left this month",
    });

    // Re-exporting prior initial or monthly item stays free
    expect(evaluateComposeAccess({
      ledger, policy: METERED_POLICY, hasPro: false, itemId: "c1", now: dec,
    })).toMatchObject({ allowed: true, alreadyExported: true, paywallSource: null });
    expect(evaluateComposeAccess({
      ledger, policy: METERED_POLICY, hasPro: false, itemId: "cm1", now: dec,
    })).toMatchObject({ allowed: true, alreadyExported: true, paywallSource: null });

    // Next month resets monthly allowance
    expect(evaluateComposeAccess({
      ledger, policy: METERED_POLICY, hasPro: false, itemId: "cm3", now: jan,
    })).toMatchObject({
      allowed: true, remaining: 2, limit: 2, cycle: "monthly",
      pillText: "2 of 2 editorial prints this month",
    });

    // Pro & open bypass
    expect(evaluateComposeAccess({
      ledger, policy: METERED_POLICY, hasPro: true, itemId: "cm3", now: dec,
    })).toMatchObject({ allowed: true, showPill: false, cycle: "pro", paywallSource: null });
    expect(evaluateComposeAccess({
      ledger, policy: OPEN_POLICY, hasPro: false, itemId: "cm3", now: dec,
    })).toMatchObject({ allowed: true, showPill: false, cycle: "open", paywallSource: null });
    expect(recordComposeExport({
      ledger, policy: METERED_POLICY, hasPro: true, itemId: "cm3", now: dec,
    })).toBe(ledger);
  });

  it("enforces Custom LUT (1 free) and Pro Capture (3 free) feature quotas with Pro/open bypass", () => {
    let ledger = createEmptyLedger(new Date(2026, 11, 3));

    // Custom LUT: 1 free then custom-lut-quota
    expect(evaluateCustomLutAccess({ ledger, policy: METERED_POLICY, hasPro: false })).toEqual({
      allowed: true, remaining: 1, limit: 1, paywallSource: null,
    });
    ledger = recordCustomLutImport({ ledger, policy: METERED_POLICY, hasPro: false });
    expect(ledger.customLutCount).toBe(1);
    expect(evaluateCustomLutAccess({ ledger, policy: METERED_POLICY, hasPro: false })).toEqual({
      allowed: false, remaining: 0, limit: 1, paywallSource: "custom-lut-quota",
    });
    expect(evaluateCustomLutAccess({ ledger, policy: METERED_POLICY, hasPro: true })).toEqual({
      allowed: true, remaining: null, limit: null, paywallSource: null,
    });
    expect(evaluateCustomLutAccess({ ledger, policy: OPEN_POLICY, hasPro: false })).toEqual({
      allowed: true, remaining: null, limit: null, paywallSource: null,
    });
    expect(recordCustomLutImport({ ledger, policy: METERED_POLICY, hasPro: true })).toBe(ledger);

    // Pro Capture: 3 free then pro-capture-quota
    expect(evaluateProCaptureAccess({ ledger, policy: METERED_POLICY, hasPro: false })).toEqual({
      allowed: true, remaining: 3, limit: 3, paywallSource: null,
    });
    ledger = recordProCapture({ ledger, policy: METERED_POLICY, hasPro: false });
    ledger = recordProCapture({ ledger, policy: METERED_POLICY, hasPro: false });
    expect(evaluateProCaptureAccess({ ledger, policy: METERED_POLICY, hasPro: false })).toEqual({
      allowed: true, remaining: 1, limit: 3, paywallSource: null,
    });
    ledger = recordProCapture({ ledger, policy: METERED_POLICY, hasPro: false });
    expect(ledger.proCaptureCount).toBe(3);
    expect(evaluateProCaptureAccess({ ledger, policy: METERED_POLICY, hasPro: false })).toEqual({
      allowed: false, remaining: 0, limit: 3, paywallSource: "pro-capture-quota",
    });
    expect(evaluateProCaptureAccess({ ledger, policy: METERED_POLICY, hasPro: true })).toEqual({
      allowed: true, remaining: null, limit: null, paywallSource: null,
    });
    expect(evaluateProCaptureAccess({ ledger, policy: OPEN_POLICY, hasPro: false })).toEqual({
      allowed: true, remaining: null, limit: null, paywallSource: null,
    });
    expect(recordProCapture({ ledger, policy: METERED_POLICY, hasPro: true })).toBe(ledger);
  });
});
