const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function translateToEnglishIfNeeded(prompt) {
    const clean = String(prompt || '').trim();
    if (!clean) return clean;
    try {
        const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=en&dt=t&q=${encodeURIComponent(clean)}`;
        const res = await fetch(url, {
            headers: { 'User-Agent': USER_AGENT },
            signal: AbortSignal.timeout(8000)
        });
        if (!res.ok) return clean;
        const data = await res.json();
        const translated = Array.isArray(data?.[0])
            ? data[0].map((seg) => (Array.isArray(seg) ? seg[0] : '')).join('').trim()
            : '';
        return translated || clean;
    } catch {
        return clean;
    }
}

function getHfHeaders(extra = {}) {
    const token = (process.env.HF_TOKEN || process.env.HUGGINGFACE_TOKEN || '').trim();
    return {
        'User-Agent': USER_AGENT,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...extra
    };
}

async function runGradioImageEdit({ baseUrl, endpoint = 'infer', imageBuffer, buildData, timeoutMs = 110000 }) {
    const upForm = new FormData();
    upForm.append('files', new Blob([imageBuffer], { type: 'image/jpeg' }), 'input.jpg');

    const upRes = await fetch(`${baseUrl}/gradio_api/upload`, {
        method: 'POST',
        headers: getHfHeaders(),
        body: upForm,
        signal: AbortSignal.timeout(25000)
    });
    if (!upRes.ok) {
        throw new Error(`Upload gagal (HTTP ${upRes.status}).`);
    }
    const upJson = await upRes.json();
    const uploadedPath = Array.isArray(upJson) ? upJson[0] : null;
    if (!uploadedPath) {
        throw new Error('Server tidak mengembalikan path file upload.');
    }

    const fileData = { path: uploadedPath, meta: { _type: 'gradio.FileData' } };
    const callRes = await fetch(`${baseUrl}/gradio_api/call/${endpoint}`, {
        method: 'POST',
        headers: getHfHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ data: buildData(fileData) }),
        signal: AbortSignal.timeout(25000)
    });
    if (!callRes.ok) {
        throw new Error(`Antrean gagal dibuat (HTTP ${callRes.status}).`);
    }
    const callJson = await callRes.json();
    const eventId = callJson?.event_id;
    if (!eventId) {
        throw new Error('Server tidak mengembalikan event_id.');
    }

    const sseRes = await fetch(`${baseUrl}/gradio_api/call/${endpoint}/${eventId}`, {
        headers: getHfHeaders({ Accept: 'text/event-stream' }),
        signal: AbortSignal.timeout(timeoutMs)
    });
    if (!sseRes.ok) {
        throw new Error(`Gagal membaca hasil antrean (HTTP ${sseRes.status}).`);
    }

    const sseText = await sseRes.text();
    const lines = sseText.split(/\r?\n/);
    let currentEvent = '';
    let errorDetail = '';

    for (const line of lines) {
        if (line.startsWith('event:')) {
            currentEvent = line.slice(6).trim();
            continue;
        }
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();

        if (currentEvent === 'error') {
            errorDetail = payload && payload !== 'null' ? payload : 'Kuota GPU gratis sementara penuh / error server.';
            break;
        }
        if (currentEvent === 'complete') {
            let parsed;
            try {
                parsed = JSON.parse(payload);
            } catch {
                throw new Error('Respons hasil edit tidak valid.');
            }
            const first = Array.isArray(parsed) ? parsed[0] : parsed;
            const imgObj = Array.isArray(first) ? (first[0]?.image || first[0]) : first;
            const outUrl = imgObj?.url || (imgObj?.path ? `${baseUrl}/gradio_api/file=${imgObj.path}` : null);
            if (!outUrl) {
                throw new Error('URL gambar hasil edit tidak ditemukan.');
            }

            const imgRes = await fetch(outUrl, {
                headers: getHfHeaders(),
                signal: AbortSignal.timeout(30000)
            });
            if (!imgRes.ok) {
                throw new Error(`Gagal mengunduh gambar hasil (HTTP ${imgRes.status}).`);
            }
            const rawOut = Buffer.from(await imgRes.arrayBuffer());
            if (rawOut.length < 1000) {
                throw new Error('File gambar hasil edit terlalu kecil.');
            }

            // Konversi WebP/PNG hasil Space ke JPEG agar 100% kompatibel dengan WhatsApp
            let finalBuf = rawOut;
            try {
                const sharp = require('sharp');
                finalBuf = await sharp(rawOut).jpeg({ quality: 92 }).toBuffer();
            } catch {}

            return {
                ok: true,
                buffer: finalBuf,
                url: outUrl
            };
        }
    }

    throw new Error(errorDetail || 'Proses edit gambar tidak menghasilkan output.');
}

async function editImageWithMagicEraser(imageBuffer, prompt) {
    const cleanPrompt = String(prompt || '').trim();
    if (!cleanPrompt) throw new Error('Prompt edit gambar kosong.');
    if (!Buffer.isBuffer(imageBuffer) || imageBuffer.length < 256) {
        throw new Error('Buffer gambar tidak valid.');
    }

    const englishPrompt = await translateToEnglishIfNeeded(cleanPrompt);
    const providers = [
        {
            name: 'FLUX.1-Kontext',
            baseUrl: 'https://black-forest-labs-flux-1-kontext-dev.hf.space',
            endpoint: 'infer',
            buildData: (img) => [img, englishPrompt, 0, true, 2.5, 24]
        },
        {
            name: 'Qwen-Image-Edit',
            baseUrl: 'https://qwen-qwen-image-edit.hf.space',
            endpoint: 'infer',
            buildData: (img) => [img, englishPrompt, 0, true, 4, 28, true]
        }
    ];

    const errors = [];
    for (const provider of providers) {
        try {
            console.log(`[AutoImg2Img] Memproses via ${provider.name} (prompt="${englishPrompt.slice(0, 80)}")...`);
            const result = await runGradioImageEdit({
                baseUrl: provider.baseUrl,
                endpoint: provider.endpoint,
                imageBuffer,
                buildData: provider.buildData
            });
            return { ...result, provider: provider.name, translatedPrompt: englishPrompt };
        } catch (err) {
            const msg = err?.message || String(err);
            console.warn(`[AutoImg2Img] ${provider.name} gagal: ${msg}`);
            errors.push(`${provider.name}: ${msg}`);
        }
    }

    throw new Error(`Semua server edit gambar sedang sibuk (${errors.join(' | ')}). Coba lagi beberapa saat.`);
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
    editImageAuto: editImageWithMagicEraser,
    parseAutoImg2ImgPrompt
};
