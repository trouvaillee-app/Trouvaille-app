import { useEffect, useRef, useState } from "react";
import { PURCHASES_ERROR_CODE, type PurchasesPackage } from "@revenuecat/purchases-capacitor";
import { Aperture, ArrowUpRight, Check, ImageUp, LoaderCircle } from "lucide-react";
import { MANAGE_APP_STORE_SUBSCRIPTIONS_URL, PRO_PLANS, getProPackages, isStoreConfigured, purchasePro, restorePro } from "@/lib/proBilling";
import { GlassSheet } from "./GlassSheet";
import "./ProSheet.css";

export function ProSheet({ ownerId, active, appearance, privacyUrl, onClose, onSignIn, onStatus }: {
  ownerId: string | null;
  active: boolean;
  appearance: "dark" | "light";
  privacyUrl: string;
  onClose: () => void;
  onSignIn: () => void;
  onStatus: (ownerId: string, active: boolean) => void;
}) {
  const [packages, setPackages] = useState<PurchasesPackage[]>([]);
  const [loading, setLoading] = useState(Boolean(ownerId && isStoreConfigured));
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState<"purchase" | "restore" | null>(null);
  const [activation, setActivation] = useState<"purchase" | "restore" | null>(null);
  const [message, setMessage] = useState("");
  const pending = useRef(false);
  useEffect(() => {
    if (!ownerId || !isStoreConfigured || active) return;
    let live = true;
    void getProPackages(ownerId).then((items) => {
      if (live) setPackages(items);
    }).catch(() => {
      if (live) setMessage("Couldn’t load App Store prices. Try again.");
    }).finally(() => {
      if (live) setLoading(false);
    });
    return () => { live = false; };
  }, [ownerId, reload, active]);

  const run = async (item?: PurchasesPackage) => {
    if (!ownerId || pending.current) return;
    pending.current = true;
    const operation = item ? "purchase" : "restore";
    setBusy(operation);
    setMessage("");
    try {
      const unlocked = item ? await purchasePro(ownerId, item) : await restorePro(ownerId);
      onStatus(ownerId, unlocked);
      if (unlocked) setActivation(operation);
      else setMessage(item
        ? "The App Store hasn’t confirmed access yet. Try Restore Purchases later."
        : "No active Trouvaille Pro purchase was found.");
    } catch (error) {
      const failure = error as { code?: string | number; userCancelled?: boolean } | null;
      const code = String(failure?.code);
      if (code === PURCHASES_ERROR_CODE.RECEIPT_ALREADY_IN_USE_ERROR || code === PURCHASES_ERROR_CODE.RECEIPT_IN_USE_BY_OTHER_SUBSCRIBER_ERROR) {
        setMessage("This purchase is linked to another Trouvaille account. Sign in to the account used when you purchased Pro.");
      } else if (!failure?.userCancelled && code !== PURCHASES_ERROR_CODE.PURCHASE_CANCELLED_ERROR) {
        setMessage("Couldn’t complete the App Store request. Try again.");
      }
    } finally {
      pending.current = false;
      setBusy(null);
    }
  };

  return (
    <GlassSheet title={activation === "purchase" ? "Welcome to Pro" : activation === "restore" ? "Pro restored" : "Trouvaille Pro"}
      appearance={appearance} className="pro-sheet" onClose={() => { if (!pending.current) onClose(); }}>
      <div className="pro-content">
        {activation && (
          <p className="pro-activation" role="status">
            <Check size={19} aria-hidden="true" /> Trouvaille Pro is active on this account.
          </p>
        )}
        <ul className="pro-benefits" aria-label="Trouvaille Pro benefits">
          <li><Aperture size={20} aria-hidden="true" /><span><strong>Multi-layer optics &amp; looks</strong><small>Stack Leaks, Flare, and Lens optics together in camera and editor.</small></span></li>
          <li><ImageUp size={20} aria-hidden="true" /><span><strong>Full-resolution export</strong><small>Save photos at their source resolution.</small></span></li>
        </ul>
        {busy && (
          <div className="pro-progress" role="status">
            {busy === "purchase" && <LoaderCircle className="pro-spinner" size={22} aria-hidden="true" />}
            <span><strong>{busy === "restore" ? "Checking your purchases" : "Waiting for the App Store"}</strong>
              <small>{busy === "restore" ? "Looking for Pro on this App Store account." : "Complete the purchase in the App Store prompt."}</small></span>
          </div>
        )}
        {message && <p role="status" className="pro-feedback">{message}</p>}
        {active || activation ? (
          <a className="control-primary pro-manage" href={MANAGE_APP_STORE_SUBSCRIPTIONS_URL} target="_blank" rel="noreferrer">
            Manage subscription <ArrowUpRight size={16} aria-hidden="true" />
          </a>
        ) : (
          <>
            <ul className="pro-plans" aria-label="Trouvaille Pro plans">
              {PRO_PLANS.map((plan) => {
                const item = packages.find((candidate) => candidate.product.identifier === plan.id);
                const label = <span><strong>{plan.label}</strong><small>{plan.term}</small></span>;
                return (
                  <li key={plan.id}>
                    {ownerId && isStoreConfigured ? (
                      <button className="control-quiet pro-plan-purchase" type="button"
                        disabled={busy !== null || !item}
                        onClick={() => { if (item) void run(item); }}>
                        {label}
                        <span>{item?.product.priceString ?? (loading ? "Loading…" : "Unavailable")}</span>
                      </button>
                    ) : label}
                  </li>
                );
              })}
            </ul>
            {!ownerId ? (
              <button className="control-primary w-full" type="button" onClick={onSignIn}>Sign in to see prices</button>
            ) : !isStoreConfigured ? (
              <p className="pro-note">App Store purchases are unavailable in this build.</p>
            ) : (
              <>
                {packages.length < PRO_PLANS.length && !loading && (
                  <button className="control-quiet" type="button" disabled={busy !== null} onClick={() => {
                    setLoading(true);
                    setMessage("");
                    setReload((count) => count + 1);
                  }}>Refresh prices</button>
                )}
                <button className="control-quiet gap-2" type="button" disabled={busy !== null} onClick={() => void run()}>
                  {busy === "restore" && <LoaderCircle className="pro-spinner" size={16} aria-hidden="true" />}
                  {busy === "restore" ? "Restoring…" : "Restore Purchases"}
                </button>
              </>
            )}
            <p className="pro-note">Subscriptions renew automatically unless canceled in your Apple account. Lifetime is a single purchase.</p>
          </>
        )}
        <div className="pro-links">
          {!active && !activation && <a href={MANAGE_APP_STORE_SUBSCRIPTIONS_URL} target="_blank" rel="noreferrer">Manage subscription</a>}
          <a href="https://www.apple.com/legal/internet-services/itunes/dev/stdeula/" target="_blank" rel="noreferrer">Terms of Use</a>
          <a href={privacyUrl} target="_blank" rel="noreferrer">Privacy Policy</a>
        </div>
      </div>
    </GlassSheet>
  );
}
