import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultRecipe, getFilmStock } from "@/lib/filmStocks";
import { CameraSettingsDeck } from "./CameraSettingsDeck";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Array<{ root: Root; host: HTMLDivElement }> = [];

afterEach(() => {
  while (roots.length > 0) {
    const entry = roots.pop()!;
    act(() => entry.root.unmount());
    entry.host.remove();
  }
});

function renderDeck(overrides: Partial<Parameters<typeof CameraSettingsDeck>[0]> = {}) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push({ root, host });

  const stock = getFilmStock("aster-400");
  const recipe = createDefaultRecipe("aster-400", true);
  act(() => {
    root.render(
      <CameraSettingsDeck
        focusRef={() => undefined}
        onClose={vi.fn()}
        stock={stock}
        recipe={recipe}
        live
        hasPro
        wbPreset="auto"
        onSelectWbPreset={vi.fn()}
        onChangeTemp={vi.fn()}
        onChangeTint={vi.fn()}
        lightOffset={0}
        onChangeLightOffset={vi.fn()}
        delay={0}
        onChangeDelay={vi.fn()}
        guide="off"
        onChangeGuide={vi.fn()}
        levelEnabled={false}
        onToggleLevel={vi.fn()}
        showFocalTag
        onToggleFocalTag={vi.fn()}
        dualPreset={false}
        onToggleDualPreset={vi.fn()}
        onChangeGrain={vi.fn()}
        onChangeFade={vi.fn()}
        onChangeHalation={vi.fn()}
        onChangeBloom={vi.fn()}
        onChangeVignette={vi.fn()}
        onChangeContrast={vi.fn()}
        mirrorCamera
        onToggleMirror={vi.fn()}
        doubleExposure={false}
        doubleBlend="screen"
        onToggleDoubleExposure={vi.fn()}
        onCycleDoubleBlend={vi.fn()}
        soundEnabled
        onToggleSound={vi.fn()}
        hapticsEnabled
        onToggleHaptics={vi.fn()}
        exportFormat="heic"
        onChangeExportFormat={vi.fn()}
        puristRollMode={false}
        onTogglePuristRollMode={vi.fn()}
        autoSaveToPhotos={false}
        onToggleAutoSaveToPhotos={vi.fn()}
        preserveCameraSettings
        onTogglePreserveCameraSettings={vi.fn()}
        usingNativeIos
        onSaveLook={vi.fn()}
        onImportPhoto={vi.fn()}
        onOpenTemplates={vi.fn()}
        onTryStudio={vi.fn()}
        {...overrides}
      />,
    );
  });
  return host;
}

function clickButton(container: HTMLElement, matcher: RegExp | string) {
  const buttons = Array.from(container.querySelectorAll("button"));
  const target = buttons.find((btn) => {
    const text = (btn.textContent ?? "").trim();
    const label = btn.getAttribute("aria-label") ?? "";
    if (typeof matcher === "string") {
      return text === matcher || label === matcher;
    }
    return matcher.test(text) || matcher.test(label);
  });
  if (!target) {
    throw new Error(`Button matching ${String(matcher)} not found`);
  }
  act(() => {
    target.click();
  });
  return target;
}

describe("CameraSettingsDeck", () => {
  it("omits the redundant Stamp tab from the camera settings rail", () => {
    const host = renderDeck({ usingNativeIos: false });
    const railLabels = Array.from(host.querySelectorAll(".settings-mode-rail button")).map((b) =>
      (b.textContent ?? "").trim(),
    );
    expect(railLabels).not.toContain("Stamp");
    expect(railLabels).toEqual(["WB", "EV", "Timer", "Guides", "Tune", "Prefs"]);
    expect(host.querySelector(".stamp-dial")).toBeNull();
  });

  it("keeps Export Format, Auto-Save, and Purist Roll in Prefs while omitting downgrade switches", () => {
    const onTogglePuristRollMode = vi.fn();
    const onToggleAutoSaveToPhotos = vi.fn();
    const onChangeExportFormat = vi.fn();

    const host = renderDeck({
      onTogglePuristRollMode,
      onToggleAutoSaveToPhotos,
      onChangeExportFormat,
    });

    clickButton(host, "Prefs");

    const allText = host.textContent ?? "";
    expect(allText).not.toMatch(/Smart Light/i);
    expect(allText).not.toMatch(/Photo Quality/i);
    expect(allText).not.toMatch(/Capture Pipeline/i);
    expect(allText).not.toMatch(/Metal Viewfinder/i);

    clickButton(host, /Purist 24-Roll/i);
    expect(onTogglePuristRollMode).toHaveBeenCalledWith(true);

    clickButton(host, /Auto-Save Photos/i);
    expect(onToggleAutoSaveToPhotos).toHaveBeenCalledWith(true);

    clickButton(host, /Export Format JPEG/i);
    expect(onChangeExportFormat).toHaveBeenCalledWith("jpeg");
  });

  it("shows Cinema presets, AutoMotion 180°, Gate Weave, and Flicker in video mode", () => {
    const onSelectVideoPreset = vi.fn();
    const onToggleAutoMotion180 = vi.fn();
    const onToggleVideoGateWeave = vi.fn();

    const host = renderDeck({
      videoMode: true,
      activeVideoPresetId: "daylight",
      autoMotion180: true,
      videoGateWeave: false,
      videoShutterFlicker: false,
      onSelectVideoPreset,
      onToggleAutoMotion180,
      onToggleVideoGateWeave,
    });

    clickButton(host, "Cinema");
    clickButton(host, /Super-8/i);
    expect(onSelectVideoPreset).toHaveBeenCalledWith(expect.objectContaining({ id: "super8", defaultFps: 18 }));

    clickButton(host, /AutoMotion 180/i);
    expect(onToggleAutoMotion180).toHaveBeenCalledWith(false);

    clickButton(host, /Gate Weave/i);
    expect(onToggleVideoGateWeave).toHaveBeenCalledWith(true);

    expect(host.querySelector(".settings-tile-grid")).not.toBeNull();
  });

  it("renders Guides tab in a 2-column tile grid with all 6 working toggles", () => {
    const onChangeGuide = vi.fn();
    const onToggleLevel = vi.fn();
    const onToggleFocalTag = vi.fn();
    const onToggleHistogram = vi.fn();
    const onToggleZebra = vi.fn();
    const onToggleFocusPeaking = vi.fn();
    const onChangeFinderStyle = vi.fn();

    const host = renderDeck({
      onChangeGuide,
      onToggleLevel,
      onToggleFocalTag,
      onToggleHistogram,
      onToggleZebra,
      onToggleFocusPeaking,
      onChangeFinderStyle,
      finderStyle: "glass",
      histogramEnabled: false,
      zebraEnabled: false,
      focusPeaking: false,
    });

    clickButton(host, "Guides");

    const tileGrid = host.querySelector(".settings-tile-grid");
    expect(tileGrid).not.toBeNull();
    expect(tileGrid!.querySelectorAll("button.capture-tile")).toHaveLength(6);

    clickButton(host, /3×3/);
    expect(onChangeGuide).toHaveBeenCalledWith("grid");

    clickButton(tileGrid as HTMLElement, /Level/i);
    expect(onToggleLevel).toHaveBeenCalledTimes(1);

    clickButton(tileGrid as HTMLElement, /Focal \(mm\)/i);
    expect(onToggleFocalTag).toHaveBeenCalledWith(false);

    clickButton(tileGrid as HTMLElement, /Histogram/i);
    expect(onToggleHistogram).toHaveBeenCalledTimes(1);

    clickButton(tileGrid as HTMLElement, /Zebras/i);
    expect(onToggleZebra).toHaveBeenCalledTimes(1);

    clickButton(tileGrid as HTMLElement, /Focus Peak/i);
    expect(onToggleFocusPeaking).toHaveBeenCalledWith(true);

    clickButton(tileGrid as HTMLElement, /Finder/i);
    expect(onChangeFinderStyle).toHaveBeenCalledWith("rangefinder");
  });

  it("shows Natural | RAW capture toggle in Prefs on supported native iOS hardware and hides it on web", () => {
    const onChangeCaptureProfile = vi.fn();
    const proHost = renderDeck({
      usingNativeIos: true,
      captureProfile: "natural",
      rawCaptureSupported: true,
      proRawSupported: true,
      onChangeCaptureProfile,
    });
    clickButton(proHost, "Prefs");
    expect(proHost.textContent).toContain("Fast HEIC · Full HDR");
    clickButton(proHost, "Capture RAW");
    expect(onChangeCaptureProfile).toHaveBeenCalledWith("proraw");

    const bayerCb = vi.fn();
    const bayerHost = renderDeck({
      usingNativeIos: true,
      captureProfile: "superraw",
      rawCaptureSupported: true,
      proRawSupported: false,
      onChangeCaptureProfile: bayerCb,
    });
    clickButton(bayerHost, "Prefs");
    expect(bayerHost.textContent).toContain("Fusion RAW · 4-frame merge");
    clickButton(bayerHost, "Capture Natural");
    expect(bayerCb).toHaveBeenCalledWith("natural");

    const webHost = renderDeck({
      usingNativeIos: false,
      rawCaptureSupported: true,
      onChangeCaptureProfile: vi.fn(),
    });
    clickButton(webHost, "Prefs");
    expect(webHost.querySelector('[aria-label="Capture profile"]')).toBeNull();
  });

  it("shows Pro manual tab before Prefs on native iOS photo mode and invokes ISO callback", () => {
    const onChangeManualIso = vi.fn();
    const host = renderDeck({
      usingNativeIos: true,
      videoMode: false,
      minIso: 50,
      maxIso: 3200,
      telemetry: { iso: 125, exposureDurationSec: 1 / 250, kelvin: 5400, evBias: 0.3 },
      onChangeManualIso,
    });

    const railLabels = Array.from(host.querySelectorAll(".settings-mode-rail button")).map((b) =>
      (b.textContent ?? "").trim(),
    );
    expect(railLabels).toEqual(["WB", "EV", "Timer", "Guides", "Tune", "Pro", "Prefs"]);

    clickButton(host, "Pro");
    expect(host.textContent).toContain("ISO 125");
    expect(host.textContent).toContain("1/250s");
    expect(host.textContent).toContain("5400K");

    const isoSlider = host.querySelector('input[aria-label="Manual ISO"]') as HTMLInputElement | null;
    expect(isoSlider).not.toBeNull();
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(isoSlider!, "500");
      isoSlider!.dispatchEvent(new Event("input", { bubbles: true }));
      isoSlider!.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(onChangeManualIso).toHaveBeenCalledTimes(1);
    const isoArg = onChangeManualIso.mock.calls[0][0] as number;
    expect(isoArg).toBeGreaterThanOrEqual(50);
    expect(isoArg).toBeLessThanOrEqual(3200);
  });
});
