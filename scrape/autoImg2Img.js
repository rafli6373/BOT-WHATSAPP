const crypto = require('crypto');

const IKY_PROXY_URL = 'https://api.ikyyxd.my.id/v2l/proxy-free/ikyy-xsample';
const CONFIG = {
    baseUrl: 'https://api-v2.imgupscaler.ai',
    referer: 'https://magiceraser.org/',
    origin: 'https://magiceraser.org',
    userAgent: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Mobile Safari/537.36'
};

function generateRandomSerial() {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = Math.random() * 16 | 0;
        const v = c === 'x' ? r : (r & 0x3 | 0x8);
        return v.toString(16);
    });
}

function getCleanHeaders(formHeaders = {}) {
    return {
        'User-Agent': CONFIG.userAgent,
        'Origin': CONFIG.origin,
        'Referer': CONFIG.referer,
        'Product-Code': 'magiceraser',
        'Product-Serial': generateRandomSerial(),
        'Router-Key': 'photo_editor_me_v6',
        'Sec-Ch-Ua': '"Chromium";v="139", "Not;A=Brand";v="99"',
        'Sec-Ch-Ua-Mobile': '?1',
        'Sec-Ch-Ua-Platform': '"Android"',
        ...formHeaders
    };
}

function shuffle(arr) {
    const out = [...arr];
    for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
}

async function uploadImageToPublicUrl(buffer) {
    const uploaders = [
        {
            name: 'tmpfiles.org',
            run: async () => {
                const form = new FormData();
                form.append('file', new Blob([buffer], { type: 'image/jpeg' }), 'image.jpg');
                const res = await fetch('https://tmpfiles.org/api/v1/upload', {
                    method: 'POST',
                    headers: { 'User-Agent': CONFIG.userAgent },
                    body: form,
                    signal: AbortSignal.timeout(20000)
                });
                const json = await res.json();
                const rawUrl = json?.data?.url;
                if (typeof rawUrl === 'string' && /^https?:\/\//i.test(rawUrl)) {
                    return rawUrl.replace('tmpfiles.org/', 'tmpfiles.org/dl/');
                }
                throw new Error(`HTTP ${res.status}`);
            }
        },
        {
            name: 'litterbox',
            run: async () => {
                const form = new FormData();
                form.append('reqtype', 'fileupload');
                form.append('time', '1h');
                form.append('fileToUpload', new Blob([buffer], { type: 'image/jpeg' }), 'image.jpg');
                const res = await fetch('https://litterbox.catbox.moe/resources/internals/api.php', {
                    method: 'POST',
                    headers: { 'User-Agent': CONFIG.userAgent },
                    body: form,
                    signal: AbortSignal.timeout(20000)
                });
                const text = (await res.text()).trim();
                if (res.ok && /^https?:\/\//i.test(text)) return text;
                throw new Error(`HTTP ${res.status}`);
            }
        },
        {
            name: 'qu.ax',
            run: async () => {
                const form = new FormData();
                form.append('files[]', new Blob([buffer], { type: 'image/jpeg' }), 'image.jpg');
                const res = await fetch('https://qu.ax/upload.php', {
                    method: 'POST',
                    headers: { 'User-Agent': CONFIG.userAgent },
                    body: form,
                    signal: AbortSignal.timeout(20000)
                });
                const json = await res.json();
                const url = json?.files?.[0]?.url;
                if (typeof url === 'string' && /^https?:\/\//i.test(url.trim())) return url.trim();
                throw new Error(`HTTP ${res.status}`);
            }
        },
        {
            name: 'uguu.se',
            run: async () => {
                const form = new FormData();
                form.append('files[]', new Blob([buffer], { type: 'image/jpeg' }), 'image.jpg');
                const res = await fetch('https://uguu.se/upload.php', {
                    method: 'POST',
                    headers: { 'User-Agent': CONFIG.userAgent },
                    body: form,
                    signal: AbortSignal.timeout(20000)
                });
                const json = await res.json();
                const url = json?.files?.[0]?.url;
                if (typeof url === 'string' && /^https?:\/\//i.test(url.trim())) return url.trim();
                throw new Error(`HTTP ${res.status}`);
            }
        },
        {
            name: 'catbox.moe',
            run: async () => {
                const form = new FormData();
                form.append('reqtype', 'fileupload');
                form.append('fileToUpload', new Blob([buffer], { type: 'image/jpeg' }), 'image.jpg');
                const res = await fetch('https://catbox.moe/user/api.php', {
                    method: 'POST',
                    headers: { 'User-Agent': CONFIG.userAgent },
                    body: form,
                    signal: AbortSignal.timeout(20000)
                });
                const text = (await res.text()).trim();
                if (/^https?:\/\//i.test(text)) return text;
                throw new Error(`HTTP ${res.status}`);
            }
        }
    ];

    const errs = [];
    for (const up of uploaders) {
        try {
            const url = await up.run();
            if (url) return url;
        } catch (err) {
            errs.push(`${up.name}: ${err?.message || err}`);
        }
    }

    throw new Error(`Gagal mengunggah gambar sementara (${errs.join('; ')}).`);
}

async function fetchProxyList() {
    const axios = require('axios');
    const res = await axios.get(IKY_PROXY_URL, { timeout: 12000 });
    if (!Array.isArray(res.data) || res.data.length === 0) {
        throw new Error('Daftar proxy kosong.');
    }
    const proxies = res.data.map((p) => {
        const parts = String(p || '').split(':');
        if (parts.length !== 4) return null;
        const [host, port, username, password] = parts;
        const portNum = parseInt(port, 10);
        if (!host || !portNum) return null;
        return {
            protocol: 'http',
            host,
            port: portNum,
            auth: { username, password }
        };
    }).filter(Boolean);

    if (!proxies.length) throw new Error('Tidak ada proxy valid yang tersedia.');
    return shuffle(proxies);
}

async function createEditJob(apiClient, imgUrl, prompt) {
    const FormData = require('form-data');
    const form = new FormData();
    form.append('model_name', 'magiceraser_v6');
    form.append('prompt', prompt);
    form.append('original_image_url', imgUrl);
    form.append('aspect_ratio', 'default');
    form.append('output_format', 'jpg');
    form.append('mode', 'editor');
    form.append('megapixels', '1');

    const res = await apiClient.post('/api/runtime/jobs/create-job', form, {
        headers: getCleanHeaders(form.getHeaders())
    });

    if (res.status !== 200 || !res.data?.code) {
        throw new Error(res.data?.message?.en || `Server Error (HTTP ${res.status})`);
    }
    if (res.data.code !== 100000) {
        const msg = res.data.message?.en || `API Error (Code: ${res.data.code})`;
        if (/insufficient/i.test(msg)) throw new Error('INSUFFICIENT_CREDITS');
        throw new Error(msg);
    }
    return res.data.result.job_id;
}

async function pollEditJob(apiClient, jobId, maxAttempts = 35, intervalMs = 3000) {
    for (let i = 1; i <= maxAttempts; i++) {
        const res = await apiClient.get(`/api/runtime/jobs/get-job/${jobId}`, {
            headers: getCleanHeaders()
        });
        const status = res.data?.result?.status;
        if (status === 1 && res.data?.result?.output_url) {
            return res.data.result.output_url;
        }
        if (status === -1) {
            throw new Error('Proses edit AI ditolak atau gagal di server.');
        }
        await new Promise((r) => setTimeout(r, intervalMs));
    }
    throw new Error('Timeout menunggu hasil edit AI.');
}

async function editImageWithMagicEraser(imageBuffer, prompt, { maxProxyTries = 12 } = {}) {
    const cleanPrompt = String(prompt || '').trim();
    if (!cleanPrompt) throw new Error('Prompt edit gambar kosong.');
    if (!Buffer.isBuffer(imageBuffer) || imageBuffer.length < 256) {
        throw new Error('Buffer gambar tidak valid.');
    }

    const axios = require('axios');
    const imageUrl = await uploadImageToPublicUrl(imageBuffer);
    const proxies = await fetchProxyList();
    const tries = Math.min(proxies.length, Math.max(1, maxProxyTries));

    let lastError = null;
    for (let i = 0; i < tries; i++) {
        const apiClient = axios.create({
            baseURL: CONFIG.baseUrl,
            timeout: 25000,
            validateStatus: () => true,
            proxy: proxies[i]
        });

        try {
            await apiClient.get('/api/pai/common/system-parameters', {
                params: { full_key: 'router_free.photo_editor_me_v6' },
                headers: getCleanHeaders()
            }).catch(() => {});

            const jobId = await createEditJob(apiClient, imageUrl, cleanPrompt);
            const outputUrl = await pollEditJob(apiClient, jobId);

            // Download hasil ke buffer agar aman dikirim lewat WhatsApp
            const imgRes = await axios.get(outputUrl, {
                responseType: 'arraybuffer',
                timeout: 30000
            });
            const outBuf = Buffer.from(imgRes.data);
            if (outBuf.length < 1000) throw new Error('File gambar hasil edit terlalu kecil.');

            return {
                ok: true,
                buffer: outBuf,
                url: outputUrl
            };
        } catch (err) {
            lastError = err;
            console.warn(`[AutoImg2Img] Proxy #${i + 1}/${tries} gagal: ${err?.message || err}`);
        }
    }

    throw lastError || new Error('Semua server edit gambar sedang sibuk. Coba lagi sebentar.');
}

function parseAutoImg2ImgPrompt(rawText) {
    const text = String(rawText || '').trim();
    if (!text) return { matched: false, prompt: '' };

    // 1. Trigger eksplisit (dihapus prefix-nya agar prompt bersih)
    const explicitMatch = text.match(
        /^(?:edit(?:kan)?\s+(?:gambar|foto)(?:\s+ini)?|edit(?:kan)?|img2img|image2image|image[-\s]?to[-\s]?image)\s*[:,\-]?\s*(.*)$/i
    );
    if (explicitMatch) {
        return { matched: true, prompt: (explicitMatch[1] || '').trim() };
    }

    // 2. Trigger kata kerja alami (tetap dipertahankan di prompt agar konteks edit lengkap)
    const naturalMatch = text.match(
        /^(?:(?:tolong\s+)?(?:ubah|jadikan|ganti)\b)(?:\s+(?:gambar|foto)(?:\s+ini)?)?\s*[:,\-]?\s*(.+)$/i
    );
    if (naturalMatch) {
        const cleaned = text.replace(/^tolong\s+/i, '').trim();
        return { matched: true, prompt: cleaned };
    }

    return { matched: false, prompt: '' };
}

module.exports = {
    editImageWithMagicEraser,
    parseAutoImg2ImgPrompt
};
