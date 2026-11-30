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
  allowedAspects?: readonly PosterAspect[];
  photoRatio: number;
  defaultTone: TemplatePaperTone;
  previewBg: string;
  slots: readonly TemplateSlotRect[];
  captionAt?: number;
  /** True when the renderer honors user-selected paperTone swatches */
  supportsPaper?: boolean;
  /** True for authentic physical film/instant formats whose aspect ratio should stay locked */
  fixedAspect?: boolean;
}

export const TEMPLATE_CATEGORIES: readonly { id: TemplateCategory; label: string }[] = [
  { id: "all", label: "All" },
  { id: "film", label: "Film" },
  { id: "cinema", label: "Cinema" },
  { id: "editorial", label: "Editorial" },
  { id: "strip", label: "Strip" },
  { id: "archive", label: "Archive" },
];

export const CAMERA_FRAME_PRESETS: readonly CameraFrameSpec[] = [
  {
    id: "sprocket-135",
    name: "35mm Gate",
    title: "",
    subtitle: "",
    description: "True 3:2 frame inside physical 35mm sprocket perforations and amber DX edge markings.",
    category: "film",
    count: 1,
    aspect: "4:5",
    allowedAspects: ["4:5", "9:16", "3:4", "1:1", "3:2"],
    photoRatio: 3 / 2,
    defaultTone: "black",
    previewBg: "#000000",
    supportsPaper: true,
    fixedAspect: false,
    slots: [{ x: 0.07, y: 0.256, w: 0.86, h: 0.459 }],
  },
  {
    id: "over-sprocket",
    name: "Over-Sprocket",
    title: "",
    subtitle: "",
    description: "Full-bleed panoramic exposure burned straight across the 35mm sprocket holes.",
    category: "film",
    count: 1,
    aspect: "3:2",
    allowedAspects: ["3:2", "4:5", "1:1"],
    photoRatio: 1.77,
    defaultTone: "black",
    previewBg: "#000000",
    supportsPaper: false,
    fixedAspect: false,
    slots: [{ x: 0.04, y: 0.085, w: 0.92, h: 0.779 }],
  },
  {
    id: "square-120",
    name: "120 Square",
    title: "",
    subtitle: "",
    description: "Classic 6×6 medium-format black rebate border with start arrows and edge numerals.",
    category: "film",
    count: 1,
    aspect: "1:1",
    allowedAspects: ["1:1", "4:5", "3:4", "9:16", "3:2"],
    photoRatio: 1,
    defaultTone: "black",
    previewBg: "#000000",
    supportsPaper: true,
    fixedAspect: false,
    slots: [{ x: 0.12, y: 0.12, w: 0.76, h: 0.76 }],
  },
  {
    id: "slide-mount",
    name: "Slide Mount",
    title: "",
    subtitle: "",
    description: "Cardboard 50×50 positive slide mount with debossed seal lines and stamped numbering.",
    category: "film",
    count: 1,
    aspect: "1:1",
    allowedAspects: ["1:1", "4:5", "3:4", "9:16", "3:2"],
    photoRatio: 1.127,
    defaultTone: "ivory",
    previewBg: "#efeae0",
    supportsPaper: true,
    fixedAspect: false,
    slots: [{ x: 0.145, y: 0.175, w: 0.71, h: 0.63, radius: 0.014 }],
  },
  {
    id: "instax-mini",
    name: "Instax Mini",
    title: "",
    subtitle: "",
    description: "True-proportion instant film card with thick bottom chin and selectable satin paper stock.",
    category: "film",
    count: 1,
    aspect: "4:5",
    allowedAspects: ["4:5", "9:16", "3:4", "1:1"],
    photoRatio: 0.742,
    defaultTone: "white",
    previewBg: "#151517",
    supportsPaper: true,
    fixedAspect: false,
    slots: [{ x: 0.219, y: 0.121, w: 0.562, h: 0.606, radius: 0.006 }],
  },
  {
    id: "polaroid-float",
    name: "Instant",
    title: "",
    subtitle: "",
    description: "Classic square Polaroid print with recessed emulsion lip and selectable card stock over a soft backdrop.",
    category: "film",
    count: 1,
    aspect: "9:16",
    allowedAspects: ["9:16", "4:5", "3:4", "1:1"],
    photoRatio: 1,
    defaultTone: "white",
    previewBg: "#1a1b1e",
    supportsPaper: true,
    fixedAspect: false,
    slots: [{ x: 0.15, y: 0.249, w: 0.7, h: 0.394, radius: 0.004 }],
  },
  {
    id: "cinema",
    name: "Cinema",
    title: "",
    subtitle: "",
    description: "True 2.39:1 widescreen film still mounted on selectable gallery paper across any format.",
    category: "cinema",
    count: 1,
    aspect: "4:5",
    allowedAspects: ["4:5", "9:16", "3:4", "1:1", "3:2", "2.39:1"],
    photoRatio: 2.39,
    defaultTone: "black",
    previewBg: "#000000",
    supportsPaper: true,
    fixedAspect: false,
    slots: [{ x: 0.06, y: 0.338, w: 0.88, h: 0.295, radius: 0.005 }],
  },
  {
    id: "chroniques",
    name: "Chroniques",
    title: "",
    subtitle: "",
    description: "Fine cotton rag book plate with generous margins and optional centered colophon.",
    category: "editorial",
    count: 1,
    aspect: "4:5",
    allowedAspects: ["4:5", "9:16", "3:4", "1:1", "3:2"],
    photoRatio: 4 / 5,
    defaultTone: "ivory",
    previewBg: "#efeae0",
    supportsPaper: true,
    fixedAspect: false,
    slots: [{ x: 0.125, y: 0.1, w: 0.75, h: 0.65 }],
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
    allowedAspects: ["4:5", "9:16", "3:4", "1:1"],
    photoRatio: 0.83,
    defaultTone: "black",
    previewBg: "#1a1d24",
    supportsPaper: false,
    fixedAspect: false,
    slots: [{ x: 0.111, y: 0.104, w: 0.778, h: 0.749, radius: 0.018 }],
  },
  {
    id: "monograph",
    name: "Monograph",
    title: "",
    subtitle: "",
    description: "Asymmetric editorial story column with vertical serif gutter rule.",
    category: "editorial",
    count: 3,
    aspect: "9:16",
    allowedAspects: ["9:16", "4:5", "3:4"],
    photoRatio: 1.58,
    defaultTone: "ivory",
    previewBg: "#efeae0",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0.19, y: 0.075, w: 0.75, h: 0.266 },
      { x: 0.19, y: 0.357, w: 0.75, h: 0.266 },
      { x: 0.19, y: 0.639, w: 0.75, h: 0.266 },
    ],
  },
  {
    id: "photobooth-4",
    name: "Photobooth",
    title: "",
    subtitle: "",
    description: "Classic 4-frame vertical photobooth paper strip with subtle date imprint.",
    category: "strip",
    count: 4,
    aspect: "9:16",
    allowedAspects: ["9:16", "4:5", "3:4"],
    photoRatio: 1.66,
    defaultTone: "white",
    previewBg: "#ffffff",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0.197, y: 0.036, w: 0.606, h: 0.2055 },
      { x: 0.197, y: 0.2555, w: 0.606, h: 0.2055 },
      { x: 0.197, y: 0.475, w: 0.606, h: 0.2055 },
      { x: 0.197, y: 0.6945, w: 0.606, h: 0.2055 },
    ],
  },
  {
    id: "monolith",
    name: "Monolith",
    title: "",
    subtitle: "",
    description: "Museum exhibition poster with vertical perimeter typography.",
    category: "archive",
    count: 1,
    aspect: "4:5",
    allowedAspects: ["4:5", "9:16", "3:4", "1:1", "3:2"],
    photoRatio: 0.78,
    defaultTone: "black",
    previewBg: "#000000",
    supportsPaper: true,
    fixedAspect: false,
    slots: [{ x: 0.16, y: 0.1, w: 0.68, h: 0.7 }],
  },
  {
    id: "contact-sheet",
    name: "Contact Sheet",
    title: "",
    subtitle: "",
    description: "Darkroom 3×2 film contact sheet with sprockets, amber edge codes, and a grease-pencil hero mark.",
    category: "archive",
    count: 6,
    aspect: "4:5",
    allowedAspects: ["4:5", "3:4", "1:1", "9:16"],
    photoRatio: 3 / 2,
    defaultTone: "black",
    previewBg: "#000000",
    supportsPaper: false,
    fixedAspect: false,
    slots: [
      { x: 0.07, y: 0.136, w: 0.417, h: 0.2224 },
      { x: 0.513, y: 0.136, w: 0.417, h: 0.2224 },
      { x: 0.07, y: 0.4144, w: 0.417, h: 0.2224 },
      { x: 0.513, y: 0.4144, w: 0.417, h: 0.2224 },
      { x: 0.07, y: 0.6928, w: 0.417, h: 0.2224 },
      { x: 0.513, y: 0.6928, w: 0.417, h: 0.2224 },
    ],
  },
] as const;

/**
 * Retired frame presets kept strictly for backward compatibility with saved pieces & drafts.
 */
export const LEGACY_CAMERA_FRAME_PRESETS: readonly CameraFrameSpec[] = [
  {
    id: "half-sprocket",
    name: "Half-Frame 35",
    title: "",
    subtitle: "18×24MM DIPTYCH",
    description: "Two vertical 18×24 half-frame exposures separated by a crisp gate bar inside 35mm film.",
    category: "film",
    count: 2,
    aspect: "4:5",
    photoRatio: 0.75,
    defaultTone: "obsidian",
    previewBg: "#0a0a0b",
    supportsPaper: false,
    fixedAspect: true,
    slots: [
      { x: 0.07, y: 0.261, w: 0.417, h: 0.444 },
      { x: 0.513, y: 0.261, w: 0.417, h: 0.444 },
    ],
  },
  {
    id: "quiet-pair",
    name: "Quiet Pair",
    title: "",
    subtitle: "",
    description: "An asymmetrical diptych for a scene and the detail that goes with it.",
    category: "editorial",
    count: 2,
    aspect: "4:5",
    photoRatio: 4 / 5,
    defaultTone: "white",
    previewBg: "#ffffff",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0.08, y: 0.09, w: 0.5, h: 0.59 },
      { x: 0.62, y: 0.36, w: 0.3, h: 0.32 },
    ],
    captionAt: 0.755,
  },
  {
    id: "light-studies",
    name: "Light Studies",
    title: "",
    subtitle: "",
    description: "One wide photograph and two smaller studies on a dark mount.",
    category: "editorial",
    count: 3,
    aspect: "4:5",
    photoRatio: 3 / 2,
    defaultTone: "obsidian",
    previewBg: "#141415",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0.08, y: 0.075, w: 0.84, h: 0.39 },
      { x: 0.08, y: 0.49, w: 0.405, h: 0.235 },
      { x: 0.515, y: 0.49, w: 0.405, h: 0.235 },
    ],
    captionAt: 0.785,
  },
  {
    id: "lookbook",
    name: "Lookbook",
    title: "",
    subtitle: "",
    description: "Three-tier magazine spread pairing full-bleed plates with a clean inset caption band.",
    category: "editorial",
    count: 3,
    aspect: "9:16",
    photoRatio: 1.65,
    defaultTone: "white",
    previewBg: "#ffffff",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0, y: 0, w: 1, h: 0.34 },
      { x: 0.461, y: 0.401, w: 0.48, h: 0.198 },
      { x: 0, y: 0.66, w: 1, h: 0.34 },
    ],
  },
  {
    id: "exhibition",
    name: "Exhibition",
    title: "",
    subtitle: "",
    description: "Museum catalog triptych on gallery paper with corner issue metadata.",
    category: "editorial",
    count: 3,
    aspect: "4:5",
    photoRatio: 0.66,
    defaultTone: "ivory",
    previewBg: "#efeae0",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0.059, y: 0.322, w: 0.281, h: 0.342 },
      { x: 0.359, y: 0.322, w: 0.281, h: 0.342 },
      { x: 0.659, y: 0.322, w: 0.281, h: 0.342 },
    ],
  },
  {
    id: "triptych-press",
    name: "Press",
    title: "",
    subtitle: "",
    description: "Split theatrical poster with an archival credit band between two wide stills.",
    category: "cinema",
    count: 2,
    aspect: "4:5",
    photoRatio: 1.89,
    defaultTone: "ivory",
    previewBg: "#f3efe6",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0, y: 0, w: 1, h: 0.422 },
      { x: 0, y: 0.578, w: 1, h: 0.422 },
    ],
  },
  {
    id: "contact-strip",
    name: "Sprocket",
    title: "",
    subtitle: "",
    description: "Centered black 35mm sprocket film strip floating on a clean gallery paper sheet.",
    category: "strip",
    count: 4,
    aspect: "9:16",
    photoRatio: 1.01,
    defaultTone: "white",
    previewBg: "#ffffff",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0.304, y: 0.041, w: 0.393, h: 0.219 },
      { x: 0.304, y: 0.271, w: 0.393, h: 0.219 },
      { x: 0.304, y: 0.502, w: 0.393, h: 0.219 },
      { x: 0.304, y: 0.732, w: 0.393, h: 0.219 },
    ],
  },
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
    supportsPaper: true,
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
    supportsPaper: true,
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
    supportsPaper: true,
    slots: [
      { x: 0.16, y: 0.16, w: 0.68, h: 0.32 },
      { x: 0.16, y: 0.5, w: 0.68, h: 0.32 },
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
    supportsPaper: true,
    slots: [
      { x: 0.078, y: 0.37, w: 0.27, h: 0.29 },
      { x: 0.365, y: 0.34, w: 0.27, h: 0.29 },
      { x: 0.652, y: 0.4, w: 0.27, h: 0.29 },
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
    supportsPaper: true,
    slots: [
      { x: 0.089, y: 0.093, w: 0.822, h: 0.197, radius: 0.02 },
      { x: 0.089, y: 0.302, w: 0.822, h: 0.197, radius: 0.02 },
      { x: 0.089, y: 0.511, w: 0.822, h: 0.197, radius: 0.02 },
      { x: 0.089, y: 0.72, w: 0.822, h: 0.197, radius: 0.02 },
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
    supportsPaper: true,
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
    supportsPaper: true,
    slots: [
      { x: 0.089, y: 0.147, w: 0.395, h: 0.351 },
      { x: 0.516, y: 0.147, w: 0.395, h: 0.351 },
      { x: 0.089, y: 0.541, w: 0.395, h: 0.351 },
      { x: 0.516, y: 0.541, w: 0.395, h: 0.351 },
    ],
  },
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
    supportsPaper: true,
    slots: [{ x: 0.08, y: 0.075, w: 0.84, h: 0.63 }],
    captionAt: 0.765,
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
    supportsPaper: false,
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
    supportsPaper: false,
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
    supportsPaper: false,
    slots: [{ x: 0.096, y: 0.095, w: 0.837, h: 0.81, radius: 0.026 }],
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
    supportsPaper: true,
    slots: [
      { x: 0.078, y: 0.095, w: 0.415, h: 0.386 },
      { x: 0.519, y: 0.095, w: 0.415, h: 0.386 },
      { x: 0.078, y: 0.513, w: 0.415, h: 0.386 },
      { x: 0.519, y: 0.513, w: 0.415, h: 0.386 },
    ],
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
    supportsPaper: true,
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
    supportsPaper: true,
    slots: [
      { x: 0.031, y: 0.035, w: 0.465, h: 0.93 },
      { x: 0.504, y: 0.035, w: 0.465, h: 0.93 },
    ],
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
    supportsPaper: true,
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
    supportsPaper: true,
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
    supportsPaper: true,
    slots: [
      { x: 0.052, y: 0.145, w: 0.437, h: 0.238 },
      { x: 0.511, y: 0.145, w: 0.437, h: 0.238 },
      { x: 0, y: 0.482, w: 1, h: 0.518 },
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
    supportsPaper: true,
    slots: [
      { x: 0.132, y: 0.091, w: 0.735, h: 0.264, radius: 0.04 },
      { x: 0.132, y: 0.368, w: 0.735, h: 0.264, radius: 0.04 },
      { x: 0.132, y: 0.646, w: 0.735, h: 0.264, radius: 0.04 },
    ],
  },
  {
    id: "darkroom-carrier",
    name: "Darkroom Gate",
    title: "",
    subtitle: "SILVER GELATIN PRINT",
    description: "Hand-filed enlarger negative carrier border with raw darkroom rebate bite.",
    category: "film",
    count: 1,
    aspect: "4:5",
    photoRatio: 4 / 5,
    defaultTone: "obsidian",
    previewBg: "#111112",
    supportsPaper: false,
    captionAt: 0.94,
    slots: [{ x: 0.08, y: 0.08, w: 0.84, h: 0.81 }],
  },
  {
    id: "contact-register",
    name: "Proof Register",
    title: "",
    subtitle: "SIX-FRAME PROOF",
    description: "Six-frame darkroom proof sheet marked with subtle crop corner ticks.",
    category: "film",
    count: 6,
    aspect: "4:5",
    photoRatio: 3 / 4,
    defaultTone: "obsidian",
    previewBg: "#0b0b0c",
    supportsPaper: false,
    slots: [
      { x: 0.09, y: 0.13, w: 0.38, h: 0.23 },
      { x: 0.53, y: 0.13, w: 0.38, h: 0.23 },
      { x: 0.09, y: 0.39, w: 0.38, h: 0.23 },
      { x: 0.53, y: 0.39, w: 0.38, h: 0.23 },
      { x: 0.09, y: 0.65, w: 0.38, h: 0.23 },
      { x: 0.53, y: 0.65, w: 0.38, h: 0.23 },
    ],
  },
  {
    id: "cinema-5",
    name: "Cinema Five",
    title: "",
    subtitle: "5-FRAME 35MM",
    description: "Five consecutive 35mm cinema frames aligned inside a vertical sprocket strip.",
    category: "film",
    count: 5,
    aspect: "9:16",
    photoRatio: 16 / 9,
    defaultTone: "obsidian",
    previewBg: "#0a0a0b",
    supportsPaper: false,
    slots: [
      { x: 0.135, y: 0.06, w: 0.73, h: 0.155 },
      { x: 0.135, y: 0.235, w: 0.73, h: 0.155 },
      { x: 0.135, y: 0.41, w: 0.73, h: 0.155 },
      { x: 0.135, y: 0.585, w: 0.73, h: 0.155 },
      { x: 0.135, y: 0.76, w: 0.73, h: 0.155 },
    ],
  },
  {
    id: "letterbox",
    name: "Letterbox",
    title: "",
    subtitle: "WIDE FRAME",
    description: "A quiet widescreen frame with a slim archival edge and cinema spacing.",
    category: "cinema",
    count: 1,
    aspect: "2.39:1",
    photoRatio: 2.39,
    defaultTone: "obsidian",
    previewBg: "#0f1012",
    supportsPaper: true,
    slots: [{ x: 0.045, y: 0.08, w: 0.91, h: 0.84 }],
  },
  {
    id: "contact-6",
    name: "Contact 6",
    title: "",
    subtitle: "CONTACT PROOF",
    description: "Six small exposures arranged 3 across on warm ivory cotton stock.",
    category: "archive",
    count: 6,
    aspect: "4:5",
    photoRatio: 0.82,
    defaultTone: "ivory",
    previewBg: "#efeae0",
    supportsPaper: true,
    slots: [
      { x: 0.0675, y: 0.21, w: 0.275, h: 0.268 },
      { x: 0.3625, y: 0.21, w: 0.275, h: 0.268 },
      { x: 0.6575, y: 0.21, w: 0.275, h: 0.268 },
      { x: 0.0675, y: 0.515, w: 0.275, h: 0.268 },
      { x: 0.3625, y: 0.515, w: 0.275, h: 0.268 },
      { x: 0.6575, y: 0.515, w: 0.275, h: 0.268 },
    ],
  },
];

export const PAPER_SWATCHES: readonly { id: TemplatePaperTone; label: string; hex: string }[] = [
  { id: "white", label: "White", hex: "#ffffff" },
  { id: "ivory", label: "Ivory", hex: "#efeae0" },
  { id: "sage", label: "Sage", hex: "#e5e9e2" },
  { id: "black", label: "Black", hex: "#000000" },
];

export function isDarkPaper(tone?: TemplatePaperTone): boolean {
  return tone === "black" || tone === "obsidian";
}

export function getPaperHex(tone?: TemplatePaperTone): string {
  switch (tone) {
    case "white": return "#ffffff";
    case "sage": return "#e5e9e2";
    case "black": return "#000000";
    case "obsidian": return "#121213";
    default: return "#efeae0";
  }
}

export function getCameraFramePreset(layout: ComposeLayout) {
  return (
    CAMERA_FRAME_PRESETS.find((preset) => preset.id === layout)
    ?? LEGACY_CAMERA_FRAME_PRESETS.find((preset) => preset.id === layout)
  );
}

export function getPosterRatio(aspect: PosterAspect) {
  switch (aspect) {
    case "1:1": return 1;
    case "3:4": return 3 / 4;
    case "3:2": return 1.5;
    case "2.39:1": return 2.39;
    case "9:16": return 9 / 16;
    default: return 4 / 5;
  }
}

export function getAllowedAspects(layout: ComposeLayout): readonly PosterAspect[] {
  const preset = getCameraFramePreset(layout);
  if (preset?.allowedAspects?.length) return preset.allowedAspects;
  if (preset?.fixedAspect) return [preset.aspect];
  return ["4:5", "9:16", "3:4", "1:1"];
}

function fitNormBox(maxW: number, maxH: number, targetPixelRatio: number, canvasRatio: number) {
  let w = maxW;
  let h = (w * canvasRatio) / targetPixelRatio;
  if (h > maxH) {
    h = maxH;
    w = (h * targetPixelRatio) / canvasRatio;
  }
  return { w, h };
}

export function getInstantCardRect(
  presetId: "instax-mini" | "polaroid-float",
  aspect: PosterAspect,
): TemplateSlotRect {
  const ratio = getPosterRatio(aspect);
  const isInstax = presetId === "instax-mini";
  const cardRatio = isInstax ? 54 / 86 : 88 / 107;
  const { w, h } = fitNormBox(isInstax ? 0.74 : 0.78, isInstax ? 0.84 : 0.82, cardRatio, ratio);
  const x = (1 - w) / 2;
  const y = Math.max(0.05, (1 - h) / 2 - 0.01);
  return { x, y, w, h, radius: isInstax ? 0.015 : 0.006 };
}

/**
 * Single source of truth for normalized (0..1) photo slot coordinates for any (layout, aspect).
 * Shared by posterComposer.ts, FrameTemplateArt.tsx, and ComposeScreen interactive drag/pinch overlay.
 */
export function getComposedSlotRects(
  layout: ComposeLayout,
  aspect: PosterAspect,
): TemplateSlotRect[] {
  const ratio = getPosterRatio(aspect);

  switch (layout) {
    case "sprocket-135": {
      const { w, h } = fitNormBox(0.86, ratio >= 1.2 ? 0.66 : 0.56, 3 / 2, ratio);
      return [{ x: (1 - w) / 2, y: Math.max(0.14, (1 - h) / 2 - 0.015), w, h, radius: 0.007 }];
    }
    case "over-sprocket": {
      const { w, h } = fitNormBox(0.92, 0.78, 1.77, ratio);
      const y = ratio >= 1.2 ? 0.085 : Math.max(0.08, (1 - h) / 2 - 0.015);
      return [{ x: (1 - w) / 2, y, w, h, radius: 0.004 }];
    }
    case "square-120": {
      const { w, h } = fitNormBox(0.76, ratio >= 1.2 ? 0.68 : 0.76, 1, ratio);
      return [{ x: (1 - w) / 2, y: Math.max(0.1, (1 - h) / 2 - 0.01), w, h, radius: 0.007 }];
    }
    case "slide-mount": {
      const { w, h } = fitNormBox(0.71, ratio >= 1.2 ? 0.6 : 0.63, 1.127, ratio);
      return [{ x: (1 - w) / 2, y: Math.max(0.14, (1 - h) / 2 - 0.01), w, h, radius: 0.014 }];
    }
    case "instax-mini": {
      const card = getInstantCardRect("instax-mini", aspect);
      return [{
        x: card.x + card.w * 0.074,
        y: card.y + card.h * 0.058,
        w: card.w * 0.852,
        h: card.h * 0.721,
        radius: 0.005,
      }];
    }
    case "polaroid-float": {
      const card = getInstantCardRect("polaroid-float", aspect);
      return [{
        x: card.x + card.w * 0.051,
        y: card.y + card.h * 0.051,
        w: card.w * 0.898,
        h: card.h * 0.738,
        radius: 0.003,
      }];
    }
    case "cinema": {
      if (aspect === "2.39:1") {
        return [{ x: 0.022, y: 0.03, w: 0.956, h: 0.94, radius: 0.016 }];
      }
      const { w, h } = fitNormBox(0.88, 0.74, 2.39, ratio);
      return [{ x: (1 - w) / 2, y: Math.max(0.08, (1 - h) / 2 - 0.015), w, h, radius: 0.005 }];
    }
    case "chroniques": {
      if (ratio >= 1.2) {
        const { w, h } = fitNormBox(0.74, 0.64, 1.45, ratio);
        return [{ x: (1 - w) / 2, y: 0.095, w, h }];
      }
      return [{ x: 0.125, y: 0.1, w: 0.75, h: 0.65 }];
    }
    case "glass-mount": {
      return [{ x: 0.111, y: 0.104, w: 0.778, h: 0.749, radius: 0.018 }];
    }
    case "monograph": {
      const topPad = 0.075;
      const botPad = 0.095;
      const gap = 0.016;
      const h = (1 - topPad - botPad - gap * 2) / 3;
      return [0, 1, 2].map((i) => ({
        x: 0.19,
        y: topPad + i * (h + gap),
        w: 0.75,
        h,
      }));
    }
    case "photobooth-4": {
      const topY = 0.036;
      const botFooter = 0.1;
      const gap = 0.014;
      const h = (1 - topY - botFooter - gap * 3) / 4;
      const w = Math.min(0.68, (h * 1.66) / ratio);
      const x = (1 - w) / 2;
      return [0, 1, 2, 3].map((i) => ({
        x,
        y: topY + i * (h + gap),
        w,
        h,
        radius: 0.005,
      }));
    }
    case "monolith": {
      const w = ratio >= 1.2 ? 0.62 : 0.68;
      const h = ratio >= 1.2 ? 0.72 : 0.7;
      return [{ x: (1 - w) / 2, y: 0.1, w, h }];
    }
    case "contact-sheet": {
      const gapX = 0.026;
      const maxCellW = (1 - 0.14 - gapX) / 2;
      const topArea = 0.115;
      const botArea = 0.065;
      const rowGap = 0.056;
      const maxCellH = (1 - topArea - botArea - rowGap * 2) / 3;
      const { w: cellW, h: cellH } = fitNormBox(maxCellW, maxCellH, 3 / 2, ratio);
      const startX = (1 - (cellW * 2 + gapX)) / 2;
      const totalGridH = cellH * 3 + rowGap * 2;
      const startY = topArea + Math.max(0, (1 - topArea - botArea - totalGridH) / 2);
      const rects: TemplateSlotRect[] = [];
      for (let row = 0; row < 3; row++) {
        for (let col = 0; col < 2; col++) {
          rects.push({
            x: startX + col * (cellW + gapX),
            y: startY + row * (cellH + rowGap),
            w: cellW,
            h: cellH,
            radius: 0.003,
          });
        }
      }
      return rects;
    }
    case "poster":
      return [{ x: 0.035, y: 0.028, w: 0.93, h: 0.78 }];
    case "diptych":
      return [
        { x: 0.05, y: 0.055, w: 0.44, h: 0.76 },
        { x: 0.51, y: 0.055, w: 0.44, h: 0.76 },
      ];
    case "strip":
      return [
        { x: 0.083, y: 0.03, w: 0.834, h: 0.28 },
        { x: 0.083, y: 0.33, w: 0.834, h: 0.28 },
        { x: 0.083, y: 0.63, w: 0.834, h: 0.28 },
      ];
    case "contact":
      return [{ x: 0.052, y: 0.12, w: 0.896, h: 0.78 }];
    default: {
      const preset = getCameraFramePreset(layout);
      return preset ? [...preset.slots] : [{ x: 0.06, y: 0.06, w: 0.88, h: 0.88 }];
    }
  }
}

const defaultSamples = [STUDIO_ROLL_PHOTOS[0], STUDIO_ROLL_PHOTOS[4], STUDIO_ROLL_PHOTOS[1], STUDIO_ROLL_PHOTOS[10], STUDIO_ROLL_PHOTOS[3], STUDIO_ROLL_PHOTOS[7]];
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
  "photobooth-4": [STUDIO_ROLL_PHOTOS[6], STUDIO_ROLL_PHOTOS[7], STUDIO_ROLL_PHOTOS[8], STUDIO_ROLL_PHOTOS[10]],
  "triptych-press": [STUDIO_ROLL_PHOTOS[0], STUDIO_ROLL_PHOTOS[10]],
  monograph: [STUDIO_ROLL_PHOTOS[6], STUDIO_ROLL_PHOTOS[7], STUDIO_ROLL_PHOTOS[10]],
  exhibition: [STUDIO_ROLL_PHOTOS[9], STUDIO_ROLL_PHOTOS[11], STUDIO_ROLL_PHOTOS[3]],
  "poetry-strip": [STUDIO_ROLL_PHOTOS[5], STUDIO_ROLL_PHOTOS[7], STUDIO_ROLL_PHOTOS[10], STUDIO_ROLL_PHOTOS[4]],
  folio: [STUDIO_ROLL_PHOTOS[9], STUDIO_ROLL_PHOTOS[3], STUDIO_ROLL_PHOTOS[8]],
  proof: [STUDIO_ROLL_PHOTOS[3], STUDIO_ROLL_PHOTOS[5], STUDIO_ROLL_PHOTOS[9], STUDIO_ROLL_PHOTOS[10]],
  "sprocket-135": [STUDIO_ROLL_PHOTOS[0]],
  "over-sprocket": [STUDIO_ROLL_PHOTOS[4]],
  "half-sprocket": [STUDIO_ROLL_PHOTOS[3], STUDIO_ROLL_PHOTOS[5]],
  "square-120": [STUDIO_ROLL_PHOTOS[11]],
  "slide-mount": [STUDIO_ROLL_PHOTOS[8]],
  "darkroom-carrier": [STUDIO_ROLL_PHOTOS[9]],
  "instax-mini": [STUDIO_ROLL_PHOTOS[7]],
  "contact-register": [STUDIO_ROLL_PHOTOS[0], STUDIO_ROLL_PHOTOS[3], STUDIO_ROLL_PHOTOS[4], STUDIO_ROLL_PHOTOS[5], STUDIO_ROLL_PHOTOS[9], STUDIO_ROLL_PHOTOS[10]],
  chroniques: [STUDIO_ROLL_PHOTOS[6]],
  "cinema-5": [STUDIO_ROLL_PHOTOS[4], STUDIO_ROLL_PHOTOS[0], STUDIO_ROLL_PHOTOS[1], STUDIO_ROLL_PHOTOS[10], STUDIO_ROLL_PHOTOS[8]],
  letterbox: [STUDIO_ROLL_PHOTOS[2]],
  "contact-6": [STUDIO_ROLL_PHOTOS[0], STUDIO_ROLL_PHOTOS[3], STUDIO_ROLL_PHOTOS[5], STUDIO_ROLL_PHOTOS[7], STUDIO_ROLL_PHOTOS[9], STUDIO_ROLL_PHOTOS[11]],
  "contact-sheet": [STUDIO_ROLL_PHOTOS[0], STUDIO_ROLL_PHOTOS[3], STUDIO_ROLL_PHOTOS[4], STUDIO_ROLL_PHOTOS[5], STUDIO_ROLL_PHOTOS[9], STUDIO_ROLL_PHOTOS[11]],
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
