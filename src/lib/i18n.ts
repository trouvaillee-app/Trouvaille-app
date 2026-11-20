export type AppLanguage = "en";

export interface TranslationDictionary {
  app: {
    name: string;
    tagline: string;
  };
  tabs: {
    capture: string;
    roll: string;
    templates: string;
    profile: string;
  };
  capture: {
    switchRollTitle: string;
    switchRollBody: (currentStock: string, framesCount: number, targetStock: string) => string;
    switchRollConfirm: string;
    switchRollResume: (targetStock: string, framesCount: number) => string;
    cancel: string;
    frameCounter: (current: number, limit: number) => string;
  };
  profile: {
    title: string;
    handleLabel: string;
    saveHandle: string;
    handleSaved: string;
    appearanceLabel: string;
    themes: {
      system: string;
      dark: string;
      light: string;
    };
    myRecipesTitle: string;
    myRecipesEmpty: string;
    localPrivacyNote: string;
    signOut: string;
    deleteAccount: string;
    deleteConfirmTitle: string;
    deleteConfirmBody: string;
    deleteConfirmAction: string;
  };
  auth: {
    title: string;
    subtitle: string;
    continueWithApple: string;
    continueCancel: string;
    privacyNote: string;
  };
}

const EN_DICTIONARY: TranslationDictionary = {
  app: {
    name: "Trouvaille",
    tagline: "Shoot on film. Finish the piece.",
  },
  tabs: {
    capture: "Capture",
    roll: "Roll",
    templates: "Gallery",
    profile: "Profile",
  },
  capture: {
    switchRollTitle: "Park current roll?",
    switchRollBody: (currentStock, framesCount, targetStock) =>
      `Your ${currentStock} roll has ${framesCount} of 24 frames exposed. Switching to ${targetStock} parks this roll so you can resume it later.`,
    switchRollConfirm: "Park & Load New Roll",
    switchRollResume: (targetStock, framesCount) =>
      `Resume ${targetStock} (${framesCount}/24)`,
    cancel: "Keep Shooting",
    frameCounter: (current, limit) =>
      `${String(current).padStart(2, "0")} / ${limit}`,
  },
  profile: {
    title: "Profile",
    handleLabel: "Handle",
    saveHandle: "Save",
    handleSaved: "Saved",
    appearanceLabel: "Appearance",
    themes: {
      system: "System",
      dark: "Dark",
      light: "Light",
    },
    myRecipesTitle: "Shared Recipes",
    myRecipesEmpty:
      "No recipes shared yet. Compose a piece and publish a recipe link to see it here.",
    localPrivacyNote:
      "All film grading runs on-device. Zero photographs are uploaded.",
    signOut: "Sign out",
    deleteAccount: "Delete Account",
    deleteConfirmTitle: "Delete creator account?",
    deleteConfirmBody:
      "This permanently removes your @handle and profile from Supabase. Photographs saved on this iPhone stay untouched.",
    deleteConfirmAction: "Delete Account",
  },
  auth: {
    title: "Sign in to share recipes",
    subtitle:
      "Attach your @handle and remix lineage to this recipe link. Your photographs never leave this device.",
    continueWithApple: "Continue with Apple",
    continueCancel: "Not now",
    privacyNote: "Zero photos uploaded · Only ~200B recipe values & credit",
  },
};

export function useTranslation(): {
  lang: AppLanguage;
  t: TranslationDictionary;
} {
  return { lang: "en", t: EN_DICTIONARY };
}
