import { useId, useState, type RefCallback } from "react";
import {
  Activity,
  Aperture,
  BookmarkPlus,
  Cloud,
  Compass,
  Contrast,
  Crosshair,
  Download,
  Eclipse,
  Film,
  Flame,
  FlipHorizontal2,
  Focus,
  Gauge,
  Grid2x2,
  ImagePlus,
  Layers2,
  LayoutTemplate,
  Minus,
  Scan,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Sun,
  SunDim,
  Timer,
  Vibrate,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type {
  CaptureProfileMode,
  ExportFormat,
  FilmStockSpec,
  FinderStyle,
  RecipeValues,
  WhiteBalancePreset,
} from "@/types";
import { triggerMechanicalDetent, triggerSelectionHaptic } from "@/lib/haptics";
import { playDialTick } from "@/lib/soundEffects";
import { VIDEO_PRESETS, type VideoPreset } from "@/lib/videoPresets";

export type SettingsMode = "video" | "wb" | "ev" | "timer" | "guides" | "tune" | "prefs";
export type SettingsDial = "grain" | "fade" | "halation" | "bloom" | "vignette" | "contrast";
export type FrameGuide = "off" | "grid" | "center";

export interface WbPresetSpec {
  id: WhiteBalancePreset;
  label: string;
  title: string;
  kelvin: string;
  temp?: number;
  tint?: number;
}

export const WB_PRESETS: readonly WbPresetSpec[] = [
  { id: "auto", label: "Auto", title: "AUTO", kelvin: "Auto" },
  { id: "tungsten", label: "Tungsten", title: "TUNGSTEN · 3200K", kelvin: "3200K", temp: 28, tint: 52 },
  { id: "fluorescent", label: "Fluor", title: "FLUORESCENT · 4000K", kelvin: "4000K", temp: 38, tint: 58 },
  { id: "daylight", label: "Daylight", title: "DAYLIGHT · 5500K", kelvin: "5500K", temp: 50, tint: 50 },
  { id: "cloudy", label: "Cloudy", title: "CLOUDY · 6500K", kelvin: "6500K", temp: 64, tint: 51 },
  { id: "shade", label: "Shade", title: "SHADE · 7500K", kelvin: "7500K", temp: 76, tint: 53 },
];

const TIMER_CHOICES = [
  { seconds: 0, label: "Off" },
  { seconds: 3, label: "3s" },
  { seconds: 5, label: "5s" },
  { seconds: 10, label: "10s" },
] as const;

const GUIDE_CHOICES: { id: FrameGuide; label: string; Icon: typeof Minus }[] = [
  { id: "off", label: "Off", Icon: Minus },
  { id: "grid", label: "3×3", Icon: Grid2x2 },
  { id: "center", label: "Center", Icon: Crosshair },
];

interface CameraSettingsDeckProps {
  focusRef: RefCallback<HTMLElement>;
  onClose: () => void;
  stock: FilmStockSpec;
  recipe: RecipeValues;
  live: boolean;
  hasPro: boolean;
  wbPreset: WhiteBalancePreset;
  tempOverride?: number;
  tintOverride?: number;
  onSelectWbPreset: (preset: WhiteBalancePreset) => void;
  onChangeTemp: (value?: number) => void;
  onChangeTint?: (value?: number) => void;
  lightOffset: number;
  onChangeLightOffset: (value: number) => void;
  delay: number;
  onChangeDelay: (seconds: number) => void;
  guide: FrameGuide;
  onChangeGuide: (guide: FrameGuide) => void;
  levelEnabled: boolean;
  onToggleLevel: () => void;
  showFocalTag: boolean;
  onToggleFocalTag: (enabled: boolean) => void;
  histogramEnabled?: boolean;
  onToggleHistogram?: () => void;
  zebraEnabled?: boolean;
  onToggleZebra?: () => void;
  finderStyle?: FinderStyle;
  onChangeFinderStyle?: (style: FinderStyle) => void;
  dualPreset: boolean;
  onToggleDualPreset: (enabled: boolean) => void;
  grainOverride?: number;
  fadeOverride?: number;
  halationOverride?: number;
  bloomOverride?: number;
  vignetteOverride?: number;
  contrastOverride?: number;
  onChangeGrain: (value?: number) => void;
  onChangeFade: (value?: number) => void;
  onChangeHalation: (value?: number) => void;
  onChangeBloom: (value?: number) => void;
  onChangeVignette: (value?: number) => void;
  onChangeContrast: (value?: number) => void;
  mirrorCamera: boolean;
  onToggleMirror: (enabled: boolean) => void;
  doubleExposure: boolean;
  doubleBlend: "screen" | "lighten" | "soft-light";
  onToggleDoubleExposure: (enabled: boolean) => void;
  onCycleDoubleBlend: () => void;
  soundEnabled: boolean;
  onToggleSound: (enabled: boolean) => void;
  hapticsEnabled: boolean;
  onToggleHaptics: (enabled: boolean) => void;
  highResExport: boolean;
  onToggleHighResExport: (enabled: boolean) => void;
  exportFormat?: ExportFormat;
  onChangeExportFormat?: (format: ExportFormat) => void;
  puristRollMode?: boolean;
  onTogglePuristRollMode?: (enabled: boolean) => void;
  autoSaveToPhotos?: boolean;
  onToggleAutoSaveToPhotos?: (enabled: boolean) => void;
  preserveCameraSettings: boolean;
  onTogglePreserveCameraSettings: (enabled: boolean) => void;
  smartLightEnabled?: boolean;
  onToggleSmartLight?: (enabled: boolean) => void;
  usingNativeIos?: boolean;
  captureProfile?: CaptureProfileMode;
  rawAvailable?: boolean;
  bayerRawAvailable?: boolean;
  proRawAvailable?: boolean;
  onToggleCaptureProfile?: (profile: CaptureProfileMode) => void;
  nativePreview?: boolean;
  onToggleNativePreview?: (enabled: boolean) => void;
  focusPeaking?: boolean;
  onToggleFocusPeaking?: (enabled: boolean) => void;
  manualFocus?: number | null;
  onChangeManualFocus?: (lensPosition: number | null) => void;
  videoMode?: boolean;
  activeVideoPresetId?: string;
  onSelectVideoPreset?: (preset: VideoPreset) => void;
  videoGateWeave?: boolean;
  onToggleVideoGateWeave?: (enabled: boolean) => void;
  videoShutterFlicker?: boolean;
  onToggleVideoShutterFlicker?: (enabled: boolean) => void;
  autoMotion180?: boolean;
  onToggleAutoMotion180?: (enabled: boolean) => void;
  onSaveLook: () => void;
  onImportPhoto: () => void;
  onOpenTemplates: () => void;
  onTryStudio: () => void;
}

function renderWbIcon(id: WhiteBalancePreset) {
  switch (id) {
    case "auto":
      return <Contrast size={17} strokeWidth={1.65} aria-hidden="true" />;
    case "tungsten":
      return <Flame size={17} strokeWidth={1.65} aria-hidden="true" />;
    case "fluorescent":
      return <SunDim size={17} strokeWidth={1.65} aria-hidden="true" />;
    case "daylight":
      return <Sun size={17} strokeWidth={1.65} aria-hidden="true" />;
    case "cloudy":
      return <Cloud size={17} strokeWidth={1.65} aria-hidden="true" />;
    case "shade":
      return <Eclipse size={17} strokeWidth={1.65} aria-hidden="true" />;
  }
}

function formatEv(offset: number): string {
  const ev = offset / 12;
  if (Math.abs(ev) < 0.05) return "0.0 EV";
  return `${ev > 0 ? "+" : ""}${ev.toFixed(1)} EV`;
}

/**
 * Elevated Liquid Glass Pro Settings Deck inspired by tactile camera dials.
 * Keeps every camera adjustment one tap away via a unified floating card and bottom mode rail.
 */
export function CameraSettingsDeck(props: CameraSettingsDeckProps) {
  const {
    focusRef,
    onClose,
    stock,
    recipe,
    live,
    hasPro,
    wbPreset,
    tempOverride,
    tintOverride,
    onSelectWbPreset,
    onChangeTemp,
    onChangeTint,
    lightOffset,
    onChangeLightOffset,
    delay,
    onChangeDelay,
    guide,
    onChangeGuide,
    levelEnabled,
    onToggleLevel,
    showFocalTag,
    onToggleFocalTag,
    histogramEnabled = false,
    onToggleHistogram,
    zebraEnabled = false,
    onToggleZebra,
    finderStyle = "glass",
    onChangeFinderStyle,
    dualPreset,
    onToggleDualPreset,
    grainOverride,
    fadeOverride,
    halationOverride,
    bloomOverride,
    vignetteOverride,
    contrastOverride,
    onChangeGrain,
    onChangeFade,
    onChangeHalation,
    onChangeBloom,
    onChangeVignette,
    onChangeContrast,
    mirrorCamera,
    onToggleMirror,
    doubleExposure,
    doubleBlend,
    onToggleDoubleExposure,
    onCycleDoubleBlend,
    soundEnabled,
    onToggleSound,
    hapticsEnabled,
    onToggleHaptics,
    highResExport,
    onToggleHighResExport,
    exportFormat = "heic",
    onChangeExportFormat,
    puristRollMode = false,
    onTogglePuristRollMode,
    autoSaveToPhotos = false,
    onToggleAutoSaveToPhotos,
    preserveCameraSettings,
    onTogglePreserveCameraSettings,
    smartLightEnabled = true,
    onToggleSmartLight,
    usingNativeIos = false,
    captureProfile = "natural",
    rawAvailable = false,
    bayerRawAvailable = false,
    proRawAvailable = false,
    onToggleCaptureProfile,
    nativePreview = false,
    onToggleNativePreview,
    focusPeaking = false,
    onToggleFocusPeaking,
    manualFocus = null,
    onChangeManualFocus,
    videoMode = false,
    activeVideoPresetId,
    onSelectVideoPreset,
    videoGateWeave = false,
    onToggleVideoGateWeave,
    videoShutterFlicker = false,
    onToggleVideoShutterFlicker,
    autoMotion180 = true,
    onToggleAutoMotion180,
    onSaveLook,
    onImportPhoto,
    onOpenTemplates,
    onTryStudio,
  } = props;

  const [mode, setMode] = useState<SettingsMode>(() => (videoMode ? "video" : "wb"));
  const [dial, setDial] = useState<SettingsDial>("grain");
  const titleId = useId();
  const rangeId = useId();
  const focusRangeId = useId();

  const tuneDials: {
    id: SettingsDial;
    label: string;
    value: number;
    defaultValue: number;
    override?: number;
    onChange: (v?: number) => void;
  }[] = [
    { id: "grain", label: "Grain", value: recipe.grain, defaultValue: stock.defaultGrain, override: grainOverride, onChange: onChangeGrain },
    { id: "fade", label: "Fade", value: recipe.fade, defaultValue: stock.defaultFade, override: fadeOverride, onChange: onChangeFade },
    { id: "halation", label: "Halation", value: halationOverride ?? Math.round(stock.halation * 100), defaultValue: Math.round(stock.halation * 100), override: halationOverride, onChange: onChangeHalation },
    { id: "bloom", label: "Bloom", value: bloomOverride ?? Math.round((stock.bloom ?? 0.14) * 100), defaultValue: Math.round((stock.bloom ?? 0.14) * 100), override: bloomOverride, onChange: onChangeBloom },
    { id: "vignette", label: "Vignette", value: vignetteOverride ?? Math.round((stock.vignette ?? 0.22) * 100), defaultValue: Math.round((stock.vignette ?? 0.22) * 100), override: vignetteOverride, onChange: onChangeVignette },
    { id: "contrast", label: "Contrast", value: contrastOverride ?? 50, defaultValue: 50, override: contrastOverride, onChange: onChangeContrast },
  ];

  const activeDial = tuneDials.find((d) => d.id === dial) ?? tuneDials[0];
  const anyTuneCustom = tuneDials.some((d) => d.override !== undefined);
  const currentWb = WB_PRESETS.find((w) => w.id === wbPreset) ?? WB_PRESETS[0];
  const wbIsCustom = wbPreset !== "auto" || tempOverride !== undefined;
  const wbDisplay = (() => {
    if (tempOverride !== undefined && currentWb.temp !== tempOverride) {
      return `${Math.round(2600 + tempOverride * 58)}K`;
    }
    return currentWb.title;
  })();

  const guidesDisplay = (() => {
    const parts: string[] = [];
    if (finderStyle === "rangefinder") parts.push("RANGEFINDER");
    if (guide === "grid") parts.push("3×3 GRID");
    else if (guide === "center") parts.push("CENTER");
    if (levelEnabled) parts.push("LEVEL");
    if (histogramEnabled) parts.push("HIST");
    if (zebraEnabled) parts.push("ZEBRA");
    return parts.length > 0 ? parts.join(" · ") : "OFF";
  })();

  const activeVideoPreset = VIDEO_PRESETS.find((p) => p.id === activeVideoPresetId);
  const videoDisplay = (() => {
    const parts: string[] = [];
    if (activeVideoPreset) parts.push(activeVideoPreset.shortName.toUpperCase());
    if (autoMotion180) parts.push("180°");
    if (videoGateWeave) parts.push("WEAVE");
    if (videoShutterFlicker) parts.push("FLICKER");
    return parts.length > 0 ? parts.join(" · ") : "CINEMA";
  })();

  const modeMeta: Record<SettingsMode, { kicker: string; value: string; modified: boolean; resetLabel: string }> = {
    video: {
      kicker: "MOTION REEL",
      value: videoDisplay,
      modified: Boolean(videoGateWeave || videoShutterFlicker || !autoMotion180),
      resetLabel: "Reset motion controls to Cinema 24",
    },
    wb: { kicker: "WHITE BALANCE", value: wbDisplay, modified: wbIsCustom, resetLabel: "Reset white balance to Auto" },
    ev: { kicker: "EXPOSURE", value: formatEv(lightOffset), modified: lightOffset !== 0, resetLabel: "Reset exposure to 0.0 EV" },
    timer: { kicker: "SELF TIMER", value: delay ? `${delay} SEC` : "OFF", modified: delay !== 0, resetLabel: "Turn timer off" },
    guides: {
      kicker: "COMPOSITION",
      value: guidesDisplay,
      modified: guide !== "off" || levelEnabled || histogramEnabled || zebraEnabled || focusPeaking || manualFocus !== null || finderStyle === "rangefinder",
      resetLabel: "Turn guides, peaking and level off",
    },
    tune: { kicker: "LOOK FINE-TUNE", value: `${activeDial.label.toUpperCase()} · ${activeDial.value}`, modified: anyTuneCustom, resetLabel: "Reset all look adjustments" },
    prefs: { kicker: "CAMERA", value: "PREFERENCES", modified: false, resetLabel: "Save current look" },
  };

  const activeMeta = modeMeta[mode];

  const handleAutoOrAction = () => {
    void triggerSelectionHaptic();
    if (mode === "video") {
      onToggleVideoGateWeave?.(false);
      onToggleVideoShutterFlicker?.(false);
      onToggleAutoMotion180?.(true);
    } else if (mode === "wb") {
      onSelectWbPreset("auto");
    } else if (mode === "ev") {
      onChangeLightOffset(0);
    } else if (mode === "timer") {
      onChangeDelay(0);
    } else if (mode === "guides") {
      onChangeGuide("off");
      if (levelEnabled) onToggleLevel();
      if (histogramEnabled) onToggleHistogram?.();
      if (zebraEnabled) onToggleZebra?.();
      if (focusPeaking) onToggleFocusPeaking?.(false);
      if (manualFocus !== null) onChangeManualFocus?.(null);
      if (finderStyle === "rangefinder") onChangeFinderStyle?.("glass");
    } else if (mode === "tune") {
      onChangeGrain(undefined);
      onChangeFade(undefined);
      onChangeHalation(undefined);
      onChangeBloom(undefined);
      onChangeVignette(undefined);
      onChangeContrast(undefined);
    } else {
      onSaveLook();
    }
  };

  const railTabs: { id: SettingsMode; label: string; Icon: typeof Sun; dot: boolean }[] = [
    ...(videoMode
      ? [{ id: "video" as const, label: "Cinema", Icon: Film, dot: modeMeta.video.modified }]
      : []),
    { id: "wb", label: "WB", Icon: Contrast, dot: wbIsCustom },
    { id: "ev", label: "EV", Icon: Sun, dot: lightOffset !== 0 },
    { id: "timer", label: "Timer", Icon: Timer, dot: delay > 0 },
    { id: "guides", label: "Guides", Icon: Grid2x2, dot: modeMeta.guides.modified },
    { id: "tune", label: "Tune", Icon: SlidersHorizontal, dot: anyTuneCustom },
    { id: "prefs", label: "Prefs", Icon: Settings2, dot: mirrorCamera || doubleExposure || preserveCameraSettings || puristRollMode || autoSaveToPhotos },
  ];

  const cycleCaptureProfile = () => {
    const available: CaptureProfileMode[] = ["natural"];
    if (bayerRawAvailable || rawAvailable) available.unshift("superraw");
    if (proRawAvailable) available.push("proraw");
    const currentNormalized: CaptureProfileMode =
      captureProfile === "raw" ? (bayerRawAvailable ? "superraw" : "natural") : captureProfile;
    const idx = available.indexOf(currentNormalized);
    const next = available[(idx + 1) % available.length] ?? "natural";
    onToggleCaptureProfile?.(next);
    void triggerSelectionHaptic();
  };

  const captureProfileLabel =
    captureProfile === "superraw" || captureProfile === "raw"
      ? "RAW"
      : captureProfile === "proraw"
        ? "ProRAW"
        : "Natural (Default)";

  const captureProfileHint =
    captureProfile === "superraw" || captureProfile === "raw"
      ? "Optional · Process Zero manual RAW"
      : captureProfile === "proraw"
        ? "Optional · Apple ProRAW"
        : "iPhone Photonic Engine · Deep Fusion · Smart HDR";

  const exportFormatHint =
    exportFormat === "heic"
      ? "Recommended · HDR"
      : exportFormat === "jpeg"
        ? "Universal · Display P3"
        : "Lossless · Larger file";

  return (
    <section
      ref={focusRef}
      tabIndex={-1}
      className="capture-dock-panel settings-deck liquid-glass"
      aria-labelledby={titleId}
    >
      <div className="settings-deck-head">
        <button
          type="button"
          className="settings-deck-circle"
          aria-label="Close settings"
          onClick={onClose}
        >
          <X size={16} strokeWidth={1.9} aria-hidden="true" />
        </button>

        <div className="settings-deck-title">
          <h2 id={titleId} className="settings-deck-kicker">{activeMeta.kicker}</h2>
          <p className="settings-deck-value">{activeMeta.value}</p>
        </div>

        <button
          type="button"
          className="settings-deck-circle"
          data-active={activeMeta.modified || undefined}
          aria-label={activeMeta.resetLabel}
          title={activeMeta.resetLabel}
          onClick={handleAutoOrAction}
        >
          {mode === "prefs"
            ? <BookmarkPlus size={15} strokeWidth={1.8} aria-hidden="true" />
            : <span className="settings-deck-auto" aria-hidden="true">A</span>}
        </button>
      </div>

      <div className="settings-deck-body">
        {mode === "video" && (
          <>
            <div className="capture-dial-tabs" role="group" aria-label="Cinema video presets">
              {VIDEO_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  aria-pressed={activeVideoPresetId === preset.id}
                  onClick={() => {
                    onSelectVideoPreset?.(preset);
                    playDialTick();
                    void triggerSelectionHaptic();
                  }}
                >
                  {preset.shortName}
                </button>
              ))}
            </div>
            <div className="settings-tile-grid">
              <button
                type="button"
                className="capture-tile capture-tile-wide"
                aria-pressed={autoMotion180}
                onClick={() => {
                  onToggleAutoMotion180?.(!autoMotion180);
                  void triggerSelectionHaptic();
                }}
              >
                <Aperture size={15} strokeWidth={1.65} aria-hidden="true" />
                <span>AutoMotion 180°</span>
                <small>{autoMotion180 ? "Cinema" : "Auto"}</small>
              </button>
              <button
                type="button"
                className="capture-tile"
                aria-pressed={videoGateWeave}
                onClick={() => {
                  onToggleVideoGateWeave?.(!videoGateWeave);
                  void triggerSelectionHaptic();
                }}
              >
                <Film size={15} strokeWidth={1.65} aria-hidden="true" />
                <span>Gate Weave</span>
                <small>{videoGateWeave ? "On" : "Off"}</small>
              </button>
              <button
                type="button"
                className="capture-tile"
                aria-pressed={videoShutterFlicker}
                onClick={() => {
                  onToggleVideoShutterFlicker?.(!videoShutterFlicker);
                  void triggerSelectionHaptic();
                }}
              >
                <Sparkles size={15} strokeWidth={1.65} aria-hidden="true" />
                <span>Flicker</span>
                <small>{videoShutterFlicker ? "On" : "Off"}</small>
              </button>
            </div>
          </>
        )}

        {mode === "wb" && (
          <>
            <div className="settings-option-row" role="group" aria-label="White balance presets">
              {WB_PRESETS.map((item) => {
                const pressed = wbPreset === item.id && (item.id !== "auto" || tempOverride === undefined);
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={pressed}
                    aria-label={`${item.label} ${item.kelvin}`}
                    onClick={() => {
                      onSelectWbPreset(item.id);
                      void triggerSelectionHaptic();
                    }}
                  >
                    <span className="settings-option-icon">{renderWbIcon(item.id)}</span>
                    <small>{item.label}</small>
                  </button>
                );
              })}
            </div>
            <div className="settings-fine-slider">
              <div className="settings-fine-labels" aria-hidden="true">
                <span>Cool</span>
                <label htmlFor={rangeId}>Kelvin Shift</label>
                <span>Warm</span>
              </div>
              <div className="develop-ticks">
                <input
                  id={rangeId}
                  className="develop-range"
                  type="range"
                  min={0}
                  max={100}
                  value={tempOverride ?? currentWb.temp ?? 50}
                  aria-label="Fine white balance temperature"
                  onChange={(e) => {
                    const nextVal = Number(e.target.value);
                    const prevVal = tempOverride ?? currentWb.temp ?? 50;
                    if (Math.floor(nextVal / 3) !== Math.floor(prevVal / 3) || nextVal === 50) {
                      playDialTick();
                      void triggerMechanicalDetent(nextVal === 50 ? 0.85 : 0.35);
                    }
                    onChangeTemp(nextVal);
                    if (wbPreset === "auto" && tintOverride === undefined) onChangeTint?.(50);
                  }}
                />
              </div>
            </div>
          </>
        )}

        {mode === "ev" && (
          <div className="settings-fine-slider">
            <div className="settings-fine-labels" aria-hidden="true">
              <span>-2.0</span>
              <span>-1.0</span>
              <label htmlFor={rangeId}>0.0</label>
              <span>+1.0</span>
              <span>+2.0</span>
            </div>
            <div className="develop-ticks">
              <input
                id={rangeId}
                className="develop-range"
                type="range"
                min={-24}
                max={24}
                step={1}
                value={lightOffset}
                aria-label="Exposure compensation"
                aria-valuetext={formatEv(lightOffset)}
                onChange={(e) => {
                  const nextEv = Number(e.target.value);
                  if (nextEv !== lightOffset) {
                    playDialTick();
                    void triggerMechanicalDetent(nextEv === 0 ? 0.88 : 0.42);
                  }
                  onChangeLightOffset(nextEv);
                }}
              />
            </div>
          </div>
        )}

        {mode === "timer" && (
          <div className="settings-option-row settings-option-row-4" role="group" aria-label="Self timer duration">
            {TIMER_CHOICES.map(({ seconds, label }) => (
              <button
                key={seconds}
                type="button"
                aria-pressed={delay === seconds}
                onClick={() => {
                  onChangeDelay(seconds);
                  void triggerSelectionHaptic();
                }}
              >
                <span className="settings-option-value">{label}</span>
              </button>
            ))}
          </div>
        )}

        {mode === "guides" && (
          <>
            <div className="settings-option-row settings-option-row-3" role="group" aria-label="Framing guide overlay">
              {GUIDE_CHOICES.map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={guide === id}
                  onClick={() => {
                    onChangeGuide(id);
                    void triggerSelectionHaptic();
                  }}
                >
                  <span className="settings-option-icon"><Icon size={17} strokeWidth={1.65} aria-hidden="true" /></span>
                  <small>{label}</small>
                </button>
              ))}
            </div>
            <div className="settings-tile-grid">
              <button
                type="button"
                className="capture-tile"
                aria-pressed={levelEnabled}
                onClick={() => {
                  onToggleLevel();
                  void triggerSelectionHaptic();
                }}
              >
                <Compass size={15} strokeWidth={1.65} aria-hidden="true" />
                <span>Level</span>
                <small>{levelEnabled ? "On" : "Off"}</small>
              </button>
              <button
                type="button"
                className="capture-tile"
                aria-pressed={showFocalTag}
                onClick={() => {
                  onToggleFocalTag(!showFocalTag);
                  void triggerSelectionHaptic();
                }}
              >
                <Gauge size={15} strokeWidth={1.65} aria-hidden="true" />
                <span>Focal (mm)</span>
                <small>{showFocalTag ? "On" : "Off"}</small>
              </button>
              {onToggleHistogram && (
                <button
                  type="button"
                  className="capture-tile"
                  aria-pressed={histogramEnabled}
                  onClick={() => {
                    onToggleHistogram();
                    void triggerSelectionHaptic();
                  }}
                >
                  <Activity size={15} strokeWidth={1.65} aria-hidden="true" />
                  <span>Histogram</span>
                  <small>{histogramEnabled ? "On" : "Off"}</small>
                </button>
              )}
              {onToggleZebra && (
                <button
                  type="button"
                  className="capture-tile"
                  aria-pressed={zebraEnabled}
                  onClick={() => {
                    onToggleZebra();
                    void triggerSelectionHaptic();
                  }}
                >
                  <Contrast size={15} strokeWidth={1.65} aria-hidden="true" />
                  <span>Zebras</span>
                  <small>{zebraEnabled ? "On" : "Off"}</small>
                </button>
              )}
              {onToggleFocusPeaking && (
                <button
                  type="button"
                  className="capture-tile"
                  aria-pressed={focusPeaking}
                  onClick={() => {
                    onToggleFocusPeaking(!focusPeaking);
                    void triggerSelectionHaptic();
                  }}
                >
                  <Focus size={15} strokeWidth={1.65} aria-hidden="true" />
                  <span>Focus Peak</span>
                  <small>{focusPeaking ? "On" : "Off"}</small>
                </button>
              )}
              {onChangeFinderStyle && (
                <button
                  type="button"
                  className="capture-tile"
                  aria-pressed={finderStyle === "rangefinder"}
                  onClick={() => {
                    onChangeFinderStyle(finderStyle === "rangefinder" ? "glass" : "rangefinder");
                    void triggerSelectionHaptic();
                  }}
                >
                  <Scan size={15} strokeWidth={1.65} aria-hidden="true" />
                  <span>Finder</span>
                  <small>{finderStyle === "rangefinder" ? "Rangefinder" : "Glass"}</small>
                </button>
              )}
            </div>
            {usingNativeIos && onChangeManualFocus && (
              <div className="settings-fine-slider">
                <div className="settings-fine-labels">
                  <label htmlFor={focusRangeId}>Manual Focus</label>
                  {manualFocus !== null && (
                    <button
                      type="button"
                      className="capture-dial-reset"
                      onClick={() => {
                        onChangeManualFocus(null);
                        void triggerSelectionHaptic();
                      }}
                    >
                      Auto
                    </button>
                  )}
                  <output htmlFor={focusRangeId}>
                    {manualFocus === null ? "AF" : manualFocus < 0.15 ? "Macro" : manualFocus > 0.88 ? "∞" : `${Math.round(manualFocus * 100)}%`}
                  </output>
                </div>
                <div className="develop-ticks">
                  <input
                    id={focusRangeId}
                    className="develop-range"
                    type="range"
                    min={0}
                    max={100}
                    value={manualFocus === null ? 50 : Math.round(manualFocus * 100)}
                    aria-label="Manual focus distance"
                    onChange={(e) => {
                      const pct = Number(e.target.value);
                      const prevPct = manualFocus === null ? 50 : Math.round(manualFocus * 100);
                      if (Math.floor(pct / 3) !== Math.floor(prevPct / 3)) {
                        playDialTick();
                        void triggerMechanicalDetent(0.38);
                      }
                      onChangeManualFocus(pct / 100);
                    }}
                  />
                </div>
              </div>
            )}
          </>
        )}

        {mode === "tune" && (
          <>
            <div className="capture-dial-tabs" role="group" aria-label="Fine tune parameter">
              {tuneDials.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={dial === item.id}
                  data-tuned={item.override !== undefined ? "" : undefined}
                  onClick={() => {
                    setDial(item.id);
                    void triggerSelectionHaptic();
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <div className="settings-fine-slider">
              <div className="settings-fine-labels">
                <label htmlFor={rangeId}>{activeDial.label}</label>
                {activeDial.override !== undefined && (
                  <button
                    type="button"
                    className="capture-dial-reset"
                    onClick={() => {
                      activeDial.onChange(undefined);
                      void triggerSelectionHaptic();
                    }}
                  >
                    Reset
                  </button>
                )}
                <output htmlFor={rangeId}>{activeDial.value}</output>
              </div>
              <div className="develop-ticks">
                <input
                  id={rangeId}
                  className="develop-range"
                  type="range"
                  min={0}
                  max={100}
                  value={activeDial.value}
                  onChange={(e) => {
                    const nextVal = Number(e.target.value);
                    if (Math.floor(nextVal / 4) !== Math.floor(activeDial.value / 4) || nextVal === activeDial.defaultValue) {
                      playDialTick();
                      void triggerMechanicalDetent(nextVal === activeDial.defaultValue ? 0.85 : 0.36);
                    }
                    activeDial.onChange(nextVal);
                  }}
                />
              </div>
            </div>
            <button
              type="button"
              className="capture-tile capture-tile-wide mt-2"
              aria-pressed={dualPreset}
              onClick={() => {
                onToggleDualPreset(!dualPreset);
                void triggerSelectionHaptic();
              }}
            >
              <Layers2 size={15} strokeWidth={1.65} aria-hidden="true" />
              <span>Dual Preset</span>
              <small>{dualPreset ? "On" : "Off"}</small>
            </button>
          </>
        )}

        {mode === "prefs" && (
          <div className="settings-prefs-stack">
            <div className="settings-quick-row" role="group" aria-label="Quick actions">
              <button type="button" onClick={onSaveLook}>
                <BookmarkPlus size={14} strokeWidth={1.7} aria-hidden="true" />
                <span>Save Look</span>
              </button>
              <button type="button" onClick={onImportPhoto}>
                <ImagePlus size={14} strokeWidth={1.7} aria-hidden="true" />
                <span>Import</span>
              </button>
              {live ? (
                <button type="button" onClick={onOpenTemplates}>
                  <LayoutTemplate size={14} strokeWidth={1.7} aria-hidden="true" />
                  <span>Templates</span>
                </button>
              ) : (
                <button type="button" onClick={onTryStudio}>
                  <SlidersHorizontal size={14} strokeWidth={1.7} aria-hidden="true" />
                  <span>Develop</span>
                </button>
              )}
            </div>

            <div className="settings-prefs-section">
              <p className="settings-prefs-label">Capture</p>
              <div className="settings-prefs-card">
                {onToggleSmartLight && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={smartLightEnabled}
                    className="settings-pref-row"
                    onClick={() => {
                      onToggleSmartLight(!smartLightEnabled);
                      void triggerSelectionHaptic();
                    }}
                  >
                    <span className="settings-pref-left">
                      <span className="settings-pref-icon"><Sparkles size={14} strokeWidth={1.75} aria-hidden="true" /></span>
                      <span className="settings-pref-title">Smart Light</span>
                    </span>
                    <span className="settings-pref-switch" aria-hidden="true" />
                  </button>
                )}

                <button
                  type="button"
                  role="switch"
                  aria-checked={mirrorCamera}
                  className="settings-pref-row"
                  onClick={() => {
                    onToggleMirror(!mirrorCamera);
                    void triggerSelectionHaptic();
                  }}
                >
                  <span className="settings-pref-left">
                    <span className="settings-pref-icon"><FlipHorizontal2 size={14} strokeWidth={1.75} aria-hidden="true" /></span>
                    <span className="settings-pref-title">Mirror Front</span>
                  </span>
                  <span className="settings-pref-switch" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  role="switch"
                  aria-checked={doubleExposure}
                  className="settings-pref-row"
                  onClick={() => {
                    onToggleDoubleExposure(!doubleExposure);
                    void triggerSelectionHaptic();
                  }}
                >
                  <span className="settings-pref-left">
                    <span className="settings-pref-icon"><Layers2 size={14} strokeWidth={1.75} aria-hidden="true" /></span>
                    <span className="settings-pref-title">Double Exposure</span>
                  </span>
                  <span className="settings-pref-switch" aria-hidden="true" />
                </button>

                {doubleExposure && (
                  <button
                    type="button"
                    className="settings-pref-row"
                    onClick={() => {
                      onCycleDoubleBlend();
                      void triggerSelectionHaptic();
                    }}
                  >
                    <span className="settings-pref-left">
                      <span className="settings-pref-icon"><Sparkles size={14} strokeWidth={1.75} aria-hidden="true" /></span>
                      <span className="settings-pref-title">Blend Mode</span>
                    </span>
                    <span className="settings-pref-pill" data-active="">
                      {doubleBlend === "soft-light" ? "Soft Light" : doubleBlend === "lighten" ? "Lighten" : "Screen"}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  role="switch"
                  aria-checked={soundEnabled}
                  className="settings-pref-row"
                  onClick={() => {
                    onToggleSound(!soundEnabled);
                    void triggerSelectionHaptic();
                  }}
                >
                  <span className="settings-pref-left">
                    <span className="settings-pref-icon">
                      {soundEnabled ? <Volume2 size={14} strokeWidth={1.75} aria-hidden="true" /> : <VolumeX size={14} strokeWidth={1.75} aria-hidden="true" />}
                    </span>
                    <span className="settings-pref-title">Shutter Sound</span>
                  </span>
                  <span className="settings-pref-switch" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  role="switch"
                  aria-checked={hapticsEnabled}
                  className="settings-pref-row"
                  onClick={() => {
                    onToggleHaptics(!hapticsEnabled);
                    void triggerSelectionHaptic();
                  }}
                >
                  <span className="settings-pref-left">
                    <span className="settings-pref-icon"><Vibrate size={14} strokeWidth={1.75} aria-hidden="true" /></span>
                    <span className="settings-pref-title">Haptics</span>
                  </span>
                  <span className="settings-pref-switch" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  role="switch"
                  aria-checked={preserveCameraSettings}
                  className="settings-pref-row"
                  onClick={() => {
                    onTogglePreserveCameraSettings(!preserveCameraSettings);
                    void triggerSelectionHaptic();
                  }}
                >
                  <span className="settings-pref-left">
                    <span className="settings-pref-icon"><BookmarkPlus size={14} strokeWidth={1.75} aria-hidden="true" /></span>
                    <span className="settings-pref-title">Preserve Settings</span>
                  </span>
                  <span className="settings-pref-switch" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="settings-prefs-section">
              <p className="settings-prefs-label">Roll &amp; Output</p>
              <div className="settings-prefs-card">
                <button
                  type="button"
                  role="switch"
                  aria-checked={highResExport}
                  className="settings-pref-row"
                  onClick={() => {
                    onToggleHighResExport(!highResExport);
                    void triggerSelectionHaptic();
                  }}
                >
                  <span className="settings-pref-left">
                    <span className="settings-pref-icon"><Sparkles size={14} strokeWidth={1.75} aria-hidden="true" /></span>
                    <span className="settings-pref-copy">
                      <span className="settings-pref-title">
                        Photo Quality {!hasPro && <em className="capture-moat-badge">PRO</em>}
                      </span>
                      <span className="settings-pref-sub">
                        {highResExport ? "24/48 MP Ultra-HD (Pro)" : "12 MP HD (Standard)"}
                      </span>
                    </span>
                  </span>
                  <span className="settings-pref-right">
                    <span className="settings-pref-value" data-active={highResExport || undefined}>
                      {highResExport ? "Ultra-HD" : "12 MP HD"}
                    </span>
                    <span className="settings-pref-switch" aria-hidden="true" />
                  </span>
                </button>

                {onChangeExportFormat && (
                  <div className="settings-pref-row">
                    <span className="settings-pref-left">
                      <span className="settings-pref-icon"><Sparkles size={14} strokeWidth={1.75} aria-hidden="true" /></span>
                      <span className="settings-pref-copy">
                        <span className="settings-pref-title">Export Format</span>
                        <span className="settings-pref-sub">{exportFormatHint}</span>
                      </span>
                    </span>
                    <div className="settings-pref-segment" role="group" aria-label="Export Format">
                      {(["heic", "jpeg", "png"] as const).map((fmt) => (
                        <button
                          key={fmt}
                          type="button"
                          aria-pressed={exportFormat === fmt}
                          aria-label={`Export Format ${fmt.toUpperCase()}`}
                          title={fmt === "heic" ? "HEIC (Recommended · HDR)" : fmt.toUpperCase()}
                          onClick={() => {
                            if (exportFormat !== fmt) {
                              onChangeExportFormat(fmt);
                              void triggerSelectionHaptic();
                            }
                          }}
                        >
                          {fmt.toUpperCase()}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {onToggleAutoSaveToPhotos && (
                  <div className="settings-pref-row">
                    <span className="settings-pref-left">
                      <span className="settings-pref-icon"><Download size={14} strokeWidth={1.75} aria-hidden="true" /></span>
                      <span className="settings-pref-title">Auto-Save</span>
                    </span>
                    <div className="settings-pref-segment" role="group" aria-label="Auto-Save destination">
                      <button
                        type="button"
                        aria-pressed={!autoSaveToPhotos}
                        aria-label="Auto-Save Roll"
                        onClick={() => {
                          if (autoSaveToPhotos) {
                            onToggleAutoSaveToPhotos(false);
                            void triggerSelectionHaptic();
                          }
                        }}
                      >
                        Roll
                      </button>
                      <button
                        type="button"
                        aria-pressed={autoSaveToPhotos}
                        aria-label="Auto-Save Photos"
                        onClick={() => {
                          if (!autoSaveToPhotos) {
                            onToggleAutoSaveToPhotos(true);
                            void triggerSelectionHaptic();
                          }
                        }}
                      >
                        Photos
                      </button>
                    </div>
                  </div>
                )}

                {onTogglePuristRollMode && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={puristRollMode}
                    className="settings-pref-row"
                    onClick={() => {
                      onTogglePuristRollMode(!puristRollMode);
                      void triggerSelectionHaptic();
                    }}
                  >
                    <span className="settings-pref-left">
                      <span className="settings-pref-icon"><Film size={14} strokeWidth={1.75} aria-hidden="true" /></span>
                      <span className="settings-pref-title">Purist 24-Roll</span>
                    </span>
                    <span className="settings-pref-switch" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>

            {usingNativeIos && (onToggleCaptureProfile || onToggleNativePreview) && (
              <div className="settings-prefs-section">
                <p className="settings-prefs-label">Engine</p>
                <div className="settings-prefs-card">
                  {onToggleCaptureProfile && (
                    <button
                      type="button"
                      className="settings-pref-row"
                      aria-pressed={captureProfile === "superraw" || captureProfile === "raw" || captureProfile === "proraw"}
                      onClick={cycleCaptureProfile}
                    >
                      <span className="settings-pref-left">
                        <span className="settings-pref-icon"><Scan size={14} strokeWidth={1.75} aria-hidden="true" /></span>
                        <span className="settings-pref-copy">
                          <span className="settings-pref-title">Capture Pipeline</span>
                          <span className="settings-pref-sub">{captureProfileHint}</span>
                        </span>
                      </span>
                      <span
                        className="settings-pref-pill"
                        data-active={captureProfile === "superraw" || captureProfile === "raw" || captureProfile === "proraw" || undefined}
                      >
                        {captureProfileLabel}
                      </span>
                    </button>
                  )}

                  {onToggleNativePreview && (
                    <button
                      type="button"
                      role="switch"
                      aria-checked={nativePreview}
                      className="settings-pref-row"
                      onClick={() => {
                        onToggleNativePreview(!nativePreview);
                        void triggerSelectionHaptic();
                      }}
                    >
                      <span className="settings-pref-left">
                        <span className="settings-pref-icon"><Aperture size={14} strokeWidth={1.75} aria-hidden="true" /></span>
                        <span className="settings-pref-title">Metal Viewfinder</span>
                      </span>
                      <span className="settings-pref-right">
                        <span className="settings-pref-value" data-active={nativePreview || undefined}>
                          {nativePreview ? "60fps" : "Canvas"}
                        </span>
                        <span className="settings-pref-switch" aria-hidden="true" />
                      </span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <nav className="settings-mode-rail" aria-label="Settings categories">
        {railTabs.map(({ id, label, Icon, dot }) => (
          <button
            key={id}
            type="button"
            aria-pressed={mode === id}
            data-modified={dot || undefined}
            onClick={() => {
              setMode(id);
              void triggerSelectionHaptic();
            }}
          >
            <Icon size={14} strokeWidth={1.7} aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </nav>
    </section>
  );
}
