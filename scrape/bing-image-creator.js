let fetchImpl;
try {
    fetchImpl = require('node-fetch');
} catch {
    fetchImpl = globalThis.fetch;
}
try {
    require('dotenv').config();
} catch {}

const BING_URL = 'https://www.bing.com';
const BING_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BING_ASPECT_RATIOS = {
    '1:1': { ar: 1, label: '1:1 (Square)' },
    'square': { ar: 1, label: '1:1 (Square)' },
    'kotak': { ar: 1, label: '1:1 (Square)' },
    'persegi': { ar: 1, label: '1:1 (Square)' },
    '7:4': { ar: 2, label: '7:4 (Landscape)' },
    '16:9': { ar: 2, label: '7:4 (Landscape)' },
    'landscape': { ar: 2, label: '7:4 (Landscape)' },
    'horizontal': { ar: 2, label: '7:4 (Landscape)' },
    'lebar': { ar: 2, label: '7:4 (Landscape)' },
    '4:7': { ar: 3, label: '4:7 (Portrait)' },
    '9:16': { ar: 3, label: '4:7 (Portrait)' },
    'portrait': { ar: 3, label: '4:7 (Portrait)' },
    'potret': { ar: 3, label: '4:7 (Portrait)' },
    'vertical': { ar: 3, label: '4:7 (Portrait)' },
    'vertikal': { ar: 3, label: '4:7 (Portrait)' },
    '3:2': { ar: 4, label: '3:2 (Horizontal)' },
    '2:3': { ar: 5, label: '2:3 (Vertical)' }
};

function parseAspectRatioFromPrompt(rawInput) {
    const trimmed = String(rawInput || '').trim();
    const defaultResult = { prompt: trimmed, ar: 1, label: '1:1 (Default)', explicit: false };
    if (!trimmed) return defaultResult;

    const ratioTokenPattern = '(1:1|7:4|16:9|4:7|9:16|3:2|2:3|square|kotak|persegi|landscape|horizontal|lebar|portrait|potret|vertical|vertikal)';

    // Jika user hanya mengetik ukurannya saja tanpa prompt (mis. "buatkan gambar 4:7")
    const onlyRatio = trimmed.match(new RegExp(`^(?:--?ar\\s+|ukuran\\s+|rasio\\s+|ratio\\s+)?${ratioTokenPattern}$`, 'i'));
    if (onlyRatio) {
        const picked = BING_ASPECT_RATIOS[onlyRatio[1].toLowerCase()];
        return { prompt: '', ar: picked.ar, label: picked.label, explicit: true };
    }

    // Format di awal: "4:7 pemandangan gunung", "--ar 16:9 pantai", "ukuran portrait kucing"
    const leading = trimmed.match(new RegExp(`^(?:--?ar\\s+|ukuran\\s+|rasio\\s+|ratio\\s+)?${ratioTokenPattern}(?:\\s*[:|\\-,]\\s*|\\s+)(.+)$`, 'is'));
    if (leading) {
        const picked = BING_ASPECT_RATIOS[leading[1].toLowerCase()];
        return { prompt: leading[2].trim(), ar: picked.ar, label: picked.label, explicit: true };
    }

    // Format di akhir pakai pipe: "pemandangan gunung | 4:7"
    const trailingPipe = trimmed.match(new RegExp(`^(.+?)\\s*\\|\\s*(?:ukuran\\s+|rasio\\s+|ratio\\s+)?${ratioTokenPattern}\\s*$`, 'is'));
    if (trailingPipe) {
        const picked = BING_ASPECT_RATIOS[trailingPipe[2].toLowerCase()];
        return { prompt: trailingPipe[1].trim(), ar: picked.ar, label: picked.label, explicit: true };
    }

    // Format di akhir pakai kata kunci: "pemandangan gunung ukuran 4:7" / "--ar 16:9"
    const trailingFlag = trimmed.match(new RegExp(`^(.+?)\\s+(?:--?ar|ukuran|rasio|ratio)\\s+${ratioTokenPattern}\\s*$`, 'is'));
    if (trailingFlag) {
        const picked = BING_ASPECT_RATIOS[trailingFlag[2].toLowerCase()];
        return { prompt: trailingFlag[1].trim(), ar: picked.ar, label: picked.label, explicit: true };
    }

    return defaultResult;
}

const DEAD_COOKIE_TTL_MS = 30 * 60 * 1000;
const deadCookies = new Map();
let lastWorkingCookie = null;

function markCookieDead(cookie) {
    if (!cookie) return;
    deadCookies.set(cookie, Date.now() + DEAD_COOKIE_TTL_MS);
    if (lastWorkingCookie === cookie) lastWorkingCookie = null;
}

function getActiveCookiesFromPool() {
    const all = getCookiePool();
    const now = Date.now();
    for (const [ck, exp] of deadCookies.entries()) {
        if (now >= exp) deadCookies.delete(ck);
    }
    const alive = all.filter(ck => !deadCookies.has(ck));
    return alive.length > 0 ? alive : all;
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function fetchWithTimeout(url, options = {}) {
    const { timeout = 60000, ...rest } = options;
    if (fetchImpl === globalThis.fetch && typeof AbortSignal !== 'undefined' && AbortSignal.timeout) {
        return fetchImpl(url, { ...rest, signal: rest.signal || AbortSignal.timeout(timeout) });
    }
    return fetchImpl(url, { ...rest, timeout });
}

async function responseToBuffer(response) {
    if (typeof response.buffer === 'function') {
        return response.buffer();
    }
    return Buffer.from(await response.arrayBuffer());
}

function randomResidentialIP() {
    // Gunakan hanya blok ISP residensial publik AS yang bersih (hindari IP private 10.x/172.16-31.x, loopback 127.x, & region terblokir)
    const cleanFirstOctets = [24, 47, 67, 68, 71, 73, 75, 76, 98, 108, 174];
    const a = cleanFirstOctets[Math.floor(Math.random() * cleanFirstOctets.length)];
    const b = Math.floor(Math.random() * 200) + 20;
    const c = Math.floor(Math.random() * 250) + 1;
    const d = Math.floor(Math.random() * 250) + 2;
    return `${a}.${b}.${c}.${d}`;
}

// Parse Set-Cookie headers dari response dan gabungkan ke string cookie
function extractSessionCookies(response) {
    try {
        let setCookies = [];
        if (typeof response.headers?.raw === 'function') {
            const raw = response.headers.raw() || {};
            setCookies = raw['set-cookie'] || [];
        } else if (typeof response.headers?.getSetCookie === 'function') {
            setCookies = response.headers.getSetCookie() || [];
        } else {
            const single = response.headers?.get?.('set-cookie');
            if (single) setCookies = [single];
        }
        return setCookies
            .map(c => c.split(';')[0].trim())
            .filter(c => c.includes('='))
            .join('; ');
    } catch {
        return '';
    }
}

function createBingError(message, code, retryable = false) {
    const err = new Error(message);
    err.code = code;
    err.retryable = retryable;
    return err;
}

// Deteksi error dari kontainer error aktif (#girer) di HTML Bing
// PENTING: Halaman /ai-image-generator memuat teks template dialog tersembunyi ("This prompt has been blocked", dll.)
// pada setiap halaman normal, jadi WAJIB hanya cek saat elemen aktif id="girer" benar-benar dirender!
function detectBingHtmlError(html) {
    if (!html || typeof html !== 'string') return null;

    const girerIdx = html.indexOf('id="girer"');
    if (girerIdx !== -1) {
        const activeErrZone = html.slice(Math.max(0, girerIdx - 120), girerIdx + 1800);

        // 1. Prompt / hasil gambar diblokir kebijakan konten Bing (JANGAN ulangi di rt=3 atau cookie lain agar akun tidak kena suspend)
        if (
            /data-clarity-tag="BlockedByContentPolicy"/i.test(activeErrZone) ||
            /data-gen-type="policy"/i.test(activeErrZone) ||
            /id="girer"[^>]*class="[^"]*block_icon/i.test(activeErrZone) ||
            /This prompt has been blocked/i.test(activeErrZone) ||
            /Unsafe image content detected/i.test(activeErrZone) ||
            /Prompt ini telah diblokir/i.test(activeErrZone) ||
            /Konten gambar tidak aman terdeteksi/i.test(activeErrZone)
        ) {
            return createBingError(
                'Prompt ditolak oleh filter kebijakan konten Bing Image Creator. Coba ganti atau perhalus istilah sensitif pada prompt.',
                'BING_PROMPT_BLOCKED',
                false
            );
        }

        // 2. Kuota/antrean penuh atau region dibatasi
        if (/high demand|high volume|unable to create right now|unable to process new requests/i.test(activeErrZone)) {
            return createBingError(
                'Server Bing Image Creator sedang penuh atau kuota akun ini habis sementara.',
                'BING_HIGH_DEMAND',
                true
            );
        }
        if (/can't submit any more prompts|wait until your other ongoing creations|daily limit/i.test(activeErrZone)) {
            return createBingError(
                'Akun Bing sedang mencapai batas antrean/harian.',
                'BING_RATE_LIMIT',
                true
            );
        }
        if (/isn't available in your region/i.test(activeErrZone)) {
            return createBingError(
                'Bing Image Creator tidak tersedia untuk region tersebut.',
                'BING_REGION_BLOCKED',
                false
            );
        }
        const errTitle = (activeErrZone.match(/class="gil_err_mt"[^>]*>([\s\S]*?)<\/div>/i) || [])[1]?.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        const errSub = (activeErrZone.match(/class="gil_err_sbt"[^>]*>([\s\S]*?)<\/div>/i) || [])[1]?.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        if (errTitle || errSub) {
            return createBingError(
                `Bing menolak permintaan: ${[errTitle, errSub].filter(Boolean).join(' — ')}`,
                'BING_REJECTED',
                true
            );
        }
    }

    // 3. Halaman benar-benar dialihkan ke Microsoft Sign-In (bukan teks template tersembunyi di /ai-image-generator)
    if (/<title>\s*(?:Sign in|Masuk)\b/i.test(html) || /login\.live\.com\/login\.srf/i.test(html)) {
        return createBingError(
            'Sesi cookie Bing kedaluwarsa (diminta login ulang).',
            'BING_COOKIE_EXPIRED',
            true
        );
    }

    return null;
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
    if (lastWorkingCookie && !deadCookies.has(lastWorkingCookie)) {
        return lastWorkingCookie;
    }
    const availableCookies = getActiveCookiesFromPool();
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
    static async createImageWithCookiePool(prompt, options = {}) {
        const allCookies = getCookiePool();
        if (!allCookies.length) {
            throw new Error('Pool cookie Bing kosong. Isi BING_COOKIES sebagai JSON array atau BING_COOKIE_1, BING_COOKIE_2, dan seterusnya di .env.');
        }
        const cookies = shuffle(getActiveCookiesFromPool());

        let lastError;
        for (let index = 0; index < cookies.length; index++) {
            const candidate = cookies[index];
            try {
                const urls = await new BingImageCreator(candidate).createImage(prompt, options);
                lastWorkingCookie = candidate;
                return urls;
            } catch (error) {
                lastError = error;
                if (error?.code === 'BING_COOKIE_EXPIRED') {
                    markCookieDead(candidate);
                }
                // Jika prompt diblokir kebijakan konten Bing, langsung hentikan agar cookie lain tidak ikut kena pelanggaran
                if (error?.code === 'BING_PROMPT_BLOCKED') {
                    throw error;
                }
                const retryable = Boolean(error?.retryable) || /cookie|sesi bing ditolak|kedaluwarsa|http (401|403|412|429)|sign in|login|penuh|batas/i.test(error?.message || '');
                if (!retryable || index === cookies.length - 1) break;
                console.warn(`[BingImage] Cookie #${index + 1}/${cookies.length} gagal (${error.message}), beralih ke cookie berikutnya...`);
            }
        }

        if (cookies.length > 1 && lastError?.retryable) {
            const wrapped = createBingError(
                `Semua ${cookies.length} cookie Bing gagal; periksa sesi cookie. Penyebab terakhir: ${lastError.message}`,
                lastError.code || 'BING_ALL_COOKIES_FAILED',
                false
            );
            throw wrapped;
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
        const directResp = await fetchWithTimeout(url, {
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
            return responseToBuffer(directResp);
        }

        const directStatus = directResp ? directResp.status : 'error';
        console.log(`[BingImage] Download langsung gagal (${directStatus}), coba proxy wsrv.nl...`);

        // Fallback: lewat proxy wsrv.nl (bypass IP block)
        const proxyUrl = `https://wsrv.nl/?url=${encodeURIComponent(url)}&n=-1`;
        const proxyResp = await fetchWithTimeout(proxyUrl, {
            headers: { 'User-Agent': BING_USER_AGENT },
            timeout: 60000
        });

        if (!proxyResp.ok) {
            throw new Error(`Gagal download gambar Bing (langsung: ${directStatus}, proxy: ${proxyResp.status}).`);
        }

        console.log('[BingImage] Download via proxy wsrv.nl berhasil.');
        return responseToBuffer(proxyResp);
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
        this.clientIp = randomResidentialIP();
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
            'x-forwarded-for': this.clientIp,
            'x-real-ip': this.clientIp,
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

    async createImage(prompt, options = {}) {
        const cleanPrompt = String(prompt || '').trim();
        if (!cleanPrompt) throw new Error('Prompt gambar kosong.');

        const rawAr = Number(options?.aspectRatio ?? options?.ar ?? 1);
        const arParam = Number.isInteger(rawAr) && rawAr >= 1 && rawAr <= 5 ? rawAr : 1;

        const encodedPrompt = encodeURIComponent(cleanPrompt);
        const body = new URLSearchParams({ q: cleanPrompt, qa: 'ds' }).toString();

        const rtParams = ['4', '3'];
        let requestId = null;
        let sessionCookies = '';
        let lastRtError = null;

        for (const rt of rtParams) {
            const createUrl = `${BING_URL}/images/create?q=${encodedPrompt}&rt=${rt}&FORM=GENCRE&ar=${arParam}`;
            const createResponse = await fetchWithTimeout(createUrl, {
                method: 'POST',
                headers: {
                    ...this.getHeaders(),
                    'content-type': 'application/x-www-form-urlencoded'
                },
                body,
                redirect: 'manual',
                timeout: 60000
            });

            const newSessionCookies = extractSessionCookies(createResponse);
            if (newSessionCookies) sessionCookies = newSessionCookies;

            console.log(`[BingImage] rt=${rt} status=${createResponse.status} sessionCookies=${sessionCookies ? 'ada' : 'kosong'}`);

            if ([301, 302, 303].includes(createResponse.status)) {
                const redirectLocation = createResponse.headers.get('location');
                if (redirectLocation) {
                    if (/\/fd\/auth\/signin|login\.live\.com/i.test(redirectLocation)) {
                        throw createBingError(
                            'Sesi cookie Bing kedaluwarsa atau ditolak. Perbarui cookie di BING_COOKIES.',
                            'BING_COOKIE_EXPIRED',
                            true
                        );
                    }
                    const redirectUrl = new URL(redirectLocation, BING_URL);
                    const idFromRedirect = redirectUrl.searchParams.get('id');
                    if (idFromRedirect) {
                        // Ikuti hop redirect antrean (termasuk canonical /images/create/ai-image-generator?q=...&id=...) sambil mengumpulkan Set-Cookie
                        let nextQueueUrl = redirectUrl.toString();
                        for (let hop = 0; hop < 4; hop++) {
                            const queueResp = await fetchWithTimeout(nextQueueUrl, {
                                headers: this.getHeaders(sessionCookies),
                                redirect: 'manual',
                                timeout: 60000
                            }).catch(() => null);
                            if (!queueResp) break;

                            const queueCookies = extractSessionCookies(queueResp);
                            if (queueCookies) sessionCookies = sessionCookies ? `${sessionCookies}; ${queueCookies}` : queueCookies;

                            const qLoc = queueResp.headers?.get?.('location') || '';
                            if ([301, 302, 303].includes(queueResp.status) && qLoc) {
                                if (/\/fd\/auth\/signin|login\.live\.com/i.test(qLoc)) {
                                    throw createBingError(
                                        'Sesi cookie Bing kedaluwarsa (dialihkan ke login Microsoft).',
                                        'BING_COOKIE_EXPIRED',
                                        true
                                    );
                                }
                                nextQueueUrl = new URL(qLoc, BING_URL).toString();
                                continue;
                            }

                            if (queueResp.status === 200) {
                                const queueHtml = await queueResp.text().catch(() => '');
                                const queueErr = detectBingHtmlError(queueHtml);
                                if (queueErr) throw queueErr;
                            }
                            console.log(`[BingImage] requestId=${idFromRedirect} queueStatus=${queueResp.status}`);
                            break;
                        }

                        requestId = idFromRedirect;
                        break;
                    }
                }
            }

            if (createResponse.status === 200) {
                const responseText = await createResponse.text();
                const detectedErr = detectBingHtmlError(responseText);
                if (detectedErr) {
                    console.warn(`[BingImage] rt=${rt} ditolak (${detectedErr.code}): ${detectedErr.message}`);
                    // Jika prompt diblokir kebijakan konten Bing, jangan ulangi di rt=3
                    if (detectedErr.code === 'BING_PROMPT_BLOCKED' || detectedErr.code === 'BING_COOKIE_EXPIRED') {
                        throw detectedErr;
                    }
                    lastRtError = detectedErr;
                    continue;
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
                console.warn(`[BingImage] rt=${rt} HTTP 200 tanpa requestId (panjang HTML: ${responseText.length}).`);
                continue;
            }

            if (createResponse.status === 412) {
                throw createBingError('Sesi Bing ditolak (HTTP 412). Cookie mungkin expired atau IP diblokir.', 'BING_HTTP_412', true);
            }
            if ([401, 403, 429].includes(createResponse.status)) {
                throw createBingError(`Sesi Bing ditolak (HTTP ${createResponse.status}).`, `BING_HTTP_${createResponse.status}`, true);
            }
        }

        if (!requestId) {
            if (lastRtError) throw lastRtError;
            throw createBingError(
                'Bing tidak memberikan ID permintaan generasi (cookie habis kuota atau sesi perlu diperbarui).',
                'BING_NO_REQUEST_ID',
                true
            );
        }

        const resultsUrl = `${BING_URL}/images/create/async/results/${requestId}?q=${encodedPrompt}&ar=${arParam}`;
        console.log(`[BingImage] Polling: ${resultsUrl}`);

        const deadline = Date.now() + 180000;
        let pollCount = 0;
        let consecutive404 = 0;
        while (Date.now() < deadline) {
            await sleep(3000);
            pollCount++;

            const response = await fetchWithTimeout(resultsUrl, {
                headers: this.getHeaders(sessionCookies),
                timeout: 60000
            });

            console.log(`[BingImage] Poll ${pollCount}: status=${response.status} length=${response.headers.get('content-length') || '?'}`);

            if (response.status === 404) {
                consecutive404++;
                await response.text().catch(() => {});
                if (consecutive404 >= 12) {
                    throw createBingError('Antrean Bing tidak ditemukan (404 berulang — sesi cookie kemungkinan tidak valid).', 'BING_POLL_404', true);
                }
                continue;
            }
            consecutive404 = 0;

            if (!response.ok) {
                throw createBingError(`Gagal mengambil hasil Bing (HTTP ${response.status}).`, `BING_POLL_${response.status}`, response.status >= 400);
            }

            const html = await response.text();
            if (!html) continue;

            const pollErr = detectBingHtmlError(html);
            if (pollErr) {
                console.warn(`[BingImage] Hasil generasi diblokir/gagal (${pollErr.code}): ${pollErr.message}`);
                throw pollErr;
            }

            if (html.includes('errorMessage')) {
                if (/Pending/i.test(html)) continue;
                throw createBingError(
                    'Hasil gambar diblokir oleh filter keamanan Bing setelah proses render. Coba ubah deskripsi prompt.',
                    'BING_PROMPT_BLOCKED',
                    false
                );
            }

            const imageUrls = this.parseImageUrls(html);
            if (imageUrls.length) {
                console.log(`[BingImage] Berhasil! ${imageUrls.length} gambar.`);
                return imageUrls;
            }
        }

        throw createBingError('Bing tidak menyelesaikan generasi dalam 3 menit.', 'BING_TIMEOUT', false);
    }
}

BingImageCreator.BING_ASPECT_RATIOS = BING_ASPECT_RATIOS;
BingImageCreator.parseAspectRatioFromPrompt = parseAspectRatioFromPrompt;

module.exports = BingImageCreator;
