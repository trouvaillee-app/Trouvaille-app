# Trouvaille v1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the Trouvaille iOS photo app v1 in `d:\Project\Trouvaille\Trouvaille-app` proving the core loop: 24-frame film roll Capture/Import → Non-destructive Develop → Poster/Strip/Diptych/Contact Sheet Compose → Share recipe link & poster → Recipe before/after & "Try on my photo" remix lineage.

**Architecture:** React 19 + Vite + TypeScript + Tailwind CSS v4 + Capacitor 8 hybrid iOS shell, with a unified WebGL/Canvas deterministic film engine (`Aster 400`, `Noir 800`, `Dune 200`, `Ember 100`, `Ash 50`), on-device non-destructive Roll storage (`originalDataUrl + RecipeValues`), and Supabase PostgreSQL storing only lightweight JSON recipe records and remix lineage (`parent_recipe_id`) with zero user image uploads.

**Tech Stack:** React 19, TypeScript, Vite, Tailwind CSS v4, Capacitor 8 (`@capacitor/core`, `@capacitor/ios`, `@capacitor/haptics`, `@capacitor/share`, `@capacitor/app`, `@capacitor-community/apple-sign-in`), `@supabase/supabase-js`, `lucide-react`, `vitest`, `jsdom`.

**Spec:** `d:\Project\Trouvaille\Trouvaille-app\docs\superpowers\specs\2026-11-19-trouvaille-v1-design.md`

## Global Constraints

- App name is **Trouvaille** ("Verre" dropped). Logos `logo-dark.png` and `logo-light.png` live in `public/` and appear only on app icon/splash, auth sheet header, and as a tiny mark on exported posters.
- Zero accent hue in UI controls: near-black `#0b0b0c`, bone `#f6f5f2`, muted `#8b8981` / `#7b7a76`, white Liquid Glass. Active controls use solid bone/white. `#ffb35c` is strictly confined to the diegetic film date stamp (`'26 11 19`) burned inside the photograph when enabled and not viewing original.
- Theme follows system (`prefers-color-scheme`) with optional Profile override; photo-centric screens (`Capture`, `Develop`, `Compose`, `Recipe`, `Share`) are always dark `#0b0b0c`, while `Roll` and `Profile` adapt to bone `#f6f5f2` in light mode.
- SF system font for all UI, film dial stock names, and labels; New York (`"New York", ui-serif, Georgia, serif`) for recipe names and poster titles only (with Instrument Serif Italic optional poster title style in Compose); tracked uppercase SF for credits (`SHOT ON ASTER 400 · TROUVAILLE`).
- Zero native emojis anywhere in UI or code (`lucide-react` outline icons `strokeWidth={1.6}` only).
- Safe areas: top bars use `top: max(calc(env(safe-area-inset-top, 0px) + 14px), 24px)` and bottom bars/panels use `padding-bottom: max(calc(env(safe-area-inset-bottom, 0px) + 14px), 24px)`.
- Zero user photos or previews stored in Supabase; Recipe page before/after renders over a bundled sample photograph.

## Review Focus

- `showOriginal: true` in `Develop` ("Hold for original") and Recipe before/after slider ("Original") must render the raw ungraded frame without film LUT, grain, fade, or diegetic date stamp.
- Switching film stocks mid-roll when `0 < frames < 24` must ask confirmation and park the roll (resumable later), never silently mix stocks or lose frames.
- Importing photos from Photos must enter the Roll as standalone items without consuming a frame on the active 24-frame roll.
- `allowRemix === false` on a shared recipe must disable "Try on my photo" completely (view-only, blocked both in UI and `createRemixedPhotoSession`).
- Reaching frame `24/24` on a roll must mark the roll `completed` and surface the Contact Sheet workflow immediately.

---

### Task 1: Project Scaffold & Logo Assets

**Files:**
- Create: `d:\Project\Trouvaille\Trouvaille-app\package.json`
- Create: `d:\Project\Trouvaille\Trouvaille-app\tsconfig.json`, `tsconfig.app.json`, `tsconfig.node.json`
- Create: `d:\Project\Trouvaille\Trouvaille-app\vite.config.ts`, `capacitor.config.ts`, `index.html`
- Copy: `d:\Project\Trouvaille\logo-dark.png`, `logo-light.png` -> `public/`

- [x] Step 1: Create project configuration files and copy logo assets
- [ ] Step 2: Run `npm install` in `d:\Project\Trouvaille\Trouvaille-app`

### Task 2: Design System, Types, i18n, and Haptics

**Files:**
- Create: `src/types.ts`, `src/lib/i18n.ts`, `src/lib/haptics.ts`, `src/index.css`

**Interfaces:**
- Produces: `FilmStockId`, `FilmStockSpec`, `RecipeValues`, `LineageRef`, `SharedRecipeRecord`, `RollPhotoItem`, `FilmRollSession`, `ComposeLayout`, `PosterAspect`, `PosterTitleFont`, `ComposedPosterItem`, `ScreenId`, `useTranslation()`, `triggerHaptic()`, `triggerSelectionHaptic()`, `triggerSuccessHaptic()`.

### Task 3: Film Stocks, WebGL/Canvas Film Engine & Sample Photographs

**Files:**
- Create: `src/lib/filmStocks.ts`, `src/lib/filmEngine.ts`, `src/lib/samplePhotos.ts`
- Test: `src/lib/__tests__/filmEngine.test.ts`

**Interfaces:**
- Produces: `FILM_STOCKS`, `getFilmStock(id)`, `createDefaultRecipe(stock)`, `computeFilmPixelTransform()`, `renderFilmFrameToCanvas()`, `formatFilmDateStamp()`, `SAMPLE_SCENES`, `RECIPE_SAMPLE_IMAGE`.

### Task 4: Non-Destructive Roll Storage, 24-Frame Roll Lifecycle & Poster Composer

**Files:**
- Create: `src/lib/rollStorage.ts`, `src/lib/posterComposer.ts`
- Test: `src/lib/__tests__/rollStorage.test.ts`

**Interfaces:**
- Produces: `loadAppState()`, `saveAppState()`, `getActiveRoll()`, `switchRollStock()`, `confirmSwitchRollStock()`, `captureFrameToActiveRoll()`, `importPhotoToRoll()`, `updatePhotoRecipe()`, `canRemixRecipe()`, `createRemixedPhotoSession()`, `renderComposedPieceToDataUrl()`.

### Task 5: Supabase Client, Lazy Auth & Database Migration

**Files:**
- Create: `supabase/migrations/20261119000000_trouvaille_v1_schema.sql`, `src/lib/supabase.ts`

**Interfaces:**
- Produces: `signInWithAppleLazy()`, `generateDefaultHandle()`, `publishSharedRecipe()`, `fetchSharedRecipeBySlug()`, `deleteUserAccount()`.

### Task 6: All 7 Core Loop Screens + Contact Sheet & Auth Modals + Navigation Shell

**Files:**
- Create: `src/components/CaptureScreen.tsx`, `ContactSheetModal.tsx`, `RollScreen.tsx`, `DevelopScreen.tsx`, `ComposeScreen.tsx`, `ShareScreen.tsx`, `RecipeScreen.tsx`, `ProfileScreen.tsx`, `AuthSheetModal.tsx`, `BottomTabBar.tsx`, `src/App.tsx`, `src/main.tsx`

### Task 7: Verification

- [ ] Run `npm test` (`vitest run`) — all tests pass
- [ ] Run `npm run build` (`tsc -b && vite build`) — zero errors
- [ ] Verify zero `#ffb35c` in UI controls and zero emoji characters in `src/`
