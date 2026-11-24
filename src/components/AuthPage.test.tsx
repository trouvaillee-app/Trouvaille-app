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
  sendPasswordResetCode: vi.fn(),
  resetPasswordWithCode: vi.fn(),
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

  it("lets a rate-limited signup resume verification with a previous code", async () => {
    vi.mocked(auth.signUpWithEmail).mockRejectedValue(Object.assign(new Error("Wait before resending."), {
      code: "over_email_send_rate_limit",
    }));
    clickButton("Create an account");
    clickButton("Sign up with email");
    await submitEmailForm();
    expect(target.querySelector("h1")?.textContent).toBe("Check your email");
    expect(target.querySelector("[role=alert]")?.textContent).toContain("Wait before resending.");
    expect(target.querySelector("input[autocomplete=one-time-code]")).not.toBeNull();
    expect(target.textContent).toContain("Resend in 60s");
    clickButton("Forgot password?");
    expect(target.querySelector<HTMLInputElement>("input[name=email]")?.value).toBe("example@trouvaille.test");
  });

  it("resets a password using the email code and returns to sign-in", async () => {
    clickButton("Sign in with email");
    target.querySelector<HTMLInputElement>("input[name=email]")!.value = "example@trouvaille.test";
    clickButton("Forgot password?");
    const requestForm = target.querySelector("form")!;
    expect(requestForm.querySelector<HTMLInputElement>("input[name=email]")?.value).toBe("example@trouvaille.test");
    await act(async () => requestForm.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(auth.sendPasswordResetCode).toHaveBeenCalledWith("example@trouvaille.test");
    expect(target.querySelector("h1")?.textContent).toBe("Reset your password");
    const resetForm = target.querySelector("form")!;
    resetForm.querySelector<HTMLInputElement>("input[autocomplete=one-time-code]")!.value = "123456";
    resetForm.querySelector<HTMLInputElement>("input[autocomplete=new-password]")!.value = "new-sample-password";
    await act(async () => resetForm.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(auth.resetPasswordWithCode).toHaveBeenCalledWith("example@trouvaille.test", "123456", "new-sample-password");
    expect(target.querySelector("h1")?.textContent).toBe("Sign in with email");
    expect(target.querySelector("[role=status]")?.textContent).toContain("Password updated");
    expect(onAuthenticated).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
