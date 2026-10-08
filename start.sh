#!/data/data/com.termux/files/usr/bin/bash
# ==============================================================================
# FURINA BOT - Production Runner Script
# ==============================================================================
# Menjalankan Furina Bot dengan optimasi Termux (Android) & Linux:
# - Termux CPU Wake-Lock (mencegah Android membekukan proses di latar belakang)
# - Puppeteer Chromium path auto-discovery
# - Pembatasan memori Node.js (--max-old-space-size=768)
# - Supervisor auto-restart terintegrasi
# ==============================================================================

# Warna Terminal
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
NC='\033[0m'

echo -e "${CYAN}====================================================${NC}"
echo -e "${CYAN}             Memulai FURINA WhatsApp Bot            ${NC}"
echo -e "${CYAN}====================================================${NC}"

# 1. Termux Wake Lock (Mencegah sleep pada Android)
if command -v termux-wake-lock >/dev/null 2>&1; then
    termux-wake-lock
    echo -e "${GREEN}[✓] Termux Wake-Lock aktif (bot tetap berjalan saat layar mati).${NC}"
    trap 'termux-wake-unlock 2>/dev/null' EXIT INT TERM
fi

# 2. Pastikan Direktori Kerja Esensial Tersedia
mkdir -p sessions temp output database

# 3. Konfigurasi Puppeteer untuk Termux / ARM
export PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true

if [ -z "$PUPPETEER_EXECUTABLE_PATH" ]; then
    if [ -f "/data/data/com.termux/files/usr/bin/chromium-browser" ]; then
        export PUPPETEER_EXECUTABLE_PATH="/data/data/com.termux/files/usr/bin/chromium-browser"
    elif [ -f "/data/data/com.termux/files/usr/bin/chromium" ]; then
        export PUPPETEER_EXECUTABLE_PATH="/data/data/com.termux/files/usr/bin/chromium"
    elif command -v chromium >/dev/null 2>&1; then
        export PUPPETEER_EXECUTABLE_PATH="$(command -v chromium)"
    elif command -v chromium-browser >/dev/null 2>&1; then
        export PUPPETEER_EXECUTABLE_PATH="$(command -v chromium-browser)"
    fi
fi

if [ -n "$PUPPETEER_EXECUTABLE_PATH" ]; then
    echo -e "${GREEN}[✓] Chromium terdeteksi: $PUPPETEER_EXECUTABLE_PATH${NC}"
fi

# 4. Batasi Alokasi Memori (Menghindari Android OOM-Killer)
export NODE_OPTIONS="--max-old-space-size=768"

# 5. Jalankan Bot Melalui Supervisor
echo -e "${BLUE}[*] Menjalankan supervisor process...${NC}"
node supervisor.js
