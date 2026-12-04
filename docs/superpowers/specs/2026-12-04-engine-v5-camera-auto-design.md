# Trouvaille Engine v5 — Color Science, Editorial Auto Darkroom & Camera Optical Parity Design

**Date:** 2026-12-04
**Status:** Ready for user approval (Builder-checked; Phase 2 of 2, follows Phase 1 SDR Export Parity Hotfix)
**Visual Reference:** Conversation artifact `phase2_color_contact_sheets.md` (Sheet 1 V2, Sheet 2 V3 matched to Competitor Ref 1 & Ref 2, Sheet 3 V2)

## 1. Intent & Why

Phase 1 fixed the native iOS export over-bright bug. Phase 2 closes three remaining craft gaps against top-tier iOS film & cinema apps:
1. **Color Science:** `Nemesis` (`dramatic-neutral`), `Metanoia`, and `Boreal` were over-saturated (`1.10–1.34`) with forced bright whites (`anchorWhite: true`) instead of authentic iOS Dramatic's desaturated matte-highlight editorial curve. Meanwhile `Meraki`, `Mirage`, and `Solace` looked bright/digital compared to dense Japanese cinema prints (velvety lifted emerald-teal shadows, creamy olive-ivory or golden-apricot highlights, muted sage-cyan skies).
2. **Auto-Editing:** `autoTone.ts` only lifted shadows/exposure — lacking gentle white-balance cast cleanup, harsh-sun highlight compression, overcast midtone contrast, and stock-aware shadow protection for dark Dramatic/Cinema stocks.
3. **Camera Output & Parity:** Live viewfinder clarity (`0.16`), WebGL2 Develop (`stockSpec.detail`), native export clarity (`0.22`), live SmartLight (`nightDark * 0.85`), and native date stamps (`Menlo-Bold` vs WebGL2 7-segment Quartz LED) diverged; processed iPhone HEIC showed harsh 1px digital sharpening halos; and the existing Swift RAW/ProRAW capture pipeline was unreachable from Camera Settings.

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **Authentic iOS Dramatic Trio (`Nemesis`, `Metanoia`, `Boreal`):** Desaturated editorial chroma (`0.68–0.74`), matte rolled highlights (`highlightPull`), sculpted midtones (`midtonePull`), deep dark shadows, darkened skies, preserved crimson/skin accents.
- **Competitor-Grade Japanese Cinema Trio (`Meraki`, `Mirage`, `Solace`):**
  - `Meraki` (`cine-2383`): Matches & surpasses Competitor Ref 1 (Japanese commuter train) — velvety lifted emerald-teal shadows (zero `R=0` clip), cool emerald-slate midtones, creamy warm olive-ivory rolled highlights, protected natural skin (`hue ~52.7°`, `cRatio ~0.94`).
  - `Mirage` (`teal-200`): Matches & surpasses Competitor Ref 2 (Japanese golden dusk) — velvety lifted dark slate-teal shadows, luminous golden-apricot sunlit highlights, calm desaturated sage-cyan sky, protected skin (`hue ~49.4°`, `cRatio ~1.08`).
  - `Solace` (`eterna-3513`): Original soft-cinema latitude inspired by modern dynamic-range compression (silky rolled highlights, muted foliage/sky, glowing warm skin/amber; zero verbatim third-party `.xmp` copying).
- **Flagship Film & B&W Polish:** Refine highlight roll-off & density on `Kyoto` (`classic-neg-200`), `Aurelia` (`portra-atelier`), `Solis` (`gold-400`), and `Void` (`mono-dramatic`). Keep the curated 26-stock roster (12 Film / 8 Cinema / 6 B&W).
- **Editorial Auto Darkroom v3 (Stock-Aware):** Gentle ~60% neutral-biased Auto WB, dynamic harsh-sun/bright-sky highlight recovery, overcast midtone contrast polish, and stock-aware shadow/EV guards (`0.42` Dramatic, `0.62` deep Cinema, `0.70` mono) applied identically in WebGL2 Develop and native 33³ LUT export.
- **Camera Optical Parity + Anti-Oversharpen + 7-Segment LED Stamp + Optional RAW:**
  - Unify per-stock `organicClarity` (`stockSpec.detail ?? 0`) across live Metal viewfinder, WebGL2 Develop, and native Metal export.
  - Sync `TrouvailleSmartLightAnalyzer` (Swift live viewfinder) EV/shadow/highlight formulas with `autoTone.ts` v3.
  - Un-nest and strengthen gentle 1px ISP halo suppression for all 0-grain graded stocks in Metal (`TrouvailleFilmShaders.metal`).
  - Upgrade native `compositeDateStamp` to 7-segment Quartz LED vector rendering matching `QUARTZ_LED_GLSL` (with `Menlo-Bold` fallback for letter/Kanji styles).
  - Expose one clean **Capture: `Natural` | `RAW`** segmented toggle in `CameraSettingsDeck` (native iOS rear-camera RAW/ProRAW supported; default `natural` fast HEIC; Open Atelier free access — builder call noted for user review).

### Non-Goals
- Adding stocks beyond 26 or renaming stocks/tabs.
- Replacing fast Natural HEIC default with RAW-first capture or adding manual ISO/shutter dials.
- Re-calibrating the remaining 16 stocks not listed above.
- Running live Auto WB/Auto Contrast in the 60fps Metal viewfinder (Apple hardware AWB already runs live; Auto WB/Contrast polish stills cleanly post-capture without viewfinder flicker).

### Anti-Goals
- No verbatim `.xmp` copying or trademarked names (`v18Polish.test.ts`).
- No `R=0` digital shadow crush or unnatural skin (`hue` stays `35..75°`, `chromaRatio` stays `0.85..1.35` across all color stocks).
- No regression to Phase 1 SDR export parity (`gainMapScale: 1.0` Pure Original, `0` graded, stripped `{MakerApple}` `"33"`/`"48"`).

## 3. Approaches Considered

1. **Approach A — Unified Engine v5 + Camera Parity & Optional RAW (Selected):**
   6-line `highlightPull`/`midtonePull` in `filmLab.ts`, 10 verified stock recipes, stock-aware `autoTone.ts` v3 piped identically into WebGL2 & native 33³ LUT, Swift/Metal clarity/SmartLight/halo/7-seg-stamp parity, and one clean `Natural | RAW` toggle wired to existing Swift `CIRAWFilter` support.
2. **Approach B — Color & Auto Only (Rejected):**
   Skips Swift/Metal/Camera improvements, leaving viewfinder/export clarity drift, `Menlo-Bold` stamp mismatch, 1px ISP halos, and hidden RAW pipeline unresolved.

## 4. Detailed Technical Design

### 4.1 Color Engine v5 (`src/lib/filmLab.ts`, `src/lib/filmStocks.ts`)

#### Tone Sculpting Stage (`highlightPull` & `midtonePull`)
Add optional `highlightPull?: number` and `midtonePull?: number` to `FilmLabParams` (default `0`).
Placement: at the very end of `evaluateFilmLab` — **after** `evaluateGradeStage` returns (so it applies cleanly to `mono-dramatic` and runs after `skinProtect` & split-toning), **skipped** when `opts?.gradeOnly` is true (so mood/tone grade overlays remain unaffected), and **skipped** when both values are `<= 1e-4`.

Exact verified formula (sRGB display domain, luminance-preserving hue ratio):
```ts
const hiPull = p.highlightPull ?? 0;
const midPull = p.midtonePull ?? 0;
if (!opts?.gradeOnly && (Math.abs(hiPull) > 1e-4 || Math.abs(midPull) > 1e-4)) {
  const lum = 0.2126 * out[0] + 0.7152 * out[1] + 0.0722 * out[2];
  const hiW = smoothstep(0.46, 0.98, lum);
  const hiDrop = hiPull * hiW * (0.35 + 0.65 * lum);
  const midBell = 4 * lum * (1 - lum);
  const midShift = midPull * midBell;
  const targetLum = clamp01(lum - hiDrop + midShift);
  const scale = lum > 1e-4 ? targetLum / lum : 1;
  out = [clamp01(out[0] * scale), clamp01(out[1] * scale), clamp01(out[2] * scale)];
}
```
Note: `anchorWhite` is `false` on all 10 recalibrated stocks (none of them opt into white-point lift).

#### Exact Verified V2/V3 `FILM_LAB_STOCKS` Recipes (All 10 Stocks)
All 10 use `splitCurve: "sculpted"` and default `crosstalk: 0.08` unless `dyeMatrix` is specified:

1. **`dramatic-neutral` (Nemesis 200 — iOS Dramatic):**
   - `exposure: -0.24`, `cast: [-0.006, -0.002, 0.008]`, `negGamma: [0.64, 0.64, 0.64]`, `colorDensity: 0.38`
   - `printContrast: 1.44`, `printBalance: [-0.003, 0.0, 0.005]`, `toe: 1.30`, `shoulder: 0.72`, `black: 0.003`, `white: 0.952`, `highlightPull: 0.14`, `midtonePull: -0.055`, `anchorWhite: false`
   - `saturation: 0.68`, `skinProtect: 0.86`
   - `split: { shadow: [-0.014, -0.002, 0.018], midtone: [-0.006, -0.001, 0.009], highlight: [0.002, 0.002, 0.002] }`
   - `hue`: `[ { at: 25, width: 26, shift: -2, chroma: 1.12, density: 0.24 }, { at: 54, width: 24, shift: 1, chroma: 0.94, light: 0.008 }, { at: 90, width: 26, shift: -8, chroma: 0.80, light: -0.010 }, { at: 142, width: 30, shift: -6, chroma: 0.72, light: -0.016, density: 0.26 }, { at: 245, width: 34, shift: -6, chroma: 0.82, light: -0.032, density: 0.30 } ]`
   - `filmStocks.ts`: `detail: 0.30` (was `0.24`), `saturation: 0.72` (metadata sync)

2. **`dramatic-warm` (Metanoia 200 — iOS Dramatic Warm):**
   - `exposure: -0.20`, `cast: [0.012, 0.003, -0.013]`, `negGamma: [0.63, 0.63, 0.62]`, `colorDensity: 0.30`
   - `printContrast: 1.38`, `printBalance: [0.006, 0.002, -0.009]`, `toe: 1.24`, `shoulder: 0.74`, `black: 0.004`, `white: 0.955`, `highlightPull: 0.12`, `midtonePull: -0.045`, `anchorWhite: false`
   - `saturation: 0.74`, `skinProtect: 0.90`
   - `split: { shadow: [0.012, 0.002, -0.014], midtone: [0.010, 0.004, -0.010], highlight: [0.026, 0.014, -0.022] }`
   - `hue`: `[ { at: 26, width: 24, shift: 2, chroma: 1.10, density: 0.18 }, { at: 54, width: 24, shift: 2, chroma: 0.96, light: 0.010 }, { at: 86, width: 28, shift: -6, chroma: 0.88 }, { at: 142, width: 30, shift: -10, chroma: 0.72, light: -0.014, density: 0.22 }, { at: 242, width: 32, shift: -4, chroma: 0.78, light: -0.026, density: 0.26 } ]`
   - `filmStocks.ts`: `detail: 0.28` (was `0.22`), `saturation: 0.76`

3. **`dramatic-cool` (Boreal 200 — iOS Dramatic Cool):**
   - `exposure: -0.20`, `cast: [-0.012, 0.002, 0.016]`, `negGamma: [0.62, 0.63, 0.65]`, `colorDensity: 0.28`
   - `printContrast: 1.40`, `printBalance: [-0.007, 0.002, 0.011]`, `toe: 1.26`, `shoulder: 0.72`, `black: 0.003`, `white: 0.952`, `highlightPull: 0.13`, `midtonePull: -0.048`, `anchorWhite: false`
   - `saturation: 0.72`, `skinProtect: 0.88`
   - `split: { shadow: [-0.030, 0.008, 0.042], midtone: [-0.010, 0.003, 0.015], highlight: [-0.012, 0.005, 0.022] }`
   - `hue`: `[ { at: 24, width: 26, shift: -2, chroma: 1.08, density: 0.18 }, { at: 54, width: 24, shift: -1, chroma: 0.94, light: 0.008 }, { at: 142, width: 30, shift: 14, chroma: 0.74, light: -0.014, density: 0.22 }, { at: 242, width: 34, shift: -4, chroma: 0.88, light: -0.028, density: 0.26 } ]`
   - `filmStocks.ts`: `detail: 0.28` (was `0.24`), `saturation: 0.74`

4. **`cine-2383` (Meraki 250 — Ref 1 Japanese Commuter Train Emerald-Teal + Olive-Cream):**
   - `exposure: -0.10`, `cast: [-0.018, 0.011, 0.008]`, `negGamma: [0.60, 0.59, 0.61]`
   - `dyeMatrix: [1.05, -0.03, -0.02, -0.02, 1.05, -0.03, -0.03, 0.01, 1.02]`, `colorDensity: 0.40`
   - `printContrast: 1.24`, `printBalance: [-0.002, 0.008, -0.010]`, `toe: 1.00`, `shoulder: 0.72`, `black: 0.022`, `white: 0.946`, `highlightPull: 0.14`, `midtonePull: -0.024`
   - `saturation: 0.84`, `skinProtect: 0.88`
   - `split: { shadow: [-0.020, 0.016, 0.022], midtone: [-0.022, 0.014, 0.010], highlight: [0.026, 0.034, -0.056] }`
   - `hue`: `[ { at: 26, width: 26, shift: 4, chroma: 1.02, light: -0.004, density: 0.16 }, { at: 54, width: 26, shift: 2, chroma: 0.96, light: 0.012 }, { at: 90, width: 28, shift: -8, chroma: 0.86, light: -0.002 }, { at: 142, width: 30, shift: 22, chroma: 0.84, light: -0.014, density: 0.22 }, { at: 200, width: 28, shift: -8, chroma: 0.88, light: -0.014 }, { at: 245, width: 32, shift: -20, chroma: 0.84, light: -0.024, density: 0.24 } ]`
   - `filmStocks.ts`: keep existing `detail` & grain unchanged.

5. **`teal-200` (Mirage 200 — Ref 2 Japanese Golden Dusk + Muted Sage-Cyan Sky):**
   - `exposure: -0.06`, `cast: [-0.004, 0.005, 0.001]`, `negGamma: [0.59, 0.59, 0.60]`
   - `dyeMatrix: [1.05, -0.03, -0.02, -0.02, 1.04, -0.02, -0.03, 0.02, 1.01]`, `colorDensity: 0.34`
   - `printContrast: 1.22`, `printBalance: [0.008, 0.004, -0.012]`, `toe: 0.98`, `shoulder: 0.72`, `black: 0.022`, `white: 0.950`, `highlightPull: 0.12`, `midtonePull: -0.016`
   - `saturation: 0.88`, `skinProtect: 0.88`
   - `split: { shadow: [-0.016, 0.012, 0.016], midtone: [0.008, 0.006, -0.008], highlight: [0.072, 0.026, -0.078] }`
   - `hue`: `[ { at: 25, width: 28, shift: 6, chroma: 1.06, light: 0.006, density: 0.14 }, { at: 58, width: 28, shift: -4, chroma: 1.14, light: 0.020 }, { at: 90, width: 28, shift: -12, chroma: 1.02, light: 0.008 }, { at: 138, width: 30, shift: -8, chroma: 0.76, light: -0.018, density: 0.24 }, { at: 198, width: 30, shift: -6, chroma: 0.86, light: -0.010 }, { at: 242, width: 36, shift: -26, chroma: 0.82, light: -0.022, density: 0.22 } ]`
   - `filmStocks.ts`: keep existing `detail` & grain unchanged.

6. **`eterna-3513` (Solace 250 — Soft Cinema Latitude & Highlight Compression):**
   - `exposure: -0.02`, `cast: [-0.006, 0.005, 0.002]`, `negGamma: [0.58, 0.59, 0.60]`
   - `dyeMatrix: [1.04, -0.02, -0.02, -0.02, 1.06, -0.04, -0.03, 0.02, 1.01]`, `colorDensity: 0.32`
   - `printContrast: 1.18`, `printBalance: [0.002, 0.004, -0.005]`, `toe: 0.94`, `shoulder: 0.68`, `black: 0.018`, `white: 0.954`, `highlightPull: 0.15`, `midtonePull: -0.014`
   - `saturation: 0.84`, `skinProtect: 0.88`
   - `split: { shadow: [-0.020, 0.016, 0.020], midtone: [-0.002, 0.004, 0.0], highlight: [0.024, 0.016, -0.024] }`
   - `hue`: `[ { at: 26, width: 26, shift: 8, chroma: 0.98, light: 0.004, density: 0.14 }, { at: 54, width: 26, shift: 3, chroma: 1.06, light: 0.024 }, { at: 90, width: 28, shift: -8, chroma: 0.88, light: 0.006 }, { at: 142, width: 30, shift: 10, chroma: 0.74, light: -0.014, density: 0.22 }, { at: 200, width: 28, shift: -10, chroma: 0.76, light: -0.016 }, { at: 245, width: 34, shift: -16, chroma: 0.76, light: -0.028, density: 0.24 } ]`
   - `filmStocks.ts`: keep existing `detail` & grain unchanged.

7. **`classic-neg-200` (Kyoto 200 — Flagship Polish):** keep existing recipe, update `shoulder: 0.76`, `white: 0.972`, `highlightPull: 0.08`, `colorDensity: 0.44`.
8. **`portra-atelier` (Aurelia 400 — Flagship Polish):** keep existing recipe, update `exposure: 0.10`, `shoulder: 0.76`, `white: 0.980`, `highlightPull: 0.06`, `colorDensity: 0.24`, `saturation: 1.00`.
9. **`gold-400` (Solis 400 — Flagship Polish):** keep existing recipe, update `exposure: 0.10`, `shoulder: 0.74`, `white: 0.978`, `highlightPull: 0.08`, `black: 0.014`, `toe: 0.82`, `colorDensity: 0.22`, `saturation: 1.10`.
10. **`mono-dramatic` (Void 100 — Authentic Noir Dramatic B&W):** `mono: [0.58, 0.34, 0.08]`, `exposure: -0.14`, `negGamma: [0.64, 0.64, 0.64]`, `printContrast: 1.44`, `toe: 1.28`, `shoulder: 0.78`, `black: 0.002`, `white: 0.968`, `highlightPull: 0.10`, `midtonePull: -0.035`; `filmStocks.ts`: `detail: 0.30` (was `0.26`).

#### Color Science Test Updates (`lookQuality.test.ts`, `dazzFamilies.test.ts`)
- In `lookQuality.test.ts`: classify `dramatic-neutral`, `dramatic-warm`, `dramatic-cool`, `cine-2383`, `teal-200`, `eterna-3513`, `mono-dramatic` under an explicit `isEditorialRolled` gate:
  - Dramatic trio chroma ratio: `0.62..1.05`; Cinema V3 (`cine-2383`, `teal-200`, `eterna-3513`): `0.68..1.35`
  - Rolled white ceiling (`white255`): `>= 204` (authentic matte/creamy highlight ceiling instead of forced `>= 240`), mid-gray `100..156`, black lift `<= 16`, contrast spread `>= 1.0`
- Keep `dazzFamilies.test.ts` strict skin hue (`35..75°`) and chroma ratio (`0.85..1.35`) across all color stocks; adjust `portra-atelier`/`gold-400` white floor (`>= 226`/`>= 222` to reflect silky `highlightPull` shoulder) and `teal-200` `k0` black floor (`<= 14`) if needed.

### 4.2 Editorial Auto Darkroom v3 (`src/types.ts`, `src/lib/autoTone.ts`, `src/lib/filmEngine.ts`)

- Extend `AutoTone` in `src/types.ts` with optional fields: `wbTemp?: number`, `wbTint?: number`, `autoContrast?: number`.
- Keep `computeAutoTone` **100% stock-agnostic** (users switch stocks freely in Develop). Exact verified formulas when `!opts.flashFired`:
  1. **Neutral-Biased Auto WB:** Over all pixels with linear luma `l in [0.05, 0.82]` and relative saturation `relSat = (max - min) / max < 0.42`, accumulate unweighted linear RGB scaled by `wt = (1 - relSat / 0.42) * smoothstep(0.05, 0.16, l)`. If `wbW > totalPixels * 0.04`:
     - `rawTemp = -Math.log2(Math.max(mr, 1e-4) / Math.max(mb, 1e-4)) * 0.55`
     - `rawTint = Math.log2(Math.max(mg, 1e-4) / Math.max(Math.sqrt(mr * mb), 1e-4)) * 0.50`
     - Hard deadzone: `wbTemp = Math.abs(rawTemp) > 0.03 ? clamp(rawTemp, -0.22, 0.22) : 0`, `wbTint = Math.abs(rawTint) > 0.025 ? clamp(rawTint, -0.14, 0.14) : 0`.
     - Flash shots (`opts.flashFired`) emit `wbTemp = 0, wbTint = 0`.
  2. **Dynamic Highlight Recovery + High-DR Shadow Support:**
     - `clipRatio = count(max(linR, linG, linB) > 0.88) / totalPixels`
     - `harshSun = smoothstep(0.52, 0.85, p95) * smoothstep(0.015, 0.14, clipRatio)`
     - `brightSky = smoothstep(0.62, 0.86, p95) * (1 - harshSun)`
     - `smartHighlight = -clamp(Math.max(backlit * 0.42 + smoothstep(0.76, 0.94, p99) * 0.25 + clipPull, harshSun * 0.65 + brightSky * 0.24 + smoothstep(0.72, 0.94, p99) * 0.26), 0, 0.75)`
     - When `!manualEv`: `drShadow = harshSun * smoothstep(0.05, 0.01, p05) * 0.65`, `smartShadow = clamp(Math.max(existingSmartShadow, drShadow), 0, 1.75)`. When `manualEv` is true, `smartEv`, `smartShadow`, and `drShadow` remain `0` (while `smartHighlight`, `wbTemp`, `wbTint`, `autoContrast` remain available).
  3. **Overcast Flat-Midtone Contrast:**
     - `iqr = p75 - p25`
     - `flatMids = smoothstep(0.26, 0.10, iqr) * smoothstep(0.05, 0.14, p50) * (1 - harshSun * 0.8)`
     - `autoContrast = round3(clamp(flatMids * 0.22, 0, 0.22))` (0 when `opts.flashFired`).
- **Stock-Aware Scaling at Render / Bake Time (`autoTone.ts` + `filmEngine.ts`):**
  - `getSmartLightScale(stock: Pick<FilmStockSpec, "monochrome" | "agxPunch"> & { id?: FilmStockId })`:
    - `dramatic-neutral | dramatic-warm | dramatic-cool` → `0.42`
    - `cine-2383 | teal-200` → `0.62`
    - `monochrome` → `0.70`
    - `agxPunch >= 0.45` → `0.75`
    - default → `1.0`
  - Add helper `getSmartEvCap(stock: { id?: FilmStockId }): number` → `0.24` for Dramatic trio, `0.60` otherwise.
  - In `renderFilmFrameToCanvas`, `computeFilmPixelTransform`, and `bakeNativeExportPayload` (`src/lib/filmEngine.ts`):
    - Clamp `smartEv` by `getSmartEvCap(stockSpec)` when `smartEv > 0`.
    - When `useSmartAuto` is active:
      - If user `recipe.temp` is neutral (`(recipe.temp ?? 50) === 50`), add `at.wbTemp ?? 0` to `temp`.
      - If user `recipe.tint` is neutral (`(recipe.tint ?? 50) === 50`), add `at.wbTint ?? 0` to `tint`.
      - If user `recipe.contrast` is neutral (`(recipe.contrast ?? 50) === 50`), add `at.autoContrast ?? 0` to `contrast`.
    - Result: WebGL2 preview (`renderV3WebGL`), CPU transform, and native 33³ Float32 export LUT stay 100% identical.

### 4.3 Camera Optical Parity, Anti-Oversharpen, 7-Segment LED Stamp & Optional RAW

1. **Per-Stock `organicClarity` Parity:**
   - Add `organicClarity?: number` to `NativePreviewLookOptions`, `NativeExportPayload`, and `NativePhotoExportOptions` (`src/lib/nativeCamera.ts`, `src/lib/filmEngine.ts`).
   - `bakeNativePreviewLook` & `bakeNativeExportPayload` emit `organicClarity: linear ? 0 : (stockSpec.detail ?? 0) * lookMix` (explicit `0` for `Original` and stocks with `detail: undefined`, matching WebGL2 `filmEngine.ts:1102`).
   - Swift `setNativePreviewLook` stores `previewOrganicClarity` (fallback `0.18` only if omitted), and `exportPhotoNative` reads `call.getDouble("organicClarity") ?? 0.18` instead of hardcoded `0.16` vs `0.22`.
2. **Swift Live SmartLight Parity (`TrouvailleCameraPlugin.swift`):**
   - Update `TrouvailleSmartLightAnalyzer.analyzeScene` & `analyzeStillImage`:
     - `rawEv = nightDark * 0.56 + backlit * subjectDark * 0.32 + smoothstep(0.13, 0.06, p50) * 0.10`, capped at `min(0.60, evCap)` (and `0.24` when `shadowScale <= 0.45` for Dramatic stocks).
     - `p05 < 0.005` bonus gated by `* max(backlit, nightDark)`.
     - Highlight pull includes `harshSun` / `brightSky` up to `-0.75`.
3. **Metal 1px ISP Halo Guard (`TrouvailleFilmShaders.metal`):**
   - In `trouvaille_composite_finish`, move the 1px halo suppression guard **outside** `if (clarityAmt > 0.001f)` and gate it on `if (u.motionAndFlags.w > 0.5f && grainAmt <= 0.005f)` (graded 0-grain stocks only, never Pure Original), with refined strength `smoothstep(0.025f, 0.12f, length(base - avg1)) * 0.22f`.
4. **Native 7-Segment Quartz LED Date Stamp (`TrouvailleCameraPlugin.swift`):**
   - In `compositeDateStamp`: if every character in `cleanText` belongs to `0-9 - ' . · / : space`, render crisp beveled 7-segment LED vector glyphs in `CGContext` with matching `parseDateStampPalette` ink + glow shadow (matching `QUARTZ_LED_GLSL`, where `style == "dot"` uses slightly thicker segment bars + wider soft glow halo). For text containing letters or Kanji (`editorial`, `month-year`, `kanji`), fall back cleanly to the existing `Menlo-Bold` text renderer.
5. **Optional `Natural | RAW` Capture Toggle (`CaptureScreen.tsx`, `CameraSettingsDeck.tsx`, `TrouvailleCameraPlugin.swift`):**
   - Default remains `"natural"` (fast HEIC).
   - `CaptureScreen.tsx` tracks rear-camera `rearRawAvailable` & `rearProRawAvailable` (cached whenever rear `startNativeSession` / `switchCamera` reports them) so flipping to front camera or toggling video keeps the user's `captureProfile` preference intact without losing it.
   - `CameraSettingsDeck.tsx` (`prefs` → **Roll & Output**, shown when `usingNativeIos && rearRawAvailable`): adds ONE compact segmented row **Capture** with `Natural` | `RAW` (disabled with subtle note on front camera / video mode; **free for all users** under Open Atelier — builder call).
   - Selecting `RAW` sets `captureProfile` to `"proraw"` when `rearProRawAvailable` else `"superraw"`, persisted via `savedCameraPrefs` (`migrateCameraPrefsV2` already runs only when `prefsVersion < 2`, preserving post-migration choices).
   - Swift `switchCamera` (`TrouvailleCameraPlugin.swift:2014`) updates `physicalPrime: !isFront && (self.captureProfile == "raw" || self.captureProfile == "superraw")` so front→rear flips preserve Bayer RAW cleanly.
   - Swift `CIRAWFilter` (`TrouvailleCameraPlugin.swift:3998`) uses organic filmic defaults: `boostAmount = 0.25`, `sharpnessAmount = 0.15`, `luminanceNoiseReductionAmount = 0.12`, `colorNoiseReductionAmount = 0.55`, `localToneMapAmount = 0.25`.

## 5. Verification Plan
- `npm test` — all unit & color-science suites green (updated `lookQuality.test.ts` & `dazzFamilies.test.ts`, expanded `autoTone.test.ts`, `CameraSettingsDeck.test.tsx` RAW toggle test, and `nativeExport.test.ts` Swift/Metal source guards).
- `npm run build` (`tsc -b && vite build`) — exits 0 with zero errors.
- Post-implementation re-render of the 3 Pexels contact sheets using actual production modules to confirm zero drift from the approved spike, followed by TestFlight IPA build & physical iPhone verification.

## 6. Left to the Builder
- Exact 7-segment polygon coordinates and kerning inside Swift `compositeDateStamp` matching `QUARTZ_LED_GLSL` aspect & placement.
- Exact icon/CSS styling of the `Natural | RAW` row in `CameraSettingsDeck.tsx` matching adjacent `Export Format`.
- Keeping git commits strictly scoped to Phase 1 + Phase 2 files without touching pre-existing dirty `public/studio-riverlight.jpg` or `.app-review-readiness.json`.
