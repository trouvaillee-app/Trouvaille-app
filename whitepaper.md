# Trouvaille — Product, Architecture & Monetization Whitepaper

**Tanggal:** 3 Desember 2026  
**Platform:** iOS Native Hybrid (iPhone, iOS 27 SDK target — Capacitor + Swift/Metal + WebGL2)  
**Bundle ID:** `com.syntheticae.trouvaille`  
**Status Rilis:**  
- **App Store (Approved / Live):** `v1.7.0` (Build `37`, commit `757781e`) — sudah disetujui Apple App Review.  
- **Branch Internal (`origin/main`):** `v1.8.0` — memuat Preset Elevation (19 stocks terkurasi, 4 Finishing Wash, 14 GPU Optics + `Helios 58`), Smart Scene-Aware Low-Light Engine (WebGL2 + 60fps Metal), 1-row Develop Film Settings fix, serta arsitektur final **Growth-First Option B + Guest 3/Day + Remote-Switchable Model 4** (Keychain quota ledger + remote `public.app_config` switch + anonymous funnel telemetry).  
- **Website & Legal:** `https://trouvaille-web.trouvaillee-app.workers.dev/` (Cloudflare Workers, commit `58cf74e`).

> **Tujuan Dokumen Ini:** Memberikan konteks menyeluruh—produk, pembeda teknis, katalog kreatif, arsitektur, regulasi Apple App Store, data pasar 2025–2026, serta perbandingan 4 model monetisasi termasuk usulan baru founder—agar dapat dipakai untuk diskusi strategis, validasi produk, maupun konsultasi objektif dengan AI atau advisor lain.

---

## 1. Visi Produk & Positioning

**Trouvaille** adalah aplikasi **kamera film analog, darkroom non-destruktif, dan studio komposisi editorial** untuk iPhone dalam satu kesatuan pengalaman visual **Spatial Apple Liquid Glass**.

Alih-alih memaksa pengguna memasang 3 aplikasi terpisah—satu untuk kamera manual/RAW (*Halide* / *!(Not Boring) Camera*), satu untuk simulasi film & camcorder (*Dazz Cam* / *mood.camera* / *Dehancer*), dan satu lagi untuk layout editorial IG/Story (*Tezza* / *Unfold*)—Trouvaille menyatukan ketiganya dalam satu alur lokal on-device yang deterministik, bebas iklan, dan bebas watermark murahan:

1. **Capture (Kamera Live 60fps Metal + Video Cinema)** — membidik foto & video dengan emulsi film dan optik GPU langsung di viewfinder tanpa shutter lag.
2. **Roll (Arsip Film & Purist 24-Roll)** — galeri roll lokal (IndexedDB + Capacitor Filesystem), batch import foto/video, Contact Sheet, dan mode *Purist 24-Roll* bergaya analog.
3. **Develop (Darkroom Non-Destruktif Foto & Video)** — mengedit ulang foto/video yang sudah diambil maupun diimpor dari galeri iPhone dengan mesin warna identik, Smart Low-Light `[Auto]`, Crop & Straighten interaktif, Date Stamp, Undo/Redo, serta custom `.cube` LUT import.
4. **Compose (70 Template Editorial Multi-Foto & Video)** — menyusun 1 hingga 15 foto/video ke dalam layout editorial, contact sheet, polaroid, zine, dan film strip dengan teks *tap-to-edit* langsung di kanvas serta pan/zoom per slot.
5. **Profile & Recipes** — Saved Looks, kode resep `TRV1`, dan sinkronisasi opsional via Supabase (aplikasi inti berjalan 100% offline/lokal tanpa wajib akun).

### Pembeda Utama vs. Kompetitor
- **Dibanding Dazz Cam:** Trouvaille menawarkan kualitas warna 16-bit Display P3 / Bayer SuperRAW, darkroom non-destruktif penuh, Smart Low-Light untuk scene gelap/backlight, import `.cube` 64³ LUT, dan 70 template editorial Compose (Dazz Cam tidak punya Compose editorial, SuperRAW, atau custom LUT).
- **Dibanding mood.camera:** Trouvaille menyediakan live viewfinder 60fps Metal, import & edit galeri yang sudah ada, Cinema Video 10-bit HEVC (`Super-8`, `16mm`, `Hi8`), 14 GPU optics, dan 70 template Compose (mood.camera sengaja tidak punya live preview, video, import foto, atau template).
- **Dibanding Tezza / VSCO:** Trouvaille jauh lebih kuat di sisi hardware kamera native iOS (60fps Metal, Bayer SuperRAW/ProRAW, Kino AutoMotion 180° shutter) dan warna film deterministik tanpa bloat media sosial atau harga langganan agresif ($39.99–$69.99/thn).
- **Dibanding Halide:** Trouvaille menghadirkan ekosistem kreatif lengkap (film stocks, optics, cinema video, dan 70 editorial frames), bukan sekadar kamera RAW teknis.

---

## 2. Arsitektur Teknis & Engine Warna (`v1.8.0`)

### A. Stack Teknologi
- **Frontend & UI:** React 19, TypeScript, Vite, Tailwind CSS v4, Lucide icons, desain **Spatial Apple Liquid Glass** (dark & light adaptive).
- **Native Bridge & iOS Layer:** Capacitor iOS + custom Swift plugin [`TrouvailleCameraPlugin.swift`](ios/App/App/TrouvailleCameraPlugin.swift) (~6.524 baris) + custom Metal compute/fragment shaders [`TrouvailleFilmShaders.metal`](ios/App/App/TrouvailleFilmShaders.metal) (~353 baris, 5 kernel Metal).
- **Custom Local Streaming Protocol (`trouvaille-cam://`):**
  - `trouvaille-cam://frame/snapshot`: live Metal viewfinder snapshot untuk thumbnail preview preset real-time.
  - `trouvaille-cam://media/`: native iOS RFC-7233 HTTP `206 Partial Content` video streamer untuk playback mulus di Develop & Compose (dengan rebasing stale container UUID otomatis).
- **WebGL2 + Canvas 2D Fallback:** `filmEngine.ts`, `shaders/v3Pipeline.ts`, `printLut.ts`, `adaptiveOpticsRenderer.ts` — memastikan paritas visual 1:1 antara live Metal preview, WebGL2 Develop editor, Compose canvas, dan ekspor final.
- **Persistence & Cloud:**
  - Foto, video, roll, dan resep non-destruktif tersimpan lokal (IndexedDB + iOS Filesystem).
  - **Supabase** (`@supabase/supabase-js` + Apple Sign-In / Google Sign-In) bersifat opsional untuk akun, profil, remote config (`public.app_config`, cache 1 jam), dan telemetri funnel anonim tanpa PII (`public.funnel_events`), dilindungi Cloudflare Worker keep-alive `trouvaille-supabase-keepalive`.
  - **RevenueCat** (`@revenuecat/purchases-capacitor`) + Apple StoreKit 2 (anonim & signed-in) untuk entitlement `trouvaille_pro`, pembacaan `originalApplicationVersion` untuk Founding Grandfathering, serta 7-day offline grace cache.
  - **iOS Keychain Quota Ledger** (`com.syntheticae.trouvaille.quota`, `exportQuota.ts`): menyimpan penghitung unik cetak harian Guest & roll Stage 2 secara lokal agar bertahan saat cache WebView dibersihkan atau reinstall.

### B. Pipeline Pemrosesan Gambar & Video
1. **Capture Hardware (iOS Native):**
   - **60fps Metal Viewfinder** dengan lens switching (`0.5× / 1× / 2× / 3×`), manual focus peaking, zebras, live histogram, level, dan `3×3` / Center guides.
   - **16-bit Display P3 & Bayer SuperRAW / Apple ProRAW** (bypass over-sharpening / HDR berlebih bawaan kamera iPhone).
   - **10-bit HEVC Cinema Video** dengan **Kino AutoMotion 180° shutter rule** dan cadence `18fps / 24fps / 30fps` (gate weave, shutter flicker, sprocket halation, Y/C chroma roll-off).
2. **Smart Scene-Aware Low-Light Engine (Pre-LUT Linear — WebGL2 & Metal Parity):**
   - Menganalisis persentil luminans (`p05, p50, p95, p99`) + subject weighting area tengah-bawah secara deterministik (nol AI generatif, 0 FPS drop di Metal, EMA smoothing agar tanpa flicker).
   - Mengangkat shadow pada foto gelap/backlight secara adaptif dengan **`toeGuard`** (mengunci titik hitam sejati agar shadow tidak pernah berubah menjadi abu-abu pudar), proteksi chroma noise di shadow, dan soft highlight shoulder di atas `0.90` linear.
   - Otomatis nonaktif jika pengguna mengatur EV bias manual atau mematikan switch `Smart Light`.
3. **Color Science & 3D LUTs:**
   - **33³ 3D LUT** untuk preview real-time dan **64³ 3D LUT** untuk ekspor berkualitas tinggi, plus parser `.cube` 3D LUT native (`cubeLutParser.ts`, mendukung hingga `64³` float tanpa downsampling).
   - Model kurva tonal AgX punch, subtractive dye density, luminans-weighted analog grain (mereda alami di highlight), halation & bloom fisik.
4. **GPU Optics & Scene-Adaptive Flares (`filmOpticsRenderer.ts` & `opticsScene.ts`):**
   - Mendeteksi titik sumber cahaya terang pada gambar secara adaptif untuk merender Halation, Anamorphic streak, Star Filter, Lens Ghost, Helios 58 swirl bokeh, dan Light Leaks di atas live Metal viewfinder maupun Develop export.

---

## 3. Inventaris Katalog Kreatif Lengkap (`v1.8.0`)

Semua preset telah diaudit dan dikurasi ketat pada v1.8 (prinsip *kualitas di atas kuantitas*; preset lama yang dipensiunkan tetap tersimpan sebagai *legacy* agar foto lama pengguna tetap bisa dibuka identik):

### A. 19 Film, Cinema & B&W Emulsions (`filmStocks.ts`)
- **Tab `Film` (12 stocks):**
  1. `Aurelia 400` (`portra-atelier`) — Medium-format portrait negative, kulit natural, putih bersih, bloom lembut.
  2. `Solis 400` (`gold-400`) **[v1.8 NEW]** — Golden-hour editorial negative, putih ivory, shadow terbuka.
  3. `Kyoto 200` (`classic-neg-200`) **[v1.8 NEW]** — Japanese Classic Negative documentary, merah tembaga, hijau pinus, putih netral.
  4. `Alabaster 100` (`reala-100`) **[v1.8 NEW]** — Medium-format architectural daylight negative, kulit porselen, akurasi netral tinggi.
  5. `Reverie 400` (`aster-400`) — Balanced cinema daylight, grain halus serbaguna.
  6. `Flaneur 400` (`tokyo-neg`) — Street negative bergaya Jepang, bata tembaga & bayangan pine-teal.
  7. `Heirloom 64` (`koda-64`) — Archival slide film, merah delima, emas kuningan, dedaunan olive.
  8. `Ephemeral 400H` (`pastel-400h`) — Overexposed coastal pastel, sea-glass aqua & awan peach.
  9. `Candid 400` (`flash-35`) — Point-and-shoot direct flash, kontras punchy.
  10. `Apricity 100` (`gold-100`) — Positive golden-hour hangat dengan merah tegas.
  11. `Luster 200` (`ccd-200`) — Early-2000s compact CCD sensor, specular smear & purple fringe halus.
  12. `Vermilion 400` (`aero-400`) — Editorial Aerochrome infrared (foliage terracotta-crimson & langit biru bersih).
- **Tab `Cinema` (5 stocks):**
  13. `Solace 250` (`eterna-3513`) — Velvety 3513 cinema print, kontras lembut & kulit ivory.
  14. `Meraki 250` (`cine-2383`) — Daylight 250D cinema print, subtractive dye density & shadow teal.
  15. `Nocturne 500T` (`night-500t`) **[v1.8 NEW]** — High-latitude twilight cinema, shadow cyan-slate terbuka, amber skin & ruby halation.
  16. `Vesper 800T` (`halide-800t`) — Tungsten night cinema, shadow kobalt & halation oranye-rubi.
  17. `Mirage 200` (`teal-200`) — Shadow teal, highlight rose & finish sinematik.
- **Tab `B&W` (2 stocks):**
  18. `Vellum 50` (`silver-50`) — Archival fine-grain monochrome dengan separasi midtone lembut.
  19. `Umbra 800` (`noir-800`) — Silver gelatin monochrome bertekstur grain 800-speed ekspresif.

### B. 4 Unified Finishing Washes (`filmMoods.ts`)
1. `Warm Ivory` — kehangatan cetak krem lembut.
2. `Magic Hour` — bias peach matahari sore dengan shadow terbuka.
3. `Rose` — split wash rose-blush halus dengan putih porselen.
4. `Cyanotype` — cetak kontak archival biru Prusia klasik.

### C. 14 Curated GPU Optics (`filmOptics.ts`)
- **Leaks (4):** `Amber Edge`, `Film Burn`, `Blue Edge`, `Rose Leak`.
- **Flare (6):** `Pro Mist` (1/4 Black Pro-Mist), `Halation`, `Anamorphic`, `Star Filter`, `Lens Ghost`, `Bokeh Orbs`.
- **Lenses (4):** `Helios 58` **[v1.8 NEW]** (vintage 58mm f/2 swirl bokeh), `Prism`, `Plastic Lens` (Holga), `Neg Dust`.

### D. 7 Analog Cinema Video Presets (`videoPresets.ts`)
`Daylight 400` (24fps), `Cinema 200T` (24fps), `Super-8` (18fps + gate weave + flicker), `Compact 35` (30fps), `Noir 800` (24fps), `16mm Reel` (24fps + gate weave + flicker + sprocket halation), `Hi8 Tape` (30fps + tape flicker + chroma blur).

### E. 70 Active Compose Editorial Frame Templates (`framePresets.ts`)
Terbagi dalam 5 kategori (mendukung multi-foto, campuran video, tap-to-edit typography, drag/pinch pan-zoom per slot):
- **Film (20):** `35mm Gate`, `Over-Sprocket`, `120 Square`, `Slide Mount`, `Instax Mini`, `Instant`, `Handwritten`, `Aura Instant`, `Dual Polaroid`, `Medium 6×7`, `Super 8 Gate`, `35mm Trio`, `Film Diary`, `Pinboard`, `Top Sprocket`, `Darkroom 35`, `Roll 5063`, `120 Amber`, `Twin Instant`, `Taped Note`.
- **Cinema (10):** `Cinema`, `Cinephile`, `Cinema Rail`, `Rangefinder`, `Title Poster`, `Film Study`, `Mirror Cut`, `16mm Reel`, `Cinema Nocturne`, `Vinyl Sleeve`.
- **Editorial (19):** `Chroniques`, `Editorial Cover`, `Color Swatch`, `Archival Plate`, `Field Notebook`, `Glass Mount`, `Monograph`, `Type Collage`, `Gallery Poster`, `Ink Margin`, `Light Meter`, `Photo Essay`, `Layered Note`, `Lookbook Strip`, `Gallery Peek`, `Open Spread`, `Knockout Frame`, `Folded Zine`, `Horizon Triptych`.
- **Strip (10):** `Photobooth`, `Photo Dump`, `Diagonal Four`, `Visual Poetry`, `Split Notes`, `Four Frame`, `Stagger Roll`, `Horizon Trio`, `Weekly Reel`, `Scrapbook Dump`.
- **Archive (11):** `Monolith`, `Contact Sheet`, `Gallery Mosaic`, `Specimen 3×3`, `Monthly Recap`, `Moodboard`, `Dark Masonry`, `Feed 3×5`, `Definition`, `Monthly Dots`, `Archive 365`.

---

## 4. Konteks Pasar & Benchmark Kompetitor (Live App Store US & Indonesia + RevenueCat 2026)

### A. Matriks Harga & Model Gating Kompetitor iOS (Verified `apps.apple.com`, Des 2026)

| Aplikasi | Model Monetisasi | Monthly (USD / IDR) | Annual (USD / IDR) | Lifetime / Satuan (USD / IDR) | Free vs. Pro Gate |
|---|---|---|---|---|---|
| **Dazz Cam** | Freemium + Hybrid (Sub + Lifetime + Packs) | *(regional)* | **$6.99 / Rp 69k** | **$19.99 / Rp 199k** *(cam satuan Rp 19k–59k)* | Kamera starter gratis bisa disave; kamera/lensa/video Pro berlabel `PRO` & terkunci (atau beli satuan). |
| **mood.camera** | Reverse Trial (7d tanpa kartu) + Sub/Lifetime | **$1.99 / Rp 29k** | — | **$24.99 / Rp 499k** *(Early Rp 299k)* | 7 hari full akses tanpa kartu; hari ke-8 turun ke mode *Random* emulation saja. |
| **!(Not Boring) Camera** | Freemium + Bundle + Lifetime | **$7.99 / Rp 129k** *(6-app)* | **$14.99 / Rp 249k** *(Bundle Rp 499k)* | **$59.99 / Rp 1.199k** | Kamera + SuperRAW gratis; `.cube` LUT import, creator LUT & 3D skins masuk Plus. |
| **Halide Mark II/III** | Hard Paywall (7d trial) | **$9.99 / Rp 169k** | **$19.99 / Rp 349k** | **$69.99 / Rp 1.299k** | Tidak ada tier Free setelah trial; semua Looks, Process Zero & RAW lab masuk Pro. |
| **Tezza** | Tiered Freemium (Photo / Pro / Luxe) | **$3.99–$9.99** / Rp 65k–169k | **$19.99–$59.99** / Rp 279k–999k | Tidak ada | Free sangat terbatas; 40+ preset, video editor & 150+ template masuk Pro/Luxe. |
| **VSCO** | Multi-Tier Freemium (Free / Plus / Pro) | **$9.99–$14.99** | **$39.99–$69.99** / Rp 499k–999k | Tidak ada | 10 preset + RAW gratis; Film X, 200+ preset & video di Plus; AI Lab + Desktop di Pro. |
| **RNI Films** | Freemium + Packs | **$0.99–$1.99** / Rp 16k–35k | **$9.99 / Rp 159k** | Packs **$3.99 / Rp 79k** | Starter pack & RAW gratis; semua film pack & video grading di RNI Pro. |
| **OldRoll** | Freemium + Lifetime | **$4.49–$4.99 / Rp 75k** | **$12.99–$19.99** / Rp 219k–299k | **$17.99–$27.99** / Rp 299k–349k | Starter cam gratis; mayoritas kamera retro masuk VIP. |
| **NOMO CAM** | Friction-Gated Freemium | — | **$24.99 / Rp 359k** | Cam satuan Rp 19k–39k | Free kena simulated development wait & tidak bisa import galeri; PRO buka semua. |
| **Dehancer iOS** | Export-Watermark Freemium | **$4.99–$9.99** / Rp 89k–169k | **$49.99–$89.99** / Rp 799k–1.499k | Tidak ada | **Semua 86 film & fitur terbuka untuk dicoba**, tapi semua hasil export kena watermark sampai subscribe. |

### B. Benchmark Kunci RevenueCat *State of Subscription Apps 2026* (115.000+ Apps)
1. **Hard Paywall vs. Freemium:** Median D35 Download-to-Paid **Hard Paywall = 10.7%** (top 10% = 38.7%) vs **Freemium = 2.1%** (**5× lebih tinggi**), dengan RPI **8–9× lebih besar** ($2.32–$3.09 vs $0.27–$0.38) dan retensi Tahun-1 hampir identik (27% vs 28%). Tradeoff utamanya adalah *organic word-of-mouth*.
2. **Photo & Video = Kategori #1 untuk Combo Subscription + Lifetime (`33.0%`)**, dan kawasan **IN/SEA memiliki share `+ Lifetime` tertinggi di dunia (`29.2%`)**.
3. **Trial Length:** Di Photo & Video, 68.2% app memakai trial `≤4 hari`, padahal **55.4% pembatalan trial 3-hari terjadi di Hari ke-0** (konversi hanya **25.5%**). Trial **5–9 hari** mengkonversi **37.4%** (median kategori 22.2%, top quartile >33.1%).
4. **Day-0 Aha! Moment:** 78%–90% trial dimulai di Hari ke-0 dan 50.6% konversi bayar terjadi di Hari ke-0.
5. **Elastisitas Harga Indonesia / SEA:** Median harga IN/SEA adalah **46%–54% dari AS**; menampilkan harga tahunan dalam ekuivalen bulanan (*"Hanya Rp 14.917/bulan"*) di pasar berkembang menaikkan *trial starts* **`+30%`** dan *yearly take rate* **`+10%`**.

---

## 5. Rencana, Evaluasi & Arsitektur Final Monetisasi Trouvaille Pro

SKU App Store Connect & RevenueCat sudah terpasang dengan entitlement tunggal `trouvaille_pro`:
- `trouvaille_pro_monthly` — Target US: **$3.99/bln** · Indonesia PPP: **Rp 39.000/bln (`Rp 39k`)**
- `trouvaille_pro_yearly` — Target US: **$19.99/thn** + **7-Day Free Trial** · Indonesia PPP: **Rp 179.000/thn (`Rp 179k`, ~Rp 14.917/bln)**
- `trouvaille_pro_lifetime` — Target US: **$49.99** sekali beli · Indonesia PPP: **Rp 399.000 (`Rp 399k`)**

### Arsitektur Final yang Dipilih (`v1.8.0`): Growth-First Option B + Guest 3/Day + Remote-Switchable Model 4

Keputusan final memadukan kemurnian visual (0 badge `PRO` di katalog kreatif), kepatuhan penuh **Apple Guideline `5.1.1(iii)`** (*Data Minimization*) & **`5.1.1(v)`** (*Account Sign-In & Deletion*), pertumbuhan organik maksimal saat peluncuran, serta kesiapan monetisasi instan tanpa rilis ulang biner iOS:

1. **Zero `PRO` Badges & 100% Katalog Kreatif Terbuka:** Seluruh 19 emulsi Film/Cinema/B&W, 4 Finishing Wash, 14 GPU Optics + multi-layering (Dual Preset), 7 Cinema Video presets, 70 Compose editorial frames, Bayer SuperRAW/ProRAW, Smart Light `[Auto]`, `.cube` LUT import, dan unlimited Saved Looks terbuka penuh tanpa label `PRO`.
2. **Stage 1 — Growth-First Open Mode (Default: `export_quota_enabled: false` di `public.app_config`):**
   - **Guest (Tanpa Login):** Akses penuh seluruh studio kreatif + **3 unique exports per hari (`guest_daily_free_exports: 3`, reset otomatis setiap hari `YYYY-MM-DD`, re-export item dengan `itemId` sama = 0 biaya)** tersimpan di iOS Keychain, dengan pill tenang (`"3 of 3 free prints today"`). Saat habis, `ProSheet` menampilkan **keduanya**: tombol sekunder gratis *"Sign in free — Unlimited standard exports"* **dan** pembelian/trial Trouvaille Pro anonim langsung via Apple ID (0 login wall!).
   - **Signed-In Free User:** **Unlimited ekspor standar (`2048px`)** tanpa pill kuota dan tanpa interupsi (sekaligus tidak membakar kuota Founding Prints di masa depan).
   - **Trouvaille Pro (Anonim atau Signed-In):** Unlimited ekspor + **Full-Resolution Export (`12–48MP` foto & `1920px` 10-bit HEVC cinema video)** sebagai pembeda utama Stage 1 (*Option B*).
3. **Stage 2 — Remote-Switchable Model 4 Metered Film Roll (`export_quota_enabled: true` via Supabase `public.app_config`, sync TTL 1 jam):**
   - Begitu metrik retensi & funnel anonim (`public.funnel_events`: `install`, `first_capture`, `first_export`, `paywall_view`, `trial_start`, `paid`) membuktikan kesiapan konversi, cukup ubah satu flag JSON di `public.app_config` tanpa update App Store:
   - Pengguna Free baru yang login masuk ke **5 initial unique prints → 2 prints/bulan** (re-export `itemId` sama tetap gratis selamanya); Guest tetap menggunakan batas harian `guest_daily_free_exports` yang juga dapat disesuaikan secara remote.
4. **Founding Grandfathering (20 Founding Prints — Sticky):**
   - Otomatis menandai `isFounding = true` secara permanen di Keychain ledger bagi: (a) pengguna `v1.7.0` (`CustomerInfo.originalApplicationVersion <= 45`), (b) pengguna dengan arsip Roll lokal eksisting, dan (c) seluruh early adopter Stage 1 (`!exportQuotaEnabled`). Saat Stage 2 aktif nanti, mereka otomatis memperoleh **20 Founding Prints** penuh sebelum masuk siklus `2/bulan`.

### Perbandingan 4 Model Monetisasi Trouvaille (Histori Evaluasi)

#### Model 1 — Status Live Sebelumnya (`v1.7.0` di App Store) — *Tidak Layak Pertahankan*
- **Mekanisme:** 95% fitur gratis; Pro cuma mengunci `Dual Preset` dan `Full-Res` (>3072px), ditambah wajib login (`Sign in to see prices`) sebelum melihat harga/membeli.
- **Kelemahan:** Hampir nol alasan membayar + risiko tinggi pelanggaran Apple Guideline **`5.1.1(v)`** (*Account Sign-In*: login wajib untuk fungsi non-account) dan **`5.1.1(iii)`** (*Data Minimization*) pada audit review.

#### Model 2 — Draft Pro 2.0 (Catalog-Gated `PRO` Badges) — *Digantikan oleh Arsitektur Final*
- **Mekanisme:** Anonymous RevenueCat (tanpa wajib login), Spatial Liquid Glass paywall dengan 7-day trial, **Soft-Lock Preview** (bebas preview seluruh katalog, paywall saat Shutter/Save/Export item Pro), badge `PRO` halus pada item terkunci.
- **Pemisahan Fitur:** Free mendapat 7 stocks, 2 washes, 5 optics, 18 Compose frames, 3 video presets, Smart Light `[Auto]`, max 3 saved looks, export 2048px. Pro membuka sisanya (12 stocks, 2 washes, 9 optics + multi-layering, 52 frames, Super-8/16mm/Hi8, SuperRAW, `.cube` LUT, unlimited looks, full-res).
- **Kelebihan:** Adil, familiar bagi user iOS, nol kejutan (*zero bait-and-switch*), menjaga organic sharing dari tier Free, aman Apple Guideline `5.1.1(iii)` & `5.1.1(v)`.
- **Kekurangan:** Badge `PRO` muncul di banyak kartu preset/template (mengurangi kemurnian visual editorial); pengguna pasif mungkin puas selamanya dengan 7 stocks + 18 frames Free (konversi freemium biasanya 2%–4%).

#### Model 3 — Usulan Awal (*Zero `PRO` Badges + Guest 0 Export + Login Quota*) — *Disempurnakan Menjadi Arsitektur Final*
- **Mekanisme awal:** Semua katalog terbuka tanpa badge `PRO`, tetapi Guest tidak bisa export sama sekali dan Login hanya membuka 2–3 export gratis.
- **Risiko Kritis yang Diatasi di Arsitektur Final:**
  1. **Risiko Penolakan Apple Guideline `5.1.1(v)` (*Account Sign-In*) & `5.1.1(iii)` (*Data Minimization*):** Apple melarang login wajib untuk fitur inti lokal on-device (`5.1.1(v)`) maupun kewajiban mengisi data pribadi untuk sekadar memakai fungsi dasar (`5.1.1(iii)`). Dengan memberi **Guest 3 unique exports/hari** tanpa login + pembelian Pro anonim, risiko ini dieliminasi total.
  2. **Risiko Ulasan 1-Bintang (*Bait-and-Switch*):** Diatasi melalui pill kuota analog yang tenang & transparan sebelum batas habis.
  3. **Drop-off Sebelum Aha! Moment:** Guest langsung bisa mengekspor dan membagikan 3 foto/hari sejak menit pertama.

#### Model 4 — Metered Film Roll (Stage 2 Remote-Switchable)
- Mengambil **semua keunggulan editorial bersih (0 badge `PRO`)** sambil menjaga 100% kepatuhan Apple `5.1.1(iii)` & `5.1.1(v)` melalui Keychain quota + Founding Grandfathering (`20 prints` untuk early users / `5 initial -> 2/bulan` untuk user baru) yang siap diaktifkan secara remote kapan saja lewat `public.app_config`.

---

## 6. Pertanyaan Terarah untuk Konsultasi dengan AI / Advisor Lain

Jika dokumen ini diberikan ke AI lain untuk *second opinion*, berikut 5 pertanyaan paling krusial untuk dijawab secara objektif:

1. **Tradeoff Pertumbuhan Organik vs. Konversi (Model 2 vs. Model 3 vs. Model 4):** Untuk aplikasi kamera film iOS indie baru (`v1.8.0`) tanpa budget iklan besar, mana yang menghasilkan LTV total tertinggi dalam 12 bulan pertama:
   - *Model 2* (Freemium permanen dengan 7 stocks + 18 frames gratis, badge `PRO`, konversi ~2–4% tapi organic share terus jalan),
   - *Model 3* (Zero `PRO` badge, Guest tidak bisa export, Login dapat 2–3 export),
   - *Model 4A* (Zero `PRO` badge, 3–5 free exports tanpa wajib login — sekali saja atau reset bulanan), atau
   - *Model 4B* (7-day cardless Reverse Trial ala *mood.camera* lalu export-gated)?
2. **Kepatuhan Apple App Store Review (Guideline `5.1.1(iii)` Data Minimization, `5.1.1(v)` Account Sign-In & Deletion, dan `3.1.2` Subscriptions):** Seberapa besar risiko reject jika Guest tidak bisa export sama sekali sementara Login membuka 2–3 export lokal? Apakah memberi kuota 3 unique exports/hari ke Guest via iOS Keychain (tanpa wajib login) + anonymous StoreKit IAP jauh lebih aman?
3. **Psikologi App Store Rating (Menghindari Review 1★):** Jika label `PRO` dihilangkan sepenuhnya dari seluruh katalog preset/template, desain indikator kuota seperti apa yang paling efektif agar pengguna tidak merasa terkena *bait-and-switch* saat menekan tombol Export?
4. **Dampak Kuota 2–3 Export vs. 3 Export/Hari Guest & Remote-Switchable Model 4:** Bagaimana keseimbangan optimal antara Stage 1 Open Mode (unlimited `2048px` bagi signed-in user + 3/hari bagi Guest) dan Stage 2 Model 4 (`5 initial -> 2/bulan`, dengan `20 Founding Prints` untuk pengguna awal)?
5. **Struktur Harga US & Indonesia (PPP):** Dengan fitur gabungan (Kamera 60fps Metal + SuperRAW + 19 Stocks + 14 Optics + Cinema Video + 70 Compose Templates), apakah titik harga **US `$3.99/mo · $19.99/yr (7d trial) · $49.99 Lifetime`** dan **Indonesia `Rp 39k/mo · Rp 179k/yr · Rp 399k Lifetime`** sudah optimal untuk konversi awal?

---

## 7. Peta Kode Ringkas (Sumber Kebenaran Teknis)

| Area | File Utama (`Trouvaille-app/`) |
|---|---|
| App Shell, State & Pro Orchestration | `src/App.tsx`, `src/lib/rollStorage.ts` |
| Native iOS Camera, 60fps Metal, SuperRAW & Streamer | `ios/App/App/TrouvailleCameraPlugin.swift`, `ios/App/App/TrouvailleFilmShaders.metal`, `src/lib/nativeCamera.ts` |
| Color Engine, 33³/64³ LUTs, Smart Low-Light & `.cube` | `src/lib/filmEngine.ts`, `src/lib/printLut.ts`, `src/lib/autoTone.ts`, `src/lib/cubeLutParser.ts`, `src/lib/shaders/v3Pipeline.ts` |
| Katalog Kreatif (19 Stocks, 4 Wash, 14 Optics, 7 Video, 70 Frames) | `src/lib/filmStocks.ts`, `src/lib/filmMoods.ts`, `src/lib/filmOptics.ts`, `src/lib/videoPresets.ts`, `src/lib/framePresets.ts` |
| GPU Optics & Compose Video/Poster Renderer | `src/lib/filmOpticsRenderer.ts`, `src/lib/opticsScene.ts`, `src/lib/posterComposer.ts`, `src/lib/composeVideoEngine.ts` |
| Billing, Export Quota, Remote Policy & Paywall UI | `src/lib/proBilling.ts`, `src/lib/proCatalog.ts`, `src/lib/exportQuota.ts`, `src/lib/supabase.ts`, `src/components/ProSheet.tsx`, `src/components/ProSheet.css` |
| Screens Utama | `src/components/CaptureScreen.tsx`, `src/components/CameraSettingsDeck.tsx`, `src/components/DevelopScreen.tsx`, `src/components/ComposeScreen.tsx`, `src/components/ProfileScreen.tsx` |
| CI/CD, IPA Build & App Store Connect Submission | `.github/workflows/deploy-appstore.yml`, `scripts/submit-appstore-review.mjs` |
| Website & Legal | `Trouvaille-web/index.html`, `Trouvaille-web/terms.html`, `Trouvaille-web/privacy.html` |
