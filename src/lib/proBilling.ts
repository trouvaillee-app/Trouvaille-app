import { Capacitor } from "@capacitor/core";
import { Purchases, type CustomerInfo, type PurchasesPackage } from "@revenuecat/purchases-capacitor";
import { getSupabaseClient } from "./supabase";

export const PRO_ENTITLEMENT = "trouvaille_pro";
export const ANONYMOUS_BILLING_OWNER = "__anonymous__";
export const MANAGE_APP_STORE_SUBSCRIPTIONS_URL = "https://apps.apple.com/account/subscriptions";
export const PRO_PLANS = [
  { id: "trouvaille_pro_yearly", label: "Yearly", term: "Renews yearly" },
  { id: "trouvaille_pro_monthly", label: "Monthly", term: "Renews monthly" },
  { id: "trouvaille_pro_lifetime", label: "Lifetime", term: "One-time purchase" },
] as const;

export interface ProStatusInfo {
  active: boolean;
  originalApplicationVersion: string | null;
}

const apiKey = import.meta.env.VITE_REVENUECAT_IOS_API_KEY?.trim();
export const isStoreConfigured = Capacitor.getPlatform() === "ios" && Boolean(apiKey?.startsWith("appl_"));

export function hasProEntitlement(info: CustomerInfo): boolean {
  const pro = info.entitlements.active[PRO_ENTITLEMENT];
  return Boolean(pro?.isActive && PRO_PLANS.some((plan) => plan.id === pro.productIdentifier));
}

function parseIntroPeriod(period?: string): { unit: string; count: number } | null {
  if (typeof period !== "string") return null;
  const match = /^P(\d+)([DWMY])$/i.exec(period.trim());
  if (!match) return null;
  const count = Number(match[1]);
  if (!Number.isFinite(count) || count <= 0) return null;
  const unitMap: Record<string, string> = { D: "DAY", W: "WEEK", M: "MONTH", Y: "YEAR" };
  return { unit: unitMap[match[2].toUpperCase()], count };
}

export function formatIntroOffer(item?: PurchasesPackage): { badge: string; detail: string } | null {
  const intro = item?.product?.introPrice;
  if (!intro || intro.price !== 0) return null;

  let unit = typeof intro.periodUnit === "string" && intro.periodUnit.trim()
    ? intro.periodUnit.trim().toUpperCase()
    : "";
  let count = typeof intro.periodNumberOfUnits === "number" && Number.isFinite(intro.periodNumberOfUnits) && intro.periodNumberOfUnits > 0
    ? intro.periodNumberOfUnits
    : 0;

  if (!unit || !count) {
    const parsed = parseIntroPeriod(intro.period);
    if (!parsed) return null;
    unit = parsed.unit;
    count = parsed.count;
  }

  const cycles = typeof intro.cycles === "number" && Number.isFinite(intro.cycles) && intro.cycles > 1
    ? intro.cycles
    : 1;
  const total = count * cycles;

  if ((unit === "DAY" && total === 7) || (unit === "WEEK" && total === 1)) {
    return { badge: "7 DAYS FREE", detail: "7-day free trial" };
  }

  const plural = total > 1 ? "s" : "";
  return {
    badge: `${total} ${unit}${total > 1 ? "S" : ""} FREE`,
    detail: `${total} ${unit.toLowerCase()}${plural} free trial`,
  };
}

export function formatMonthlyEquivalent(item?: PurchasesPackage): string | null {
  if (!item || item.product?.identifier !== "trouvaille_pro_yearly") return null;
  const price = item.product.price;
  const currency = item.product.currencyCode?.trim().toUpperCase();
  if (typeof price !== "number" || !Number.isFinite(price) || price <= 0 || !currency) return null;
  try {
    const formatted = new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      maximumFractionDigits: currency === "IDR" || currency === "JPY" ? 0 : 2,
    }).format(price / 12);
    return `${formatted}/mo`;
  } catch {
    return null;
  }
}

const PRO_OFFLINE_GRACE_KEY = "trouvaille_pro_offline_grace_v1";
const PRO_ORIGINAL_APP_VERSION_KEY = "trouvaille_original_app_version_v1";
const PRO_OFFLINE_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

interface ProGraceRecord {
  verifiedAt: number;
  expiresAt: number | null;
  originalApplicationVersion?: string | null;
}

type ProGraceMap = Record<string, ProGraceRecord>;
type OwnerVerificationMode = "online" | "offline-grace";

let configured = false;
let queue = Promise.resolve<unknown>(undefined);

function graceKeyFor(ownerId: string | null): string {
  return ownerId ?? ANONYMOUS_BILLING_OWNER;
}

function isAnonymousRevenueCatId(appUserID: string): boolean {
  return appUserID.startsWith("$RCAnonymousID:");
}

function normalizeAppVersion(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readCachedOriginalAppVersion(): string | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return normalizeAppVersion(localStorage.getItem(PRO_ORIGINAL_APP_VERSION_KEY));
  } catch {
    return null;
  }
}

function writeCachedOriginalAppVersion(version: string | null): void {
  if (!version) return;
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(PRO_ORIGINAL_APP_VERSION_KEY, version);
  } catch {
    // Ignore storage quota or private-mode failures.
  }
}

function readProGraceMap(): ProGraceMap {
  try {
    if (typeof localStorage === "undefined") return {};
    const raw = localStorage.getItem(PRO_OFFLINE_GRACE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const result: ProGraceMap = {};
    for (const [ownerId, entry] of Object.entries(parsed as Record<string, unknown>)) {
      if (!entry || typeof entry !== "object") continue;
      const { verifiedAt, expiresAt, originalApplicationVersion } = entry as {
        verifiedAt?: unknown;
        expiresAt?: unknown;
        originalApplicationVersion?: unknown;
      };
      if (typeof verifiedAt !== "number" || !Number.isFinite(verifiedAt)) continue;
      const validExpiresAt = expiresAt === null
        ? null
        : (typeof expiresAt === "number" && Number.isFinite(expiresAt) ? expiresAt : null);
      result[ownerId] = {
        verifiedAt,
        expiresAt: validExpiresAt,
        originalApplicationVersion: normalizeAppVersion(originalApplicationVersion),
      };
    }
    return result;
  } catch {
    return {};
  }
}

function writeProGraceMap(map: ProGraceMap): void {
  try {
    if (typeof localStorage === "undefined") return;
    if (Object.keys(map).length === 0) {
      localStorage.removeItem(PRO_OFFLINE_GRACE_KEY);
    } else {
      localStorage.setItem(PRO_OFFLINE_GRACE_KEY, JSON.stringify(map));
    }
  } catch {
    // Ignore storage quota or private-mode failures.
  }
}

function extractExpirationMillis(info: CustomerInfo): number | null {
  const pro = info.entitlements.active[PRO_ENTITLEMENT];
  if (!pro) return null;
  if (typeof pro.expirationDateMillis === "number" && Number.isFinite(pro.expirationDateMillis)) {
    return pro.expirationDateMillis;
  }
  if (typeof pro.expirationDate === "string") {
    const parsed = Date.parse(pro.expirationDate);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function clearProGrace(ownerKey: string): void {
  const map = readProGraceMap();
  if (!(ownerKey in map)) return;
  delete map[ownerKey];
  writeProGraceMap(map);
}

function recordProGrace(ownerKey: string, active: boolean, info: CustomerInfo): string | null {
  const originalAppVersion = normalizeAppVersion(info.originalApplicationVersion) ?? readCachedOriginalAppVersion();
  if (originalAppVersion) writeCachedOriginalAppVersion(originalAppVersion);
  if (!active) {
    clearProGrace(ownerKey);
    return originalAppVersion;
  }
  const map = readProGraceMap();
  map[ownerKey] = {
    verifiedAt: Date.now(),
    expiresAt: extractExpirationMillis(info),
    originalApplicationVersion: originalAppVersion,
  };
  writeProGraceMap(map);
  return originalAppVersion;
}

function getValidProGrace(ownerKey: string, now = Date.now()): ProGraceRecord | null {
  const map = readProGraceMap();
  const entry = map[ownerKey];
  if (!entry) return null;
  const expiredGraceWindow = now - entry.verifiedAt > PRO_OFFLINE_GRACE_MS;
  const expiredSubscription = entry.expiresAt !== null && now >= entry.expiresAt;
  if (expiredGraceWindow || expiredSubscription) {
    delete map[ownerKey];
    writeProGraceMap(map);
    return null;
  }
  return entry;
}

function isTransientAuthError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { name?: string; status?: number; message?: string };
  if (candidate.name === "AuthRetryableFetchError") return true;
  if (typeof candidate.status === "number") {
    if (candidate.status === 0 || candidate.status >= 500) return true;
    if (candidate.status >= 400 && candidate.status < 500) return false;
  }
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  return /fetch|network|timeout|offline|abort|unreachable|econn|enotfound/i.test(candidate.message ?? "");
}

function isDefinitiveAuthError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { status?: number };
  return typeof candidate.status === "number" && candidate.status >= 400 && candidate.status < 500;
}

async function verifyOwner(ownerId: string | null, allowOfflineGrace = false): Promise<OwnerVerificationMode> {
  if (ownerId === null) return "online";

  const client = getSupabaseClient();
  if (!client) throw new Error("Sign in to your Trouvaille account again.");

  let sessionUserId: string | null = null;
  let authError: unknown = null;
  try {
    const { data, error } = await client.auth.getSession();
    sessionUserId = data.session?.user.id ?? null;
    authError = error;
  } catch (error) {
    authError = error;
  }

  if (!authError && sessionUserId === ownerId) return "online";

  if (sessionUserId && sessionUserId !== ownerId) {
    clearProGrace(ownerId);
    throw new Error("Sign in to your Trouvaille account again.");
  }

  if ((!authError && !sessionUserId) || isDefinitiveAuthError(authError)) {
    clearProGrace(ownerId);
    throw new Error("Sign in to your Trouvaille account again.");
  }

  if (allowOfflineGrace && isTransientAuthError(authError) && getValidProGrace(ownerId) !== null) {
    return "offline-grace";
  }

  throw new Error("Sign in to your Trouvaille account again.");
}

function enqueue<T>(work: () => Promise<T>): Promise<T> {
  const task = queue.catch(() => undefined).then(work);
  queue = task;
  return task;
}

async function ensureRevenueCatUser(ownerId: string | null): Promise<void> {
  if (ownerId === null) {
    if (!configured) {
      await Purchases.configure({ apiKey: apiKey! });
      configured = true;
    }
    const { appUserID } = await Purchases.getAppUserID();
    if (!isAnonymousRevenueCatId(appUserID)) {
      await Purchases.logOut().catch(() => undefined);
    }
    return;
  }

  if (!configured) {
    await Purchases.configure({ apiKey: apiKey!, appUserID: ownerId });
    configured = true;
  }
  if ((await Purchases.getAppUserID()).appUserID !== ownerId) {
    await Purchases.logIn({ appUserID: ownerId });
  }
}

async function assertRevenueCatUser(ownerId: string | null): Promise<void> {
  const { appUserID } = await Purchases.getAppUserID();
  if (ownerId === null) {
    if (!isAnonymousRevenueCatId(appUserID)) throw new Error("The store account changed.");
    return;
  }
  if (appUserID !== ownerId) throw new Error("The store account changed.");
}

// RevenueCat has a single native identity. Serialize account switches and purchase operations.
function forAccount<T>(ownerId: string | null, operation: () => Promise<T>): Promise<T> {
  return enqueue(async () => {
    if (!isStoreConfigured || !apiKey) throw new Error("App Store purchases are unavailable in this build.");
    await verifyOwner(ownerId, false);
    await ensureRevenueCatUser(ownerId);
    await verifyOwner(ownerId, false);
    const result = await operation();
    await verifyOwner(ownerId, false);
    await assertRevenueCatUser(ownerId);
    return result;
  });
}

export async function getProStatusInfo(ownerId: string | null): Promise<ProStatusInfo> {
  const graceKey = graceKeyFor(ownerId);
  return enqueue(async () => {
    if (!isStoreConfigured || !apiKey) throw new Error("App Store purchases are unavailable in this build.");
    const mode = await verifyOwner(ownerId, true);
    let customerInfo: CustomerInfo;
    try {
      await ensureRevenueCatUser(ownerId);
      customerInfo = (await Purchases.getCustomerInfo()).customerInfo;
    } catch (error) {
      await verifyOwner(ownerId, true);
      const grace = getValidProGrace(graceKey);
      if (grace) {
        return {
          active: true,
          originalApplicationVersion: grace.originalApplicationVersion ?? readCachedOriginalAppVersion(),
        };
      }
      throw error;
    }
    const postMode = await verifyOwner(ownerId, true);
    await assertRevenueCatUser(ownerId);
    const active = hasProEntitlement(customerInfo);
    const liveVersion = normalizeAppVersion(customerInfo.originalApplicationVersion);
    if (liveVersion) writeCachedOriginalAppVersion(liveVersion);
    const originalApplicationVersion = liveVersion ?? readCachedOriginalAppVersion();
    if (mode === "online" && postMode === "online") {
      recordProGrace(graceKey, active, customerInfo);
    } else if (!active) {
      clearProGrace(graceKey);
    }
    return { active, originalApplicationVersion };
  });
}

export async function getProStatus(ownerId: string | null): Promise<boolean> {
  return (await getProStatusInfo(ownerId)).active;
}

export async function getProPackages(ownerId: string | null): Promise<PurchasesPackage[]> {
  return forAccount(ownerId, async () => {
    const offerings = await Purchases.getOfferings();
    return (offerings.current?.availablePackages ?? []).filter((item) =>
      PRO_PLANS.some((plan) => plan.id === item.product.identifier) && Boolean(item.product.priceString),
    );
  });
}

export async function purchasePro(ownerId: string | null, item: PurchasesPackage): Promise<boolean> {
  if (!PRO_PLANS.some((plan) => plan.id === item.product.identifier)) throw new Error("This product is unavailable.");
  const { customerInfo } = await forAccount(ownerId, () => Purchases.purchasePackage({ aPackage: item }));
  const active = hasProEntitlement(customerInfo);
  recordProGrace(graceKeyFor(ownerId), active, customerInfo);
  return active;
}

export async function restorePro(ownerId: string | null): Promise<boolean> {
  const { customerInfo } = await forAccount(ownerId, () => Purchases.restorePurchases());
  const active = hasProEntitlement(customerInfo);
  recordProGrace(graceKeyFor(ownerId), active, customerInfo);
  return active;
}
