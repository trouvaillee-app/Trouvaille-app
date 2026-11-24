import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { purchasePro, restorePro } from "@/lib/proBilling";
import { ProSheet } from "./ProSheet";

vi.mock("@/lib/proBilling", () => ({
  MANAGE_APP_STORE_SUBSCRIPTIONS_URL: "https://apps.apple.com/account/subscriptions",
  PRO_PLANS: [{ id: "trouvaille_pro_monthly", label: "Monthly", term: "Renews monthly" }],
  isStoreConfigured: true,
  getProPackages: vi.fn().mockResolvedValue([{ product: { identifier: "trouvaille_pro_monthly", priceString: "$2.99" } }]),
  purchasePro: vi.fn(),
  restorePro: vi.fn(),
}));

describe("Trouvaille Pro", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  const onStatus = vi.fn();

  beforeEach(async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
      configurable: true,
      value(this: HTMLDialogElement) { this.open = true; },
    });
    host = document.createElement("div");
    root = createRoot(host);
    await act(async () => root.render(<ProSheet ownerId="account" active={false} appearance="dark" privacyUrl="/privacy"
      onClose={vi.fn()} onSignIn={vi.fn()} onStatus={onStatus} />));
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

  it("shows restore progress and does not unlock Pro for a receipt owned by another account", async () => {
    let rejectRestore!: (error: { code: string }) => void;
    const request = new Promise<boolean>((_resolve, reject) => { rejectRestore = reject; });
    vi.mocked(restorePro).mockReturnValueOnce(request);
    act(() => button("Restore Purchases").click());
    expect(host.querySelector("[role=status]")?.textContent).toContain("Checking your purchases");
    expect(button("Restoring…").disabled).toBe(true);
    await act(async () => rejectRestore({ code: "13" }));
    expect(host.querySelector("[role=status]")?.textContent).toContain("linked to another Trouvaille account");
    expect(onStatus).not.toHaveBeenCalled();
  });

  it("welcomes a buyer and links to subscription management after purchase", async () => {
    vi.mocked(purchasePro).mockResolvedValueOnce(true);
    await act(async () => button("Monthly").click());
    expect(onStatus).toHaveBeenCalledWith("account", true);
    expect(host.querySelector("h2")?.textContent).toBe("Welcome to Pro");
    expect(host.textContent).toContain("Full-resolution export");
    expect(host.querySelector("a[href='https://apps.apple.com/account/subscriptions']")?.textContent).toContain("Manage subscription");
  });
});
