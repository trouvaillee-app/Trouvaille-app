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

export interface TemplateSlotRect {
  /** Normalized 0..1 coordinates inside the full composed template aspect */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Optional corner radius as a fraction of container width */
  radius?: number;
}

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
  previewBg: string;
  slots: readonly TemplateSlotRect[];
  captionAt?: number;
}

export const CAMERA_FRAME_PRESETS: readonly CameraFrameSpec[] = [
  {
    id: "field-notes",
    name: "Field Notes",
    title: "Field notes",
    subtitle: "",
    description: "A landscape print with a wide paper margin and a small caption.",
    category: "editorial",
    count: 1,
    aspect: "3:2",
    photoRatio: 2,
    defaultTone: "ivory",
    previewBg: "#efeae0",
    slots: [{ x: .08, y: .075, w: .84, h: .63 }],
    captionAt: .765,
  },
  {
    id: "quiet-pair",
    name: "Quiet Pair",
    title: "In passing",
    subtitle: "",
    description: "An asymmetrical diptych for a scene and the detail that goes with it.",
    category: "editorial",
    count: 2,
    aspect: "4:5",
    photoRatio: 4 / 5,
    defaultTone: "white",
    previewBg: "#ffffff",
    slots: [
      { x: .08, y: .09, w: .5, h: .59 },
      { x: .62, y: .36, w: .3, h: .32 },
    ],
    captionAt: .755,
  },
  {
    id: "light-studies",
    name: "Light Studies",
    title: "Light studies",
    subtitle: "",
    description: "One wide photograph and two smaller studies on a dark mount.",
    category: "editorial",
    count: 3,
    aspect: "4:5",
    photoRatio: 3 / 2,
    defaultTone: "obsidian",
    previewBg: "#141415",
    slots: [
      { x: .08, y: .075, w: .84, h: .39 },
      { x: .08, y: .49, w: .405, h: .235 },
      { x: .515, y: .49, w: .405, h: .235 },
    ],
    captionAt: .785,
  },
  {
    id: "viewfinder",
    name: "Viewfinder",
    title: "",
    subtitle: "",
    description: "Ground-glass matte viewfinder frame with subtle amber AF brackets and reticle.",
    category: "cinema",
    count: 1,
    aspect: "3:2",
    photoRatio: 1.54,
    defaultTone: "obsidian",
    previewBg: "#101312",
    slots: [{ x: 0.13, y: 0.14, w: 0.74, h: 0.72, radius: 0.015 }],
  },
  {
    id: "medium-67",
    name: "Medium 6×7",
    title: "",
    subtitle: "",
    description: "120 medium-format negative rebate with authentic edge markings and exposure ticks.",
    category: "archive",
    count: 1,
    aspect: "4:5",
    photoRatio: 0.82,
    defaultTone: "obsidian",
    previewBg: "#080809",
    slots: [{ x: 0.072, y: 0.071, w: 0.856, h: 0.834, radius: 0.012 }],
  },
  {
    id: "super-8",
    name: "Super 8",
    title: "",
    subtitle: "",
    description: "Organic rounded 8mm/16mm film gate with a warm left registration sprocket.",
    category: "cinema",
    count: 1,
    aspect: "4:5",
    photoRatio: 0.83,
    defaultTone: "obsidian",
    previewBg: "#09090a",
    slots: [{ x: 0.096, y: 0.095, w: 0.837, h: 0.81, radius: 0.026 }],
  },
  {
    id: "lookbook",
    name: "Lookbook",
    title: "",
    subtitle: "EDITORIAL ISSUE",
    description: "Three-tier magazine spread pairing full-bleed plates with a clean inset caption band.",
    category: "editorial",
    count: 3,
    aspect: "9:16",
    photoRatio: 1.65,
    defaultTone: "white",
    previewBg: "#ffffff",
    slots: [
      { x: 0, y: 0, w: 1, h: 0.34 },
      { x: 0.461, y: 0.401, w: 0.48, h: 0.198 },
      { x: 0, y: 0.66, w: 1, h: 0.34 },
    ],
  },
  {
    id: "specimen",
    name: "Specimen",
    title: "",
    subtitle: "ARCHIVE · SERIES I",
    description: "Archival 2×2 contact sheet on cotton paper with binder holes and Swiss indices.",
    category: "archive",
    count: 4,
    aspect: "4:5",
    photoRatio: 0.86,
    defaultTone: "ivory",
    previewBg: "#efeae0",
    slots: [
      { x: 0.078, y: 0.095, w: 0.415, h: 0.386 },
      { x: 0.519, y: 0.095, w: 0.415, h: 0.386 },
      { x: 0.078, y: 0.513, w: 0.415, h: 0.386 },
      { x: 0.519, y: 0.513, w: 0.415, h: 0.386 },
    ],
  },
  {
    id: "glass-mount",
    name: "Glass Mount",
    title: "",
    subtitle: "",
    description: "Translucent Liquid Glass mount framing a recessed fine-art print.",
    category: "editorial",
    count: 1,
    aspect: "4:5",
    photoRatio: 0.83,
    defaultTone: "obsidian",
    previewBg: "#1a1d24",
    slots: [{ x: 0.111, y: 0.104, w: 0.778, h: 0.749, radius: 0.02 }],
  },
  {
    id: "twin-35",
    name: "Twin 35",
    title: "",
    subtitle: "",
    description: "Two stacked 35mm cinematic frames on a minimalist vertical darkroom sheet.",
    category: "strip",
    count: 2,
    aspect: "9:16",
    photoRatio: 1.29,
    defaultTone: "obsidian",
    previewBg: "#111214",
    slots: [
      { x: 0.059, y: 0.104, w: 0.881, h: 0.384, radius: 0.018 },
      { x: 0.059, y: 0.503, w: 0.881, h: 0.384, radius: 0.018 },
    ],
  },
  {
    id: "half-frame",
    name: "Half Frame",
    title: "",
    subtitle: "",
    description: "Two vertical exposures share one landscape print, divided by a narrow film gate.",
    category: "strip",
    count: 2,
    aspect: "3:2",
    photoRatio: 0.75,
    defaultTone: "obsidian",
    previewBg: "#121213",
    slots: [
      { x: 0.031, y: 0.035, w: 0.465, h: 0.93 },
      { x: 0.504, y: 0.035, w: 0.465, h: 0.93 },
    ],
  },
  {
    id: "cinema",
    name: "Cinema",
    title: "",
    subtitle: "2.39:1 STILL",
    description: "Widescreen 2.39:1 film still with subtle letterbox scrim & optional italic title.",
    category: "cinema",
    count: 1,
    aspect: "2.39:1",
    photoRatio: 2.39,
    defaultTone: "obsidian",
    previewBg: "#121213",
    slots: [{ x: 0.022, y: 0.03, w: 0.956, h: 0.94, radius: 0.024 }],
  },
  {
    id: "triptych-press",
    name: "Press",
    title: "",
    subtitle: "A TROUVAILLE PRINT",
    description: "Split theatrical poster with an archival credit band between two wide stills.",
    category: "cinema",
    count: 2,
    aspect: "4:5",
    photoRatio: 1.89,
    defaultTone: "ivory",
    previewBg: "#f3efe6",
    slots: [
      { x: 0, y: 0, w: 1, h: 0.422 },
      { x: 0, y: 0.578, w: 1, h: 0.422 },
    ],
  },
  {
    id: "monolith",
    name: "Monolith",
    title: "",
    subtitle: "ARCHIVE EDITION",
    description: "Obsidian museum exhibition poster with vertical perimeter typography.",
    category: "archive",
    count: 1,
    aspect: "4:5",
    photoRatio: 0.78,
    defaultTone: "obsidian",
    previewBg: "#0c0c0d",
    slots: [{ x: 0.159, y: 0.095, w: 0.681, h: 0.702 }],
  },
  {
    id: "interlude",
    name: "Interlude",
    title: "",
    subtitle: "NO. 01 · FIELD STUDY",
    description: "Generous 9:16 editorial negative space with a fine register line.",
    category: "editorial",
    count: 1,
    aspect: "9:16",
    photoRatio: 1.5,
    defaultTone: "ivory",
    previewBg: "#efeae0",
    slots: [{ x: 0.089, y: 0.31, w: 0.822, h: 0.308 }],
  },
  {
    id: "stanza",
    name: "Stanza",
    title: "",
    subtitle: "",
    description: "Minimalist cotton print with two indented letterbox frames & (1)/(2) indices.",
    category: "editorial",
    count: 2,
    aspect: "4:5",
    photoRatio: 1.84,
    defaultTone: "white",
    previewBg: "#ffffff",
    slots: [
      { x: 0.154, y: 0.138, w: 0.767, h: 0.333 },
      { x: 0.154, y: 0.498, w: 0.767, h: 0.333 },
    ],
  },
  {
    id: "triptych-grid",
    name: "Triptych",
    title: "",
    subtitle: "",
    description: "Clean editorial composition pairing two upper stills with a wide lower hero.",
    category: "editorial",
    count: 3,
    aspect: "4:5",
    photoRatio: 1.47,
    defaultTone: "white",
    previewBg: "#ffffff",
    slots: [
      { x: 0.052, y: 0.145, w: 0.437, h: 0.238 },
      { x: 0.511, y: 0.145, w: 0.437, h: 0.238 },
      { x: 0, y: 0.482, w: 1, h: 0.518 },
    ],
  },
  {
    id: "monograph",
    name: "Monograph",
    title: "",
    subtitle: "SERIES · 35MM",
    description: "Asymmetric 9:16 story column with vertical serif gutter rule.",
    category: "editorial",
    count: 3,
    aspect: "9:16",
    photoRatio: 1.56,
    defaultTone: "ivory",
    previewBg: "#efeae0",
    slots: [
      { x: 0.189, y: 0.073, w: 0.752, h: 0.272 },
      { x: 0.189, y: 0.358, w: 0.752, h: 0.272 },
      { x: 0.189, y: 0.642, w: 0.752, h: 0.272 },
    ],
  },
  {
    id: "exhibition",
    name: "Exhibition",
    title: "",
    subtitle: "ARCHIVE",
    description: "Museum catalog triptych on gallery paper with corner issue metadata.",
    category: "editorial",
    count: 3,
    aspect: "4:5",
    photoRatio: 0.66,
    defaultTone: "ivory",
    previewBg: "#efeae0",
    slots: [
      { x: 0.059, y: 0.322, w: 0.281, h: 0.342 },
      { x: 0.359, y: 0.322, w: 0.281, h: 0.342 },
      { x: 0.659, y: 0.322, w: 0.281, h: 0.342 },
    ],
  },
  {
    id: "polaroid-float",
    name: "Instant",
    title: "",
    subtitle: "",
    description: "Floating crisp white instant print suspended over a softly blurred dark backdrop.",
    category: "strip",
    count: 1,
    aspect: "9:16",
    photoRatio: 0.98,
    defaultTone: "obsidian",
    previewBg: "#1b1c20",
    slots: [{ x: 0.198, y: 0.292, w: 0.604, h: 0.348 }],
  },
  {
    id: "contact-strip",
    name: "Sprocket",
    title: "",
    subtitle: "35MM NEGATIVE STRIP",
    description: "Centered black 35mm sprocket film strip floating on a clean white gallery sheet.",
    category: "strip",
    count: 4,
    aspect: "9:16",
    photoRatio: 1.01,
    defaultTone: "white",
    previewBg: "#ffffff",
    slots: [
      { x: 0.304, y: 0.041, w: 0.393, h: 0.219 },
      { x: 0.304, y: 0.271, w: 0.393, h: 0.219 },
      { x: 0.304, y: 0.502, w: 0.393, h: 0.219 },
      { x: 0.304, y: 0.732, w: 0.393, h: 0.219 },
    ],
  },
  {
    id: "sequence",
    name: "Sequence",
    title: "",
    subtitle: "ROLL SEQUENCE",
    description: "Dark 9:16 rounded 3-frame sequence with alternating italic frame numbers.",
    category: "strip",
    count: 3,
    aspect: "9:16",
    photoRatio: 1.57,
    defaultTone: "obsidian",
    previewBg: "#121213",
    slots: [
      { x: 0.132, y: 0.091, w: 0.735, h: 0.264, radius: 0.04 },
      { x: 0.132, y: 0.368, w: 0.735, h: 0.264, radius: 0.04 },
      { x: 0.132, y: 0.646, w: 0.735, h: 0.264, radius: 0.04 },
    ],
  },
] as const;

/**
 * Retired frame presets kept strictly for backward compatibility with saved pieces & drafts.
 */
export const LEGACY_CAMERA_FRAME_PRESETS: readonly CameraFrameSpec[] = [
  {
    id: "instant-paper",
    name: "Instant Paper",
    title: "",
    subtitle: "",
    description: "A square exposure on an instant print, with a deeper bottom margin for a caption.",
    category: "editorial",
    count: 1,
    aspect: "4:5",
    photoRatio: 1,
    defaultTone: "ivory",
    previewBg: "#efeae0",
    slots: [{ x: 0.05, y: 0.04, w: 0.9, h: 0.72 }],
  },
  {
    id: "square-print",
    name: "Square Print",
    title: "",
    subtitle: "",
    description: "A square photograph on an even paper border, with room for an optional caption.",
    category: "editorial",
    count: 1,
    aspect: "1:1",
    photoRatio: 1,
    defaultTone: "white",
    previewBg: "#ffffff",
    slots: [{ x: 0.05, y: 0.05, w: 0.9, h: 0.9 }],
  },
  {
    id: "journal",
    name: "Journal",
    title: "",
    subtitle: "",
    description: "Gallery 4:5 page with two stacked horizontal photographs.",
    category: "editorial",
    count: 2,
    aspect: "4:5",
    photoRatio: 1.67,
    defaultTone: "ivory",
    previewBg: "#efeae0",
    slots: [
      { x: 0.16, y: 0.16, w: 0.68, h: 0.32 },
      { x: 0.16, y: 0.50, w: 0.68, h: 0.32 },
    ],
  },
  {
    id: "folio",
    name: "Folio",
    title: "",
    subtitle: "",
    description: "Staggered 3-column vertical print page with monospaced indices.",
    category: "editorial",
    count: 3,
    aspect: "4:5",
    photoRatio: 3 / 4,
    defaultTone: "ivory",
    previewBg: "#efeae0",
    slots: [
      { x: 0.078, y: 0.37, w: 0.27, h: 0.29 },
      { x: 0.365, y: 0.34, w: 0.27, h: 0.29 },
      { x: 0.652, y: 0.40, w: 0.27, h: 0.29 },
    ],
  },
  {
    id: "poetry-strip",
    name: "Poetry",
    title: "",
    subtitle: "",
    description: "Obsidian 4-frame vertical cinema strip with optional floating captions.",
    category: "strip",
    count: 4,
    aspect: "9:16",
    photoRatio: 1.72,
    defaultTone: "obsidian",
    previewBg: "#121213",
    slots: [
      { x: 0.089, y: 0.093, w: 0.822, h: 0.197, radius: 0.02 },
      { x: 0.089, y: 0.302, w: 0.822, h: 0.197, radius: 0.02 },
      { x: 0.089, y: 0.511, w: 0.822, h: 0.197, radius: 0.02 },
      { x: 0.089, y: 0.720, w: 0.822, h: 0.197, radius: 0.02 },
    ],
  },
  {
    id: "gate",
    name: "Gate",
    title: "",
    subtitle: "35MM FILM GATE",
    description: "Darkroom negative gate border with subtle registration notches.",
    category: "archive",
    count: 1,
    aspect: "4:5",
    photoRatio: 4 / 3,
    defaultTone: "obsidian",
    previewBg: "#121213",
    slots: [{ x: 0.132, y: 0.277, w: 0.735, h: 0.445, radius: 0.012 }],
  },
  {
    id: "proof",
    name: "Proof",
    title: "",
    subtitle: "CONTACT PROOF",
    description: "Archival 2×2 contact proof sheet on clean gallery stock.",
    category: "archive",
    count: 4,
    aspect: "4:5",
    photoRatio: 3 / 4,
    defaultTone: "ivory",
    previewBg: "#efeae0",
    slots: [
      { x: 0.089, y: 0.147, w: 0.395, h: 0.351 },
      { x: 0.516, y: 0.147, w: 0.395, h: 0.351 },
      { x: 0.089, y: 0.541, w: 0.395, h: 0.351 },
      { x: 0.516, y: 0.541, w: 0.395, h: 0.351 },
    ],
  },
];

export const PAPER_SWATCHES: readonly { id: TemplatePaperTone; label: string; hex: string }[] = [
  { id: "white", label: "White", hex: "#ffffff" },
  { id: "ivory", label: "Ivory", hex: "#efeae0" },
  { id: "sage", label: "Sage", hex: "#e5e9e2" },
  { id: "obsidian", label: "Obsidian", hex: "#141415" },
];

export function getCameraFramePreset(layout: ComposeLayout) {
  return (
    CAMERA_FRAME_PRESETS.find((preset) => preset.id === layout)
    ?? LEGACY_CAMERA_FRAME_PRESETS.find((preset) => preset.id === layout)
  );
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
  "field-notes": [STUDIO_ROLL_PHOTOS[11]],
  "quiet-pair": [STUDIO_ROLL_PHOTOS[6], STUDIO_ROLL_PHOTOS[7]],
  "light-studies": [STUDIO_ROLL_PHOTOS[10], STUDIO_ROLL_PHOTOS[4], STUDIO_ROLL_PHOTOS[0]],
  viewfinder: [STUDIO_ROLL_PHOTOS[1]],
  "medium-67": [STUDIO_ROLL_PHOTOS[11]],
  "super-8": [STUDIO_ROLL_PHOTOS[4]],
  specimen: [STUDIO_ROLL_PHOTOS[3], STUDIO_ROLL_PHOTOS[5], STUDIO_ROLL_PHOTOS[9], STUDIO_ROLL_PHOTOS[10]],
  lookbook: [STUDIO_ROLL_PHOTOS[6], STUDIO_ROLL_PHOTOS[7], STUDIO_ROLL_PHOTOS[10]],
  "glass-mount": [STUDIO_ROLL_PHOTOS[8]],
  "twin-35": [STUDIO_ROLL_PHOTOS[0], STUDIO_ROLL_PHOTOS[10]],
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
  const spec = getCameraFramePreset(preset);
  if (!spec) return [];
  const createdAt = new Date().toISOString();
  return (presetSamples[preset] ?? defaultSamples).slice(0, spec.count).map(({ id, caption, file }) => ({
    id: `frame-preview-${id}`,
    originalDataUrl: samplePath(file),
    caption,
    source: "import",
    createdAt,
    recipe: { ...recipe, dateStamp: false },
  }));
}
