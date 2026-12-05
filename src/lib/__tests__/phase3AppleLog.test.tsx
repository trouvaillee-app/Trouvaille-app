import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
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

function renderVideoDeck(overrides: Partial<Parameters<typeof CameraSettingsDeck>[0]> = {}) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push({ root, host });

  const stock = getFilmStock("cine-2383");
  const recipe = createDefaultRecipe("cine-2383", true);
  act(() => {
    root.render(
      <CameraSettingsDeck
        focusRef={() => undefined}
        onClose={vi.fn()}
        stock={stock}
        recipe={recipe}
        live
        hasPro
        videoMode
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

describe("Phase 3-E: Apple Log Ungraded Video Mode", () => {
  it("gates Apple Log format, .inputPriority preset, and CoreVideo transfer attachment behind iOS 17/17.2 availability checks", () => {
    const pluginSrc = readFileSync(
      resolve(process.cwd(), "ios/App/App/TrouvailleCameraPlugin.swift"),
      "utf8",
    );
    expect(pluginSrc).toContain("#available(iOS 17.0, *)");
    expect(pluginSrc).toContain(".appleLog");
    expect(pluginSrc).toContain(".inputPriority");
    expect(pluginSrc).toContain("appleLogSupported");
    expect(pluginSrc).toContain("restoreAppleLogFormatIfNeededOnSessionQueue");
    expect(pluginSrc).toContain("#available(iOS 17.2, *)");
    expect(pluginSrc).toContain("kCVImageBufferLogTransferFunction_AppleLog");
    expect(pluginSrc).toContain("NSNull()");
  });

  it("shows Apple Log tile in Cinema mode only on supported native iOS hardware and toggles cleanly", () => {
    const onToggleAppleLog = vi.fn();
    const supportedHost = renderVideoDeck({
      usingNativeIos: true,
      appleLogSupported: true,
      appleLog: false,
      onToggleAppleLog,
    });
    const logTile = Array.from(supportedHost.querySelectorAll("button.capture-tile")).find((b) =>
      /Apple Log/i.test(b.textContent ?? ""),
    );
    expect(logTile).toBeDefined();
    expect(logTile?.textContent).toContain("Off");
    act(() => {
      (logTile as HTMLButtonElement).click();
    });
    expect(onToggleAppleLog).toHaveBeenCalledWith(true);

    const activeHost = renderVideoDeck({
      usingNativeIos: true,
      appleLogSupported: true,
      appleLog: true,
      onToggleAppleLog,
    });
    const activeTile = Array.from(activeHost.querySelectorAll("button.capture-tile")).find((b) =>
      /Apple Log/i.test(b.textContent ?? ""),
    );
    expect(activeTile?.textContent).toContain("Ungraded");

    const unsupportedHost = renderVideoDeck({
      usingNativeIos: true,
      appleLogSupported: false,
      appleLog: false,
      onToggleAppleLog,
    });
    const missingTile = Array.from(unsupportedHost.querySelectorAll("button.capture-tile")).find((b) =>
      /Apple Log/i.test(b.textContent ?? ""),
    );
    expect(missingTile).toBeUndefined();
  });
});
