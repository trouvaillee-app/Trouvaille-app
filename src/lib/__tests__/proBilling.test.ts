import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CustomerInfo, PurchasesPackage } from "@revenuecat/purchases-capacitor";

const mocks = vi.hoisted(() => ({
  getPlatform: vi.fn(() => "ios"),
  getSupabaseClient: vi.fn(),
  configure: vi.fn(),
  getAppUserID: vi.fn(),
  logIn: vi.fn(),
  getCustomerInfo: vi.fn(),
  purchasePackage: vi.fn(),
  restorePurchases: vi.fn(),
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: { getPlatform: mocks.getPlatform },
}));

vi.mock("@revenuecat/purchases-capacitor", () => ({
  Purchases: {
    configure: mocks.configure,
    getAppUserID: mocks.getAppUserID,
    logIn: mocks.logIn,
    getCustomerInfo: mocks.getCustomerInfo,
    purchasePackage: mocks.purchasePackage,
    restorePurchases: mocks.restorePurchases,
  },
}));

vi.mock("../supabase", () => ({
  getSupabaseClient: mocks.getSupabaseClient,
}));

const customerInfo = (active: object) => ({ entitlements: { active } }) as CustomerInfo;
const activeProInfo = (expirationDateMillis: number | null = null) =>
  customerInfo({
    trouvaille_pro: {
      isActive: true,
      productIdentifier: "trouvaille_pro_yearly",
      expirationDateMillis,
    },
  });
const inactiveProInfo = () => customerInfo({});

function makeSessionClient(getSession: ReturnType<typeof vi.fn>) {
  return { auth: { getSession } };
}

async function loadBilling() {
  vi.resetModules();
  vi.stubEnv("VITE_REVENUECAT_IOS_API_KEY", "appl_test_key_123");
  return import("../proBilling");
}

describe("Trouvaille Pro entitlement", () => {
  beforeEach(() => {
    localStorage.clear();
    mocks.getPlatform.mockReturnValue("ios");
    mocks.configure.mockResolvedValue(undefined);
    mocks.getAppUserID.mockResolvedValue({ appUserID: "owner-a" });
    mocks.logIn.mockResolvedValue({ customerInfo: activeProInfo(), created: false });
    mocks.getCustomerInfo.mockResolvedValue({ customerInfo: activeProInfo() });
    mocks.purchasePackage.mockResolvedValue({ customerInfo: activeProInfo() });
    mocks.restorePurchases.mockResolvedValue({ customerInfo: activeProInfo() });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    localStorage.clear();
  });

  it("does not unlock features for unrelated or sandbox-only product IDs", async () => {
    const { hasProEntitlement } = await loadBilling();
    expect(hasProEntitlement(customerInfo({ rimba_pro: { isActive: true, productIdentifier: "rimba_pro_annual" } }))).toBe(false);
    expect(hasProEntitlement(customerInfo({ trouvaille_pro: { isActive: true, productIdentifier: "trouvaille_sandbox_monthly" } }))).toBe(false);
  });

  it("requires a matching active store product", async () => {
    const { hasProEntitlement } = await loadBilling();
    expect(hasProEntitlement(customerInfo({ trouvaille_pro: { isActive: true, productIdentifier: "trouvaille_pro_yearly" } }))).toBe(true);
    expect(hasProEntitlement(customerInfo({ trouvaille_pro: { isActive: false, productIdentifier: "trouvaille_pro_yearly" } }))).toBe(false);
  });

  it("retains Pro offline for a previously verified owner and refreshes when back online", async () => {
    const getSession = vi.fn().mockResolvedValue({ data: { session: { user: { id: "owner-a" } } }, error: null });
    mocks.getSupabaseClient.mockReturnValue(makeSessionClient(getSession));
    const billing = await loadBilling();

    // Online check verifies owner & caches grace entitlement.
    await expect(billing.getProStatus("owner-a")).resolves.toBe(true);

    // Offline: Supabase JWT refresh fails transiently AND RevenueCat is unreachable.
    getSession.mockResolvedValue({
      data: { session: null },
      error: Object.assign(new Error("Failed to fetch"), { name: "AuthRetryableFetchError", status: 0 }),
    });
    mocks.getCustomerInfo.mockRejectedValueOnce(new Error("Offline"));
    await expect(billing.getProStatus("owner-a")).resolves.toBe(true);

    // Back online with expired/canceled subscription: refreshes and clears grace.
    getSession.mockResolvedValue({ data: { session: { user: { id: "owner-a" } } }, error: null });
    mocks.getCustomerInfo.mockResolvedValueOnce({ customerInfo: inactiveProInfo() });
    await expect(billing.getProStatus("owner-a")).resolves.toBe(false);

    // Subsequent offline check must no longer grant Pro after online revocation.
    getSession.mockResolvedValue({
      data: { session: null },
      error: Object.assign(new Error("Service Unavailable"), { name: "AuthRetryableFetchError", status: 503 }),
    });
    await expect(billing.getProStatus("owner-a")).rejects.toThrow("Sign in to your Trouvaille account again.");
  });

  it("rejects wrong owner both online and offline even when another owner has cached grace", async () => {
    const getSession = vi.fn().mockResolvedValue({ data: { session: { user: { id: "owner-a" } } }, error: null });
    mocks.getSupabaseClient.mockReturnValue(makeSessionClient(getSession));
    const billing = await loadBilling();

    await expect(billing.getProStatus("owner-a")).resolves.toBe(true);

    // Wrong owner while online (active session belongs to owner-a).
    await expect(billing.getProStatus("owner-b")).rejects.toThrow("Sign in to your Trouvaille account again.");

    // Wrong owner while offline (Supabase transiently unreachable).
    getSession.mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(billing.getProStatus("owner-b")).rejects.toThrow("Sign in to your Trouvaille account again.");

    // Active session belongs to owner-b while asking for owner-a -> must reject and clear owner-a grace.
    getSession.mockResolvedValue({ data: { session: { user: { id: "owner-b" } } }, error: null });
    await expect(billing.getProStatus("owner-a")).rejects.toThrow("Sign in to your Trouvaille account again.");
  });

  it("rejects cleanly when Supabase client is missing", async () => {
    mocks.getSupabaseClient.mockReturnValue(null);
    const billing = await loadBilling();

    await expect(billing.getProStatus("owner-a")).rejects.toThrow("Sign in to your Trouvaille account again.");
    expect(mocks.configure).not.toHaveBeenCalled();
  });

  it("rejects signed-out and definitive 4xx auth errors even with cached grace", async () => {
    const getSession = vi.fn().mockResolvedValue({ data: { session: { user: { id: "owner-a" } } }, error: null });
    mocks.getSupabaseClient.mockReturnValue(makeSessionClient(getSession));
    const billing = await loadBilling();

    await expect(billing.getProStatus("owner-a")).resolves.toBe(true);

    // Explicit sign-out (no session, no error).
    getSession.mockResolvedValueOnce({ data: { session: null }, error: null });
    await expect(billing.getProStatus("owner-a")).rejects.toThrow("Sign in to your Trouvaille account again.");

    // Re-seed grace, then simulate revoked refresh token (HTTP 400).
    await expect(billing.getProStatus("owner-a")).resolves.toBe(true);
    getSession.mockResolvedValueOnce({
      data: { session: null },
      error: Object.assign(new Error("Invalid Refresh Token"), { name: "AuthApiError", status: 400 }),
    });
    await expect(billing.getProStatus("owner-a")).rejects.toThrow("Sign in to your Trouvaille account again.");
  });

  it("expires offline grace after the grace window or subscription expiration", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T00:00:00Z"));
    const exp = Date.parse("2026-12-03T00:00:00Z");
    const getSession = vi.fn().mockResolvedValue({ data: { session: { user: { id: "owner-a" } } }, error: null });
    mocks.getSupabaseClient.mockReturnValue(makeSessionClient(getSession));
    mocks.getCustomerInfo.mockResolvedValue({ customerInfo: activeProInfo(exp) });
    const billing = await loadBilling();

    await expect(billing.getProStatus("owner-a")).resolves.toBe(true);

    // Offline before expiration -> allowed.
    getSession.mockRejectedValue(new TypeError("Failed to fetch"));
    vi.setSystemTime(new Date("2026-12-02T12:00:00Z"));
    await expect(billing.getProStatus("owner-a")).resolves.toBe(true);

    // Offline after subscription expiration -> rejected.
    vi.setSystemTime(new Date("2026-12-03T00:00:01Z"));
    await expect(billing.getProStatus("owner-a")).rejects.toThrow("Sign in to your Trouvaille account again.");
  });

  it("keeps purchasePro strictly online while caching grace after a confirmed purchase", async () => {
    const getSession = vi.fn().mockResolvedValue({ data: { session: { user: { id: "owner-a" } } }, error: null });
    mocks.getSupabaseClient.mockReturnValue(makeSessionClient(getSession));
    const billing = await loadBilling();
    const pkg = { product: { identifier: "trouvaille_pro_yearly", priceString: "$19.99" } } as PurchasesPackage;

    await expect(billing.purchasePro("owner-a", pkg)).resolves.toBe(true);

    // Going offline immediately after purchase: getProStatus retains access, purchasePro rejects.
    getSession.mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(billing.getProStatus("owner-a")).resolves.toBe(true);
    await expect(billing.purchasePro("owner-a", pkg)).rejects.toThrow("Sign in to your Trouvaille account again.");
  });
});
