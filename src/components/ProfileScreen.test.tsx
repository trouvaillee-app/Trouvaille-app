import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { deleteUserAccount } from "@/lib/supabase";
import { ProfileScreen } from "./ProfileScreen";

vi.mock("@/lib/supabase", () => ({
  deleteUserAccount: vi.fn().mockResolvedValue(true),
  updateCreatorHandle: vi.fn(),
  getSupabaseClient: vi.fn(),
}));

it("requires an explicit acknowledgement and a final action before deleting an account", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value(this: HTMLDialogElement) { this.open = true; },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const onAccountDeleted = vi.fn();
  const ignore = () => {};
  const profile = { id: "profile", name: "Creator", handle: "creator", authProvider: "apple", isSignedIn: true } as const;
  const button = (label: string) => [...host.querySelectorAll("button")].find((element) => element.textContent?.trim() === label)!;

  try {
    act(() => root.render(<ProfileScreen
      profile={profile} savedLooks={[]} photoCount={0} hasPro onOpenPro={ignore} onOpenRoll={ignore} onOpenGallery={ignore}
      theme="dark" dark supportUrl="/support" privacyUrl="/privacy" termsUrl="/terms"
      onChangeTheme={ignore} onOpenAuth={ignore} onUpdateProfile={ignore} onAccountDeleted={onAccountDeleted}
    />));
    act(() => button("Delete Account").click());
    expect(button("Delete permanently").disabled).toBe(true);
    expect(deleteUserAccount).not.toHaveBeenCalled();
    act(() => button("Cancel").click());
    expect(host.querySelector("dialog")).toBeNull();
    act(() => button("Delete Account").click());
    const checkbox = host.querySelector<HTMLInputElement>("input[type=checkbox]")!;
    act(() => checkbox.click());
    expect(button("Delete permanently").disabled).toBe(false);
    expect(deleteUserAccount).not.toHaveBeenCalled();
    await act(async () => button("Delete permanently").click());
    expect(deleteUserAccount).toHaveBeenCalledExactlyOnceWith(profile);
    expect(onAccountDeleted).toHaveBeenCalledOnce();
    expect(host.querySelector("dialog h2")?.textContent).toBe("Account deleted");
    expect(host.querySelector("dialog")?.textContent).toContain("Stop Using");
    expect(host.querySelector("dialog a")?.getAttribute("href")).toBe("https://support.apple.com/en-us/102571");
  } finally {
    act(() => root.unmount());
    host.remove();
    Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
    vi.unstubAllGlobals();
  }
});
