// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DateStampSettings, FilmRollSession } from "@/types";
import type { CameraLookLayer } from "@/lib/cameraLooks";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const setLivePhotoMock = vi.fn().mockResolvedValue({ enabled: true, supported: true });
let movieReadyListener: ((info: { captureId: string; livePhotoVideoUri: string; livePhotoWebPath?: string; failed?: boolean }) => void) | undefined;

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
  setNativeTonePad: vi.fn().mockResolvedValue(undefined),
  setNativeLivePhotoEnabled: (enabled: boolean) => setLivePhotoMock(enabled),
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
      livePhotoSupported: true,
    }),
    stop: vi.fn().mockResolvedValue(undefined),
    addListener: vi.fn().mockImplementation((eventName: string, cb: never) => {
      if (eventName === "livePhotoMovieReady") {
        movieReadyListener = cb;
      }
      return Promise.resolve({ remove: vi.fn().mockResolvedValue(undefined) });
    }),
    setExposureBias: vi.fn().mockResolvedValue({ ev: 0 }),
    setZoom: vi.fn().mockResolvedValue({ zoom: 1 }),
    setNativePreview: vi.fn().mockResolvedValue({ active: true, metalPipeline: true }),
    setNativePreviewLook: vi.fn().mockResolvedValue(undefined),
    setNativeTonePad: vi.fn().mockResolvedValue(undefined),
    setLivePhotoEnabled: (opts: { enabled: boolean }) => setLivePhotoMock(opts.enabled),
    capturePhoto: vi.fn().mockResolvedValue({
      photoUrl: "trouvaille-cam://photo/live1",
      photoFileUri: "file:///tmp/live1.heic",
      masterFileUri: "file:///tmp/live1.heic",
      previewWebPath: "data:image/jpeg;base64,/9j/4AAQ",
      captureId: "cap_live_1",
      width: 3024,
      height: 4032,
      flashFired: false,
      frontCamera: false,
      rotation: 0,
      livePhotoPending: true,
    }),
  },
}));

describe("Tahap 2 — Native Apple Film Live Photo Pipeline & UI", () => {
  let root: Root | null = null;
  let host: HTMLDivElement | null = null;

  beforeEach(() => {
    movieReadyListener = undefined;
    setLivePhotoMock.mockClear();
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
    if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = vi.fn();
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
    vi.restoreAllMocks();
  });

  it("enforces native iOS Live Photo AVFoundation, MakerApple 17, still-image-time, Depth mutual-exclusion & Xcode contracts", () => {
    const pluginSwift = readFileSync(resolve(process.cwd(), "ios/App/App/TrouvailleCameraPlugin.swift"), "utf8");
    const liveSwift = readFileSync(resolve(process.cwd(), "ios/App/App/TrouvailleLivePhotoPipeline.swift"), "utf8");
    const pbxproj = readFileSync(resolve(process.cwd(), "ios/App/App.xcodeproj/project.pbxproj"), "utf8");

    expect(pbxproj).toContain("TrouvailleLivePhotoPipeline.swift in Sources");
    expect(pluginSwift).toContain('CAPPluginMethod(name: "setLivePhotoEnabled"');
    expect(pluginSwift).toContain("pOut.isLivePhotoCaptureSupported");
    expect(pluginSwift).toContain("pOut.isLivePhotoCaptureEnabled = true");
    expect(pluginSwift).toContain("settings.livePhotoMovieFileURL = liveURL");
    expect(pluginSwift).toContain("if !wantsLivePhoto,");
    expect(pluginSwift).toContain("didFinishRecordingLivePhotoMovieForEventualFileAt");
    expect(pluginSwift).toContain("didFinishProcessingLivePhotoToMovieFileAt");
    expect(pluginSwift).toContain('makerApple["17"] = assetId');
    expect(pluginSwift).toContain(".pairedVideo");
    expect(liveSwift).toContain("com.apple.quicktime.content.identifier");
    expect(liveSwift).toContain("com.apple.quicktime.still-image-time");
    expect(liveSwift).toContain("TrouvailleMetalFilmPipeline");
    expect(liveSwift).toContain("trouvailleAttachDisplayP3ColorMetadata");
  });

  it("places Live Photo directly left of Flash outside + drawer, toggles setNativeLivePhotoEnabled in 1 tap, and attaches livePhotoVideoUri on livePhotoMovieReady", async () => {
    const { CaptureScreen } = await import("@/components/CaptureScreen");
    const onAttachCaptureMetadata = vi.fn();

    function Harness() {
      const [looks, setLooks] = useState<CameraLookLayer[]>([{ kind: "stock" }]);
      const [dateStamp, setDateStamp] = useState<DateStampSettings>({
        dateStamp: false,
        dateStyle: "classic",
        dateColor: "amber",
        datePosition: "bottom-right",
      });
      const roll: FilmRollSession = {
        id: "roll_live",
        stock: "aster-400",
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
          onCaptureFrame={(_url, _rec, _prev, meta) => {
            meta?.onPhotoCreated?.("ph_live_1");
          }}
          onAttachCaptureMetadata={onAttachCaptureMetadata}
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

    const capsule = host.querySelector(".capture-hud-capsule")!;
    const directLiveBtn = capsule.querySelector<HTMLButtonElement>(':scope > button[aria-label="Live Photo"]');
    expect(directLiveBtn).not.toBeNull();
    expect(directLiveBtn?.getAttribute("tabindex")).toBeNull();

    // Toggles Live Photo immediately without expanding '+'
    await act(async () => {
      directLiveBtn!.click();
      await Promise.resolve();
    });
    expect(setLivePhotoMock).toHaveBeenLastCalledWith(true);

    const plusBtn = capsule.querySelector<HTMLButtonElement>(".capture-hud-plus")!;
    await act(async () => {
      plusBtn.click();
    });

    const buttons = Array.from(capsule.querySelectorAll("button"));
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Highlight-Safe Metering",
      "Optical Depth Aperture",
      "Live Photo",
      "Flash: off",
      "Date stamp",
      "Camera settings",
      "Collapse camera controls",
    ]);

    const stageEl = host.querySelector<HTMLDivElement>(".capture-stage")!;
    const frameEl = host.querySelector<HTMLDivElement>(".capture-frame")!;
    vi.spyOn(stageEl, "getBoundingClientRect").mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: 390, bottom: 844, width: 390, height: 844, toJSON: () => ({}),
    });
    vi.spyOn(frameEl, "getBoundingClientRect").mockReturnValue({
      x: 20, y: 120, left: 20, top: 120, right: 370, bottom: 586, width: 350, height: 466, toJSON: () => ({}),
    });

    const shutter = host.querySelector<HTMLButtonElement>('button[aria-label="Shutter"]')!;
    await act(async () => {
      shutter.click();
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 80));
    });

    expect(movieReadyListener).toBeTruthy();
    await act(async () => {
      movieReadyListener!({
        captureId: "cap_live_1",
        livePhotoVideoUri: "file:///tmp/cap_live_1-live.mov",
        livePhotoWebPath: "trouvaille-cam://media/photos/cap_live_1-live.mov",
        failed: false,
      });
    });

    expect(onAttachCaptureMetadata).toHaveBeenCalledWith(
      "ph_live_1",
      expect.objectContaining({
        livePhotoVideoUri: "file:///tmp/cap_live_1-live.mov",
        livePhotoWebPath: "trouvaille-cam://media/photos/cap_live_1-live.mov",
        livePhotoDone: true,
      }),
    );
  });
});
