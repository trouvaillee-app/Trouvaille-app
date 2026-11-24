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

let configured = false;
let queue = Promise.resolve<unknown>(undefined);

async function verifyOwner(ownerId: string) {
  const { data, error } = await getSupabaseClient()!.auth.getSession();
  if (error || data.session?.user.id !== ownerId) throw new Error("Sign in to your Trouvaille account again.");
}

// RevenueCat has a single native identity. Serialize account switches and purchase operations.
function forAccount<T>(ownerId: string, operation: () => Promise<T>): Promise<T> {
  const task = queue.catch(() => undefined).then(async () => {
    if (!isStoreConfigured || !apiKey) throw new Error("App Store purchases are unavailable in this build.");
    await verifyOwner(ownerId);
    if (!configured) {
      await Purchases.configure({ apiKey, appUserID: ownerId });
      configured = true;
    }
    if ((await Purchases.getAppUserID()).appUserID !== ownerId) await Purchases.logIn({ appUserID: ownerId });
    await verifyOwner(ownerId);
    const result = await operation();
    await verifyOwner(ownerId);
    if ((await Purchases.getAppUserID()).appUserID !== ownerId) throw new Error("The store account changed.");
    return result;
  });
  queue = task;
  return task;
}

export async function getProStatus(ownerId: string) {
  return forAccount(ownerId, async () => hasProEntitlement((await Purchases.getCustomerInfo()).customerInfo));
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
  return forAccount(ownerId, async () => hasProEntitlement((await Purchases.purchasePackage({ aPackage: item })).customerInfo));
}

export async function restorePro(ownerId: string) {
  return forAccount(ownerId, async () => hasProEntitlement((await Purchases.restorePurchases()).customerInfo));
}
