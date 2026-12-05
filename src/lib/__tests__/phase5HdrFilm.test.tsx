import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bakeNativeExportPayload } from "../filmEngine";
import { createLookRecipe } from "../cameraLooks";
import { createDefaultRecipe, getFilmStock } from "../filmStocks";
import { CameraSettingsDeck } from "@/components/CameraSettingsDeck";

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

function clickPrefsTab(host: HTMLElement) {
  const tab = Array.from(host.querySelectorAll("button")).find((b) =>
    /Prefs/i.test(b.textContent ?? ""),
  );
  if (!tab) throw new Error("Prefs tab not found");
  act(() => {
    tab.click();
  });
}

describe("Phase 5 Opt-In HDR Film (P5-C)", () => {
  it("defaults graded gainMapScale to 0 and emits 0.6 when hdrFilm is true while preserving 1.0 on pure Original", () => {
    const graded = createDefaultRecipe("portra-atelier", false);
    expect(bakeNativeExportPayload(graded).gainMapScale).toBe(0);
    expect(bakeNativeExportPayload(graded, { hdrFilm: false }).gainMapScale).toBe(0);
    expect(bakeNativeExportPayload(graded, { hdrFilm: true }).gainMapScale).toBe(0.6);

    const pureOriginal = createLookRecipe("portra-atelier", { kind: "original" }, false);
    expect(bakeNativeExportPayload(pureOriginal, { hdrFilm: false }).gainMapScale).toBe(1.0);
    expect(bakeNativeExportPayload(pureOriginal, { hdrFilm: true }).gainMapScale).toBe(1.0);
  });

  it("shows HDR Film switch only on native iOS and calls onToggleHdrFilm when clicked", () => {
    const onToggleHdrFilm = vi.fn();
    const nativeHost = renderDeck({
      usingNativeIos: true,
      hdrFilm: false,
      onToggleHdrFilm,
    });
    clickPrefsTab(nativeHost);

    const hdrSwitch = Array.from(nativeHost.querySelectorAll('button[role="switch"]')).find((b) =>
      /HDR Film/i.test(b.textContent ?? ""),
    );
    expect(hdrSwitch).toBeDefined();
    expect(hdrSwitch?.getAttribute("aria-checked")).toBe("false");
    act(() => {
      (hdrSwitch as HTMLButtonElement).click();
    });
    expect(onToggleHdrFilm).toHaveBeenCalledWith(true);

    const webHost = renderDeck({
      usingNativeIos: false,
      hdrFilm: false,
      onToggleHdrFilm,
    });
    clickPrefsTab(webHost);
    const webSwitch = Array.from(webHost.querySelectorAll('button[role="switch"]')).find((b) =>
      /HDR Film/i.test(b.textContent ?? ""),
    );
    expect(webSwitch).toBeUndefined();
  });

  it("guards off-sessionQueue currentDevice reads with sharedCurrentDevice and lockedCurrentDevice() (P5-D)", () => {
    const pluginSrc = readFileSync(
      resolve(process.cwd(), "ios/App/App/TrouvailleCameraPlugin.swift"),
      "utf8",
    );
    expect(pluginSrc).toContain("private var sharedCurrentDevice: AVCaptureDevice?");
    expect(pluginSrc).toContain("private func lockedCurrentDevice() -> AVCaptureDevice?");
    expect(pluginSrc).toContain("if let dev = lockedCurrentDevice()");
  });
});
