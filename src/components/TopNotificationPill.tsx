import type { ReactNode } from "react";
import { AlertCircle, Check, Sparkles, Trash2 } from "lucide-react";

export type TopPillTone = "neutral" | "success" | "danger";
export type TopPillIcon = "check" | "trash" | "alert" | "sparkle" | "none";

export function TopNotificationPill({
  message,
  tone = "neutral",
  icon = "none",
  actionLabel,
  onAction,
  actionTone = "default",
  secondaryLabel,
  onSecondaryAction,
  onDismiss,
  dark = true,
  role = "status",
  placement = "top",
  children,
}: {
  message: string;
  tone?: TopPillTone;
  icon?: TopPillIcon;
  actionLabel?: string;
  onAction?: () => void;
  actionTone?: "default" | "danger";
  secondaryLabel?: string;
  onSecondaryAction?: () => void;
  onDismiss?: () => void;
  dark?: boolean;
  role?: "status" | "alert" | "alertdialog";
  placement?: "top" | "below-header";
  children?: ReactNode;
}) {
  const glassClass = dark ? "liquid-glass" : "liquid-glass-light";
  const renderIcon = () => {
    if (icon === "check") return <Check size={13} strokeWidth={2.4} className="top-pill-toast-icon" aria-hidden="true" />;
    if (icon === "trash") return <Trash2 size={13} strokeWidth={2.1} className="top-pill-toast-icon" aria-hidden="true" />;
    if (icon === "alert") return <AlertCircle size={13} strokeWidth={2.2} className="top-pill-toast-icon" aria-hidden="true" />;
    if (icon === "sparkle") return <Sparkles size={13} strokeWidth={2.1} className="top-pill-toast-icon" aria-hidden="true" />;
    return null;
  };

  return (
    <div
      className={`top-pill-toast ${glassClass}${dark ? "" : " is-light"}${placement === "below-header" ? " is-below-header" : ""}`}
      data-tone={tone}
      role={role}
      aria-live={role === "alert" ? "assertive" : "polite"}
      onClick={onDismiss}
    >
      {renderIcon()}
      <span className="top-pill-toast-text">{message}</span>
      {children}
      {secondaryLabel && onSecondaryAction && (
        <button
          type="button"
          className="top-pill-toast-btn"
          onClick={(e) => {
            e.stopPropagation();
            onSecondaryAction();
          }}
        >
          {secondaryLabel}
        </button>
      )}
      {actionLabel && onAction && (
        <button
          type="button"
          className={`top-pill-toast-btn${actionTone === "danger" ? " is-danger" : " is-primary"}`}
          onClick={(e) => {
            e.stopPropagation();
            onAction();
          }}
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}
