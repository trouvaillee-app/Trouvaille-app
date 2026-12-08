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
  /** Optional circular slot mask (used by circular calendar/dot templates) */
  shape?: "circle";
}

export interface TemplateTextZone {
  /** Field key: "title" mirrors draft.title, "subtitle" mirrors draft.subtitle, extra keys live in draft.textFields */
  id: string;
  label: string;
  placeholder: string;
  /** Tasteful minimal starter copy for typography-led templates; clearing it draws zero text */
  defaultText?: string;
  multiline?: boolean;
  maxLength?: number;
  /** Normalized 0..1 interactive tap hitbox matching rendered canvas text */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CameraFrameSpec {
  id: CameraFramePreset;
  name: string;
  title: string;
  subtitle: string;
  description: string;
  category: Exclude<TemplateCategory, "all" | "picks">;
  count: number;
  minPhotos?: number;
  maxPhotos?: number;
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
  { id: "picks", label: "Editorial Picks" },
  { id: "all", label: "All" },
  { id: "film", label: "Film" },
  { id: "cinema", label: "Cinema" },
  { id: "editorial", label: "Editorial" },
  { id: "strip", label: "Strip" },
  { id: "archive", label: "Archive" },
];

export const EDITORIAL_PICK_PRESET_IDS: readonly CameraFramePreset[] = [
  "sprocket-135",
  "cinema-review",
  "swatch-card",
  "spiral-journal",
  "editorial-letter",
  "polaroid-stack",
  "magazine-spread",
  "knockout-poster",
  "photobooth-4",
  "film-roll-4",
  "cinema-triptych",
  "grid-15",
  "calendar-recap",
  "edition-grid",
  "monthly-calendar",
  "boarding-pass",
  "story-chapter",
];

let editorialPickCache: readonly CameraFrameSpec[] | null = null;

export function getEditorialPickPresets(): readonly CameraFrameSpec[] {
  if (editorialPickCache) return editorialPickCache;
  const byId = new Map(CAMERA_FRAME_PRESETS.map((item) => [item.id, item]));
  editorialPickCache = EDITORIAL_PICK_PRESET_IDS
    .map((id) => byId.get(id))
    .filter((item): item is CameraFrameSpec => Boolean(item));
  return editorialPickCache;
}

export function getTemplatesForCategory(category: TemplateCategory): readonly CameraFrameSpec[] {
  if (category === "all") return CAMERA_FRAME_PRESETS;
  if (category === "picks") return getEditorialPickPresets();
  return CAMERA_FRAME_PRESETS.filter((item) => item.category === category);
}

export const CAMERA_FRAME_PRESETS: readonly CameraFrameSpec[] = [
  {
    id: "sprocket-135",
    name: "35mm Gate",
    title: "",
    subtitle: "",
    description: "True 3:2 frame inside physical 35mm acetate sprocket perforations, adjacent roll slivers, and silver edge markings.",
    category: "film",
    count: 1,
    aspect: "4:5",
    allowedAspects: ["4:5", "9:16", "3:4", "1:1", "3:2"],
    photoRatio: 3 / 2,
    defaultTone: "black",
    previewBg: "#000000",
    supportsPaper: true,
    fixedAspect: false,
    slots: [{ x: 0.08, y: 0.261, w: 0.84, h: 0.448 }],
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
    id: "polaroid-script",
    name: "Handwritten",
    title: "",
    subtitle: "",
    description: "Vintage Polaroid 600 frame with subtle darkroom edge numbers and an editable handwritten cursive note.",
    category: "film",
    count: 1,
    aspect: "4:5",
    allowedAspects: ["4:5", "9:16", "3:4", "1:1"],
    photoRatio: 1,
    defaultTone: "ivory",
    previewBg: "#161618",
    supportsPaper: true,
    fixedAspect: false,
    slots: [{ x: 0.153, y: 0.151, w: 0.694, h: 0.554, radius: 0.004 }],
  },
  {
    id: "polaroid-aura",
    name: "Aura Instant",
    title: "",
    subtitle: "",
    description: "Matte warm-taupe instant card over an auto-sampled atmospheric aura on dark tones, or a portrait gallery card on light paper.",
    category: "film",
    count: 1,
    aspect: "4:5",
    allowedAspects: ["4:5", "9:16", "3:4", "1:1"],
    photoRatio: 1,
    defaultTone: "black",
    previewBg: "#252936",
    supportsPaper: true,
    fixedAspect: false,
    slots: [{ x: 0.135, y: 0.131, w: 0.73, h: 0.584, radius: 0.002 }],
  },
  {
    id: "polaroid-stack",
    name: "Dual Polaroid",
    title: "",
    subtitle: "",
    description: "Layered two-photo composition pairing a creased matted print and 2×4 folded archival sheet behind a clipped Polaroid.",
    category: "film",
    count: 2,
    aspect: "4:5",
    allowedAspects: ["4:5", "9:16", "3:4", "1:1"],
    photoRatio: 0.85,
    defaultTone: "black",
    previewBg: "#000000",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0.125, y: 0.26, w: 0.54, h: 0.54 },
      { x: 0.388, y: 0.375, w: 0.33, h: 0.263 },
    ],
  },
  {
    id: "medium-67",
    name: "Medium 6×7",
    title: "",
    subtitle: "",
    description: "120 medium-format 6×7 negative with hand-filed carrier edge, glowing amber rebate arrows, and center optical reticle.",
    category: "film",
    count: 1,
    aspect: "3:2",
    allowedAspects: ["3:2", "4:5", "3:4", "1:1", "9:16"],
    photoRatio: 7 / 6,
    defaultTone: "black",
    previewBg: "#000000",
    supportsPaper: false,
    fixedAspect: false,
    slots: [{ x: 0.132, y: 0.1, w: 0.736, h: 0.8, radius: 0.012 }],
  },
  {
    id: "super-8",
    name: "Super 8 Gate",
    title: "",
    subtitle: "",
    description: "Authentic 4:3 Super 8 motion-picture gate with organic matte corners and a warm glowing left registration sprocket.",
    category: "film",
    count: 1,
    aspect: "3:2",
    allowedAspects: ["3:2", "4:5", "3:4", "1:1", "9:16"],
    photoRatio: 4 / 3,
    defaultTone: "black",
    previewBg: "#000000",
    supportsPaper: false,
    fixedAspect: false,
    slots: [{ x: 0.154, y: 0.09, w: 0.729, h: 0.82, radius: 0.028 }],
  },
  {
    id: "film-trio",
    name: "35mm Trio",
    title: "",
    subtitle: "",
    description: "Three-frame film strip: full-bleed Unfold white or dark negative vertically, and a white 1:1 trio strip horizontally.",
    category: "film",
    count: 3,
    aspect: "9:16",
    allowedAspects: ["9:16", "4:5", "3:4", "3:2", "1:1"],
    photoRatio: 1.58,
    defaultTone: "ivory",
    previewBg: "#faf9f6",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0.06, y: 0.02, w: 0.88, h: 0.311 },
      { x: 0.06, y: 0.342, w: 0.88, h: 0.311 },
      { x: 0.06, y: 0.664, w: 0.88, h: 0.311 },
    ],
  },
  {
    id: "film-diary",
    name: "Film Diary",
    title: "",
    subtitle: "",
    description: "Tactile dark notebook page mounted on gallery stock with a floating landscape instant card and cursive notes.",
    category: "film",
    count: 1,
    aspect: "4:5",
    allowedAspects: ["4:5", "9:16", "3:4", "1:1"],
    photoRatio: 1.72,
    defaultTone: "black",
    previewBg: "#0b0b0c",
    supportsPaper: true,
    fixedAspect: false,
    slots: [{ x: 0.22, y: 0.37, w: 0.56, h: 0.26 }],
  },
  {
    id: "polaroid-pinboard",
    name: "Pinboard",
    title: "",
    subtitle: "",
    description: "Four tilted Polaroid cards pinned and taped over a soft atmospheric photo backdrop with handwritten notes.",
    category: "film",
    count: 4,
    minPhotos: 1,
    maxPhotos: 5,
    aspect: "9:16",
    allowedAspects: ["9:16", "4:5", "3:4"],
    photoRatio: 1,
    defaultTone: "black",
    previewBg: "#1b2126",
    supportsPaper: false,
    fixedAspect: false,
    slots: [
      { x: 0.26, y: 0.07, w: 0.42, h: 0.25 },
      { x: 0.05, y: 0.34, w: 0.4, h: 0.24 },
      { x: 0.51, y: 0.34, w: 0.42, h: 0.25 },
      { x: 0.2, y: 0.64, w: 0.44, h: 0.26 },
    ],
  },
  {
    id: "film-top-sprocket",
    name: "Top Sprocket",
    title: "",
    subtitle: "",
    description: "Tall edge-to-edge 35mm print crowned by glowing top sprocket perforations and subtle edge stock markings.",
    category: "film",
    count: 1,
    aspect: "9:16",
    allowedAspects: ["9:16", "4:5", "3:4"],
    photoRatio: 0.66,
    defaultTone: "black",
    previewBg: "#060607",
    supportsPaper: false,
    fixedAspect: false,
    slots: [{ x: 0.025, y: 0.165, w: 0.95, h: 0.825 }],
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
    id: "cinephile",
    name: "Cinephile",
    title: "",
    subtitle: "",
    description: "Full-bleed dramatic movie still with smooth lower vignette, bold condensed headline, and editable quote.",
    category: "cinema",
    count: 1,
    aspect: "4:5",
    allowedAspects: ["4:5", "9:16", "3:4", "1:1"],
    photoRatio: 4 / 5,
    defaultTone: "black",
    previewBg: "#0a0a0c",
    supportsPaper: false,
    fixedAspect: false,
    slots: [{ x: 0, y: 0, w: 1, h: 1 }],
  },
  {
    id: "cinema-rail",
    name: "Cinema Rail",
    title: "",
    subtitle: "",
    description: "Atmospheric full-bleed film poster flanked by translucent vertical 35mm sprocket rails and floating title.",
    category: "cinema",
    count: 1,
    aspect: "4:5",
    allowedAspects: ["4:5", "9:16", "3:4"],
    photoRatio: 4 / 5,
    defaultTone: "black",
    previewBg: "#0c0c0e",
    supportsPaper: false,
    fixedAspect: false,
    slots: [{ x: 0, y: 0, w: 1, h: 1 }],
  },
  {
    id: "viewfinder",
    name: "Rangefinder",
    title: "",
    subtitle: "",
    description: "Frosted ground-glass surround framing a softly feathered optical viewfinder with glowing amber AF brackets.",
    category: "cinema",
    count: 1,
    aspect: "3:2",
    allowedAspects: ["3:2", "4:5", "1:1", "9:16"],
    photoRatio: 1.5,
    defaultTone: "black",
    previewBg: "#0e1210",
    supportsPaper: false,
    fixedAspect: false,
    slots: [{ x: 0.17, y: 0.17, w: 0.66, h: 0.66, radius: 0.028 }],
  },
  {
    id: "cinema-poster",
    name: "Title Poster",
    title: "",
    subtitle: "",
    description: "Indie cinema poster with bold top headline, italic tagline, billing credits, and wide-tracked release date.",
    category: "cinema",
    count: 1,
    aspect: "4:5",
    allowedAspects: ["4:5", "9:16", "3:4"],
    photoRatio: 4 / 5,
    defaultTone: "black",
    previewBg: "#0c0d0f",
    supportsPaper: false,
    fixedAspect: false,
    slots: [{ x: 0, y: 0, w: 1, h: 1 }],
  },
  {
    id: "cinema-review",
    name: "Film Study",
    title: "",
    subtitle: "",
    description: "Editorial cinema study pairing a full-bleed hero frame, auto-extracted 5-color palette bar, review text, and 3 inset stills.",
    category: "cinema",
    count: 4,
    minPhotos: 1,
    maxPhotos: 4,
    aspect: "4:5",
    allowedAspects: ["4:5", "9:16", "3:4"],
    photoRatio: 4 / 5,
    defaultTone: "black",
    previewBg: "#120d0c",
    supportsPaper: false,
    fixedAspect: false,
    slots: [
      { x: 0, y: 0, w: 1, h: 1 },
      { x: 0.06, y: 0.455, w: 0.44, h: 0.132 },
      { x: 0.06, y: 0.602, w: 0.44, h: 0.132 },
      { x: 0.06, y: 0.749, w: 0.44, h: 0.132 },
    ],
  },
  {
    id: "cinema-cutout",
    name: "Mirror Cut",
    title: "",
    subtitle: "",
    description: "Split top-and-bottom dual-photo canvas with two centered square inset windows echoing the opposite frame.",
    category: "cinema",
    count: 2,
    aspect: "4:5",
    allowedAspects: ["4:5", "9:16", "3:4", "1:1"],
    photoRatio: 1.6,
    defaultTone: "black",
    previewBg: "#0f0f10",
    supportsPaper: false,
    fixedAspect: false,
    slots: [
      { x: 0, y: 0, w: 1, h: 0.5 },
      { x: 0, y: 0.5, w: 1, h: 0.5 },
    ],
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
    id: "magazine-cover",
    name: "Editorial Cover",
    title: "",
    subtitle: "",
    description: "Independent photography magazine cover with Swiss editorial header grid, barcode colophon, and full-bleed cover print.",
    category: "editorial",
    count: 1,
    aspect: "4:5",
    allowedAspects: ["4:5", "3:4", "9:16"],
    photoRatio: 1.07,
    defaultTone: "ivory",
    previewBg: "#e8e7e3",
    supportsPaper: true,
    fixedAspect: false,
    slots: [{ x: 0, y: 0.255, w: 1, h: 0.745 }],
  },
  {
    id: "swatch-card",
    name: "Color Swatch",
    title: "",
    subtitle: "",
    description: "Museum specimen card that extracts your photo's signature HEX color alongside editable editorial typography.",
    category: "editorial",
    count: 1,
    aspect: "4:5",
    allowedAspects: ["4:5", "9:16", "3:4", "1:1"],
    photoRatio: 1,
    defaultTone: "black",
    previewBg: "#000000",
    supportsPaper: true,
    fixedAspect: false,
    slots: [{ x: 0.22, y: 0.125, w: 0.56, h: 0.448 }],
  },
  {
    id: "specimen-card",
    name: "Archival Plate",
    title: "",
    subtitle: "",
    description: "Minimal museum card centered on gallery paper with three-column tap-to-edit location, title, and film notes.",
    category: "editorial",
    count: 1,
    aspect: "4:5",
    allowedAspects: ["4:5", "1:1", "3:4", "9:16", "3:2"],
    photoRatio: 1.42,
    defaultTone: "black",
    previewBg: "#000000",
    supportsPaper: true,
    fixedAspect: false,
    slots: [{ x: 0.115, y: 0.252, w: 0.77, h: 0.435 }],
  },
  {
    id: "spiral-journal",
    name: "Field Notebook",
    title: "",
    subtitle: "",
    description: "Full-bleed 4-ring archive portfolio binder with glossy clear photo sleeve and two-column editable archival notes.",
    category: "editorial",
    count: 1,
    aspect: "4:5",
    allowedAspects: ["4:5", "3:4", "9:16"],
    photoRatio: 1.8,
    defaultTone: "ivory",
    previewBg: "#f2f1ed",
    supportsPaper: true,
    fixedAspect: false,
    slots: [{ x: 0.014, y: 0, w: 0.972, h: 0.432 }],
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
    description: "Asymmetric pure-white gallery monograph with rotated italic serif poetry and three full-bleed rhythmic plates.",
    category: "editorial",
    count: 3,
    aspect: "9:16",
    allowedAspects: ["9:16", "4:5", "3:4"],
    photoRatio: 0.68,
    defaultTone: "white",
    previewBg: "#ffffff",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0.355, y: 0, w: 0.645, h: 0.214 },
      { x: 0.355, y: 0.227, w: 0.645, h: 0.536 },
      { x: 0.355, y: 0.776, w: 0.645, h: 0.224 },
    ],
  },
  {
    id: "editorial-letter",
    name: "Type Collage",
    title: "",
    subtitle: "",
    description: "Minimal gallery paper where large editorial typography weaves through five numbered square frames.",
    category: "editorial",
    count: 5,
    minPhotos: 1,
    maxPhotos: 5,
    aspect: "9:16",
    allowedAspects: ["9:16", "4:5", "3:4"],
    photoRatio: 1,
    defaultTone: "white",
    previewBg: "#f5f4f1",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0.22, y: 0.255, w: 0.23, h: 0.13 },
      { x: 0.56, y: 0.255, w: 0.23, h: 0.13 },
      { x: 0.27, y: 0.445, w: 0.23, h: 0.13 },
      { x: 0.61, y: 0.445, w: 0.23, h: 0.13 },
      { x: 0.21, y: 0.635, w: 0.25, h: 0.14 },
    ],
  },
  {
    id: "editorial-poster",
    name: "Gallery Poster",
    title: "",
    subtitle: "",
    description: "Full-bleed still framed inside an architectural stepped cutout border and bold statement band honoring paper swatches.",
    category: "editorial",
    count: 1,
    aspect: "4:5",
    allowedAspects: ["4:5", "9:16", "3:4"],
    photoRatio: 4 / 5,
    defaultTone: "burgundy",
    previewBg: "#6d080b",
    supportsPaper: true,
    fixedAspect: false,
    slots: [{ x: 0, y: 0, w: 1, h: 1 }],
  },
  {
    id: "editorial-scribble",
    name: "Ink Margin",
    title: "",
    subtitle: "",
    description: "Wide cotton rag sheet framing a softly rounded print with tilted handwritten cursive margin notes.",
    category: "editorial",
    count: 1,
    aspect: "1:1",
    allowedAspects: ["1:1", "4:5", "3:4", "9:16"],
    photoRatio: 1.32,
    defaultTone: "white",
    previewBg: "#f4f3ef",
    supportsPaper: true,
    fixedAspect: false,
    slots: [{ x: 0.145, y: 0.255, w: 0.71, h: 0.51, radius: 0.018 }],
  },
  {
    id: "editorial-scale",
    name: "Light Meter",
    title: "",
    subtitle: "",
    description: "Minimal exhibition frame with 3×3 viewfinder grid, corner L-brackets, mid-edge ticks, and an analog exposure scale ruler.",
    category: "editorial",
    count: 1,
    aspect: "4:5",
    allowedAspects: ["4:5", "9:16", "3:4", "1:1"],
    photoRatio: 0.93,
    defaultTone: "black",
    previewBg: "#050506",
    supportsPaper: true,
    fixedAspect: false,
    slots: [{ x: 0.095, y: 0.096, w: 0.81, h: 0.697 }],
  },
  {
    id: "editorial-essay",
    name: "Photo Essay",
    title: "",
    subtitle: "",
    description: "Three-tier documentary photo essay pairing top and bottom full-bleed plates with a middle paper reflection band and inset print.",
    category: "editorial",
    count: 3,
    aspect: "9:16",
    allowedAspects: ["9:16", "4:5", "3:4"],
    photoRatio: 1.65,
    defaultTone: "white",
    previewBg: "#ffffff",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0, y: 0, w: 1, h: 0.333 },
      { x: 0.495, y: 0.422, w: 0.41, h: 0.156 },
      { x: 0, y: 0.667, w: 1, h: 0.333 },
    ],
  },
  {
    id: "layered-note",
    name: "Layered Note",
    title: "",
    subtitle: "",
    description: "Atmospheric full-bleed backdrop layered with an unframed vertical portrait, delicate italic index, and poetic corner quote.",
    category: "editorial",
    count: 2,
    aspect: "1:1",
    allowedAspects: ["1:1", "4:5", "3:4"],
    photoRatio: 0.7,
    defaultTone: "black",
    previewBg: "#12100e",
    supportsPaper: false,
    fixedAspect: false,
    slots: [
      { x: 0, y: 0, w: 1, h: 1 },
      { x: 0.036, y: 0.104, w: 0.555, h: 0.793 },
    ],
  },
  {
    id: "lookbook-3",
    name: "Lookbook Strip",
    title: "",
    subtitle: "",
    description: "Clean editorial lookbook stacking three wide cinematic stills with index keywords, tracked title, and minimal 3-column footer.",
    category: "editorial",
    count: 3,
    aspect: "4:5",
    allowedAspects: ["4:5", "9:16", "3:4"],
    photoRatio: 2.35,
    defaultTone: "ivory",
    previewBg: "#efeae0",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0.155, y: 0.104, w: 0.69, h: 0.225 },
      { x: 0.155, y: 0.376, w: 0.69, h: 0.225 },
      { x: 0.155, y: 0.648, w: 0.69, h: 0.225 },
    ],
  },
  {
    id: "carousel-3",
    name: "Gallery Peek",
    title: "",
    subtitle: "",
    description: "Warm ivory carousel triptych framing a hero vertical print flanked by bleeding side peeks and justified Swiss captioning.",
    category: "editorial",
    count: 3,
    aspect: "4:5",
    allowedAspects: ["4:5", "1:1", "3:4"],
    photoRatio: 0.69,
    defaultTone: "ivory",
    previewBg: "#efeae0",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0, y: 0.236, w: 0.224, h: 0.529 },
      { x: 0.272, y: 0.236, w: 0.456, h: 0.529 },
      { x: 0.776, y: 0.236, w: 0.224, h: 0.529 },
    ],
  },
  {
    id: "magazine-spread",
    name: "Open Spread",
    title: "",
    subtitle: "",
    description: "Two stacked open white magazine spreads on pure black with subtle spine crease shadows, timestamps, and crisp editorial notes.",
    category: "editorial",
    count: 2,
    aspect: "4:5",
    allowedAspects: ["4:5", "9:16", "3:4"],
    photoRatio: 1.85,
    defaultTone: "black",
    previewBg: "#000000",
    supportsPaper: false,
    fixedAspect: false,
    slots: [
      { x: 0.057, y: 0.064, w: 0.749, h: 0.41 },
      { x: 0.057, y: 0.526, w: 0.749, h: 0.41 },
    ],
  },
  {
    id: "knockout-poster",
    name: "Knockout Frame",
    title: "",
    subtitle: "",
    description: "Floating textured poster mat over a full-bleed photograph with a typographic serif knockout merging into the lower aperture.",
    category: "editorial",
    count: 1,
    aspect: "4:5",
    allowedAspects: ["4:5", "3:4", "9:16"],
    photoRatio: 4 / 5,
    defaultTone: "ivory",
    previewBg: "#efeae0",
    supportsPaper: true,
    fixedAspect: false,
    slots: [{ x: 0, y: 0, w: 1, h: 1 }],
  },
  {
    id: "photobooth-4",
    name: "Photobooth",
    title: "",
    subtitle: "",
    description: "Classic 4-frame vertical photobooth paper strip with subtle date imprint.",
    category: "strip",
    count: 4,
    minPhotos: 1,
    maxPhotos: 4,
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
    id: "photo-dump",
    name: "Photo Dump",
    title: "",
    subtitle: "",
    description: "Four centered white-bordered landscape frames over pebbled burgundy leather with crisp parenthetical side tags.",
    category: "strip",
    count: 4,
    minPhotos: 1,
    maxPhotos: 4,
    aspect: "4:5",
    allowedAspects: ["4:5", "9:16", "3:4"],
    photoRatio: 2.02,
    defaultTone: "burgundy",
    previewBg: "#4a151b",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0.29, y: 0.1505, w: 0.42, h: 0.165 },
      { x: 0.29, y: 0.3285, w: 0.42, h: 0.165 },
      { x: 0.29, y: 0.5065, w: 0.42, h: 0.165 },
      { x: 0.29, y: 0.6845, w: 0.42, h: 0.165 },
    ],
  },
  {
    id: "staircase-4",
    name: "Diagonal Four",
    title: "",
    subtitle: "",
    description: "Four crisp portraits cascading diagonally with sparse exhibition typography and date stamp.",
    category: "strip",
    count: 4,
    minPhotos: 1,
    maxPhotos: 4,
    aspect: "4:5",
    allowedAspects: ["4:5", "9:16", "3:4"],
    photoRatio: 0.96,
    defaultTone: "black",
    previewBg: "#000000",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0.14, y: 0.08, w: 0.24, h: 0.2 },
      { x: 0.36, y: 0.28, w: 0.24, h: 0.2 },
      { x: 0.58, y: 0.48, w: 0.24, h: 0.2 },
      { x: 0.36, y: 0.68, w: 0.24, h: 0.2 },
    ],
  },
  {
    id: "poetry-frames",
    name: "Visual Poetry",
    title: "",
    subtitle: "",
    description: "Three rounded cinema frames with italic sequence indices and rotated vertical side notes.",
    category: "strip",
    count: 3,
    aspect: "9:16",
    allowedAspects: ["9:16", "4:5", "3:4"],
    photoRatio: 0.72,
    defaultTone: "black",
    previewBg: "#000000",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0.21, y: 0.03, w: 0.58, h: 0.19, radius: 0.036 },
      { x: 0.21, y: 0.245, w: 0.58, h: 0.48, radius: 0.036 },
      { x: 0.21, y: 0.75, w: 0.58, h: 0.2, radius: 0.036 },
    ],
  },
  {
    id: "diptych-notes",
    name: "Split Notes",
    title: "",
    subtitle: "",
    description: "Two stacked editorial frames on selectable paper with left index notes and editable top and bottom captions.",
    category: "strip",
    count: 2,
    aspect: "4:5",
    allowedAspects: ["4:5", "9:16", "3:4", "1:1"],
    photoRatio: 1.72,
    defaultTone: "white",
    previewBg: "#ffffff",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0.15, y: 0.145, w: 0.79, h: 0.335 },
      { x: 0.15, y: 0.515, w: 0.79, h: 0.335 },
    ],
  },
  {
    id: "quad-strip",
    name: "Four Frame",
    title: "",
    subtitle: "",
    description: "Horizontal gallery sheet holding four side-by-side vertical exposures with a delicate italic note.",
    category: "strip",
    count: 4,
    minPhotos: 1,
    maxPhotos: 4,
    aspect: "3:2",
    allowedAspects: ["3:2", "1:1", "4:5"],
    photoRatio: 0.65,
    defaultTone: "white",
    previewBg: "#ffffff",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0.08, y: 0.26, w: 0.194, h: 0.44 },
      { x: 0.296, y: 0.26, w: 0.194, h: 0.44 },
      { x: 0.512, y: 0.26, w: 0.194, h: 0.44 },
      { x: 0.728, y: 0.26, w: 0.194, h: 0.44 },
    ],
  },
  {
    id: "monolith",
    name: "Monolith",
    title: "",
    subtitle: "",
    description: "Museum recital poster with four-sided perimeter typography and structured exhibition colophon.",
    category: "archive",
    count: 1,
    aspect: "4:5",
    allowedAspects: ["4:5", "9:16", "3:4", "1:1", "3:2"],
    photoRatio: 0.82,
    defaultTone: "black",
    previewBg: "#000000",
    supportsPaper: true,
    fixedAspect: false,
    slots: [{ x: 0.085, y: 0.062, w: 0.83, h: 0.73 }],
  },
  {
    id: "contact-sheet",
    name: "Contact Sheet",
    title: "",
    subtitle: "",
    description: "Darkroom 3×2 film contact sheet with sprockets, amber edge codes, and a grease-pencil hero mark.",
    category: "archive",
    count: 6,
    minPhotos: 1,
    maxPhotos: 24,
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
  {
    id: "mosaic-6",
    name: "Gallery Mosaic",
    title: "",
    subtitle: "",
    description: "Tight edge-to-edge 3×2 gallery mosaic framed in wide museum margins with subtle centered colophon.",
    category: "archive",
    count: 6,
    minPhotos: 1,
    maxPhotos: 6,
    aspect: "4:5",
    allowedAspects: ["4:5", "3:4", "1:1", "9:16"],
    photoRatio: 0.78,
    defaultTone: "white",
    previewBg: "#ffffff",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0.122, y: 0.212, w: 0.252, h: 0.258 },
      { x: 0.374, y: 0.212, w: 0.252, h: 0.258 },
      { x: 0.626, y: 0.212, w: 0.252, h: 0.258 },
      { x: 0.122, y: 0.47, w: 0.252, h: 0.258 },
      { x: 0.374, y: 0.47, w: 0.252, h: 0.258 },
      { x: 0.626, y: 0.47, w: 0.252, h: 0.258 },
    ],
  },
  {
    id: "binder-9",
    name: "Specimen 3×3",
    title: "",
    subtitle: "",
    description: "Archival 9-frame binder sheet on cotton paper with left punch holes, fold crease, and 3-column specimen index.",
    category: "archive",
    count: 9,
    minPhotos: 1,
    maxPhotos: 9,
    aspect: "4:5",
    allowedAspects: ["4:5", "3:4", "9:16"],
    photoRatio: 0.96,
    defaultTone: "ivory",
    previewBg: "#efeae0",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0.112, y: 0.156, w: 0.242, h: 0.199 },
      { x: 0.396, y: 0.156, w: 0.242, h: 0.199 },
      { x: 0.68, y: 0.156, w: 0.242, h: 0.199 },
      { x: 0.112, y: 0.399, w: 0.242, h: 0.199 },
      { x: 0.396, y: 0.399, w: 0.242, h: 0.199 },
      { x: 0.68, y: 0.399, w: 0.242, h: 0.199 },
      { x: 0.112, y: 0.642, w: 0.242, h: 0.199 },
      { x: 0.396, y: 0.642, w: 0.242, h: 0.199 },
      { x: 0.68, y: 0.642, w: 0.242, h: 0.199 },
    ],
  },
  {
    id: "calendar-recap",
    name: "Monthly Recap",
    title: "",
    subtitle: "",
    description: "Crisp full-bleed backdrop supporting a 7×5 monthly calendar grid with curated dated photo squares.",
    category: "archive",
    count: 6,
    minPhotos: 1,
    maxPhotos: 31,
    aspect: "9:16",
    allowedAspects: ["9:16", "4:5", "3:4"],
    photoRatio: 1,
    defaultTone: "black",
    previewBg: "#1b1a18",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0.4443, y: 0.3583, w: 0.1114, h: 0.0627 },
      { x: 0.11, y: 0.421, w: 0.1114, h: 0.0627 },
      { x: 0.7786, y: 0.421, w: 0.1114, h: 0.0627 },
      { x: 0.3329, y: 0.4837, w: 0.1114, h: 0.0627 },
      { x: 0.6671, y: 0.5464, w: 0.1114, h: 0.0627 },
      { x: 0.2214, y: 0.609, w: 0.1114, h: 0.0627 },
    ],
  },
  {
    id: "cinema-reel",
    name: "16mm Reel",
    title: "",
    subtitle: "",
    description: "Vertical 16mm continuous cinema reel with three rounded frames, glowing left registration sprocket, edge credit, and soft gold title.",
    category: "cinema",
    count: 3,
    aspect: "4:5",
    allowedAspects: ["4:5", "9:16", "3:4"],
    photoRatio: 2.39,
    defaultTone: "black",
    previewBg: "#000000",
    supportsPaper: false,
    fixedAspect: false,
    slots: [
      { x: 0.168, y: 0.08, w: 0.812, h: 0.272, radius: 0.044 },
      { x: 0.168, y: 0.364, w: 0.812, h: 0.272, radius: 0.044 },
      { x: 0.168, y: 0.648, w: 0.812, h: 0.272, radius: 0.044 },
    ],
  },
  {
    id: "darkroom-strip",
    name: "Darkroom 35",
    title: "",
    subtitle: "",
    description: "Full-bleed darkroom scan of a vertical 35mm film strip with sprockets, crisp white edge codes, and a peeking adjacent strip.",
    category: "film",
    count: 3,
    aspect: "9:16",
    allowedAspects: ["9:16", "4:5", "3:4"],
    photoRatio: 0.8,
    defaultTone: "black",
    previewBg: "#111110",
    supportsPaper: false,
    fixedAspect: false,
    slots: [
      { x: 0.142, y: 0.012, w: 0.484, h: 0.342 },
      { x: 0.142, y: 0.37, w: 0.484, h: 0.342 },
      { x: 0.142, y: 0.728, w: 0.484, h: 0.252 },
    ],
  },
  {
    id: "negative-roll",
    name: "Roll 5063",
    title: "",
    subtitle: "",
    description: "Horizontal sprocketless 35mm darkroom negative roll with two hero frames, peeking edge slivers, and glowing white rebate codes.",
    category: "film",
    count: 2,
    aspect: "3:2",
    allowedAspects: ["3:2", "4:5", "1:1"],
    photoRatio: 1.46,
    defaultTone: "black",
    previewBg: "#000000",
    supportsPaper: false,
    fixedAspect: false,
    slots: [
      { x: 0.171, y: 0.3346, w: 0.322, h: 0.3308, radius: 0.005 },
      { x: 0.507, y: 0.3346, w: 0.322, h: 0.3308, radius: 0.005 },
    ],
  },
  {
    id: "amber-120",
    name: "120 Amber",
    title: "",
    subtitle: "",
    description: "Pure-black sprocketless vertical 120 film strip with three landscape exposures and glowing horizontal amber-orange rebate codes.",
    category: "film",
    count: 3,
    aspect: "9:16",
    allowedAspects: ["9:16", "4:5", "3:4"],
    photoRatio: 1.3,
    defaultTone: "black",
    previewBg: "#000000",
    supportsPaper: false,
    fixedAspect: false,
    slots: [
      { x: 0.188, y: 0.044, w: 0.624, h: 0.2707 },
      { x: 0.188, y: 0.3587, w: 0.624, h: 0.2707 },
      { x: 0.188, y: 0.6733, w: 0.624, h: 0.2707 },
    ],
  },
  {
    id: "film-roll-4",
    name: "Stagger Roll",
    title: "",
    subtitle: "",
    description: "Four-row staggered continuous film roll with eight bleeding frames, crisp white rebate codes, and a diagonal translucent tape strip.",
    category: "strip",
    count: 8,
    minPhotos: 1,
    maxPhotos: 8,
    aspect: "9:16",
    allowedAspects: ["9:16", "4:5", "3:4"],
    photoRatio: 1.5,
    defaultTone: "black",
    previewBg: "#000000",
    supportsPaper: false,
    fixedAspect: false,
    slots: [
      { x: 0.094, y: 0.024, w: 0.562, h: 0.2055 },
      { x: 0.682, y: 0.024, w: 0.318, h: 0.2055 },
      { x: 0, y: 0.2795, w: 0.502, h: 0.2055 },
      { x: 0.528, y: 0.2795, w: 0.472, h: 0.2055 },
      { x: 0, y: 0.511, w: 0.308, h: 0.2055 },
      { x: 0.334, y: 0.511, w: 0.568, h: 0.2055 },
      { x: 0.114, y: 0.7665, w: 0.562, h: 0.2055 },
      { x: 0.702, y: 0.7665, w: 0.298, h: 0.2055 },
    ],
  },
  {
    id: "cinema-triptych",
    name: "Cinema Nocturne",
    title: "",
    subtitle: "",
    description: "Gapless full-bleed three-panel dark cinema triptych with stepped headline, poetic quote with timecode, and editorial closing notes.",
    category: "cinema",
    count: 3,
    aspect: "9:16",
    allowedAspects: ["9:16", "4:5", "3:4"],
    photoRatio: 1.69,
    defaultTone: "black",
    previewBg: "#050506",
    supportsPaper: false,
    fixedAspect: false,
    slots: [
      { x: 0, y: 0, w: 1, h: 1 / 3 },
      { x: 0, y: 1 / 3, w: 1, h: 1 / 3 },
      { x: 0, y: 2 / 3, w: 1, h: 1 / 3 },
    ],
  },
  {
    id: "trip-overlay",
    name: "Horizon Trio",
    title: "",
    subtitle: "",
    description: "Full-bleed landscape backdrop overlaid across the horizon with three white-bordered 4:3 inset snapshots.",
    category: "strip",
    count: 4,
    minPhotos: 1,
    maxPhotos: 4,
    aspect: "3:2",
    allowedAspects: ["3:2", "4:5", "1:1"],
    photoRatio: 4 / 3,
    defaultTone: "white",
    previewBg: "#161918",
    supportsPaper: false,
    fixedAspect: false,
    slots: [
      { x: 0, y: 0, w: 1, h: 1 },
      { x: 0.011, y: 0.317, w: 0.3167, h: 0.3563 },
      { x: 0.3417, y: 0.317, w: 0.3167, h: 0.3563 },
      { x: 0.6723, y: 0.317, w: 0.3167, h: 0.3563 },
    ],
  },
  {
    id: "moodboard-4",
    name: "Moodboard",
    title: "",
    subtitle: "",
    description: "Gapless asymmetric 3-row editorial moodboard pairing four full-bleed plates with quiet quote panels and a warm sand block.",
    category: "archive",
    count: 4,
    minPhotos: 1,
    maxPhotos: 4,
    aspect: "9:16",
    allowedAspects: ["9:16", "4:5", "3:4"],
    photoRatio: 0.72,
    defaultTone: "white",
    previewBg: "#ffffff",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0, y: 0, w: 0.33, h: 0.331 },
      { x: 0.33, y: 0.331, w: 0.283, h: 0.312 },
      { x: 0.613, y: 0.331, w: 0.387, h: 0.312 },
      { x: 0, y: 0.643, w: 0.613, h: 0.357 },
    ],
  },
  {
    id: "masonry-9",
    name: "Dark Masonry",
    title: "",
    subtitle: "",
    description: "Pure-black 3-column staggered masonry contact grid with nine rounded cards and crisp uniform dark gutters.",
    category: "archive",
    count: 9,
    minPhotos: 1,
    maxPhotos: 9,
    aspect: "9:16",
    allowedAspects: ["9:16", "4:5", "3:4"],
    photoRatio: 0.72,
    defaultTone: "black",
    previewBg: "#000000",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0.015, y: 0.0084, w: 0.3147, h: 0.3002, radius: 0.02 },
      { x: 0.3427, y: 0.0084, w: 0.3147, h: 0.2324, radius: 0.02 },
      { x: 0.6703, y: 0.0084, w: 0.3147, h: 0.368, radius: 0.02 },
      { x: 0.015, y: 0.316, w: 0.3147, h: 0.2905, radius: 0.02 },
      { x: 0.3427, y: 0.2482, w: 0.3147, h: 0.4455, radius: 0.02 },
      { x: 0.6703, y: 0.3838, w: 0.3147, h: 0.2615, radius: 0.02 },
      { x: 0.015, y: 0.6138, w: 0.3147, h: 0.3777, radius: 0.02 },
      { x: 0.3427, y: 0.701, w: 0.3147, h: 0.2905, radius: 0.02 },
      { x: 0.6703, y: 0.6526, w: 0.3147, h: 0.339, radius: 0.02 },
    ],
  },
  {
    id: "grid-15",
    name: "Feed 3×5",
    title: "",
    subtitle: "",
    description: "Seamless full-bleed 3×5 fifteen-tile visual moodboard grid with zero gaps and zero margins.",
    category: "archive",
    count: 15,
    minPhotos: 1,
    maxPhotos: 15,
    aspect: "9:16",
    allowedAspects: ["9:16", "4:5", "3:4"],
    photoRatio: 0.94,
    defaultTone: "black",
    previewBg: "#0a0a0b",
    supportsPaper: false,
    fixedAspect: false,
    slots: Array.from({ length: 15 }, (_, idx) => ({
      x: (idx % 3) / 3,
      y: Math.floor(idx / 3) / 5,
      w: 1 / 3,
      h: 1 / 5,
    })),
  },
  {
    id: "sonder-collage",
    name: "Definition",
    title: "",
    subtitle: "",
    description: "Full-bleed overlapping 8-photo street collage anchoring a crisp floating centered dictionary definition card.",
    category: "archive",
    count: 8,
    minPhotos: 1,
    maxPhotos: 8,
    aspect: "9:16",
    allowedAspects: ["9:16", "4:5", "3:4"],
    photoRatio: 0.9,
    defaultTone: "white",
    previewBg: "#121214",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0, y: 0, w: 0.49, h: 0.22 },
      { x: 0.46, y: 0, w: 0.54, h: 0.205 },
      { x: 0, y: 0.195, w: 0.6, h: 0.265 },
      { x: 0.58, y: 0.19, w: 0.42, h: 0.345 },
      { x: 0, y: 0.44, w: 0.6, h: 0.185 },
      { x: 0, y: 0.61, w: 0.51, h: 0.175 },
      { x: 0.48, y: 0.52, w: 0.52, h: 0.48 },
      { x: 0, y: 0.77, w: 0.54, h: 0.23 },
    ],
  },
  {
    id: "folded-litho",
    name: "Folded Zine",
    title: "",
    subtitle: "",
    description: "Full-bleed vintage lithograph with 4-quadrant paper fold creases, linen grain, cursive signature, and crimson editorial credits.",
    category: "editorial",
    count: 1,
    aspect: "3:4",
    allowedAspects: ["3:4", "4:5", "9:16", "1:1"],
    photoRatio: 3 / 4,
    defaultTone: "ivory",
    previewBg: "#1c3348",
    supportsPaper: false,
    fixedAspect: false,
    slots: [{ x: 0, y: 0, w: 1, h: 1 }],
  },
  {
    id: "weekly-reel",
    name: "Weekly Reel",
    title: "",
    subtitle: "",
    description: "Dark top index bar with six mini square daily thumbs and vertical rotated day labels above two full-width stacked cinema frames.",
    category: "strip",
    count: 8,
    minPhotos: 1,
    maxPhotos: 8,
    aspect: "9:16",
    allowedAspects: ["9:16", "4:5", "3:4"],
    photoRatio: 1.65,
    defaultTone: "black",
    previewBg: "#131314",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0.018, y: 0.224, w: 0.139, h: 0.078 },
      { x: 0.183, y: 0.224, w: 0.139, h: 0.078 },
      { x: 0.348, y: 0.224, w: 0.139, h: 0.078 },
      { x: 0.513, y: 0.224, w: 0.139, h: 0.078 },
      { x: 0.678, y: 0.224, w: 0.139, h: 0.078 },
      { x: 0.843, y: 0.224, w: 0.139, h: 0.078 },
      { x: 0, y: 0.322, w: 1, h: 0.337 },
      { x: 0, y: 0.663, w: 1, h: 0.337 },
    ],
  },
  {
    id: "horizon-triptych",
    name: "Horizon Triptych",
    title: "",
    subtitle: "",
    description: "Full-bleed atmospheric sky backdrop crowned with airy serif typography above three centered stacked panoramic photo strips.",
    category: "editorial",
    count: 4,
    minPhotos: 1,
    maxPhotos: 4,
    aspect: "3:4",
    allowedAspects: ["3:4", "4:5", "9:16", "1:1"],
    photoRatio: 3.4,
    defaultTone: "ivory",
    previewBg: "#4979a8",
    supportsPaper: false,
    fixedAspect: false,
    slots: [
      { x: 0, y: 0, w: 1, h: 1 },
      { x: 0.2075, y: 0.415, w: 0.585, h: 0.127 },
      { x: 0.2075, y: 0.556, w: 0.585, h: 0.127 },
      { x: 0.2075, y: 0.697, w: 0.585, h: 0.127 },
    ],
  },
  {
    id: "twin-instant",
    name: "Twin Instant",
    title: "",
    subtitle: "",
    description: "Minimalist white museum sheet holding two vertically stacked square matte instant prints overlapping cleanly at the seam.",
    category: "film",
    count: 2,
    minPhotos: 1,
    maxPhotos: 2,
    aspect: "1:1",
    allowedAspects: ["1:1", "4:5", "3:4", "9:16"],
    photoRatio: 1,
    defaultTone: "white",
    previewBg: "#ffffff",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0.314, y: 0.071, w: 0.372, h: 0.372 },
      { x: 0.314, y: 0.481, w: 0.372, h: 0.372 },
    ],
  },
  {
    id: "scrapbook-dump",
    name: "Scrapbook Dump",
    title: "",
    subtitle: "",
    description: "Ambient full-bleed backdrop layered with six staggered tilted instant prints, metallic binder clip, postage stamp, and studio accents.",
    category: "strip",
    count: 7,
    minPhotos: 1,
    maxPhotos: 7,
    aspect: "9:16",
    allowedAspects: ["9:16", "4:5", "3:4"],
    photoRatio: 1,
    defaultTone: "ivory",
    previewBg: "#3d3b34",
    supportsPaper: false,
    fixedAspect: false,
    slots: [
      { x: 0, y: 0, w: 1, h: 1 },
      { x: 0.52, y: 0.11, w: 0.35, h: 0.2 },
      { x: 0.12, y: 0.18, w: 0.35, h: 0.2 },
      { x: 0.1, y: 0.44, w: 0.35, h: 0.2 },
      { x: 0.54, y: 0.45, w: 0.35, h: 0.2 },
      { x: 0.35, y: 0.31, w: 0.35, h: 0.2 },
      { x: 0.31, y: 0.63, w: 0.35, h: 0.2 },
    ],
  },
  {
    id: "circle-dump",
    name: "Monthly Dots",
    title: "",
    subtitle: "",
    description: "Full-bleed backdrop overlaid with a 7-column calendar scatter of circular photo tokens framed in crisp warm-white rings.",
    category: "archive",
    count: 13,
    minPhotos: 1,
    maxPhotos: 32,
    aspect: "4:5",
    allowedAspects: ["4:5", "3:4", "9:16"],
    photoRatio: 1,
    defaultTone: "black",
    previewBg: "#25211d",
    supportsPaper: false,
    fixedAspect: false,
    slots: [
      { x: 0, y: 0, w: 1, h: 1 },
      { x: 0.217, y: 0.369, w: 0.086, h: 0.069, radius: 0.5, shape: "circle" },
      { x: 0.457, y: 0.369, w: 0.086, h: 0.069, radius: 0.5, shape: "circle" },
      { x: 0.697, y: 0.369, w: 0.086, h: 0.069, radius: 0.5, shape: "circle" },
      { x: 0.817, y: 0.369, w: 0.086, h: 0.069, radius: 0.5, shape: "circle" },
      { x: 0.097, y: 0.467, w: 0.086, h: 0.069, radius: 0.5, shape: "circle" },
      { x: 0.577, y: 0.467, w: 0.086, h: 0.069, radius: 0.5, shape: "circle" },
      { x: 0.337, y: 0.565, w: 0.086, h: 0.069, radius: 0.5, shape: "circle" },
      { x: 0.457, y: 0.565, w: 0.086, h: 0.069, radius: 0.5, shape: "circle" },
      { x: 0.817, y: 0.565, w: 0.086, h: 0.069, radius: 0.5, shape: "circle" },
      { x: 0.217, y: 0.663, w: 0.086, h: 0.069, radius: 0.5, shape: "circle" },
      { x: 0.697, y: 0.663, w: 0.086, h: 0.069, radius: 0.5, shape: "circle" },
      { x: 0.337, y: 0.761, w: 0.086, h: 0.069, radius: 0.5, shape: "circle" },
    ],
  },
  {
    id: "archive-365",
    name: "Archive 365",
    title: "",
    subtitle: "",
    description: "Atmospheric stone-tinted annual recap framing an 11-photo editorial mosaic around a central hero with archive pills and year counter.",
    category: "archive",
    count: 11,
    minPhotos: 1,
    maxPhotos: 11,
    aspect: "9:16",
    allowedAspects: ["9:16", "4:5", "3:4"],
    photoRatio: 0.85,
    defaultTone: "black",
    previewBg: "#2e2d27",
    supportsPaper: false,
    fixedAspect: false,
    slots: [
      { x: 0.124, y: 0.214, w: 0.172, h: 0.166 },
      { x: 0.084, y: 0.392, w: 0.212, h: 0.154 },
      { x: 0.124, y: 0.558, w: 0.172, h: 0.166 },
      { x: 0.31, y: 0.184, w: 0.214, h: 0.17 },
      { x: 0.31, y: 0.366, w: 0.398, h: 0.22 },
      { x: 0.31, y: 0.598, w: 0.158, h: 0.1 },
      { x: 0.482, y: 0.598, w: 0.162, h: 0.118 },
      { x: 0.538, y: 0.2, w: 0.258, h: 0.072 },
      { x: 0.538, y: 0.282, w: 0.284, h: 0.072 },
      { x: 0.722, y: 0.366, w: 0.188, h: 0.22 },
      { x: 0.658, y: 0.598, w: 0.258, h: 0.104 },
    ],
  },
  {
    id: "taped-polaroid",
    name: "Taped Note",
    title: "",
    subtitle: "",
    description: "Full-bleed backdrop paired with a gently tilted rounded instant card pinned by fibrous washi tape, handwritten quote, and hairline bars.",
    category: "film",
    count: 2,
    minPhotos: 1,
    maxPhotos: 2,
    aspect: "3:4",
    allowedAspects: ["3:4", "4:5", "9:16", "1:1"],
    photoRatio: 1.2,
    defaultTone: "white",
    previewBg: "#282e24",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0, y: 0, w: 1, h: 1 },
      { x: 0.223, y: 0.23, w: 0.554, h: 0.326, radius: 0.012 },
    ],
  },
  {
    id: "vinyl-sleeve",
    name: "Vinyl Sleeve",
    title: "",
    subtitle: "",
    description: "Matte charcoal studio mount holding a square split-photo vinyl back sleeve with tracked uppercase title, colophon, and crisp barcode.",
    category: "cinema",
    count: 2,
    minPhotos: 1,
    maxPhotos: 2,
    aspect: "1:1",
    allowedAspects: ["1:1", "4:5", "3:4", "9:16"],
    photoRatio: 1.7,
    defaultTone: "black",
    previewBg: "#2d2e30",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0.125, y: 0.125, w: 0.75, h: 0.311 },
      { x: 0.125, y: 0.436, w: 0.75, h: 0.439 },
    ],
  },
  {
    id: "atelier-spine",
    name: "Atelier Spine",
    title: "",
    subtitle: "",
    description: "Adaptive matte gallery surround framing a textured folio card with a tall plate, vertical masthead spine, and colophon.",
    category: "editorial",
    count: 1,
    aspect: "4:5",
    allowedAspects: ["4:5", "3:4", "9:16", "1:1"],
    photoRatio: 0.68,
    defaultTone: "ivory",
    previewBg: "#3d1b14",
    supportsPaper: true,
    fixedAspect: false,
    slots: [{ x: 0.155, y: 0.145, w: 0.495, h: 0.71 }],
  },
  {
    id: "bracket-study",
    name: "Bracket Study",
    title: "",
    subtitle: "",
    description: "Heavy cotton art paper pairing an upper architectural plate with monumental parenthetical typography framing a detail study.",
    category: "editorial",
    count: 2,
    minPhotos: 1,
    maxPhotos: 2,
    aspect: "4:5",
    allowedAspects: ["4:5", "3:4", "9:16"],
    photoRatio: 2.3,
    defaultTone: "ivory",
    previewBg: "#e6e5e0",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0, y: 0, w: 1, h: 0.285 },
      { x: 0.31, y: 0.485, w: 0.38, h: 0.092 },
    ],
  },
  {
    id: "lookbook-inset",
    name: "Lookbook Inset",
    title: "",
    subtitle: "",
    description: "Full-bleed 9:16 editorial portrait anchored by a floating museum lookbook card with detail inset, hairline rule, and notes.",
    category: "editorial",
    count: 2,
    minPhotos: 1,
    maxPhotos: 2,
    aspect: "9:16",
    allowedAspects: ["9:16", "4:5", "3:4"],
    photoRatio: 0.92,
    defaultTone: "ivory",
    previewBg: "#1d1815",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0, y: 0, w: 1, h: 1 },
      { x: 0.14, y: 0.245, w: 0.72, h: 0.3 },
    ],
  },
  {
    id: "studio-plate",
    name: "Studio Plate",
    title: "",
    subtitle: "",
    description: "Square exhibition plate floating on an adaptive matte mount with a beveled print, rotated studio mark, and vertical colophon.",
    category: "editorial",
    count: 1,
    aspect: "1:1",
    allowedAspects: ["1:1", "4:5", "3:4", "9:16"],
    photoRatio: 0.72,
    defaultTone: "ivory",
    previewBg: "#422112",
    supportsPaper: true,
    fixedAspect: false,
    slots: [{ x: 0.225, y: 0.185, w: 0.415, h: 0.63 }],
  },
  {
    id: "edition-grid",
    name: "Edition Grid",
    title: "",
    subtitle: "",
    description: "Atmospheric full-bleed still veiled in tactile ribbed glass refraction and architectural hairlines framing a crisp specimen aperture.",
    category: "cinema",
    count: 1,
    aspect: "4:5",
    allowedAspects: ["4:5", "9:16", "3:4", "1:1"],
    photoRatio: 1.85,
    defaultTone: "black",
    previewBg: "#252922",
    supportsPaper: false,
    fixedAspect: false,
    slots: [{ x: 0.135, y: 0.455, w: 0.73, h: 0.285 }],
  },
  {
    id: "atelier-broadsheet",
    name: "Sunday Broadsheet",
    title: "",
    subtitle: "",
    description: "Vintage folded newsprint cotton sheet framing an inset studio card with classic masthead, vertical plate, and two-column commentary.",
    category: "editorial",
    count: 1,
    aspect: "4:5",
    allowedAspects: ["4:5", "3:4", "9:16"],
    photoRatio: 0.78,
    defaultTone: "ivory",
    previewBg: "#edeae2",
    supportsPaper: true,
    fixedAspect: false,
    slots: [{ x: 0.235, y: 0.248, w: 0.53, h: 0.495 }],
  },
  {
    id: "monthly-calendar",
    name: "Calendar Grid",
    title: "",
    subtitle: "",
    description: "Tactile cotton archival wall calendar with brass punch holes, serif month header, and seven dated photographic memory tiles.",
    category: "archive",
    count: 7,
    minPhotos: 1,
    maxPhotos: 7,
    aspect: "4:5",
    allowedAspects: ["4:5", "3:4", "9:16"],
    photoRatio: 1,
    defaultTone: "ivory",
    previewBg: "#efeae0",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0.21, y: 0.305, w: 0.115, h: 0.092 },
      { x: 0.585, y: 0.305, w: 0.115, h: 0.092 },
      { x: 0.085, y: 0.415, w: 0.115, h: 0.092 },
      { x: 0.46, y: 0.415, w: 0.115, h: 0.092 },
      { x: 0.71, y: 0.525, w: 0.115, h: 0.092 },
      { x: 0.335, y: 0.635, w: 0.115, h: 0.092 },
      { x: 0.835, y: 0.745, w: 0.115, h: 0.092 },
    ],
  },
  {
    id: "year-in-film",
    name: "12 Months",
    title: "",
    subtitle: "",
    description: "Cream archival index sheet arranging twelve recessed monthly plates (JAN–DEC) with monospace indices and archive barcode.",
    category: "archive",
    count: 12,
    minPhotos: 1,
    maxPhotos: 12,
    aspect: "4:5",
    allowedAspects: ["4:5", "3:4", "9:16"],
    photoRatio: 1.15,
    defaultTone: "ivory",
    previewBg: "#efeae0",
    supportsPaper: true,
    fixedAspect: false,
    slots: Array.from({ length: 12 }, (_, idx) => ({
      x: 0.08 + (idx % 3) * 0.292,
      y: 0.16 + Math.floor(idx / 3) * 0.184,
      w: 0.256,
      h: 0.145,
    })),
  },
  {
    id: "boarding-pass",
    name: "Flight Stub",
    title: "",
    subtitle: "",
    description: "Tactile cardstock boarding pass over an atmospheric backdrop with die-cut tear notches, route codes, detachable photo stub, and barcode.",
    category: "strip",
    count: 2,
    minPhotos: 1,
    maxPhotos: 2,
    aspect: "9:16",
    allowedAspects: ["9:16", "4:5", "3:4"],
    photoRatio: 1.55,
    defaultTone: "ivory",
    previewBg: "#1b1c1f",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0.14, y: 0.27, w: 0.72, h: 0.245, radius: 0.008 },
      { x: 0.14, y: 0.645, w: 0.35, h: 0.15, radius: 0.006 },
    ],
  },
  {
    id: "receipt-diary",
    name: "Thermal Receipt",
    title: "",
    subtitle: "",
    description: "Serrated-edge thermal darkroom receipt floating over a blurred backdrop with pocket fold creases, three photo strips, and barcode.",
    category: "strip",
    count: 3,
    minPhotos: 1,
    maxPhotos: 3,
    aspect: "9:16",
    allowedAspects: ["9:16", "4:5", "3:4"],
    photoRatio: 1.68,
    defaultTone: "ivory",
    previewBg: "#1a1917",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0.19, y: 0.245, w: 0.62, h: 0.155 },
      { x: 0.19, y: 0.435, w: 0.62, h: 0.155 },
      { x: 0.19, y: 0.625, w: 0.62, h: 0.155 },
    ],
  },
  {
    id: "now-playing",
    name: "Soundtrack Frame",
    title: "",
    subtitle: "",
    description: "Darkroom album listening card with atmospheric backdrop blur, square cover sleeve, playback scrubber, transport glyphs, and palette dots.",
    category: "cinema",
    count: 1,
    aspect: "9:16",
    allowedAspects: ["9:16", "4:5", "3:4"],
    photoRatio: 1,
    defaultTone: "black",
    previewBg: "#141316",
    supportsPaper: false,
    fixedAspect: false,
    slots: [{ x: 0.125, y: 0.175, w: 0.75, h: 0.422, radius: 0.016 }],
  },
  {
    id: "weekend-zine",
    name: "Sunday Dump",
    title: "",
    subtitle: "",
    description: "Warm cotton scrapbook zine spread mixing taped instant prints, recessed zine cuts, italic serif title, and handwritten margin notes.",
    category: "strip",
    count: 5,
    minPhotos: 1,
    maxPhotos: 5,
    aspect: "4:5",
    allowedAspects: ["4:5", "3:4", "9:16"],
    photoRatio: 1,
    defaultTone: "ivory",
    previewBg: "#efeae0",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0.08, y: 0.195, w: 0.42, h: 0.28 },
      { x: 0.54, y: 0.185, w: 0.38, h: 0.245 },
      { x: 0.08, y: 0.515, w: 0.32, h: 0.275 },
      { x: 0.435, y: 0.47, w: 0.485, h: 0.255 },
      { x: 0.44, y: 0.75, w: 0.46, h: 0.165 },
    ],
  },
  {
    id: "gallery-exif",
    name: "Gallery EXIF",
    title: "",
    subtitle: "",
    description: "Crisp museum gallery print with generous beveled mat margins and a clean camera, lens, aperture, and film stock colophon bar.",
    category: "film",
    count: 1,
    aspect: "4:5",
    allowedAspects: ["4:5", "3:4", "9:16", "1:1", "3:2"],
    photoRatio: 0.92,
    defaultTone: "white",
    previewBg: "#ffffff",
    supportsPaper: true,
    fixedAspect: false,
    slots: [{ x: 0.085, y: 0.082, w: 0.83, h: 0.725 }],
  },
  {
    id: "film-proof-split",
    name: "Raw vs Film",
    title: "",
    subtitle: "",
    description: "Darkroom optical lab proof comparing ungraded raw light against your developed film grade with calibration ticks and 5-color swatch strip.",
    category: "film",
    count: 1,
    minPhotos: 1,
    maxPhotos: 2,
    aspect: "4:5",
    allowedAspects: ["4:5", "3:4", "9:16", "1:1"],
    photoRatio: 0.96,
    defaultTone: "black",
    previewBg: "#0d0d0e",
    supportsPaper: true,
    fixedAspect: false,
    slots: [{ x: 0.075, y: 0.135, w: 0.85, h: 0.675 }],
  },
  {
    id: "airmail-postcard",
    name: "Air Mail",
    title: "",
    subtitle: "",
    description: "Vintage cotton par-avion postcard with diagonal red-and-blue airmail stripes, recessed scenic print, rubber postmark, and cursive note.",
    category: "editorial",
    count: 1,
    aspect: "4:5",
    allowedAspects: ["4:5", "3:4", "1:1", "3:2"],
    photoRatio: 0.82,
    defaultTone: "ivory",
    previewBg: "#dcd4c6",
    supportsPaper: true,
    fixedAspect: false,
    slots: [{ x: 0.115, y: 0.255, w: 0.395, h: 0.49 }],
  },
  {
    id: "story-chapter",
    name: "Chapter Card",
    title: "",
    subtitle: "",
    description: "Atmospheric darkroom story card pairing editorial serif chapter typography with three staggered washi-taped instant prints and cursive notes.",
    category: "editorial",
    count: 3,
    minPhotos: 1,
    maxPhotos: 3,
    aspect: "9:16",
    allowedAspects: ["9:16", "4:5", "3:4"],
    photoRatio: 1,
    defaultTone: "black",
    previewBg: "#151210",
    supportsPaper: false,
    fixedAspect: false,
    slots: [
      { x: 0.115, y: 0.265, w: 0.42, h: 0.24 },
      { x: 0.475, y: 0.41, w: 0.42, h: 0.24 },
      { x: 0.18, y: 0.615, w: 0.42, h: 0.24 },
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
  { id: "royal-blue", label: "Royal Blue", hex: "#16357d" },
  { id: "burgundy", label: "Burgundy", hex: "#4a151b" },
  { id: "black", label: "Black", hex: "#000000" },
];

export function isDarkPaper(tone?: TemplatePaperTone): boolean {
  return tone === "black" || tone === "obsidian" || tone === "burgundy" || tone === "royal-blue";
}

export function getPaperHex(tone?: TemplatePaperTone): string {
  switch (tone) {
    case "white": return "#ffffff";
    case "royal-blue": return "#16357d";
    case "sage": return "#e5e9e2";
    case "burgundy": return "#4a151b";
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

export function getPresetPhotoBounds(layout: ComposeLayout): {
  min: number;
  max: number;
  defaultCount: number;
} {
  const preset = getCameraFramePreset(layout);
  if (preset) {
    return {
      min: preset.minPhotos ?? preset.count,
      max: preset.maxPhotos ?? preset.count,
      defaultCount: preset.count,
    };
  }
  if (layout === "diptych") return { min: 2, max: 2, defaultCount: 2 };
  if (layout === "strip") return { min: 3, max: 3, defaultCount: 3 };
  if (layout === "contact") return { min: 1, max: 24, defaultCount: 6 };
  return { min: 1, max: 1, defaultCount: 1 };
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
  presetId: "instax-mini" | "polaroid-float" | "polaroid-script" | "polaroid-aura",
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

export function getSwatchCardRect(aspect: PosterAspect): TemplateSlotRect {
  const ratio = getPosterRatio(aspect);
  const { w, h } = fitNormBox(0.62, 0.68, 0.73, ratio);
  return {
    x: (1 - w) / 2,
    y: Math.max(0.075, (1 - h) / 2 - 0.045),
    w,
    h,
    radius: 0.004,
  };
}

export function getSpecimenCardRect(aspect: PosterAspect): TemplateSlotRect {
  const ratio = getPosterRatio(aspect);
  const { w, h } = fitNormBox(0.84, 0.72, 1.24, ratio);
  return {
    x: (1 - w) / 2,
    y: (1 - h) / 2,
    w,
    h,
    radius: 0.003,
  };
}

export function getPolaroidStackFrontCard(aspect: PosterAspect): TemplateSlotRect {
  const ratio = getPosterRatio(aspect);
  const { w, h } = fitNormBox(0.375, 0.365, 88 / 107, ratio);
  return {
    x: 0.365,
    y: Math.max(0.3, 0.535 - h / 2),
    w,
    h,
    radius: 0.003,
  };
}

export function getFilmDiaryCardRect(aspect: PosterAspect): TemplateSlotRect {
  const ratio = getPosterRatio(aspect);
  const { w, h } = fitNormBox(0.68, 0.38, 1.56, ratio);
  return {
    x: (1 - w) / 2,
    y: (1 - h) / 2,
    w,
    h,
    radius: 0.006,
  };
}

export function getPinboardCardRects(aspect: PosterAspect): (TemplateSlotRect & { angle: number })[] {
  const ratio = getPosterRatio(aspect);
  const { w, h } = fitNormBox(0.42, 0.34, 88 / 107, ratio);
  return [
    { x: Math.max(0.04, 0.5 - w / 2), y: Math.max(0.04, 0.2 - h / 2), w, h, angle: 0.075 },
    { x: Math.max(0.03, 0.24 - w / 2), y: Math.max(0.26, 0.48 - h / 2), w, h, angle: -0.11 },
    { x: Math.min(0.97 - w, 0.73 - w / 2), y: Math.max(0.26, 0.48 - h / 2), w, h, angle: 0.035 },
    { x: Math.max(0.05, 0.44 - w / 2), y: Math.min(0.96 - h, 0.77 - h / 2), w, h, angle: -0.05 },
  ];
}

export function getMagazineSpreadRects(aspect: PosterAspect): TemplateSlotRect[] {
  const ratio = getPosterRatio(aspect);
  const padX = 0.042;
  const spreadW = 1 - padX * 2;
  const gap = ratio <= 0.62 ? 0.032 : 0.028;
  const spreadH = Math.min(0.434, (spreadW * ratio) / 1.67);
  const totalH = spreadH * 2 + gap;
  const startY = Math.max(0.045, (1 - totalH) / 2);
  return [
    { x: padX, y: startY, w: spreadW, h: spreadH },
    { x: padX, y: startY + spreadH + gap, w: spreadW, h: spreadH },
  ];
}

export function getSonderCardRect(aspect: PosterAspect): TemplateSlotRect {
  const ratio = getPosterRatio(aspect);
  const { w, h } = fitNormBox(0.39, 0.42, 0.69, ratio);
  return {
    x: (1 - w) / 2,
    y: (1 - h) / 2 - 0.006,
    w,
    h,
  };
}

export function getTwinInstantCards(aspect: PosterAspect): {
  card: TemplateSlotRect;
  photo: TemplateSlotRect;
}[] {
  const ratio = getPosterRatio(aspect);
  // Vertically stacked square matte instant prints overlapping cleanly at the mid seam
  const sideFrac = 0.072;
  const photoFrac = 1 - sideFrac * 2; // 0.856
  const chinFrac = 0.245;
  const totalRatioUnits = sideFrac + photoFrac + sideFrac * 0.22 + sideFrac + photoFrac + chinFrac;
  const cardW = Math.min(0.68, 0.92 / (ratio * totalRatioUnits));
  const sidePadX = cardW * sideFrac;
  const topPadY = cardW * sideFrac * ratio;
  const photoW = cardW * photoFrac;
  const photoH = photoW * ratio;
  const chinH = cardW * chinFrac * ratio;
  const card1H = topPadY + photoH + chinH * 0.58;
  const card2H = topPadY + photoH + chinH;
  const totalH = (topPadY + photoH + topPadY * 0.22) + card2H;
  const x = (1 - cardW) / 2;
  const card1Y = Math.max(0.024, (1 - totalH) / 2);
  const card2Y = card1Y + topPadY + photoH + topPadY * 0.22;
  return [
    {
      card: { x, y: card1Y, w: cardW, h: card1H, radius: 0.002 },
      photo: { x: x + sidePadX, y: card1Y + topPadY, w: photoW, h: photoH },
    },
    {
      card: { x, y: card2Y, w: cardW, h: card2H, radius: 0.002 },
      photo: { x: x + sidePadX, y: card2Y + topPadY, w: photoW, h: photoH },
    },
  ];
}

export function getScrapbookCards(aspect: PosterAspect): (TemplateSlotRect & {
  angle: number;
  photo: TemplateSlotRect;
  frameNum: string;
})[] {
  const ratio = getPosterRatio(aspect);
  const { w, h } = fitNormBox(ratio <= 0.62 ? 0.41 : 0.355, 0.285, 88 / 106, ratio);
  const defs: readonly { cx: number; cy: number; angle: number; num: string }[] = [
    { cx: 0.695, cy: 0.208, angle: -0.105, num: "01" },
    { cx: 0.3, cy: 0.286, angle: 0.088, num: "02" },
    { cx: 0.278, cy: 0.548, angle: -0.075, num: "03" },
    { cx: 0.722, cy: 0.558, angle: 0.115, num: "04" },
    { cx: 0.522, cy: 0.418, angle: 0.055, num: "05" },
    { cx: 0.482, cy: 0.738, angle: -0.04, num: "06" },
  ];
  return defs.map((d) => {
    const x = Math.max(0.02, Math.min(0.98 - w, d.cx - w / 2));
    const y = Math.max(0.06, Math.min(0.88 - h, d.cy - h / 2));
    return {
      x,
      y,
      w,
      h,
      radius: 0.003,
      angle: d.angle,
      frameNum: d.num,
      photo: {
        x: x + w * 0.068,
        y: y + h * 0.06,
        w: w * 0.864,
        h: h * 0.71,
        radius: 0.002,
      },
    };
  });
}

/** 31 unique [row, col] calendar cells across 5x7 (Sun..Sat) ordered from iconic airy scatter to full month. */
export const CIRCLE_DUMP_CELLS: readonly [number, number][] = [
  [0, 1], [0, 3], [0, 5], [0, 6],
  [1, 0], [1, 4],
  [2, 2], [2, 3], [2, 6],
  [3, 1], [3, 5],
  [4, 2],
  [0, 2], [0, 4],
  [1, 1], [1, 3], [1, 5],
  [2, 0], [2, 4],
  [3, 2], [3, 4], [3, 6],
  [4, 0], [4, 1],
  [0, 0], [1, 2], [1, 6], [2, 1], [2, 5], [3, 0], [3, 3],
];

export function getCircleDumpGrid(aspect: PosterAspect) {
  const ratio = getPosterRatio(aspect);
  const gridW = 0.84;
  const startX = (1 - gridW) / 2;
  const stepX = gridW / 7;
  const maxGridH = ratio <= 0.62 ? 0.42 : 0.49;
  const stepY = Math.min(maxGridH / 5, stepX * ratio * 1.18);
  const diamX = Math.min(stepX * 0.72, (stepY * 0.8) / ratio);
  const diamY = diamX * ratio;
  const startY = ratio <= 0.62 ? 0.365 : 0.355;
  return { startX, startY, gridW, stepX, stepY, diamX, diamY };
}

export function getArchive365Slots(aspect: PosterAspect): TemplateSlotRect[] {
  const ratio = getPosterRatio(aspect);
  // Keep vertical rhythm tight & crisp across 9:16, 4:5, and 3:4
  const yScale = ratio <= 0.62 ? 1 : 0.96;
  const yOff = ratio <= 0.62 ? 0 : 0.012;
  const mapY = (y: number, h: number) => ({ y: yOff + y * yScale, h: h * yScale });
  return [
    { x: 0.124, ...mapY(0.214, 0.166), w: 0.172 },
    { x: 0.084, ...mapY(0.392, 0.154), w: 0.212 },
    { x: 0.124, ...mapY(0.558, 0.166), w: 0.172 },
    { x: 0.31, ...mapY(0.184, 0.17), w: 0.214 },
    { x: 0.31, ...mapY(0.366, 0.22), w: 0.398 },
    { x: 0.31, ...mapY(0.598, 0.1), w: 0.158 },
    { x: 0.482, ...mapY(0.598, 0.118), w: 0.162 },
    { x: 0.538, ...mapY(0.2, 0.072), w: 0.258 },
    { x: 0.538, ...mapY(0.282, 0.072), w: 0.284 },
    { x: 0.722, ...mapY(0.366, 0.22), w: 0.188 },
    { x: 0.658, ...mapY(0.598, 0.104), w: 0.258 },
  ];
}

export function getTapedPolaroidCard(aspect: PosterAspect): TemplateSlotRect & {
  angle: number;
  photo: TemplateSlotRect;
} {
  const ratio = getPosterRatio(aspect);
  const { w, h } = fitNormBox(ratio >= 0.95 ? 0.56 : 0.64, 0.62, 0.78, ratio);
  const x = (1 - w) / 2;
  const y = (1 - h) / 2 + 0.006;
  const padX = w * 0.068;
  const padTop = h * 0.056;
  return {
    x,
    y,
    w,
    h,
    radius: 0.024,
    angle: -0.055,
    photo: {
      x: x + padX,
      y: y + padTop,
      w: w - padX * 2,
      h: h * 0.53,
      radius: 0.012,
    },
  };
}

export function getVinylSleeveCard(aspect: PosterAspect): TemplateSlotRect & { splitFrac: number } {
  const ratio = getPosterRatio(aspect);
  const { w, h } = fitNormBox(0.75, 0.75, 1, ratio);
  return {
    x: (1 - w) / 2,
    y: (1 - h) / 2,
    w,
    h,
    splitFrac: 0.415,
  };
}

export function getAtelierSpineRects(aspect: PosterAspect) {
  const ratio = getPosterRatio(aspect);
  const { w, h } = fitNormBox(0.76, 0.78, 0.76, ratio);
  const card: TemplateSlotRect = { x: (1 - w) / 2, y: (1 - h) / 2, w, h, radius: 0.004 };
  const padX = card.w * 0.044;
  const padY = card.h * 0.036;
  const spineW = card.w * 0.27;
  const photo: TemplateSlotRect = {
    x: card.x + padX,
    y: card.y + padY,
    w: card.w - padX * 2 - spineW,
    h: card.h - padY * 2,
  };
  const spine: TemplateSlotRect = {
    x: photo.x + photo.w,
    y: card.y,
    w: card.x + card.w - (photo.x + photo.w),
    h: card.h,
  };
  return { card, photo, spine };
}

export function getStudioPlateRects(aspect: PosterAspect) {
  const ratio = getPosterRatio(aspect);
  const { w, h } = fitNormBox(0.68, 0.76, 0.78, ratio);
  const card: TemplateSlotRect = { x: (1 - w) / 2, y: (1 - h) / 2, w, h, radius: 0.004 };
  const padX = card.w * 0.046;
  const padY = card.h * 0.038;
  const spineW = card.w * 0.245;
  const photo: TemplateSlotRect = {
    x: card.x + padX,
    y: card.y + padY,
    w: card.w - padX * 2 - spineW,
    h: card.h - padY * 2,
  };
  const spine: TemplateSlotRect = {
    x: photo.x + photo.w,
    y: card.y,
    w: card.x + card.w - (photo.x + photo.w),
    h: card.h,
  };
  return { card, photo, spine };
}

export function getLookbookInsetRects(aspect: PosterAspect) {
  const ratio = getPosterRatio(aspect);
  const { w, h } = fitNormBox(ratio <= 0.62 ? 0.72 : 0.66, ratio <= 0.62 ? 0.56 : 0.64, 0.7, ratio);
  const card: TemplateSlotRect = {
    x: (1 - w) / 2,
    y: Math.min(0.92 - h, Math.max(0.18, (1 - h) / 2 + 0.04)),
    w,
    h,
    radius: 0.004,
  };
  const insetPhoto: TemplateSlotRect = {
    x: card.x,
    y: card.y,
    w: card.w,
    h: card.h * 0.54,
  };
  return { card, insetPhoto };
}

export function getAtelierBroadsheetRects(aspect: PosterAspect) {
  const ratio = getPosterRatio(aspect);
  const { w, h } = fitNormBox(0.64, 0.74, 0.72, ratio);
  const card: TemplateSlotRect = { x: (1 - w) / 2, y: (1 - h) / 2, w, h, radius: 0.003 };
  const padX = card.w * 0.065;
  const photo: TemplateSlotRect = {
    x: card.x + padX,
    y: card.y + card.h * 0.125,
    w: card.w - padX * 2,
    h: card.h * 0.695,
  };
  return { card, photo };
}

export const MONTHLY_CALENDAR_CURATED_DAYS: readonly number[] = [3, 7, 11, 15, 19, 24, 28];

export function getMonthlyCalendarGrid(aspect: PosterAspect) {
  const ratio = getPosterRatio(aspect);
  const marginX = 0.075;
  const gridW = 1 - marginX * 2;
  const gapX = 0.012;
  const cellW = (gridW - gapX * 6) / 7;
  const maxGridH = ratio <= 0.62 ? 0.5 : 0.56;
  const gapY = 0.014;
  const cellH = Math.min((maxGridH - gapY * 5) / 6, cellW * ratio * 1.06);
  const startY = ratio <= 0.62 ? 0.285 : 0.27;
  return { marginX, gridW, startY, cellW, cellH, gapX, gapY };
}

export function getBoardingPassRects(aspect: PosterAspect) {
  const ratio = getPosterRatio(aspect);
  const { w, h } = fitNormBox(ratio <= 0.62 ? 0.84 : 0.76, 0.86, 0.56, ratio);
  const card: TemplateSlotRect = { x: (1 - w) / 2, y: (1 - h) / 2, w, h, radius: 0.022 };
  const tearY = card.y + card.h * 0.665;
  const padX = card.w * 0.075;
  const heroPhoto: TemplateSlotRect = {
    x: card.x + padX,
    y: card.y + card.h * 0.295,
    w: card.w - padX * 2,
    h: card.h * 0.265,
    radius: 0.008,
  };
  const stubPhoto: TemplateSlotRect = {
    x: card.x + padX,
    y: tearY + card.h * 0.042,
    w: card.w * 0.42,
    h: card.h * 0.17,
    radius: 0.006,
  };
  return { card, tearY, padX, heroPhoto, stubPhoto };
}

export function getReceiptDiaryRects(aspect: PosterAspect) {
  const ratio = getPosterRatio(aspect);
  const { w, h } = fitNormBox(ratio <= 0.62 ? 0.76 : 0.68, 0.88, 0.49, ratio);
  const card: TemplateSlotRect = { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
  const padX = card.w * 0.085;
  const slotW = card.w - padX * 2;
  const slotH = card.h * 0.172;
  const gapY = card.h * 0.044;
  const startY = card.y + card.h * 0.19;
  const photos: TemplateSlotRect[] = [0, 1, 2].map((i) => ({
    x: card.x + padX,
    y: startY + i * (slotH + gapY),
    w: slotW,
    h: slotH,
  }));
  return { card, padX, photos };
}

export function getNowPlayingRects(aspect: PosterAspect) {
  const ratio = getPosterRatio(aspect);
  const { w, h } = fitNormBox(ratio <= 0.62 ? 0.76 : 0.64, ratio <= 0.62 ? 0.46 : 0.5, 1, ratio);
  const cover: TemplateSlotRect = {
    x: (1 - w) / 2,
    y: ratio <= 0.62 ? 0.165 : 0.135,
    w,
    h,
    radius: 0.016,
  };
  return { cover };
}

export function getAirmailPostcardRects(aspect: PosterAspect) {
  const ratio = getPosterRatio(aspect);
  const { w, h } = fitNormBox(0.88, 0.8, 1.44, ratio);
  const card: TemplateSlotRect = { x: (1 - w) / 2, y: (1 - h) / 2, w, h, radius: 0.005 };
  const stripeW = Math.max(0.016, card.w * 0.022);
  const stripeH = stripeW * ratio;
  const innerX = card.x + stripeW + card.w * 0.026;
  const innerY = card.y + stripeH + card.h * 0.045;
  const innerW = card.w - (stripeW + card.w * 0.026) * 2;
  const innerH = card.h - (stripeH + card.h * 0.045) * 2;
  const dividerX = card.x + card.w * 0.525;
  const photo: TemplateSlotRect = {
    x: innerX,
    y: innerY,
    w: dividerX - innerX - card.w * 0.028,
    h: innerH,
  };
  return { card, stripeW, stripeH, innerX, innerY, innerW, innerH, dividerX, photo };
}

export function getStoryChapterCards(aspect: PosterAspect): {
  card: TemplateSlotRect;
  photo: TemplateSlotRect;
  angle: number;
  captionField: string;
}[] {
  const ratio = getPosterRatio(aspect);
  const isTall = ratio <= 0.62;
  const { w, h } = fitNormBox(isTall ? 0.48 : 0.36, isTall ? 0.3 : 0.275, 88 / 107, ratio);
  const defs = [
    { cx: 0.31, cy: isTall ? 0.365 : 0.37, angle: -0.073, captionField: "note1" }, // -4.2 deg
    { cx: 0.69, cy: isTall ? 0.545 : 0.535, angle: 0.054, captionField: "note2" }, // +3.1 deg
    { cx: 0.34, cy: isTall ? 0.74 : 0.705, angle: -0.031, captionField: "note3" }, // -1.8 deg
  ];
  const maxBot = isTall ? 0.895 : 0.855;
  return defs.map((d) => {
    const x = Math.max(0.04, Math.min(0.96 - w, d.cx - w / 2));
    const y = Math.max(0.2, Math.min(maxBot - h, d.cy - h / 2));
    return {
      card: { x, y, w, h, radius: 0.005 },
      photo: {
        x: x + w * 0.064,
        y: y + h * 0.054,
        w: w * 0.872,
        h: h * 0.718,
        radius: 0.002,
      },
      angle: d.angle,
      captionField: d.captionField,
    };
  });
}

export const CALENDAR_RECAP_CURATED_CELLS: readonly [number, number][] = [
  [0, 3],
  [1, 0],
  [1, 6],
  [2, 2],
  [3, 5],
  [4, 1],
];

const CALENDAR_MONTH_PATTERNS: readonly [RegExp, number][] = [
  [/\bjan(?:uary)?\b/i, 0],
  [/\bfeb(?:ruary)?\b/i, 1],
  [/\bmar(?:ch)?\b/i, 2],
  [/\bapr(?:il)?\b/i, 3],
  [/\bmay\b/i, 4],
  [/\bjun(?:e)?\b/i, 5],
  [/\bjul(?:y)?\b/i, 6],
  [/\baug(?:ust)?\b/i, 7],
  [/\bsep(?:t(?:ember)?)?\b/i, 8],
  [/\boct(?:ober)?\b/i, 9],
  [/\bnov(?:ember)?\b/i, 10],
  [/\bdec(?:ember)?\b/i, 11],
];

export function getCalendarRecapGrid(aspect: PosterAspect) {
  const ratio = getPosterRatio(aspect);
  const gridW = 0.78;
  const stepX = gridW / 7;
  const stepY = Math.min(0.092, stepX * ratio);
  const totalH = stepY * 5;
  const startX = (1 - gridW) / 2;
  const startY = Math.max(0.24, (1 - totalH) / 2 + 0.015);
  return { startX, startY, gridW, stepX, stepY };
}

export function parseCalendarRecapMonth(
  title?: string,
  minDays = 0,
  now = new Date(),
): { year: number; monthIndex: number; daysInMonth: number; startCol: number; explicitMonth: boolean } {
  const raw = title?.trim() ?? "";
  let year = now.getFullYear();
  const yearMatch = raw.match(/\b(19\d{2}|20\d{2})\b/);
  if (yearMatch) year = Number.parseInt(yearMatch[1], 10);

  let monthIndex = -1;
  for (const [re, idx] of CALENDAR_MONTH_PATTERNS) {
    if (re.test(raw)) {
      monthIndex = idx;
      break;
    }
  }
  if (monthIndex < 0) {
    const ym = raw.match(/\b(?:19\d{2}|20\d{2})\s*[-./]\s*(0?[1-9]|1[0-2])\b/);
    const my = raw.match(/\b(0?[1-9]|1[0-2])\s*[-./]\s*(?:19\d{2}|20\d{2})\b/);
    if (ym) monthIndex = Number.parseInt(ym[1], 10) - 1;
    else if (my) monthIndex = Number.parseInt(my[1], 10) - 1;
  }
  const explicitMonth = monthIndex >= 0;
  if (!explicitMonth) monthIndex = now.getMonth();

  const rawDays = new Date(year, monthIndex + 1, 0).getDate();
  const daysInMonth = !explicitMonth && minDays > rawDays ? Math.min(31, minDays) : rawDays;
  const jsDay = new Date(year, monthIndex, 1).getDay();
  const startCol = (jsDay + 6) % 7; // Monday = 0 .. Sunday = 6
  return { year, monthIndex, daysInMonth, startCol, explicitMonth };
}

export function getContactSheetLayout(aspect: PosterAspect, photoCount?: number) {
  const ratio = getPosterRatio(aspect);
  const isLandscape = ratio > 1.05;
  const dynamic = photoCount !== undefined && photoCount > 6;
  const slotCount = dynamic ? Math.min(24, Math.max(1, photoCount)) : 6;

  let cols = 2;
  let rows = 3;
  let marginX = 0.14;
  let gapX = 0.026;
  let topArea = 0.115;
  let botArea = 0.065;
  let rowGap = 0.056;

  if (dynamic) {
    if (slotCount <= 9) {
      cols = 3;
      rows = Math.ceil(slotCount / 3);
      marginX = 0.10;
      gapX = 0.018;
      topArea = 0.11;
      botArea = 0.065;
      rowGap = 0.046;
    } else if (slotCount <= 12) {
      cols = isLandscape ? 4 : 3;
      rows = Math.ceil(slotCount / cols);
      marginX = 0.09;
      gapX = 0.015;
      topArea = 0.105;
      botArea = 0.06;
      rowGap = 0.038;
    } else {
      cols = isLandscape ? 6 : 4;
      rows = Math.ceil(slotCount / cols);
      marginX = 0.08;
      gapX = 0.012;
      topArea = 0.10;
      botArea = 0.058;
      rowGap = rows >= 6 ? 0.026 : rows === 5 ? 0.030 : 0.034;
    }
  }

  const maxCellW = (1 - marginX - gapX * (cols - 1)) / cols;
  const maxCellH = (1 - topArea - botArea - rowGap * Math.max(0, rows - 1)) / rows;
  const { w: cellW, h: cellH } = fitNormBox(maxCellW, maxCellH, 3 / 2, ratio);
  const gridW = cellW * cols + gapX * (cols - 1);
  const startX = (1 - gridW) / 2;
  const totalGridH = cellH * rows + rowGap * Math.max(0, rows - 1);
  const startY = topArea + Math.max(0, (1 - topArea - botArea - totalGridH) / 2);

  const slots: TemplateSlotRect[] = [];
  for (let idx = 0; idx < slotCount; idx++) {
    const row = Math.floor(idx / cols);
    const col = idx % cols;
    slots.push({
      x: startX + col * (cellW + gapX),
      y: startY + row * (cellH + rowGap),
      w: cellW,
      h: cellH,
      radius: 0.003,
    });
  }

  return { cols, rows, slotCount, startX, startY, gridW, cellW, cellH, gapX, rowGap, slots };
}

/**
 * Single source of truth for normalized (0..1) photo slot coordinates for any (layout, aspect).
 * Shared by posterComposer.ts, FrameTemplateArt.tsx, and ComposeScreen interactive drag/pinch overlay.
 */
export function getComposedSlotRects(
  layout: ComposeLayout,
  aspect: PosterAspect,
  photoCount?: number,
  title?: string,
): TemplateSlotRect[] {
  const ratio = getPosterRatio(aspect);

  switch (layout) {
    case "sprocket-135": {
      const { w, h } = fitNormBox(0.84, ratio >= 1.2 ? 0.62 : 0.54, 3 / 2, ratio);
      return [{ x: (1 - w) / 2, y: Math.max(0.16, (1 - h) / 2 - 0.015), w, h, radius: 0.006 }];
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
    case "polaroid-script": {
      const card = getInstantCardRect("polaroid-script", aspect);
      return [{
        x: card.x + card.w * 0.055,
        y: card.y + card.h * 0.052,
        w: card.w * 0.89,
        h: card.h * 0.73,
        radius: 0.003,
      }];
    }
    case "polaroid-aura": {
      const card = getInstantCardRect("polaroid-aura", aspect);
      return [{
        x: card.x + card.w * 0.032,
        y: card.y + card.h * 0.0263,
        w: card.w * 0.936,
        h: card.h * 0.7698,
        radius: 0.001,
      }];
    }
    case "polaroid-stack": {
      const back = fitNormBox(0.54, 0.54, 0.8, ratio);
      const backX = 0.125;
      const backY = Math.max(0.22, 0.53 - back.h / 2);
      const frontCard = getPolaroidStackFrontCard(aspect);
      return [
        { x: backX, y: backY, w: back.w, h: back.h },
        {
          x: frontCard.x + frontCard.w * 0.06,
          y: frontCard.y + frontCard.h * 0.06,
          w: frontCard.w * 0.88,
          h: frontCard.h * 0.72,
        },
      ];
    }
    case "medium-67": {
      const target = ratio >= 1.2 ? 1.38 : ratio >= 0.7 ? 7 / 6 : 6 / 7;
      const { w, h } = fitNormBox(0.86, 0.8, target, ratio);
      return [{ x: (1 - w) / 2, y: Math.max(0.095, (1 - h) / 2), w, h, radius: 0.012 }];
    }
    case "super-8": {
      const target = ratio >= 0.7 ? 4 / 3 : 1.18;
      const { w, h } = fitNormBox(0.84, 0.82, target, ratio);
      return [{ x: Math.min(1 - w - 0.055, (1 - w) / 2 + 0.018), y: Math.max(0.085, (1 - h) / 2), w, h, radius: 0.028 }];
    }
    case "film-trio": {
      if (ratio >= 0.95) {
        // Horizontal 3-frame solid-white strip with 3 square 1:1 photo windows (rp overlay aesthetic)
        const stripMarginX = 0.036;
        const stripPadX = 0.014;
        const gap = 0.013;
        const startX = stripMarginX + stripPadX;
        const cellW = (1 - startX * 2 - gap * 2) / 3;
        const cellH = Math.min(0.68, cellW * ratio);
        const y = (1 - cellH) / 2;
        return [0, 1, 2].map((i) => ({
          x: startX + i * (cellW + gap),
          y,
          w: cellW,
          h: cellH,
          radius: 0,
        }));
      }
      // Vertical full-bleed 35mm Unfold-style 3-frame strip (9:16, 4:5, 3:4)
      const topY = ratio <= 0.62 ? 0.02 : 0.024;
      const botPad = ratio <= 0.62 ? 0.024 : 0.028;
      const gap = ratio <= 0.62 ? 0.011 : 0.013;
      const h = (1 - topY - botPad - gap * 2) / 3;
      const w = ratio <= 0.62 ? 0.88 : 0.86;
      const x = (1 - w) / 2;
      return [0, 1, 2].map((i) => ({
        x,
        y: topY + i * (h + gap),
        w,
        h,
        radius: 0,
      }));
    }
    case "cinema": {
      if (aspect === "2.39:1") {
        return [{ x: 0.022, y: 0.03, w: 0.956, h: 0.94, radius: 0.016 }];
      }
      const { w, h } = fitNormBox(0.88, 0.74, 2.39, ratio);
      return [{ x: (1 - w) / 2, y: Math.max(0.08, (1 - h) / 2 - 0.015), w, h, radius: 0.005 }];
    }
    case "cinephile":
    case "cinema-rail":
      return [{ x: 0, y: 0, w: 1, h: 1 }];
    case "viewfinder": {
      const target = ratio >= 1 ? 1.5 : 0.9;
      const { w, h } = fitNormBox(0.7, 0.66, target, ratio);
      return [{ x: (1 - w) / 2, y: (1 - h) / 2, w, h, radius: 0.028 }];
    }
    case "chroniques": {
      if (ratio >= 1.2) {
        const { w, h } = fitNormBox(0.74, 0.64, 1.45, ratio);
        return [{ x: (1 - w) / 2, y: 0.095, w, h }];
      }
      return [{ x: 0.125, y: 0.1, w: 0.75, h: 0.65 }];
    }
    case "magazine-cover": {
      const headerFrac = ratio <= 0.62 ? 0.215 : 0.255;
      return [{ x: 0, y: headerFrac, w: 1, h: 1 - headerFrac }];
    }
    case "swatch-card": {
      const card = getSwatchCardRect(aspect);
      const pad = card.w * 0.055;
      const padY = (pad * ratio);
      return [{
        x: card.x + pad,
        y: card.y + padY,
        w: card.w - pad * 2,
        h: card.h * 0.71 - padY,
      }];
    }
    case "specimen-card": {
      const card = getSpecimenCardRect(aspect);
      const padX = card.w * 0.042;
      const padTop = card.h * 0.055;
      return [{
        x: card.x + padX,
        y: card.y + padTop,
        w: card.w - padX * 2,
        h: card.h * 0.77,
      }];
    }
    case "spiral-journal":
      return [{ x: 0.014, y: 0, w: 0.972, h: 0.432 }];
    case "glass-mount":
      return [{ x: 0.111, y: 0.104, w: 0.778, h: 0.749, radius: 0.018 }];
    case "monograph": {
      const gap = 0.013;
      const topH = 0.214;
      const midH = 0.536;
      const botY = topH + gap + midH + gap;
      return [
        { x: 0.355, y: 0, w: 0.645, h: topH },
        { x: 0.355, y: topH + gap, w: 0.645, h: midH },
        { x: 0.355, y: botY, w: 0.645, h: 1 - botY },
      ];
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
    case "photo-dump": {
      const w = ratio <= 0.62 ? 0.44 : 0.42;
      const gap = ratio <= 0.62 ? 0.012 : 0.013;
      const targetPhotoRatio = ratio <= 0.62 ? 1.86 : 2.02;
      const h = Math.min(0.165, (w * ratio) / targetPhotoRatio);
      const totalH = h * 4 + gap * 3;
      const startY = (1 - totalH) / 2;
      const x = (1 - w) / 2;
      return [0, 1, 2, 3].map((i) => ({
        x,
        y: startY + i * (h + gap),
        w,
        h,
      }));
    }
    case "staircase-4": {
      const w = 0.24;
      const h = Math.min(0.205, (w * ratio) / 0.84);
      const totalH = h * 4;
      const startY = Math.max(0.06, (1 - totalH) / 2);
      return [
        { x: 0.14, y: startY, w, h },
        { x: 0.37, y: startY + h, w, h },
        { x: 0.6, y: startY + h * 2, w, h },
        { x: 0.37, y: startY + h * 3, w, h },
      ];
    }
    case "poetry-frames": {
      const w = Math.min(0.6, 0.44 / ratio);
      const x = (1 - w) / 2;
      return [
        { x, y: 0.03, w, h: 0.19, radius: 0.032 },
        { x, y: 0.245, w, h: 0.48, radius: 0.032 },
        { x, y: 0.75, w, h: 0.2, radius: 0.032 },
      ];
    }
    case "monolith": {
      const w = ratio >= 1.2 ? 0.74 : ratio >= 0.95 ? 0.76 : 0.83;
      const h = ratio >= 1.2 ? 0.69 : 0.73;
      return [{ x: (1 - w) / 2, y: 0.062, w, h }];
    }
    case "contact-sheet": {
      return getContactSheetLayout(aspect, photoCount).slots;
    }
    case "mosaic-6": {
      const cellW = 0.252;
      const cellH = Math.min(0.27, (cellW * ratio) / 0.78);
      const startX = (1 - cellW * 3) / 2;
      const startY = Math.max(0.12, (1 - cellH * 2) / 2 - 0.035);
      const rects: TemplateSlotRect[] = [];
      for (let row = 0; row < 2; row++) {
        for (let col = 0; col < 3; col++) {
          rects.push({
            x: startX + col * cellW,
            y: startY + row * cellH,
            w: cellW,
            h: cellH,
          });
        }
      }
      return rects;
    }
    case "binder-9": {
      const leftMargin = 0.112;
      const rightMargin = 0.078;
      const gapX = 0.042;
      const gapY = 0.044;
      const topArea = 0.156;
      const botArea = 0.158;
      const cellW = (1 - leftMargin - rightMargin - gapX * 2) / 3;
      const maxCellH = (1 - topArea - botArea - gapY * 2) / 3;
      const cellH = Math.min(maxCellH, (cellW * ratio) / 0.96);
      const totalH = cellH * 3 + gapY * 2;
      const startY = topArea + Math.max(0, (1 - topArea - botArea - totalH) / 2);
      const rects: TemplateSlotRect[] = [];
      for (let row = 0; row < 3; row++) {
        for (let col = 0; col < 3; col++) {
          rects.push({
            x: leftMargin + col * (cellW + gapX),
            y: startY + row * (cellH + gapY),
            w: cellW,
            h: cellH,
          });
        }
      }
      return rects;
    }
    case "film-diary": {
      const card = getFilmDiaryCardRect(aspect);
      const padX = card.w * 0.055;
      const padTop = card.h * 0.085;
      const padBot = card.h * 0.165;
      return [{
        x: card.x + padX,
        y: card.y + padTop,
        w: card.w - padX * 2,
        h: card.h - padTop - padBot,
        radius: 0.003,
      }];
    }
    case "polaroid-pinboard": {
      const cards = getPinboardCardRects(aspect);
      return cards.map((card) => ({
        x: card.x + card.w * 0.065,
        y: card.y + card.h * 0.06,
        w: card.w * 0.87,
        h: card.h * 0.71,
        radius: 0.003,
      }));
    }
    case "film-top-sprocket": {
      const topTrack = ratio <= 0.62 ? 0.155 : 0.175;
      return [{
        x: 0.02,
        y: topTrack + 0.012,
        w: 0.96,
        h: 1 - topTrack - 0.028,
      }];
    }
    case "cinema-poster":
    case "editorial-poster":
      return [{ x: 0, y: 0, w: 1, h: 1 }];
    case "cinema-review": {
      const insetW = 0.44;
      const insetH = Math.min(0.135, (insetW * ratio) / 2.32);
      const gap = 0.015;
      const startY = Math.max(0.465, 0.895 - (insetH * 3 + gap * 2));
      return [
        { x: 0, y: 0, w: 1, h: 1 },
        { x: 0.06, y: startY, w: insetW, h: insetH },
        { x: 0.06, y: startY + insetH + gap, w: insetW, h: insetH },
        { x: 0.06, y: startY + (insetH + gap) * 2, w: insetW, h: insetH },
      ];
    }
    case "cinema-cutout":
      return [
        { x: 0, y: 0, w: 1, h: 0.5 },
        { x: 0, y: 0.5, w: 1, h: 0.5 },
      ];
    case "editorial-letter": {
      const sq = fitNormBox(0.23, 0.16, 1, ratio);
      const r1Y = 0.255;
      const r2Y = 0.45;
      const r3Y = 0.645;
      return [
        { x: 0.22, y: r1Y, w: sq.w, h: sq.h },
        { x: 0.57, y: r1Y, w: sq.w, h: sq.h },
        { x: 0.25, y: r2Y, w: sq.w, h: sq.h },
        { x: 0.6, y: r2Y, w: sq.w, h: sq.h },
        { x: 0.2, y: r3Y, w: sq.w, h: sq.h },
      ];
    }
    case "editorial-scribble": {
      const { w, h } = fitNormBox(0.72, 0.52, 1.32, ratio);
      return [{ x: (1 - w) / 2, y: (1 - h) / 2 + 0.012, w, h, radius: 0.018 }];
    }
    case "editorial-scale": {
      const { w, h } = fitNormBox(0.81, 0.697, 0.93, ratio);
      return [{ x: (1 - w) / 2, y: Math.max(0.092, (1 - h) / 2 - 0.055), w, h }];
    }
    case "diptych-notes": {
      const w = 0.79;
      const gap = 0.03;
      const h = Math.min(0.34, (w * ratio) / 1.72);
      const totalH = h * 2 + gap;
      const startY = Math.max(0.13, (1 - totalH) / 2);
      return [
        { x: 0.155, y: startY, w, h },
        { x: 0.155, y: startY + h + gap, w, h },
      ];
    }
    case "quad-strip": {
      const padX = 0.075;
      const gap = 0.022;
      const cellW = (1 - padX * 2 - gap * 3) / 4;
      const cellH = Math.min(0.54, (cellW * ratio) / 0.66);
      const y = (1 - cellH) / 2 - 0.015;
      return [0, 1, 2, 3].map((i) => ({
        x: padX + i * (cellW + gap),
        y,
        w: cellW,
        h: cellH,
      }));
    }
    case "calendar-recap": {
      const { startX, startY, stepX, stepY } = getCalendarRecapGrid(aspect);
      if (photoCount === undefined || photoCount <= 6) {
        const take = photoCount === undefined ? 6 : Math.max(1, photoCount);
        return CALENDAR_RECAP_CURATED_CELLS.slice(0, take).map(([row, col]) => ({
          x: startX + col * stepX,
          y: startY + row * stepY,
          w: stepX,
          h: stepY,
        }));
      }
      const cal = parseCalendarRecapMonth(title, photoCount);
      const count = Math.min(photoCount, cal.daysInMonth);
      return Array.from({ length: count }, (_, dayIdx) => {
        const cellIdx = (cal.startCol + dayIdx) % 35;
        const row = Math.floor(cellIdx / 7);
        const col = cellIdx % 7;
        return {
          x: startX + col * stepX,
          y: startY + row * stepY,
          w: stepX,
          h: stepY,
        };
      });
    }
    case "cinema-reel": {
      const topPeek = 0.068;
      const gap = 0.012;
      const h = (1 - topPeek * 2 - gap * 4) / 3;
      const startY = topPeek + gap;
      return [0, 1, 2].map((i) => ({
        x: 0.168,
        y: startY + i * (h + gap),
        w: 0.812,
        h,
        radius: 0.044,
      }));
    }
    case "darkroom-strip": {
      const tall = ratio <= 0.62;
      const topY = tall ? 0.012 : 0.014;
      const gap = 0.016;
      const hMain = tall ? 0.342 : 0.32;
      const y2 = topY + (hMain + gap) * 2;
      const botPad = tall ? 0.02 : 0.028;
      return [
        { x: 0.142, y: topY, w: 0.484, h: hMain },
        { x: 0.142, y: topY + hMain + gap, w: 0.484, h: hMain },
        { x: 0.142, y: y2, w: 0.484, h: 1 - y2 - botPad },
      ];
    }
    case "negative-roll": {
      const gap = 0.014;
      const w = ratio >= 1.2 ? 0.322 : ratio >= 0.95 ? 0.33 : 0.338;
      const h = Math.min(0.35, (w * ratio) / 1.46);
      const startX = (1 - (w * 2 + gap)) / 2;
      const y = (1 - h) / 2;
      return [
        { x: startX, y, w, h, radius: 0.005 },
        { x: startX + w + gap, y, w, h, radius: 0.005 },
      ];
    }
    case "amber-120": {
      const tall = ratio <= 0.62;
      const topBand = 0.044;
      const midGap = 0.044;
      const botBand = tall ? 0.056 : 0.064;
      const h = (1 - topBand - midGap * 2 - botBand) / 3;
      const w = tall ? 0.624 : 0.584;
      const x = (1 - w) / 2;
      return [0, 1, 2].map((i) => ({
        x,
        y: topBand + i * (h + midGap),
        w,
        h,
      }));
    }
    case "film-roll-4": {
      const tall = ratio <= 0.62;
      const topBand = 0.024;
      const wideGap = 0.05;
      const tightGap = 0.026;
      const botBand = tall ? 0.028 : 0.034;
      const rowH = (1 - topBand - wideGap * 2 - tightGap - botBand) / 4;
      const r0 = topBand;
      const r1 = r0 + rowH + wideGap;
      const r2 = r1 + rowH + tightGap;
      const r3 = r2 + rowH + wideGap;
      return [
        { x: 0.094, y: r0, w: 0.562, h: rowH },
        { x: 0.682, y: r0, w: 0.318, h: rowH },
        { x: 0, y: r1, w: 0.502, h: rowH },
        { x: 0.528, y: r1, w: 0.472, h: rowH },
        { x: 0, y: r2, w: 0.308, h: rowH },
        { x: 0.334, y: r2, w: 0.568, h: rowH },
        { x: 0.114, y: r3, w: 0.562, h: rowH },
        { x: 0.702, y: r3, w: 0.298, h: rowH },
      ];
    }
    case "cinema-triptych":
      return [
        { x: 0, y: 0, w: 1, h: 1 / 3 },
        { x: 0, y: 1 / 3, w: 1, h: 1 / 3 },
        { x: 0, y: 2 / 3, w: 1, h: 1 / 3 },
      ];
    case "editorial-essay": {
      const midY = 0.333;
      const midH = 0.334;
      const insetW = 0.41;
      const insetH = Math.min(midH * 0.64, (insetW * ratio) / 1.48);
      return [
        { x: 0, y: 0, w: 1, h: 0.333 },
        { x: 0.495, y: midY + (midH - insetH) / 2, w: insetW, h: insetH },
        { x: 0, y: 0.667, w: 1, h: 0.333 },
      ];
    }
    case "layered-note": {
      const w = 0.555;
      const h = Math.min(0.8, Math.max(0.7, (w * ratio) / 0.7));
      return [
        { x: 0, y: 0, w: 1, h: 1 },
        { x: 0.036, y: (1 - h) / 2, w, h },
      ];
    }
    case "lookbook-3": {
      const w = ratio <= 0.62 ? 0.76 : 0.69;
      const x = (1 - w) / 2;
      const h = Math.min(0.225, (w * ratio) / 2.35);
      const gap = ratio <= 0.62 ? 0.052 : 0.047;
      const totalH = h * 3 + gap * 2;
      const startY = Math.max(0.1, (1 - totalH) / 2 - 0.012);
      return [0, 1, 2].map((i) => ({ x, y: startY + i * (h + gap), w, h }));
    }
    case "carousel-3": {
      const centerW = 0.456;
      const gap = 0.048;
      const centerX = (1 - centerW) / 2;
      const sideW = centerX - gap;
      const h = Math.min(0.56, (centerW * ratio) / 0.69);
      const y = (1 - h) / 2;
      return [
        { x: 0, y, w: sideW, h },
        { x: centerX, y, w: centerW, h },
        { x: centerX + centerW + gap, y, w: sideW, h },
      ];
    }
    case "magazine-spread": {
      return getMagazineSpreadRects(aspect).map((s) => {
        const mX = s.w * 0.016;
        const mY = s.h * 0.028;
        return { x: s.x + mX, y: s.y + mY, w: s.w * 0.818, h: s.h - mY * 2 };
      });
    }
    case "knockout-poster":
      return [{ x: 0, y: 0, w: 1, h: 1 }];
    case "moodboard-4":
      return [
        { x: 0, y: 0, w: 0.33, h: 0.331 },
        { x: 0.33, y: 0.331, w: 0.283, h: 0.312 },
        { x: 0.613, y: 0.331, w: 0.387, h: 0.312 },
        { x: 0, y: 0.643, w: 0.613, h: 0.357 },
      ];
    case "masonry-9": {
      const padX = 0.015;
      const gapX = 0.013;
      const colW = (1 - padX * 2 - gapX * 2) / 3;
      const padY = padX * ratio;
      const gapY = gapX * ratio;
      const availH = 1 - padY * 2 - gapY * 2;
      const colWeights: readonly (readonly [number, number, number])[] = [
        [0.31, 0.3, 0.39],
        [0.24, 0.46, 0.3],
        [0.38, 0.27, 0.35],
      ];
      const rects: TemplateSlotRect[] = [];
      for (let row = 0; row < 3; row++) {
        for (let col = 0; col < 3; col++) {
          let prevFrac = 0;
          for (let r = 0; r < row; r++) prevFrac += colWeights[col][r];
          rects.push({
            x: padX + col * (colW + gapX),
            y: padY + prevFrac * availH + row * gapY,
            w: colW,
            h: colWeights[col][row] * availH,
            radius: 0.02,
          });
        }
      }
      return rects;
    }
    case "grid-15":
      return Array.from({ length: 15 }, (_, idx) => ({
        x: (idx % 3) / 3,
        y: Math.floor(idx / 3) / 5,
        w: 1 / 3,
        h: 1 / 5,
      }));
    case "trip-overlay": {
      const outerPadX = 0.011;
      const gapX = 0.014;
      const cellW = (1 - outerPadX * 2 - gapX * 2) / 3;
      const cellH = Math.min(0.42, (cellW * ratio) / (4 / 3));
      const y = 0.495 - cellH / 2;
      return [
        { x: 0, y: 0, w: 1, h: 1 },
        ...[0, 1, 2].map((i) => ({
          x: outerPadX + i * (cellW + gapX),
          y,
          w: cellW,
          h: cellH,
        })),
      ];
    }
    case "sonder-collage":
      return [
        { x: 0, y: 0, w: 0.49, h: 0.22 },
        { x: 0.46, y: 0, w: 0.54, h: 0.205 },
        { x: 0, y: 0.195, w: 0.6, h: 0.265 },
        { x: 0.58, y: 0.19, w: 0.42, h: 0.345 },
        { x: 0, y: 0.44, w: 0.6, h: 0.185 },
        { x: 0, y: 0.61, w: 0.51, h: 0.175 },
        { x: 0.48, y: 0.52, w: 0.52, h: 0.48 },
        { x: 0, y: 0.77, w: 0.54, h: 0.23 },
      ];
    case "folded-litho":
      return [{ x: 0, y: 0, w: 1, h: 1 }];
    case "weekly-reel": {
      const headerH = ratio <= 0.62 ? 0.322 : 0.355;
      const padX = 0.018;
      const gapX = 0.026;
      const thumbW = (1 - padX * 2 - gapX * 5) / 6;
      const thumbH = Math.min(headerH * 0.34, thumbW * ratio);
      const thumbY = headerH - thumbH - 0.02;
      const seam = 0.004;
      const heroH = (1 - headerH - seam) / 2;
      return [
        ...Array.from({ length: 6 }, (_, i) => ({
          x: padX + i * (thumbW + gapX),
          y: thumbY,
          w: thumbW,
          h: thumbH,
        })),
        { x: 0, y: headerH, w: 1, h: heroH },
        { x: 0, y: headerH + heroH + seam, w: 1, h: 1 - (headerH + heroH + seam) },
      ];
    }
    case "horizon-triptych": {
      const stripW = ratio <= 0.62 ? 0.64 : 0.585;
      const stripX = (1 - stripW) / 2;
      const stripH = Math.min(0.135, (stripW * ratio) / 3.45);
      const gapY = 0.014;
      const startY = ratio <= 0.62 ? 0.43 : 0.415;
      return [
        { x: 0, y: 0, w: 1, h: 1 },
        ...[0, 1, 2].map((i) => ({
          x: stripX,
          y: startY + i * (stripH + gapY),
          w: stripW,
          h: stripH,
        })),
      ];
    }
    case "twin-instant":
      return getTwinInstantCards(aspect).map((item) => item.photo);
    case "scrapbook-dump":
      return [
        { x: 0, y: 0, w: 1, h: 1 },
        ...getScrapbookCards(aspect).map((c) => c.photo),
      ];
    case "circle-dump": {
      const { startX, startY, stepX, stepY, diamX, diamY } = getCircleDumpGrid(aspect);
      const circleCount = photoCount === undefined ? 12 : photoCount <= 1 ? 6 : Math.min(31, photoCount - 1);
      const circles: TemplateSlotRect[] = CIRCLE_DUMP_CELLS.slice(0, circleCount).map(([row, col]) => ({
        x: startX + col * stepX + (stepX - diamX) / 2,
        y: startY + row * stepY + (stepY - diamY) / 2,
        w: diamX,
        h: diamY,
        radius: 0.5,
        shape: "circle",
      }));
      return [{ x: 0, y: 0, w: 1, h: 1 }, ...circles];
    }
    case "archive-365":
      return getArchive365Slots(aspect);
    case "taped-polaroid": {
      const card = getTapedPolaroidCard(aspect);
      return [{ x: 0, y: 0, w: 1, h: 1 }, card.photo];
    }
    case "vinyl-sleeve": {
      const sleeve = getVinylSleeveCard(aspect);
      const topH = sleeve.h * sleeve.splitFrac;
      return [
        { x: sleeve.x, y: sleeve.y, w: sleeve.w, h: topH },
        { x: sleeve.x, y: sleeve.y + topH, w: sleeve.w, h: sleeve.h - topH },
      ];
    }
    case "atelier-spine":
      return [getAtelierSpineRects(aspect).photo];
    case "bracket-study": {
      const topH = ratio <= 0.62 ? 0.275 : 0.295;
      const midW = ratio <= 0.62 ? 0.36 : 0.38;
      const midH = Math.min(0.11, (midW * ratio) / 2.75);
      return [
        { x: 0, y: 0, w: 1, h: topH },
        { x: (1 - midW) / 2, y: 0.51 - midH / 2, w: midW, h: midH },
      ];
    }
    case "lookbook-inset": {
      const { insetPhoto } = getLookbookInsetRects(aspect);
      return [{ x: 0, y: 0, w: 1, h: 1 }, insetPhoto];
    }
    case "studio-plate":
      return [getStudioPlateRects(aspect).photo];
    case "edition-grid": {
      const { w, h } = fitNormBox(0.74, ratio <= 0.62 ? 0.32 : 0.34, 1.85, ratio);
      return [{ x: (1 - w) / 2, y: ratio <= 0.62 ? 0.44 : 0.45, w, h }];
    }
    case "atelier-broadsheet":
      return [getAtelierBroadsheetRects(aspect).photo];
    case "monthly-calendar": {
      const { marginX, startY, cellW, cellH, gapX, gapY } = getMonthlyCalendarGrid(aspect);
      const parsed = parseCalendarRecapMonth(title || "October 2026");
      return MONTHLY_CALENDAR_CURATED_DAYS.map((day) => {
        const clampedDay = Math.min(day, parsed.daysInMonth);
        const offset = parsed.startCol + (clampedDay - 1);
        const col = offset % 7;
        const row = Math.min(5, Math.floor(offset / 7));
        return {
          x: marginX + col * (cellW + gapX),
          y: startY + row * (cellH + gapY),
          w: cellW,
          h: cellH,
          radius: 0.004,
        };
      });
    }
    case "year-in-film": {
      const marginX = 0.075;
      const gapX = 0.032;
      const cellW = (1 - marginX * 2 - gapX * 2) / 3;
      const startY = ratio <= 0.62 ? 0.165 : 0.155;
      const availH = ratio <= 0.62 ? 0.69 : 0.715;
      const rowStep = availH / 4;
      const cellH = Math.min(rowStep * 0.78, (cellW * ratio) / 1.15);
      return Array.from({ length: 12 }, (_, idx) => ({
        x: marginX + (idx % 3) * (cellW + gapX),
        y: startY + Math.floor(idx / 3) * rowStep,
        w: cellW,
        h: cellH,
      }));
    }
    case "boarding-pass": {
      const { heroPhoto, stubPhoto } = getBoardingPassRects(aspect);
      return [heroPhoto, stubPhoto];
    }
    case "receipt-diary":
      return getReceiptDiaryRects(aspect).photos;
    case "now-playing":
      return [getNowPlayingRects(aspect).cover];
    case "weekend-zine": {
      const isTall = ratio <= 0.62;
      const yTop = isTall ? 0.19 : 0.175;
      const scaleY = isTall ? 0.94 : 1;
      const mapY = (y: number, h: number) => ({ y: yTop + (y - 0.175) * scaleY, h: h * scaleY });
      return [
        { x: 0.082, ...mapY(0.195, 0.275), w: 0.41 },
        { x: 0.545, ...mapY(0.185, 0.24), w: 0.375 },
        { x: 0.082, ...mapY(0.498, 0.255), w: 0.32 },
        { x: 0.44, ...mapY(0.47, 0.25), w: 0.48 },
        { x: 0.445, ...mapY(0.75, 0.165), w: 0.455 },
      ];
    }
    case "gallery-exif": {
      const marginX = ratio >= 1.2 ? 0.12 : 0.085;
      const topY = ratio >= 1.2 ? 0.08 : 0.078;
      const w = 1 - marginX * 2;
      const h = ratio <= 0.62 ? 0.68 : ratio >= 1.2 ? 0.68 : 0.725;
      return [{ x: marginX, y: topY, w, h }];
    }
    case "film-proof-split": {
      const marginX = 0.075;
      const topY = ratio <= 0.62 ? 0.14 : 0.135;
      const w = 1 - marginX * 2;
      const h = ratio <= 0.62 ? 0.63 : 0.66;
      if ((photoCount ?? 1) >= 2) {
        const halfW = w / 2;
        return [
          { x: marginX, y: topY, w: halfW, h },
          { x: marginX + halfW, y: topY, w: halfW, h },
        ];
      }
      return [{ x: marginX, y: topY, w, h }];
    }
    case "airmail-postcard":
      return [getAirmailPostcardRects(aspect).photo];
    case "story-chapter":
      return getStoryChapterCards(aspect).map((c) => c.photo);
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

/**
 * Interactive normalized (0..1) text hitboxes for direct tap-on-text popup editing in Compose.
 * Typography-led templates carry minimal, 100% editable starter copy; clearing any field draws zero text.
 */
export function getComposedTextZones(
  layout: ComposeLayout,
  aspect: PosterAspect,
): TemplateTextZone[] {
  switch (layout) {
    case "polaroid-script": {
      const card = getInstantCardRect("polaroid-script", aspect);
      return [{
        id: "title",
        label: "Handwritten Note",
        placeholder: "Write a handwritten memory…",
        defaultText: "remembering this light…",
        maxLength: 48,
        x: card.x + card.w * 0.05,
        y: card.y + card.h * 0.79,
        w: card.w * 0.9,
        h: card.h * 0.18,
      }];
    }
    case "polaroid-aura": {
      const card = getInstantCardRect("polaroid-aura", aspect);
      return [
        {
          id: "subtitle",
          label: "Series Caption",
          placeholder: "e.g. FROM THE SERIES: QUIET LIGHT",
          defaultText: "FROM THE SERIES: QUIET LIGHT",
          maxLength: 44,
          x: card.x + card.w * 0.03,
          y: card.y + card.h * 0.8,
          w: card.w * 0.64,
          h: card.h * 0.1,
        },
        {
          id: "title",
          label: "Print Title",
          placeholder: "e.g. STILL",
          defaultText: "STILL",
          maxLength: 20,
          x: card.x + card.w * 0.56,
          y: card.y + card.h * 0.88,
          w: card.w * 0.41,
          h: card.h * 0.1,
        },
      ];
    }
    case "polaroid-stack":
      return [
        {
          id: "title",
          label: "Collection Label",
          placeholder: "e.g. Collection vol. 04",
          defaultText: "Collection vol. 04",
          maxLength: 36,
          x: 0.42,
          y: 0.135,
          w: 0.46,
          h: 0.08,
        },
        {
          id: "madeBy",
          label: "Credit Prefix",
          placeholder: "e.g. Made by",
          defaultText: "Made by",
          maxLength: 24,
          x: 0.66,
          y: 0.34,
          w: 0.22,
          h: 0.07,
        },
        {
          id: "subtitle",
          label: "Archive Brand",
          placeholder: "e.g. TROUVAILLE",
          defaultText: "TROUVAILLE",
          maxLength: 28,
          x: 0.64,
          y: 0.59,
          w: 0.24,
          h: 0.08,
        },
      ];
    case "instax-mini":
    case "polaroid-float": {
      const card = getInstantCardRect(layout, aspect);
      return [
        {
          id: "title",
          label: "Chin Title",
          placeholder: "Add a title",
          maxLength: 42,
          x: card.x + card.w * 0.06,
          y: card.y + card.h * 0.79,
          w: card.w * 0.88,
          h: card.h * 0.11,
        },
        {
          id: "subtitle",
          label: "Caption",
          placeholder: "Optional caption or date",
          maxLength: 46,
          x: card.x + card.w * 0.08,
          y: card.y + card.h * 0.9,
          w: card.w * 0.84,
          h: card.h * 0.08,
        },
      ];
    }
    case "cinephile":
      return [
        {
          id: "title",
          label: "Film Title",
          placeholder: "Enter film title",
          defaultText: "THE QUIET HOURS",
          maxLength: 36,
          x: 0.05,
          y: 0.61,
          w: 0.9,
          h: 0.135,
        },
        {
          id: "body",
          label: "Quote / Synopsis",
          placeholder: "Write a movie quote or caption…",
          defaultText: "An unhurried study of late afternoon light, drifting shadows, quiet streets, and timeless stillness preserved on 35mm film across a fading autumn season.",
          multiline: true,
          maxLength: 180,
          x: 0.05,
          y: 0.75,
          w: 0.9,
          h: 0.15,
        },
      ];
    case "cinema-rail":
      return [
        {
          id: "title",
          label: "Headline",
          placeholder: "Write headline",
          defaultText: "Capture Lasting\nMemories",
          multiline: true,
          maxLength: 48,
          x: 0.13,
          y: 0.62,
          w: 0.56,
          h: 0.14,
        },
        {
          id: "subtitle",
          label: "Bottom Caption",
          placeholder: "Optional date or location",
          maxLength: 44,
          x: 0.13,
          y: 0.86,
          w: 0.74,
          h: 0.09,
        },
      ];
    case "magazine-cover": {
      const headerFrac = getPosterRatio(aspect) <= 0.62 ? 0.215 : 0.255;
      const horizFrac = headerFrac * 0.66;
      return [
        {
          id: "issue",
          label: "Issue Number",
          placeholder: "e.g. 27",
          defaultText: "27",
          maxLength: 10,
          x: 0.02,
          y: 0.02,
          w: 0.27,
          h: headerFrac - 0.03,
        },
        {
          id: "masthead",
          label: "Masthead",
          placeholder: "e.g. ATELIER",
          defaultText: "ATELIER",
          maxLength: 18,
          x: 0.31,
          y: 0.02,
          w: 0.67,
          h: horizFrac - 0.02,
        },
        {
          id: "credits",
          label: "Issue Credits",
          placeholder: "Contributors or issue notes…",
          defaultText: "Clara Lindqvist — Tomas Novak — Hana Mori\n— Studio Monograph — Light Studies — Field Notes\nNocturne — Quiet Interiors — Medium Format",
          multiline: true,
          maxLength: 160,
          x: 0.31,
          y: horizFrac + 0.005,
          w: 0.67,
          h: headerFrac - horizFrac - 0.01,
        },
        {
          id: "title",
          label: "Feature Title",
          placeholder: "Cover story headline",
          defaultText: "THE QUIET SEASON",
          maxLength: 42,
          x: 0.08,
          y: 0.87,
          w: 0.84,
          h: 0.09,
        },
      ];
    }
    case "swatch-card": {
      const card = getSwatchCardRect(aspect);
      return [
        {
          id: "title",
          label: "Swatch Title",
          placeholder: "e.g. NOCTURNE",
          defaultText: "NOCTURNE",
          maxLength: 26,
          x: card.x + card.w * 0.05,
          y: card.y + card.h * 0.72,
          w: card.w * 0.9,
          h: card.h * 0.13,
        },
        {
          id: "subtitle",
          label: "Color Code / Note",
          placeholder: "Auto HEX if empty",
          maxLength: 32,
          x: card.x + card.w * 0.05,
          y: card.y + card.h * 0.85,
          w: card.w * 0.9,
          h: card.h * 0.12,
        },
        {
          id: "leftCredit",
          label: "Left Footer",
          placeholder: "Optional edition note",
          defaultText: "EDITION 2026",
          maxLength: 40,
          x: 0.06,
          y: 0.84,
          w: 0.42,
          h: 0.1,
        },
        {
          id: "rightCredit",
          label: "Right Footer",
          placeholder: "Optional archive credit",
          defaultText: "ANALOG ARCHIVE",
          maxLength: 40,
          x: 0.52,
          y: 0.84,
          w: 0.42,
          h: 0.1,
        },
      ];
    }
    case "specimen-card": {
      const card = getSpecimenCardRect(aspect);
      const bandY = card.y + card.h * 0.83;
      const bandH = card.h * 0.16;
      return [
        {
          id: "leftMeta",
          label: "Location & Date",
          placeholder: "e.g. KYOTO\n11 / 26",
          defaultText: "KYOTO\n11 / 26",
          multiline: true,
          maxLength: 36,
          x: card.x + card.w * 0.03,
          y: bandY,
          w: card.w * 0.3,
          h: bandH,
        },
        {
          id: "title",
          label: "Center Title",
          placeholder: "e.g. BLUE?",
          defaultText: "BLUE?",
          maxLength: 24,
          x: card.x + card.w * 0.33,
          y: bandY,
          w: card.w * 0.34,
          h: bandH,
        },
        {
          id: "rightMeta",
          label: "Author / Film",
          placeholder: "e.g. 35MM\nISO 400",
          defaultText: "35MM\nISO 400",
          multiline: true,
          maxLength: 36,
          x: card.x + card.w * 0.67,
          y: bandY,
          w: card.w * 0.3,
          h: bandH,
        },
      ];
    }
    case "spiral-journal":
      return [
        {
          id: "issue",
          label: "Entry Index",
          placeholder: "( 001 )",
          defaultText: "( 001 )",
          maxLength: 16,
          x: 0.05,
          y: 0.59,
          w: 0.3,
          h: 0.085,
        },
        {
          id: "title",
          label: "Page Header",
          placeholder: "ARCHIVAL FIELD\nJOURNAL",
          defaultText: "ARCHIVAL FIELD\nJOURNAL",
          multiline: true,
          maxLength: 44,
          x: 0.45,
          y: 0.59,
          w: 0.5,
          h: 0.11,
        },
        {
          id: "noteLeft",
          label: "Left Notes",
          placeholder: "Write field notes…",
          defaultText: "MORNING LIGHT\nCOASTAL FRAMES\n35MM ROLL 04\nSILVER GELATIN",
          multiline: true,
          maxLength: 140,
          x: 0.05,
          y: 0.79,
          w: 0.43,
          h: 0.18,
        },
        {
          id: "noteRight",
          label: "Right Notes",
          placeholder: "Write right-column notes…",
          defaultText: "=\nQUIET OBSERVATION AND\nANALOG COLOR THAT *HOLDS*\nLIGHT BEYOND THE MOMENT",
          multiline: true,
          maxLength: 140,
          x: 0.5,
          y: 0.79,
          w: 0.45,
          h: 0.18,
        },
      ];
    case "photo-dump": {
      const slots = getComposedSlotRects("photo-dump", aspect);
      const sideW = Math.max(0.14, slots[0].x - 0.03);
      return [
        {
          id: "tagLeft",
          label: "Left Tag",
          placeholder: "(photo dump)",
          defaultText: "(photo dump)",
          maxLength: 24,
          x: 0.02,
          y: 0.43,
          w: sideW,
          h: 0.14,
        },
        {
          id: "tagRight",
          label: "Right Tag",
          placeholder: "(from Dec.)",
          defaultText: "(from Dec.)",
          maxLength: 24,
          x: 1 - sideW - 0.02,
          y: 0.43,
          w: sideW,
          h: 0.14,
        },
      ];
    }
    case "staircase-4":
      return [
        {
          id: "subtitle",
          label: "Date Stamp",
          placeholder: "30.11.2026",
          defaultText: "30.11.2026",
          maxLength: 20,
          x: 0.62,
          y: 0.12,
          w: 0.32,
          h: 0.1,
        },
        {
          id: "title",
          label: "Exhibition Title",
          placeholder: "WINTER\nARCHIVE",
          defaultText: "WINTER\nARCHIVE",
          multiline: true,
          maxLength: 36,
          x: 0.05,
          y: 0.54,
          w: 0.28,
          h: 0.14,
        },
      ];
    case "poetry-frames":
      return [
        {
          id: "tagLeft",
          label: "Left Side Note",
          placeholder: "MY STORIES",
          defaultText: "MY STORIES",
          maxLength: 24,
          x: 0.01,
          y: 0.32,
          w: 0.18,
          h: 0.34,
        },
        {
          id: "tagRight",
          label: "Right Side Note",
          placeholder: "STILLNESS",
          defaultText: "STILLNESS",
          maxLength: 24,
          x: 0.81,
          y: 0.32,
          w: 0.18,
          h: 0.34,
        },
      ];
    case "mosaic-6":
      return [{
        id: "title",
        label: "Footer Colophon",
        placeholder: "2026  |  ARCHIVE",
        defaultText: "2026  |  ARCHIVE",
        maxLength: 40,
        x: 0.14,
        y: 0.83,
        w: 0.72,
        h: 0.11,
      }];
    case "binder-9":
      return [
        {
          id: "leftMeta",
          label: "Left Header",
          placeholder: "TROUVAILLE ARCHIVE\nIMAGE REGISTER\nVOL. III",
          defaultText: "TROUVAILLE ARCHIVE\nIMAGE REGISTER\nVOL. III",
          multiline: true,
          maxLength: 64,
          x: 0.11,
          y: 0.04,
          w: 0.25,
          h: 0.105,
        },
        {
          id: "title",
          label: "Center Header",
          placeholder: "STUDIO EDITION\n2026",
          defaultText: "STUDIO EDITION\n2026",
          multiline: true,
          maxLength: 40,
          x: 0.39,
          y: 0.04,
          w: 0.25,
          h: 0.105,
        },
        {
          id: "rightMeta",
          label: "Right Header",
          placeholder: "ARCHIVE  TR-03-026\nPAGE  01 / 01",
          defaultText: "ARCHIVE  TR-03-026\nPAGE  01 / 01",
          multiline: true,
          maxLength: 48,
          x: 0.67,
          y: 0.04,
          w: 0.25,
          h: 0.105,
        },
        {
          id: "notes",
          label: "Archival Notes",
          placeholder: "Selected frames from the studio roll.",
          defaultText: "Selected frames from the studio roll. Natural window light, uncropped.",
          multiline: true,
          maxLength: 110,
          x: 0.11,
          y: 0.855,
          w: 0.25,
          h: 0.12,
        },
        {
          id: "footerMeta",
          label: "Researcher & Date",
          placeholder: "T. A.\n18 / 11 / 26",
          defaultText: "T. A.\n18 / 11 / 26",
          multiline: true,
          maxLength: 44,
          x: 0.67,
          y: 0.855,
          w: 0.25,
          h: 0.12,
        },
      ];
    case "cinema": {
      const [slot] = getComposedSlotRects("cinema", aspect);
      if (aspect === "2.39:1") {
        return [{
          id: "title",
          label: "Title",
          placeholder: "Add a title",
          maxLength: 48,
          x: 0.1,
          y: 0.78,
          w: 0.8,
          h: 0.18,
        }];
      }
      return [
        {
          id: "title",
          label: "Title",
          placeholder: "Add a title",
          maxLength: 48,
          x: 0.08,
          y: Math.min(0.84, slot.y + slot.h + 0.015),
          w: 0.84,
          h: 0.09,
        },
        {
          id: "subtitle",
          label: "Caption",
          placeholder: "Optional caption or date",
          maxLength: 56,
          x: 0.08,
          y: Math.min(0.92, slot.y + slot.h + 0.1),
          w: 0.84,
          h: 0.07,
        },
      ];
    }
    case "monograph":
      return [{
        id: "title",
        label: "Vertical Poetry",
        placeholder: "Write two poetic lines…",
        defaultText: "Morning arrives like waking from a quiet dream, warm coffee\non the terrace, soft light in the breeze and unhurried hours",
        multiline: true,
        maxLength: 150,
        x: 0.04,
        y: 0.14,
        w: 0.28,
        h: 0.72,
      }];
    case "monolith": {
      const [slot] = getComposedSlotRects("monolith", aspect);
      return [
        {
          id: "topRow",
          label: "Top Perimeter Row",
          placeholder: "Nocturne | Prelude | Etude | Reverie",
          defaultText: "Nocturne | Prelude | Etude | Reverie",
          maxLength: 56,
          x: slot.x,
          y: 0.008,
          w: slot.w,
          h: Math.max(0.048, slot.y - 0.01),
        },
        {
          id: "title",
          label: "Exhibition Title",
          placeholder: "The Quiet Hour",
          defaultText: "The Quiet Hour",
          maxLength: 36,
          x: slot.x,
          y: Math.min(0.88, slot.y + slot.h + 0.01),
          w: slot.w * 0.48,
          h: 0.1,
        },
        {
          id: "leftNote",
          label: "Bottom-Left Credit",
          placeholder: "Curated  Trouvaille Atelier",
          defaultText: "Curated  Trouvaille Atelier",
          maxLength: 36,
          x: 0.005,
          y: slot.y + slot.h * 0.48,
          w: Math.max(0.075, slot.x - 0.005),
          h: slot.h * 0.52,
        },
        {
          id: "subtitle",
          label: "Top-Right Date & Time",
          placeholder: "2026. 11. 18. [WED] 8pm",
          defaultText: "2026. 11. 18. [WED] 8pm",
          maxLength: 36,
          x: Math.min(0.92, slot.x + slot.w),
          y: slot.y,
          w: Math.max(0.075, 1 - (slot.x + slot.w) - 0.005),
          h: slot.h * 0.48,
        },
        {
          id: "rightNote",
          label: "Bottom-Right Venue",
          placeholder: "Atelier Gallery Hall",
          defaultText: "Atelier Gallery Hall",
          maxLength: 36,
          x: Math.min(0.92, slot.x + slot.w),
          y: slot.y + slot.h * 0.5,
          w: Math.max(0.075, 1 - (slot.x + slot.w) - 0.005),
          h: slot.h * 0.5,
        },
        {
          id: "colophon",
          label: "Footer Details",
          placeholder: "Date | Admission | Inquiries",
          defaultText: "2026. 11. 18\nWednesday\n8:00 PM\nAtelier Gallery Hall | ADMISSION\nGeneral   20\nPreview   15\nArchive   10 | INQUIRIES\nstudio.archive\nEdition No. 04",
          multiline: true,
          maxLength: 200,
          x: slot.x + slot.w * 0.49,
          y: Math.min(0.84, slot.y + slot.h + 0.01),
          w: slot.w * 0.51,
          h: Math.max(0.12, 1 - (slot.y + slot.h) - 0.03),
        },
      ];
    }
    case "contact-sheet":
      return [
        {
          id: "title",
          label: "Sheet Title",
          placeholder: "Add a title",
          maxLength: 36,
          x: 0.06,
          y: 0.02,
          w: 0.52,
          h: 0.08,
        },
        {
          id: "subtitle",
          label: "Stock / Date",
          placeholder: "Optional label",
          maxLength: 32,
          x: 0.58,
          y: 0.02,
          w: 0.36,
          h: 0.08,
        },
      ];
    case "chroniques":
      return [
        {
          id: "title",
          label: "Title",
          placeholder: "Add a title",
          maxLength: 48,
          x: 0.12,
          y: 0.77,
          w: 0.76,
          h: 0.09,
        },
        {
          id: "subtitle",
          label: "Caption",
          placeholder: "Optional caption or edition",
          maxLength: 56,
          x: 0.12,
          y: 0.86,
          w: 0.76,
          h: 0.08,
        },
      ];
    case "film-diary": {
      const card = getFilmDiaryCardRect(aspect);
      return [
        {
          id: "headerMeta",
          label: "Top Header",
          placeholder: "FROM THE ARCHIVE",
          defaultText: "FROM THE ARCHIVE\nSELECTED FRAMES THIS YEAR",
          multiline: true,
          maxLength: 64,
          x: 0.15,
          y: 0.055,
          w: 0.7,
          h: 0.085,
        },
        {
          id: "title",
          label: "Diary Title",
          placeholder: "a film diary",
          defaultText: "a film diary",
          maxLength: 32,
          x: 0.22,
          y: Math.max(0.18, card.y - 0.105),
          w: 0.56,
          h: 0.085,
        },
        {
          id: "subtitle",
          label: "Side Tag",
          placeholder: "Quiet Afternoon",
          defaultText: "Quiet Afternoon",
          maxLength: 28,
          x: 0.06,
          y: card.y + card.h * 0.42,
          w: 0.34,
          h: 0.08,
        },
        {
          id: "footer",
          label: "Bottom Note",
          placeholder: "the quiet light of autumn",
          defaultText: "the quiet light of autumn",
          maxLength: 48,
          x: 0.16,
          y: Math.min(0.84, card.y + card.h + 0.03),
          w: 0.68,
          h: 0.09,
        },
      ];
    }
    case "polaroid-pinboard": {
      const cards = getPinboardCardRects(aspect);
      const c2 = cards[2];
      const c3 = cards[3];
      return [
        {
          id: "title",
          label: "Card Note",
          placeholder: "GOLDEN HOUR",
          defaultText: "GOLDEN HOUR",
          maxLength: 24,
          x: Math.max(0.02, c2.x),
          y: Math.min(0.92, c2.y + c2.h * 0.77),
          w: c2.w,
          h: Math.min(0.08, c2.h * 0.22),
        },
        {
          id: "subtitle",
          label: "Date Stamp",
          placeholder: "30.11.2026",
          defaultText: "30.11.2026",
          maxLength: 24,
          x: Math.max(0.02, c3.x),
          y: Math.min(0.92, c3.y + c3.h * 0.77),
          w: c3.w,
          h: Math.min(0.08, c3.h * 0.22),
        },
      ];
    }
    case "film-top-sprocket":
      return [{
        id: "title",
        label: "Film Edge Code",
        placeholder: "e.g. 400TX  ·  FRAME 24",
        defaultText: "400TX  ·  FRAME 24",
        maxLength: 36,
        x: 0.06,
        y: 0.095,
        w: 0.88,
        h: 0.07,
      }];
    case "cinema-poster":
      return [
        {
          id: "kicker",
          label: "Top Eyebrow",
          placeholder: "AN ORIGINAL PHOTO SERIES",
          defaultText: "AN ORIGINAL PHOTO SERIES",
          maxLength: 38,
          x: 0.14,
          y: 0.06,
          w: 0.72,
          h: 0.065,
        },
        {
          id: "title",
          label: "Poster Title",
          placeholder: "SOLSTICE",
          defaultText: "SOLSTICE",
          maxLength: 26,
          x: 0.08,
          y: 0.125,
          w: 0.84,
          h: 0.11,
        },
        {
          id: "subtitle",
          label: "Tagline",
          placeholder: "LIGHT AFTER MIDNIGHT",
          defaultText: "LIGHT AFTER MIDNIGHT",
          maxLength: 42,
          x: 0.12,
          y: 0.235,
          w: 0.76,
          h: 0.06,
        },
        {
          id: "credits",
          label: "Billing Credits",
          placeholder: "Credits or synopsis…",
          defaultText: "A VISUAL STUDY OF LATE AFTERNOON STILLNESS\nSHOT ON 35MM ANALOG EMULSION",
          multiline: true,
          maxLength: 140,
          x: 0.12,
          y: 0.295,
          w: 0.76,
          h: 0.1,
        },
        {
          id: "releaseDate",
          label: "Release Date / Footer",
          placeholder: "30  11  2026",
          defaultText: "30  11  2026",
          maxLength: 28,
          x: 0.16,
          y: 0.84,
          w: 0.68,
          h: 0.1,
        },
      ];
    case "cinema-review":
      return [
        {
          id: "eyebrow",
          label: "Top Eyebrow",
          placeholder: "STILLNESS ON 35MM",
          defaultText: "STILLNESS ON 35MM",
          maxLength: 36,
          x: 0.2,
          y: 0.025,
          w: 0.6,
          h: 0.055,
        },
        {
          id: "title",
          label: "Film Title",
          placeholder: "QUIET HOURS",
          defaultText: "QUIET HOURS",
          maxLength: 30,
          x: 0.05,
          y: 0.115,
          w: 0.56,
          h: 0.07,
        },
        {
          id: "subtitle",
          label: "Roll & Year",
          placeholder: "ROLL 04  |  2026",
          defaultText: "ROLL 04  |  2026",
          maxLength: 36,
          x: 0.05,
          y: 0.185,
          w: 0.56,
          h: 0.045,
        },
        {
          id: "body",
          label: "Review / Notes",
          placeholder: "Write your study notes…",
          defaultText: "Quiet not because it lacks detail, but because it holds light gently. Every frame slows the afternoon down until only color and stillness remain.",
          multiline: true,
          maxLength: 210,
          x: 0.05,
          y: 0.285,
          w: 0.56,
          h: 0.155,
        },
        {
          id: "footer",
          label: "Bottom Credit",
          placeholder: "AN ANALOG FRAME STUDY",
          defaultText: "AN ANALOG FRAME STUDY",
          maxLength: 36,
          x: 0.2,
          y: 0.915,
          w: 0.6,
          h: 0.06,
        },
      ];
    case "cinema-cutout":
      return [
        {
          id: "title",
          label: "Top Caption",
          placeholder: "Optional top caption",
          maxLength: 36,
          x: 0.16,
          y: 0.04,
          w: 0.68,
          h: 0.08,
        },
        {
          id: "subtitle",
          label: "Bottom Caption",
          placeholder: "Optional bottom caption",
          maxLength: 36,
          x: 0.16,
          y: 0.88,
          w: 0.68,
          h: 0.08,
        },
      ];
    case "editorial-letter":
      return [
        {
          id: "subtitle",
          label: "Top Eyebrow",
          placeholder: "in the eyes of",
          defaultText: "in the eyes of",
          maxLength: 32,
          x: 0.2,
          y: 0.14,
          w: 0.6,
          h: 0.075,
        },
        {
          id: "line1",
          label: "First Row Word",
          placeholder: "The",
          defaultText: "The",
          maxLength: 18,
          x: 0.05,
          y: 0.26,
          w: 0.17,
          h: 0.13,
        },
        {
          id: "line2",
          label: "Second Row Word",
          placeholder: "best",
          defaultText: "best",
          maxLength: 18,
          x: 0.05,
          y: 0.455,
          w: 0.19,
          h: 0.13,
        },
        {
          id: "title",
          label: "Bottom Phrase",
          placeholder: "of (november)",
          defaultText: "of (november)",
          maxLength: 30,
          x: 0.47,
          y: 0.65,
          w: 0.48,
          h: 0.14,
        },
      ];
    case "editorial-poster":
      return [
        {
          id: "topTags",
          label: "Top 3 Keywords",
          placeholder: "Light. | Direction. | Stillness.",
          defaultText: "Light. | Direction. | Stillness.",
          maxLength: 54,
          x: 0.06,
          y: 0.185,
          w: 0.88,
          h: 0.075,
        },
        {
          id: "title",
          label: "Main Statement",
          placeholder: "No spoilers.\nJust light.",
          defaultText: "No spoilers.\nJust light.",
          multiline: true,
          maxLength: 48,
          x: 0.08,
          y: 0.65,
          w: 0.56,
          h: 0.17,
        },
        {
          id: "subtitle",
          label: "Bottom-Left Label",
          placeholder: "TEN FRAMES ON CULTURE",
          defaultText: "TEN FRAMES ON CULTURE",
          maxLength: 38,
          x: 0.08,
          y: 0.85,
          w: 0.44,
          h: 0.09,
        },
        {
          id: "colophon",
          label: "Right Colophon",
          placeholder: "ATELIER\nFraming stillness tells what words leave unsaid.",
          defaultText: "ATELIER\nFraming stillness is also a way of telling what words leave unsaid.",
          multiline: true,
          maxLength: 110,
          x: 0.54,
          y: 0.76,
          w: 0.38,
          h: 0.18,
        },
      ];
    case "editorial-scribble":
      return [
        {
          id: "noteTop",
          label: "Top Handwritten Note",
          placeholder: "Write a top margin note…",
          defaultText: "hold onto this light\nbefore the afternoon fades\nand turns into memory",
          multiline: true,
          maxLength: 110,
          x: 0.12,
          y: 0.09,
          w: 0.56,
          h: 0.18,
        },
        {
          id: "noteBottom",
          label: "Bottom Handwritten Note",
          placeholder: "Write a bottom margin note…",
          defaultText: "stay a little longer,\nquiet days pass too fast",
          multiline: true,
          maxLength: 110,
          x: 0.42,
          y: 0.72,
          w: 0.5,
          h: 0.17,
        },
        {
          id: "subtitle",
          label: "Bottom Credit",
          placeholder: "archive 2026",
          defaultText: "archive 2026",
          maxLength: 32,
          x: 0.26,
          y: 0.9,
          w: 0.48,
          h: 0.075,
        },
      ];
    case "editorial-scale": {
      const [slot] = getComposedSlotRects("editorial-scale", aspect);
      return [
        {
          id: "title",
          label: "Top Header",
          placeholder: "LIGHT METER · 01",
          defaultText: "LIGHT METER · 01",
          maxLength: 32,
          x: 0.2,
          y: 0.015,
          w: 0.6,
          h: Math.max(0.065, slot.y - 0.02),
        },
        {
          id: "subtitle",
          label: "Center Overlay Note",
          placeholder: "LIGHT METER · 01",
          defaultText: "LIGHT METER · 01",
          maxLength: 32,
          x: 0.22,
          y: slot.y + slot.h * 0.41,
          w: 0.56,
          h: Math.min(0.18, slot.h * 0.18),
        },
      ];
    }
    case "diptych-notes": {
      const slots = getComposedSlotRects("diptych-notes", aspect);
      return [
        {
          id: "title",
          label: "Top Caption",
          placeholder: "Every moment matters",
          defaultText: "Every moment matters",
          maxLength: 48,
          x: 0.14,
          y: Math.max(0.03, slots[0].y - 0.09),
          w: 0.78,
          h: 0.08,
        },
        {
          id: "tag1",
          label: "Top Frame Index",
          placeholder: "(1)",
          defaultText: "(1)",
          maxLength: 12,
          x: 0.02,
          y: slots[0].y + slots[0].h * 0.28,
          w: 0.125,
          h: 0.12,
        },
        {
          id: "tag2",
          label: "Bottom Frame Index",
          placeholder: "(2)",
          defaultText: "(2)",
          maxLength: 12,
          x: 0.02,
          y: slots[1].y + slots[1].h * 0.28,
          w: 0.125,
          h: 0.12,
        },
        {
          id: "subtitle",
          label: "Bottom Caption",
          placeholder: "Quiet afternoon light",
          defaultText: "Quiet afternoon light",
          maxLength: 48,
          x: 0.14,
          y: Math.min(0.9, slots[1].y + slots[1].h + 0.012),
          w: 0.78,
          h: 0.085,
        },
      ];
    }
    case "quad-strip": {
      const slots = getComposedSlotRects("quad-strip", aspect);
      return [{
        id: "title",
        label: "Strip Note",
        placeholder: "frames from my camera.",
        defaultText: "frames from my camera.",
        maxLength: 48,
        x: 0.07,
        y: Math.min(0.86, slots[0].y + slots[0].h + 0.025),
        w: 0.65,
        h: 0.12,
      }];
    }
    case "calendar-recap": {
      const slots = getComposedSlotRects("calendar-recap", aspect);
      const gridTop = slots[0].y;
      const stepY = slots[0].h;
      const gridBottom = gridTop + stepY * 5;
      return [
        {
          id: "title",
          label: "Month Header",
          placeholder: "monthly recap",
          defaultText: "monthly recap",
          maxLength: 32,
          x: 0.16,
          y: Math.max(0.06, gridTop - stepY * 1.45 - 0.04),
          w: 0.68,
          h: 0.08,
        },
        {
          id: "subtitle",
          label: "Bottom Reflection",
          placeholder: "Even on the busiest days this month,\nthese quiet moments made it worth keeping.",
          defaultText: "Even on the busiest days this month,\nthese quiet moments made it worth keeping.",
          multiline: true,
          maxLength: 110,
          x: 0.11,
          y: Math.min(0.86, Math.max(gridBottom + 0.055, 0.835)),
          w: 0.78,
          h: 0.115,
        },
      ];
    }
    case "cinema-reel": {
      const slots = getComposedSlotRects("cinema-reel", aspect);
      const s2 = slots[2];
      return [
        {
          id: "title",
          label: "Film Title",
          placeholder: "Quiet Lives",
          defaultText: "Quiet Lives",
          maxLength: 32,
          x: s2.x + 0.02,
          y: s2.y + s2.h * 0.26,
          w: s2.w * 0.74,
          h: s2.h * 0.38,
        },
        {
          id: "subtitle",
          label: "Edge Credit",
          placeholder: "ARCHIVE SERIES | SHOT ON 16MM",
          defaultText: "ARCHIVE SERIES | SHOT ON 16MM",
          maxLength: 42,
          x: 0.04,
          y: 0.61,
          w: 0.12,
          h: 0.35,
        },
      ];
    }
    case "darkroom-strip":
      return [
        {
          id: "title",
          label: "Film Edge Code",
          placeholder: "TROUVAILLE 400-2TMY",
          defaultText: "TROUVAILLE 400-2TMY",
          maxLength: 28,
          x: 0.005,
          y: 0.06,
          w: 0.068,
          h: 0.88,
        },
        {
          id: "subtitle",
          label: "Start Frame No.",
          placeholder: "28",
          defaultText: "28",
          maxLength: 6,
          x: 0.688,
          y: 0.12,
          w: 0.064,
          h: 0.76,
        },
      ];
    case "negative-roll": {
      const [s0] = getComposedSlotRects("negative-roll", aspect);
      return [
        {
          id: "title",
          label: "Film Stock Code",
          placeholder: "TROUVAILLE 5063 TX",
          defaultText: "TROUVAILLE 5063 TX",
          maxLength: 28,
          x: 0.16,
          y: Math.max(0.04, s0.y - 0.105),
          w: 0.68,
          h: 0.095,
        },
        {
          id: "subtitle",
          label: "Bottom Caption",
          placeholder: "Optional archival note",
          maxLength: 48,
          x: 0.14,
          y: Math.min(0.84, s0.y + s0.h + 0.11),
          w: 0.72,
          h: 0.09,
        },
      ];
    }
    case "amber-120": {
      const slots = getComposedSlotRects("amber-120", aspect);
      const s0 = slots[0];
      const s1 = slots[1];
      return [
        {
          id: "title",
          label: "Rebate Code",
          placeholder: "STILL 4527",
          defaultText: "STILL 4527",
          maxLength: 24,
          x: 0.22,
          y: s0.y + s0.h,
          w: 0.56,
          h: Math.max(0.044, s1.y - (s0.y + s0.h)),
        },
        {
          id: "subtitle",
          label: "Film Speed",
          placeholder: "400",
          defaultText: "400",
          maxLength: 10,
          x: 0.52,
          y: 0.004,
          w: 0.3,
          h: Math.max(0.036, s0.y - 0.004),
        },
      ];
    }
    case "film-roll-4": {
      const slots = getComposedSlotRects("film-roll-4", aspect);
      const gapY = slots[0].y + slots[0].h;
      const gapH = Math.max(0.04, slots[2].y - gapY);
      return [
        {
          id: "title",
          label: "Roll Edge Code",
          placeholder: "FILM FL02",
          defaultText: "FILM FL02",
          maxLength: 22,
          x: 0.24,
          y: gapY,
          w: 0.52,
          h: gapH,
        },
        {
          id: "subtitle",
          label: "Frame Start",
          placeholder: "22",
          defaultText: "22",
          maxLength: 8,
          x: 0.14,
          y: 0.002,
          w: 0.34,
          h: Math.max(0.022, slots[0].y - 0.002),
        },
      ];
    }
    case "cinema-triptych":
      return [
        {
          id: "title",
          label: "Panel 1 Headline",
          placeholder: "WHERE\nARE\nWE\nHEADED?",
          defaultText: "WHERE\nARE\nWE\nHEADED?",
          multiline: true,
          maxLength: 48,
          x: 0.04,
          y: 0.13,
          w: 0.44,
          h: 0.19,
        },
        {
          id: "credits",
          label: "Billing Credits",
          placeholder: "Billing block lines…",
          defaultText: "A QUIET STUDY IN SHADOW AND LIGHT\nPHOTOGRAPHY BY TROUVAILLE ATELIER\nCAPTURED ON 35MM ANALOG FILM\nARCHIVE EDITION  ·  NOCTURNE SERIES",
          multiline: true,
          maxLength: 160,
          x: 0.24,
          y: 0.22,
          w: 0.36,
          h: 0.09,
        },
        {
          id: "quote",
          label: "Panel 2 Quote",
          placeholder: "Write a poetic film quote…",
          defaultText: "* WHATEVER YOU CHOOSE TO DO WITH FULL PASSION\nAND WORK QUIETLY TOWARD EACH DAY,\nSTAY PRESENT THROUGH THE NOISE AND SHADOWS\nAND TRUST THE LIGHT YOU FOLLOW.",
          multiline: true,
          maxLength: 200,
          x: 0.4,
          y: 0.5,
          w: 0.56,
          h: 0.095,
        },
        {
          id: "timecode",
          label: "Timecode Label",
          placeholder: '040" — QUIET STILLNESS',
          defaultText: '040" — QUIET STILLNESS',
          maxLength: 36,
          x: 0.52,
          y: 0.595,
          w: 0.44,
          h: 0.06,
        },
        {
          id: "subtitle",
          label: "Panel 3 Headline",
          placeholder: "DESIGNED\nTO BE\nAUTHENTIC",
          defaultText: "DESIGNED\nTO BE\nAUTHENTIC",
          multiline: true,
          maxLength: 44,
          x: 0.06,
          y: 0.71,
          w: 0.38,
          h: 0.11,
        },
        {
          id: "body",
          label: "Panel 3 Editorial Note",
          placeholder: "Write two quiet italic notes…",
          defaultText: "Our aim was to hold the stillness of evening light in a single frame. Quiet rooms, slow hours, and honest shadows kept without haste.\n\nEvery exposure preserves a passing moment before night settles in, simple and unhurried.",
          multiline: true,
          maxLength: 260,
          x: 0.06,
          y: 0.82,
          w: 0.44,
          h: 0.14,
        },
      ];
    case "editorial-essay":
      return [
        {
          id: "title",
          label: "Top Quote",
          placeholder: "Write a top photo reflection…",
          defaultText: "\"Some afternoons linger long after\nthe light fades from the doorway.\"\n\n— Chapter I",
          multiline: true,
          maxLength: 180,
          x: 0.14,
          y: 0.08,
          w: 0.72,
          h: 0.18,
        },
        {
          id: "middleQuote",
          label: "Essay Paragraph",
          placeholder: "Write the middle band essay note…",
          defaultText: "\"In the end, it was the quiet ordinary hours that stayed—morning sun across the floor, unhurried silence, and the gentle weight of remembering.\"\n\n— Field Note",
          multiline: true,
          maxLength: 260,
          x: 0.09,
          y: 0.365,
          w: 0.38,
          h: 0.27,
        },
        {
          id: "subtitle",
          label: "Bottom Quote",
          placeholder: "Write a closing reflection…",
          defaultText: "\"So many quiet hours woven into\nthe light through an open window.\nI only wish we had stayed longer.\"\n\n— Epilogue",
          multiline: true,
          maxLength: 220,
          x: 0.44,
          y: 0.705,
          w: 0.49,
          h: 0.225,
        },
      ];
    case "layered-note": {
      const [, inset] = getComposedSlotRects("layered-note", aspect);
      const rightX = inset.x + inset.w + 0.008;
      const rightW = Math.max(0.35, 1 - rightX - 0.025);
      return [
        {
          id: "subtitle",
          label: "Index Number",
          placeholder: "(05)",
          defaultText: "(05)",
          maxLength: 16,
          x: rightX,
          y: Math.max(0.02, inset.y - 0.005),
          w: Math.min(0.22, rightW),
          h: 0.07,
        },
        {
          id: "title",
          label: "Poetic Quote",
          placeholder: "Write a quiet three-line reflection…",
          defaultText: "all those days that came and\nwent, little did i know that they\nwere life",
          multiline: true,
          maxLength: 120,
          x: rightX,
          y: Math.max(0.5, inset.y + inset.h - 0.165),
          w: rightW,
          h: 0.175,
        },
      ];
    }
    case "lookbook-3": {
      const slots = getComposedSlotRects("lookbook-3", aspect);
      return [
        {
          id: "title",
          label: "Lookbook Title",
          placeholder: "atelier",
          defaultText: "atelier",
          maxLength: 28,
          x: 0.2,
          y: Math.max(0.02, slots[0].y * 0.34),
          w: 0.6,
          h: 0.055,
        },
        {
          id: "tag1",
          label: "Frame 01 Keyword",
          placeholder: "/lush",
          defaultText: "/lush",
          maxLength: 22,
          x: slots[0].x,
          y: slots[0].y + slots[0].h + 0.002,
          w: slots[0].w,
          h: 0.034,
        },
        {
          id: "tag2",
          label: "Frame 02 Keyword",
          placeholder: "/glow",
          defaultText: "/glow",
          maxLength: 22,
          x: slots[1].x,
          y: slots[1].y + slots[1].h + 0.002,
          w: slots[1].w,
          h: 0.034,
        },
        {
          id: "tag3",
          label: "Frame 03 Keyword",
          placeholder: "/muse",
          defaultText: "/muse",
          maxLength: 22,
          x: slots[2].x,
          y: slots[2].y + slots[2].h + 0.002,
          w: slots[2].w,
          h: 0.034,
        },
        {
          id: "subtitle",
          label: "Footer (3 columns)",
          placeholder: "summer | 26 | new",
          defaultText: "summer | 26 | new",
          maxLength: 42,
          x: 0.08,
          y: 0.92,
          w: 0.84,
          h: 0.06,
        },
      ];
    }
    case "carousel-3": {
      const [, center] = getComposedSlotRects("carousel-3", aspect);
      return [
        {
          id: "header",
          label: "Top Header",
          placeholder: "(00) | TROUVAILLE | (2026)",
          defaultText: "(00) | TROUVAILLE | (2026)",
          maxLength: 48,
          x: 0.04,
          y: 0.025,
          w: 0.92,
          h: 0.06,
        },
        {
          id: "title",
          label: "Caption Lead",
          placeholder: "INSPO —",
          defaultText: "INSPO —",
          maxLength: 32,
          x: center.x,
          y: Math.min(0.89, center.y + center.h + 0.012),
          w: center.w,
          h: 0.035,
        },
        {
          id: "subtitle",
          label: "Justified Caption",
          placeholder: "CHRONIQUES DE L'ÉTÉ [026]",
          defaultText: "CHRONIQUES DE L'ÉTÉ [026]",
          maxLength: 48,
          x: center.x,
          y: Math.min(0.93, center.y + center.h + 0.047),
          w: center.w,
          h: 0.042,
        },
      ];
    }
    case "magazine-spread": {
      const [s0, s1] = getMagazineSpreadRects(aspect);
      const colX = s0.x + s0.w * 0.844;
      const colW = s0.w * 0.146;
      return [
        {
          id: "title",
          label: "Top Timestamp",
          placeholder: "4:35 PM",
          defaultText: "4:35 PM",
          maxLength: 16,
          x: colX,
          y: s0.y + s0.h * 0.02,
          w: colW,
          h: s0.h * 0.18,
        },
        {
          id: "body1",
          label: "Top Editorial Note",
          placeholder: "Short editorial paragraph…",
          defaultText: "Along the coast, light is never simply observed—it shifts by the minute, quietly reshaping stone, shadow, and sea.",
          multiline: true,
          maxLength: 160,
          x: colX,
          y: s0.y + s0.h * 0.34,
          w: colW,
          h: s0.h * 0.38,
        },
        {
          id: "subtitle",
          label: "Bottom Timestamp",
          placeholder: "5:11 PM",
          defaultText: "5:11 PM",
          maxLength: 16,
          x: colX,
          y: s1.y + s1.h * 0.02,
          w: colW,
          h: s1.h * 0.18,
        },
        {
          id: "body2",
          label: "Bottom Editorial Note",
          placeholder: "Short editorial paragraph…",
          defaultText: "Half an hour later the clouds lift, revealing cobalt sky and crisp afternoon contrast across the same quiet lane.",
          multiline: true,
          maxLength: 160,
          x: colX,
          y: s1.y + s1.h * 0.34,
          w: colW,
          h: s1.h * 0.38,
        },
        {
          id: "credit",
          label: "Margin Credit",
          placeholder: "Field Study | Archive 2026",
          defaultText: "Field Study | Archive 2026",
          maxLength: 42,
          x: colX,
          y: s1.y + s1.h * 0.76,
          w: colW,
          h: s1.h * 0.21,
        },
      ];
    }
    case "knockout-poster": {
      const ratio = getPosterRatio(aspect);
      const mX = ratio <= 0.62 ? 0.088 : 0.102;
      const mY = ratio <= 0.62 ? 0.085 : 0.074;
      const matW = 1 - mX * 2;
      const matH = 1 - mY * 2;
      return [
        {
          id: "studio",
          label: "Studio Label",
          placeholder: "Atelier\nStudio",
          defaultText: "Atelier\nStudio",
          multiline: true,
          maxLength: 32,
          x: mX + matW * 0.025,
          y: mY + matH * 0.015,
          w: matW * 0.34,
          h: matH * 0.11,
        },
        {
          id: "tagline",
          label: "Top Tagline",
          placeholder: "Keep it quiet.\nMeasured frames?\nAlways in focus.",
          defaultText: "Keep it quiet.\nMeasured frames?\nAlways in focus.",
          multiline: true,
          maxLength: 96,
          x: mX + matW * 0.44,
          y: mY + matH * 0.025,
          w: matW * 0.53,
          h: matH * 0.12,
        },
        {
          id: "title",
          label: "Knockout Headline",
          placeholder: "Alignment",
          defaultText: "Alignment",
          maxLength: 22,
          x: mX + matW * 0.02,
          y: mY + matH * 0.175,
          w: matW * 0.96,
          h: matH * 0.14,
        },
        {
          id: "subtitle",
          label: "Footer Note",
          placeholder: "What Atelier Believes",
          defaultText: "What Atelier Believes",
          maxLength: 42,
          x: mX + matW * 0.36,
          y: mY + matH * 0.945,
          w: matW * 0.61,
          h: matH * 0.05,
        },
      ];
    }
    case "moodboard-4":
      return [
        {
          id: "title",
          label: "Editorial Quote",
          placeholder: "Write a quiet quote…",
          defaultText: "“Wait for the afternoon light to\nsoften the room; that is when\neverything worth keeping appears.”",
          multiline: true,
          maxLength: 140,
          x: 0.35,
          y: 0.04,
          w: 0.63,
          h: 0.26,
        },
        {
          id: "note",
          label: "Handwritten Note",
          placeholder: "Write a handwritten note…",
          defaultText: "keep the quiet mornings,\nthe warm cup by the window,\nand every soft light\nthat stayed a little longer.",
          multiline: true,
          maxLength: 140,
          x: 0.02,
          y: 0.35,
          w: 0.29,
          h: 0.27,
        },
      ];
    case "masonry-9":
    case "grid-15":
      return [{
        id: "title",
        label: "Optional Caption",
        placeholder: "Add a subtle caption",
        maxLength: 42,
        x: 0.14,
        y: 0.88,
        w: 0.72,
        h: 0.085,
      }];
    case "trip-overlay":
      return [{
        id: "title",
        label: "Optional Caption",
        placeholder: "Add a location or note",
        maxLength: 42,
        x: 0.14,
        y: 0.84,
        w: 0.72,
        h: 0.11,
      }];
    case "sonder-collage": {
      const card = getSonderCardRect(aspect);
      return [
        {
          id: "title",
          label: "Word",
          placeholder: "sonder",
          defaultText: "sonder",
          maxLength: 24,
          x: card.x + card.w * 0.08,
          y: card.y + card.h * 0.34,
          w: card.w * 0.84,
          h: card.h * 0.13,
        },
        {
          id: "phonetic",
          label: "Pronunciation",
          placeholder: "[son-der] noun",
          defaultText: "[son-der] noun",
          maxLength: 32,
          x: card.x + card.w * 0.08,
          y: card.y + card.h * 0.47,
          w: card.w * 0.84,
          h: card.h * 0.07,
        },
        {
          id: "body",
          label: "Definition",
          placeholder: "Write a poetic definition…",
          defaultText: "the profound realization that every person you encounter is living a life as vivid and complex as your own; a humbling reminder of the interconnectedness of all beings.",
          multiline: true,
          maxLength: 210,
          x: card.x + card.w * 0.08,
          y: card.y + card.h * 0.55,
          w: card.w * 0.84,
          h: card.h * 0.28,
        },
        {
          id: "subtitle",
          label: "See Also",
          placeholder: "see also: empathy, stillness, light",
          defaultText: "see also: empathy, stillness, light",
          maxLength: 60,
          x: card.x + card.w * 0.08,
          y: card.y + card.h * 0.84,
          w: card.w * 0.84,
          h: card.h * 0.12,
        },
      ];
    }
    case "folded-litho":
      return [
        {
          id: "title",
          label: "Signature Title",
          placeholder: "Maren\nSorel",
          defaultText: "Maren\nSorel",
          multiline: true,
          maxLength: 36,
          x: 0.22,
          y: 0.45,
          w: 0.56,
          h: 0.16,
        },
        {
          id: "kicker",
          label: "Crimson Kicker",
          placeholder: "ARCHIVE EDITION\nMAREN SOREL",
          defaultText: "ARCHIVE EDITION\nMAREN SOREL",
          multiline: true,
          maxLength: 56,
          x: 0.03,
          y: 0.74,
          w: 0.46,
          h: 0.095,
        },
        {
          id: "subhead",
          label: "Serif Subhead",
          placeholder: "COASTAL STUDIES",
          defaultText: "COASTAL STUDIES",
          maxLength: 36,
          x: 0.03,
          y: 0.855,
          w: 0.48,
          h: 0.045,
        },
        {
          id: "subtitle",
          label: "Left Description",
          placeholder: "LITHOGRAPHS AND\nSILVER PRINTS",
          defaultText: "LITHOGRAPHS AND\nSILVER PRINTS",
          multiline: true,
          maxLength: 64,
          x: 0.03,
          y: 0.905,
          w: 0.48,
          h: 0.075,
        },
        {
          id: "credits",
          label: "Right Credits",
          placeholder: "EDITION 04\n+MONOGRAPH\nFIELD ARCHIVE",
          defaultText: "EDITION 04\n+MONOGRAPH\nFIELD ARCHIVE",
          multiline: true,
          maxLength: 72,
          x: 0.56,
          y: 0.89,
          w: 0.41,
          h: 0.09,
        },
      ];
    case "weekly-reel":
      return [
        {
          id: "days",
          label: "Day Labels (6, | separated)",
          placeholder: "thursday | wednesday | saturday | monday | tuesday | sunday",
          defaultText: "thursday | wednesday | saturday | monday | tuesday | sunday",
          maxLength: 96,
          x: 0.02,
          y: 0.04,
          w: 0.96,
          h: 0.11,
        },
        {
          id: "subtitle",
          label: "Author / Series Credit",
          placeholder: "Clara Lindqvist",
          defaultText: "Clara Lindqvist",
          maxLength: 36,
          x: 0.04,
          y: 0.15,
          w: 0.92,
          h: 0.065,
        },
        {
          id: "title",
          label: "Optional Bottom Note",
          placeholder: "Optional caption",
          maxLength: 42,
          x: 0.16,
          y: 0.92,
          w: 0.68,
          h: 0.06,
        },
      ];
    case "horizon-triptych":
      return [
        {
          id: "kicker",
          label: "Top Kicker",
          placeholder: "FIELD NOTES",
          defaultText: "FIELD NOTES",
          maxLength: 32,
          x: 0.2,
          y: 0.07,
          w: 0.6,
          h: 0.055,
        },
        {
          id: "title",
          label: "Editorial Title",
          placeholder: "CLAIRE AND THEO",
          defaultText: "CLAIRE AND THEO",
          maxLength: 36,
          x: 0.1,
          y: 0.175,
          w: 0.8,
          h: 0.1,
        },
        {
          id: "subtitle",
          label: "Subtitle / Archive",
          placeholder: "TROUVAILLE.ARCHIVE",
          defaultText: "TROUVAILLE.ARCHIVE",
          maxLength: 44,
          x: 0.2,
          y: 0.315,
          w: 0.6,
          h: 0.055,
        },
      ];
    case "twin-instant": {
      const [, bot] = getTwinInstantCards(aspect);
      return [
        {
          id: "title",
          label: "Chin Note",
          placeholder: "Optional quiet note",
          maxLength: 42,
          x: bot.card.x + bot.card.w * 0.06,
          y: bot.photo.y + bot.photo.h + 0.005,
          w: bot.card.w * 0.88,
          h: Math.max(0.05, bot.card.y + bot.card.h - (bot.photo.y + bot.photo.h) - 0.008),
        },
      ];
    }
    case "scrapbook-dump":
      return [
        {
          id: "kicker",
          label: "Top Kicker",
          placeholder: "recap",
          defaultText: "recap",
          maxLength: 24,
          x: 0.12,
          y: 0.04,
          w: 0.36,
          h: 0.036,
        },
        {
          id: "title",
          label: "Scrapbook Title",
          placeholder: "May Dumps",
          defaultText: "May Dumps",
          maxLength: 32,
          x: 0.12,
          y: 0.075,
          w: 0.56,
          h: 0.058,
        },
        {
          id: "badge",
          label: "Sticker Pill",
          placeholder: "Take It\nEasy",
          defaultText: "Take It\nEasy",
          multiline: true,
          maxLength: 28,
          x: 0.34,
          y: 0.14,
          w: 0.28,
          h: 0.075,
        },
        {
          id: "signature",
          label: "Print Chin Signature",
          placeholder: "Atelier Roll",
          defaultText: "Atelier Roll",
          maxLength: 28,
          x: 0.34,
          y: 0.505,
          w: 0.34,
          h: 0.048,
        },
        {
          id: "note",
          label: "Cutout Quote",
          placeholder: "Two quiet frames never meet\nby simple accident.",
          defaultText: "Two quiet frames never meet\nby simple accident.",
          multiline: true,
          maxLength: 88,
          x: 0.05,
          y: 0.725,
          w: 0.38,
          h: 0.085,
        },
        {
          id: "subtitle",
          label: "Bottom Poetic Line",
          placeholder: "hold on to the quiet light,\nand keep every frame worth remembering",
          defaultText: "hold on to the quiet light,\nand keep every frame worth remembering",
          multiline: true,
          maxLength: 100,
          x: 0.22,
          y: 0.87,
          w: 0.72,
          h: 0.085,
        },
      ];
    case "circle-dump": {
      const grid = getCircleDumpGrid(aspect);
      return [
        {
          id: "title",
          label: "Month Dump Title",
          placeholder: "june dump",
          defaultText: "june dump",
          maxLength: 28,
          x: 0.2,
          y: Math.max(0.12, grid.startY - grid.stepY * 1.65),
          w: 0.6,
          h: 0.065,
        },
        {
          id: "subtitle",
          label: "Optional Footer Note",
          placeholder: "Optional caption",
          maxLength: 48,
          x: 0.16,
          y: 0.88,
          w: 0.68,
          h: 0.07,
        },
      ];
    }
    case "archive-365":
      return [
        {
          id: "kicker",
          label: "Header Kicker",
          placeholder: "Documentation",
          defaultText: "Documentation",
          maxLength: 28,
          x: 0.08,
          y: 0.085,
          w: 0.42,
          h: 0.036,
        },
        {
          id: "pills",
          label: "Header Pills (3, | separated)",
          placeholder: "Gallery | Album | Camera",
          defaultText: "Gallery | Album | Camera",
          maxLength: 48,
          x: 0.08,
          y: 0.122,
          w: 0.56,
          h: 0.04,
        },
        {
          id: "countNum",
          label: "Item Count",
          placeholder: "3504",
          defaultText: "3504",
          maxLength: 12,
          x: 0.74,
          y: 0.092,
          w: 0.2,
          h: 0.045,
        },
        {
          id: "countLabel",
          label: "Count Unit",
          placeholder: "Item",
          defaultText: "Item",
          maxLength: 16,
          x: 0.74,
          y: 0.136,
          w: 0.2,
          h: 0.028,
        },
        {
          id: "badge",
          label: "Footer Badge",
          placeholder: "Archives",
          defaultText: "Archives",
          maxLength: 22,
          x: 0.08,
          y: 0.768,
          w: 0.26,
          h: 0.034,
        },
        {
          id: "title",
          label: "Headline",
          placeholder: "Memory",
          defaultText: "Memory",
          maxLength: 22,
          x: 0.08,
          y: 0.804,
          w: 0.44,
          h: 0.068,
        },
        {
          id: "dateRange",
          label: "Date Range",
          placeholder: "January - December 2026",
          defaultText: "January - December 2026",
          maxLength: 36,
          x: 0.08,
          y: 0.872,
          w: 0.42,
          h: 0.032,
        },
        {
          id: "dayCount",
          label: "Day Ratio",
          placeholder: "01/365",
          defaultText: "01/365",
          maxLength: 16,
          x: 0.68,
          y: 0.774,
          w: 0.24,
          h: 0.034,
        },
        {
          id: "quote",
          label: "Right Quote",
          placeholder: "A photograph holds more than light and color...",
          defaultText: "“A photograph holds more than light and color—it keeps the stillness of a moment alive.”",
          multiline: true,
          maxLength: 140,
          x: 0.52,
          y: 0.81,
          w: 0.4,
          h: 0.088,
        },
        {
          id: "subtitle",
          label: "Story Credit",
          placeholder: "STORY BY TROUVAILLE",
          defaultText: "STORY BY TROUVAILLE",
          maxLength: 42,
          x: 0.24,
          y: 0.922,
          w: 0.52,
          h: 0.04,
        },
      ];
    case "taped-polaroid": {
      const card = getTapedPolaroidCard(aspect);
      return [
        {
          id: "topLeft",
          label: "Top Left Tag",
          placeholder: "@TROUVAILLE.STUDIO",
          defaultText: "@TROUVAILLE.STUDIO",
          maxLength: 32,
          x: 0.06,
          y: 0.055,
          w: 0.44,
          h: 0.05,
        },
        {
          id: "topRight",
          label: "Top Right Date",
          placeholder: "SUMMER 2026",
          defaultText: "SUMMER 2026",
          maxLength: 28,
          x: 0.56,
          y: 0.055,
          w: 0.38,
          h: 0.05,
        },
        {
          id: "title",
          label: "Handwritten Note",
          placeholder: "Write a quiet note…",
          defaultText: "Rest is vital for creativity — when you slow down and notice the light, every frame speaks.",
          multiline: true,
          maxLength: 160,
          x: card.x + card.w * 0.07,
          y: card.y + card.h * 0.61,
          w: card.w * 0.86,
          h: card.h * 0.24,
        },
        {
          id: "subtitle",
          label: "Signature",
          placeholder: "xx, Clara",
          defaultText: "xx, Clara",
          maxLength: 36,
          x: card.x + card.w * 0.36,
          y: card.y + card.h * 0.85,
          w: card.w * 0.56,
          h: card.h * 0.1,
        },
        {
          id: "botLeft",
          label: "Bottom Left Link",
          placeholder: "TROUVAILLE.APP",
          defaultText: "TROUVAILLE.APP",
          maxLength: 32,
          x: 0.06,
          y: 0.89,
          w: 0.4,
          h: 0.05,
        },
        {
          id: "botRight",
          label: "Bottom Right Note",
          placeholder: "FROM THE STUDIO JOURNAL",
          defaultText: "FROM THE STUDIO JOURNAL",
          maxLength: 38,
          x: 0.48,
          y: 0.89,
          w: 0.46,
          h: 0.05,
        },
      ];
    }
    case "vinyl-sleeve": {
      const sleeve = getVinylSleeveCard(aspect);
      const splitY = sleeve.y + sleeve.h * sleeve.splitFrac;
      return [
        {
          id: "title",
          label: "Album Title",
          placeholder: "THE QUIET SIDE",
          defaultText: "THE QUIET SIDE",
          maxLength: 34,
          x: sleeve.x + sleeve.w * 0.02,
          y: splitY + sleeve.h * 0.015,
          w: sleeve.w * 0.62,
          h: sleeve.h * 0.08,
        },
        {
          id: "subtitle",
          label: "Colophon Note",
          placeholder: "℗ 2026 ATELIER ARCHIVE...",
          defaultText: "℗ 2026 ATELIER ARCHIVE. ALL RIGHTS RESERVED.\nRECORDED ON 35MM ANALOG FILM. EDITION NO. 01.",
          multiline: true,
          maxLength: 140,
          x: sleeve.x + sleeve.w * 0.26,
          y: sleeve.y + sleeve.h * 0.86,
          w: sleeve.w * 0.44,
          h: sleeve.h * 0.09,
        },
        {
          id: "catalog",
          label: "Catalog Code",
          placeholder: "TRV 026-2  UN 400",
          defaultText: "TRV 026-2  UN 400  ATELIER",
          maxLength: 36,
          x: sleeve.x + sleeve.w * 0.26,
          y: sleeve.y + sleeve.h * 0.945,
          w: sleeve.w * 0.44,
          h: sleeve.h * 0.05,
        },
      ];
    }
    case "atelier-spine": {
      const { photo, spine } = getAtelierSpineRects(aspect);
      return [
        {
          id: "subtitle",
          label: "Series Label",
          placeholder: "The Warm Clay Series",
          defaultText: "The Warm Clay Series",
          maxLength: 36,
          x: photo.x + photo.w * 0.04,
          y: photo.y + photo.h * 0.03,
          w: photo.w * 0.86,
          h: photo.h * 0.09,
        },
        {
          id: "title",
          label: "Vertical Masthead",
          placeholder: "Atelier",
          defaultText: "Atelier",
          maxLength: 18,
          x: spine.x + spine.w * 0.06,
          y: spine.y + spine.h * 0.04,
          w: spine.w * 0.88,
          h: spine.h * 0.56,
        },
        {
          id: "colophon",
          label: "Spine Colophon",
          placeholder: "EDITION NO. 04\n35MM ANALOG STUDY\nTROUVAILLE.APP",
          defaultText: "EDITION NO. 04\n35MM ANALOG STUDY\nTROUVAILLE.APP\nKYOTO, JAPAN",
          multiline: true,
          maxLength: 110,
          x: spine.x + spine.w * 0.06,
          y: spine.y + spine.h * 0.64,
          w: spine.w * 0.88,
          h: spine.h * 0.32,
        },
      ];
    }
    case "bracket-study":
      return [
        {
          id: "topLeft",
          label: "Top Left Tag",
          placeholder: "trouvaille.app",
          defaultText: "trouvaille.app",
          maxLength: 28,
          x: 0.04,
          y: 0.305,
          w: 0.42,
          h: 0.05,
        },
        {
          id: "topRight",
          label: "Top Right Series",
          placeholder: "Autumn Collection",
          defaultText: "Autumn Collection",
          maxLength: 32,
          x: 0.52,
          y: 0.305,
          w: 0.44,
          h: 0.05,
        },
        {
          id: "leftWord",
          label: "Left Bracket Word",
          placeholder: "Quiet",
          defaultText: "Quiet",
          maxLength: 14,
          x: 0.04,
          y: 0.455,
          w: 0.27,
          h: 0.11,
        },
        {
          id: "rightWord",
          label: "Right Bracket Word",
          placeholder: "Tone",
          defaultText: "Tone",
          maxLength: 14,
          x: 0.69,
          y: 0.455,
          w: 0.27,
          h: 0.11,
        },
        {
          id: "title",
          label: "Center Statement",
          placeholder: "THE LIGHT IS MEASURED AND ORDERLY...",
          defaultText: "THE COLORS ARE\nHARMONIOUS\nAND ORDERLY,\nGIVING AN OVERALL\nSENSE OF STILLNESS.",
          multiline: true,
          maxLength: 140,
          x: 0.14,
          y: 0.61,
          w: 0.72,
          h: 0.2,
        },
        {
          id: "subtitle",
          label: "Footer Note",
          placeholder: "STILL LIGHT IS THE QUIET LANGUAGE OF FILM.",
          defaultText: "QUIET TONE IS THE IMPLICIT\nAND RESTRAINED LANGUAGE\nIN THE WORLD OF LIGHT.",
          multiline: true,
          maxLength: 110,
          x: 0.04,
          y: 0.87,
          w: 0.92,
          h: 0.095,
        },
      ];
    case "lookbook-inset": {
      const { card, insetPhoto } = getLookbookInsetRects(aspect);
      const bodyTop = insetPhoto.y + insetPhoto.h;
      const bodyH = card.y + card.h - bodyTop;
      return [
        {
          id: "topLeft",
          label: "Card Left Mark",
          placeholder: "ATELIER[04]",
          defaultText: "ATELIER[04]",
          maxLength: 24,
          x: card.x + card.w * 0.05,
          y: bodyTop + bodyH * 0.04,
          w: card.w * 0.44,
          h: bodyH * 0.14,
        },
        {
          id: "topRight",
          label: "Card Right Tag",
          placeholder: "DEEP INTO\nTHE QUIET FORM",
          defaultText: "DEEP INTO\nTHE QUIET FORM",
          multiline: true,
          maxLength: 36,
          x: card.x + card.w * 0.52,
          y: bodyTop + bodyH * 0.04,
          w: card.w * 0.43,
          h: bodyH * 0.16,
        },
        {
          id: "title",
          label: "Lookbook Headline",
          placeholder: "“AUTUMN STUDY”\nRAW LINEN\nARCHIVE FRAME",
          defaultText: "“AUTUMN STUDY”\nRAW LINEN\nARCHIVE FRAME",
          multiline: true,
          maxLength: 64,
          x: card.x + card.w * 0.05,
          y: bodyTop + bodyH * 0.22,
          w: card.w * 0.82,
          h: bodyH * 0.42,
        },
        {
          id: "body",
          label: "Editorial Note",
          placeholder: "Keep your frame unhurried across the whole week...",
          defaultText: "Compose every frame with quiet patience across the week. Let simple daylight guide your eye and open room for new stories.",
          multiline: true,
          maxLength: 160,
          x: card.x + card.w * 0.05,
          y: bodyTop + bodyH * 0.72,
          w: card.w * 0.9,
          h: bodyH * 0.24,
        },
        {
          id: "subtitle",
          label: "Bottom Colophon",
          placeholder: "trouvaille.app",
          defaultText: "trouvaille.app",
          maxLength: 36,
          x: 0.2,
          y: Math.min(0.92, card.y + card.h + 0.04),
          w: 0.6,
          h: 0.05,
        },
      ];
    }
    case "studio-plate": {
      const { photo, spine } = getStudioPlateRects(aspect);
      return [
        {
          id: "title",
          label: "Studio Mark",
          placeholder: "Studio",
          defaultText: "Studio",
          maxLength: 16,
          x: spine.x + spine.w * 0.06,
          y: spine.y + spine.h * 0.04,
          w: spine.w * 0.88,
          h: spine.h * 0.34,
        },
        {
          id: "subtitle",
          label: "Edition Subtitle",
          placeholder: "Stillness",
          defaultText: "Stillness",
          maxLength: 22,
          x: spine.x + spine.w * 0.06,
          y: spine.y + spine.h * 0.39,
          w: spine.w * 0.88,
          h: spine.h * 0.2,
        },
        {
          id: "body",
          label: "Vertical Colophon",
          placeholder: "Light is where the quiet lives...",
          defaultText: "Light is where the quiet lives: keep every frame honest with warm analog grain.",
          multiline: true,
          maxLength: 120,
          x: spine.x + spine.w * 0.06,
          y: spine.y + spine.h * 0.6,
          w: spine.w * 0.88,
          h: spine.h * 0.36,
        },
        {
          id: "handle",
          label: "Corner Stamp",
          placeholder: "Atelier.App",
          defaultText: "Atelier.App",
          maxLength: 28,
          x: photo.x + photo.w * 0.04,
          y: photo.y + photo.h * 0.89,
          w: photo.w * 0.65,
          h: photo.h * 0.08,
        },
      ];
    }
    case "edition-grid": {
      const [slot] = getComposedSlotRects("edition-grid", aspect);
      const footerY = Math.min(0.84, slot.y + slot.h + 0.028);
      return [
        {
          id: "title",
          label: "Masthead",
          placeholder: "EDITION 09",
          defaultText: "EDITION 09",
          maxLength: 24,
          x: 0.02,
          y: 0.022,
          w: 0.96,
          h: 0.11,
        },
        {
          id: "lead",
          label: "Top Note",
          placeholder: "CURATED FOR: ARTISTS / PHOTOGRAPHERS / MAKERS...",
          defaultText: "CURATED FOR: ARTISTS / PHOTOGRAPHERS / MAKERS\nSEEKING QUIET ANALOG STUDIES OF LIGHT",
          multiline: true,
          maxLength: 110,
          x: 0.025,
          y: 0.145,
          w: 0.84,
          h: 0.08,
        },
        {
          id: "midNote",
          label: "Mid Grid Caption",
          placeholder: "EACH EDITION FEATURES ONE QUIET ROLL...",
          defaultText: "EACH EDITION FEATURES ONE QUIET ROLL\nDEVELOPED IN NATURAL DAYLIGHT\nSERIES OF 06–08 PLATES",
          multiline: true,
          maxLength: 120,
          x: 0.14,
          y: 0.28,
          w: 0.56,
          h: 0.095,
        },
        {
          id: "subtitle",
          label: "Aperture Label",
          placeholder: "ARCHIVE SPECIMEN · OPEN SUBMISSION",
          defaultText: "ARCHIVE SPECIMEN · NATURAL LIGHT STUDY",
          maxLength: 52,
          x: 0.24,
          y: 0.395,
          w: 0.66,
          h: 0.045,
        },
        {
          id: "footerNote",
          label: "Lower Note",
          placeholder: "**LIMITED PRINT RUN FOR AUTUMN EDITION",
          defaultText: "**LIMITED PRINT RUN FOR\nTHE UPCOMING EDITION",
          multiline: true,
          maxLength: 72,
          x: 0.5,
          y: footerY,
          w: 0.42,
          h: Math.min(0.075, 0.96 - footerY),
        },
        {
          id: "credit",
          label: "Maker Signature",
          placeholder: "ATELIER",
          defaultText: "ATELIER",
          maxLength: 22,
          x: 0.64,
          y: 0.9,
          w: 0.32,
          h: 0.07,
        },
      ];
    }
    case "atelier-broadsheet": {
      const { card, photo } = getAtelierBroadsheetRects(aspect);
      const footerY = photo.y + photo.h + card.h * 0.025;
      const footerH = Math.max(0.06, card.y + card.h - footerY - card.h * 0.02);
      return [
        {
          id: "kicker",
          label: "Masthead Left",
          placeholder: "SUNDAY,\nARCHIVE",
          defaultText: "SUNDAY,\nARCHIVE",
          multiline: true,
          maxLength: 26,
          x: photo.x,
          y: card.y + card.h * 0.025,
          w: photo.w * 0.32,
          h: card.h * 0.09,
        },
        {
          id: "title",
          label: "Masthead Title",
          placeholder: "NOTES FROM THE ATELIER",
          defaultText: "NOTES FROM THE ATELIER",
          maxLength: 36,
          x: photo.x + photo.w * 0.32,
          y: card.y + card.h * 0.025,
          w: photo.w * 0.68,
          h: card.h * 0.09,
        },
        {
          id: "subtitle",
          label: "Left Kicker",
          placeholder: "THE ART OF QUIET ANALOG CRAFT IS BACK",
          defaultText: "THE ART\nOF UNFORGETTABLE\nANALOG CRAFT\nIS BACK",
          multiline: true,
          maxLength: 72,
          x: photo.x,
          y: footerY,
          w: photo.w * 0.42,
          h: footerH,
        },
        {
          id: "body",
          label: "Editorial Column",
          placeholder: "We are living through an era of rushed feeds...",
          defaultText: "We are living through an era of rushed feeds and disposable snaps. Slow down, meter the light, and let a single frame hold its quiet weight.",
          multiline: true,
          maxLength: 190,
          x: photo.x + photo.w * 0.44,
          y: footerY,
          w: photo.w * 0.56,
          h: footerH,
        },
      ];
    }
    case "monthly-calendar":
      return [
        {
          id: "title",
          label: "Month & Year",
          placeholder: "October 2026",
          defaultText: "October 2026",
          maxLength: 28,
          x: 0.08,
          y: 0.095,
          w: 0.64,
          h: 0.095,
        },
        {
          id: "subtitle",
          label: "Archive Note",
          placeholder: "ROLL 09 · AUTUMN LIGHT",
          defaultText: "ROLL 09 · AUTUMN LIGHT",
          maxLength: 42,
          x: 0.08,
          y: 0.195,
          w: 0.62,
          h: 0.04,
        },
        {
          id: "footer",
          label: "Bottom Reflection",
          placeholder: "Seven quiet days kept on silver halide.",
          defaultText: "Seven quiet days kept on silver halide.",
          maxLength: 68,
          x: 0.08,
          y: 0.895,
          w: 0.84,
          h: 0.048,
        },
      ];
    case "year-in-film":
      return [
        {
          id: "title",
          label: "Sheet Masthead",
          placeholder: "YEAR IN FILM · 2026",
          defaultText: "YEAR IN FILM · 2026",
          maxLength: 32,
          x: 0.075,
          y: 0.048,
          w: 0.68,
          h: 0.065,
        },
        {
          id: "subtitle",
          label: "Archive Code",
          placeholder: "12 ROLLS · 35MM INDEX",
          defaultText: "12 ROLLS · 35MM INDEX",
          maxLength: 36,
          x: 0.075,
          y: 0.112,
          w: 0.58,
          h: 0.032,
        },
        {
          id: "footer",
          label: "Bottom Note",
          placeholder: "TWELVE MONTHS OF QUIET LIGHT",
          defaultText: "TWELVE MONTHS OF QUIET LIGHT",
          maxLength: 48,
          x: 0.075,
          y: 0.905,
          w: 0.56,
          h: 0.045,
        },
      ];
    case "boarding-pass": {
      const { card, tearY } = getBoardingPassRects(aspect);
      return [
        {
          id: "airline",
          label: "Carrier Header",
          placeholder: "ATELIER AIRWAYS · BOARDING PASS",
          defaultText: "ATELIER AIRWAYS · BOARDING PASS",
          maxLength: 40,
          x: card.x + card.w * 0.06,
          y: card.y + card.h * 0.035,
          w: card.w * 0.88,
          h: card.h * 0.045,
        },
        {
          id: "origin",
          label: "Departure Code",
          placeholder: "TYO",
          defaultText: "TYO",
          maxLength: 6,
          x: card.x + card.w * 0.06,
          y: card.y + card.h * 0.095,
          w: card.w * 0.34,
          h: card.h * 0.1,
        },
        {
          id: "destination",
          label: "Arrival Code",
          placeholder: "PAR",
          defaultText: "PAR",
          maxLength: 6,
          x: card.x + card.w * 0.6,
          y: card.y + card.h * 0.095,
          w: card.w * 0.34,
          h: card.h * 0.1,
        },
        {
          id: "title",
          label: "Journey Title",
          placeholder: "TOKYO TO PARIS",
          defaultText: "TOKYO TO PARIS",
          maxLength: 34,
          x: card.x + card.w * 0.06,
          y: card.y + card.h * 0.215,
          w: card.w * 0.88,
          h: card.h * 0.055,
        },
        {
          id: "subtitle",
          label: "Flight Metadata",
          placeholder: "GATE 14B · SEAT 07A · OCT 26",
          defaultText: "GATE 14B · SEAT 07A · OCT 26",
          maxLength: 44,
          x: card.x + card.w * 0.06,
          y: card.y + card.h * 0.58,
          w: card.w * 0.88,
          h: card.h * 0.055,
        },
        {
          id: "note",
          label: "Stub Note",
          placeholder: "WINDOW SEAT\nROLL NO. 14",
          defaultText: "WINDOW SEAT\nROLL NO. 14\n35MM CARRY-ON",
          multiline: true,
          maxLength: 64,
          x: card.x + card.w * 0.54,
          y: tearY + card.h * 0.045,
          w: card.w * 0.4,
          h: card.h * 0.16,
        },
      ];
    }
    case "receipt-diary": {
      const { card } = getReceiptDiaryRects(aspect);
      return [
        {
          id: "title",
          label: "Shop Header",
          placeholder: "TROUVAILLE DARKROOM",
          defaultText: "TROUVAILLE DARKROOM",
          maxLength: 32,
          x: card.x + card.w * 0.06,
          y: card.y + card.h * 0.04,
          w: card.w * 0.88,
          h: card.h * 0.065,
        },
        {
          id: "subtitle",
          label: "Order & Date",
          placeholder: "ORDER #0264 · 14:32 · SUNDAY",
          defaultText: "ORDER #0264 · 14:32 · SUNDAY",
          maxLength: 42,
          x: card.x + card.w * 0.06,
          y: card.y + card.h * 0.105,
          w: card.w * 0.88,
          h: card.h * 0.05,
        },
        {
          id: "items",
          label: "3 Frame Captions (| separated)",
          placeholder: "01 MORNING ESPRESSO | 02 RAINY STREET | 03 LAST LIGHT",
          defaultText: "01 MORNING ESPRESSO | 02 RAINY STREET | 03 LAST LIGHT",
          maxLength: 96,
          x: card.x + card.w * 0.06,
          y: card.y + card.h * 0.78,
          w: card.w * 0.88,
          h: card.h * 0.065,
        },
        {
          id: "footer",
          label: "Thank You Line",
          placeholder: "THANK YOU FOR SLOWING DOWN",
          defaultText: "THANK YOU FOR SLOWING DOWN",
          maxLength: 42,
          x: card.x + card.w * 0.06,
          y: card.y + card.h * 0.85,
          w: card.w * 0.88,
          h: card.h * 0.05,
        },
      ];
    }
    case "now-playing": {
      const { cover } = getNowPlayingRects(aspect);
      const afterCover = cover.y + cover.h;
      return [
        {
          id: "kicker",
          label: "Header Label",
          placeholder: "NOW PLAYING · SIDE A",
          defaultText: "NOW PLAYING · SIDE A",
          maxLength: 32,
          x: 0.16,
          y: Math.max(0.04, cover.y - 0.08),
          w: 0.68,
          h: 0.045,
        },
        {
          id: "title",
          label: "Track Title",
          placeholder: "Late Afternoon Rain",
          defaultText: "Late Afternoon Rain",
          maxLength: 36,
          x: 0.1,
          y: afterCover + 0.035,
          w: 0.8,
          h: 0.068,
        },
        {
          id: "subtitle",
          label: "Artist / Album",
          placeholder: "ATELIER SESSIONS · VOL. IV",
          defaultText: "ATELIER SESSIONS · VOL. IV",
          maxLength: 42,
          x: 0.1,
          y: afterCover + 0.105,
          w: 0.8,
          h: 0.042,
        },
        {
          id: "timecode",
          label: "Elapsed / Total (| separated)",
          placeholder: "01:42 | 03:58",
          defaultText: "01:42 | 03:58",
          maxLength: 20,
          x: 0.1,
          y: Math.min(0.84, afterCover + 0.185),
          w: 0.8,
          h: 0.04,
        },
      ];
    }
    case "weekend-zine":
      return [
        {
          id: "title",
          label: "Zine Title",
          placeholder: "Sunday Dump",
          defaultText: "Sunday Dump",
          maxLength: 28,
          x: 0.08,
          y: 0.045,
          w: 0.6,
          h: 0.085,
        },
        {
          id: "subtitle",
          label: "Issue & Date",
          placeholder: "ISSUE 07 · OCT WEEKEND",
          defaultText: "ISSUE 07 · OCT WEEKEND",
          maxLength: 36,
          x: 0.08,
          y: 0.128,
          w: 0.54,
          h: 0.038,
        },
        {
          id: "marginNote",
          label: "Handwritten Note",
          placeholder: "slow coffee, soft clouds, warm film",
          defaultText: "slow coffee, soft clouds,\nwarm film all weekend",
          multiline: true,
          maxLength: 72,
          x: 0.08,
          y: 0.845,
          w: 0.34,
          h: 0.095,
        },
      ];
    case "gallery-exif": {
      const [slot] = getComposedSlotRects("gallery-exif", aspect);
      const barY = Math.min(0.84, slot.y + slot.h + 0.032);
      const subY = Math.min(0.935, barY + 0.052);
      return [
        {
          id: "title",
          label: "Camera / Title",
          placeholder: "ATELIER M · 35MM",
          defaultText: "ATELIER M · 35MM",
          maxLength: 34,
          x: slot.x,
          y: barY,
          w: slot.w * 0.48,
          h: 0.052,
        },
        {
          id: "subtitle",
          label: "Location / Date",
          placeholder: "KYOTO · AUTUMN 2026",
          defaultText: "KYOTO · AUTUMN 2026",
          maxLength: 36,
          x: slot.x,
          y: subY,
          w: slot.w * 0.48,
          h: Math.min(0.044, 0.99 - subY),
        },
        {
          id: "meta",
          label: "Lens & Exposure",
          placeholder: "50MM · F/2.0 · 1/250S",
          defaultText: "50MM · F/2.0 · 1/250S",
          maxLength: 42,
          x: slot.x + slot.w * 0.52,
          y: barY,
          w: slot.w * 0.48,
          h: Math.min(0.09, 0.99 - barY),
        },
      ];
    }
    case "film-proof-split":
      return [
        {
          id: "title",
          label: "Lab Header",
          placeholder: "OPTICAL LAB PROOF",
          defaultText: "OPTICAL LAB PROOF",
          maxLength: 34,
          x: 0.075,
          y: 0.045,
          w: 0.58,
          h: 0.06,
        },
        {
          id: "subtitle",
          label: "Comparison Note",
          placeholder: "RAW LIGHT  /  DEVELOPED GRADE",
          defaultText: "RAW LIGHT  /  DEVELOPED GRADE",
          maxLength: 44,
          x: 0.075,
          y: 0.825,
          w: 0.85,
          h: 0.045,
        },
      ];
    case "airmail-postcard": {
      const { card, dividerX, innerY, innerH } = getAirmailPostcardRects(aspect);
      const rightX = dividerX + card.w * 0.03;
      const rightW = card.x + card.w - rightX - card.w * 0.055;
      return [
        {
          id: "stamp",
          label: "Airmail Header",
          placeholder: "PAR AVION · AIR MAIL",
          defaultText: "PAR AVION · AIR MAIL",
          maxLength: 28,
          x: rightX,
          y: innerY,
          w: rightW * 0.64,
          h: innerH * 0.14,
        },
        {
          id: "title",
          label: "Postcard Greeting",
          placeholder: "Wish you were here in this light.",
          defaultText: "Wish you were here in this golden afternoon light — keeping every quiet corner on 35mm.",
          multiline: true,
          maxLength: 140,
          x: rightX,
          y: innerY + innerH * 0.36,
          w: rightW,
          h: innerH * 0.36,
        },
        {
          id: "subtitle",
          label: "Signature & City",
          placeholder: "WITH LOVE FROM KYOTO",
          defaultText: "WITH LOVE FROM KYOTO",
          maxLength: 36,
          x: rightX,
          y: innerY + innerH * 0.76,
          w: rightW,
          h: innerH * 0.16,
        },
      ];
    }
    case "story-chapter": {
      const cards = getStoryChapterCards(aspect);
      return [
        {
          id: "kicker",
          label: "Chapter Eyebrow",
          placeholder: "CHAPTER 09  ·  2026",
          defaultText: "CHAPTER 09  ·  2026",
          maxLength: 32,
          x: 0.14,
          y: 0.048,
          w: 0.72,
          h: 0.038,
        },
        {
          id: "title",
          label: "Chapter Title",
          placeholder: "Autumn in Kyoto",
          defaultText: "Autumn in Kyoto",
          maxLength: 34,
          x: 0.08,
          y: 0.09,
          w: 0.84,
          h: 0.072,
        },
        {
          id: "subtitle",
          label: "Location & Date",
          placeholder: "HIGASHIYAMA · LATE OCTOBER",
          defaultText: "HIGASHIYAMA · LATE OCTOBER",
          maxLength: 44,
          x: 0.14,
          y: 0.17,
          w: 0.72,
          h: 0.036,
        },
        {
          id: "note1",
          label: "Print 1 Caption",
          placeholder: "morning mist",
          defaultText: "morning mist",
          maxLength: 28,
          x: cards[0].card.x + cards[0].card.w * 0.06,
          y: cards[0].card.y + cards[0].card.h * 0.79,
          w: cards[0].card.w * 0.88,
          h: cards[0].card.h * 0.17,
        },
        {
          id: "note2",
          label: "Print 2 Caption",
          placeholder: "warm cedar light",
          defaultText: "warm cedar light",
          maxLength: 28,
          x: cards[1].card.x + cards[1].card.w * 0.06,
          y: cards[1].card.y + cards[1].card.h * 0.79,
          w: cards[1].card.w * 0.88,
          h: cards[1].card.h * 0.17,
        },
        {
          id: "note3",
          label: "Print 3 Caption",
          placeholder: "last train home",
          defaultText: "last train home",
          maxLength: 28,
          x: cards[2].card.x + cards[2].card.w * 0.06,
          y: cards[2].card.y + cards[2].card.h * 0.79,
          w: cards[2].card.w * 0.88,
          h: cards[2].card.h * 0.17,
        },
        {
          id: "footer",
          label: "Closing Note",
          placeholder: "Three frames from a quiet autumn afternoon.",
          defaultText: "Three frames from a quiet autumn afternoon.",
          maxLength: 64,
          x: 0.12,
          y: 0.905,
          w: 0.76,
          h: 0.04,
        },
      ];
    }
    case "sprocket-135":
    case "over-sprocket":
    case "square-120":
    case "slide-mount":
    case "super-8":
    case "film-trio":
    case "viewfinder":
    case "glass-mount":
      return [{
        id: "title",
        label: "Frame Caption",
        placeholder: "Add a title",
        maxLength: 48,
        x: 0.1,
        y: 0.87,
        w: 0.8,
        h: 0.09,
      }];
    case "medium-67":
      return [
        {
          id: "subtitle",
          label: "Top HUD Note",
          placeholder: "6x7 MEDIUM FORMAT",
          maxLength: 36,
          x: 0.1,
          y: 0.04,
          w: 0.8,
          h: 0.055,
        },
        {
          id: "title",
          label: "Frame Caption",
          placeholder: "Add a title",
          maxLength: 48,
          x: 0.1,
          y: 0.875,
          w: 0.8,
          h: 0.085,
        },
      ];
    case "photobooth-4":
      return [
        {
          id: "title",
          label: "Strip Title",
          placeholder: "PHOTOBOOTH",
          maxLength: 36,
          x: 0.12,
          y: 0.885,
          w: 0.76,
          h: 0.055,
        },
        {
          id: "subtitle",
          label: "Date / Location",
          placeholder: "FOUR FRAMES",
          maxLength: 36,
          x: 0.12,
          y: 0.935,
          w: 0.76,
          h: 0.045,
        },
      ];
    default:
      return [{
        id: "title",
        label: "Title",
        placeholder: "Add a title",
        maxLength: 48,
        x: 0.1,
        y: 0.85,
        w: 0.8,
        h: 0.11,
      }];
  }
}

export function getDefaultTextFields(layout: ComposeLayout): {
  title: string;
  subtitle: string;
  textFields: Record<string, string>;
} {
  const preset = getCameraFramePreset(layout);
  const zones = getComposedTextZones(layout, preset?.aspect ?? "4:5");
  let title = "";
  let subtitle = "";
  const textFields: Record<string, string> = {};
  for (const zone of zones) {
    if (!zone.defaultText) continue;
    if (zone.id === "title") title = zone.defaultText;
    else if (zone.id === "subtitle") subtitle = zone.defaultText;
    else textFields[zone.id] = zone.defaultText;
  }
  return { title, subtitle, textFields };
}

const defaultSamples = [
  STUDIO_ROLL_PHOTOS[0],
  STUDIO_ROLL_PHOTOS[4],
  STUDIO_ROLL_PHOTOS[1],
  STUDIO_ROLL_PHOTOS[10],
  STUDIO_ROLL_PHOTOS[3],
  STUDIO_ROLL_PHOTOS[7],
  STUDIO_ROLL_PHOTOS[2],
  STUDIO_ROLL_PHOTOS[5],
  STUDIO_ROLL_PHOTOS[8],
];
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
  "polaroid-script": [STUDIO_ROLL_PHOTOS[8]],
  "polaroid-aura": [STUDIO_ROLL_PHOTOS[10]],
  "polaroid-stack": [STUDIO_ROLL_PHOTOS[0], STUDIO_ROLL_PHOTOS[7]],
  "film-trio": [STUDIO_ROLL_PHOTOS[6], STUDIO_ROLL_PHOTOS[4], STUDIO_ROLL_PHOTOS[10]],
  cinephile: [STUDIO_ROLL_PHOTOS[5]],
  "cinema-rail": [STUDIO_ROLL_PHOTOS[10]],
  "magazine-cover": [STUDIO_ROLL_PHOTOS[8]],
  "swatch-card": [STUDIO_ROLL_PHOTOS[2]],
  "specimen-card": [STUDIO_ROLL_PHOTOS[1]],
  "spiral-journal": [STUDIO_ROLL_PHOTOS[0]],
  "photo-dump": [STUDIO_ROLL_PHOTOS[6], STUDIO_ROLL_PHOTOS[11], STUDIO_ROLL_PHOTOS[8], STUDIO_ROLL_PHOTOS[5]],
  "staircase-4": [STUDIO_ROLL_PHOTOS[3], STUDIO_ROLL_PHOTOS[7], STUDIO_ROLL_PHOTOS[9], STUDIO_ROLL_PHOTOS[5]],
  "poetry-frames": [STUDIO_ROLL_PHOTOS[4], STUDIO_ROLL_PHOTOS[0], STUDIO_ROLL_PHOTOS[10]],
  "mosaic-6": [STUDIO_ROLL_PHOTOS[0], STUDIO_ROLL_PHOTOS[2], STUDIO_ROLL_PHOTOS[4], STUDIO_ROLL_PHOTOS[6], STUDIO_ROLL_PHOTOS[8], STUDIO_ROLL_PHOTOS[10]],
  "binder-9": [STUDIO_ROLL_PHOTOS[0], STUDIO_ROLL_PHOTOS[1], STUDIO_ROLL_PHOTOS[2], STUDIO_ROLL_PHOTOS[3], STUDIO_ROLL_PHOTOS[4], STUDIO_ROLL_PHOTOS[5], STUDIO_ROLL_PHOTOS[6], STUDIO_ROLL_PHOTOS[7], STUDIO_ROLL_PHOTOS[8]],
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
  "film-diary": [STUDIO_ROLL_PHOTOS[5]],
  "polaroid-pinboard": [STUDIO_ROLL_PHOTOS[6], STUDIO_ROLL_PHOTOS[8], STUDIO_ROLL_PHOTOS[7], STUDIO_ROLL_PHOTOS[10]],
  "film-top-sprocket": [STUDIO_ROLL_PHOTOS[8]],
  "cinema-poster": [STUDIO_ROLL_PHOTOS[10]],
  "cinema-review": [STUDIO_ROLL_PHOTOS[4], STUDIO_ROLL_PHOTOS[0], STUDIO_ROLL_PHOTOS[6], STUDIO_ROLL_PHOTOS[11]],
  "cinema-cutout": [STUDIO_ROLL_PHOTOS[10], STUDIO_ROLL_PHOTOS[4]],
  "editorial-letter": [STUDIO_ROLL_PHOTOS[0], STUDIO_ROLL_PHOTOS[2], STUDIO_ROLL_PHOTOS[6], STUDIO_ROLL_PHOTOS[8], STUDIO_ROLL_PHOTOS[11]],
  "editorial-poster": [STUDIO_ROLL_PHOTOS[9]],
  "editorial-scribble": [STUDIO_ROLL_PHOTOS[1]],
  "editorial-scale": [STUDIO_ROLL_PHOTOS[3]],
  "diptych-notes": [STUDIO_ROLL_PHOTOS[6], STUDIO_ROLL_PHOTOS[11]],
  "quad-strip": [STUDIO_ROLL_PHOTOS[3], STUDIO_ROLL_PHOTOS[5], STUDIO_ROLL_PHOTOS[7], STUDIO_ROLL_PHOTOS[9]],
  "calendar-recap": [STUDIO_ROLL_PHOTOS[0], STUDIO_ROLL_PHOTOS[2], STUDIO_ROLL_PHOTOS[4], STUDIO_ROLL_PHOTOS[6], STUDIO_ROLL_PHOTOS[8], STUDIO_ROLL_PHOTOS[11]],
  "cinema-reel": [STUDIO_ROLL_PHOTOS[7], STUDIO_ROLL_PHOTOS[10], STUDIO_ROLL_PHOTOS[4]],
  "darkroom-strip": [STUDIO_ROLL_PHOTOS[3], STUDIO_ROLL_PHOTOS[11], STUDIO_ROLL_PHOTOS[5]],
  "negative-roll": [STUDIO_ROLL_PHOTOS[10], STUDIO_ROLL_PHOTOS[0]],
  "amber-120": [STUDIO_ROLL_PHOTOS[2], STUDIO_ROLL_PHOTOS[9], STUDIO_ROLL_PHOTOS[5]],
  "film-roll-4": [
    STUDIO_ROLL_PHOTOS[6],
    STUDIO_ROLL_PHOTOS[2],
    STUDIO_ROLL_PHOTOS[1],
    STUDIO_ROLL_PHOTOS[5],
    STUDIO_ROLL_PHOTOS[7],
    STUDIO_ROLL_PHOTOS[11],
    STUDIO_ROLL_PHOTOS[0],
    STUDIO_ROLL_PHOTOS[10],
  ],
  "cinema-triptych": [STUDIO_ROLL_PHOTOS[5], STUDIO_ROLL_PHOTOS[2], STUDIO_ROLL_PHOTOS[10]],
  "editorial-essay": [STUDIO_ROLL_PHOTOS[9], STUDIO_ROLL_PHOTOS[7], STUDIO_ROLL_PHOTOS[5]],
  "layered-note": [STUDIO_ROLL_PHOTOS[10], STUDIO_ROLL_PHOTOS[3]],
  "lookbook-3": [STUDIO_ROLL_PHOTOS[8], STUDIO_ROLL_PHOTOS[2], STUDIO_ROLL_PHOTOS[6]],
  "carousel-3": [STUDIO_ROLL_PHOTOS[9], STUDIO_ROLL_PHOTOS[0], STUDIO_ROLL_PHOTOS[3]],
  "magazine-spread": [STUDIO_ROLL_PHOTOS[11], STUDIO_ROLL_PHOTOS[1]],
  "knockout-poster": [STUDIO_ROLL_PHOTOS[0]],
  "moodboard-4": [STUDIO_ROLL_PHOTOS[8], STUDIO_ROLL_PHOTOS[6], STUDIO_ROLL_PHOTOS[3], STUDIO_ROLL_PHOTOS[10]],
  "masonry-9": [
    STUDIO_ROLL_PHOTOS[3],
    STUDIO_ROLL_PHOTOS[5],
    STUDIO_ROLL_PHOTOS[11],
    STUDIO_ROLL_PHOTOS[7],
    STUDIO_ROLL_PHOTOS[4],
    STUDIO_ROLL_PHOTOS[9],
    STUDIO_ROLL_PHOTOS[0],
    STUDIO_ROLL_PHOTOS[10],
    STUDIO_ROLL_PHOTOS[8],
  ],
  "grid-15": [
    STUDIO_ROLL_PHOTOS[0],
    STUDIO_ROLL_PHOTOS[1],
    STUDIO_ROLL_PHOTOS[2],
    STUDIO_ROLL_PHOTOS[3],
    STUDIO_ROLL_PHOTOS[4],
    STUDIO_ROLL_PHOTOS[5],
    STUDIO_ROLL_PHOTOS[6],
    STUDIO_ROLL_PHOTOS[7],
    STUDIO_ROLL_PHOTOS[8],
    STUDIO_ROLL_PHOTOS[9],
    STUDIO_ROLL_PHOTOS[10],
    STUDIO_ROLL_PHOTOS[11],
  ],
  "trip-overlay": [STUDIO_ROLL_PHOTOS[11], STUDIO_ROLL_PHOTOS[0], STUDIO_ROLL_PHOTOS[7], STUDIO_ROLL_PHOTOS[9]],
  "sonder-collage": [
    STUDIO_ROLL_PHOTOS[5],
    STUDIO_ROLL_PHOTOS[10],
    STUDIO_ROLL_PHOTOS[7],
    STUDIO_ROLL_PHOTOS[4],
    STUDIO_ROLL_PHOTOS[2],
    STUDIO_ROLL_PHOTOS[0],
    STUDIO_ROLL_PHOTOS[3],
    STUDIO_ROLL_PHOTOS[11],
  ],
  "folded-litho": [STUDIO_ROLL_PHOTOS[9]],
  "weekly-reel": [
    STUDIO_ROLL_PHOTOS[5],
    STUDIO_ROLL_PHOTOS[6],
    STUDIO_ROLL_PHOTOS[7],
    STUDIO_ROLL_PHOTOS[1],
    STUDIO_ROLL_PHOTOS[2],
    STUDIO_ROLL_PHOTOS[11],
    STUDIO_ROLL_PHOTOS[10],
    STUDIO_ROLL_PHOTOS[8],
  ],
  "horizon-triptych": [
    STUDIO_ROLL_PHOTOS[4],
    STUDIO_ROLL_PHOTOS[11],
    STUDIO_ROLL_PHOTOS[9],
    STUDIO_ROLL_PHOTOS[0],
  ],
  "twin-instant": [STUDIO_ROLL_PHOTOS[3], STUDIO_ROLL_PHOTOS[9]],
  "scrapbook-dump": [
    STUDIO_ROLL_PHOTOS[7],
    STUDIO_ROLL_PHOTOS[4],
    STUDIO_ROLL_PHOTOS[5],
    STUDIO_ROLL_PHOTOS[1],
    STUDIO_ROLL_PHOTOS[10],
    STUDIO_ROLL_PHOTOS[6],
    STUDIO_ROLL_PHOTOS[8],
  ],
  "circle-dump": [
    STUDIO_ROLL_PHOTOS[5],
    STUDIO_ROLL_PHOTOS[6],
    STUDIO_ROLL_PHOTOS[8],
    STUDIO_ROLL_PHOTOS[10],
    STUDIO_ROLL_PHOTOS[1],
    STUDIO_ROLL_PHOTOS[2],
    STUDIO_ROLL_PHOTOS[4],
    STUDIO_ROLL_PHOTOS[7],
    STUDIO_ROLL_PHOTOS[9],
    STUDIO_ROLL_PHOTOS[11],
    STUDIO_ROLL_PHOTOS[0],
    STUDIO_ROLL_PHOTOS[3],
    STUDIO_ROLL_PHOTOS[6],
  ],
  "archive-365": [
    STUDIO_ROLL_PHOTOS[10],
    STUDIO_ROLL_PHOTOS[5],
    STUDIO_ROLL_PHOTOS[3],
    STUDIO_ROLL_PHOTOS[11],
    STUDIO_ROLL_PHOTOS[0],
    STUDIO_ROLL_PHOTOS[9],
    STUDIO_ROLL_PHOTOS[7],
    STUDIO_ROLL_PHOTOS[4],
    STUDIO_ROLL_PHOTOS[6],
    STUDIO_ROLL_PHOTOS[1],
    STUDIO_ROLL_PHOTOS[8],
  ],
  "taped-polaroid": [STUDIO_ROLL_PHOTOS[8], STUDIO_ROLL_PHOTOS[6]],
  "vinyl-sleeve": [STUDIO_ROLL_PHOTOS[8], STUDIO_ROLL_PHOTOS[9]],
  "atelier-spine": [STUDIO_ROLL_PHOTOS[1]],
  "bracket-study": [STUDIO_ROLL_PHOTOS[3], STUDIO_ROLL_PHOTOS[5]],
  "lookbook-inset": [STUDIO_ROLL_PHOTOS[8], STUDIO_ROLL_PHOTOS[6]],
  "studio-plate": [STUDIO_ROLL_PHOTOS[6]],
  "edition-grid": [STUDIO_ROLL_PHOTOS[9]],
  "atelier-broadsheet": [STUDIO_ROLL_PHOTOS[5]],
  "monthly-calendar": [
    STUDIO_ROLL_PHOTOS[0],
    STUDIO_ROLL_PHOTOS[2],
    STUDIO_ROLL_PHOTOS[6],
    STUDIO_ROLL_PHOTOS[8],
    STUDIO_ROLL_PHOTOS[9],
    STUDIO_ROLL_PHOTOS[10],
    STUDIO_ROLL_PHOTOS[11],
  ],
  "year-in-film": [
    STUDIO_ROLL_PHOTOS[0],
    STUDIO_ROLL_PHOTOS[1],
    STUDIO_ROLL_PHOTOS[2],
    STUDIO_ROLL_PHOTOS[3],
    STUDIO_ROLL_PHOTOS[4],
    STUDIO_ROLL_PHOTOS[5],
    STUDIO_ROLL_PHOTOS[6],
    STUDIO_ROLL_PHOTOS[7],
    STUDIO_ROLL_PHOTOS[8],
    STUDIO_ROLL_PHOTOS[9],
    STUDIO_ROLL_PHOTOS[10],
    STUDIO_ROLL_PHOTOS[11],
  ],
  "boarding-pass": [STUDIO_ROLL_PHOTOS[10], STUDIO_ROLL_PHOTOS[11]],
  "receipt-diary": [STUDIO_ROLL_PHOTOS[5], STUDIO_ROLL_PHOTOS[7], STUDIO_ROLL_PHOTOS[1]],
  "now-playing": [STUDIO_ROLL_PHOTOS[4]],
  "weekend-zine": [
    STUDIO_ROLL_PHOTOS[6],
    STUDIO_ROLL_PHOTOS[11],
    STUDIO_ROLL_PHOTOS[7],
    STUDIO_ROLL_PHOTOS[0],
    STUDIO_ROLL_PHOTOS[8],
  ],
  "gallery-exif": [STUDIO_ROLL_PHOTOS[11]],
  "film-proof-split": [STUDIO_ROLL_PHOTOS[2]],
  "airmail-postcard": [STUDIO_ROLL_PHOTOS[0]],
  "story-chapter": [STUDIO_ROLL_PHOTOS[1], STUDIO_ROLL_PHOTOS[5], STUDIO_ROLL_PHOTOS[10]],
};
const samplePath = (file: string) => `/studio-roll/${file}.jpg`;

export function getFramePreviewImages(preset: CameraFramePreset, count: number) {
  const pool = presetSamples[preset] ?? defaultSamples;
  return Array.from({ length: count }, (_, idx) => samplePath(pool[idx % pool.length].file));
}

export function createFramePreviewPhotos(
  preset: CameraFramePreset,
  recipe: RecipeValues,
): RollPhotoItem[] {
  const spec = getCameraFramePreset(preset);
  if (!spec) return [];
  const createdAt = new Date().toISOString();
  const pool = presetSamples[preset] ?? defaultSamples;
  return Array.from({ length: spec.count }, (_, idx) => {
    const { id, caption, file } = pool[idx % pool.length];
    return {
      id: idx < pool.length ? `frame-preview-${id}` : `frame-preview-${id}-${idx}`,
      originalDataUrl: samplePath(file),
      caption,
      source: "import",
      createdAt,
      recipe: { ...recipe, dateStamp: false },
    };
  });
}
