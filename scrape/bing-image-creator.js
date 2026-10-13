const fetch = require('node-fetch');
require('dotenv').config();

const BING_URL = 'https://www.bing.com';
const BING_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Generate random residential-looking IP untuk bypass datacenter block
function randomResidentialIP() {
    const ranges = [
        [1, 50], [60, 100], [110, 150], [160, 190], [200, 220]
    ];
    const pick = arr => arr[Math.floor(Math.random() * arr.length)];
    const range = pick(ranges);
    const a = Math.floor(Math.random() * (range[1] - range[0])) + range[0];
    const b = Math.floor(Math.random() * 255);
    const c = Math.floor(Math.random() * 255);
    const d = Math.floor(Math.random() * 254) + 1;
    return `${a}.${b}.${c}.${d}`;
}

function getCookiePool() {
    const rawPool = process.env.BING_COOKIES?.trim();
    let cookies = [];

    if (rawPool) {
        try {
            const parsed = JSON.parse(rawPool);
            cookies = Array.isArray(parsed) ? parsed : [parsed];
        } catch {
            cookies = rawPool.split(/\r?\n/).filter(cookie => cookie.trim());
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

    getHeaders() {
        const safeCookies = 'SRCHHPGUSR=HV=1&SRCHLANG=en&Adlt=OFF&nrslt=8; SRCHD=AF=GENCRE';
        const fullCookie = this.cookie.includes('SRCHHPGUSR')
            ? this.cookie
            : `${this.cookie}; ${safeCookies}`;
        return {
            accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
            'accept-language': 'en-US,en;q=0.9',
            origin: BING_URL,
            referer: `${BING_URL}/images/create/ai-image-generator`,
            'user-agent': BING_USER_AGENT,
            'x-forwarded-for': randomResidentialIP(),
            'x-real-ip': randomResidentialIP(),
            cookie: fullCookie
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

            // LOG detail untuk debug di server
            console.log(`[BingImage] rt=${rt} status=${createResponse.status} location=${createResponse.headers.get('location') || 'none'}`);

            // Flow normal: Bing redirect ke URL dengan ?id=
            if ([301, 302, 303].includes(createResponse.status)) {
                const redirectLocation = createResponse.headers.get('location');
                if (redirectLocation) {
                    const redirectUrl = new URL(redirectLocation, BING_URL);
                    const idFromRedirect = redirectUrl.searchParams.get('id');
                    if (idFromRedirect) {
                        requestId = idFromRedirect;
                        console.log(`[BingImage] Got requestId dari redirect: ${requestId}`);
                        await fetch(redirectUrl.toString(), {
                            headers: this.getHeaders(),
                            timeout: 60000
                        }).catch(() => {});
                        break;
                    }
                }
            }

            // Fallback: Bing return 200 dengan ID embedded di HTML
            if (createResponse.status === 200) {
                const responseText = await createResponse.text();

                // LOG 800 char pertama agar bisa debug dari log Pterodactyl
                console.log(`[BingImage] HTTP 200 body snippet (800 chars):\n${responseText.slice(0, 800)}`);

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
                    if (match?.[1]) {
                        requestId = match[1];
                        console.log(`[BingImage] Got requestId dari HTML: ${requestId}`);
                        break;
                    }
                }

                if (requestId) break;

                console.log('[BingImage] Tidak ada ID di HTML, coba rt berikutnya...');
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
            throw new Error('Bing tidak memberikan ID permintaan generasi. Cek log [BingImage] di console untuk detail HTML response.');
        }

        const resultsUrl = `${BING_URL}/images/create/async/results/${encodeURIComponent(requestId)}?q=${encodedPrompt}`;
        console.log(`[BingImage] Polling: ${resultsUrl}`);

        const deadline = Date.now() + 180000;
        let pollCount = 0;
        while (Date.now() < deadline) {
            await sleep(2000);
            pollCount++;
            const response = await fetch(resultsUrl, {
                headers: this.getHeaders(),
                timeout: 60000
            });
            if (!response.ok) {
                throw new Error(`Gagal mengambil hasil Bing (HTTP ${response.status}).`);
            }

            const html = await response.text();
            console.log(`[BingImage] Poll ${pollCount}: length=${html.length}`);

            if (!html || html.includes('errorMessage')) {
                if (html.includes('errorMessage')) {
                    const errMatch = html.match(/errorMessage[^"]*"([^"]+)"/);
                    console.log(`[BingImage] errorMessage: ${errMatch?.[1] || 'unknown'}`);
                }
                continue;
            }

            const imageUrls = this.parseImageUrls(html);
            if (imageUrls.length) {
                console.log(`[BingImage] Berhasil! ${imageUrls.length} gambar ditemukan.`);
                return imageUrls;
            }
        }

        throw new Error('Bing tidak menyelesaikan generasi dalam 3 menit.');
    }
}

module.exports = BingImageCreator;
