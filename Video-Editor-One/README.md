# ✂ Potong 3.0 — Editor Video di Browser

Editor video multi-track yang berjalan sepenuhnya di browser (React + Vite + Tailwind CSS).
Tidak ada server dan media tidak pernah diunggah ke mana pun.

> Rilis ini mengembangkan **Potong 2.0** (`vickyselena/Video-Editor`) menjadi sistem yang lebih
> lengkap: **ekspor frame-akurat berbasis WebCodecs, mix audio offline, dan pembersih jeda hening
> otomatis (auto jump-cut)** — ditambah penguatan validasi proyek serta berbagai perbaikan UX.

## Yang baru di 3.0

### 🔗 Impor dari tautan

Media (dan berkas proyek `.potong.json`) bisa masuk langsung dari URL — lewat tombol **🔗 Tautan**
di bilah atas, `Ctrl+O`, bilah perintah, atau dengan **menyeret tautan dari tab ke jendela**.

* **Beberapa tautan sekaligus**: tempel beberapa baris, tautan dikenali otomatis dan dianalisis
  sebelum ada permintaan jaringan (jenis berkas, host, nama file).
* **Unduh dengan progres**: berkas dibaca lewat `ReadableStream` sehingga bar progres menampilkan
  MB yang sudah turun; bisa dibatalkan kapan saja.
* **Tautan berbagi diadaptasi otomatis** ke berkas langsung: Dropbox (`?dl=1`), Google Drive
  (`/file/d/ID` → `drive.usercontent.google.com/download`), GitHub blob → `raw.githubusercontent.com`,
  Gist → `gist.githubusercontent.com`.
* **Cadangan putar langsung**: bila server tidak mengirim header CORS sehingga berkas tidak bisa
  diunduh, media tetap masuk sebagai *streaming* (ditandai 🔗 pada kartunya). Tombol **⬇** pada kartu
  melengkapi salinan lokal kapan pun, yang sekaligus mengaktifkan mix audio offline & ekspor akurat.
* **Ekspor tetap aman**: dialog Ekspor memperingatkan sejak awal bila ada media tautan yang belum
  disimpan lokal, dan `snapshot()`/sampul tidak lagi gagal diam-diam karena kanvas tercemar.
* Tautan YouTube/TikTok/Instagram ditolak dengan penjelasan (butuh unduhan lebih dulu), bukan error kosong.
* Riwayat 8 tautan terakhir disimpan di `localStorage` untuk impor ulang cepat.

### 🎬 Ekspor frame-akurat (WebCodecs + mediabunny)

Dua mode ekspor kini tersedia di dialog **Ekspor**:

| Mode | Cara kerja | Cocok untuk |
| --- | --- | --- |
| **Akurat — WebCodecs** (baru) | Setiap frame dicari secara presisi (`seeked` ditunggu), dirender ke kanvas, lalu dienkode WebCodecs dan di-mux oleh [mediabunny](https://mediabunny.dev). Audio dimix **offline**. | Hasil presisi; proyek panjang; animasi/transisi rumit. |
| **Cepat — MediaRecorder** | Merekam kanvas + audio secara real-time (perilaku versi 2.0). | Browser tanpa WebCodecs, atau codec yang hanya tersedia lewat MediaRecorder. |

* **Format**: MP4 (H.264 + AAC), WebM (VP9 + Opus), audio saja M4A (AAC) atau WebM (Opus).
* **Tidak ada frame terlewat** — render berjalan secepat CPU/encoder, bukan secepat jam dinding.
* **Mix audio offline** — `OfflineAudioContext` menghitung volume, fade in/out, kecepatan
  (`0.1×–8×`), volume trek, dan volume utama tanpa real-time. Rentang panjang dipecah per
  60 detik lalu disambung berurutan, jadi hemat memori dan durasi tetap presisi.
* **Pemeriksaan codec di awal** — sebelum tombol “Mulai ekspor” aktif, dialog memeriksa
  `canEncodeVideo` / `canEncodeAudio`. Bila audio tidak didukung (mis. AAC tidak tersedia di
  Chromium), muncul peringatan jelas; bila codec yang diminta mustahil, ekspor diblokir dan
  pengguna diarahkan ke format lain.
* **Progres & ETA nyata** — jumlah frame, fps render terukur, sisa waktu, status mix audio.
* **Batalkan** kapan saja; kanvas & media dipulihkan ke keadaan semula setelah ekspor.

### 🔇 Hapus jeda hening (auto jump-cut)

Perkakas pintar baru yang membaca `peaks` gelombang audio dan memotong bagian sunyi:

* Ambang sunyi dalam dBFS (default −38 dB) dan durasi hening minimum (default 0,35 dtk) dapat diatur.
* **Pratinjau langsung**: jumlah klip, jumlah bagian yang dipertahankan, dan total detik yang
  akan dibuang dihitung sebelum tombol ditekan.
* Bagian yang dipertahankan tepat melakukan `inPoint` pada klip audio **maupun** video
  (gap terdeteksi pada suara video ikut dipotong).
* Opsi **ripple**: klip lain di track yang sama ikut digeser agar tidak ada celah.
* Fade/transisi hanya dipertahankan di bagian pertama dan terakhir.
* Hasilnya bisa langsung di-*undo* (satu langkah undo).

### ✂ Potong di penanda yang lebih pintar

* Opsi **hanya klip terpilih**.
* Track yang dikunci tidak pernah dipotong.
* Laporan jumlah klip & titik potong, bukan sekadar jumlah penanda.

### 🧹 Ketahanan proyek

* `normalizeProject()` baru (dipakai saat membuka proyek dari IndexedDB, impor `.potong.json`,
  dan migrasi simpanan lama): melengkapi `filters`, `crop`, `chroma`, angka yang hilang/NaN,
  ukuran & fps di luar batas, klip tanpa track (dicarikan track pengganti), serta penanda ganda.
  Proyek dari versi lama tetap aman dibuka tanpa perlu diedit manual.

### 🪄 Perbaikan pengalaman

* **Seret-lepas media ke pratinjau** untuk menambahkannya di posisi playhead.
* **Bilah status** reaktif terhadap status putar/jeda (sebelumnya hanya ikut render tak terduga).
* **Dialog**: `Esc` menutup, klik latar menutup, `aria-modal`, tanpa lompatan gulir.
* **Bilah perintah**: pencocokan subsequence (mis. `ptng` → “Potong di playhead”) menggantikan
  pencocokan huruf acak yang menghasilkan terlalu banyak “kecocokan” palsu.
* **Toast** tidak lagi menutupi bilah judul dialog.
* Pintasan `?` membuka bantuan; `Esc` tetap membatalkan seleksi.
* `Modal` mendukung `closeOnEsc={false}` agar ekspor yang sedang berjalan tidak tertutup tak sengaja.

## Fitur dari 2.0 (tetap ada)

* **Manajer proyek** — banyak proyek di IndexedDB dengan sampul, tanggal diubah, duplikat, ganti
  nama, hapus, impor/ekspor `.potong.json`; migrasi simpanan lama otomatis.
* **Bilah perintah (Ctrl+K)** — semua aksi dapat dicari dan dijalankan.
* **Perkakas pintar lain** — rapatkan celah, penanda ketukan dari gelombang audio, ducking audio
  otomatis, normalisasi audio, auto-reframe, format cepat (YouTube, Reels/TikTok, 1:1, 4:5,
  sinema, 21:9), tata letak split-screen/PiP/grid, kecepatan & fade massal.
* **Visibilitas** — posisi, skala, rotasi, crop, flip, sudut bulat, opasitas, blend mode, PiP,
  split screen, green screen, vignette, 16 preset warna, 17 transisi, 12 animasi.
* **Audio** — volume hingga 200%, fade, pisah audio dari video, kecepatan 0.1×–8×.
* **Teks** — 13 template judul/lower third, stiker emoji, impor & ekspor SRT.
* **Rekam** — layar, webcam, voice over.
* **Lain-lain** — freeze frame, snapshot PNG, undo/redo, simpan otomatis, file proyek JSON.

## Menjalankan

```bash
npm install
npm run dev      # mode pengembangan
npm run build    # hasil di dist/index.html (satu berkas)
npm run preview  # menyajikan hasil build
```

## Struktur kode

```
src/
├─ App.tsx              # kerangka UI, pintasan keyboard, bilah perintah
├─ actions.ts           # aksi timeline (potong, hapus, tempel, freeze frame…)
├─ store.ts             # state proyek + undo/redo + normalizeProject()
├─ types.ts             # tipe Clip / Track / Project / transisi
├─ lib/
│  ├─ engine.ts         # render kanvas, sinkronisasi media, ekspor MediaRecorder
│  │                    # + ekspor frame-akurat (WebCodecs), mix audio offline
│  ├─ tools.ts          # perkakas pintar: jeda hening, beat, ducking, format, tata letak
│  ├─ media.ts          # impor & analisis media, thumbnail, peaks
│  ├─ db.ts             # IndexedDB: proyek ganda + aset
│  ├─ demo.ts           # proyek contoh
│  └─ srt.ts            # subtitle SRT
└─ components/          # MediaPanel, Preview, Inspector, Timeline, Dialogs, ProjectsDialog,
                        # SmartTools, CommandPalette, StatusBar, ui
```

### Catatan arsitektur

* **`engine.exportFrames()`** — urutan: (1) mix audio offline berpotongan 60 dtk → `AudioBuffer[]`,
  (2) `Output` mediabunny dengan `BufferTarget`, (3) tiap frame: `time = from + i/fps`,
  `prepareFrame()` menunggu `seeked` semua video aktif, `render()`, `CanvasSource.add(i/fps, 1/fps)`,
  (4) `finalize()`, (5) `Blob` hasil. Flag `hold` menahan loop pratinjau (`sync`/`render`) selama
  ekspor agar tidak saling menimpa.
* **`renderAudioMix()`** — memakai `OfflineAudioContext` (48 kHz, stereo). Amplop fade bersifat
  linear sepotong-sepotong, jadi cukup dihitung di titik patah (awal, akhir, tepi fade) memakai
  `setValueAtTime` / `linearRampToValueAtTime`.
* **`planSilence()` / `removeSilence()`** (di `tools.ts`) dipisah: perencana murni (bisa dipakai
  untuk pratinjau di UI) dan penerap yang memutasi proyek.
* **`normalizeProject()`** (di `store.ts`) menjadi satu-satunya pintu masuk data proyek dari luar.

## Verifikasi

Diuji otomatis dengan Playwright + Chromium headless terhadap hasil `npm run build`:

| Skenario | Hasil |
| --- | --- |
| Muat aplikasi + proyek demo | 7 klip tampil, tanpa error konsol |
| Ekspor WebM VP9+Opus (akurat), demo 12 dtk, 480p/24 fps | 288 frame, ±3,7 dtk, berkas 2,99 MB, struktur `V_VP9 + A_OPUS` |
| Ekspor MP4 H.264 (akurat) | berhasil (1,1 MB, `avc1`); AAC tidak tersedia di Chromium uji → peringatan jelas di UI |
| Ekspor audio Opus (akurat) | 0,3 dtk, `A_OPUS` |
| Impor video VP8 4 dtk → ekspor WebM akurat | 3,98 dtk, `V_VP9 + A_OPUS` |
| Impor WAV 12 dtk dengan 3 jeda hening → deteksi | 1 klip · 3 bagian · 6,8 dtk hening terdeteksi; diterapkan → 3 klip |
| Impor WAV 150 dtk → ekspor audio Opus (mix 3 potongan) | 1,9 dtk, 2,4 MB, durasi berkas 150,02 dtk |
| Ekspor real-time (MediaRecorder) | berhasil, `V_VP9 + A_OPUS` |
| Muat ulang halaman (IndexedDB → `normalizeProject`) | proyek & 7 klip pulih utuh |
| Pemeriksaan codec di dialog | M4A (AAC) diblokir dengan pesan; MP4 memberi peringatan audio; WebM lolos |

## Keterbatasan

* **Encoder audio AAC** tidak tersedia di semua build Chromium (mis. Chromium open-source/headless).
  Dialog ekspor mendeteksinya dan memberi tahu bahwa video akan diekspor tanpa suara, atau
  menyarankan WebM (Opus). Chrome/Edge resmi umumnya menyediakan AAC.
* Ekspor akurat membutuhkan **WebCodecs** (`VideoEncoder`); tanpa itu dialog otomatis memakai
  Mode Real-time. Safari belum mendukung beberapa filter kanvas.
* Selama ekspor akurat, seeking per frame bergantung pada decoder browser untuk codec sumber
  (MKV/HEVC mengikuti dukungan browser). Video tanpa data gelombang tidak dapat diikutkan
  dalam mix offline dan akan dilaporkan lewat toast.
* Mode Real-time tetap dirender sesuai jam dinding: tab harus terlihat dan video 5 menit butuh
  sekitar 5 menit.
* Berkas WebM hasil MediaRecorder kadang tidak menyimpan info durasi.
* Berkas proyek JSON tidak menyimpan media; impor ulang berkas dengan nama yang sama untuk
  menautkannya.
* Deteksi ketukan memakai puncak gelombang (perkiraan), bukan analisis onset penuh. Hal yang sama
  berlaku untuk deteksi jeda hening — ambang berbasis puncak per 50 ms, bukan VAD.

## Publikasi gratis dengan GitHub Pages

1. Buka **Settings → Pages** di repo.
2. Pada **Source** pilih **GitHub Actions**.
3. Push ke `main`; workflow `.github/workflows/deploy.yml` akan membangun dan menerbitkan situs.

## Berkas dari repo sebelumnya yang dipertahankan

Semua berkas `src/` dari `vickyselena/Video-Editor` tetap ada dan kompatibel; perubahan 3.0
menyentuh `lib/engine.ts`, `lib/tools.ts`, `store.ts`, `App.tsx`, `components/Dialogs.tsx`,
`components/SmartTools.tsx`, `components/ui.tsx`, `components/Preview.tsx`,
`components/StatusBar.tsx`, `components/ProjectsDialog.tsx`, dan `components/CommandPalette.tsx`.
