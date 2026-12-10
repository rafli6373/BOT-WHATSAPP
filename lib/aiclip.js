'use strict';

/**
 * lib/aiclip.js — AI Video Clipper 100% Gratis & Ringan (Node.js + FFmpeg + Gemini + YouTube Heatmap)
 *
 * Fitur:
 * - Multi-platform downloader (memakai downloader bawaan bot: YouTube, TikTok, Instagram, Facebook, AIO) + Reply Video WA
 * - Deteksi momen terbaik:
 *     1) YouTube: Most Replayed (Heatmap) + Transcript/Subtitle bawaan YouTube + Analisis Gemini AI
 *     2) TikTok / IG / FB / Video WA: Analisis Audio Gemini AI + Auto-Subtitle (fallback ke puncak energi audio FFmpeg)
 *     3) Manual timestamp (misal: 00:30-01:00 atau 00:15-00:40,01:20-01:50)
 * - Ukuran output: 9:16 (720x1280) & 1:1 (720x720), mode crop (penuh) atau blur (video utuh + latar blur)
 * - Auto-subtitle bergaya TikTok/Reels (.ass) dengan fallback aman jika libass/font tidak tersedia
 * - Manajemen penyimpanan sementara di temp/aiclip/ + pembersihan otomatis (anti penuh disk Pterodactyl)
 */

const fs = require('fs');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const axios = require('axios');
const { spawn } = require('child_process');

const { getYtmp4Providers, extractVideoId, normalizeYoutubeUrl } = require('../fitur/youtubedl');
const yts = require('yt-search');
const { tiktok } = require('../scrape/tiktok');
const { tiktokDl } = require('../scrape/scraper1');
const { instagram } = require('../scrape/instagramdl');
const { fbdl } = require('../scrape/fbdl');
const { threads } = require('../scrape/threads');
const { pinterest: pinterestDl } = require('../scrape/pinterestdl');
const SnapAny = require('../scrape/SnapAny');
const { getGeminiApiKeys } = require('../scrape/geminiAI');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';
const TEMP_ROOT = path.resolve(__dirname, '..', 'temp', 'aiclip');
const MAX_DOWNLOAD_BYTES = 150 * 1024 * 1024; // 150 MB safety cap for Pterodactyl RAM/disk
const MAX_CLIPS = 8;

function resolveFfmpegPath() {
    try {
        const p = require('ffmpeg-static');
        if (p && fs.existsSync(p)) return p;
    } catch {}
    try {
        const p = require('@ffmpeg-installer/ffmpeg')?.path;
        if (p && fs.existsSync(p)) return p;
    } catch {}
    return 'ffmpeg';
}

const FFMPEG_BIN = resolveFfmpegPath();

// ============================================================================
// 1. TEMP STORAGE & AUTO-CLEANUP
// ============================================================================

function createJobDir() {
    fs.mkdirSync(TEMP_ROOT, { recursive: true });
    sweepStaleJobs();
    const id = `job_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const dir = path.join(TEMP_ROOT, id);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
}

function cleanupJobDir(jobDir) {
    if (!jobDir) return;
    try {
        if (fs.existsSync(jobDir)) {
            fs.rmSync(jobDir, { recursive: true, force: true });
        }
    } catch (e) {
        console.warn('[AICLIP] Gagal hapus folder temp:', e?.message || e);
    }
}

function sweepStaleJobs(maxAgeMs = 30 * 60 * 1000) {
    try {
        if (!fs.existsSync(TEMP_ROOT)) return;
        const now = Date.now();
        for (const entry of fs.readdirSync(TEMP_ROOT)) {
            if (!entry.startsWith('job_')) continue;
            const full = path.join(TEMP_ROOT, entry);
            try {
                const st = fs.statSync(full);
                if (now - st.mtimeMs > maxAgeMs) {
                    fs.rmSync(full, { recursive: true, force: true });
                }
            } catch {}
        }
    } catch {}
}

// ============================================================================
// 2. ARGUMENT PARSER & TIME UTILS
// ============================================================================

function parseTimestamp(str) {
    const clean = String(str || '').trim();
    if (!clean) return null;
    if (/^\d+(?:\.\d+)?$/.test(clean)) return parseFloat(clean);
    const parts = clean.split(':').map(p => Number(p));
    if (parts.some(n => !Number.isFinite(n) || n < 0)) return null;
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return null;
}

function formatTime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const secs = s % 60;
    const pad = n => String(n).padStart(2, '0');
    return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

function formatAssTime(sec) {
    const clamped = Math.max(0, Number(sec) || 0);
    const hrs = Math.floor(clamped / 3600);
    const mins = Math.floor((clamped % 3600) / 60);
    const secs = Math.floor(clamped % 60);
    const cs = Math.floor((clamped - Math.floor(clamped)) * 100);
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

/**
 * Parse teks argumen .aiclip dengan urutan bebas.
 * Contoh:
 *   "9:16 https://youtu.be/xxx"
 *   "1:1 blur 3 https://vt.tiktok.com/xxx"
 *   "9:16 nosub 00:30-01:00,01:20-01:50 https://youtu.be/xxx"
 *   "1:1 blur" (untuk reply video WA)
 */
function parseAiclipArgs(rawText) {
    const text = String(rawText || '').trim();
    let ratio = '9:16';
    let fitMode = 'crop'; // 'crop' | 'blur'
    let withSubtitles = true;
    let explicitSub = false;
    let memeMode = false;
    let sendSeparate = false; // default: false -> kirim carousel geser kanan-kiri
    let clipCount = null; // null = auto
    let url = null;
    const manualRanges = [];

    const tokens = text ? text.split(/\s+/) : [];
    for (const tok of tokens) {
        const lower = tok.toLowerCase();

        if (/^https?:\/\//i.test(tok)) {
            url = tok.replace(/[),.;]+$/, '');
            continue;
        }
        if (lower === '9:16' || lower === '9x16' || lower === 'vertical' || lower === 'vertikal' || lower === 'shorts' || lower === 'reels') {
            ratio = '9:16';
            continue;
        }
        if (lower === '1:1' || lower === '1x1' || lower === 'square' || lower === 'kotak') {
            ratio = '1:1';
            continue;
        }
        if (lower === 'blur' || lower === 'fit' || lower === 'pad' || lower === 'full') {
            fitMode = 'blur';
            continue;
        }
        if (lower === 'crop' || lower === 'fill') {
            fitMode = 'crop';
            continue;
        }
        if (lower === 'nosub' || lower === 'tanpasub' || lower === 'no-sub') {
            withSubtitles = false;
            explicitSub = true;
            continue;
        }
        if (lower === 'sub' || lower === 'subtitle') {
            withSubtitles = true;
            explicitSub = true;
            continue;
        }
        if (lower === 'meme' || lower === 'mentahan' || lower === 'scene' || lower === 'kompilasi') {
            memeMode = true;
            continue;
        }
        if (lower === 'satuan' || lower === 'pisah' || lower === 'normal') {
            sendSeparate = true;
            continue;
        }

        // Manual timestamp ranges: 00:30-01:00 or 10-40 or 00:10-00:30,01:00-01:30
        if (/^\d{1,2}(?::\d{2}){0,2}-\d{1,2}(?::\d{2}){0,2}(?:,\d{1,2}(?::\d{2}){0,2}-\d{1,2}(?::\d{2}){0,2})*$/.test(tok)) {
            for (const part of tok.split(',')) {
                const [a, b] = part.split('-');
                const start = parseTimestamp(a);
                const end = parseTimestamp(b);
                if (start !== null && end !== null && end > start + 1) {
                    manualRanges.push({
                        start,
                        end,
                        title: `Klip Manual ${formatTime(start)} - ${formatTime(end)}`,
                        reason: 'Potongan manual sesuai timestamp',
                        score: 100
                    });
                }
            }
            continue;
        }

        // Clip count (1..8), e.g., "3" or "5clip" or "6klip"
        const countMatch = lower.match(/^([1-8])(?:x|clip|clips|klip)?$/);
        if (countMatch) {
            clipCount = Number(countMatch[1]);
            continue;
        }
    }

    return {
        ratio,
        fitMode,
        withSubtitles,
        explicitSub,
        memeMode,
        sendSeparate,
        clipCount,
        url,
        manualRanges: manualRanges.slice(0, MAX_CLIPS)
    };
}

function detectPlatform(url) {
    const raw = String(url || '').toLowerCase();
    if (/(youtube\.com|youtu\.be)/i.test(raw)) return 'youtube';
    if (/tiktok\.com/i.test(raw)) return 'tiktok';
    if (/instagram\.com/i.test(raw)) return 'instagram';
    if (/(facebook\.com|fb\.watch|fb\.com)/i.test(raw)) return 'facebook';
    if (/(threads\.net|threads\.com)/i.test(raw)) return 'threads';
    if (/(pinterest\.com|pin\.it)/i.test(raw)) return 'pinterest';
    if (/(twitter\.com|x\.com)/i.test(raw)) return 'twitter';
    return 'other';
}

// ============================================================================
// 3. FFMPEG RUNNER & PROBE
// ============================================================================

function runFfmpeg(args, { cwd = undefined, timeoutMs = 180000 } = {}) {
    return new Promise((resolve, reject) => {
        const proc = spawn(FFMPEG_BIN, args, {
            cwd,
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true
        });
        let stderr = '';
        let timedOut = false;

        const timer = setTimeout(() => {
            timedOut = true;
            try { proc.kill('SIGKILL'); } catch {}
        }, timeoutMs);

        proc.stderr.on('data', chunk => {
            stderr += chunk.toString('utf8');
            if (stderr.length > 64000) stderr = stderr.slice(-48000);
        });

        proc.on('error', err => {
            clearTimeout(timer);
            reject(err);
        });

        proc.on('close', (code, signal) => {
            clearTimeout(timer);
            if (timedOut) return reject(new Error('Proses FFmpeg timeout.'));
            if (code !== 0) {
                return reject(new Error(stderr.slice(-400) || `FFmpeg keluar dengan kode ${code}${signal ? ` (signal: ${signal})` : ''}`));
            }
            resolve(stderr);
        });
    });
}

/** Probe durasi, resolusi, dan keberadaan audio tanpa perlu binary ffprobe */
function probeVideo(filePath) {
    return new Promise((resolve) => {
        const proc = spawn(FFMPEG_BIN, ['-hide_banner', '-i', filePath], {
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true
        });
        let stderr = '';
        const timer = setTimeout(() => {
            try { proc.kill('SIGKILL'); } catch {}
        }, 15000);

        proc.stderr.on('data', d => { stderr += d.toString('utf8'); });
        proc.on('close', () => {
            clearTimeout(timer);
            let duration = 0;
            const durMatch = stderr.match(/Duration:\s*(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/);
            if (durMatch) {
                duration = Number(durMatch[1]) * 3600 + Number(durMatch[2]) * 60 + parseFloat(durMatch[3]);
            }
            let width = 0;
            let height = 0;
            const vidLine = stderr.split(/\r?\n/).find(l => l.includes('Video:'));
            if (vidLine) {
                const dimMatch = vidLine.match(/,\s*(\d{2,5})x(\d{2,5})(?:[\s,\[])/);
                if (dimMatch) {
                    width = Number(dimMatch[1]);
                    height = Number(dimMatch[2]);
                }
            }
            const hasAudio = /Stream #\d+:\d+[^\n]*Audio:/i.test(stderr);
            resolve({ duration, width, height, hasAudio });
        });
        proc.on('error', () => {
            clearTimeout(timer);
            resolve({ duration: 0, width: 0, height: 0, hasAudio: true });
        });
    });
}

// ============================================================================
// 4. MULTI-PLATFORM DOWNLOADER (MEMAKAI DOWNLOADER BAWAAN BOT)
// ============================================================================

async function downloadStreamToFile(fileUrl, outPath, { headers = {}, maxBytes = MAX_DOWNLOAD_BYTES, timeoutMs = 150000 } = {}) {
    const res = await axios({
        method: 'GET',
        url: fileUrl,
        responseType: 'stream',
        timeout: timeoutMs,
        maxRedirects: 8,
        headers: {
            'User-Agent': UA,
            ...headers
        }
    });

    const contentLength = Number(res.headers['content-length'] || 0);
    if (contentLength > maxBytes) {
        res.data.destroy();
        throw new Error(`Ukuran video terlalu besar (${(contentLength / 1048576).toFixed(1)} MB). Maksimal ${(maxBytes / 1048576).toFixed(0)} MB agar server tetap stabil.`);
    }

    let total = 0;
    const writer = fs.createWriteStream(outPath);

    return new Promise((resolve, reject) => {
        let settled = false;
        const fail = (err) => {
            if (settled) return;
            settled = true;
            try { res.data.destroy(); } catch {}
            try { writer.destroy(); } catch {}
            try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch {}
            reject(err);
        };

        res.data.on('data', chunk => {
            total += chunk.length;
            if (total > maxBytes) {
                fail(new Error(`Ukuran video melewati batas ${(maxBytes / 1048576).toFixed(0)} MB.`));
            }
        });
        res.data.on('error', fail);
        writer.on('error', fail);
        writer.on('finish', () => {
            if (settled) return;
            settled = true;
            if (total < 5000) {
                try { fs.unlinkSync(outPath); } catch {}
                return reject(new Error('File video hasil unduhan kosong atau tidak valid.'));
            }
            resolve(outPath);
        });

        res.data.pipe(writer);
    });
}

async function resolveViaAio(targetUrl) {
    const res = await axios.post(
        'https://auto-download-all-in-one.p.rapidapi.com/v1/social/autolink',
        { url: targetUrl },
        {
            headers: {
                accept: 'application/json',
                'content-type': 'application/json',
                'user-agent': UA,
                'x-rapidapi-host': 'auto-download-all-in-one.p.rapidapi.com',
                'x-rapidapi-key': '1dda0d29d3mshc5f2aacec619c44p16f219jsn99a62a516f98'
            },
            timeout: 25000
        }
    );
    const json = res.data || {};
    const medias = json?.medias || json?.data?.medias || json?.result?.links || [];
    const videos = (Array.isArray(medias) ? medias : []).filter(v =>
        String(v.type || v.mime || v.extension || '').toLowerCase().includes('video') ||
        String(v.extension || '').toLowerCase() === 'mp4'
    );
    if (!videos.length) throw new Error('AIO tidak menemukan stream video pada link ini.');
    const best = videos.sort((a, b) => (b.resolution || b.quality || '').localeCompare(a.resolution || a.quality || ''))[0];
    return {
        videoUrl: best.url || best.link,
        title: json.title || 'Social Video',
        platform: json.source || json.platform || 'social'
    };
}

async function resolveViaSnapAny(targetUrl) {
    const json = await SnapAny.download(targetUrl, 'id');
    const medias = Array.isArray(json?.medias) ? json.medias : [];
    const videos = medias.filter(m =>
        String(m.media_type || m.type || '').toLowerCase().includes('video') &&
        (m.resource_url || m.url)
    );
    if (!videos.length) throw new Error('SnapAny tidak menemukan stream video.');
    const best = videos[0];
    return {
        videoUrl: best.resource_url || best.url,
        title: (json?.text || json?.title || 'Social Video').slice(0, 100),
        platform: json?.platform || 'social'
    };
}

async function resolveUniversalFallback(targetUrl) {
    let lastErr = null;
    try {
        return await resolveViaSnapAny(targetUrl);
    } catch (e) {
        lastErr = e;
    }
    try {
        return await resolveViaAio(targetUrl);
    } catch (e) {
        lastErr = e;
    }
    throw lastErr || new Error('Downloader All-In-One tidak menemukan video dari link tersebut.');
}

async function downloadSourceFromUrl(url, jobDir) {
    const platform = detectPlatform(url);
    const outPath = path.join(jobDir, 'source.mp4');

    // --- YOUTUBE ---
    if (platform === 'youtube') {
        const providers = getYtmp4Providers(url, '720');
        let lastErr = null;
        for (const prov of providers) {
            const tmpVid = path.join(jobDir, 'yt_vid.mp4');
            const tmpAud = path.join(jobDir, 'yt_aud.m4a');
            try {
                const candidate = await prov.fetch();
                if (!candidate?.downloadUrl) throw new Error(`Provider ${prov.name} tidak mengembalikan link video.`);
                for (const f of [tmpVid, tmpAud, outPath]) {
                    try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch {}
                }

                if (candidate.audioUrl) {
                    await Promise.all([
                        downloadStreamToFile(candidate.downloadUrl, tmpVid),
                        downloadStreamToFile(candidate.audioUrl, tmpAud)
                    ]);
                    const audioCodecArgs = candidate.audioIsM4a ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '128k'];
                    await runFfmpeg([
                        '-y', '-hide_banner', '-loglevel', 'error',
                        '-i', tmpVid, '-i', tmpAud,
                        '-c:v', 'copy', ...audioCodecArgs,
                        '-movflags', '+faststart', '-shortest',
                        outPath
                    ]);
                    try { fs.unlinkSync(tmpVid); } catch {}
                    try { fs.unlinkSync(tmpAud); } catch {}
                } else {
                    await downloadStreamToFile(candidate.downloadUrl, outPath);
                }

                return {
                    filePath: outPath,
                    platform: 'youtube',
                    title: candidate.title || 'YouTube Video',
                    sourceUrl: normalizeYoutubeUrl(url)
                };
            } catch (err) {
                lastErr = err;
                console.warn(`[AICLIP][YT] Provider ${prov.name} gagal:`, err?.message || err);
            }
        }
        try {
            const uni = await resolveUniversalFallback(url);
            await downloadStreamToFile(uni.videoUrl, outPath);
            return { filePath: outPath, platform: 'youtube', title: uni.title || 'YouTube Video', sourceUrl: normalizeYoutubeUrl(url) };
        } catch {}
        throw new Error(`Gagal mengunduh video YouTube: ${lastErr?.message || 'semua server gagal'}`);
    }

    // --- TIKTOK (100% PRIORITAS TANPA WATERMARK!) ---
    if (platform === 'tiktok') {
        const isWatermarkedUrl = (u) => /\/logo\/|wmplay|watermark/i.test(String(u || ''));

        // Prioritas 1: TikWM via scrape/scraper1.js (nowatermark_hd -> nowatermark, bebas watermark 100%)
        try {
            const wmRes = await tiktokDl(url);
            const items = Array.isArray(wmRes?.data) ? wmRes.data : [];
            const hdItem = items.find(x => x.type === 'nowatermark_hd' && x.url);
            const noWmItem = items.find(x => x.type === 'nowatermark' && x.url);
            const cleanUrls = [hdItem?.url, noWmItem?.url].filter(Boolean);

            if (items.length > 0 && items.every(x => x.type === 'photo')) {
                throw new Error('Link TikTok ini bukan video (slide foto).');
            }

            for (const cleanUrl of cleanUrls) {
                try {
                    await downloadStreamToFile(cleanUrl, outPath, {
                        headers: { Referer: 'https://www.tikwm.com/' }
                    });
                    return {
                        filePath: outPath,
                        platform: 'tiktok',
                        title: (wmRes.title || 'TikTok Video').slice(0, 100),
                        sourceUrl: url
                    };
                } catch {}
            }
        } catch (wmErr) {
            if (/slide foto/i.test(String(wmErr?.message || ''))) throw wmErr;
            console.warn('[AICLIP][TT] TikWM no-watermark gagal, lanjut ke scrape/tiktok.js:', wmErr?.message || wmErr);
        }

        // Prioritas 2: scrape/tiktok.js (wajib ambil playAddr / non-/logo/ lebih dulu!)
        try {
            const tt = await tiktok(url);
            if (!tt?.isVideo || !Array.isArray(tt.download) || tt.download.length === 0) {
                throw new Error('Link TikTok ini bukan video (mungkin slide foto).');
            }
            const noWmLinks = tt.download.filter(u => !isWatermarkedUrl(u));
            const orderedLinks = noWmLinks.length > 0 ? noWmLinks : tt.download;
            let dlErr = null;
            for (const link of orderedLinks) {
                try {
                    await downloadStreamToFile(link, outPath, {
                        headers: {
                            Referer: 'https://www.tiktok.com/',
                            ...(tt.cookies ? { Cookie: tt.cookies } : {})
                        }
                    });
                    return {
                        filePath: outPath,
                        platform: 'tiktok',
                        title: (tt.title || 'TikTok Video').slice(0, 100),
                        sourceUrl: url
                    };
                } catch (e) {
                    dlErr = e;
                }
            }
            throw dlErr || new Error('Gagal mengunduh stream TikTok tanpa watermark.');
        } catch (err) {
            console.warn('[AICLIP][TT] Scraper utama gagal, mencoba fallback AIO:', err?.message || err);
            const uni = await resolveUniversalFallback(url);
            await downloadStreamToFile(uni.videoUrl, outPath);
            return { filePath: outPath, platform: 'tiktok', title: uni.title, sourceUrl: url };
        }
    }

    // --- INSTAGRAM ---
    if (platform === 'instagram') {
        try {
            const ig = await instagram.download(url);
            const resData = ig?.result;
            const vidUrl = resData?.downloadUrls?.videos?.[0]?.url || resData?.media?.videoUrl;
            if (!vidUrl) throw new Error(ig?.error || 'Video Instagram tidak ditemukan (mungkin foto/private).');
            await downloadStreamToFile(vidUrl, outPath, {
                headers: { Referer: 'https://www.instagram.com/' }
            });
            return {
                filePath: outPath,
                platform: 'instagram',
                title: (resData?.metadata?.caption || 'Instagram Reel').slice(0, 100),
                sourceUrl: url
            };
        } catch (err) {
            console.warn('[AICLIP][IG] Scraper utama gagal, mencoba fallback AIO:', err?.message || err);
            const uni = await resolveUniversalFallback(url);
            await downloadStreamToFile(uni.videoUrl, outPath);
            return { filePath: outPath, platform: 'instagram', title: uni.title, sourceUrl: url };
        }
    }

    // --- FACEBOOK ---
    if (platform === 'facebook') {
        try {
            const fb = await fbdl(url);
            const vidUrl = fb?.links?.hd || fb?.links?.sd;
            if (!vidUrl) throw new Error('Video Facebook tidak ditemukan.');
            await downloadStreamToFile(vidUrl, outPath);
            return {
                filePath: outPath,
                platform: 'facebook',
                title: fb?.meta?.title || 'Facebook Video',
                sourceUrl: url
            };
        } catch (err) {
            console.warn('[AICLIP][FB] Scraper utama gagal, mencoba fallback AIO:', err?.message || err);
            const uni = await resolveUniversalFallback(url);
            await downloadStreamToFile(uni.videoUrl, outPath);
            return { filePath: outPath, platform: 'facebook', title: uni.title, sourceUrl: url };
        }
    }

    // --- THREADS ---
    if (platform === 'threads') {
        try {
            const th = await threads.get(url);
            const post = th?.success ? th.result?.post : null;
            const vid = post?.media?.find(m => m.type === 'video' && m.url);
            if (!vid?.url) throw new Error('Video Threads tidak ditemukan.');
            await downloadStreamToFile(vid.url, outPath);
            return {
                filePath: outPath,
                platform: 'threads',
                title: (post?.text || 'Threads Video').slice(0, 100),
                sourceUrl: url
            };
        } catch (err) {
            console.warn('[AICLIP][THREADS] Scraper utama gagal, mencoba fallback AIO:', err?.message || err);
            const uni = await resolveUniversalFallback(url);
            await downloadStreamToFile(uni.videoUrl, outPath);
            return { filePath: outPath, platform: 'threads', title: uni.title, sourceUrl: url };
        }
    }

    // --- PINTEREST VIDEO ---
    if (platform === 'pinterest') {
        try {
            const pin = await pinterestDl(url);
            const vidUrl = pin?.content?.videos?.[0]?.url;
            if (!vidUrl) throw new Error('Video Pinterest tidak ditemukan (mungkin gambar).');
            await downloadStreamToFile(vidUrl, outPath);
            return {
                filePath: outPath,
                platform: 'pinterest',
                title: (pin?.post?.title || 'Pinterest Video').slice(0, 100),
                sourceUrl: url
            };
        } catch (err) {
            console.warn('[AICLIP][PIN] Scraper utama gagal, mencoba fallback AIO:', err?.message || err);
            const uni = await resolveUniversalFallback(url);
            await downloadStreamToFile(uni.videoUrl, outPath);
            return { filePath: outPath, platform: 'pinterest', title: uni.title, sourceUrl: url };
        }
    }

    // --- ALL OTHER PLATFORMS (TWITTER/X, CAPCUT, SNACKVIDEO, BILI, DLL — ALL-IN-ONE) ---
    const uni = await resolveUniversalFallback(url);
    await downloadStreamToFile(uni.videoUrl, outPath);
    return {
        filePath: outPath,
        platform: uni.platform || platform,
        title: uni.title || 'Social Video',
        sourceUrl: url
    };
}

// ============================================================================
// 5. YOUTUBE HEATMAP (MOST REPLAYED) + AUTO-SUBTITLE SCRAPER (100% GRATIS)
// ============================================================================

function decodeXmlEntities(str) {
    return String(str || '')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
        .replace(/\s+/g, ' ')
        .trim();
}

/** Scrape data durasi, Most Replayed (Heatmap baru & lama), Chapters, & Caption Tracks langsung dari YouTube (tanpa download video!) */
async function fetchYoutubeIntel(url) {
    const videoId = extractVideoId(url);
    if (!videoId) return { durationSec: 0, heatmap: [], captions: [], chapters: [], title: '' };

    try {
        const { data: html } = await axios.get(`https://www.youtube.com/watch?v=${videoId}`, {
            headers: {
                'User-Agent': UA,
                'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
                Cookie: 'CONSENT=YES+cb.20210328-17-p0.en+FX+417'
            },
            timeout: 15000
        });

        // 0. Duration in seconds
        const lenMatch = html.match(/"lengthSeconds"\s*:\s*"(\d+)"/);
        const durationSec = lenMatch ? Number(lenMatch[1]) : 0;

        // 1. Extract Heatmap (Most Replayed) — dukung format BARU (MARKER_TYPE_HEATMAP) & LAMA (heatMarkerRenderer)
        const heatmap = [];
        const newHeatBlock = html.match(/"markerType"\s*:\s*"MARKER_TYPE_HEATMAP"\s*,\s*"markers"\s*:\s*(\[[\s\S]*?\])/);
        if (newHeatBlock?.[1]) {
            try {
                const arr = JSON.parse(newHeatBlock[1]);
                if (Array.isArray(arr)) {
                    for (const item of arr) {
                        const startSec = Number(item.startMillis) / 1000;
                        const durSec = Number(item.durationMillis || 10000) / 1000;
                        const score = Number(item.intensityScoreNormalized || 0);
                        if (Number.isFinite(startSec) && Number.isFinite(score)) {
                            heatmap.push({ startSec, durSec, score });
                        }
                    }
                }
            } catch {}
        }
        if (heatmap.length === 0) {
            const heatRegex = /"heatMarkerRenderer"\s*:\s*\{[^}]*?"timeRangeStartMillis"\s*:\s*"?(\d+)"?[^}]*?"markerDurationMillis"\s*:\s*"?(\d+)"?[^}]*?"heatMarkerIntensityScoreNormalized"\s*:\s*([0-9.]+)/g;
            let hm;
            while ((hm = heatRegex.exec(html)) !== null) {
                heatmap.push({
                    startSec: Number(hm[1]) / 1000,
                    durSec: Number(hm[2]) / 1000,
                    score: parseFloat(hm[3])
                });
            }
        }

        // 2. Extract Chapters (jika podcast punya chapter timestamp)
        const chapters = [];
        const chapRegex = /"chapterRenderer"\s*:\s*\{"title"\s*:\s*\{"simpleText"\s*:\s*"([^"]+)"\}[^}]*?"timeRangeStartMillis"\s*:\s*"?(\d+)"?/g;
        let cm;
        while ((cm = chapRegex.exec(html)) !== null) {
            chapters.push({
                title: decodeXmlEntities(cm[1]),
                startSec: Number(cm[2]) / 1000
            });
        }

        // 3. Extract Caption Tracks (TimedText — gratis tanpa API key!)
        let captions = [];
        const capMatch = html.match(/"captionTracks"\s*:\s*(\[[\s\S]*?\])\s*,\s*"audioTracks"/);
        if (capMatch?.[1]) {
            try {
                const tracks = JSON.parse(capMatch[1]);
                if (Array.isArray(tracks) && tracks.length > 0) {
                    const preferred =
                        tracks.find(t => t.languageCode === 'id' && t.kind !== 'asr') ||
                        tracks.find(t => t.languageCode === 'id') ||
                        tracks.find(t => /^en/i.test(t.languageCode) && t.kind !== 'asr') ||
                        tracks.find(t => /^en/i.test(t.languageCode)) ||
                        tracks[0];

                    if (preferred?.baseUrl) {
                        captions = await fetchYoutubeCaptionTrack(preferred.baseUrl);
                    }
                }
            } catch {}
        }

        const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
        let title = titleMatch ? decodeXmlEntities(titleMatch[1].replace(/\s*-\s*YouTube\s*$/i, '')) : '';
        let finalDur = durationSec;

        // Fallback durasi & judul lewat yt-search (sangat penting di IP VPS/AWS yang sering kena halaman consent YouTube!)
        if (!finalDur || !title) {
            try {
                const info = await yts({ videoId });
                if (!finalDur && info?.seconds) finalDur = Number(info.seconds);
                if (!title && info?.title) title = String(info.title);
            } catch {}
        }

        return { durationSec: finalDur, heatmap, captions, chapters, title };
    } catch (err) {
        console.warn('[AICLIP][YT Intel] Gagal ambil HTML YouTube, fallback yt-search:', err?.message || err);
        let fallbackDur = 0;
        let fallbackTitle = '';
        try {
            const info = await yts({ videoId });
            fallbackDur = Number(info?.seconds || 0);
            fallbackTitle = String(info?.title || '');
        } catch {}
        return { durationSec: fallbackDur, heatmap: [], captions: [], chapters: [], title: fallbackTitle };
    }
}

/** Cek cepat (1 KB stream) apakah URL stream bisa diakses (tidak 403) dan mendukung HTTP 206 Range Seek */
async function probeRemoteStreamAccess(streamUrl, userAgent = UA) {
    const res = await axios({
        method: 'GET',
        url: streamUrl,
        headers: { Range: 'bytes=0-1023', 'User-Agent': userAgent },
        responseType: 'stream',
        timeout: 12000,
        validateStatus: () => true
    });
    try { res.data.destroy(); } catch {}
    if (res.status !== 200 && res.status !== 206) {
        throw new Error(`HTTP ${res.status}`);
    }
    return {
        status: res.status,
        supportsRange: res.status === 206 || String(res.headers['accept-ranges'] || '').toLowerCase().includes('bytes')
    };
}

/**
 * Daftar provider stream YouTube untuk podcast panjang (4 menit - 3 jam, TANPA download utuh!).
 * Urutan:
 *  1) Clipto 720p (jika IP mendukung HTTP 206 langsung tanpa 403 -> seek per segmen super cepat)
 *  2) ytdownloader.tech 360p (proxied CDN anti-403 di AWS/Pterodactyl -> ekstraksi semua klip dalam 1-pass streaming!)
 *  3) faa 360p (proxied fallback -> ekstraksi semua klip dalam 1-pass streaming!)
 */
function getLongYoutubeStreamProviders(url, durationSec = 0) {
    const watchUrl = normalizeYoutubeUrl(url);
    const p720 = getYtmp4Providers(watchUrl, '720');
    // Untuk podcast > 90 menit gunakan 240p agar hemat disk/waktu di VPS; <= 90 menit pakai 360p
    const proxyQuality = durationSec > 5400 ? '240' : '360';
    const pProxy = getYtmp4Providers(watchUrl, proxyQuality);
    return [
        {
            name: 'clipto',
            preferLocalFile: false,
            fetch: async () => {
                const prov = p720.find(p => p.name === 'clipto');
                const res = await prov.fetch();
                if (!res?.downloadUrl) throw new Error('Clipto tidak mengembalikan link stream');
                const chk = await probeRemoteStreamAccess(res.downloadUrl, UA);
                if (res.audioUrl) await probeRemoteStreamAccess(res.audioUrl, UA);
                return {
                    videoUrl: res.downloadUrl,
                    audioUrl: res.audioUrl || null,
                    userAgent: UA,
                    quality: String(res.quality || '720'),
                    supportsRange: chk.supportsRange,
                    source: 'clipto'
                };
            }
        },
        {
            name: 'ytdownloader.tech',
            preferLocalFile: true,
            fetch: async () => {
                const prov = pProxy.find(p => p.name === 'ytdownloader.tech');
                const res = await prov.fetch();
                if (!res?.downloadUrl) throw new Error('ytdownloader.tech tidak mengembalikan link stream');
                return {
                    videoUrl: res.downloadUrl,
                    audioUrl: res.audioUrl || null,
                    userAgent: UA,
                    quality: String(res.quality || proxyQuality),
                    supportsRange: false,
                    source: 'ytdownloader.tech'
                };
            }
        },
        {
            name: 'faa',
            preferLocalFile: true,
            fetch: async () => {
                const prov = pProxy.find(p => p.name === 'faa');
                const res = await prov.fetch();
                if (!res?.downloadUrl) throw new Error('faa tidak mengembalikan link stream');
                return {
                    videoUrl: res.downloadUrl,
                    audioUrl: res.audioUrl || null,
                    userAgent: UA,
                    quality: String(res.quality || proxyQuality),
                    supportsRange: false,
                    source: 'faa'
                };
            }
        }
    ];
}

/**
 * Loopback HTTP Range Proxy (127.0.0.1) agar FFmpeg tidak pernah membuka HTTPS/DNS secara langsung
 * (mencegah crash SIGSEGV pada binary ffmpeg-static Linux di Pterodactyl!).
 */
async function withLocalRangeProxy(routes, userAgent, fn) {
    const server = http.createServer(async (req, res) => {
        const target = routes[req.url];
        if (!target) {
            res.writeHead(404);
            return res.end();
        }
        const ac = new AbortController();
        req.on('close', () => { try { ac.abort(); } catch {} });
        try {
            const headers = { 'User-Agent': userAgent || UA };
            if (req.headers.range) headers.Range = req.headers.range;
            const upstream = await axios({
                method: 'GET',
                url: target,
                headers,
                responseType: 'stream',
                signal: ac.signal,
                timeout: 45000,
                validateStatus: () => true
            });
            const respHeaders = {};
            for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
                if (upstream.headers[h]) respHeaders[h] = upstream.headers[h];
            }
            res.writeHead(upstream.status, respHeaders);
            upstream.data.on('error', () => { try { res.end(); } catch {} });
            upstream.data.pipe(res);
        } catch {
            if (!res.headersSent) res.writeHead(502);
            try { res.end(); } catch {}
        }
    });

    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });

    const port = server.address().port;
    try {
        return await fn(`http://127.0.0.1:${port}`);
    } finally {
        try { server.close(); } catch {}
    }
}

/**
 * Ekstrak semua segmen podcast via file lokal sementara (100% aman di Linux Pterodactyl!):
 * - Node.js axios mengalirkan stream 360p/240p ke disk (< 2 MB RAM, anti-SIGSEGV & anti-OOM)
 * - FFmpeg memotong semua klip dari file lokal dalam < 1 detik per klip (-c copy)
 * - File sumber langsung dihapus di blok finally begitu klip selesai dipotong!
 */
async function extractSegmentsViaLocalTemp({ streamInfo, segments, outPaths, jobDir }) {
    const tmpSource = path.join(jobDir, 'source_podcast.mp4');
    try {
        await downloadStreamToFile(streamInfo.videoUrl, tmpSource, {
            headers: { 'User-Agent': streamInfo.userAgent || UA },
            maxBytes: 550 * 1024 * 1024,
            timeoutMs: 240000
        });

        for (let i = 0; i < segments.length; i++) {
            const seg = segments[i];
            const dur = Math.max(5, seg.end - seg.start);
            const startStr = Math.max(0, seg.start).toFixed(2);
            const durStr = dur.toFixed(2);

            try {
                await runFfmpeg([
                    '-y', '-hide_banner', '-loglevel', 'error',
                    '-ss', startStr,
                    '-i', tmpSource,
                    '-t', durStr,
                    '-c', 'copy',
                    '-avoid_negative_ts', 'make_zero',
                    outPaths[i]
                ], { timeoutMs: 45000 });
            } catch {
                await runFfmpeg([
                    '-y', '-hide_banner', '-loglevel', 'error',
                    '-ss', startStr,
                    '-i', tmpSource,
                    '-t', durStr,
                    '-c:v', 'copy',
                    '-c:a', 'aac', '-b:a', '128k',
                    '-avoid_negative_ts', 'make_zero',
                    outPaths[i]
                ], { timeoutMs: 60000 });
            }

            if (!fs.existsSync(outPaths[i]) || fs.statSync(outPaths[i]).size < 5000) {
                throw new Error(`Potongan segmen podcast #${i + 1} gagal menghasilkan file valid.`);
            }
        }
        return outPaths;
    } finally {
        // Langsung bebaskan disk Pterodactyl segera setelah segmen dipotong!
        try { if (fs.existsSync(tmpSource)) fs.unlinkSync(tmpSource); } catch {}
    }
}

/**
 * Potong langsung 1 segmen (misal 30 detik dari menit 01:18:00) via FFmpeg + loopback proxy HTTP 206
 * (tanpa mengunduh seluruh video podcast 1-2 jam & tanpa HTTPS langsung di binary FFmpeg!).
 */
async function extractRemoteYoutubeSegment({ streamInfo, start, end, outPath }) {
    const dur = Math.max(5, end - start);
    const startStr = Math.max(0, start).toFixed(2);
    const durStr = dur.toFixed(2);
    const routes = { '/vid': streamInfo.videoUrl };
    if (streamInfo.audioUrl) routes['/aud'] = streamInfo.audioUrl;

    await withLocalRangeProxy(routes, streamInfo.userAgent || UA, async (baseUrl) => {
        const buildArgs = (reencodeAudio) => streamInfo.audioUrl
            ? [
                '-y', '-hide_banner', '-loglevel', 'error',
                '-ss', startStr, '-i', `${baseUrl}/vid`,
                '-ss', startStr, '-i', `${baseUrl}/aud`,
                '-t', durStr,
                '-map', '0:v:0', '-map', '1:a:0',
                '-c:v', 'copy',
                ...(reencodeAudio ? ['-c:a', 'aac', '-b:a', '128k'] : ['-c:a', 'copy']),
                '-avoid_negative_ts', 'make_zero',
                '-shortest',
                outPath
            ]
            : [
                '-y', '-hide_banner', '-loglevel', 'error',
                '-ss', startStr, '-i', `${baseUrl}/vid`,
                '-t', durStr,
                '-c:v', 'copy',
                ...(reencodeAudio ? ['-c:a', 'aac', '-b:a', '128k'] : ['-c:a', 'copy']),
                '-avoid_negative_ts', 'make_zero',
                outPath
            ];

        try {
            await runFfmpeg(buildArgs(false), { timeoutMs: 90000 });
        } catch {
            await runFfmpeg(buildArgs(true), { timeoutMs: 120000 });
        }
    });

    if (!fs.existsSync(outPath) || fs.statSync(outPath).size < 5000) {
        throw new Error('Ekstraksi segmen podcast remote menghasilkan file kosong.');
    }
    return outPath;
}

/**
 * Perkaya 1 segmen podcast 30 detik yang baru diekstrak dengan Gemini Audio (~90 KB MP3, ~2 detik):
 * - Membuat judul hook & alasan akurat dari percakapan ASLI di klip tersebut
 * - Membuat auto-subtitle sinkron jika video YouTube tidak punya caption bawaan
 */
async function enrichPodcastClipWithGemini({ rawClipPath, jobDir, index, videoTitle, clipDur, withSubtitles }) {
    const mp3Path = path.join(jobDir, `enrich_${index + 1}.mp3`);
    await runFfmpeg([
        '-y', '-hide_banner', '-loglevel', 'error',
        '-i', rawClipPath,
        '-vn', '-ac', '1', '-ar', '16000', '-b:a', '24k',
        mp3Path
    ], { timeoutMs: 20000 });

    const audioBuf = fs.readFileSync(mp3Path);
    try { fs.unlinkSync(mp3Path); } catch {}
    if (audioBuf.length < 500 || audioBuf.length > 3 * 1024 * 1024) return null;

    const prompt = `Dengarkan potongan klip podcast berdurasi ${Math.round(clipDur)} detik ini (dari video: "${videoTitle}").
Tugasmu:
1. Buat judul hook menarik & akurat (Bahasa Indonesia, max 60 karakter) sesuai isi pembicaraan di klip ini.
2. Buat alasan singkat (max 85 karakter) kenapa momen ini menarik.
${withSubtitles ? '3. Buat array "subtitles" berisi transkrip ucapan per 2-5 kata dengan timestamp relatif mulai dari 0.0 sampai ' + clipDur.toFixed(1) + ' detik.' : '3. Biarkan "subtitles": [].'}

Balas HANYA JSON valid:
{
  "title": "Judul hook sesuai isi pembicaraan",
  "reason": "Ringkasan singkat isi klip",
  "score": 92,
  "subtitles": [
    { "start": 0.2, "end": 2.5, "text": "contoh kalimat pertama" }
  ]
}`;

    const raw = await callGeminiMultimodal([
        { inline_data: { mime_type: 'audio/mp3', data: audioBuf.toString('base64') } },
        { text: prompt }
    ], { maxOutputTokens: 2048, timeoutMs: 30000 });

    const parsed = parseJsonLoose(raw);
    const subs = Array.isArray(parsed?.subtitles)
        ? parsed.subtitles
            .map(s => ({
                start: typeof s.start === 'string' ? parseTimestamp(s.start) : Number(s.start),
                end: typeof s.end === 'string' ? parseTimestamp(s.end) : Number(s.end),
                text: String(s.text || '').replace(/\s+/g, ' ').trim()
            }))
            .filter(s => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > s.start && s.text)
        : [];

    return {
        title: parsed?.title ? String(parsed.title).slice(0, 70) : null,
        reason: parsed?.reason ? String(parsed.reason).slice(0, 90) : null,
        score: Number.isFinite(Number(parsed?.score)) ? Math.min(100, Math.max(60, Number(parsed.score))) : null,
        subtitles: subs
    };
}

async function fetchYoutubeCaptionTrack(baseUrl) {
    try {
        const jsonUrl = baseUrl.includes('fmt=') ? baseUrl : `${baseUrl}&fmt=json3`;
        const { data } = await axios.get(jsonUrl, {
            headers: { 'User-Agent': UA },
            timeout: 12000
        });
        if (data && Array.isArray(data.events)) {
            const out = [];
            for (const ev of data.events) {
                if (!ev.segs || typeof ev.tStartMs !== 'number') continue;
                const txt = ev.segs.map(s => s.utf8 || '').join('').replace(/\s+/g, ' ').trim();
                if (!txt || txt === '\n') continue;
                const start = ev.tStartMs / 1000;
                const dur = Math.max(0.8, (ev.dDurationMs || 2500) / 1000);
                out.push({ start, end: start + dur, text: txt });
            }
            if (out.length > 0) return out;
        }
    } catch {}

    // Fallback XML timedtext
    try {
        const { data: xml } = await axios.get(baseUrl, {
            headers: { 'User-Agent': UA },
            timeout: 12000
        });
        if (typeof xml === 'string') {
            const out = [];
            const rx = /<text start="([^"]+)"(?: dur="([^"]+)")?[^>]*>([\s\S]*?)<\/text>/g;
            let m;
            while ((m = rx.exec(xml)) !== null) {
                const start = parseFloat(m[1]);
                const dur = parseFloat(m[2] || '2.5');
                const txt = decodeXmlEntities(m[3]);
                if (Number.isFinite(start) && txt) {
                    out.push({ start, end: start + Math.max(0.8, dur), text: txt });
                }
            }
            return out;
        }
    } catch {}

    return [];
}

// ============================================================================
// 6. AI HIGHLIGHT PICKER (GEMINI TEXT / AUDIO + HEATMAP + AUDIO-PEAK FALLBACK)
// ============================================================================

function shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

async function callGeminiMultimodal(parts, { maxOutputTokens = 2048, timeoutMs = 45000 } = {}) {
    let allKeys = getGeminiApiKeys();
    if ((!allKeys || allKeys.length === 0) && global._loadSecretsFromVault) {
        await global._loadSecretsFromVault().catch(() => {});
        allKeys = getGeminiApiKeys();
    }
    const keys = shuffle((allKeys || []).filter(k => k && !k.startsWith('YOUR_GEMINI')));
    if (keys.length === 0) throw new Error('GEMINI_API_KEYS tidak tersedia.');

    const models = ['gemini-flash-lite-latest', 'gemini-3.5-flash-lite', 'gemini-3-flash-preview', 'gemini-2.0-flash'];
    let lastErr = null;

    for (const apiKey of keys.slice(0, 4)) {
        for (const model of models) {
            const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
            const generationConfig = {
                temperature: 0.2,
                maxOutputTokens: Math.max(4096, maxOutputTokens),
                responseMimeType: 'application/json'
            };
            try {
                const res = await axios.post(
                    url,
                    {
                        contents: [{ role: 'user', parts }],
                        generationConfig
                    },
                    { timeout: timeoutMs }
                );
                const txt = res.data?.candidates?.[0]?.content?.parts
                    ?.filter(p => !p.thought && typeof p.text === 'string')
                    .map(p => p.text)
                    .join('')
                    .trim();
                if (txt) return txt;
            } catch (err) {
                const status = err?.response?.status;
                lastErr = err;
                if ([400, 401, 403, 429].includes(status)) break; // ganti key
                continue; // 404/503/timeout -> model berikutnya
            }
        }
    }
    throw lastErr || new Error('Gemini API gagal merespons.');
}

/** Deteksi titik potong adegan visual (scene cuts) via FFmpeg — cepat & 100% gratis */
async function detectVisualSceneCuts(videoPath, { threshold = 0.22, minGap = 0.65 } = {}) {
    try {
        const stderr = await runFfmpeg([
            '-hide_banner', '-i', videoPath,
            '-vf', `select='gt(scene,${threshold})',showinfo`,
            '-f', 'null', '-'
        ], { timeoutMs: 45000 });
        const cuts = [];
        for (const line of stderr.split(/\r?\n/)) {
            const m = line.match(/pts_time:([0-9.]+)/);
            if (m) {
                const t = Number(parseFloat(m[1]).toFixed(2));
                if (t > 0.3 && (cuts.length === 0 || t - cuts[cuts.length - 1] >= minGap)) {
                    cuts.push(t);
                }
            }
        }
        return cuts;
    } catch (e) {
        console.warn('[AICLIP] Scene cut detect skip:', e?.message || e);
        return [];
    }
}

/**
 * Gemini Video Vision + Audio:
 * Membuat video preview ringan (320p @ 2–3fps + audio 24k) lalu mengirimkannya ke Gemini
 * bersama daftar scene cuts FFmpeg agar Gemini MENONTON videonya langsung dan memotong
 * tiap momen/meme tepat di batas visual (membuang layar hitam / transisi color bar!).
 */
async function pickClipsWithGeminiVision({ videoPath, jobDir, title, duration, requestedCount, memeMode, withSubtitles, explicitSub }) {
    if (duration > 260) {
        throw new Error('Video >4.3 menit memakai jalur transkrip/audio agar cepat.');
    }

    const cuts = await detectVisualSceneCuts(videoPath);
    const previewPath = path.join(jobDir, 'vision_preview.mp4');
    const fps = duration <= 60 ? 3 : (duration <= 140 ? 2 : 1.5);
    const scaleW = duration <= 90 ? 320 : 256;

    await runFfmpeg([
        '-y', '-hide_banner', '-loglevel', 'error',
        '-i', videoPath,
        '-vf', `fps=${fps},scale=${scaleW}:-2`,
        '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '32', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-ac', '1', '-ar', '16000', '-b:a', '24k',
        '-threads', '2',
        previewPath
    ], { timeoutMs: 60000 });

    const vidBuf = fs.readFileSync(previewPath);
    if (vidBuf.length > 8 * 1024 * 1024) {
        throw new Error('Ukuran video preview melewati batas 8 MB.');
    }

    const maxClipsTarget = requestedCount || (memeMode ? 6 : 6);
    const sceneHint = cuts.length > 0
        ? `Daftar timestamp perpindahan adegan visual (scene cuts) akurat dari FFmpeg: [0, ${cuts.join(', ')}, ${duration.toFixed(2)}] detik.`
        : `Durasi total: ${duration.toFixed(2)} detik.`;

    const wantSubNote = (withSubtitles && !memeMode)
        ? `Jika video ini BUKAN kompilasi meme (isMeme: false) dan ada dialog jelas, sertakan array "subtitles": [{ "start": 5.2, "end": 7.8, "text": "kalimat singkat 2-6 kata" }] relatif terhadap detik video asli. Jika kompilasi meme (isMeme: true), biarkan "subtitles": [].`
        : `Biarkan "subtitles": [].`;

    const prompt = `Kamu adalah editor video & meme profesional. TONTON visual video ini dan DENGARKAN audionya secara bersamaan.
Judul sumber: "${title || 'Video'}"
${sceneHint}

Tugasmu:
1. Deteksi apakah video ini kompilasi meme / mentahan / kumpulan klip pendek (isMeme: ${memeMode ? 'true' : 'true atau false'}).
2. Pilih klip-klip momen TERBAIK yang 100% UTUH dan SESUAI VISUAL + AUDIO-nya:
   - WAJIB ikuti batas perpindahan adegan visual (scene cuts) di atas agar TIDAK PERNAH memotong di tengah adegan/meme!
   - WAJIB BUANG layar hitam pembuka, teks "PART 1/2", loading screen, transisi TV color bar (garis warna), dan outro kosong!
   - ${memeMode ? `Mode MEME aktif: pisahkan setiap klip meme utuh (durasi 1.8 - 15 detik per klip, ambil ${requestedCount ? `maksimal ${requestedCount}` : 'hingga 6'} klip meme terbaik yang paling lucu/ikonik).` : `Jika kompilasi meme/klip pendek (isMeme: true): pisahkan tiap klip meme utuh (durasi 1.8 - 15 detik, ambil ${requestedCount ? `maksimal ${requestedCount}` : 'hingga 6'} klip terbaik). Jika video normal/vlog/podcast/gameplay (isMeme: false): pilih ${requestedCount ? `tepat ${requestedCount}` : '2 sampai 3'} momen puncak terbaik (durasi 8 - 35 detik).`}
   - Jangan tumpang tindih, batas akhir tidak boleh melebihi ${duration.toFixed(2)} detik.
3. ${wantSubNote}

Balas HANYA JSON valid:
{
  "isMeme": true,
  "clips": [
    {
      "start": 2.43,
      "end": 6.23,
      "title": "Nama momen/meme akurat sesuai yang terlihat di video (max 60 karakter)",
      "reason": "Penjelasan singkat visual & suara momen ini (max 90 karakter)",
      "score": 95,
      "subtitles": []
    }
  ]
}`;

    const raw = await callGeminiMultimodal([
        {
            inline_data: {
                mime_type: 'video/mp4',
                data: vidBuf.toString('base64')
            }
        },
        { text: prompt }
    ], { maxOutputTokens: 4096, timeoutMs: 55000 });

    const parsed = parseJsonLoose(raw);
    const isMeme = Boolean(memeMode || parsed?.isMeme);
    const arr = Array.isArray(parsed) ? parsed : (parsed?.clips || []);
    const minLen = isMeme ? 1.5 : 4;
    const clips = sanitizeAiClips(arr, duration, maxClipsTarget, { minLen });
    return { clips, isMeme, cuts };
}

/** Fallback memotong segmen berdasarkan FFmpeg scene cuts jika AI sedang limit/gagal */
function pickClipsFromSceneCuts(cuts, duration, maxCount = 5) {
    if (!Array.isArray(cuts) || cuts.length < 2) return [];
    const points = [0, ...cuts, duration];
    const segments = [];
    for (let i = 0; i < points.length - 1; i++) {
        const s = points[i];
        const e = points[i + 1];
        const d = e - s;
        // Lewati transisi color-bar/flash < 1.8 detik atau segmen terlalu panjang > 45 detik
        if (d >= 1.8 && d <= 45) {
            segments.push({
                start: Number(s.toFixed(2)),
                end: Number(e.toFixed(2)),
                title: `Adegan Klip #${segments.length + 1}`,
                reason: 'Potongan tepat di batas perpindahan adegan visual',
                score: 85,
                subtitles: []
            });
        }
    }
    return segments.slice(0, maxCount);
}

function parseJsonLoose(raw) {
    const clean = String(raw || '')
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
    try {
        return JSON.parse(clean);
    } catch {
        const m = clean.match(/(\{[\s\S]*\}|\[[\s\S]*\])/);
        if (m) return JSON.parse(m[1]);
        throw new Error('JSON AI tidak valid');
    }
}

/** Pilih klip terbaik dari Heatmap YouTube (non-overlapping & tersebar di momen berbeda) */
function pickClipsFromHeatmap(heatmap, duration, count, clipLen = 28) {
    if (!Array.isArray(heatmap) || heatmap.length === 0 || duration < 15) return [];
    const sorted = [...heatmap].sort((a, b) => b.score - a.score);
    const chosen = [];
    // Jarak minimal antar puncak agar tidak mengambil 2 klip di satu bukit heatmap yang sama
    const minSpacing = duration >= 600 ? Math.min(90, Math.floor(duration / (count * 8))) : 5;

    for (const pt of sorted) {
        if (chosen.length >= count) break;
        const center = pt.startSec + (pt.durSec || 4) / 2;
        let start = Math.max(0, Math.round(center - clipLen * 0.35));
        let end = Math.min(duration, start + clipLen);
        if (end - start < 10) start = Math.max(0, end - clipLen);

        const tooClose = chosen.some(c => !(end + minSpacing <= c.start || start >= c.end + minSpacing));
        if (tooClose) continue;

        chosen.push({
            start,
            end,
            title: `Momen Most Replayed #${chosen.length + 1}`,
            reason: `Grafik paling banyak diputar ulang (${Math.round(pt.score * 100)}%)`,
            score: Math.round(70 + pt.score * 30),
            subtitles: []
        });
    }
    return chosen.sort((a, b) => a.start - b.start);
}

/** Deteksi puncak energi audio per jendela 5 detik pakai FFmpeg (100% gratis, offline, ringan) */
async function detectAudioEnergyPeaks(videoPath, duration, count, clipLen = 24) {
    if (duration < 12) {
        return [{
            start: 0,
            end: Math.max(3, duration),
            title: 'Klip Utama',
            reason: 'Video singkat utuh',
            score: 85,
            subtitles: []
        }];
    }

    try {
        // Ambil RMS level per frame audio lewat FFmpeg astats
        const stderr = await runFfmpeg([
            '-hide_banner', '-i', videoPath,
            '-vn', '-af', 'aresample=8000,asetnsamples=n=8000,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level',
            '-f', 'null', '-'
        ], { timeoutMs: 45000 });

        const buckets = new Map();
        const lines = stderr.split(/\r?\n/);
        let currentPts = 0;

        for (const line of lines) {
            const ptsM = line.match(/pts_time:([0-9.]+)/);
            if (ptsM) {
                currentPts = parseFloat(ptsM[1]);
                continue;
            }
            const rmsM = line.match(/RMS_level=(-?[0-9.]+)/);
            if (rmsM) {
                const db = parseFloat(rmsM[1]);
                if (Number.isFinite(db) && db > -90) {
                    const sec = Math.floor(currentPts);
                    const energy = Math.pow(10, db / 20);
                    buckets.set(sec, (buckets.get(sec) || 0) + energy);
                }
            }
        }

        if (buckets.size >= 6) {
            const step = Math.max(3, Math.floor(clipLen / 4));
            const windows = [];
            for (let s = 0; s + 10 <= duration; s += step) {
                const e = Math.min(duration, s + clipLen);
                let sum = 0;
                let n = 0;
                for (let t = Math.floor(s); t < Math.floor(e); t++) {
                    if (buckets.has(t)) {
                        sum += buckets.get(t);
                        n++;
                    }
                }
                if (n > 0) windows.push({ start: s, end: e, energy: sum / n });
            }

            windows.sort((a, b) => b.energy - a.energy);
            const chosen = [];
            const maxE = windows[0]?.energy || 1;

            for (const w of windows) {
                if (chosen.length >= count) break;
                const overlaps = chosen.some(c => !(w.end <= c.start + 3 || w.start >= c.end - 3));
                if (overlaps) continue;
                const pct = Math.min(99, Math.max(70, Math.round((w.energy / maxE) * 95)));
                chosen.push({
                    start: w.start,
                    end: w.end,
                    title: `Momen Paling Ramai #${chosen.length + 1}`,
                    reason: 'Deteksi puncak energi & dinamika suara',
                    score: pct,
                    subtitles: []
                });
            }
            if (chosen.length > 0) return chosen.sort((a, b) => a.start - b.start);
        }
    } catch (err) {
        console.warn('[AICLIP] Audio peak scan fallback:', err?.message || err);
    }

    // Fallback terakhir: bagi merata secara cerdas
    const safeClips = [];
    const usable = Math.max(10, duration - 2);
    const actualLen = Math.min(clipLen, Math.max(8, Math.floor(usable / count)));
    const gap = count > 1 ? Math.max(actualLen, Math.floor((usable - actualLen) / (count - 1))) : 0;

    for (let i = 0; i < count; i++) {
        const start = Math.min(Math.max(0, Math.floor(1 + i * gap)), Math.max(0, duration - actualLen));
        const end = Math.min(duration, start + actualLen);
        if (end - start >= 5) {
            safeClips.push({
                start,
                end,
                title: `Highlight Klip #${i + 1}`,
                reason: 'Segmen utama video',
                score: 80,
                subtitles: []
            });
        }
    }
    return safeClips;
}

/** Gunakan Gemini AI dengan Transkrip + Heatmap YouTube untuk pilih klip paling viral */
async function pickClipsWithGeminiTranscript({ title, duration, captions, heatmap, count }) {
    // Ringkas transkrip agar hemat token (maks ~15.000 karakter)
    const lines = [];
    let totalChars = 0;
    const step = captions.length > 260 ? Math.ceil(captions.length / 260) : 1;
    for (let i = 0; i < captions.length; i += step) {
        const c = captions[i];
        const line = `[${formatTime(c.start)}] ${c.text}`;
        if (totalChars + line.length > 15000) break;
        lines.push(line);
        totalChars += line.length + 1;
    }

    const topHeat = [...(heatmap || [])]
        .sort((a, b) => b.score - a.score)
        .slice(0, 8)
        .map(h => `${formatTime(h.startSec)} (skor ${Math.round(h.score * 100)}%)`)
        .join(', ');

    const prompt = `Kamu adalah editor video profesional pembuat klip viral TikTok/Reels/Shorts.
Judul video: "${title || 'Video'}"
Total durasi: ${Math.round(duration)} detik (${formatTime(duration)})
${topHeat ? `Titik Most Replayed (paling sering diulang penonton): ${topHeat}` : ''}

Berikut transkrip ber-timestamp:
${lines.join('\n')}

Pilih TEPAT ${count} momen klip terbaik, paling menarik/hook kuat, tidak tumpang tindih, masing-masing berdurasi antara 15 sampai 40 detik (jangan melebihi ${Math.round(duration)} detik).
Balas HANYA JSON valid dengan format:
{
  "clips": [
    {
      "start": 45,
      "end": 75,
      "title": "Judul hook singkat max 60 karakter dalam Bahasa Indonesia",
      "reason": "Alasan singkat kenapa menarik (max 80 karakter)",
      "score": 92
    }
  ]
}`;

    const raw = await callGeminiMultimodal([{ text: prompt }], { maxOutputTokens: 1500, timeoutMs: 30000 });
    const parsed = parseJsonLoose(raw);
    const arr = Array.isArray(parsed) ? parsed : (parsed?.clips || []);
    return sanitizeAiClips(arr, duration, count);
}

/** Gunakan Gemini AI Audio (untuk video upload WA, TikTok, IG, FB) → pilih highlight + buat subtitle otomatis! */
async function pickClipsWithGeminiAudio({ videoPath, jobDir, title, duration, count, withSubtitles }) {
    if (duration > 600) {
        throw new Error('Video >10 menit terlalu panjang untuk analisis audio inline.');
    }

    const audioPath = path.join(jobDir, 'analysis_audio.mp3');
    await runFfmpeg([
        '-y', '-hide_banner', '-loglevel', 'error',
        '-i', videoPath,
        '-vn', '-ac', '1', '-ar', '16000', '-b:a', '24k',
        audioPath
    ], { timeoutMs: 45000 });

    const audioBuf = fs.readFileSync(audioPath);
    if (audioBuf.length > 7 * 1024 * 1024) {
        throw new Error('Ukuran audio analisis melewati 7 MB.');
    }

    const minDur = duration < 35 ? Math.max(7, Math.floor(duration / Math.max(count, 1)) - 2) : 14;
    const maxDur = duration < 35 ? Math.min(25, Math.ceil(duration * 0.65)) : 38;

    const prompt = `Kamu adalah AI Video Clipper profesional. Dengarkan audio video ini (judul: "${title || 'Video'}", total durasi: ${Math.round(duration)} detik).
Pilih TEPAT ${count} momen klip terbaik yang paling seru/bernilai/hook kuat dan tidak saling tumpang tindih.
Durasi tiap klip antara ${minDur} sampai ${maxDur} detik (batas akhir tidak boleh melebihi ${Math.floor(duration)} detik).
${withSubtitles ? 'Sertakan juga array "subtitles" berisi teks ucapan singkat ber-timestamp (relatif terhadap detik video asli, tiap baris 2-6 kata) untuk setiap klip.' : ''}
Balas HANYA JSON valid dengan format:
{
  "clips": [
    {
      "start": 5,
      "end": 25,
      "title": "Judul hook singkat max 60 karakter (Bahasa Indonesia)",
      "reason": "Alasan singkat menarik (max 80 karakter)",
      "score": 90${withSubtitles ? `,
      "subtitles": [
        { "start": 5.2, "end": 7.8, "text": "contoh kalimat pertama" }
      ]` : ''}
    }
  ]
}`;

    const raw = await callGeminiMultimodal([
        {
            inline_data: {
                mime_type: 'audio/mp3',
                data: audioBuf.toString('base64')
            }
        },
        { text: prompt }
    ], { maxOutputTokens: 3072, timeoutMs: 55000 });

    const parsed = parseJsonLoose(raw);
    const arr = Array.isArray(parsed) ? parsed : (parsed?.clips || []);
    return sanitizeAiClips(arr, duration, count);
}

function sanitizeAiClips(rawClips, duration, maxCount, { minLen = 1.5 } = {}) {
    const out = [];
    for (const item of (rawClips || [])) {
        if (out.length >= maxCount) break;
        let start = typeof item.start === 'string' ? parseTimestamp(item.start) : Number(item.start);
        let end = typeof item.end === 'string' ? parseTimestamp(item.end) : Number(item.end);
        if (!Number.isFinite(start) || !Number.isFinite(end)) continue;

        start = Math.max(0, Math.min(start, Math.max(0, duration - minLen)));
        end = Math.min(duration, Math.max(start + minLen, end));
        if (end - start > 55) end = start + 45;
        if (end - start < minLen) continue;

        const overlaps = out.some(c => !(end <= c.start + 0.3 || start >= c.end - 0.3));
        if (overlaps) continue;

        const subs = Array.isArray(item.subtitles)
            ? item.subtitles
                .map(s => ({
                    start: typeof s.start === 'string' ? parseTimestamp(s.start) : Number(s.start),
                    end: typeof s.end === 'string' ? parseTimestamp(s.end) : Number(s.end),
                    text: String(s.text || '').replace(/\s+/g, ' ').trim()
                }))
                .filter(s => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > s.start && s.text)
            : [];

        out.push({
            start: Math.round(start * 100) / 100,
            end: Math.round(end * 100) / 100,
            title: String(item.title || `AI Highlight #${out.length + 1}`).slice(0, 70),
            reason: String(item.reason || 'Dipilih oleh AI').slice(0, 90),
            score: Math.min(100, Math.max(50, Number(item.score) || 88)),
            subtitles: subs
        });
    }
    return out;
}

// ============================================================================
// 7. ASS SUBTITLE GENERATOR & FFMPEG RENDERER (9:16 & 1:1, CROP & BLUR)
// ============================================================================

function buildAssSubtitleFile(subtitles, clipStart, clipEnd, width, height, outPath) {
    const clipDur = clipEnd - clipStart;
    const filtered = (subtitles || [])
        .filter(s => s.end > clipStart && s.start < clipEnd && s.text)
        .map(s => ({
            start: Math.max(0, s.start - clipStart),
            end: Math.min(clipDur, s.end - clipStart),
            text: String(s.text || '').replace(/[\r\n]+/g, ' ').replace(/[{}]/g, '').trim()
        }))
        .filter(s => s.end - s.start >= 0.2 && s.text);

    if (filtered.length === 0) return false;

    const fontSize = height > width ? 42 : 34; // 9:16 vs 1:1
    const marginV = height > width ? 180 : 65;

    const wrapText = (txt, maxLineLen = 28) => {
        const words = txt.split(/\s+/);
        const lines = [];
        let cur = '';
        for (const w of words) {
            if ((cur + ' ' + w).trim().length > maxLineLen && cur) {
                lines.push(cur);
                cur = w;
            } else {
                cur = (cur + ' ' + w).trim();
            }
        }
        if (cur) lines.push(cur);
        return lines.slice(0, 2).join('\\N');
    };

    const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${width}
PlayResY: ${height}
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,DejaVu Sans,${fontSize},&H00FFFFFF,&H0000FFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,3,1,2,36,36,${marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

    const events = filtered
        .map(s => `Dialogue: 0,${formatAssTime(s.start)},${formatAssTime(s.end)},Default,,0,0,0,,${wrapText(s.text)}`)
        .join('\n');

    fs.writeFileSync(outPath, header + events + '\n', 'utf8');
    return true;
}

async function renderClip({ sourcePath, jobDir, index, start, end, ratio, fitMode, hasAudio, subtitles, withSubtitles }) {
    const isSquare = ratio === '1:1';
    const W = 720;
    const H = isSquare ? 720 : 1280;
    const duration = Math.max(1.2, end - start);
    const outName = `clip_${index + 1}.mp4`;
    const outPath = path.join(jobDir, outName);
    const assName = `clip_${index + 1}.ass`;
    const assPath = path.join(jobDir, assName);

    let hasAss = false;
    if (withSubtitles && Array.isArray(subtitles) && subtitles.length > 0) {
        hasAss = buildAssSubtitleFile(subtitles, start, end, W, H, assPath);
    }

    const buildFilter = (useSub) => {
        const subSuffix = useSub ? `,ass=${assName}` : '';
        if (fitMode === 'blur') {
            return (
                `[0:v]split=2[bg][fg];` +
                `[bg]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=20:5,eq=brightness=-0.08[bgf];` +
                `[fg]scale=${W}:${H}:force_original_aspect_ratio=decrease[fgf];` +
                `[bgf][fgf]overlay=(W-w)/2:(H-h)/2,setsar=1${subSuffix}[vout]`
            );
        }
        return `[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1${subSuffix}[vout]`;
    };

    // Hybrid frame-accurate seek: fast seek 2 detik sebelum start + exact seek setelah -i
    // Menghindari potongan meleset dari batas adegan / color bar & memastikan audio PTS mulai tepat di 0.000s!
    const fastSeek = Math.max(0, start - 2);
    const fineSeek = Math.max(0, start - fastSeek);

    const buildArgs = (useSub) => {
        const args = [
            '-y', '-hide_banner', '-loglevel', 'error',
            '-ss', String(fastSeek.toFixed(3)),
            '-i', sourcePath,
            '-ss', String(fineSeek.toFixed(3)),
            '-t', String(duration.toFixed(3)),
            '-filter_complex', buildFilter(useSub),
            '-map', '[vout]'
        ];
        if (hasAudio) {
            args.push(
                '-map', '0:a:0?',
                '-af', 'aresample=async=1:first_pts=0',
                '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2'
            );
        } else {
            args.push('-an');
        }
        args.push(
            '-c:v', 'libx264',
            '-preset', 'veryfast',
            '-crf', '24',
            '-pix_fmt', 'yuv420p',
            '-profile:v', 'main',
            '-level', '4.0',
            '-avoid_negative_ts', 'make_zero',
            '-movflags', '+faststart',
            '-threads', '2',
            outName
        );
        return args;
    };

    let subtitleBurned = false;
    if (hasAss) {
        try {
            await runFfmpeg(buildArgs(true), { cwd: jobDir, timeoutMs: 120000 });
            subtitleBurned = true;
        } catch (subErr) {
            console.warn(`[AICLIP] Burn subtitle gagal (fallback tanpa subtitle):`, subErr?.message || subErr);
            await runFfmpeg(buildArgs(false), { cwd: jobDir, timeoutMs: 120000 });
        }
    } else {
        await runFfmpeg(buildArgs(false), { cwd: jobDir, timeoutMs: 120000 });
    }

    if (!fs.existsSync(outPath) || fs.statSync(outPath).size < 2000) {
        throw new Error(`Render klip #${index + 1} gagal menghasilkan video valid.`);
    }

    // Ekstrak thumbnail JPEG lewat ffmpeg-static agar kartu video carousel selalu punya preview
    let jpegThumbnail = null;
    const thumbName = `clip_${index + 1}_thumb.jpg`;
    const thumbPath = path.join(jobDir, thumbName);
    try {
        const thumbSeek = duration > 2 ? '00:00:01' : '00:00:00';
        await runFfmpeg([
            '-y', '-hide_banner', '-loglevel', 'error',
            '-ss', thumbSeek,
            '-i', outName,
            '-vframes', '1',
            '-vf', 'scale=320:-2',
            '-q:v', '6',
            thumbName
        ], { cwd: jobDir, timeoutMs: 15000 });
        if (fs.existsSync(thumbPath) && fs.statSync(thumbPath).size > 100) {
            jpegThumbnail = fs.readFileSync(thumbPath).toString('base64');
        }
    } catch {}

    return {
        filePath: outPath,
        sizeBytes: fs.statSync(outPath).size,
        subtitleBurned,
        width: W,
        height: H,
        jpegThumbnail
    };
}

// ============================================================================
// 8. MAIN PIPELINE ENTRYPOINT
// ============================================================================

/**
 * Jalankan seluruh pipeline AI Clip:
 * - Download video dari link sosmed ATAU simpan buffer video WA ke temp/aiclip/job_xxx/
 * - Deteksi momen terbaik (YouTube Heatmap + Transcript + Gemini AI / Audio Gemini / FFmpeg Audio Peaks)
 * - Render semua klip dalam ukuran 9:16 atau 1:1 (crop/blur + subtitle opsional)
 * - Mengembalikan { jobDir, clips, ... } — pemanggil WAJIB memanggil cleanupJobDir(jobDir) di finally!
 */
async function createAiClips({
    url = null,
    videoBuffer = null,
    ratio = '9:16',
    fitMode = 'crop',
    withSubtitles = true,
    explicitSub = false,
    memeMode = false,
    clipCount = null,
    manualRanges = [],
    onProgress = null
} = {}) {
    const jobDir = createJobDir();

    try {
        // ====================================================================
        // JALUR CEPAT PODCAST YOUTUBE PANJANG (4 MENIT - 3 JAM, TANPA DOWNLOAD UTUH!)
        // Menganalisis Heatmap/Transkrip DULU, lalu FFmpeg HTTP Range Seek per segmen (~3-5 MB/klip)!
        // ====================================================================
        if (!videoBuffer && url && detectPlatform(url) === 'youtube') {
            const intel = await fetchYoutubeIntel(url);
            const ytDur = intel.durationSec || 0;
            const useLongPodcastStream = ytDur > 240 || (manualRanges.length > 0 && ytDur > 150);

            if (useLongPodcastStream) {
                if (ytDur > 14400) {
                    throw new Error('Durasi video YouTube melebihi batas maksimal 4 jam.');
                }

                const targetCount = Math.min(MAX_CLIPS, Math.max(1, clipCount || (manualRanges.length > 0 ? manualRanges.length : 3)));
                const watchUrl = normalizeYoutubeUrl(url);
                const videoTitle = intel.title || 'YouTube Podcast';
                let selectedClips = [];
                let analysisMethod = 'YouTube Podcast Stream-Seek';
                let needsAiEnrich = false;

                if (onProgress) await onProgress('analyze');

                if (manualRanges.length > 0) {
                    selectedClips = sanitizeAiClips(manualRanges, ytDur, MAX_CLIPS, { minLen: 2 });
                    analysisMethod = 'Manual Timestamp (Stream-Seek)';
                } else {
                    if (intel.captions.length >= 5) {
                        try {
                            selectedClips = await pickClipsWithGeminiTranscript({
                                title: videoTitle,
                                duration: ytDur,
                                captions: intel.captions,
                                heatmap: intel.heatmap,
                                count: targetCount
                            });
                            analysisMethod = intel.heatmap.length > 0
                                ? 'Gemini AI + YouTube Most Replayed (Stream-Seek)'
                                : 'Gemini AI + Transkrip YouTube (Stream-Seek)';
                        } catch (aiErr) {
                            console.warn('[AICLIP][LONG-YT] Gemini transcript gagal:', aiErr?.message || aiErr);
                        }
                    }

                    if (selectedClips.length === 0 && intel.heatmap.length > 0) {
                        selectedClips = pickClipsFromHeatmap(intel.heatmap, ytDur, targetCount, 30);
                        analysisMethod = 'YouTube Most Replayed + Gemini Audio (Stream-Seek)';
                        needsAiEnrich = true;
                    }

                    if (selectedClips.length === 0 && intel.chapters.length >= 2) {
                        const usableChaps = intel.chapters.filter(c => c.startSec > 10 && c.startSec + 30 < ytDur);
                        const step = Math.max(1, Math.floor(usableChaps.length / targetCount));
                        for (let i = 0; i < usableChaps.length && selectedClips.length < targetCount; i += step) {
                            const ch = usableChaps[i];
                            selectedClips.push({
                                start: ch.startSec,
                                end: Math.min(ytDur, ch.startSec + 30),
                                title: ch.title.slice(0, 65),
                                reason: `Chapter podcast: ${ch.title.slice(0, 60)}`,
                                score: 86,
                                subtitles: []
                            });
                        }
                        analysisMethod = 'YouTube Chapters + Gemini Audio (Stream-Seek)';
                        needsAiEnrich = true;
                    }

                    if (selectedClips.length === 0) {
                        // Fallback merata di bagian inti podcast (15%, 48%, 78% durasi)
                        const fracs = targetCount === 1 ? [0.35] : targetCount === 2 ? [0.25, 0.68] : [0.18, 0.50, 0.78, 0.34, 0.65, 0.88];
                        for (let i = 0; i < targetCount; i++) {
                            const s = Math.floor(ytDur * (fracs[i] || ((i + 1) / (targetCount + 1))));
                            selectedClips.push({
                                start: s,
                                end: Math.min(ytDur, s + 30),
                                title: `Highlight Podcast #${i + 1}`,
                                reason: 'Segmen inti podcast',
                                score: 82,
                                subtitles: []
                            });
                        }
                        analysisMethod = 'Podcast Smart-Split + Gemini Audio (Stream-Seek)';
                        needsAiEnrich = true;
                    }
                }

                if (selectedClips.length === 0) {
                    throw new Error('Tidak dapat menentukan segmen klip pada podcast YouTube ini.');
                }

                // Ekstrak semua segmen tanpa pernah memberi URL https:// langsung ke binary ffmpeg-static:
                // - Clipto (jika lolos HTTP 206): lewat loopback proxy 127.0.0.1 (instan per segmen)
                // - ytdownloader.tech / faa (anti-403 di VPS Pterodactyl): Node axios stream -> file lokal -> potong lokal (<1d) -> hapus file sumber segera!
                if (onProgress) await onProgress('download');
                const streamProviders = getLongYoutubeStreamProviders(watchUrl, ytDur);
                const rawSegPaths = selectedClips.map((_, i) => path.join(jobDir, `raw_seg_${i + 1}.mp4`));
                let activeStreamInfo = null;
                let lastStreamErr = null;

                for (const prov of streamProviders) {
                    try {
                        for (const p of rawSegPaths) {
                            try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch {}
                        }
                        const info = await prov.fetch();
                        if (info.supportsRange && !prov.preferLocalFile) {
                            for (let i = 0; i < selectedClips.length; i++) {
                                await extractRemoteYoutubeSegment({
                                    streamInfo: info,
                                    start: selectedClips[i].start,
                                    end: selectedClips[i].end,
                                    outPath: rawSegPaths[i]
                                });
                            }
                        } else {
                            await extractSegmentsViaLocalTemp({
                                streamInfo: info,
                                segments: selectedClips,
                                outPaths: rawSegPaths,
                                jobDir
                            });
                        }
                        activeStreamInfo = info;
                        break;
                    } catch (err) {
                        console.warn(`[AICLIP][LONG-YT] Provider ${prov.name} gagal:`, err?.message || err);
                        lastStreamErr = err;
                        for (const p of rawSegPaths) {
                            try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch {}
                        }
                    }
                }

                if (!activeStreamInfo) {
                    throw new Error(`Semua server stream podcast gagal diakses: ${lastStreamErr?.message || 'unknown'}`);
                }

                if (onProgress) await onProgress('render', selectedClips.length);

                const renderedClips = [];
                for (let i = 0; i < selectedClips.length; i++) {
                    const seg = selectedClips[i];
                    const rawSegPath = rawSegPaths[i];

                    const segDur = Math.max(5, seg.end - seg.start);
                    let clipTitle = seg.title;
                    let clipReason = seg.reason;
                    let clipScore = seg.score;
                    let subsForClip = [];

                    if (intel.captions.length > 0) {
                        // Geser timestamp subtitle YouTube agar relatif 0..segDur untuk rawSegPath
                        subsForClip = intel.captions
                            .filter(c => c.end > seg.start && c.start < seg.end)
                            .map(c => ({
                                start: Math.max(0, c.start - seg.start),
                                end: Math.min(segDur, c.end - seg.start),
                                text: c.text
                            }));
                    }

                    // Jika tidak ada caption YouTube atau klip dipilih dari Heatmap, perkaya judul + subtitle via Gemini Audio (hanya ~90 KB!)
                    if (needsAiEnrich || (withSubtitles && subsForClip.length === 0 && !memeMode)) {
                        try {
                            const enriched = await enrichPodcastClipWithGemini({
                                rawClipPath: rawSegPath,
                                jobDir,
                                index: i,
                                videoTitle,
                                clipDur: segDur,
                                withSubtitles: withSubtitles && subsForClip.length === 0 && !memeMode
                            });
                            if (enriched) {
                                if (enriched.title && needsAiEnrich) clipTitle = enriched.title;
                                if (enriched.reason && needsAiEnrich) clipReason = enriched.reason;
                                if (enriched.score && needsAiEnrich) clipScore = enriched.score;
                                if (enriched.subtitles?.length > 0 && subsForClip.length === 0) {
                                    subsForClip = enriched.subtitles;
                                }
                            }
                        } catch (enErr) {
                            console.warn(`[AICLIP][LONG-YT] Enrich klip #${i + 1} skip:`, enErr?.message || enErr);
                        }
                    }

                    const rendered = await renderClip({
                        sourcePath: rawSegPath,
                        jobDir,
                        index: i,
                        start: 0,
                        end: segDur,
                        ratio,
                        fitMode,
                        hasAudio: true,
                        subtitles: subsForClip,
                        withSubtitles: memeMode && !explicitSub ? false : withSubtitles
                    });

                    try { fs.unlinkSync(rawSegPath); } catch {}

                    renderedClips.push({
                        index: i + 1,
                        start: seg.start,
                        end: seg.end,
                        startLabel: formatTime(seg.start),
                        endLabel: formatTime(seg.end),
                        durationSec: Math.max(1, Math.round(segDur)),
                        title: clipTitle,
                        reason: clipReason,
                        score: clipScore,
                        ...rendered
                    });
                }

                return {
                    jobDir,
                    platform: 'youtube',
                    title: videoTitle,
                    sourceUrl: watchUrl,
                    sourceDuration: Math.round(ytDur),
                    ratio,
                    fitMode,
                    isMeme: false,
                    analysisMethod: `${analysisMethod} [${activeStreamInfo?.quality || '720'}p via ${activeStreamInfo?.source || 'stream'}]`,
                    clips: renderedClips
                };
            }
        }

        // 1. Siapkan video sumber di folder sementara jobDir (video <= 4 menit / non-YouTube / video WA)
        let sourceInfo;
        if (videoBuffer && Buffer.isBuffer(videoBuffer)) {
            const outPath = path.join(jobDir, 'source.mp4');
            fs.writeFileSync(outPath, videoBuffer);
            sourceInfo = {
                filePath: outPath,
                platform: 'whatsapp',
                title: 'Video WhatsApp',
                sourceUrl: null
            };
        } else if (url) {
            if (onProgress) await onProgress('download');
            sourceInfo = await downloadSourceFromUrl(url, jobDir);
        } else {
            throw new Error('Tidak ada link sosmed atau video yang diberikan.');
        }

        // 2. Probe durasi & audio video
        const probe = await probeVideo(sourceInfo.filePath);
        const duration = probe.duration || 0;
        if (duration < 2) {
            throw new Error('Durasi video terlalu pendek (< 2 detik) atau file video rusak.');
        }

        // Tentukan jumlah klip default
        let targetCount = clipCount;
        if (!targetCount) {
            if (manualRanges.length > 0) targetCount = manualRanges.length;
            else if (memeMode) targetCount = 6;
            else if (duration >= 60) targetCount = 3;
            else if (duration >= 20) targetCount = 3;
            else targetCount = 1;
        }
        targetCount = Math.min(MAX_CLIPS, Math.max(1, targetCount));

        // 3. Tentukan momen klip terbaik (Prioritas: Gemini Video Vision + FFmpeg Scene Cuts!)
        if (onProgress) await onProgress('analyze');

        let selectedClips = [];
        let analysisMethod = 'AI';
        let ytCaptions = [];
        let detectedMeme = Boolean(memeMode);
        let detectedCuts = [];

        if (manualRanges.length > 0) {
            selectedClips = sanitizeAiClips(manualRanges, duration, MAX_CLIPS, { minLen: 1.2 });
            analysisMethod = 'Manual Timestamp';
            if (sourceInfo.platform === 'youtube' && withSubtitles) {
                const intel = await fetchYoutubeIntel(sourceInfo.sourceUrl);
                ytCaptions = intel.captions || [];
            }
        } else if (duration <= 240) {
            // Video <= 4 menit (TikTok, IG, FB, Shorts, Video WA, YT pendek):
            // Gemini MENONTON visual video + mendengar audio + memakai titik potong adegan FFmpeg!
            if (sourceInfo.platform === 'youtube' && withSubtitles) {
                const intel = await fetchYoutubeIntel(sourceInfo.sourceUrl);
                if (intel.title && sourceInfo.title === 'YouTube Video') sourceInfo.title = intel.title;
                ytCaptions = intel.captions || [];
            }
            try {
                const vis = await pickClipsWithGeminiVision({
                    videoPath: sourceInfo.filePath,
                    jobDir,
                    title: sourceInfo.title,
                    duration,
                    requestedCount: clipCount,
                    memeMode,
                    withSubtitles,
                    explicitSub
                });
                detectedCuts = vis.cuts || [];
                detectedMeme = Boolean(memeMode || vis.isMeme);
                if (vis.clips.length > 0) {
                    selectedClips = vis.clips;
                    analysisMethod = detectedMeme
                        ? 'Gemini Video Vision + Scene Cut (Mode Meme)'
                        : 'Gemini Video Vision + Scene Cut';
                }
            } catch (visErr) {
                console.warn('[AICLIP] Gemini Video Vision gagal, mencoba fallback:', visErr?.message || visErr);
            }

            // Fallback 1: scene cuts FFmpeg (bagus untuk kompilasi meme!)
            if (selectedClips.length === 0) {
                if (detectedCuts.length === 0) {
                    detectedCuts = await detectVisualSceneCuts(sourceInfo.filePath);
                }
                if (detectedCuts.length >= 2) {
                    selectedClips = pickClipsFromSceneCuts(detectedCuts, duration, clipCount || 5);
                    analysisMethod = 'Deteksi Perpindahan Adegan (FFmpeg Scene Cut)';
                }
            }

            // Fallback 2: Gemini Audio
            if (selectedClips.length === 0 && probe.hasAudio) {
                try {
                    selectedClips = await pickClipsWithGeminiAudio({
                        videoPath: sourceInfo.filePath,
                        jobDir,
                        title: sourceInfo.title,
                        duration,
                        count: targetCount,
                        withSubtitles
                    });
                    analysisMethod = 'Gemini AI Audio';
                } catch {}
            }

            // Fallback 3: Audio Energy Peaks
            if (selectedClips.length === 0) {
                selectedClips = await detectAudioEnergyPeaks(sourceInfo.filePath, duration, targetCount);
                analysisMethod = 'Deteksi Puncak Audio (FFmpeg)';
            }
        } else if (sourceInfo.platform === 'youtube') {
            // Video YouTube panjang (> 4 menit)
            const intel = await fetchYoutubeIntel(sourceInfo.sourceUrl);
            if (intel.title && sourceInfo.title === 'YouTube Video') sourceInfo.title = intel.title;
            ytCaptions = intel.captions || [];

            if (ytCaptions.length >= 5) {
                try {
                    selectedClips = await pickClipsWithGeminiTranscript({
                        title: sourceInfo.title,
                        duration,
                        captions: ytCaptions,
                        heatmap: intel.heatmap,
                        count: targetCount
                    });
                    analysisMethod = intel.heatmap.length > 0
                        ? 'Gemini AI + YouTube Most Replayed'
                        : 'Gemini AI + Transkrip YouTube';
                } catch (aiErr) {
                    console.warn('[AICLIP] Gemini transcript gagal, fallback ke heatmap/audio:', aiErr?.message || aiErr);
                }
            }

            if (selectedClips.length === 0 && intel.heatmap.length > 0) {
                selectedClips = pickClipsFromHeatmap(intel.heatmap, duration, targetCount);
                analysisMethod = 'YouTube Most Replayed (Heatmap)';
            }

            if (selectedClips.length === 0 && probe.hasAudio && duration <= 600) {
                try {
                    selectedClips = await pickClipsWithGeminiAudio({
                        videoPath: sourceInfo.filePath,
                        jobDir,
                        title: sourceInfo.title,
                        duration,
                        count: targetCount,
                        withSubtitles: withSubtitles && ytCaptions.length === 0
                    });
                    analysisMethod = 'Gemini AI Audio';
                } catch {}
            }

            if (selectedClips.length === 0) {
                selectedClips = await detectAudioEnergyPeaks(sourceInfo.filePath, duration, targetCount);
                analysisMethod = 'Deteksi Puncak Audio (FFmpeg)';
            }
        } else {
            // Non-YouTube > 4 menit
            if (probe.hasAudio && duration <= 600) {
                try {
                    selectedClips = await pickClipsWithGeminiAudio({
                        videoPath: sourceInfo.filePath,
                        jobDir,
                        title: sourceInfo.title,
                        duration,
                        count: targetCount,
                        withSubtitles
                    });
                    analysisMethod = 'Gemini AI Audio';
                } catch {}
            }
            if (selectedClips.length === 0) {
                selectedClips = await detectAudioEnergyPeaks(sourceInfo.filePath, duration, targetCount);
                analysisMethod = 'Deteksi Puncak Audio (FFmpeg)';
            }
        }

        if (selectedClips.length === 0) {
            throw new Error('Tidak dapat menemukan segmen klip yang cocok pada video ini.');
        }

        // Untuk kompilasi meme, matikan subtitle otomatis (supaya mentahan meme bersih) kecuali user eksplisit ketik "sub"
        const finalWithSubtitles = (detectedMeme && !explicitSub) ? false : withSubtitles;

        // 4. Render semua klip via FFmpeg sesuai ukuran 9:16 atau 1:1
        if (onProgress) await onProgress('render', selectedClips.length);

        const renderedClips = [];
        for (let i = 0; i < selectedClips.length; i++) {
            const seg = selectedClips[i];
            const subsForClip = (seg.subtitles && seg.subtitles.length > 0) ? seg.subtitles : ytCaptions;
            const rendered = await renderClip({
                sourcePath: sourceInfo.filePath,
                jobDir,
                index: i,
                start: seg.start,
                end: seg.end,
                ratio,
                fitMode,
                hasAudio: probe.hasAudio,
                subtitles: subsForClip,
                withSubtitles: finalWithSubtitles
            });

            renderedClips.push({
                index: i + 1,
                start: seg.start,
                end: seg.end,
                startLabel: formatTime(seg.start),
                endLabel: formatTime(seg.end),
                durationSec: Math.max(1, Math.round(seg.end - seg.start)),
                title: seg.title,
                reason: seg.reason,
                score: seg.score,
                ...rendered
            });
        }

        return {
            jobDir,
            platform: sourceInfo.platform,
            title: sourceInfo.title,
            sourceUrl: sourceInfo.sourceUrl,
            sourceDuration: Math.round(duration),
            ratio,
            fitMode,
            isMeme: detectedMeme,
            analysisMethod,
            clips: renderedClips
        };
    } catch (err) {
        cleanupJobDir(jobDir);
        throw err;
    }
}

module.exports = {
    TEMP_ROOT,
    createAiClips,
    cleanupJobDir,
    sweepStaleJobs,
    parseAiclipArgs,
    parseTimestamp,
    formatTime,
    detectPlatform,
    probeVideo,
    fetchYoutubeIntel,
    pickClipsFromHeatmap,
    detectAudioEnergyPeaks,
    renderClip
};
