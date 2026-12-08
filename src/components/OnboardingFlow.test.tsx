import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ANONYMOUS_BILLING_OWNER, getProPackages, purchasePro, restorePro } from "@/lib/proBilling";
import { requestNativeCameraPermission } from "@/lib/nativeCamera";
import { trackFunnelEvent } from "@/lib/supabase";
import {
  ONBOARDING_STORAGE_KEY,
  getStarterConfigForCraft,
  markOnboardingCompleted,
  shouldShowOnboarding,
} from "@/lib/onboarding";
import { OnboardingFlow } from "./OnboardingFlow";

const mockYearlyPkg = {
  product: {
    identifier: "trouvaille_pro_yearly",
    price: 19.99,
    currencyCode: "USD",
    priceString: "$19.99",
    introPrice: { price: 0, periodUnit: "DAY", periodNumberOfUnits: 7, cycles: 1 },
  },
};

const mockMonthlyPkg = {
  product: {
    identifier: "trouvaille_pro_monthly",
    price: 3.99,
    currencyCode: "USD",
    priceString: "$3.99",
  },
};

vi.mock("@/lib/proBilling", () => ({
  ANONYMOUS_BILLING_OWNER: "__anonymous__",
  isStoreConfigured: true,
  formatIntroOffer: (item?: { product?: { introPrice?: { price?: number } } }) =>
    item?.product?.introPrice?.price === 0 ? { badge: "7 DAYS FREE", detail: "7-day free trial" } : null,
  formatMonthlyEquivalent: (item?: { product?: { identifier?: string } }) =>
    item?.product?.identifier === "trouvaille_pro_yearly" ? "$1.67/mo" : null,
  getProPackages: vi.fn(),
  purchasePro: vi.fn(),
  restorePro: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  trackFunnelEvent: vi.fn(),
}));

vi.mock("@/lib/nativeCamera", () => ({
  requestNativeCameraPermission: vi.fn(),
}));

vi.mock("@/lib/haptics", () => ({
  triggerSelectionHaptic: vi.fn().mockResolvedValue(undefined),
}));

describe("onboarding eligibility & starter config", () => {
  function createMemoryStorage() {
    const map = new Map<string, string>();
    return {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => {
        map.set(key, value);
      },
    };
  }

  it("shows onboarding only for fresh free non-founding installs without stored completion", () => {
    const storage = createMemoryStorage();
    expect(
      shouldShowOnboarding({
        storage,
        hasExistingLocalRoll: false,
        isFounding: false,
        hasPro: false,
      }),
    ).toBe(true);

    expect(
      shouldShowOnboarding({
        storage,
        hasExistingLocalRoll: true,
        isFounding: false,
        hasPro: false,
      }),
    ).toBe(false);

    expect(
      shouldShowOnboarding({
        storage,
        hasExistingLocalRoll: false,
        isFounding: true,
        hasPro: false,
      }),
    ).toBe(false);

    expect(
      shouldShowOnboarding({
        storage,
        hasExistingLocalRoll: false,
        isFounding: false,
        hasPro: true,
      }),
    ).toBe(false);

    markOnboardingCompleted("editorial-prints", storage);
    expect(storage.getItem(ONBOARDING_STORAGE_KEY)).toBeTruthy();
    expect(
      shouldShowOnboarding({
        storage,
        hasExistingLocalRoll: false,
        isFounding: false,
        hasPro: false,
      }),
    ).toBe(false);
  });

  it("maps all three crafts to their expected starter stock and initial tab", () => {
    expect(getStarterConfigForCraft("film-35mm")).toEqual({
      stock: "portra-atelier",
      initialTab: "capture",
    });
    expect(getStarterConfigForCraft("dual-vlog")).toEqual({
      stock: "cine-2383",
      initialTab: "capture",
    });
    expect(getStarterConfigForCraft("editorial-prints")).toEqual({
      stock: "classic-neg-200",
      initialTab: "templates",
    });
  });
});

describe("OnboardingFlow 3-step editorial flow", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  const onComplete = vi.fn();
  const onProActivated = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.mocked(getProPackages).mockResolvedValue([mockYearlyPkg, mockMonthlyPkg] as never);
    vi.mocked(requestNativeCameraPermission).mockResolvedValue("granted");
    vi.mocked(purchasePro).mockResolvedValue(true);
    vi.mocked(restorePro).mockResolvedValue(false);
    host = document.createElement("div");
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  function button(label: string) {
    return [...host.querySelectorAll("button")].find((el) => el.textContent?.includes(label))!;
  }

  it("walks Step 1 -> Step 2 (Not now skips permission) -> Step 3 (Continue Free)", async () => {
    await act(async () =>
      root.render(
        <OnboardingFlow
          ownerId={null}
          privacyUrl="https://example.com/privacy"
          onComplete={onComplete}
          onProActivated={onProActivated}
        />,
      ),
    );

    expect(host.textContent).toContain("Shoot on film. Finish the piece.");
    const editorialCard = button("Editorial Prints");
    expect(editorialCard.getAttribute("role")).toBe("radio");
    expect(editorialCard.getAttribute("aria-checked")).toBe("false");

    act(() => editorialCard.click());
    expect(editorialCard.getAttribute("aria-checked")).toBe("true");

    act(() => button("Continue").click());
    expect(host.textContent).toContain("Quiet by design.");
    expect(host.textContent).toContain("All film grading runs 100% on-device. Zero photos are ever uploaded.");

    act(() => button("Not now").click());
    expect(requestNativeCameraPermission).not.toHaveBeenCalled();

    expect(host.textContent).toContain("$19.99/year");
    expect(host.textContent).toContain("$1.67/mo · Save 58%");
    expect(host.textContent).toContain("Free for 7 days, then $19.99/year. Cancel anytime.");
    expect(button("Start 7-Day Free Trial")).toBeTruthy();

    act(() => button("Continue Free").click());
    expect(onComplete).toHaveBeenCalledWith("editorial-prints");
    expect(onProActivated).not.toHaveBeenCalled();
  });

  it("requests camera permission on Step 2 and still advances to Step 3 when denied", async () => {
    vi.mocked(requestNativeCameraPermission).mockResolvedValueOnce("denied");

    await act(async () =>
      root.render(
        <OnboardingFlow
          ownerId={null}
          privacyUrl="https://example.com/privacy"
          onComplete={onComplete}
        />,
      ),
    );

    act(() => button("Continue").click());
    await act(async () => {
      button("Enable Camera").click();
    });

    expect(requestNativeCameraPermission).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain("26 film emulsions & 85+ editorial templates");
    expect(button("Continue Free")).toBeTruthy();
  });

  it("starts trial purchase on Step 3 and invokes onProActivated and onComplete", async () => {
    vi.mocked(purchasePro).mockResolvedValueOnce(true);

    await act(async () =>
      root.render(
        <OnboardingFlow
          ownerId={null}
          privacyUrl="https://example.com/privacy"
          onComplete={onComplete}
          onProActivated={onProActivated}
        />,
      ),
    );

    act(() => button("Dual Cam Vlog").click());
    act(() => button("Continue").click());
    act(() => button("Not now").click());

    await act(async () => {
      button("Start 7-Day Free Trial").click();
    });

    expect(purchasePro).toHaveBeenCalledWith(null, mockYearlyPkg);
    expect(onProActivated).toHaveBeenCalledWith(ANONYMOUS_BILLING_OWNER, {
      kind: "trial_start",
      productId: "trouvaille_pro_yearly",
    });
    expect(onComplete).toHaveBeenCalledWith("dual-vlog");
    expect(trackFunnelEvent).toHaveBeenCalledWith("onboarding_start");
    expect(trackFunnelEvent).toHaveBeenCalledWith("onboarding_skip", { step: 2 });
    expect(trackFunnelEvent).toHaveBeenCalledWith("onboarding_complete", { craft: "dual-vlog" });
  });

  it("restores Pro purchases from Step 3 legal row and completes onboarding", async () => {
    vi.mocked(restorePro).mockResolvedValueOnce(true);
    const onProRestored = vi.fn();

    await act(async () =>
      root.render(
        <OnboardingFlow
          ownerId={null}
          privacyUrl="https://example.com/privacy"
          onComplete={onComplete}
          onProRestored={onProRestored}
        />,
      ),
    );

    act(() => button("Continue").click());
    act(() => button("Not now").click());
    await act(async () => {
      button("Restore Purchases").click();
    });

    expect(restorePro).toHaveBeenCalledWith(null);
    expect(onProRestored).toHaveBeenCalledWith(ANONYMOUS_BILLING_OWNER);
    expect(onComplete).toHaveBeenCalledWith("film-35mm");
  });

  it("shows Refresh prices when offerings fail to load and retries on click", async () => {
    vi.mocked(getProPackages)
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce([mockYearlyPkg, mockMonthlyPkg] as never);

    await act(async () =>
      root.render(
        <OnboardingFlow
          ownerId={null}
          privacyUrl="https://example.com/privacy"
          onComplete={onComplete}
        />,
      ),
    );

    act(() => button("Continue").click());
    act(() => button("Not now").click());

    expect(host.textContent).toContain("Unavailable");
    const retryBtn = button("Refresh prices");
    expect(retryBtn).toBeTruthy();

    await act(async () => {
      retryBtn.click();
    });

    expect(getProPackages).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain("$19.99/year");
  });
});
