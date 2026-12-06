// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DateStampSettings, FilmRollSession } from "@/types";
import type { CameraLookLayer } from "@/lib/cameraLooks";
import {
  clampDualPipPosition,
  DUAL_PIP_DEFAULT_MARGIN_Y,
  DUAL_PIP_MARGIN_X,
  DUAL_PIP_MARGIN_Y,
  DUAL_VIEWFINDER_ASPECT,
  getDefaultDualPipPosition,
  getDualPipNormalizedBox,
} from "@/lib/dualCamGeometry";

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
const startNativeVideoRecordingMock = vi.fn().mockResolvedValue({ started: true });
const stopNativeVideoRecordingMock = vi.fn().mockResolvedValue({
  filePath: "/var/mobile/Containers/Data/Documents/videos/vid-test.mp4",
  webPath: "capacitor://localhost/_capacitor_file_/videos/vid-test.mp4",
  posterDataUrl: "data:image/jpeg;base64,/9j/4AAQ",
  durationSec: 3.1,
  width: 1080,
  height: 1920,
  fps: 24,
  hasAudio: true,
  codec: "hevc10",
});
const setNativeRecordingPausedMock = vi.fn().mockImplementation(async (paused: boolean) => ({ paused }));
const captureNativeVideoSnapshotMock = vi.fn().mockResolvedValue({
  photoFileUri: "file:///var/mobile/Containers/Data/Documents/photos/snap-1-master.jpg",
  photoWebPath: "trouvaille-cam://media/photos/snap-1-master.jpg",
  previewDataUrl: "data:image/jpeg;base64,/9j/SNAP",
  width: 1080,
  height: 1920,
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
  startNativeVideoRecording: (opts: unknown) => startNativeVideoRecordingMock(opts),
  stopNativeVideoRecording: () => stopNativeVideoRecordingMock(),
  setNativeRecordingPaused: (paused: boolean) => setNativeRecordingPausedMock(paused),
  captureNativeVideoSnapshot: () => captureNativeVideoSnapshotMock(),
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
    expect(swift).toContain("let defaultMarginY: Float = marginY");
    expect(swift).toContain("static func clampedPipRect");
    expect(swift).toContain('case "pip": return 0.0');
    expect(swift).toContain("func setRecordingPaused(");
    expect(swift).toContain("func captureSnapshot(");
    expect(swift).toContain("pauseTimeOffset");

    const pluginSwift = readFileSync(
      resolve(process.cwd(), "ios/App/App/TrouvailleCameraPlugin.swift"),
      "utf8",
    );
    expect(pluginSwift).toContain('CAPPluginMethod(name: "setRecordingPaused"');
    expect(pluginSwift).toContain('CAPPluginMethod(name: "captureVideoSnapshot"');
    expect(pluginSwift).toContain("func trouvailleOffsetSampleBuffer(");
    expect(pluginSwift).toContain("func trouvailleWriteVideoSnapshot(");
    expect(pluginSwift).toContain("recordingPauseOffset");

    const metal = readFileSync(resolve(process.cwd(), "ios/App/App/TrouvailleMultiCam.metal"), "utf8");
    expect(metal).toContain("struct TrouvailleMultiCamUniforms");
    expect(metal).toContain("float4 pipRect;");
    expect(metal).toContain("kernel void multicam_compose_grade");
    expect(metal).toContain("multicamApplyTonePad");
    expect(metal).toContain("multicamAspectFillUV");

    const css = readFileSync(resolve(process.cwd(), "src/components/CaptureScreen.reform.css"), "utf8");
    const pipRuleMatch = css.match(/\.capture-screen\s+\.capture-dual-pip-handle\s*\{[^}]+\}/);
    expect(pipRuleMatch?.[0]).toContain("pointer-events: auto;");
    expect(pipRuleMatch?.[0]).toContain("touch-action: none;");
    const tallIdleMatch = css.match(/\.capture-screen\s+\.capture-frame-space\[data-tall-video\]\s*\{[^}]+\}/);
    expect(tallIdleMatch?.[0]).toContain("calc(var(--top-inset) + 50px) 12px calc(var(--bottom-inset) + 178px)");
    const tallRecMatch = css.match(/\.capture-screen\[data-recording\]\s+\.capture-frame-space\[data-tall-video\]\s*\{[^}]+\}/);
    expect(tallRecMatch?.[0]).toContain("calc(var(--top-inset) + 38px) 12px calc(var(--bottom-inset) + 84px)");
  });

  it("computes 1:1 Square default top-right geometry and clamps free drag within safe viewfinder bounds", () => {
    const sqBox = getDualPipNormalizedBox("square");
    expect(sqBox.w).toBeCloseTo(0.34, 4);
    expect(sqBox.h).toBeCloseTo(0.34 * DUAL_VIEWFINDER_ASPECT, 4);
    expect(sqBox.cornerRadiusRatio).toBeCloseTo(0.21, 4);

    const def = getDefaultDualPipPosition("square");
    expect(DUAL_PIP_DEFAULT_MARGIN_Y).toBe(DUAL_PIP_MARGIN_Y);
    expect(def.x).toBeCloseTo(1 - DUAL_PIP_MARGIN_X - sqBox.w / 2, 4);
    expect(def.y).toBeCloseTo(DUAL_PIP_DEFAULT_MARGIN_Y + sqBox.h / 2, 4);

    const centerFree = clampDualPipPosition("square", { x: 0.42, y: 0.58 });
    expect(centerFree.x).toBeCloseTo(0.42, 4);
    expect(centerFree.y).toBeCloseTo(0.58, 4);

    const edgeClamped = clampDualPipPosition("square", { x: 0.01, y: 0.99 });
    expect(edgeClamped.x).toBeCloseTo(DUAL_PIP_MARGIN_X + sqBox.w / 2, 4);
    expect(edgeClamped.y).toBeCloseTo(1 - DUAL_PIP_MARGIN_Y - sqBox.h / 2, 4);
  });

  it("switches to Dual mode with Square default, allows instant PiP drag, Pause/Resume & Instant Photo while recording in Dual & Video modes", async () => {
    const capturedVideos: Array<{ videoUri: string; width: number; height: number; fps: number }> = [];
    const capturedPhotos: Array<{ url: string; photoFileUri?: string }> = [];

    function Harness() {
      const [looks, setLooks] = useState<CameraLookLayer[]>([]);
      return (
        <CaptureScreen
          activeRoll={baseRoll}
          resumeCamera
          onCameraConnected={() => undefined}
          onCaptureFrame={(url, _recipe, _preview, meta) => {
            capturedPhotos.push({ url, photoFileUri: meta?.photoFileUri });
          }}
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
          showFocalTag={true}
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

    expect(container.textContent).not.toContain("26mm");
    expect(container.textContent).not.toContain("28mm");
    expect(container.querySelector(".capture-frame-space")?.hasAttribute("data-tall-video")).toBe(false);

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
      layout: "square",
      pipX: undefined,
      pipY: undefined,
      swapped: false,
    });
    expect(container.textContent).toContain("1080p · 30fps");
    expect(container.textContent).not.toContain("DUAL ·");
    expect(container.querySelector(".capture-frame-space")?.hasAttribute("data-tall-video")).toBe(true);
    expect(container.querySelector('button[aria-label^="PiP corner:"]')).toBeNull();

    const layoutBtn = container.querySelector<HTMLButtonElement>('button[aria-label^="Dual layout:"]');
    const swapBtn = container.querySelector<HTMLButtonElement>(
      '.capture-dual-capsule button[aria-label="Swap primary and secondary cameras"]',
    );
    expect(layoutBtn?.textContent).toBe("Square");

    const frameEl = container.querySelector<HTMLDivElement>(".capture-frame");
    expect(frameEl).not.toBeNull();
    vi.spyOn(frameEl!, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 360,
      height: 640,
      right: 360,
      bottom: 640,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    const pipHandle = container.querySelector<HTMLDivElement>(".capture-dual-pip-handle");
    expect(pipHandle).not.toBeNull();
    const defaultPos = getDefaultDualPipPosition("square");
    const downX = defaultPos.x * 360;
    const downY = defaultPos.y * 640;

    const makePointerEvt = (type: string, clientX: number, clientY: number) => {
      const evt = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0 });
      Object.defineProperty(evt, "pointerId", { value: 1 });
      Object.defineProperty(evt, "pointerType", { value: "touch" });
      Object.defineProperty(evt, "isPrimary", { value: true });
      return evt;
    };

    // Instant WhatsApp-style drag: no hold delay required
    await act(async () => {
      pipHandle!.dispatchEvent(makePointerEvt("pointerdown", downX, downY));
    });

    expect(pipHandle?.className).toContain("is-dragging");
    expect(setDualCameraConfigMock).toHaveBeenCalledWith(
      expect.objectContaining({ layout: "square", dragging: true }),
    );

    await act(async () => {
      pipHandle!.dispatchEvent(makePointerEvt("pointermove", 120, 420));
      await new Promise((r) => setTimeout(r, 25));
    });
    await act(async () => {
      pipHandle!.dispatchEvent(makePointerEvt("pointerup", 120, 420));
      await new Promise((r) => setTimeout(r, 15));
    });

    const lastDragCall = setDualCameraConfigMock.mock.calls.at(-1)?.[0] as {
      layout: string;
      pipX: number;
      pipY: number;
      swapped: boolean;
      dragging: boolean;
    };
    expect(lastDragCall.dragging).toBe(false);
    expect(lastDragCall.pipX).toBeLessThan(0.5);
    expect(lastDragCall.pipY).toBeGreaterThan(0.5);

    await act(async () => {
      layoutBtn?.click();
      swapBtn?.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 15));
    });

    expect(layoutBtn?.textContent).toBe("PiP");
    expect(setDualCameraConfigMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        layout: "pip",
        swapped: true,
        dragging: false,
      }),
    );

    await act(async () => {
      layoutBtn?.click();
    });
    expect(layoutBtn?.textContent).toBe("Circle");

    const shutterBtn = container.querySelector<HTMLButtonElement>(".capture-shutter");
    expect(shutterBtn?.className).toContain("is-video");

    await act(async () => {
      shutterBtn?.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 15));
    });
    expect(startDualRecordingMock).toHaveBeenCalledWith({ withAudio: true });

    // Clean recording HUD: data-recording set, REC pill outside frame, header inert, Pause (left) + Stop (center) + Instant Photo (right)
    const screenEl = container.querySelector<HTMLElement>("main.capture-screen");
    expect(screenEl?.hasAttribute("data-recording")).toBe(true);
    expect(screenEl?.hasAttribute("data-dual")).toBe(true);
    const recPill = container.querySelector(".video-hud-rec-pill");
    expect(recPill).not.toBeNull();
    expect(recPill?.textContent).toContain("REC ");
    expect(container.querySelector(".capture-frame-space .video-hud-rec-pill")).toBeNull();
    const headerEl = container.querySelector<HTMLElement>("header.capture-header");
    expect(headerEl?.hasAttribute("inert")).toBe(true);

    const actionButtons = Array.from(container.querySelectorAll<HTMLButtonElement>(".capture-actions > button"));
    expect(actionButtons.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Pause recording",
      "Stop recording",
      "Take instant photo",
    ]);

    // Pause -> PAUSED pill -> Resume -> REC pill
    await act(async () => {
      actionButtons[0]?.click();
      await new Promise((r) => setTimeout(r, 15));
    });
    expect(setNativeRecordingPausedMock).toHaveBeenLastCalledWith(true);
    expect(container.querySelector(".video-hud-rec-pill")?.textContent).toContain("PAUSED ");
    const resumeBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Resume recording"]');
    expect(resumeBtn).not.toBeNull();

    // Instant Photo while recording (works even while paused!)
    const instantPhotoBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Take instant photo"]');
    await act(async () => {
      instantPhotoBtn?.click();
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(captureNativeVideoSnapshotMock).toHaveBeenCalledTimes(1);
    expect(capturedPhotos).toEqual([
      {
        url: "trouvaille-cam://media/photos/snap-1-master.jpg",
        photoFileUri: "file:///var/mobile/Containers/Data/Documents/photos/snap-1-master.jpg",
      },
    ]);

    await act(async () => {
      resumeBtn?.click();
      await new Promise((r) => setTimeout(r, 15));
    });
    expect(setNativeRecordingPausedMock).toHaveBeenLastCalledWith(false);
    expect(container.querySelector(".video-hud-rec-pill")?.textContent).toContain("REC ");

    // Drag PiP mid-recording
    const livePipHandle = container.querySelector<HTMLDivElement>(".capture-dual-pip-handle")!;
    await act(async () => {
      livePipHandle.dispatchEvent(makePointerEvt("pointerdown", 120, 420));
      livePipHandle.dispatchEvent(makePointerEvt("pointermove", 250, 140));
      await new Promise((r) => setTimeout(r, 25));
      livePipHandle.dispatchEvent(makePointerEvt("pointerup", 250, 140));
      await new Promise((r) => setTimeout(r, 15));
    });
    const recDragCall = setDualCameraConfigMock.mock.calls.at(-1)?.[0] as {
      pipX: number;
      pipY: number;
      dragging: boolean;
    };
    expect(recDragCall.dragging).toBe(false);
    expect(recDragCall.pipX).toBeGreaterThan(0.5);
    expect(recDragCall.pipY).toBeLessThan(0.5);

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

    // Standard Video mode also shows Pause (left) + Stop (center) + Instant Photo (right)
    const videoBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Video",
    );
    await act(async () => {
      videoBtn?.click();
      await new Promise((r) => setTimeout(r, 30));
    });
    const vidShutter = container.querySelector<HTMLButtonElement>(".capture-shutter");
    await act(async () => {
      vidShutter?.click();
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(startNativeVideoRecordingMock).toHaveBeenCalledTimes(1);
    const vidActionLabels = Array.from(
      container.querySelectorAll<HTMLButtonElement>(".capture-actions > button"),
    ).map((b) => b.getAttribute("aria-label"));
    expect(vidActionLabels).toEqual([
      "Pause recording",
      "Stop recording",
      "Take instant photo",
    ]);

    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="Take instant photo"]')?.click();
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(captureNativeVideoSnapshotMock).toHaveBeenCalledTimes(2);

    await act(async () => {
      vidShutter?.click();
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(stopNativeVideoRecordingMock).toHaveBeenCalledTimes(1);
  });
});
