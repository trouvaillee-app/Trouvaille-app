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

describe("Supabase funnel telemetry", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("VITE_SUPABASE_URL", "https://trouvaille.example.test");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "test-publishable-key");
    localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("posts repeatable events like pro_gate_hit and native_diagnostic to /rest/v1/funnel_events and deduplicates onboarding_start", async () => {
    const posted: Array<{ path: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal("fetch", async (input: string, options?: RequestInit) => {
      const url = new URL(input);
      posted.push({
        path: url.pathname,
        body: options?.body ? JSON.parse(String(options.body)) : {},
      });
      return new Response(null, { status: 201 });
    });

    const sb = await import("./supabase");
    sb.trackFunnelEvent("pro_gate_hit", { source: "compose-quota", item: "Gallery" });
    sb.trackFunnelEvent("pro_gate_hit", { source: "pro-capture-quota", item: "48MP RAW Fusion" });
    sb.trackFunnelEvent("native_diagnostic", { crashCount: 1, hangCount: 0, diskWriteCount: 0, cpuExceptionCount: 0 });
    sb.trackFunnelEvent("native_diagnostic", { crashCount: 0, hangCount: 2, diskWriteCount: 0, cpuExceptionCount: 0 });
    sb.trackFunnelEvent("onboarding_start");
    sb.trackFunnelEvent("onboarding_start");

    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));

    expect(posted).toHaveLength(5);
    expect(posted.every((p) => p.path === "/rest/v1/funnel_events")).toBe(true);
    expect(posted.map((p) => p.body.event_name)).toEqual([
      "pro_gate_hit",
      "pro_gate_hit",
      "native_diagnostic",
      "native_diagnostic",
      "onboarding_start",
    ]);
    expect(posted[0].body.meta).toEqual({ source: "compose-quota", item: "Gallery" });
    expect(posted[2].body.meta).toEqual({ crashCount: 1, hangCount: 0, diskWriteCount: 0, cpuExceptionCount: 0 });
  });
});
