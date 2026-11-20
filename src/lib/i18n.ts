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
    flashOn: string;
    flashOff: string;
    dateStampOn: string;
    dateStampOff: string;
    importPhoto: string;
    switchCamera: string;
    cameraPreviewFallback: string;
    sceneLabel: string;
    nextScene: string;
    switchRollTitle: string;
    switchRollBody: (currentStock: string, framesCount: number, targetStock: string) => string;
    switchRollConfirm: string;
    switchRollResume: (targetStock: string, framesCount: number) => string;
    cancel: string;
    frameCounter: (current: number, limit: number) => string;
    shutterLabel: string;
  };
  contactSheet: {
    title: string;
    completedBadge: string;
    partialBadge: string;
    subtitle: (count: number, stockName: string) => string;
    createSheetPoster: string;
    createFilmStrip: string;
    startFreshRoll: string;
    closeEarly: string;
    done: string;
  };
  roll: {
    title: string;
    photographsCount: (count: number) => string;
    postersCount: (count: number) => string;
    activeRollLabel: (stockName: string, current: number, limit: number) => string;
    parkedRollsLabel: (count: number) => string;
    openContactSheet: string;
    importFromPhotos: string;
    select: string;
    cancelSelect: string;
    composeSelected: (count: number) => string;
    allTab: string;
    postersTab: string;
    emptyTitle: string;
    emptyBody: string;
    backToCapture: string;
  };
  develop: {
    back: string;
    compose: string;
    holdForOriginal: string;
    showingOriginal: string;
    dateStamp: string;
    tools: {
      light: string;
      color: string;
      grain: string;
      fade: string;
    };
    remixBadge: (title: string, handle: string) => string;
    stockLabel: string;
  };
  compose: {
    back: string;
    layouts: {
      poster: string;
      strip: string;
      diptych: string;
      contact: string;
    };
    aspect45: string;
    aspect916: string;
    titlePlaceholder: string;
    fontNewYork: string;
    fontInstrument: string;
    creditsFormat: (stockName: string) => string;
    saveToDevice: string;
    savedFeedback: string;
    continueToShare: string;
    needMorePhotos: (needed: number) => string;
  };
  share: {
    back: string;
    recipeTitleLabel: string;
    recipeTitlePlaceholder: string;
    allowRemixes: string;
    allowRemixesHint: string;
    copyLink: string;
    copied: string;
    openRecipePage: string;
    sharePosterAndRecipe: string;
    publishing: string;
    signInRequiredHint: string;
    lineagePrefix: (title: string, handle: string) => string;
  };
  recipe: {
    back: string;
    originalLabel: string;
    developedLabel: string;
    remixesCount: (count: number) => string;
    remixOf: (title: string, handle: string) => string;
    fields: {
      film: string;
      light: string;
      grain: string;
      fade: string;
    };
    tryOnMyPhoto: string;
    remixDisabled: string;
    pickPhotoTitle: string;
    pickFromRoll: string;
    importNewPhoto: string;
    samplePhotoCredit: string;
  };
  profile: {
    title: string;
    signInPromptTitle: string;
    signInPromptBody: string;
    signInWithApple: string;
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
    templates: "Templates",
    profile: "Profile",
  },
  capture: {
    flashOn: "Flash On",
    flashOff: "Flash Off",
    dateStampOn: "Date On",
    dateStampOff: "Date Off",
    importPhoto: "Import from Photos",
    switchCamera: "Flip camera",
    cameraPreviewFallback: "Studio Viewfinder",
    sceneLabel: "Scene",
    nextScene: "Switch scene",
    switchRollTitle: "Park current roll?",
    switchRollBody: (currentStock, framesCount, targetStock) =>
      `Your ${currentStock} roll has ${framesCount} of 24 frames exposed. Switching to ${targetStock} parks this roll so you can resume it later.`,
    switchRollConfirm: "Park & Load New Roll",
    switchRollResume: (targetStock, framesCount) =>
      `Resume ${targetStock} (${framesCount}/24)`,
    cancel: "Keep Shooting",
    frameCounter: (current, limit) =>
      `${String(current).padStart(2, "0")} / ${limit}`,
    shutterLabel: "Shutter",
  },
  contactSheet: {
    title: "Contact Sheet",
    completedBadge: "Roll Complete · 24 / 24",
    partialBadge: "Roll Proof · In Progress",
    subtitle: (count, stockName) =>
      `${count} frame${count === 1 ? "" : "s"} exposed on ${stockName}.`,
    createSheetPoster: "Create Contact Sheet Poster",
    createFilmStrip: "Create 3-Frame Film Strip",
    startFreshRoll: "Finish & Load Fresh Roll",
    closeEarly: "Develop Roll Early",
    done: "Close",
  },
  roll: {
    title: "Roll",
    photographsCount: (count) =>
      `${count} photograph${count === 1 ? "" : "s"}`,
    postersCount: (count) => `${count} piece${count === 1 ? "" : "s"}`,
    activeRollLabel: (stockName, current, limit) =>
      `${stockName} · ${String(current).padStart(2, "0")}/${limit}`,
    parkedRollsLabel: (count) => `${count} parked`,
    openContactSheet: "Proof",
    importFromPhotos: "Import",
    select: "Select",
    cancelSelect: "Done",
    composeSelected: (count) => `Compose (${count})`,
    allTab: "Photographs",
    postersTab: "Pieces",
    emptyTitle: "Roll is empty",
    emptyBody: "Shoot a frame on film or import a photograph to start.",
    backToCapture: "Open Camera",
  },
  develop: {
    back: "Back",
    compose: "Compose",
    holdForOriginal: "Hold for original",
    showingOriginal: "Original",
    dateStamp: "Date stamp",
    tools: {
      light: "Light",
      color: "Color",
      grain: "Grain",
      fade: "Fade",
    },
    remixBadge: (title, handle) => `Remix of ${title} by @${handle}`,
    stockLabel: "Stock",
  },
  compose: {
    back: "Develop",
    layouts: {
      poster: "Poster",
      strip: "Strip",
      diptych: "Diptych",
      contact: "Sheet",
    },
    aspect45: "4:5",
    aspect916: "9:16 Stories",
    titlePlaceholder: "Title this piece",
    fontNewYork: "New York",
    fontInstrument: "Instrument",
    creditsFormat: (stockName) => `SHOT ON ${stockName.toUpperCase()} · TROUVAILLE`,
    saveToDevice: "Save Piece",
    savedFeedback: "Saved",
    continueToShare: "Share Piece & Recipe",
    needMorePhotos: (needed) =>
      `Select ${needed} frames from your Roll for this layout, or we repeat the active frame.`,
  },
  share: {
    back: "Compose",
    recipeTitleLabel: "Recipe Name",
    recipeTitlePlaceholder: "Late light",
    allowRemixes: "Allow remixes",
    allowRemixesHint: "Others can try this look on their photos with your credit",
    copyLink: "Copy",
    copied: "Copied",
    openRecipePage: "Preview Recipe Link",
    sharePosterAndRecipe: "Share Poster & Recipe",
    publishing: "Creating recipe link…",
    signInRequiredHint: "Sign in with Apple to attach your @handle & lineage",
    lineagePrefix: (title, handle) => `Remix of ${title} by @${handle}`,
  },
  recipe: {
    back: "Back",
    originalLabel: "Original",
    developedLabel: "Recipe",
    remixesCount: (count) => `${count.toLocaleString("en-US")} remixes`,
    remixOf: (title, handle) => `Remix of ${title} by @${handle}`,
    fields: {
      film: "Film",
      light: "Light",
      grain: "Grain",
      fade: "Fade",
    },
    tryOnMyPhoto: "Try on my photo",
    remixDisabled: "Remixes disabled by creator",
    pickPhotoTitle: "Choose a photograph",
    pickFromRoll: "Your Roll",
    importNewPhoto: "Import from Photos",
    samplePhotoCredit: "Live WebGL preview on bundled studio frame",
  },
  profile: {
    title: "Profile",
    signInPromptTitle: "Creator credit, zero cloud photos",
    signInPromptBody:
      "Sign in with Apple only to claim your @handle and share recipe links. Your photographs and posters stay strictly on your iPhone.",
    signInWithApple: "Sign in with Apple",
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
