import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, Eye, EyeOff, Mail } from "lucide-react";
import { triggerHaptic, triggerSuccessHaptic } from "@/lib/haptics";
import { RECIPE_SAMPLE_IMAGE } from "@/lib/samplePhotos";
import {
  isGoogleSignInAvailable, isSupabaseConfigured, signInWithAppleLazy, signInWithEmail,
  signInWithGoogle, signUpWithEmail, verifyEmailSignupOtp, resendEmailSignupOtp,
  sendPasswordResetCode, resetPasswordWithCode,
} from "@/lib/supabase";
import type { CreatorProfile } from "@/types";
import "./AuthPage.css";

type AuthView = "sign-in" | "sign-up" | "email-sign-in" | "email-sign-up" | "confirm-email" | "forgot-password" | "reset-password";
type AuthMethod = "apple" | "google" | "email" | "verify" | "resend" | "request-reset";
const resendDelay = 60;
const rateLimited = (error: unknown) => error instanceof Error && "code" in error && error.code === "over_email_send_rate_limit";

const headings: Record<AuthView, string> = {
  "sign-in": "Sign in",
  "sign-up": "Create an account",
  "email-sign-in": "Sign in with email",
  "email-sign-up": "Sign up with email",
  "confirm-email": "Check your email",
  "forgot-password": "Forgot your password?",
  "reset-password": "Reset your password",
};

function AppleMark() {
  return (
    <svg viewBox="0 0 24 24" className="fill-current" aria-hidden="true">
      <path d="M16.365 1.43c0 1.14-.493 2.27-1.177 3.08-.744.9-1.99 1.57-2.987 1.57-.12 0-.23-.02-.3-.03-.01-.06-.04-.22-.04-.39 0-1.1.572-2.31 1.225-3.05 1.007-1.16 2.598-2.03 3.172-2.04.07.29.108.574.108.86zM20.93 17.14c-.03.07-.463 1.58-1.518 3.12-.945 1.34-1.94 2.722-3.43 2.745-1.517.031-2-1.012-3.738-1.012-1.735 0-2.276.989-3.705 1.043-1.467.054-2.57-1.46-3.536-2.81-1.966-2.761-3.452-7.815-1.438-11.217 1.007-1.688 2.8-2.758 4.727-2.789 1.49-.03 2.895 1.073 3.82 1.073.92 0 2.65-1.326 4.482-1.129.764.03 2.909.315 4.289 2.327-.112.07-2.56 1.5-2.536 4.463.022 3.543 3.099 4.722 3.13 4.734z" />
    </svg>
  );
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#4285F4" d="M43.6 24.5c0-1.4-.1-2.8-.4-4.2H24v8h11a9.4 9.4 0 0 1-4.1 6.2v5.2h6.7c3.9-3.6 6-8.8 6-15.2z" />
      <path fill="#34A853" d="M24 44c5.5 0 10.1-1.8 13.5-4.9l-6.6-5.2a12.3 12.3 0 0 1-18.3-6.4H5.7v5.3A20 20 0 0 0 24 44z" />
      <path fill="#FBBC05" d="M12.6 27.5a12 12 0 0 1 0-7v-5.3H5.7a20 20 0 0 0 0 17.6l6.9-5.3z" />
      <path fill="#EA4335" d="M24 11.9c3 0 5.6 1 7.7 3l5.8-5.8A19.4 19.4 0 0 0 24 4 20 20 0 0 0 5.7 15.2l6.9 5.3A12 12 0 0 1 24 11.9z" />
    </svg>
  );
}

export function AuthPage({ onClose, onAuthenticated, privacyUrl, termsUrl, supportUrl }: {
  onClose: () => void;
  onAuthenticated: (profile: CreatorProfile) => void;
  privacyUrl: string;
  termsUrl: string;
  supportUrl: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const [view, setView] = useState<AuthView>("sign-in");
  const [busy, setBusy] = useState<AuthMethod | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [verificationEmail, setVerificationEmail] = useState("");
  const [resendSeconds, setResendSeconds] = useState(0);
  const isEmail = view === "email-sign-in" || view === "email-sign-up";
  const isSignUp = view === "sign-up" || view === "email-sign-up";
  const awaitingConfirmation = view === "confirm-email";
  const resettingPassword = view === "reset-password";
  const enteringCode = awaitingConfirmation || resettingPassword;

  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [view]);

  useEffect(() => {
    if (!enteringCode || resendSeconds === 0) return;
    const timer = window.setTimeout(() => setResendSeconds((seconds) => seconds - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [enteringCode, resendSeconds]);

  function changeView(next: AuthView) {
    setError("");
    setNotice("");
    setShowPassword(false);
    setView(next);
  }

  function goBack() {
    if (busy) return;
    if (isEmail) changeView(isSignUp ? "sign-up" : "sign-in");
    else if (resettingPassword) changeView("forgot-password");
    else if (awaitingConfirmation || view === "forgot-password") changeView("email-sign-in");
    else if (view !== "sign-in") changeView("sign-in");
    else onClose();
  }

  function requestVerification(email: string, waitToResend: boolean, next: "confirm-email" | "reset-password" = "confirm-email") {
    setVerificationEmail(email);
    setResendSeconds(waitToResend ? resendDelay : 0);
    changeView(next);
  }

  function openPasswordReset(email = verificationEmail) {
    setVerificationEmail(email.trim().toLowerCase());
    changeView("forgot-password");
  }

  async function authenticate(method: AuthMethod, request: () => Promise<CreatorProfile | null>, email?: string) {
    if (busy) return;
    setBusy(method);
    setError("");
    void triggerHaptic("medium");
    try {
      const profile = await request();
      if (profile) {
        void triggerSuccessHaptic();
        onAuthenticated(profile);
        onClose();
      } else if (view === "email-sign-up" && email) {
        requestVerification(email, true);
      }
    } catch (err) {
      if (email && err instanceof Error && "code" in err && err.code === "email_not_confirmed") {
        requestVerification(email, false);
      } else if (view === "email-sign-up" && email && rateLimited(err)) {
        requestVerification(email, true);
        setError(err instanceof Error ? err.message : "Wait before resending.");
      } else if (method === "apple" || method === "google") {
        const provider = method === "apple" ? "Apple" : "Google";
        setError("Couldn’t sign in with " + provider + ". Try again or use email.");
      } else {
        setError(err instanceof Error ? err.message : "Couldn’t continue. Try again.");
      }
    } finally {
      setBusy(null);
    }
  }

  function submitEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const credentials = new FormData(event.currentTarget);
    const email = String(credentials.get("email") ?? "").trim().toLowerCase();
    const password = String(credentials.get("password") ?? "");
    void authenticate("email", () => isSignUp ? signUpWithEmail(email, password) : signInWithEmail(email, password), email);
  }

  async function submitResetRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const email = String(new FormData(event.currentTarget).get("email") ?? "").trim().toLowerCase();
    setBusy("request-reset");
    setError("");
    try {
      await sendPasswordResetCode(email);
      requestVerification(email, true, "reset-password");
    } catch (err) {
      if (rateLimited(err)) requestVerification(email, true, "reset-password");
      setError(err instanceof Error ? err.message : "Couldn’t request a reset code. Try again.");
    } finally {
      setBusy(null);
    }
  }

  async function submitCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const code = String(form.get("code") ?? "").trim();
    if (!/^[0-9]{6,10}$/.test(code)) {
      setError("Enter the full verification code from your email.");
      return;
    }
    if (!resettingPassword) {
      void authenticate("verify", () => verifyEmailSignupOtp(verificationEmail, code));
      return;
    }
    const password = String(form.get("password") ?? "");
    if (password.length < 8) {
      setError("Use at least 8 characters for your new password.");
      return;
    }
    setBusy("verify");
    setError("");
    setNotice("");
    try {
      await resetPasswordWithCode(verificationEmail, code, password);
      changeView("email-sign-in");
      setNotice("Password updated. Sign in with your new password.");
      void triggerSuccessHaptic();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t reset your password. Try again.");
    } finally {
      setBusy(null);
    }
  }

  async function resendCode() {
    if (busy || resendSeconds > 0) return;
    setBusy("resend");
    setError("");
    setNotice("");
    try {
      await (resettingPassword ? sendPasswordResetCode : resendEmailSignupOtp)(verificationEmail);
      setResendSeconds(resendDelay);
      setNotice("A new code was requested. Use the latest email you receive.");
    } catch (err) {
      if (rateLimited(err)) setResendSeconds(resendDelay);
      setError(err instanceof Error ? err.message : "Couldn’t send another code. Try again.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="auth-page screen-dark-locked"
      aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); goBack(); }}
    >
      <img className="auth-scene" src={RECIPE_SAMPLE_IMAGE} alt="" />
      <div className="auth-page-layout">
        <header className="auth-topbar">
          <button type="button" className="liquid-glass liquid-circle" aria-label="Back" disabled={busy !== null} onClick={goBack}>
            <ArrowLeft size={19} aria-hidden="true" />
          </button>
          <p className="auth-wordmark">Trouvaille</p>
        </header>

        <div className="auth-body">
          <section className="liquid-glass auth-panel" aria-busy={busy !== null}>
            <h1 ref={heading} id={titleId} tabIndex={-1}>{headings[view]}</h1>
            {view === "sign-in" && <p className="auth-description">Manage your account and access Trouvaille Pro.</p>}
            {awaitingConfirmation && <p className="auth-description">Use the latest verification code for <strong>{verificationEmail}</strong>. If you already verified this address, sign in or reset your password.</p>}
            {view === "forgot-password" && <p className="auth-description">Request a code to reset your password.</p>}
            {resettingPassword && <p className="auth-description">If a Trouvaille account uses <strong>{verificationEmail}</strong>, you’ll receive a reset code. Enter it below with your new password.</p>}
            {error && <p className="auth-error" role="alert">{error}</p>}
            {notice && <p className="auth-hint" role="status">{notice}</p>}
            {isEmail ? (
              <form key={view} className="auth-form" onSubmit={submitEmail}>
                <label className="auth-field">
                  <span>Email</span>
                  <input name="email" type="email" autoComplete="username" autoCapitalize="none" spellCheck={false} defaultValue={verificationEmail} required disabled={busy !== null} />
                </label>
                <div className="auth-field">
                  <label htmlFor={titleId + "-password"}>Password</label>
                  <div className="auth-password">
                    <input
                      id={titleId + "-password"}
                      name="password"
                      type={showPassword ? "text" : "password"}
                      autoComplete={isSignUp ? "new-password" : "current-password"}
                      autoCapitalize="none"
                      spellCheck={false}
                      required
                      minLength={isSignUp ? 8 : undefined}
                      aria-describedby={isSignUp ? titleId + "-password-hint" : undefined}
                      disabled={busy !== null}
                    />
                    <button type="button" onClick={() => setShowPassword((show) => !show)} aria-label={showPassword ? "Hide password" : "Show password"} disabled={busy !== null}>
                      {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
                    </button>
                  </div>
                  {isSignUp && <span id={titleId + "-password-hint"} className="auth-hint">Use at least 8 characters.</span>}
                </div>
                <button type="submit" className="control-primary auth-action" disabled={busy !== null}>
                  {busy ? (isSignUp ? "Creating account…" : "Signing in…") : (isSignUp ? "Create account" : "Sign in with email")}
                </button>
                {!isSignUp && (
                  <button type="button" className="auth-help" disabled={busy !== null} onClick={(event) => {
                    const email = String(new FormData(event.currentTarget.form!).get("email") ?? "");
                    openPasswordReset(email);
                  }}>Forgot password?</button>
                )}
              </form>
            ) : view === "forgot-password" ? (
              <form key={view} className="auth-form" onSubmit={submitResetRequest}>
                <label className="auth-field">
                  <span>Email</span>
                  <input name="email" type="email" autoComplete="username" autoCapitalize="none" spellCheck={false} defaultValue={verificationEmail} required disabled={busy !== null} />
                </label>
                <button type="submit" className="control-primary auth-action" disabled={busy !== null}>
                  {busy ? "Requesting code…" : "Send reset code"}
                </button>
                <a className="auth-help" href={supportUrl} target="_blank" rel="noreferrer">Need help?</a>
              </form>
            ) : enteringCode ? (
              <form key={view} className="auth-form" onSubmit={(event) => void submitCode(event)}>
                <label className="auth-field">
                  <span>Verification code</span>
                  <input name="code" className="auth-code" type="text" inputMode="numeric" autoComplete="one-time-code"
                    pattern="[0-9]{6,10}" maxLength={10} required disabled={busy !== null} />
                </label>
                {resettingPassword && (
                  <label className="auth-field">
                    <span>New password</span>
                    <input name="password" type="password" minLength={8} aria-describedby={titleId + "-reset-hint"} autoComplete="new-password" required disabled={busy !== null} />
                    <span id={titleId + "-reset-hint"} className="auth-hint">Use at least 8 characters.</span>
                  </label>
                )}
                <button type="submit" className="control-primary auth-action" disabled={busy !== null}>
                  {busy === "verify" ? (resettingPassword ? "Updating…" : "Verifying…") : (resettingPassword ? "Update password" : "Verify email")}
                </button>
                <div className="auth-verification-actions">
                  <button type="button" disabled={busy !== null || resendSeconds > 0} onClick={() => void resendCode()}>
                    {busy === "resend" ? "Sending…" : resendSeconds ? "Resend in " + resendSeconds + "s" : "Resend code"}
                  </button>
                  <button type="button" disabled={busy !== null} onClick={() => changeView("email-sign-in")}>Back to sign in</button>
                </div>
                {awaitingConfirmation && <button type="button" className="auth-help" disabled={busy !== null}
                  onClick={() => openPasswordReset()}>Forgot password?</button>}
              </form>
            ) : (
              <>
                <div className="auth-methods">
                  <button type="button" className="control-primary auth-action" disabled={busy !== null} onClick={() => void authenticate("apple", signInWithAppleLazy)}>
                    <AppleMark />
                    {busy === "apple" ? "Connecting to Apple…" : "Continue with Apple"}
                  </button>
                  {isGoogleSignInAvailable && (
                    <button type="button" className="control-quiet auth-action" disabled={busy !== null} onClick={() => void authenticate("google", signInWithGoogle)}>
                      <GoogleMark />
                      {busy === "google" ? "Connecting to Google…" : "Continue with Google"}
                    </button>
                  )}
                  {isSupabaseConfigured && (
                    <button type="button" className="control-quiet auth-action" disabled={busy !== null} onClick={() => changeView(isSignUp ? "email-sign-up" : "email-sign-in")}>
                      <Mail size={18} aria-hidden="true" />
                      {isSignUp ? "Sign up with email" : "Sign in with email"}
                    </button>
                  )}
                </div>
                {isSupabaseConfigured && (
                  <p className="auth-switch">
                    {isSignUp ? "Already have an account?" : "New to Trouvaille?"}{" "}
                    <button type="button" disabled={busy !== null} onClick={() => changeView(isSignUp ? "sign-in" : "sign-up")}>
                      {isSignUp ? "Sign in" : "Create an account"}
                    </button>
                  </p>
                )}
              </>
            )}
          </section>

          <button type="button" className="auth-guest" disabled={busy !== null} onClick={onClose}>Continue as guest</button>
          <footer className="auth-legal">
            <a href={privacyUrl} target="_blank" rel="noreferrer">Privacy Policy</a>
            <a href={termsUrl} target="_blank" rel="noreferrer">Terms of Use</a>
          </footer>
        </div>
      </div>
    </dialog>
  );
}
