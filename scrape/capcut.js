const CAPCUT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function fetchText(url, headers = {}, timeoutMs = 20000) {
    if (typeof fetch === 'function') {
        const res = await fetch(url, {
            headers,
            redirect: 'follow',
            signal: AbortSignal.timeout(timeoutMs)
        });
        const text = await res.text();
        return { status: res.status, finalUrl: res.url, data: text };
    }
    const axios = require('axios');
    const res = await axios.get(url, {
        headers,
        timeout: timeoutMs,
        maxRedirects: 8,
        validateStatus: () => true
    });
    return {
        status: res.status,
        finalUrl: res.request?.res?.responseUrl || url,
        data: typeof res.data === 'string' ? res.data : String(res.data || '')
    };
}

async function fetchJson(url, headers = {}, timeoutMs = 20000) {
    const res = await fetchText(url, { Accept: 'application/json', ...headers }, timeoutMs);
    let json = null;
    try {
        json = JSON.parse(res.data);
    } catch {}
    return { status: res.status, json, raw: res.data };
}

async function downloadVideoBuffer(url, timeoutMs = 45000) {
    if (!url) return null;
    const headers = {
        'User-Agent': CAPCUT_UA,
        'Referer': 'https://www.capcut.com/',
        'Accept': '*/*'
    };
    if (typeof fetch === 'function') {
        const res = await fetch(url, {
            headers,
            redirect: 'follow',
            signal: AbortSignal.timeout(timeoutMs)
        });
        if (!res.ok) throw new Error(`Gagal mengunduh file video CapCut (HTTP ${res.status}).`);
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length < 4096) throw new Error('File video CapCut terlalu kecil atau tidak valid.');
        return buf;
    }
    const axios = require('axios');
    const res = await axios.get(url, {
        headers,
        responseType: 'arraybuffer',
        timeout: timeoutMs
    });
    const buf = Buffer.from(res.data);
    if (buf.length < 4096) throw new Error('File video CapCut terlalu kecil atau tidak valid.');
    return buf;
}

function decodeHtmlEntities(str) {
    return String(str || '')
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .trim();
}

function extractCapcutUrl(input) {
    const raw = String(input || '').trim();
    const match = raw.match(/https?:\/\/[^\s"'<>]*capcut\.com[^\s"'<>]*/i);
    return match ? match[0].replace(/[),.;!?]+$/, '') : null;
}

function formatDurationMs(ms) {
    const sec = Math.round(Number(ms || 0) / 1000);
    if (!sec || sec < 0) return '-';
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return m > 0 ? `${m}m ${s}d` : `${s} detik`;
}

function formatCount(val) {
    if (val === undefined || val === null || val === '') return '';
    if (typeof val === 'number') return val > 0 ? val.toLocaleString('id-ID') : '';
    return String(val).trim();
}

function extractTemplateDetail(html) {
    if (!html || typeof html !== 'string') return null;

    const routerMatch = html.match(/<script[^>]*id="__MODERN_ROUTER_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
    if (routerMatch?.[1]) {
        try {
            const parsed = JSON.parse(routerMatch[1]);
            const loaderData = parsed?.loaderData || {};
            for (const entry of Object.values(loaderData)) {
                const td = entry?.templateDetail || entry?.data?.templateDetail;
                if (td && (td.videoUrl || td.structuredData?.contentUrl)) {
                    return {
                        title: td.title || td.shortTitle || td.tagTitle || 'CapCut Template',
                        desc: td.desc || '',
                        author: td.author?.name || td.author?.nickName || td.author?.nickname || '',
                        videoUrl: td.videoUrl || td.structuredData?.contentUrl,
                        coverUrl: td.coverUrl || td.structuredData?.thumbnailUrl?.[0] || '',
                        width: Number(td.videoWidth || td.structuredData?.width || 0),
                        height: Number(td.videoHeight || td.structuredData?.height || 0),
                        ratio: td.videoRatio || '',
                        durationMs: Number(td.templateDuration || td.structuredData?.duration || 0),
                        usageAmount: Number(td.usageAmount || 0),
                        likeAmount: Number(td.likeAmount || 0),
                        playAmount: Number(td.playAmount || 0),
                        templateId: String(td.templateId || '')
                    };
                }
            }
        } catch {}
    }

    const vodMatch = html.match(/https?:\/\/[^"'\s<>]+capcutvod\.com[^"'\s<>]+/i);
    if (vodMatch?.[0]) {
        const ogTitle = (html.match(/property="og:title"[^>]*content="([^"]+)"/i) || [])[1] || 'CapCut Template';
        return {
            title: decodeHtmlEntities(ogTitle).replace(/^CapCut template:\s*/i, ''),
            desc: '',
            author: '',
            videoUrl: decodeHtmlEntities(vodMatch[0]),
            coverUrl: '',
            width: 0,
            height: 0,
            ratio: '',
            durationMs: 0,
            usageAmount: 0,
            likeAmount: 0,
            playAmount: 0,
            templateId: ''
        };
    }

    return null;
}

async function fetchViaNexray(cleanUrl, { downloadBuffer = true } = {}) {
    const endpoint = `https://api.nexray.eu.cc/downloader/capcut?url=${encodeURIComponent(cleanUrl)}`;
    const { status, json } = await fetchJson(endpoint, { 'User-Agent': CAPCUT_UA }, 20000);
    if (status !== 200 || !json?.status || !json?.result) {
        throw new Error(json?.message || `Nexray HTTP ${status}`);
    }

    const r = json.result;
    const videoUrl = r.url || r.video_url || r.video;
    if (!videoUrl) {
        throw new Error('URL video tidak ditemukan pada respons Nexray.');
    }

    const videoBuffer = downloadBuffer ? await downloadVideoBuffer(videoUrl) : null;
    const rawDuration = String(r.duration || '').replace(/\s*seconds?/i, ' detik').trim();

    return {
        status: true,
        noWatermark: true,
        provider: 'nexray-nowm',
        title: String(r.title || 'CapCut Template').trim(),
        desc: '',
        author: r.author?.fullname || r.author?.name || '',
        videoUrl,
        videoBuffer,
        thumbnail: r.cover || '',
        quality: 'HD (Tanpa Watermark)',
        duration: rawDuration || '-',
        usageText: formatCount(r.stats?.usage),
        likeText: formatCount(r.stats?.likes),
        templateId: String(r.id || '')
    };
}

async function fetchViaDirectCapcut(cleanUrl, { downloadBuffer = true } = {}) {
    const { status, finalUrl, data: html } = await fetchText(cleanUrl, {
        'User-Agent': CAPCUT_UA,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7'
    });

    if (status >= 400) {
        throw new Error(`CapCut mengembalikan HTTP ${status}.`);
    }

    const detail = extractTemplateDetail(html);
    if (!detail || !detail.videoUrl) {
        throw new Error('Video template CapCut tidak ditemukan. Pastikan link mengarah ke template publik CapCut.');
    }

    const quality = detail.width && detail.height
        ? `${detail.width}x${detail.height}${detail.ratio ? ` (${detail.ratio})` : ''}`
        : (detail.ratio || 'HD');

    const videoBuffer = downloadBuffer ? await downloadVideoBuffer(detail.videoUrl) : null;

    return {
        status: true,
        noWatermark: false,
        provider: 'capcut-direct',
        title: detail.title,
        desc: detail.desc,
        author: detail.author,
        videoUrl: detail.videoUrl,
        videoBuffer,
        thumbnail: detail.coverUrl,
        quality,
        duration: formatDurationMs(detail.durationMs),
        usageText: formatCount(detail.usageAmount),
        likeText: formatCount(detail.likeAmount),
        templateId: detail.templateId,
        canonicalUrl: finalUrl
    };
}

async function downloadCapcutTemplate(inputUrl, { downloadBuffer = true } = {}) {
    const cleanUrl = extractCapcutUrl(inputUrl);
    if (!cleanUrl) {
        return { status: false, msg: 'Link CapCut tidak valid. Pastikan memakai tautan dari capcut.com.' };
    }

    const errors = [];

    // 1. Prioritas utama: stream HD tanpa watermark (v16-cc.capcut.com via Nexray)
    try {
        return await fetchViaNexray(cleanUrl, { downloadBuffer });
    } catch (err) {
        errors.push(`NoWM: ${err?.message || err}`);
    }

    // 2. Fallback: ambil langsung dari halaman resmi CapCut
    try {
        return await fetchViaDirectCapcut(cleanUrl, { downloadBuffer });
    } catch (err) {
        errors.push(`Direct: ${err?.message || err}`);
    }

    return { status: false, msg: errors.join(' | ') };
}

module.exports = {
    downloadCapcutTemplate,
    extractCapcutUrl
};
