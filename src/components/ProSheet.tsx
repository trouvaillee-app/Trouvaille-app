import { useEffect, useRef, useState } from "react";
import { PURCHASES_ERROR_CODE, type PurchasesPackage } from "@revenuecat/purchases-capacitor";
import { Aperture, ArrowUpRight, Check, Film, ImageUp, LoaderCircle } from "lucide-react";
import {
  ANONYMOUS_BILLING_OWNER,
  MANAGE_APP_STORE_SUBSCRIPTIONS_URL,
  PRO_PLANS,
  formatIntroOffer,
  formatMonthlyEquivalent,
  getProPackages,
  isStoreConfigured,
  purchasePro,
  restorePro,
} from "@/lib/proBilling";
import { computeAnnualSavingsPercent, type ProPaywallContext } from "@/lib/proCatalog";
import { triggerSelectionHaptic } from "@/lib/haptics";
import { GlassSheet } from "./GlassSheet";
import "./ProSheet.css";

type PlanId = (typeof PRO_PLANS)[number]["id"];

const PLAN_ORDER: readonly PlanId[] = [
  "trouvaille_pro_yearly",
  "trouvaille_pro_monthly",
  "trouvaille_pro_lifetime",
];

function getHeroCopy(context?: ProPaywallContext | null): { title: string; subtitle: string } {
  const hasRemaining = typeof context?.remaining === "number" && context.remaining > 0;
  switch (context?.source) {
    case "guest-daily-quota": {
      const limit = context.limit ?? 3;
      return {
        title: hasRemaining ? "Unlock Unlimited Prints" : `Today’s ${limit} Free Prints Used`,
        subtitle: "Unlock Trouvaille Pro for unlimited full-resolution prints and all 26 film emulsions.",
      };
    }
    case "export-quota":
      return {
        title: hasRemaining ? "Unlock Unlimited Prints" : "Your Free Film Roll is Complete",
        subtitle: "Unlock unlimited clean exports, full source resolution, and zero watermarks.",
      };
    case "highres":
      return {
        title: "Export Full Source Resolution",
        subtitle: "Save photos at native 12–48MP and 1920px 10-bit HEVC cinema video.",
      };
    case "compose-quota":
      return {
        title: hasRemaining ? "Unlimited Editorial Prints" : "Free Editorial Prints Used",
        subtitle: "Unlock Trouvaille Pro for unlimited prints across all 110+ editorial templates.",
      };
    case "custom-lut-quota":
      return {
        title: "Free Custom LUT Used",
        subtitle: "Import unlimited 3D .cube cinema LUTs into your on-device darkroom with Pro.",
      };
    case "pro-capture-quota":
      return {
        title: context.itemName ? `${context.itemName} Free Trial Complete` : "Free Pro Captures Used",
        subtitle: "Unlock unlimited 24–48MP RAW Fusion and 10-bit Apple Log cinema capture.",
      };
    case "onboarding":
      return {
        title: "Start Your 7-Day Free Trial",
        subtitle: "Try every film stock, editorial template, and 48MP RAW Fusion free for 7 days.",
      };
    default:
      return {
        title: "",
        subtitle: "12–48MP prints, 26 film emulsions & 110+ editorial templates.",
      };
  }
}

export function ProSheet({
  ownerId,
  active,
  context,
  appearance,
  privacyUrl,
  onClose,
  onStatus,
  onActivated,
}: {
  ownerId: string | null;
  active: boolean;
  context?: ProPaywallContext | null;
  appearance: "dark" | "light";
  privacyUrl: string;
  onClose: () => void;
  onStatus: (ownerKey: string, active: boolean) => void;
  onActivated?: (info: { kind: "trial_start" | "paid"; productId: string }) => void;
}) {
  const orderedPlans = [...PRO_PLANS].sort(
    (a, b) => PLAN_ORDER.indexOf(a.id) - PLAN_ORDER.indexOf(b.id),
  );
  const defaultPlanId: PlanId =
    orderedPlans.find((plan) => plan.id === "trouvaille_pro_yearly")?.id ??
    orderedPlans[0]?.id ??
    "trouvaille_pro_yearly";

  const [selectedPlanId, setSelectedPlanId] = useState<PlanId>(defaultPlanId);
  const [packages, setPackages] = useState<PurchasesPackage[]>([]);
  const [loading, setLoading] = useState(Boolean(isStoreConfigured && !active));
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState<"purchase" | "restore" | null>(null);
  const [activation, setActivation] = useState<"purchase" | "restore" | null>(null);
  const [message, setMessage] = useState("");
  const pending = useRef(false);

  const ownerKey = ownerId ?? ANONYMOUS_BILLING_OWNER;

  useEffect(() => {
    if (!isStoreConfigured || active) {
      setLoading(false);
      return;
    }
    let live = true;
    setLoading(true);
    void getProPackages(ownerId)
      .then((items) => {
        if (live) setPackages(items);
      })
      .catch(() => {
        if (live) setMessage("Couldn’t load App Store prices. Try again.");
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [ownerId, reload, active]);

  const run = async (item?: PurchasesPackage) => {
    if (pending.current) return;
    pending.current = true;
    const operation = item ? "purchase" : "restore";
    setBusy(operation);
    setMessage("");
    try {
      const unlocked = item ? await purchasePro(ownerId, item) : await restorePro(ownerId);
      onStatus(ownerKey, unlocked);
      if (unlocked) {
        setActivation(operation);
        if (item) {
          const isTrial = Boolean(formatIntroOffer(item));
          onActivated?.({
            kind: isTrial ? "trial_start" : "paid",
            productId: item.product.identifier,
          });
        }
      } else {
        setMessage(
          item
            ? "The App Store hasn’t confirmed access yet. Try Restore Purchases later."
            : "No active Trouvaille Pro purchase was found.",
        );
      }
    } catch (error) {
      const failure = error as { code?: string | number; userCancelled?: boolean } | null;
      const code = String(failure?.code);
      if (
        code === PURCHASES_ERROR_CODE.RECEIPT_ALREADY_IN_USE_ERROR ||
        code === PURCHASES_ERROR_CODE.RECEIPT_IN_USE_BY_OTHER_SUBSCRIBER_ERROR
      ) {
        setMessage(
          "This purchase is linked to another Trouvaille account. Sign in to the account used when you purchased Pro.",
        );
      } else if (!failure?.userCancelled && code !== PURCHASES_ERROR_CODE.PURCHASE_CANCELLED_ERROR) {
        setMessage("Couldn’t complete the App Store request. Try again.");
      }
    } finally {
      pending.current = false;
      setBusy(null);
    }
  };

  const hero = getHeroCopy(context);
  const monthlyPkg = packages.find((candidate) => candidate.product.identifier === "trouvaille_pro_monthly");
  const yearlyPkg = packages.find((candidate) => candidate.product.identifier === "trouvaille_pro_yearly");
  const annualSavings = computeAnnualSavingsPercent(monthlyPkg?.product.price, yearlyPkg?.product.price);
  const selectedPackage = packages.find((candidate) => candidate.product.identifier === selectedPlanId);
  const selectedIntro = selectedPlanId === "trouvaille_pro_yearly" ? formatIntroOffer(selectedPackage) : null;
  const selectedPrice = selectedPackage?.product.priceString;

  const ctaLabel = (() => {
    if (busy === "purchase") return "Connecting to App Store…";
    if (selectedPlanId === "trouvaille_pro_yearly") {
      if (selectedIntro) {
        return selectedIntro.detail === "7-day free trial"
          ? "Start 7-Day Free Trial"
          : `Start ${selectedIntro.detail}`;
      }
      return selectedPrice ? `Continue — ${selectedPrice}/year` : "Continue with Yearly";
    }
    if (selectedPlanId === "trouvaille_pro_monthly") {
      return selectedPrice ? `Subscribe — ${selectedPrice}/month` : "Continue with Monthly";
    }
    return selectedPrice ? `Unlock Forever — ${selectedPrice}` : "Unlock Lifetime";
  })();

  const ctaCaption = (() => {
    if (!isStoreConfigured) return "App Store purchases are available on iPhone.";
    if (selectedPlanId === "trouvaille_pro_yearly" && selectedIntro && selectedPrice) {
      const trialSpan = selectedIntro.detail === "7-day free trial"
        ? "7 days"
        : selectedIntro.detail.replace(/\s*free trial$/i, "");
      return `Free for ${trialSpan}, then ${selectedPrice}/year. Cancel anytime.`;
    }
    if (selectedPlanId === "trouvaille_pro_yearly" && selectedPrice) {
      return `Billed at ${selectedPrice}/year. Cancel anytime in Apple ID settings.`;
    }
    if (selectedPlanId === "trouvaille_pro_monthly" && selectedPrice) {
      return `Billed at ${selectedPrice}/month. Cancel anytime in Apple ID settings.`;
    }
    if (selectedPlanId === "trouvaille_pro_lifetime" && selectedPrice) {
      return `One-time payment of ${selectedPrice}. No subscription.`;
    }
    return loading ? "Loading App Store prices…" : "Cancel anytime in Apple ID settings.";
  })();

  return (
    <GlassSheet
      title={
        activation === "purchase"
          ? "Welcome to Pro"
          : activation === "restore"
            ? "Pro restored"
            : "Trouvaille Pro"
      }
      appearance={appearance}
      className="pro-sheet"
      onClose={() => {
        if (!pending.current) onClose();
      }}
    >
      <div className="pro-content">
        {!active && !activation && (
          <div className="pro-hero">
            {hero.title && <h3 className="pro-hero-title">{hero.title}</h3>}
            <p className="pro-hero-sub">{hero.subtitle}</p>
          </div>
        )}

        {activation && (
          <p className="pro-activation" role="status">
            <Check size={18} aria-hidden="true" />
            <span>Trouvaille Pro is active on this device.</span>
          </p>
        )}

        <ul className="pro-benefits" aria-label="Trouvaille Pro benefits">
          <li>
            <ImageUp size={14} aria-hidden="true" />
            <span>Native 12–48MP photos &amp; 10-bit HEVC reels</span>
          </li>
          <li>
            <Aperture size={14} aria-hidden="true" />
            <span>26 film emulsions, 14 optics &amp; custom .cube LUTs</span>
          </li>
          <li>
            <Film size={14} aria-hidden="true" />
            <span>Unlimited clean prints across 110+ editorial templates</span>
          </li>
        </ul>

        {busy && (
          <div className="pro-progress" role="status">
            <LoaderCircle className="pro-spinner" size={18} aria-hidden="true" />
            <span>
              <strong>{busy === "restore" ? "Checking your purchases" : "Waiting for the App Store"}</strong>
              <small>
                {busy === "restore"
                  ? "Looking for Pro on this Apple Account."
                  : "Complete the purchase in the App Store prompt."}
              </small>
            </span>
          </div>
        )}

        {message && (
          <p role="status" className="pro-feedback">
            {message}
          </p>
        )}

        {active || activation ? (
          <a
            className="control-primary pro-manage"
            href={MANAGE_APP_STORE_SUBSCRIPTIONS_URL}
            target="_blank"
            rel="noreferrer"
          >
            Manage subscription <ArrowUpRight size={16} aria-hidden="true" />
          </a>
        ) : (
          <>
            <div className="pro-plans" role="radiogroup" aria-label="Trouvaille Pro plans">
              {orderedPlans.map((plan) => {
                const item = packages.find((candidate) => candidate.product.identifier === plan.id);
                const selected = selectedPlanId === plan.id;
                const isYearly = plan.id === "trouvaille_pro_yearly";
                const isLifetime = plan.id === "trouvaille_pro_lifetime";
                const intro = isYearly ? formatIntroOffer(item) : null;
                const monthlyEquiv = isYearly ? formatMonthlyEquivalent(item) : null;
                const priceLabel = isStoreConfigured
                  ? (item?.product.priceString ?? (loading ? "…" : "Unavailable"))
                  : "iPhone";
                const planSub = isYearly
                  ? intro
                    ? (monthlyEquiv && annualSavings
                        ? `${monthlyEquiv} · Save ${annualSavings}%`
                        : monthlyEquiv
                          ? `${monthlyEquiv} · 7d free`
                          : annualSavings
                            ? `Save ${annualSavings}%`
                            : "per year")
                    : (monthlyEquiv ?? "per year")
                  : isLifetime
                    ? "pay once"
                    : "per month";
                const planTag = isYearly
                  ? (intro ? intro.badge : annualSavings ? `SAVE ${annualSavings}%` : null)
                  : isLifetime
                    ? "Once"
                    : null;

                return (
                  <button
                    key={plan.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className="pro-plan-card"
                    disabled={busy !== null}
                    onClick={() => {
                      setSelectedPlanId(plan.id);
                      void triggerSelectionHaptic();
                    }}
                  >
                    <span className="pro-plan-top">
                      <strong>{plan.label}</strong>
                      {planTag && <span className="pro-plan-tag">{planTag}</span>}
                    </span>
                    <span className="pro-plan-price">
                      <strong>{priceLabel}</strong>
                      <small>{planSub}</small>
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="pro-cta-stack">
              <button
                type="button"
                className="pro-cta-btn"
                disabled={busy !== null || !isStoreConfigured || !selectedPackage}
                onClick={() => {
                  if (selectedPackage) void run(selectedPackage);
                }}
              >
                {busy === "purchase" && <LoaderCircle className="pro-spinner" size={16} aria-hidden="true" />}
                <span>{ctaLabel}</span>
              </button>
              <p className="pro-cta-caption">{ctaCaption}</p>
            </div>
          </>
        )}

        <div className="pro-footer">
          {!active && !activation && isStoreConfigured && (
            <div className="pro-footer-actions">
              <button
                type="button"
                className="pro-restore-link"
                disabled={busy !== null}
                onClick={() => void run()}
              >
                {busy === "restore" ? "Restoring…" : "Restore Purchases"}
              </button>
              {packages.length < orderedPlans.length && !loading && (
                <button
                  type="button"
                  className="pro-restore-link"
                  disabled={busy !== null}
                  onClick={() => {
                    setLoading(true);
                    setMessage("");
                    setReload((count) => count + 1);
                  }}
                >
                  Refresh prices
                </button>
              )}
            </div>
          )}

          {!active && !activation && (
            <p className="pro-note">
              Subscriptions renew automatically unless canceled at least 24 hours before the end of the current period in your Apple Account settings. Lifetime is a single one-time purchase.
            </p>
          )}

          <div className="pro-links">
            {!active && !activation && (
              <a href={MANAGE_APP_STORE_SUBSCRIPTIONS_URL} target="_blank" rel="noreferrer">
                Manage subscription
              </a>
            )}
            <a
              href="https://www.apple.com/legal/internet-services/itunes/dev/stdeula/"
              target="_blank"
              rel="noreferrer"
            >
              Terms of Use
            </a>
            <a href={privacyUrl} target="_blank" rel="noreferrer">
              Privacy Policy
            </a>
          </div>
        </div>
      </div>
    </GlassSheet>
  );
}
