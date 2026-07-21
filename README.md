# 🪪 KTP Scanner & Klinik Autofill v5.1

![Chrome Extension Manifest V3](https://img.shields.io/badge/Manifest-V3-blue.svg)
![Tesseract.js OCR](https://img.shields.io/badge/OCR-Tesseract.js-green.svg)
![Offline Supported](https://img.shields.io/badge/Offline-Supported-orange.svg)
![License](https://img.shields.io/badge/License-MIT-brightgreen.svg)

**KTP Scanner & Klinik Autofill** adalah ekstensi Google Chrome (Manifest V3) yang dirancang khusus untuk mempercepat input data pasien dari KTP (Kartu Tanda Penduduk) Indonesia ke dalam sistem rekam medis/aplikasi klinik (seperti SIMPUS, e-Klinik, dan SIMRS).

Ekstensi ini menggunakan engine **Tesseract.js OCR** yang dieksekusi secara lokal melalui Offscreen Canvas & Web Workers untuk memproses gambar KTP secara offline, akurat, dan aman tanpa mengirim foto KTP ke server pihak ketiga.

---

## ✨ Fitur Utama

- 🔍 **Advanced KTP OCR Engine**:
  - **Multi-Rotation & Thresholding**: Memproses gambar pada sudut 0°, 90°, 180°, 270° dan variasi kontras/threshold adaptif untuk hasil ekstraksi maksimal.
  - **Numeric Pass (16-Digit NIK & Tanggal Lahir)**: Menggunakan pass OCR khusus karakter angka untuk meminimalisir kesalahan pembacaan NIK dan Tanggal Lahir.
  - **Parser Anti-Campur**: Algoritma cerdas yang memisahkan Tempat Lahir, Tanggal Lahir, Status Perkawinan, Alamat, dan Pekerjaan meski teks pada KTP terpotong atau tercampur.
- ⚡ **Input & Unggah Fleksibel**:
  - Drag & Drop foto KTP langsung ke popup.
  - Cari file gambar KTP dari disk lokal.
  - **Paste langsung via Clipboard (`Ctrl + V`)** tanpa perlu menyimpan file terlebih dahulu.
- 🚀 **Performa Tinggi & Caching**:
  - Menggunakan **IndexedDB** & **Local Caching** berbasis Hash gambar (MD5 / SHA-256) untuk mengenali KTP yang pernah di-scan. Hasil scan ulang muncul secara instan!
- 📝 **Pratinjau & Edit Data**:
  - Pengguna dapat memeriksa dan mengedit data KTP hasil OCR sebelum diisikan ke form target.
- 🎯 **Smart Autofill**:
  - Mendeteksi dan mengisi otomatis input form pada halaman web target (SIMPUS/Klinik/SIMRS) berdasarkan label, `id`, `name`, maupun `placeholder`.

---

## 📂 Struktur Proyek

```text
ktp-scanner-klinik-v5.1/
├── manifest.json       # Konfigurasi Chrome Extension Manifest V3
├── popup.html          # UI Antarmuka Popup Ekstensi
├── popup.js            # Logic UI Popup & Pengendalian Event (Drag/Drop/Paste)
├── background.js       # Service Worker Ekstensi
├── offscreen.html      # Document Offscreen untuk Pemrosesan OCR Heavy
├── offscreen.js        # Engine OCR Tesseract.js, Image Preprocessing & Parser KTP
├── content.js          # Content Script untuk Mengisi Form target (Autofill)
└── lib/                # Library Lokal (Tesseract.js & Asset Pendukung)
```

---

## 🛠️ Cara Instalasi Agar Bisa Dipakai Semua Orang

Ada dua cara agar ekstensi ini bisa dipakai oleh pengguna lain:

### Opsi 1: Instal Manual (untuk uji coba)

1. **Unduh / Clone Repository**:
   Download project ini sebagai ZIP dan ekstrak, atau clone menggunakan Git:
   ```bash
   git clone https://github.com/username/ktp-scanner-klinik.git
   ```

2. **Buka Extension Manager di Google Chrome**:
   Buka browser Chrome dan ketik URL berikut di address bar:
   ```text
   chrome://extensions/
   ```

3. **Aktifkan Developer Mode**:
   Geser tombol **Developer mode** di pojok kanan atas ke posisi **ON**.

4. **Muat Ekstensi**:
   - Klik tombol **Load unpacked** (Muat ekstensi yang tidak dikemas) di pojok kiri atas.
   - Pilih folder `ktp-scanner-klinik-v5.1`.

5. Ekstensi **KTP Scanner & Klinik Autofill** berhasil terpasang dan siap digunakan! 🎉

### Opsi 2: Publikasikan ke Chrome Web Store (rekomendasi untuk semua orang)

1. **Buat akun developer Chrome Web Store**:
   - Daftar di Google Developer Account (biaya satu kali).

2. **Siapkan file paket ekstensi**:
   - Kompres folder proyek menjadi file `.zip`.
   - Pastikan folder yang dikompresi berisi file `manifest.json`, `popup.html`, `content.js`, dan file pendukung lainnya.

3. **Upload ke Chrome Web Store**:
   - Masuk ke Google Chrome Web Store Developer Dashboard.
   - Pilih **Add new item**.
   - Upload file `.zip` ekstensi.

4. **Lengkapi detail publikasi**:
   - Nama ekstensi
   - Deskripsi
   - Screenshots
   - Privacy Policy
   - Icon ekstensi

5. **Submit untuk review**:
   - Setelah lolos review, ekstensi bisa dipublikasikan dan diinstal oleh siapa pun.

> Catatan penting: agar ekstensi ini bisa berjalan di banyak situs, manifest sudah diubah agar mendukung semua URL. Jika ingin dibatasi hanya untuk situs tertentu, Anda bisa mengembalikan `matches` ke domain spesifik.

---

## 📖 Cara Penggunaan

1. Klik ikon ekstensi **KTP Scanner** di toolbar Chrome.
2. Masukkan gambar KTP pasien melalui salah satu dari 3 cara:
   - **Drag & Drop** file KTP ke area kotak unggah.
   - **Klik** kotak unggah untuk memilih file dari komputer.
   - **Salin foto** KTP ke clipboard lalu tekan **Ctrl + V** pada popup.
3. Klik tombol **Mulai Scan KTP**.
4. Tunggu beberapa detik hingga proses pemindaian OCR selesai.
5. Periksa data hasil ekstraksi di form verifikasi popup (NIK, Nama, Tempat/Tgl Lahir, Alamat, dll). Sesuaikan jika ada perbaikan.
6. Buka halaman aplikasi klinik/SIMPUS target, lalu klik tombol **Isi Form Klinik**.

---

## 🔒 Keamanan & Privasi Data

- **100% Offline Processing**: Semua pemrosesan citra (OCR) dan ekstraksi teks dilakukan langsung di browser komputer lokal pengguna via Chrome Offscreen API.
- **Zero Server Data Leak**: Foto KTP dan data pribadi pasien **TIDAK PERNAH** diunggah atau dikirimkan ke server cloud manapun.

---

## 🤝 Kontribusi & Lisensi

Kontribusi terbuka untuk pengembangan fitur parser form klinik tambahan atau peningkatan akurasi OCR. Silakan lakukan *Pull Request* atau buka *Issue*.

Lisensi di bawah [MIT License](LICENSE).
