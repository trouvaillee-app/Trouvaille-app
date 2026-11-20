import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Capacitor } from "@capacitor/core";
import { SignInWithApple } from "@capacitor-community/apple-sign-in";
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

export function sanitizeHandle(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/^@+/, "")
    .replace(/[^a-z0-9._]/g, "")
    .slice(0, 24);
  return cleaned.length >= 2 ? cleaned : `film.${Math.floor(100 + Math.random() * 899)}`;
}

export function generateDefaultHandle(nameOrEmail?: string): string {
  const baseSource = nameOrEmail?.includes("@")
    ? nameOrEmail.split("@")[0]
    : nameOrEmail ?? "creator";
  const base = sanitizeHandle(baseSource).slice(0, 14);
  const suffix = Math.random().toString(36).slice(2, 5);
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
 * Lazy Sign in with Apple triggered only when sharing a recipe or opening Profile sign-in.
 * On native iOS uses SignInWithApple + Supabase signInWithIdToken; in web preview creates
 * a local creator handle if Supabase isn't configured yet so the Share loop works end-to-end.
 */
export async function signInWithAppleLazy(): Promise<CreatorProfile | null> {
  const sb = getSupabaseClient();

  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === "ios") {
    try {
      const apple = await SignInWithApple.authorize({
        clientId: "com.syntheticae.trouvaille",
        redirectURI: SUPABASE_URL ? `${SUPABASE_URL}/auth/v1/callback` : "",
        scopes: "email name",
      });

      const identityToken = apple.response?.identityToken;
      if (!identityToken) {
        throw new Error("No identity token returned from Apple.");
      }

      const given = apple.response?.givenName ?? "";
      const family = apple.response?.familyName ?? "";
      const displayName = [given, family].filter(Boolean).join(" ").trim() || "Creator";

      if (sb) {
        const { data, error } = await sb.auth.signInWithIdToken({
          provider: "apple",
          token: identityToken,
        });
        if (error) throw error;
        const userId = data.user?.id ?? `apple_${Date.now()}`;
        const existing = await sb
          .from("profiles")
          .select("handle, display_name")
          .eq("id", userId)
          .maybeSingle();

        const handle =
          existing.data?.handle ??
          generateDefaultHandle(displayName || data.user?.email);

        if (!existing.data) {
          await sb.from("profiles").insert({
            id: userId,
            handle,
            display_name: displayName,
          });
        }

        return {
          id: userId,
          name: existing.data?.display_name || displayName,
          handle,
          isSignedIn: true,
          authProvider: "apple",
        };
      }

      return {
        id: `apple_${Date.now()}`,
        name: displayName,
        handle: generateDefaultHandle(displayName),
        isSignedIn: true,
        authProvider: "apple",
      };
    } catch (err: any) {
      const msg = String(err?.message ?? "").toLowerCase();
      if (msg.includes("cancel") || err?.code === "1001") {
        return null;
      }
      throw err;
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
      const handle = prof?.handle ?? generateDefaultHandle(u.email);
      if (!prof) {
        await sb.from("profiles").insert({
          id: u.id,
          handle,
          display_name: u.user_metadata?.full_name || "Creator",
        });
      }
      return {
        id: u.id,
        name: prof?.display_name || u.user_metadata?.full_name || "Creator",
        handle,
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

export async function updateCreatorHandle(
  profile: CreatorProfile,
  newHandleRaw: string,
): Promise<CreatorProfile> {
  const handle = sanitizeHandle(newHandleRaw);
  const sb = getSupabaseClient();
  if (sb && profile.authProvider === "apple") {
    const { error } = await sb
      .from("profiles")
      .update({ handle })
      .eq("id", profile.id);
    if (error) throw error;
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
  if (!isRecipePublishingConfigured || !sb || !input.author.isSignedIn || input.author.authProvider !== "apple") {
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
        ...(input.values.base ? { base: input.values.base } : {}),
      })
      .select("id, created_at")
      .single();
  if ((input.values.tone || input.values.optics || input.values.base || typeof input.values.opticsIntensity === "number") && error?.code === "PGRST204") {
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
      light: data.light,
      color: data.color,
      grain: data.grain,
      fade: data.fade,
      dateStamp: Boolean(data.date_stamp),
      engineVersion: 1,
    },
    allowRemix: Boolean(data.allow_remix),
    remixCount: Number(data.remix_count ?? 0),
    createdAt: data.created_at,
  };
}

export async function deleteUserAccount(profile: CreatorProfile | null): Promise<void> {
  const sb = getSupabaseClient();
  if (sb && profile?.authProvider === "apple") {
    const { error } = await sb.rpc("delete_user_account");
    if (error) throw error;
    await sb.auth.signOut();
  }
}
