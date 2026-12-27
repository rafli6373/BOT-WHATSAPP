const YT_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
    'Cookie': 'CONSENT=YES+cb.20210328-17-p0.en+FX+999; SOCS=CAISNQgDEitib3FfaWRlbnRpdHlmcm9udGVuZHVpc2VydmVyXzIwMjMwODI5LjA3X3AxGgJlbiACGgYIgJnPpwY'
};

async function fetchHtml(url, timeoutMs = 15000) {
    if (typeof fetch === 'function') {
        const res = await fetch(url, {
            headers: YT_HEADERS,
            redirect: 'follow',
            signal: AbortSignal.timeout(timeoutMs)
        });
        const text = await res.text();
        return { status: res.status, data: text };
    }
    const axios = require('axios');
    const res = await axios.get(url, {
        headers: YT_HEADERS,
        timeout: timeoutMs,
        validateStatus: () => true
    });
    return { status: res.status, data: typeof res.data === 'string' ? res.data : String(res.data || '') };
}

async function fetchBuffer(url, timeoutMs = 12000) {
    if (!url) return null;
    try {
        if (typeof fetch === 'function') {
            const res = await fetch(url, {
                headers: { 'User-Agent': YT_HEADERS['User-Agent'], 'Accept': 'image/*,*/*;q=0.8' },
                redirect: 'follow',
                signal: AbortSignal.timeout(timeoutMs)
            });
            if (!res.ok) return null;
            const ct = String(res.headers.get('content-type') || '').toLowerCase();
            if (ct && !ct.startsWith('image/')) return null;
            const buf = Buffer.from(await res.arrayBuffer());
            return buf.length > 256 ? buf : null;
        }
        const axios = require('axios');
        const res = await axios.get(url, {
            responseType: 'arraybuffer',
            timeout: timeoutMs,
            headers: { 'User-Agent': YT_HEADERS['User-Agent'], 'Accept': 'image/*,*/*;q=0.8' }
        });
        const ct = String(res.headers?.['content-type'] || '').toLowerCase();
        if (ct && !ct.startsWith('image/')) return null;
        const buf = Buffer.from(res.data);
        return buf.length > 256 ? buf : null;
    } catch {
        return null;
    }
}

function extractYtInitialData(html) {
    if (!html || typeof html !== 'string') return null;
    const match = html.match(/var\s+ytInitialData\s*=\s*(\{.+?\});<\/script>/s)
        || html.match(/window\["ytInitialData"\]\s*=\s*(\{.+?\});<\/script>/s);
    if (!match || !match[1]) return null;
    try {
        return JSON.parse(match[1]);
    } catch {
        return null;
    }
}

function cleanSpaces(str) {
    return String(str || '').replace(/\u00A0/g, ' ').replace(/\s+/g, ' ').trim();
}

function getText(node) {
    if (!node) return '';
    if (typeof node === 'string') return cleanSpaces(node);
    if (typeof node.content === 'string') return cleanSpaces(node.content);
    if (typeof node.simpleText === 'string') return cleanSpaces(node.simpleText);
    if (Array.isArray(node.runs)) return cleanSpaces(node.runs.map(r => r.text || '').join(''));
    return '';
}

function buildDirectVideosUrl(query) {
    const raw = String(query || '').trim();
    if (!raw) return null;

    if (/^https?:\/\//i.test(raw)) {
        try {
            const u = new URL(raw);
            if (/youtube\.com$/i.test(u.hostname)) {
                const cleanPath = u.pathname.replace(/\/+(videos|featured|shorts|streams|playlists|community|about)?\/?$/i, '');
                if (cleanPath && cleanPath !== '/') {
                    return `https://www.youtube.com${cleanPath}/videos`;
                }
            }
        } catch {
            return null;
        }
    }

    if (/^UC[A-Za-z0-9_-]{22}$/.test(raw)) {
        return `https://www.youtube.com/channel/${raw}/videos`;
    }

    if (/^@?[A-Za-z0-9._-]{3,40}$/.test(raw)) {
        const handle = raw.startsWith('@') ? raw : `@${raw}`;
        return `https://www.youtube.com/${handle}/videos`;
    }

    return null;
}

async function searchChannelTarget(query) {
    const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&sp=EgIQAg%3D%3D`;
    const { status, data: html } = await fetchHtml(searchUrl);
    if (status !== 200) return null;

    const initialData = extractYtInitialData(html);
    const sections = initialData?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];
    for (const sec of sections) {
        const items = sec?.itemSectionRenderer?.contents || [];
        for (const item of items) {
            const ch = item?.channelRenderer;
            if (!ch) continue;
            const canonical = ch.navigationEndpoint?.browseEndpoint?.canonicalBaseUrl;
            const basePath = canonical || (ch.channelId ? `/channel/${ch.channelId}` : null);
            if (!basePath) continue;

            // Di channelRenderer YouTube modern, subscriberCountText kadang berisi @handle dan videoCountText berisi jumlah subscriber
            const fieldA = getText(ch.subscriberCountText);
            const fieldB = getText(ch.videoCountText);
            let fallbackSubs = '';
            let fallbackHandle = '';
            for (const f of [fieldA, fieldB]) {
                if (f.startsWith('@')) fallbackHandle = f;
                else if (/subscriber|pelanggan/i.test(f)) fallbackSubs = f;
            }

            return {
                videosUrl: `https://www.youtube.com${basePath.replace(/\/+$/, '')}/videos`,
                fallbackHandle,
                fallbackSubs
            };
        }
    }
    return null;
}

function parseHeaderStats(data, meta, fallback = {}) {
    let handle = fallback.fallbackHandle || '';
    let subscriberCount = fallback.fallbackSubs || '';
    let videoCount = '';

    const vanity = String(meta?.vanityChannelUrl || '');
    const vanityMatch = vanity.match(/\/(@[A-Za-z0-9._-]+)/);
    if (!handle && vanityMatch) handle = vanityMatch[1];

    const pageHeader = data?.header?.pageHeaderRenderer?.content?.pageHeaderViewModel;
    const rows = pageHeader?.metadata?.contentMetadataViewModel?.metadataRows || [];
    for (const row of rows) {
        for (const part of (row.metadataParts || [])) {
            const txt = getText(part.text);
            const label = cleanSpaces(part.accessibilityLabel || '');

            if (!handle && txt.startsWith('@')) {
                handle = txt;
                continue;
            }

            if (label) {
                const parts = label.split(/,\s+/).map(s => cleanSpaces(s)).filter(Boolean);
                for (const p of parts) {
                    if (!subscriberCount && /subscriber|pelanggan/i.test(p)) subscriberCount = p;
                    else if (!videoCount && /\bvideo\b/i.test(p)) videoCount = p;
                }
            }

            if ((!subscriberCount || !videoCount) && Array.isArray(part.text?.attachmentRuns) && part.text.attachmentRuns.length > 0) {
                const splitIdx = part.text.attachmentRuns[0]?.startIndex;
                const rawContent = String(part.text?.content || '');
                if (typeof splitIdx === 'number' && splitIdx > 0 && splitIdx < rawContent.length) {
                    const left = cleanSpaces(rawContent.slice(0, splitIdx));
                    const right = cleanSpaces(rawContent.slice(splitIdx));
                    if (!subscriberCount && left) subscriberCount = `${left} subscriber`;
                    if (!videoCount && right) videoCount = `${right} video`;
                }
            }

            if (!subscriberCount && /subscriber|pelanggan/i.test(txt)) subscriberCount = txt;
            if (!videoCount && /\bvideo\b/i.test(txt)) videoCount = txt;
        }
    }

    const c4 = data?.header?.c4TabHeaderRenderer;
    if (c4) {
        if (!handle && c4.channelHandleText) handle = getText(c4.channelHandleText);
        if (!subscriberCount && c4.subscriberCountText) subscriberCount = getText(c4.subscriberCountText);
        if (!videoCount && c4.videosCountText) videoCount = getText(c4.videosCountText);
    }

    return {
        handle: handle || '-',
        subscriberCount: subscriberCount || '-',
        videoCount: videoCount || '-'
    };
}

function parseVideoFromLockup(vm) {
    if (!vm || !vm.contentId) return null;
    const videoId = vm.contentId;
    const title = getText(vm.metadata?.lockupMetadataViewModel?.title) || 'Tanpa judul';

    let duration = '-';
    const overlays = vm.contentImage?.thumbnailViewModel?.overlays || [];
    for (const ov of overlays) {
        const badges = ov?.thumbnailBottomOverlayViewModel?.badges || [];
        for (const b of badges) {
            const t = cleanSpaces(b?.thumbnailBadgeViewModel?.text || '');
            if (t) {
                duration = t;
                break;
            }
        }
        if (duration !== '-') break;
    }

    let viewCount = '-';
    let publishedTime = '-';
    const rows = vm.metadata?.lockupMetadataViewModel?.metadata?.contentMetadataViewModel?.metadataRows || [];
    for (const row of rows) {
        const parts = row.metadataParts || [];
        for (const part of parts) {
            const label = cleanSpaces(part.accessibilityLabel || '');
            const txt = getText(part.text);
            const candidate = label || txt;
            if (!candidate) continue;

            if (viewCount === '-' && (/ditonton|views?|menonton/i.test(candidate) || part.leadingIcon?.name === 'PLAY_ARROW_OUTLINED')) {
                viewCount = candidate;
            } else if (publishedTime === '-' && /lalu|ago|streaming|tayang|jam|hari|minggu|bln|bulan|thn|tahun|menit|detik/i.test(candidate)) {
                publishedTime = txt || candidate;
            }
        }
    }

    return {
        videoId,
        title,
        duration,
        viewCount,
        publishedTime,
        videoUrl: `https://www.youtube.com/watch?v=${videoId}`
    };
}

function parseVideoFromRenderer(vr) {
    if (!vr || !vr.videoId) return null;
    return {
        videoId: vr.videoId,
        title: getText(vr.title) || 'Tanpa judul',
        duration: getText(vr.lengthText) || 'LIVE',
        viewCount: getText(vr.viewCountText) || getText(vr.shortViewCountText) || '-',
        publishedTime: getText(vr.publishedTimeText) || '-',
        videoUrl: `https://www.youtube.com/watch?v=${vr.videoId}`
    };
}

function parseLatestVideos(data, limit = 5) {
    const videos = [];
    const seen = new Set();

    const pushVideo = (v) => {
        if (!v || !v.videoId || seen.has(v.videoId)) return;
        seen.add(v.videoId);
        videos.push(v);
    };

    const tabs = data?.contents?.twoColumnBrowseResultsRenderer?.tabs || [];
    for (const tab of tabs) {
        const gridContents = tab?.tabRenderer?.content?.richGridRenderer?.contents || [];
        for (const item of gridContents) {
            if (videos.length >= limit) break;
            const content = item?.richItemRenderer?.content;
            if (content?.lockupViewModel) {
                pushVideo(parseVideoFromLockup(content.lockupViewModel));
            } else if (content?.videoRenderer) {
                pushVideo(parseVideoFromRenderer(content.videoRenderer));
            }
        }
        if (videos.length >= limit) break;
    }

    return videos.slice(0, limit);
}

async function youtubeStalk(query, videoLimit = 5) {
    const cleaned = String(query || '').trim();
    if (!cleaned) {
        throw new Error('Masukkan username atau nama channel YouTube.');
    }

    let initialData = null;
    let fallbackInfo = {};

    const directUrl = buildDirectVideosUrl(cleaned);
    if (directUrl) {
        const { status, data: html } = await fetchHtml(directUrl);
        if (status === 200) {
            const parsed = extractYtInitialData(html);
            if (parsed?.metadata?.channelMetadataRenderer) {
                initialData = parsed;
            }
        }
    }

    if (!initialData) {
        const found = await searchChannelTarget(cleaned);
        if (found?.videosUrl) {
            fallbackInfo = found;
            const { status, data: html } = await fetchHtml(found.videosUrl);
            if (status === 200) {
                const parsed = extractYtInitialData(html);
                if (parsed?.metadata?.channelMetadataRenderer) {
                    initialData = parsed;
                }
            }
        }
    }

    const meta = initialData?.metadata?.channelMetadataRenderer;
    if (!meta) {
        return { status: false, message: 'Channel YouTube tidak ditemukan.' };
    }

    const stats = parseHeaderStats(initialData, meta, fallbackInfo);
    const thumbs = meta.avatar?.thumbnails || [];
    let avatarUrl = thumbs[thumbs.length - 1]?.url || '';
    if (avatarUrl.startsWith('//')) avatarUrl = `https:${avatarUrl}`;

    const channelUrl = (meta.vanityChannelUrl || '').replace(/^http:\/\//i, 'https://')
        || (meta.externalId ? `https://www.youtube.com/channel/${meta.externalId}` : '');

    const latestVideos = parseLatestVideos(initialData, videoLimit);
    const avatarBuffer = await fetchBuffer(avatarUrl);

    return {
        status: true,
        channel: {
            title: cleanSpaces(meta.title) || cleaned,
            username: stats.handle !== '-' ? `${cleanSpaces(meta.title)} (${stats.handle})` : (cleanSpaces(meta.title) || cleaned),
            handle: stats.handle,
            channelId: meta.externalId || '-',
            subscriberCount: stats.subscriberCount,
            videoCount: stats.videoCount,
            description: cleanSpaces(meta.description) || '-',
            channelUrl: channelUrl || '-',
            avatarUrl,
            avatarBuffer
        },
        latestVideos
    };
}

module.exports = { youtubeStalk };
