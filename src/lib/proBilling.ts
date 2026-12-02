import { Capacitor } from "@capacitor/core";
import { Purchases, type CustomerInfo, type PurchasesPackage } from "@revenuecat/purchases-capacitor";
import { getSupabaseClient } from "./supabase";

export const PRO_ENTITLEMENT = "trouvaille_pro";
export const MANAGE_APP_STORE_SUBSCRIPTIONS_URL = "https://apps.apple.com/account/subscriptions";
export const PRO_PLANS = [
  { id: "trouvaille_pro_monthly", label: "Monthly", term: "Renews monthly" },
  { id: "trouvaille_pro_yearly", label: "Yearly", term: "Renews yearly" },
  { id: "trouvaille_pro_lifetime", label: "Lifetime", term: "One-time purchase" },
] as const;

const apiKey = import.meta.env.VITE_REVENUECAT_IOS_API_KEY?.trim();
export const isStoreConfigured = Capacitor.getPlatform() === "ios" && Boolean(apiKey?.startsWith("appl_"));

export function hasProEntitlement(info: CustomerInfo): boolean {
  const pro = info.entitlements.active[PRO_ENTITLEMENT];
  return Boolean(pro?.isActive && PRO_PLANS.some((plan) => plan.id === pro.productIdentifier));
}

const PRO_OFFLINE_GRACE_KEY = "trouvaille_pro_offline_grace_v1";
const PRO_OFFLINE_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

interface ProGraceRecord {
  verifiedAt: number;
  expiresAt: number | null;
}

type ProGraceMap = Record<string, ProGraceRecord>;
type OwnerVerificationMode = "online" | "offline-grace";

let configured = false;
let queue = Promise.resolve<unknown>(undefined);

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
      const { verifiedAt, expiresAt } = entry as { verifiedAt?: unknown; expiresAt?: unknown };
      if (typeof verifiedAt !== "number" || !Number.isFinite(verifiedAt)) continue;
      const validExpiresAt = expiresAt === null
        ? null
        : (typeof expiresAt === "number" && Number.isFinite(expiresAt) ? expiresAt : null);
      result[ownerId] = { verifiedAt, expiresAt: validExpiresAt };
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

function clearProGrace(ownerId: string): void {
  const map = readProGraceMap();
  if (!(ownerId in map)) return;
  delete map[ownerId];
  writeProGraceMap(map);
}

function recordProGrace(ownerId: string, active: boolean, info: CustomerInfo): void {
  if (!active) {
    clearProGrace(ownerId);
    return;
  }
  const map = readProGraceMap();
  map[ownerId] = {
    verifiedAt: Date.now(),
    expiresAt: extractExpirationMillis(info),
  };
  writeProGraceMap(map);
}

function hasValidProGrace(ownerId: string, now = Date.now()): boolean {
  const map = readProGraceMap();
  const entry = map[ownerId];
  if (!entry) return false;
  const expiredGraceWindow = now - entry.verifiedAt > PRO_OFFLINE_GRACE_MS;
  const expiredSubscription = entry.expiresAt !== null && now >= entry.expiresAt;
  if (expiredGraceWindow || expiredSubscription) {
    delete map[ownerId];
    writeProGraceMap(map);
    return false;
  }
  return true;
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

async function verifyOwner(ownerId: string, allowOfflineGrace = false): Promise<OwnerVerificationMode> {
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

  if (allowOfflineGrace && isTransientAuthError(authError) && hasValidProGrace(ownerId)) {
    return "offline-grace";
  }

  throw new Error("Sign in to your Trouvaille account again.");
}

function enqueue<T>(work: () => Promise<T>): Promise<T> {
  const task = queue.catch(() => undefined).then(work);
  queue = task;
  return task;
}

async function ensureRevenueCatUser(ownerId: string): Promise<void> {
  if (!configured) {
    await Purchases.configure({ apiKey: apiKey!, appUserID: ownerId });
    configured = true;
  }
  if ((await Purchases.getAppUserID()).appUserID !== ownerId) {
    await Purchases.logIn({ appUserID: ownerId });
  }
}

// RevenueCat has a single native identity. Serialize account switches and purchase operations.
function forAccount<T>(ownerId: string, operation: () => Promise<T>): Promise<T> {
  return enqueue(async () => {
    if (!isStoreConfigured || !apiKey) throw new Error("App Store purchases are unavailable in this build.");
    await verifyOwner(ownerId, false);
    await ensureRevenueCatUser(ownerId);
    await verifyOwner(ownerId, false);
    const result = await operation();
    await verifyOwner(ownerId, false);
    if ((await Purchases.getAppUserID()).appUserID !== ownerId) throw new Error("The store account changed.");
    return result;
  });
}

export async function getProStatus(ownerId: string): Promise<boolean> {
  return enqueue(async () => {
    if (!isStoreConfigured || !apiKey) throw new Error("App Store purchases are unavailable in this build.");
    const mode = await verifyOwner(ownerId, true);
    let customerInfo: CustomerInfo;
    try {
      await ensureRevenueCatUser(ownerId);
      customerInfo = (await Purchases.getCustomerInfo()).customerInfo;
    } catch (error) {
      await verifyOwner(ownerId, true);
      if (hasValidProGrace(ownerId)) return true;
      throw error;
    }
    const postMode = await verifyOwner(ownerId, true);
    if ((await Purchases.getAppUserID()).appUserID !== ownerId) throw new Error("The store account changed.");
    const active = hasProEntitlement(customerInfo);
    if (mode === "online" && postMode === "online") {
      recordProGrace(ownerId, active, customerInfo);
    } else if (!active) {
      clearProGrace(ownerId);
    }
    return active;
  });
}

export async function getProPackages(ownerId: string) {
  return forAccount(ownerId, async () => {
    const offerings = await Purchases.getOfferings();
    return (offerings.current?.availablePackages ?? []).filter((item) =>
      PRO_PLANS.some((plan) => plan.id === item.product.identifier) && Boolean(item.product.priceString),
    );
  });
}

export async function purchasePro(ownerId: string, item: PurchasesPackage) {
  if (!PRO_PLANS.some((plan) => plan.id === item.product.identifier)) throw new Error("This product is unavailable.");
  const { customerInfo } = await forAccount(ownerId, () => Purchases.purchasePackage({ aPackage: item }));
  const active = hasProEntitlement(customerInfo);
  recordProGrace(ownerId, active, customerInfo);
  return active;
}

export async function restorePro(ownerId: string) {
  const { customerInfo } = await forAccount(ownerId, () => Purchases.restorePurchases());
  const active = hasProEntitlement(customerInfo);
  recordProGrace(ownerId, active, customerInfo);
  return active;
}
