import type {
  CameraFramePreset,
  ComposeLayout,
  PosterAspect,
  RecipeValues,
  RollPhotoItem,
  TemplateCategory,
  TemplatePaperTone,
} from "@/types";
import { STUDIO_ROLL_PHOTOS } from "./samplePhotos";

export interface CameraFrameSpec {
  id: CameraFramePreset;
  name: string;
  title: string;
  subtitle: string;
  description: string;
  category: Exclude<TemplateCategory, "all">;
  count: number;
  aspect: PosterAspect;
  photoRatio: number;
  defaultTone: TemplatePaperTone;
}

export const CAMERA_FRAME_PRESETS: readonly CameraFrameSpec[] = [
  {
    id: "viewfinder", name: "Viewfinder", title: "", subtitle: "",
    description: "Ground-glass matte viewfinder frame with subtle amber AF brackets and reticle.",
    category: "cinema", count: 1, aspect: "3:2", photoRatio: 1.5, defaultTone: "obsidian",
  },
  {
    id: "medium-67", name: "Medium 6×7", title: "", subtitle: "",
    description: "120 medium-format negative rebate with authentic edge markings and exposure ticks.",
    category: "archive", count: 1, aspect: "4:5", photoRatio: 1.18, defaultTone: "obsidian",
  },
  {
    id: "super-8", name: "Super 8", title: "", subtitle: "",
    description: "Organic rounded 8mm/16mm film gate with a warm left registration sprocket.",
    category: "cinema", count: 1, aspect: "4:5", photoRatio: 1.25, defaultTone: "obsidian",
  },
  {
    id: "specimen", name: "Specimen", title: "", subtitle: "ARCHIVE · SERIES I",
    description: "Archival 3×3 contact sheet on cotton paper with binder holes and Swiss indices.",
    category: "archive", count: 4, aspect: "4:5", photoRatio: 0.8, defaultTone: "ivory",
  },
  {
    id: "lookbook", name: "Lookbook", title: "", subtitle: "EDITORIAL ISSUE",
    description: "Three-tier magazine spread pairing full-bleed plates with a clean inset caption band.",
    category: "editorial", count: 3, aspect: "9:16", photoRatio: 1.35, defaultTone: "white",
  },
  {
    id: "glass-mount", name: "Glass Mount", title: "", subtitle: "",
    description: "Translucent Liquid Glass mount framing a recessed fine-art print.",
    category: "editorial", count: 1, aspect: "4:5", photoRatio: 0.85, defaultTone: "obsidian",
  },
  {
    id: "letterbox", name: "Letterbox", title: "", subtitle: "WIDE FRAME",
    description: "A quiet widescreen frame with a slim archival edge and cinema spacing.",
    category: "cinema", count: 1, aspect: "2.39:1", photoRatio: 2.39, defaultTone: "obsidian",
  },
  {
    id: "contact-6", name: "Contact 6", title: "", subtitle: "CONTACT PROOF",
    description: "Six small exposures arranged as a single contact proof for a complete scene.",
    category: "archive", count: 6, aspect: "4:5", photoRatio: 0.82, defaultTone: "ivory",
  },
  {
    id: "half-frame", name: "Half Frame", title: "", subtitle: "",
    description: "Two vertical exposures share one landscape print, divided by a narrow film gate.",
    category: "strip", count: 2, aspect: "3:2", photoRatio: .75, defaultTone: "obsidian",
  },
  {
    id: "instant-paper", name: "Instant Paper", title: "", subtitle: "",
    description: "A square exposure on an instant print, with a deeper bottom margin for a caption.",
    category: "editorial", count: 1, aspect: "4:5", photoRatio: 1, defaultTone: "ivory",
  },
  {
    id: "square-print", name: "Square Print", title: "", subtitle: "",
    description: "A square photograph on an even paper border, with room for an optional caption.",
    category: "editorial", count: 1, aspect: "1:1", photoRatio: 1, defaultTone: "white",
  },
  {
    id: "cinema", name: "Cinema", title: "", subtitle: "2.39:1 STILL",
    description: "Widescreen 2.39:1 film still with subtle letterbox scrim & optional italic title.",
    category: "cinema", count: 1, aspect: "2.39:1", photoRatio: 2.39, defaultTone: "obsidian",
  },
  {
    id: "triptych-press", name: "Press", title: "", subtitle: "A TROUVAILLE PRINT",
    description: "A split theatrical poster with an archival credit band between two wide stills.",
    category: "cinema", count: 2, aspect: "4:5", photoRatio: 1.85, defaultTone: "ivory",
  },
  {
    id: "monolith", name: "Monolith", title: "", subtitle: "ARCHIVE EDITION",
    description: "Obsidian museum exhibition poster with vertical perimeter typography.",
    category: "cinema", count: 1, aspect: "4:5", photoRatio: 0.78, defaultTone: "obsidian",
  },
  {
    id: "interlude", name: "Interlude", title: "", subtitle: "NO. 01 · FIELD STUDY",
    description: "Generous 9:16 editorial negative space with a fine chromatic register mark.",
    category: "editorial", count: 1, aspect: "9:16", photoRatio: 1.5, defaultTone: "ivory",
  },
  {
    id: "stanza", name: "Stanza", title: "", subtitle: "",
    description: "Minimalist cotton print with two indented letterbox frames & (1)/(2) indices.",
    category: "editorial", count: 2, aspect: "4:5", photoRatio: 1.72, defaultTone: "ivory",
  },
  {
    id: "triptych-grid", name: "Triptych", title: "", subtitle: "",
    description: "Clean editorial composition pairing two upper stills with a wide lower hero.",
    category: "editorial", count: 3, aspect: "4:5", photoRatio: 1.65, defaultTone: "ivory",
  },
  {
    id: "monograph", name: "Monograph", title: "", subtitle: "SERIES · 35MM",
    description: "Asymmetric 9:16 story column with vertical rotated serif title in the left gutter.",
    category: "editorial", count: 3, aspect: "9:16", photoRatio: 1.45, defaultTone: "ivory",
  },
  {
    id: "exhibition", name: "Exhibition", title: "", subtitle: "ARCHIVE",
    description: "Museum catalog triptych on gallery paper with corner issue metadata.",
    category: "editorial", count: 3, aspect: "4:5", photoRatio: 0.72, defaultTone: "ivory",
  },
  {
    id: "journal", name: "Journal", title: "", subtitle: "",
    description: "Gallery 4:5 page with two stacked horizontal photographs.",
    category: "editorial", count: 2, aspect: "4:5", photoRatio: 1.67, defaultTone: "ivory",
  },
  {
    id: "folio", name: "Folio", title: "", subtitle: "",
    description: "Staggered 3-column vertical print page with monospaced indices.",
    category: "editorial", count: 3, aspect: "4:5", photoRatio: 3 / 4, defaultTone: "ivory",
  },
  {
    id: "polaroid-float", name: "Instant", title: "", subtitle: "",
    description: "Floating classic white instant print suspended over a softly blurred backdrop.",
    category: "strip", count: 1, aspect: "9:16", photoRatio: 0.88, defaultTone: "obsidian",
  },
  {
    id: "contact-strip", name: "Sprocket", title: "", subtitle: "35MM NEGATIVE STRIP",
    description: "Centered black 35mm sprocket film strip floating on a clean white gallery sheet.",
    category: "strip", count: 4, aspect: "9:16", photoRatio: 1.4, defaultTone: "ivory",
  },
  {
    id: "poetry-strip", name: "Poetry", title: "", subtitle: "",
    description: "Obsidian 4-frame vertical cinema strip with optional floating captions.",
    category: "strip", count: 4, aspect: "9:16", photoRatio: 1.72, defaultTone: "obsidian",
  },
  {
    id: "sequence", name: "Sequence", title: "", subtitle: "ROLL SEQUENCE",
    description: "Dark 9:16 rounded 3-frame sequence with alternating italic frame numbers.",
    category: "strip", count: 3, aspect: "9:16", photoRatio: 1.57, defaultTone: "obsidian",
  },
  {
    id: "gate", name: "Gate", title: "", subtitle: "35MM FILM GATE",
    description: "Darkroom negative gate border with subtle registration notches.",
    category: "archive", count: 1, aspect: "4:5", photoRatio: 4 / 3, defaultTone: "obsidian",
  },
  {
    id: "proof", name: "Proof", title: "", subtitle: "CONTACT PROOF",
    description: "Archival 2×2 contact proof sheet on clean gallery stock.",
    category: "archive", count: 4, aspect: "4:5", photoRatio: 3 / 4, defaultTone: "ivory",
  },
] as const;

export const PAPER_SWATCHES: readonly { id: TemplatePaperTone; label: string; hex: string }[] = [
  { id: "white", label: "White", hex: "#ffffff" },
  { id: "ivory", label: "Ivory", hex: "#efeae0" },
  { id: "sage", label: "Sage", hex: "#e5e9e2" },
  { id: "obsidian", label: "Obsidian", hex: "#141415" },
];

export function getCameraFramePreset(layout: ComposeLayout) {
  return CAMERA_FRAME_PRESETS.find((preset) => preset.id === layout);
}

export function getPosterRatio(aspect: PosterAspect) {
  switch (aspect) {
    case "1:1": return 1;
    case "3:2": return 1.5;
    case "2.39:1": return 2.39;
    case "9:16": return 9 / 16;
    default: return 4 / 5;
  }
}

const defaultSamples = [STUDIO_ROLL_PHOTOS[0], STUDIO_ROLL_PHOTOS[4], STUDIO_ROLL_PHOTOS[1], STUDIO_ROLL_PHOTOS[10]];
const presetSamples: Partial<Record<CameraFramePreset, readonly (typeof STUDIO_ROLL_PHOTOS)[number][]>> = {
  viewfinder: [STUDIO_ROLL_PHOTOS[1]],
  "medium-67": [STUDIO_ROLL_PHOTOS[11]],
  "super-8": [STUDIO_ROLL_PHOTOS[4]],
  specimen: [STUDIO_ROLL_PHOTOS[3], STUDIO_ROLL_PHOTOS[5], STUDIO_ROLL_PHOTOS[9], STUDIO_ROLL_PHOTOS[10]],
  lookbook: [STUDIO_ROLL_PHOTOS[6], STUDIO_ROLL_PHOTOS[7], STUDIO_ROLL_PHOTOS[10]],
  "glass-mount": [STUDIO_ROLL_PHOTOS[8]],
  letterbox: [STUDIO_ROLL_PHOTOS[2]],
  "contact-6": [STUDIO_ROLL_PHOTOS[0], STUDIO_ROLL_PHOTOS[3], STUDIO_ROLL_PHOTOS[5], STUDIO_ROLL_PHOTOS[7], STUDIO_ROLL_PHOTOS[9], STUDIO_ROLL_PHOTOS[11]],
  "half-frame": [STUDIO_ROLL_PHOTOS[3], STUDIO_ROLL_PHOTOS[5]],
  "instant-paper": [STUDIO_ROLL_PHOTOS[8]],
  "square-print": [STUDIO_ROLL_PHOTOS[7]],
  gate: [STUDIO_ROLL_PHOTOS[5]],
  monolith: [STUDIO_ROLL_PHOTOS[3]],
  interlude: [STUDIO_ROLL_PHOTOS[11]],
  stanza: [STUDIO_ROLL_PHOTOS[6], STUDIO_ROLL_PHOTOS[10]],
  "triptych-grid": [STUDIO_ROLL_PHOTOS[6], STUDIO_ROLL_PHOTOS[5], STUDIO_ROLL_PHOTOS[0]],
  "polaroid-float": [STUDIO_ROLL_PHOTOS[7]],
  "contact-strip": [STUDIO_ROLL_PHOTOS[3], STUDIO_ROLL_PHOTOS[11], STUDIO_ROLL_PHOTOS[9], STUDIO_ROLL_PHOTOS[10]],
  "triptych-press": [STUDIO_ROLL_PHOTOS[0], STUDIO_ROLL_PHOTOS[10]],
  monograph: [STUDIO_ROLL_PHOTOS[6], STUDIO_ROLL_PHOTOS[7], STUDIO_ROLL_PHOTOS[10]],
  exhibition: [STUDIO_ROLL_PHOTOS[9], STUDIO_ROLL_PHOTOS[11], STUDIO_ROLL_PHOTOS[3]],
  "poetry-strip": [STUDIO_ROLL_PHOTOS[5], STUDIO_ROLL_PHOTOS[7], STUDIO_ROLL_PHOTOS[10], STUDIO_ROLL_PHOTOS[4]],
  folio: [STUDIO_ROLL_PHOTOS[9], STUDIO_ROLL_PHOTOS[3], STUDIO_ROLL_PHOTOS[8]],
  proof: [STUDIO_ROLL_PHOTOS[3], STUDIO_ROLL_PHOTOS[5], STUDIO_ROLL_PHOTOS[9], STUDIO_ROLL_PHOTOS[10]],
};
const samplePath = (file: string) => `/studio-roll/${file}.jpg`;

export function getFramePreviewImages(preset: CameraFramePreset, count: number) {
  return (presetSamples[preset] ?? defaultSamples).slice(0, count).map(({ file }) => samplePath(file));
}

export function createFramePreviewPhotos(
  preset: CameraFramePreset,
  recipe: RecipeValues,
): RollPhotoItem[] {
  const { count } = CAMERA_FRAME_PRESETS.find(({ id }) => id === preset)!;
  const createdAt = new Date().toISOString();
  return (presetSamples[preset] ?? defaultSamples).slice(0, count).map(({ id, caption, file }) => ({
    id: `frame-preview-${id}`,
    originalDataUrl: samplePath(file),
    caption,
    source: "import",
    createdAt,
    recipe: { ...recipe, dateStamp: false },
  }));
}
