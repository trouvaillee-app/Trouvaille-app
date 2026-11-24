import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthPage } from "./AuthPage";
import * as auth from "@/lib/supabase";
import type { CreatorProfile } from "@/types";

vi.mock("@/lib/supabase", () => ({
  isGoogleSignInAvailable: true,
  isSupabaseConfigured: true,
  signInWithAppleLazy: vi.fn(),
  signInWithEmail: vi.fn(),
  signInWithGoogle: vi.fn(),
  signUpWithEmail: vi.fn(),
  verifyEmailSignupOtp: vi.fn(),
  resendEmailSignupOtp: vi.fn(),
}));

vi.mock("@/lib/haptics", () => ({ triggerHaptic: vi.fn(), triggerSuccessHaptic: vi.fn() }));

describe("account access", () => {
  let target: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  const onClose = vi.fn();
  const onAuthenticated = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
      configurable: true,
      value(this: HTMLDialogElement) { this.open = true; },
    });
    target = document.createElement("div");
    document.body.append(target);
    root = createRoot(target);
    act(() => root.render(<AuthPage onClose={onClose} onAuthenticated={onAuthenticated} privacyUrl="/privacy" supportUrl="/support" termsUrl="/terms" />));
  });

  afterEach(() => {
    act(() => root.unmount());
    target.remove();
    Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
    vi.restoreAllMocks();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  function clickButton(label: string) {
    const button = [...target.querySelectorAll("button")].find((element) => element.textContent?.trim() === label);
    expect(button, `Missing button ${label}`).toBeDefined();
    act(() => button!.click());
  }

  async function submitEmailForm() {
    const form = target.querySelector("form");
    expect(form).toBeDefined();
    form!.querySelector<HTMLInputElement>("input[name=email]")!.value = "example@trouvaille.test";
    form!.querySelector<HTMLInputElement>("input[name=password]")!.value = "sample-password";
    await act(async () => form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  }

  it("keeps a guest path without authenticating", () => {
    clickButton("Continue as guest");
    expect(onClose).toHaveBeenCalledOnce();
    expect(onAuthenticated).not.toHaveBeenCalled();
  });

  it("uses existing email sign-in for a reviewer", async () => {
    const profile: CreatorProfile = { id: "reviewer", handle: "app.review", name: "App Review", isSignedIn: true, authProvider: "email" };
    vi.mocked(auth.signInWithEmail).mockResolvedValue(profile);
    clickButton("Sign in with email");
    await submitEmailForm();
    expect(auth.signInWithEmail).toHaveBeenCalledWith("example@trouvaille.test", "sample-password");
    expect(onAuthenticated).toHaveBeenCalledWith(profile);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it.each(["12345678", "123456"])("opens the account after verifying the entire %s code", async (token) => {
    vi.mocked(auth.signUpWithEmail).mockResolvedValue(null);
    clickButton("Create an account");
    clickButton("Sign up with email");
    await submitEmailForm();
    expect(auth.signUpWithEmail).toHaveBeenCalledWith("example@trouvaille.test", "sample-password");
    expect(target.querySelector("h1")?.textContent).toBe("Check your email");
    expect(onAuthenticated).not.toHaveBeenCalled();
    const profile: CreatorProfile = { id: "new-user", handle: "photo.user", name: "Creator", isSignedIn: true, authProvider: "email" };
    vi.mocked(auth.verifyEmailSignupOtp).mockResolvedValue(profile);
    const code = target.querySelector<HTMLInputElement>("input[autocomplete=one-time-code]");
    expect(code).not.toBeNull();
    expect(code!.maxLength).toBeGreaterThanOrEqual(token.length);
    expect(new RegExp("^" + code!.pattern + "$").test(token)).toBe(true);
    code!.value = token;
    await act(async () => code!.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(auth.verifyEmailSignupOtp).toHaveBeenCalledWith("example@trouvaille.test", token);
    expect(onAuthenticated).toHaveBeenCalledWith(profile);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("keeps provider internals out of the login alert", async () => {
    const technicalError = "Unacceptable audience in id_token: " + "a".repeat(170);
    vi.mocked(auth.signInWithGoogle).mockRejectedValue(new Error(technicalError));
    await act(async () => {
      const google = [...target.querySelectorAll("button")].find(button => button.textContent?.trim() === "Continue with Google");
      google!.click();
    });
    const alert = target.querySelector("[role=alert]")?.textContent;
    expect(alert).toContain("Google");
    expect(alert).not.toContain("id_token");
  });
});
