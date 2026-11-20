import { useEffect, useRef, useState } from "react";
import type { PurchasesPackage } from "@revenuecat/purchases-capacitor";
import { PRO_PLANS, getProPackages, isStoreConfigured, purchasePro, restorePro } from "@/lib/proBilling";
import { GlassSheet } from "./GlassSheet";

export function ProSheet({ ownerId, active, privacyUrl, onClose, onSignIn, onStatus }: {
  ownerId: string | null;
  active: boolean;
  privacyUrl: string | undefined;
  onClose: () => void;
  onSignIn: () => void;
  onStatus: (ownerId: string, active: boolean) => void;
}) {
  const [packages, setPackages] = useState<PurchasesPackage[]>([]);
  const [loading, setLoading] = useState(Boolean(ownerId && isStoreConfigured));
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const pending = useRef(false);
  useEffect(() => {
    if (!ownerId || !isStoreConfigured) return;
    let live = true;
    void getProPackages(ownerId).then((items) => {
      if (live) setPackages(items);
    }).catch(() => {
      if (live) setMessage("Couldn’t load App Store prices. Try again.");
    }).finally(() => {
      if (live) setLoading(false);
    });
    return () => { live = false; };
  }, [ownerId, reload]);

  const run = async (item?: PurchasesPackage) => {
    if (!ownerId || pending.current) return;
    pending.current = true;
    setBusy(true);
    setMessage("");
    try {
      const unlocked = item ? await purchasePro(ownerId, item) : await restorePro(ownerId);
      onStatus(ownerId, unlocked);
      setMessage(unlocked ? "Trouvaille Pro is active." : item
        ? "The App Store hasn’t confirmed access yet. Try Restore Purchases later."
        : "No active Trouvaille Pro purchase was found.");
    } catch (error) {
      if (!(error as { userCancelled?: boolean })?.userCancelled) {
        setMessage("Couldn’t complete the App Store request. Try again.");
      }
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  return (
    <GlassSheet title="Trouvaille Pro" onClose={() => { if (!pending.current) onClose(); }}>
      <p className="editor-note my-3">Layer two presets and export photos at source resolution.</p>
      {active && <p role="status" className="editor-note my-3">Pro is active on this account.</p>}
      {message && <p role="status" className="editor-note my-3">{message}</p>}
      {!ownerId ? (
        <button className="control-primary w-full" type="button" onClick={onSignIn}>Sign in to continue</button>
      ) : !isStoreConfigured ? (
        <p className="editor-note">App Store purchases are unavailable in this build.</p>
      ) : (
        <>
          <ul className="grid gap-2" aria-label="Trouvaille Pro plans">
            {PRO_PLANS.map((plan) => {
              const item = packages.find((candidate) => candidate.product.identifier === plan.id);
              return (
                <li key={plan.id}>
                  <button className="control-quiet flex w-full justify-between gap-3 text-left" type="button"
                    disabled={busy || !item || active || !privacyUrl}
                    onClick={() => { if (item) void run(item); }}>
                    <span><strong>{plan.label}</strong><br /><small>{plan.term}</small></span>
                    <span>{item?.product.priceString ?? (loading ? "Loading…" : "Unavailable")}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          {packages.length < PRO_PLANS.length && !loading && (
            <button className="control-quiet mt-3" type="button" disabled={busy} onClick={() => {
              setLoading(true);
              setMessage("");
              setReload((count) => count + 1);
            }}>Refresh prices</button>
          )}
          <button className="control-quiet mt-3" type="button" disabled={busy} onClick={() => void run()}>
            {busy ? "Contacting App Store…" : "Restore Purchases"}
          </button>
          {!privacyUrl && <p className="editor-note">Purchases require the published privacy policy.</p>}
        </>
      )}
      <p className="editor-note mt-4">Subscriptions renew automatically unless canceled in your Apple account. Lifetime is a single purchase.</p>
      <div className="editor-note mt-2 flex flex-wrap gap-3">
        <a href="https://apps.apple.com/account/subscriptions" target="_blank" rel="noreferrer">Manage subscription</a>
        <a href="https://www.apple.com/legal/internet-services/itunes/dev/stdeula/" target="_blank" rel="noreferrer">Terms of Use</a>
        {privacyUrl && <a href={privacyUrl} target="_blank" rel="noreferrer">Privacy Policy</a>}
      </div>
    </GlassSheet>
  );
}
