# Trouvaille · Handoff untuk AI berikutnya

20 November 2026 · Workspace Windows: `D:\Project\Trouvaille\Trouvaille-app`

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
| **Share / Recipe / Profile** | Ekspor gambar, preview resep sebelum/sesudah, coba resep pada foto, lineage remix, akun profil, dan publikasi resep melalui integrasi Supabase/Sign in with Apple. Alur lokal Capture, Develop, dan Compose tersedia tanpa login. |

Spesifikasi v1 di `docs/superpowers/specs/` adalah konteks historis. Gunakan kode, perilaku aplikasi, dan brief ini untuk memahami keputusan terkini, terutama posisi Frame, tab preset, penggunaan amber, dan tipografi.

### Preset foto

| Kategori | Pilihan yang sudah ada |
| --- | --- |
| Emulsion | Daybreak 400, Nightfall 800, Sandstone 200, Last Light 100, Overcast 50, Fern 250, Moonstone 100, Clear Sky 64 |
| Hues | Deep Blue, Honeyed Air, Porcelain, After Rain, Rose Haze, Cinder |
| Leaks | Apricot, Red Edge, Sea Glass |
| Flare | Halo, Prism, Starfall |
| Patina | Fine Dust, Silver Trace, Worn Print |
| Original | Pilihan netral yang tersedia dari semua kategori. Saat dipilih, foto tampil tanpa grade, grain tambahan, efek optik, dan cap tanggal. Pengaturan kamera seperti framing dan flash tetap bekerja. |

**Satu preset aktif pada satu waktu.** Ini keputusan pemilik setelah muncul bug preset bertumpuk. Memilih Rose Haze setelah Nightfall harus menghasilkan warna Rose Haze dari sumber netral. Begitu juga saat berpindah Leaks ke Flare atau kembali ke Emulsion. Membuka kategori lain hanya untuk melihat pilihan. Preset berubah saat thumbnail dipilih. Foto lama bisa membawa resep dengan skema sebelumnya dan tetap perlu dibaca.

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

1. **Fitur · Ulang slot frame sebelum hasil final.** Untuk Sequence, Journal, dan Folio, beri cara meninjau lalu mengganti satu slot saat rangkaian belum selesai. Pakai penghitung yang sudah ada. Uji bahwa kembali ke viewfinder meneruskan slot yang tepat serta foto yang sudah masuk Roll tetap bisa diakses.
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

Vite dikonfigurasi di port **5175**. Pada 20 November 2026, build berhasil dan **18 tes di 4 file** lolos. Tes mengeluarkan peringatan sourcemap dari dependensi Apple Sign-in. Folder app ini tidak terdeteksi sebagai checkout Git saat diperiksa. Konfigurasi Capacitor tersedia dan folder proyek native `ios/` serta `android/` belum ditemukan di root app.

Verifikasi untuk perubahan berikutnya:

- Buka perubahan melalui alur normal di browser. Cek viewport 320 × 568, 390 × 844, dan 430 × 932, terutama area atas kamera, panel preset, dan tombol di safe area.
- Uji **Nightfall → Hues → optik → Original**. Hues yang sama harus memberi hasil yang sama dari roll dengan stock berbeda. Bandingkan Original dengan foto sumber pada ukuran render yang sama. Cek bahwa perubahan preset di Develop ikut tersimpan setelah reload.
- Uji frame dengan foto contoh dan jepretan simulasi. Cek slot, urutan, crop, dimensi, hasil preview, dan JPEG hasil ekspor. Simpan tangkapan layar nyata dari permukaan yang berubah.
- Untuk validasi iPhone fisik, cek izin kamera, depan/belakang, flash, fokus, sensor orientasi, performa preview, dan share sheet. Pengujian browser dan kamera simulasi sudah dipakai untuk iterasi yang ada. Hasil native belum diverifikasi pada handoff ini.
- Cek status migrasi `tone`, `optics`, serta `base` sebelum mengklaim publikasi resep baru bekerja di server. File migrasi tersedia di repo. Penerapannya di server belum diverifikasi. Nama variabel frontend yang dibaca app adalah `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, dan `VITE_RECIPE_BASE_URL`.

Saat menyerahkan iterasi berikutnya, sebutkan perubahan yang sudah bisa dicoba, langkah mencobanya, hasil pengujian, dan bagian yang masih perlu diverifikasi.
