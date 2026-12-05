import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  bakeNativeExportPayload,
  canUseNativePhotoExport,
  computeFilmPixelTransform,
  isPureOriginalRecipe,
  STANDARD_PHOTO_EXPORT_EDGE,
} from "./filmEngine";
import { createLookRecipe } from "./cameraLooks";
import { createDefaultRecipe, FILM_STOCKS, getFilmStock, getStocksForTab } from "./filmStocks";
import { encodeLut33ToBase64 } from "./cubeLutParser";
import { resolveV3EffectiveHalation } from "./shaders/v3Pipeline";
import { extensionForImageDataUrl } from "./saveToGallery";
import {
  captureFrameToActiveRoll,
  createInitialAppState,
  getPhotoMasterFileUri,
  importPhotoToRoll,
  migrateCameraPrefsV2,
} from "./rollStorage";

function decodeBase64Bytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

describe("Native 16-bit Photo Export & Pure Original Pass-Through", () => {
  it("detects pure Original recipes strictly via isPureOriginalRecipe", () => {
    const cleanOriginal = createLookRecipe("aster-400", { kind: "original" }, false);
    expect(isPureOriginalRecipe(cleanOriginal)).toBe(true);

    // Original with explicit autoToneEnabled: false stays pure Original
    expect(
      isPureOriginalRecipe({
        ...cleanOriginal,
        autoTone: {
          ev: 0.2,
          highlights: -0.1,
          shadows: 0.1,
          vibrance: 0.05,
          detail: 0,
          smartEv: 0.2,
          smartShadow: 0.4,
          smartHighlight: -0.1,
          localContrast: 0.05,
          version: 2,
        },
        autoToneEnabled: false,
      }),
    ).toBe(true);

    // Each disqualifying edit MUST return false
    expect(isPureOriginalRecipe({ ...cleanOriginal, dateStamp: true })).toBe(false);
    expect(isPureOriginalRecipe({ ...cleanOriginal, autoToneEnabled: true })).toBe(false);
    expect(isPureOriginalRecipe({ ...cleanOriginal, grain: 12 })).toBe(false);
    expect(isPureOriginalRecipe({ ...cleanOriginal, mood: "magic-hour" })).toBe(false);
    expect(isPureOriginalRecipe({ ...cleanOriginal, tone: "rose-dusk" })).toBe(false);
    expect(isPureOriginalRecipe(createDefaultRecipe("aster-400", false))).toBe(false);
    expect(isPureOriginalRecipe({ ...cleanOriginal, light: 55 })).toBe(false);
    expect(isPureOriginalRecipe({ ...cleanOriginal, color: 45 })).toBe(false);
    expect(isPureOriginalRecipe({ ...cleanOriginal, fade: 8 })).toBe(false);
    expect(isPureOriginalRecipe({ ...cleanOriginal, contrast: 54 })).toBe(false);
    expect(isPureOriginalRecipe({ ...cleanOriginal, temp: 53 })).toBe(false);
    expect(isPureOriginalRecipe({ ...cleanOriginal, tint: 47 })).toBe(false);
    expect(isPureOriginalRecipe({ ...cleanOriginal, halation: 10 })).toBe(false);
    expect(isPureOriginalRecipe({ ...cleanOriginal, bloom: 10 })).toBe(false);
    expect(isPureOriginalRecipe({ ...cleanOriginal, vignette: 10 })).toBe(false);
    expect(isPureOriginalRecipe({ ...cleanOriginal, optics: { leak: "edge-leak" } })).toBe(false);

    // Active crop / straighten / mirror on recipe or options MUST return false
    expect(
      isPureOriginalRecipe({
        ...cleanOriginal,
        crop: { rect: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 } },
      }),
    ).toBe(false);
    expect(
      isPureOriginalRecipe(cleanOriginal, {
        crop: { x: 0, y: 0.125, width: 1, height: 0.75 },
      }),
    ).toBe(false);
    expect(isPureOriginalRecipe(cleanOriginal, { straighten: 2.5 })).toBe(false);
    expect(isPureOriginalRecipe(cleanOriginal, { mirror: true })).toBe(false);

    // Identity crop / 0 straighten / mirror: false stays true
    expect(
      isPureOriginalRecipe(cleanOriginal, {
        crop: { x: 0, y: 0, width: 1, height: 1 },
        straighten: 0,
        mirror: false,
      }),
    ).toBe(true);
  });

  it("builds a zero-reencode pass-through payload for clean Original", () => {
    const cleanOriginal = createLookRecipe("aster-400", { kind: "original" }, false);
    const payload = bakeNativeExportPayload(cleanOriginal);

    expect(payload.isOriginalPassThrough).toBe(true);
    expect(payload.stockName).toBeUndefined();
    expect(payload.lutFloat32Base64).toBeUndefined();
    expect(payload.grain).toBe(0);
    expect(payload.halation).toBe(0);
    expect(payload.bloom).toBe(0);
    expect(payload.vignette).toBe(0);
    expect(payload.preGrainSoften).toBe(0);
    expect(payload.gainMapScale).toBe(1.0);
    expect(payload.dateStampText).toBeUndefined();
  });

  it("omits LUT and keeps gainMapScale 1.0 for Original with only crop/rotation/mirror", () => {
    const cleanOriginal = createLookRecipe("aster-400", { kind: "original" }, false);
    const payload = bakeNativeExportPayload(
      {
        ...cleanOriginal,
        crop: { rect: { x: 0.05, y: 0.1, w: 0.9, h: 0.8 }, angle: 3, flipX: true },
      },
    );

    expect(payload.isOriginalPassThrough).toBe(false);
    expect(payload.stockName).toBeUndefined();
    expect(payload.lutFloat32Base64).toBeUndefined();
    expect(payload.halation).toBe(0);
    expect(payload.bloom).toBe(0);
    expect(payload.grain).toBe(0);
    expect(payload.vignette).toBe(0);
    expect(payload.preGrainSoften).toBe(0);
    expect(payload.gainMapScale).toBe(1.0);
    expect(payload.crop).toEqual({ x: 0.05, y: 0.1, width: 0.9, height: 0.8 });
    expect(payload.rotation).toBe(3);
    expect(payload.mirror).toBe(true);
  });

  it("encodes a 33^3 Float32 RGBA LUT (574,992 bytes, r-fastest) with stockName & preGrainSoften gating for film stocks", () => {
    const stockId = "aster-400";
    const stock = getFilmStock(stockId);
    const zeroGrainRecipe = {
      ...createDefaultRecipe(stockId, false),
      engineVersion: 3 as const,
      grain: 0,
      vignette: 0,
      light: 54,
      temp: 56,
      tint: 48,
      contrast: 55,
      fade: 10,
    };

    const payload = bakeNativeExportPayload(zeroGrainRecipe);
    expect(payload.isOriginalPassThrough).toBe(false);
    expect(payload.stockName).toBe(stock.name);
    expect(payload.stockName?.length).toBeGreaterThan(0);
    expect(payload.lutDimension).toBe(33);
    expect(payload.grain).toBe(0);
    expect(payload.preGrainSoften).toBe(0);
    expect(payload.gainMapScale).toBe(0);
    expect(payload.lutFloat32Base64).toBeTruthy();

    const rawBytes = decodeBase64Bytes(payload.lutFloat32Base64!);
    expect(rawBytes.byteLength).toBe(33 * 33 * 33 * 4 * 4);
    expect(rawBytes.byteLength).toBe(574992);

    const floats = new Float32Array(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength / 4);
    expect(floats.length).toBe(33 * 33 * 33 * 4);

    // Verify r-fastest ((b * 33 + g) * 33 + r) * 4 layout matches CPU pixel transform
    for (const b of [0, 8, 16, 24, 32]) {
      for (const g of [0, 8, 16, 24, 32]) {
        for (const r of [0, 8, 16, 24, 32]) {
          const at = ((b * 33 + g) * 33 + r) * 4;
          const [cr, cg, cb] = computeFilmPixelTransform(
            (r * 255) / 32,
            (g * 255) / 32,
            (b * 255) / 32,
            0.5,
            0.5,
            zeroGrainRecipe,
            stock,
            1,
            false,
          );
          expect(Math.abs(floats[at] * 255 - cr)).toBeLessThanOrEqual(4);
          expect(Math.abs(floats[at + 1] * 255 - cg)).toBeLessThanOrEqual(4);
          expect(Math.abs(floats[at + 2] * 255 - cb)).toBeLessThanOrEqual(4);
          expect(floats[at + 3]).toBe(1.0);
        }
      }
    }

    // With grain > 0, preGrainSoften engages on analog stocks; with dateStamp, dateStampText/Color/Position/Style populate
    const grainedStamped = bakeNativeExportPayload(
      {
        ...createDefaultRecipe(stockId, true),
        grain: 30,
        dateStyle: "dot",
        datePosition: "top-left",
      },
      { stampDate: new Date("2026-11-19T12:00:00.000Z") },
    );
    expect(grainedStamped.grain).toBeCloseTo(0.3, 4);
    expect(grainedStamped.preGrainSoften).toBeGreaterThan(0);
    expect(grainedStamped.dateStampText).toBe("'26.11.19");
    expect(grainedStamped.dateStampColor).toBe("amber");
    expect(grainedStamped.dateStampPosition).toBe("top-left");
    expect(grainedStamped.dateStampStyle).toBe("dot");
    expect(grainedStamped.flashFired).toBeUndefined();
    expect(
      bakeNativeExportPayload({ ...createDefaultRecipe(stockId, false), flashFired: true }).flashFired,
    ).toBe(true);
    expect(STANDARD_PHOTO_EXPORT_EDGE).toBe(4032);
  });

  it("supports custom .cube LUTs and lookIntensity blending cleanly in bakeNativeExportPayload", () => {
    const lut33 = new Uint8Array(33 ** 3 * 4);
    for (let g = 0; g < 33; g++) {
      for (let b = 0; b < 33; b++) {
        for (let r = 0; r < 33; r++) {
          const at = ((g * 33 + b) * 33 + r) * 4;
          lut33[at] = Math.min(255, Math.round((r / 32) * 255 * 1.1));
          lut33[at + 1] = Math.round((g / 32) * 255 * 0.9);
          lut33[at + 2] = Math.round((b / 32) * 255 * 0.85);
          lut33[at + 3] = 255;
        }
      }
    }
    const baseCustom = {
      ...createLookRecipe("aster-400", { kind: "original" }, false),
      customLutData: encodeLut33ToBase64(lut33),
      grain: 0,
    };

    const full = bakeNativeExportPayload({ ...baseCustom, lookIntensity: 100 });
    const zero = bakeNativeExportPayload({ ...baseCustom, lookIntensity: 0 });
    expect(full.lutFloat32Base64).toBeTruthy();
    expect(zero.lutFloat32Base64).toBeTruthy();

    const zeroBytes = decodeBase64Bytes(zero.lutFloat32Base64!);
    const zeroFloats = new Float32Array(zeroBytes.buffer, zeroBytes.byteOffset, zeroBytes.byteLength / 4);
    const midIdx = ((16 * 33 + 16) * 33 + 16) * 4;
    expect(zeroFloats[midIdx]).toBeCloseTo(0.5, 4);
    expect(zeroFloats[midIdx + 1]).toBeCloseTo(0.5, 4);
    expect(zeroFloats[midIdx + 2]).toBeCloseTo(0.5, 4);
  });

  it("does NOT inject 0.16 global halation in v3Pipeline when dateStamp is enabled on a 0-halation recipe", () => {
    expect(resolveV3EffectiveHalation(0)).toBe(0);
    expect(resolveV3EffectiveHalation(-0.1)).toBe(0);
    expect(resolveV3EffectiveHalation(0.24)).toBeCloseTo(0.24, 6);

    const v3Source = readFileSync(resolve(process.cwd(), "src/lib/shaders/v3Pipeline.ts"), "utf8");
    expect(v3Source).not.toMatch(/Math\.max\s*\(\s*params\.halation\s*,\s*0\.16\s*\)/);
    expect(v3Source).not.toContain("hasEmissiveStamp ? Math.max");
  });

  it("routes web-only optics overlays out of native Metal export and matches image data URL extensions strictly", () => {
    const stock = createDefaultRecipe("aster-400", true);
    expect(canUseNativePhotoExport(stock)).toBe(true);
    expect(canUseNativePhotoExport({ ...stock, flashFired: true }, { hasSubjectMask: false })).toBe(true);
    expect(canUseNativePhotoExport({ ...stock, flashFired: true }, { hasSubjectMask: true })).toBe(true);
    expect(canUseNativePhotoExport({ ...stock, optics: { leak: "edge-leak" } })).toBe(true);
    expect(canUseNativePhotoExport({ ...stock, optics: { flare: "blue-streak" } })).toBe(true);
    expect(canUseNativePhotoExport({ ...stock, optics: { lens: "holga" } })).toBe(true);
    expect(canUseNativePhotoExport({ ...stock, optics: { patina: "fine-dust" } })).toBe(false);
    expect(canUseNativePhotoExport({ ...stock, optics: { flare: "chroma-shift" } })).toBe(false);

    // JPEG data URLs must NEVER get a .png or .heic download extension
    expect(extensionForImageDataUrl("data:image/jpeg;base64,/9j/4AAQ", "png")).toBe(".jpg");
    expect(extensionForImageDataUrl("data:image/jpeg;base64,/9j/4AAQ", "heic")).toBe(".jpg");
    expect(extensionForImageDataUrl("data:image/png;base64,iVBORw0KGgo=", "jpeg")).toBe(".png");
    expect(extensionForImageDataUrl("data:image/heic;base64,AAAA", "jpeg")).toBe(".heic");
  });

  it("defaults exportQuality to high (Pro-gated in App) and persists masterFileUri on captures & imports", () => {
    const initial = createInitialAppState();
    expect(initial.exportQuality).toBe("high");
    // jsdom test environment is web (non-native iOS), so default format is jpeg
    expect(initial.exportFormat).toBe("jpeg");

    const captured = captureFrameToActiveRoll(initial, "trouvaille-cam://media/photos/cap-preview.jpg", undefined, {
      photoFileUri: "file:///var/mobile/Documents/photos/cap-master.heic",
      masterFileUri: "file:///var/mobile/Documents/photos/cap-master.heic",
    });
    expect(getPhotoMasterFileUri(captured.photo)).toBe("file:///var/mobile/Documents/photos/cap-master.heic");
    expect(captured.photo.originalDataUrl).toBe("trouvaille-cam://media/photos/cap-preview.jpg");

    const imported = importPhotoToRoll(
      captured.nextState,
      "trouvaille-cam://media/photos/imp-preview.jpg",
      "aster-400",
      undefined,
      undefined,
      undefined,
      {
        photoFileUri: "file:///var/mobile/Documents/photos/imp-master.heic",
        masterFileUri: "file:///var/mobile/Documents/photos/imp-master.heic",
      },
    );
    expect(getPhotoMasterFileUri(imported.photo)).toBe("file:///var/mobile/Documents/photos/imp-master.heic");
    expect(imported.photo.originalDataUrl).toBe("trouvaille-cam://media/photos/imp-preview.jpg");
  });

  it("exposes 26 unique poetic one-word stocks across Film (12), Cinema (8), and B&W (6) with clean Dramatic/B&W LUTs", () => {
    expect(FILM_STOCKS).toHaveLength(26);
    expect(getStocksForTab("film")).toHaveLength(12);
    expect(getStocksForTab("cinema")).toHaveLength(8);
    expect(getStocksForTab("bw")).toHaveLength(6);

    // Candid renamed to Kairos; all 26 names are unique single poetic words
    expect(getFilmStock("flash-35").name).toBe("Kairos");
    const names = FILM_STOCKS.map((s) => s.name);
    expect(names).not.toContain("Candid");
    expect(new Set(names).size).toBe(26);
    for (const name of names) {
      expect(name.trim().split(/\s+/)).toHaveLength(1);
    }

    // Cinema leads with Dramatic trio (Nemesis, Metanoia, Boreal)
    expect(getStocksForTab("cinema").slice(0, 3).map((s) => s.name)).toEqual(["Nemesis", "Metanoia", "Boreal"]);
    // B&W contains all 6 poetic monochrome stocks including Void, Lumen, Elegy, Verite
    expect(getStocksForTab("bw").map((s) => s.name)).toEqual(["Void", "Lumen", "Vellum", "Elegy", "Verite", "Umbra"]);
    for (const bwStock of getStocksForTab("bw")) {
      expect(bwStock.monochrome).toBe(true);
    }

    // Verify finite 33^3 Float32 LUTs and zero preGrainSoften on clean 0-grain stocks
    for (const id of ["dramatic-neutral", "dramatic-warm", "dramatic-cool", "mono-dramatic", "silvertone-100"] as const) {
      const recipe = createDefaultRecipe(id, false);
      expect(recipe.grain).toBe(0);
      const payload = bakeNativeExportPayload(recipe);
      expect(payload.preGrainSoften).toBe(0);
      expect(payload.lutFloat32Base64).toBeTruthy();
      const raw = decodeBase64Bytes(payload.lutFloat32Base64!);
      expect(raw.byteLength).toBe(574992);
      const floats = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
      for (let i = 0; i < floats.length; i += 4096) {
        expect(Number.isFinite(floats[i])).toBe(true);
      }
    }
  });

  it("migrates legacy downgrade-prone prefs once in migrateCameraPrefsV2 while preserving subsequent user choices", () => {
    const legacy = {
      ...createInitialAppState(),
      prefsVersion: 0,
      exportFormat: "png" as const,
      exportQuality: "standard" as const,
      savedCameraPrefs: { captureProfile: "superraw" as const, ratio: "3:4" as const },
    };
    const migrated = migrateCameraPrefsV2(legacy);
    expect(migrated.prefsVersion).toBe(2);
    expect(migrated.exportFormat).toBe("jpeg"); // web default in jsdom; "heic" on native iOS
    expect(migrated.exportQuality).toBe("high");
    expect(migrated.savedCameraPrefs?.captureProfile).toBe("natural");

    // Once migrated (prefsVersion === 2), explicit user choice of PNG is preserved
    const userPickedPng = { ...migrated, exportFormat: "png" as const };
    expect(migrateCameraPrefsV2(userPickedPng).exportFormat).toBe("png");
  });

  it("enforces SDR Display P3 parity across graded exports while keeping Pure Original HDR Gain Map 1.0", () => {
    const pureOriginal = createLookRecipe("aster-400", { kind: "original" }, false);
    expect(bakeNativeExportPayload(pureOriginal).gainMapScale).toBe(1.0);
    expect(
      bakeNativeExportPayload({
        ...pureOriginal,
        crop: { rect: { x: 0.05, y: 0.05, w: 0.9, h: 0.9 } },
      }).gainMapScale,
    ).toBe(1.0);

    // Graded film stock, Original + custom LUT, and Original + exposure edit must all omit HDR gain map (scale 0)
    expect(bakeNativeExportPayload(createDefaultRecipe("dramatic-neutral", false)).gainMapScale).toBe(0);

    const lut33 = new Uint8Array(33 ** 3 * 4);
    for (let g = 0; g < 33; g++) {
      for (let b = 0; b < 33; b++) {
        for (let r = 0; r < 33; r++) {
          const at = ((g * 33 + b) * 33 + r) * 4;
          lut33[at] = Math.round((r / 32) * 255);
          lut33[at + 1] = Math.round((g / 32) * 255);
          lut33[at + 2] = Math.round((b / 32) * 255);
          lut33[at + 3] = 255;
        }
      }
    }
    expect(
      bakeNativeExportPayload({
        ...pureOriginal,
        customLutData: encodeLut33ToBase64(lut33),
      }).gainMapScale,
    ).toBe(0);
    expect(
      bakeNativeExportPayload({
        ...pureOriginal,
        light: 62,
      }).gainMapScale,
    ).toBe(0);

    const swiftSource = readFileSync(resolve(process.cwd(), "ios/App/App/TrouvailleCameraPlugin.swift"), "utf8");
    const metalSource = readFileSync(resolve(process.cwd(), "ios/App/App/TrouvailleFilmShaders.metal"), "utf8");

    expect(swiftSource).not.toContain("injectGainMapEdrHeadroom");
    expect(swiftSource).not.toContain("extP3Space");
    expect(swiftSource).toContain(".expandToHDR");
    expect(swiftSource).toContain("preserveHdrMetadata");
    expect(swiftSource).toContain('makerApple.removeValue(forKey: "33")');
    expect(swiftSource).toContain('makerApple.removeValue(forKey: "48")');
    expect(swiftSource).toContain("metalCI.render(baseImg, to: ioTex, commandBuffer: cb, bounds: bounds, colorSpace: p3Space)");
    expect(metalSource).not.toContain("excess * 0.75f");
  });

  it("enforces Engine v5 optical parity, Swift SmartLight v3 sync, RAW tuning, and 7-segment LED stamp", () => {
    const pureOriginal = createLookRecipe("aster-400", { kind: "original" }, false);
    expect(bakeNativeExportPayload(pureOriginal).organicClarity).toBe(0);
    expect(bakeNativeExportPayload(createDefaultRecipe("dramatic-neutral", false)).organicClarity).toBe(0.3);
    expect(bakeNativeExportPayload(createDefaultRecipe("mono-dramatic", false)).organicClarity).toBe(0.3);
    expect(bakeNativeExportPayload(createDefaultRecipe("portra-atelier", false)).organicClarity).toBe(0.06);
    expect(bakeNativeExportPayload(createDefaultRecipe("aster-400", false)).organicClarity).toBe(0);

    const swiftSource = readFileSync(resolve(process.cwd(), "ios/App/App/TrouvailleCameraPlugin.swift"), "utf8");
    const metalSource = readFileSync(resolve(process.cwd(), "ios/App/App/TrouvailleFilmShaders.metal"), "utf8");

    expect(swiftSource).toContain("previewOrganicClarity");
    expect(swiftSource).toContain('call.getDouble("organicClarity")');
    expect(swiftSource).toContain("rawFilter.boostAmount = 0.25");
    expect(swiftSource).toContain("rawFilter.sharpnessAmount = 0.15");
    expect(swiftSource).toContain("rawFilter.localToneMapAmount = 0.25");
    expect(swiftSource).toContain('let wantPrime = !isFront && (self.captureProfile == "raw" || self.captureProfile == "superraw")');
    expect(swiftSource).toContain("quartzGlyphCode(for:");
    expect(swiftSource).toContain("drawQuartzGlyph(");
    expect(swiftSource).toContain('UIFont(name: "Menlo-Bold"');
    expect(swiftSource).toContain("let stockEvCap: Float = shadowScale <= 0.45 ? 0.24 : 0.60");
    expect(metalSource).toContain("if (u.motionAndFlags.w > 0.5f && grainAmt <= 0.005f)");
    expect(metalSource).toContain("smoothstep(0.025f, 0.12f, length(base - avg1)) * 0.22f");
  });

  it("wires v1.9.1 iOS Open-in-Trouvaille image import and Lock Screen / Action Button stock shortcuts", () => {
    const plist = readFileSync(resolve(process.cwd(), "ios/App/App/Info.plist"), "utf8");
    const sceneDelegate = readFileSync(resolve(process.cwd(), "ios/App/App/SceneDelegate.swift"), "utf8");
    const intents = readFileSync(resolve(process.cwd(), "ios/App/App/TrouvailleAppIntents.swift"), "utf8");
    const widget = readFileSync(resolve(process.cwd(), "ios/App/TrouvailleWidget/TrouvailleWidget.swift"), "utf8");

    expect(plist).toContain("CFBundleDocumentTypes");
    expect(plist).toContain("public.image");
    expect(plist).toContain("LSSupportsOpeningDocumentsInPlace");
    expect(sceneDelegate).toContain("handleSharedImageFileURL");
    expect(sceneDelegate).toContain('comps.host = "import-file"');
    expect(sceneDelegate).toContain("ApplicationDelegateProxy.shared.application");
    expect(intents).toContain("enum TrouvailleQuickStock");
    expect(intents).toContain('case meraki = "cine-2383"');
    expect(intents).toContain("trouvaille://camera?stock=");
    expect(widget).toContain("AppIntentControlConfiguration");
    expect(widget).toContain("OpenURLIntent(");
    expect(widget).toContain("TrouvailleControlStock");
  });
});
