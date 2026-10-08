/**
 * threads | www.threads.net
 * Scraper menggunakan threadsdl.app API
 * Original by Fathur (FlowFalcob)
 * Fixed & rewritten for CommonJS Bot WhatsApp
 */
const axios = require('axios');

const THREADSDL_API = 'https://www.threadsdl.app/api/threads';
const THREADSDL_PROXY = 'https://www.threadsdl.app/api/proxy';

const threads = {
    /**
     * Main entry point - download Threads post data
     * @param {string} target - Threads URL or share code
     * @param {object} options - { related: boolean }
     * @returns {{ success: boolean, result: object|string }}
     */
    get: async function (target, options = {}) {
        try {
            const url = this._buildUrl(target);

            // Fetch dari threadsdl.app API
            const res = await axios.post(THREADSDL_API, {
                url: url
            }, {
                headers: {
                    'Content-Type': 'application/json',
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                    'Origin': 'https://www.threadsdl.app',
                    'Referer': 'https://www.threadsdl.app/',
                },
                timeout: 30000,
                validateStatus: (s) => s < 500,
            });

            if (res.status !== 200) {
                throw new Error(`API HTTP ${res.status}: ${res.data?.error || 'Unknown error'}`);
            }

            const data = res.data;
            if (!data || (!data.medias && !data.text)) {
                throw new Error('API tidak mengembalikan data yang valid');
            }

            // Convert threadsdl.app format ke format yang kompatibel dengan Furina.js
            const post = this._convertPost(data);

            if (!post.media.length && !post.text) {
                return { success: false, result: 'Data post Threads kosong' };
            }

            return {
                success: true,
                result: {
                    url: url,
                    post: post,
                    thread: [post],
                    count: 1
                }
            };
        } catch (e) {
            console.error('[threads scraper]', e.message);
            return { success: false, result: e.message };
        }
    },

    /**
     * Normalize URL dari berbagai format input
     */
    _buildUrl: function (target) {
        const str = String(target || '').trim();

        // Sudah URL lengkap
        if (str.startsWith('http')) {
            return str.replace('threads.com', 'threads.net');
        }

        // Share code: BAdd4kWlrA
        const shareMatch = str.match(/(?:threads\.(?:com|net)\/?)?(?:share\/)?([A-Za-z0-9_-]{6,})/);
        const postMatch = str.match(/@([A-Za-z0-9_.]+)\/post\/([A-Za-z0-9_-]+)/);

        if (postMatch) return `https://www.threads.net/@${postMatch[1]}/post/${postMatch[2]}/`;
        if (shareMatch) return `https://www.threads.net/share/${shareMatch[1]}/`;

        return `https://www.threads.net/share/${str}/`;
    },

    /**
     * Convert threadsdl.app response format ke format Furina.js
     */
    _convertPost: function (data) {
        const media = [];

        if (data.medias && Array.isArray(data.medias)) {
            for (const item of data.medias) {
                if (item.mediaType === 2 && item.videos && item.videos.length > 0) {
                    // Video
                    const bestVideo = item.videos[0]; // Already sorted by quality
                    media.push({
                        type: 'video',
                        url: bestVideo.url,
                        poster: item.cover || null,
                        width: item.width || bestVideo.width || 0,
                        height: item.height || bestVideo.height || 0,
                    });
                } else if (item.mediaType === 1 && item.images && item.images.length > 0) {
                    // Image
                    const bestImage = item.images[0];
                    media.push({
                        type: 'photo',
                        url: bestImage.url,
                        width: item.width || bestImage.width || 0,
                        height: item.height || bestImage.height || 0,
                    });
                } else if (item.cover) {
                    // Fallback ke cover image
                    media.push({
                        type: 'photo',
                        url: item.cover,
                        width: item.width || 0,
                        height: item.height || 0,
                    });
                }
            }
        }

        return {
            id: null,
            code: null,
            text: data.text || '',
            created: null,
            author: {
                name: data.username || null,
                handle: data.username || null,
                verified: null,
                avatar: data.avatar || null,
            },
            metrics: {
                likes: null,
                replies: null,
                reposts: null,
                quotes: null,
                reshares: null,
            },
            media: media,
            links: (data.text || '').match(/https?:\/\/[^\s]+/g) || [],
            mentions: [],
        };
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