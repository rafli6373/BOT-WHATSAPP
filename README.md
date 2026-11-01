# Furina Bot 🐾

Bot WhatsApp multifungsi berbasis [Baileys](https://github.com/WhiskeySockets/Baileys) dengan optimasi khusus untuk Termux (Android), VPS (Linux), Pterodactyl Panel, dan Windows.

---

## 🚀 Fitur Utama & Hardening

- **Baileys Modern & Resilien**:
  - Konfigurasi socket Baileys yang stabil (`Browsers.ubuntu('Chrome')`, `mobile: false`, link preview generator).
  - Pairing code flow yang aman dengan validasi nomor dan timeout protection.
  - Exponential backoff auto-reconnect saat koneksi terputus tanpa rescan pairing/QR (kecuali 401 logged out).
  - Background keep-alive presence untuk mencegah socket stall / timeout diam.
- **Proteksi Session Anti-Corrupt**:
  - Standarisasi direktori sesi dinamis (`sessions/` via `global.sessionName`).
  - Pembersihan sesi aman (`delsesi` / `clearsession` hanya menghapus `pre-key-*.json` usang dan mempertahankan `creds.json`, `app-state-sync-*`, dan file enkripsi inti).
- **Multi-Engine Canvas Safe Fallback**:
  - Adapter multi-engine (`lib/canvas.js`): Otomatis mencoba `canvas` -> `@napi-rs/canvas` -> `skia-canvas` -> safe stub.
  - Bot tidak akan crash pada startup sekalipun library native canvas belum terkompilasi di perangkat Android/Termux.
- **Dukungan Termux & Puppeteer**:
  - Auto-discovery Chromium native Termux (`/data/data/com.termux/files/usr/bin/chromium-browser`) dengan sandbox flags.
  - Deteksi fallback binary FFmpeg sistem Termux jika installer wrapper tidak tersedia.
- **Supervisor Multi-Process**:
  - Pengawas otomatis (`supervisor.js`) yang memonitor proses bot dan tetap aktif untuk menjalankan auto-restart jika proses bot exit tak terduga, dengan jeda restart bertahap.
  - Proses bot memakai batas heap Node.js `768 MB`; sesuaikan batas ini dengan alokasi memori server Pterodactyl.

---

## 📱 Panduan Menjalankan di Termux (Android)

### 1. Instalasi Otomatis (Satu Langkah)
Buka aplikasi Termux, lalu jalankan:

```bash
chmod +x termux-setup.sh start.sh
./termux-setup.sh
```

Skrip ini akan secara otomatis:
- Mengupdate package manager Termux
- Menginstall dependensi native (`nodejs-lts`, `ffmpeg`, `imagemagick`, `python`, `make`, `clang`, `chromium`)
- Mengonfigurasi environment Puppeteer & alokasi memori
- Menyiapkan dependensi npm (`npm install --omit=dev`)

### 2. Menjalankan Bot di Termux
Setelah setup selesai, jalankan:

```bash
./start.sh
```
> **Tip:** Skrip `./start.sh` sudah mengaktifkan `termux-wake-lock` secara otomatis agar bot tetap online walaupun layar handphone dimatikan atau aplikasi berada di latar belakang.

---

## 🖥️ Panduan Menjalankan di Linux / VPS / Windows

### Prasyarat
- **Node.js**: Versi `>= 18.0.0`
- **FFmpeg**: Terinstall di sistem (disarankan)

### Instalasi & Menjalankan:
```bash
# 1. Install dependensi
npm install

# 2. Jalankan bot dengan supervisor
npm start
```

---

## ☁️ Panduan Menjalankan di Pterodactyl Panel

1. Atur **Install Command** egg untuk memasang dependensi dari lockfile:
   ```bash
   npm ci --omit=dev
   ```
2. Pastikan Startup Command diatur ke:
   ```bash
   npm start
   ```
3. Pastikan Node.js image panel menggunakan Node.js 18, 20, atau 22.
4. Untuk container RAM `8 GB`, heap Node.js default dibatasi `4096 MB` agar tersisa ruang untuk native memory (Baileys, canvas, dan dependensi lain) serta sistem. Atur environment variable `BOT_MAX_OLD_SPACE_SIZE_MB` jika alokasi RAM berbeda; jangan samakan batas heap dengan seluruh RAM container.
5. Simpan folder `sessions` pada storage yang persisten agar restart/deploy tidak meminta pairing ulang.
6. Jalankan satu instance bot saja untuk satu folder `sessions`; instance ganda dapat memutus koneksi WhatsApp.

Store riwayat pesan di memori dibatasi hingga 200 pesan per chat untuk mencegah pemakaian RAM terus bertambah. Statistik total pesan disimpan berkala, bukan ditulis sinkron pada setiap pesan masuk.

---

## ⚙️ Konfigurasi Bot (`settings.js`)

Edit file `settings.js` untuk mengatur:
- `global.owner`: Nomor owner WhatsApp bot
- `global.botname`: Nama tampilan bot
- `global.sessionName`: Nama folder sesi (default: `'sessions'`)
- API keys untuk berbagai fitur scraping & AI

Untuk menggunakan resolver LootLabs resmi, atur `BYPASS_TOOLS_API_KEY` di `.env`, secret vault, atau environment Pterodactyl; `settings.js` memuatnya ke `global.BYPASS_TOOLS_API_KEY`. Jika harus mengaturnya langsung di `settings.js`, isi `global.BYPASS_TOOLS_API_KEY` di sana, tetapi jangan commit file yang berisi key. Fitur memakai endpoint API resmi (`api.bypass.tools`); scraping otomatis terhadap situs webnya tidak digunakan dan cookie browser tidak diperlukan.

Command `.hy4 <pertanyaan>` menggunakan Hunyuan Hy4 dan pencarian web. Command ini khusus pengguna Premium dan memakai 1 limit per pertanyaan. Sebelum digunakan, atur cookie sesi akun Tencent AI milik Anda sebagai `HY4_COOKIE` di `.env`, secret vault, atau environment hosting. Jangan menaruh cookie langsung di source code atau membagikannya.

### Notifikasi autogempa

Admin grup dapat mengaktifkan notifikasi gempa BMKG dengan `.autogempa on` dan mematikannya dengan `.autogempa off`. Bot memeriksa feed gempa BMKG setiap menit dan mengirimkan data gempa terbaru beserta shakemap (jika tersedia) ke grup yang mengaktifkan fitur. Status tersimpan per grup di `database/autogempa.json`. Saat fitur diaktifkan, data gempa yang sedang tampil dijadikan patokan agar tidak langsung mengirim notifikasi lama.

---

## 🧹 Maintenance & Pembersihan Cache

Untuk membersihkan file temporary atau cache tanpa menghapus sesi:
```bash
# Membersihkan file sementara di folder temp dan output
npm run clearcache -- temp

# (Sangat hati-hati) Reset sesi untuk scan ulang total
ALLOW_SESSION_RESET=1 npm run clearcache -- session confirm

> Di PowerShell gunakan `$env:ALLOW_SESSION_RESET='1'; npm run clearcache -- session confirm`.
> Perintah reset sesi diblokir secara default agar `sessions/creds.json` tidak terhapus karena salah perintah.
```
