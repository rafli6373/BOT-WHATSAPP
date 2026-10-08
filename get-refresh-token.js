/**
 * get-refresh-token.js
 * Jalankan sekali: node get-refresh-token.js
 * Akan membuka browser untuk login Google → dapat refresh token
 */

const http     = require('http');
const https    = require('https');
const { exec } = require('child_process');
const fs       = require('fs');
const path     = require('path');

// ============================================================
// CARA PAKAI:
//   1. Taruh file credentials JSON yang didownload dari Google Cloud
//      di folder yang sama dengan script ini
//   2. Jalankan: node get-refresh-token.js
// ============================================================

// Cari file credentials JSON secara otomatis
const credFile = fs.readdirSync(__dirname).find(f =>
    f.startsWith('client_secret') && f.endsWith('.json') ||
    f === 'credentials.json' ||
    (f.endsWith('.json') && f.includes('client'))
);

if (!credFile) {
    console.error('❌ File credentials JSON tidak ditemukan!');
    console.error('   Taruh file JSON dari Google Cloud di folder:', __dirname);
    process.exit(1);
}

const cred         = JSON.parse(fs.readFileSync(path.join(__dirname, credFile)));
const installed    = cred.installed || cred.web;
const CLIENT_ID     = installed.client_id;
const CLIENT_SECRET = installed.client_secret;
console.log('✅ Credentials dimuat dari:', credFile);
// ============================================================

const REDIRECT_URI = 'http://localhost:3456';
const SCOPE        = 'https://www.googleapis.com/auth/drive';

const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?` +
    `client_id=${CLIENT_ID}&` +
    `redirect_uri=${encodeURIComponent(REDIRECT_URI)}&` +
    `response_type=code&` +
    `scope=${encodeURIComponent(SCOPE)}&` +
    `access_type=offline&` +
    `prompt=consent`;

console.log('\n🔑 Membuka browser untuk login Google...');
console.log('Kalau tidak terbuka otomatis, buka URL ini:\n');
console.log(authUrl);
console.log('');

// Buka browser otomatis
const openCmd = process.platform === 'win32' ? `start "" "${authUrl}"` :
                process.platform === 'darwin' ? `open "${authUrl}"` : `xdg-open "${authUrl}"`;
exec(openCmd, () => {});

// Server lokal untuk catch redirect
const server = http.createServer(async (req, res) => {
    const url  = new URL(req.url, REDIRECT_URI);
    const code = url.searchParams.get('code');

    if (!code) {
        res.end('❌ Tidak ada code. Coba lagi.');
        return;
    }

    res.end('<h2>✅ Berhasil! Tutup tab ini dan lihat terminal.</h2>');
    server.close();

    // Tukar code dengan tokens
    const body = new URLSearchParams({
        code,
        client_id    : CLIENT_ID,
        client_secret: CLIENT_SECRET,
        redirect_uri : REDIRECT_URI,
        grant_type   : 'authorization_code',
    }).toString();

    const result = await new Promise((resolve, reject) => {
        const req2 = https.request({
            hostname: 'oauth2.googleapis.com',
            path    : '/token',
            method  : 'POST',
            headers : { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': body.length },
        }, res2 => {
            let data = '';
            res2.on('data', c => data += c);
            res2.on('end', () => resolve(JSON.parse(data)));
        });
        req2.on('error', reject);
        req2.write(body);
        req2.end();
    });

    if (result.refresh_token) {
        console.log('\n✅ BERHASIL! Simpan 3 nilai ini di Railway:\n');
        console.log(`GOOGLE_CLIENT_ID     = ${CLIENT_ID}`);
        console.log(`GOOGLE_CLIENT_SECRET = ${CLIENT_SECRET}`);
        console.log(`GOOGLE_REFRESH_TOKEN = ${result.refresh_token}`);
        console.log('\nSetelah disimpan di Railway, restart vault dan bot.');
    } else {
        console.log('\n❌ Gagal dapat refresh token:', result);
    }
});

server.listen(3456, () => {
    console.log('⏳ Menunggu login Google di browser...');
});
