/**
 * gdrive.js — Upload file ke Google Drive menggunakan OAuth2 (refresh token)
 * Mendukung pembaruan refresh token langsung dari Bot WhatsApp (.refreshgdrive / .setgdrive / .cekgdrive)
 * tanpa perlu laptop atau restart bot.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const axios = require('axios');

const PARENT_FOLDER_ID = '1qhuHQ_d_R657FuOgcRlSrYjERGR0h2qs';
const TOKEN_URL        = 'https://oauth2.googleapis.com/token';
const AUTH_URL         = 'https://accounts.google.com/o/oauth2/v2/auth';
const UPLOAD_URL       = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart';
const DRIVE_API        = 'https://www.googleapis.com/drive/v3';
const DEFAULT_REDIRECT = 'http://localhost:3456';
const OAUTH_SCOPE      = 'https://www.googleapis.com/auth/drive';

const TOKEN_STORE_PATH = path.resolve(__dirname, '..', 'database', 'gdrive_token.json');
const ENV_FILE_PATH    = path.resolve(__dirname, '..', '.env');

// Cache access token (expires in 1 hour)
let _tokenCache  = null;
let _tokenExpiry = 0;

// Cache subfolder IDs
const _subfolderCache = {};

function readStoredTokenData() {
    try {
        if (!fs.existsSync(TOKEN_STORE_PATH)) return null;
        const parsed = JSON.parse(fs.readFileSync(TOKEN_STORE_PATH, 'utf8'));
        if (parsed && typeof parsed.refresh_token === 'string' && parsed.refresh_token.trim()) {
            return parsed;
        }
    } catch {}
    return null;
}

function getActiveRefreshToken() {
    const stored = readStoredTokenData();
    if (stored?.refresh_token) {
        return {
            token: stored.refresh_token.trim(),
            source: 'database/gdrive_token.json',
            updatedAt: stored.updatedAt || null
        };
    }
    const envToken = String(process.env.GOOGLE_REFRESH_TOKEN || '').trim();
    return {
        token: envToken,
        source: envToken ? '.env / Vault' : 'tidak ada',
        updatedAt: null
    };
}

function clearTokenCache() {
    _tokenCache = null;
    _tokenExpiry = 0;
    for (const k of Object.keys(_subfolderCache)) delete _subfolderCache[k];
}

function syncLocalEnvRefreshToken(newRefreshToken) {
    try {
        if (!fs.existsSync(ENV_FILE_PATH)) return false;
        const raw = fs.readFileSync(ENV_FILE_PATH, 'utf8');
        if (/^GOOGLE_REFRESH_TOKEN=/m.test(raw)) {
            const updated = raw.replace(/^GOOGLE_REFRESH_TOKEN=.*$/m, `GOOGLE_REFRESH_TOKEN=${newRefreshToken}`);
            fs.writeFileSync(ENV_FILE_PATH, updated, 'utf8');
            return true;
        }
    } catch {}
    return false;
}

function saveRefreshToken(newRefreshToken, { updatedBy = '', accessToken = null } = {}) {
    const clean = String(newRefreshToken || '').trim();
    if (!clean) throw new Error('Refresh token tidak boleh kosong.');

    fs.mkdirSync(path.dirname(TOKEN_STORE_PATH), { recursive: true });
    const payload = {
        refresh_token: clean,
        updatedAt: new Date().toISOString(),
        updatedBy: String(updatedBy || '')
    };
    const tmp = `${TOKEN_STORE_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
    fs.renameSync(tmp, TOKEN_STORE_PATH);

    // Aktifkan langsung di proses yang sedang berjalan (tanpa restart)
    process.env.GOOGLE_REFRESH_TOKEN = clean;
    syncLocalEnvRefreshToken(clean);

    clearTokenCache();
    if (accessToken) {
        _tokenCache = accessToken;
        _tokenExpiry = Date.now() + 55 * 60 * 1000;
    }
    return payload;
}

function getOAuthClientCreds() {
    const clientId     = String(process.env.GOOGLE_CLIENT_ID || '').trim();
    const clientSecret = String(process.env.GOOGLE_CLIENT_SECRET || '').trim();
    if (!clientId || !clientSecret) {
        throw new Error('GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET belum diset di .env atau Vault.');
    }
    return { clientId, clientSecret };
}

/** Buat URL login Google OAuth2 untuk mendapatkan authorization code baru */
function buildAuthUrl({ redirectUri = DEFAULT_REDIRECT } = {}) {
    const { clientId } = getOAuthClientCreds();
    const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: OAUTH_SCOPE,
        access_type: 'offline',
        prompt: 'consent'
    });
    return `${AUTH_URL}?${params.toString()}`;
}

function maskToken(token) {
    const s = String(token || '').trim();
    if (!s) return '-';
    if (s.length <= 14) return `${s.slice(0, 4)}...`;
    return `${s.slice(0, 10)}...${s.slice(-4)}`;
}

/** Ekstrak authorization code dari URL redirect (http://localhost:3456/?code=...) atau teks code langsung */
function extractAuthCode(input) {
    const raw = String(input || '').trim();
    if (!raw) return null;

    if (/accounts\.google\.com\/o\/oauth2/i.test(raw) && !/[?&]code=/i.test(raw)) {
        return null;
    }

    if (/^https?:\/\//i.test(raw)) {
        try {
            const u = new URL(raw.split(/\s+/)[0]);
            const code = u.searchParams.get('code');
            if (code) return code.trim();
        } catch {}
    }

    const qsMatch = raw.match(/(?:^|[?&])code=([^&\s]+)/i);
    if (qsMatch?.[1]) {
        try {
            return decodeURIComponent(qsMatch[1]).trim();
        } catch {
            return qsMatch[1].trim();
        }
    }

    // Jika user menempelkan code langsung (biasanya mulai dari 4/0A... atau 4%2F0A...)
    const tokenOnly = raw.split(/\s+/)[0].trim();
    if (/^https?:\/\//i.test(tokenOnly)) return null;
    if (tokenOnly.length >= 15) {
        try {
            return decodeURIComponent(tokenOnly);
        } catch {
            return tokenOnly;
        }
    }
    return null;
}

/** Deteksi apakah input user adalah refresh token (1//...) atau redirect URL / auth code (4/...) */
function classifyAuthInput(input) {
    const raw = String(input || '').trim();
    if (!raw) return { kind: 'empty', value: '' };

    // Tangani jika user menyalin baris "GOOGLE_REFRESH_TOKEN = 1//..."
    const envMatch = raw.match(/^(?:GOOGLE_REFRESH_TOKEN\s*=\s*)?["']?(1\/\/\S+?)["']?$/i);
    if (envMatch?.[1]) {
        return { kind: 'refresh_token', value: envMatch[1].trim() };
    }

    if (/^1\/\//.test(raw)) {
        return { kind: 'refresh_token', value: raw.split(/\s+/)[0].trim() };
    }

    if (/^https?:\/\//i.test(raw) || /(?:^|[?&])code=/i.test(raw) || /^4(?:\/|%2F)/i.test(raw)) {
        return { kind: 'oauth_code', value: raw };
    }

    return { kind: 'unknown', value: raw };
}

async function fetchDriveAbout(accessToken) {
    try {
        const { data } = await axios.get(`${DRIVE_API}/about`, {
            params: { fields: 'user(displayName,emailAddress),storageQuota(usage,limit)' },
            headers: { Authorization: `Bearer ${accessToken}` },
            timeout: 15000
        });
        return {
            displayName: data?.user?.displayName || '-',
            email: data?.user?.emailAddress || '-',
            usageBytes: Number(data?.storageQuota?.usage || 0),
            limitBytes: Number(data?.storageQuota?.limit || 0)
        };
    } catch {
        return { displayName: '-', email: '-', usageBytes: 0, limitBytes: 0 };
    }
}

/** Tukar authorization code dari Google OAuth menjadi refresh_token baru & simpan permanen */
async function exchangeCodeForRefreshToken(codeOrUrl, { redirectUri = DEFAULT_REDIRECT, updatedBy = '' } = {}) {
    const { clientId, clientSecret } = getOAuthClientCreds();
    const rawStr = String(codeOrUrl || '').trim();
    if (/accounts\.google\.com\/o\/oauth2/i.test(rawStr) && !/[?&]code=/i.test(rawStr)) {
        throw new Error('Itu masih link login Google, bukan link hasil redirect (http://localhost:3456/?code=...). Buka link tersebut di browser dulu, klik Izinkan, lalu salin URL setelah redirect.');
    }

    const code = extractAuthCode(rawStr);
    if (!code) {
        throw new Error('Kode otorisasi Google tidak ditemukan. Pastikan kamu menyalin seluruh URL dari address bar browser setelah klik Izinkan (http://localhost:3456/?...&code=...).');
    }

    let res;
    try {
        res = await axios.post(TOKEN_URL, new URLSearchParams({
            code,
            client_id: clientId,
            client_secret: clientSecret,
            redirect_uri: redirectUri,
            grant_type: 'authorization_code'
        }).toString(), {
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            timeout: 30000
        });
    } catch (err) {
        const detail = err?.response?.data
            ? (err.response.data.error_description || err.response.data.error || JSON.stringify(err.response.data))
            : err.message;
        const hint = /invalid_grant|bad request|malformed/i.test(String(detail))
            ? ' (Kode OAuth hanya berlaku sebentar & sekali pakai — ketik .refreshgdrive lagi untuk buat link baru.)'
            : '';
        throw new Error(`Gagal menukar kode OAuth: ${detail}${hint}`);
    }

    const refreshToken = res.data?.refresh_token;
    const accessToken  = res.data?.access_token;
    if (!refreshToken) {
        throw new Error('Google tidak mengembalikan refresh_token baru. Pastikan memakai link terbaru dari .refreshgdrive dan klik Izinkan.');
    }

    saveRefreshToken(refreshToken, { updatedBy, accessToken });
    const about = accessToken ? await fetchDriveAbout(accessToken) : { displayName: '-', email: '-', usageBytes: 0, limitBytes: 0 };
    return {
        ok: true,
        mode: 'oauth_code',
        tokenPreview: maskToken(refreshToken),
        source: 'database/gdrive_token.json',
        ...about
    };
}

/** Validasi dan simpan refresh_token manual langsung dari WhatsApp */
async function setManualRefreshToken(newRefreshToken, { updatedBy = '' } = {}) {
    const { clientId, clientSecret } = getOAuthClientCreds();
    const cleanToken = String(newRefreshToken || '').trim();
    if (!cleanToken || cleanToken.length < 20) {
        throw new Error('Format refresh token tidak valid (terlalu pendek).');
    }

    let res;
    try {
        res = await axios.post(TOKEN_URL, new URLSearchParams({
            client_id: clientId,
            client_secret: clientSecret,
            refresh_token: cleanToken,
            grant_type: 'refresh_token'
        }).toString(), {
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            timeout: 30000
        });
    } catch (err) {
        const detail = err?.response?.data
            ? (err.response.data.error_description || err.response.data.error || JSON.stringify(err.response.data))
            : err.message;
        throw new Error(`Refresh token ditolak Google (token lama tetap dipertahankan): ${detail}`);
    }

    const accessToken = res.data?.access_token;
    if (!accessToken) {
        throw new Error('Google tidak mengembalikan access_token untuk refresh token ini.');
    }

    saveRefreshToken(cleanToken, { updatedBy, accessToken });
    const about = await fetchDriveAbout(accessToken);
    return {
        ok: true,
        mode: 'refresh_token',
        tokenPreview: maskToken(cleanToken),
        source: 'database/gdrive_token.json',
        ...about
    };
}

/** Auto-deteksi input: terima baik refresh token (1//...) maupun redirect URL / auth code (http://localhost:3456/?code=... / 4/...) */
async function applyGdriveAuthInput(input, { redirectUri = DEFAULT_REDIRECT, updatedBy = '', preferMode = 'auto' } = {}) {
    const classified = classifyAuthInput(input);
    if (classified.kind === 'empty') {
        throw new Error('Input kosong. Kirim refresh token (1//...) atau URL redirect dari Google (http://localhost:3456/?...&code=...).');
    }
    if (classified.kind === 'refresh_token') {
        return setManualRefreshToken(classified.value, { updatedBy });
    }
    if (classified.kind === 'oauth_code') {
        return exchangeCodeForRefreshToken(classified.value, { redirectUri, updatedBy });
    }
    if (preferMode === 'refresh_token') {
        return setManualRefreshToken(classified.value, { updatedBy });
    }
    if (preferMode === 'oauth_code') {
        return exchangeCodeForRefreshToken(classified.value, { redirectUri, updatedBy });
    }
    throw new Error('Format tidak dikenali. Gunakan refresh token yang diawali 1//... atau URL redirect http://localhost:3456/?...&code=... dari .refreshgdrive.');
}

/** Cek apakah token Google Drive yang sedang aktif valid atau expired */
async function checkGdriveStatus() {
    const active = getActiveRefreshToken();
    try {
        clearTokenCache();
        const accessToken = await getAccessToken();
        const about = await fetchDriveAbout(accessToken);
        return {
            ok: true,
            source: active.source,
            updatedAt: active.updatedAt,
            tokenPreview: maskToken(active.token),
            ...about
        };
    } catch (err) {
        return {
            ok: false,
            source: active.source,
            updatedAt: active.updatedAt,
            tokenPreview: maskToken(active.token),
            error: err?.message || String(err)
        };
    }
}

/** Ambil access token baru dari refresh token */
async function getAccessToken() {
    if (_tokenCache && Date.now() < _tokenExpiry) return _tokenCache;

    const { clientId, clientSecret } = getOAuthClientCreds();
    const { token: refreshToken } = getActiveRefreshToken();

    if (!refreshToken) {
        throw new Error('[GDrive] GOOGLE_REFRESH_TOKEN belum diset. Jalankan .refreshgdrive atau .setgdrive.');
    }

    let res;
    try {
        res = await axios.post(TOKEN_URL, new URLSearchParams({
            client_id    : clientId,
            client_secret: clientSecret,
            refresh_token: refreshToken,
            grant_type   : 'refresh_token',
        }).toString(), {
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            timeout: 30000,
        });
    } catch (err) {
        const detail = err?.response?.data ? JSON.stringify(err.response.data) : err.message;
        console.error('[GDrive] Token error detail:', detail);
        throw new Error(`Token refresh gagal: ${detail}`);
    }

    _tokenCache  = res.data.access_token;
    _tokenExpiry = Date.now() + 55 * 60 * 1000; // 55 menit
    return _tokenCache;
}

/**
 * Cari subfolder berdasarkan nama. Fallback ke parent kalau tidak ada.
 */
async function getSubfolderId(name) {
    if (_subfolderCache[name]) return _subfolderCache[name];

    const token = await getAccessToken();
    const q     = `'${PARENT_FOLDER_ID}' in parents and name = '${name}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
    const res   = await axios.get(`${DRIVE_API}/files`, {
        params : { q, fields: 'files(id,name)', pageSize: 1 },
        timeout: 30000,
        headers: { Authorization: `Bearer ${token}` },
    });

    const found = res.data.files?.[0];
    const id    = found ? found.id : PARENT_FOLDER_ID;
    _subfolderCache[name] = id;
    console.log(`[GDrive] Subfolder "${name}" → ${id}${found ? '' : ' (fallback ke parent)'}`);
    return id;
}

/**
 * Upload file ke Google Drive (otomatis ke subfolder Foto/Video)
 * @param {Buffer} buffer
 * @param {string} filename
 * @param {string} mimeType
 * @returns {{ id, name, webViewLink, folder }}
 */
async function uploadToDrive(buffer, filename, mimeType) {
    const token      = await getAccessToken();
    const isImage    = mimeType.startsWith('image/');
    const folderName = isImage ? 'Foto' : 'Video';
    const folderId   = await getSubfolderId(folderName);

    const meta     = JSON.stringify({ name: filename, parents: [folderId] });
    const boundary = '-------FurinaDriveBoundary';
    const CRLF     = '\r\n';

    const body = Buffer.concat([
        Buffer.from(
            `--${boundary}${CRLF}` +
            `Content-Type: application/json; charset=UTF-8${CRLF}${CRLF}` +
            `${meta}${CRLF}` +
            `--${boundary}${CRLF}` +
            `Content-Type: ${mimeType}${CRLF}${CRLF}`
        ),
        buffer,
        Buffer.from(`${CRLF}--${boundary}--`),
    ]);

    const uploadRes = await axios.post(
        `${UPLOAD_URL}&fields=id,name,webViewLink`,
        body,
        {
            headers: {
                Authorization   : `Bearer ${token}`,
                'Content-Type'  : `multipart/related; boundary="${boundary}"`,
                'Content-Length': body.length,
            },
            maxContentLength: Infinity,
            maxBodyLength   : Infinity,
            timeout         : 300000,
        }
    );

    return { ...uploadRes.data, folder: folderName };
}

module.exports = {
    uploadToDrive,
    getAccessToken,
    buildAuthUrl,
    extractAuthCode,
    classifyAuthInput,
    exchangeCodeForRefreshToken,
    setManualRefreshToken,
    applyGdriveAuthInput,
    checkGdriveStatus
};
