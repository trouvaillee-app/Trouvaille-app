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
    description: "Full-bleed still framed inside a bold architectural color border and statement band honoring paper swatches.",
    category: "editorial",
    count: 1,
    aspect: "4:5",
    allowedAspects: ["4:5", "9:16", "3:4"],
    photoRatio: 4 / 5,
    defaultTone: "burgundy",
    previewBg: "#4a151b",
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
    description: "Minimal exhibition frame with 3×3 viewfinder grid, corner L-brackets, and an analog exposure scale ruler.",
    category: "editorial",
    count: 1,
    aspect: "4:5",
    allowedAspects: ["4:5", "9:16", "3:4", "1:1"],
    photoRatio: 0.88,
    defaultTone: "black",
    previewBg: "#050506",
    supportsPaper: true,
    fixedAspect: false,
    slots: [{ x: 0.12, y: 0.11, w: 0.76, h: 0.67 }],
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
    id: "photo-dump",
    name: "Photo Dump",
    title: "",
    subtitle: "",
    description: "Four centered white-bordered landscape frames over pebbled burgundy leather with crisp parenthetical side tags.",
    category: "strip",
    count: 4,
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
  {
    id: "mosaic-6",
    name: "Gallery Mosaic",
    title: "",
    subtitle: "",
    description: "Tight edge-to-edge 3×2 gallery mosaic framed in wide museum margins with subtle centered colophon.",
    category: "archive",
    count: 6,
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
    description: "Archival 9-frame binder sheet on cotton paper with left punch holes and numbered Swiss indices.",
    category: "archive",
    count: 9,
    aspect: "4:5",
    allowedAspects: ["4:5", "3:4", "9:16"],
    photoRatio: 0.78,
    defaultTone: "ivory",
    previewBg: "#efeae0",
    supportsPaper: true,
    fixedAspect: false,
    slots: [
      { x: 0.135, y: 0.185, w: 0.244, h: 0.21 },
      { x: 0.408, y: 0.185, w: 0.244, h: 0.21 },
      { x: 0.681, y: 0.185, w: 0.244, h: 0.21 },
      { x: 0.135, y: 0.437, w: 0.244, h: 0.21 },
      { x: 0.408, y: 0.437, w: 0.244, h: 0.21 },
      { x: 0.681, y: 0.437, w: 0.244, h: 0.21 },
      { x: 0.135, y: 0.689, w: 0.244, h: 0.21 },
      { x: 0.408, y: 0.689, w: 0.244, h: 0.21 },
      { x: 0.681, y: 0.689, w: 0.244, h: 0.21 },
    ],
  },
  {
    id: "calendar-recap",
    name: "Monthly Recap",
    title: "",
    subtitle: "",
    description: "Soft full-bleed backdrop supporting a translucent monthly calendar grid of six dated memory frames.",
    category: "archive",
    count: 6,
    aspect: "9:16",
    allowedAspects: ["9:16", "4:5", "3:4"],
    photoRatio: 1,
    defaultTone: "black",
    previewBg: "#1b1a18",
    supportsPaper: false,
    fixedAspect: false,
    slots: [
      { x: 0.14, y: 0.34, w: 0.23, h: 0.135 },
      { x: 0.385, y: 0.34, w: 0.23, h: 0.135 },
      { x: 0.63, y: 0.34, w: 0.23, h: 0.135 },
      { x: 0.14, y: 0.495, w: 0.23, h: 0.135 },
      { x: 0.385, y: 0.495, w: 0.23, h: 0.135 },
      { x: 0.63, y: 0.495, w: 0.23, h: 0.135 },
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
      const leftMargin = 0.135;
      const rightMargin = 0.075;
      const gapX = 0.028;
      const gapY = 0.038;
      const topArea = 0.185;
      const botArea = 0.095;
      const cellW = (1 - leftMargin - rightMargin - gapX * 2) / 3;
      const maxCellH = (1 - topArea - botArea - gapY * 2) / 3;
      const cellH = Math.min(maxCellH, (cellW * ratio) / 0.78);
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
      const { w, h } = fitNormBox(0.76, 0.66, 0.92, ratio);
      return [{ x: (1 - w) / 2, y: Math.max(0.105, (1 - h) / 2 - 0.03), w, h }];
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
      const gridW = 0.76;
      const gapX = 0.016;
      const cellW = (gridW - gapX * 2) / 3;
      const cellH = Math.min(0.22, cellW * ratio);
      const gapY = gapX * ratio;
      const totalH = cellH * 2 + gapY;
      const startX = (1 - gridW) / 2;
      const startY = Math.max(0.29, (1 - totalH) / 2 + 0.01);
      const rects: TemplateSlotRect[] = [];
      for (let row = 0; row < 2; row++) {
        for (let col = 0; col < 3; col++) {
          rects.push({
            x: startX + col * (cellW + gapX),
            y: startY + row * (cellH + gapY),
            w: cellW,
            h: cellH,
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
          placeholder: "ARCHIVE SPECIMEN\nVOL. 01",
          defaultText: "ARCHIVE SPECIMEN\nVOL. 01",
          multiline: true,
          maxLength: 44,
          x: 0.13,
          y: 0.04,
          w: 0.28,
          h: 0.1,
        },
        {
          id: "title",
          label: "Center Header",
          placeholder: "SERIES 09",
          defaultText: "SERIES 09",
          maxLength: 24,
          x: 0.42,
          y: 0.04,
          w: 0.24,
          h: 0.1,
        },
        {
          id: "rightMeta",
          label: "Right Header",
          placeholder: "35MM · 2026",
          defaultText: "35MM · 2026",
          maxLength: 24,
          x: 0.67,
          y: 0.04,
          w: 0.26,
          h: 0.1,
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
    case "monolith":
      return [
        {
          id: "title",
          label: "Exhibition Title",
          placeholder: "Add a title",
          maxLength: 42,
          x: 0.14,
          y: 0.81,
          w: 0.72,
          h: 0.11,
        },
        {
          id: "subtitle",
          label: "Perimeter Note",
          placeholder: "Optional date or place",
          maxLength: 40,
          x: 0.84,
          y: 0.14,
          w: 0.14,
          h: 0.56,
        },
      ];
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
          y: 0.07,
          w: 0.88,
          h: 0.085,
        },
        {
          id: "title",
          label: "Main Statement",
          placeholder: "No spoilers.\nJust light.",
          defaultText: "No spoilers.\nJust light.",
          multiline: true,
          maxLength: 48,
          x: 0.08,
          y: 0.57,
          w: 0.56,
          h: 0.21,
        },
        {
          id: "subtitle",
          label: "Bottom-Left Label",
          placeholder: "TEN FRAMES ON CULTURE",
          defaultText: "TEN FRAMES ON CULTURE",
          maxLength: 38,
          x: 0.08,
          y: 0.8,
          w: 0.46,
          h: 0.11,
        },
        {
          id: "colophon",
          label: "Right Colophon",
          placeholder: "ATELIER\nFraming stillness tells what words leave unsaid.",
          defaultText: "ATELIER\nFraming stillness is also a way of telling what words leave unsaid.",
          multiline: true,
          maxLength: 110,
          x: 0.55,
          y: 0.67,
          w: 0.37,
          h: 0.24,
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
    case "editorial-scale":
      return [
        {
          id: "title",
          label: "Top Header",
          placeholder: "LIGHT METER · 01",
          defaultText: "LIGHT METER · 01",
          maxLength: 32,
          x: 0.2,
          y: 0.025,
          w: 0.6,
          h: 0.075,
        },
        {
          id: "subtitle",
          label: "Center Overlay Note",
          placeholder: "Optional minimal note",
          maxLength: 32,
          x: 0.24,
          y: 0.895,
          w: 0.52,
          h: 0.08,
        },
      ];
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
      return [
        {
          id: "title",
          label: "Month Header",
          placeholder: "november recap",
          defaultText: "november recap",
          maxLength: 32,
          x: 0.16,
          y: Math.max(0.11, slots[0].y - 0.145),
          w: 0.68,
          h: 0.085,
        },
        {
          id: "subtitle",
          label: "Bottom Reflection",
          placeholder: "small moments worth keeping from this month.",
          defaultText: "small moments worth keeping from this month.",
          multiline: true,
          maxLength: 96,
          x: 0.14,
          y: Math.min(0.86, slots[5].y + slots[5].h + 0.07),
          w: 0.72,
          h: 0.11,
        },
      ];
    }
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
