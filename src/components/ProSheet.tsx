import { useEffect, useRef, useState } from "react";
import { PURCHASES_ERROR_CODE, type PurchasesPackage } from "@revenuecat/purchases-capacitor";
import { Aperture, ArrowUpRight, Check, Film, ImageUp, LayoutTemplate, LoaderCircle } from "lucide-react";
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
import type { ProPaywallContext } from "@/lib/proCatalog";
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
  const item = context?.itemName?.trim();
  switch (context?.source) {
    case "stock":
      return {
        title: item ? `Unlock ${item} & the Full Atelier` : "Unlock the Full Film Atelier",
        subtitle: "Shoot and export with all 19 curated emulsions, editorial washes, and custom LUTs.",
      };
    case "wash":
      return {
        title: item ? `Unlock ${item} & Editorial Washes` : "Unlock Editorial Washes",
        subtitle: "Layer subtle darkroom toning over any stock in Camera, Develop, and Compose.",
      };
    case "optic":
      return {
        title: item ? `Unlock ${item} & 9 Cinema Optics` : "Unlock 9 Cinema Optics",
        subtitle: "Helios 58 swirl, red-layer Halation, Anamorphic streaks, and full optical craft.",
      };
    case "dual":
      return {
        title: "Stack Multi-Layer Optics & Looks",
        subtitle: "Combine Leaks, Flare, and Lens optics simultaneously in Camera and Develop.",
      };
    case "frame":
      return {
        title: item ? `Unlock ${item} & All 70 Frames` : "Unlock All 70 Editorial Frames",
        subtitle: "Export every editorial layout, contact sheet, journal, and cinema poster in Compose.",
      };
    case "video":
      return {
        title: item ? `Unlock ${item} & Analog Cinema` : "Unlock Analog Cinema Reels",
        subtitle: "Record authentic Super-8, 16mm, Hi8, and 24fps Cinema reels with gate weave.",
      };
    case "lut":
      return {
        title: "Import Custom .cube LUTs",
        subtitle: "Bring your own 3D color grades into live viewfinder, Develop, and video reels.",
      };
    case "superraw":
      return {
        title: "Shoot True Bayer SuperRAW",
        subtitle: "Capture unsharpened 12–48MP native sensor data with zero phone-ISP over-processing.",
      };
    case "highres":
      return {
        title: "Export Full Source Resolution",
        subtitle: "Save full-resolution stills and 1080p graded cinema reels without downscaling.",
      };
    case "saved-looks":
      return {
        title: "Save Unlimited Custom Looks",
        subtitle: "Build and organize an unlimited personal library of film recipes and .cube LUTs.",
      };
    default:
      return {
        title: "The Complete Analog Atelier",
        subtitle: "Every curated film stock, GPU optic, editorial frame, and full-res workflow.",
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
}: {
  ownerId: string | null;
  active: boolean;
  context?: ProPaywallContext | null;
  appearance: "dark" | "light";
  privacyUrl: string;
  onClose: () => void;
  onStatus: (ownerKey: string, active: boolean) => void;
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
            <h3 className="pro-hero-title">{hero.title}</h3>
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
            <span className="pro-benefit-icon"><Film size={15} aria-hidden="true" /></span>
            <span>
              <strong>19 Curated Stocks &amp; Washes</strong>
              <small>Solis, Kyoto, Alabaster, Nocturne &amp; full atelier.</small>
            </span>
          </li>
          <li>
            <span className="pro-benefit-icon"><Aperture size={15} aria-hidden="true" /></span>
            <span>
              <strong>14 GPU Optics &amp; Layering</strong>
              <small>Helios 58, Halation, Anamorphic &amp; multi-stacking.</small>
            </span>
          </li>
          <li>
            <span className="pro-benefit-icon"><LayoutTemplate size={15} aria-hidden="true" /></span>
            <span>
              <strong>70 Editorial Frames &amp; Cinema</strong>
              <small>Super-8, 16mm, Hi8 reels &amp; full template archive.</small>
            </span>
          </li>
          <li>
            <span className="pro-benefit-icon"><ImageUp size={15} aria-hidden="true" /></span>
            <span>
              <strong>SuperRAW, .cube &amp; Full-Res</strong>
              <small>Native 12–48MP capture, custom LUTs &amp; unlimited looks.</small>
            </span>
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
                    <span className="pro-plan-radio" aria-hidden="true">
                      {selected && <Check size={11} strokeWidth={3} />}
                    </span>
                    <span className="pro-plan-main">
                      <span className="pro-plan-head">
                        <strong>{plan.label}</strong>
                        {isYearly && (
                          <span className="pro-plan-badge">{intro?.badge ?? "BEST VALUE"}</span>
                        )}
                        {isYearly && <span className="pro-plan-tag">SAVE 58%</span>}
                        {isLifetime && <span className="pro-plan-tag">PAY ONCE</span>}
                      </span>
                      <span className="pro-plan-term">{plan.term}</span>
                    </span>
                    <span className="pro-plan-price">
                      <strong>{priceLabel}</strong>
                      {monthlyEquiv && <small>{monthlyEquiv}</small>}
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
