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

function extractTemplateDetail(html) {
    if (!html || typeof html !== 'string') return null;

    // 1. JSON resmi di <script id="__MODERN_ROUTER_DATA__">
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

    // 2. Fallback: ekstrak langsung URL capcutvod.com + og:title dari HTML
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

async function downloadCapcutTemplate(inputUrl, { downloadBuffer = true } = {}) {
    const cleanUrl = extractCapcutUrl(inputUrl);
    if (!cleanUrl) {
        return { status: false, msg: 'Link CapCut tidak valid. Pastikan memakai tautan dari capcut.com.' };
    }

    try {
        const { status, finalUrl, data: html } = await fetchText(cleanUrl, {
            'User-Agent': CAPCUT_UA,
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7'
        });

        if (status >= 400) {
            return { status: false, msg: `CapCut mengembalikan HTTP ${status}.` };
        }

        const detail = extractTemplateDetail(html);
        if (!detail || !detail.videoUrl) {
            return { status: false, msg: 'Video template CapCut tidak ditemukan. Pastikan link mengarah ke template publik CapCut.' };
        }

        const quality = detail.width && detail.height
            ? `${detail.width}x${detail.height}${detail.ratio ? ` (${detail.ratio})` : ''}`
            : (detail.ratio || 'HD');

        let videoBuffer = null;
        if (downloadBuffer) {
            videoBuffer = await downloadVideoBuffer(detail.videoUrl);
        }

        return {
            status: true,
            title: detail.title,
            desc: detail.desc,
            author: detail.author,
            videoUrl: detail.videoUrl,
            videoBuffer,
            thumbnail: detail.coverUrl,
            quality,
            duration: formatDurationMs(detail.durationMs),
            usageAmount: detail.usageAmount,
            likeAmount: detail.likeAmount,
            playAmount: detail.playAmount,
            templateId: detail.templateId,
            canonicalUrl: finalUrl
        };
    } catch (err) {
        return { status: false, msg: err?.message || String(err) };
    }
}

module.exports = {
    downloadCapcutTemplate,
    extractCapcutUrl
};
