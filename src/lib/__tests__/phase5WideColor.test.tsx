import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  bakeNativeExportPayload,
  computeV3FinishParams,
  isWideColorGamutEnabled,
  p3LinearToSrgbGamutMapped,
  setWideColorGamutEnabled,
  srgbLinearToP3,
} from "../filmEngine";
import { createDefaultRecipe, getFilmStock } from "../filmStocks";
import { CameraSettingsDeck } from "@/components/CameraSettingsDeck";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Array<{ root: Root; host: HTMLDivElement }> = [];

afterEach(() => {
  setWideColorGamutEnabled(false);
  while (roots.length > 0) {
    const entry = roots.pop()!;
    act(() => entry.root.unmount());
    entry.host.remove();
  }
});

describe("Phase 5 Opt-In Wide Color P3 LUT Gamut Mapping (P5-E)", () => {
  it("round-trips in-gamut colors P3 -> sRGB -> P3 within < 1e-4 (deltaE << 1)", () => {
    const inGamutSrgbSamples: Array<[number, number, number]> = [
      [0.18, 0.18, 0.18],
      [0.65, 0.42, 0.31],
      [0.2, 0.55, 0.72],
      [0.85, 0.78, 0.25],
      [0.0, 0.0, 0.0],
      [1.0, 1.0, 1.0],
    ];
    for (const [sr, sg, sb] of inGamutSrgbSamples) {
      const [pr, pg, pb] = srgbLinearToP3(sr, sg, sb);
      const [backSr, backSg, backSb] = p3LinearToSrgbGamutMapped(pr, pg, pb);
      const [backPr, backPg, backPb] = srgbLinearToP3(backSr, backSg, backSb);
      expect(Math.abs(backPr - pr)).toBeLessThan(1e-4);
      expect(Math.abs(backPg - pg)).toBeLessThan(1e-4);
      expect(Math.abs(backPb - pb)).toBeLessThan(1e-4);
    }
  });

  it("softly compresses out-of-gamut P3 primary (1, 0, 0) into [0, 1]^3 preserving luminance without NaN", () => {
    const [r, g, b] = p3LinearToSrgbGamutMapped(1, 0, 0);
    for (const ch of [r, g, b]) {
      expect(Number.isFinite(ch)).toBe(true);
      expect(ch).toBeGreaterThanOrEqual(0);
      expect(ch).toBeLessThanOrEqual(1);
    }
    // Display P3 red primary (1, 0, 0) has D65 luminance Y = 0.22897 (0.228925 via 7-digit matrix).
    const yOut = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    expect(yOut).toBeCloseTo(0.228925, 4);
  });

  it("defaults wideColor to OFF and passes wideColor=true into finish params when enabled", () => {
    expect(isWideColorGamutEnabled()).toBe(false);
    const recipe = createDefaultRecipe("portra-atelier", false);
    expect(computeV3FinishParams(recipe, { width: 1000, height: 1500 }).wideColor).toBe(false);
    expect(bakeNativeExportPayload(recipe).finish?.wideColor).toBe(false);

    expect(bakeNativeExportPayload(recipe, { wideColor: true }).finish?.wideColor).toBe(true);
    setWideColorGamutEnabled(true);
    expect(computeV3FinishParams(recipe, { width: 1000, height: 1500 }).wideColor).toBe(true);
  });

  it("renders Wide Color (P3) toggle in Prefs and fires onToggleWideColor", () => {
    const onToggleWideColor = vi.fn();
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
          preserveCameraSettings
          onTogglePreserveCameraSettings={vi.fn()}
          wideColor={false}
          onToggleWideColor={onToggleWideColor}
          onSaveLook={vi.fn()}
          onImportPhoto={vi.fn()}
          onOpenTemplates={vi.fn()}
          onTryStudio={vi.fn()}
        />,
      );
    });

    const prefsTab = Array.from(host.querySelectorAll("button")).find((b) =>
      /Prefs/i.test(b.textContent ?? ""),
    );
    act(() => {
      prefsTab?.click();
    });

    const wcSwitch = Array.from(host.querySelectorAll('button[role="switch"]')).find((b) =>
      /Wide Color \(P3\)/i.test(b.textContent ?? ""),
    );
    expect(wcSwitch).toBeDefined();
    expect(wcSwitch?.getAttribute("aria-checked")).toBe("false");
    act(() => {
      (wcSwitch as HTMLButtonElement).click();
    });
    expect(onToggleWideColor).toHaveBeenCalledWith(true);
  });

  it("wires u_wideColor in WebGL, U.u7.w in Still V3 Metal, u.finishB.w in Film Metal, and preserves exact 4 finishB sites", () => {
    const glsl = readFileSync(resolve(process.cwd(), "src/lib/shaders/v3Pipeline.ts"), "utf8");
    const stillMetal = readFileSync(resolve(process.cwd(), "ios/App/App/TrouvailleStillV3.metal"), "utf8");
    const filmMetal = readFileSync(resolve(process.cwd(), "ios/App/App/TrouvailleFilmShaders.metal"), "utf8");
    const plugin = readFileSync(resolve(process.cwd(), "ios/App/App/TrouvailleCameraPlugin.swift"), "utf8");

    expect(glsl).toContain("uniform float u_wideColor;");
    expect(stillMetal).toContain("U.u7.w > 0.5f");
    expect(filmMetal).toContain("u.finishB.w > 0.5f");
    expect((plugin.match(/finishB:\s*SIMD4<Float>\(/g) ?? []).length).toBe(4);
  });
});
