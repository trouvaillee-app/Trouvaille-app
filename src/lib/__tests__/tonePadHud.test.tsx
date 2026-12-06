// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DateStampSettings, FilmRollSession, RecipeValues } from "@/types";
import type { CameraLookLayer } from "@/lib/cameraLooks";
import {
  applyTonePadRgb,
  bakeNativeExportPayload,
  bakeNativePreviewLook,
  computeFilmPixelTransform,
  hasNonNeutralTonePad,
  tonePadCacheKey,
} from "@/lib/filmEngine";
import { createLookRecipe } from "@/lib/cameraLooks";
import { getFilmStock } from "@/lib/filmStocks";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const setNativePreviewLookMock = vi.fn().mockResolvedValue(undefined);
const setNativeTonePadMock = vi.fn().mockResolvedValue(undefined);

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => true,
    getPlatform: () => "ios",
    convertFileSrc: (u: string) => u,
  },
}));

vi.mock("@/lib/nativeCamera", () => ({
  isNativeIosCameraSupported: () => true,
  fetchNativeAsDataUrl: vi.fn().mockResolvedValue(undefined),
  fetchNativeFrameBitmap: vi.fn().mockResolvedValue(null),
  resolveNativeFileSrc: (u: string) => u,
  prepareNativeVideoMode: vi.fn().mockResolvedValue({ ready: true, hasAudio: true }),
  setNativeExposureManual: vi.fn().mockResolvedValue({ iso: 100, exposureDurationSec: 1 / 120, locked: false }),
  setNativeFocusPeaking: vi.fn().mockResolvedValue({ enabled: false }),
  setNativeManualFocus: vi.fn().mockResolvedValue({ lensPosition: 0.5, locked: false, focusPeaking: false }),
  setNativeMeteringMode: vi.fn().mockResolvedValue({ mode: "matrix" }),
  setNativeCaptureProfile: vi.fn().mockResolvedValue({ activeCaptureProfile: "natural" }),
  setNativeScopes: vi.fn().mockResolvedValue({ histogram: false, zebra: false, zebraThreshold: 0.95 }),
  setNativeTonePad: (...args: unknown[]) => setNativeTonePadMock(...args),
  setNativeLivePhotoEnabled: vi.fn().mockResolvedValue({ enabled: false, supported: false }),
  startDualCamera: vi.fn().mockResolvedValue({ active: true, multiCam: true }),
  stopDualCamera: vi.fn().mockResolvedValue({ stopped: true }),
  setDualCameraConfig: vi.fn().mockResolvedValue({ updated: true }),
  startDualRecording: vi.fn().mockResolvedValue({ started: false }),
  stopDualRecording: vi.fn().mockResolvedValue({}),
  setNativeTorch: vi.fn().mockResolvedValue({ enabled: false }),
  setNativeVideoEffects: vi.fn().mockResolvedValue(undefined),
  setNativeWhiteBalanceKelvin: vi.fn().mockResolvedValue({ kelvin: 5200, tint: 0, locked: false }),
  startNativeVideoRecording: vi.fn().mockResolvedValue({ started: false }),
  stopNativeVideoRecording: vi.fn().mockResolvedValue({}),
  setNativeRecordingPaused: vi.fn().mockResolvedValue({ paused: false }),
  captureNativeVideoSnapshot: vi.fn().mockResolvedValue({ photoFileUri: "", photoWebPath: "", previewDataUrl: "", width: 1080, height: 1920 }),
  TrouvailleCamera: {
    start: vi.fn().mockResolvedValue({
      ultraWideAvailable: true,
      maxZoom: 3,
      hasFlash: true,
      hasTorch: true,
      frontCamera: false,
      width: 1080,
      height: 1440,
      photoWidth: 3024,
      photoHeight: 4032,
      rawAvailable: true,
      bayerRawAvailable: true,
      proRawAvailable: false,
    }),
    stop: vi.fn().mockResolvedValue(undefined),
    addListener: vi.fn().mockResolvedValue({ remove: vi.fn().mockResolvedValue(undefined) }),
    setExposureBias: vi.fn().mockResolvedValue({ ev: 0 }),
    setZoom: vi.fn().mockResolvedValue({ zoom: 1 }),
    setNativePreview: vi.fn().mockResolvedValue({ active: true, metalPipeline: true }),
    setNativePreviewLook: (...args: unknown[]) => setNativePreviewLookMock(...args),
    setNativeTonePad: (...args: unknown[]) => setNativeTonePadMock(...args),
  setNativeLivePhotoEnabled: vi.fn().mockResolvedValue({ enabled: false, supported: false }),
  startDualCamera: vi.fn().mockResolvedValue({ active: true, multiCam: true }),
  stopDualCamera: vi.fn().mockResolvedValue({ stopped: true }),
  setDualCameraConfig: vi.fn().mockResolvedValue({ updated: true }),
  startDualRecording: vi.fn().mockResolvedValue({ started: false }),
  stopDualRecording: vi.fn().mockResolvedValue({}),
    capturePhoto: vi.fn().mockResolvedValue({
      photoUrl: "trouvaille-cam://photo/1",
      width: 1080,
      height: 1440,
      flashFired: false,
      frontCamera: false,
      rotation: 0,
    }),
  },
}));

describe("Tahap 1 — Minimal Expandable Top HUD & 60fps 2D Tone Pad", () => {
  let root: Root | null = null;
  let host: HTMLDivElement | null = null;

  beforeEach(() => {
    const mockGrad = { addColorStop: () => undefined };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => ({
      save() {},
      restore() {},
      clearRect() {},
      fillRect() {},
      drawImage() {},
      beginPath() {},
      arc() {},
      fill() {},
      stroke() {},
      createRadialGradient: () => mockGrad,
      createLinearGradient: () => mockGrad,
      createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      putImageData() {},
    }) as unknown as CanvasRenderingContext2D);
    if (!Element.prototype.scrollIntoView) {
      Element.prototype.scrollIntoView = vi.fn();
    }
    if (typeof globalThis.IntersectionObserver === "undefined") {
      vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} unobserve() {} });
    }
    if (typeof globalThis.ResizeObserver === "undefined") {
      vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
    }
  });

  afterEach(() => {
    if (root) {
      act(() => root!.unmount());
      root = null;
    }
    if (host) {
      host.remove();
      host = null;
    }
    setNativePreviewLookMock.mockClear();
    setNativeTonePadMock.mockClear();
    vi.restoreAllMocks();
  });

  it("matches analytic Tone/Warmth/Richness math with pinned endpoints & preserves HDR Gain Map on Original + tonePad", () => {
    expect(hasNonNeutralTonePad(undefined)).toBe(false);
    expect(hasNonNeutralTonePad({ tone: 0, warmth: 0, palette: 0 })).toBe(false);
    expect(hasNonNeutralTonePad({ tone: 12, warmth: -18, palette: 10 })).toBe(true);
    expect(tonePadCacheKey({ tone: 12, warmth: -18, palette: 10 })).toBe("tp:12,-18,10");

    // Neutral passthrough
    expect(applyTonePadRgb(0.5, 0.4, 0.3, { tone: 0, warmth: 0, palette: 0 })).toEqual([0.5, 0.4, 0.3]);

    // Pinned pure black & pure white endpoints (never crushes blacks or clips white)
    expect(applyTonePadRgb(0, 0, 0, { tone: -80, warmth: 90, palette: 40 })).toEqual([0, 0, 0]);
    expect(applyTonePadRgb(1, 1, 1, { tone: 80, warmth: -90, palette: 40 })).toEqual([1, 1, 1]);

    // Positive tone lifts midtones; negative tone pulls midtones deeper
    const airy = applyTonePadRgb(0.5, 0.5, 0.5, { tone: 75, warmth: 0, palette: 0 });
    const moody = applyTonePadRgb(0.5, 0.5, 0.5, { tone: -75, warmth: 0, palette: 0 });
    expect(airy[0]).toBeGreaterThan(0.5);
    expect(moody[0]).toBeLessThan(0.5);

    // Warmth shifts R > B when warm, B > R when cool
    const warm = applyTonePadRgb(0.5, 0.5, 0.5, { tone: 0, warmth: 80, palette: 0 });
    const cool = applyTonePadRgb(0.5, 0.5, 0.5, { tone: 0, warmth: -80, palette: 0 });
    expect(warm[0]).toBeGreaterThan(warm[2]);
    expect(cool[2]).toBeGreaterThan(cool[0]);

    // Original + tonePad disables raw pass-through while keeping Apple/ISO HDR Gain Map at 0.85
    const pureOrig = createLookRecipe("aster-400", { kind: "original" }, false);
    const padOrig: RecipeValues = { ...pureOrig, tonePad: { tone: 15, warmth: 30, palette: 10 } };
    const exportPayload = bakeNativeExportPayload(padOrig);
    expect(exportPayload.isOriginalPassThrough).toBe(false);
    expect(exportPayload.gainMapScale).toBe(0.85);
    expect(exportPayload.lutFloat32Base64).toBeTruthy();

    // Preview LUT builder with includeTonePad: false stays bit-identical across tonePad edits (0-lag live drag!)
    const bakedNeutral = bakeNativePreviewLook(pureOrig, { includeTonePad: false });
    const bakedWithPadExcluded = bakeNativePreviewLook(padOrig, { includeTonePad: false });
    expect(bakedWithPadExcluded.key).toBe(bakedNeutral.key);
    expect(bakedWithPadExcluded.cubeBase64).toBe(bakedNeutral.cubeBase64);

    // CPU pixel transform reflects tonePad consistently
    const stock = getFilmStock("aster-400");
    const pxNeutral = computeFilmPixelTransform(128, 128, 128, 0.5, 0.5, pureOrig, stock, 1, false);
    const pxWarm = computeFilmPixelTransform(128, 128, 128, 0.5, 0.5, padOrig, stock, 1, false);
    expect(pxWarm[0]).toBeGreaterThan(pxNeutral[0]);
    expect(pxWarm[2]).toBeLessThan(pxNeutral[2]);
  });

  it("renders minimal 3-icon collapsed Top HUD -> expands left in exact [HL, f/x, Flash, Date Stamp, Control, +] order & updates tonePad live without rebuilding LUT", async () => {
    const { CaptureScreen } = await import("@/components/CaptureScreen");

    function Harness({ stock = "aster-400" }: { stock?: FilmRollSession["stock"] }) {
      const [looks, setLooks] = useState<CameraLookLayer[]>([{ kind: "stock" }]);
      const [dateStamp, setDateStamp] = useState<DateStampSettings>({
        dateStamp: false,
        dateStyle: "classic",
        dateColor: "amber",
        datePosition: "bottom-right",
      });
      const roll: FilmRollSession = {
        id: `roll_${stock}`,
        stock,
        frameIds: [],
        frameLimit: 24,
        status: "active",
        createdAt: "2026-12-06T00:00:00Z",
      };
      return (
        <CaptureScreen
          activeRoll={roll}
          resumeCamera={true}
          onCameraConnected={() => undefined}
          onCaptureFrame={() => undefined}
          capturedForPreset={0}
          capturedSlotPhotos={[]}
          onRetakeFrameSlot={() => undefined}
          looks={looks}
          onChangeLooks={setLooks}
          dualPreset={false}
          hasPro={true}
          onToggleDualPreset={() => undefined}
          soundEnabled={false}
          onToggleSound={() => undefined}
          hapticsEnabled={false}
          onToggleHaptics={() => undefined}
          showFocalTag={false}
          onToggleShowFocalTag={() => undefined}
          cameraDateStamp={dateStamp}
          onChangeDateStamp={(next) => setDateStamp((prev) => ({ ...prev, ...next }))}
          highResExport={false}
          preserveCameraSettings={false}
          onTogglePreserveCameraSettings={() => undefined}
          onChangeSavedCameraPrefs={() => undefined}
          savedLooks={[]}
          pinnedStocks={[]}
          onTogglePinStock={() => undefined}
          onSaveLook={() => undefined}
          onDeleteSavedLook={() => undefined}
          onChangeFramePreset={() => undefined}
          onPreviewFramePreset={() => undefined}
          onTryStudio={() => undefined}
          onImportPhoto={() => undefined}
          onRequestSwitchStock={() => ({ requiresConfirm: false, activeFrameCount: 0, parkedMatchFrameCount: 0 })}
          onConfirmSwitchStock={() => undefined}
          onOpenContactSheet={() => undefined}
          onOpenRoll={() => undefined}
          onOpenTemplates={() => undefined}
        />
      );
    }

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(<Harness />);
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 120));
    });

    // No Fusion Layers pill in Top HUD
    expect(host.querySelector(".capture-profile-pill")).toBeNull();

    const capsule = host.querySelector(".capture-hud-capsule")!;
    expect(capsule).toBeTruthy();
    expect(capsule.classList.contains("is-expanded")).toBe(false);

    // Drawers collapsed initially
    const drawers = Array.from(capsule.querySelectorAll(".capture-hud-drawer"));
    expect(drawers).toHaveLength(2);
    expect(drawers.every((d) => d.getAttribute("aria-hidden") === "true")).toBe(true);

    // Tap '+' to expand leftward
    const plusBtn = capsule.querySelector<HTMLButtonElement>(".capture-hud-plus")!;
    expect(plusBtn.getAttribute("aria-expanded")).toBe("false");
    await act(async () => {
      plusBtn.click();
    });

    expect(capsule.classList.contains("is-expanded")).toBe(true);
    expect(plusBtn.getAttribute("aria-expanded")).toBe("true");
    expect(drawers.every((d) => d.getAttribute("aria-hidden") === "false")).toBe(true);

    // Exact button order inside capsule: HL, f/x, Flash, Date stamp, Camera settings, + (Collapse)
    const buttons = Array.from(capsule.querySelectorAll("button"));
    const labels = buttons.map((b) => b.getAttribute("aria-label"));
    expect(labels).toEqual([
      "Highlight-Safe Metering",
      "Optical Depth Aperture",
      "Flash: off",
      "Date stamp",
      "Camera settings",
      "Collapse camera controls",
    ]);

    // Clear initial LUT setup call count before interacting with Tone Pad
    await act(async () => {
      await new Promise((r) => setTimeout(r, 120));
    });
    setNativePreviewLookMock.mockClear();
    setNativeTonePadMock.mockClear();

    // Open 2D Tone Pad popover
    const padTrigger = host.querySelector<HTMLButtonElement>(".capture-tonepad-trigger")!;
    await act(async () => {
      padTrigger.click();
    });
    const padSurface = host.querySelector<HTMLDivElement>(".tonepad-surface")!;
    expect(padSurface).toBeTruthy();

    // Drag/nudge via keyboard -> sends fast uniform update WITHOUT rebuilding preview LUT
    await act(async () => {
      padSurface.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
      padSurface.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      await new Promise((r) => setTimeout(r, 120));
    });

    expect(setNativeTonePadMock).toHaveBeenLastCalledWith({ tone: 5, warmth: 5, palette: 0 });
    expect(setNativePreviewLookMock).not.toHaveBeenCalled();

    // Reset button returns pad cleanly to zero
    const resetBtn = host.querySelector<HTMLButtonElement>(".tonepad-reset-btn")!;
    await act(async () => {
      resetBtn.click();
      await Promise.resolve();
    });
    expect(setNativeTonePadMock).toHaveBeenLastCalledWith({ tone: 0, warmth: 0, palette: 0 });

    // Re-nudge pad then switch Film Stock -> Apple Photographic Styles discipline auto-resets to (0, 0, 0)
    await act(async () => {
      padSurface.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
      await Promise.resolve();
    });
    expect(setNativeTonePadMock).toHaveBeenLastCalledWith({ tone: 5, warmth: 0, palette: 0 });
    await act(async () => {
      root!.render(<Harness stock="classic-chrome" />);
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 40));
    });
    expect(setNativeTonePadMock).toHaveBeenLastCalledWith({ tone: 0, warmth: 0, palette: 0 });
  });

  it("keeps Metal shader and Swift uniform contracts + setNativeTonePad plugin method in sync", () => {
    const swift = readFileSync(resolve(process.cwd(), "ios/App/App/TrouvailleCameraPlugin.swift"), "utf8");
    const metal = readFileSync(resolve(process.cwd(), "ios/App/App/TrouvailleFilmShaders.metal"), "utf8");

    const swiftStruct = swift.match(/struct TrouvailleFilmUniforms \{[\s\S]*?\}/)?.[0] ?? "";
    const metalStruct = metal.match(/struct TrouvailleFilmUniforms \{[\s\S]*?\}/)?.[0] ?? "";
    expect(swiftStruct).toContain("tonePad");
    expect(metalStruct).toContain("tonePad");

    const tonePadArgs = swift.match(/tonePad:\s*(tonePad|\.zero)/g) ?? [];
    expect(tonePadArgs.length).toBe(4);
    expect(metal).toContain("applyTonePad(rgb, u.tonePad)");
    expect(swift).toContain('CAPPluginMethod(name: "setNativeTonePad"');
    expect(swift).toContain("@objc func setNativeTonePad(_ call: CAPPluginCall)");
  });
});
