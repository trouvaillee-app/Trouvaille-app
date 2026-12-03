import { describe, expect, it } from "vitest";
import * as proCatalog from "../proCatalog";
import type { ProPaywallContext, ProPaywallSource } from "../proCatalog";

describe("Trouvaille Pro catalog surface (Growth-First Option B + Quota)", () => {
  it("exports FREE_PHOTO_MAX_EDGE = 4032 and removes all catalog preset locks", () => {
    expect(proCatalog.FREE_PHOTO_MAX_EDGE).toBe(4032);
    expect(Object.keys(proCatalog)).toEqual(["FREE_PHOTO_MAX_EDGE"]);
  });

  it("supports quota, highres, and profile paywall contexts", () => {
    const sources: ProPaywallSource[] = ["guest-daily-quota", "export-quota", "highres", "profile"];
    const contexts: ProPaywallContext[] = sources.map((source) => ({
      source,
      remaining: 0,
      limit: 3,
    }));
    expect(contexts.map((c) => c.source)).toEqual(sources);
  });
});
