import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ANONYMOUS_BILLING_OWNER, getProPackages, purchasePro, restorePro } from "@/lib/proBilling";
import { ProSheet } from "./ProSheet";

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
const mockLifetimePkg = {
  product: {
    identifier: "trouvaille_pro_lifetime",
    price: 49.99,
    currencyCode: "USD",
    priceString: "$49.99",
  },
};

vi.mock("@/lib/proBilling", () => ({
  ANONYMOUS_BILLING_OWNER: "__anonymous__",
  MANAGE_APP_STORE_SUBSCRIPTIONS_URL: "https://apps.apple.com/account/subscriptions",
  PRO_PLANS: [
    { id: "trouvaille_pro_yearly", label: "Yearly", term: "Renews yearly" },
    { id: "trouvaille_pro_monthly", label: "Monthly", term: "Renews monthly" },
    { id: "trouvaille_pro_lifetime", label: "Lifetime", term: "One-time purchase" },
  ],
  isStoreConfigured: true,
  formatIntroOffer: (item?: { product?: { introPrice?: { price?: number } } }) =>
    item?.product?.introPrice?.price === 0 ? { badge: "7 DAYS FREE", detail: "7-day free trial" } : null,
  formatMonthlyEquivalent: (item?: { product?: { identifier?: string } }) =>
    item?.product?.identifier === "trouvaille_pro_yearly" ? "$1.67/mo" : null,
  getProPackages: vi.fn(),
  purchasePro: vi.fn(),
  restorePro: vi.fn(),
}));

describe("Trouvaille Pro Growth-First Paywall", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  const onStatus = vi.fn();
  const onActivated = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.open = true;
      },
    });
    vi.mocked(getProPackages).mockResolvedValue([mockYearlyPkg, mockMonthlyPkg, mockLifetimePkg] as never);
    host = document.createElement("div");
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  function button(label: string) {
    return [...host.querySelectorAll("button")].find((element) => element.textContent?.includes(label))!;
  }

  it("shows BOTH live StoreKit plans AND optional free sign-in button on guest-daily-quota, and completes anonymous purchase", async () => {
    vi.mocked(purchasePro).mockResolvedValueOnce(true);
    const onSignIn = vi.fn();
    await act(async () =>
      root.render(
        <ProSheet
          ownerId={null}
          active={false}
          context={{ source: "guest-daily-quota", remaining: 0, limit: 3 }}
          appearance="dark"
          privacyUrl="/privacy"
          onClose={vi.fn()}
          onSignIn={onSignIn}
          onStatus={onStatus}
          onActivated={onActivated}
        />,
      ),
    );

    expect(getProPackages).toHaveBeenCalledWith(null);
    expect(host.textContent).not.toContain("Sign in to see prices");
    expect(host.textContent).toContain("Today’s 3 Free Prints Used");
    expect(host.textContent).toContain("$19.99");
    expect(host.textContent).toContain("$1.67/mo");
    expect(host.textContent).toContain("7 DAYS FREE");

    // Secondary optional sign-in button is present cleanly below StoreKit CTA
    const signInSecondary = button("Sign in free — Unlimited standard exports");
    expect(signInSecondary).toBeTruthy();
    act(() => signInSecondary.click());
    expect(onSignIn).toHaveBeenCalledOnce();

    // Anonymous Apple ID purchase works directly without signing in
    const cta = button("Start 7-Day Free Trial");
    expect(cta).toBeTruthy();
    await act(async () => cta.click());

    expect(purchasePro).toHaveBeenCalledWith(null, mockYearlyPkg);
    expect(onStatus).toHaveBeenCalledWith(ANONYMOUS_BILLING_OWNER, true);
    expect(onActivated).toHaveBeenCalledWith({
      kind: "trial_start",
      productId: "trouvaille_pro_yearly",
    });
    expect(host.querySelector("h2")?.textContent).toBe("Welcome to Pro");
  });

  it("renders contextual export-quota and highres headlines cleanly and restores guest purchases", async () => {
    let rejectRestore!: (error: { code: string }) => void;
    const request = new Promise<boolean>((_resolve, reject) => {
      rejectRestore = reject;
    });
    vi.mocked(restorePro).mockReturnValueOnce(request);

    await act(async () =>
      root.render(
        <ProSheet
          ownerId="signed-in-user"
          active={false}
          context={{ source: "export-quota", remaining: 0, limit: 5 }}
          appearance="dark"
          privacyUrl="/privacy"
          onClose={vi.fn()}
          onSignIn={vi.fn()}
          onStatus={onStatus}
        />,
      ),
    );

    expect(host.textContent).toContain("Your Free Film Roll is Complete");
    expect(host.textContent).not.toContain("Sign in free — Unlimited standard exports");

    // Re-render for highres context
    await act(async () =>
      root.render(
        <ProSheet
          ownerId={null}
          active={false}
          context={{ source: "highres" }}
          appearance="dark"
          privacyUrl="/privacy"
          onClose={vi.fn()}
          onStatus={onStatus}
        />,
      ),
    );

    expect(host.textContent).toContain("Export Full Source Resolution");
    act(() => button("Lifetime").click());
    expect(button("Unlock Forever — $49.99")).toBeTruthy();

    act(() => button("Restore Purchases").click());
    expect(restorePro).toHaveBeenCalledWith(null);
    expect(host.querySelector("[role=status]")?.textContent).toContain("Checking your purchases");
    expect(button("Restoring…").disabled).toBe(true);
    await act(async () => rejectRestore({ code: "13" }));
    expect(host.querySelector("[role=status]")?.textContent).toContain("linked to another Trouvaille account");
    expect(onStatus).not.toHaveBeenCalled();
  });
});
