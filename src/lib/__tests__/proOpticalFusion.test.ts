import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  bakeNativeExportPayload,
  computeV3FinishParams,
} from "@/lib/filmEngine";
import { createLookRecipe } from "@/lib/cameraLooks";
import { createDefaultRecipe } from "@/lib/filmStocks";
import type { AutoTone } from "@/types";

const SAMPLE_SMARTLIGHT_V2: AutoTone = {
  version: 2,
  ev: 0,
  shadows: 0,
  highlights: 0,
  smartEv: 0.28,
  smartShadow: 0.42,
  smartHighlight: -0.25,
  localContrast: 0.14,
  autoContrast: 0.08,
  wbTemp: 0.02,
  wbTint: 0,
  vibrance: 0.06,
  detail: 0.12,
};

describe("Phase A + Phase B Pro Optical Engine & Multi-Frame RAW Fusion", () => {
  it("preserves Apple/ISO HDR Gain Map (0.85) on Original + SmartLight while keeping graded/manual SDR rules intact", () => {
    const pureOriginal = createLookRecipe("aster-400", { kind: "original" }, false);
    const purePayload = bakeNativeExportPayload(pureOriginal);
    expect(purePayload.isOriginalPassThrough).toBe(true);
    expect(purePayload.gainMapScale).toBe(1.0);

    const smartOriginal = {
      ...pureOriginal,
      autoTone: SAMPLE_SMARTLIGHT_V2,
      autoToneEnabled: true,
    };
    const smartPayload = bakeNativeExportPayload(smartOriginal);
    expect(smartPayload.isOriginalPassThrough).toBe(false);
    expect(smartPayload.gainMapScale).toBe(0.85);
    expect(smartPayload.finish?.opticalToe).toBe(0.65);
    expect(smartPayload.finish?.proToneStrength).toBe(0.45);

    // Manual exposure edit on Original still disables HDR gain map unless opt-in hdrFilm is enabled
    const manualOriginal = { ...pureOriginal, light: 62 };
    expect(bakeNativeExportPayload(manualOriginal).gainMapScale).toBe(0);
    expect(bakeNativeExportPayload(manualOriginal, { hdrFilm: true }).gainMapScale).toBe(0.6);

    // Graded film stock defaults to SDR (0) and opt-in HDR Film (0.6), with subtle shadow toe & zero proTone
    const graded = createDefaultRecipe("dramatic-neutral", false);
    const gradedPayload = bakeNativeExportPayload(graded);
    expect(gradedPayload.gainMapScale).toBe(0);
    expect(gradedPayload.finish?.opticalToe).toBe(0.25);
    expect(gradedPayload.finish?.proToneStrength).toBe(0);
    expect(bakeNativeExportPayload(graded, { hdrFilm: true }).gainMapScale).toBe(0.6);

    // Neutral Original finish params carry opticalToe 0.35 + proToneStrength 0.45
    const neutralFinish = computeV3FinishParams(pureOriginal, { width: 3024, height: 4032 });
    expect(neutralFinish.opticalToe).toBe(0.35);
    expect(neutralFinish.proToneStrength).toBe(0.45);
  });

  it("enforces adaptive 10-bit HEIC quality, ISO 21496-1 Gain Map, Metal Still V3 upgrades, and Multi-Frame RAW Fusion contracts", () => {
    const pluginSwift = readFileSync(resolve(process.cwd(), "ios/App/App/TrouvailleCameraPlugin.swift"), "utf8");
    const stillMetal = readFileSync(resolve(process.cwd(), "ios/App/App/TrouvailleStillV3.metal"), "utf8");
    const stillSwift = readFileSync(resolve(process.cwd(), "ios/App/App/TrouvailleStillV3Pipeline.swift"), "utf8");
    const fusionMetal = readFileSync(resolve(process.cwd(), "ios/App/App/TrouvailleRawFusion.metal"), "utf8");
    const fusionSwift = readFileSync(resolve(process.cwd(), "ios/App/App/TrouvailleRawFusionPipeline.swift"), "utf8");
    const pbxproj = readFileSync(resolve(process.cwd(), "ios/App/App.xcodeproj/project.pbxproj"), "utf8");
    const captureTsx = readFileSync(resolve(process.cwd(), "src/components/CaptureScreen.tsx"), "utf8");

    // Phase A1 + A2: Adaptive HEIC quality + Apple/ISO 21496-1 Gain Map
    expect(pluginSwift).toContain("effectiveEncodingQuality(format:");
    expect(pluginSwift).toContain("kCGImageAuxiliaryDataTypeISOGainMap");
    expect(pluginSwift).toContain("loadBestGainMap(fromData:");
    expect(pluginSwift).toContain("loadBestGainMap(fromURL:");
    expect(captureTsx).toContain("quality: highResExport ? 0.89 : 0.86");

    // Phase A3 + B2 + B3: Still V3 Guided Filter, AgX roll-off, Optical Shadow Toe, Skin Chroma Denoise
    expect(stillMetal).toContain("opticalToe");
    expect(stillMetal).toContain("proToneStrength");
    expect(stillMetal).toContain("guidedBase");
    expect(stillMetal).toContain("rolledPeak");
    expect(stillMetal).toContain("chromaC");
    expect(stillSwift).toContain("u.u8.w > 0.001");
    expect(stillSwift).toContain("preU.u8.w > 0.001");

    // Phase B1: Multi-Frame Metal RAW Fusion + Bracket Capture + Xcode Registration
    expect(fusionMetal).toContain("kernel void rawfusion_luma_down2x");
    expect(fusionMetal).toContain("kernel void rawfusion_align_tiles");
    expect(fusionMetal).toContain("kernel void rawfusion_merge_frame");
    expect(fusionMetal).toContain("kernel void rawfusion_merge_highlight");
    expect(fusionMetal).toContain("kernel void rawfusion_finalize_sdr");
    expect(fusionMetal).toContain("kernel void rawfusion_synth_gainmap");
    expect(fusionSwift).toContain("readWriteTextureSupport != .tierNone");
    expect(fusionSwift).toContain("func fuseAndToneMap(");
    expect(fusionSwift).toContain("func synthesizeGainMap(");
    expect(fusionSwift).toContain("metalCIContext.clearCaches()");
    expect(fusionSwift).toContain("rawFrames[idx].data = Data()");
    expect(pluginSwift).toContain("AVCapturePhotoBracketSettings");
    expect(pluginSwift).toContain("didFinishCaptureFor resolvedSettings");
    expect(pluginSwift).toContain("selectFusionBracketOffsets");
    expect(pluginSwift).toContain("pOut.isZeroShutterLagEnabled = isNatural");
    expect(pluginSwift).toContain("pOut.isResponsiveCaptureEnabled = isNatural");
    expect(pluginSwift).toContain("pOut.isFastCapturePrioritizationEnabled = isNatural");
    expect(pluginSwift).toContain("pOut.isConstantColorEnabled = isNatural");
    expect(pluginSwift).toContain(".cacheIntermediates: false");
    expect(pluginSwift).toContain("CIFormat.RGBAh");
    expect(pluginSwift).toContain("clearCaches()");
    expect(pluginSwift).toContain("CVMetalTextureCacheFlush");
    expect(pluginSwift).toContain("didReceiveMemoryWarningNotification");
    expect(pluginSwift).toContain("aSanePreview");
    expect(pluginSwift).toContain("physicalMemory");
    expect(pbxproj).toContain("TrouvailleRawFusion.metal in Sources");
    expect(pbxproj).toContain("TrouvailleRawFusionPipeline.swift in Sources");

    // Fusion RAW stays in Settings -> Prefs, removed from top camera HUD
    const deckTsx = readFileSync(resolve(process.cwd(), "src/components/CameraSettingsDeck.tsx"), "utf8");
    expect(captureTsx).not.toContain("capture-profile-pill");
    expect(deckTsx).toContain("Fusion RAW");
    expect(deckTsx).toContain("4-frame merge");
  });
});
