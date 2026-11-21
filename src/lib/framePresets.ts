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
    id: "cinema", name: "Cinema", title: "Passing light", subtitle: "A TROUVAILLE STILL · 2.39:1",
    description: "Widescreen 2.39:1 film still with subtle letterbox scrim & italic title.",
    category: "cinema", count: 1, aspect: "2.39:1", photoRatio: 2.39, defaultTone: "obsidian",
  },
  {
    id: "triptych-press", name: "Press", title: "After the rain", subtitle: "DIRECTED BY YOU · AUTUMN ISSUE",
    description: "A split poster with an ivory credit band between two wide stills.",
    category: "cinema", count: 2, aspect: "4:5", photoRatio: 1.85, defaultTone: "ivory",
  },
  {
    id: "monolith", name: "Monolith", title: "The Confession", subtitle: "2026. 11. 20 · ARCHIVE",
    description: "Obsidian museum exhibition poster with vertical perimeter typography.",
    category: "cinema", count: 1, aspect: "4:5", photoRatio: 0.78, defaultTone: "obsidian",
  },
  {
    id: "interlude", name: "Interlude", title: "Quiet afternoon", subtitle: "NO. 01 · FIELD STUDY",
    description: "Generous 9:16 editorial negative space with an amber register mark.",
    category: "editorial", count: 1, aspect: "9:16", photoRatio: 1.5, defaultTone: "ivory",
  },
  {
    id: "stanza", name: "Stanza", title: "Every moment matters", subtitle: "Quiet hours, warm light",
    description: "Minimalist white print with two indented letterbox frames & (1)/(2) indices.",
    category: "editorial", count: 2, aspect: "4:5", photoRatio: 1.72, defaultTone: "ivory",
  },
  {
    id: "triptych-grid", name: "Triptych", title: "Whispers of light", subtitle: "Frames of mind",
    description: "Clean editorial composition pairing two upper stills with a wide lower hero.",
    category: "editorial", count: 3, aspect: "4:5", photoRatio: 1.65, defaultTone: "ivory",
  },
  {
    id: "monograph", name: "Monograph", title: "Field notes", subtitle: "SERIES 03 · 35MM",
    description: "Asymmetric 9:16 story column with vertical rotated serif title in the left gutter.",
    category: "editorial", count: 3, aspect: "9:16", photoRatio: 1.45, defaultTone: "ivory",
  },
  {
    id: "exhibition", name: "Exhibition", title: "Chronicles", subtitle: "ARCHIVE · 2026",
    description: "Museum catalog triptych on gallery paper with corner issue metadata.",
    category: "editorial", count: 3, aspect: "4:5", photoRatio: 0.72, defaultTone: "ivory",
  },
  {
    id: "journal", name: "Journal", title: "Notes from here", subtitle: "JOURNAL ENTRY",
    description: "Gallery 4:5 page with two stacked horizontal photographs.",
    category: "editorial", count: 2, aspect: "4:5", photoRatio: 1.67, defaultTone: "ivory",
  },
  {
    id: "folio", name: "Folio", title: "Intervals", subtitle: "TRIPTYCH FOLIO",
    description: "Staggered 3-column vertical print page with monospaced indices.",
    category: "editorial", count: 3, aspect: "4:5", photoRatio: 3 / 4, defaultTone: "ivory",
  },
  {
    id: "polaroid-float", name: "Instant", title: "After hours", subtitle: "20 NOV 2026 · 35MM",
    description: "Floating classic white instant print suspended over a dreamy blurred backdrop.",
    category: "strip", count: 1, aspect: "9:16", photoRatio: 0.88, defaultTone: "obsidian",
  },
  {
    id: "contact-strip", name: "Sprocket", title: "Roll 04", subtitle: "35MM NEGATIVE STRIP",
    description: "Centered black 35mm sprocket film strip floating on a clean white gallery sheet.",
    category: "strip", count: 4, aspect: "9:16", photoRatio: 1.4, defaultTone: "ivory",
  },
  {
    id: "poetry-strip", name: "Poetry", title: "Between stations", subtitle: "quiet hours · 35mm",
    description: "Obsidian 4-frame vertical cinema strip with floating poetic captions.",
    category: "strip", count: 4, aspect: "9:16", photoRatio: 1.72, defaultTone: "obsidian",
  },
  {
    id: "sequence", name: "Sequence", title: "", subtitle: "ROLL SEQUENCE",
    description: "Dark 9:16 rounded 3-frame sequence with alternating italic frame numbers.",
    category: "strip", count: 3, aspect: "9:16", photoRatio: 1.57, defaultTone: "obsidian",
  },
  {
    id: "gate", name: "Gate", title: "", subtitle: "35MM FILM GATE",
    description: "Darkroom negative gate border with subtle amber registration notches.",
    category: "archive", count: 1, aspect: "4:5", photoRatio: 4 / 3, defaultTone: "obsidian",
  },
  {
    id: "proof", name: "Proof", title: "Contact study", subtitle: "PROOF · 04",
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
