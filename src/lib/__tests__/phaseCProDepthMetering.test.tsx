// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { CameraSettingsDeck } from "@/components/CameraSettingsDeck";
import { createLookRecipe } from "@/lib/cameraLooks";
import {
  bakeNativeExportPayload,
  hasNonNeutralDepthBokeh,
} from "@/lib/filmEngine";
import { createDefaultRecipe, getFilmStock } from "@/lib/filmStocks";
import type { AutoTone } from "@/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SAMPLE_SMARTLIGHT: AutoTone = {
  version: 2,
  ev: 0,
  shadows: 0,
  highlights: 0,
  smartEv: 0.25,
  smartShadow: 0.4,
  smartHighlight: -0.2,
  localContrast: 0.12,
  autoContrast: 0.06,
  wbTemp: 0,
  wbTint: 0,
  vibrance: 0.04,
  detail: 0.1,
};

describe("Phase C — Highlight-Weighted Metering & True Optical Depth Bokeh", () => {
  it("tracks non-neutral depth bokeh, emits depth payload, and preserves Apple HDR Gain Map on Original + Depth", () => {
    expect(hasNonNeutralDepthBokeh(undefined)).toBe(false);
    expect(hasNonNeutralDepthBokeh({ aperture: 16, focusX: 0.5, focusY: 0.5 })).toBe(false);
    expect(hasNonNeutralDepthBokeh({ aperture: 2.0, focusX: 0.35, focusY: 0.62 })).toBe(true);

    const pureOriginal = createLookRecipe("aster-400", { kind: "original" }, false);
    const depthOriginal = {
      ...pureOriginal,
      depth: { aperture: 1.8, focusX: 0.42, focusY: 0.58 },
    };
    const payload = bakeNativeExportPayload(depthOriginal);
    expect(payload.isOriginalPassThrough).toBe(false);
    expect(payload.depth).toEqual({ aperture: 1.8, focusX: 0.42, focusY: 0.58 });
    expect(payload.gainMapScale).toBe(1.0);

    const smartDepthOriginal = {
      ...depthOriginal,
      autoTone: SAMPLE_SMARTLIGHT,
      autoToneEnabled: true,
    };
    const smartPayload = bakeNativeExportPayload(smartDepthOriginal);
    expect(smartPayload.depth).toEqual({ aperture: 1.8, focusX: 0.42, focusY: 0.58 });
    expect(smartPayload.gainMapScale).toBe(0.85);

    const gradedDepth = {
      ...createDefaultRecipe("dramatic-neutral", false),
      depth: { aperture: 2.8 },
    };
    const gradedPayload = bakeNativeExportPayload(gradedDepth);
    expect(gradedPayload.depth).toEqual({ aperture: 2.8, focusX: 0.5, focusY: 0.5 });
    expect(gradedPayload.gainMapScale).toBe(0);
  });

  it("renders Matrix | Highlight metering toggle inside EV tab on native iOS and invokes callback", () => {
    const onChangeMeteringMode = vi.fn();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    act(() => {
      root.render(
        <CameraSettingsDeck
          focusRef={() => undefined}
          live
          stock={getFilmStock("aster-400")}
          recipe={createDefaultRecipe("aster-400", false)}
          wbPreset="auto"
          onSelectWbPreset={vi.fn()}
          onChangeTemp={vi.fn()}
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
          soundEnabled={true}
          onToggleSound={vi.fn()}
          hapticsEnabled={true}
          onToggleHaptics={vi.fn()}
          preserveCameraSettings={false}
          onTogglePreserveCameraSettings={vi.fn()}
          usingNativeIos={true}
          meteringMode="matrix"
          onChangeMeteringMode={onChangeMeteringMode}
          onSaveLook={vi.fn()}
          onImportPhoto={vi.fn()}
          onOpenTemplates={vi.fn()}
          onTryStudio={vi.fn()}
          onClose={vi.fn()}
        />,
      );
    });

    const evBtn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === "EV");
    expect(evBtn).toBeTruthy();
    act(() => {
      evBtn!.click();
    });

    const highlightBtn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Highlight");
    expect(highlightBtn).toBeTruthy();
    act(() => {
      highlightBtn!.click();
    });
    expect(onChangeMeteringMode).toHaveBeenCalledWith("highlight");

    act(() => {
      root.unmount();
    });
    host.remove();
  });

  it("renders Depth tab inside CameraSettingsDeck on native iOS and updates capture aperture", () => {
    const onChangeCaptureDepthAperture = vi.fn();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    act(() => {
      root.render(
        <CameraSettingsDeck
          focusRef={() => undefined}
          live
          stock={getFilmStock("aster-400")}
          recipe={createDefaultRecipe("aster-400", false)}
          wbPreset="auto"
          onSelectWbPreset={vi.fn()}
          onChangeTemp={vi.fn()}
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
          soundEnabled={true}
          onToggleSound={vi.fn()}
          hapticsEnabled={true}
          onToggleHaptics={vi.fn()}
          preserveCameraSettings={false}
          onTogglePreserveCameraSettings={vi.fn()}
          usingNativeIos={true}
          captureDepthAperture={16}
          onChangeCaptureDepthAperture={onChangeCaptureDepthAperture}
          depthHardwareActive={true}
          onSaveLook={vi.fn()}
          onImportPhoto={vi.fn()}
          onOpenTemplates={vi.fn()}
          onTryStudio={vi.fn()}
          onClose={vi.fn()}
        />,
      );
    });

    const depthTabBtn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Depth");
    expect(depthTabBtn).toBeTruthy();
    act(() => {
      depthTabBtn!.click();
    });

    const f18Btn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === "f/1.8");
    expect(f18Btn).toBeTruthy();
    act(() => {
      f18Btn!.click();
    });
    expect(onChangeCaptureDepthAperture).toHaveBeenCalledWith(1.8);

    act(() => {
      root.unmount();
    });
    host.remove();
  });

  it("enforces native Swift/Metal contracts for Highlight-Weighted Metering and AVDepthData Optical Bokeh", () => {
    const pluginSwift = readFileSync(resolve(process.cwd(), "ios/App/App/TrouvailleCameraPlugin.swift"), "utf8");
    const stillMetal = readFileSync(resolve(process.cwd(), "ios/App/App/TrouvailleStillV3.metal"), "utf8");
    const stillSwift = readFileSync(resolve(process.cwd(), "ios/App/App/TrouvailleStillV3Pipeline.swift"), "utf8");
    const fusionSwift = readFileSync(resolve(process.cwd(), "ios/App/App/TrouvailleRawFusionPipeline.swift"), "utf8");
    const developTsx = readFileSync(resolve(process.cwd(), "src/components/DevelopScreen.tsx"), "utf8");
    const captureTsx = readFileSync(resolve(process.cwd(), "src/components/CaptureScreen.tsx"), "utf8");
    const indexCss = readFileSync(resolve(process.cwd(), "src/index.css"), "utf8");

    // C1: Highlight-Weighted Metering
    expect(pluginSwift).toContain('CAPPluginMethod(name: "setMeteringMode"');
    expect(pluginSwift).toContain("func computeHighlightSafePull(");
    expect(pluginSwift).toContain("func setMeteringMode(");
    expect(pluginSwift).toContain("latestHighlightMetrics()");

    // C2: AVDepthData capture, zoom guard, EXIF orientation, inverted-Y fix, Vision Subject Bokeh fallback, Metal .shaderWrite
    expect(pluginSwift).toContain('CAPPluginMethod(name: "renderDepthPreview"');
    expect(pluginSwift).toContain('CAPPluginMethod(name: "setCaptureProfile"');
    expect(pluginSwift).toContain("pOut.isDepthDataDeliveryEnabled");
    expect(pluginSwift).toContain("isZoomSupportedForDepth(device:");
    expect(pluginSwift).toContain("supportedVideoZoomRangesForDepthDataDelivery");
    expect(pluginSwift).toContain("range.lowerBound");
    expect(pluginSwift).toContain("range.upperBound");
    expect(pluginSwift).toContain("applyingExifOrientation(");
    expect(pluginSwift).toContain("kCVPixelFormatType_DisparityFloat32");
    expect(pluginSwift).toContain("let dstRow = (h - 1 - y) * w");
    expect(pluginSwift).toContain("encodeNormalizedDepthMapPng(");
    expect(pluginSwift).toContain("VNGenerateForegroundInstanceMaskRequest");
    expect(pluginSwift).toContain("func renderDepthPreview(");
    expect(pluginSwift).toContain("dDesc.usage = [.shaderRead, .shaderWrite, .renderTarget]");
    expect(pluginSwift).toContain("mDesc.usage = [.shaderRead, .shaderWrite, .renderTarget]");
    expect(pluginSwift).not.toContain("dDesc.usage = [.shaderRead, .renderTarget]");
    expect(pluginSwift).not.toContain("mDesc.usage = [.shaderRead, .renderTarget]");
    expect(fusionSwift).not.toContain("usage: [.shaderRead, .renderTarget]");

    // In-place profile switch (prevents blank viewfinder on mode toggle)
    expect(pluginSwift).toContain("@objc func setCaptureProfile(");
    expect(captureTsx).toContain("setNativeCaptureProfile");
    expect(captureTsx).toContain("nativeSessionGen");

    // Single-row Develop sub-tabs & expandable Top HUD capsule (HL, f/x badges)
    expect(indexCss).toMatch(/\.develop-group-tabs\s*\{\s*display:\s*flex;/);
    expect(indexCss).not.toMatch(/\.develop-group-tabs\s*\{[^}]*repeat\(3/);
    expect(captureTsx).toContain("capture-hud-capsule");
    expect(captureTsx).toContain("capture-hl-badge");
    expect(captureTsx).toContain("capture-depth-badge");

    // Metal optical disc-of-confusion bokeh (3D + Subject Bokeh modes)
    expect(stillMetal).toContain("kernel void stillv3_optical_bokeh");
    expect(stillMetal).toContain("isSubjectMode");
    expect(stillMetal).toContain("kGoldenAngle");
    expect(stillMetal).toContain("tapCloserThanCenter && tapInFocus");
    expect(stillMetal).toContain("specBoost");
    expect(stillSwift).toContain("func encodeOpticalBokeh(");
    expect(stillSwift).toContain("subjectMode: Bool = false");

    // Develop UI Hybrid Depth tab & tap-to-refocus
    expect(developTsx).toContain("Optical Depth");
    expect(developTsx).toContain("Subject Bokeh");
    expect(developTsx).toContain("renderOpticalDepthPreview");
    expect(developTsx).toContain("develop-depth-reticle");
  });
});
