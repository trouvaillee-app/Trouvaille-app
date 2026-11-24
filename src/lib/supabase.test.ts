import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const email = "recovery@example.test";
const token = "123456";
const password = "new-sample-password";
const accessToken = "test-recovery-access-token";
const user = { id: "recovery-user", email, aud: "authenticated", user_metadata: {}, app_metadata: {} };

describe("Supabase email recovery", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("VITE_SUPABASE_URL", "https://trouvaille.example.test");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "test-publishable-key");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("updates the password with a recovery session and leaves the normal client signed out", async () => {
    const requests: Array<{ method: string; path: string; body?: unknown; authorization?: string }> = [];
    vi.stubGlobal("fetch", async (input: string, options?: RequestInit) => {
      const url = new URL(input);
      requests.push({
        method: options?.method ?? "GET",
        path: url.pathname + url.search,
        body: options?.body ? JSON.parse(String(options.body)) : undefined,
        authorization: new Headers(options?.headers).get("Authorization") ?? undefined,
      });
      if (url.pathname.endsWith("/verify")) return Response.json({
        user, access_token: accessToken, refresh_token: "test-recovery-refresh-token", expires_in: 3600, token_type: "bearer",
      });
      if (url.pathname.endsWith("/user")) return Response.json(user);
      if (url.pathname.endsWith("/logout")) return new Response(null, { status: 204 });
      return Response.json({});
    });

    const auth = await import("./supabase");
    await auth.sendPasswordResetCode(email.toUpperCase());
    await auth.resetPasswordWithCode(email, token, password);

    expect(requests).toEqual([
      expect.objectContaining({ method: "POST", path: "/auth/v1/recover", body: expect.objectContaining({ email }) }),
      expect.objectContaining({ method: "POST", path: "/auth/v1/verify", body: expect.objectContaining({ email, token, type: "recovery" }) }),
      expect.objectContaining({ method: "PUT", path: "/auth/v1/user", body: expect.objectContaining({ password }), authorization: `Bearer ${accessToken}` }),
      expect.objectContaining({ method: "POST", path: "/auth/v1/logout?scope=local", authorization: `Bearer ${accessToken}` }),
    ]);
    expect((await auth.getSupabaseClient()!.auth.getSession()).data.session).toBeNull();
  });

  it("keeps an invalid recovery code from reaching the password update endpoint", async () => {
    const fetch = vi.fn(async () => Response.json({ error_code: "otp_expired", msg: "Token has expired or is invalid" }, { status: 403 }));
    vi.stubGlobal("fetch", fetch);
    const auth = await import("./supabase");

    await expect(auth.resetPasswordWithCode(email, token, password)).rejects.toThrow("That code is incorrect or expired.");
    expect(fetch).toHaveBeenCalledOnce();
  });
});
