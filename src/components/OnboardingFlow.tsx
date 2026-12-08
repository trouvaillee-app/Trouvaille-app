import { useEffect, useRef, useState } from "react";
import { PURCHASES_ERROR_CODE, type PurchasesPackage } from "@revenuecat/purchases-capacitor";
import { Aperture, Camera, Check, Film, ImageUp, LayoutTemplate, LoaderCircle, ShieldCheck, Video } from "lucide-react";
import {
  ANONYMOUS_BILLING_OWNER,
  formatIntroOffer,
  formatMonthlyEquivalent,
  getProPackages,
  isStoreConfigured,
  purchasePro,
  restorePro,
} from "@/lib/proBilling";
import { computeAnnualSavingsPercent } from "@/lib/proCatalog";
import { requestNativeCameraPermission } from "@/lib/nativeCamera";
import { trackFunnelEvent } from "@/lib/supabase";
import { triggerSelectionHaptic } from "@/lib/haptics";
import type { OnboardingCraft } from "@/lib/onboarding";
import "./OnboardingFlow.css";

export interface OnboardingFlowProps {
  ownerId: string | null;
  privacyUrl: string;
  onComplete: (choice: OnboardingCraft) => void;
  onProActivated?: (ownerKey: string, info: { kind: "trial_start" | "paid"; productId: string }) => void;
  onProRestored?: (ownerKey: string) => void;
}

const CRAFT_CARDS: readonly {
  id: OnboardingCraft;
  title: string;
  subtitle: string;
  Icon: typeof Camera;
}[] = [
  {
    id: "film-35mm",
    title: "35mm Film Camera",
    subtitle: "26 analog emulsions & 2D Tone Pad",
    Icon: Camera,
  },
  {
    id: "dual-vlog",
    title: "Dual Cam Vlog",
    subtitle: "Front + rear Metal PiP & Film Live Photos",
    Icon: Video,
  },
  {
    id: "editorial-prints",
    title: "Editorial Prints",
    subtitle: "85+ magazine frames & shareable recipe cards",
    Icon: LayoutTemplate,
  },
];

const TERMS_URL = "https://www.apple.com/legal/internet-services/itunes/dev/stdeula/";

export function OnboardingFlow({
  ownerId,
  privacyUrl,
  onComplete,
  onProActivated,
  onProRestored,
}: OnboardingFlowProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [choice, setChoice] = useState<OnboardingCraft>("film-35mm");
  const [permissionBusy, setPermissionBusy] = useState(false);
  const [packages, setPackages] = useState<PurchasesPackage[]>([]);
  const [loadingPrices, setLoadingPrices] = useState(Boolean(isStoreConfigured));
  const [priceRetryKey, setPriceRetryKey] = useState(0);
  const [purchasing, setPurchasing] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [feedback, setFeedback] = useState("");
  const permissionPendingRef = useRef(false);
  const purchasePendingRef = useRef(false);

  useEffect(() => {
    trackFunnelEvent("onboarding_start");
  }, []);

  useEffect(() => {
    if (!isStoreConfigured) {
      setLoadingPrices(false);
      return;
    }
    let alive = true;
    setLoadingPrices(true);
    if (priceRetryKey > 0) setFeedback("");
    void getProPackages(ownerId)
      .then((items) => {
        if (alive) setPackages(items);
      })
      .catch(() => {
        if (alive) setFeedback("Couldn’t load App Store prices right now.");
      })
      .finally(() => {
        if (alive) setLoadingPrices(false);
      });
    return () => {
      alive = false;
    };
  }, [ownerId, priceRetryKey]);

  const yearlyPkg = packages.find((pkg) => pkg.product.identifier === "trouvaille_pro_yearly");
  const monthlyPkg = packages.find((pkg) => pkg.product.identifier === "trouvaille_pro_monthly");
  const intro = formatIntroOffer(yearlyPkg);
  const monthlyEquiv = formatMonthlyEquivalent(yearlyPkg);
  const annualSavings = computeAnnualSavingsPercent(monthlyPkg?.product.price, yearlyPkg?.product.price);
  const yearlyPrice = yearlyPkg?.product.priceString;

  const offerBadge = intro?.badge ?? (annualSavings ? `SAVE ${annualSavings}%` : "TROUVAILLE PRO");
  const offerMetaParts = [
    monthlyEquiv,
    annualSavings ? `Save ${annualSavings}%` : null,
  ].filter(Boolean);

  const trialCtaLabel = (() => {
    if (purchasing) return "Connecting to App Store…";
    if (intro) {
      return intro.detail === "7-day free trial"
        ? "Start 7-Day Free Trial"
        : `Start ${intro.detail}`;
    }
    return yearlyPrice ? `Continue — ${yearlyPrice}/year` : "Continue with Yearly";
  })();

  const trialCaption = (() => {
    if (!isStoreConfigured) return "App Store purchases are available on iPhone.";
    if (intro && yearlyPrice) {
      const span = intro.detail === "7-day free trial"
        ? "7 days"
        : intro.detail.replace(/\s*free trial$/i, "");
      return `Free for ${span}, then ${yearlyPrice}/year. Cancel anytime.`;
    }
    if (yearlyPrice) {
      return `Billed at ${yearlyPrice}/year. Cancel anytime in Apple ID settings.`;
    }
    return loadingPrices ? "Loading App Store prices…" : "Cancel anytime in Apple ID settings.";
  })();

  const finishOnboarding = () => {
    trackFunnelEvent("onboarding_complete", { craft: choice });
    onComplete(choice);
  };

  const handleEnableCamera = async () => {
    if (permissionPendingRef.current) return;
    permissionPendingRef.current = true;
    setPermissionBusy(true);
    let status: "granted" | "denied" | "restricted" = "denied";
    try {
      status = await requestNativeCameraPermission();
    } finally {
      trackFunnelEvent("permission_camera", { status });
      permissionPendingRef.current = false;
      setPermissionBusy(false);
      setStep(3);
    }
  };

  const handleStartTrial = async () => {
    if (purchasePendingRef.current || !yearlyPkg || !isStoreConfigured) return;
    purchasePendingRef.current = true;
    setPurchasing(true);
    setFeedback("");
    try {
      const unlocked = await purchasePro(ownerId, yearlyPkg);
      if (unlocked) {
        const ownerKey = ownerId ?? ANONYMOUS_BILLING_OWNER;
        onProActivated?.(ownerKey, {
          kind: intro ? "trial_start" : "paid",
          productId: yearlyPkg.product.identifier,
        });
        finishOnboarding();
      } else {
        setFeedback("The App Store hasn’t confirmed access yet. You can continue free and restore later.");
      }
    } catch (error) {
      const failure = error as { code?: string | number; userCancelled?: boolean } | null;
      const code = String(failure?.code);
      if (!failure?.userCancelled && code !== PURCHASES_ERROR_CODE.PURCHASE_CANCELLED_ERROR) {
        setFeedback("Couldn’t complete the App Store request. Try again or continue free.");
      }
    } finally {
      purchasePendingRef.current = false;
      setPurchasing(false);
    }
  };

  const handleRestore = async () => {
    if (purchasePendingRef.current || !isStoreConfigured) return;
    purchasePendingRef.current = true;
    setRestoring(true);
    setFeedback("");
    try {
      const restored = await restorePro(ownerId);
      if (restored) {
        onProRestored?.(ownerId ?? ANONYMOUS_BILLING_OWNER);
        finishOnboarding();
      } else {
        setFeedback("No active Trouvaille Pro purchase was found.");
      }
    } catch {
      setFeedback("Couldn’t restore purchases right now. Try again.");
    } finally {
      purchasePendingRef.current = false;
      setRestoring(false);
    }
  };

  return (
    <main className="onboarding-flow" aria-label="Welcome to Trouvaille">
      <header className="onboarding-header">
        <span className="onboarding-brand">Trouvaille</span>
        <div className="onboarding-progress" aria-label={`Step ${step} of 3`}>
          {([1, 2, 3] as const).map((dot) => (
            <span
              key={dot}
              className="onboarding-dot"
              data-active={dot === step}
              data-done={dot < step}
            />
          ))}
        </div>
      </header>

      {step === 1 && (
        <section className="onboarding-stage">
          <div className="onboarding-body">
            <p className="onboarding-kicker">Step 1 of 3</p>
            <h1 className="onboarding-heading">Shoot on film. Finish the piece.</h1>
            <p className="onboarding-copy">
              Pick where you want to start. We’ll load your starter film stock and open your darkroom ready to go.
            </p>
            <div className="onboarding-cards" role="radiogroup" aria-label="Choose your craft">
              {CRAFT_CARDS.map(({ id, title, subtitle, Icon }) => {
                const selected = choice === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className="onboarding-card"
                    onClick={() => {
                      setChoice(id);
                      void triggerSelectionHaptic();
                    }}
                  >
                    <span className="onboarding-card-icon" aria-hidden="true">
                      <Icon size={19} strokeWidth={1.7} />
                    </span>
                    <span className="onboarding-card-text">
                      <strong>{title}</strong>
                      <small>{subtitle}</small>
                    </span>
                    <span className="onboarding-radio" aria-hidden="true">
                      {selected && <Check size={12} strokeWidth={2.6} />}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="onboarding-actions">
            <button
              type="button"
              className="onboarding-primary-btn"
              onClick={() => {
                void triggerSelectionHaptic();
                setStep(2);
              }}
            >
              Continue
            </button>
          </div>
        </section>
      )}

      {step === 2 && (
        <section className="onboarding-stage">
          <div className="onboarding-body">
            <p className="onboarding-kicker">Step 2 of 3</p>
            <div className="onboarding-emblem" aria-hidden="true">
              <ShieldCheck size={26} strokeWidth={1.6} />
            </div>
            <h1 className="onboarding-heading">Quiet by design.</h1>
            <p className="onboarding-copy">
              Trouvaille only requests camera access for your live 35mm preview and capture. You can change this anytime in iOS Settings.
            </p>
            <p className="onboarding-privacy-note">
              All film grading runs 100% on-device. Zero photos are ever uploaded.
            </p>
          </div>

          <div className="onboarding-actions">
            <button
              type="button"
              className="onboarding-primary-btn"
              disabled={permissionBusy}
              onClick={() => void handleEnableCamera()}
            >
              {permissionBusy && <LoaderCircle className="onboarding-spinner" size={16} aria-hidden="true" />}
              <span>{permissionBusy ? "Requesting Camera…" : "Enable Camera"}</span>
            </button>
            <button
              type="button"
              className="onboarding-secondary-btn"
              disabled={permissionBusy}
              onClick={() => {
                void triggerSelectionHaptic();
                trackFunnelEvent("onboarding_skip", { step: 2 });
                setStep(3);
              }}
            >
              Not now
            </button>
          </div>
        </section>
      )}

      {step === 3 && (
        <section className="onboarding-stage">
          <div className="onboarding-body">
            <p className="onboarding-kicker">Step 3 of 3</p>
            <h1 className="onboarding-heading">Try the full darkroom free.</h1>
            <ul className="onboarding-benefits" aria-label="Trouvaille Pro benefits">
              <li>
                <Film size={16} aria-hidden="true" />
                <span>26 film emulsions &amp; 85+ editorial templates</span>
              </li>
              <li>
                <Aperture size={16} aria-hidden="true" />
                <span>12–48MP RAW Fusion &amp; 10-bit Apple Log</span>
              </li>
              <li>
                <ImageUp size={16} aria-hidden="true" />
                <span>Unlimited clean exports — zero watermarks</span>
              </li>
            </ul>

            <div className="onboarding-offer-card">
              <div className="onboarding-offer-meta">
                <span className="onboarding-offer-badge">{offerBadge}</span>
                <strong className="onboarding-offer-price">
                  {yearlyPrice
                    ? `${yearlyPrice}/year`
                    : loadingPrices
                      ? "Loading…"
                      : isStoreConfigured
                        ? "Unavailable"
                        : "iPhone App Store"}
                </strong>
              </div>
              {offerMetaParts.length > 0 && (
                <span className="onboarding-offer-sub">{offerMetaParts.join(" · ")}</span>
              )}
              {!loadingPrices && isStoreConfigured && !yearlyPkg && (
                <button
                  type="button"
                  className="onboarding-retry-btn"
                  disabled={purchasing || restoring}
                  onClick={() => {
                    void triggerSelectionHaptic();
                    setPriceRetryKey((prev) => prev + 1);
                  }}
                >
                  Refresh prices
                </button>
              )}
            </div>

            {feedback && (
              <p role="status" className="onboarding-feedback">
                {feedback}
              </p>
            )}
          </div>

          <div className="onboarding-actions">
            <button
              type="button"
              className="onboarding-primary-btn"
              disabled={loadingPrices || purchasing || restoring || !isStoreConfigured || !yearlyPkg}
              onClick={() => void handleStartTrial()}
            >
              {purchasing && <LoaderCircle className="onboarding-spinner" size={16} aria-hidden="true" />}
              <span>{trialCtaLabel}</span>
            </button>
            <p className="onboarding-caption">{trialCaption}</p>
            <button
              type="button"
              className="onboarding-secondary-btn"
              disabled={purchasing || restoring}
              onClick={() => {
                void triggerSelectionHaptic();
                finishOnboarding();
              }}
            >
              Continue Free
            </button>
            <div className="onboarding-legal">
              <p>
                Subscription renews automatically unless canceled at least 24 hours before the end of the trial or billing period in your Apple Account settings.
              </p>
              <div className="onboarding-legal-links">
                <button
                  type="button"
                  className="onboarding-legal-btn"
                  disabled={purchasing || restoring || !isStoreConfigured}
                  onClick={() => void handleRestore()}
                >
                  {restoring ? "Restoring…" : "Restore Purchases"}
                </button>
                <a href={TERMS_URL} target="_blank" rel="noreferrer">
                  Terms of Use
                </a>
                <a href={privacyUrl} target="_blank" rel="noreferrer">
                  Privacy Policy
                </a>
              </div>
            </div>
          </div>
        </section>
      )}
    </main>
  );
}
