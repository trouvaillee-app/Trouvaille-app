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
        stampDate="2026-12-02T00:00:00.000Z"
        cameraDateStamp={{ dateStamp: true, dateStyle: "dot", dateColor: "amber", datePosition: "bottom-right" }}
        onChangeDateStamp={vi.fn()}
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
        highResExport={false}
        onToggleHighResExport={vi.fn()}
        exportFormat="heic"
        onChangeExportFormat={vi.fn()}
        puristRollMode={false}
        onTogglePuristRollMode={vi.fn()}
        autoSaveToPhotos={false}
        onToggleAutoSaveToPhotos={vi.fn()}
        preserveCameraSettings
        onTogglePreserveCameraSettings={vi.fn()}
        usingNativeIos
        captureProfile="superraw"
        rawAvailable
        bayerRawAvailable
        proRawAvailable
        onToggleCaptureProfile={vi.fn()}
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
  it("renders Stamp tab in embedded mode without duplicating the Date Stamp header", () => {
    const host = renderDeck();
    clickButton(host, "Stamp");

    const stampDial = host.querySelector(".stamp-dial");
    expect(stampDial).not.toBeNull();
    expect(stampDial?.hasAttribute("data-embedded")).toBe(true);
    expect(host.querySelector(".stamp-dial-header")).toBeNull();
    expect(host.querySelector('[aria-label="Date stamp color"]')?.querySelectorAll("button")).toHaveLength(5);
    expect(host.querySelector('[aria-label="Date stamp placement"]')?.querySelectorAll("button")).toHaveLength(5);
  });

  it("exposes Zero-Friction Purist Roll, Auto-Save, Export Format, and SuperRAW controls in Prefs", () => {
    const onTogglePuristRollMode = vi.fn();
    const onToggleAutoSaveToPhotos = vi.fn();
    const onChangeExportFormat = vi.fn();
    const onToggleCaptureProfile = vi.fn();

    const host = renderDeck({
      onTogglePuristRollMode,
      onToggleAutoSaveToPhotos,
      onChangeExportFormat,
      onToggleCaptureProfile,
    });

    clickButton(host, "Prefs");

    clickButton(host, /Purist 24-Roll/i);
    expect(onTogglePuristRollMode).toHaveBeenCalledWith(true);

    clickButton(host, /Auto-Save/i);
    expect(onToggleAutoSaveToPhotos).toHaveBeenCalledWith(true);

    clickButton(host, /Export Format/i);
    expect(onChangeExportFormat).toHaveBeenCalledWith("jpeg");

    clickButton(host, /Capture Pipeline/i);
    expect(onToggleCaptureProfile).toHaveBeenCalledWith("natural");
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
  });
});
