# Trouvaille Engine v5 (Color Science, Editorial Auto Darkroom & Camera Parity) Implementation Plan

> **For agentic workers:** Implementing inline task-by-task using TDD + Ponytail discipline. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Implement Engine v5 color science (iOS Dramatic Nemesis trio, Ref 1/2 Japanese Cinema trio, 4 flagship polishes), Editorial Auto Darkroom v3 (Auto WB, harsh-sun highlight recovery, overcast contrast, stock-aware shadow guard), and native iOS camera optical parity (shared clarity/SmartLight, anti-oversharpen halo guard, 7-segment Quartz LED export stamp, optional Natural | RAW toggle).

**Architecture:** Extend `FilmLabParams` with 6-line `highlightPull`/`midtonePull` luminance-preserving tone sculpting applied post-grade in `evaluateFilmLab`; extend `AutoTone` with optional `wbTemp`/`wbTint`/`autoContrast` consumed identically by WebGL2, CPU transform, and native 33³ export LUT; synchronize Swift/Metal clarity, SmartLight, halo suppression, and 7-segment date stamp while wiring one clean `Natural | RAW` toggle to existing `CIRAWFilter` capture support.

**Tech Stack:** TypeScript, React 19, Vite 8, Vitest, WebGL2/GLSL, Swift (CoreImage/AVFoundation/CoreGraphics), Metal.

**Spec:** `docs/superpowers/specs/2026-12-04-engine-v5-camera-auto-design.md`

## Global Constraints
- Keep exactly 26 active curated stocks (12 Film / 8 Cinema / 6 B&W) with unique single-word non-trademark names (`v18Polish.test.ts`).
- Preserve skin naturalness (`hue 35..75°`, `chromaRatio 0.85..1.35`) across all color stocks except `aero-400` (`dazzFamilies.test.ts`).
- Never regress Phase 1 SDR export parity (`gainMapScale: 1.0` Pure Original, `0` graded, no `injectGainMapEdrHeadroom`, stripped `{MakerApple}` `"33"`/`"48"`).
- Never modify, revert, or stage pre-existing dirty files `public/studio-riverlight.jpg` or `.app-review-readiness.json`.

## Review Focus
- `opts?.gradeOnly` in `evaluateFilmLab` must skip `highlightPull`/`midtonePull` so mood/tone grade overlays remain unaffected.
- `computeAutoTone` must remain stock-agnostic; Dramatic `smartEv` cap (`0.24`) and `getSmartLightScale` (`0.42`/`0.62`) apply at render/bake time, and Auto WB/Contrast must not override explicit non-neutral user `temp`/`tint`/`contrast` sliders.
- `organicClarity` must emit explicit `0` for `Original` and legacy stocks with `detail: undefined`, while Metal's 1px ISP halo guard runs on all graded 0-grain stocks even when clarity is `0`.
- `compositeDateStamp` must gracefully fall back to `Menlo-Bold` for `editorial`, `month-year`, and `kanji` date stamp strings containing letters or CJK characters.
- Flipping rear→front→rear camera or switching video→photo must preserve the user's `RAW` preference and re-enable `physicalPrime` when returning to rear Bayer `superraw`.

---

### Task 1: Color Engine v5 (`filmLab.ts`, `filmStocks.ts` & Color Tests)
**Files:**
- Modify: `src/lib/filmLab.ts`
- Modify: `src/lib/filmStocks.ts`
- Modify: `src/lib/__tests__/lookQuality.test.ts`
- Modify: `src/lib/__tests__/dazzFamilies.test.ts`
- Modify: `src/lib/__tests__/filmLab.test.ts`

- [ ] Add `highlightPull?: number` and `midtonePull?: number` to `FilmLabParams`, `stockParams`, and post-grade step in `evaluateFilmLab` (skipped when `opts?.gradeOnly`).
- [ ] Update the 10 verified V2/V3 recipes in `FILM_LAB_STOCKS` (`dramatic-neutral`, `dramatic-warm`, `dramatic-cool`, `cine-2383`, `teal-200`, `eterna-3513`, `classic-neg-200`, `portra-atelier`, `gold-400`, `mono-dramatic`) and update `detail`/`saturation` metadata for Dramatic trio & `mono-dramatic` in `filmStocks.ts`.
- [ ] Update `lookQuality.test.ts` (`isEditorialRolled` gate), `dazzFamilies.test.ts` (rolled white & velvet shadow bounds), and add `highlightPull`/`midtonePull` + V3 Cinema/Dramatic tests in `filmLab.test.ts`.
- [ ] Run `npx vitest run src/lib/__tests__/filmLab.test.ts src/lib/__tests__/dazzFamilies.test.ts src/lib/__tests__/lookQuality.test.ts src/lib/__tests__/lookReform.test.ts src/lib/__tests__/v18Polish.test.ts` and verify PASS.

---

### Task 2: Editorial Auto Darkroom v3 (`types.ts`, `autoTone.ts`, `filmEngine.ts`)
**Files:**
- Modify: `src/types.ts`
- Modify: `src/lib/autoTone.ts`
- Modify: `src/lib/filmEngine.ts`
- Modify: `src/lib/__tests__/autoTone.test.ts`

- [ ] Add optional `wbTemp?: number`, `wbTint?: number`, `autoContrast?: number` to `AutoTone` in `src/types.ts`.
- [ ] Implement neutral-biased ~60% Auto WB, dynamic `harshSun`/`brightSky` highlight pull + `drShadow`, overcast flat-midtone `autoContrast`, updated `getSmartLightScale`, and new `getSmartEvCap` in `src/lib/autoTone.ts`.
- [ ] Consume `wbTemp`/`wbTint`/`autoContrast`/`getSmartEvCap` identically in `renderFilmFrameToCanvas`, `computeFilmPixelTransform`, and `bakeNativeExportPayload` (`src/lib/filmEngine.ts`), respecting explicit non-neutral user sliders (`temp !== 50`, `tint !== 50`, `contrast !== 50`).
- [ ] Expand `src/lib/__tests__/autoTone.test.ts` to test Auto WB neutralization, harsh-sun highlight recovery, overcast contrast, Dramatic/Cinema `getSmartLightScale` & `getSmartEvCap`, and neutral-slider gating.
- [ ] Run `npx vitest run src/lib/__tests__/autoTone.test.ts src/lib/__tests__/filmEngine.test.ts src/lib/nativeExport.test.ts` and verify PASS.

---

### Task 3: Camera Optical Parity, Anti-Oversharpen, 7-Segment LED Stamp & Optional RAW
**Files:**
- Modify: `src/lib/nativeCamera.ts`
- Modify: `src/lib/filmEngine.ts`
- Modify: `src/components/CaptureScreen.tsx`
- Modify: `src/components/CameraSettingsDeck.tsx`
- Modify: `ios/App/App/TrouvailleCameraPlugin.swift`
- Modify: `ios/App/App/TrouvailleFilmShaders.metal`

- [ ] Add `organicClarity?: number` to `NativePreviewLookPayload`, `NativePhotoExportOptions`, `NativeExportPayload`, `bakeNativeExportPayload`, and `CaptureScreen.tsx` `setNativePreviewLook` call (`linear ? 0 : (stockSpec.detail ?? 0) * lookMix`).
- [ ] Update `TrouvailleCameraPlugin.swift`:
  - `previewOrganicClarity` in `setNativePreviewLook` & `organicClarity` in `exportPhotoNative` (fallback `0.18`).
  - Sync `TrouvailleSmartLightAnalyzer` EV/shadow/highlight formulas with `autoTone.ts` v3.
  - Upgrade `compositeDateStamp` with crisp 7-segment Quartz LED vector renderer matching `QUARTZ_LED_GLSL` (retaining `Menlo-Bold` fallback for non-numeric/letter/Kanji text).
  - Fix `switchCamera` `physicalPrime` preservation for `"raw"`/`"superraw"` and tune `CIRAWFilter` (`boostAmount = 0.25`, `sharpnessAmount = 0.15`, `localToneMapAmount = 0.25`).
- [ ] Update `TrouvailleFilmShaders.metal`: un-nest 1px ISP halo guard outside `if (clarityAmt > 0.001f)` for graded 0-grain stocks (`u.motionAndFlags.w > 0.5f && grainAmt <= 0.005f`) at `smoothstep(0.025f, 0.12f, length(base - avg1)) * 0.22f`.
- [ ] Wire `captureProfile` state + `rearRawAvailable`/`rearProRawAvailable` tracking in `CaptureScreen.tsx` and add ONE compact `Capture: Natural | RAW` row in `CameraSettingsDeck.tsx` (`Roll & Output`, Open Atelier free access).

---

### Task 4: Regression Tests, Full Build & Production Contact-Sheet Verification
**Files:**
- Modify: `src/lib/nativeExport.test.ts`
- Modify: `src/components/CameraSettingsDeck.test.tsx`

- [ ] Add source/payload tests in `nativeExport.test.ts` for `organicClarity`, Swift 7-segment LED stamp & `CIRAWFilter` tuning, Metal un-nested halo guard, and `switchCamera` `physicalPrime`.
- [ ] Add `Natural | RAW` toggle tests in `CameraSettingsDeck.test.tsx`.
- [ ] Run full `npm test` and `npm run build` (`tsc -b && vite build`) — verify 0 failures and 0 errors.
- [ ] Re-render a quick production verification contact sheet directly from actual `src/lib/filmLab.ts` & `src/lib/autoTone.ts` (zero override params) and inspect visually to confirm 100% fidelity to approved V2/V3 spike.
