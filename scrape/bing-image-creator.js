const fetch = require('node-fetch');
require('dotenv').config();

const BING_URL = 'https://www.bing.com';
const BING_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function randomResidentialIP() {
    const ranges = [[1, 50], [60, 100], [110, 150], [160, 190], [200, 220]];
    const pick = arr => arr[Math.floor(Math.random() * arr.length)];
    const range = pick(ranges);
    const a = Math.floor(Math.random() * (range[1] - range[0])) + range[0];
    const b = Math.floor(Math.random() * 255);
    const c = Math.floor(Math.random() * 255);
    const d = Math.floor(Math.random() * 254) + 1;
    return `${a}.${b}.${c}.${d}`;
}

// Parse Set-Cookie headers dari response dan gabungkan ke string cookie
function extractSessionCookies(response) {
    try {
        const raw = response.headers.raw?.() || {};
        const setCookies = raw['set-cookie'] || [];
        return setCookies
            .map(c => c.split(';')[0].trim())
            .filter(c => c.includes('='))
            .join('; ');
    } catch {
        return '';
    }
}

function getCookiePool() {
    const rawPool = process.env.BING_COOKIES;
    let cookies = [];

    if (rawPool) {
        if (Array.isArray(rawPool)) {
            cookies = rawPool;
        } else if (typeof rawPool === 'string') {
            const trimmed = rawPool.trim();
            let parsed = null;
            try {
                parsed = JSON.parse(trimmed);
            } catch {
                if (trimmed.includes('\\"')) {
                    try {
                        parsed = JSON.parse(trimmed.replace(/\\"/g, '"'));
                    } catch {}
                }
            }

            if (Array.isArray(parsed)) {
                cookies = parsed;
            } else if (typeof parsed === 'string') {
                try {
                    const inner = JSON.parse(parsed);
                    if (Array.isArray(inner)) cookies = inner;
                    else cookies = [parsed];
                } catch {
                    cookies = [parsed];
                }
            } else {
                cookies = trimmed
                    .replace(/^[\[\s]+|[\]\s]+$/g, '')
                    .split(/\r?\n/)
                    .map(c => c.replace(/^[\\"'`\s]+|[\\"'`\s]+$/g, '').trim())
                    .filter(Boolean);
            }
        }
    }

    const numberedCookies = Object.entries(process.env)
        .filter(([name, value]) => /^BING_COOKIE_\d+$/i.test(name) && value?.trim())
        .sort(([left], [right]) => Number(left.match(/\d+$/)[0]) - Number(right.match(/\d+$/)[0]))
        .map(([, value]) => value);
    cookies.push(...numberedCookies);
    if (process.env.BING_COOKIE?.trim()) cookies.push(process.env.BING_COOKIE);

    return [...new Set(cookies
        .filter(cookie => typeof cookie === 'string' && cookie.trim())
        .map(cookie => cookie.trim()))];
}

function chooseCookie() {
    const availableCookies = getCookiePool();
    if (!availableCookies.length) {
        throw new Error('Pool cookie Bing kosong. Isi BING_COOKIES sebagai JSON array atau BING_COOKIE_1, BING_COOKIE_2, dan seterusnya di .env.');
    }
    return availableCookies[Math.floor(Math.random() * availableCookies.length)];
}

function shuffle(values) {
    const shuffled = [...values];
    for (let index = shuffled.length - 1; index > 0; index--) {
        const randomIndex = Math.floor(Math.random() * (index + 1));
        [shuffled[index], shuffled[randomIndex]] = [shuffled[randomIndex], shuffled[index]];
    }
    return shuffled;
}

class BingImageCreator {
    static async createImageWithCookiePool(prompt) {
        const cookies = shuffle(getCookiePool());
        if (!cookies.length) {
            throw new Error('Pool cookie Bing kosong. Isi BING_COOKIES sebagai JSON array atau BING_COOKIE_1, BING_COOKIE_2, dan seterusnya di .env.');
        }

        let lastError;
        for (let index = 0; index < cookies.length; index++) {
            try {
                return await new BingImageCreator(cookies[index]).createImage(prompt);
            } catch (error) {
                lastError = error;
                const retryable = /cookie|sesi bing ditolak|http (401|403|429)|sign in|login/i.test(error.message || '');
                if (!retryable || index === cookies.length - 1) break;
            }
        }

        if (cookies.length > 1 && /cookie|sesi bing ditolak|http (401|403|429)|sign in|login/i.test(lastError?.message || '')) {
            throw new Error(`Semua ${cookies.length} cookie Bing gagal; periksa sesi cookie. Penyebab terakhir: ${lastError.message}`);
        }
        throw lastError || new Error('Generasi gambar Bing gagal.');
    }

    // Download gambar dari Bing CDN dengan cookie autentikasi
    // Jika dapat 412 (datacenter IP block), fallback ke proxy wsrv.nl
    static async downloadImage(url) {
        const cookie = chooseCookie();
        const cookieStr = cookie.startsWith('_U=') || cookie.includes(';') ? cookie : `_U=${cookie}`;
        const fullCookie = cookieStr.includes('SRCHHPGUSR')
            ? cookieStr
            : `${cookieStr}; SRCHHPGUSR=HV=1&SRCHLANG=en&Adlt=OFF`;

        // Coba download langsung dulu
        const directResp = await fetch(url, {
            headers: {
                'User-Agent': BING_USER_AGENT,
                'Referer': 'https://www.bing.com/images/create/',
                'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
                'Accept-Language': 'en-US,en;q=0.9',
                'cookie': fullCookie
            },
            timeout: 30000
        }).catch(() => null);

        if (directResp && directResp.ok) {
            console.log('[BingImage] Download langsung berhasil.');
            return directResp.buffer();
        }

        const directStatus = directResp ? directResp.status : 'error';
        console.log(`[BingImage] Download langsung gagal (${directStatus}), coba proxy wsrv.nl...`);

        // Fallback: lewat proxy wsrv.nl (bypass IP block)
        const proxyUrl = `https://wsrv.nl/?url=${encodeURIComponent(url)}&n=-1`;
        const proxyResp = await fetch(proxyUrl, {
            headers: { 'User-Agent': BING_USER_AGENT },
            timeout: 60000
        });

        if (!proxyResp.ok) {
            throw new Error(`Gagal download gambar Bing (langsung: ${directStatus}, proxy: ${proxyResp.status}).`);
        }

        console.log('[BingImage] Download via proxy wsrv.nl berhasil.');
        return proxyResp.buffer();
    }

    constructor(cookie = chooseCookie()) {
        if (typeof cookie !== 'string' || !cookie.trim()) {
            throw new Error('Cookie sesi Microsoft tidak valid.');
        }

        const trimmedCookie = cookie.trim();
        if (trimmedCookie.startsWith('Cookie:')) {
            this.cookie = trimmedCookie.slice('Cookie:'.length).trim();
        } else if (trimmedCookie.startsWith('_U=') || trimmedCookie.includes(';')) {
            this.cookie = trimmedCookie;
        } else {
            this.cookie = `_U=${trimmedCookie}`;
        }
    }

    buildCookie(extraCookies = '') {
        const safeCookies = 'SRCHHPGUSR=HV=1&SRCHLANG=en&Adlt=OFF&nrslt=8; SRCHD=AF=GENCRE';
        let base = this.cookie.includes('SRCHHPGUSR')
            ? this.cookie
            : `${this.cookie}; ${safeCookies}`;
        if (extraCookies) base += `; ${extraCookies}`;
        return base;
    }

    getHeaders(extraCookies = '') {
        return {
            accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
            'accept-language': 'en-US,en;q=0.9',
            origin: BING_URL,
            referer: `${BING_URL}/images/create/ai-image-generator`,
            'user-agent': BING_USER_AGENT,
            'x-forwarded-for': randomResidentialIP(),
            'x-real-ip': randomResidentialIP(),
            cookie: this.buildCookie(extraCookies)
        };
    }

    parseImageUrls(html) {
        const matches = [...String(html || '').matchAll(/src="(https?:\/\/[^"]+)"/g)];
        const imageUrls = matches
            .map(match => match[1].replace(/&amp;/g, '&').replace(/\\\//g, '/'))
            .filter(url => /tse\d+\.mm\.bing\.net\/th\//i.test(url));
        return [...new Set(imageUrls)];
    }

    async createImage(prompt) {
        const cleanPrompt = String(prompt || '').trim();
        if (!cleanPrompt) throw new Error('Prompt gambar kosong.');

        const encodedPrompt = encodeURIComponent(cleanPrompt);
        const body = new URLSearchParams({ q: cleanPrompt, qa: 'ds' }).toString();

        const rtParams = ['4', '3'];
        let requestId = null;
        let sessionCookies = ''; // Cookie dari Set-Cookie header Bing

        for (const rt of rtParams) {
            const createUrl = `${BING_URL}/images/create?q=${encodedPrompt}&rt=${rt}&FORM=GENCRE`;
            const createResponse = await fetch(createUrl, {
                method: 'POST',
                headers: {
                    ...this.getHeaders(),
                    'content-type': 'application/x-www-form-urlencoded'
                },
                body,
                redirect: 'manual',
                timeout: 60000
            });

            // Tangkap session cookies dari response Bing — KUNCI FIX 404
            const newSessionCookies = extractSessionCookies(createResponse);
            if (newSessionCookies) sessionCookies = newSessionCookies;

            console.log(`[BingImage] rt=${rt} status=${createResponse.status} sessionCookies=${sessionCookies ? 'ada' : 'kosong'}`);

            if ([301, 302, 303].includes(createResponse.status)) {
                const redirectLocation = createResponse.headers.get('location');
                if (redirectLocation) {
                    const redirectUrl = new URL(redirectLocation, BING_URL);
                    const idFromRedirect = redirectUrl.searchParams.get('id');
                    if (idFromRedirect) {
                        requestId = idFromRedirect;
                        console.log(`[BingImage] requestId: ${requestId}`);
                        // Kunjungi queue page — JUGA ambil cookie yang di-set disini
                        const queueResp = await fetch(redirectUrl.toString(), {
                            headers: this.getHeaders(sessionCookies),
                            timeout: 60000
                        }).catch(() => null);
                        if (queueResp) {
                            const queueCookies = extractSessionCookies(queueResp);
                            if (queueCookies) sessionCookies = `${sessionCookies}; ${queueCookies}`;
                            console.log(`[BingImage] queue page status=${queueResp.status} totalCookieLen=${sessionCookies.length}`);
                        }
                        break;

                    }
                }
            }

            if (createResponse.status === 200) {
                const responseText = await createResponse.text();
                console.log(`[BingImage] HTTP 200 snippet: ${responseText.slice(0, 400)}`);

                if (/sign in|login|SignIn|CookieConsent/i.test(responseText.slice(0, 500))) {
                    throw new Error('Sesi Bing ditolak atau kedaluwarsa. Perbarui salah satu cookie di BING_COOKIES.');
                }
                if (/blockedPrompt|SafeSearch|unsafe/i.test(responseText.slice(0, 1000))) {
                    throw new Error('Bing memblokir prompt karena SafeSearch. Coba prompt berbeda atau perbarui cookie.');
                }

                const idPatterns = [
                    /[?&]id=([A-Za-z0-9_-]{10,})/,
                    /"id"\s*:\s*"([A-Za-z0-9_-]{10,})"/,
                    /async\/results\/([A-Za-z0-9_-]{10,})/,
                    /data-id="([A-Za-z0-9_-]{10,})"/,
                    /requestId['":\s]+([A-Za-z0-9_-]{10,})/i
                ];
                for (const pattern of idPatterns) {
                    const match = responseText.match(pattern);
                    if (match?.[1]) { requestId = match[1]; break; }
                }

                if (requestId) break;
                continue;
            }

            if (createResponse.status === 412) {
                throw new Error('Sesi Bing ditolak (412). Cookie mungkin expired atau IP diblokir. Perbarui BING_COOKIES.');
            }
            if ([401, 403].includes(createResponse.status)) {
                throw new Error('Sesi Bing ditolak atau kedaluwarsa. Perbarui salah satu cookie di BING_COOKIES.');
            }
        }

        if (!requestId) {
            throw new Error('Bing tidak memberikan ID permintaan generasi. Cek log [BingImage] di console untuk detail.');
        }

        const resultsUrl = `${BING_URL}/images/create/async/results/${requestId}?q=${encodedPrompt}`;
        console.log(`[BingImage] Polling: ${resultsUrl}`);

        const deadline = Date.now() + 180000;
        let pollCount = 0;
        while (Date.now() < deadline) {
            await sleep(3000);
            pollCount++;

            // Sertakan session cookies saat polling — ini yang bikin 404 sebelumnya
            const response = await fetch(resultsUrl, {
                headers: this.getHeaders(sessionCookies),
                timeout: 60000
            });

            console.log(`[BingImage] Poll ${pollCount}: status=${response.status} length=${response.headers.get('content-length') || '?'}`);

            // 404 = session belum terdaftar / belum siap, lanjut poll
            if (response.status === 404) {
                await response.text().catch(() => {});
                continue;
            }

            if (!response.ok) {
                throw new Error(`Gagal mengambil hasil Bing (HTTP ${response.status}).`);
            }

            const html = await response.text();
            if (!html || html.includes('errorMessage')) continue;

            const imageUrls = this.parseImageUrls(html);
            if (imageUrls.length) {
                console.log(`[BingImage] Berhasil! ${imageUrls.length} gambar.`);
                return imageUrls;
            }
        }

        throw new Error('Bing tidak menyelesaikan generasi dalam 3 menit.');
    }
}

module.exports = BingImageCreator;
