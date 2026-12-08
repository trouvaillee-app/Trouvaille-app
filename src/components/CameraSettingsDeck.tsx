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
  Droplet,
  Eclipse,
  Film,
  Flame,
  FlipHorizontal2,
  Gauge,
  Focus,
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
  MeteringMode,
  RecipeValues,
  WhiteBalancePreset,
} from "@/types";
import { triggerMechanicalDetent, triggerSelectionHaptic } from "@/lib/haptics";
import { playDialTick } from "@/lib/soundEffects";
import { VIDEO_PRESETS, type VideoPreset } from "@/lib/videoPresets";

export type SettingsMode = "video" | "wb" | "ev" | "depth" | "timer" | "guides" | "tune" | "pro" | "prefs";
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

const CAPTURE_DEPTH_PRESETS = [
  { label: "Off", value: 16 },
  { label: "f/5.6", value: 5.6 },
  { label: "f/2.8", value: 2.8 },
  { label: "f/1.8", value: 1.8 },
  { label: "f/1.4", value: 1.4 },
] as const;

function captureDepthSliderFromAperture(aperture: number): number {
  const clamped = Math.max(1.4, Math.min(16, aperture));
  const norm = (Math.log2(16) - Math.log2(clamped)) / (Math.log2(16) - Math.log2(1.4));
  return Math.round(Math.max(0, Math.min(100, norm * 100)));
}

function captureDepthApertureFromSlider(pct: number): number {
  if (pct <= 1) return 16;
  const clamped = Math.max(0, Math.min(100, pct)) / 100;
  const raw = Math.pow(2, Math.log2(16) - clamped * (Math.log2(16) - Math.log2(1.4)));
  return Math.max(1.4, Math.min(16, Math.round(raw * 10) / 10));
}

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
  showFocalTag?: boolean;
  onToggleFocalTag?: (enabled: boolean) => void;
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
  exportFormat?: ExportFormat;
  onChangeExportFormat?: (format: ExportFormat) => void;
  puristRollMode?: boolean;
  onTogglePuristRollMode?: (enabled: boolean) => void;
  autoSaveToPhotos?: boolean;
  onToggleAutoSaveToPhotos?: (enabled: boolean) => void;
  hdrFilm?: boolean;
  onToggleHdrFilm?: (enabled: boolean) => void;
  wideColor?: boolean;
  onToggleWideColor?: (enabled: boolean) => void;
  preserveCameraSettings: boolean;
  onTogglePreserveCameraSettings: (enabled: boolean) => void;
  usingNativeIos?: boolean;
  captureProfile?: CaptureProfileMode;
  rawCaptureSupported?: boolean;
  proRawSupported?: boolean;
  isFrontCamera?: boolean;
  onChangeCaptureProfile?: (profile: CaptureProfileMode) => void;
  maxPhotoMegapixels?: number;
  photoResolution?: 24 | 48;
  activePhotoResolution?: 12 | 24 | 48;
  onChangePhotoResolution?: (mp: 24 | 48) => void;
  onSelectStandardResolution?: () => void;
  constantColorSupported?: boolean;
  flashStyle?: "film" | "true-color";
  onChangeFlashStyle?: (style: "film" | "true-color") => void;
  meteringMode?: MeteringMode;
  onChangeMeteringMode?: (mode: MeteringMode) => void;
  captureDepthAperture?: number;
  onChangeCaptureDepthAperture?: (aperture: number) => void;
  depthHardwareActive?: boolean;
  initialMode?: SettingsMode;
  focusPeaking?: boolean;
  onToggleFocusPeaking?: (enabled: boolean) => void;
  manualFocus?: number | null;
  onChangeManualFocus?: (lensPosition: number | null) => void;
  minIso?: number;
  maxIso?: number;
  minExposureDurationSec?: number;
  maxExposureDurationSec?: number;
  manualIso?: number | null;
  manualShutterSec?: number | null;
  manualKelvin?: number | null;
  manualTint?: number;
  telemetry?: {
    iso?: number;
    exposureDurationSec?: number;
    kelvin?: number;
    evBias?: number;
  };
  onChangeManualIso?: (iso: number | null) => void;
  onChangeManualShutter?: (durationSec: number | null) => void;
  onChangeManualWb?: (kelvin: number | null, tint?: number) => void;
  videoMode?: boolean;
  activeVideoPresetId?: string;
  onSelectVideoPreset?: (preset: VideoPreset) => void;
  videoGateWeave?: boolean;
  onToggleVideoGateWeave?: (enabled: boolean) => void;
  videoShutterFlicker?: boolean;
  onToggleVideoShutterFlicker?: (enabled: boolean) => void;
  autoMotion180?: boolean;
  onToggleAutoMotion180?: (enabled: boolean) => void;
  appleLogSupported?: boolean;
  appleLog?: boolean;
  onToggleAppleLog?: (enabled: boolean) => void;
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

function formatShutterSpeed(sec?: number | null): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return "—";
  if (sec >= 0.45) return `${sec.toFixed(1)}s`;
  return `1/${Math.max(1, Math.round(1 / sec))}s`;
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
    showFocalTag: _showFocalTag,
    onToggleFocalTag: _onToggleFocalTag,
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
    exportFormat = "heic",
    onChangeExportFormat,
    puristRollMode = false,
    onTogglePuristRollMode,
    autoSaveToPhotos = false,
    onToggleAutoSaveToPhotos,
    hdrFilm = false,
    onToggleHdrFilm,
    wideColor = false,
    onToggleWideColor,
    preserveCameraSettings,
    onTogglePreserveCameraSettings,
    usingNativeIos = false,
    captureProfile = "natural",
    rawCaptureSupported = false,
    proRawSupported = false,
    isFrontCamera = false,
    onChangeCaptureProfile,
    maxPhotoMegapixels = 0,
    photoResolution = 48,
    activePhotoResolution,
    onChangePhotoResolution,
    onSelectStandardResolution,
    constantColorSupported = false,
    flashStyle = "film",
    onChangeFlashStyle,
    meteringMode = "matrix",
    onChangeMeteringMode,
    captureDepthAperture = 16,
    onChangeCaptureDepthAperture,
    depthHardwareActive = true,
    initialMode,
    focusPeaking = false,
    onToggleFocusPeaking,
    manualFocus = null,
    onChangeManualFocus,
    minIso = 50,
    maxIso = 3200,
    minExposureDurationSec = 1 / 8000,
    maxExposureDurationSec = 0.5,
    manualIso = null,
    manualShutterSec = null,
    manualKelvin = null,
    manualTint = 0,
    telemetry,
    onChangeManualIso,
    onChangeManualShutter,
    onChangeManualWb,
    videoMode = false,
    activeVideoPresetId,
    onSelectVideoPreset,
    videoGateWeave = false,
    onToggleVideoGateWeave,
    videoShutterFlicker = false,
    onToggleVideoShutterFlicker,
    autoMotion180 = true,
    onToggleAutoMotion180,
    appleLogSupported = false,
    appleLog = false,
    onToggleAppleLog,
    onSaveLook,
    onImportPhoto,
    onOpenTemplates,
    onTryStudio,
  } = props;

  const [mode, setMode] = useState<SettingsMode>(() => initialMode ?? (videoMode ? "video" : "wb"));
  const captureDepthActive = captureDepthAperture < 15.8;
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
    if (appleLogSupported && appleLog) parts.push("LOG");
    return parts.length > 0 ? parts.join(" · ") : "CINEMA";
  })();

  const safeMinIso = Math.max(16, minIso);
  const safeMaxIso = Math.max(safeMinIso * 2, maxIso);
  const safeMinShutter = Math.max(1 / 8000, Math.min(minExposureDurationSec, 1 / 4));
  const safeMaxShutter = Math.max(safeMinShutter * 2, Math.min(0.5, maxExposureDurationSec));
  const isoToSlider = (iso: number) =>
    Math.round(
      (Math.log(Math.max(safeMinIso, Math.min(safeMaxIso, iso)) / safeMinIso) /
        Math.log(safeMaxIso / safeMinIso)) *
        1000,
    );
  const sliderToIso = (val: number) =>
    Math.round(safeMinIso * Math.pow(safeMaxIso / safeMinIso, Math.max(0, Math.min(1000, val)) / 1000));
  const shutterToSlider = (sec: number) =>
    Math.round(
      (Math.log(Math.max(safeMinShutter, Math.min(safeMaxShutter, sec)) / safeMinShutter) /
        Math.log(safeMaxShutter / safeMinShutter)) *
        1000,
    );
  const sliderToShutter = (val: number) =>
    safeMinShutter * Math.pow(safeMaxShutter / safeMinShutter, Math.max(0, Math.min(1000, val)) / 1000);
  const proIsCustom = manualIso !== null || manualShutterSec !== null || manualKelvin !== null;
  const evLockedByManual = manualIso !== null && manualShutterSec !== null;
  const proDisplay = (() => {
    const parts: string[] = [];
    if (manualIso !== null) parts.push(`ISO ${Math.round(manualIso)}`);
    if (manualShutterSec !== null) parts.push(formatShutterSpeed(manualShutterSec).toUpperCase());
    if (manualKelvin !== null) parts.push(`${Math.round(manualKelvin)}K`);
    return parts.length > 0 ? parts.join(" · ") : "AUTO";
  })();

  const modeMeta: Record<SettingsMode, { kicker: string; value: string; modified: boolean; resetLabel: string }> = {
    video: {
      kicker: "MOTION REEL",
      value: videoDisplay,
      modified: Boolean(videoGateWeave || videoShutterFlicker || !autoMotion180 || (appleLogSupported && appleLog)),
      resetLabel: "Reset motion controls to Cinema 24",
    },
    wb: { kicker: "WHITE BALANCE", value: wbDisplay, modified: wbIsCustom, resetLabel: "Reset white balance to Auto" },
    ev: { kicker: "EXPOSURE", value: formatEv(lightOffset), modified: lightOffset !== 0, resetLabel: "Reset exposure to 0.0 EV" },
    depth: {
      kicker: depthHardwareActive ? "OPTICAL DEPTH" : "SUBJECT BOKEH",
      value: captureDepthActive ? `f/${captureDepthAperture.toFixed(1)}` : "OFF",
      modified: captureDepthActive,
      resetLabel: "Turn optical depth off",
    },
    timer: { kicker: "SELF TIMER", value: delay ? `${delay} SEC` : "OFF", modified: delay !== 0, resetLabel: "Turn timer off" },
    guides: {
      kicker: "COMPOSITION",
      value: guidesDisplay,
      modified: guide !== "off" || levelEnabled || histogramEnabled || zebraEnabled || focusPeaking || manualFocus !== null || finderStyle === "rangefinder",
      resetLabel: "Turn guides, peaking and level off",
    },
    tune: { kicker: "LOOK FINE-TUNE", value: `${activeDial.label.toUpperCase()} · ${activeDial.value}`, modified: anyTuneCustom, resetLabel: "Reset all look adjustments" },
    pro: { kicker: "PRO MANUAL", value: proDisplay, modified: proIsCustom, resetLabel: "Reset manual ISO, shutter and Kelvin to Auto" },
    prefs: { kicker: "CAMERA", value: "PREFERENCES", modified: false, resetLabel: "Save current look" },
  };

  const activeMeta = modeMeta[mode];

  const handleAutoOrAction = () => {
    void triggerSelectionHaptic();
    if (mode === "video") {
      onToggleVideoGateWeave?.(false);
      onToggleVideoShutterFlicker?.(false);
      onToggleAutoMotion180?.(true);
      onToggleAppleLog?.(false);
    } else if (mode === "wb") {
      onSelectWbPreset("auto");
    } else if (mode === "ev") {
      onChangeLightOffset(0);
    } else if (mode === "depth") {
      onChangeCaptureDepthAperture?.(16);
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
    } else if (mode === "pro") {
      onChangeManualIso?.(null);
      onChangeManualShutter?.(null);
      onChangeManualWb?.(null, 0);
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
    ...(usingNativeIos && !videoMode && onChangeCaptureDepthAperture
      ? [{ id: "depth" as const, label: "Depth", Icon: Aperture, dot: captureDepthActive }]
      : []),
    { id: "timer", label: "Timer", Icon: Timer, dot: delay > 0 },
    { id: "guides", label: "Guides", Icon: Grid2x2, dot: modeMeta.guides.modified },
    { id: "tune", label: "Tune", Icon: SlidersHorizontal, dot: anyTuneCustom },
    ...(usingNativeIos && !videoMode
      ? [{ id: "pro" as const, label: "Pro", Icon: Gauge, dot: proIsCustom }]
      : []),
    { id: "prefs", label: "Prefs", Icon: Settings2, dot: mirrorCamera || doubleExposure || preserveCameraSettings || puristRollMode || autoSaveToPhotos || hdrFilm || wideColor },
  ];

  const exportFormatHint =
    exportFormat === "heic"
      ? "Best · HDR (~2.5 MB)"
      : exportFormat === "jpeg"
        ? "Universal · HDR"
        : "Lossless · No HDR (~15 MB)";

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
              {usingNativeIos && appleLogSupported && onToggleAppleLog && (
                <button
                  type="button"
                  className="capture-tile capture-tile-wide"
                  aria-pressed={appleLog}
                  onClick={() => {
                    onToggleAppleLog(!appleLog);
                    void triggerSelectionHaptic();
                  }}
                >
                  <Film size={15} strokeWidth={1.65} aria-hidden="true" />
                  <span>Apple Log</span>
                  <small>{appleLog ? "Ungraded" : "Off"}</small>
                </button>
              )}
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
          <>
            {usingNativeIos && onChangeMeteringMode && (
              <div className="settings-pref-row settings-metering-row">
                <span className="settings-pref-left">
                  <span className="settings-pref-copy">
                    <span className="settings-pref-title">Metering</span>
                    <span className="settings-pref-sub">
                      {meteringMode === "highlight"
                        ? "Protects sky, windows & neon from clipping"
                        : "Balanced scene exposure"}
                    </span>
                  </span>
                </span>
                <div className="settings-pref-segment" role="group" aria-label="Metering mode">
                  <button
                    type="button"
                    aria-pressed={meteringMode === "matrix"}
                    onClick={() => {
                      if (meteringMode !== "matrix") {
                        onChangeMeteringMode("matrix");
                        void triggerSelectionHaptic();
                      }
                    }}
                  >
                    Matrix
                  </button>
                  <button
                    type="button"
                    aria-pressed={meteringMode === "highlight"}
                    onClick={() => {
                      if (meteringMode !== "highlight") {
                        onChangeMeteringMode("highlight");
                        void triggerSelectionHaptic();
                      }
                    }}
                  >
                    Highlight
                  </button>
                </div>
              </div>
            )}
            <div className="settings-fine-slider" style={evLockedByManual ? { opacity: 0.45 } : undefined}>
              <div className="settings-fine-labels" aria-hidden="true">
                <span>-2.0</span>
                <span>-1.0</span>
                <label htmlFor={rangeId}>{evLockedByManual ? "Manual ISO & SS" : "0.0"}</label>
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
                  disabled={evLockedByManual}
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
          </>
        )}

        {mode === "depth" && onChangeCaptureDepthAperture && (
          <>
            <div className="develop-depth-presets" role="group" aria-label="Capture depth aperture presets">
              {CAPTURE_DEPTH_PRESETS.map((preset) => {
                const active = preset.value >= 15.8
                  ? !captureDepthActive
                  : Math.abs(captureDepthAperture - preset.value) < 0.15;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    className={`develop-depth-chip${active ? " is-active" : ""}`}
                    aria-pressed={active}
                    onClick={() => {
                      onChangeCaptureDepthAperture(preset.value);
                      void triggerSelectionHaptic();
                    }}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
            <div className="settings-fine-slider">
              <div className="settings-fine-labels" aria-hidden="true">
                <span>Sharp</span>
                <span>{captureDepthActive ? `f/${captureDepthAperture.toFixed(1)}` : "Native"}</span>
                <span>Creamy</span>
              </div>
              <div className="develop-ticks">
                <input
                  className="develop-range"
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={captureDepthSliderFromAperture(captureDepthAperture)}
                  aria-label="Capture depth aperture"
                  aria-valuetext={captureDepthActive ? `f/${captureDepthAperture.toFixed(1)}` : "Off"}
                  onChange={(e) => {
                    const pct = Number(e.target.value);
                    const prevPct = captureDepthSliderFromAperture(captureDepthAperture);
                    if (Math.floor(pct / 4) !== Math.floor(prevPct / 4)) {
                      playDialTick();
                      void triggerMechanicalDetent(0.36);
                    }
                    onChangeCaptureDepthAperture(captureDepthApertureFromSlider(pct));
                  }}
                />
              </div>
            </div>
            <div className="develop-depth-hint-row">
              <span>
                {depthHardwareActive
                  ? "3D optical depth · editable after capture"
                  : "Subject bokeh · editable after capture"}
              </span>
            </div>
          </>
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

        {mode === "pro" && usingNativeIos && !videoMode && (
          <div className="settings-prefs-stack" aria-label="Pro manual controls">
            <div
              className="settings-fine-labels"
              aria-label="Live sensor telemetry"
              style={{ fontVariantNumeric: "tabular-nums" }}
            >
              <span>ISO {Math.round(manualIso ?? telemetry?.iso ?? safeMinIso)}</span>
              <span>{formatShutterSpeed(manualShutterSec ?? telemetry?.exposureDurationSec)}</span>
              <span>{Math.round(manualKelvin ?? telemetry?.kelvin ?? 5200)}K</span>
              <span>
                {typeof telemetry?.evBias === "number"
                  ? `${telemetry.evBias >= 0 ? "+" : ""}${telemetry.evBias.toFixed(1)} EV`
                  : formatEv(lightOffset)}
              </span>
            </div>

            <div className="settings-fine-slider">
              <div className="settings-fine-labels">
                <span>ISO {manualIso !== null ? Math.round(manualIso) : `Auto (${Math.round(telemetry?.iso ?? safeMinIso)})`}</span>
                <button
                  type="button"
                  className="control-quiet"
                  aria-pressed={manualIso === null}
                  onClick={() => {
                    onChangeManualIso?.(null);
                    void triggerSelectionHaptic();
                  }}
                >
                  Auto ISO
                </button>
              </div>
              <div className="develop-ticks">
                <input
                  className="develop-range"
                  type="range"
                  min={0}
                  max={1000}
                  step={5}
                  value={isoToSlider(manualIso ?? telemetry?.iso ?? safeMinIso)}
                  aria-label="Manual ISO"
                  onChange={(e) => {
                    const iso = sliderToIso(Number(e.target.value));
                    playDialTick();
                    void triggerMechanicalDetent(0.32);
                    onChangeManualIso?.(iso);
                  }}
                />
              </div>
            </div>

            <div className="settings-fine-slider">
              <div className="settings-fine-labels">
                <span>
                  Shutter {manualShutterSec !== null ? formatShutterSpeed(manualShutterSec) : `Auto (${formatShutterSpeed(telemetry?.exposureDurationSec)})`}
                </span>
                <button
                  type="button"
                  className="control-quiet"
                  aria-pressed={manualShutterSec === null}
                  onClick={() => {
                    onChangeManualShutter?.(null);
                    void triggerSelectionHaptic();
                  }}
                >
                  Auto SS
                </button>
              </div>
              <div className="develop-ticks">
                <input
                  className="develop-range"
                  type="range"
                  min={0}
                  max={1000}
                  step={5}
                  value={shutterToSlider(manualShutterSec ?? telemetry?.exposureDurationSec ?? 1 / 120)}
                  aria-label="Manual shutter speed"
                  onChange={(e) => {
                    const dur = sliderToShutter(Number(e.target.value));
                    playDialTick();
                    void triggerMechanicalDetent(0.32);
                    onChangeManualShutter?.(dur);
                  }}
                />
              </div>
            </div>

            <div className="settings-fine-slider">
              <div className="settings-fine-labels">
                <span>
                  WB {manualKelvin !== null ? `${Math.round(manualKelvin)}K · ${manualTint >= 0 ? `+${manualTint}` : manualTint}` : `Auto (${Math.round(telemetry?.kelvin ?? 5200)}K)`}
                </span>
                <button
                  type="button"
                  className="control-quiet"
                  aria-pressed={manualKelvin === null}
                  onClick={() => {
                    onChangeManualWb?.(null, 0);
                    void triggerSelectionHaptic();
                  }}
                >
                  Auto WB
                </button>
              </div>
              <div className="develop-ticks">
                <input
                  className="develop-range"
                  type="range"
                  min={2500}
                  max={10000}
                  step={50}
                  value={Math.round(manualKelvin ?? telemetry?.kelvin ?? 5200)}
                  aria-label="Manual white balance Kelvin"
                  onChange={(e) => {
                    const k = Number(e.target.value);
                    playDialTick();
                    void triggerMechanicalDetent(0.32);
                    onChangeManualWb?.(k, manualTint);
                  }}
                />
              </div>
              <div className="develop-ticks">
                <input
                  className="develop-range"
                  type="range"
                  min={-50}
                  max={50}
                  step={1}
                  value={manualTint}
                  aria-label="Manual white balance tint"
                  onChange={(e) => {
                    const t = Number(e.target.value);
                    playDialTick();
                    void triggerMechanicalDetent(t === 0 ? 0.8 : 0.3);
                    onChangeManualWb?.(manualKelvin ?? Math.round(telemetry?.kelvin ?? 5200), t);
                  }}
                />
              </div>
            </div>
          </div>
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

                {usingNativeIos && rawCaptureSupported && onChangeCaptureProfile && (
                  <div className="settings-pref-row">
                    <span className="settings-pref-left">
                      <span className="settings-pref-icon"><Aperture size={14} strokeWidth={1.75} aria-hidden="true" /></span>
                      <span className="settings-pref-copy">
                        <span className="settings-pref-title">Capture</span>
                        <span className="settings-pref-sub">
                          {captureProfile !== "natural"
                            ? isFrontCamera || videoMode
                              ? "Rear photo only"
                              : proRawSupported
                                ? "ProRAW · Rear photo"
                                : "Fusion RAW · 4-frame merge"
                            : "Fast HEIC · Full HDR"}
                        </span>
                      </span>
                    </span>
                    <div className="settings-pref-segment" role="group" aria-label="Capture profile">
                      <button
                        type="button"
                        aria-pressed={captureProfile === "natural"}
                        aria-label="Capture Natural"
                        onClick={() => {
                          if (captureProfile !== "natural") {
                            onChangeCaptureProfile("natural");
                            void triggerSelectionHaptic();
                          }
                        }}
                      >
                        Natural
                      </button>
                      <button
                        type="button"
                        aria-pressed={captureProfile !== "natural"}
                        aria-label="Capture RAW"
                        onClick={() => {
                          const rawMode: CaptureProfileMode = proRawSupported ? "proraw" : "superraw";
                          if (captureProfile !== rawMode) {
                            onChangeCaptureProfile(rawMode);
                            void triggerSelectionHaptic();
                          }
                        }}
                      >
                        {proRawSupported ? "ProRAW" : "Fusion"}
                      </button>
                    </div>
                  </div>
                )}

                {usingNativeIos && maxPhotoMegapixels >= 40 && onChangePhotoResolution && (() => {
                  const displayedResolution: 12 | 24 | 48 = activePhotoResolution ?? photoResolution;
                  const resolutionChoices: readonly (12 | 24 | 48)[] = onSelectStandardResolution ? [12, 24, 48] : [24, 48];
                  return (
                    <div className="settings-pref-row">
                      <span className="settings-pref-left">
                        <span className="settings-pref-icon"><Scan size={14} strokeWidth={1.75} aria-hidden="true" /></span>
                        <span className="settings-pref-copy">
                          <span className="settings-pref-title">Resolution</span>
                          <span className="settings-pref-sub">
                            {displayedResolution === 12
                              ? "12MP · Standard"
                              : displayedResolution === 24
                                ? "24MP · Faster, smaller files"
                                : "48MP · Maximum detail"}
                          </span>
                        </span>
                      </span>
                      <div className="settings-pref-segment" role="group" aria-label="Resolution">
                        {resolutionChoices.map((mp) => (
                          <button
                            key={mp}
                            type="button"
                            aria-pressed={displayedResolution === mp}
                            aria-label={`Resolution ${mp}MP`}
                            onClick={() => {
                              if (displayedResolution !== mp) {
                                if (mp === 12) {
                                  onSelectStandardResolution?.();
                                } else {
                                  onChangePhotoResolution(mp);
                                }
                                void triggerSelectionHaptic();
                              }
                            }}
                          >
                            {mp}MP
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })()}

                {usingNativeIos && constantColorSupported && onChangeFlashStyle && (
                  <div className="settings-pref-row">
                    <span className="settings-pref-left">
                      <span className="settings-pref-icon"><Sun size={14} strokeWidth={1.75} aria-hidden="true" /></span>
                      <span className="settings-pref-copy">
                        <span className="settings-pref-title">Flash color</span>
                        <span className="settings-pref-sub">
                          {flashStyle === "true-color" ? "Constant Color · Neutral skin" : "Film · Xenon point-and-shoot"}
                        </span>
                      </span>
                    </span>
                    <div className="settings-pref-segment" role="group" aria-label="Flash color">
                      <button
                        type="button"
                        aria-pressed={flashStyle === "film"}
                        aria-label="Flash color Film"
                        onClick={() => {
                          if (flashStyle !== "film") {
                            onChangeFlashStyle("film");
                            void triggerSelectionHaptic();
                          }
                        }}
                      >
                        Film
                      </button>
                      <button
                        type="button"
                        aria-pressed={flashStyle === "true-color"}
                        aria-label="Flash color True Color"
                        onClick={() => {
                          if (flashStyle !== "true-color") {
                            onChangeFlashStyle("true-color");
                            void triggerSelectionHaptic();
                          }
                        }}
                      >
                        True Color
                      </button>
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

                {usingNativeIos && onToggleHdrFilm && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={hdrFilm}
                    className="settings-pref-row"
                    onClick={() => {
                      onToggleHdrFilm(!hdrFilm);
                      void triggerSelectionHaptic();
                    }}
                  >
                    <span className="settings-pref-left">
                      <span className="settings-pref-icon"><Sun size={14} strokeWidth={1.75} aria-hidden="true" /></span>
                      <span className="settings-pref-copy">
                        <span className="settings-pref-title">HDR Film</span>
                        <span className="settings-pref-sub">Keep Apple HDR highlights on graded photos</span>
                      </span>
                    </span>
                    <span className="settings-pref-switch" aria-hidden="true" />
                  </button>
                )}

                {onToggleWideColor && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={wideColor}
                    className="settings-pref-row"
                    onClick={() => {
                      onToggleWideColor(!wideColor);
                      void triggerSelectionHaptic();
                    }}
                  >
                    <span className="settings-pref-left">
                      <span className="settings-pref-icon"><Droplet size={14} strokeWidth={1.75} aria-hidden="true" /></span>
                      <span className="settings-pref-copy">
                        <span className="settings-pref-title">Wide Color (P3)</span>
                        <span className="settings-pref-sub">Accurate Display P3 film LUT gamut</span>
                      </span>
                    </span>
                    <span className="settings-pref-switch" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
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
