import { readQuotaKeychain, writeQuotaKeychain } from "./nativeCamera";
import type { MonetizationPolicy } from "./supabase";

const EXPORT_QUOTA_KEY = "trouvaille_export_quota_v1";
const MAX_STORED_IDS = 100;

export interface ExportQuotaLedger {
  firstSeenAt: number;
  isFounding: boolean;
  guestDayKey: string;
  guestDailyIds: string[];
  initialIds: string[];
  monthKey: string;
  monthlyIds: string[];
}

export interface ExportAccessDecision {
  allowed: boolean;
  alreadyExported: boolean;
  showPill: boolean;
  remaining: number | null;
  limit: number | null;
  isLastFree: boolean;
  cycle: "pro" | "open" | "guest-daily" | "initial" | "monthly";
  paywallSource: "guest-daily-quota" | "export-quota" | null;
  pillText: string | null;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatLocalDayKey(now = new Date()): string {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

function formatLocalMonthKey(now = new Date()): string {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}`;
}

function sanitizeIdList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out.length > MAX_STORED_IDS ? out.slice(-MAX_STORED_IDS) : out;
}

export function createEmptyLedger(now = new Date()): ExportQuotaLedger {
  return {
    firstSeenAt: now.getTime(),
    isFounding: false,
    guestDayKey: formatLocalDayKey(now),
    guestDailyIds: [],
    initialIds: [],
    monthKey: formatLocalMonthKey(now),
    monthlyIds: [],
  };
}

export async function loadExportQuotaLedger(now = new Date()): Promise<ExportQuotaLedger> {
  const fallback = createEmptyLedger(now);
  try {
    const raw = await readQuotaKeychain(EXPORT_QUOTA_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<ExportQuotaLedger> | null;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return fallback;
    return {
      firstSeenAt: typeof parsed.firstSeenAt === "number" && Number.isFinite(parsed.firstSeenAt)
        ? parsed.firstSeenAt
        : fallback.firstSeenAt,
      isFounding: parsed.isFounding === true,
      guestDayKey: typeof parsed.guestDayKey === "string" && /^\d{4}-\d{2}-\d{2}$/.test(parsed.guestDayKey)
        ? parsed.guestDayKey
        : fallback.guestDayKey,
      guestDailyIds: sanitizeIdList(parsed.guestDailyIds),
      initialIds: sanitizeIdList(parsed.initialIds),
      monthKey: typeof parsed.monthKey === "string" && /^\d{4}-\d{2}$/.test(parsed.monthKey)
        ? parsed.monthKey
        : fallback.monthKey,
      monthlyIds: sanitizeIdList(parsed.monthlyIds),
    };
  } catch {
    return fallback;
  }
}

export async function saveExportQuotaLedger(ledger: ExportQuotaLedger): Promise<void> {
  const compact: ExportQuotaLedger = {
    firstSeenAt: Number.isFinite(ledger.firstSeenAt) ? ledger.firstSeenAt : Date.now(),
    isFounding: Boolean(ledger.isFounding),
    guestDayKey: ledger.guestDayKey,
    guestDailyIds: sanitizeIdList(ledger.guestDailyIds),
    initialIds: sanitizeIdList(ledger.initialIds),
    monthKey: ledger.monthKey,
    monthlyIds: sanitizeIdList(ledger.monthlyIds),
  };
  try {
    await writeQuotaKeychain(EXPORT_QUOTA_KEY, JSON.stringify(compact));
  } catch {
    // Never fail an export because quota persistence had a transient storage error.
  }
}

export function applyFoundingEligibility(
  ledger: ExportQuotaLedger,
  params: {
    originalAppVersion?: string | null;
    hasExistingLocalRoll: boolean;
    policy: MonetizationPolicy;
  },
): ExportQuotaLedger {
  if (ledger.isFounding) return ledger;

  const parsedBuild = typeof params.originalAppVersion === "string"
    ? Number.parseInt(params.originalAppVersion.trim(), 10)
    : Number.NaN;
  const fromLegacyBuild = Number.isFinite(parsedBuild) && parsedBuild <= params.policy.foundingMaxBuild;

  if (fromLegacyBuild || params.hasExistingLocalRoll || !params.policy.exportQuotaEnabled) {
    return { ...ledger, isFounding: true };
  }
  return ledger;
}

export function evaluateExportAccess(params: {
  ledger: ExportQuotaLedger;
  policy: MonetizationPolicy;
  hasPro: boolean;
  isSignedIn: boolean;
  itemId: string;
  now?: Date;
}): ExportAccessDecision {
  const { ledger, policy, hasPro, isSignedIn, itemId, now = new Date() } = params;

  if (hasPro) {
    return {
      allowed: true,
      alreadyExported: false,
      showPill: false,
      remaining: null,
      limit: null,
      isLastFree: false,
      cycle: "pro",
      paywallSource: null,
      pillText: null,
    };
  }

  if (!isSignedIn) {
    const dayKey = formatLocalDayKey(now);
    const activeDailyIds = ledger.guestDayKey === dayKey ? ledger.guestDailyIds : [];
    const limit = Math.max(0, policy.guestDailyFreeExports);
    const remaining = Math.max(0, limit - activeDailyIds.length);
    const alreadyExported = Boolean(itemId) && activeDailyIds.includes(itemId);

    if (alreadyExported) {
      return {
        allowed: true,
        alreadyExported: true,
        showPill: true,
        remaining,
        limit,
        isLastFree: remaining === 1,
        cycle: "guest-daily",
        paywallSource: null,
        pillText: remaining > 0
          ? (remaining === 1 ? "1 free print left today" : `${remaining} of ${limit} free prints today`)
          : "Free daily limit reached",
      };
    }

    if (remaining > 0) {
      return {
        allowed: true,
        alreadyExported: false,
        showPill: true,
        remaining,
        limit,
        isLastFree: remaining === 1,
        cycle: "guest-daily",
        paywallSource: null,
        pillText: remaining === 1
          ? "1 free print left today"
          : `${remaining} of ${limit} free prints today`,
      };
    }

    return {
      allowed: false,
      alreadyExported: false,
      showPill: true,
      remaining: 0,
      limit,
      isLastFree: false,
      cycle: "guest-daily",
      paywallSource: "guest-daily-quota",
      pillText: `0 of ${limit} free prints today`,
    };
  }

  if (!policy.exportQuotaEnabled) {
    return {
      allowed: true,
      alreadyExported: false,
      showPill: false,
      remaining: null,
      limit: null,
      isLastFree: false,
      cycle: "open",
      paywallSource: null,
      pillText: null,
    };
  }

  const monthKey = formatLocalMonthKey(now);
  const initialLimit = Math.max(0, ledger.isFounding ? policy.foundingFreeExports : policy.initialFreeExports);
  const monthlyLimit = Math.max(0, policy.monthlyFreeExports);
  const activeMonthlyIds = ledger.monthKey === monthKey ? ledger.monthlyIds : [];
  const inInitial = Boolean(itemId) && ledger.initialIds.includes(itemId);
  const inMonthly = Boolean(itemId) && activeMonthlyIds.includes(itemId);
  const inInitialPhase = ledger.initialIds.length < initialLimit;

  if (inInitial || inMonthly) {
    if (inInitialPhase) {
      const remaining = Math.max(0, initialLimit - ledger.initialIds.length);
      return {
        allowed: true,
        alreadyExported: true,
        showPill: true,
        remaining,
        limit: initialLimit,
        isLastFree: remaining === 1,
        cycle: "initial",
        paywallSource: null,
        pillText: remaining === 1 ? "1 free print left" : `${remaining} of ${initialLimit} free prints`,
      };
    }
    const remaining = Math.max(0, monthlyLimit - activeMonthlyIds.length);
    return {
      allowed: true,
      alreadyExported: true,
      showPill: true,
      remaining,
      limit: monthlyLimit,
      isLastFree: remaining === 1,
      cycle: "monthly",
      paywallSource: null,
      pillText: remaining > 0
        ? (remaining === 1 ? "1 free print left this month" : `${remaining} of ${monthlyLimit} prints this month`)
        : "0 prints left this month",
    };
  }

  if (inInitialPhase) {
    const remaining = Math.max(0, initialLimit - ledger.initialIds.length);
    return {
      allowed: true,
      alreadyExported: false,
      showPill: true,
      remaining,
      limit: initialLimit,
      isLastFree: remaining === 1,
      cycle: "initial",
      paywallSource: null,
      pillText: remaining === 1 ? "1 free print left" : `${remaining} of ${initialLimit} free prints`,
    };
  }

  const remaining = Math.max(0, monthlyLimit - activeMonthlyIds.length);
  if (remaining > 0) {
    return {
      allowed: true,
      alreadyExported: false,
      showPill: true,
      remaining,
      limit: monthlyLimit,
      isLastFree: remaining === 1,
      cycle: "monthly",
      paywallSource: null,
      pillText: remaining === 1
        ? "1 free print left this month"
        : `${remaining} of ${monthlyLimit} prints this month`,
    };
  }

  return {
    allowed: false,
    alreadyExported: false,
    showPill: true,
    remaining: 0,
    limit: monthlyLimit,
    isLastFree: false,
    cycle: "monthly",
    paywallSource: "export-quota",
    pillText: "0 prints left this month",
  };
}

export function recordUniqueExport(params: {
  ledger: ExportQuotaLedger;
  policy: MonetizationPolicy;
  hasPro: boolean;
  isSignedIn: boolean;
  itemId: string;
  now?: Date;
}): ExportQuotaLedger {
  const { ledger, policy, hasPro, isSignedIn, itemId, now = new Date() } = params;
  const normalizedId = itemId.trim();
  if (hasPro || !normalizedId) return ledger;

  if (!isSignedIn) {
    const dayKey = formatLocalDayKey(now);
    const activeDailyIds = ledger.guestDayKey === dayKey ? ledger.guestDailyIds : [];
    if (activeDailyIds.includes(normalizedId)) {
      return ledger.guestDayKey === dayKey
        ? ledger
        : { ...ledger, guestDayKey: dayKey, guestDailyIds: activeDailyIds };
    }
    return {
      ...ledger,
      guestDayKey: dayKey,
      guestDailyIds: [...activeDailyIds, normalizedId].slice(-MAX_STORED_IDS),
    };
  }

  if (!policy.exportQuotaEnabled) {
    return ledger;
  }

  const monthKey = formatLocalMonthKey(now);
  const initialLimit = Math.max(0, ledger.isFounding ? policy.foundingFreeExports : policy.initialFreeExports);
  const activeMonthlyIds = ledger.monthKey === monthKey ? ledger.monthlyIds : [];

  if (ledger.initialIds.includes(normalizedId) || activeMonthlyIds.includes(normalizedId)) {
    return ledger.monthKey === monthKey
      ? ledger
      : { ...ledger, monthKey, monthlyIds: activeMonthlyIds };
  }

  if (ledger.initialIds.length < initialLimit) {
    return {
      ...ledger,
      initialIds: [...ledger.initialIds, normalizedId].slice(-MAX_STORED_IDS),
    };
  }

  return {
    ...ledger,
    monthKey,
    monthlyIds: [...activeMonthlyIds, normalizedId].slice(-MAX_STORED_IDS),
  };
}
