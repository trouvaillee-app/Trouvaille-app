import { Camera, Images, LayoutTemplate, User } from "lucide-react";
import { triggerSelectionHaptic } from "@/lib/haptics";
import { useTranslation } from "@/lib/i18n";

export type PrimaryTab = "capture" | "roll" | "templates" | "profile";

interface BottomTabBarProps {
  activeTab: PrimaryTab;
  onSelect: (tab: PrimaryTab) => void;
  variant?: "dark" | "light";
}

export function BottomTabBar({
  activeTab,
  onSelect,
  variant = "light",
}: BottomTabBarProps) {
  const { t } = useTranslation();
  const tabs: { id: PrimaryTab; label: string; Icon: typeof Camera }[] = [
    { id: "capture", label: t.tabs.capture, Icon: Camera },
    { id: "roll", label: t.tabs.roll, Icon: Images },
    { id: "templates", label: t.tabs.templates, Icon: LayoutTemplate },
    { id: "profile", label: t.tabs.profile, Icon: User },
  ];

  const isLight = variant === "light";

  return (
    <nav
      aria-label="Primary navigation"
      className={`app-tabbar app-tabbar-compact ${
        isLight ? "liquid-glass-light" : "liquid-glass"
      }`}
    >
      {tabs.map(({ id, label, Icon }) => {
        const isActive = activeTab === id;
        return (
          <button
            key={id}
            type="button"
            aria-label={label}
            title={label}
            aria-current={isActive ? "page" : undefined}
            onClick={() => {
              if (!isActive) {
                void triggerSelectionHaptic();
                onSelect(id);
              }
            }}
          >
            <Icon size={20} strokeWidth={1.7} aria-hidden="true" />
          </button>
        );
      })}
    </nav>
  );
}
