import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import type { CreatorProfile } from "@/types";
import { useTranslation } from "@/lib/i18n";
import { isGoogleSignInAvailable, isSupabaseConfigured, signInWithAppleLazy, signInWithEmail, signInWithGoogle } from "@/lib/supabase";
import { triggerHaptic, triggerSuccessHaptic } from "@/lib/haptics";
import { GlassSheet } from "./GlassSheet";

interface AuthSheetModalProps {
  open: boolean;
  onClose: () => void;
  onAuthenticated: (profile: CreatorProfile) => void;
}

export function AuthSheetModal({
  open,
  onClose,
  onAuthenticated,
}: AuthSheetModalProps) {
  const { t } = useTranslation();
  const [loading, setLoading] = useState<"apple" | "google" | "email" | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showEmailSignIn, setShowEmailSignIn] = useState(false);

  if (!open) return null;

  const handleSignIn = async (provider: "apple" | "google" | "email", authenticate: () => Promise<CreatorProfile | null>) => {
    if (loading) return;
    setLoading(provider);
    setErrorMsg(null);
    void triggerHaptic("medium");
    try {
      const profile = await authenticate();
      if (profile) {
        setShowEmailSignIn(false);
        void triggerSuccessHaptic();
        onAuthenticated(profile);
        onClose();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Unable to complete sign-in.");
    } finally {
      setLoading(null);
    }
  };

  return (
    <GlassSheet title={t.auth.title} onClose={() => {
      if (loading) return;
      setErrorMsg(null);
      setShowEmailSignIn(false);
      onClose();
    }}>
        <p className="editor-note mt-3">{t.auth.subtitle}</p>

        {errorMsg && (
          <div role="alert" className="mt-4 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-center text-[12px] text-[#f6f5f2]/85">
            {errorMsg}
          </div>
        )}

        <div className="mt-6 flex flex-col gap-2.5">
          <button
            type="button"
            disabled={loading !== null}
            onClick={() => void handleSignIn("apple", signInWithAppleLazy)}
            className="control-primary w-full"
          >
            <svg
              viewBox="0 0 24 24"
              className="h-4 w-4 fill-current"
              aria-hidden="true"
            >
              <path d="M16.365 1.43c0 1.14-.493 2.27-1.177 3.08-.744.9-1.99 1.57-2.987 1.57-.12 0-.23-.02-.3-.03-.01-.06-.04-.22-.04-.39 0-1.15.572-2.27 1.206-2.98.804-.94 2.142-1.64 3.248-1.68.03.13.05.28.05.43zm4.565 15.71c-.03.07-.463 1.58-1.518 3.12-.945 1.34-1.94 2.71-3.43 2.71-1.517 0-1.9-.88-3.63-.88-1.698 0-2.302.91-3.67.91-1.377 0-2.332-1.26-3.428-2.8-1.287-1.82-2.323-4.63-2.323-7.28 0-4.28 2.797-6.55 5.552-6.55 1.448 0 2.675.95 3.6.95.865 0 2.222-1.01 3.902-1.01.613 0 2.886.06 4.374 2.19-.13.09-2.383 1.37-2.383 4.19 0 3.26 2.854 4.42 2.955 4.45z" />
            </svg>
            {loading === "apple" ? "Signing in…" : t.auth.continueWithApple}
          </button>

          {isGoogleSignInAvailable && (
            <button type="button" disabled={loading !== null} onClick={() => void handleSignIn("google", signInWithGoogle)} className="control-quiet w-full">
              {loading === "google" ? "Signing in…" : "Continue with Google"}
            </button>
          )}
          {isSupabaseConfigured && (showEmailSignIn ? (
            <form className="grid gap-2" onSubmit={(event) => {
              event.preventDefault();
              const credentials = new FormData(event.currentTarget);
              void handleSignIn("email", () => signInWithEmail(String(credentials.get("email")), String(credentials.get("password"))));
            }}>
              <div className="editor-field">
                <label htmlFor="sign-in-email">Email</label>
                <input id="sign-in-email" name="email" type="email" autoComplete="username" autoCapitalize="none" required />
              </div>
              <div className="editor-field">
                <label htmlFor="sign-in-password">Password</label>
                <input id="sign-in-password" name="password" type="password" autoComplete="current-password" required />
              </div>
              <button type="submit" className="control-quiet w-full" disabled={loading !== null}>
                {loading === "email" ? "Signing in…" : "Sign in with email"}
              </button>
            </form>
          ) : (
            <button type="button" className="control-quiet w-full" disabled={loading !== null} onClick={() => setShowEmailSignIn(true)}>
              Sign in with email
            </button>
          ))}
          <button
            type="button"
            disabled={loading !== null}
            onClick={() => { setErrorMsg(null); setShowEmailSignIn(false); onClose(); }}
            className="control-quiet w-full"
          >
            {t.auth.continueCancel}
          </button>
        </div>

        <div className="mt-5 flex items-center justify-center gap-1.5 text-[11px] text-white/80">
          <ShieldCheck className="h-3.5 w-3.5" strokeWidth={1.6} />
          <span>{t.auth.privacyNote}</span>
        </div>
    </GlassSheet>
  );
}
