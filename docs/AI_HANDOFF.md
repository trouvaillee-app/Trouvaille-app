# Trouvaille · Handoff untuk AI berikutnya

Pembaruan 20 November 2026 WIB · Workspace Windows `D:\Project\Trouvaille\Trouvaille-app`

## Mulai dari sini

**Trouvaille 1.0 (2) sudah tersedia di TestFlight internal.** App Store Connect melaporkan `VALID`, `IN_BETA_TESTING`, dan upload `COMPLETE` tanpa peringatan. Versi publik iOS 1.0 masih `PREPARE_FOR_SUBMISSION`. Pengujian perangkat oleh pemilik belum tercatat pada pembaruan ini. [TestFlight Trouvaille](https://appstoreconnect.apple.com/apps/6837070541/testflight/ios)

| Area | Status terverifikasi atau keputusan yang berlaku |
| --- | --- |
| Repo | [trouvaillee-app/Trouvaille-app](https://github.com/trouvaillee-app/Trouvaille-app), branch `main`. Commit yang dipakai build 2 adalah `bf30b20`. Sebelum perubahan dokumen ini, checkout lokal bersih dan SHA remote sama. |
| Identitas Apple | Nama **Trouvaille: Camera & Editor**, bundle `com.syntheticae.trouvaille`, App Apple ID `6837070541`. Grup **Trouvaille Internal** memakai distribusi otomatis dan sudah memuat build 2. Akun App Store Connect pemilik sudah menjadi anggota grup. |
| Build 1 | IPA berhasil ditandatangani dan diekspor. Apple menolak key upload lama dengan HTTP 401 meski run CI berstatus hijau. IPA dikirim ulang melalui API resmi Apple dan masuk TestFlight. Email ITMS-90725 merujuk build ini, yang memakai SDK iOS 26.0. |
| Build 2 | GitHub Actions berhasil archive, export, dan upload otomatis dengan Xcode 27.1 dan SDK iOS 27.1. Apple melaporkan nol error dan nol warning. [Run 44684698215](https://github.com/trouvaillee-app/Trouvaille-app/actions/runs/44684698215) |
| Produk | Kamera, editor dasar, dan resep tetap gratis. Pemilik menetapkan **Dual Preset** dan **ekspor resolusi penuh** sebagai Pro, dengan paket bulanan, tahunan, dan sekali bayar. |
| Prioritas | Uji build 2 di iPhone, siapkan URL kebijakan privasi dan dukungan, lalu uji aktivasi Pro di sandbox Apple. Audit listing dan IAP sebelum menyiapkan pengajuan App Review. |

### Riwayat commit release

- `1ea9c00` menambahkan proyek iOS Capacitor, generator ikon, dan workflow TestFlight.
- `b84ec5d` menambahkan Google Sign-In native, RevenueCat, paywall, dan gating fitur Pro.
- `1d6d7a7` membuat workflow gagal ketika log `altool` menunjukkan Apple menolak upload.
- `bf30b20` memindahkan workflow ke runner `xcode-27` dan memeriksa SDK iOS minimal 27. [Persyaratan SDK Apple](https://developer.apple.com/app-store/submitting/)

## Auth, resep, dan backend

- [Project Supabase Trouvaille](https://supabase.com/dashboard/project/ovghmpskrqeglioqiwzi/auth/providers) memakai ref `ovghmpskrqeglioqiwzi`. Pemeriksaan read-only `/auth/v1/settings` mengonfirmasi Apple dan Google aktif.
- Tombol Google berada di [AuthSheetModal.tsx](../src/components/AuthSheetModal.tsx) untuk iOS native. [supabase.ts](../src/lib/supabase.ts) memakai Capgo Social Login dengan client iOS dan server client ID dari project Google Cloud `trouvaille-515302`. URL scheme callback ada di [Info.plist](../ios/App/App/Info.plist). Apple dan Google mengirim SHA-256 dari nonce ke provider dan nonce mentah ke Supabase `signInWithIdToken`.
- **Google di iPhone masih perlu diuji.** Saat terakhir diperiksa di dashboard pada sesi sebelumnya, daftar Client IDs baru memuat iOS Client ID. Cocokkan dengan nilai `iOSServerClientId` dan `iOSClientId` di kode jika muncul error audience. Pertahankan validasi nonce dan cocokkan gejala dengan log sebelum mengubah konfigurasi. Nilai secret OAuth tidak diperlukan dalam bundle iOS.
- Apple dan Google memakai loader profil yang sama. Sign-out native menutup sesi lokal Supabase. Penghapusan akun melalui RPC `delete_user_account` memeriksa kecocokan pemilik sesi. Validasi login pertama, profil, perubahan handle, log out, dan penghapusan akun dengan akun uji.
- Probe anonim terbaru ke `profiles` dan `recipes` menghasilkan `42501`. Ini belum menguji izin `authenticated`. Bila login berhasil tetapi loading profil gagal, periksa grant tabel, RLS, dan migrasi yang sudah diterapkan pada proyek ini sebelum mengubah akses.
- Share Recipe memerlukan URL HTTPS `VITE_RECIPE_BASE_URL` dan halaman publik `/r/:slug`. Secret opsional ini belum terpasang di Actions dan folder `D:\Project\Trouvaille\Trouvaille-web` masih kosong saat diperiksa. Alur kamera, edit, dan ekspor gambar lokal bisa berjalan tanpa situs resep. Cek migrasi `tone`, `optics`, `base`, dan dual presets terhadap server sebelum menandai publish/remix sebagai berfungsi.

## Trouvaille Pro

[Offering RevenueCat](https://app.revenuecat.com/projects/ff1b9686/product-catalog/offerings/ofrngfb0b0f3e74) `default` memetakan ketiga produk App Store ke entitlement `trouvaille_pro` di [RevenueCat project Trouvaille](https://app.revenuecat.com/projects/ff1b9686/apps/appbf50d40f8f). Apple In-App Purchase key pernah terverifikasi sebagai **Valid credentials**. Test Store awal terpisah dari paket Apple.

| Paket | Product ID | Harga dasar Indonesia | Apple ID |
| --- | --- | ---: | --- |
| Monthly | `trouvaille_pro_monthly` | Rp29.000/bulan | `6837077705` |
| Yearly | `trouvaille_pro_yearly` | Rp179.000/tahun | `6837077622` |
| Lifetime | `trouvaille_pro_lifetime` | Rp349.000 sekali bayar | `6837077832` |

Monthly dan Yearly ada di subscription group **Trouvaille Pro** (`22598194`). Lifetime adalah non-consumable. Katalog Apple disiapkan untuk storefront Indonesia. Ketiga item masih `MISSING_METADATA` dan API Apple belum mengembalikan screenshot review untuk masing-masing produk. Harga di UI berasal dari `priceString` Apple melalui RevenueCat.

- [proBilling.ts](../src/lib/proBilling.ts) membaca offering aktif dan hanya mengakui entitlement aktif dari tiga SKU Apple di atas. Pembelian dan restore diikat ke user ID Supabase dan pemeriksaan akun dijalankan berurutan.
- [ProSheet.tsx](../src/components/ProSheet.tsx) menampilkan pembelian, Restore Purchases, serta tautan Terms of Use. Tombol beli memerlukan paket StoreKit yang tersedia dan URL HTTPS `VITE_PRIVACY_POLICY_URL`. Variabel ini belum ada di Actions, jadi tombol beli build 2 belum aktif.
- Mode satu preset tetap menjadi default. Dual Preset adalah pilihan Pro yang disengaja, termasuk pembatasan saat menerapkan saved look berlapis. Ekspor penuh di Develop menghasilkan JPEG berdasarkan dimensi asli atau crop. Capture dan Compose juga memiliki opsi kualitas lebih tinggi yang dibatasi ke Pro.
- Pengujian Pro di iPhone masih terbuka. Setelah URL privasi masuk ke build, cek ketiga harga pada storefront yang sesuai, satu pembelian sandbox, Restore Purchases, persistensi setelah relaunch, dan akses ketika logout atau ganti akun.

## Release berikutnya

1. Uji 1.0 (2) di iPhone dari TestFlight. Catat model, versi iOS, dan hasil alur kamera depan/belakang, flash, fokus, impor, Capture → Roll → Develop → Compose → Share, Apple/Google login, serta logout. Gunakan akun uji untuk penghapusan akun.
2. Siapkan URL kebijakan privasi dan dukungan yang benar-benar bisa dibuka. Isi `VITE_PRIVACY_POLICY_URL` sebagai **Actions variable**, pasang URL di App Store Connect, lalu buat build untuk uji pembelian. Metadata Inggris sudah punya subtitle **Film presets and photo tools**, deskripsi, dan keywords. API Apple masih mengembalikan URL privasi dan dukungan kosong.
3. Lengkapi screenshot review untuk ketiga IAP. Audit App Privacy, age rating, screenshots listing, informasi App Review, dan ketersediaan negara. Cocokkan klaim privasi dengan pemrosesan foto lokal, Supabase Auth/resep, Google Sign-In, dan RevenueCat. Pada pengajuan versi pertama, periksa agar tiga IAP ikut dalam pengajuan app jika ingin dirilis bersamaan. Status TestFlight dan kesiapan App Review dilacak masing-masing.

### Pipeline iOS

- [Workflow deploy-appstore.yml](../.github/workflows/deploy-appstore.yml) berjalan lewat `workflow_dispatch` atau push tag `v*`. Untuk TestFlight gunakan branch yang sudah dicek. Set `marketing_version=1.0` selama menargetkan versi App Store 1.0. Default `build_number` mengikuti nomor workflow run. Periksa nomor terakhir di App Store Connect sebelum manual override atau rerun supaya nomor build unik.
- Runner melakukan unit test, build Vite, verifikasi ikon, `cap sync ios`, signing manual, archive, export IPA, dan upload `altool`. IPA serta log archive disimpan sebagai artefak GitHub selama tujuh hari.
- Actions secrets tersedia untuk signing (`APPLE_CERTIFICATE_P12_BASE64`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_PROVISION_PROFILE_BASE64`), upload (`APPSTORE_API_KEY_BASE64`, `APPSTORE_API_KEY_ID`, `APPSTORE_API_ISSUER_ID`), dan konfigurasi klien (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_REVENUECAT_IOS_API_KEY`). Sertifikat distribusi tambahan dan provisioning profile **Trouvaille AppStore CI** sudah terbukti bekerja di build 2. Repo bersifat publik. Simpan nilai signing di Actions Secrets dan konfigurasi lokal yang diabaikan Git.
- Setelah workflow selesai, periksa status upload `COMPLETE`, status build `VALID`, dan membership build di **Trouvaille Internal**. Run CI hijau saja pernah menghasilkan status yang menyesatkan pada build 1.

## Brief kerja

> Lanjutkan Trouvaille sebagai kamera film, darkroom ringan, dan studio komposisi foto. Ambil satu batch yang bermakna dari fitur, frame, dan preset. Gunakan referensi untuk membaca cahaya, ritme, dan komposisi, lalu bangun versi Trouvaille sendiri. Pertahankan alur motret → tinjau → Develop → Compose → simpan atau bagikan. Tunjukkan hasil yang benar-benar dirender, uji alurnya, dan sebutkan batas pengujiannya.

Trouvaille harus terasa **modern, minimalis, dan elegan**. Ambil ritme dan rasa visual dari film A24: cahaya yang punya arah, warna yang disengaja, ruang kosong, dan tipografi editorial secukupnya. Ambil kualitas interaksi Apple: hierarki yang jelas, kontrol yang responsif, transisi yang mengikuti tindakan, dan detail yang konsisten. **Apple Design Award adalah metafora untuk standar kualitas.** Liquid Glass adalah material utama untuk kontrol yang melayang di atas foto.

## Kaidah desain

| Area | Cara menerapkannya |
| --- | --- |
| Foto sebagai fokus | Viewfinder dan hasil foto mengambil ruang utama. Satu shutter bulat, akses Roll lewat thumbnail, dan kontrol tambahan dalam panel kontekstual. Pertahankan area atas Capture bebas judul “Studio”. |
| Liquid Glass | Pakai material `.liquid-glass` dan variasi yang sudah ada di [index.css](../src/index.css). Biarkan warna dan cahaya foto terbaca melalui kaca. Gunakan blur, tepi reflektif tipis, dan kontras teks yang cukup pada foto gelap maupun terang. Letakkan material ini pada kontrol, flyout, dan navigasi. |
| Kontrol Capture | **Frame** di atas. **Flash** tepat di kiri **Settings**. Preset dibuka dari pill di bawah dengan kategori visual. Settings punya panel sendiri. Pilihan langsung berlaku. Tap di luar menutup panel dengan satu tindakan. Jaga agar tap penutup itu tidak ikut menyentuh fokus atau shutter. |
| Preset visual | Bandingkan kandidat dalam satu kategori lewat thumbnail dengan foto sumber yang sama. Pilih foto yang memperlihatkan karakter kategorinya. Beri nama pendek yang mudah diucapkan, seperti Rose Haze atau Worn Print. Satu pilihan dominan dengan indikator yang terbaca. |
| Warna dan tipe | Gunakan kontrol netral, putih tulang, dan latar gelap untuk layar foto. Amber punya fungsi seperti flash aktif, indikator fokus, level, atau cap tanggal. Gunakan sans sistem untuk kontrol dan Instrument Serif untuk judul atau komposisi editorial yang membutuhkan karakter. Pertahankan label app yang ringkas dalam bahasa Inggris. |
| Gestur dan aksesibilitas | Pertahankan target sentuh sekitar 44 px, safe area, label aksesibel untuk ikon, fokus keyboard yang kembali saat panel ditutup, serta dukungan reduced motion. Beri feedback visual pada status aktif dan perubahan penting. |
| Referensi | Gunakan arah visual dari referensi dan aset Trouvaille yang sudah tersedia. Buat nama, kurva warna, efek, serta komposisi sendiri. Pakai atmosfer A24 dan kualitas interaksi iOS sebagai pegangan, dengan identitas visual Trouvaille. |

**Tes desain sederhana:** buka Capture dalam kondisi normal. Lo harus langsung tahu cara mengambil foto. Setiap tambahan perlu memperjelas komposisi, memberi karakter yang terlihat pada hasil, atau memperpendek alur. Kontrol yang hanya dipakai sesekali masuk panel.

## Kondisi aplikasi

| Layar | Perilaku yang sudah ada |
| --- | --- |
| **Capture** | Viewfinder live atau foto Studio, satu shutter, preview foto terakhir dengan swipe turun, timer/zoom/Light, tanggal, flash berbasis torch jika tersedia, tap-to-focus dan kunci fokus jika perangkat mendukung, Grid dengan level saat data orientasi tersedia, serta guide Center. |
| **Roll** | Arsip lokal foto dan karya, judul tanggal, grid tiga kolom, pemilihan foto, Clean view, impor, dan akses ke Develop/Compose. **Roll → Options → Contact Sheet** menampilkan frame dari roll aktif. Pada roll kosong, tampil contoh yang dapat dibuka di Develop. |
| **Develop** | Empat alat Light, Color, Grain, dan Fade dengan satu penggaris. Tahan untuk membandingkan dengan sumber. Film settings membuka pilihan preset, dan Optics membuka Leaks, Flare, serta Patina. |
| **Compose** | Poster, Strip, Diptych, Contact Sheet, dan lima frame dari Capture. Karya bisa mengganti judul dan foto sesuai layout, disimpan ke Roll, dan diteruskan ke Share. |
| **Share / Recipe / Profile** | Ekspor gambar, preview resep sebelum/sesudah, coba resep pada foto, lineage remix, akun profil, dan publikasi resep melalui Supabase dengan akun Apple atau Google di iOS. Alur lokal Capture, Develop, dan Compose tersedia tanpa login. |

Spesifikasi v1 di `docs/superpowers/specs/` adalah konteks historis. Gunakan kode, perilaku aplikasi, dan brief ini untuk memahami keputusan terkini, terutama posisi Frame, tab preset, penggunaan amber, dan tipografi.

### Preset foto

| Kategori | Pilihan yang sudah ada |
| --- | --- |
| Emulsion | Daybreak 400, Nightfall 800, Sandstone 200, Last Light 100, Overcast 50, Fern 250, Moonstone 100, Clear Sky 64 |
| Hues | Deep Blue, Honeyed Air, Porcelain, After Rain, Rose Haze, Cinder |
| Leaks | Apricot, Red Edge, Sea Glass |
| Flare | Halo, Prism, Starfall |
| Patina | Fine Dust, Silver Trace, Worn Print |
| Original | Pilihan netral yang tersedia dari semua kategori. Saat dipilih dalam mode satu preset, foto tampil tanpa grade, grain tambahan, efek optik, dan cap tanggal. Pengaturan kamera seperti framing dan flash tetap bekerja. |

**Secara default, satu preset aktif pada satu waktu.** Ini keputusan pemilik setelah muncul bug preset bertumpuk. Jika pengguna Pro mengaktifkan Dual Preset, dua preset dapat dipakai dengan sengaja. Memilih Rose Haze setelah Nightfall harus menghasilkan warna Rose Haze dari sumber netral. Begitu juga saat berpindah Leaks ke Flare atau kembali ke Emulsion. Membuka kategori lain hanya untuk melihat pilihan. Preset berubah saat thumbnail dipilih. Foto lama bisa membawa resep dengan skema sebelumnya dan tetap perlu dibaca.

### Frame untuk hasil karya

| Frame | Slot | Bentuk hasil |
| --- | ---: | --- |
| Cinema | 1 | Panorama 2.39:1 dengan area judul |
| Sequence | 3 | Strip 9:16 dengan tiga foto bersudut bulat di atas hitam |
| Journal | 2 | Halaman kertas 4:5 dengan dua foto bertumpuk dan judul |
| Gate | 1 | Cetakan 4:5 dengan tepi negatif dan aksen amber tipis |
| Folio | 3 | Halaman 4:5 dengan tiga potret dalam kolom |

Frame memilih komposisi hasil, menyesuaikan area jepret dengan kebutuhan slot, lalu membuka Compose saat slot terpenuhi. **Preview with samples** menjalankan renderer yang sama dengan aset contoh sehingga desain bisa dinilai dari Studio. **Format and guides** menangani rasio manual Original serta panduan Grid dan Center. “Original” di galeri Frame berarti tanpa template karya. “Original” di galeri preset berarti warna dan tekstur foto netral.

## Peta kode

| Bagian | Mulai dari sini |
| --- | --- |
| State layar, sesi kamera dan urutan foto untuk frame | [App.tsx](../src/App.tsx), [CaptureScreen.tsx](../src/components/CaptureScreen.tsx), [types.ts](../src/types.ts) |
| Kamera, crop, Light, flash, level, dan review | [captureFraming.ts](../src/lib/captureFraming.ts), [ViewfinderLight.tsx](../src/components/ViewfinderLight.tsx), [cameraFlash.ts](../src/lib/cameraFlash.ts), [CaptureHorizon.tsx](../src/components/CaptureHorizon.tsx), [CaptureReview.tsx](../src/components/CaptureReview.tsx) |
| Aturan eksklusivitas dan nama yang tampil ke pengguna | [cameraLooks.ts](../src/lib/cameraLooks.ts), [FilmTonePicker.tsx](../src/components/FilmTonePicker.tsx), [OpticPresetPicker.tsx](../src/components/OpticPresetPicker.tsx) |
| Definisi preset dan renderer | [filmStocks.ts](../src/lib/filmStocks.ts), [filmTones.ts](../src/lib/filmTones.ts), [filmOptics.ts](../src/lib/filmOptics.ts), [filmOpticsRenderer.ts](../src/lib/filmOpticsRenderer.ts), [filmEngine.ts](../src/lib/filmEngine.ts), [FilmCanvas.tsx](../src/components/FilmCanvas.tsx) |
| Galeri frame, thumbnail komposisi, dan output | [framePresets.ts](../src/lib/framePresets.ts), [CameraFrameCards.tsx](../src/components/CameraFrameCards.tsx), [posterComposer.ts](../src/lib/posterComposer.ts), [ComposeScreen.tsx](../src/components/ComposeScreen.tsx), [ShareScreen.tsx](../src/components/ShareScreen.tsx) |
| Penyimpanan lokal dan publikasi | [rollStorage.ts](../src/lib/rollStorage.ts), [supabase.ts](../src/lib/supabase.ts), [migrations](../supabase/migrations/) |
| Material dan shell | [index.css](../src/index.css), [GlassSheet.tsx](../src/components/GlassSheet.tsx), [BottomTabBar.tsx](../src/components/BottomTabBar.tsx) |

React, TypeScript, Vite, Tailwind, dan Capacitor 8. Kamera memakai `getUserMedia`. Film engine punya jalur WebGL dan fallback Canvas 2D. Foto asli dan nilai resep tersimpan terpisah di IndexedDB dengan fallback localStorage. Supabase dipakai untuk akun dan metadata resep. Foto sumber diproses lokal.

### Cara menambah fitur, frame, dan preset

- **Fitur kamera:** masuk lewat kontrol yang sudah ada jika fungsi berhubungan langsung. Cek viewfinder, shutter, timer, tap di luar panel, akses kamera depan/belakang, serta status saat fitur perangkat tidak tersedia.
- **Preset:** buat ID stabil dan nama tampilan terpisah. Gunakan `createLookRecipe` untuk pemilihan preset baru dan `getRecipeLookName` untuk label. Hues dan optik mulai dari `base: "original"`. Emulsion mengikuti mekanisme roll 24 frame dan konfirmasi parkir roll saat relevan. Uji pilihan dari kategori lain, penyimpanan, Develop, Crop, dan Original.
- **Efek optik:** render lewat mesin yang sama untuk thumbnail, viewfinder, Develop, dan ekspor. Kaitkan posisi efek dengan bidang foto yang akan tersimpan. Pertahankan biaya render rendah saat kamera live. Warna, arah, dan skala adalah pembeda efek yang lebih kuat daripada menaikkan intensitas semua parameter.
- **Frame:** tentukan jumlah slot, rasio foto, rasio hasil, margin, dan perilaku judul. Sambungkan katalog, thumbnail, sesi Capture, Compose, renderer, dan Share. Verifikasi crop serta dimensi JPEG. Untuk desain dengan rasio foto berbeda per slot, teruskan rasio slot aktif sampai ke crop kamera dan renderer.
- **Data:** pertahankan kemampuan membaca koleksi lama. Ubah schema dan serialisasi saat fitur resep membutuhkan field baru. Gunakan migrasi lokal di repo dan catat status penerapannya. Gunakan nama preset secara konsisten di Capture, Develop, Roll, profil, halaman resep, dan credit karya.

## Usulan batch lanjutan

Ini kandidat yang bisa dipilih berdasarkan bukti dari app dan referensi.

1. **QA · Ulang slot frame sebelum hasil final.** Capture sudah punya **Tap to retake** untuk frame multi-slot. Di iPhone, uji penggantian slot Sequence, Journal, dan Folio, lalu pastikan Compose memakai foto pengganti pada urutan yang tepat dan foto yang sudah masuk Roll tetap bisa diakses.
2. **Frame · Interlude.** Susun satu foto lebar dalam kanvas Story 9:16 dengan ruang kosong editorial, caption opsional, dan satu garis register halus. Karakternya ada pada keseimbangan foto dan ruang kosong. Tunjukkan contoh terang dan gelap, lalu cek kesesuaian crop antara Capture, Compose, dan ekspor.
3. **Preset · Satu look baru yang terasa berbeda pada beberapa jenis cahaya.** Contoh arah: **Window Light**, bias cahaya miring dari tepi frame dengan pusat tetap bersih, diuji pada malam, daylight, dan potret. Masukkan ke kategori yang sesuai. Pertimbangkan tingkat intensitas untuk efek optik bila pengguna benar-benar perlu mengendalikan kekuatannya. Intensitas mengatur preset yang sedang dipilih.
4. **Polish lintas layar.** Audit Roll dan Profile pada tema terang dan gelap dengan foto nyata. Cek label look yang tampil pada kartu resep Profile. Pertahankan Develop dengan empat alat dan komposisi yang lapang. Nilai satu alur lengkap sebelum menambah menu lagi.

## Referensi lokal

- `D:\Project\Trouvaille\ideas\frame\` untuk framing, ruang kosong, strip, dan layout editorial.
- `D:\Project\Trouvaille\ideas\tone-preset\` untuk arah cahaya, karakter warna, flare, dan tekstur. Fokus pada visual fotonya. Abaikan QR, kode, angka pengaturan, dan nama dari app referensi.
- `C:\Users\afa\Downloads\Document\Verre – photo app prototype.html` adalah prototipe historis. Pertahankan keputusan terbaru di Trouvaille saat ada perbedaan.
- `public/studio-low-tide.jpg` dan `public/studio-roll/` adalah aset demo yang dipakai app. Foto referensi tetap berada di folder ide.

## Menjalankan dan memverifikasi

Jalankan dari root app. Gunakan `npm.cmd ci` untuk menyiapkan dependensi saat diperlukan.

```powershell
npm.cmd run dev -- --host 127.0.0.1
npm.cmd run build
npm.cmd test
```

Vite dikonfigurasi di port **5175**. Pada 20 November 2026, GitHub Actions build 2 melaporkan **26 tes di 6 file** lolos dan berhasil mengarsipkan proyek native `ios/`. Untuk memperbarui aset web di proyek iOS secara lokal setelah build, jalankan `npm.cmd run cap:sync:ios`. Pengujian perangkat fisik tetap perlu dilakukan.

Verifikasi untuk perubahan berikutnya:

- Buka perubahan melalui alur normal di browser. Cek viewport 320 × 568, 390 × 844, dan 430 × 932, terutama area atas kamera, panel preset, dan tombol di safe area.
- Uji **Nightfall → Hues → optik → Original**. Hues yang sama harus memberi hasil yang sama dari roll dengan stock berbeda. Bandingkan Original dengan foto sumber pada ukuran render yang sama. Cek bahwa perubahan preset di Develop ikut tersimpan setelah reload.
- Uji frame dengan foto contoh dan jepretan simulasi. Cek slot, urutan, crop, dimensi, hasil preview, dan JPEG hasil ekspor. Simpan tangkapan layar nyata dari permukaan yang berubah.
- Untuk validasi iPhone fisik, cek izin kamera, depan/belakang, flash, fokus, sensor orientasi, performa preview, dan share sheet. Pengujian browser dan kamera simulasi sudah dipakai untuk iterasi yang ada. Hasil native belum diverifikasi pada handoff ini.
- Cek status migrasi `tone`, `optics`, serta `base` sebelum mengklaim publikasi resep baru bekerja di server. File migrasi tersedia di repo. Penerapannya di server belum diverifikasi. Nama variabel frontend yang dibaca app adalah `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, dan `VITE_RECIPE_BASE_URL`.

Saat menyerahkan iterasi berikutnya, sebutkan perubahan yang sudah bisa dicoba, langkah mencobanya, hasil pengujian, dan bagian yang masih perlu diverifikasi.
