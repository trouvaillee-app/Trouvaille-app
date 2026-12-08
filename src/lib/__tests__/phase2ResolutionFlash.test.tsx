import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { CameraSettingsDeck } from "@/components/CameraSettingsDeck";
import { getFilmStock, createDefaultRecipe } from "@/lib/filmStocks";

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
  const recipe = createDefaultRecipe("aster-400");
  act(() => {
    root.render(
      <CameraSettingsDeck
        focusRef={() => undefined}
        onClose={vi.fn()}
        stock={stock}
        recipe={recipe}
        live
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
        showFocalTag={false}
        onToggleFocalTag={vi.fn()}
        dualPreset={false}
        onToggleDualPreset={vi.fn()}
        onChangeGrain={vi.fn()}
        onChangeFade={vi.fn()}
        onChangeHalation={vi.fn()}
        onChangeBloom={vi.fn()}
        onChangeVignette={vi.fn()}
        onChangeContrast={vi.fn()}
        mirrorCamera={false}
        onToggleMirror={vi.fn()}
        doubleExposure={false}
        doubleBlend="screen"
        onToggleDoubleExposure={vi.fn()}
        onCycleDoubleBlend={vi.fn()}
        soundEnabled
        onToggleSound={vi.fn()}
        hapticsEnabled
        onToggleHaptics={vi.fn()}
        preserveCameraSettings={false}
        onTogglePreserveCameraSettings={vi.fn()}
        onSaveLook={vi.fn()}
        onImportPhoto={vi.fn()}
        onOpenTemplates={vi.fn()}
        onTryStudio={vi.fn()}
        {...overrides}
      />,
    );
  });
  return { host, root };
}

function openPrefs(host: HTMLElement) {
  const prefsBtn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Prefs");
  expect(prefsBtn).toBeTruthy();
  act(() => {
    prefsBtn!.click();
  });
}

describe("Phase 2-C: 24/48MP resolution & iOS 18 Constant Color flash", () => {
  it("shows Resolution 24MP/48MP for all native iOS users on 48MP sensors and hides it on 12MP sensors", () => {
    const onChangePhotoResolution = vi.fn();
    const { host: twelveMpHost } = renderDeck({
      usingNativeIos: true,
      maxPhotoMegapixels: 12,
      photoResolution: 48,
      onChangePhotoResolution,
    });
    openPrefs(twelveMpHost);
    expect(twelveMpHost.querySelector('button[aria-label="Resolution 24MP"]')).toBeNull();

    const { host: fortyEightMpHost } = renderDeck({
      usingNativeIos: true,
      maxPhotoMegapixels: 48,
      photoResolution: 48,
      onChangePhotoResolution,
    });
    openPrefs(fortyEightMpHost);
    const btn24 = fortyEightMpHost.querySelector<HTMLButtonElement>('button[aria-label="Resolution 24MP"]');
    expect(btn24).toBeTruthy();
    act(() => {
      btn24!.click();
    });
    expect(onChangePhotoResolution).toHaveBeenCalledWith(24);
  });

  it("exposes 12MP/24MP/48MP for non-Pro users and allows arming 48MP directly from 12MP Standard", () => {
    const onChangePhotoResolution = vi.fn();
    const onSelectStandardResolution = vi.fn();
    const { host: stdHost } = renderDeck({
      usingNativeIos: true,
      maxPhotoMegapixels: 48,
      photoResolution: 48,
      activePhotoResolution: 12,
      onChangePhotoResolution,
      onSelectStandardResolution,
    });
    openPrefs(stdHost);
    expect(stdHost.textContent).toContain("12MP · Standard");
    const btn12 = stdHost.querySelector<HTMLButtonElement>('button[aria-label="Resolution 12MP"]');
    const btn48 = stdHost.querySelector<HTMLButtonElement>('button[aria-label="Resolution 48MP"]');
    expect(btn12?.getAttribute("aria-pressed")).toBe("true");
    expect(btn48?.getAttribute("aria-pressed")).toBe("false");
    act(() => {
      btn48!.click();
    });
    expect(onChangePhotoResolution).toHaveBeenCalledWith(48);

    const { host: armedHost } = renderDeck({
      usingNativeIos: true,
      maxPhotoMegapixels: 48,
      photoResolution: 48,
      activePhotoResolution: 48,
      onChangePhotoResolution,
      onSelectStandardResolution,
    });
    openPrefs(armedHost);
    const armedBtn12 = armedHost.querySelector<HTMLButtonElement>('button[aria-label="Resolution 12MP"]');
    expect(armedBtn12?.getAttribute("aria-pressed")).toBe("false");
    act(() => {
      armedBtn12!.click();
    });
    expect(onSelectStandardResolution).toHaveBeenCalledTimes(1);
  });

  it("shows Flash color Film/True Color only when iOS 18 Constant Color is supported", () => {
    const onChangeFlashStyle = vi.fn();
    const { host } = renderDeck({
      usingNativeIos: true,
      constantColorSupported: true,
      flashStyle: "film",
      onChangeFlashStyle,
    });
    openPrefs(host);
    const trueColorBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Flash color True Color"]');
    expect(trueColorBtn).toBeTruthy();
    act(() => {
      trueColorBtn!.click();
    });
    expect(onChangeFlashStyle).toHaveBeenCalledWith("true-color");
  });

  it("wires targetMegapixels and iOS 18 Constant Color flash in TrouvailleCameraPlugin.swift", () => {
    const swiftPath = path.resolve(process.cwd(), "ios/App/App/TrouvailleCameraPlugin.swift");
    const src = fs.readFileSync(swiftPath, "utf8");
    expect(src).toContain("targetMegapixels");
    expect(src).toContain("25_000_000");
    expect(src).toContain("isConstantColorSupported");
    expect(src).toContain("isConstantColorEnabled");
    expect(src).toContain("isConstantColorFallbackPhotoDeliveryEnabled");
    expect(src).toContain('"constantColorSupported"');
    expect(src).toContain('"constantColor"');
  });
});
