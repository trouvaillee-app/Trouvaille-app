import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import { Capacitor } from "@capacitor/core";
import { SocialLogin } from "@capgo/capacitor-social-login";
import type {
  CreatorProfile,
  LineageRef,
  RecipeValues,
  SharedRecipeRecord,
} from "@/types";
import { getFilmTone } from "./filmTones";
import { parseFilmOptics } from "./filmOptics";

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as
  | string
  | undefined;

export const isSupabaseConfigured = Boolean(
  SUPABASE_URL && SUPABASE_ANON_KEY,
);

const recipeBaseUrl = (import.meta.env.VITE_RECIPE_BASE_URL as string | undefined)?.replace(/\/+$/, "");
export const isRecipePublishingConfigured = isSupabaseConfigured && Boolean(recipeBaseUrl?.startsWith("https://"));

let client: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseConfigured || !SUPABASE_URL || !SUPABASE_ANON_KEY) {
    return null;
  }
  if (!client) {
    client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
      },
    });
  }
  return client;
}

export function normalizeEditableHandle(raw: string): string | null {
  const cleaned = raw
    .toLowerCase()
    .replace(/^@+/, "")
    .replace(/[^a-z0-9._]/g, "")
    .slice(0, 24);
  return cleaned.length >= 2 ? cleaned : null;
}

export function sanitizeHandle(raw: string): string {
  return normalizeEditableHandle(raw) ?? `film.${Math.floor(100 + Math.random() * 899)}`;
}

export function generateDefaultHandle(nameOrEmail?: string): string {
  const baseSource = nameOrEmail?.includes("@")
    ? nameOrEmail.split("@")[0]
    : nameOrEmail ?? "creator";
  const base = sanitizeHandle(baseSource).slice(0, 14);
  const suffix = Math.random().toString(36).slice(2, 7);
  return sanitizeHandle(`${base}.${suffix}`);
}

export function buildRecipeSlug(title: string): string {
  const base = title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 28);
  const tail = Math.random().toString(36).slice(2, 6);
  return `${base || "recipe"}-${tail}`;
}

export function buildRecipeShareUrl(slug: string): string {
  return `${recipeBaseUrl}/r/${encodeURIComponent(slug)}`;
}

/**
 * Native iOS exchanges the Apple identity token with Supabase.
 * The web studio can use a local profile for previews.
 */
export async function signInWithAppleLazy(): Promise<CreatorProfile | null> {
  const sb = getSupabaseClient();

  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === "ios") {
    if (!sb) throw new Error("Trouvaille sign-in is not configured.");

    try {
      await initializeNativeSocialLogin();
      const { nonce, digest } = await createLoginNonce();
      const { result } = await SocialLogin.login({ provider: "apple", options: { nonce: digest } });
      const identityToken = result.idToken;
      if (!identityToken) throw new Error("No identity token returned from Apple.");

      const { data, error } = await sb.auth.signInWithIdToken({
        provider: "apple",
        token: identityToken,
        nonce,
      });
      if (error) throw error;
      if (!data.user) throw new Error("Apple sign-in returned no user.");

      const userId = data.user.id;
      const name = [result.profile.givenName, result.profile.familyName].filter(Boolean).join(" ").trim();
      return await loadCreatorProfile(sb, userId, "apple", name, data.user.email);
    } catch (error) {
      const { code, message } = (error ?? {}) as { code?: string | number; message?: string };
      if (/cancel/i.test(message ?? "") || String(code) === "1001") return null;
      throw error;
    }
  }

  // Browser / local preview sign-in fallback
  if (sb) {
    const { data: sessionData } = await sb.auth.getSession();
    if (sessionData.session?.user) {
      const u = sessionData.session.user;
      const { data: prof } = await sb
        .from("profiles")
        .select("handle, display_name")
        .eq("id", u.id)
        .maybeSingle();
      const displayName = u.user_metadata?.full_name || "Creator";
      let handle = prof?.handle;
      if (!prof) {
        handle = await insertProfileWithRetry(sb, u.id, displayName, u.email || displayName);
      }
      return {
        id: u.id,
        name: prof?.display_name || displayName,
        handle: handle ?? generateDefaultHandle(u.email || displayName),
        isSignedIn: true,
        authProvider: "apple",
      };
    }
  }

  // Immediate local creator profile for web testing without provisioned Apple/Supabase keys
  return {
    id: `local_${Math.random().toString(36).slice(2, 10)}`,
    name: "Studio Member",
    handle: generateDefaultHandle("studio"),
    isSignedIn: true,
    authProvider: "local",
  };
}

async function createLoginNonce() {
  const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  const nonce = hex(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(nonce));
  return { nonce, digest: hex(new Uint8Array(digest)) };
}

function isPgUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: string; message?: string };
  return e.code === "23505" || /duplicate key|unique constraint/i.test(e.message ?? "");
}

async function insertProfileWithRetry(
  sb: SupabaseClient,
  userId: string,
  displayName: string,
  seed?: string,
): Promise<string> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const candidate = generateDefaultHandle(seed || displayName);
    const { error } = await sb.from("profiles").insert({ id: userId, handle: candidate, display_name: displayName });
    if (!error) return candidate;
    lastError = error;
    if (!isPgUniqueViolation(error)) throw error;
    // Check if the profile row already exists (concurrent insert for same userId).
    const existing = await sb.from("profiles").select("handle").eq("id", userId).maybeSingle();
    if (existing.data?.handle) return existing.data.handle;
  }
  throw lastError;
}

async function loadCreatorProfile(
  sb: SupabaseClient, userId: string, provider: "apple" | "google" | "email", name?: string, email?: string,
): Promise<CreatorProfile> {
  const displayName = name?.trim() || "Creator";
  const existing = await sb.from("profiles").select("handle, display_name").eq("id", userId).maybeSingle();
  if (existing.error) throw existing.error;
  const handle = existing.data?.handle ?? await insertProfileWithRetry(sb, userId, displayName, email || displayName);
  return { id: userId, name: existing.data?.display_name || displayName, handle, isSignedIn: true, authProvider: provider };
}

export const isGoogleSignInAvailable = Capacitor.getPlatform() === "ios" && isSupabaseConfigured;
let socialInitialization: Promise<void> | undefined;

function initializeNativeSocialLogin() {
  socialInitialization ??= SocialLogin.initialize({
    apple: { clientId: "com.syntheticae.trouvaille", useProperTokenExchange: true },
    google: {
      iOSClientId: "76742759077-g994o9s7e7s9bdj41vqfbqklvaem80mi.apps.googleusercontent.com",
      iOSServerClientId: "76742759077-4trao58vb6q6f3rcphs79bmpedgb5ce5.apps.googleusercontent.com",
      mode: "online",
    },
  }).then(() => undefined).catch((error) => {
    socialInitialization = undefined;
    throw error;
  });
  return socialInitialization;
}

export async function signInWithEmail(email: string, password: string): Promise<CreatorProfile> {
  const sb = getSupabaseClient();
  if (!sb) throw new Error("Email sign-in is unavailable.");
  const { data, error } = await sb.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
  if (error?.code === "email_not_confirmed") {
    throw Object.assign(new Error("Verify your email before signing in."), { code: error.code });
  }
  if (error || !data.user) throw new Error("Couldn’t sign in. Check your email and password.");
  return finishEmailSignIn(sb, data.user);
}

function isEmailSendLimited(error: { code?: string; status?: number }) {
  return error.code === "over_email_send_rate_limit" || error.status === 429;
}

function emailSendLimitedError() {
  return Object.assign(new Error("Wait before resending. If you already received a code, you can enter it now."), {
    code: "over_email_send_rate_limit",
  });
}

export async function signUpWithEmail(email: string, password: string): Promise<CreatorProfile | null> {
  const sb = getSupabaseClient();
  if (!sb) throw new Error("Email sign-up is unavailable.");

  const { data, error } = await sb.auth.signUp({ email: email.trim().toLowerCase(), password });
  if (error?.code === "weak_password") throw new Error("Choose a stronger password and try again.");
  if (error && isEmailSendLimited(error)) throw emailSendLimitedError();
  if (error?.code === "email_address_not_authorized" || error?.code === "signup_disabled") {
    throw new Error("Email sign-up is unavailable right now. Try Apple or Google.");
  }
  // Some Auth configurations report an existing account explicitly. Keep the same UI as an obfuscated response.
  if (error?.code === "user_already_exists" || error?.code === "email_exists") return null;
  if (error) throw new Error("Couldn’t create an account. Try again.");
  if (!data.session || !data.user) return null;
  return finishEmailSignIn(sb, data.user);
}

export async function verifyEmailSignupOtp(email: string, token: string): Promise<CreatorProfile> {
  const sb = getSupabaseClient();
  if (!sb) throw new Error("Email verification is unavailable.");
  const { data, error } = await sb.auth.verifyOtp({ email: email.trim().toLowerCase(), token, type: "email" });
  if (error?.code === "otp_expired") throw new Error("That code is incorrect or expired. Use the most recent email or request a new code.");
  if (error || !data.session || !data.user) throw new Error("Couldn’t verify the code. Try again.");
  return finishEmailSignIn(sb, data.user);
}

export async function resendEmailSignupOtp(email: string): Promise<void> {
  const sb = getSupabaseClient();
  if (!sb) throw new Error("Email verification is unavailable.");
  const { error } = await sb.auth.resend({ type: "signup", email: email.trim().toLowerCase() });
  if (error && isEmailSendLimited(error)) throw emailSendLimitedError();
  if (error) throw new Error("Couldn’t send another code. Try again.");
}

export async function sendPasswordResetCode(email: string): Promise<void> {
  const sb = getSupabaseClient();
  if (!sb) throw new Error("Password reset is unavailable.");
  const { error } = await sb.auth.resetPasswordForEmail(email.trim().toLowerCase());
  if (error && isEmailSendLimited(error)) throw emailSendLimitedError();
  if (error && error.code !== "user_not_found") throw new Error("Couldn’t request a reset code. Try again.");
}

export async function resetPasswordWithCode(email: string, token: string, password: string): Promise<void> {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) throw new Error("Password reset is unavailable.");
  // The recovery session is only for this update. Keep it out of the app's persisted login state.
  const recovery = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { storageKey: "trouvaille-password-recovery", persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await recovery.auth.verifyOtp({ email: email.trim().toLowerCase(), token, type: "recovery" });
  if (error?.code === "otp_expired") throw new Error("That code is incorrect or expired. Use the most recent email or request a new code.");
  if (error || !data.session) throw new Error("Couldn’t verify the reset code. Try again.");

  try {
    const { error: updateError } = await recovery.auth.updateUser({ password });
    if (updateError?.code === "weak_password" || updateError?.code === "same_password") {
      throw new Error("Choose a stronger, different password and request a new reset code.");
    }
    if (updateError) throw new Error("Couldn’t update your password. Request a new reset code and try again.");
  } finally {
    await recovery.auth.signOut({ scope: "local" }).catch(() => undefined);
  }
}

async function finishEmailSignIn(sb: SupabaseClient, user: User): Promise<CreatorProfile> {
  try {
    const name = typeof user.user_metadata.full_name === "string" ? user.user_metadata.full_name : undefined;
    return await loadCreatorProfile(sb, user.id, "email", name, user.email);
  } catch {
    await sb.auth.signOut({ scope: "local" });
    throw new Error("Couldn’t load your profile. Try again.");
  }
}

export async function signInWithGoogle(): Promise<CreatorProfile | null> {
  const sb = getSupabaseClient();
  if (!sb || !isGoogleSignInAvailable) throw new Error("Google sign-in is available in the iOS app.");
  await initializeNativeSocialLogin();
  const { nonce, digest } = await createLoginNonce();
  try {
    const { result } = await SocialLogin.login({ provider: "google", options: { nonce: digest } });
    if (result.responseType !== "online" || !result.idToken) throw new Error("Google returned no identity token.");
    const { data, error } = await sb.auth.signInWithIdToken({ provider: "google", token: result.idToken, nonce });
    if (error) throw error;
    if (!data.user) throw new Error("Google sign-in returned no user.");
    return await loadCreatorProfile(sb, data.user.id, "google", result.profile.name ?? undefined, data.user.email);
  } catch (error) {
    if (/cancel/i.test(String((error as { message?: string })?.message ?? error))) return null;
    throw error;
  }
}

export async function signOutCreator(profile: CreatorProfile | null, clearCachedAppleUser = false) {
  const sb = getSupabaseClient();
  try {
    if (sb && profile && profile.authProvider !== "local") {
      const { error } = await sb.auth.signOut({ scope: "local" });
      if (error) throw error;
    }
  } finally {
    if (clearCachedAppleUser) {
      await SocialLogin.logout({ provider: "apple", clearCachedUserInfo: true }).catch(() => undefined);
    }
    if (profile?.authProvider === "google" || (profile?.authProvider === "apple" && !clearCachedAppleUser)) {
      await SocialLogin.logout({ provider: profile.authProvider }).catch(() => undefined);
    }
  }
}

export async function updateCreatorHandle(
  profile: CreatorProfile,
  newHandleRaw: string,
): Promise<CreatorProfile> {
  const handle = normalizeEditableHandle(newHandleRaw);
  if (!handle) {
    throw new Error("INVALID_HANDLE");
  }
  const sb = getSupabaseClient();
  if (sb && profile.authProvider !== "local") {
    const { error } = await sb
      .from("profiles")
      .update({ handle })
      .eq("id", profile.id);
    if (error) {
      if (isPgUniqueViolation(error)) {
        throw new Error("HANDLE_TAKEN");
      }
      throw error;
    }
  }
  return { ...profile, handle };
}

export async function publishSharedRecipe(input: {
  title: string;
  values: RecipeValues;
  allowRemix: boolean;
  author: CreatorProfile;
  parentRecipe?: LineageRef;
}): Promise<SharedRecipeRecord> {
  const sb = getSupabaseClient();
  if (!isRecipePublishingConfigured || !sb || !input.author.isSignedIn || input.author.authProvider === "local") {
    throw new Error("Recipe publishing is unavailable for this session.");
  }
  const slug = buildRecipeSlug(input.title);
  const title = input.title.trim() || "Untitled Recipe";

  const { data, error } = await sb
      .from("recipes")
      .insert({
        slug,
        title,
        author_id: input.author.id,
        parent_recipe_id: input.parentRecipe?.recipeId ?? null,
        allow_remix: input.allowRemix,
        stock: input.values.stock,
        light: Math.round(input.values.light),
        color: Math.round(input.values.color),
        grain: Math.round(input.values.grain),
        fade: Math.round(input.values.fade),
        date_stamp: input.values.dateStamp,
        engine_version: input.values.engineVersion,
        ...(input.values.tone ? { tone: input.values.tone } : {}),
        ...(input.values.optics ? { optics: input.values.optics } : {}),
        ...(typeof input.values.opticsIntensity === "number" ? { optics_intensity: Math.round(input.values.opticsIntensity) } : {}),
        ...(typeof input.values.halation === "number" ? { halation: Math.round(input.values.halation) } : {}),
        ...(input.values.base ? { base: input.values.base } : {}),
      })
      .select("id, created_at")
      .single();
  if ((input.values.tone || input.values.optics || input.values.base || typeof input.values.opticsIntensity === "number" || typeof input.values.halation === "number") && error?.code === "PGRST204") {
    throw new Error("Publishing this look needs an app service update.", { cause: error });
  }
  if (error || !data) throw new Error("Couldn’t publish the recipe. Try again.", { cause: error });

  return {
    id: data.id,
    slug,
    title,
    authorId: input.author.id,
    authorName: input.author.name,
    authorHandle: input.author.handle,
    parentRecipe: input.parentRecipe,
    values: { ...input.values },
    allowRemix: input.allowRemix,
    remixCount: 0,
    createdAt: data.created_at,
  };
}

export async function fetchSharedRecipeBySlug(
  slug: string,
  localRecipes: SharedRecipeRecord[],
): Promise<SharedRecipeRecord | null> {
  const localHit = localRecipes.find((r) => r.slug === slug);
  if (localHit) return localHit;

  const sb = getSupabaseClient();
  if (!sb) return null;

  const { data, error } = await sb
    .from("recipes")
    .select("*, author:profiles!author_id ( handle, display_name )")
    .eq("slug", slug)
    .maybeSingle();

  if (error || !data) return null;

  let parentRef: LineageRef | undefined;
  if (data.parent_recipe_id) {
    const { data: parentData } = await sb
      .from("recipes")
      .select("id, slug, title, stock, author:profiles!author_id ( handle )")
      .eq("id", data.parent_recipe_id)
      .maybeSingle();
    if (parentData) {
      const pAuth = Array.isArray(parentData.author)
        ? parentData.author[0]
        : parentData.author;
      parentRef = {
        recipeId: parentData.id,
        slug: parentData.slug,
        title: parentData.title,
        authorHandle: pAuth?.handle ?? "creator",
        stock: parentData.stock,
      };
    }
  }

  const authorObj = Array.isArray(data.author) ? data.author[0] : data.author;
  return {
    id: data.id,
    slug: data.slug,
    title: data.title,
    authorId: data.author_id,
    authorName: authorObj?.display_name || "Creator",
    authorHandle: authorObj?.handle || "creator",
    parentRecipe: parentRef,
    values: {
      stock: data.stock,
      base: data.base === "original" ? "original" : undefined,
      tone: getFilmTone(data.tone)?.id,
      optics: parseFilmOptics(data.optics),
      ...(typeof data.optics_intensity === "number" ? { opticsIntensity: Math.max(0, Math.min(100, data.optics_intensity)) } : {}),
      ...(typeof data.halation === "number" ? { halation: Math.max(0, Math.min(100, data.halation)) } : {}),
      light: data.light,
      color: data.color,
      grain: data.grain,
      fade: data.fade,
      dateStamp: Boolean(data.date_stamp),
      engineVersion: data.engine_version === 3 ? 3 : data.engine_version === 2 ? 2 : 1,
    },
    allowRemix: Boolean(data.allow_remix),
    remixCount: Number(data.remix_count ?? 0),
    createdAt: data.created_at,
  };
}

export async function deleteUserAccount(profile: CreatorProfile): Promise<boolean> {
  if (profile.authProvider === "local") return false;
  const sb = getSupabaseClient();
  if (!sb) throw new Error("Account deletion is unavailable.");
  const { data, error: authError } = await sb.auth.getUser();
  if (authError || data.user?.id !== profile.id) throw new Error("Please sign in again.");
  const linkedToApple = profile.authProvider === "apple" || data.user.identities?.some(identity => identity.provider === "apple") === true;
  const { error } = await sb.rpc("delete_user_account");
  if (error) throw error;
  await signOutCreator(profile, linkedToApple).catch(() => undefined);
  return linkedToApple;
}

const APP_CONFIG_STORAGE_KEY = "trouvaille_app_config_v1";
const APP_CONFIG_TTL_MS = 60 * 60 * 1000;
const APP_CONFIG_TIMEOUT_MS = 3000;
const ANON_DEVICE_STORAGE_KEY = "trouvaille_anon_device_v1";
const FUNNEL_ONCE_STORAGE_KEY = "trouvaille_funnel_once_v1";

export interface RemoteAppConfigEntry {
  key: string;
  value: unknown;
  updatedAt: string;
}

export type RemoteAppConfig = Record<string, RemoteAppConfigEntry>;

export interface MonetizationPolicy {
  mode: "open" | "metered";
  exportQuotaEnabled: boolean;
  guestDailyFreeExports: number;
  initialFreeExports: number;
  monthlyFreeExports: number;
  foundingFreeExports: number;
  foundingMaxBuild: number;
  composeInitialFree: number;
  composeMonthlyFree: number;
  customLutFreeLimit: number;
  proCaptureFreeLimit: number;
}

export const DEFAULT_MONETIZATION_POLICY: MonetizationPolicy = {
  mode: "metered",
  exportQuotaEnabled: true,
  guestDailyFreeExports: 3,
  initialFreeExports: 8,
  monthlyFreeExports: 5,
  foundingFreeExports: 20,
  foundingMaxBuild: 45,
  composeInitialFree: 3,
  composeMonthlyFree: 2,
  customLutFreeLimit: 1,
  proCaptureFreeLimit: 3,
};

export type FunnelEventName =
  | "install"
  | "first_capture"
  | "first_export"
  | "paywall_view"
  | "trial_start"
  | "paid"
  | "onboarding_start"
  | "onboarding_complete"
  | "onboarding_skip"
  | "permission_camera"
  | "mode_used"
  | "pro_gate_hit"
  | "recipe_shared"
  | "review_prompt_shown"
  | "export_error"
  | "native_diagnostic";

const ONE_TIME_FUNNEL_EVENTS = new Set<FunnelEventName>([
  "install",
  "first_capture",
  "first_export",
  "onboarding_start",
  "onboarding_complete",
]);
const firedOneTimeEventsMemory = new Set<FunnelEventName>();

interface CachedRemoteAppConfig {
  syncedAt: number;
  config: RemoteAppConfig;
}

let inFlightAppConfigSync: Promise<RemoteAppConfig | null> | null = null;

function clampPolicyInt(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

export function getMonetizationPolicy(config?: RemoteAppConfig | null): MonetizationPolicy {
  const raw = config?.monetization_policy?.value;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...DEFAULT_MONETIZATION_POLICY };
  }
  const record = raw as Record<string, unknown>;
  const rawEnabled = record.export_quota_enabled ?? record.exportQuotaEnabled;
  const exportQuotaEnabled = typeof rawEnabled === "boolean"
    ? rawEnabled
    : record.mode === "metered"
      ? true
      : record.mode === "open"
        ? false
        : DEFAULT_MONETIZATION_POLICY.exportQuotaEnabled;
  const mode: "open" | "metered" = exportQuotaEnabled ? "metered" : "open";

  return {
    mode,
    exportQuotaEnabled,
    guestDailyFreeExports: clampPolicyInt(
      record.guest_daily_free_exports ?? record.guestDailyFreeExports,
      DEFAULT_MONETIZATION_POLICY.guestDailyFreeExports,
      0,
      100,
    ),
    initialFreeExports: clampPolicyInt(
      record.initial_free_exports ?? record.initialFreeExports,
      DEFAULT_MONETIZATION_POLICY.initialFreeExports,
      0,
      500,
    ),
    monthlyFreeExports: clampPolicyInt(
      record.monthly_free_exports ?? record.monthlyFreeExports,
      DEFAULT_MONETIZATION_POLICY.monthlyFreeExports,
      0,
      500,
    ),
    foundingFreeExports: clampPolicyInt(
      record.founding_free_exports ?? record.foundingFreeExports,
      DEFAULT_MONETIZATION_POLICY.foundingFreeExports,
      0,
      500,
    ),
    foundingMaxBuild: clampPolicyInt(
      record.founding_max_build ?? record.foundingMaxBuild,
      DEFAULT_MONETIZATION_POLICY.foundingMaxBuild,
      0,
      100000,
    ),
    composeInitialFree: clampPolicyInt(
      record.compose_initial_free ?? record.composeInitialFree,
      DEFAULT_MONETIZATION_POLICY.composeInitialFree,
      0,
      100,
    ),
    composeMonthlyFree: clampPolicyInt(
      record.compose_monthly_free ?? record.composeMonthlyFree,
      DEFAULT_MONETIZATION_POLICY.composeMonthlyFree,
      0,
      100,
    ),
    customLutFreeLimit: clampPolicyInt(
      record.custom_lut_free_limit ?? record.customLutFreeLimit,
      DEFAULT_MONETIZATION_POLICY.customLutFreeLimit,
      0,
      50,
    ),
    proCaptureFreeLimit: clampPolicyInt(
      record.pro_capture_free_limit ?? record.proCaptureFreeLimit,
      DEFAULT_MONETIZATION_POLICY.proCaptureFreeLimit,
      0,
      100,
    ),
  };
}

function getOrCreateAnonDeviceHash(): string {
  try {
    if (typeof localStorage !== "undefined") {
      const existing = localStorage.getItem(ANON_DEVICE_STORAGE_KEY)?.trim();
      if (existing && existing.length >= 8 && existing.length <= 128) return existing;
    }
  } catch {
    // Ignore storage read failures.
  }

  let generated = "";
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    generated = crypto.randomUUID().replace(/-/g, "");
  } else if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    generated = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  } else {
    generated = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
  }

  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(ANON_DEVICE_STORAGE_KEY, generated);
    }
  } catch {
    // Ignore storage write failures.
  }
  return generated;
}

function hasFiredOneTimeFunnelEvent(event: FunnelEventName): boolean {
  if (firedOneTimeEventsMemory.has(event)) return true;
  try {
    if (typeof localStorage === "undefined") return false;
    const raw = localStorage.getItem(FUNNEL_ONCE_STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) && parsed.includes(event);
  } catch {
    return false;
  }
}

function markOneTimeFunnelEventFired(event: FunnelEventName): void {
  firedOneTimeEventsMemory.add(event);
  try {
    if (typeof localStorage === "undefined") return;
    const raw = localStorage.getItem(FUNNEL_ONCE_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    const list = Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
    if (!list.includes(event)) {
      list.push(event);
      localStorage.setItem(FUNNEL_ONCE_STORAGE_KEY, JSON.stringify(list));
    }
  } catch {
    // Ignore storage failures.
  }
}

const pendingOneTimeEventsMemory = new Set<FunnelEventName>();
const MAX_FUNNEL_META_BYTES = 1800;

export function clampFunnelMeta(meta?: Record<string, unknown>): Record<string, unknown> {
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return {};
  const enc = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;
  const byteLen = (val: Record<string, unknown>) => {
    const json = JSON.stringify(val);
    return enc ? enc.encode(json).length : json.length;
  };
  try {
    if (byteLen(meta) <= MAX_FUNNEL_META_BYTES) return meta;
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(meta)) {
      const candidateVal = typeof value === "string" && value.length > 240 ? value.slice(0, 240) : value;
      const next = { ...out, [key]: candidateVal };
      if (byteLen(next) <= MAX_FUNNEL_META_BYTES - 24) {
        out[key] = candidateVal;
      } else {
        out._truncated = true;
        break;
      }
    }
    return byteLen(out) <= MAX_FUNNEL_META_BYTES ? out : { _truncated: true };
  } catch {
    return {};
  }
}

/**
 * Lightweight, privacy-safe fire-and-forget funnel event logger.
 * Uses a local random device_hash (zero PII), deduplicates one-time install/activation events
 * only after a confirmed HTTP 2xx response, enforces a 3s timeout, and never throws.
 */
export function trackFunnelEvent(event: FunnelEventName, meta?: Record<string, unknown>): void {
  if (!isSupabaseConfigured || !SUPABASE_URL || !SUPABASE_ANON_KEY) return;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  const isOneTime = ONE_TIME_FUNNEL_EVENTS.has(event);
  if (isOneTime) {
    if (hasFiredOneTimeFunnelEvent(event) || pendingOneTimeEventsMemory.has(event)) return;
    pendingOneTimeEventsMemory.add(event);
  }

  const baseUrl = SUPABASE_URL.replace(/\/+$/, "");
  const anonKey = SUPABASE_ANON_KEY;
  const deviceHash = getOrCreateAnonDeviceHash();
  const safeMeta = clampFunnelMeta(meta);

  void (async () => {
    const { signal, cleanup } = createTimeoutSignal(APP_CONFIG_TIMEOUT_MS);
    try {
      const res = await fetch(`${baseUrl}/rest/v1/funnel_events`, {
        method: "POST",
        headers: {
          apikey: anonKey,
          Authorization: `Bearer ${anonKey}`,
          "Content-Type": "application/json",
          Prefer: "return=minimal",
        },
        body: JSON.stringify({
          device_hash: deviceHash,
          event_name: event,
          meta: safeMeta,
        }),
        cache: "no-store",
        signal,
      });
      if (isOneTime && res?.ok) {
        markOneTimeFunnelEventFired(event);
      }
    } catch {
      // Never block or throw on analytics failure.
    } finally {
      if (isOneTime) pendingOneTimeEventsMemory.delete(event);
      cleanup();
    }
  })();
}

function readCachedRemoteAppConfig(): CachedRemoteAppConfig | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(APP_CONFIG_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedRemoteAppConfig>;
    if (
      typeof parsed?.syncedAt !== "number"
      || !Number.isFinite(parsed.syncedAt)
      || !parsed.config
      || typeof parsed.config !== "object"
    ) {
      return null;
    }
    return { syncedAt: parsed.syncedAt, config: parsed.config as RemoteAppConfig };
  } catch {
    return null;
  }
}

function writeCachedRemoteAppConfig(entry: CachedRemoteAppConfig): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(APP_CONFIG_STORAGE_KEY, JSON.stringify(entry));
  } catch {
    // Ignore storage quota or private-mode failures.
  }
}

function createTimeoutSignal(ms: number): { signal: AbortSignal; cleanup: () => void } {
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    return { signal: AbortSignal.timeout(ms), cleanup: () => undefined };
  }
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), ms);
  return { signal: controller.signal, cleanup: () => globalThis.clearTimeout(timer) };
}

export function getCachedRemoteAppConfig(): RemoteAppConfig | null {
  return readCachedRemoteAppConfig()?.config ?? null;
}

/**
 * Lightweight, privacy-safe Layer-1 public config sync.
 * Sends zero PII or auth tokens, throttles to at most once per 1h via localStorage,
 * enforces a 3s timeout, and never throws.
 */
export function syncRemoteAppConfig(): Promise<RemoteAppConfig | null> {
  const cached = readCachedRemoteAppConfig();
  if (!isSupabaseConfigured || !SUPABASE_URL || !SUPABASE_ANON_KEY) {
    return Promise.resolve(cached?.config ?? null);
  }
  const now = Date.now();
  if (cached && now >= cached.syncedAt && now - cached.syncedAt < APP_CONFIG_TTL_MS) {
    return Promise.resolve(cached.config);
  }
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return Promise.resolve(cached?.config ?? null);
  }
  if (inFlightAppConfigSync) {
    return inFlightAppConfigSync;
  }

  const baseUrl = SUPABASE_URL.replace(/\/+$/, "");
  const anonKey = SUPABASE_ANON_KEY;
  const run = (async (): Promise<RemoteAppConfig | null> => {
    const { signal, cleanup } = createTimeoutSignal(APP_CONFIG_TIMEOUT_MS);
    try {
      const response = await fetch(`${baseUrl}/rest/v1/app_config?select=key,value,updated_at`, {
        method: "GET",
        headers: {
          apikey: anonKey,
          Authorization: `Bearer ${anonKey}`,
          Accept: "application/json",
        },
        cache: "no-store",
        signal,
      });
      if (!response.ok) return cached?.config ?? null;
      const rows = (await response.json()) as unknown;
      if (!Array.isArray(rows)) return cached?.config ?? null;
      const config: RemoteAppConfig = {};
      for (const row of rows) {
        if (!row || typeof row !== "object") continue;
        const { key, value, updated_at: updatedAt } = row as {
          key?: unknown;
          value?: unknown;
          updated_at?: unknown;
        };
        if (typeof key !== "string" || !key || typeof updatedAt !== "string") continue;
        config[key] = { key, value, updatedAt };
      }
      writeCachedRemoteAppConfig({ syncedAt: Date.now(), config });
      return config;
    } catch {
      return cached?.config ?? null;
    } finally {
      cleanup();
    }
  })();

  inFlightAppConfigSync = run.finally(() => {
    inFlightAppConfigSync = null;
  });
  return inFlightAppConfigSync;
}
