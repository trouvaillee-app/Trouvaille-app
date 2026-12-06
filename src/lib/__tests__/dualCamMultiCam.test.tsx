// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DateStampSettings, FilmRollSession } from "@/types";
import type { CameraLookLayer } from "@/lib/cameraLooks";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const startDualCameraMock = vi.fn().mockResolvedValue({
  active: true,
  multiCam: true,
  hasAudio: true,
  rearWidth: 1920,
  rearHeight: 1080,
  frontWidth: 1280,
  frontHeight: 720,
});
const stopDualCameraMock = vi.fn().mockResolvedValue({ stopped: true });
const setDualCameraConfigMock = vi.fn().mockResolvedValue({ updated: true });
const startDualRecordingMock = vi.fn().mockResolvedValue({
  started: true,
  hasAudio: true,
  codec: "hevc",
});
const stopDualRecordingMock = vi.fn().mockResolvedValue({
  filePath: "/var/mobile/Containers/Data/Documents/videos/dual-test.mp4",
  webPath: "capacitor://localhost/_capacitor_file_/videos/dual-test.mp4",
  posterDataUrl: "data:image/jpeg;base64,/9j/4AAQ",
  durationSec: 4.2,
  width: 1080,
  height: 1920,
  fps: 30,
  hasAudio: true,
  codec: "hevc",
});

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
  setNativeLivePhotoEnabled: vi.fn().mockResolvedValue({ enabled: false, supported: false }),
  setNativeTorch: vi.fn().mockResolvedValue({ enabled: false }),
  setNativeVideoEffects: vi.fn().mockResolvedValue(undefined),
  setNativeWhiteBalanceKelvin: vi.fn().mockResolvedValue({ kelvin: 5200, tint: 0, locked: false }),
  startNativeVideoRecording: vi.fn().mockResolvedValue({ started: false }),
  stopNativeVideoRecording: vi.fn().mockResolvedValue({}),
  startDualCamera: (opts?: unknown) => startDualCameraMock(opts),
  stopDualCamera: () => stopDualCameraMock(),
  setDualCameraConfig: (opts: unknown) => setDualCameraConfigMock(opts),
  startDualRecording: (opts: unknown) => startDualRecordingMock(opts),
  stopDualRecording: () => stopDualRecordingMock(),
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
      rawAvailable: false,
      bayerRawAvailable: false,
      proRawAvailable: false,
      livePhotoSupported: true,
      multiCamSupported: true,
    }),
    stop: vi.fn().mockResolvedValue(undefined),
    addListener: vi.fn().mockResolvedValue({ remove: vi.fn().mockResolvedValue(undefined) }),
    setExposureBias: vi.fn().mockResolvedValue({ ev: 0 }),
    setZoom: vi.fn().mockResolvedValue({ zoom: 1 }),
    setNativePreview: vi.fn().mockResolvedValue({ active: true, metalPipeline: true }),
    setNativePreviewLook: vi.fn().mockResolvedValue(undefined),
    capturePhoto: vi.fn().mockResolvedValue({}),
    switchCamera: vi.fn().mockResolvedValue({}),
  },
}));

vi.mock("@/lib/haptics", () => ({
  triggerHaptic: vi.fn().mockResolvedValue(undefined),
  triggerMechanicalDetent: vi.fn().mockResolvedValue(undefined),
  triggerSelectionHaptic: vi.fn().mockResolvedValue(undefined),
  triggerShutterHaptic: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/soundEffects", () => ({
  playDialTick: vi.fn(),
  playFilmAdvance: vi.fn(),
  playShutterSound: vi.fn(),
}));

import { CaptureScreen } from "@/components/CaptureScreen";

const baseRoll: FilmRollSession = {
  id: "roll-dual-1",
  stock: "aster-400",
  frameIds: [],
  frameLimit: 24,
  status: "active",
  createdAt: new Date().toISOString(),
};

const baseDateStamp: DateStampSettings = {
  dateStamp: false,
  dateStyle: "dot",
  dateColor: "amber",
  datePosition: "bottom-right",
};

describe("Tahap 3 Dual Cam Vlog Mode (AVCaptureMultiCamSession & Metal Compositor)", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    vi.clearAllMocks();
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

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it("registers TrouvailleMultiCam.metal & TrouvailleMultiCamController.swift across all 4 pbxproj sections", () => {
    const pbx = readFileSync(resolve(process.cwd(), "ios/App/App.xcodeproj/project.pbxproj"), "utf8");
    for (const file of ["TrouvailleMultiCam.metal", "TrouvailleMultiCamController.swift"]) {
      expect(pbx).toContain(`${file} in Sources`);
      expect(pbx).toContain(`path = ${file}; sourceTree = "<group>";`);
      expect(pbx).toContain(`/* ${file} */,`);
    }
  });

  it("enforces Apple AVCaptureMultiCamSession safety contracts & Metal compositor uniformity", () => {
    const swift = readFileSync(
      resolve(process.cwd(), "ios/App/App/TrouvailleMultiCamController.swift"),
      "utf8",
    );
    expect(swift).toContain("AVCaptureMultiCamSession.isMultiCamSupported");
    expect(swift).toContain("addInputWithNoConnections");
    expect(swift).toContain("addOutputWithNoConnections");
    expect(swift).toContain("AVCaptureConnection(inputPorts:");
    expect(swift).toContain("session.hardwareCost");
    expect(swift).toContain("session.systemPressureCost");
    expect(swift).toContain("alwaysDiscardsLateVideoFrames = true");
    expect(swift).toContain("kCVPixelFormatType_32BGRA");
    expect(swift).toContain("struct TrouvailleMultiCamUniforms");

    const metal = readFileSync(resolve(process.cwd(), "ios/App/App/TrouvailleMultiCam.metal"), "utf8");
    expect(metal).toContain("struct TrouvailleMultiCamUniforms");
    expect(metal).toContain("kernel void multicam_compose_grade");
    expect(metal).toContain("multicamApplyTonePad");
    expect(metal).toContain("multicamAspectFillUV");
  });

  it("switches to Dual mode, updates PiP/Circle/Split/Corner/Swap config, and records dual vlog clip", async () => {
    const capturedVideos: Array<{ videoUri: string; width: number; height: number; fps: number }> = [];

    function Harness() {
      const [looks, setLooks] = useState<CameraLookLayer[]>([]);
      return (
        <CaptureScreen
          activeRoll={baseRoll}
          resumeCamera
          onCameraConnected={() => undefined}
          onCaptureFrame={() => undefined}
          onCaptureVideo={(clip) => {
            const videoUri = clip.videoUri ?? "";
            capturedVideos.push({
              videoUri,
              width: clip.videoMeta.width,
              height: clip.videoMeta.height,
              fps: clip.videoMeta.fps,
            });
            return {
              id: "vid-dual-1",
              rollId: baseRoll.id,
              createdAt: new Date().toISOString(),
              source: "capture",
              mediaType: "video",
              originalDataUrl: clip.posterDataUrl,
              recipe: clip.recipe,
              videoUri,
              videoMeta: clip.videoMeta,
            };
          }}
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
          cameraDateStamp={baseDateStamp}
          onChangeDateStamp={() => undefined}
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

    await act(async () => {
      root.render(<Harness />);
    });
    for (let i = 0; i < 6; i += 1) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 15));
      });
    }

    const dualBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Dual",
    );
    expect(dualBtn).toBeDefined();

    await act(async () => {
      dualBtn?.click();
    });
    for (let i = 0; i < 6; i += 1) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 15));
      });
    }

    expect(startDualCameraMock).toHaveBeenCalledWith({
      layout: "pip",
      corner: "tr",
      swapped: false,
    });
    expect(container.textContent).toContain("1080p · 30fps");

    const layoutBtn = container.querySelector<HTMLButtonElement>('button[aria-label^="Dual layout:"]');
    const cornerBtn = container.querySelector<HTMLButtonElement>('button[aria-label^="PiP corner:"]');
    const swapBtn = container.querySelector<HTMLButtonElement>(
      '.capture-dual-capsule button[aria-label="Swap primary and secondary cameras"]',
    );
    expect(layoutBtn?.textContent).toBe("PiP");
    expect(cornerBtn?.textContent).toBe("TR");

    await act(async () => {
      layoutBtn?.click();
      cornerBtn?.click();
      swapBtn?.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 15));
    });

    expect(setDualCameraConfigMock).toHaveBeenLastCalledWith({
      layout: "circle",
      corner: "tl",
      swapped: true,
    });

    const shutterBtn = container.querySelector<HTMLButtonElement>(".capture-shutter");
    expect(shutterBtn?.className).toContain("is-video");

    await act(async () => {
      shutterBtn?.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 15));
    });
    expect(startDualRecordingMock).toHaveBeenCalledWith({ withAudio: true });

    await act(async () => {
      shutterBtn?.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(stopDualRecordingMock).toHaveBeenCalledTimes(1);
    expect(capturedVideos).toEqual([
      {
        videoUri: "capacitor://localhost/_capacitor_file_/videos/dual-test.mp4",
        width: 1080,
        height: 1920,
        fps: 30,
      },
    ]);
  });
});
