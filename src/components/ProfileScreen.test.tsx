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
  const openSettings = () => {
    const trigger = [...host.querySelectorAll("button")].find((element) => element.textContent?.includes("Settings & Privacy"))!;
    trigger.click();
  };

  try {
    act(() => root.render(<ProfileScreen
      profile={profile} savedLooks={[]} photoCount={0} hasPro onOpenPro={ignore} onOpenRoll={ignore} onOpenGallery={ignore}
      theme="dark" dark supportUrl="/support" privacyUrl="/privacy" termsUrl="/terms"
      onChangeTheme={ignore} onOpenAuth={ignore} onUpdateProfile={ignore} onAccountDeleted={onAccountDeleted}
    />));
    act(() => openSettings());
    act(() => button("Delete Account").click());
    expect(button("Delete permanently").disabled).toBe(true);
    expect(deleteUserAccount).not.toHaveBeenCalled();
    act(() => button("Cancel").click());
    expect(host.querySelector("dialog")).toBeNull();
    act(() => openSettings());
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

it("renders the Spatial Glass 3-row group and exposes Appearance, Instrument, Legal, and LUT tools in sheets", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value(this: HTMLDialogElement) { this.open = true; },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const onOpenContactSheet = vi.fn();
  const onChangeTheme = vi.fn();
  const onToggleSound = vi.fn();
  const onImportLook = vi.fn();
  const onOpenPro = vi.fn();
  const ignore = () => {};

  try {
    act(() => root.render(<ProfileScreen
      profile={null}
      savedLooks={[]}
      photoCount={3}
      rollCount={1}
      pieceCount={2}
      hasPro={false}
      onOpenPro={onOpenPro}
      getCustomLutAccess={() => ({ allowed: false, remaining: 0, limit: 1, paywallSource: "custom-lut-quota" })}
      onOpenRoll={ignore}
      onOpenGallery={ignore}
      onOpenContactSheet={onOpenContactSheet}
      onChangeFinderStyle={ignore}
      onToggleSound={onToggleSound}
      onToggleHaptics={ignore}
      onImportLook={onImportLook}
      theme="dark"
      dark
      supportUrl="/support"
      privacyUrl="/privacy"
      termsUrl="/terms"
      onChangeTheme={onChangeTheme}
      onOpenAuth={ignore}
      onUpdateProfile={ignore}
      onAccountDeleted={ignore}
    />));

    // Unified 3-row group + quiet legal footer on main screen
    const rowButtons = [...host.querySelectorAll(".profile-unified-row")];
    expect(rowButtons).toHaveLength(3);
    expect(rowButtons[0].textContent).toContain("Contact Sheet");
    expect(rowButtons[1].textContent).toContain("Saved Looks & LUTs");
    expect(rowButtons[2].textContent).toContain("Settings & Privacy");

    const quietLinks = [...host.querySelectorAll(".profile-quiet-legal a")].map((a) => a.getAttribute("href"));
    expect(quietLinks).toEqual(["/terms", "/privacy", "/support"]);

    // Row 1 triggers Contact Sheet
    act(() => (rowButtons[0] as HTMLButtonElement).click());
    expect(onOpenContactSheet).toHaveBeenCalledOnce();

    // Row 2 opens Saved Looks & LUTs sheet; Import .cube gates when custom LUT quota is depleted
    act(() => (rowButtons[1] as HTMLButtonElement).click());
    expect(host.querySelector("dialog h2")?.textContent).toBe("Saved Looks & LUTs");
    expect(host.querySelector("dialog")?.textContent).toContain("Import .cube");
    expect(host.querySelector("dialog")?.textContent).toContain("Import TRV1");
    const importCubeBtn = [...host.querySelectorAll<HTMLButtonElement>("dialog button")].find((el) =>
      el.textContent?.includes("Import .cube"),
    )!;
    expect(importCubeBtn.textContent).not.toContain("PRO");
    act(() => importCubeBtn.click());
    expect(onOpenPro).toHaveBeenCalledWith({ source: "custom-lut-quota", remaining: 0, limit: 1 });
    act(() => host.querySelector<HTMLButtonElement>("dialog button[aria-label='Close']")!.click());
    expect(host.querySelector("dialog")).toBeNull();

    // Row 3 opens compact half-sheet Settings & Privacy without duplicated camera controls or studio shortcuts
    act(() => (rowButtons[2] as HTMLButtonElement).click());
    const dialog = host.querySelector("dialog")!;
    expect(dialog.querySelector("h2")?.textContent).toBe("Settings & Privacy");
    expect(dialog.querySelector('[aria-label="Appearance"]')).toBeTruthy();
    expect(dialog.textContent).toContain("Trouvaille Pro");
    expect(dialog.textContent).toContain("Sign in");
    expect(dialog.textContent).toContain("Privacy Policy");
    expect(dialog.textContent).toContain("Terms of Use");
    expect(dialog.textContent).toContain("Support");
    expect(dialog.textContent).not.toContain("Viewfinder");
    expect(dialog.textContent).not.toContain("Shutter acoustics");
    expect(dialog.textContent).not.toContain("Photo library");
    expect(dialog.textContent).not.toContain("Templates");

    const lightBtn = [...dialog.querySelectorAll("button")].find((el) => el.textContent?.trim() === "Light")!;
    act(() => lightBtn.click());
    expect(onChangeTheme).toHaveBeenCalledWith("light");
  } finally {
    act(() => root.unmount());
    host.remove();
    Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
    vi.unstubAllGlobals();
  }
});
