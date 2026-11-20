# Trouvaille v1: Design

Status: draft, awaiting approval. Date: 2026-11-19. Workspace: `d:\Project\Trouvaille\Trouvaille-app`.

## 1. Intent and why

Trouvaille is an iOS photo app whose output is a finished piece (film poster, strip, diptych), not a filtered file. Growth comes from "recipes": a film stock plus edit values saved as one link, with author credit and remix lineage. Every poster shared to Stories carries its recipe and works as an ad.

v1 exists to prove one loop with real people:

> Stranger sees a poster in Stories, taps the recipe link, sees a before/after, installs, tries the recipe on their own photo, makes their own poster, shares it with "Remix of X by @y".

Everything not on that path is out of v1.

## 2. Goals, non-goals, anti-goals

Goals
- The full loop above works on a real iPhone via TestFlight.
- Capture feels like loading and shooting a roll of film, and ends in a finished piece.
- Film look reads as film (grain, halation, fade, tone curve), not as a filter overlay.
- Design quality aimed at an Apple Design Award: restrained, A24-like, liquid glass over photographic content.

Non-goals (deferred to v1.1+)
- Public photo/poster gallery, follow, follower stats, creator collections, remix map, notifications. (Remix itself stays in v1; only the gallery and social graph are cut.)
- Pro tier, paywall, RevenueCat.
- RAW, Camera Control, widgets, Live Activities, native Swift/Metal camera.
- Android.
- Indonesian translation (strings are i18n-ready, English only shipped).

Anti-goals (failure even if it technically works)
- Generic AI-slop UI: identical rounded cards, gradient washes, rainbow accents.
- Glass used as decoration or as the only hierarchy device.
- A removable credit/watermark. The credit and recipe link on posters is the growth engine and is never paywalled.
- Login wall before the user can shoot, develop, or compose.

## 3. Decisions made with the owner

| Topic | Decision |
|---|---|
| Name | Trouvaille. "Verre" is dropped. Logos in `d:\Project\Trouvaille\logo-dark.png` and `logo-light.png`. Logo appears only on app icon, splash, and as a small mark on posters, not in everyday UI. |
| Platform | Hybrid. UI in React + Vite + TypeScript + Tailwind + Capacitor 8 (same as Noticed). Film engine in WebGL for v1. Native Swift/Metal camera plugin later; the UI must not change when it is swapped in. |
| Color | No accent hue in the UI. Palette is near-black `#0b0b0c`, bone `#f6f5f2`, white glass. The amber `#ffb35c` is removed from UI. The orange date stamp exists only as part of the photograph (diegetic), like a real film camera. Active states use solid bone/white, not color. |
| Theme | Follows system (light and dark). Photo-centric screens (Capture, Develop, Compose, Recipe, Share) are always dark. Roll and Profile use bone in light mode. |
| Type | SF for all UI. New York (`ui-serif`) for recipe names and poster titles only. Credits use small tracked uppercase SF. Instrument Serif italic is an optional poster title style, not a UI font. |
| Capture | "24-frame roll": picking a film stock loads a roll. Frame counter (07/24), haptic film advance per shot, and after frame 24 a contact sheet that turns directly into a poster or strip. Photos are viewable immediately (no delayed development). |
| Camera tech | `getUserMedia` into WebGL: live film preview in viewfinder, video-frame quality (not RAW). Import from Photos also supported. |
| Accounts | None required to shoot, develop, compose. Sign in with Apple only when tapping "Share recipe". Recipe links open a web page (Trouvaille-web: before/after + App Store button), or the app if installed (Universal Links). |
| Monetization | None in v1. Free. |
| Language | English only, all strings via i18n files from day one. |
| v1 scope | Core loop only: Capture/Import, Roll (local), Develop, Compose, Share, Recipe, Try on my photo, minimal Profile (own account). |
| This session's output | Build in `Trouvaille-app`: design system first, then screens in loop order, showing the result after each screen. |

## 4. Approaches considered

1. **Hybrid (chosen).** Capacitor UI + WebGL engine in v1, native camera later. Reuses the owner's proven pipeline (GitHub Actions to TestFlight, Supabase, Sign in with Apple plugin). Glass CSS from the prototype ports almost 1:1. Trade-off: video-frame image quality, no RAW, glass is CSS imitation not iOS 26 system Liquid Glass.
2. **Full native SwiftUI + Metal.** Best ceiling for quality and for an award. Rejected for v1: far slower, owner has no local Mac workflow (builds go through GitHub Actions), cannot preview UI quickly, and it delays proving the loop.
3. **Pure web, no native plan.** Fastest. Rejected: locks the colour engine and platform integration ceiling the strategy relies on as a moat.

## 5. Design system (to implement first)

- Tokens: `--bg`, `--ink`, `--mu` per theme; glass tokens (fill gradient, blur 22px + saturate 190%, top-left and bottom-right bright rim, soft inner light, concentric radii).
- Glass rule: glass sits over photographic content wherever possible. In light Roll/Profile, glass sits over photos (hero, tiles), never as a floating element on flat bone with nothing behind it. (Owner did not flag light glass as a problem; keep an eye on it during review.)
- Active/on state: solid bone or white fill. No hue.
- Motion: spring `cubic-bezier(.3,1.4,.5,1)`, short, always in response to a user action. `prefers-reduced-motion` disables it.
- Haptics via `@capacitor/haptics`: dial detents, shutter, film advance, toggles, save.
- Icons: `lucide-react` outline only, zero emoji (owner's standing invariant in Accrual/Noticed).
- Safe areas: use `env(safe-area-inset-*)` with the owner's `max(calc(... + 14px), 24px)` pattern. No hardcoded top offsets on floating elements.
- Fonts: SF via system stack, New York via `ui-serif`. No webfont download needed.

## 6. Screens (v1)

1. **Capture.** Full-bleed live viewfinder (WebGL film preview). Film dial: stock names scroll under a glass lens with haptic detents. Roll state: frame counter, film advance feedback. Date stamp is rendered into the image. After shot, thumbnail "develops". End of roll opens contact sheet.
2. **Roll.** Local library (editorial grid, varied tiles, fading hero). Stored on device. Entry to Develop and Compose.
3. **Develop.** One glass panel, one ruler, four tools (Light, Color, Grain, Fade). Hold to see original. Current values are the recipe.
4. **Compose.** Poster, strip, diptych, contact sheet. Title (New York), credits line "Shot on Aster 400", small logo mark.
5. **Share.** Poster plus recipe claim ticket, allow-remix toggle, link, copy, share to Stories. Prompts Sign in with Apple here if signed out.
6. **Recipe.** Before/after slider on a bundled sample photo (the recipe is applied live by the same WebGL engine, no uploaded image), author, lineage ("Remix of Dune 200 by @arlo"), values, "Try on my photo". Exists in app and as web page.
7. **Try on my photo.** Pick photo, recipe preloaded into Develop, continue to Compose and Share with lineage set automatically.
8. **Profile (minimal).** Own name, handle, and own shared recipes (text list from the database, no images). Posters stay on the device. No public photo gallery, no follow, no stats.

## 7. Film engine (v1, WebGL)

Per-stock parametric pipeline for Aster, Noir, Dune, Ember, Ash (original names only, no real brands): tone curve, per-channel colour response, luminance-weighted grain with size per stock, halation on highlights, vignette, fade, date stamp. Tuned by eye against reference film scans. Calibration against real scans or 3D LUTs is a later upgrade. The same shader runs for viewfinder preview and for the final export, so what is previewed is what is saved.

## 8. Recipe, data and backend

- A recipe is a small JSON: `stock`, `light`, `color`, `grain`, `fade`, `version`. The engine version is stored so old recipes stay reproducible.
- Supabase tables (builder to define exact schema): profiles, recipes (with `parent_recipe_id` for lineage, `allow_remix`, `author_id`). No user images are stored in Supabase in v1. No public gallery.
- Storage budget (Supabase free: 500 MB database, 1 GB file storage, 5 GB egress per month): a recipe row is about 200 bytes, so remix and lineage are effectively free. The expensive thing would be images, so v1 stores none. If before/after on a sample photo proves too weak, upgrade path is one small WebP preview (about 70 KB, 720 px) per recipe on Cloudflare R2 (10 GB free, zero egress), never in Supabase Storage.
- Free-tier gotcha: Supabase pauses a free project after one week of inactivity and has no backups. Before real testers get links, set up a keep-alive ping or move to the paid plan, and export recipes periodically.
- Link: `trouvaille.app/r/<slug>` (domain is the owner's call). Universal Links open the app; otherwise the web page renders before/after and an App Store button.
- Remix: "Try on my photo" creates a new recipe row with `parent_recipe_id` set. Blocked if `allow_remix` is false.
- Account deletion and privacy: follow the owner's existing pattern (Apple Guideline 5.1.1(v)); on-device processing means photos never leave the device unless the user shares a poster or preview.

## 9. Shipping and process

- Same CI as Noticed: `deploy-appstore.yml` to TestFlight via GitHub Actions. Bundle ID proposal `com.syntheticae.trouvaille` (owner's call).
- Quality gate per screen: build passes, shown to owner, approved before next screen.
- Real photos, not gradients, in all designs and in the App Store screenshots. The prototype's gradient placeholders are not carried over.

## 10. Success criteria for v1

- A tester who has never seen the app completes the loop (link, before/after, install, try on own photo, poster, share) without help.
- Share link opens correctly with and without the app installed.
- Poster export is visually identical to the on-screen preview.
- Owner's own judgement: "this looks like film, not a filter."

## 11. Left to the builder

- Exact Supabase schema and RLS policies; slug generation.
- WebGL pipeline structure and per-stock parameter values.
- Export resolution and poster typography details.
- Contact sheet layout; how a partial roll is handled (close early).
- Web page tech for Trouvaille-web and domain/Universal Links setup.
- Storage format for the local Roll (IndexedDB vs filesystem).

## 12. Open risks (honest)

- Before/after on a bundled sample photo is less convincing than the author's own photo. If recipe-link conversion is weak in testing, add the R2 preview described in section 8.
- `getUserMedia` output in WKWebView is capped to video-frame quality, and live WebGL preview may drop frames on older iPhones. Needs a device test early (first TestFlight).
- Web CSS glass is an imitation of iOS 26 Liquid Glass; blur over live video is expensive. May need a lighter glass variant on the viewfinder.
- App Review: apps that are "just a camera filter" can be rejected. The poster and recipe community loop must be clearly present in the first submission.

## 13. Builder-check resolutions

Answered by the project or already decided
- Reference locations: prototype at `C:\Users\afa\Downloads\Verre – photo app prototype.html` (UI source to port, not to copy blindly). Noticed at `D:\Project\noticed\Noticed-Mobile` (CI `deploy-appstore.yml`, safe-area pattern, account deletion RPC, haptics, Sign in with Apple plugin). Accrual at `D:\Project\Accrual\Accrual-app` and TTS at `D:\Project\Teka Teki SIlang\TTS-App` for secrets layout and release flow.

Owner's answer
- **Remix blocked** (`allow_remix = false`): "Try on my photo" is disabled on that recipe's page (view-only). No local workaround in v1.

My calls (marked, change them if you disagree)
- **Non-destructive.** Capture and Import both store the untouched original plus a recipe JSON (`stock, light, color, grain, fade, dateStamp, engineVersion`). The engine renders from the original every time. "Hold to see original" shows the ungraded original. The date stamp is a toggle in the recipe and is off in the "before" image. Export bakes the result. This costs roughly double local storage per photo and is required for "Try on my photo" and for an honest before/after.
- **Roll rules.** The stock is locked for a roll's 24 frames. Turning the dial to another stock parks the current roll (resumable) and loads a new one, with a short confirmation. Import from Photos does not use a frame; imported photos enter the Roll as standalone items with the recipe applied on top.
- **Recipes are immutable snapshots once shared.** Editing creates a new recipe. No preview image is uploaded for a shared recipe: the before/after uses a bundled sample photo (owner decision: save Supabase storage). Strip, diptych, and contact sheet pieces are shared only as the exported poster through the Share Sheet.
- **Share to Stories** uses the standard iOS Share Sheet (`@capacitor/share`) with the poster image and recipe link copied to the clipboard in v1. A native Instagram Stories bridge is v1.1. Posters export in 9:16 Stories-safe framing as one option.
- **Handle.** Sign in with Apple gives no handle. First share auto-generates one (editable later in Profile), so the key conversion step has no extra form. Handles in lineage are joined live from the profile.
- **Posters** live on the device only. Nothing is uploaded; sharing a poster goes through the Share Sheet.
- **Production IDs** (bundle ID, domain, Team ID, Supabase project, App Store Connect record, CI secrets) are confirmed before the first TestFlight build, not before design. Proposal stays `com.syntheticae.trouvaille` and a `trouvaille` domain of the owner's choice.
