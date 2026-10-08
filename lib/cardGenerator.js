const { Canvas, Image, FontLibrary } = require('skia-canvas');
const axios = require('axios');
const fs = require('fs');
const path = require('path');

const customFontPath = path.join(__dirname, 'fonts', 'Fredoka-Bold.ttf');
if (fs.existsSync(customFontPath)) {
    FontLibrary.use('CustomFont', customFontPath);
}

const BACKGROUND_URLS = {
    welcome: 'https://files.catbox.moe/6o6wnp.jpg',
    goodbye: 'https://files.catbox.moe/nq4b63.jpg'
};
const DEFAULT_AVATAR = 'https://i.ibb.co/2kR4L0W/default-avatar.png';

/**
 * Helper untuk mengambil buffer gambar dari URL
 */
async function fetchImageBuffer(url) {
    try {
        const response = await axios.get(url, { responseType: 'arraybuffer', timeout: 8000 });
        return Buffer.from(response.data);
    } catch {
        return null;
    }
}

/**
 * Membuat kartu Welcome atau Goodbye
 * @param {'welcome' | 'goodbye'} type 
 * @param {Object} data
 * @param {string} data.avatarUrl - URL foto profil WhatsApp
 * @param {string} data.username - Nama pengguna / nomor telepon
 * @param {string} data.groupName - Nama grup WhatsApp
 * @param {number|string} data.memberCount - Urutan / jumlah member
 * @returns {Promise<Buffer>} - Buffer gambar PNG
 */
async function generateCard(type, { avatarUrl, username, groupName, memberCount }) {
    const isWelcome = type === 'welcome';
    const width = 1000;
    const height = 1000;

    const canvas = new Canvas(width, height);
    const ctx = canvas.getContext('2d');

    // 1. Gambar Background
    const bgBuffer = await fetchImageBuffer(BACKGROUND_URLS[type]);
    if (bgBuffer) {
        const bgImg = new Image();
        bgImg.src = bgBuffer;
        const scale = Math.max(width / bgImg.width, height / bgImg.height);
        const bgWidth = bgImg.width * scale;
        const bgHeight = bgImg.height * scale;
        ctx.drawImage(bgImg, (width - bgWidth) / 2, (height - bgHeight) / 2, bgWidth, bgHeight);
    } else {
        // Fallback jika background gagal diunduh
        ctx.fillStyle = isWelcome ? '#1e1b4b' : '#311025';
        ctx.fillRect(0, 0, width, height);
    }

    // 2. Tambahkan Dark Gradient Overlay di bagian bawah agar teks tetap jelas terbaca
    const gradient = ctx.createLinearGradient(0, 420, 0, height);
    gradient.addColorStop(0, 'rgba(0, 0, 0, 0.0)');
    gradient.addColorStop(0.5, 'rgba(0, 0, 0, 0.45)');
    gradient.addColorStop(1, 'rgba(0, 0, 0, 0.85)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 420, width, height - 420);

    // 3. Konfigurasi Avatar di Posisi Tengah
    const avatarRadius = 155;
    const avatarX = width / 2;
    const avatarY = 275;
    const accentColor = isWelcome ? '#22c55e' : '#ef4444'; // Hijau untuk welcome, Merah untuk goodbye

    // Outer Glow / Ring Border Avatar
    ctx.save();
    ctx.beginPath();
    ctx.arc(avatarX, avatarY, avatarRadius + 6, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = accentColor;
    ctx.shadowBlur = 25;
    ctx.fill();
    ctx.restore();

    // Render Foto Profil Lingkaran
    ctx.save();
    ctx.beginPath();
    ctx.arc(avatarX, avatarY, avatarRadius, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();

    let userAvatarBuffer = await fetchImageBuffer(avatarUrl);
    if (!userAvatarBuffer) {
        userAvatarBuffer = await fetchImageBuffer(DEFAULT_AVATAR);
    }

    if (userAvatarBuffer) {
        const avatarImg = new Image();
        avatarImg.src = userAvatarBuffer;
        ctx.drawImage(avatarImg, avatarX - avatarRadius, avatarY - avatarRadius, avatarRadius * 2, avatarRadius * 2);
    } else {
        ctx.fillStyle = '#6366f1';
        ctx.fillRect(avatarX - avatarRadius, avatarY - avatarRadius, avatarRadius * 2, avatarRadius * 2);
    }
    ctx.restore();

    // 4. Konfigurasi Text Styling
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';

    // Helper untuk membuat teks dengan outline halus agar kontras di latar apa pun
    function renderTextWithStroke(text, x, y, strokeWidth = 5, maxWidth = 920) {
        ctx.save();
        ctx.lineJoin = 'round';
        ctx.miterLimit = 2;
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.7)';
        ctx.lineWidth = strokeWidth;
        ctx.strokeText(text, x, y, maxWidth);
        ctx.fillText(text, x, y, maxWidth);
        ctx.restore();
    }

    // Baris 1: Nama Pengguna (Font Besar)
    ctx.font = 'bold 64px "CustomFont", sans-serif';
    renderTextWithStroke(username, width / 2, 495, 8);

    // Baris 2: Judul Sambutan / Perpisahan
    ctx.font = 'bold 48px "CustomFont", sans-serif';
    const mainTitle = isWelcome ? `Welcome To ${groupName}` : `Goodbye From ${groupName}`;
    renderTextWithStroke(mainTitle, width / 2, 575, 7);

    // Baris 3: Status / Jumlah Anggota
    ctx.font = 'bold 36px "CustomFont", sans-serif';
    ctx.fillStyle = '#f1f5f9';
    const subTitle = isWelcome ? `Member #${memberCount}` : `Sisa ${memberCount} Member`;
    renderTextWithStroke(subTitle, width / 2, 640, 5);

    return await canvas.toBuffer('png');
}

module.exports = { generateCard };