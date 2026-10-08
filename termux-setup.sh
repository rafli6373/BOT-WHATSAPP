#!/data/data/com.termux/files/usr/bin/bash
# ==============================================================================
# FURINA BOT - Termux Automated Setup Script
# ==============================================================================
# Script ini mengotomatiskan instalasi seluruh dependensi native dan Node.js
# untuk menjalankan FURINA WhatsApp Bot di Termux (Android).
# ==============================================================================

set -e

# Warna Terminal
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
NC='\033[0m'

echo -e "${CYAN}====================================================${NC}"
echo -e "${CYAN}       Furina Bot - Termux Auto Installer          ${NC}"
echo -e "${CYAN}====================================================${NC}"
echo ""

# 1. Validasi Lingkungan Termux
if [ -d "/data/data/com.termux/files" ] || [[ "$PREFIX" == *"com.termux"* ]]; then
    echo -e "${GREEN}[✓] Lingkungan Termux terdeteksi.${NC}"
else
    echo -e "${YELLOW}[!] Peringatan: Script ini dioptimalkan untuk Termux di Android.${NC}"
    echo -e "${YELLOW}    Melanjutkan instalasi dengan package manager standar...${NC}"
fi

# 2. Permission Storage
if command -v termux-setup-storage >/dev/null 2>&1; then
    if [ ! -d "$HOME/storage" ]; then
        echo -e "${BLUE}[*] Meminta izin akses penyimpanan Termux...${NC}"
        termux-setup-storage
        sleep 2
    fi
fi

# 3. Update & Upgrade Paket Termux
echo -e "${BLUE}[*] Memperbarui repositori paket...${NC}"
pkg update -y || apt update -y
pkg upgrade -y || apt upgrade -y

# 4. Instal Dependensi Sistem Termux
echo -e "${BLUE}[*] Menginstall dependensi native & CLI yang dibutuhkan...${NC}"
PACKAGES=(
    "nodejs-lts"
    "git"
    "ffmpeg"
    "imagemagick"
    "python"
    "make"
    "clang"
    "libjpeg-turbo"
    "libpng"
    "cairo"
    "pango"
)

# Instal paket satu per satu dengan penanganan error yang aman
for pkg_name in "${PACKAGES[@]}"; do
    echo -e "${CYAN} -> Menginstall ${pkg_name}...${NC}"
    pkg install -y "$pkg_name" || apt install -y "$pkg_name" || {
        echo -e "${YELLOW}[!] Gagal menginstall $pkg_name (opsional/mungkin sudah ada), melanjutkan...${NC}"
    }
done

# Coba instal chromium (untuk puppeteer termux)
echo -e "${CYAN} -> Menginstall Chromium untuk Puppeteer scraping di Termux...${NC}"
pkg install -y chromium || apt install -y chromium || {
    echo -e "${YELLOW}[!] Paket chromium belum tersedia di repositori default; scraper puppeteer akan menggunakan fallback API.${NC}"
}

# 5. Konfigurasi Lingkungan Puppeteer
export PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true
if [ -f "/data/data/com.termux/files/usr/bin/chromium-browser" ]; then
    export PUPPETEER_EXECUTABLE_PATH="/data/data/com.termux/files/usr/bin/chromium-browser"
elif [ -f "/data/data/com.termux/files/usr/bin/chromium" ]; then
    export PUPPETEER_EXECUTABLE_PATH="/data/data/com.termux/files/usr/bin/chromium"
fi

# 6. Siapkan Folder Kerja
echo -e "${BLUE}[*] Menyiapkan struktur direktori...${NC}"
mkdir -p sessions temp output database

# 7. Instal Dependensi Node.js
echo -e "${BLUE}[*] Menginstall dependensi Node.js (npm install)...${NC}"
echo -e "${YELLOW}    Proses ini membutuhkan waktu beberapa menit tergantung koneksi internet...${NC}"

npm install --omit=dev --no-audit --no-fund || {
    echo -e "${YELLOW}[!] Terjadi peringatan saat npm install. Mencoba mode toleran...${NC}"
    npm install --omit=dev --no-audit --no-fund --force || true
}

# 8. Set Izin Eksekusi Skrip Runner
if [ -f "start.sh" ]; then
    chmod +x start.sh
fi

echo ""
echo -e "${GREEN}====================================================${NC}"
echo -e "${GREEN}  ✓ Instalasi Selesai! Furina Bot siap digunakan.   ${NC}"
echo -e "${GREEN}====================================================${NC}"
echo ""
echo -e "Untuk menjalankan bot:"
echo -e "  ${CYAN}./start.sh${NC}   (Rekomendasi - dilengkapi Termux wake-lock & auto-restart)"
echo -e "  atau"
echo -e "  ${CYAN}npm start${NC}"
echo ""
