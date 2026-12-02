# Trouvaille · Whitepaper

21 November 2026 WIB · Kamera film digital dan studio editorial untuk iPhone

## Ringkasan

Trouvaille membawa alur kamera, darkroom, dan cetak foto ke satu aplikasi. Pengguna bisa mengambil atau mengimpor foto, memilih karakter film, menyempurnakan hasil di Develop, lalu menyimpan JPEG atau membuat komposisi. Arah visualnya editorial 35 mm dengan warna kulit yang natural, kontras lembut, grain yang mereda di highlight, dan cahaya yang terasa berasal dari pemandangan. Kontrol memakai Liquid Glass dengan aksen netral dan memberi ruang utama pada foto.

Aplikasi memakai React, TypeScript, Vite, dan Capacitor untuk iOS. Perenderan foto berjalan di perangkat melalui WebGL dengan jalur cadangan Canvas 2D serta pipeline Metal native di iOS. Capture, Roll, Develop, Compose, ekspor lokal, maupun melihat harga, membeli, dan memulihkan Trouvaille Pro tersedia tanpa perlu login akun. Supabase bersifat opsional untuk autentikasi profil dan konfigurasi publik ringan. RevenueCat menangani pembelian dan pemulihan Trouvaille Pro secara anonim (StoreKit) maupun terhubung ke akun bila pengguna memilih masuk.

## Alur produk

| Layar | Fungsi |
| --- | --- |
| Capture | Viewfinder, pilihan Stock, Tone, dan Optics, framing Full atau crop, timer, flash bila perangkat mendukung torch, pengaturan zoom, dan cap tanggal. Full mengikuti rasio sumber kamera. |
| Roll | Arsip lokal foto dan karya, impor satu atau beberapa foto, pengelolaan roll, pemilihan foto untuk komposisi, dan Contact Sheet. Impor batch melaporkan file yang gagal dibuka. |
| Develop | Edit non-destruktif dengan kontrol Light, Color, Grain, Fade, dan Halation. Bandingkan dengan foto asli, ubah crop, simpan look, atau ekspor JPEG. |
| Compose | Susun foto dengan template yang dapat disesuaikan. Half Frame memasangkan dua foto vertikal dalam output 3:2. Square Print memakai margin rata. Instant Paper memakai kanvas 4:5 dengan ruang bawah untuk caption opsional. |
| Share dan Profile | Bagikan JPEG, kelola akun dan akses Pro, serta publikasikan resep yang dapat dicoba ulang jika layanan resep dikonfigurasi. |

Tier gratis mencakup 7 film stock terkurasi, Smart Light, 2 finishing wash, 5 optik GPU (1 stock + 1 wash + 1 optik secara ortogonal), 18 frame Compose, 3 preset video, hingga 3 saved look, ekspor foto 2.048 piksel, serta live preview penuh untuk seluruh katalog Pro. Trouvaille Pro (Monthly, Yearly dengan uji coba gratis bila memenuhi syarat App Store, atau Lifetime sekali beli—tanpa wajib akun) membuka seluruh 19 film stock terkurasi, seluruh finishing wash, 14 optik GPU beserta penumpukan multi-lapisan, 70 frame editorial Compose, preset Cinema Video (Super-8, 16mm, Hi8, Cinema 200T), tangkapan Bayer SuperRAW/ProRAW, impor `.cube` LUT kustom, saved look tanpa batas, dan ekspor resolusi penuh. Ketersediaan panjang fokus, flash, dan fokus perangkat mengikuti kemampuan yang dilaporkan kamera. Jika lensa ultrawide tidak tersedia, viewfinder menunjukkan perilaku alternatif dengan label yang sesuai.

## Cara gambar dirender

1. Capture membaca frame video SDR dari kamera. Develop dan Compose mendekode file sumber. Renderer menyesuaikan crop terhadap bingkai yang akan ditampilkan atau diekspor.
2. Renderer versi 2 menerapkan koreksi exposure dalam ruang linear dan membentuk respons tonal serta warna melalui LUT sRGB 17 × 17 × 17. Sembilan stock mencampur delapan tabel referensi DAEDAL dengan respons print Trouvaille. Tone seperti Soft Daylight dan Cool Print menggunakan parameter Trouvaille.
3. Halation dan bloom mengambil energi dari area terang dan menyebarkannya ke area sekitar. Grain ditimbang menurut luminans dan bergerak pada viewfinder. Render foto memakai seed yang stabil agar hasil dapat dibuat ulang. Leaks, Flare, dan Patina berada pada tahap optik. Efek flare adaptif menggunakan lokasi sumber terang pada foto.
4. Tampilan, thumbnail, dan ekspor menggunakan resep serta jalur perenderan yang sama. Perbedaan resolusi memengaruhi detail spasial. Capture menjadwalkan render saat frame video baru tersedia, dengan jalur animasi yang memeriksa perubahan waktu video bila callback berhenti.

Input kamera saat ini berasal dari stream video dalam WebView. Resolusi dan perilaku kamera fisik perlu diukur pada iPhone sebelum membuat klaim tentang hardware, RAW, atau frame rate. Pemrosesan ini deterministik dan tidak memakai inferensi AI.

## Data dan kompatibilitas

- Foto asli dan resep tersimpan lokal dalam IndexedDB. Karya Compose menyimpan hasil JPEG dan referensi sumber untuk dibuka kembali. Mengubah resep di Develop tidak menimpa foto sumber.
- Resep mencatat stock, tone, pengaturan exposure dan warna, grain, fade, halation, optik, cap tanggal, crop, dan versi engine. Versi 1 tetap dapat dirender oleh jalur lama. Pertahankan ID preset dan versi saat mengubah katalog agar arsip, look tersimpan, dan resep bersama dapat dibuka lagi.
- Publikasi resep mengirim metadata serta parameter look melalui Supabase. Proses gambar inti tidak memerlukan upload foto. Akun, publikasi, dan pembelian mempunyai dependensi layanan masing-masing.
- Gunakan `.env.example` sebagai schema konfigurasi klien. Token admin, kunci signing, profil provisioning, dan kredensial CI dikelola di luar arsip dan di luar kode publik.

## Aset dan asal-usul

Tabel DAEDAL berasal dari paket Film & Mono dan Travel & Documentary dengan dedikasi CC0. Arsip ini memuat tabel yang sudah dibake untuk runtime. Silver Scan, Edge Mark, dan Fiber Paper memakai tiga bidang kontras 64 × 64 hasil olahan aset Adi Ulitski yang menyertakan izin modifikasi dan pemakaian dalam aplikasi. Layout Instant Paper digambar di Canvas. Lima repo referensi kamera dan filter dipakai untuk memahami pola interaksi, pemrosesan frame, dan desain look. Detail keputusan serta sumber disimpan di catatan renderer. [Catatan renderer dan referensi](docs/camera-rendering-plan.md)

## Peta kode untuk kelanjutan

| Kebutuhan | Titik masuk |
| --- | --- |
| Navigasi, transisi, dan penyimpanan aplikasi | [App.tsx](src/App.tsx), [rollStorage.ts](src/lib/rollStorage.ts) |
| Kamera dan framing | [CaptureScreen.tsx](src/components/CaptureScreen.tsx), [captureFraming.ts](src/lib/captureFraming.ts) |
| Resep, warna, dan optik | [filmEngine.ts](src/lib/filmEngine.ts), [printLut.ts](src/lib/printLut.ts), [printFinish.ts](src/lib/printFinish.ts), [adaptiveOpticsRenderer.ts](src/lib/adaptiveOpticsRenderer.ts) |
| Katalog frame dan ekspor komposisi | [framePresets.ts](src/lib/framePresets.ts), [posterComposer.ts](src/lib/posterComposer.ts) |
| Data cloud dan akses Pro | [supabase.ts](src/lib/supabase.ts), [proCatalog.ts](src/lib/proCatalog.ts), [proBilling.ts](src/lib/proBilling.ts), [migrasi](supabase/migrations/) |
| Source native dan pipeline IPA | [ios/](ios/), [workflow](.github/workflows/deploy-appstore.yml) |

Dari folder `Trouvaille-app/`, jalankan perintah berikut. Versi Node yang dipakai pipeline tercantum di workflow. Studio sample dapat dipakai untuk mengecek renderer tanpa perangkat kamera atau kredensial.

```sh
npm ci
npm test
npm run build
npm run dev
```

Untuk sinkronisasi proyek iOS yang ada, jalankan `npm run cap:sync:ios` sesudah build web. Penandatanganan dan distribusi IPA memerlukan toolchain iOS dan konfigurasi terotorisasi.

## Status dan pekerjaan berikutnya

Kode di paket ini mencakup engine versi 2, batch import di Roll, tiga Patina dari tekstur terpilih, serta frame Half Frame, Square Print, dan Instant Paper. Tes otomatis dan simulasi Chromium memeriksa renderer, impor, dan ekspor. Pengukuran frame pacing, lensa fisik, serta hasil foto penangkapan asli tetap perlu dilakukan pada iPhone. Uji autentikasi, publikasi resep, dan StoreKit memerlukan lingkungan yang dikonfigurasi.

Sumber kebenaran untuk fitur adalah kode dalam paket ini. [AI_HANDOFF.md](docs/AI_HANDOFF.md) mencatat riwayat release dan integrasi pada waktu penulisannya. GitHub, App Store Connect, dan RevenueCat memiliki status operasional yang perlu diverifikasi tersendiri. [Repo Trouvaille](https://github.com/trouvaillee-app/Trouvaille-app)
