# Perpus Impi — Ruang Baca Digital Pribadi (PWA)

**Perpus Impi** adalah aplikasi baca buku digital pribadi (PWA) dengan nuansa hangat nyaman di mata, berjalan **100% tanpa login** (*local-first* dengan IndexedDB & `localStorage`) serta siap dipasang ke layar utama Android, iPhone, maupun Desktop.

## Fitur Utama

- **Tiga Suasana Warna Hangat:** *Kertas Hangat*, *Sepia Senja*, dan *Malam Teduh* dengan tekstur serat kertas halus.
- **Pembaca Offline (EPUB, PDF, TXT, MD, HTML):** Parser EPUB murni tanpa dependensi eksternal, pembaca PDF dengan filter warna hangat, daftar isi, penanda halaman, mode fokus, serta sorotan kalimat + catatan pinggir.
- **Jelajah Katalog Gratis & Ringkasan:** Terhubung ke **Wikisource Indonesia** (impor baca langsung), **Project Gutenberg (Gutendex)**, **Open Library**, opsi **Google Books**, serta pilihan ringkasan populer **BacaApps**.
- **Smart Store Launcher & Hub 7 Layanan:** Akses cepat ke **Gramedia Digital, Google Play Books, Amazon Kindle, Rakuten Kobo, iPusnas (Perpusnas RI), Everand (Scribd),** dan **BacaApps**, lengkap dengan kartu konfirmasi otomatis saat kembali dari toko.
- **Pindai Folder Otomatis (Watch Folder):** Hubungkan folder ebook bebas-DRM lokal agar berkas baru masuk otomatis tanpa duplikat.
- **Sinkronisasi Otomatis Real-Time (HP ↔ MacBook):** Opsional lewat Firebase Firestore (gratis Spark Plan) dengan **Kode Ruang Pribadi** & **Tautan Pairing 1-Klik** (`?sync=...`), tetap tanpa layar login. Aturan keamanan tersedia di `firestore.rules`.
- **Integrasi Google Drive Pribadi:** Telusuri & impor langsung file `.epub`, `.pdf`, `.txt`, `.md` dari folder Google Drive (MacBook maupun HP), serta simpan otomatis file PDF/EPUB besar ke folder `"Perpus Impi"` di Drive agar mudah diunduh di perangkat lain.
- **Jurnal Catatan & Cadangan JSON:** Seluruh kutipan bisa diekspor ke Markdown (`.md`), dan seluruh data rak bisa dicadangkan/dipulihkan lewat berkas JSON.

## Cara Memasang di HP & Laptop

1. Buka tautan GitHub Pages **Perpus Impi** di browser.
2. **Android (Chrome):** ketuk tombol **Pasang** di pojok atas atau menu `⋮` → **Install app / Tambahkan ke layar utama**.
3. **iPhone (Safari):** ketuk ikon **Bagikan (↑)** → **Tambah ke Layar Utama (*Add to Home Screen*)**.
4. **Laptop (Chrome / Edge):** klik ikon **Install** di ujung kanan kolom alamat browser.
