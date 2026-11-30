# Contributing to Trouvaille

Terima kasih sudah ikut membantu mengembangkan Trouvaille. Ikuti aturan kerja di bawah agar riwayat kode tetap rapi, aman, dan perubahan fitur tidak saling bertabrakan.

## Aturan Branching & Pull Request
1. **Jangan pernah commit atau push langsung ke `main`.**
2. Selalu sinkronkan `main` terbaru terlebih dahulu (`git checkout main && git pull origin main`), lalu buat branch baru sesuai jenis tugas:
   - Fitur baru: `feat/<nama-fitur>` (contoh: `feat/lens-blur-control`)
   - Perbaikan bug: `fix/<nama-bug>` (contoh: `fix/safari-scroll-jank`)
   - Maintenance/refactor: `chore/<topik>` (contoh: `chore/cleanup-css`)
3. Edit kode **langsung di root repositori** (`src/`, `ios/`, `public/`, dll.) — jangan pernah membuat folder salinan proyek (seperti `REV 1.1/`).
4. Commit perubahanmu secara ringkas dan jelas, lalu push branch tersebut dan buka **Pull Request** ke `main`.
5. Pastikan workflow CI (`npm test` & `npm run build`) lolos sebelum meminta review dari maintainer.

## Setup Lokal (Tanpa Secret Produksi)
```bash
npm ci
cp .env.example .env
npm run dev
```
- Aplikasi tetap bisa dikembangkan penuh di browser lokal lewat **Studio mode** tanpa perlu mengisi kredensial produksi.
- **Jangan pernah** meng-commit file `.env`, sertifikat `.p12`/`.p8`, `.mobileprovision`, atau API key apa pun ke repositori.

## Area Sensitif (Perlu Izin Maintainer)
Diskusikan terlebih dahulu sebelum mengubah:
- `.github/workflows/`
- `ios/` signing, entitlements, atau bundle configuration
- `supabase/migrations/`
- `capacitor.config.ts` dan `package.json`
