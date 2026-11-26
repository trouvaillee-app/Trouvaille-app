import { describe, expect, it } from "vitest";
import type { CustomerInfo } from "@revenuecat/purchases-capacitor";
import { hasProEntitlement } from "../proBilling";

const customerInfo = (active: object) => ({ entitlements: { active } }) as CustomerInfo;

describe("Trouvaille Pro entitlement", () => {
  it("does not unlock features for unrelated or sandbox-only product IDs", () => {
    expect(hasProEntitlement(customerInfo({ rimba_pro: { isActive: true, productIdentifier: "rimba_pro_annual" } }))).toBe(false);
    expect(hasProEntitlement(customerInfo({ trouvaille_pro: { isActive: true, productIdentifier: "trouvaille_sandbox_monthly" } }))).toBe(false);
  });

  it("requires a matching active store product", () => {
    expect(hasProEntitlement(customerInfo({ trouvaille_pro: { isActive: true, productIdentifier: "trouvaille_pro_yearly" } }))).toBe(true);
    expect(hasProEntitlement(customerInfo({ trouvaille_pro: { isActive: false, productIdentifier: "trouvaille_pro_yearly" } }))).toBe(false);
  });
});
