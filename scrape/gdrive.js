/**
 * gdrive.js — Upload file ke Google Drive menggunakan OAuth2 (refresh token)
 * Tidak butuh package googleapis. Cukup axios + crypto (sudah ada di bot).
 *
 * Simpan di Railway:
 *   GOOGLE_CLIENT_ID     = dari OAuth2 credentials
 *   GOOGLE_CLIENT_SECRET = dari OAuth2 credentials
 *   GOOGLE_REFRESH_TOKEN = dari script get-refresh-token.js
 */

'use strict';
const axios = require('axios');

const PARENT_FOLDER_ID = '1qhuHQ_d_R657FuOgcRlSrYjERGR0h2qs';
const TOKEN_URL        = 'https://oauth2.googleapis.com/token';
const UPLOAD_URL       = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart';
const DRIVE_API        = 'https://www.googleapis.com/drive/v3';

// Cache access token (expires in 1 hour)
let _tokenCache  = null;
let _tokenExpiry = 0;

// Cache subfolder IDs
const _subfolderCache = {};

/** Ambil access token baru dari refresh token */
async function getAccessToken() {
    if (_tokenCache && Date.now() < _tokenExpiry) return _tokenCache;

    const clientId     = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
    const refreshToken = process.env.GOOGLE_REFRESH_TOKEN;

    if (!clientId || !clientSecret || !refreshToken) {
        throw new Error('[GDrive] GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / GOOGLE_REFRESH_TOKEN belum diset di .env atau Vault.');
    }

    console.log('[GDrive] Requesting token with client_id:', clientId.slice(0, 20) + '...');
    console.log('[GDrive] refresh_token starts with:', refreshToken.slice(0, 10) + '...');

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

module.exports = { uploadToDrive };
