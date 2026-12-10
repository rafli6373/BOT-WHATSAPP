/**
 * threads | www.threads.com / www.threads.net
 * Multi-provider Threads downloader dengan auto-resolve link /share/ & failover anti-500:
 *  1) threadsdl.app API (dengan retry otomatis saat 5xx + URL canonical)
 *  2) api.nexray.eu.cc/downloader/threads (fallback foto, carousel, & video)
 *  3) Direct threads.com HTML JSON parser (fallback langsung tanpa API pihak ketiga)
 */
const axios = require('axios');

const THREADSDL_API = 'https://www.threadsdl.app/api/threads';
const NEXRAY_THREADS_API = 'https://api.nexray.eu.cc/downloader/threads';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function buildBasePost({ id = null, code = null, text = '', username = null, fullname = null, avatar = null, verified = null, media = [] } = {}) {
    return {
        id,
        code,
        text: String(text || '').trim(),
        created: null,
        author: {
            name: fullname || username || null,
            handle: username || null,
            verified,
            avatar,
        },
        metrics: {
            likes: null,
            replies: null,
            reposts: null,
            quotes: null,
            reshares: null,
        },
        media,
        links: String(text || '').match(/https?:\/\/[^\s]+/g) || [],
        mentions: [],
    };
}

function cleanThreadsUrl(rawUrl) {
    try {
        const u = new URL(rawUrl);
        if (/threads\.(com|net)$/i.test(u.hostname)) {
            u.hostname = 'www.threads.com';
            u.search = '';
            u.hash = '';
        }
        return u.toString().replace(/\/+$/, '');
    } catch {
        return String(rawUrl || '').trim();
    }
}

function extractPostCode(url) {
    const m = String(url || '').match(/\/(?:post|t)\/([A-Za-z0-9_-]+)/i);
    return m ? m[1] : null;
}

const threads = {
    /**
     * Main entry point - download Threads post data
     * @param {string} target - Threads URL or share code
     * @param {object} options - { related: boolean }
     * @returns {{ success: boolean, result: object|string }}
     */
    get: async function (target, options = {}) {
        const errors = [];
        try {
            const initialUrl = this._buildUrl(target);
            const resolvedUrl = await this._resolveUrl(initialUrl);
            const urlsToTry = [...new Set([resolvedUrl, cleanThreadsUrl(initialUrl), initialUrl].filter(Boolean))];

            // 1. Provider Utama: threadsdl.app (mendukung multi-post/thread chain & carousel, retry otomatis saat 5xx)
            for (const candidateUrl of urlsToTry.slice(0, 2)) {
                for (let attempt = 1; attempt <= 2; attempt++) {
                    try {
                        const post = await this._fetchThreadsDl(candidateUrl);
                        if (post && (post.media.length > 0 || post.text)) {
                            return {
                                success: true,
                                result: {
                                    url: resolvedUrl,
                                    post,
                                    thread: [post],
                                    count: 1,
                                    provider: 'threadsdl.app'
                                }
                            };
                        }
                    } catch (err) {
                        const status = err?.response?.status;
                        errors.push(`threadsdl(${attempt}): ${status ? `HTTP ${status}` : err.message}`);
                        if (attempt < 2 && (!status || status >= 500 || status === 429)) {
                            await sleep(1200);
                            continue;
                        }
                        break;
                    }
                }
            }

            // 2. Fallback 1: api.nexray.eu.cc/downloader/threads
            for (const candidateUrl of urlsToTry.slice(0, 2)) {
                try {
                    const post = await this._fetchNexray(candidateUrl);
                    if (post && (post.media.length > 0 || post.text)) {
                        return {
                            success: true,
                            result: {
                                url: resolvedUrl,
                                post,
                                thread: [post],
                                count: 1,
                                provider: 'nexray'
                            }
                        };
                    }
                } catch (err) {
                    errors.push(`nexray: ${err.message}`);
                }
            }

            // 3. Fallback 2: Direct threads.com HTML JSON parser (tanpa API pihak ketiga)
            try {
                const post = await this._fetchDirectHtml(resolvedUrl);
                if (post && (post.media.length > 0 || post.text)) {
                    return {
                        success: true,
                        result: {
                            url: resolvedUrl,
                            post,
                            thread: [post],
                            count: 1,
                            provider: 'direct-html'
                        }
                    };
                }
            } catch (err) {
                errors.push(`direct: ${err.message}`);
            }

            throw new Error(errors.join(' | ') || 'Data post Threads tidak ditemukan.');
        } catch (e) {
            console.error('[threads scraper]', e.message);
            return { success: false, result: e.message };
        }
    },

    /**
     * Normalize URL dari berbagai format input (tetap pakai threads.com canonical)
     */
    _buildUrl: function (target) {
        const str = String(target || '').trim();

        if (/^https?:\/\//i.test(str)) {
            return str.replace(/threads\.net/i, 'threads.com');
        }

        const postMatch = str.match(/@([A-Za-z0-9_.]+)\/post\/([A-Za-z0-9_-]+)/);
        if (postMatch) return `https://www.threads.com/@${postMatch[1]}/post/${postMatch[2]}`;

        const shareMatch = str.match(/(?:threads\.(?:com|net)\/?)?(?:share\/)?([A-Za-z0-9_-]{6,})/);
        if (shareMatch) return `https://www.threads.com/share/${shareMatch[1]}`;

        return `https://www.threads.com/share/${str}`;
    },

    /**
     * Follow redirect pada link /share/... atau /t/... agar menjadi URL post asli /@user/post/<code>
     */
    _resolveUrl: async function (url) {
        const clean = cleanThreadsUrl(url);
        if (!/\/(?:share|t)\//i.test(clean)) return clean;

        try {
            const res = await axios.get(clean, {
                headers: {
                    'User-Agent': UA,
                    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                    'Sec-Fetch-Mode': 'navigate',
                },
                maxRedirects: 10,
                timeout: 15000,
                validateStatus: () => true,
            });
            const finalUrl = res.request?.res?.responseUrl || res.headers?.location || clean;
            return cleanThreadsUrl(finalUrl);
        } catch {
            return clean;
        }
    },

    _fetchThreadsDl: async function (url) {
        const res = await axios.post(THREADSDL_API, { url }, {
            headers: {
                'Content-Type': 'application/json',
                'User-Agent': UA,
                'Origin': 'https://www.threadsdl.app',
                'Referer': 'https://www.threadsdl.app/',
            },
            timeout: 25000,
            validateStatus: () => true,
        });

        if (res.status !== 200) {
            const err = new Error(`HTTP ${res.status}: ${res.data?.error || 'Server error'}`);
            err.response = { status: res.status };
            throw err;
        }

        const data = res.data;
        if (!data || (!data.medias && !data.text)) {
            throw new Error('Respons tidak valid');
        }

        const post = this._convertPost(data);
        if (!post.media.length && !post.text) {
            throw new Error('Media kosong');
        }
        return post;
    },

    _fetchNexray: async function (url) {
        const res = await axios.get(`${NEXRAY_THREADS_API}?url=${encodeURIComponent(url)}`, {
            headers: { 'User-Agent': UA },
            timeout: 20000,
            validateStatus: () => true,
        });

        const payload = res.data;
        if (res.status !== 200 || !payload?.status || !payload?.result) {
            throw new Error(payload?.error || `HTTP ${res.status}`);
        }

        const d = payload.result;
        const items = Array.isArray(d.data) ? d.data : [];
        const media = [];

        for (const item of items) {
            if (!item?.url) continue;
            const isVid = String(item.type || '').toLowerCase().includes('video');
            media.push({
                type: isVid ? 'video' : 'photo',
                url: item.url,
                poster: item.thumbnail || null,
                width: 0,
                height: 0,
            });
        }

        return buildBasePost({
            id: d.id || null,
            code: d.id || extractPostCode(url),
            text: d.title || '',
            username: d.author?.username || null,
            fullname: d.author?.fullname || null,
            verified: d.author?.verified ?? null,
            media,
        });
    },

    _fetchDirectHtml: async function (url) {
        const res = await axios.get(url, {
            headers: {
                'User-Agent': UA,
                'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                'Accept-Language': 'en-US,en;q=0.9',
                'Sec-Fetch-Mode': 'navigate',
                'Sec-Fetch-Site': 'none',
                'Sec-Fetch-Dest': 'document',
            },
            maxRedirects: 8,
            timeout: 20000,
            validateStatus: () => true,
        });
        if (res.status !== 200 || typeof res.data !== 'string') {
            throw new Error(`HTTP ${res.status}`);
        }

        const html = res.data;
        const targetCode = extractPostCode(res.request?.res?.responseUrl || url);
        const scriptRx = /<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/g;
        let m;
        let matchedPost = null;

        const walk = (obj) => {
            if (!obj || typeof obj !== 'object' || matchedPost) return;
            if (Array.isArray(obj)) {
                for (const item of obj) walk(item);
                return;
            }
            if (targetCode && obj.code === targetCode && (obj.user || obj.caption || obj.image_versions2 || obj.video_versions || obj.carousel_media)) {
                matchedPost = obj;
                return;
            }
            for (const k of Object.keys(obj)) walk(obj[k]);
        };

        while ((m = scriptRx.exec(html)) !== null) {
            if (targetCode && !m[1].includes(targetCode)) continue;
            try { walk(JSON.parse(m[1])); } catch {}
            if (matchedPost) break;
        }

        if (!matchedPost) throw new Error('Payload post tidak ditemukan di HTML Threads');

        const media = [];
        const pushMediaFromObj = (obj) => {
            if (!obj || typeof obj !== 'object') return;
            if (Array.isArray(obj.carousel_media) && obj.carousel_media.length > 0) {
                for (const cm of obj.carousel_media) pushMediaFromObj(cm);
                return;
            }
            if (Array.isArray(obj.video_versions) && obj.video_versions.length > 0 && obj.video_versions[0]?.url) {
                const best = obj.video_versions[0];
                media.push({
                    type: 'video',
                    url: best.url,
                    poster: obj.image_versions2?.candidates?.[0]?.url || null,
                    width: best.width || obj.original_width || 0,
                    height: best.height || obj.original_height || 0,
                });
            } else if (Array.isArray(obj.image_versions2?.candidates) && obj.image_versions2.candidates.length > 0) {
                const best = obj.image_versions2.candidates[0];
                if (best?.url) {
                    media.push({
                        type: 'photo',
                        url: best.url,
                        width: best.width || obj.original_width || 0,
                        height: best.height || obj.original_height || 0,
                    });
                }
            }
        };

        pushMediaFromObj(matchedPost);
        if (media.length === 0) {
            const shareInfo = matchedPost.text_post_app_info?.share_info || {};
            pushMediaFromObj(shareInfo.quoted_post);
            pushMediaFromObj(shareInfo.reposted_post);
        }

        return buildBasePost({
            id: matchedPost.pk || matchedPost.id || null,
            code: matchedPost.code || targetCode,
            text: matchedPost.caption?.text || '',
            username: matchedPost.user?.username || null,
            fullname: matchedPost.user?.full_name || null,
            avatar: matchedPost.user?.profile_pic_url || null,
            verified: matchedPost.user?.is_verified ?? null,
            media,
        });
    },

    /**
     * Convert threadsdl.app response format ke format Furina.js
     */
    _convertPost: function (data) {
        const media = [];

        if (data.medias && Array.isArray(data.medias)) {
            for (const item of data.medias) {
                if (item.mediaType === 2 && item.videos && item.videos.length > 0) {
                    const bestVideo = item.videos[0];
                    media.push({
                        type: 'video',
                        url: bestVideo.url,
                        poster: item.cover || null,
                        width: item.width || bestVideo.width || 0,
                        height: item.height || bestVideo.height || 0,
                    });
                } else if (item.mediaType === 1 && item.images && item.images.length > 0) {
                    const bestImage = item.images[0];
                    media.push({
                        type: 'photo',
                        url: bestImage.url,
                        width: item.width || bestImage.width || 0,
                        height: item.height || bestImage.height || 0,
                    });
                } else if (item.cover) {
                    media.push({
                        type: 'photo',
                        url: item.cover,
                        width: item.width || 0,
                        height: item.height || 0,
                    });
                }
            }
        }

        return buildBasePost({
            text: data.text || '',
            username: data.username || null,
            avatar: data.avatar || null,
            media,
        });
    },
};

/**
 * threadsdl - Simple download helper untuk threadaudio command
 */
async function threadsdl(target) {
    const response = await threads.get(target);
    if (!response.success) throw new Error(response.result);

    const post = response.result.post;
    return {
        url: response.result.url,
        username: post.author?.handle,
        caption: post.text,
        media: post.media.map((m) => ({
            ...m,
            mp3: m.type === 'video' ? m.url : null,
        })),
    };
}

module.exports = { threads, threadsdl };
