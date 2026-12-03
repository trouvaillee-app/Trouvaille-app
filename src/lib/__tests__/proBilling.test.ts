import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CustomerInfo, PurchasesPackage } from "@revenuecat/purchases-capacitor";

const mocks = vi.hoisted(() => ({
  getPlatform: vi.fn(() => "ios"),
  getSupabaseClient: vi.fn(),
  configure: vi.fn(),
  getAppUserID: vi.fn(),
  logIn: vi.fn(),
  logOut: vi.fn(),
  getOfferings: vi.fn(),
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
    logOut: mocks.logOut,
    getOfferings: mocks.getOfferings,
    getCustomerInfo: mocks.getCustomerInfo,
    purchasePackage: mocks.purchasePackage,
    restorePurchases: mocks.restorePurchases,
  },
}));

vi.mock("../supabase", () => ({
  getSupabaseClient: mocks.getSupabaseClient,
}));

const customerInfo = (active: object, originalApplicationVersion: string | null = null) =>
  ({ entitlements: { active }, originalApplicationVersion }) as unknown as CustomerInfo;
const activeProInfo = (
  expirationDateMillis: number | null = null,
  originalApplicationVersion: string | null = "37",
) =>
  customerInfo({
    trouvaille_pro: {
      isActive: true,
      productIdentifier: "trouvaille_pro_yearly",
      expirationDateMillis,
    },
  }, originalApplicationVersion);
const inactiveProInfo = (originalApplicationVersion: string | null = null) =>
  customerInfo({}, originalApplicationVersion);

function makeSessionClient(getSession: ReturnType<typeof vi.fn>) {
  return { auth: { getSession } };
}

function makePkg(overrides: Partial<PurchasesPackage["product"]> = {}): PurchasesPackage {
  return {
    identifier: "$rc_annual",
    packageType: "ANNUAL",
    product: {
      identifier: "trouvaille_pro_yearly",
      price: 19.99,
      priceString: "$19.99",
      currencyCode: "USD",
      introPrice: null,
      ...overrides,
    },
  } as unknown as PurchasesPackage;
}

async function loadBilling() {
  vi.resetModules();
  vi.stubEnv("VITE_REVENUECAT_IOS_API_KEY", "appl_test_key_123");
  return import("../proBilling");
}

describe("Trouvaille Pro entitlement & billing", () => {
  beforeEach(() => {
    localStorage.clear();
    mocks.getPlatform.mockReturnValue("ios");
    mocks.configure.mockResolvedValue(undefined);
    mocks.getAppUserID.mockResolvedValue({ appUserID: "owner-a" });
    mocks.logIn.mockResolvedValue({ customerInfo: activeProInfo(), created: false });
    mocks.logOut.mockResolvedValue({ customerInfo: inactiveProInfo() });
    mocks.getOfferings.mockResolvedValue({
      current: {
        availablePackages: [
          makePkg({ identifier: "trouvaille_pro_yearly", price: 19.99, priceString: "$19.99" }),
          makePkg({ identifier: "trouvaille_pro_monthly", price: 2.99, priceString: "$2.99" }),
          makePkg({ identifier: "trouvaille_pro_lifetime", price: 49.99, priceString: "$49.99" }),
          makePkg({ identifier: "unrelated_product", price: 9.99, priceString: "$9.99" }),
        ],
      },
    });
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

  it("supports anonymous guest offerings, purchase, restore, and offline grace without Supabase login", async () => {
    mocks.getSupabaseClient.mockReturnValue(null);
    mocks.getAppUserID.mockResolvedValue({ appUserID: "$RCAnonymousID:guest-1" });
    const billing = await loadBilling();

    const packages = await billing.getProPackages(null);
    expect(packages.map((p) => p.product.identifier)).toEqual([
      "trouvaille_pro_yearly",
      "trouvaille_pro_monthly",
      "trouvaille_pro_lifetime",
    ]);
    expect(mocks.configure).toHaveBeenCalledWith({ apiKey: "appl_test_key_123" });
    expect(mocks.getSupabaseClient).not.toHaveBeenCalled();

    await expect(billing.purchasePro(null, packages[0])).resolves.toBe(true);
    expect(localStorage.getItem("trouvaille_pro_offline_grace_v1")).toContain(billing.ANONYMOUS_BILLING_OWNER);

    // Offline status check retains Pro for anonymous buyer
    mocks.getCustomerInfo.mockRejectedValueOnce(new Error("Offline"));
    await expect(billing.getProStatus(null)).resolves.toBe(true);

    // Anonymous restore works without Supabase login
    mocks.restorePurchases.mockResolvedValueOnce({ customerInfo: activeProInfo() });
    await expect(billing.restorePro(null)).resolves.toBe(true);
    expect(mocks.getSupabaseClient).not.toHaveBeenCalled();
  });

  it("transfers guest identity via logIn on sign-in and logs out cleanly back to anonymous on sign-out", async () => {
    let rcUserId = "$RCAnonymousID:guest-1";
    mocks.getAppUserID.mockImplementation(async () => ({ appUserID: rcUserId }));
    mocks.logIn.mockImplementation(async ({ appUserID }: { appUserID: string }) => {
      rcUserId = appUserID;
      return { customerInfo: activeProInfo(), created: false };
    });
    mocks.logOut.mockImplementation(async () => {
      rcUserId = "$RCAnonymousID:guest-2";
      return { customerInfo: inactiveProInfo() };
    });
    const getSession = vi.fn().mockResolvedValue({ data: { session: { user: { id: "owner-a" } } }, error: null });
    mocks.getSupabaseClient.mockReturnValue(makeSessionClient(getSession));
    const billing = await loadBilling();

    // 1. Guest starts anonymous & buys Pro
    await expect(billing.purchasePro(null, makePkg())).resolves.toBe(true);
    expect(mocks.configure).toHaveBeenCalledWith({ apiKey: "appl_test_key_123" });

    // 2. Guest signs in as owner-a -> Purchases.logIn transfers StoreKit entitlement
    await expect(billing.getProStatus("owner-a")).resolves.toBe(true);
    expect(mocks.logIn).toHaveBeenCalledWith({ appUserID: "owner-a" });

    // 3. owner-a signs out -> Purchases.logOut returns cleanly to anonymous identity
    mocks.getCustomerInfo.mockResolvedValueOnce({ customerInfo: inactiveProInfo() });
    await expect(billing.getProStatus(null)).resolves.toBe(false);
    expect(mocks.logOut).toHaveBeenCalledOnce();
  });

  it("retains Pro offline for a previously verified signed-in owner and refreshes when back online", async () => {
    const getSession = vi.fn().mockResolvedValue({ data: { session: { user: { id: "owner-a" } } }, error: null });
    mocks.getSupabaseClient.mockReturnValue(makeSessionClient(getSession));
    const billing = await loadBilling();

    await expect(billing.getProStatus("owner-a")).resolves.toBe(true);

    getSession.mockResolvedValue({
      data: { session: null },
      error: Object.assign(new Error("Failed to fetch"), { name: "AuthRetryableFetchError", status: 0 }),
    });
    mocks.getCustomerInfo.mockRejectedValueOnce(new Error("Offline"));
    await expect(billing.getProStatus("owner-a")).resolves.toBe(true);

    getSession.mockResolvedValue({ data: { session: { user: { id: "owner-a" } } }, error: null });
    mocks.getCustomerInfo.mockResolvedValueOnce({ customerInfo: inactiveProInfo() });
    await expect(billing.getProStatus("owner-a")).resolves.toBe(false);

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
    await expect(billing.getProStatus("owner-b")).rejects.toThrow("Sign in to your Trouvaille account again.");

    getSession.mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(billing.getProStatus("owner-b")).rejects.toThrow("Sign in to your Trouvaille account again.");

    getSession.mockResolvedValue({ data: { session: { user: { id: "owner-b" } } }, error: null });
    await expect(billing.getProStatus("owner-a")).rejects.toThrow("Sign in to your Trouvaille account again.");
  });

  it("rejects cleanly for a signed-in owner when Supabase client is missing", async () => {
    mocks.getSupabaseClient.mockReturnValue(null);
    const billing = await loadBilling();

    await expect(billing.getProStatus("owner-a")).rejects.toThrow("Sign in to your Trouvaille account again.");
    expect(mocks.configure).not.toHaveBeenCalled();
  });

  it("rejects signed-out and definitive 4xx auth errors for a signed-in owner even with cached grace", async () => {
    const getSession = vi.fn().mockResolvedValue({ data: { session: { user: { id: "owner-a" } } }, error: null });
    mocks.getSupabaseClient.mockReturnValue(makeSessionClient(getSession));
    const billing = await loadBilling();

    await expect(billing.getProStatus("owner-a")).resolves.toBe(true);

    getSession.mockResolvedValueOnce({ data: { session: null }, error: null });
    await expect(billing.getProStatus("owner-a")).rejects.toThrow("Sign in to your Trouvaille account again.");

    await expect(billing.getProStatus("owner-a")).resolves.toBe(true);
    getSession.mockResolvedValueOnce({
      data: { session: null },
      error: Object.assign(new Error("Invalid Refresh Token"), { name: "AuthApiError", status: 400 }),
    });
    await expect(billing.getProStatus("owner-a")).rejects.toThrow("Sign in to your Trouvaille account again.");
  });

  it("expires offline grace after subscription expiration", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T00:00:00Z"));
    const exp = Date.parse("2026-12-03T00:00:00Z");
    const getSession = vi.fn().mockResolvedValue({ data: { session: { user: { id: "owner-a" } } }, error: null });
    mocks.getSupabaseClient.mockReturnValue(makeSessionClient(getSession));
    mocks.getCustomerInfo.mockResolvedValue({ customerInfo: activeProInfo(exp) });
    const billing = await loadBilling();

    await expect(billing.getProStatus("owner-a")).resolves.toBe(true);

    getSession.mockRejectedValue(new TypeError("Failed to fetch"));
    vi.setSystemTime(new Date("2026-12-02T12:00:00Z"));
    await expect(billing.getProStatus("owner-a")).resolves.toBe(true);

    vi.setSystemTime(new Date("2026-12-03T00:00:01Z"));
    await expect(billing.getProStatus("owner-a")).rejects.toThrow("Sign in to your Trouvaille account again.");
  });

  it("keeps signed-in purchasePro strictly online while caching grace after confirmed purchase", async () => {
    const getSession = vi.fn().mockResolvedValue({ data: { session: { user: { id: "owner-a" } } }, error: null });
    mocks.getSupabaseClient.mockReturnValue(makeSessionClient(getSession));
    const billing = await loadBilling();
    const pkg = makePkg();

    await expect(billing.purchasePro("owner-a", pkg)).resolves.toBe(true);

    getSession.mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(billing.getProStatus("owner-a")).resolves.toBe(true);
    await expect(billing.purchasePro("owner-a", pkg)).rejects.toThrow("Sign in to your Trouvaille account again.");
  });

  it("formats free trial intro offers and ignores paid or missing intro offers", async () => {
    const { formatIntroOffer } = await loadBilling();

    expect(formatIntroOffer(undefined)).toBeNull();
    expect(formatIntroOffer(makePkg({ introPrice: null }))).toBeNull();
    expect(formatIntroOffer(makePkg({
      introPrice: { price: 0.99, priceString: "$0.99", cycles: 1, period: "P1M", periodUnit: "MONTH", periodNumberOfUnits: 1 },
    }))).toBeNull();

    expect(formatIntroOffer(makePkg({
      introPrice: { price: 0, priceString: "$0.00", cycles: 1, period: "P7D", periodUnit: "DAY", periodNumberOfUnits: 7 },
    }))).toEqual({ badge: "7 DAYS FREE", detail: "7-day free trial" });

    expect(formatIntroOffer(makePkg({
      introPrice: { price: 0, priceString: "$0.00", cycles: 1, period: "P1W", periodUnit: "WEEK", periodNumberOfUnits: 1 },
    }))).toEqual({ badge: "7 DAYS FREE", detail: "7-day free trial" });

    expect(formatIntroOffer(makePkg({
      introPrice: { price: 0, priceString: "$0.00", cycles: 1, period: "P3D", periodUnit: "", periodNumberOfUnits: 0 },
    }))).toEqual({ badge: "3 DAYS FREE", detail: "3 days free trial" });

    expect(formatIntroOffer(makePkg({
      introPrice: { price: 0, priceString: "$0.00", cycles: 1, period: "P1M", periodUnit: "MONTH", periodNumberOfUnits: 1 },
    }))).toEqual({ badge: "1 MONTH FREE", detail: "1 month free trial" });
  });

  it("formats monthly equivalent pricing for yearly packages only", async () => {
    const { formatMonthlyEquivalent } = await loadBilling();

    const usd = formatMonthlyEquivalent(makePkg({ identifier: "trouvaille_pro_yearly", price: 19.99, currencyCode: "USD" }));
    expect(usd).toMatch(/1\.67\/mo$/);

    const idr = formatMonthlyEquivalent(makePkg({ identifier: "trouvaille_pro_yearly", price: 249000, currencyCode: "IDR" }));
    expect(idr).toMatch(/20[.,]750\/mo$/);

    const jpy = formatMonthlyEquivalent(makePkg({ identifier: "trouvaille_pro_yearly", price: 3000, currencyCode: "JPY" }));
    expect(jpy).toMatch(/250\/mo$/);

    expect(formatMonthlyEquivalent(makePkg({ identifier: "trouvaille_pro_monthly", price: 2.99, currencyCode: "USD" }))).toBeNull();
    expect(formatMonthlyEquivalent(makePkg({ identifier: "trouvaille_pro_lifetime", price: 49.99, currencyCode: "USD" }))).toBeNull();
    expect(formatMonthlyEquivalent(makePkg({ identifier: "trouvaille_pro_yearly", price: 0, currencyCode: "USD" }))).toBeNull();
    expect(formatMonthlyEquivalent(makePkg({ identifier: "trouvaille_pro_yearly", price: 19.99, currencyCode: "INVALID" }))).toBeNull();
    expect(formatMonthlyEquivalent(undefined)).toBeNull();
  });

  it("returns originalApplicationVersion from getProStatusInfo online and preserves it across offline grace", async () => {
    mocks.getSupabaseClient.mockReturnValue(null);
    mocks.getAppUserID.mockResolvedValue({ appUserID: "$RCAnonymousID:guest-1" });
    mocks.getCustomerInfo.mockResolvedValueOnce({ customerInfo: activeProInfo(null, "37") });
    const billing = await loadBilling();

    await expect(billing.getProStatusInfo(null)).resolves.toEqual({
      active: true,
      originalApplicationVersion: "37",
    });

    // Offline grace returns both active: true and cached originalApplicationVersion
    mocks.getCustomerInfo.mockRejectedValueOnce(new Error("Offline"));
    await expect(billing.getProStatusInfo(null)).resolves.toEqual({
      active: true,
      originalApplicationVersion: "37",
    });

    // Non-Pro v1.7 user still reports originalApplicationVersion cleanly
    mocks.getCustomerInfo.mockResolvedValueOnce({ customerInfo: inactiveProInfo("37") });
    await expect(billing.getProStatusInfo(null)).resolves.toEqual({
      active: false,
      originalApplicationVersion: "37",
    });
  });
});
