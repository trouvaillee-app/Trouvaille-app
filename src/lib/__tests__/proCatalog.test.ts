import { describe, expect, it } from "vitest";
import {
  computeAnnualSavingsPercent,
  FREE_PHOTO_MAX_EDGE,
  type ProPaywallContext,
  type ProPaywallSource,
} from "../proCatalog";

describe("Trouvaille Pro quota-metered catalog helpers", () => {
  it("keeps FREE_PHOTO_MAX_EDGE = 4032 and supports all quota-metered paywall sources", () => {
    expect(FREE_PHOTO_MAX_EDGE).toBe(4032);
    const sources: ProPaywallSource[] = [
      "guest-daily-quota",
      "export-quota",
      "compose-quota",
      "custom-lut-quota",
      "pro-capture-quota",
      "highres",
      "onboarding",
      "profile",
    ];
    const contexts: ProPaywallContext[] = sources.map((source) => ({ source }));
    expect(contexts.map((c) => c.source)).toEqual(sources);
  });

  it("computes annual savings percent for valid inputs and returns null for edge cases", () => {
    expect(computeAnnualSavingsPercent(3.99, 19.99)).toBe(58);
    expect(computeAnnualSavingsPercent(4.99, 29.99)).toBe(50);
    expect(computeAnnualSavingsPercent(undefined, 19.99)).toBeNull();
    expect(computeAnnualSavingsPercent(3.99, undefined)).toBeNull();
    expect(computeAnnualSavingsPercent(0, 19.99)).toBeNull();
    expect(computeAnnualSavingsPercent(3.99, -5)).toBeNull();
    expect(computeAnnualSavingsPercent(Number.NaN, 19.99)).toBeNull();
    expect(computeAnnualSavingsPercent(Number.POSITIVE_INFINITY, 19.99)).toBeNull();
    expect(computeAnnualSavingsPercent(2, 24)).toBeNull(); // 0% savings
    expect(computeAnnualSavingsPercent(10, 1)).toBeNull(); // 99% >= 95
  });
});
