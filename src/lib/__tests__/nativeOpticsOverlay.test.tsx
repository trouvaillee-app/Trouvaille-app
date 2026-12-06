import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FilmRollSession, RecipeValues } from "@/types";
import type { CameraLookLayer } from "@/lib/cameraLooks";
import type { FilmOptics } from "@/lib/filmOptics";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const setNativePreviewLookMock = vi.fn().mockResolvedValue(undefined);
const setNativeVideoEffectsMock = vi.fn().mockResolvedValue(undefined);
const drawFilmOpticsSpy = vi.fn();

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
  startDualCamera: vi.fn().mockResolvedValue({ active: true, multiCam: true }),
  stopDualCamera: vi.fn().mockResolvedValue({ stopped: true }),
  setDualCameraConfig: vi.fn().mockResolvedValue({ updated: true }),
  startDualRecording: vi.fn().mockResolvedValue({ started: false }),
  stopDualRecording: vi.fn().mockResolvedValue({}),
  setNativeTorch: vi.fn().mockResolvedValue({ enabled: false }),
  setNativeVideoEffects: (...args: unknown[]) => setNativeVideoEffectsMock(...args),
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
    capturePhoto: vi.fn().mockResolvedValue({
      photoUrl: "trouvaille-cam://photo/1",
      photoFileUri: "file:///tmp/photo1.jpg",
      photoWebPath: "data:image/jpeg;base64,/9j/4AAQ",
      captureId: "cap_test_1",
      width: 1080,
      height: 1440,
      flashFired: false,
      frontCamera: false,
      rotation: 0,
    }),
  },
}));

vi.mock("@/lib/filmOpticsRenderer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/filmOpticsRenderer")>();
  return {
    ...actual,
    drawFilmOptics: (
      ctx: CanvasRenderingContext2D,
      frame: { x: number; y: number; width: number; height: number },
      optics: FilmOptics,
      intensity?: number,
      source?: unknown,
      seed?: number,
    ) => {
      drawFilmOpticsSpy({ frame, optics: { ...optics }, intensity, source, seed });
      return actual.drawFilmOptics(ctx, frame, optics, intensity, source as never, seed);
    },
  };
});

import { CaptureScreen } from "@/components/CaptureScreen";

const roots: Array<{ root: Root; host: HTMLDivElement }> = [];
const mockRoll: FilmRollSession = {
  id: "roll_1",
  stock: "aster-400",
  frameIds: [],
  frameLimit: 24,
  status: "active",
  createdAt: "2026-12-01T10:00:00.000Z",
};

function Harness({
  initialLooks,
  onCaptureFrame,
}: {
  initialLooks?: CameraLookLayer[];
  onCaptureFrame?: (url: string, recipe: RecipeValues) => void;
}) {
  const [looks, setLooks] = useState<CameraLookLayer[]>(initialLooks ?? [{ kind: "stock" }]);
  return (
    <CaptureScreen
      activeRoll={mockRoll}
      resumeCamera={true}
      onCameraConnected={() => undefined}
      onCaptureFrame={(url, rec) => {
        onCaptureFrame?.(url, rec);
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
      onTryStudio={(_recipe: RecipeValues) => undefined}
      onImportPhoto={() => undefined}
      onRequestSwitchStock={() => ({ requiresConfirm: false, activeFrameCount: 0, parkedMatchFrameCount: 0 })}
      onConfirmSwitchStock={() => undefined}
      onOpenContactSheet={() => undefined}
      onOpenRoll={() => undefined}
      onOpenTemplates={() => undefined}
    />
  );
}

describe("CaptureScreen live native-Metal optics overlay (Leaks, Flare, Lens)", () => {
  let getCtxSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    drawFilmOpticsSpy.mockClear();
    setNativePreviewLookMock.mockClear();
    setNativeVideoEffectsMock.mockClear();

    const mockGrad = { addColorStop: () => undefined };
    const makeCtx = (canvas: HTMLCanvasElement) =>
      ({
        canvas,
        globalAlpha: 1,
        globalCompositeOperation: "source-over",
        fillStyle: "#000",
        strokeStyle: "#000",
        lineWidth: 1,
        lineCap: "butt",
        save() {},
        restore() {},
        translate() {},
        rotate() {},
        scale() {},
        beginPath() {},
        rect() {},
        clip() {},
        ellipse() {},
        moveTo() {},
        lineTo() {},
        quadraticCurveTo() {},
        roundRect() {},
        clearRect() {},
        fillRect() {},
        fill() {},
        stroke() {},
        drawImage() {},
        createRadialGradient: () => mockGrad,
        createLinearGradient: () => mockGrad,
        createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
        putImageData() {},
      }) as unknown as CanvasRenderingContext2D;

    getCtxSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
      this: HTMLCanvasElement,
      type: string,
    ) {
      return type === "2d" ? makeCtx(this) : null;
    } as typeof HTMLCanvasElement.prototype.getContext);

    if (!Element.prototype.scrollIntoView) {
      Element.prototype.scrollIntoView = vi.fn();
    }
    if (typeof globalThis.IntersectionObserver === "undefined") {
      vi.stubGlobal(
        "IntersectionObserver",
        class {
          observe() {}
          disconnect() {}
          unobserve() {}
        },
      );
    }
    if (typeof globalThis.ResizeObserver === "undefined") {
      vi.stubGlobal(
        "ResizeObserver",
        class {
          observe() {}
          disconnect() {}
          unobserve() {}
        },
      );
    }
  });

  afterEach(() => {
    while (roots.length) {
      const entry = roots.pop()!;
      act(() => entry.root.unmount());
      entry.host.remove();
    }
    getCtxSpy.mockRestore();
    vi.unstubAllGlobals();
  });

  async function mountHarness(onCaptureFrame?: (url: string, recipe: RecipeValues) => void) {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    roots.push({ root, host });
    await act(async () => {
      root.render(<Harness onCaptureFrame={onCaptureFrame} />);
    });
    // Flush connectNative microtask + promise chain so camera enters "live" and nativePreviewActive === true
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 20));
    });
    return host;
  }

  it("renders the live optics overlay canvas for Leaks, Flare, and Lens when nativePreviewActive is true and reacts to Intensity", async () => {
    const capturedRecipes: RecipeValues[] = [];
    const host = await mountHarness((_url, rec) => capturedRecipes.push(rec));
    expect(document.documentElement.classList.contains("native-preview-active")).toBe(true);
    expect(host.querySelector('[data-testid="native-optics-overlay"]')).toBeNull();

    // Open Camera presets drawer
    const presetsBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Camera presets"]')!;
    expect(presetsBtn).toBeTruthy();
    await act(async () => {
      presetsBtn.click();
    });

    // 1. Select Leaks -> Film Burn
    const tabBtn = (label: string) =>
      Array.from(host.querySelectorAll<HTMLButtonElement>(".capture-preset-tabs button")).find(
        (b) => b.textContent?.trim() === label,
      )!;
    const opticBtn = (key: string) => host.querySelector<HTMLButtonElement>(`button[data-optic="${key}"]`)!;

    await act(async () => {
      tabBtn("Leaks").click();
    });
    await act(async () => {
      opticBtn("film-burn").click();
    });

    const leakOverlay = host.querySelector<HTMLCanvasElement>('[data-testid="native-optics-overlay"]');
    expect(leakOverlay).not.toBeNull();
    expect(leakOverlay!.width).toBeGreaterThan(0);
    expect(leakOverlay!.height).toBeGreaterThan(0);
    expect(drawFilmOpticsSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        optics: { leak: "film-burn" },
        intensity: 50,
        source: undefined,
      }),
    );

    // Drag Intensity slider to 100 and verify live overlay repaints at 100
    const slider = host.querySelector<HTMLInputElement>('input[type="range"][aria-label="Leaks intensity"]')!;
    expect(slider).toBeTruthy();
    const nativeInputValueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      nativeInputValueSetter.call(slider, "100");
      slider.dispatchEvent(new Event("input", { bubbles: true }));
      slider.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(drawFilmOpticsSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        optics: { leak: "film-burn" },
        intensity: 100,
      }),
    );

    // 2. Select Flare -> Anamorphic (blue-streak) and Pro Mist (diffusion -> native Metal bloom boost)
    await act(async () => {
      tabBtn("Flare").click();
    });
    await act(async () => {
      opticBtn("blue-streak").click();
    });
    expect(host.querySelector('[data-testid="native-optics-overlay"]')).not.toBeNull();
    expect(drawFilmOpticsSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        optics: { flare: "blue-streak" },
        intensity: 68,
      }),
    );

    await act(async () => {
      opticBtn("diffusion").click();
    });
    expect(setNativeVideoEffectsMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        bloom: expect.any(Number),
      }),
    );
    const lastVideoArgs = setNativeVideoEffectsMock.mock.calls[setNativeVideoEffectsMock.mock.calls.length - 1][0] as { bloom: number };
    expect(lastVideoArgs.bloom).toBeGreaterThan(0.4);

    // 3. Select Lens -> Plastic Lens (holga) & Neg Dust (dust-specks)
    await act(async () => {
      tabBtn("Lens").click();
    });
    await act(async () => {
      opticBtn("holga").click();
    });
    expect(host.querySelector('[data-testid="native-optics-overlay"]')).not.toBeNull();
    expect(drawFilmOpticsSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        optics: { lens: "holga" },
        intensity: 72,
      }),
    );
    const holgaVideoArgs = setNativeVideoEffectsMock.mock.calls[setNativeVideoEffectsMock.mock.calls.length - 1][0] as { preGrainSoften: number };
    expect(holgaVideoArgs.preGrainSoften).toBeGreaterThan(0.5);

    await act(async () => {
      opticBtn("dust-specks").click();
    });
    expect(drawFilmOpticsSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        optics: { lens: "dust-specks" },
        intensity: 75,
      }),
    );

    // 4. Verify native capture preserves BOTH the active Film Stock (no Free stock-wipe!) AND optic + calibrated defaultIntensity
    const dismissBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Close camera panel"]')!;
    await act(async () => {
      dismissBtn.click();
    });
    const stageEl = host.querySelector<HTMLDivElement>(".capture-stage")!;
    const frameEl = host.querySelector<HTMLDivElement>(".capture-frame")!;
    vi.spyOn(stageEl, "getBoundingClientRect").mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: 390, bottom: 844, width: 390, height: 844, toJSON: () => ({}),
    });
    vi.spyOn(frameEl, "getBoundingClientRect").mockReturnValue({
      x: 20, y: 120, left: 20, top: 120, right: 370, bottom: 586, width: 350, height: 466, toJSON: () => ({}),
    });
    const shutterBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Shutter"]')!;
    await act(async () => {
      shutterBtn.click();
      await Promise.resolve();
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 175));
    });
    expect(capturedRecipes).toHaveLength(1);
    expect(capturedRecipes[0].base).toBeUndefined();
    expect(capturedRecipes[0].stock).toBe("aster-400");
    expect(capturedRecipes[0].optics).toEqual({ lens: "dust-specks" });
    expect(capturedRecipes[0].opticsIntensity).toBe(75);
    expect(setNativePreviewLookMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        smartLightEnabled: true,
        smartLightScale: expect.any(Number),
      }),
    );

    // 5. Turn Off -> overlay canvas unmounts cleanly
    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[aria-label="Camera presets"]')!.click();
    });
    await act(async () => {
      tabBtn("Lens").click();
    });
    await act(async () => {
      opticBtn("off").click();
    });
    expect(host.querySelector('[data-testid="native-optics-overlay"]')).toBeNull();
  });
});
