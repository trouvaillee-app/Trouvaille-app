import type { FilmOptics } from "@/lib/filmOptics";

export type FilmStockId =
  | "aster-400"
  | "noir-800"
  | "dune-200"
  | "ember-100"
  | "ash-50"
  | "moss-250"
  | "silver-100"
  | "quartz-64"
  | "velvet-500"
  | "linen-160"
  | "koda-200"
  | "chrome-400"
  | "halide-1600"
  | "jade-800"
  | "amber-400"
  | "flash-35"
  | "mist-200"
  | "silver-50"
  | "natsu-400"
  | "dia-100"
  | "ccd-200"
  | "gr-400"
  | "aero-400"
  | "sirocco-200"
  | "sunset-400"
  | "cobalt-200"
  | "classic-400"
  | "fxn-400"
  | "inst-c"
  | "velvia-50"
  | "pro-400h"
  | "superia-200"
  | "classic-neg"
  | "indigo-800"
  | "tung-800"
  | "portrait-400"
  | "chrome-200"
  | "vivid-100"
  | "deepblue-200"
  | "gold-100"
  | "teal-200"
  | "indigo-400"
  | "astia-100"
  | "cine-2383"
  | "eterna-3513"
  | "portra-atelier"
  | "classic-chrome"
  | "tokyo-neg"
  | "halide-800t"
  | "pastel-400h"
  | "koda-64"
  | "silver-bleach"
  | "selenium-400"
  | "gold-400"
  | "classic-neg-200"
  | "reala-100"
  | "night-500t"
  | "dramatic-neutral"
  | "dramatic-warm"
  | "dramatic-cool"
  | "mono-dramatic"
  | "silvertone-100"
  | "tri-400";

export type FilmMoodId =
  | "after-hours"
  | "pocket-400"
  | "amber-room"
  | "sunset-flash"
  | "hong-kong"
  | "emerald-dusk"
  | "matte-35"
  | "sea-glow"
  | "sunlit-halo"
  | "rainlight"
  | "bleach-bypass"
  | "y2k-digicam"
  | "magic-hour"
  | "steel-blue";

export type WhiteBalancePreset = "auto" | "tungsten" | "fluorescent" | "daylight" | "cloudy" | "shade";

export type CaptureAspect = "full" | "3:4" | "4:5" | "1:1" | "3:2" | "9:16" | "16:9" | "2.39:1" | "65:24";
export type MediaKind = "photo" | "video";
export type VideoFps = 18 | 24 | 30 | 60;
export type VideoAudioMode = "primary" | "slot" | "mix" | "mute";
export type VideoDurationMode = "longest" | "shortest";
export type CaptureProfileMode = "natural" | "raw" | "superraw" | "proraw";
export type MeteringMode = "matrix" | "highlight";
export type ExportFormat = "heic" | "jpeg" | "png";
export type FlashMode = "off" | "auto" | "on";

export interface VideoMediaMeta {
  durationSec: number;
  width: number;
  height: number;
  fps: VideoFps;
  hasAudio: boolean;
  muted?: boolean;
  trimStart?: number;
  trimEnd?: number;
  gateWeave?: boolean;
  shutterFlicker?: boolean;
  appleLog?: boolean;
}

export interface CameraPreservedSettings {
  ratio?: "full" | "3:4" | "4:5" | "1:1" | "3:2" | "9:16" | "65:24";
  guide?: "off" | "grid" | "center";
  levelEnabled?: boolean;
  showFocalTag?: boolean;
  delay?: number;
  wbPreset?: WhiteBalancePreset;
  tempOverride?: number;
  tintOverride?: number;
  doubleExposure?: boolean;
  histogramEnabled?: boolean;
  zebraEnabled?: boolean;
  captureProfile?: CaptureProfileMode;
  autoMotion180?: boolean;
  appleLog?: boolean;
  focusPeaking?: boolean;
  flashMode?: FlashMode;
  photoResolution?: 24 | 48;
  flashStyle?: "film" | "true-color";
  meteringMode?: MeteringMode;
  captureDepthAperture?: number;
  tonePad?: TonePadValues;
  livePhotoEnabled?: boolean;
}

export type DualCameraLayout = "square" | "pip" | "circle" | "split";
export type DualPipCorner = "tr" | "tl" | "bl" | "br";

export interface DualPipPosition {
  x: number;
  y: number;
}

export interface TonePadValues {
  tone: number; // -100..100 (- = Moody/Deep contrast, + = Airy/Bright)
  warmth: number; // -100..100 (- = Cool, + = Warm)
  palette: number; // -50..50 (- = Muted pastel, + = Rich vibrance)
}

export type FilmToneId =
  | "blue-hour"
  | "late-sun"
  | "white-light"
  | "soft-rain"
  | "rose-dusk"
  | "smoke"
  | "neon-mist"
  | "amber-veil"
  | "velvet-plum"
  | "warm-ochre"
  | "azure"
  | "cyanotype"
  | "soft-daylight"
  | "cool-print"
  | "warm-ivory";

export type FinishingWashRef =
  | { kind: "mood"; id: FilmMoodId }
  | { kind: "tone"; id: FilmToneId };

export interface FinishingWashSpec {
  key: string;
  kind: "mood" | "tone";
  id: FilmMoodId | FilmToneId;
  name: string;
  subtitle: string;
}

export type DateStampStyle = "classic" | "editorial" | "iso" | "numeric" | "short" | "time" | "kanji" | "dot" | "month-year";
export type DateStampColor = "amber" | "red" | "ivory" | "white" | "ink";
export type DateStampPosition = "bottom-right" | "bottom-left" | "top-right" | "top-left" | "vertical-left";
export interface DateStampSettings {
  dateStamp: boolean;
  dateStyle?: DateStampStyle;
  dateColor?: DateStampColor;
  datePosition?: DateStampPosition;
}
export type ExportQuality = "standard" | "high";
export type CropAspect = "free" | "original" | "4:5" | "1:1" | "3:4" | "3:2" | "16:9" | "9:16";

export interface CropRect {
  /** Normalized 0..1 sub-rectangle inside the rotated/flipped/straightened photo */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RecipeCrop {
  aspect?: CropAspect;
  angle?: number; // -15..15 degrees straighten
  rect?: CropRect;
  rotation?: 0 | 90 | 180 | 270;
  flipX?: boolean;
}

export type SmartSceneProfile = "normal" | "backlit" | "low-light" | "chiaroscuro" | "flash";

export interface AutoTone {
  ev: number;
  highlights: number;
  shadows: number;
  vibrance: number;
  detail: number;
  /** Smart Scene-Aware Pre-LUT Adaptive Light Engine fields (v4.1; optional for legacy Roll photos). */
  smartEv?: number;
  smartShadow?: number;
  smartHighlight?: number;
  localContrast?: number;
  /** Engine v5 Editorial Auto Darkroom optional white-balance & overcast contrast polish. */
  wbTemp?: number;
  wbTint?: number;
  autoContrast?: number;
  sceneProfile?: SmartSceneProfile;
  version?: 2;
}

export type FilmDrawerTab = "film" | "cinema" | "bw";

export interface FilmStockSpec {
  id: FilmStockId;
  name: string;
  iso: string;
  subtitle: string;
  drawerTab?: FilmDrawerTab;
  defaultLight: number;
  defaultColor: number;
  defaultGrain: number;
  defaultFade: number;
  monochrome: boolean;
  warmth: number;
  contrast: number;
  saturation: number;
  halation: number;
  grainSize: number;
  shadowTint: [number, number, number];
  highlightTint: [number, number, number];
  /** Engine v3 optical & photochemical profile defaults */
  bloom?: number; // 0..1 soft lens diffusion (Pro-Mist)
  chromaticAberration?: number; // 0..1 subtle lateral RGB lens dispersion
  colorGrain?: number; // 0..1 ratio of chromatic dye-cloud grain (0 for monochrome)
  agxPunch?: number; // 0..1 AgX highlight roll-off & contrast shaping
  vignette?: number; // 0..1 optical corner falloff
  detail?: number; // 0..1 Engine v3.5 edge-aware micro-detail / clarity (skin attenuated)
}

export type HslBandId = "red" | "orange" | "yellow" | "green" | "blue" | "purple";

export interface HslBandAdjustment {
  hue?: number; // -100..100 (0 neutral)
  sat?: number; // -100..100 (0 neutral)
  lum?: number; // -100..100 (0 neutral)
}

export interface SplitToneValues {
  shadowHue?: number;       // 0..360 deg
  shadowAmount?: number;    // 0..100
  highlightHue?: number;    // 0..360 deg
  highlightAmount?: number; // 0..100
}

export interface RecipeValues extends DateStampSettings {
  stock: FilmStockId;
  base?: "original";
  mood?: FilmMoodId;
  tone?: FilmToneId;
  optics?: FilmOptics;
  opticsIntensity?: number; // 0..100 (default 75 when omitted)
  opticsSeed?: number;
  halation?: number; // 0..100 optional halation override
  light: number; // 0..100 (50 neutral)
  color: number; // 0..100 (50 neutral)
  grain: number; // 0..100
  fade: number; // 0..100
  /** Engine v3 fine-tuning sliders (all 0..100, 50 neutral unless noted) */
  temp?: number; // 0..100 (50 neutral: <50 cool, >50 warm)
  tint?: number; // 0..100 (50 neutral: <50 green, >50 magenta)
  contrast?: number; // 0..100 (50 neutral)
  highlights?: number; // 0..100 (50 neutral)
  shadows?: number; // 0..100 (50 neutral)
  bloom?: number; // 0..100 lens diffusion / Pro-Mist
  grainSize?: number; // 0..100 (50 = stock default)
  chromaticAberration?: number; // 0..100 lateral RGB lens fringe
  vignette?: number; // 0..100 optical corner falloff
  vibrance?: number; // 0..100 adaptive chroma lift (skin & saturated hues protected)
  sharpen?: number; // 0..100 edge-aware micro-detail crispness
  clarity?: number; // 0..100 midtone local contrast (0 neutral)
  dualMix?: number; // 0..100 secondary layer blend when dualPreset is active
  lookIntensity?: number; // 0..100 overall film grade blend with ungraded photo (default 100)
  skinFinish?: number; // 0..100 subtle edge-preserving skin smoothing when subject mask is present
  splitTone?: SplitToneValues;
  hsl?: Partial<Record<HslBandId, HslBandAdjustment>>;
  curve?: {
    shadows: number; // -100..100 (0 neutral)
    darks: number; // -100..100 (0 neutral)
    lights: number; // -100..100 (0 neutral)
    highlights: number; // -100..100 (0 neutral)
  };
  raw?: {
    exposure: number; // -2.0..+2.0 EV (0 neutral)
    highlights: number; // 0..100 highlight recovery
    shadows: number; // 0..100 shadow lift
    noise: number; // 0..100 luminance/chroma NR
  };
  depth?: {
    aperture: number; // 1.4..16 (16 = off / native lens; lower = stronger f/1.4 optical bokeh)
    focusX?: number; // 0..1 normalized tap-to-refocus X (default 0.5)
    focusY?: number; // 0..1 normalized tap-to-refocus Y (default 0.5)
  };
  tonePad?: TonePadValues;
  flashFired?: boolean;
  autoTone?: AutoTone;
  /** Non-destructive toggle for Smart Scene-Aware Light (defaults to true when autoTone is present). */
  autoToneEnabled?: boolean;
  customLutData?: string; // base64 33^3 RGBA LUT bytes imported from .cube
  customLutName?: string;
  crop?: RecipeCrop;
  engineVersion: 1 | 2 | 3;
}

export interface SavedLookPreset {
  id: string;
  name: string;
  recipe: RecipeValues;
  customLutData?: string;
  customLutName?: string;
  createdAt: string;
}

export interface LineageRef {
  recipeId: string;
  slug: string;
  title: string;
  authorHandle: string;
  stock: FilmStockId;
}

export interface SharedRecipeRecord {
  id: string;
  slug: string;
  title: string;
  authorId: string;
  authorName: string;
  authorHandle: string;
  parentRecipe?: LineageRef;
  values: RecipeValues;
  allowRemix: boolean;
  remixCount: number;
  createdAt: string;
}

export interface RollPhotoItem {
  id: string;
  originalDataUrl: string;
  photoFileUri?: string;
  previewDataUrl?: string;
  mediaType?: MediaKind;
  videoUri?: string;
  videoFilePath?: string;
  videoMeta?: VideoMediaMeta;
  flashFired?: boolean;
  autoTone?: AutoTone;
  /** Non-destructive toggle for Smart Scene-Aware Light (defaults to true when autoTone is present). */
  autoToneEnabled?: boolean;
  captureRotation?: 0 | 90 | 180 | 270;
  subjectMaskDataUrl?: string;
  maskFileUri?: string;
  depthFileUri?: string;
  livePhotoVideoUri?: string;
  livePhotoWebPath?: string;
  caption?: string;
  createdAt: string;
  source: "capture" | "import";
  rollId?: string;
  frameNumber?: number;
  recipe: RecipeValues;
  parentRecipe?: LineageRef;
}

export interface FilmRollSession {
  id: string;
  stock: FilmStockId;
  frameLimit: 24;
  frameIds: string[];
  status: "active" | "parked" | "completed";
  createdAt: string;
  completedAt?: string;
}

export type CameraFramePreset =
  | "field-notes"
  | "quiet-pair"
  | "light-studies"
  | "half-frame"
  | "twin-35"
  | "square-print"
  | "instant-paper"
  | "cinema"
  | "interlude"
  | "sequence"
  | "monograph"
  | "journal"
  | "gate"
  | "folio"
  | "proof"
  | "triptych-press"
  | "exhibition"
  | "poetry-strip"
  | "stanza"
  | "triptych-grid"
  | "polaroid-float"
  | "contact-strip"
  | "monolith"
  | "viewfinder"
  | "medium-67"
  | "super-8"
  | "specimen"
  | "lookbook"
  | "glass-mount"
  | "sprocket-135"
  | "over-sprocket"
  | "half-sprocket"
  | "square-120"
  | "slide-mount"
  | "darkroom-carrier"
  | "instax-mini"
  | "contact-register"
  | "chroniques"
  | "cinema-5"
  | "letterbox"
  | "contact-6"
  | "photobooth-4"
  | "contact-sheet"
  | "polaroid-script"
  | "polaroid-aura"
  | "polaroid-stack"
  | "film-trio"
  | "cinephile"
  | "cinema-rail"
  | "magazine-cover"
  | "swatch-card"
  | "specimen-card"
  | "spiral-journal"
  | "photo-dump"
  | "staircase-4"
  | "poetry-frames"
  | "mosaic-6"
  | "binder-9"
  | "film-diary"
  | "polaroid-pinboard"
  | "film-top-sprocket"
  | "cinema-poster"
  | "cinema-review"
  | "cinema-cutout"
  | "editorial-letter"
  | "editorial-poster"
  | "editorial-scribble"
  | "editorial-scale"
  | "diptych-notes"
  | "quad-strip"
  | "calendar-recap"
  | "cinema-reel"
  | "darkroom-strip"
  | "negative-roll"
  | "amber-120"
  | "film-roll-4"
  | "cinema-triptych"
  | "editorial-essay"
  | "layered-note"
  | "lookbook-3"
  | "carousel-3"
  | "magazine-spread"
  | "knockout-poster"
  | "moodboard-4"
  | "masonry-9"
  | "grid-15"
  | "trip-overlay"
  | "sonder-collage"
  | "folded-litho"
  | "weekly-reel"
  | "horizon-triptych"
  | "twin-instant"
  | "scrapbook-dump"
  | "circle-dump"
  | "archive-365"
  | "taped-polaroid"
  | "vinyl-sleeve"
  | "atelier-spine"
  | "bracket-study"
  | "lookbook-inset"
  | "studio-plate"
  | "edition-grid"
  | "atelier-broadsheet"
  | "monthly-calendar"
  | "year-in-film"
  | "boarding-pass"
  | "receipt-diary"
  | "now-playing"
  | "weekend-zine"
  | "gallery-exif"
  | "film-proof-split"
  | "airmail-postcard"
  | "story-chapter";

export type TemplateCategory = "all" | "picks" | "film" | "cinema" | "editorial" | "strip" | "archive";

export type ComposeLayout = "poster" | "strip" | "diptych" | "contact" | CameraFramePreset;
export type PosterAspect = "3:2" | "1:1" | "3:4" | "4:5" | "9:16" | "2.39:1";
export type PosterTitleFont = "new-york" | "instrument-italic" | "mono" | "handwritten" | "condensed";
export type TemplatePaperTone = "white" | "ivory" | "royal-blue" | "burgundy" | "black" | "sage" | "obsidian";

export interface PhotoCropOffset {
  x: number; // -1..1 horizontal pan
  y: number; // -1..1 vertical pan
  zoom: number; // 1..2.5 zoom factor
}

export interface ComposeDraft {
  id: string;
  title: string;
  subtitle?: string;
  textFields?: Record<string, string>;
  showTitle?: boolean;
  layout: ComposeLayout;
  aspect: PosterAspect;
  titleFont: PosterTitleFont;
  paperTone?: TemplatePaperTone;
  showCredits?: boolean;
  stockOverride?: FilmStockId;
  moodOverride?: FilmMoodId;
  toneOverride?: FilmToneId;
  photoOffsets?: Record<string, PhotoCropOffset>;
  photoIds: string[];
  mediaType?: MediaKind;
  videoUri?: string;
  videoFilePath?: string;
  videoDuration?: number;
  videoAudioMode?: VideoAudioMode;
  videoAudioSlot?: number;
  videoDurationMode?: VideoDurationMode;
  videoFps?: VideoFps;
}

export interface ComposedPosterItem {
  id: string;
  title: string;
  subtitle?: string;
  textFields?: Record<string, string>;
  showTitle?: boolean;
  layout: ComposeLayout;
  aspect: PosterAspect;
  titleFont: PosterTitleFont;
  paperTone?: TemplatePaperTone;
  showCredits?: boolean;
  stockOverride?: FilmStockId;
  moodOverride?: FilmMoodId;
  toneOverride?: FilmToneId;
  photoOffsets?: Record<string, PhotoCropOffset>;
  sampleSources?: RollPhotoItem[];
  photoIds: string[];
  mediaType?: MediaKind;
  videoUri?: string;
  videoFilePath?: string;
  videoDuration?: number;
  videoAudioMode?: VideoAudioMode;
  videoAudioSlot?: number;
  videoDurationMode?: VideoDurationMode;
  videoFps?: VideoFps;
  stock: FilmStockId;
  recipe: RecipeValues;
  parentRecipe?: LineageRef;
  publishedRecipeId?: string;
  renderedDataUrl: string;
  createdAt: string;
}

export type ScreenId =
  | "capture"
  | "roll"
  | "templates"
  | "develop"
  | "compose"
  | "share"
  | "recipe"
  | "profile";

export type ThemePreference = "system" | "dark" | "light";

export type FinderStyle = "glass" | "rangefinder" | "minimal";

export interface CreatorProfile {
  id: string;
  name: string;
  handle: string;
  isSignedIn: boolean;
  authProvider: "apple" | "google" | "email" | "local";
  colophonEnabled?: boolean;
}

export interface AppStorageState {
  rolls: FilmRollSession[];
  activeRollId: string;
  photos: RollPhotoItem[];
  posters: ComposedPosterItem[];
  sharedRecipes: SharedRecipeRecord[];
  savedLooks?: SavedLookPreset[];
  profile: CreatorProfile | null;
  theme: ThemePreference;
  finderStyle?: FinderStyle;
  histogramEnabled?: boolean;
  zebraEnabled?: boolean;
  colophonEnabled?: boolean;
  dualPreset?: boolean;
  pinnedStocks?: FilmStockId[];
  exportQuality?: ExportQuality;
  exportFormat?: ExportFormat;
  puristRollMode?: boolean;
  autoSaveToPhotos?: boolean;
  hdrFilm?: boolean;
  wideColor?: boolean;
  soundEnabled?: boolean;
  hapticsEnabled?: boolean;
  showFocalTag?: boolean;
  mirrorCamera?: boolean;
  preserveCameraSettings?: boolean;
  savedCameraPrefs?: CameraPreservedSettings;
  cameraDateStamp?: DateStampSettings;
  smartLightEnabled?: boolean;
  finishingWash?: FinishingWashRef | null;
  prefsVersion?: number;
}
